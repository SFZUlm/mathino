'''Tests for the personal progress of the users.'''

import json

import pytest

from tino import config, task_progress
from tino.models import User

from .conftest import ADMIN, EDITOR, NOBODY, VIEWER

URL = '/api/buckets/proj/progress'

SOURCE = '''// 2023-A-AS1: Titel eins (Abi)
#set text(red)
Teil A #sym.dot.c Analysis, geheim
#teil("a")[GEHEIM]
*Aufgabe 2* mehr
  #teil("b")[x]
'''

ENTRY = {
    'date': '2026-12-01', 'dates': {'a': '2026-12-01'}, 'done': ['a'],
    'ratings': {'a': 3}, 'total': 2,
}


@pytest.fixture
def tasks(acl_bucket, app_env):
    '''Two tasks in the bucket ``proj``, one of them in a folder.'''
    root = app_env / acl_bucket
    (root / 'x').mkdir()
    (root / 'T-A.typ').write_text(SOURCE)
    (root / 'x' / 'Ü 1-A.typ').write_text(SOURCE)
    return root


def save(client, path='T-A.typ', entry=None):
    '''Save an entry and return the status code.'''
    return client.put(f'{URL}/entry/{path}', json=ENTRY if entry is None else entry).status_code


def move(client, new_path, target='proj'):
    '''Tell the server that ``T-A.typ`` was moved.'''
    body = {'old_path': 'T-A.typ', 'new_path': new_path, 'target': target}
    return client.post(f'{URL}/move', json=body).status_code


def test_every_user_has_own_entries(tasks, login):  # pylint: disable=unused-argument
    client = login(VIEWER)
    assert client.get(URL).json() == {}
    assert save(client) == 200
    assert save(client, 'x/%C3%9C%201-A.typ') == 200
    assert set(client.get(URL).json()) == {'T-A.typ', 'x/Ü 1-A.typ'}

    login(User(username='Vi', email='', groups=['team-viewers']))
    assert client.get(URL).json() == {}


def test_half_ratings(tasks, login):  # pylint: disable=unused-argument
    client = login(VIEWER)
    entry = ENTRY | {'ratings': {'a': 1.5, 'b': 2}, 'tags': []}
    assert save(client, entry=entry) == 200
    assert client.get(URL).json() == {'T-A.typ': entry}


def test_empty_entry_is_removed(tasks, login):  # pylint: disable=unused-argument
    client = login(VIEWER)
    save(client)
    assert save(client, entry={}) == 200
    assert client.get(URL).json() == {}


def test_description_hides_the_source(tasks, login):  # pylint: disable=unused-argument
    tasks_ = login(VIEWER).get(f'{URL}/tasks').json()
    assert tasks_['T-A.typ'] == {
        'title': 'Titel eins', 'topic': 'Ana',
        'sections': [{'name': '', 'parts': ['a']}, {'name': '2', 'parts': ['b']}],
    }


def test_access(tasks, login, client):  # pylint: disable=unused-argument
    assert client.get(URL).status_code == 401
    login(NOBODY)
    assert client.get(URL).status_code == 403
    assert client.get(f'{URL}/tasks').status_code == 403
    assert save(client) == 403
    login(VIEWER)
    assert move(client, 'N-A.typ') == 403


@pytest.mark.parametrize('change', [
    {'date': 'quatsch'},
    {'done': ['a' * 200]},
    {'dates': {str(number): '2026-01-01' for number in range(200)}},
    {'ratings': {'a': 0}},
    {'ratings': {'a': 4}},
    {'ratings': {'a': 1.2}},
])
def test_invalid_entries(tasks, login, change):  # pylint: disable=unused-argument
    assert save(login(VIEWER), entry=ENTRY | change) == 422


def test_unknown_file(tasks, login):  # pylint: disable=unused-argument
    client = login(VIEWER)
    assert save(client, 'missing-A.typ') == 404
    assert save(client, '..%2F..%2Fa.typ') in (404, 405)


def test_rename_keeps_the_entries_of_all_users(tasks, login):  # pylint: disable=unused-argument
    client = login(VIEWER)
    save(client)
    login(EDITOR)
    save(client)
    assert move(client, 'N-A.typ') == 200
    assert list(client.get(URL).json()) == ['N-A.typ']
    login(VIEWER)
    assert list(client.get(URL).json()) == ['N-A.typ']


def test_move_to_another_bucket(tasks, login, app_buckets):  # pylint: disable=unused-argument
    app_buckets.create('target')
    client = login(ADMIN)
    save(client)
    assert move(client, 'd/T-A.typ', 'target') == 200
    assert client.get(URL).json() == {}
    assert list(client.get('/api/buckets/target/progress').json()) == ['d/T-A.typ']


def test_entries_from_before_there_were_users(tasks, client, monkeypatch):
    legacy = tasks / '.bearbeitung.json'
    legacy.write_text(json.dumps({'T-A.typ': ENTRY}))
    monkeypatch.setattr(config, 'TINO_AUTH_DISABLED', True)
    assert list(client.get(URL).json()) == ['T-A.typ']
    save(client, entry={})
    assert client.get(URL).json() == {}
    assert 'T-A.typ' in legacy.read_text()


def testtake_over(tasks, client, monkeypatch):  # pylint: disable=unused-argument
    monkeypatch.setattr(config, 'TINO_AUTH_DISABLED', True)
    save(client)
    monkeypatch.setattr(config, 'TINO_AUTH_DISABLED', False)
    # pylint: disable=protected-access
    assert task_progress.take_over('tino', 'muster') == 1
    assert list(task_progress.load('muster', 'proj')) == ['T-A.typ']


@pytest.mark.parametrize('query, found', [
    ('tangente', ['G-A.typ']), ('TANGENTE geom', ['G-A.typ']), ('berührpunkt', ['G-A.typ']),
    ('beruhrpunkt', ['G-A.typ']), ('analytische', ['G-A.typ']), ('hilfsfunktion', []), ('notiz', []), ('geheimnis', []),
    ('justify', []), ('teil', ['G-A.typ', 'T-A.typ', 'x/Ü 1-A.typ']), ('tangente fehlt', []), (' ', []),
])
def test_find_in_the_text(tasks, login, query, found):
    (tasks / 'G-A.typ').write_text(
        '// G: Kugel\n#let hilfsfunktion = 1\n// ---------- Dokument ----------\n#set par(justify: true)\n'
        'Teil A #sym.dot.c Analytische Geometrie\nDie Tangente // Notiz\n/* Geheimnis\n*/')
    (tasks / 'G-L.typ').write_text('Der Berührpunkt')
    (tasks / 'Inhalt.typ').write_text('Tangente')
    client = login(User(username='mia', email='', groups=['team-viewers']))
    assert client.get(f'{URL}/find', params={'q': query}).json() == found


def test_find_content_with_a_type(tasks, login):
    (tasks / 'Skript.typ').write_text('// Typ: Ana\nTangente')
    (tasks / 'Skript-L.typ').write_text('// Typ: Ana\nTangente')
    client = login(User(username='mia', email='', groups=['team-viewers']))
    found = client.get(f'{URL}/find', params={'q': 'tangente'}).json()
    assert 'Skript.typ' in found and 'Skript-L.typ' not in found


def test_find_needs_access(tasks, login):  # pylint: disable=unused-argument
    assert login(NOBODY).get(f'{URL}/find', params={'q': 'x'}).status_code == 403
