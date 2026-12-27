'''The HTML pages and the files they load.

Browsers and proxies (e.g. Cloudflare) may keep scripts and styles for hours,
even if they are told to check for newer ones. A new page would then meet old
scripts after an update. So the pages load them from ``f/<build>/…``, which is
another address for every version.
'''

import hashlib
import re
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles

from . import settings

STATIC_DIR = Path(__file__).resolve().parent / 'static'

router = APIRouter(include_in_schema=False)

_ASSET = re.compile(r'(?<= )(href|src)="(css|img|js)/')
_COLOURED = re.compile(r'"(api/(?:theme\.css|icon\.svg))"')


def _digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:12]


@lru_cache(maxsize=1)
def build() -> str:
    '''A name for the present state of all static files.'''
    files = sorted(file for file in STATIC_DIR.rglob('*') if file.is_file())
    return _digest(b''.join(
        file.relative_to(STATIC_DIR).as_posix().encode() + b'\0' + hashlib.sha256(file.read_bytes()).digest()
        for file in files
    ))


def page(name: str) -> HTMLResponse:
    '''A page with addresses that change with the files and the colours.'''
    html = (STATIC_DIR / name).read_text(encoding='utf-8')
    colours = _digest((build() + settings.load().colours.model_dump_json()).encode())
    html = _ASSET.sub(rf'\1="f/{build()}/\2/', html)
    html = _COLOURED.sub(rf'"\1?{colours}"', html)
    return HTMLResponse(html, headers={'Cache-Control': 'private, no-cache'})


@router.api_route('/login', methods=['GET', 'HEAD'])
def login_page():
    '''The page for users who are not logged in.'''
    return page('login.html')


@router.api_route('/', methods=['GET', 'HEAD'])
@router.api_route('/index.html', methods=['GET', 'HEAD'])
def index_page():
    '''The page of the application.'''
    return page('index.html')


class BuildFiles(StaticFiles):
    '''Static files below the name of the build, which browsers may keep for good.'''

    def get_path(self, scope) -> str:
        name, _, path = super().get_path(scope).partition('/')
        scope['is_present_build'] = name == build()
        return path

    def file_response(self, full_path, stat_result, scope, status_code=200):
        response = super().file_response(full_path, stat_result, scope, status_code)
        # A page from before an update still gets files, but nobody may keep them.
        response.headers['Cache-Control'] = 'public, max-age=31536000, immutable' \
            if scope['is_present_build'] else 'no-store'
        return response


class FreshFiles(StaticFiles):
    '''Static files under their plain names; browsers have to check for newer ones.'''

    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers['Cache-Control'] = 'no-cache'
        return response
