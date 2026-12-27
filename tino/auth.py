'''OIDC authentication and role-based access control.'''

from logging import getLogger
from pathlib import Path
from urllib.parse import urlparse

from authlib.integrations.starlette_client import OAuth
from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketException
from fastapi.responses import FileResponse, RedirectResponse
from starlette.requests import HTTPConnection

from . import config, login_config, membership
from .models import AccessEntry, User
from .services.api_keys import ApiKeyService

logger = getLogger(__name__)

_LOGIN_HTML = str(Path(__file__).resolve().parent / 'static' / 'login.html')

router = APIRouter(tags=['auth'])

oauth = OAuth()

#: ``reader`` may only see compiled output (preview, PDF); every role from
#: ``viewer`` upwards may also read the Typst source.
ROLE_HIERARCHY = {'reader': 0, 'viewer': 1, 'editor': 2}

_api_key_service = ApiKeyService(config.TINO_DATA_DIR / 'api_keys.yml')


def get_api_key_service() -> ApiKeyService:
    '''Return the global :class:`~tino.services.api_keys.ApiKeyService` instance.'''
    return _api_key_service


# ── Authentication ──


def client_name(server: str) -> str:
    '''Name under which the client of a login service is registered.'''
    return 'oidc' if server == login_config.MAIN else f'oidc_{server}'


def oidc_client(server: str):
    '''The client of a login service, 404 if there is none with this id.'''
    if server != login_config.MAIN and server not in config.OIDC_SERVERS:
        raise HTTPException(404, 'Unknown login service')
    return getattr(oauth, client_name(server))


async def setup_oauth():
    '''Register the OIDC providers with authlib and pre-fetch discovery metadata.'''
    servers = {
        login_config.MAIN: (config.TINO_OIDC_CLIENT_ID, config.TINO_OIDC_CLIENT_SECRET,
                            config.TINO_OIDC_DISCOVERY_URL, config.TINO_OIDC_SCOPES),
        **{server: (item['client_id'], item['client_secret'],
                    item['issuer'] + login_config.DISCOVERY, item['chosen_scopes'])
           for server, item in config.OIDC_SERVERS.items()},
    }
    for server, (client_id, secret, discovery, scopes) in servers.items():
        logger.info('Registering OIDC provider: %s', discovery)
        oauth.register(
            name=client_name(server), client_id=client_id, client_secret=secret,
            server_metadata_url=discovery, client_kwargs={'scope': scopes},
        )
        try:
            await oidc_client(server).load_server_metadata()
        except Exception:  # pylint: disable=broad-exception-caught
            # Whatever is wrong there, MATHINO and all other login services have to start.
            logger.warning('OIDC provider %s does not answer, it is asked again at the first login',
                           discovery)
        else:
            logger.info('OIDC provider ready (client_id=%s)', client_id)


_NOAUTH_USER = User(
    username='tino',
    email='tino@localhost',
    groups=list(config.TINO_ADMIN_GROUPS),
)


def get_current_user(request: HTTPConnection) -> User:
    '''Extract the authenticated user from the session or an API key Bearer token.'''
    if config.TINO_AUTH_DISABLED:
        logger.debug('Auth disabled, returning noauth user')
        return _NOAUTH_USER

    auth_header = request.headers.get('Authorization', '')
    if auth_header.startswith('Bearer '):
        token = auth_header[7:]
        key = _api_key_service.verify(token)
        if key is None:
            logger.warning('Invalid API key from %s', request.url.path)
            raise HTTPException(401, 'Invalid API key')
        logger.debug('API key auth: %s (%s)', key['id'], key.get('label', ''))
        return User(
            username=f'apikey:{key["id"]}',
            email='',
            groups=[],
            api_key_access=key.get('access', {}),
        )

    user_data = request.session.get('user')
    server = request.session.get('server', login_config.MAIN)
    if user_data and server != login_config.MAIN and server not in config.OIDC_SERVERS:
        logger.info('Session of a login service that was removed (user: %s)', user_data['username'])
        user_data = None
    if not user_data:
        logger.debug('No session user for %s', request.url.path)
        raise HTTPException(401, 'Not authenticated')
    return membership.with_groups(User(**user_data))


def get_current_user_for_websocket(websocket: WebSocket) -> User:
    '''Extract the authenticated user for a WebSocket, closing with 4401 on failure.'''
    try:
        return get_current_user(websocket)
    except HTTPException as exc:
        raise WebSocketException(code=4401, reason=exc.detail) from exc


# ── Authorization ──


def is_global_admin(user: User) -> bool:
    '''Check if the user is an administrator by name or by group.'''
    if user.api_key_access is None and user.username in config.TINO_ADMIN_USERS:
        return True
    return bool(config.TINO_ADMIN_GROUPS & set(user.groups))


def resolve_role(user: User, access: list[AccessEntry], slug: str | None = None) -> str | None:
    '''Return the highest role the user holds in a bucket, or ``None`` if no access.

    For API key users the role is looked up directly from ``user.api_key_access``
    using *slug*; the bucket ACL is ignored.
    '''
    if user.api_key_access is not None:
        return user.api_key_access.get(slug) if slug else None

    if is_global_admin(user):
        return 'editor'

    if not access:
        default = config.TINO_DEFAULT_ROLE
        return default if default != 'none' else None

    best = None
    for entry in access:
        if entry.group in user.groups:
            if best is None or ROLE_HIERARCHY.get(entry.role, 0) > ROLE_HIERARCHY.get(best, 0):
                best = entry.role
    return best


def can_read_source(user: User, access: list[AccessEntry], slug: str | None = None) -> bool:
    '''Return whether the user may see source files, not just compiled output.'''
    role = resolve_role(user, access, slug)
    return role is not None and ROLE_HIERARCHY.get(role, 0) >= ROLE_HIERARCHY['viewer']


