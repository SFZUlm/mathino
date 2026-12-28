'''Tests for HTML files that are shown as simulations.'''

import io
import shutil
from datetime import datetime, timezone

import pytest
from PIL import Image
from pypdf import PdfWriter

from tino import config, dependencies, settings
from tino.models import AccessEntry
from tino.services.file import FileService

from .conftest import ADMIN, NOBODY, VIEWER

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


def test_reader_gets_pdf_files_that_are_not_locked(pdfs, login, reader):  # pylint: disable=unused-argument
    files = dependencies.get_file_service()
    files.releases.set('proj', 'geheim.pdf', datetime(2999, 1, 1, tzinfo=timezone.utc))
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
    files.releases.set('proj', 'geheim.pdf', None)
    assert 'geheim.pdf' in [entry['path'] for entry in reader.get('/api/buckets/proj/files').json()]
    assert reader.get(f'{PDF}/file/geheim.pdf').status_code == 200
    assert login(ADMIN).get(f'{PDF}/file/geheim.pdf').status_code == 200


def test_reader_gets_no_hidden_pdf(pdfs, reader):  # pylint: disable=unused-argument
    files = dependencies.get_file_service()
    files.upload('proj', '.papierkorb/1/weg.pdf', _pdf())
    for path in ('.papierkorb/1/weg.pdf', 'material/..%2F.papierkorb/1/weg.pdf'):
        assert reader.get(f'{PDF}/file/{path}').status_code == 403


def test_former_pdf_files_stay_locked(pdfs, reader):  # pylint: disable=unused-argument
    files = dependencies.get_file_service()
    done = config.TINO_DATA_DIR / '.pdf-in-liste'
    files.lock_former_pdfs(done)
    assert files.is_locked('proj', 'geheim.pdf')
    assert not files.is_locked('proj', 'material/a.pdf')
    assert reader.get(f'{PDF}/file/geheim.pdf').status_code == 403
    files.releases.set('proj', 'geheim.pdf', None)
    files.lock_former_pdfs(done)
    assert not files.is_locked('proj', 'geheim.pdf')


def test_pages(pdfs, reader):  # pylint: disable=unused-argument
    found = reader.get(f'{PDF}/pages/material/a.pdf').json()
    assert found['pages'] == [[200, 300], [301, 200]]
    assert found['version']
    assert reader.get(f'{PDF}/pages/material/kaputt.pdf').status_code == 422


@pytest.mark.skipif(not shutil.which('typst'), reason='needs Typst')
def test_page_as_image(pdfs, reader):  # pylint: disable=unused-argument
    resp = reader.get(f'{PDF}/page/2/material/a.pdf?v=1')
    assert resp.headers['content-type'] == 'image/png'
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


# ── Pages that are kept ──


def _drawn(monkeypatch):
    calls = []
    compiler = dependencies.get_compiler_service()
    real = compiler.pdf_page
    monkeypatch.setattr(compiler, 'pdf_page', lambda *args: calls.append(args) or real(*args))
    return calls


def _wait():
    dependencies.get_page_images()._queue.join()  # pylint: disable=protected-access


def _keep(is_on):
    current = settings.load()
    return current.model_copy(update={'pdf': settings.Pdf(keep_pages=is_on)}).model_dump()


@pytest.mark.skipif(not shutil.which('typst'), reason='needs typst')
def test_pages_are_drawn_once_after_the_upload(seeded, login, monkeypatch):  # pylint: disable=unused-argument
    calls = _drawn(monkeypatch)
    admin = login(ADMIN)
    upload = admin.post('/api/buckets/proj/files/upload?prefix=material',
                        files={'files': ('neu.pdf', _pdf(), 'application/pdf')})
    assert upload.status_code == 201
    _wait()
    assert len(calls) == 2
    for _ in range(2):
        resp = admin.get(f'{PDF}/page/1/material/neu.pdf')
        assert resp.headers['content-type'] == 'image/webp'
    files = dependencies.get_file_service()
    files.upload('proj', 'material/kopie.pdf', files.resolve('proj', 'material/neu.pdf').read_bytes())
    assert admin.get(f'{PDF}/page/2/material/kopie.pdf').status_code == 200
    assert len(calls) == 2


