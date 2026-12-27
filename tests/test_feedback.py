'''Tests for the voluntary and anonymous feedback.'''

import json
from datetime import UTC, datetime, timedelta

import pytest

from tino import config, feedback
from tino.models import AccessEntry, User

from .conftest import ACL, ADMIN, EDITOR, NOBODY, VIEWER

URL = '/api/feedback'
SOURCE = '// T: Titel\n#teil("a")\n*Aufgabe 2* mehr\n#teil("b")\n'
BODY = {'bucket': 'proj', 'groups': ['10a'], 'tasks': ['T-A.typ', 'Ganz-A.typ']}


def pupil(number, group='10a'):
    return User(username=f'schueler{number}', email='', groups=[group])


def token(number):
    return f'{number:032x}'


@pytest.fixture
def bucket(app_env, app_buckets):
    access = [*ACL, AccessEntry(group='10a', role='reader'), AccessEntry(group='10b', role='reader')]
    app_buckets.create('proj', access=access)
    (app_env / 'proj' / 'T-A.typ').write_text(SOURCE)
    (app_env / 'proj' / 'Ganz-A.typ').write_text('Text')
    return 'proj'


@pytest.fixture
def round_id(bucket, login):  # pylint: disable=unused-argument
    res = login(VIEWER).post(URL, json=BODY)
    assert res.status_code == 201
    return res.json()['mine'][0]['id']


def answer(client, round_id, number, ratings=None):
    ratings = ratings or {'T-A.typ': {'a': 3, '2 b': 1.5}}
    return client.put(f'{URL}/{round_id}/answer', json={'token': token(number), 'ratings': ratings}).status_code


def stored(round_id):
    return (config.TINO_DATA_DIR / 'feedback' / f'{round_id}.json').read_text()


def test_who_may_ask(bucket, login):  # pylint: disable=unused-argument
    for user, status in ((pupil(1), 403), (NOBODY, 403), (VIEWER, 201), (EDITOR, 201), (ADMIN, 201)):
        client = login(user)
        assert client.post(URL, json=BODY).status_code == status
        assert client.get(URL).json()['can_ask'] is (status == 201)
    assert login(pupil(1)).get(f'{URL}/groups/proj').status_code == 403
    assert login(VIEWER).get(f'{URL}/groups/proj').json() == [
        '10a', '10b', 'team-committers', 'team-editors', 'team-viewers']


@pytest.mark.parametrize('values, status', [
    ({'groups': []}, 422), ({'groups': ['fremd']}, 422), ({'groups': ['admins']}, 422), ({'tasks': []}, 422),
    ({'tasks': ['fehlt.typ']}, 404), ({'tasks': ['../x.typ']}, 404), ({'bucket': 'fehlt'}, 404),
    ({'until': (datetime.now(UTC) - timedelta(minutes=1)).isoformat()}, 422), ({'until': '2099-01-01T10:00:00'}, 422),
])
def test_invalid_rounds(bucket, login, values, status):  # pylint: disable=unused-argument
    assert login(VIEWER).post(URL, json=BODY | values).status_code == status


def test_only_the_chosen_groups_take_part(round_id, login):
    client = login(pupil(1))
    found = client.get(URL).json()
    assert found['mine'] == []
    assert found['open'] == [{
        'id': round_id, 'bucket': 'proj', 'until': '', 'owner': 'vi',
        'tasks': {'T-A.typ': ['a', '2 b'], 'Ganz-A.typ': ['ganze Aufgabe']}}]
    assert answer(client, round_id, 1) == 200
    for other in (pupil(2, '10b'), NOBODY, EDITOR, VIEWER):
        client = login(other)
        assert client.get(URL).json()['open'] == []
        assert answer(client, round_id, 2) == 404


def test_group_without_access_to_the_bucket_any_more(round_id, login, app_buckets):
    app_buckets.update('proj', access=ACL, user=ADMIN)
    client = login(pupil(1))
    assert client.get(URL).json()['open'] == []
    assert answer(client, round_id, 1) == 404


