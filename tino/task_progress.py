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
import unicodedata
from datetime import date
from hashlib import sha256
from pathlib import Path
from threading import Lock
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator

from . import config, packages, settings, wishes
from .auth import get_current_user, is_global_admin, resolve_role
from .dependencies import get_bucket_service, get_file_service, require_editor, source_access
from .services.file import is_pdf_content

logger = logging.getLogger(__name__)

router = APIRouter(prefix='/api/buckets/{slug}/progress', tags=['progress'])

_LEGACY_FILE = '.bearbeitung.json'
_MAX_PARTS = 100
_MAX_KEY = 100
lock = Lock()

_DOCUMENT = re.compile(r'^// -+ Dokument -+$', re.MULTILINE)
'''Behind this line the text starts, before it are only definitions.'''

_NO_TEXT = re.compile(r'/\*.*?\*/|(?<!:)//[^\n]*|^\s*#(?:import|set|show)\b[^\n]*', re.DOTALL | re.MULTILINE)


class Entry(BaseModel):
    '''Progress of one user with one task.'''
    date: str = ''
    dates: dict[str, str] = Field({}, max_length=_MAX_PARTS)
    done: list[str] = Field([], max_length=_MAX_PARTS)
    ratings: dict[str, Annotated[float, Field(ge=1, le=3, multiple_of=0.5)]] = Field(
        {}, max_length=_MAX_PARTS)
    '''How well a part went: 1 (known) to 3 (difficult) in steps of 0.5.'''
    total: int = Field(0, ge=0, le=_MAX_PARTS)
    tags: list[str] = Field([], max_length=settings.MAX_TAGS)
    '''Tags the user set, without those that only administrators can set.'''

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


def root() -> Path:
    return config.TINO_BUCKET_DIR / '.bearbeitung'


def user_dir(username: str) -> Path:
    '''Readable, but unique and safe for any user name.'''
    readable = re.sub(r'[^A-Za-z0-9.@-]', '_', username).strip('.')[:60]
    return root() / f'{readable}-{sha256(username.encode()).hexdigest()[:16]}'


def load(username: str, slug: str) -> dict:
    file = user_dir(username) / f'{slug}.json'
    if not file.exists() and config.TINO_AUTH_DISABLED:
        # Entries from the time when there was one common list per bucket.
        file = config.TINO_BUCKET_DIR / slug / _LEGACY_FILE
    return json.loads(file.read_text(encoding='utf-8') or '{}') if file.exists() else {}


def store(folder: Path, slug: str, data: dict) -> None:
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


def require_member(slug: str, user=Depends(get_current_user),
                    svc=Depends(get_bucket_service)):
    '''Everyone who may open the bucket, whatever the role is called.'''
    bucket = svc.get(slug)
    if not bucket:
        raise HTTPException(404, 'Bucket not found')
    if not is_global_admin(user) and resolve_role(user, bucket.access, slug) is None:
        raise HTTPException(403, 'You do not have access to this bucket')
    return user


@router.get('')
def read_progress(slug: str, user=Depends(require_member)):
    '''The user's own entries by file path.'''
    with lock:
        return load(user.username, slug)


@router.get('/tasks')
def read_tasks(slug: str, _user=Depends(require_member), source=Depends(source_access),
               files=Depends(get_file_service), buckets=Depends(get_bucket_service)):
    '''Title, topic and names of the parts of every document, but not its text.'''
    current = settings.for_bucket(settings.load(), buckets.get(slug))
    locked = {} if source else files.releases.times(slug)
    topics = files.pdf_topics.all(slug)
    return {
        entry.path: settings.describe_pdf(entry.path, topics.get(entry.path), current)
        if is_pdf_content(entry.path) else settings.describe(
            (files.read(slug, entry.path) or {}).get('content') or '', entry.path, current)
        for entry in files.list(slug)
        if entry.type == 'file' and (entry.path.endswith('.typ') or is_pdf_content(entry.path))
        and entry.path not in locked
    }


def _plain(text: str) -> str:
    '''Without accents and capital letters, as they do not matter when searching.'''
    return ''.join(char for char in unicodedata.normalize('NFD', text)
                   if not unicodedata.combining(char)).casefold()


def _searchable(source: str) -> str:
    '''The part of a source that people see: no comments and no definitions.'''
    return _NO_TEXT.sub('', _DOCUMENT.split(source, maxsplit=1)[-1])


