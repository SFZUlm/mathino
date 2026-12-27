'''Tests for setting up the login with the school server.'''

import json

import pytest

from tino import config, login_config
from tino.routers import login as routes

from .conftest import ADMIN, EDITOR

URL = '/api/login'
DRAFT = {'base_url': 'mathino.schule.de/', 'issuer': 'https://schule.de/iserv/', 'client_id': 'id',
         'client_secret': 'geheim', 'admin_users': ['r.muster']}


@pytest.fixture(autouse=True)
def _server(monkeypatch):
    async def problem(draft):
        return '', login_config.choose_scopes(draft, ['openid', 'iserv:groups'])
    monkeypatch.setattr(routes, '_problem', problem)


@pytest.mark.parametrize('text, url', [
    ('schule.de', 'https://schule.de'),
    ('https://schule.de/iserv/app/x?y=1', 'https://schule.de'),
    ('https://sso.de/realms/a/.well-known/openid-configuration', 'https://sso.de/realms/a'),
])
def test_server_url(text, url):
    assert login_config.server_url(text) == url


def test_group_names():
    info = {
        'groups': ['a', 'b'], 'one': 'c',
        'iserv:groups': {'12': {'id': 12, 'act': 'klasse.10a', 'name': 'Klasse 10a'}},
        'roles': [{'id': 'ROLE_TEACHER', 'name': 'Lehrer'}, {'id': 7, 'name': 'Sieben'}],
    }
    names = login_config.group_names(info, 'groups, one, iserv:groups,roles,fehlt')
    assert names == ['a', 'b', 'c', 'klasse.10a', 'ROLE_TEACHER', 'Sieben']


def test_only_for_admins(client, login):
    assert client.get(URL).status_code == 401
    login(EDITOR)
    assert client.get(URL).status_code == 403
    assert client.put(URL, json=DRAFT).status_code == 403
    assert client.post(f'{URL}/on', json={}).status_code == 403
    assert client.get('/oidc/trial', follow_redirects=False).status_code == 403


def test_secret_never_comes_back(login, tmp_path):
    client = login(ADMIN)
    answer = client.put(URL, json=DRAFT)
    assert answer.status_code == 200 and 'geheim' not in answer.text + client.get(URL).text
    assert answer.json()['has_secret'] is True
    assert answer.json()['draft']['base_url'] == 'https://mathino.schule.de'
    file = tmp_path / 'login.json'
    assert file.stat().st_mode & 0o077 == 0
    data = json.loads(file.read_text())
    assert data['chosen_scopes'] == 'openid profile email iserv:groups'
    kept = DRAFT | {'client_secret': ''}
    assert client.put(URL, json=kept | {'client_id': 'neu'}).status_code == 200
    assert json.loads(file.read_text())['draft']['client_secret'] == 'geheim'
    assert client.put(URL, json=kept | {'issuer': 'https://andere.de'}).status_code == 422


@pytest.mark.parametrize('change, detail', [
    ({'base_url': 'http://mathino.schule.de'}, 'needs_https'),
    ({'issuer': ''}, 'needs_https'),
    ({'client_id': ' '}, 'needs_client'),
    ({'admin_users': []}, 'needs_admin'),
])
def test_invalid(login, change, detail):
    answer = login(ADMIN).put(URL, json=DRAFT | change)
    assert (answer.status_code, answer.json()['detail']) == (422, detail)


def test_switching_on_needs_a_trial_as_admin(login, tmp_path, monkeypatch):
    async def restart():
        pass
    monkeypatch.setattr(routes, '_restart', restart)
    client = login(ADMIN)
    assert client.post(f'{URL}/on', json={}).status_code == 409
    client.put(URL, json=DRAFT)
    data = login_config.load(tmp_path)
    trial = {'username': 'r.muster', 'is_admin': True,
             'fingerprint': login_config.fingerprint(data['draft'])}
    for bad in ({'is_admin': False}, {'fingerprint': 'x'}):
        login_config.store(tmp_path, data | {'trial': trial | bad})
        assert client.post(f'{URL}/on', json={}).status_code == 409
    login_config.store(tmp_path, data | {'trial': trial})
    assert client.post(f'{URL}/on', json={}).json() == {'url': 'https://mathino.schule.de/login'}
    assert login_config.load(tmp_path)['active']['client_secret'] == 'geheim'
    assert client.put(URL, json=DRAFT | {'client_id': 'anders'}).json()['trial'] is None
    assert login_config.load(tmp_path)['active']['client_id'] == 'id'


def test_broken_file_stops_the_start(tmp_path):
    (tmp_path / 'login.json').write_text('{"active":')
    with pytest.raises(ValueError):
        login_config.load(tmp_path)


def test_admins_by_name(login, monkeypatch):
    monkeypatch.setattr(config, 'TINO_ADMIN_USERS', {'ed'})
    assert login(EDITOR).get('/api/me').json()['is_admin'] is True


def test_login_moves_to_the_public_address(client, monkeypatch):
    monkeypatch.setattr(config, 'TINO_BASE_URL', 'https://mathino.schule.de')
    answer = client.get('/oidc/login', follow_redirects=False)
    assert answer.headers['location'] == 'https://mathino.schule.de/oidc/login?moved'
