'''Serves HTML files of a bucket as simulations.

Such a file is a program, so it runs in a sandbox: it belongs to no origin, can't
use the session or the API of the user, and can't load or send anything. This
holds too if its address is opened directly. It has to bring everything along.
'''

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse

from ..dependencies import get_file_service, require_reader
from ..services.file import FileService

SUFFIX = '.html'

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

router = APIRouter(prefix='/api/buckets/{slug}/simulation', tags=['simulations'])


@router.get('/{path:path}')
async def show_simulation(
    slug: str, path: str,
    _user=Depends(require_reader),
    files: FileService = Depends(get_file_service),
):
    '''Show an HTML file, also to readers.'''
    target = files.resolve(slug, path) if path.endswith(SUFFIX) else None
    if target is None:
        raise HTTPException(404, 'File not found')
    return FileResponse(target, media_type='text/html', headers={
        'Cache-Control': 'no-cache',
        'Content-Security-Policy': POLICY,
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
    })