def check_access(user: User, access: list[AccessEntry], min_role: str,
                 slug: str | None = None) -> None:
    '''Raise 403 if the user lacks the minimum required role on a bucket.'''
    if is_global_admin(user):
        return

    role = resolve_role(user, access, slug)
    if role is None:
        raise HTTPException(403, 'You do not have access to this bucket')

    if ROLE_HIERARCHY.get(role, 0) < ROLE_HIERARCHY.get(min_role, 0):
        raise HTTPException(403, f'{min_role} role required')


# ── Routes ──


@router.get('/login', include_in_schema=False)
async def login_page():
    '''Serve the login page.'''
    return FileResponse(_LOGIN_HTML)


def callback_url(base: str, server: str) -> str:
    '''Every login service has its own address to return to, so they cannot be mixed up.'''
    return f'{base}/oidc/callback' + ('' if server == login_config.MAIN else f'/{server}')


@router.get('/oidc/login', include_in_schema=False)
@router.get('/oidc/login/{server}', include_in_schema=False)
async def login(request: Request, server: str = login_config.MAIN):
    '''Redirect the user to the OIDC provider for authentication.'''
    base = urlparse(config.TINO_BASE_URL)
    if base.scheme == 'https' and request.url.hostname != base.hostname \
            and 'moved' not in request.query_params:
        # The session cookie has to belong to the public address, where the user returns to.
        path = '' if server == login_config.MAIN else f'/{server}'
        return RedirectResponse(f'{config.TINO_BASE_URL}/oidc/login{path}?moved')
    return await oidc_client(server).authorize_redirect(
        request, callback_url(config.TINO_BASE_URL, server))


async def _read_userinfo(client, request: Request) -> tuple[dict, dict]:
    '''Exchange the code for tokens and collect what is known about the user.'''
    token = await client.authorize_access_token(request)

    # Start from the ID-token claims, then enrich from the UserInfo endpoint
    # when the provider exposes one (it is only RECOMMENDED by OIDC Discovery).
    # Merging both keeps working whether the groups claim lands in the ID token
    # (e.g. Keycloak mapper set to "add to ID token") or only at UserInfo
    # (e.g. strict providers like Authelia) — reading just one drops the other.
    userinfo = dict(token.get('userinfo') or {})
    if client.server_metadata.get('userinfo_endpoint'):
        try:
            userinfo.update(await client.userinfo(token=token))
        except Exception:  # pylint: disable=broad-exception-caught
            # A missing/failing UserInfo endpoint must not break login when the
            # ID token already carries the claims — degrade, don't 500.
            logger.warning('UserInfo fetch failed; using ID-token claims', exc_info=True)

    if not userinfo:
        raise HTTPException(400, 'No user info in token response')

    return token, userinfo


@router.get('/oidc/callback', include_in_schema=False)
@router.get('/oidc/callback/{server}', include_in_schema=False)
async def callback(request: Request, server: str = login_config.MAIN):
    '''Handle the OIDC callback, exchange code for tokens, and create a session.'''
    from .routers import login as trial_login  # pylint: disable=import-outside-toplevel,cyclic-import

    if trial_login.is_trial(request, server):
        return await trial_login.finish_trial(request, _read_userinfo, server)

    token, userinfo = await _read_userinfo(oidc_client(server), request)
    username = userinfo.get('preferred_username', userinfo.get('sub', ''))
    if server == login_config.MAIN:
        claims = config.TINO_OIDC_GROUPS_CLAIM
        if any(username.endswith(f'@{other}') for other in config.OIDC_SERVERS):
            # Else this could be mistaken for somebody of another login service.
            raise HTTPException(403, 'This user name cannot be used here')
    else:
        claims = config.OIDC_SERVERS[server]['groups_claim'] or ','.join(login_config.GROUP_SCOPES)
    groups = [login_config.qualified(name, server)
              for name in login_config.group_names(userinfo, claims)]

    request.session['server'] = server

    request.session['user'] = {
        'username': login_config.qualified(username, server),
        'email': userinfo.get('email', ''),
        'groups': groups,
    }

    user = request.session['user']
    membership.remember_login(user['username'], userinfo.get('name') or '', user['groups'])

    request.session.pop('id_token', None)
    if token.get('id_token'):
        request.session['id_token'] = token['id_token']

    logger.info('Authenticated via OIDC (user: %s)', request.session['user']['username'])
    return RedirectResponse(url=f'{config.TINO_ROOT_PATH}/')


@router.get('/logout', include_in_schema=False)
async def logout(request: Request):
    '''Clear the session and redirect to the OIDC provider's logout endpoint.'''
    id_token = request.session.get('id_token')
    server = request.session.get('server', login_config.MAIN)
    request.session.clear()
    login_url = f'{config.TINO_BASE_URL}/login'

    end_session_url = None
    try:
        metadata = await oidc_client(server).load_server_metadata()
        end_session_url = metadata.get('end_session_endpoint')
    except Exception:  # pylint: disable=broad-exception-caught
        logger.warning('Could not load OIDC metadata for logout')

    if end_session_url:
        params = f'post_logout_redirect_uri={login_url}'
        if id_token:
            params += f'&id_token_hint={id_token}'
        return RedirectResponse(url=f'{end_session_url}?{params}')

    return RedirectResponse(url=f'{config.TINO_ROOT_PATH}/login')


@router.get('/api/me')
async def me(user: User = Depends(get_current_user)):
    '''Return the currently authenticated user's info including admin status.'''
    data = user.model_dump()
    data['is_admin'] = is_global_admin(user)
    return data