@pytest.mark.skipif(not shutil.which('typst'), reason='needs typst')
def test_a_changed_file_gets_new_images(pdfs, login):  # pylint: disable=unused-argument
    admin = login(ADMIN)
    before = admin.get(f'{PDF}/page/1/material/a.pdf').content
    writer = PdfWriter()
    writer.add_blank_page(width=300, height=50)
    changed = io.BytesIO()
    writer.write(changed)
    dependencies.get_file_service().upload('proj', 'material/a.pdf', changed.getvalue())
    assert admin.get(f'{PDF}/page/1/material/a.pdf').content != before


@pytest.mark.skipif(not shutil.which('typst'), reason='needs typst')
def test_switching_off_deletes_the_images(pdfs, login):  # pylint: disable=unused-argument
    admin = login(ADMIN)
    folder = config.TINO_DATA_DIR / 'pdf-seiten'
    admin.get(f'{PDF}/page/1/material/a.pdf')
    assert folder.is_dir()
    assert admin.put('/api/settings', json=_keep(False)).status_code == 200
    assert not folder.exists()
    assert admin.get(f'{PDF}/pages/material/a.pdf').status_code == 200
    assert admin.get(f'{PDF}/page/1/material/a.pdf').headers['content-type'] == 'image/png'
    assert not folder.exists()
    admin.put('/api/settings', json=_keep(True))
    admin.get(f'{PDF}/pages/material/a.pdf')
    _wait()
    assert admin.get(f'{PDF}/page/1/material/a.pdf').headers['content-type'] == 'image/webp'


# ── PDF files as content ──


def test_pdf_file_has_a_type_and_can_be_rated(pdfs, login, reader):  # pylint: disable=unused-argument
    base = '/api/buckets/proj'
    admin = login(ADMIN)
    assert admin.get(f'{base}/progress/tasks').json()['geheim.pdf']['topic'] == ''
    assert admin.post(f'{base}/files/topic', json={'path': 'geheim.pdf', 'topic': 'Ana'}).status_code == 204
    for path in ('material/a.pdf', 'geheim.pdf.png'):
        assert admin.post(f'{base}/files/topic', json={'path': path, 'topic': 'Ana'}).status_code == 400
    assert admin.post(f'{base}/files/topic', json={'path': 'ghost.pdf', 'topic': 'Ana'}).status_code == 404
    files = dependencies.get_file_service()
    files.rename('proj', 'geheim.pdf', 'neu/offen.pdf')
    pupil = login(VIEWER)
    tasks = pupil.get(f'{base}/progress/tasks').json()
    assert tasks['neu/offen.pdf'] == {'title': '', 'topic': 'Ana', 'sections': []}
    assert 'material/a.pdf' not in tasks
    assert pupil.get(f'{base}/progress/find?q=offen').json() == ['neu/offen.pdf']
    entry = {'done': ['ganze Aufgabe'], 'ratings': {'ganze Aufgabe': 1.5}, 'date': '2026-12-28', 'total': 1}
    assert pupil.put(f'{base}/progress/entry/neu/offen.pdf', json=entry).status_code == 200
    assert pupil.put(f'{base}/progress/entry/material/a.pdf', json=entry).status_code == 404
    files.releases.set('proj', 'neu/offen.pdf', datetime(2999, 1, 1, tzinfo=timezone.utc))
    assert 'neu/offen.pdf' not in pupil.get(f'{base}/progress/tasks').json()


def test_name_of_a_pdf_file_tells_its_type(pdfs):  # pylint: disable=unused-argument
    current = settings.load()
    assert settings.describe_pdf('Ana1 Skript.pdf', None, current)['topic'] == 'Ana'
    assert settings.describe_pdf('Ana1 Skript.pdf', '', current)['topic'] == ''
    assert settings.describe_pdf('x.pdf', 'Weg', current)['topic'] == ''


