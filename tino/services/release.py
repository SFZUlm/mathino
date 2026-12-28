'''Times from which on readers may see a file, mostly the solution of a task.

They are kept in a hidden file of the bucket. The path counts, whether there is a
file or not: so a time can be set before the solution is uploaded.
'''

import json
import logging
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock

logger = logging.getLogger(__name__)

RELEASE_FILE = '.release.json'


def _now() -> datetime:
    return datetime.now(timezone.utc)


class ReleaseStore:
    '''Reads and changes the times of all buckets.'''

    def __init__(self, data_dir: Path):
        self._data_dir = data_dir
        self._lock = Lock()

    def _load(self, slug: str) -> dict[str, datetime]:
        '''Times that are still to come, by path.'''
        try:
            text = (self._data_dir / slug / RELEASE_FILE).read_text(encoding='utf-8')
            times = {path: datetime.fromisoformat(time) for path, time in json.loads(text).items()}
            now = _now()
            return {path: time for path, time in times.items() if time > now}
        except FileNotFoundError:
            return {}
        except (AttributeError, TypeError, ValueError):
            logger.exception('Ignoring the broken times of release in %s', slug)
            return {}

    def _store(self, slug: str, times: dict[str, datetime]) -> None:
        '''Written to a temporary file first, so a crash never leaves half a file.'''
        root = self._data_dir / slug
        handle, name = tempfile.mkstemp(dir=root, prefix='.release-', suffix='.tmp')
        with os.fdopen(handle, 'w', encoding='utf-8') as file:
            json.dump({path: time.isoformat() for path, time in times.items()}, file, ensure_ascii=False)
        os.replace(name, root / RELEASE_FILE)

    def times(self, slug: str) -> dict[str, datetime]:
        '''Locked paths and until when.'''
        return self._load(slug)

    def set(self, slug: str, path: str, time: datetime | None) -> None:
        '''Lock a path until a time, or open it at once.'''
        with self._lock:
            times = self._load(slug)
            times.pop(path, None)
            if time is not None:
                times[path] = time.astimezone(timezone.utc)
            self._store(slug, times)

    def move(self, slug: str, path: str, target_slug: str, target_path: str) -> None:
        '''A file or folder was moved: its times go along.'''
        with self._lock:
            times = self._load(slug)
            moved = {target_path + old[len(path):]: time for old, time in times.items()
                     if old == path or old.startswith(path + '/')}
            if not moved:
                return
            left = {old: time for old, time in times.items()
                    if old != path and not old.startswith(path + '/')}
            if slug == target_slug:
                self._store(slug, left | moved)
            else:
                # First the new place, so that nothing is open in between.
                self._store(target_slug, self._load(target_slug) | moved)
                self._store(slug, left)
