'''Tests for setting up the login with the school server.'''

import json

import pytest

from tino import auth, config, login_config
from tino.models import User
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
    main = answer.json()['servers'][0]
    assert main['has_secret'] is True
    assert main['draft']['base_url'] == 'https://mathino.schule.de'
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
    assert client.put(URL, json=DRAFT | {'client_id': 'anders'}).json()['servers'][0]['trial'] is None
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


# ── Another login service ──

OTHER = {'server': 'new', 'label': 'SFZ Ülm', 'issuer': 'https://sfz.de', 'client_id': 'id',
         'client_secret': 'anders'}


@pytest.fixture
def other(tmp_path, monkeypatch):
    """A second login service that is switched on."""
    draft = {'base_url': '', 'issuer': 'https://sfz.de', 'client_id': 'id', 'client_secret': 'anders',
             'scopes': '', 'groups_claim': '', 'admin_users': [], 'admin_groups': []}
    active = draft | {'chosen_scopes': 'openid'}
    login_config.store(tmp_path, {'label': 'IServ', 'others': {
        'sfz': {'label': 'SFZ', 'draft': draft, 'chosen_scopes': 'openid', 'active': active}}})
    monkeypatch.setattr(config, 'OIDC_SERVERS', {'sfz': active})


class _Client:
    """Stand-in for the client of a login service."""

    server_metadata = {}

    def __init__(self, name):
        self.name = name

    async def authorize_access_token(self, _request):
        return {'userinfo': {'preferred_username': self.name, 'groups': ['admins', '10a']}}


def test_names_of_another_server_are_distinct(client, other, monkeypatch):  # pylint: disable=unused-argument
    """Neither the name nor the groups of an administrator help at another server."""
    monkeypatch.setattr(config, 'TINO_ADMIN_USERS', {'mia'})
    monkeypatch.setattr(auth.oauth, 'oidc_sfz', _Client('mia'), raising=False)
    client.get('/oidc/callback/sfz', follow_redirects=False)
    me = client.get('/api/me').json()
    assert (me['username'], me['groups'], me['is_admin']) == ('mia@sfz', ['admins@sfz', '10a@sfz'], False)
    monkeypatch.setattr(config, 'OIDC_SERVERS', {})
    assert client.get('/api/me').status_code == 401


def test_nobody_can_pretend_to_be_from_another_server(client, other, monkeypatch):  # pylint: disable=unused-argument
    monkeypatch.setattr(auth.oauth, 'oidc', _Client('mia@sfz'), raising=False)
    assert client.get('/oidc/callback', follow_redirects=False).status_code == 403


@pytest.mark.anyio
async def test_start_without_the_login_service(monkeypatch):
    class Unreachable:
        def register(self, name, **_):
            setattr(self, name, self)

        async def load_server_metadata(self):
            raise RuntimeError('any library error')
    monkeypatch.setattr(auth, 'oauth', Unreachable())
    await auth.setup_oauth()


def test_public_list(client, other):  # pylint: disable=unused-argument
    assert client.get(f'{URL}/servers').json() == [
        {'id': 'main', 'label': 'IServ'}, {'id': 'sfz', 'label': 'SFZ'}]
    assert client.get('/oidc/login/fehlt').status_code == 404


def test_adding_another_server(login, tmp_path, monkeypatch):
    async def restart():
        pass
    monkeypatch.setattr(routes, '_restart', restart)
    monkeypatch.setattr(config, 'TINO_BASE_URL', 'https://mathino.schule.de')
    client = login(ADMIN)
    client.put(URL, json=DRAFT)
    main = login_config.load(tmp_path)['draft']
    assert client.put(URL, json=OTHER | {'label': ''}).status_code == 422
    answer = client.put(URL, json=OTHER).json()
    assert answer['current'] == 'sfz-uelm' and 'anders' not in str(answer)
    assert answer['servers'][1]['callback'] == 'https://mathino.schule.de/oidc/callback/sfz-uelm'
    assert client.put(URL, json=OTHER).json()['current'] == 'sfz-uelm-2'
    data = login_config.load(tmp_path)
    assert data['draft'] == main
    assert client.post(f'{URL}/on', json={'server': 'sfz-uelm'}).status_code == 409
    part = data['others']['sfz-uelm']
    part['trial'] = {'username': 'x', 'is_admin': False,
                     'fingerprint': login_config.fingerprint(part['draft'])}
    login_config.store(tmp_path, data)
    assert client.post(f'{URL}/on', json={'server': 'sfz-uelm'}).status_code == 200
    assert login_config.load(tmp_path)['others']['sfz-uelm']['active']['client_secret'] == 'anders'
    assert 'active' not in login_config.load(tmp_path)
    assert client.delete(f'{URL}/others/main').status_code == 404
    assert client.delete(f'{URL}/others/sfz-uelm').json()['restarts'] is True
    assert client.delete(f'{URL}/others/sfz-uelm-2').json()['restarts'] is False


def test_not_removing_the_own_server(login, other, monkeypatch):  # pylint: disable=unused-argument
    monkeypatch.setattr(config, 'TINO_ADMIN_USERS', {'ich@sfz'})
    client = login(User(username='ich@sfz', email='', groups=[]))
    assert client.delete(f'{URL}/others/sfz').status_code == 409
