'''Tests for the archive with several buckets and the settings.'''

import io
import json
import zipfile
from datetime import datetime, timezone

from tino import config, dependencies, membership

from .conftest import ADMIN, EDITOR

URL = '/api/archive'


def test_archive(app_env, acl_bucket, login):  # pylint: disable=unused-argument
    buckets, files = dependencies.get_bucket_service(), dependencies.get_file_service()
    for slug in ('a1', 'a2', 'nicht'):
        buckets.create(slug, description='')
        buckets.update(slug, name='Physik 7/8')
    files.write('a1', 'k/x-A.typ', '= Größe')
    files.releases.set('a1', 'k/x-A.typ', datetime(2999, 1, 1, tzinfo=timezone.utc))
    membership.save_group('7c', ['mia.muster'], [], None)
    (config.TINO_FONT_DIR / 'Schrift.ttf').write_bytes(b'x')
    config.TINO_DATA_DIR.joinpath('login.json').write_text('{"secret": "geheim"}', encoding='utf-8')

    assert login(EDITOR).get(f'{URL}?bucket=a1').status_code == 403
    admin = login(ADMIN)
    assert admin.get(f'{URL}?bucket=a1&bucket=ghost').status_code == 404
    assert admin.get(URL).status_code == 422
    resp = admin.get(f'{URL}?bucket=a1&bucket=a2')
    archive = zipfile.ZipFile(io.BytesIO(resp.content))
    assert sorted(archive.namelist()) == [
        'Buckets/Physik 7-8 (a2).zip', 'Buckets/Physik 7-8.zip', 'Einstellungen/Schriften/Schrift.ttf',
        'Einstellungen/buckets.json', 'Einstellungen/einstellungen.json', 'Einstellungen/klassen.json',
        'Einstellungen/pakete.json', 'LIESMICH.txt']
    everything = b''.join(archive.read(name) for name in archive.namelist())
    assert b'mia.muster' not in everything
    assert b'geheim' not in everything
    assert '7c' in json.loads(archive.read('Einstellungen/klassen.json'))['groups']
    assert 'k/x-A.typ' in json.loads(archive.read('Einstellungen/buckets.json'))[0]['locked_until']

    part = archive.read('Buckets/Physik 7-8.zip')
    assert files.unzip('nicht', part) == ['k/x-A.typ']
    assert files.read('nicht', 'k/x-A.typ')['content'] == '= Größe'
