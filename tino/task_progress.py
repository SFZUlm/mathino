'''Personal progress of every user: which parts of which tasks are done, and when.

Every user, readers included, reads and changes only the own entries. They are
stored per user and bucket in ``<bucket dir>/.bearbeitung/<user>/<slug>.json``,
outside of the buckets, so neither git, ZIP downloads nor other users see them.

Copy the entries of one user to another, e.g. after switching to SSO::

    python -m tino.task_progress uebernehmen tino r.muster
'''

import json
import logging
import os
import re
import sys
import tempfile
from datetime import date
from hashlib import sha256
from pathlib import Path
from threading import Lock
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

from . import config
from .auth import get_current_user, is_global_admin, resolve_role
from .dependencies import get_bucket_service, get_file_service, require_editor

logger = logging.getLogger(__name__)

router = APIRouter(prefix='/api/buckets/{slug}/progress', tags=['progress'])

_LEGACY_FILE = '.bearbeitung.json'
_MAX_PARTS = 100
_MAX_KEY = 100
_lock = Lock()

# The lines the overview needs. Readers must not see anything else of the source.
_OUTLINE = (
    re.compile(r'\s*#teil\("[^"]+"\)'),
    re.compile(r'(?:#block\([^)]*\)\[)?\*Aufgabe [^*]+\*'),
)
_TITLE = re.compile(r'// [^:]+: .+')
_TOPIC = re.compile(r'#sym\.dot\.c (?:Analysis|Analytische Geometrie|Stochastik)')


class Entry(BaseModel):
    '''Progress of one user with one task.'''
    date: str = ''
    dates: dict[str, str] = Field({}, max_length=_MAX_PARTS)
    done: list[str] = Field([], max_length=_MAX_PARTS)
    ratings: dict[str, Annotated[int, Field(ge=1, le=3)]] = Field({}, max_length=_MAX_PARTS)
    '''How well a part went: 1 (known) to 3 (difficult).'''
    total: int = Field(0, ge=0, le=_MAX_PARTS)

    @field_validator('date')
    @classmethod
    def _check_date(cls, value):
        if value:
            date.fromisoformat(value)
        return value

    @field_validator('dates')
    @classmethod
    def _check_dates(cls, value):
        for key, day in value.items():
            cls._check_key(key)
            cls._check_date(day)
        return value

    @field_validator('done', 'ratings')
    @classmethod
    def _check_done(cls, value):
        for key in value:
            cls._check_key(key)
        return value

    @staticmethod
    def _check_key(key):
        if len(key) > _MAX_KEY:
            raise ValueError('Part name too long')


class Move(BaseModel):
    '''A renamed or moved file or folder.'''
    old_path: str = Field(min_length=1)
    new_path: str = Field(min_length=1)
    target: str


# ── Storage ──


def _root() -> Path:
    return config.TINO_BUCKET_DIR / '.bearbeitung'


def _user_dir(username: str) -> Path:
    '''Readable, but unique and safe for any user name.'''
    readable = re.sub(r'[^A-Za-z0-9.@-]', '_', username).strip('.')[:60]
    return _root() / f'{readable}-{sha256(username.encode()).hexdigest()[:16]}'


def _load(username: str, slug: str) -> dict:
    file = _user_dir(username) / f'{slug}.json'
    if not file.exists() and config.TINO_AUTH_DISABLED:
        # Entries from the time when there was one common list per bucket.
        file = config.TINO_BUCKET_DIR / slug / _LEGACY_FILE
    return json.loads(file.read_text(encoding='utf-8') or '{}') if file.exists() else {}


def _store(folder: Path, slug: str, data: dict) -> None:
    '''Write to a temporary file first, so that a crash never leaves half a file.'''
    folder.mkdir(parents=True, exist_ok=True)
    handle, name = tempfile.mkstemp(dir=folder, suffix='.tmp')
    try:
        with os.fdopen(handle, 'w', encoding='utf-8') as file:
            json.dump(data, file, ensure_ascii=False, indent=2)
        os.replace(name, folder / f'{slug}.json')
    except BaseException:
        Path(name).unlink(missing_ok=True)
        raise


def _move(data: dict, old: str, new: str) -> dict:
    '''Take the entries of a file or folder out of ``data``, with their new paths.'''
    paths = [path for path in data if path == old or path.startswith(old + '/')]
    return {new + path[len(old):]: data.pop(path) for path in paths}


