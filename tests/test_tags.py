'''Tests for the tags of tasks and the import of buckets.'''

import json
from io import BytesIO
from zipfile import ZipFile

import pytest

from tino import settings

from .conftest import ADMIN, EDITOR, NOBODY, VIEWER

URL = '/api/buckets/proj/tags'
EMPTY = {'date': '', 'dates': {}, 'done': [], 'ratings': {}, 'total': 0}


@pytest.fixture
def tasks(acl_bucket, app_env):
    for name in ('T-A.typ', 'U-A.typ'):
        (app_env / acl_bucket / name).write_text('x')
    return acl_bucket


def own(client, tags, path='T-A.typ', **values):
    return client.put(f'/api/buckets/proj/progress/entry/{path}', json=EMPTY | values | {'tags': tags})


def test_shared_tags_are_for_admins_only(tasks, login, client):  # pylint: disable=unused-argument
    assert client.get(URL).status_code == 401
    assert login(NOBODY).get(URL).status_code == 403
    assert login(EDITOR).put(f'{URL}/T-A.typ', json={'tags': ['pruefung']}).status_code == 403
    admin = login(ADMIN)
    saved = admin.put(f'{URL}/T-A.typ', json={'tags': ['pruefung', 'wiederholen', 'x']})
    assert saved.json() == {'T-A.typ': ['pruefung']}
    assert admin.put(f'{URL}/fehlt.typ', json={'tags': []}).status_code == 404
    viewer = login(VIEWER)
    assert viewer.get(URL).json() == {'T-A.typ': ['pruefung']}
    body = {'tag': 'pruefung', 'paths': ['T-A.typ']}
    assert viewer.post(f'{URL}/clear', json=body).status_code == 403
    assert viewer.post('/api/tags/pruefung/clear').status_code == 403


def test_own_tags(tasks, login):  # pylint: disable=unused-argument
    client = login(VIEWER)
    assert own(client, ['pruefung', 'wiederholen']).json()['T-A.typ']['tags'] == ['wiederholen']
    own(client, ['wiederholen'], 'U-A.typ', done=['a'])
    assert login(EDITOR).get('/api/buckets/proj/progress').json() == {}
    client = login(VIEWER)
    body = {'tag': 'wiederholen', 'paths': ['T-A.typ', 'U-A.typ']}
    assert client.post(f'{URL}/clear', json=body).json() == {'count': 2}
    left = client.get('/api/buckets/proj/progress').json()
    assert list(left) == ['U-A.typ'] and left['U-A.typ']['done'] == ['a']


def test_clearing(tasks, login):  # pylint: disable=unused-argument
    client = login(ADMIN)
    for name in ('T-A.typ', 'U-A.typ'):
        client.put(f'{URL}/{name}', json={'tags': ['pruefung']})
    client.post(f'{URL}/clear', json={'tag': 'pruefung', 'paths': ['T-A.typ']})
    assert client.get(URL).json() == {'U-A.typ': ['pruefung']}
    assert client.post('/api/tags/pruefung/clear').json() == {'count': 1}
    assert client.get(URL).json() == {}
    assert client.post('/api/tags/wiederholen/clear').status_code == 409
    assert client.post('/api/tags/fehlt/clear').status_code == 404


def test_tags_move_with_the_file(tasks, login):  # pylint: disable=unused-argument
    client = login(ADMIN)
    client.put(f'{URL}/T-A.typ', json={'tags': ['pruefung']})
    move = {'old_path': 'T-A.typ', 'new_path': 'neu/T-A.typ', 'target': 'proj'}
    client.post('/api/buckets/proj/progress/move', json=move)
    assert client.get(URL).json() == {'neu/T-A.typ': ['pruefung']}


def test_definitions(login):
    client = login(ADMIN)
    body = settings.DEFAULTS.model_dump()
    tag = body['tags'][0]
    assert client.put('/api/settings', json=body | {'tags': []}).json()['tags'] == []
    for bad in ([tag, tag], [tag, tag | {'id': 'x'}], [tag | {'id': 'A b'}], [tag | {'name': ' '}]):
        assert client.put('/api/settings', json=body | {'tags': bad}).status_code == 422


# ── Import ──


def archive(**files):
    data = BytesIO()
    with ZipFile(data, 'w') as zipped:
        for name, text in files.items():
            zipped.writestr(name, text)
    return data.getvalue()


def send(client, data, slug='neu', **values):
    return client.post('/api/buckets/import', files={'file': ('x.zip', data)},
                       data={'data': json.dumps({'slug': slug, **values})})


def test_export_and_import(tasks, login, app_env):
    exported = login(EDITOR).get(f'/api/buckets/{tasks}/files/download').content
    assert send(login(EDITOR), exported).status_code == 403
    client = login(ADMIN)
    access = [{'group': 'team-viewers', 'role': 'reader'}]
    answer = send(client, exported, name='Neu', access=access)
    assert (answer.status_code, answer.json()['name'], answer.json()['access']) == (201, 'Neu', access)
    assert (app_env / 'neu' / 'T-A.typ').read_text() == 'x'
    assert send(client, exported).status_code == 409


def test_import_leaves_out_dangerous_files(login, app_env):
    data = archive(**{'a.typ': 'a', '.git/hooks/post-commit': 'x', 'b/.meta.yml': 'x', '../c.typ': 'x',
                      '__MACOSX/a.typ': 'x', '/etc/d.typ': 'x'})
    assert send(login(ADMIN), data).status_code == 201
    names = {str(path.relative_to(app_env)) for path in app_env.rglob('*') if path.is_file()}
    assert {name for name in names if not name.startswith('neu/.git/')} == {'neu/a.typ', 'neu/.meta.yml'}
    assert not (app_env / 'neu/.git/hooks/post-commit').exists()


@pytest.mark.parametrize('data', [b'kein ZIP', archive(), archive(**{'.git/x': 'y'})])
def test_failed_import_leaves_nothing(login, app_env, data):
    assert send(login(ADMIN), data).status_code == 400
    assert not (app_env / 'neu').exists()
    assert send(login(ADMIN), archive(a='b'), slug='Ä Ö').status_code == 422


def test_import_has_limits(login, monkeypatch):
    monkeypatch.setattr('tino.services.file.MAX_ZIP_BYTES', 10)
    assert send(login(ADMIN), archive(a='x' * 11)).status_code == 400
