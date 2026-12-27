'''Settings for everybody, changed by administrators: types of tasks and how parts are found.

Stored in ``<data dir>/mathino.json``. Personal settings like the theme stay in
the browser of the user.
'''

import json
import logging
import os
import re
import tempfile
from datetime import date
from functools import lru_cache
from threading import Lock
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, StringConstraints, field_validator, model_validator

from . import config
from .auth import get_current_user
from .dependencies import get_bucket_service, get_file_service, require_global_admin

logger = logging.getLogger(__name__)

router = APIRouter(prefix='/api/settings', tags=['settings'])

PLACEHOLDER = '{x}'
MAX_TAGS = 30
_MAX_PART_NAME = 40
_lock = Lock()


class Topic(BaseModel):
    '''A type of tasks, e.g. Ana for Analysis.'''
    short: str = Field(pattern=r'^[^\W_]{1,12}$')
    name: str = Field(min_length=1, max_length=60)
    colour: str = Field(pattern=r'^#[0-9a-f]{6}$')

    @field_validator('name', mode='before')
    @classmethod
    def _strip(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator('colour', mode='before')
    @classmethod
    def _lower(cls, value):
        return value.lower() if isinstance(value, str) else value


HexColour = Annotated[str, StringConstraints(pattern=r'^#[0-9a-fA-F]{6}$', to_lower=True)]


class Colours(BaseModel):
    '''Colours of the interface, the same for everybody.'''
    accent: HexColour | None = None
    '''Colour of buttons and links; without one that of :attr:`~tino.config.TINO_ACCENT_COLOUR`.'''
    logo: HexColour | None = None
    '''Without one the logo has the accent colour.'''
    frame: HexColour = '#ffd400'
    '''Around cards of tasks that are done and rated completely.'''


class Tag(BaseModel):
    '''A tag for tasks. The id stays when the name changes.'''
    id: str = Field(pattern=r'^[a-z0-9-]{1,40}$')
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=30)]
    colour: HexColour
    is_admin_only: bool = False
    '''Set by administrators for everybody, else by each user for themselves.'''


DEFAULT_TAGS = [
    Tag(id='pruefung', name='Prüfung', colour='#e5484d', is_admin_only=True),
    Tag(id='wiederholen', name='Wiederholen', colour='#8e6cef'),
]


class Holiday(BaseModel):
    '''Days without school; both days belong to them.'''
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
    first: str = Field(pattern=r'^\d{4}-\d\d-\d\d$')
    last: str = Field(pattern=r'^\d{4}-\d\d-\d\d$')

    @model_validator(mode='after')
    def _check_days(self):
        if date.fromisoformat(self.first) > date.fromisoformat(self.last):
            raise ValueError('Holidays cannot end before they start')
        return self


class Regularity(BaseModel):
    '''From when on somebody works regularly, and from when on much.'''
    active_weeks: int = Field(70, ge=10, le=100)
    '''Percentage of weeks with at least one part.'''
    strongest_week: int = Field(33, ge=10, le=100)
    '''Highest percentage of all parts that may be done in a single week.'''
    many_parts: int = Field(2, ge=1, le=50)
    '''Parts per week that count as much.'''


# Baden-Württemberg, from the calendar of the KMK.
DEFAULT_HOLIDAYS = [Holiday(name=name, first=first, last=last) for name, first, last in (
    ('Sommerferien 2026', '2026-07-30', '2026-09-12'),
    ('Herbstferien 2026', '2026-10-26', '2026-10-31'),
    ('Weihnachtsferien 2026/27', '2026-12-23', '2027-01-09'),
    ('Osterferien 2027', '2027-03-25', '2027-04-03'),
    ('Pfingstferien 2027', '2027-05-18', '2027-05-29'),
    ('Sommerferien 2027', '2027-07-29', '2027-09-11'),
    ('Herbstferien 2027', '2027-11-02', '2027-11-06'),
    ('Weihnachtsferien 2027/28', '2027-12-23', '2028-01-08'),
    ('Osterferien 2028', '2028-04-13', '2028-04-22'),
    ('Pfingstferien 2028', '2028-06-06', '2028-06-17'),
    ('Sommerferien 2028', '2028-07-27', '2028-09-09'),
)]


class Settings(BaseModel):
    '''Settings for all users.'''
    topics: list[Topic] = Field(max_length=20)
    parts: list[str] = Field(min_length=1, max_length=5)
    '''Texts that a part of a task starts with; ``{x}`` stands for its name.'''
    colours: Colours = Colours()
    tags: list[Tag] = Field(DEFAULT_TAGS, max_length=MAX_TAGS)
    regularity: Regularity = Regularity()
    holidays: list[Holiday] = Field(DEFAULT_HOLIDAYS, max_length=60)

    @field_validator('tags')
    @classmethod
    def _check_tags(cls, value):
        if len({tag.id for tag in value}) < len(value) \
                or len({tag.name.casefold() for tag in value}) < len(value):
            raise ValueError('Every tag may be used only once')
        return value

    @field_validator('topics')
    @classmethod
    def _check_topics(cls, value):
        shorts = [topic.short.casefold() for topic in value]
        if len(set(shorts)) < len(shorts):
            raise ValueError('Every short name may be used only once')
        return value

    @field_validator('parts')
    @classmethod
    def _check_parts(cls, value):
        value = [pattern.strip() for pattern in value]
        for pattern in value:
            if len(pattern) > 80 or '\n' in pattern or pattern.count(PLACEHOLDER) != 1:
                raise ValueError(f'Each text needs {PLACEHOLDER} exactly once')
            if pattern == PLACEHOLDER:
                raise ValueError(f'{PLACEHOLDER} alone would find every line')
        return value


