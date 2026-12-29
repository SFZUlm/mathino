'''Tests for the groups that administrators make in MATHINO.'''

import pytest

from tino import dependencies, membership
from tino.models import AccessEntry, User

from .conftest import ADMIN, EDITOR, NOBODY, VIEWER

URL = '/api/groups'
MIA = User(username='mia', email='', groups=['10a'])


def put(client, name, **values):
    return client.put(URL, json={'name': name, **values})


def names(client):
    return {group['name']: group['people'] for group in client.get(URL).json()['groups']}


def test_only_for_admins(client, login):
    assert client.get(URL).status_code == 401
    login(EDITOR)
    assert client.get(URL).status_code == 403
    assert put(client, 'x').status_code == 403
    assert client.delete(URL, params={'name': 'x'}).status_code == 403
    assert client.delete(f'{URL}/people', params={'username': 'x'}).status_code == 403


def test_members_and_included_groups_get_access(login, app_buckets):
    app_buckets.create('abi', access=[AccessEntry(group='Mathe-LK', role='reader')])
    login(ADMIN)
    client = login(ADMIN)
    assert put(client, '10er', includes=['10a', '10b']).status_code == 200
    assert put(client, 'Mathe-LK', members=['no'], includes=['10er']).status_code == 200
    for user, expected in ((MIA, ['abi']), (NOBODY, ['abi']), (EDITOR, [])):
        assert [item['slug'] for item in login(user).get('/api/buckets').json()] == expected
    assert login(MIA).get('/api/me').json()['groups'] == ['10a', '10er', 'Mathe-LK']


def test_own_groups_never_make_admins(login, monkeypatch):
    client = login(ADMIN)
    assert put(client, 'admins', members=['no']).status_code == 409
    assert put(client, 'chefs', members=['no']).status_code == 200
    monkeypatch.setattr(membership.config, 'TINO_ADMIN_GROUPS', {'admins', 'chefs'})
    assert login(NOBODY).get('/api/me').json()['is_admin'] is False


def test_circles_end(login):
    client = login(ADMIN)
    put(client, 'a', includes=['b'])
    put(client, 'b', includes=['a', 'b'], members=['mia'])
    assert names(client)['a'] == ['mia']


def test_rename_reaches_buckets_and_groups(login, app_buckets):
    app_buckets.create('abi', access=[AccessEntry(group='LK', role='reader')])
    client = login(ADMIN)
    put(client, 'LK', members=['mia'])
    put(client, 'alle', includes=['LK'])
    assert put(client, 'alle', members=[]).status_code == 409
    assert put(client, 'LK 1', old_name='LK', members=['mia']).status_code == 200
    assert names(client)['alle'] == ['mia']
    assert app_buckets.get('abi').access == [AccessEntry(group='LK 1', role='reader')]
    assert put(client, 'neu', old_name='LK').status_code == 404


def test_deleting_does_not_open_buckets(login, app_buckets, monkeypatch):
    monkeypatch.setattr(membership.config, 'TINO_DEFAULT_ROLE', 'editor')
    app_buckets.create('abi', access=[AccessEntry(group='LK', role='reader')])
    client = login(ADMIN)
    put(client, 'LK', members=['mia'])
    put(client, 'alle', includes=['LK'])
    assert client.delete(URL, params={'name': 'LK'}).status_code == 200
    assert names(client) == {'admins': [], 'alle': [], 'LK': []}
    assert login(MIA).get('/api/buckets').json() == []


def test_list_of_people(login):
    membership.remember_login('mia', 'Mia M.', ['10a'])
    client = login(ADMIN)
    put(client, 'LK', members=['tom'], includes=['10a'])
    result = client.get(URL).json()
    assert [(item['username'], item['name'], item['all_groups']) for item in result['people']] == [
        ('mia', 'Mia M.', ['10a', 'LK']), ('tom', '', ['LK'])]
    assert names(client)['LK'] == ['mia', 'tom']
    assert client.delete(f'{URL}/people', params={'username': 'mia'}).status_code == 200
    assert names(client)['LK'] == ['tom']


@pytest.mark.parametrize('body', [{'name': ' '}, {'name': 'a', 'members': ['']}])
def test_invalid(login, body):
    assert login(ADMIN).put(URL, json=body).status_code == 422


