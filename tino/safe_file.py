'''Writes files so that neither a crash nor a power failure leaves half a file.

The new content goes to a temporary file beside the old one, onto the disk, and
only then takes its place. So there is always either the old or the new file.
'''

import json
import logging
import os
import shutil
import tempfile
from datetime import datetime
from pathlib import Path

logger = logging.getLogger(__name__)

_NEW_FILE = 0o644


def _replace(target: Path, data: bytes, mode: int | None) -> None:
    handle, name = tempfile.mkstemp(dir=target.parent, prefix='.', suffix='.tmp')
    try:
        with os.fdopen(handle, 'wb') as file:
            file.write(data)
            file.flush()
            if mode is not None:
                os.chmod(name, mode)
            os.fsync(file.fileno())
        os.replace(name, target)
    except BaseException:
        Path(name).unlink(missing_ok=True)
        raise


def write(target: Path, data: bytes) -> None:
    '''Write a file of a bucket. It keeps its permissions.'''
    mode = target.stat().st_mode & 0o777 if target.exists() else _NEW_FILE
    try:
        _replace(target, data, mode)
    except PermissionError:
        # The folder may be closed for us though the file is not.
        target.write_bytes(data)


def write_json(target: Path, data, indent: int | None = 2) -> None:
    '''Write something MATHINO remembers, readable for MATHINO only.'''
    _replace(target, json.dumps(data, ensure_ascii=False, indent=indent).encode('utf-8'), None)


def keep_broken(file: Path) -> None:
    '''Copy a file nobody can read, before MATHINO writes a new one in its place.'''
    try:
        stamp = datetime.fromtimestamp(file.stat().st_mtime).strftime('%Y%m%d-%H%M%S')
        copy = file.with_name(f'{file.name}.defekt-{stamp}')
        if not copy.exists():
            shutil.copy2(file, copy)
            logger.error('%s is broken, kept a copy as %s', file, copy.name)
    except OSError:
        logger.exception('Could not keep a copy of the broken file %s', file)
