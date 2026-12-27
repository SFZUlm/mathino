'''Serves HTML files of a bucket as simulations.

Such a file is a program, so it runs in a sandbox: it belongs to no origin, can't
use the session or the API of the user, and can't load or send anything. This
holds too if its address is opened directly. It has to bring everything along.

Simulations for all buckets are in a folder of the bucket with the Typst packages.
Like those, everybody may use them, whoever may see that bucket.
'''

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse

from .. import config
from ..auth import check_access, get_current_user
from ..dependencies import get_bucket_service, get_file_service
from ..services.bucket import BucketService
from ..services.file import FileService

SUFFIX = '.html'
FOLDER = 'simulationen/'

POLICY = '; '.join((
    'sandbox allow-scripts allow-modals allow-downloads',
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    'media-src data: blob:',
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
))

router = APIRouter(prefix='/api', tags=['simulations'])


def _shared_slug(buckets: BucketService) -> str | None:
    '''The bucket with the Typst packages, unless they are kept elsewhere.'''
    folder = config.TINO_PACKAGE_DIR
    is_bucket = folder.parent == config.TINO_BUCKET_DIR and buckets.get(folder.name)
    return folder.name if is_bucket else None


@router.get('/simulations')
def list_shared(
    _user=Depends(get_current_user),
    buckets: BucketService = Depends(get_bucket_service),
    files: FileService = Depends(get_file_service),
):
    '''Simulations that can be used in all buckets.'''
    slug = _shared_slug(buckets)
    return {'bucket': slug, 'paths': [
        entry.path for entry in files.list(slug)
        if entry.type == 'file' and entry.path.startswith(FOLDER) and entry.path.endswith(SUFFIX)
    ] if slug else []}


@router.get('/buckets/{slug}/simulation/{path:path}')
async def show_simulation(
    slug: str, path: str,
    user=Depends(get_current_user),
    buckets: BucketService = Depends(get_bucket_service),
    files: FileService = Depends(get_file_service),
):
    '''Show an HTML file, also to readers.'''
    bucket = buckets.get(slug)
    if bucket is None:
        raise HTTPException(404, 'Bucket not found')
    if slug != _shared_slug(buckets) or not path.startswith(FOLDER) or '..' in path.split('/'):
        check_access(user, bucket.access, 'reader', slug)
    target = files.resolve(slug, path) if path.endswith(SUFFIX) else None
    if target is None:
        raise HTTPException(404, 'File not found')
    return FileResponse(target, media_type='text/html', headers={
        'Cache-Control': 'no-cache',
        'Content-Security-Policy': POLICY,
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
    })