# ── Routes ──


def _require_member(slug: str, user=Depends(get_current_user),
                    svc=Depends(get_bucket_service)):
    '''Everyone who may open the bucket, whatever the role is called.'''
    bucket = svc.get(slug)
    if not bucket:
        raise HTTPException(404, 'Bucket not found')
    if not is_global_admin(user) and resolve_role(user, bucket.access, slug) is None:
        raise HTTPException(403, 'You do not have access to this bucket')
    return user


@router.get('')
def read_progress(slug: str, user=Depends(_require_member)):
    '''The user's own entries by file path.'''
    with _lock:
        return _load(user.username, slug)


@router.get('/tasks')
def read_tasks(slug: str, _user=Depends(_require_member), files=Depends(get_file_service)):
    '''Title, topic and names of the parts of every task, but not its text.'''
    outlines = {}
    for entry in files.list(slug):
        if entry.type == 'file' and entry.path.endswith('.typ'):
            content = (files.read(slug, entry.path) or {}).get('content')
            outlines[entry.path] = _outline(content or '')
    return outlines


def _outline(source: str) -> str:
    lines = source.splitlines()
    title = _TITLE.fullmatch(lines[0].strip()) if lines else None
    topic = _TOPIC.search(source)
    found = [title.group() if title else '', topic.group() if topic else '']
    for line in lines:
        found += [match.group() for match in (rule.match(line) for rule in _OUTLINE) if match]
    return '\n'.join(found)


@router.put('/entry/{path:path}')
def save_entry(slug: str, path: str, body: Entry, user=Depends(_require_member),
               files=Depends(get_file_service)):
    '''Replace the user's own entry of one task. An empty one is removed.'''
    if not path.endswith('.typ') or files.read(slug, path) is None:
        raise HTTPException(404, 'File not found')
    with _lock:
        data = _load(user.username, slug)
        if body.date or body.done:
            data[path] = body.model_dump()
        else:
            data.pop(path, None)
        _store(_user_dir(user.username), slug, data)
    return data


@router.post('/move')
def move_entries(slug: str, body: Move, user=Depends(require_editor),
                 svc=Depends(get_bucket_service)):
    '''Keep the entries of all users when a file or folder was renamed or moved.'''
    require_target = require_editor(slug=body.target, user=user, svc=svc)
    logger.info('Moving progress %s/%s -> %s/%s (user: %s)', slug, body.old_path,
                body.target, body.new_path, require_target.username)
    with _lock:
        if config.TINO_AUTH_DISABLED:
            for name in {slug, body.target}:
                _store(_user_dir(user.username), name, _load(user.username, name))
        for file in list(_root().glob(f'*/{slug}.json')):
            data = json.loads(file.read_text(encoding='utf-8'))
            moved = _move(data, body.old_path, body.new_path)
            if not moved:
                continue
            if slug == body.target:
                _store(file.parent, slug, data | moved)
                continue
            other = file.with_name(f'{body.target}.json')
            known = json.loads(other.read_text(encoding='utf-8')) if other.exists() else {}
            _store(file.parent, body.target, known | moved)
            _store(file.parent, slug, data)
    return {'ok': True}


# ── Command line ──


def _take_over(source: str, target: str) -> int:
    '''Copy the entries of a user. Tasks the target already worked on stay as they are.'''
    files = sorted(_user_dir(source).glob('*.json'))
    names = {file.stem: file for file in files}
    if source == 'tino':
        for legacy in config.TINO_BUCKET_DIR.glob(f'*/{_LEGACY_FILE}'):
            names.setdefault(legacy.parent.name, legacy)
    count = 0
    for slug, file in names.items():
        own = _user_dir(target) / f'{slug}.json'
        known = json.loads(own.read_text(encoding='utf-8')) if own.exists() else {}
        entries = json.loads(file.read_text(encoding='utf-8') or '{}')
        count += len(entries.keys() - known.keys())
        _store(_user_dir(target), slug, entries | known)
    return count


if __name__ == '__main__':
    if len(sys.argv) != 4 or sys.argv[1] != 'uebernehmen':
        sys.exit('Aufruf: python -m tino.task_progress uebernehmen VON NACH')
    print(_take_over(sys.argv[2], sys.argv[3]), 'Aufgaben übernommen.')
