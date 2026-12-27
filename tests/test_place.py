'''Tests for the place where a user stopped.'''

import pytest

from tino import config

from .conftest import EDITOR, VIEWER

URL = '/api/place'
PLACE = {
    'files': [{'slug': 'proj', 'path': 'x/T.html', 'query': '?n=5'}, None], 'active': 1, 'bucket': 'proj',
    'is_overview': True, 'is_beside': False,
}


def test_everybody_has_an_own_place(app_env, login):  # pylint: disable=unused-argument
    client = login(VIEWER)
    assert client.get(URL).json() is None
    assert client.put(URL, json=PLACE).status_code == 204
    assert client.get(URL).json() == PLACE
    assert login(EDITOR).get(URL).json() is None


def test_broken_place_is_ignored(app_env, login):  # pylint: disable=unused-argument
    client = login(VIEWER)
    client.put(URL, json=PLACE)
    [file] = (config.TINO_DATA_DIR / 'places').iterdir()
    file.write_text('{')
    assert client.get(URL).json() is None


@pytest.mark.parametrize('values', [
    {'files': []}, {'active': 3}, {'files': [{'slug': '../x', 'path': 'a'}, None]},
    {'files': [{'slug': 'proj', 'path': 'x' * 501}, None]},
])
def test_invalid_places(app_env, login, values):  # pylint: disable=unused-argument
    assert login(VIEWER).put(URL, json=PLACE | values).status_code == 422
