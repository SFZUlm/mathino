'''REST endpoints for file CRUD within a bucket's working tree.'''

import asyncio
import logging
import re

from fastapi import APIRouter, Depends, Form, HTTPException, UploadFile
from fastapi.params import File
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from .. import settings
from ..auth import check_access
from ..collab import CollabManager
from ..dependencies import get_bucket_service, get_collab_manager, get_file_service, \
    get_notifier, get_page_images, require_editor, require_global_admin, require_reader, require_viewer, source_access
from ..models import FileCreate, FileEntry, FileOrder, FileRelease, FileSave, \
    FileTopic, FileTransfer, PdfSplit, User
from ..services import pdf_split, word
from ..services.bucket import BucketService
from ..services.file import FileService, is_pdf_content
from ..services.page_images import PageImages

logger = logging.getLogger(__name__)

_ACTIVE_SUFFIXES = {'.htm', '.html', '.svg', '.xhtml', '.xml'}

router = APIRouter(prefix='/api/buckets/{slug}/files', tags=['files'])


@router.get('', response_model=list[FileEntry], response_model_exclude_none=True)
async def list_files(
    slug: str,
    user=Depends(require_reader),
    source: bool = Depends(source_access),
    svc: FileService = Depends(get_file_service),
):
    '''List all files and directories in a bucket (excludes .git and .meta.yml).

    Readers only get the documents, simulations and PDF files, the only files they can
    open. They don't hear of PDF files that are still locked.
    '''
    logger.debug('Listing files for %s (user: %s)', slug, user.username)
    files = svc.list_ordered(slug)
    return files if source else [
        entry for entry in files if entry.type == 'file' and (
            entry.path.endswith(('.typ', '.html'))
            or (entry.path.endswith('.pdf') and not entry.release))
    ]


@router.get('/download')
async def download_zip(
    slug: str,
    user=Depends(require_global_admin),
    svc: FileService = Depends(get_file_service),
):
    '''Download all source files in the bucket as a ZIP archive (admin only).'''
    logger.info('Downloading ZIP for %s (user: %s)', slug, user.username)
    zip_path = svc.zip(slug)

    if zip_path is None:
        raise HTTPException(404, 'Bucket not found')

    return FileResponse(
        zip_path,
        filename=f'{slug}.zip',
        media_type='application/zip',
        background=BackgroundTask(zip_path.unlink, missing_ok=True),
    )


@router.get('/raw/{path:path}')
async def raw_file(
    slug: str, path: str,
    user=Depends(require_viewer),
    svc: FileService = Depends(get_file_service),
):
    '''Serve a file's raw content (for images, binary previews, etc.).'''
    logger.debug('Serving raw file %s/%s (user: %s)', slug, path, user.username)
    target = svc.resolve(slug, path)

    if target is None:
        raise HTTPException(404, 'File not found')

    # Files with scripts must not run with the session of the user.
    is_active = target.suffix.lower() in _ACTIVE_SUFFIXES
    return FileResponse(target, headers={'Content-Security-Policy': 'sandbox'} if is_active else None)


@router.get('/{path:path}')
async def read_file(
    slug: str, path: str,
    user=Depends(require_viewer),
    svc: FileService = Depends(get_file_service),
):
    '''Read a single file's content by path.'''
    logger.debug('Reading file %s/%s (user: %s)', slug, path, user.username)
    result = svc.read(slug, path)

    if result is None:
        raise HTTPException(404, 'File not found')

    return {'path': path, **result}


@router.post('', status_code=201)
async def create_file(
    slug: str, body: FileCreate,
    user=Depends(require_editor),
    svc: FileService = Depends(get_file_service),
    buckets: BucketService = Depends(get_bucket_service),
):
    '''Create a new file in the bucket. Fails if the file already exists.

    An empty Typst file starts with a line for its type if the name tells it.
    '''
    content = body.content
    if not content and body.path.endswith('.typ'):
        topics = settings.for_bucket(settings.load(), buckets.get(slug)).topics
        content = settings.with_known_topic('', body.path, topics)
    if not svc.create(slug, body.path, content):
        logger.warning(
            'File creation rejected for %s/%s (exists or invalid path) (user: %s)',
            slug, body.path, user.username,
        )
        raise HTTPException(409, 'File already exists or invalid path')

    logger.info('File created: %s/%s (user: %s)', slug, body.path, user.username)
    await get_notifier().notify(slug)
    return {'path': body.path}


