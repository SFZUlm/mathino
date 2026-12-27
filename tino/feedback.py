'''Voluntary and anonymous feedback: how well did tasks go?

A viewer or editor of a bucket opens a round for some groups and tasks. Members
of these groups may then send their ratings, nobody has to.

What keeps it anonymous:

- An answer is stored without name and time, under the hash of a random token
  that only the browser of the sender knows. With it the answer can be replaced
  or withdrawn.
- As long as a round is open, there are no results, so nobody can watch what a
  single answer changes. At the end only the sums are kept, and the answers are
  deleted.
- Fewer than :data:`MIN_ANSWERS` answers give no result, for each part as well.

Every round is a file ``<data dir>/feedback/<id>.json``.
'''

import json
import logging
import os
import secrets
import tempfile
from collections import Counter
from datetime import UTC, date, datetime
from hashlib import sha256
from pathlib import Path
from threading import RLock
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import AwareDatetime, BaseModel, Field, field_validator

from . import config, membership, settings
from .auth import can_read_source, get_current_user, is_global_admin, resolve_role
from .dependencies import get_bucket_service, get_file_service, require_viewer
from .models import Slug, User

logger = logging.getLogger(__name__)

router = APIRouter(prefix='/api/feedback', tags=['feedback'])

MIN_ANSWERS = 5
MAX_ANSWERS = 1000
MAX_ROUNDS = 100
WHOLE_TASK = 'ganze Aufgabe'
'''Key of the only part of a task without parts, as in the entries of the progress.'''

_lock = RLock()

Rating = Annotated[float, Field(ge=1, le=3, multiple_of=0.5)]
Token = Annotated[str, Field(pattern=r'^[0-9a-f]{32}$')]


def _now() -> datetime:
    return datetime.now(UTC)


class Round(BaseModel):
    '''A round to open.'''
    bucket: Slug
    groups: list[str] = Field(min_length=1, max_length=50)
    tasks: list[str] = Field(min_length=1, max_length=100)
    until: AwareDatetime | None = None
    '''End of the round; without one the owner ends it.'''

    @field_validator('until')
    @classmethod
    def _check_until(cls, value):
        if value and value <= _now():
            raise ValueError('The end is in the past')
        return value


class Answer(BaseModel):
    '''Ratings by task and part.'''
    token: Token
    ratings: dict[str, dict[str, Rating]] = Field(min_length=1, max_length=100)


class Withdrawal(BaseModel):
    '''The answer to take back.'''
    token: Token


# ── Storage ──


def _folder() -> Path:
    return config.TINO_DATA_DIR / 'feedback'


def _store(item: dict) -> None:
    '''Write to a temporary file first, so that a crash never leaves half a file.'''
    _folder().mkdir(exist_ok=True)
    handle, name = tempfile.mkstemp(dir=_folder(), suffix='.tmp')
    with os.fdopen(handle, 'w', encoding='utf-8') as file:
        json.dump(item, file, ensure_ascii=False, indent=2)
    os.replace(name, _folder() / f'{item["id"]}.json')


def _load_all() -> list[dict]:
    '''All rounds; those whose end has come are finished.'''
    result = []
    for file in sorted(_folder().glob('*.json')):
        try:
            item = json.loads(file.read_text(encoding='utf-8'))
        except ValueError:
            logger.exception('Ignoring broken file %s', file)
            continue
        if item['is_open'] and item['until'] and datetime.fromisoformat(item['until']) <= _now():
            item = _finish(item)
        result.append(item)
    return sorted(result, key=lambda item: item['created'], reverse=True)


def _finish(item: dict) -> dict:
    '''Keep only the sums and forget the answers.'''
    answers = item.pop('answers').values()
    item['is_open'] = False
    item['count'] = len(answers) if len(answers) >= MIN_ANSWERS else None
    item['results'] = {}
    if item['count']:
        for path, parts in item['tasks'].items():
            sums = {part: Counter(answer[path][part] for answer in answers
                                  if part in answer.get(path, {})) for part in parts}
            item['results'][path] = {
                part: {str(rating): count for rating, count in sorted(ratings.items())}
                if ratings.total() >= MIN_ANSWERS else None
                for part, ratings in sums.items()
            }
    _store(item)
    return item


# ── Who may do what ──


def _choices(buckets, slug: str) -> list[str]:
    '''Groups that can be asked: those with access to the bucket.'''
    bucket = buckets.get(slug)
    names = {entry.group for entry in bucket.access}
    if not names:
        names = {*membership.own_groups(),
                 *(group for person in membership.people().values() for group in person['groups'])}
    return sorted(names - config.TINO_ADMIN_GROUPS, key=str.casefold)


def _may_answer(user: User, item: dict, buckets) -> bool:
    if not item['is_open'] or item['owner'] == user.username or user.api_key_access is not None:
        return False
    bucket = buckets.get(item['bucket'])
    return bool(bucket and set(user.groups) & set(item['groups'])
                and (is_global_admin(user) or resolve_role(user, bucket.access, item['bucket'])))


def _own(round_id: str, user: User) -> dict:
    item = next((item for item in _load_all() if item['id'] == round_id), None)
    if not item or item['owner'] != user.username:
        raise HTTPException(404, 'Round not found')
    return item


def _open(round_id: str, user: User, buckets) -> dict:
    item = next((item for item in _load_all() if item['id'] == round_id), None)
    if not item or not _may_answer(user, item, buckets):
        raise HTTPException(404, 'This round is not open for you')
    return item


