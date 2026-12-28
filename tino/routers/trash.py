'''REST endpoints for the trash of a bucket. Only for those who may change its files.'''

import logging

from fastapi import APIRouter, Depends, HTTPException

from ..dependencies import get_file_service, get_notifier, require_editor
from ..services.file import FileService
from ..services.trash import KEEP_DAYS

logger = logging.getLogger(__name__)

router = APIRouter(prefix='/api/buckets/{slug}/trash', tags=['trash'])


@router.get('')
async def list_trash(slug: str, _user=Depends(require_editor), svc: FileService = Depends(get_file_service)):
    '''Deleted files and folders, the latest first, and how long they are kept.'''
    return {'days': KEEP_DAYS, 'items': svc.trash.items(slug)}


@router.post('/{item_id}/restore')
async def restore(slug: str, item_id: str, user=Depends(require_editor),
                  svc: FileService = Depends(get_file_service)):
    '''Put a file or folder back where it was.'''
    found = svc.trash.find(slug, item_id)
    if not found:
        raise HTTPException(404, 'Not in the trash any more')
    if not svc.restore(slug, item_id):
        raise HTTPException(409, 'There is already a file of this name')
    path = found[0]['path']
    logger.info('Restored: %s/%s (user: %s)', slug, path, user.username)
    await get_notifier().notify(slug)
    return {'path': path}


@router.delete('/{item_id}', status_code=204)
async def remove(slug: str, item_id: str, user=Depends(require_editor),
                 svc: FileService = Depends(get_file_service)):
    '''Delete a thing in the trash for good.'''
    if not svc.trash.remove(slug, item_id):
        raise HTTPException(404, 'Not in the trash any more')
    logger.info('Deleted for good: %s in %s (user: %s)', item_id, slug, user.username)


@router.delete('', status_code=204)
async def empty(slug: str, user=Depends(require_editor), svc: FileService = Depends(get_file_service)):
    '''Delete everything in the trash for good.'''
    logger.info('Trash of %s emptied: %d (user: %s)', slug, svc.trash.empty(slug), user.username)
