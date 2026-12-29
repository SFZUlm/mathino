'''REST endpoints for compiling Typst files to SVG or PDF.'''

import gzip
import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response
from starlette.background import BackgroundTask

from ..dependencies import get_compiler_service, get_file_service, get_typst_pages, require_reader, require_viewer, source_access
from ..services.compiler import CompileError, CompilerService
from ..services.file import FileService
from ..services.typst_pages import TypstPages

logger = logging.getLogger(__name__)

router = APIRouter(prefix='/api/buckets/{slug}/compile', tags=['compile'])


def _check_target(slug: str, path: str, source: bool, files: FileService) -> None:
    '''Restrict readers to ``.typ`` files that are not locked.

    Typst renders any text file as markup, so compiling e.g. a data file would
    otherwise hand its raw content to a reader.
    '''
    if not source and not path.endswith('.typ'):
        raise HTTPException(403, 'viewer role required')
    if not source and files.is_locked(slug, path):
        raise HTTPException(403, 'This solution is not open yet.')


def _compile_failed(exc: RuntimeError, source: bool = True) -> HTTPException:
    '''Build the 422 response for a failed compile.

    Compiler errors can quote the source, so readers only get a generic message.
    '''
    if not source:
        return HTTPException(422, 'This document cannot be displayed right now.')

    if not isinstance(exc, CompileError):
        return HTTPException(422, str(exc))

    return HTTPException(422, detail={
        'message': str(exc),
        'diagnostics': exc.diagnostics,
    })


@router.get('/pdf/{path:path}')
async def compile_pdf(
    slug: str, path: str,
    crop: Annotated[int, Query(ge=0, le=10)] = 0,
    user=Depends(require_reader),
    source: bool = Depends(source_access),
    svc: CompilerService = Depends(get_compiler_service),
    files: FileService = Depends(get_file_service),
    typst: TypstPages = Depends(get_typst_pages),
):
    '''Compile a .typ file and return the PDF, enlarged by cutting ``crop`` percent of margin.'''
    logger.info('Compiling PDF for %s/%s (user: %s)', slug, path, user.username)
    _check_target(slug, path, source, files)
    try:
        pdf_path = await typst.run(svc.compile_pdf, slug, path, crop / 100)
        filename = path.rsplit('/', maxsplit=1)[-1].replace('.typ', '.pdf')

        return FileResponse(
            pdf_path,
            filename=filename,
            media_type='application/pdf',
            background=BackgroundTask(pdf_path.unlink, missing_ok=True),
        )

    except FileNotFoundError as exc:
        raise HTTPException(404, 'File not found') from exc

    except RuntimeError as exc:
        raise _compile_failed(exc, source) from exc


@router.get('/svg/{path:path}')
async def compile_svg(
    request: Request, slug: str, path: str,
    user=Depends(require_reader),
    source: bool = Depends(source_access),
    files: FileService = Depends(get_file_service),
    typst: TypstPages = Depends(get_typst_pages),
):
    '''The pages of a .typ file as a list of SVG strings. They are kept until something changes.'''
    logger.debug('Compiling SVG for %s/%s (user: %s)', slug, path, user.username)
    _check_target(slug, path, source, files)
    try:
        pages = await typst.get(slug, path)
        headers = {'Vary': 'Accept-Encoding'}
        if 'gzip' in request.headers.get('accept-encoding', ''):
            headers['Content-Encoding'] = 'gzip'
        else:
            pages = gzip.decompress(pages)
        return Response(pages, media_type='application/json', headers=headers)

    except FileNotFoundError as exc:
        raise HTTPException(404, 'File not found') from exc

    except RuntimeError as exc:
        raise _compile_failed(exc, source) from exc
