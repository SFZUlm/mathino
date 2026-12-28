'''Tests for the trash of a bucket.'''

from datetime import datetime, timedelta, timezone

import pytest

from tino import dependencies
from tino.services import trash

from .conftest import EDITOR, VIEWER

FILES = '/api/buckets/proj/files'
URL = '/api/buckets/proj/trash'


@pytest.fixture(name='editor')
def _editor(login, acl_bucket):  # pylint: disable=unused-argument
    svc = dependencies.get_file_service()
    svc.write('proj', 'a.typ', 'eins')
    svc.write('proj', 'Ordner/b.typ', 'zwei')
    svc.write('proj', 'Ordner/tief/c.typ', 'drei')
    return login(EDITOR)


def paths(client):
    return [entry['path'] for entry in client.get(FILES).json() if entry['type'] == 'file']


def test_file_and_back(editor):
    assert editor.delete(f'{FILES}/a.typ').status_code == 204
    assert 'a.typ' not in paths(editor)
    data = editor.get(URL).json()
    assert data['days'] == 30
    [item] = data['items']
    assert (item['path'], item['type'], item['user']) == ('a.typ', 'file', EDITOR.username)
    assert editor.post(f"{URL}/{item['id']}/restore").json() == {'path': 'a.typ'}
    assert editor.get(f'{FILES}/a.typ').json()['content'] == 'eins'
    assert editor.get(URL).json()['items'] == []
    assert editor.post(f"{URL}/{item['id']}/restore").status_code == 404


def test_folder_and_back(editor):
    assert editor.delete(f'{FILES}/dir/Ordner').status_code == 204
    assert paths(editor) == ['a.typ']
    [item] = editor.get(URL).json()['items']
    assert item['type'] == 'directory'
    assert editor.post(f"{URL}/{item['id']}/restore").status_code == 200
    assert paths(editor) == ['Ordner/b.typ', 'Ordner/tief/c.typ', 'a.typ']


def test_file_of_a_deleted_folder_comes_back(editor):
    editor.delete(f'{FILES}/Ordner/b.typ')
    editor.delete(f'{FILES}/dir/Ordner')
    item = editor.get(URL).json()['items'][1]
    assert item['path'] == 'Ordner/b.typ'
    assert editor.post(f"{URL}/{item['id']}/restore").status_code == 200
    assert paths(editor) == ['Ordner/b.typ', 'a.typ']


def test_nothing_is_replaced(editor):
    for text in ('eins', 'neu'):
        dependencies.get_file_service().write('proj', 'a.typ', text)
        editor.delete(f'{FILES}/a.typ')
    new, old = editor.get(URL).json()['items']
    assert editor.post(f"{URL}/{old['id']}/restore").status_code == 200
    assert editor.post(f"{URL}/{new['id']}/restore").status_code == 409
    assert editor.get(f'{FILES}/a.typ').json()['content'] == 'eins'
    assert len(editor.get(URL).json()['items']) == 1


def test_delete_for_good(editor):
    editor.delete(f'{FILES}/a.typ')
    editor.delete(f'{FILES}/dir/Ordner')
    first = editor.get(URL).json()['items'][0]['id']
    assert editor.delete(f'{URL}/{first}').status_code == 204
    assert editor.delete(f'{URL}/{first}').status_code == 404
    assert editor.delete(URL).status_code == 204
    assert editor.get(URL).json()['items'] == []


def test_old_things_go(editor, monkeypatch):
    editor.delete(f'{FILES}/a.typ')
    monkeypatch.setattr(trash, '_now', lambda: datetime.now(timezone.utc) + timedelta(days=31))
    assert editor.get(URL).json()['items'] == []


def test_only_for_editors(editor, login):
    editor.delete(f'{FILES}/a.typ')
    item = editor.get(URL).json()['items'][0]['id']
    viewer = login(VIEWER)
    assert viewer.get(URL).status_code == 403
    assert viewer.post(f'{URL}/{item}/restore').status_code == 403
    assert viewer.delete(URL).status_code == 403


def test_strange_ids_and_paths(editor):
    svc = dependencies.get_file_service()
    for item in ('..', 'x', '0' * 24):
        assert svc.trash.find('proj', item) is None
        assert svc.trash.remove('proj', item) is False
    assert svc.delete_dir('proj', '') is None
    editor.delete(f'{FILES}/a.typ')
    assert svc.delete_dir('proj', '.papierkorb') is None


def test_not_in_history_or_zip(editor):
    editor.delete(f'{FILES}/a.typ')
    status = dependencies.get_git_service().status('proj')
    assert not any('papierkorb' in path for path in status)
