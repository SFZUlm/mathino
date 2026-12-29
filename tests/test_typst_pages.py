'''Tests for keeping the pages of Typst files, with the real Typst.'''

import asyncio
import gzip
import json
import os
import shutil
import threading
import time

import pytest

from tino import config, dependencies
from tino.services.compiler import CompileError

from .conftest import VIEWER

pytestmark = [
    pytest.mark.anyio,
    pytest.mark.skipif(shutil.which('typst') is None, reason='typst CLI not installed'),
]


@pytest.fixture(name='pages')
def _pages(acl_bucket, monkeypatch):  # pylint: disable=unused-argument
    '''The service, with a list of what was really set.'''
    svc = dependencies.get_typst_pages()
    svc.made = []
    real = svc.compiler.compile_svg_and_files

    def make(slug, path):
        svc.made.append(path)
        return real(slug, path)
    monkeypatch.setattr(svc.compiler, 'compile_svg_and_files', make)
    return svc


def put(path, text):
    dependencies.get_file_service().write('proj', path, text)
    time.sleep(0.05)


async def show(pages, path='a.typ'):
    return json.loads(gzip.decompress(await pages.get('proj', path)))['pages']


async def test_set_once_until_something_changes(pages):
    put('teil.typ', '#let x = [eins]')
    put('bild.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>')
    put('a.typ', '#import "teil.typ": x\n#x #image("bild.svg")\n#pagebreak()\nzwei')
    first = await show(pages)
    assert len(first) == 2
    assert await show(pages) == first
    assert len(pages.made) == 1
    put('teil.typ', '#let x = [drei]')
    assert await show(pages) != first
    put('bild.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>')
    await show(pages)
    put('a.typ', 'ganz neu')
    assert len(await show(pages)) == 1
    assert len(pages.made) == 4
    # Something that is not in it does not matter.
    put('b.typ', 'x')
    await show(pages)
    assert len(pages.made) == 4


async def test_older_file_in_its_place(pages):
    put('a.typ', 'eins')
    first = await show(pages)
    file = config.TINO_BUCKET_DIR / 'proj' / 'a.typ'
    before = file.stat()
    file.write_text('zwei')
    os.utime(file, ns=(before.st_atime_ns, before.st_mtime_ns))
    assert await show(pages) != first


async def test_fonts_and_dates(pages, monkeypatch):
    put('a.typ', 'eins')
    put('heute.typ', '#datetime.today().display()')
    await show(pages)
    await show(pages, 'heute.typ')

    class Tomorrow:
        '''Another day.'''
        @staticmethod
        def today():
            return config_date
    from datetime import date  # pylint: disable=import-outside-toplevel
    config_date = date(2030, 1, 1)
    monkeypatch.setattr('tino.services.typst_pages.date', Tomorrow)
    await show(pages)
    await show(pages, 'heute.typ')
    assert pages.made == ['a.typ', 'heute.typ', 'heute.typ']
    (config.TINO_FONT_DIR / 'neu.ttf').write_bytes(b'x')
    await show(pages)
    assert len(pages.made) == 4


async def test_a_class_at_once(pages):
    put('a.typ', 'eins')
    results = await asyncio.gather(*[show(pages) for _ in range(30)])
    assert len(pages.made) == 1
    assert all(result == results[0] for result in results)


async def test_errors_are_not_kept(pages):
    put('a.typ', '#nichts')
    failed = await asyncio.gather(*[show(pages) for _ in range(3)], return_exceptions=True)
    assert all(isinstance(result, CompileError) for result in failed)
    put('a.typ', 'gut')
    assert len(await show(pages)) == 1


async def test_never_an_old_version(pages, monkeypatch):
    '''Who saves while Typst still works on the version before gets the new one.'''
    go_on = threading.Event()
    began = threading.Event()
    texts = []

    def slow(slug, path):
        file = config.TINO_BUCKET_DIR / slug / path
        texts.append(text := file.read_text())
        began.set()
        go_on.wait(5)
        return [text], [file]
    monkeypatch.setattr(pages.compiler, 'compile_svg_and_files', slow)
    put('a.typ', 'alt')
    first = asyncio.create_task(show(pages))
    await asyncio.to_thread(began.wait, 5)
    put('a.typ', 'neu')
    second = asyncio.create_task(show(pages))
    await asyncio.sleep(0.1)
    go_on.set()
    assert await first == ['alt']
    assert await second == ['neu']
    assert await show(pages) == ['neu']


async def test_over_http(login, pages):
    put('a.typ', 'eins')
    client = login(VIEWER)
    url = '/api/buckets/proj/compile/svg/a.typ'
    packed = client.get(url)
    plain = client.get(url, headers={'Accept-Encoding': 'identity'})
    assert packed.headers['content-encoding'] == 'gzip'
    assert 'content-encoding' not in plain.headers
    assert packed.json() == plain.json()
    assert pages.made == ['a.typ']
    dependencies.get_file_service().delete('proj', 'a.typ')
    assert client.get(url).status_code == 404