@pytest.mark.parametrize('ratings', [
    {}, {'T-A.typ': {}}, {'T-A.typ': {'z': 1}}, {'x.typ': {'a': 1}}, {'T-A.typ': {'a': 4}}, {'T-A.typ': {'a': 1.2}},
])
def test_invalid_answers(round_id, login, ratings):
    body = {'token': token(1), 'ratings': ratings}
    assert login(pupil(1)).put(f'{URL}/{round_id}/answer', json=body).status_code == 422


def test_nothing_tells_who_answered(round_id, login, caplog):
    caplog.set_level('DEBUG', logger='tino')
    caplog.clear()
    for number in (3, 1, 2):
        assert answer(login(pupil(number)), round_id, number) == 200
    text = stored(round_id)
    assert 'schueler' not in text and token(1) not in text
    answers = json.loads(text)['answers']
    assert list(answers) == sorted(answers)
    assert all(set(item) == {'T-A.typ'} for item in answers.values())
    assert 'schueler' not in caplog.text


def test_results_only_after_the_end_and_without_single_answers(round_id, login):
    for number in range(5):
        answer(login(pupil(number)), round_id, number,
               {'T-A.typ': {'a': 3 if number else 1} | ({'2 b': 2} if number else {})})
    client = login(VIEWER)
    mine = client.get(URL).json()['mine'][0]
    assert (mine['is_open'], mine['has_enough'], mine['count'], mine['results']) == (True, True, None, None)
    assert 'answers' not in mine
    done = client.post(f'{URL}/{round_id}/finish').json()['mine'][0]
    assert (done['is_open'], done['count']) == (False, 5)
    assert done['results'] == {
        'T-A.typ': {'a': {'1.0': 1, '3.0': 4}, '2 b': None}, 'Ganz-A.typ': {'ganze Aufgabe': None}}
    assert 'answers' not in json.loads(stored(round_id))
    assert answer(login(pupil(9)), round_id, 9) == 404


def test_too_few_answers_give_nothing(round_id, login):
    for number in range(4):
        answer(login(pupil(number)), round_id, number)
    client = login(VIEWER)
    assert client.get(URL).json()['mine'][0]['has_enough'] is False
    done = client.post(f'{URL}/{round_id}/finish').json()['mine'][0]
    assert (done['count'], done['results']) == (None, {})


def test_replace_and_withdraw(round_id, login):
    client = login(pupil(1))
    answer(client, round_id, 1)
    answer(client, round_id, 1, {'T-A.typ': {'a': 2}})
    assert list(json.loads(stored(round_id))['answers'].values()) == [{'T-A.typ': {'a': 2}}]
    assert client.post(f'{URL}/{round_id}/withdraw', json={'token': token(2)}).status_code == 200
    assert len(json.loads(stored(round_id))['answers']) == 1
    assert client.post(f'{URL}/{round_id}/withdraw', json={'token': token(1)}).status_code == 200
    assert json.loads(stored(round_id))['answers'] == {}


def test_ends_by_itself(bucket, login, monkeypatch):  # pylint: disable=unused-argument
    end = datetime.now(UTC) + timedelta(hours=1)
    login(VIEWER).post(URL, json=BODY | {'until': end.isoformat()})
    found = login(pupil(1)).get(URL).json()['open']
    assert datetime.fromisoformat(found[0]['until']) == end
    monkeypatch.setattr(feedback, '_now', lambda: end)
    assert login(pupil(1)).get(URL).json()['open'] == []
    assert answer(login(pupil(1)), found[0]['id'], 1) == 404
    assert login(VIEWER).get(URL).json()['mine'][0]['is_open'] is False


def test_only_the_owner_sees_and_ends_it(round_id, login):
    for user in (EDITOR, ADMIN, pupil(1)):
        client = login(user)
        assert client.get(URL).json()['mine'] == []
        assert client.post(f'{URL}/{round_id}/finish').status_code == 404
        assert client.delete(f'{URL}/{round_id}').status_code == 404
    assert login(VIEWER).delete(f'{URL}/{round_id}').json()['mine'] == []
