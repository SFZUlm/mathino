'''Tests for safe writing, the backups of every night and deleted buckets.'''

import json
import os
import zipfile
from datetime import datetime, timedelta, timezone

import pytest

from tino import backup, config, dependencies, membership, safe_file

from .conftest import ADMIN, EDITOR

START = datetime(2026, 9, 1, 2, 5, tzinfo=timezone.utc)


# ── Safe writing ──


def test_crash_keeps_the_old_file(tmp_path, monkeypatch):
    file = tmp_path / 'a.typ'
    safe_file.write(file, b'alt')
    file.chmod(0o640)

    def crash(*_args):
        raise OSError('no power')
    with monkeypatch.context() as patch:
        patch.setattr(os, 'fsync', crash)
        with pytest.raises(OSError):
            safe_file.write(file, b'neu')
    assert file.read_bytes() == b'alt'
    assert os.listdir(tmp_path) == ['a.typ']
    safe_file.write(file, b'neu')
    assert file.read_bytes() == b'neu'
    assert file.stat().st_mode & 0o777 == 0o640


def test_broken_groups_are_kept(app_env):  # pylint: disable=unused-argument
    file = config.TINO_DATA_DIR / 'groups.json'
    file.write_text('{"Kurs": {"members": ["mia"')
    assert membership.own_groups() == {}
    assert membership.own_groups() == {}
    safe_file.write_json(file, {})
    [copy] = config.TINO_DATA_DIR.glob('groups.json.defekt-*')
    assert 'mia' in copy.read_text()


# ── Backups ──


def test_backup_has_everything(login, acl_bucket):  # pylint: disable=unused-argument
    files = dependencies.get_file_service()
    files.write('proj', 'Übung/a.typ', 'eins')
    files.write('proj', 'weg.typ', 'zwei')
    files.delete('proj', 'weg.typ')
    safe_file.write_json(config.TINO_DATA_DIR / 'mathino.json', {'x': 1})
    pages = dependencies.get_page_images().folder
    pages.mkdir(parents=True)
    (pages / 'x.webp').write_bytes(b'x')
    client = login(ADMIN)
    assert client.get('/api/backup').json() == {'is_late': True, 'size': 0, 'times': []}
    assert backup.make()
    assert backup.make()
    with zipfile.ZipFile(backup.folder() / backup.NIGHT) as archive:
        names = archive.namelist()
        assert archive.read('buckets/proj/Übung/a.typ') == b'eins'
        assert json.loads(archive.read('mathino.json')) == {'x': 1}
    assert 'buckets/proj/.git/HEAD' in names
    assert not [name for name in names if name.startswith(('sicherungen', 'pdf-seiten')) or '.papierkorb' in name]
    state = client.get('/api/backup').json()
    assert not state['is_late'] and state['size'] > 0
    assert login(EDITOR).get('/api/backup').status_code == 403


def test_three_backups_of_different_age(app_env):  # pylint: disable=unused-argument
    for day in range(120):
        now = START + timedelta(days=day)
        assert backup.is_due(now)
        assert backup.make(now)
        assert not backup.is_due(now + timedelta(hours=23))
        ages = [(now - datetime.fromtimestamp(file.stat().st_mtime, timezone.utc)).days
                for name in backup.NAMES if (file := backup.folder() / name).exists()]
        assert ages[0] == 0
        if day > 8:
            assert 1 <= ages[1] <= 7 and 7 <= ages[2] <= 36, (day, ages)
    assert sorted(os.listdir(backup.folder())) == sorted(backup.NAMES)


def test_no_space(app_env, monkeypatch):  # pylint: disable=unused-argument
    assert backup.make(START)
    (config.TINO_DATA_DIR / 'x').write_text('x')
    monkeypatch.setattr(backup.shutil, 'disk_usage', lambda _path: type('Usage', (), {'free': 0}))
    assert not backup.make()
    assert os.listdir(backup.folder()) == [backup.NIGHT]


# ── Deleted buckets ──


def test_deleted_bucket_comes_back(login, acl_bucket, app_buckets):  # pylint: disable=unused-argument
    dependencies.get_file_service().write('proj', 'a.typ', 'eins')
    admin = login(ADMIN)
    assert admin.delete('/api/buckets/proj').status_code == 204
    assert admin.get('/api/buckets').json() == []
    data = admin.get('/api/deleted-buckets').json()
    [item] = data['items']
    assert (data['days'], item['slug'], item['user']) == (30, 'proj', 'admin')
    url = f"/api/deleted-buckets/{item['id']}/restore"
    app_buckets.create('proj')
    assert admin.post(url).status_code == 409
    app_buckets.delete_for_good('proj')
    assert admin.post(url).json() == {'slug': 'proj'}
    assert admin.get('/api/buckets/proj/files/a.typ').json()['content'] == 'eins'
    assert admin.get('/api/buckets/proj').json()['access']
    assert admin.get('/api/deleted-buckets').json()['items'] == []
    assert admin.post(url).status_code == 404
    editor = login(EDITOR)
    assert editor.get('/api/deleted-buckets').status_code == 403
    assert editor.post(url).status_code == 403