@router.put('/{path:path}')
async def save_file(
    slug: str, path: str, body: FileSave,
    user=Depends(require_editor),
    svc: FileService = Depends(get_file_service),
    collab: CollabManager = Depends(get_collab_manager),
):
    '''Overwrite a file's content (used by manual save and auto-save).

    Unless the web editor saves it, editors that have the file open get the new
    content. Else they would write their old one back later.
    '''
    modified = svc.write(slug, path, body.content)

    if not modified:
        logger.warning(
            'File save rejected for %s/%s (invalid path) (user: %s)',
            slug, path, user.username,
        )
        raise HTTPException(400, 'Invalid path')

    if not body.live:
        await collab.reload_rooms(slug, [path])

    return {'path': path, 'modified': modified}


@router.post('/upload', status_code=201)
async def upload_files(
    slug: str,
    files: list[UploadFile] = File(...),
    prefix: str = '',
    unique: bool = False,
    user=Depends(require_editor),
    svc: FileService = Depends(get_file_service),
    collab: CollabManager = Depends(get_collab_manager),
    images: PageImages = Depends(get_page_images),
):
    '''Upload one or more binary/text files via multipart form data. ZIP files are extracted.

    With *unique*, a file never replaces another one of the same name; it gets a
    numbered name instead. The response lists the names actually used.
    '''
    uploaded = []

    for file in files:
        data = await file.read()

        if file.filename and file.filename.lower().endswith('.zip'):
            extracted = svc.unzip(slug, data, prefix)
            uploaded.extend(extracted)
        else:
            path = f'{prefix}/{file.filename}' if prefix else file.filename

            if unique:
                path = svc.unique_path(slug, path, data)

            if not svc.upload(slug, path, data):
                logger.warning(
                    'Upload rejected for %s/%s (invalid path) (user: %s)',
                    slug, path, user.username,
                )
                raise HTTPException(400, f'Invalid path: {path}')

            uploaded.append(path)

    await collab.reload_rooms(slug, uploaded)
    for path in uploaded:
        if path.endswith('.pdf') and (source := svc.resolve(slug, path)):
            images.prepare(slug, path, source)
    logger.info('Uploaded %d file(s) to %s (user: %s)', len(uploaded), slug, user.username)
    await get_notifier().notify(slug)
    return {'uploaded': uploaded}


@router.post('/word', status_code=201)
async def convert_word(
    slug: str,
    file: UploadFile = File(...),
    name: str = Form(..., max_length=200),
    kind: str = Form(word.TASK),
    topic: str = Form(''),
    original: bool = Form(False),
    user=Depends(require_editor),
    svc: FileService = Depends(get_file_service),
):
    '''Turn a Word document into a Typst file. The document itself is not kept.

    Nothing is ever replaced: the name has to be free, and images get other names
    if theirs are taken.
    '''
    base = '/'.join(part.strip() for part in re.sub(r'[\\#?%:*"<>|]', '-', name).split('/'))
    chosen = settings.load()
    known = next((item.name for item in chosen.topics if item.short == topic), '')
    if kind not in word.SUFFIXES or any(part[:1] in ('', '.') for part in base.split('/')) \
            or (topic and not known):
        raise HTTPException(400, 'Invalid name, kind or type of task')
    path = base + word.SUFFIXES[kind]
    if svc.resolve(slug, path):
        raise HTTPException(409, 'There is already a file of this name')

    data = await file.read(word.MAX_BYTES + 1)
    try:
        result = await asyncio.to_thread(word.convert, data, base, kind, known,
                                         header=chosen.word.header, original=original)
    except word.WordError as err:
        raise HTTPException(422, str(err)) from err

    source = settings.with_topic(result.source, path, topic, chosen.topics) if topic else result.source
    for image, content in result.images.items():
        target = svc.unique_path(slug, f'{word.IMAGE_DIR}/{image}', content)
        svc.upload(slug, target, content)
        source = source.replace(f'"/{word.IMAGE_DIR}/{image}"', f'"/{target}"')
    if not svc.create(slug, path, source):
        raise HTTPException(409, 'There is already a file of this name')

    logger.info('Word document converted to %s/%s (user: %s)', slug, path, user.username)
    await get_notifier().notify(slug)
    return {'path': path, 'images': len(result.images), 'parts': result.parts, 'notes': result.notes}


@router.post('/mkdir', status_code=201)
async def create_dir(
    slug: str, body: dict,
    user=Depends(require_editor),
    svc: FileService = Depends(get_file_service),
):
    '''Create an empty directory in the bucket.'''
    if not svc.create_dir(slug, body['path']):
        logger.warning(
            'Directory creation rejected for %s/%s (exists or invalid path) (user: %s)',
            slug, body['path'], user.username,
        )
        raise HTTPException(409, 'Directory already exists or invalid path')

    await get_notifier().notify(slug)
    return {'path': body['path']}


