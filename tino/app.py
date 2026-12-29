'''FastAPI application factory. Mounts routers, WebSocket collab, and static frontend.'''

import logging
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI

from . import backup, config
from .archive import router as archive_router
from .auth import router as auth_router
from .auth import setup_oauth
from .dependencies import get_collab_manager, get_file_service
from .feedback import router as feedback_router
from .mcp.server import mcp as mcp_server
from .mcp.server import mcp_asgi_app
from .middleware import register_middleware
from .packages import router as packages_router
from .pages import STATIC_DIR, BuildFiles, FreshFiles
from .pages import router as pages_router
from .place import router as place_router
from .routers import api_keys, buckets, collab
from .routers import compile as compile_router
from .routers import events, files, fonts, git, groups, login, misc, search, \
    simulations, templates, trash
from .settings import router as settings_router
from .tags import router as tags_router
from .task_progress import router as progress_router
from .wishes import router as wishes_router

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    '''Ensure the data directory exists on startup and flush collab rooms on shutdown.'''
    # Suppress noisy loggers after uvicorn has finished configuring its own logging.
    logging.getLogger('uvicorn.access').setLevel(logging.WARNING)
    logging.getLogger('uvicorn.error').setLevel(logging.WARNING)

    config.TINO_DATA_DIR.mkdir(parents=True, exist_ok=True)
    config.TINO_BUCKET_DIR.mkdir(parents=True, exist_ok=True)
    config.TINO_PACKAGE_DIR.mkdir(parents=True, exist_ok=True)
    config.TINO_FONT_DIR.mkdir(parents=True, exist_ok=True)

    config.sanity_checks()
    get_file_service().rename_former_folders()
    get_file_service().lock_former_pdfs(config.TINO_DATA_DIR / '.pdf-in-liste')
    get_file_service().correct_paths(config.TINO_DATA_DIR / '.pfade-korrigiert', config.TINO_PACKAGE_DIR.name)

    if not config.TINO_AUTH_DISABLED:
        await setup_oauth()
        logger.info('OAuth setup complete')

    collab_mgr = get_collab_manager()
    collab_mgr.start()

    # One shared HTTP client for TINO's outbound calls (the MCP discovery proxy),
    # reused across requests instead of constructed per call.
    _app.state.http_client = httpx.AsyncClient(timeout=10)

    if config.TINO_MCP_ENABLED:
        logger.info('MCP server enabled, starting session manager')
        # The MCP Streamable HTTP session manager must run for the lifetime of
        # the app. Mounted sub-apps don't get their lifespan invoked, so we run
        # it here within TINO's own lifespan.
        async with mcp_server.session_manager.run(), backup.running():
            logger.info('MCP session manager started')
            yield
            logger.info('MCP session manager shutting down')
    else:
        logger.debug('MCP server disabled')
        async with backup.running():
            yield

    await _app.state.http_client.aclose()
    await collab_mgr.shutdown()


def create_app() -> FastAPI:
    '''Create and return the TINO FastAPI application.'''
    logging.basicConfig(
        level=config.TINO_LOG_LEVEL,
        format='%(levelname)-8s %(name)s  %(message)s',
        force=True,
    )
    logging.getLogger('git').setLevel(logging.WARNING)
    logging.getLogger('httpcore').setLevel(logging.WARNING)
    logging.getLogger('httpx').setLevel(logging.WARNING)
    logging.getLogger('pycrdt').setLevel(logging.WARNING)

    app = FastAPI(title='TINO', lifespan=lifespan)

    app.include_router(archive_router)
    app.include_router(auth_router)
    app.include_router(backup.router)
    app.include_router(pages_router)
    app.include_router(misc.router)
    app.include_router(packages_router)
    app.include_router(place_router)
    app.include_router(progress_router)
    app.include_router(feedback_router)
    app.include_router(settings_router)
    app.include_router(tags_router)
    app.include_router(wishes_router)
    app.include_router(api_keys.router)
    app.include_router(buckets.router)
    app.include_router(collab.router)
    app.include_router(compile_router.router)
    app.include_router(events.router)
    app.include_router(files.router)
    app.include_router(fonts.router)
    app.include_router(git.router)
    app.include_router(groups.router)
    app.include_router(login.router)
    app.include_router(search.router)
    app.include_router(simulations.router)
    app.include_router(templates.router)
    app.include_router(trash.bucket_router)
    app.include_router(trash.router)

    register_middleware(app)

    if config.TINO_MCP_ENABLED:
        auth_mode = 'no-auth' if config.TINO_AUTH_DISABLED else 'OAuth'
        logger.info('Mounting MCP sub-app at /mcp (auth_mode=%s)', auth_mode)
        app.mount('/mcp', mcp_asgi_app, name='mcp')
    else:
        logger.debug('MCP endpoint not mounted (TINO_MCP_ENABLED is false)')

    app.mount('/f', BuildFiles(directory=STATIC_DIR), name='build')
    app.mount('/', FreshFiles(directory=STATIC_DIR, html=True), name='frontend')

    return app
