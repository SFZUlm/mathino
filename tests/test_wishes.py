'''Tests for the wishes of a closer look at a task.'''

import pytest

from tino import membership, wishes
from tino.models import AccessEntry, User

from .conftest import ACL, ADMIN, EDITOR, NOBODY, VIEWER

URL = '/api/wishes'
BODY = {'bucket': 'proj', 'task': 'T-A.typ', 'to': 'vi', 'text': ' Teil b '}
MIA = User(username='mia', email='', groups=['10a'])
BEN = User(username='ben', email='', groups=['10a'])


@pytest.fixture(autouse=True)
def _bucket(app_env, app_buckets):
    access = [*ACL, AccessEntry(group='10a', role='reader')]
    app_buckets.create('proj', access=access)
    (app_env / 'proj' / 'T-A.typ').write_text('Text')
    for person in (MIA, BEN, VIEWER, EDITOR, ADMIN, NOBODY):
        membership.remember_login(person.username, person.username.title(), person.groups)


def test_recipients_are_viewers_editors_and_administrators(login):
    names = lambda user: [item['name'] for item in login(user).get(f'{URL}/recipients/proj').json()]  # noqa: E731
    assert names(MIA) == ['Admin', 'Ed', 'Vi']
    assert names(VIEWER) == ['Admin', 'Ed']
    membership.save_group('Kurs', ['mia', 'vi'], [], None)
    assert names(MIA) == ['Vi', 'Admin', 'Ed']
    assert login(NOBODY).get(f'{URL}/recipients/proj').status_code == 404


def test_only_both_people_see_a_wish(login):
    sent = login(MIA).post(URL, json=BODY).json()
    assert sent['can_receive'] is False and sent['received'] == []
    [wish] = sent['sent']
    assert (wish['name'], wish['task'], wish['text']) == ('Vi', 'T-A.typ', 'Teil b')
    found = login(VIEWER).get(URL).json()
    assert found['can_receive'] is True
    assert found['received'] == [
        {**wish, 'name': 'Mia', 'groups': ['10a'], 'is_new': True}]
    for other in (BEN, EDITOR, ADMIN, NOBODY):
        seen = login(other).get(URL).json()
        assert seen['received'] == seen['sent'] == []
        assert login(other).delete(f'{URL}/{wish["id"]}').status_code == 404


def test_seen_and_done(login):
    login(MIA).post(URL, json=BODY)
    login(MIA).post(f'{URL}/seen')
    client = login(VIEWER)
    assert client.get(URL).json()['received'][0]['is_new'] is True
    [wish] = client.post(f'{URL}/seen').json()['received']
    assert wish['is_new'] is False
    assert client.delete(f'{URL}/{wish["id"]}').json()['received'] == []
    assert login(MIA).get(URL).json()['sent'] == []


def test_a_second_wish_replaces_the_first(login):
    client = login(MIA)
    client.post(URL, json=BODY)
    [wish] = client.post(URL, json=BODY | {'to': 'ed', 'text': ''}).json()['sent']
    assert wish['name'] == 'Ed'
    assert client.delete(f'{URL}/{wish["id"]}').json()['sent'] == []


@pytest.mark.parametrize('values, status', [
    ({'to': 'ben'}, 422), ({'to': 'mia'}, 422), ({'to': 'fremd'}, 422), ({'task': 'fehlt.typ'}, 404),
    ({'task': '../x.typ'}, 404), ({'bucket': 'fehlt'}, 404), ({'text': 'x' * 301}, 422),
])
def test_invalid_wishes(login, values, status):
    assert login(MIA).post(URL, json=BODY | values).status_code == status


def test_limit_and_access(login, monkeypatch):
    assert login(NOBODY).post(URL, json=BODY).status_code == 404
    monkeypatch.setattr(wishes, 'MAX_WISHES', 0)
    assert login(MIA).post(URL, json=BODY).status_code == 409


def test_wish_stays_with_a_renamed_file(login):
    login(MIA).post(URL, json=BODY)
    body = {'old_path': 'T-A.typ', 'new_path': 'x/N-A.typ', 'target': 'proj'}
    assert login(EDITOR).post('/api/buckets/proj/progress/move', json=body).status_code == 200
    assert login(VIEWER).get(URL).json()['received'][0]['task'] == 'x/N-A.typ'


def test_nobody_without_rights_keeps_wishes(login, app_buckets):
    login(MIA).post(URL, json=BODY)
    app_buckets.update('proj', access=[AccessEntry(group='10a', role='reader')])
    assert login(VIEWER).get(URL).json()['received'] == []