@router.post('/order', status_code=204)
async def order_files(
    slug: str, body: FileOrder,
    user=Depends(require_editor),
    svc: FileService = Depends(get_file_service),
):
    '''Change the order in a folder for everybody.'''
    if not svc.set_order(slug, body.folder, body.names):
        raise HTTPException(404, 'Folder not found')

    logger.info('Order changed in %s/%s (user: %s)', slug, body.folder, user.username)
    await get_notifier().notify(slug)


@router.post('/release', status_code=204)
async def release_file(
    slug: str, body: FileRelease,
    user=Depends(require_editor),
    svc: FileService = Depends(get_file_service),
):
    '''Lock a document for readers until a time, or open it at once.'''
    parts = body.path.split('/')
    if not body.path.endswith(('.typ', '.pdf')) or any(part[:1] in ('', '.') for part in parts):
        raise HTTPException(400, 'Only documents and PDF files can be locked')

    svc.releases.set(slug, body.path, body.time)
    logger.info('%s/%s is open from %s on (user: %s)', slug, body.path, body.time or 'now', user.username)
    await get_notifier().notify(slug)


@router.post('/topic', status_code=204)
async def set_topic(
    slug: str, body: FileTopic,
    user=Depends(require_editor),
    svc: FileService = Depends(get_file_service),
    buckets: BucketService = Depends(get_bucket_service),
    collab: CollabManager = Depends(get_collab_manager),
):
    '''Write the topic of a document into its source; that of a PDF file is kept beside it.'''
    topics = settings.for_bucket(settings.load(), buckets.get(slug)).topics
    is_pdf = is_pdf_content(body.path)
    if not (is_pdf or body.path.endswith('.typ')) or (
            body.topic and body.topic not in {topic.short for topic in topics}):
        raise HTTPException(400, 'Unknown topic or not a document')
    if is_pdf and svc.resolve(slug, body.path):
        svc.pdf_topics.set(slug, body.path, body.topic)
        await get_notifier().notify(slug)
    elif is_pdf or not svc.resolve(slug, body.path) or not await collab.change(
            slug, body.path,
            lambda source: settings.with_topic(source, body.path, body.topic, topics)):
        raise HTTPException(404, 'File not found')

    logger.info('Topic of %s/%s: %s (user: %s)', slug, body.path, body.topic or '-', user.username)


@router.post('/split', status_code=201)
async def split_pdf(
    slug: str, body: PdfSplit,
    user=Depends(require_editor),
    svc: FileService = Depends(get_file_service),
    buckets: BucketService = Depends(get_bucket_service),
    images: PageImages = Depends(get_page_images),
):
    '''Cut a PDF file into several ones. Nothing is ever replaced.'''
    source = svc.resolve(slug, body.path) if body.path.endswith('.pdf') else None
    if source is None:
        raise HTTPException(404, 'File not found')
    folder = body.path.rpartition('/')[0]
    names = [part.name.strip() for part in body.parts]
    known = {'', *(topic.short for topic in settings.for_bucket(settings.load(), buckets.get(slug)).topics)}
    if any(not name or name.startswith('.') or re.search(r'[\\/#?%:*"<>|]', name) for name in names) \
            or len({name.casefold() for name in names}) < len(names) \
            or any(part.topic not in known for part in body.parts):
        raise HTTPException(400, 'Every part needs a name of its own')
    paths = [f'{folder}/{name}.pdf' if folder else f'{name}.pdf' for name in names]
    if any(svc.resolve(slug, path) and (body.keep or path != body.path) for path in paths):
        raise HTTPException(409, 'There is already a file of this name')
    try:
        contents = await asyncio.to_thread(pdf_split.split, source, [part.first for part in body.parts])
    except ValueError as err:
        raise HTTPException(422, str(err)) from err

    until = svc.releases.times(slug).get(body.path)
    if not body.keep:
        svc.delete(slug, body.path, user.username)
    for path, part, content in zip(paths, body.parts, contents, strict=True):
        # Locked and typed first, so that nobody sees a part too early.
        if until:
            svc.releases.set(slug, path, until)
        if is_pdf_content(path):
            svc.pdf_topics.set(slug, path, part.topic)
        svc.upload(slug, path, content)
        images.prepare(slug, path, svc.resolve(slug, path))
    logger.info('Split %s/%s into %d parts (user: %s)', slug, body.path, len(paths), user.username)
    await get_notifier().notify(slug)
    return {'paths': paths}


