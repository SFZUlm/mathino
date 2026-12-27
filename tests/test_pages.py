'''Tests for the pages: after an update nobody may get old scripts or styles.'''

import re

import pytest

from tino import pages, settings

from .conftest import ADMIN


@pytest.fixture(autouse=True)
def data_dir(monkeypatch, tmp_path):
    monkeypatch.setattr(settings.config, 'TINO_DATA_DIR', tmp_path)


def test_pages_load_the_files_of_the_present_build(client, login):
    login_page = client.get('/login')
    login(ADMIN)
    index = client.get('/')
    for page in (login_page, index):
        assert page.headers['cache-control'] == 'private, no-cache'
        assert not re.search(r'(href|src)="(css|img|js)/', page.text)
        links = re.findall(r'"(f/[^"]+)"', page.text)
        assert len(links) > 1
        for link in links:
            if 'vendor' in link:
                continue
            found = client.get(f'/{link}')
            assert found.status_code == 200, link
            assert 'immutable' in found.headers['cache-control']


def test_files_are_public_but_older_builds_are_not_kept(client):
    link = re.search(r'"(f/[^"]+login-page.js)"', client.get('/login').text)[1]
    assert client.get(f'/{link}').status_code == 200
    old = client.get('/f/0123456789ab/js/login-page.js')
    assert old.status_code == 200
    assert old.headers['cache-control'] == 'no-store'
    assert client.get('/js/login-page.js').headers['cache-control'] == 'no-cache'
    for path in (f'/f/{pages.build()}/%2e%2e/%2e%2e/settings.py', '/f/%2e%2e/settings.py', '/f/%2e%2e/%2e%2e/settings.py'):
        assert client.get(path).status_code == 404


def test_address_changes_with_the_files(monkeypatch, tmp_path):
    monkeypatch.setattr(pages, 'STATIC_DIR', tmp_path)
    (tmp_path / 'a.js').write_text('1')
    names = []
    for text in ('1', '2'):
        (tmp_path / 'a.js').write_text(text)
        pages.build.cache_clear()
        names.append(pages.build())
    pages.build.cache_clear()
    assert names[0] != names[1]


def test_address_of_the_colours_changes_with_them(client, login):
    login(ADMIN)
    before = re.search(r'api/theme\.css\?\w+', client.get('/').text)[0]
    body = settings.DEFAULTS.model_dump() | {'colours': {'accent': '#123456'}}
    assert client.put('/api/settings', json=body).status_code == 200
    after = re.search(r'api/theme\.css\?\w+', client.get('/').text)[0]
    assert before != after
    assert client.get(f'/{after}').status_code == 200


def test_proxies_keep_no_answers_of_the_api(client, login):
    assert client.get('/api/me').headers['cache-control'] == 'private, no-cache'
    login(ADMIN)
    assert client.get('/api/settings').headers['cache-control'] == 'private, no-cache'
