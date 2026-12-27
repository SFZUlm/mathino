'''Tags of tasks. The administrators define them in the settings.

Some can only be set by administrators, those are the same for everybody. All
others belong to each user alone and are kept with the own progress.
'''

import json
import logging

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import settings, task_progress
from .dependencies import get_file_service, require_global_admin
from .task_progress import require_member

logger = logging.getLogger(__name__)

router = APIRouter(prefix='/api', tags=['tags'])

#: Folder beside those of the users, so entries move along with their files.
_SHARED = '_tags'


class TagList(BaseModel):
    '''Ids of the tags of one task.'''
    tags: list[str] = Field(max_length=settings.MAX_TAGS)


class Clearing(BaseModel):
    '''Which tag to take off which tasks.'''
    tag: str
    paths: list[str] = Field(max_length=5000)


def _folder():
    return task_progress.root() / _SHARED


def shared(slug: str) -> dict:
    '''Tags set by administrators: ``{path: {'tags': […]}}``.'''
    file = _folder() / f'{slug}.json'
    return json.loads(file.read_text(encoding='utf-8')) if file.exists() else {}


def _take_off(data: dict, tag: str, paths=None) -> int:
    '''Remove a tag from entries, all or those of some paths, and drop empty ones.'''
    count = 0
    for path in list(data):
        entry = data[path]
        if tag in entry.get('tags', []) and (paths is None or path in paths):
            entry['tags'] = [item for item in entry['tags'] if item != tag]
            count += 1
            if not any(entry.get(key) for key in ('tags', 'done', 'date')):
                del data[path]
    return count


def _definition(tag: str) -> settings.Tag:
    found = next((item for item in settings.load().tags if item.id == tag), None)
    if not found:
        raise HTTPException(404, 'Tag not found')
    return found


@router.get('/buckets/{slug}/tags')
def read_tags(slug: str, _user=Depends(require_member)):
    '''Tags that administrators set, by the path of the task.'''
    return {path: entry['tags'] for path, entry in shared(slug).items()}


@router.put('/buckets/{slug}/tags/{path:path}')
def save_tags(slug: str, path: str, body: TagList, user=Depends(require_global_admin),
              files=Depends(get_file_service)):
    '''Set the tags of a task that are the same for everybody.'''
    if not path.endswith('.typ') or files.read(slug, path) is None:
        raise HTTPException(404, 'File not found')
    allowed = [tag.id for tag in settings.load().tags if tag.is_admin_only]
    with task_progress.lock:
        data = shared(slug)
        data[path] = {'tags': [tag for tag in allowed if tag in body.tags]}
        if not data[path]['tags']:
            del data[path]
        task_progress.store(_folder(), slug, data)
    logger.info('Tags changed: %s/%s (user: %s)', slug, path, user.username)
    return {key: entry['tags'] for key, entry in data.items()}


@router.post('/buckets/{slug}/tags/clear')
def clear_tag(slug: str, body: Clearing, user=Depends(require_member)):
    '''Take a tag off some tasks: for everybody, or an own one only for the user.'''
    is_shared = _definition(body.tag).is_admin_only
    if is_shared:
        require_global_admin(user)
    with task_progress.lock:
        data = shared(slug) if is_shared else task_progress.load(user.username, slug)
        count = _take_off(data, body.tag, set(body.paths))
        task_progress.store(
            _folder() if is_shared else task_progress.user_dir(user.username), slug, data)
    return {'count': count}


@router.post('/tags/{tag}/clear')
def clear_tag_everywhere(tag: str, user=Depends(require_global_admin)):
    '''Take a tag that only administrators set off all tasks of all buckets.'''
    if not _definition(tag).is_admin_only:
        raise HTTPException(409, 'Everybody sets this tag for themselves')
    count = 0
    with task_progress.lock:
        for file in _folder().glob('*.json'):
            data = json.loads(file.read_text(encoding='utf-8'))
            count += _take_off(data, tag)
            task_progress.store(_folder(), file.stem, data)
    logger.info('Tag %s taken off %d tasks (user: %s)', tag, count, user.username)
    return {'count': count}