DEFAULTS = Settings(
    topics=[
        Topic(short='Ana', name='Analysis', colour='#4598ff'),
        Topic(short='Geom', name='Analytische Geometrie', colour='#dc7b00'),
        Topic(short='Sto', name='Stochastik', colour='#2ab600'),
    ],
    parts=['#teil("{x}")'],
)


# ── Storage ──


def _file():
    return config.TINO_DATA_DIR / 'mathino.json'


def load() -> Settings:
    '''The saved settings, or the defaults if there are none (or broken ones).'''
    try:
        return Settings.model_validate_json(_file().read_text(encoding='utf-8'))
    except FileNotFoundError:
        return DEFAULTS
    except ValueError:
        logger.exception('Ignoring broken settings in %s', _file())
        return DEFAULTS


def _store(settings: Settings) -> None:
    '''Write to a temporary file first, so that a crash never leaves half a file.'''
    with _lock:
        handle, name = tempfile.mkstemp(dir=_file().parent, suffix='.tmp')
        with os.fdopen(handle, 'w', encoding='utf-8') as file:
            json.dump(settings.model_dump(), file, ensure_ascii=False, indent=2)
        os.replace(name, _file())


# ── Reading tasks ──

_TITLE = re.compile(r'// [^:]+: (.+?)(?: \([^()]*\))?')
_SECTION = re.compile(r'(?:#block\([^)]*\)\[)?\*Aufgabe ([^*]+)\*')
_MIDDLE_DOT = re.compile(r'(?:#sym\.dot\.c|·)\s+')


@lru_cache(maxsize=64)
def part_pattern(text: str) -> re.Pattern:
    '''Compile a text like ``#teil("{x}")`` to a pattern for the start of a line.'''
    before, after = text.split(PLACEHOLDER)
    name = rf'(\S[^\n]{{0,{_MAX_PART_NAME - 1}}}?)' if after.strip() \
        else rf'(\S{{1,{_MAX_PART_NAME}}})'
    return re.compile(r'\s*' + re.escape(before) + name + re.escape(after))


def _topic_of(source: str, path: str, topics: list[Topic]) -> str:
    '''Short name of the topic behind the middle dot of the header, else in the file name.'''
    names = sorted(
        ((name.casefold(), topic.short) for topic in topics for name in (topic.name, topic.short)),
        key=lambda item: -len(item[0]),
    )
    for dot in _MIDDLE_DOT.finditer(source):
        rest = source[dot.end():dot.end() + 80].casefold()
        for name, short in names:
            if rest.startswith(name) and not re.match(r'\w', rest[len(name):]):
                return short
    words = re.split(r'[^\w]|_', path.rsplit('/', 1)[-1].removesuffix('.typ').casefold())
    shorts = {topic.short.casefold(): topic.short for topic in topics}
    return next((shorts[key] for key in (word.rstrip('0123456789') for word in words)
                 if key in shorts), '')


def describe(source: str, path: str, settings: Settings) -> dict:
    '''Title, topic and names of the parts of a file, but nothing else of its text.'''
    lines = source.splitlines()
    title = _TITLE.fullmatch(lines[0].strip()) if lines else None
    patterns = [part_pattern(text) for text in settings.parts]
    sections = [{'name': '', 'parts': []}]
    for line in lines:
        if section := _SECTION.match(line):
            sections.append({'name': section.group(1).strip(), 'parts': []})
        match = next(filter(None, (pattern.match(line) for pattern in patterns)), None)
        if match and match.group(1) not in sections[-1]['parts']:
            sections[-1]['parts'].append(match.group(1))
    return {
        'title': title.group(1) if title else '',
        'topic': _topic_of(source, path, settings.topics),
        'sections': [section for section in sections if section['parts']],
    }


# ── Routes ──


@router.get('')
def read_settings(_user=Depends(get_current_user)):
    '''Types of tasks and texts that mark their parts.'''
    return load()


@router.put('')
def save_settings(body: Settings, user=Depends(require_global_admin)):
    '''Change the settings for everybody.'''
    logger.info('Settings changed (user: %s)', user.username)
    _store(body)
    return body


@router.get('/defaults')
def read_defaults(_user=Depends(require_global_admin)):
    '''The settings MATHINO starts with.'''
    return DEFAULTS


@router.post('/check')
def check_settings(body: Settings, _user=Depends(require_global_admin),
                   buckets=Depends(get_bucket_service), files=Depends(get_file_service)):
    '''Try settings without saving them: what would be found in the tasks of all buckets?'''
    result = {'tasks': 0, 'without_parts': [], 'parts': 0, 'topics': {}}
    for bucket in buckets.list():
        for entry in files.list(bucket.slug):
            if entry.type != 'file' or not entry.path.endswith('-A.typ'):
                continue
            source = (files.read(bucket.slug, entry.path) or {}).get('content') or ''
            found = describe(source, entry.path, body)
            parts = sum(len(section['parts']) for section in found['sections'])
            result['tasks'] += 1
            result['parts'] += parts
            result['topics'][found['topic']] = result['topics'].get(found['topic'], 0) + 1
            if not parts:
                result['without_parts'].append(f'{bucket.name or bucket.slug}: {entry.path}')
    return result
