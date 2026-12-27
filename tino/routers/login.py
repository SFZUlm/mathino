'''Setting up the login with the school server, only for administrators.'''

import asyncio
import logging
import os
import sys
from pathlib import Path
from typing import Annotated

import httpx
from authlib.integrations.starlette_client import OAuth
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field, StringConstraints
from starlette.background import BackgroundTask
from starlette.responses import JSONResponse

from .. import config, login_config, task_progress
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
    base_url: Text
    issuer: Text
    client_id: Text
    client_secret: Text = ''
    scopes: Text = ''
    groups_claim: Text = ''
    admin_users: list[Name] = Field([], max_length=50)
    admin_groups: list[Name] = Field([], max_length=50)


def _state(data: dict, problem: str = '') -> dict:
    '''Everything the settings show; the client secret never leaves the server.'''
    draft = {**_EMPTY, **data.get('draft', {})}
    trial = dict(data.get('trial', {}))
    is_current = trial.pop('fingerprint', '') == login_config.fingerprint(data.get('draft', {}))
    return {
        'is_on': not config.TINO_AUTH_DISABLED,
        'is_from_settings': bool(data.get('active')),
        'is_in_use': bool(data.get('active')) and all(
            data['active'].get(key) == draft[key] for key in _EMPTY),
        'has_secret': bool(draft.pop('client_secret')),
        'draft': draft,
        'trial': trial if trial and is_current else None,
        'problem': problem,
    }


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


@router.get('/api/login')
def read_login(_user=Depends(require_global_admin)):
    '''The configuration without the client secret, and the last trial login.'''
    return _state(login_config.load(config.TINO_DATA_DIR))


@router.put('/api/login')
async def save_login(body: Draft, user=Depends(require_global_admin)):
    '''Save a draft and check whether the school server answers. The login stays as it is.'''
    data = login_config.load(config.TINO_DATA_DIR)
    old = data.get('draft', {})
    draft = body.model_dump()
    draft['base_url'] = login_config.with_scheme(draft['base_url'])
    draft['issuer'] = login_config.server_url(draft['issuer'])
    for url in (draft['base_url'], draft['issuer']):
        if not login_config.is_safe(url):
            raise HTTPException(422, 'needs_https')
    if not draft['client_secret'] and draft['issuer'] == old.get('issuer'):
        # A known secret is only ever sent to the server it was entered for.
        draft['client_secret'] = old['client_secret']
    if not (draft['client_id'] and draft['client_secret']):
        raise HTTPException(422, 'needs_client')
    if not (draft['admin_users'] or draft['admin_groups']):
        raise HTTPException(422, 'needs_admin')
    problem, scopes = await _problem(draft)
    if draft != old:
        data.pop('trial', None)
    login_config.store(config.TINO_DATA_DIR, {**data, 'draft': draft, 'chosen_scopes': scopes})
    logger.info('Login draft saved (user: %s)', user.username)
    return _state({**data, 'draft': draft}, problem)


# ── Trial login ──


def _trial_client(data: dict):
    draft = data['draft']
    oauth = OAuth()
    oauth.register(
        name='trial', client_id=draft['client_id'], client_secret=draft['client_secret'],
        server_metadata_url=draft['issuer'] + login_config.DISCOVERY,
        client_kwargs={'scope': data['chosen_scopes']},
    )
    return oauth.trial


@router.get('/oidc/trial', include_in_schema=False)
async def start_trial(request: Request, _user=Depends(require_global_admin)):
    '''Log in with the draft, only to see what the school server answers.'''
    data = login_config.load(config.TINO_DATA_DIR)
    if not data.get('chosen_scopes'):
        raise HTTPException(409, 'Save a working configuration first')
    return await _trial_client(data).authorize_redirect(
        request, f"{data['draft']['base_url']}/oidc/callback")


def is_trial(request: Request) -> bool:
    '''Whether the answer of the login service belongs to a trial login.'''
    return f"_state_trial_{request.query_params.get('state')}" in request.session


async def finish_trial(request: Request, read_userinfo) -> RedirectResponse:
    '''Remember who logged in and whether that would be an administrator.'''
    data = login_config.load(config.TINO_DATA_DIR)
    draft = data['draft']
    try:
        _, info = await read_userinfo(_trial_client(data), request)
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
    trial['fingerprint'] = login_config.fingerprint(draft)
    login_config.store(config.TINO_DATA_DIR, {**data, 'trial': trial})
    return RedirectResponse(f"{draft['base_url']}/?settings=login")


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
    '''Whether the entries from the time without login go to the own account.'''
    take_over: bool = False


@router.post('/api/login/on')
def switch_on(body: SwitchOn, user=Depends(require_global_admin)):
    '''Use the draft. Only after a trial login of an administrator, so nobody is locked out.'''
    data = login_config.load(config.TINO_DATA_DIR)
    draft = data.get('draft', {})
    trial = data.get('trial', {})
    if not trial.get('is_admin') or trial.get('fingerprint') != login_config.fingerprint(draft):
        raise HTTPException(409, 'A trial login of an administrator is needed first')
    if body.take_over and config.TINO_AUTH_DISABLED:
        task_progress.take_over('tino', trial['username'])
    login_config.store(config.TINO_DATA_DIR, {
        **data, 'active': {**draft, 'chosen_scopes': data['chosen_scopes']}})
    logger.warning('Login switched on (user: %s)', user.username)
    return JSONResponse({'url': f"{draft['base_url']}/login"}, background=BackgroundTask(_restart))
