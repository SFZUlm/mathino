'''HTTP tests for the file endpoints, including role enforcement and path safety.'''

import io
import zipfile

import pytest

from tino import dependencies
from tino.models import AccessEntry

from .conftest import ADMIN, EDITOR, NOBODY, VIEWER

BASE = '/api/buckets/proj/files'


@pytest.fixture
def editor(login, acl_bucket):  # pylint: disable=unused-argument
    return login(EDITOR)


@pytest.fixture
def seeded(acl_bucket):  # pylint: disable=unused-argument
    svc = dependencies.get_file_service()
    svc.write('proj', 'main.typ', '= Hello')
    svc.write('proj', 'sub/part.typ', 'part')
    svc.upload('proj', 'img.png', b'\x89PNG\r\n')
    return svc


# ── read ──

def test_list_files(login, seeded):  # pylint: disable=unused-argument
    paths = [e['path'] for e in login(VIEWER).get(BASE).json()]
    assert paths == ['img.png', 'main.typ', 'sub', 'sub/part.typ']


def test_read_file(login, seeded):  # pylint: disable=unused-argument
    data = login(VIEWER).get(f'{BASE}/main.typ').json()
    assert data['path'] == 'main.typ'
    assert data['content'] == '= Hello'
    assert 'modified' in data


def test_read_nested_file(login, seeded):  # pylint: disable=unused-argument
    assert login(VIEWER).get(f'{BASE}/sub/part.typ').json()['content'] == 'part'


def test_read_binary_file_is_flagged(login, seeded):  # pylint: disable=unused-argument
    assert login(VIEWER).get(f'{BASE}/img.png').json()['binary'] is True


def test_read_missing_file(login, seeded):  # pylint: disable=unused-argument
    assert login(VIEWER).get(f'{BASE}/ghost.typ').status_code == 404


def test_raw_file(login, seeded):  # pylint: disable=unused-argument
    resp = login(VIEWER).get(f'{BASE}/raw/img.png')
    assert resp.content == b'\x89PNG\r\n'
    assert resp.headers['content-type'] == 'image/png'


def test_raw_missing(login, seeded):  # pylint: disable=unused-argument
    assert login(VIEWER).get(f'{BASE}/raw/ghost.png').status_code == 404


@pytest.mark.parametrize('path', ['..%2F..%2Fapi_keys.yml', '%2Fetc%2Fpasswd'])
def test_raw_rejects_traversal(login, seeded, path):  # pylint: disable=unused-argument
    assert login(VIEWER).get(f'{BASE}/raw/{path}').status_code == 404


def test_download_zip(login, seeded):  # pylint: disable=unused-argument
    for user in (VIEWER, EDITOR):
        assert login(user).get(f'{BASE}/download').status_code == 403
    resp = login(ADMIN).get(f'{BASE}/download')
    assert resp.status_code == 200
    assert 'proj.zip' in resp.headers['content-disposition']
    names = zipfile.ZipFile(io.BytesIO(resp.content)).namelist()
    assert sorted(names) == ['img.png', 'main.typ', 'sub/part.typ']


def test_outsider_cannot_read(login, seeded):  # pylint: disable=unused-argument
    client = login(NOBODY)
    assert client.get(BASE).status_code == 403
    assert client.get(f'{BASE}/main.typ').status_code == 403
    assert client.get(f'{BASE}/raw/img.png').status_code == 403
    assert client.get(f'{BASE}/download').status_code == 403


def test_missing_bucket_is_404(admin_client):
    assert admin_client.get('/api/buckets/ghost/files').status_code == 404


# ── write: role enforcement ──

@pytest.mark.parametrize('method, url, kwargs', [
    ('post', BASE, {'json': {'path': 'x.typ'}}),
    ('put', f'{BASE}/main.typ', {'json': {'content': 'x'}}),
    ('delete', f'{BASE}/main.typ', {}),
    ('delete', f'{BASE}/dir/sub', {}),
    ('post', f'{BASE}/mkdir', {'json': {'path': 'd'}}),
    ('post', f'{BASE}/rename', {'json': {'old_path': 'main.typ', 'new_path': 'x.typ'}}),
    ('post', f'{BASE}/rename-dir', {'json': {'old_path': 'sub', 'new_path': 'x'}}),
    ('post', f'{BASE}/upload', {'files': {'files': ('a.txt', b'x')}}),
])
def test_viewer_cannot_write(login, seeded, method, url, kwargs):
    resp = getattr(login(VIEWER), method)(url, **kwargs)
    assert resp.status_code == 403
    assert seeded.read('proj', 'main.typ')['content'] == '= Hello'


# ── write ──

def test_create_file(editor):
    resp = editor.post(BASE, json={'path': 'new.typ', 'content': 'hi'})
    assert resp.status_code == 201
    assert editor.get(f'{BASE}/new.typ').json()['content'] == 'hi'


