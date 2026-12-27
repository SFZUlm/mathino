'''Where a user stopped: the files in the windows and whether the overview was open.

It is kept per user in ``<data dir>/places/``, so everybody goes on there the next
time, on another device, too. Nobody else can read it in MATHINO.
'''

import json
import logging
import os
import tempfile
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import config
from .auth import get_current_user
from .models import Slug, User
from .task_progress import user_dir

logger = logging.getLogger(__name__)

router = APIRouter(prefix='/api/place', tags=['place'])


class ShownFile(BaseModel):
    '''A file in one of the windows.'''
    slug: Slug
    path: str = Field(min_length=1, max_length=500)
    query: str = Field('', max_length=300)
    '''Values for a simulation, for example ``?n=50``.'''


class Place(BaseModel):
    '''What was shown last.'''
    files: list[ShownFile | None] = Field(min_length=2, max_length=2)
    active: Literal[1, 2] = 1
    bucket: Slug | None = None
    is_overview: bool = False
    is_beside: bool = False
    '''Whether there was a file beside the overview.'''


def _file(user: User):
    if user.api_key_access is not None:
        raise HTTPException(403, 'Only for people')
    return config.TINO_DATA_DIR / 'places' / f'{user_dir(user.username).name}.json'


@router.get('', response_model=Place | None)
def read_place(user=Depends(get_current_user)):
    '''Where the user stopped, or null if that is not known.'''
    file = _file(user)
    try:
        return Place.model_validate_json(file.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return None
    except ValueError:
        logger.exception('Ignoring broken file %s', file)
        return None


@router.put('', status_code=204)
def save_place(body: Place, user=Depends(get_current_user)):
    '''Remember where the user is. The last window or device wins.'''
    file = _file(user)
    file.parent.mkdir(exist_ok=True)
    handle, name = tempfile.mkstemp(dir=file.parent, suffix='.tmp')
    with os.fdopen(handle, 'w', encoding='utf-8') as temporary:
        json.dump(body.model_dump(), temporary, ensure_ascii=False)
    os.replace(name, file)
