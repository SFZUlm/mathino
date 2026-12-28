'''File management service. Reads/writes files within bucket git repos.'''

import json
import logging
import os
import shutil
import tempfile
import zipfile
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path, PurePosixPath
from threading import Lock

from ..models import FileEntry
from . import file_links
from .pdf_topics import PdfTopicStore
from .release import ReleaseStore
from .trash import TRASH_DIR, TrashStore

logger = logging.getLogger(__name__)

IGNORED = {'.git', '.meta.yml'}

#: Order of the files, by folder; hidden like all files with a dot.
ORDER_FILE = '.order.json'

#: Folder in every bucket for web pages and PDF files that tasks link to.
MATERIAL_DIR = 'material'
IMAGE_DIR = 'bilder'
_FORMER_MATERIAL_DIR = 'simulationen'

_FAR_AWAY = datetime(2099, 12, 31, 12, tzinfo=timezone.utc)

#: Limits for the contents of a ZIP archive.
MAX_ZIP_FILES = 5000
MAX_ZIP_BYTES = 500 * 1024 * 1024


def is_pdf_content(path: str) -> bool:
    '''Whether a file is a PDF file in the list, not material that is only linked.'''
    return path.endswith('.pdf') and not path.startswith(f'{MATERIAL_DIR}/')