def test_what_the_visibility_menu_needs(login, monkeypatch):
    monkeypatch.setattr(membership.config, 'TINO_DEFAULT_ROLE', 'reader')
    result = login(ADMIN).get(URL).json()
    assert (result['default_role'], result['admin_groups']) == ('reader', ['admins'])


def test_classes(login, app_buckets):
    app_buckets.create('physik', access=[AccessEntry(group='7b', role='reader')])
    app_buckets.create('abi', access=[AccessEntry(group='K1', role='reader')])
    client = login(ADMIN)
    assert put(client, 'Physik 7', includes=['7b'], is_class=True).status_code == 200
    assert put(client, 'K1', members=['mia'], is_class=True).status_code == 200
    assert put(client, 'AG', members=['mia']).status_code == 200
    assert client.put(f'{URL}/class', json={'name': '7a', 'is_class': True}).status_code == 200
    assert client.put(f'{URL}/class', json={'name': 'admins', 'is_class': True}).status_code == 409
    found = {item['name']: item for item in client.get(f'{URL}/classes').json()}
    assert {name: item['buckets'] for name, item in found.items()} == {
        '7a': [], 'K1': ['abi'], 'Physik 7': ['physik']}
    assert found['Physik 7']['groups'] == ['Physik 7', '7b']
    assert {name: item['short'] for name, item in found.items()} == {
        '7a': '7a', 'K1': 'K1', 'Physik 7': '7'}
    assert len({item['colour'] for item in found.values()}) == 3
    look = {'colour': '#123456', 'short': 'LK'}
    assert put(client, 'K1', old_name='K1', is_class=True, look=look).status_code == 200
    assert put(client, 'K1', old_name='K1', is_class=True, look={'colour': 'red'}).status_code == 422
    after = {item['name']: item for item in client.get(f'{URL}/classes').json()}
    assert (after['K1']['colour'], after['K1']['short']) == ('#123456', 'LK')
    assert after['7a'] == found['7a']
    assert put(client, 'K2', old_name='K1', members=['mia']).status_code == 200
    client.delete(URL, params={'name': 'Physik 7'})
    assert [item['name'] for item in client.get(f'{URL}/classes').json()] == ['7a', 'K2']
    login(EDITOR)
    assert client.get(f'{URL}/classes').json() == []
    assert client.put(f'{URL}/class', json={'name': 'x', 'is_class': True}).status_code == 403


def test_classes_of_a_student(login, app_buckets):
    for slug, group in (('physik', '7c'), ('mathe', 'K1'), ('geheim', 'K2'), ('ag', 'team-viewers')):
        app_buckets.create(slug, access=[AccessEntry(group=group, role='reader')])
    client = login(ADMIN)
    name = VIEWER.username
    for group, members in (('7c', [name]), ('K2', ['jemand'])):
        put(client, group, members=members, is_class=True)
    login(VIEWER)
    assert client.get(f'{URL}/classes').json() == []
    login(ADMIN)
    put(client, 'K1', members=[name], is_class=True)
    login(VIEWER)
    found = client.get(f'{URL}/classes').json()
    assert {item['name']: sorted(item['buckets']) for item in found} == {'7c': ['ag', 'physik'], 'K1': ['ag', 'mathe']}
    assert all(set(item) == {'name', 'short', 'colour', 'buckets'} for item in found)


def test_packages_of_a_student_belong_to_classes(login, app_buckets):
    app_buckets.create('physik', access=[AccessEntry(group='7c', role='reader'), AccessEntry(group='K1', role='reader')])
    dependencies.get_file_service().write('physik', 'x-A.typ', 'x')
    client = login(ADMIN)
    for group in ('7c', 'K1'):
        put(client, group, members=[VIEWER.username], is_class=True)
    task = {'bucket': 'physik', 'path': 'x-A.typ'}
    assert client.post('/api/packages', json={'title': 'P', 'due': '', 'text': '', 'groups': ['K1'], 'tasks': [task]}).status_code < 300
    login(VIEWER)
    [package] = client.get('/api/packages').json()['packages']
    assert package['classes'] == ['K1']
    assert 'groups' not in package
