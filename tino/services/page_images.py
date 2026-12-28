'''Keeps the pages of PDF files as small images, so that they open at once.

Drawing a page takes a moment, and without this it happens again for every user.
The images are named after the content of the file: they stay valid if it is moved
or restored, and a changed file gets new ones. The folder may be deleted at any
time; what is missing is drawn again.
'''

import hashlib
import io
import logging
import os
import queue
import shutil
import tempfile
import time
from collections.abc import Callable
from functools import lru_cache
from pathlib import Path
from threading import Lock, Thread

from PIL import Image

from .compiler import CompilerService

logger = logging.getLogger(__name__)

# Another number makes all images new, e.g. after changing how they are made.
_VERSION = 1

# Photos are smaller with a little loss; drawings are kept exactly.
_MAX_EXACT_BYTES = 1_200_000
_PHOTO_QUALITY = 88

_SMALL_SIZE = 640

_KEEP_SECONDS = 60 * 86400
_DAY = 86400


@lru_cache(maxsize=256)
def _digest(path: Path, _modified: int, _size: int) -> str:
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()[:40]


def _shrink(png: bytes) -> bytes:
    '''The same picture as WebP, or as it is if that isn't possible or not smaller.'''
    try:
        with Image.open(io.BytesIO(png)) as image:
            picture = image.convert('RGB')
        result = io.BytesIO()
        picture.save(result, 'WEBP', lossless=True, quality=50, method=2)
        if result.tell() > _MAX_EXACT_BYTES:
            result = io.BytesIO()
            picture.save(result, 'WEBP', quality=_PHOTO_QUALITY, method=2)
    except (OSError, ValueError, Image.DecompressionBombError) as err:
        logger.warning('Page stays a PNG image: %s', err)
        return png
    return min(result.getvalue(), png, key=len)


def media_type(image: bytes) -> str:
    '''Type of an image made here.'''
    return 'image/webp' if image[:4] == b'RIFF' else 'image/png'


class PageImages:
    '''Draws pages of PDF files once and keeps them.'''

    def __init__(self, folder: Path, compiler: CompilerService, is_on: Callable[[], bool]):
        self.folder = folder
        self.compiler = compiler
        self.is_on = is_on
        self._locks: dict[tuple, Lock] = {}
        self._guard = Lock()
        self._queue: queue.Queue = queue.Queue()
        self._worker: Thread | None = None

    def get(self, slug: str, path: str, source: Path, number: int) -> bytes:
        '''A page as an image. Raises RuntimeError like the compiler.'''
        if not self.is_on():
            return self.compiler.pdf_page(slug, path, number)
        target = self._target(source, number)
        if image := self._read(target):
            return image
        key = (target.parent.name, number)
        with self._guard:
            lock = self._locks.setdefault(key, Lock())
        # A whole class opens the same page: only the first one has it drawn.
        with lock:
            try:
                return self._read(target) or self._draw(slug, path, target, number)
            finally:
                with self._guard:
                    self._locks.pop(key, None)

    def get_small(self, slug: str, path: str, source: Path, number: int) -> bytes:
        '''A page as a small image, to show many of them at once.'''
        target = self._target(source, number)
        target = target.with_name(f'{target.name}-klein')
        if image := self.is_on() and self._read(target):
            return image
        with Image.open(io.BytesIO(self.get(slug, path, source, number))) as page:
            page.thumbnail((_SMALL_SIZE, _SMALL_SIZE))
            result = io.BytesIO()
            page.convert('RGB').save(result, 'WEBP', quality=80)
        self._store(target, result.getvalue())
        return result.getvalue()

    def prepare(self, slug: str, path: str, source: Path) -> None:
        '''Draw all pages in the background, one after the other.'''
        if not self.is_on():
            return
        with self._guard:
            if self._worker is None:
                self._worker = Thread(target=self._work, name='page-images', daemon=True)
                self._worker.start()
        self._queue.put((slug, path, source))

    def clear(self) -> None:
        '''Delete all images.'''
        shutil.rmtree(self.folder, ignore_errors=True)

    # ── Internal ──

    def _work(self):
        while True:
            slug, path, source = self._queue.get()
            try:
                self._tidy()
                for number in range(1, len(self.compiler.pdf_pages(slug, path)) + 1):
                    if not self.is_on():
                        break
                    self._make_small(slug, path, source, number)
            except (OSError, RuntimeError) as err:
                logger.info('Pages of %s/%s are not prepared: %s', slug, path, err)
            except Exception:  # pylint: disable=broad-exception-caught
                logger.exception('Pages of %s/%s could not be prepared', slug, path)
            finally:
                self._queue.task_done()

    def _make_small(self, slug, path, source, number):
        target = self._target(source, number)
        if (self._read(target) or b'')[:4] == b'RIFF':
            return
        # This takes longer than drawing, so nobody has to wait for it.
        self._store(target, _shrink(self.get(slug, path, source, number)))

    def _target(self, source, number):
        stat = source.stat()
        name = f'{_digest(source, stat.st_mtime_ns, stat.st_size)}-{_VERSION}'
        return self.folder / name / str(number)

    @staticmethod
    def _read(target):
        try:
            image = target.read_bytes()
            if time.time() - target.parent.stat().st_mtime > _DAY:
                os.utime(target.parent)
            return image
        except OSError:
            return None

    def _draw(self, slug, path, target, number):
        image = self.compiler.pdf_page(slug, path, number)
        self._store(target, image)
        return image

    def _store(self, target, image):
        if not self.is_on():
            return
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            handle, name = tempfile.mkstemp(dir=target.parent)
            with os.fdopen(handle, 'wb') as file:
                file.write(image)
            os.replace(name, target)
        except OSError as err:
            logger.warning('Page %s is not kept: %s', target, err)

    def _tidy(self):
        '''Delete what nobody has opened for a long time.'''
        if not self.folder.is_dir():
            return
        for folder in self.folder.iterdir():
            if time.time() - folder.stat().st_mtime > _KEEP_SECONDS:
                shutil.rmtree(folder, ignore_errors=True)