class FileService:
    '''CRUD operations for files within a bucket's working tree.'''

    def __init__(self, data_dir: Path):
        self.data_dir = data_dir
        self._order_lock = Lock()
        self.releases = ReleaseStore(data_dir)
        self.pdf_topics = PdfTopicStore(data_dir)
        self.trash = TrashStore(data_dir)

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

    # ── Material ──

    def rename_former_folders(self) -> None:
        '''The folder for the material was called ``simulationen`` once.'''
        for root in sorted(self.data_dir.iterdir()):
            former = root / _FORMER_MATERIAL_DIR
            if not former.is_dir() or former.is_symlink():
                continue
            if not (root / MATERIAL_DIR).exists():
                self.rename_dir(root.name, _FORMER_MATERIAL_DIR, MATERIAL_DIR)
                continue
            for item in sorted(former.iterdir()):
                if item.is_file():
                    self.rename(root.name, f'{_FORMER_MATERIAL_DIR}/{item.name}',
                                f'{MATERIAL_DIR}/{item.name}')
            if not any(former.iterdir()):
                former.rmdir()

    def lock_former_pdfs(self, done: Path) -> None:
        '''Once: readers could not see PDF files outside the folder for material before.

        Now they can, so those that are there already stay locked until somebody
        opens them. The file *done* remembers that this has happened.
        '''
        if done.exists():
            return
        for root in sorted(self.data_dir.iterdir()):
            if not root.is_dir() or root.is_symlink():
                continue
            locked = self.releases.times(root.name)
            for entry in self.list(root.name):
                if entry.type == 'file' and is_pdf_content(entry.path) \
                        and entry.path not in locked:
                    self.releases.set(root.name, entry.path, _FAR_AWAY)
                    logger.info('Locked %s/%s for readers', root.name, entry.path)
        done.touch()

    def correct_paths(self, done: Path, skip: str = '') -> None:
        '''Once: files that were moved before may not find their images any more.

        They are looked for from the folders above, the closest first. The file *done*
        remembers that this has happened, *skip* is a bucket that stays as it is.
        '''
        if done.exists():
            return
        for root in sorted(self.data_dir.iterdir()):
            if not root.is_dir() or root.is_symlink() or root.name.startswith('.') or root.name == skip:
                continue
            for entry in self.list(root.name):
                file = root.resolve() / entry.path
                if entry.type == 'file' and file.suffix == '.typ' and '/' in entry.path:
                    above = len(Path(entry.path).parts) - 1
                    file_links.correct(root, file, file.parents[1:above + 1])
        done.touch()

    # ── Order ──

    def _order(self, slug: str) -> dict[str, list[str]]:
        '''Names by folder in the order somebody chose; ``''`` is the bucket itself.'''
        try:
            order = json.loads((self._bucket_path(slug) / ORDER_FILE).read_text(encoding='utf-8'))
        except FileNotFoundError:
            return {}
        except ValueError:
            logger.exception('Ignoring the broken order of the files in %s', slug)
            return {}
        return order if isinstance(order, dict) else {}

    def _store_order(self, slug: str, order: dict[str, list[str]]) -> None:
        '''Written to a temporary file first, so a crash never leaves half a file.'''
        root = self._bucket_path(slug)
        handle, name = tempfile.mkstemp(dir=root, prefix='.order-', suffix='.tmp')
        with os.fdopen(handle, 'w', encoding='utf-8') as file:
            json.dump(order, file, ensure_ascii=False)
        os.replace(name, root / ORDER_FILE)

    def list_ordered(self, slug: str) -> list[FileEntry]:
        '''Like :meth:`list`, but each entry tells its place and until when it is locked.'''
        places = {folder: {name: rank for rank, name in enumerate(names)}
                  for folder, names in self._order(slug).items()}
        entries = self.list(slug)
        for path, time in self.releases.times(slug).items():
            task = path.removesuffix('-L.typ') + '-A.typ' if path.endswith('-L.typ') else None
            for entry in entries:
                if entry.path == path:
                    entry.release = time
                elif entry.path == task:
                    entry.solution_release = time
        for entry in entries if places else ():
            parts = entry.path.split('/')
            ranks = [places.get('/'.join(parts[:depth]), {}).get(name) for depth, name in enumerate(parts)]
            if any(rank is not None for rank in ranks):
                entry.ranks = ranks
        return entries

    def set_order(self, slug: str, folder: str, names: list[str]) -> bool:
        '''Change the order in a folder for everybody. Returns False if there is no such folder.'''
        root = self._bucket_path(slug)
        target = self._safe_path(root, folder)
        if target is None or not target.is_dir() or any('/' in name for name in names):
            return False
        with self._order_lock:
            order = self._order(slug)
            order[folder] = [name for name in dict.fromkeys(names) if (target / name).exists()]
            self._store_order(slug, order)
        return True

    def _keep_place(self, slug: str, old_path: str, new_path: str) -> None:
        '''A new name doesn't change the place; in another folder things come last.'''
        old_folder, _, old_name = old_path.rpartition('/')
        new_folder, _, new_name = new_path.rpartition('/')
        with self._order_lock:
            order = self._order(slug)
            if not order:
                return
            changed = {}
            for folder, names in order.items():
                if folder == old_folder:
                    names = [new_name if name == old_name else name for name in names
                             if name != old_name or new_folder == old_folder]
                if folder == old_path or folder.startswith(old_path + '/'):
                    folder = new_path + folder[len(old_path):]
                changed[folder] = names
            if changed != order:
                self._store_order(slug, changed)

    def is_document(self, slug: str, path: str) -> bool:
        '''Whether there is such a Typst or PDF file that people can work with.'''
        return (path.endswith('.typ') or is_pdf_content(path)) and self.resolve(slug, path) is not None

    def is_locked(self, slug: str, file_path: str) -> bool:
        '''Whether readers may not see a file yet, however its path is written.'''
        times = self.releases.times(slug)
        if not times:
            return False
        root = self._bucket_path(slug)
        target = self._safe_path(root, file_path)
        return target is None or target.relative_to(root.resolve()).as_posix() in times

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
        if dest.suffix == '.typ' and dest.parent != source.parent:
            file_links.correct(root, dest, [source.parent])
        self._keep_place(slug, old_path, new_path)
        self.releases.move(slug, old_path, slug, new_path)
        self.pdf_topics.move(slug, old_path, slug, new_path)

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
        for file in dest.rglob('*.typ'):
            file_links.correct(root, file, [source / file.parent.relative_to(dest)])
        self._keep_place(slug, old_path, new_path)
        self.releases.move(slug, old_path, slug, new_path)
        self.pdf_topics.move(slug, old_path, slug, new_path)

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
        self.releases.move(slug, path, target_slug, target_path)
        self.pdf_topics.move(slug, path, target_slug, target_path)
        shutil.move(source, dest)
        logger.info('Moved %s/%s -> %s/%s', slug, path, target_slug, target_path)

        return True

    def restore(self, slug: str, item_id: str) -> bool:
        '''Put a thing from the trash back. Returns False if it is gone or its place is taken.'''
        found = self.trash.find(slug, item_id)
        if not found:
            return False
        note, item = found
        target = self._safe_path(self._bucket_path(slug), note['path'])
        if target is None or target.exists():
            return False
        target.parent.mkdir(parents=True, exist_ok=True)
        item.rename(target)
        self.trash.remove(slug, item_id)
        logger.info('Restored %s/%s', slug, note['path'])
        return True

    @staticmethod
    def _can_trash(root: Path, target: Path | None) -> bool:
        '''Neither the bucket itself nor what is in the trash already.'''
        return target is not None and target != root.resolve() \
            and TRASH_DIR not in target.relative_to(root.resolve()).parts

    def delete_dir(self, slug: str, dir_path: str, user: str = '') -> list[str] | None:
        '''Move a directory with all its contents to the trash. Returns affected file paths.'''
        root   = self._bucket_path(slug)
        target = self._safe_path(root, dir_path)

        if not self._can_trash(root, target) or not target.is_dir():
            return None

        affected = [f.relative_to(root).as_posix() for f in target.rglob('*') if f.is_file()]

        self.trash.put(slug, dir_path, target, user)
        logger.info('Deleted directory %s/%s (%d files)', slug, dir_path, len(affected))

        return affected

    def unzip(self, slug: str, data: bytes, prefix: str = '') -> list[str]:
        '''Extract a ZIP archive into the bucket. Returns list of extracted paths.

        Hidden files are left out, as in :meth:`zip`; above all nothing may get
        into the git repository of the bucket. The folders for images and material
        belong to the bucket: documents look for them there, whatever *prefix* is.
        '''
        root = self._bucket_path(slug)
        extracted = []

        with zipfile.ZipFile(BytesIO(data)) as zf:
            infos = [info for info in zf.infolist()
                     if not info.is_dir() and not self._is_hidden(info.filename)]
            if len(infos) > MAX_ZIP_FILES or sum(info.file_size for info in infos) > MAX_ZIP_BYTES:
                raise ValueError('The ZIP archive is too large')
            for info in infos:

                is_shared = info.filename.startswith((f'{IMAGE_DIR}/', f'{MATERIAL_DIR}/'))
                file_path = f'{prefix}/{info.filename}' if prefix and not is_shared else info.filename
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

    def delete(self, slug: str, file_path: str, user: str = '') -> bool:
        '''Move a file to the trash. Returns False if not found.'''
        root   = self._bucket_path(slug)
        target = self._safe_path(root, file_path)

        if not self._can_trash(root, target) or not target.is_file():
            return False

        self.trash.put(slug, file_path, target, user)
        logger.info('Deleted %s/%s', slug, file_path)

        return True
