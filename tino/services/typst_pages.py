'''Sets every Typst file once and keeps its pages, so that they open at once.

Without this Typst runs again for everybody who opens a task, and all others have
to wait meanwhile. Typst tells which files it has read, for example images and
libraries. The pages stay valid until one of them changes. The folder may be
deleted at any time; what is missing is made again.
'''

import asyncio
import gzip
import hashlib
import json
import logging
import os
import shutil
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from .compiler import CompilerService

logger = logging.getLogger(__name__)

# Another number makes all pages new, e.g. after changing how they are made.
_VERSION = 1

_DAY = 86400
_KEEP_SECONDS = 60 * _DAY

# The clock of the files is a little behind the clock of the computer.
_MARGIN_NS = 20_000_000


@dataclass
class _Job:
    task: asyncio.Task
    started: float


def _state(file: Path) -> list[int]:
    '''Changes with everything that happens to a file, also if its date is set back.'''
    stat = file.stat()
    return [stat.st_ctime_ns, stat.st_mtime_ns, stat.st_size]


def _uses_date(files: list[Path]) -> bool:
    return any(file.suffix == '.typ' and b'today' in file.read_bytes() for file in files)


class TypstPages:
    '''Runs Typst beside everything else, a few files at a time, and keeps the pages.'''

    def __init__(self, folder: Path, compiler: CompilerService):
        self.folder = folder
        self.compiler = compiler
        self._jobs: dict[tuple[str, str], _Job] = {}
        self._pool = ThreadPoolExecutor(max(2, min(3, (os.cpu_count() or 1) // 2)), 'typst')
        self._tidied = 0.0

    async def run(self, function, *args):
        '''Do something with Typst without letting anybody else wait.'''
        return await asyncio.get_running_loop().run_in_executor(self._pool, function, *args)

    async def get(self, slug: str, path: str) -> bytes:
        '''``{"pages": [svg, …]}`` as compressed JSON. Raises errors like the compiler.'''
        arrived = time.monotonic()
        key = (slug, path)
        while True:
            if found := await asyncio.to_thread(self._read, slug, path):
                return found
            job = self._jobs.get(key)
            if job is None:
                job = _Job(asyncio.create_task(self.run(self._make, slug, path)), time.monotonic())
                self._jobs[key] = job
                job.task.add_done_callback(lambda task: self._forget(key, task))
            # A whole class opens the same task: it is set once for all of them. But if
            # that began before we came, the file may have changed: then look again.
            is_ours = job.started >= arrived
            try:
                result = await asyncio.shield(job.task)
            except (OSError, RuntimeError):
                if is_ours:
                    raise
            else:
                if is_ours:
                    return result

    def _forget(self, key, task):
        self._jobs.pop(key, None)
        if not task.cancelled():
            # Nobody may be waiting for the result any more.
            task.exception()

    # ── Internal ──

    def _target(self, slug, path):
        return self.folder / hashlib.sha256(f'{slug}/{path}'.encode()).hexdigest()[:40]

    def _tools(self):
        '''Changes with another version of Typst and with other fonts.'''
        typst = shutil.which('typst')
        fonts = self.compiler.font_dir
        files = sorted(fonts.iterdir()) if fonts and fonts.is_dir() else []
        return [_VERSION, _state(Path(typst))[1:] if typst else None, [[file.name, *_state(file)] for file in files]]

    def _read(self, slug, path):
        target = self._target(slug, path)
        try:
            with target.open('rb') as file:
                about = json.loads(file.readline())
                if about['day'] not in (None, date.today().isoformat()) or about['tools'] != self._tools() \
                        or any(_state(Path(name)) != state for name, state in about['files'].items()):
                    return None
                pages = file.read()
            if time.time() - target.stat().st_mtime > _DAY:
                os.utime(target)
            return pages
        except (OSError, KeyError, TypeError, ValueError):
            return None

    def _make(self, slug, path):
        began = time.time_ns() - _MARGIN_NS
        tools = self._tools()
        pages, files = self.compiler.compile_svg_and_files(slug, path)
        result = gzip.compress(json.dumps({'pages': pages}, ensure_ascii=False).encode('utf-8'), 6)
        try:
            states = {str(file): _state(file) for file in files}
            # Something changed in the meantime: this result is not for keeping.
            if files and all(max(state[:2]) < began for state in states.values()):
                day = date.today().isoformat() if _uses_date(files) else None
                self._store(self._target(slug, path), {'day': day, 'files': states, 'tools': tools}, result)
        except OSError as err:
            logger.warning('The pages of %s/%s are not kept: %s', slug, path, err)
        return result

    def _store(self, target, about, pages):
        self.folder.mkdir(parents=True, exist_ok=True)
        handle, name = tempfile.mkstemp(dir=self.folder, suffix='.tmp')
        try:
            with os.fdopen(handle, 'wb') as file:
                file.write(json.dumps(about, ensure_ascii=False).encode('utf-8') + b'\n')
                file.write(pages)
            os.replace(name, target)
        except BaseException:
            Path(name).unlink(missing_ok=True)
            raise
        if time.time() - self._tidied > _DAY:
            self._tidied = time.time()
            self._tidy()

    def _tidy(self):
        '''Delete what nobody has opened for a long time.'''
        for file in self.folder.iterdir():
            if time.time() - file.stat().st_mtime > _KEEP_SECONDS:
                file.unlink(missing_ok=True)
