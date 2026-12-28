'''Trash of every bucket: deleted files and folders can be put back for some time.

Each thing is in a hidden folder of its own, together with a note on where it was.
The names of these folders are random, so nobody can guess what is in there.
'''

import json
import logging
import re
import secrets
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path

logger = logging.getLogger(__name__)

TRASH_DIR = '.papierkorb'
KEEP_DAYS = 30
_ITEM = 'inhalt'
_NOTE = 'info.json'
_ID = re.compile(r'[0-9a-f]{24}')


def _now() -> datetime:
    return datetime.now(timezone.utc)


class TrashStore:
    '''Keeps what was deleted in the buckets.'''

    def __init__(self, data_dir: Path):
        self._data_dir = data_dir

    def _root(self, slug: str) -> Path:
        return self._data_dir / slug / TRASH_DIR

    def put(self, slug: str, path: str, source: Path, user: str = '') -> str:
        '''Move a file or folder into the trash. Returns its id there.'''
        self._forget_old(slug)
        root = self._root(slug)
        root.mkdir(exist_ok=True)
        # The history of the bucket is no place for things nobody wants.
        ignore = root / '.gitignore'
        if not ignore.exists():
            ignore.write_text('*\n', encoding='utf-8')
        item_id = secrets.token_hex(12)
        folder = root / item_id
        folder.mkdir()
        note = {'path': path, 'type': 'directory' if source.is_dir() else 'file',
                'time': _now().isoformat(), 'user': user}
        # The note first: without it nobody would find the thing again.
        (folder / _NOTE).write_text(json.dumps(note, ensure_ascii=False), encoding='utf-8')
        try:
            source.rename(folder / _ITEM)
        except OSError:
            shutil.rmtree(folder, ignore_errors=True)
            raise
        return item_id

    def _note(self, folder: Path) -> dict | None:
        try:
            note = json.loads((folder / _NOTE).read_text(encoding='utf-8'))
            if not (folder / _ITEM).exists():
                return None
            return {'id': folder.name, 'path': str(note['path']), 'type': str(note['type']),
                    'time': datetime.fromisoformat(note['time']), 'user': str(note.get('user', ''))}
        except (FileNotFoundError, KeyError, NotADirectoryError, TypeError, ValueError):
            return None

    def _notes(self, slug: str) -> list[dict]:
        root = self._root(slug)
        if not root.is_dir():
            return []
        return [note for folder in root.iterdir() if _ID.fullmatch(folder.name)
                and (note := self._note(folder))]

    def _forget_old(self, slug: str) -> None:
        limit = _now() - timedelta(days=KEEP_DAYS)
        for note in self._notes(slug):
            if note['time'] < limit:
                self.remove(slug, note['id'])

    def items(self, slug: str) -> list[dict]:
        '''What is in the trash, the latest first.'''
        self._forget_old(slug)
        return sorted(self._notes(slug), key=lambda note: note['time'], reverse=True)

    def find(self, slug: str, item_id: str) -> tuple[dict, Path] | None:
        '''The note about a thing and where it is now.'''
        if not _ID.fullmatch(item_id):
            return None
        folder = self._root(slug) / item_id
        note = self._note(folder)
        return (note, folder / _ITEM) if note else None

    def remove(self, slug: str, item_id: str) -> bool:
        '''Delete a thing for good.'''
        if not _ID.fullmatch(item_id) or not (self._root(slug) / item_id).is_dir():
            return False
        shutil.rmtree(self._root(slug) / item_id)
        logger.info('Removed %s from the trash of %s', item_id, slug)
        return True

    def empty(self, slug: str) -> int:
        '''Delete everything for good. Returns how many things that were.'''
        return sum(self.remove(slug, note['id']) for note in self._notes(slug))