@router.get('/find')
def find_tasks(slug: str, q: str = Query(max_length=100), _user=Depends(require_member),
               source=Depends(source_access), files=Depends(get_file_service),
               buckets=Depends(get_bucket_service)):
    '''Paths of the tasks that have all words in their name, title, type, text or solution.

    Other content counts as soon as it has a type, as in the overview.

    Readers may use it, too: it only tells about text that they can see anyway.
    '''
    words = _plain(q).split()
    if not words:
        return []
    current = settings.for_bucket(settings.load(), buckets.get(slug))
    names = {topic.short: topic.name for topic in current.topics}
    found = []
    locked = {} if source else files.releases.times(slug)
    chosen = files.pdf_topics.all(slug)
    for path in sorted(entry.path for entry in files.list(slug)
                       if is_pdf_content(entry.path) or (
                           entry.path.endswith('.typ') and not entry.path.endswith('-L.typ'))):
        if path in locked:
            continue
        # Of PDF files only name and type count, handwriting has no text.
        text = '' if is_pdf_content(path) else (files.read(slug, path) or {}).get('content') or ''
        about = settings.describe_pdf(path, chosen.get(path), current) if is_pdf_content(path) \
            else settings.describe(text, path, current)
        is_task = path.endswith('-A.typ')
        if not is_task and not about['topic']:
            continue
        solution_path = path.removesuffix('-A.typ') + '-L.typ' if is_task else ''
        solution = '' if not is_task or solution_path in locked else (files.read(slug, solution_path) or {}).get('content') or ''
        plain = _plain('\n'.join([
            path.removesuffix('.typ').removesuffix('.pdf').removesuffix('-A'), about['title'], about['topic'], names.get(about['topic'], ''),
            _searchable(text), _searchable(solution)]))
        if all(word in plain for word in words):
            found.append(path)
    return found


@router.put('/entry/{path:path}')
def save_entry(slug: str, path: str, body: Entry, user=Depends(require_member),
               files=Depends(get_file_service)):
    '''Replace the user's own entry of one task. An empty one is removed.'''
    if not files.is_document(slug, path):
        raise HTTPException(404, 'File not found')
    with lock:
        data = load(user.username, slug)
        allowed = {tag.id for tag in settings.load().tags if not tag.is_admin_only}
        body.tags = [tag for tag in dict.fromkeys(body.tags) if tag in allowed]
        if body.date or body.done or body.tags:
            data[path] = body.model_dump()
        else:
            data.pop(path, None)
        store(user_dir(user.username), slug, data)
    return data


@router.post('/move')
def move_entries(slug: str, body: Move, user=Depends(require_editor),
                 svc=Depends(get_bucket_service)):
    '''Keep the entries of all users when a file or folder was renamed or moved.'''
    require_target = require_editor(slug=body.target, user=user, svc=svc)
    logger.info('Moving progress %s/%s -> %s/%s (user: %s)', slug, body.old_path,
                body.target, body.new_path, require_target.username)
    with lock:
        if config.TINO_AUTH_DISABLED:
            for name in {slug, body.target}:
                store(user_dir(user.username), name, load(user.username, name))
        for file in list(root().glob(f'*/{slug}.json')):
            data = json.loads(file.read_text(encoding='utf-8'))
            moved = _move(data, body.old_path, body.new_path)
            if not moved:
                continue
            if slug == body.target:
                store(file.parent, slug, data | moved)
                continue
            other = file.with_name(f'{body.target}.json')
            known = json.loads(other.read_text(encoding='utf-8')) if other.exists() else {}
            store(file.parent, body.target, known | moved)
            store(file.parent, slug, data)
    wishes.move(slug, body.old_path, body.target, body.new_path)
    packages.move(slug, body.old_path, body.target, body.new_path)
    return {'ok': True}


# ── Command line ──


def take_over(source: str, target: str) -> int:
    '''Copy the entries of a user. Tasks the target already worked on stay as they are.'''
    files = sorted(user_dir(source).glob('*.json'))
    names = {file.stem: file for file in files}
    if source == 'tino':
        for legacy in config.TINO_BUCKET_DIR.glob(f'*/{_LEGACY_FILE}'):
            names.setdefault(legacy.parent.name, legacy)
    count = 0
    for slug, file in names.items():
        own = user_dir(target) / f'{slug}.json'
        known = json.loads(own.read_text(encoding='utf-8')) if own.exists() else {}
        entries = json.loads(file.read_text(encoding='utf-8') or '{}')
        count += len(entries.keys() - known.keys())
        store(user_dir(target), slug, entries | known)
    return count


if __name__ == '__main__':
    if len(sys.argv) != 4 or sys.argv[1] != 'uebernehmen':
        sys.exit('Aufruf: python -m tino.task_progress uebernehmen VON NACH')
    print(take_over(sys.argv[2], sys.argv[3]), 'Aufgaben übernommen.')
