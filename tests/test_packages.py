'''Tests for the packages of tasks.'''

import pytest

from tino import membership, packages
from tino.models import AccessEntry, User

from .conftest import ADMIN, EDITOR, NOBODY

URL = '/api/packages'
BODY = {
    'title': ' Woche 1 ', 'text': 'Viel Erfolg', 'groups': ['10a'], 'due': '2027-01-15',
    'tasks': [{'bucket': 'eins', 'path': 'T-A.typ'}, {'bucket': 'zwei', 'path': 'U-A.typ'}, {'bucket': 'eins', 'path': 'T-A.typ'}],
}
MIA = User(username='mia', email='', groups=['10a'])
BEN = User(username='ben', email='', groups=['10b'])


@pytest.fixture(autouse=True)
def _buckets(app_env, app_buckets):
    app_buckets.create('eins', access=[AccessEntry(group='10a', role='reader'), AccessEntry(group='10b', role='reader')])
    app_buckets.create('zwei', access=[AccessEntry(group='10b', role='reader')])
    (app_env / 'eins' / 'T-A.typ').write_text('Text')
    (app_env / 'zwei' / 'U-A.typ').write_text('Text')


@pytest.fixture
def package(login):
    res = login(ADMIN).post(URL, json=BODY)
    assert res.status_code == 201
    return res.json()['packages'][0]


def test_only_administrators_make_packages(login, package):
    assert package['title'] == 'Woche 1'
    assert len(package['tasks']) == 2
    for user in (MIA, EDITOR):
        client = login(user)
        assert client.post(URL, json=BODY).status_code == 403
        assert client.put(f'{URL}/{package["id"]}', json=BODY).status_code == 403
        assert client.delete(f'{URL}/{package["id"]}').status_code == 403
        assert client.get(f'{URL}/groups').status_code == 403
    assert login(ADMIN).get(f'{URL}/groups').json() == ['10a', '10b']


def test_groups_see_what_they_may_open(login, package):
    found = login(MIA).get(URL).json()
    assert found['can_edit'] is False
    assert found['packages'] == [{
        'id': package['id'], 'title': 'Woche 1', 'text': 'Viel Erfolg', 'due': '2027-01-15',
        'created': package['created'], 'tasks': [{'bucket': 'eins', 'path': 'T-A.typ'}], 'is_mine': True, 'classes': []}]
    assert package['closed'] == [{'group': '10a', 'bucket': 'zwei'}]
    for user in (BEN, NOBODY):
        assert login(user).get(URL).json()['packages'] == []


def test_groups_made_in_mathino(login):
    membership.save_group('LF', ['ben'], ['10a'], None)
    login(ADMIN).post(URL, json=BODY | {'groups': ['LF']})
    assert len(login(MIA).get(URL).json()['packages']) == 1
    assert len(login(BEN).get(URL).json()['packages'][0]['tasks']) == 2


def test_change_and_delete(login, package):
    client = login(ADMIN)
    url = f'{URL}/{package["id"]}'
    [changed] = client.put(url, json=BODY | {'title': 'Neu', 'groups': ['10b'], 'due': ''}).json()['packages']
    assert (changed['id'], changed['title'], changed['due'], changed['closed']) == (package['id'], 'Neu', '', [])
    assert login(MIA).get(URL).json()['packages'] == []
    assert login(ADMIN).delete(url).json()['packages'] == []
    assert login(ADMIN).delete(url).status_code == login(ADMIN).put(url, json=BODY).status_code == 404


@pytest.mark.parametrize('values, status', [
    ({'title': '  '}, 422), ({'groups': []}, 422), ({'groups': ['fremd']}, 422), ({'groups': ['admins']}, 422),
    ({'tasks': []}, 422), ({'due': '2027-02-30'}, 422), ({'tasks': [{'bucket': 'eins', 'path': 'fehlt-A.typ'}]}, 404),
    ({'tasks': [{'bucket': 'fehlt', 'path': 'T-A.typ'}]}, 404), ({'tasks': [{'bucket': 'eins', 'path': 'T-L.typ'}]}, 422),
])
def test_invalid_packages(login, values, status):
    assert login(ADMIN).post(URL, json=BODY | values).status_code == status


def test_files_are_moved_or_deleted(login, package, app_env, monkeypatch):  # pylint: disable=unused-argument
    (app_env / 'eins' / 'T-A.typ').rename(app_env / 'eins' / 'N-A.typ')
    assert login(MIA).get(URL).json()['packages'] == []
    packages.move('eins', 'T-A.typ', 'eins', 'N-A.typ')
    assert login(MIA).get(URL).json()['packages'][0]['tasks'] == [{'bucket': 'eins', 'path': 'N-A.typ'}]
    monkeypatch.setattr(packages, 'MAX_PACKAGES', 1)
    body = BODY | {'tasks': BODY['tasks'][1:2]}
    assert login(ADMIN).post(URL, json=body).status_code == 409


def test_number_of_finished_packages(login, package, app_env):
    (app_env / 'eins' / 'T-A.typ').write_text('#teil("a")\n#teil("b")\n')
    login(ADMIN).put(f'{URL}/{package["id"]}', json=BODY)
    pupils = [User(username=f's{number}', email='', groups=['10a']) for number in range(5)]
    count = lambda: login(ADMIN).get(f'{URL}/finished').json()[package['id']]  # noqa: E731
    for user in (*pupils[:4], ADMIN, BEN):
        membership.remember_login(user.username, user.username, user.groups)
    assert count() == {'members': 4, 'finished': None}
    membership.remember_login('s4', 's4', ['10a'])
    for user, done in zip(pupils, (['a', 'b'], ['a'], ['a', 'b'])):
        res = login(user).put('/api/buckets/eins/progress/entry/T-A.typ', json={'done': done, 'total': 2})
        assert res.status_code == 200
    assert count() == {'members': 5, 'finished': 2}
    assert login(MIA).get(f'{URL}/finished').status_code == 403


def test_renamed_group_keeps_its_packages(app_env):  # pylint: disable=unused-argument
    # pylint: disable=protected-access
    packages._store([{'id': 'a', 'groups': ['K1', 'x']}, {'id': 'b', 'groups': ['x']}])
    packages.rename_group('K1', 'K2')
    assert [item['groups'] for item in packages._load()] == [['K2', 'x'], ['x']]
