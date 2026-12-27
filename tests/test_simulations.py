'''Tests for HTML files that are shown as simulations.'''

import pytest

from tino import dependencies
from tino.models import AccessEntry

from .conftest import NOBODY, VIEWER

URL = '/api/buckets/proj/simulation'


@pytest.fixture(name='seeded')
def _seeded(acl_bucket):  # pylint: disable=unused-argument
    svc = dependencies.get_file_service()
    svc.write('proj', 'main.typ', '= Hello')
    svc.write('proj', 'sim/coin.html', '<script>1</script>')
    svc.write('proj', 'data.csv', '1')


@pytest.fixture(name='reader')
def _reader(login, seeded):  # pylint: disable=unused-argument
    buckets = dependencies.get_bucket_service()
    buckets.update('proj', access=[AccessEntry(group=VIEWER.groups[0], role='reader')])
    return login(VIEWER)


def test_reader_sees_a_locked_simulation(reader):
    resp = reader.get(f'{URL}/sim/coin.html?n=5')
    assert resp.status_code == 200
    assert resp.headers['content-type'].startswith('text/html')
    policy = resp.headers['content-security-policy']
    assert 'sandbox allow-scripts' in policy
    assert 'allow-same-origin' not in policy
    assert "default-src 'none'" in policy


def test_reader_lists_simulations_but_no_data(reader):
    paths = [entry['path'] for entry in reader.get('/api/buckets/proj/files').json()]
    assert paths == ['main.typ', 'sim/coin.html']


@pytest.mark.parametrize('path', ['main.typ', 'data.csv', 'ghost.html', '..%2F..%2Fx.html'])
def test_only_html_files(reader, path):
    assert reader.get(f'{URL}/{path}').status_code == 404


def test_outsider_sees_nothing(login, seeded):  # pylint: disable=unused-argument
    assert login(NOBODY).get(f'{URL}/sim/coin.html').status_code == 403


def test_raw_html_runs_no_script(login, seeded):  # pylint: disable=unused-argument
    resp = login(VIEWER).get('/api/buckets/proj/files/raw/sim/coin.html')
    assert resp.headers['content-security-policy'] == 'sandbox'
