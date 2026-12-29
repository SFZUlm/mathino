'''REST endpoints for bucket CRUD operations.'''

import logging
from typing import Annotated
from zipfile import BadZipFile

from fastapi import APIRouter, Depends, Form, HTTPException, UploadFile
from pydantic import ValidationError

from ..auth import can_read_source, get_current_user, resolve_role
from ..dependencies import get_bucket_service, get_collab_manager, get_file_service, require_global_admin, require_viewer
from ..models import BucketCreate, BucketInfo, BucketOrder, BucketUpdate
from ..services.bucket import BucketService
from ..services.file import FileService

logger = logging.getLogger(__name__)

router = APIRouter(prefix='/api/buckets', tags=['buckets'])


@router.get('')
async def list_buckets(
    user=Depends(get_current_user),
    svc: BucketService = Depends(get_bucket_service),
):
    '''List buckets the user has access to, with their resolved role.'''
    results = []

    for bucket in svc.list():

        role = resolve_role(user, bucket.access, bucket.slug)

        if role is not None:
            info         = bucket.model_dump()
            info['role'] = role
            if not can_read_source(user, bucket.access, bucket.slug):
                info['access']           = []
                info['mcp_instructions'] = ''
            results.append(info)

    return results


@router.put('', status_code=204)
def order_buckets(
    body: BucketOrder,
    user=Depends(require_global_admin),
    svc: BucketService = Depends(get_bucket_service),
):
    '''Change the order of the buckets for everybody.'''
    svc.set_order(body.slugs)
    logger.info('Order of the buckets changed (user: %s)', user.username)


@router.get('/{slug}', response_model=BucketInfo)
async def get_bucket(slug: str, user=Depends(require_viewer),
                     svc: BucketService = Depends(get_bucket_service)):
    '''Get metadata for a single bucket.'''
    logger.debug('Getting bucket %s (user: %s)', slug, user.username)
    bucket = svc.get(slug)

    if not bucket:
        raise HTTPException(404, 'Bucket not found')

    return bucket


@router.post('', response_model=BucketInfo, status_code=201)
async def create_bucket(
    body: BucketCreate,
    user=Depends(require_global_admin),
    svc: BucketService = Depends(get_bucket_service),
):
    '''Create a new bucket (initializes a git repo with .meta.yml).'''
    try:
        result = svc.create(
            body.slug, body.description, body.access,
            name=body.name, mcp_instructions=body.mcp_instructions, user=user,
        )
        logger.info('Bucket created: %s (user: %s)', body.slug, user.username)
        return result
    except FileExistsError as exc:
        logger.warning(
            'Bucket creation rejected: %s already exists (user: %s)',
            body.slug, user.username,
        )
        raise HTTPException(409, 'Bucket already exists') from exc


@router.post('/import', response_model=BucketInfo, status_code=201)
def import_bucket(
    file: UploadFile,
    data: Annotated[str, Form()],
    user=Depends(require_global_admin),
    svc: BucketService = Depends(get_bucket_service),
    files: FileService = Depends(get_file_service),
):
    '''Create a bucket from a ZIP archive, e.g. one that was downloaded before.

    ``data`` is JSON as for creating a bucket.
    '''
    try:
        body = BucketCreate.model_validate_json(data)
    except ValidationError as exc:
        raise HTTPException(422, 'Invalid bucket') from exc
    try:
        svc.create(body.slug, body.description, body.access, name=body.name, user=user)
    except FileExistsError as exc:
        raise HTTPException(409, 'Bucket already exists') from exc
    try:
        extracted = files.unzip(body.slug, file.file.read())
        if not extracted:
            raise ValueError('The ZIP archive has no files')
    except (BadZipFile, ValueError, OSError, RuntimeError, NotImplementedError) as exc:
        svc.delete_for_good(body.slug)
        logger.warning('Import failed: %s (user: %s)', exc, user.username)
        raise HTTPException(400, 'This is no ZIP archive that can be imported') from exc
    logger.info('Bucket imported: %s, %d files (user: %s)', body.slug, len(extracted), user.username)
    return svc.get(body.slug)


@router.put('/{slug}', response_model=BucketInfo)
async def update_bucket(
    slug: str, body: BucketUpdate,
    user=Depends(require_global_admin),
    svc: BucketService = Depends(get_bucket_service),
):
    '''Update a bucket's description or access rules.'''
    bucket = svc.update(
        slug, body.description, body.access,
        name=body.name, mcp_instructions=body.mcp_instructions, user=user,
    )

    if not bucket:
        logger.warning('Bucket update rejected: %s not found (user: %s)', slug, user.username)
        raise HTTPException(404, 'Bucket not found')

    logger.info('Bucket updated: %s (user: %s)', slug, user.username)
    return bucket


@router.delete('/{slug}', status_code=204)
async def delete_bucket(
    slug: str,
    user=Depends(require_global_admin),
    svc: BucketService = Depends(get_bucket_service),
):
    '''Move a bucket to the trash, with everything somebody is just writing in it.'''
    if svc.get(slug):
        await get_collab_manager().evict_bucket(slug)
    if not svc.delete(slug, user.username):
        logger.warning('Bucket deletion rejected: %s not found (user: %s)', slug, user.username)
        raise HTTPException(404, 'Bucket not found')

    logger.info('Bucket deleted: %s (user: %s)', slug, user.username)
