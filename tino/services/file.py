'''File management service. Reads/writes files within bucket git repos.'''

import logging
import os
import shutil
import tempfile
import zipfile
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path, PurePosixPath

from ..models import FileEntry

logger = logging.getLogger(__name__)

IGNORED = {'.git', '.meta.yml'}

#: Limits for the contents of a ZIP archive.
MAX_ZIP_FILES = 5000
MAX_ZIP_BYTES = 500 * 1024 * 1024


class FileService:
    '''CRUD operations for files within a bucket's working tree.'''

    def __init__(self, data_dir: Path):
        self.data_dir = data_dir

    def _bucket_path(self, slug: str) -> Path:
        '''Resolve a bucket slug to its directory path.'''
        return self.data_dir / slug

    @staticmethod
    def _safe_path(bucket_path: Path, file_path: str) -> Path | None:
        '''Resolve a file path and reject any traversal outside the bucket.'''
        resolved = (bucket_path / file_path).resolve()
        root     = bucket_path.resolve()

        if resolved != root and not resolved.is_relative_to(root):
            return None

        return resolved

    def list(self, slug: str) -> list[FileEntry]:
        '''List all files and directories in a bucket, excluding .git and .meta.yml.'''
        root = self._bucket_path(slug)

        if not root.is_dir():
            return []

        entries = []
        for item in sorted(root.rglob('*')):
            rel = item.relative_to(root)

            if any(p in IGNORED or p.startswith('.') for p in rel.parts):
                continue

            entries.append(FileEntry(
                path=rel.as_posix(),
                type='directory' if item.is_dir() else 'file',
            ))

        return entries

    def read(self, slug: str, file_path: str) -> dict | None:
        '''Read a file's content and modification time, or None if not found.'''
        root   = self._bucket_path(slug)
        target = self._safe_path(root, file_path)

        if target is None or not target.is_file():
            return None

        mtime = datetime.fromtimestamp(target.stat().st_mtime, tz=timezone.utc).isoformat()

        try:
            content = target.read_text(encoding='utf-8')

        except UnicodeDecodeError:
            return {'binary': True, 'content': None, 'modified': mtime}

        return {'content': content, 'modified': mtime}

    def write(self, slug: str, file_path: str, content: str) -> str | None:
        '''Write content to a file. Returns the ISO mtime on success, None on invalid path.'''
        root   = self._bucket_path(slug)
        target = self._safe_path(root, file_path)

        if target is None:
            return None

        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding='utf-8')
        logger.debug('Saved %s/%s (%d bytes)', slug, file_path, len(content))

        return datetime.fromtimestamp(target.stat().st_mtime, tz=timezone.utc).isoformat()

    def create(self, slug: str, file_path: str, content: str = '') -> bool:
        '''Create a new file. Returns False if it already exists or the path is invalid.'''
        root   = self._bucket_path(slug)
        target = self._safe_path(root, file_path)

        if target is None or target.exists():
            return False

        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding='utf-8')
        logger.info('Created %s/%s', slug, file_path)

        return True

    def create_dir(self, slug: str, dir_path: str) -> bool:
        '''Create an empty directory. Returns False if it exists or the path is invalid.'''
        root = self._bucket_path(slug)
        target = self._safe_path(root, dir_path)

        if target is None or target.exists():
            return False

        target.mkdir(parents=True, exist_ok=True)
        logger.info('Created directory %s/%s', slug, dir_path)

        return True

    def upload(self, slug: str, file_path: str, data: bytes) -> bool:
        '''Write raw bytes to a file. Creates parent dirs as needed.'''
        root   = self._bucket_path(slug)
        target = self._safe_path(root, file_path)

        if target is None:
            return False

        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        logger.info('Uploaded %s/%s (%d bytes)', slug, file_path, len(data))

        return True

    def unique_path(self, slug: str, file_path: str, data: bytes) -> str:
        '''Return *file_path*, or a numbered variant if another file has that name.

        A file with identical content is reused instead of stored twice.
        '''
        root = self._bucket_path(slug)
        path = PurePosixPath(file_path)
        candidate, number = path, 1

        while True:
            target = self._safe_path(root, str(candidate))
            if target is None or not target.exists():
                return str(candidate)
            if target.is_file() and target.read_bytes() == data:
                return str(candidate)
            number   += 1
            candidate = path.with_name(f'{path.stem}-{number}{path.suffix}')

    def rename(self, slug: str, old_path: str, new_path: str) -> bool:
        '''Rename/move a file. Returns False if source missing, dest exists, or path invalid.'''
        root   = self._bucket_path(slug)
        source = self._safe_path(root, old_path)
        dest   = self._safe_path(root, new_path)

        if source is None or dest is None or not source.is_file():
            return False

        if dest.exists():
            return False

        dest.parent.mkdir(parents=True, exist_ok=True)
        source.rename(dest)
        logger.info('Renamed %s/%s -> %s', slug, old_path, new_path)

        return True

    def resolve(self, slug: str, file_path: str) -> Path | None:
        '''Return the absolute path to a file, or None if invalid/missing.'''
        root   = self._bucket_path(slug)
        target = self._safe_path(root, file_path)

        if target is None or not target.is_file():
            return None

        return target

    def rename_dir(self, slug: str, old_path: str, new_path: str) -> list[str] | None:
        '''Rename a directory. Returns list of affected file paths, or None on error.'''
        root   = self._bucket_path(slug)
        source = self._safe_path(root, old_path)
        dest   = self._safe_path(root, new_path)

        if source is None or dest is None or not source.is_dir():
            return None

        if dest.exists():
            return None

        dest.parent.mkdir(parents=True, exist_ok=True)
        affected = [f.relative_to(root).as_posix() for f in source.rglob('*') if f.is_file()]

        source.rename(dest)
        logger.info(
            'Renamed directory %s/%s -> %s (%d files)',
            slug, old_path, new_path, len(affected),
        )

        return affected

    def transfer(self, slug: str, path: str, target_slug: str, target_path: str) -> bool:
        '''Move a file or directory into another bucket.

        Returns False if the source is missing, the destination exists, or a path
        is invalid. Bucket internals and hidden files can't be moved.
        '''
        source_root = self._bucket_path(slug)
        target_root = self._bucket_path(target_slug)
        source      = self._safe_path(source_root, path)
        dest        = self._safe_path(target_root, target_path)

        if source is None or dest is None or not target_root.is_dir():
            return False

        for item, root in ((source, source_root), (dest, target_root)):
            parts = item.relative_to(root.resolve()).parts
            if not parts or any(part in IGNORED or part.startswith('.') for part in parts):
                return False

        if not source.exists() or dest.exists():
            return False

        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(source, dest)
        logger.info('Moved %s/%s -> %s/%s', slug, path, target_slug, target_path)

        return True

    def delete_dir(self, slug: str, dir_path: str) -> list[str] | None:
        '''Delete a directory and all its contents. Returns affected file paths.'''
        root   = self._bucket_path(slug)
        target = self._safe_path(root, dir_path)

        if target is None or not target.is_dir():
            return None

        affected = [f.relative_to(root).as_posix() for f in target.rglob('*') if f.is_file()]

        shutil.rmtree(target)
        logger.info('Deleted directory %s/%s (%d files)', slug, dir_path, len(affected))

        return affected

    def unzip(self, slug: str, data: bytes, prefix: str = '') -> list[str]:
        '''Extract a ZIP archive into the bucket. Returns list of extracted paths.

        Hidden files are left out, as in :meth:`zip`; above all nothing may get
        into the git repository of the bucket.
        '''
        root = self._bucket_path(slug)
        extracted = []

        with zipfile.ZipFile(BytesIO(data)) as zf:
            infos = [info for info in zf.infolist()
                     if not info.is_dir() and not self._is_hidden(info.filename)]
            if len(infos) > MAX_ZIP_FILES or sum(info.file_size for info in infos) > MAX_ZIP_BYTES:
                raise ValueError('The ZIP archive is too large')
            for info in infos:

                file_path = f'{prefix}/{info.filename}' if prefix else info.filename
                target = self._safe_path(root, file_path)

                if target is None:
                    continue

                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(zf.read(info))
                extracted.append(file_path)

        logger.info('Extracted ZIP into %s (%d files)', slug, len(extracted))
        return extracted

    @staticmethod
    def _is_hidden(name: str) -> bool:
        parts = name.replace('\\', '/').split('/')
        return parts[0] == '__MACOSX' or any(part.startswith('.') for part in parts)

    def zip(self, slug: str) -> Path | None:
        '''Create a ZIP of all source files in the bucket. Returns the temp file path.'''
        root = self._bucket_path(slug)

        if not root.is_dir():
            return None

        tmp_fd, tmp_name = tempfile.mkstemp(suffix='.zip')
        os.close(tmp_fd)

        with zipfile.ZipFile(tmp_name, 'w', zipfile.ZIP_DEFLATED) as zf:
            for item in sorted(root.rglob('*')):
                if not item.is_file():
                    continue

                rel = item.relative_to(root)

                if any(p in IGNORED or p.startswith('.') for p in rel.parts):
                    continue

                zf.write(item, rel.as_posix())

        return Path(tmp_name)

    def delete(self, slug: str, file_path: str) -> bool:
        '''Delete a file. Returns False if not found.'''
        root   = self._bucket_path(slug)
        target = self._safe_path(root, file_path)

        if target is None or not target.is_file():
            return False

        target.unlink()
        logger.info('Deleted %s/%s', slug, file_path)

        return True
