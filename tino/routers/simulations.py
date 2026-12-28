'''Serves the material of tasks: HTML files as simulations, and PDF files.

An HTML file is a program, so it runs in a sandbox: it belongs to no origin, can't
use the session or the API of the user, and can't load or send anything. This
holds too if its address is opened directly. It has to bring everything along.

PDF files are shown page by page as images, because the viewers of browsers don't
work in a window on tablets. They can be locked for readers like the solutions of tasks.

Material for all buckets is in that folder of the bucket with the Typst packages.
Like those, everybody may use it, whoever may see that bucket.
'''

from fastapi import APIRouter, Depends, HTTPException, Path, Query
from fastapi.responses import FileResponse, Response

from .. import config
from ..auth import can_read_source, check_access, get_current_user
from ..dependencies import get_bucket_service, get_compiler_service, get_file_service, \
    get_page_images
from ..services.bucket import BucketService
from ..services.compiler import CompilerService
from ..services.file import MATERIAL_DIR, FileService
from ..services.page_images import PageImages, media_type

SUFFIX = '.html'
PDF = '.pdf'
FOLDER = f'{MATERIAL_DIR}/'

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
    '''Simulations and PDF files that can be used in all buckets.'''
    slug = _shared_slug(buckets)
    return {'bucket': slug, 'paths': [
        entry.path for entry in files.list(slug)
        if entry.type == 'file' and entry.path.startswith(FOLDER) and entry.path.endswith((SUFFIX, PDF))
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


# ── PDF files ──


def _pdf(
    slug: str, path: str,
    user=Depends(get_current_user),
    buckets: BucketService = Depends(get_bucket_service),
    files: FileService = Depends(get_file_service),
):
    '''A PDF file the user may see.'''
    bucket = buckets.get(slug)
    if bucket is None:
        raise HTTPException(404, 'Bucket not found')
    is_material = path.startswith(FOLDER) and '..' not in path.split('/')
    if not is_material or slug != _shared_slug(buckets):
        check_access(user, bucket.access, 'reader', slug)
    target = files.resolve(slug, path) if path.endswith(PDF) else None
    if target is None:
        raise HTTPException(404, 'File not found')
    if not can_read_source(user, bucket.access, slug):
        # The path may lead somewhere else than it looks, e.g. to a deleted file.
        parts = target.relative_to((files.data_dir / slug).resolve()).parts
        if any(part.startswith('.') for part in parts) or files.is_locked(slug, path):
            raise HTTPException(403, 'This file is not open yet.')
    return target


@router.get('/buckets/{slug}/pdf/file/{path:path}')
def read_pdf(target=Depends(_pdf), download: bool = False):
    '''The file itself, to show it in the browser or to keep it.'''
    return FileResponse(
        target, media_type='application/pdf', filename=target.name,
        content_disposition_type='attachment' if download else 'inline',
        headers={'X-Content-Type-Options': 'nosniff'})


@router.get('/buckets/{slug}/pdf/pages/{path:path}')
def list_pdf_pages(slug: str, path: str, target=Depends(_pdf),
                   svc: CompilerService = Depends(get_compiler_service),
                   images: PageImages = Depends(get_page_images)):
    '''Sizes of the pages, and a version that changes with the file.'''
    try:
        pages = svc.pdf_pages(slug, path)
    except RuntimeError as err:
        raise HTTPException(422, str(err)) from err
    images.prepare(slug, path, target)
    return {'pages': pages, 'version': str(target.stat().st_mtime_ns)}


@router.get('/buckets/{slug}/pdf/page/{number}/{path:path}')
def show_pdf_page(slug: str, path: str, number: int = Path(ge=1, le=9999),
                  v: str = Query('', max_length=30), small: bool = False, target=Depends(_pdf),
                  images: PageImages = Depends(get_page_images)):
    '''One page as an image. With a version the browser may keep it.'''
    try:
        image = (images.get_small if small else images.get)(slug, path, target, number)
    except RuntimeError as err:
        raise HTTPException(422, str(err)) from err
    return Response(image, media_type=media_type(image), headers={
        'Cache-Control': 'private, max-age=604800' if v else 'private, no-cache'})