def test_create_existing_is_409(editor, seeded):  # pylint: disable=unused-argument
    assert editor.post(BASE, json={'path': 'main.typ'}).status_code == 409


def test_create_traversal_is_409(editor, app_env):
    assert editor.post(BASE, json={'path': '../escape.typ'}).status_code == 409
    assert not (app_env / 'escape.typ').exists()


def test_save_file(editor, seeded):  # pylint: disable=unused-argument
    resp = editor.put(f'{BASE}/main.typ', json={'content': 'updated'})
    assert resp.status_code == 200
    assert resp.json()['modified']
    assert editor.get(f'{BASE}/main.typ').json()['content'] == 'updated'


def test_save_traversal_is_400(editor, app_env):
    assert editor.put(f'{BASE}/..%2Fescape.typ', json={'content': 'x'}).status_code == 400
    assert not (app_env / 'escape.typ').exists()


def test_delete_file(editor, seeded):  # pylint: disable=unused-argument
    assert editor.delete(f'{BASE}/main.typ').status_code == 204
    assert editor.delete(f'{BASE}/main.typ').status_code == 404


def test_mkdir(editor):
    assert editor.post(f'{BASE}/mkdir', json={'path': 'a/b'}).status_code == 201
    assert editor.post(f'{BASE}/mkdir', json={'path': 'a/b'}).status_code == 409
    assert {'path': 'a/b', 'type': 'directory'} in editor.get(BASE).json()


def test_rename_file(editor, seeded):  # pylint: disable=unused-argument
    resp = editor.post(f'{BASE}/rename', json={'old_path': 'main.typ', 'new_path': 'x/y.typ'})
    assert resp.status_code == 200
    assert editor.get(f'{BASE}/x/y.typ').json()['content'] == '= Hello'


def test_rename_onto_existing_is_400(editor, seeded):  # pylint: disable=unused-argument
    resp = editor.post(f'{BASE}/rename', json={'old_path': 'main.typ', 'new_path': 'img.png'})
    assert resp.status_code == 400


def test_rename_dir(editor, seeded):  # pylint: disable=unused-argument
    resp = editor.post(f'{BASE}/rename-dir', json={'old_path': 'sub', 'new_path': 'moved'})
    assert resp.json() == {'affected': ['sub/part.typ']}
    assert editor.get(f'{BASE}/moved/part.typ').status_code == 200


def test_rename_dir_missing_is_400(editor):
    resp = editor.post(f'{BASE}/rename-dir', json={'old_path': 'ghost', 'new_path': 'x'})
    assert resp.status_code == 400


def test_delete_dir(editor, seeded):  # pylint: disable=unused-argument
    assert editor.delete(f'{BASE}/dir/sub').status_code == 204
    assert editor.delete(f'{BASE}/dir/sub').status_code == 404


def test_upload_files_with_prefix(editor):
    resp = editor.post(f'{BASE}/upload', params={'prefix': 'assets'}, files=[
        ('files', ('a.png', b'A')), ('files', ('b.txt', b'B')),
    ])
    assert resp.status_code == 201
    assert resp.json() == {'uploaded': ['assets/a.png', 'assets/b.txt']}


def test_upload_zip_is_extracted(editor):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as zf:
        zf.writestr('doc/main.typ', 'zipped')
        zf.writestr('../evil.txt', 'pwned')
    resp = editor.post(f'{BASE}/upload', files={'files': ('bundle.ZIP', buf.getvalue())})
    assert resp.json() == {'uploaded': ['doc/main.typ']}
    assert editor.get(f'{BASE}/doc/main.typ').json()['content'] == 'zipped'


def test_upload_traversal_is_400(editor, app_env):
    resp = editor.post(f'{BASE}/upload', params={'prefix': '..'},
                       files={'files': ('evil.txt', b'x')})
    assert resp.status_code == 400
    assert not (app_env / 'evil.txt').exists()


def test_order(login, acl_bucket):  # pylint: disable=unused-argument
    svc = dependencies.get_file_service()
    for path in ('a.typ', 'b.typ'):
        svc.write('proj', path, 'x')
    url = '/api/buckets/proj/files'
    body = {'folder': '', 'names': ['b.typ', 'a.typ']}
    assert login(VIEWER).post(f'{url}/order', json=body).status_code == 403
    client = login(EDITOR)
    assert client.post(f'{url}/order', json=body).status_code == 204
    assert client.post(f'{url}/order', json={'folder': 'x', 'names': []}).status_code == 404
    listed = {entry['path']: entry.get('ranks') for entry in login(VIEWER).get(url).json()}
    assert (listed['b.typ'], listed['a.typ']) == ([0], [1])


# ── Locked solutions ──

LATER = '2999-01-12T08:00:00+01:00'


