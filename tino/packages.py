'''Packages: tasks that some groups shall work on until a day.

Administrators put them together, from one or more buckets. The members of the
groups see their packages with the tasks of the buckets they may open. How far
somebody is follows from the own progress, which stays private: administrators only
get the number of people who finished a package, never a name, and only for groups
of at least :data:`MIN_MEMBERS` people.

All packages are in the file ``<data dir>/packages.json``.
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
from pydantic import BaseModel, Field, field_validator

from . import config, feedback, membership, task_progress
from .auth import get_current_user, is_global_admin, resolve_role
from .dependencies import get_bucket_service, get_file_service, require_global_admin
from .models import Slug, User

logger = logging.getLogger(__name__)

router = APIRouter(prefix='/api/packages', tags=['packages'])

MAX_PACKAGES = 300
MIN_MEMBERS = 5

_lock = RLock()


class Task(BaseModel):
    '''A task of a package.'''
    bucket: Slug
    path: str = Field(min_length=1, max_length=500, pattern=r'-A\.typ$')


class Package(BaseModel):
    '''A package to make or to change.'''
    title: str = Field(min_length=1, max_length=80)
    text: str = Field('', max_length=1000)
    groups: list[str] = Field(min_length=1, max_length=50)
    tasks: list[Task] = Field(min_length=1, max_length=200)
    due: str = ''
    '''Last day to work on it as an ISO date, or empty.'''

    @field_validator('title')
    @classmethod
    def _check_title(cls, value):
        if not value.strip():
            raise ValueError('The title is empty')
        return value.strip()

    @field_validator('due')
    @classmethod
    def _check_due(cls, value):
        return date.fromisoformat(value).isoformat() if value else ''

    @field_validator('tasks')
    @classmethod
    def _check_tasks(cls, value):
        return list({(task.bucket, task.path): task for task in value}.values())


# ── Storage ──


def _file() -> Path:
    return config.TINO_DATA_DIR / 'packages.json'


def _load() -> list[dict]:
    try:
        return json.loads(_file().read_text(encoding='utf-8'))
    except FileNotFoundError:
        return []


def all_packages() -> list[dict]:
    '''Everything that is saved about the packages.'''
    with _lock:
        return _load()


def _store(packages: list[dict]) -> None:
    '''Write to a temporary file first, so that a crash never leaves half a file.'''
    handle, name = tempfile.mkstemp(dir=config.TINO_DATA_DIR, suffix='.tmp')
    with os.fdopen(handle, 'w', encoding='utf-8') as file:
        json.dump(packages, file, ensure_ascii=False, indent=2)
    os.replace(name, _file())


def move(slug: str, old: str, target: str, new: str) -> None:
    '''Keep the tasks when a file or folder was renamed or moved.'''
    with _lock:
        packages = _load()
        moved = [task for package in packages for task in package['tasks'] if task['bucket'] == slug
                 and (task['path'] == old or task['path'].startswith(old + '/'))]
        for task in moved:
            task.update(bucket=target, path=new + task['path'][len(old):])
        if moved:
            _store(packages)


def rename_group(old: str, new: str) -> None:
    '''A group got another name: its packages stay with it.'''
    with _lock:
        packages = _load()
        renamed = [package for package in packages if old in package['groups']]
        for package in renamed:
            package['groups'] = list(dict.fromkeys(
                new if group == old else group for group in package['groups']))
        if renamed:
            _store(packages)


# ── Who sees what ──


def _choices(buckets) -> list[str]:
    '''Groups that can get a package: all that are known, without administrators.'''
    names = {entry.group for bucket in buckets.list() for entry in bucket.access}
    names.update(membership.own_groups())
    names.update(group for person in membership.people().values() for group in person['groups'])
    return sorted(names - config.TINO_ADMIN_GROUPS, key=str.casefold)


def _closed(package: dict, known: dict) -> list[dict]:
    '''Groups that cannot open a bucket of the package, so they would miss tasks.'''
    found = []
    for group in package['groups']:
        member = User(username='', email='', groups=membership.all_groups('', [group]))
        for slug in dict.fromkeys(task['bucket'] for task in package['tasks']):
            if slug in known and resolve_role(member, known[slug].access, slug) is None:
                found.append({'group': group, 'bucket': slug})
    return found


def _overview(user: User, buckets, files) -> dict:
    '''Packages for the user; administrators get all of them.'''
    can_edit = user.api_key_access is None and is_global_admin(user)
    known = {bucket.slug: bucket for bucket in buckets.list()}
    may_open = {slug for slug, bucket in known.items()
                if can_edit or resolve_role(user, bucket.access, slug) is not None}
    paths = {}
    result = []
    classes = {} if can_edit else {name: set(membership.groups_of_class(name)) for name in membership.own_classes(user)}
    with _lock:
        packages = _load()
    for package in packages:
        is_mine = bool(set(package['groups']) & set(user.groups))
        if not is_mine and not can_edit:
            continue
        tasks = []
        for task in package['tasks']:
            slug = task['bucket']
            if slug in may_open:
                if slug not in paths:
                    paths[slug] = {entry.path for entry in files.list(slug)}
                if task['path'] in paths[slug]:
                    tasks.append(task)
        if not tasks and not can_edit:
            continue
        item = {key: package[key] for key in ('id', 'title', 'text', 'due', 'created')}
        item |= {'tasks': tasks, 'is_mine': is_mine}
        if can_edit:
            item |= {'groups': package['groups'], 'closed': _closed(package, known)}
        else:
            item['classes'] = [name for name, groups in classes.items() if groups & set(package['groups'])]
        result.append(item)
    return {'can_edit': can_edit, 'packages': result}


def _members(package: dict) -> list[User]:
    '''People of the groups who logged in so far, without administrators.'''
    found = []
    for username, person in membership.people().items():
        user = User(username=username, email='', groups=membership.all_groups(username, person['groups']))
        if set(user.groups) & set(package['groups']) and not is_global_admin(user):
            found.append(user)
    return found


def _count_finished(package: dict, buckets, parts_of) -> dict:
    '''How many members have done all parts of all tasks that they can open.'''
    members = _members(package)
    if len(members) < MIN_MEMBERS:
        return {'members': len(members), 'finished': None}
    known = {slug: buckets.get(slug) for slug in {task['bucket'] for task in package['tasks']}}
    finished = 0
    for user in members:
        entries = {slug: task_progress.load(user.username, slug) for slug, bucket in known.items()
                   if bucket and resolve_role(user, bucket.access, slug) is not None}
        tasks = [(task, parts_of(task)) for task in package['tasks'] if task['bucket'] in entries]
        tasks = [(task, parts) for task, parts in tasks if parts]
        finished += bool(tasks) and all(
            set(parts) <= set(entries[task['bucket']].get(task['path'], {}).get('done', []))
            for task, parts in tasks)
    return {'members': len(members), 'finished': finished}


# ── Routes ──


@router.get('')
def read_packages(user=Depends(get_current_user), buckets=Depends(get_bucket_service),
                  files=Depends(get_file_service)):
    '''Packages for the user; administrators get all of them.'''
    return _overview(user, buckets, files)


@router.get('/groups')
def read_groups(_user=Depends(require_global_admin), buckets=Depends(get_bucket_service)):
    '''Names of the groups that can get a package.'''
    return _choices(buckets)


@router.get('/finished')
def read_finished(_user=Depends(require_global_admin), buckets=Depends(get_bucket_service),
                  files=Depends(get_file_service)):
    '''How many people finished each package, or null if the groups are too small for that.'''
    cache = {}

    def parts_of(task):
        key = (task['bucket'], task['path'])
        if key not in cache:
            source = files.read(*key)
            cache[key] = feedback.parts_of(source.get('content') or '', task['path']) if source else []
        return cache[key]

    with _lock:
        packages = _load()
    with task_progress.lock:
        return {package['id']: _count_finished(package, buckets, parts_of) for package in packages}


def _check(body: Package, buckets, files, old: dict | None = None) -> dict:
    if unknown := set(body.groups) - set(_choices(buckets)) - set(old['groups'] if old else []):
        raise HTTPException(422, f'Unknown groups: {", ".join(sorted(unknown))}')
    for task in body.tasks:
        if not buckets.get(task.bucket) or files.read(task.bucket, task.path) is None:
            raise HTTPException(404, f'File not found: {task.path}')
    return body.model_dump() | {'groups': list(dict.fromkeys(body.groups))}


@router.post('', status_code=201)
def make_package(body: Package, user=Depends(require_global_admin),
                 buckets=Depends(get_bucket_service), files=Depends(get_file_service)):
    '''Make a package. Its groups see it at once.'''
    data = _check(body, buckets, files)
    with _lock:
        packages = _load()
        if len(packages) >= MAX_PACKAGES:
            raise HTTPException(409, 'Too many packages, delete some first')
        packages.append({'id': secrets.token_hex(8), 'created': date.today().isoformat(), **data})
        _store(packages)
    logger.info('Package made: %s (user: %s)', body.title, user.username)
    return _overview(user, buckets, files)


@router.put('/{package_id}')
def change_package(package_id: str, body: Package, user=Depends(require_global_admin),
                   buckets=Depends(get_bucket_service), files=Depends(get_file_service)):
    '''Change a package.'''
    with _lock:
        packages = _load()
        package = next((item for item in packages if item['id'] == package_id), None)
        if not package:
            raise HTTPException(404, 'Package not found')
        package.update(_check(body, buckets, files, package))
        _store(packages)
    logger.info('Package changed: %s (user: %s)', body.title, user.username)
    return _overview(user, buckets, files)


@router.delete('/{package_id}')
def delete_package(package_id: str, user=Depends(require_global_admin),
                   buckets=Depends(get_bucket_service), files=Depends(get_file_service)):
    '''Delete a package. The tasks and the progress of everybody stay as they are.'''
    with _lock:
        packages = _load()
        left = [item for item in packages if item['id'] != package_id]
        if len(left) == len(packages):
            raise HTTPException(404, 'Package not found')
        _store(left)
    logger.info('Package %s deleted (user: %s)', package_id, user.username)
    return _overview(user, buckets, files)
