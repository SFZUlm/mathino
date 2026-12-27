'''Wishes: somebody would like to look at a task more closely.

Unlike the feedback this is a message with a name. The sender chooses who gets
it, among the people who may read the source of the bucket (viewers, editors and
administrators). Only the two of them see it, and either can delete it; then
nothing of it is left.

All wishes are in the file ``<data dir>/wishes.json``.
'''

import json
import logging
import os
import secrets
import tempfile
from datetime import date
from pathlib import Path
from threading import RLock

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import config, membership
from .auth import can_read_source, get_current_user, is_global_admin, resolve_role
from .dependencies import get_bucket_service, get_file_service
from .models import BucketInfo, Slug, User

logger = logging.getLogger(__name__)

router = APIRouter(prefix='/api/wishes', tags=['wishes'])

MAX_WISHES = 100
'''Of one sender at the same time.'''

_lock = RLock()


class Wish(BaseModel):
    '''A wish to send.'''
    bucket: Slug
    task: str = Field(min_length=1, max_length=500)
    to: str = Field(min_length=1, max_length=200)
    text: str = Field('', max_length=300)


# ── Storage ──


def _file() -> Path:
    return config.TINO_DATA_DIR / 'wishes.json'


def _load() -> list[dict]:
    try:
        return json.loads(_file().read_text(encoding='utf-8'))
    except FileNotFoundError:
        return []


def _store(wishes: list[dict]) -> None:
    '''Write to a temporary file first, so that a crash never leaves half a file.'''
    handle, name = tempfile.mkstemp(dir=config.TINO_DATA_DIR, suffix='.tmp')
    with os.fdopen(handle, 'w', encoding='utf-8') as file:
        json.dump(wishes, file, ensure_ascii=False, indent=2)
    os.replace(name, _file())


def move(slug: str, old: str, target: str, new: str) -> None:
    '''Keep the wishes when a file or folder was renamed or moved.'''
    with _lock:
        wishes = _load()
        moved = [wish for wish in wishes if wish['bucket'] == slug
                 and (wish['task'] == old or wish['task'].startswith(old + '/'))]
        for wish in moved:
            wish.update(bucket=target, task=new + wish['task'][len(old):])
        if moved:
            _store(wishes)


# ── Who may do what ──


def _person(username: str) -> User:
    '''Somebody who logged in before, with the groups known since then.'''
    groups = membership.people().get(username, {}).get('groups', [])
    return User(username=username, email='', groups=membership.all_groups(username, groups))


def _name(username: str) -> str:
    return membership.people().get(username, {}).get('name') or username


def _may_open(user: User, bucket: BucketInfo | None) -> bool:
    return bool(bucket) and (
        is_global_admin(user) or resolve_role(user, bucket.access, bucket.slug) is not None)


def _may_receive(user: User, bucket: BucketInfo | None) -> bool:
    return bool(bucket) and (
        is_global_admin(user) or can_read_source(user, bucket.access, bucket.slug))


def _recipients(user: User, bucket: BucketInfo) -> list[dict]:
    '''People who can get a wish; those who share a group with the user come first.'''
    found = []
    for username in membership.people():
        person = _person(username)
        if username != user.username and _may_receive(person, bucket):
            is_near = bool(set(person.groups) & set(user.groups) - config.TINO_ADMIN_GROUPS)
            found.append((not is_near, _name(username).casefold(), username))
    return [{'username': username, 'name': _name(username)} for *_, username in sorted(found)]


def _require_person(user=Depends(get_current_user)) -> User:
    if user.api_key_access is not None:
        raise HTTPException(403, 'Only for people')
    return user


# ── Routes ──


def _overview(user: User, buckets) -> dict:
    '''Wishes for the user and those the user sent.'''
    known = {bucket.slug: bucket for bucket in buckets.list()}
    received, sent = [], []
    with _lock:
        wishes = _load()
    for wish in wishes:
        bucket = known.get(wish['bucket'])
        common = {key: wish[key] for key in ('id', 'bucket', 'task', 'text', 'created')}
        if wish['to'] == user.username and _may_receive(user, bucket):
            groups = {entry.group for entry in bucket.access} & set(_person(wish['from']).groups)
            received.append({**common, 'name': _name(wish['from']), 'groups': sorted(groups),
                             'is_new': wish['is_new']})
        elif wish['from'] == user.username and _may_open(user, bucket):
            sent.append({**common, 'name': _name(wish['to'])})
    return {
        'can_receive': any(_may_receive(user, bucket) for bucket in known.values()),
        'received': received, 'sent': sent,
    }


@router.get('')
def read_wishes(user=Depends(_require_person), buckets=Depends(get_bucket_service)):
    '''Wishes for the user and those the user sent.'''
    return _overview(user, buckets)


@router.get('/recipients/{slug}')
def read_recipients(slug: str, user=Depends(_require_person), buckets=Depends(get_bucket_service)):
    '''People who can get a wish about a task of this bucket.'''
    bucket = buckets.get(slug)
    if not _may_open(user, bucket):
        raise HTTPException(404, 'Bucket not found')
    return _recipients(user, bucket)


@router.post('', status_code=201)
def send_wish(body: Wish, user=Depends(_require_person),
              buckets=Depends(get_bucket_service), files=Depends(get_file_service)):
    '''Send a wish. It replaces an earlier one of the user about the same task.'''
    bucket = buckets.get(body.bucket)
    if not _may_open(user, bucket):
        raise HTTPException(404, 'Bucket not found')
    if not body.task.endswith('.typ') or files.read(body.bucket, body.task) is None:
        raise HTTPException(404, 'File not found')
    if body.to not in {person['username'] for person in _recipients(user, bucket)}:
        raise HTTPException(422, 'This person cannot get wishes about this bucket')
    with _lock:
        wishes = [wish for wish in _load()
                  if (wish['from'], wish['bucket'], wish['task']) != (user.username, body.bucket, body.task)]
        if sum(wish['from'] == user.username for wish in wishes) >= MAX_WISHES:
            raise HTTPException(409, 'Too many wishes, take some back first')
        wishes.append({
            'id': secrets.token_hex(8), 'from': user.username, 'to': body.to, 'bucket': body.bucket,
            'task': body.task, 'text': body.text.strip(), 'created': date.today().isoformat(), 'is_new': True,
        })
        _store(wishes)
    logger.info('Wish sent for %s/%s (user: %s)', body.bucket, body.task, user.username)
    return _overview(user, buckets)


@router.post('/seen')
def mark_seen(user=Depends(_require_person), buckets=Depends(get_bucket_service)):
    '''The user has seen all wishes so far.'''
    with _lock:
        wishes = _load()
        new = [wish for wish in wishes if wish['to'] == user.username and wish['is_new']]
        for wish in new:
            wish['is_new'] = False
        if new:
            _store(wishes)
    return _overview(user, buckets)


@router.delete('/{wish_id}')
def delete_wish(wish_id: str, user=Depends(_require_person), buckets=Depends(get_bucket_service)):
    '''The recipient is done with it, or the sender takes it back.'''
    with _lock:
        wishes = _load()
        left = [wish for wish in wishes
                if wish['id'] != wish_id or user.username not in (wish['from'], wish['to'])]
        if len(left) == len(wishes):
            raise HTTPException(404, 'Wish not found')
        _store(left)
    return _overview(user, buckets)
