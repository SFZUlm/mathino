'''Keeps images and other files found when a Typst file moves to another folder.

A path like ``bilder/x.svg`` is looked for beside the file. After moving the file
it leads nowhere, so it is written from the bucket on: ``/bilder/x.svg``.
'''

import logging
import re
from collections.abc import Iterable
from pathlib import Path

from .. import safe_file

logger = logging.getLogger(__name__)

# Links on a page are not files for Typst; MATHINO finds those in any folder.
_TEXT = re.compile(r'(?P<link>\blink\(\s*)?"(?P<path>[^"\\\n]{1,300})"')
_FILE = re.compile(r'(?!/|@)(?!\w+:)(?:[^:*?<>|]*\.\w{1,8}|[^:*?<>|]+/)')


def _place(root: Path, folder: Path, path: str) -> Path | None:
    '''Where a path leads from a folder, if there is such a file or folder in the bucket.'''
    target = (folder / path).resolve()
    if not target.is_relative_to(root) or target == root:
        return None
    return target if (target.is_dir() if path.endswith('/') else target.is_file()) else None


def correct(root: Path, file: Path, folders: Iterable[Path]) -> int:
    '''Correct the paths in a Typst file that lead nowhere, but did from one of the *folders*.

    Returns how many were changed. Paths that are fine stay as they are.
    '''
    root = root.resolve()
    folders = list(folders)
    try:
        source = file.read_bytes().decode('utf-8')
    except (OSError, UnicodeDecodeError):
        return 0
    count = 0

    def replace(match):
        nonlocal count
        path = match['path']
        if match['link'] or not _FILE.fullmatch(path) or _place(root, file.parent, path):
            return match[0]
        found = next(filter(None, (_place(root, folder, path) for folder in folders)), None)
        if found is None:
            return match[0]
        count += 1
        return f'"/{found.relative_to(root).as_posix()}{"/" if path.endswith("/") else ""}"'

    text = _TEXT.sub(replace, source)
    if count:
        safe_file.write(file, text.encode('utf-8'))
        logger.info('Corrected %d path(s) in %s', count, file)
    return count
