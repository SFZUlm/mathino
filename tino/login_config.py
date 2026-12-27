'''Login with the school server as set up in the settings of MATHINO.

``<data dir>/login.json`` holds a draft, the result of a trial login with it,
and the configuration in use. That one replaces the environment variables when
MATHINO starts. The login can be switched on in the settings, but only off again
on the server itself::

    python -m tino.login_config aus
'''

import json
import os
import sys
import tempfile
from hashlib import sha256
from pathlib import Path
from secrets import token_hex
from urllib.parse import urlparse

FILE = 'login.json'
DISCOVERY = '/.well-known/openid-configuration'

#: Scopes that are always needed, and those that tell the groups of a person.
BASE_SCOPES = ('openid', 'profile', 'email')
GROUP_SCOPES = ('groups', 'iserv:groups', 'roles', 'iserv:roles')


def load(data_dir: Path) -> dict:
    '''Everything saved so far. A broken file is an error, else MATHINO would be open to all.'''
    try:
        return json.loads((data_dir / FILE).read_text(encoding='utf-8'))
    except FileNotFoundError:
        return {}


def store(data_dir: Path, data: dict) -> None:
    '''Write the file, readable for MATHINO only as it holds the client secret.'''
    handle, name = tempfile.mkstemp(dir=data_dir, suffix='.tmp')
    with os.fdopen(handle, 'w', encoding='utf-8') as file:
        json.dump({'secret_key': token_hex(32), **data}, file, ensure_ascii=False, indent=2)
    os.replace(name, data_dir / FILE)


def is_safe(url: str) -> bool:
    '''Whether an address is encrypted, or on this computer for development.'''
    parts = urlparse(url)
    return bool(parts.hostname) and (
        parts.scheme == 'https' or parts.hostname in ('localhost', '127.0.0.1'))


def with_scheme(text: str) -> str:
    '''``mathino.schule.de/`` as ``https://mathino.schule.de``.'''
    url = text.strip().rstrip('/')
    return url if '://' in url else f'https://{url}'


def server_url(text: str) -> str:
    '''``schule.de/iserv/`` or a discovery URL as ``https://schule.de``.'''
    url = with_scheme(text.split('?')[0]).removesuffix(DISCOVERY).rstrip('/')
    parts = urlparse(url)
    if parts.path.split('/')[1:2] == ['iserv']:
        url = f'{parts.scheme}://{parts.netloc}'
    return url


def fingerprint(draft: dict) -> str:
    '''Tells whether a trial login was made with exactly this draft.'''
    return sha256(json.dumps(draft, sort_keys=True).encode()).hexdigest()


def choose_scopes(draft: dict, supported: list[str]) -> str:
    '''The entered scopes, else those that the login service offers for groups.'''
    if draft['scopes']:
        return draft['scopes']
    return ' '.join([*BASE_SCOPES, *(name for name in GROUP_SCOPES if name in supported)])


def group_names(userinfo: dict, claims: str) -> list[str]:
    '''Names of the groups in the claims, ``claims`` separated by commas.

    IServ sends objects. Their ``act`` is unique there, the ``name`` is not.
    '''
    result = {}
    for claim in (item.strip() for item in claims.split(',')):
        value = userinfo.get(claim) or []
        for item in value.values() if isinstance(value, dict) else [value] \
                if isinstance(value, str) else value:
            if isinstance(item, dict):
                number = str(item.get('id') or '')
                item = item.get('act') or (number if not number.isdigit() else '') \
                    or item.get('name') or number
            if item:
                result[str(item)] = None
    return list(result)


def _switch_off(data_dir: Path) -> None:
    data = load(data_dir)
    if not data.pop('active', None):
        sys.exit('Die Anmeldung war nicht über die Einstellungen eingeschaltet.')
    store(data_dir, data)
    print('Die Anmeldung aus den Einstellungen ist aus. Bitte MATHINO jetzt neu starten.')


if __name__ == '__main__':
    if sys.argv[1:] != ['aus']:
        sys.exit('Aufruf: python -m tino.login_config aus')
    _switch_off(Path(os.environ.get('TINO_DATA_DIR', '/data')))
