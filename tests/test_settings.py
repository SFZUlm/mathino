'''Tests for the settings of the administrators.'''

import json

import pytest

from tino import dependencies, membership, settings
from tino.models import AccessEntry
from tino.settings import DEFAULTS, Settings, describe

from .conftest import ADMIN, EDITOR, NOBODY, VIEWER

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
        {'short': 'Alg', 'name': 'Algebra', 'colour': '#aa00ff', 'classes': []}]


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
    ('// Typ: Ana', 'x-A.typ', 'Ana'),
    ('// x: Titel\n//typ:  analysis ', 'x-A.typ', 'Ana'),
    ('// Typ: Geom\nTeil · Analysis', 'x-Sto-A.typ', 'Geom'),
    ('// Typ: -\nTeil · Analysis', 'x-Sto-A.typ', ''),
    ('// Typ: Quatsch', 'x-Sto-A.typ', 'Sto'),
])
def test_topic(source, path, topic):
    assert describe(source, path, DEFAULTS)['topic'] == topic


@pytest.mark.parametrize('source, path, topic, result', [
    ('= Text', 'x.typ', 'Ana', '// Typ: Ana\n= Text'),
    ('', 'x.typ', 'Ana', '// Typ: Ana\n'),
    ('// x: Titel\n= Text', 'x.typ', 'Ana', '// x: Titel\n// Typ: Ana\n= Text'),
    ('// · Sto\n= Text', 'x.typ', 'Ana', '// Typ: Ana\n= Text'),
    ('// x: Titel\n// Typ: Sto\n= Text', 'x.typ', '', '// x: Titel\n= Text'),
    ('// Typ: Sto\n= Text', 'x-Ana.typ', '', '// Typ: -\n= Text'),
    ('// · wichtig', 'x.typ', 'Sto', '// Typ: Sto\n// · wichtig'),
])
def test_with_topic(source, path, topic, result):
    text = settings.with_topic(source, path, topic, DEFAULTS.topics)
    assert text == result
    assert describe(text, path, DEFAULTS)['topic'] == topic
    assert settings.with_topic(text, path, topic, DEFAULTS.topics) == text


def test_type_is_no_title():
    assert describe('// Typ: Ana', 'x.typ', DEFAULTS)['title'] == ''
    assert describe('// Typ: Ana\n// x: Titel', 'x.typ', DEFAULTS)['title'] == 'Titel'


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


def test_old_settings_still_work(client, login, data_dir):
    old = {key: BODY[key] for key in ('topics', 'parts', 'colours', 'tags')}
    holidays = [{'name': 'Ferien', 'first': '2027-05-07', 'last': '2027-05-07'}]  # up to 1.17
    (data_dir / 'mathino.json').write_text(json.dumps(old | {'holidays': holidays}))
    assert login(NOBODY).get(URL).json() == BODY
    assert login(ADMIN).put(URL, json=old | {'holidays': holidays}).status_code == 200
    assert 'holidays' not in client.get(URL).json()


# ── Types of tasks by class ──


def _with_classes(**classes):
    return DEFAULTS.model_copy(update={'topics': [
        topic.model_copy(update={'classes': classes.get(topic.short, [])}) for topic in DEFAULTS.topics]})


def test_types_belong_to_classes(app_env, acl_bucket, login):  # pylint: disable=unused-argument
    buckets = dependencies.get_bucket_service()
    chosen = _with_classes(Ana=['7c'], Geom=['K1', '7c'])

    def shorts(slug):
        return [topic.short for topic in settings.for_bucket(chosen, buckets.get(slug)).topics]

    buckets.create('physik', access=[AccessEntry(group='7c', role='reader')])
    buckets.create('mathe', access=[AccessEntry(group='schule', role='reader')])
    assert shorts('mathe') == ['Ana', 'Geom', 'Sto']
    membership.set_class('7c', True)
    membership.save_group('K1', [], ['schule'], None)
    membership.set_class('K1', True)
    assert shorts('physik') == ['Ana', 'Geom', 'Sto']
    assert shorts('mathe') == ['Geom', 'Sto']
    assert shorts(acl_bucket) == ['Ana', 'Geom', 'Sto']

    settings._store(chosen)  # pylint: disable=protected-access
    dependencies.get_file_service().write('mathe', 'x-A.typ', 'x #sym.dot.c Analysis')
    assert login(ADMIN).get('/api/buckets/mathe/progress/tasks').json()['x-A.typ']['topic'] == ''
    assert login(VIEWER).get(URL).json()['topics'][0]['classes'] == []
    assert login(ADMIN).get(URL).json()['topics'][0]['classes'] == ['7c']


def test_types_follow_the_name_of_a_class(app_env):  # pylint: disable=unused-argument
    settings._store(_with_classes(Ana=['7c'], Geom=['K1', '7c']))  # pylint: disable=protected-access

    def classes():
        return [topic.classes for topic in settings.load().topics]

    settings.rename_class('7c', '8c')
    assert classes() == [['8c'], ['K1', '8c'], []]
    settings.rename_class('8c', None)
    assert classes() == [[], ['K1'], []]


def test_new_file_gets_its_type(app_env, acl_bucket, login):  # pylint: disable=unused-argument
    admin = login(ADMIN)
    for path in ('Geom1-A.typ', 'neu.typ'):
        admin.post('/api/buckets/proj/files', json={'path': path, 'content': ''})
    files = dependencies.get_file_service()
    assert files.read('proj', 'Geom1-A.typ')['content'] == '// Typ: Geom\n'
    assert files.read('proj', 'neu.typ')['content'] == ''
