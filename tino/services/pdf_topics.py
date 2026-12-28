'''The type of PDF files, e.g. Aku: Typst files have a line for it, PDF files don't.

Kept in a hidden file of the bucket, by path. Without an entry the name of the
file tells the type.
'''

import json
import logging
import os
import tempfile
from pathlib import Path
from threading import Lock

logger = logging.getLogger(__name__)

TOPIC_FILE = '.typen.json'


class PdfTopicStore:
    '''Reads and changes the types of all buckets.'''

    def __init__(self, data_dir: Path):
        self._data_dir = data_dir
        self._lock = Lock()

    def all(self, slug: str) -> dict[str, str]:
        '''Short names by path; ``''`` if somebody chose that there is none.'''
        try:
            topics = json.loads((self._data_dir / slug / TOPIC_FILE).read_text(encoding='utf-8'))
        except FileNotFoundError:
            return {}
        except ValueError:
            logger.exception('Ignoring the broken types of PDF files in %s', slug)
            return {}
        return topics if isinstance(topics, dict) else {}

    def _store(self, slug, topics):
        '''Written to a temporary file first, so a crash never leaves half a file.'''
        root = self._data_dir / slug
        handle, name = tempfile.mkstemp(dir=root, prefix='.typen-', suffix='.tmp')
        with os.fdopen(handle, 'w', encoding='utf-8') as file:
            json.dump(topics, file, ensure_ascii=False)
        os.replace(name, root / TOPIC_FILE)

    def set(self, slug: str, path: str, short: str) -> None:
        '''Choose the type of a file.'''
        with self._lock:
            self._store(slug, self.all(slug) | {path: short})

    def move(self, slug: str, path: str, target_slug: str, target_path: str) -> None:
        '''A file or folder was moved: its types go along.'''
        with self._lock:
            topics = self.all(slug)
            moved = {old: short for old, short in topics.items()
                     if old == path or old.startswith(path + '/')}
            if not moved:
                return
            self._store(slug, {old: short for old, short in topics.items() if old not in moved})
            self._store(target_slug, self.all(target_slug) | {
                target_path + old[len(path):]: short for old, short in moved.items()})