# ── Routes ──


def _overview(user: User, buckets) -> dict:
    '''Rounds of the user, and those the user may take part in.'''
    keys = ('id', 'bucket', 'tasks', 'until')
    mine, others = [], []
    with _lock:
        for item in _load_all():
            if item['owner'] == user.username:
                mine.append({
                    **{key: item[key] for key in (*keys, 'groups', 'created', 'is_open')},
                    'has_enough': len(item['answers']) >= MIN_ANSWERS if item['is_open'] else None,
                    'count': item.get('count'), 'results': item.get('results'),
                })
            elif _may_answer(user, item, buckets):
                others.append({**{key: item[key] for key in keys}, 'owner': item['owner_name']})
    can_ask = user.api_key_access is None and any(
        is_global_admin(user) or can_read_source(user, bucket.access, bucket.slug)
        for bucket in buckets.list())
    return {'can_ask': can_ask, 'min_answers': MIN_ANSWERS, 'mine': mine, 'open': others}


@router.get('')
def read_rounds(user=Depends(get_current_user), buckets=Depends(get_bucket_service)):
    '''Rounds of the user, and those the user may take part in.'''
    return _overview(user, buckets)


@router.get('/groups/{slug}')
def read_groups(slug: str, _user=Depends(require_viewer), buckets=Depends(get_bucket_service)):
    '''Names of the groups that can be asked about tasks of a bucket.'''
    return _choices(buckets, slug)


def parts_of(source: str, path: str) -> list[str]:
    '''Keys of the parts of a task, as in the entries of the progress.'''
    sections = settings.describe(source, path, settings.load())['sections']
    return [(section['name'] + ' ' if section['name'] else '') + part
            for section in sections for part in section['parts']] or [WHOLE_TASK]


@router.post('', status_code=201)
def open_round(body: Round, user=Depends(get_current_user),
               buckets=Depends(get_bucket_service), files=Depends(get_file_service)):
    '''Ask some groups about some tasks.'''
    require_viewer(slug=body.bucket, user=user, svc=buckets)
    if user.api_key_access is not None:
        raise HTTPException(403, 'Only for people')
    if unknown := set(body.groups) - set(_choices(buckets, body.bucket)):
        raise HTTPException(422, f'Unknown groups: {", ".join(sorted(unknown))}')
    tasks = {}
    for path in dict.fromkeys(body.tasks):
        found = files.read(body.bucket, path) if path.endswith('.typ') else None
        if found is None:
            raise HTTPException(404, f'File not found: {path}')
        tasks[path] = parts_of(found.get('content') or '', path)
    with _lock:
        if sum(item['owner'] == user.username for item in _load_all()) >= MAX_ROUNDS:
            raise HTTPException(409, 'Too many rounds, delete some first')
        name = membership.people().get(user.username, {}).get('name') or user.username
        _store({
            'id': secrets.token_hex(8), 'owner': user.username, 'owner_name': name,
            'bucket': body.bucket, 'groups': list(dict.fromkeys(body.groups)), 'tasks': tasks,
            'until': body.until.astimezone(UTC).isoformat() if body.until else '', 'created': date.today().isoformat(), 'is_open': True, 'answers': {},
        })
    logger.info('Feedback opened for %s (user: %s)', body.bucket, user.username)
    return _overview(user, buckets)


@router.post('/{round_id}/finish')
def finish_round(round_id: str, user=Depends(get_current_user), buckets=Depends(get_bucket_service)):
    '''End a round: only now there are results, and the answers are deleted.'''
    with _lock:
        item = _own(round_id, user)
        if item['is_open']:
            _finish(item)
    return _overview(user, buckets)


@router.delete('/{round_id}')
def delete_round(round_id: str, user=Depends(get_current_user), buckets=Depends(get_bucket_service)):
    '''Delete a round with everything in it.'''
    with _lock:
        (_folder() / f'{_own(round_id, user)["id"]}.json').unlink()
    return _overview(user, buckets)


# Nothing about the following two is written to the log: it would tell who took part.


def _key(token: str) -> str:
    return sha256(token.encode()).hexdigest()


@router.put('/{round_id}/answer')
def send_answer(round_id: str, body: Answer, user=Depends(get_current_user),
                buckets=Depends(get_bucket_service)):
    '''Send ratings, or replace those sent before from the same browser.'''
    with _lock:
        item = _open(round_id, user, buckets)
        for path, ratings in body.ratings.items():
            if not ratings or set(ratings) - set(item['tasks'].get(path, [])):
                raise HTTPException(422, 'These parts do not belong to the round')
        answers = item['answers'] | {_key(body.token): body.ratings}
        if len(answers) > MAX_ANSWERS:
            raise HTTPException(409, 'Too many answers')
        # Sorted by the random key, so the order does not tell who was first.
        _store(item | {'answers': dict(sorted(answers.items()))})
    return {'ok': True}


@router.post('/{round_id}/withdraw')
def withdraw_answer(round_id: str, body: Withdrawal, user=Depends(get_current_user),
                    buckets=Depends(get_bucket_service)):
    '''Take back what was sent from this browser.'''
    with _lock:
        item = _open(round_id, user, buckets)
        item['answers'].pop(_key(body.token), None)
        _store(item)
    return {'ok': True}