@pytest.fixture(name='pupil')
def _pupil(login, acl_bucket):  # pylint: disable=unused-argument
    '''Logs in somebody who may only read the results.'''
    svc = dependencies.get_file_service()
    svc.write('proj', 'x-A.typ', '= Aufgabe')
    svc.write('proj', 'x-L.typ', '= Geheimwort')
    buckets = dependencies.get_bucket_service()
    buckets.update('proj', access=[AccessEntry(group=VIEWER.groups[0], role='reader'),
                                   AccessEntry(group=EDITOR.groups[0], role='editor')])
    return lambda: login(VIEWER)


def _lock(login, time=LATER, path='x-L.typ'):
    return login(EDITOR).post(f'{BASE}/release', json={'path': path, 'time': time})


def test_locked_solution(login, pupil):
    assert _lock(login).status_code == 204
    for path in ('x-L.typ', './x-L.typ', 'a/../x-L.typ', 'a%2F..%2Fx-L.typ'):
        for form in ('svg', 'pdf'):
            assert pupil().get(f'/api/buckets/proj/compile/{form}/{path}').status_code in (403, 404)
    listed = {entry['path']: entry for entry in pupil().get(BASE).json()}
    assert listed['x-L.typ']['release'].startswith('2999-01-12T07:00:00')
    assert listed['x-A.typ']['solution_release'] == listed['x-L.typ']['release']
    assert 'release' not in listed['x-A.typ']
    progress = '/api/buckets/proj/progress'
    assert pupil().get(f'{progress}/find?q=geheimwort').json() == []
    assert 'x-L.typ' not in pupil().get(f'{progress}/tasks').json()
    assert login(EDITOR).get(f'{progress}/find?q=geheimwort').json() == ['x-A.typ']
    assert not dependencies.get_file_service().is_locked('proj', 'x-A.typ')


def test_open_again(login, pupil):
    svc = dependencies.get_file_service()
    _lock(login)
    assert svc.is_locked('proj', 'x-L.typ')
    _lock(login, None)
    assert not svc.is_locked('proj', 'x-L.typ')
    _lock(login, '2001-01-01T00:00:00Z')
    assert not svc.is_locked('proj', 'x-L.typ')
    assert all('release' not in entry for entry in pupil().get(BASE).json())


def test_lock_follows_the_file(login, pupil):  # pylint: disable=unused-argument
    svc = dependencies.get_file_service()
    _lock(login)
    svc.rename('proj', 'x-L.typ', 'k/y-L.typ')
    assert svc.is_locked('proj', 'k/y-L.typ')
    svc.rename_dir('proj', 'k', 'neu')
    assert svc.is_locked('proj', 'neu/y-L.typ')
    dependencies.get_bucket_service().create('other')
    svc.transfer('proj', 'neu', 'other', 'da')
    assert svc.is_locked('other', 'da/y-L.typ')
    assert svc.releases.times('proj') == {}


def test_who_may_lock_what(login, pupil):  # pylint: disable=unused-argument
    assert login(VIEWER).post(f'{BASE}/release', json={'path': 'x-L.typ'}).status_code == 403
    assert _lock(login, path='bild.png').status_code == 400
    assert _lock(login, path='../x-L.typ').status_code == 400
    assert _lock(login, '2999-01-12T08:00:00').status_code == 422


# ── Topics ──

def test_set_topic(login, pupil):
    url = f'{BASE}/topic'
    assert pupil().post(url, json={'path': 'x-A.typ', 'topic': 'Ana'}).status_code == 403
    teacher = login(EDITOR)
    assert teacher.post(url, json={'path': 'x-A.typ', 'topic': 'Ana'}).status_code == 204
    assert teacher.get(f'{BASE}/x-A.typ').json()['content'] == '// Typ: Ana\n= Aufgabe'
    assert teacher.post(url, json={'path': 'x-A.typ'}).status_code == 204
    assert teacher.get(f'{BASE}/x-A.typ').json()['content'] == '= Aufgabe'
    for path, topic, status in (('x-A.typ', 'Nix', 400), ('x.png', 'Ana', 400), ('y.typ', 'Ana', 404),
                                ('../x.typ', 'Ana', 404)):
        assert teacher.post(url, json={'path': path, 'topic': topic}).status_code == status


def test_zip_in_a_folder_keeps_images_in_the_bucket(editor):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as zf:
        for name in ('a.typ', 'bilder/a.svg', 'material/a.pdf', 'teil/bilder/b.svg'):
            zf.writestr(name, 'x')
    resp = editor.post(f'{BASE}/upload?prefix=Ordner', files={'files': ('a.zip', buf.getvalue())})
    assert resp.json()['uploaded'] == ['Ordner/a.typ', 'bilder/a.svg', 'material/a.pdf', 'Ordner/teil/bilder/b.svg']