# ── Splitting ──

SPLIT = '/api/buckets/proj/files/split'


def _parts(*parts):
    return [{'first': first, 'name': name, 'topic': topic} for first, name, topic in parts]


def test_split(seeded, login):  # pylint: disable=unused-argument
    files = dependencies.get_file_service()
    files.upload('proj', 'k/heft.pdf', _pdf(5))
    late = datetime(2999, 1, 1, tzinfo=timezone.utc)
    files.releases.set('proj', 'k/heft.pdf', late)
    admin = login(ADMIN)
    resp = admin.post(SPLIT, json={'path': 'k/heft.pdf', 'parts': _parts((1, 'heft', 'Ana'), (3, 'Töne', ''), (5, 'Ende', ''))})
    assert resp.json() == {'paths': ['k/heft.pdf', 'k/Töne.pdf', 'k/Ende.pdf']}
    pages = [admin.get(f'{PDF}/pages/{path}').json()['pages'] for path in resp.json()['paths']]
    assert pages == [[[200, 300], [200, 301]], [[200, 302], [200, 303]], [[304, 200]]]
    assert files.releases.times('proj') == dict.fromkeys(resp.json()['paths'], late)
    assert files.pdf_topics.all('proj')['k/heft.pdf'] == 'Ana'
    assert [item['path'] for item in admin.get('/api/buckets/proj/trash').json()['items']] == ['k/heft.pdf']


def test_split_can_keep_the_file(pdfs, login):  # pylint: disable=unused-argument
    parts = _parts((1, 'a', ''), (2, 'b', ''))
    admin = login(ADMIN)
    assert admin.post(SPLIT, json={'path': 'material/a.pdf', 'parts': parts, 'keep': True}).status_code == 409
    parts[0]['name'] = 'c'
    assert admin.post(SPLIT, json={'path': 'material/a.pdf', 'parts': parts, 'keep': True}).status_code == 201
    assert dependencies.get_file_service().resolve('proj', 'material/a.pdf')


@pytest.mark.parametrize(('path', 'parts', 'status'), [
    ('geheim.pdf', _parts((1, 'x', ''), (3, 'y', '')), 422),
    ('geheim.pdf', _parts((2, 'x', ''), (1, 'y', '')), 422),
    ('material/kaputt.pdf', _parts((1, 'x', ''), (2, 'y', '')), 422),
    ('geheim.pdf', _parts((1, 'x', ''), (2, 'X', '')), 400),
    ('geheim.pdf', _parts((1, '../x', ''), (2, 'y', '')), 400),
    ('geheim.pdf', _parts((1, 'x', 'Nix'), (2, 'y', '')), 400),
    ('geheim.pdf', _parts((1, 'x', '')), 422),
    ('main.typ', _parts((1, 'x', ''), (2, 'y', '')), 404),
])
def test_split_changes_nothing_if_it_fails(pdfs, login, path, parts, status):  # pylint: disable=unused-argument
    files = dependencies.get_file_service()
    before = files.list('proj')
    assert login(ADMIN).post(SPLIT, json={'path': path, 'parts': parts}).status_code == status
    assert files.list('proj') == before


def test_reader_may_not_split(pdfs, reader):  # pylint: disable=unused-argument
    assert reader.post(SPLIT, json={'path': 'geheim.pdf', 'parts': _parts((1, 'x', ''), (2, 'y', ''))}).status_code == 403


@pytest.mark.skipif(not shutil.which('typst'), reason='needs typst')
def test_small_image(pdfs, login):  # pylint: disable=unused-argument
    admin = login(ADMIN)
    small = admin.get(f'{PDF}/page/1/material/a.pdf?small=true')
    assert small.headers['content-type'] == 'image/webp'
    assert max(Image.open(io.BytesIO(small.content)).size) == 640
