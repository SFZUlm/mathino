'''Bucket management service. Each bucket is a git repo on disk with a .meta.yml.'''

import json
import logging
import threading
from pathlib import Path

import git
import yaml

from .. import safe_file
from ..models import AccessEntry, BucketInfo, User
from .trash import TrashStore

logger = logging.getLogger(__name__)

META_FILE = '.meta.yml'
ORDER_FILE = '.order.json'


class BucketService:
    '''CRUD operations for buckets (git-backed project directories).'''

    def __init__(self, data_dir: Path):
        self.data_dir = data_dir
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.trash = TrashStore(data_dir)
        self._slug_locks: dict[str, threading.Lock] = {}
        self._locks_guard = threading.Lock()

    def _slug_lock(self, slug: str) -> threading.Lock:
        '''Return a per-slug lock that serializes meta read-modify-write.'''
        with self._locks_guard:
            lock = self._slug_locks.get(slug)
            if lock is None:
                lock = threading.Lock()
                self._slug_locks[slug] = lock
            return lock

    def _path(self, slug: str) -> Path:
        '''Resolve a bucket slug to its directory path.'''
        return self.data_dir / slug

    @staticmethod
    def _read_meta(path: Path) -> dict:
        '''Parse the .meta.yml file from a bucket directory.'''
        meta_file = path / META_FILE

        if meta_file.exists():
            return yaml.safe_load(meta_file.read_text()) or {}

        return {}

    @staticmethod
    def _write_meta(path: Path, meta: dict) -> None:
        '''Write metadata to the bucket's .meta.yml file.'''
        safe_file.write(path / META_FILE, yaml.dump(meta, default_flow_style=False).encode('utf-8'))

    def _to_info(self, slug: str, path: Path) -> BucketInfo:
        '''Build a BucketInfo response from the bucket directory on disk.'''
        meta = self._read_meta(path)

        return BucketInfo(
            slug=slug,
            name=meta.get('name', ''),
            description=meta.get('description', ''),
            access=[AccessEntry(**a) for a in meta.get('access', [])],
            mcp_instructions=meta.get('mcp_instructions', ''),
        )

    def list(self) -> list[BucketInfo]:
        '''List all buckets (directories with a .git folder) in the chosen order.

        Buckets that are not part of it, e.g. new ones, follow by their slug.
        '''
        buckets = []

        for entry in sorted(self.data_dir.iterdir()):
            if entry.is_dir() and (entry / '.git').is_dir():
                buckets.append(self._to_info(entry.name, entry))

        ranks = {slug: rank for rank, slug in enumerate(self._read_order())}
        return sorted(buckets, key=lambda bucket: ranks.get(bucket.slug, len(ranks)))

    def _read_order(self) -> list[str]:
        '''Slugs in the order chosen by an administrator, or none.'''
        try:
            order = json.loads((self.data_dir / ORDER_FILE).read_text(encoding='utf-8'))
        except FileNotFoundError:
            return []
        except ValueError:
            logger.exception('Ignoring the broken order of the buckets')
            safe_file.keep_broken(self.data_dir / ORDER_FILE)
            return []
        return [slug for slug in order if isinstance(slug, str)] if isinstance(order, list) else []

    def set_order(self, slugs: list[str]) -> None:
        '''Change the order of the buckets for everybody.'''
        safe_file.write_json(self.data_dir / ORDER_FILE, slugs, indent=None)

    def get(self, slug: str) -> BucketInfo | None:
        '''Get a single bucket by slug, or None if it doesn't exist.'''
        path = self._path(slug)

        if not path.is_dir() or not (path / '.git').is_dir():
            return None

        return self._to_info(slug, path)

    @staticmethod
    def _actor(user: User) -> git.Actor:
        return git.Actor(user.username, user.email)

    def create(  # pylint: disable=too-many-arguments
        self, slug: str, description: str = '',
        access: list[AccessEntry] | None = None, *,
        name: str = '',
        mcp_instructions: str = '',
        user: User | None = None,
    ) -> BucketInfo:
        '''Create a new bucket: mkdir, git init, write .meta.yml, initial commit.'''
        path = self._path(slug)

        if path.is_dir() and any(path.iterdir()):
            raise FileExistsError(slug)

        path.mkdir(parents=True, exist_ok=True)

        meta = {'description': description}
        if name:
            meta['name'] = name
        if access:
            meta['access'] = [a.model_dump() for a in access]
        if mcp_instructions:
            meta['mcp_instructions'] = mcp_instructions
        self._write_meta(path, meta)

        repo = git.Repo.init(path)
        try:
            repo.index.add([META_FILE])
            actor = self._actor(user) if user else None
            repo.index.commit('Initialize bucket\n\nTino-Meta: true',
                              author=actor, committer=actor)
        finally:
            repo.close()

        logger.info('Created bucket %s', slug)
        return self._to_info(slug, path)

    def update(  # pylint: disable=too-many-arguments
        self, slug: str, description: str | None = None,
        access: list[AccessEntry] | None = None, *,
        name: str | None = None,
        mcp_instructions: str | None = None,
        user: User | None = None,
    ) -> BucketInfo | None:
        '''Update a bucket's .meta.yml. Only provided fields are changed.'''
        # Read-modify-write of .meta.yml must be serialized per-slug.
        # Two concurrent updates could otherwise lose each other's changes
        # (each reads the same starting state, last write wins).
        with self._slug_lock(slug):
            path = self._path(slug)

            if not path.is_dir():
                return None

            meta = self._read_meta(path)
            if name is not None:
                if name:
                    meta['name'] = name
                else:
                    meta.pop('name', None)
            if description is not None:
                meta['description'] = description
            if access is not None:
                meta['access'] = [a.model_dump() for a in access]
            if mcp_instructions is not None:
                if mcp_instructions:
                    meta['mcp_instructions'] = mcp_instructions
                else:
                    meta.pop('mcp_instructions', None)

            self._write_meta(path, meta)

            repo = git.Repo(path)
            try:
                repo.index.add([META_FILE])
                actor = self._actor(user) if user else None
                repo.index.commit(
                    'Update bucket metadata\n\nTino-Meta: true',
                    author=actor, committer=actor,
                )
            finally:
                repo.close()

            logger.info('Updated bucket %s metadata', slug)
            return self._to_info(slug, path)

    # Deleted buckets are in a trash of their own, beside the buckets.

    def delete(self, slug: str, user: str = '') -> bool:
        '''Move a bucket with everything in it to the trash.'''
        path = self._path(slug)
        if not slug or not path.is_dir():
            return False
        self.trash.put('', slug, path, user)
        logger.info('Moved bucket %s to the trash', slug)
        return True

    def deleted(self) -> list[dict]:
        '''Buckets in the trash, the latest first, with their names.'''
        result = []
        for item in self.trash.items(''):
            found = self.trash.find('', item['id'])
            if found:
                meta = self._read_meta(found[1])
                result.append({'id': item['id'], 'name': meta.get('name') or item['path'],
                               'slug': item['path'], 'time': item['time'], 'user': item['user']})
        return result

    def restore(self, item_id: str) -> str | None:
        '''Put a bucket back and return its slug, or None if it is gone.

        Raises FileExistsError if there is a bucket of this name again.
        '''
        found = self.trash.find('', item_id)
        if not found:
            return None
        slug = found[0]['path']
        path = self._path(slug)
        if path.exists() and (not path.is_dir() or any(path.iterdir())):
            raise FileExistsError(slug)
        found[1].rename(path)
        self.trash.remove('', item_id)
        logger.info('Put bucket %s back', slug)
        return slug

    def delete_for_good(self, slug: str) -> bool:
        '''Delete a bucket and its entire git repo from disk.'''
        path = self._path(slug)

        if not path.is_dir():
            return False

        # We use git's rmtree() here because Git marks files in .git/objects/
        # as read-only, which causes shutil.rmtree() to raise PermissionError on Windows.
        # git's rmtree() handles this transparently on all platforms...
        git.rmtree(path)
        logger.info('Deleted bucket %s', slug)

        return True
