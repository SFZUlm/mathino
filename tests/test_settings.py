'''Tests for the settings of the administrators.'''

import json

import pytest

from tino import settings
from tino.settings import DEFAULTS, Settings, describe

from .conftest import ADMIN, EDITOR, NOBODY

URL = '/api/settings'
BODY = DEFAULTS.model_dump()


def change(**values):
    '''The default settings with some changes.'''
    return Settings.model_validate(BODY | values)


@pytest.fixture(autouse=True)
def data_dir(monkeypatch, tmp_path):
    '''Keep the settings of each test in its own directory.'''
    monkeypatch.setattr(settings.config, 'TINO_DATA_DIR', tmp_path)
    return tmp_path


def test_only_admins_may_change_them(client, login):
    assert client.get(URL).status_code == 401
    for user in (NOBODY, EDITOR):
        login(user)
        assert client.get(URL).json() == BODY
        assert client.put(URL, json=BODY).status_code == 403
        assert client.post(f'{URL}/check', json=BODY).status_code == 403
        assert client.get(f'{URL}/defaults').status_code == 403
    login(ADMIN)
    new = BODY | {'topics': [{'short': 'Alg', 'name': ' Algebra ', 'colour': '#AA00FF'}]}
    assert client.put(URL, json=new).status_code == 200
    assert client.get(URL).json()['topics'] == [
        {'short': 'Alg', 'name': 'Algebra', 'colour': '#aa00ff'}]


def test_broken_file_falls_back_to_the_defaults(client, login, data_dir):
    login(NOBODY)
    (data_dir / 'mathino.json').write_text('{"topics": 1')
    assert client.get(URL).json() == BODY


@pytest.mark.parametrize('values', [
    {'parts': []},
    {'parts': ['#teil()']},
    {'parts': ['{x}']},
    {'parts': ['{x}{x})']},
    {'topics': [BODY['topics'][0], BODY['topics'][0] | {'short': 'ANA'}]},
    {'topics': [BODY['topics'][0] | {'colour': 'red;}'}]},
    {'topics': [BODY['topics'][0] | {'short': 'A-B'}]},
    {'topics': [BODY['topics'][0] | {'name': '  '}]},
    {'regularity': {'active_weeks': 101}},
    {'holidays': [{'name': 'Ostern', 'first': '2027-04-03', 'last': '2027-03-25'}]},
    {'holidays': [{'name': 'Ostern', 'first': '2027-02-30', 'last': '2027-03-25'}]},
])
def test_invalid(login, values):
    assert login(ADMIN).put(URL, json=BODY | values).status_code == 422


@pytest.mark.parametrize('source, path, topic', [
    ('Teil A #sym.dot.c Analysis', 'x-A.typ', 'Ana'),
    ('Teil A · Analytische Geometrie · x', 'x-A.typ', 'Geom'),
    ('Teil A #sym.dot.c Sto', 'x-A.typ', 'Sto'),
    ('#sym.dot.c Analysisches', 'x-A.typ', ''),
    ('', 'a/2023-Ana-3-A.typ', 'Ana'),
    ('', '2023-geom2-A.typ', 'Geom'),
    ('', 'Ana/Banane-A.typ', ''),
])
def test_topic(source, path, topic):
    assert describe(source, path, DEFAULTS)['topic'] == topic


@pytest.mark.parametrize('pattern, line, part', [
    ('#teil("{x}")', '  #teil("a")[Text]', 'a'),
    ('#teil("{x}")', 'Text #teil("a")', None),
    ('*{x})*', '*b)* Berechne $f(x)$', 'b'),
    ('+ {x}', '+ c Text', 'c'),
    ('== Teil {x}:', '== Teil a1: Los', 'a1'),
])
def test_part_patterns(pattern, line, part):
    sections = describe(line, 'x-A.typ', change(parts=[pattern]))['sections']
    assert sections == ([{'name': '', 'parts': [part]}] if part else [])


def test_check(acl_bucket, app_env, login):
    root = app_env / acl_bucket
    (root / 'T1-A.typ').write_text('// T1: Titel\n#sym.dot.c Analysis\n#teil("a")\n#teil("b")')
    (root / 'T2-A.typ').write_text('*a)* x')
    (root / 'T1-L.typ').write_text('#teil("a")')
    client = login(ADMIN)
    result = client.post(f'{URL}/check', json=BODY).json()
    assert (result['tasks'], result['parts']) == (2, 2)
    assert result['topics'] == {'Ana': 1, '': 1}
    assert [path.split(': ')[1] for path in result['without_parts']] == ['T2-A.typ']
    both = BODY | {'parts': ['#teil("{x}")', '*{x})*']}
    assert client.post(f'{URL}/check', json=both).json()['parts'] == 3


def test_colours(client, login, data_dir):
    css = client.get('/api/theme.css').text
    assert '--accent-60:var(--cd-' in css and '--frame:#ffd400' in css
    assert '#4598ff' in client.get('/api/icon.svg').text
    colours = {'accent': '#AA0000', 'logo': None, 'frame': '#00ff00'}
    admin = login(ADMIN)
    assert admin.put(URL, json=BODY | {'colours': colours}).json()['colours']['accent'] == '#aa0000'
    client.cookies.clear()
    css = client.get('/api/theme.css').text
    assert '--accent-60:#aa0000;' in css and '--frame:#00ff00' in css
    assert '#aa0000' in client.get('/api/icon.svg').text
    bad = {'accent': 'red}body{display:none'}
    assert login(ADMIN).put(URL, json=BODY | {'colours': bad}).status_code == 422
    (data_dir / 'mathino.json').write_text('{"topics": [], "parts": ["a{x}"]}')
    assert client.get(URL).json()['colours'] == BODY['colours']


def test_static_files_are_checked_for_updates(client):
    first = client.get('/css/styles.css')
    assert first.headers['cache-control'] == 'no-cache'

    again = client.get('/css/styles.css', headers={'If-None-Match': first.headers['etag']})
    assert again.status_code == 304
    assert again.headers['cache-control'] == 'no-cache'


def test_old_settings_get_holidays_and_limits(client, login, data_dir):
    old = {key: BODY[key] for key in ('topics', 'parts', 'colours', 'tags')}
    (data_dir / 'mathino.json').write_text(json.dumps(old))
    assert login(NOBODY).get(URL).json() == BODY
    holidays = [{'name': 'Brückentag', 'first': '2027-05-07', 'last': '2027-05-07'}]
    assert login(ADMIN).put(URL, json=old | {'holidays': holidays}).status_code == 200
    assert client.get(URL).json()['holidays'] == holidays