@router.post('/rename')
async def rename_file(
    slug: str, body: dict,
    user=Depends(require_editor),
    svc: FileService = Depends(get_file_service),
    collab: CollabManager = Depends(get_collab_manager),
):
    '''Rename/move a single file.'''
    async with collab.lock_path(slug, body['old_path'], flush=True):
        if not svc.rename(slug, body['old_path'], body['new_path']):
            logger.warning(
                'Rename rejected for %s: %s -> %s (invalid path or target exists) (user: %s)',
                slug, body['old_path'], body['new_path'], user.username,
            )
            raise HTTPException(400, 'Invalid path or target exists')

    logger.info(
        'File renamed: %s/%s -> %s (user: %s)',
        slug, body['old_path'], body['new_path'], user.username,
    )
    await get_notifier().notify(slug)
    return {'old_path': body['old_path'], 'new_path': body['new_path']}


@router.post('/rename-dir')
async def rename_dir(
    slug: str, body: dict,
    user=Depends(require_editor),
    svc: FileService = Depends(get_file_service),
    collab: CollabManager = Depends(get_collab_manager),
):
    '''Rename/move a directory and all its contents.'''
    await collab.evict_under(slug, body['old_path'], flush=True)
    affected = svc.rename_dir(slug, body['old_path'], body['new_path'])

    if affected is None:
        logger.warning(
            'Directory rename rejected for %s: %s -> %s (user: %s)',
            slug, body['old_path'], body['new_path'], user.username,
        )
        raise HTTPException(400, 'Invalid path or target exists')

    logger.info(
        'Directory renamed: %s/%s -> %s (user: %s)',
        slug, body['old_path'], body['new_path'], user.username,
    )
    await get_notifier().notify(slug)
    return {'affected': affected}


@router.post('/transfer')
async def transfer(
    slug: str, body: FileTransfer,
    user: User = Depends(require_editor),
    svc: FileService = Depends(get_file_service),
    buckets: BucketService = Depends(get_bucket_service),
    collab: CollabManager = Depends(get_collab_manager),
):
    '''Move a file or directory into another bucket (editor role needed on both).'''
    target = buckets.get(body.target_bucket)

    if not target:
        raise HTTPException(404, 'Target bucket not found')

    check_access(user, target.access, 'editor', target.slug)

    if target.slug == slug:
        raise HTTPException(400, 'Source and target bucket are the same')

    await collab.evict_under(slug, body.path, flush=True)
    async with collab.lock_path(slug, body.path, flush=True), \
            collab.lock_path(target.slug, body.target_path):
        moved = svc.transfer(slug, body.path, target.slug, body.target_path)

    if not moved:
        logger.warning(
            'Transfer rejected: %s/%s -> %s/%s (user: %s)',
            slug, body.path, target.slug, body.target_path, user.username,
        )
        raise HTTPException(409, 'Source not found or target already exists')

    logger.info('Transferred %s/%s -> %s/%s (user: %s)',
                slug, body.path, target.slug, body.target_path, user.username)
    await get_notifier().notify(slug)
    await get_notifier().notify(target.slug)
    return {'bucket': target.slug, 'path': body.target_path}


@router.delete('/dir/{path:path}', status_code=204)
async def delete_dir(
    slug: str, path: str,
    user=Depends(require_editor),
    svc: FileService = Depends(get_file_service),
    collab: CollabManager = Depends(get_collab_manager),
):
    '''Move a directory with all its contents to the trash.'''
    await collab.evict_under(slug, path, flush=True)
    if svc.delete_dir(slug, path, user.username) is None:
        logger.warning(
            'Directory deletion rejected for %s/%s (not found) (user: %s)',
            slug, path, user.username,
        )
        raise HTTPException(404, 'Directory not found')

    logger.info('Directory deleted: %s/%s (user: %s)', slug, path, user.username)
    await get_notifier().notify(slug)


@router.delete('/{path:path}', status_code=204)
async def delete_file(
    slug: str, path: str,
    user=Depends(require_editor),
    svc: FileService = Depends(get_file_service),
    collab: CollabManager = Depends(get_collab_manager),
):
    '''Move a file to the trash of the bucket.'''
    async with collab.lock_path(slug, path, flush=True):
        if not svc.delete(slug, path, user.username):
            logger.warning(
                'File deletion rejected for %s/%s (not found) (user: %s)',
                slug, path, user.username,
            )
            raise HTTPException(404, 'File not found')

    logger.info('File deleted: %s/%s (user: %s)', slug, path, user.username)
    await get_notifier().notify(slug)
