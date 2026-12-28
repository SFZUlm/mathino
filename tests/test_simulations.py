'''Tests for HTML files that are shown as simulations.'''

import io
import shutil

import pytest
from pypdf import PdfWriter

from tino import config, dependencies
from tino.models import AccessEntry
from tino.services.file import FileService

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


def test_everybody_uses_the_shared_ones(login, app_buckets, seeded, monkeypatch):  # pylint: disable=unused-argument
    monkeypatch.setattr(config, 'TINO_PACKAGE_DIR', config.TINO_BUCKET_DIR / 'packages')
    client = login(NOBODY)
    assert client.get('/api/simulations').json() == {'bucket': None, 'paths': []}
    app_buckets.create('packages', access=[AccessEntry(group='x', role='editor')])
    svc = dependencies.get_file_service()
    for path in ('material/coin.html', 'other.html', 'local/a/lib.typ'):
        svc.write('packages', path, 'x')
    assert client.get('/api/simulations').json() == {
        'bucket': 'packages', 'paths': ['material/coin.html']}
    base = '/api/buckets/packages/simulation'
    assert client.get(f'{base}/material/coin.html').status_code == 200
    assert client.get(f'{base}/other.html').status_code == 403
    assert client.get(f'{base}/material/..%2Fother.html').status_code == 403
    assert client.get('/api/buckets/packages/files').status_code == 403


def test_raw_html_runs_no_script(login, seeded):  # pylint: disable=unused-argument
    resp = login(VIEWER).get('/api/buckets/proj/files/raw/sim/coin.html')
    assert resp.headers['content-security-policy'] == 'sandbox'


# ── PDF files ──

PDF = '/api/buckets/proj/pdf'


def _pdf(pages=2):
    writer, data = PdfWriter(), io.BytesIO()
    for number in range(pages):
        writer.add_blank_page(200, 300 + number)
    writer.pages[-1].rotate(90)
    writer.write(data)
    return data.getvalue()


@pytest.fixture(name='pdfs')
def _pdfs(seeded):  # pylint: disable=unused-argument
    svc = dependencies.get_file_service()
    svc.upload('proj', 'material/a.pdf', _pdf())
    svc.upload('proj', 'geheim.pdf', _pdf())
    svc.upload('proj', 'material/kaputt.pdf', b'%PDF-1.4 nothing')


def test_reader_gets_pdf_files_of_the_material_only(pdfs, reader):  # pylint: disable=unused-argument
    paths = [entry['path'] for entry in reader.get('/api/buckets/proj/files').json()]
    assert 'material/a.pdf' in paths
    assert 'geheim.pdf' not in paths
    resp = reader.get(f'{PDF}/file/material/a.pdf')
    assert resp.headers['content-type'] == 'application/pdf'
    assert resp.headers['content-disposition'].startswith('inline')
    assert reader.get(f'{PDF}/file/material/a.pdf?download=true').headers['content-disposition'].startswith('attachment')
    for part in ('file', 'pages', 'page/1'):
        assert reader.get(f'{PDF}/{part}/geheim.pdf').status_code == 403
        assert reader.get(f'{PDF}/{part}/material/..%2Fgeheim.pdf').status_code == 403
        assert reader.get(f'{PDF}/{part}/material/ghost.pdf').status_code == 404
    assert reader.get(f'{PDF}/file/material/x.csv').status_code == 404


def test_pages(pdfs, reader):  # pylint: disable=unused-argument
    found = reader.get(f'{PDF}/pages/material/a.pdf').json()
    assert found['pages'] == [[200, 300], [301, 200]]
    assert found['version']
    assert reader.get(f'{PDF}/pages/material/kaputt.pdf').status_code == 422


@pytest.mark.skipif(not shutil.which('typst'), reason='needs Typst')
def test_page_as_image(pdfs, reader):  # pylint: disable=unused-argument
    resp = reader.get(f'{PDF}/page/2/material/a.pdf?v=1')
    assert resp.content.startswith(b'\x89PNG')
    assert resp.headers['cache-control'].startswith('private, max-age')
    assert reader.get(f'{PDF}/page/3/material/a.pdf').status_code == 422
    assert reader.get(f'{PDF}/page/0/material/a.pdf').status_code == 422


def test_outsider_gets_no_pdf(pdfs, login):  # pylint: disable=unused-argument
    assert login(NOBODY).get(f'{PDF}/file/material/a.pdf').status_code == 403


def test_former_folders_are_renamed(tmp_path):
    svc = FileService(tmp_path)
    svc.write('one', 'simulationen/a.html', 'a')
    svc.write('two', 'simulationen/a.html', 'old')
    svc.write('two', 'simulationen/b.html', 'b')
    svc.write('two', 'material/a.html', 'new')
    svc.rename_former_folders()
    svc.rename_former_folders()
    assert [entry.path for entry in svc.list('one')] == ['material', 'material/a.html']
    assert svc.read('two', 'material/a.html')['content'] == 'new'
    assert svc.read('two', 'material/b.html')['content'] == 'b'
    assert svc.read('two', 'simulationen/a.html')['content'] == 'old'
