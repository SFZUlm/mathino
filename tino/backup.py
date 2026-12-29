'''Every night a backup of everything MATHINO has: buckets, settings, traffic lights.

There are three: the last night, about the last week, and an older one. So a
mistake that is only noticed after some weeks can still be undone. They are on
the same disk unless ``TINO_BACKUP_DIR`` says otherwise.
'''

import asyncio
import logging
import os
import shutil
import tempfile
import zipfile
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import APIRouter, Depends

from . import config
from .dependencies import get_page_images, get_typst_pages, require_global_admin
from .services.trash import TRASH_DIR

logger = logging.getLogger(__name__)

router = APIRouter(prefix='/api/backup', tags=['backup'])

NIGHT, WEEK, OLDER = NAMES = ('letzte-nacht.zip', 'letzte-woche.zip', 'aelter.zip')
_HOUR = 2                              # UTC, so 3 or 4 o'clock in Germany
_FIRST_WAIT = 60                       # seconds after the start
_WAIT = 600
_PACKED = {'.gif', '.gz', '.jpeg', '.jpg', '.pdf', '.png', '.webp', '.woff2', '.zip'}


def folder() -> Path:
    return config.TINO_BACKUP_DIR


def _time(name: str) -> datetime | None:
    try:
        return datetime.fromtimestamp((folder() / name).stat().st_mtime, timezone.utc)
    except FileNotFoundError:
        return None


def is_due(now: datetime) -> bool:
    '''Whether there is no backup since the last night.'''
    night = now.replace(hour=_HOUR, minute=0, second=0, microsecond=0)
    if night > now:
        night -= timedelta(days=1)
    last = _time(NIGHT)
    return last is None or last < night


def _files():
    '''Every file with its name in the backup, without pages that can be made again.'''
    skipped = {folder().resolve(), get_page_images().folder.resolve(), get_typst_pages().folder.resolve()}
    roots = [(config.TINO_DATA_DIR, '')]
    for root, name in ((config.TINO_BUCKET_DIR, 'buckets'), (config.TINO_PACKAGE_DIR, 'packages'),
                       (config.TINO_FONT_DIR, 'fonts')):
        if not any(root.resolve().is_relative_to(other.resolve()) for other, _ in roots):
            roots.append((root, name))
    for root, name in roots:
        for path, folders, files in os.walk(root):
            here = Path(path)
            folders[:] = [item for item in folders if item != TRASH_DIR and (here / item).resolve() not in skipped]
            for item in files:
                file = here / item
                if not item.endswith('.tmp') and file.is_file():
                    yield file, Path(name) / file.relative_to(root)


def _write(files, target: str) -> None:
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED, strict_timestamps=False) as archive:
        for file, name in files:
            packed = zipfile.ZIP_STORED if file.suffix.lower() in _PACKED else zipfile.ZIP_DEFLATED
            # Things may be deleted or renamed in the meantime.
            with suppress(FileNotFoundError):
                archive.write(file, name, packed)
    with zipfile.ZipFile(target) as archive:
        if broken := archive.testzip():
            raise OSError(f'{broken} is broken in the backup')
    with open(target, 'rb') as written:
        os.fsync(written.fileno())


def _move_on(now: datetime) -> None:
    '''The last backup becomes the one of the last week if that is old enough, and so on.'''
    night, week, older = (_time(name) for name in NAMES)
    if night is None or (week and now - week < timedelta(days=7)):
        return
    if week and (older is None or now - older >= timedelta(days=28)):
        os.replace(folder() / WEEK, folder() / OLDER)
    os.replace(folder() / NIGHT, folder() / WEEK)


def make(now: datetime | None = None) -> bool:
    '''Make a backup. Returns False if there is not enough space for it.'''
    folder().mkdir(parents=True, exist_ok=True)
    for left in folder().glob('*.tmp'):
        left.unlink(missing_ok=True)
    files = list(_files())
    size = 0
    for file, _ in files:
        with suppress(FileNotFoundError):
            size += file.stat().st_size
    if shutil.disk_usage(folder()).free < size * 1.2:
        logger.error('No backup: not enough space in %s', folder())
        return False
    handle, name = tempfile.mkstemp(dir=folder(), suffix='.tmp')
    os.close(handle)
    try:
        _write(files, name)
        now = now or datetime.now(timezone.utc)
        os.utime(name, (now.timestamp(), now.timestamp()))
        _move_on(now)
        os.replace(name, folder() / NIGHT)
    except BaseException:
        Path(name).unlink(missing_ok=True)
        raise
    logger.info('Backup of %d files made', len(files))
    return True


async def _every_night():
    await asyncio.sleep(_FIRST_WAIT)
    while True:
        try:
            if is_due(datetime.now(timezone.utc)):
                await asyncio.to_thread(make)
        except Exception:  # pylint: disable=broad-exception-caught
            logger.exception('The backup failed')
        await asyncio.sleep(_WAIT)


@asynccontextmanager
async def running():
    '''Make backups as long as MATHINO runs.'''
    task = asyncio.create_task(_every_night())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


@router.get('')
def state(_user=Depends(require_global_admin)):
    '''The backups there are, the latest first, and whether one is missing.'''
    times = sorted((time for name in NAMES if (time := _time(name))), reverse=True)
    return {
        'is_late': not times or datetime.now(timezone.utc) - times[0] > timedelta(hours=36),
        'size': sum((folder() / name).stat().st_size for name in NAMES if _time(name)),
        'times': [time.isoformat() for time in times],
    }
