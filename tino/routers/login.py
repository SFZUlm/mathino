'''Setting up the login with the school server, only for administrators.'''

import asyncio
import logging
import os
import sys
from pathlib import Path
from typing import Annotated
from urllib.parse import urlparse

import httpx
from authlib.integrations.starlette_client import OAuth
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field, StringConstraints
from starlette.background import BackgroundTask
from starlette.responses import JSONResponse

from .. import config, login_config, task_progress
from ..auth import callback_url
from ..dependencies import get_collab_manager, require_global_admin

logger = logging.getLogger(__name__)

router = APIRouter(tags=['login'])

Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]

_EMPTY = {
    'base_url': '', 'issuer': '', 'client_id': '', 'client_secret': '',
    'scopes': '', 'groups_claim': '', 'admin_users': [], 'admin_groups': [],
}


class Draft(BaseModel):
    '''What is entered in the settings.'''
    server: Text = login_config.MAIN
    '''Id of the login service, ``new`` for another one.'''
    label: Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)] = ''
    base_url: Text = ''
    issuer: Text
    client_id: Text
    client_secret: Text = ''
    scopes: Text = ''
    groups_claim: Text = ''
    admin_users: list[Name] = Field([], max_length=50)
    admin_groups: list[Name] = Field([], max_length=50)


def _state(data: dict, server: str) -> dict:
    '''What the settings show of a login service; its secret never leaves the server.'''
    part = login_config.entry(data, server)
    draft = {**_EMPTY, **part.get('draft', {})}
    trial = dict(part.get('trial', {}))
    is_current = trial.pop('fingerprint', '') == login_config.fingerprint(part.get('draft', {}))
    is_main = server == login_config.MAIN
    if not is_main:
        draft['base_url'] = _base_url(data)
    return {
        'id': server,
        'label': part.get('label', ''),
        'callback': callback_url(draft['base_url'], server),
        'is_on': not config.TINO_AUTH_DISABLED if is_main else server in config.OIDC_SERVERS,
        'is_from_settings': bool(part.get('active')),
        'is_in_use': bool(part.get('active')) and all(
            part['active'].get(key) == draft[key] for key in _EMPTY if is_main or key != 'base_url'),
        'has_secret': bool(draft.pop('client_secret')),
        'draft': draft,
        'trial': trial if trial and is_current else None,
    }


def _states(data: dict, current: str = login_config.MAIN, problem: str = '') -> dict:
    return {
        'servers': [_state(data, server) for server in (login_config.MAIN, *data.get('others', {}))],
        'current': current,
        'problem': problem,
    }


def _base_url(data: dict) -> str:
    '''Address of MATHINO, the same for all login services.'''
    if config.TINO_AUTH_DISABLED:
        return data.get('draft', {}).get('base_url', '')
    return config.TINO_BASE_URL


async def _problem(draft: dict) -> tuple[str, str]:
    '''Ask the school server: what is wrong (empty if nothing) and the scopes to use.'''
    try:
        async with httpx.AsyncClient(timeout=10, follow_redirects=True) as client:
            answer = await client.get(draft['issuer'] + login_config.DISCOVERY)
    except (httpx.HTTPError, httpx.InvalidURL):
        return 'unreachable', ''
    try:
        found = answer.raise_for_status().json()
        if not (found['authorization_endpoint'] and found['token_endpoint']):
            return 'no_login_service', ''
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        return 'no_login_service', ''
    return '', login_config.choose_scopes(draft, found.get('scopes_supported') or [])


@router.get('/api/login/servers')
def read_servers():
    '''Ids and names of the login services for the buttons of the login page. Public.'''
    if config.TINO_AUTH_DISABLED:
        return []
    data = login_config.load(config.TINO_DATA_DIR)
    main = login_config.label_of(data) or urlparse(config.TINO_OIDC_ISSUER_URL or '').hostname or ''
    return [{'id': login_config.MAIN, 'label': main},
            *({'id': server, 'label': login_config.label_of(data['others'][server])}
              for server in config.OIDC_SERVERS if server in data.get('others', {}))]


@router.get('/api/login')
def read_login(_user=Depends(require_global_admin)):
    '''The login services without their secrets, and the last trial logins.'''
    return _states(login_config.load(config.TINO_DATA_DIR))


@router.put('/api/login')
async def save_login(body: Draft, user=Depends(require_global_admin)):
    '''Save a draft and check whether the server answers. The login stays as it is.'''
    data = login_config.load(config.TINO_DATA_DIR)
    server = body.server
    if server == 'new':
        if config.TINO_AUTH_DISABLED:
            raise HTTPException(409, 'needs_main')
        if not body.label:
            raise HTTPException(422, 'needs_label')
        server = login_config.new_id(data, body.label)
        data.setdefault('others', {})[server] = {}
    part = login_config.entry(data, server)
    if part is None:
        raise HTTPException(404, 'Unknown login service')
    is_main = server == login_config.MAIN
    old = part.get('draft', {})
    draft = body.model_dump(exclude={'server', 'label'})
    draft['base_url'] = login_config.with_scheme(draft['base_url']) if is_main else ''
    draft['issuer'] = login_config.server_url(draft['issuer'])
    for url in (draft['base_url'], draft['issuer']) if is_main else (draft['issuer'],):
        if not login_config.is_safe(url):
            raise HTTPException(422, 'needs_https')
    if not draft['client_secret'] and draft['issuer'] == old.get('issuer'):
        # A known secret is only ever sent to the server it was entered for.
        draft['client_secret'] = old['client_secret']
    if not (draft['client_id'] and draft['client_secret']):
        raise HTTPException(422, 'needs_client')
    if is_main and not (draft['admin_users'] or draft['admin_groups']):
        raise HTTPException(422, 'needs_admin')
    problem, scopes = await _problem(draft)
    if draft != old:
        part.pop('trial', None)
    part.update(draft=draft, chosen_scopes=scopes, label=body.label)
    login_config.store(config.TINO_DATA_DIR, data)
    logger.info('Login draft %s saved (user: %s)', server, user.username)
    return _states(data, server, problem)


# ── Trial login ──


def _trial_client(part: dict, server: str):
    draft = part['draft']
    oauth = OAuth()
    return oauth.register(
        name=f'trial_{server}', client_id=draft['client_id'], client_secret=draft['client_secret'],
        server_metadata_url=draft['issuer'] + login_config.DISCOVERY,
        client_kwargs={'scope': part['chosen_scopes']},
    )


@router.get('/oidc/trial', include_in_schema=False)
@router.get('/oidc/trial/{server}', include_in_schema=False)
async def start_trial(request: Request, server: str = login_config.MAIN,
                      _user=Depends(require_global_admin)):
    '''Log in with the draft, only to see what the server answers.'''
    data = login_config.load(config.TINO_DATA_DIR)
    part = login_config.entry(data, server)
    if not (part and part.get('chosen_scopes')):
        raise HTTPException(409, 'Save a working configuration first')
    base = data['draft']['base_url'] if server == login_config.MAIN else _base_url(data)
    return await _trial_client(part, server).authorize_redirect(request, callback_url(base, server))


def is_trial(request: Request, server: str) -> bool:
    '''Whether the answer of the login service belongs to a trial login.'''
    return f"_state_trial_{server}_{request.query_params.get('state')}" in request.session


async def finish_trial(request: Request, read_userinfo, server: str) -> RedirectResponse:
    '''Remember who logged in and whether that would be an administrator.'''
    data = login_config.load(config.TINO_DATA_DIR)
    part = login_config.entry(data, server)
    if not part:
        raise HTTPException(404, 'Unknown login service')
    draft = part['draft']
    try:
        _, info = await read_userinfo(_trial_client(part, server), request)
        username = info.get('preferred_username') or info.get('sub') or ''
        groups = login_config.group_names(
            info, draft['groups_claim'] or ','.join(login_config.GROUP_SCOPES))
        trial = {
            'username': username, 'name': info.get('name') or '', 'groups': groups,
            'claims': sorted(info),
            'is_admin': username in draft['admin_users'] or bool(set(groups) & set(draft['admin_groups'])),
        }
    except Exception as exc:  # pylint: disable=broad-exception-caught
        logger.warning('Trial login failed', exc_info=True)
        trial = {'error': str(exc)[:300] or type(exc).__name__}
    part['trial'] = {**trial, 'fingerprint': login_config.fingerprint(draft)}
    login_config.store(config.TINO_DATA_DIR, data)
    base = draft['base_url'] or _base_url(data)
    return RedirectResponse(f'{base}/?settings=login&server={server}')


# ── Switch on ──


async def _restart() -> None:
    '''Start again with the new configuration, after open documents were saved.'''
    await asyncio.sleep(0.5)
    await get_collab_manager().shutdown()
    logger.info('Restarting with the new login configuration')
    if Path(sys.argv[0]).name == 'gunicorn':
        os._exit(0)  # The master process starts a new worker at once.
    os.execv(sys.executable, sys.orig_argv)


class SwitchOn(BaseModel):
    '''Which login service to use from now on.'''
    server: Text = login_config.MAIN
    take_over: bool = False
    '''Whether the entries from the time without login go to the own account.'''


@router.post('/api/login/on')
def switch_on(body: SwitchOn, user=Depends(require_global_admin)):
    '''Use the draft of a login service, only after a trial login.

    For the first one this has to be a login as administrator, so nobody is locked out.
    '''
    data = login_config.load(config.TINO_DATA_DIR)
    is_main = body.server == login_config.MAIN
    part = login_config.entry(data, body.server) or {}
    draft = part.get('draft', {})
    trial = part.get('trial', {})
    if not trial.get('is_admin' if is_main else 'username') \
            or trial.get('fingerprint') != login_config.fingerprint(draft):
        raise HTTPException(409, 'A trial login is needed first')
    if not is_main and config.TINO_AUTH_DISABLED:
        raise HTTPException(409, 'needs_main')
    if is_main and body.take_over and config.TINO_AUTH_DISABLED:
        task_progress.take_over('tino', trial['username'])
    part['active'] = {**draft, 'chosen_scopes': part['chosen_scopes']}
    login_config.store(config.TINO_DATA_DIR, data)
    logger.warning('Login service %s switched on (user: %s)', body.server, user.username)
    base = draft['base_url'] or _base_url(data)
    return JSONResponse({'url': f'{base}/login' if is_main else f'{base}/?settings=login'},
                        background=BackgroundTask(_restart))


@router.delete('/api/login/others/{server}')
def remove_server(server: str, user=Depends(require_global_admin)):
    '''Remove another login service. The first one can only be switched off on the server.'''
    data = login_config.load(config.TINO_DATA_DIR)
    if server not in data.get('others', {}):
        raise HTTPException(404, 'Unknown login service')
    if user.username.endswith(f'@{server}'):
        raise HTTPException(409, 'own_server')
    was_on = bool(data['others'].pop(server).get('active'))
    login_config.store(config.TINO_DATA_DIR, data)
    logger.warning('Login service %s removed (user: %s)', server, user.username)
    return JSONResponse({**_states(data), 'restarts': was_on},
                        background=BackgroundTask(_restart) if was_on else None)
