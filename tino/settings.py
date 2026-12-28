'''Settings for everybody, changed by administrators: types of tasks and how parts are found.

Stored in ``<data dir>/mathino.json``. Personal settings like the theme stay in
the browser of the user.
'''

import json
import logging
import os
import re
import tempfile
from functools import lru_cache
from threading import Lock
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, StringConstraints, field_validator

from . import config, membership
from .auth import get_current_user, is_global_admin, resolve_role
from .dependencies import get_bucket_service, get_file_service, get_page_images, \
    require_global_admin
from .models import BucketInfo, User
from .services.word import DEFAULT_HEADER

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
    classes: list[Annotated[str, Field(max_length=100)]] = Field([], max_length=100)
    '''Classes that have this type; without any it is for all of them.'''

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


class Regularity(BaseModel):
    '''From when on somebody works regularly, and from when on much.'''
    active_weeks: int = Field(70, ge=10, le=100)
    '''Percentage of weeks with at least one part.'''
    strongest_week: int = Field(33, ge=10, le=100)
    '''Highest percentage of all parts that may be done in a single week.'''
    many_parts: int = Field(2, ge=1, le=50)
    '''Parts per week that count as much.'''


class Word(BaseModel):
    '''How files begin that are made of Word documents.'''
    header: str = Field(DEFAULT_HEADER, max_length=5000)
    '''Typst code for the first lines.'''
    original: bool = False
    '''Suggest to take margins and size of the text from the document.'''


class Pdf(BaseModel):
    '''How PDF files are shown.'''
    keep_pages: bool = True
    '''Draw the pages only once, and keep them for everybody.'''


class Settings(BaseModel):
    '''Settings for all users.'''
    topics: list[Topic] = Field(max_length=60)
    parts: list[str] = Field(min_length=1, max_length=5)
    '''Texts that a part of a task starts with; ``{x}`` stands for its name.'''
    colours: Colours = Colours()
    tags: list[Tag] = Field(DEFAULT_TAGS, max_length=MAX_TAGS)
    regularity: Regularity = Regularity()
    word: Word = Word()
    pdf: Pdf = Pdf()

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


# ── Classes ──


def for_bucket(settings: Settings, bucket: BucketInfo | None) -> Settings:
    '''The settings with only those types that the classes of a bucket have.

    As long as no class may open the bucket it is still being prepared, so all
    types are found in it.
    '''
    if bucket is None or not any(topic.classes for topic in settings.topics):
        return settings
    classes = {
        name for name in membership.classes()
        if resolve_role(User(username='', email='', groups=membership.groups_of_class(name)),
                        bucket.access, bucket.slug) is not None
    }
    if not classes:
        return settings
    return settings.model_copy(update={'topics': [
        topic for topic in settings.topics if not topic.classes or classes.intersection(topic.classes)]})


def rename_class(old: str, new: str | None) -> None:
    '''A class has another name, or is none any more. A type left without one is for all.'''
    settings = load()
    if not any(old in topic.classes for topic in settings.topics):
        return
    _store(settings.model_copy(update={'topics': [
        topic.model_copy(update={'classes': [
            new if name == old else name for name in topic.classes if new or name != old]})
        for topic in settings.topics]}))


# ── Reading tasks ──

_TITLE = re.compile(r'// [^:]+: (.+?)(?: \([^()]*\))?')
_SECTION = re.compile(r'(?:#block\([^)]*\)\[)?\*Aufgabe ([^*]+)\*')
_MIDDLE_DOT = re.compile(r'(?:#sym\.dot\.c|·)\s+')
_TYPE_LINE = re.compile(r'\s*//\s*(?:Aufgabentyp|Typ|Type)\s*:\s*(.*?)\s*', re.IGNORECASE)
_DOT_LINE = re.compile(r'\s*//\s*·\s*(.*?)\s*')
_NO_TYPE = '-'


@lru_cache(maxsize=64)
def part_pattern(text: str) -> re.Pattern:
    '''Compile a text like ``#teil("{x}")`` to a pattern for the start of a line.'''
    before, after = text.split(PLACEHOLDER)
    name = rf'(\S[^\n]{{0,{_MAX_PART_NAME - 1}}}?)' if after.strip() \
        else rf'(\S{{1,{_MAX_PART_NAME}}})'
    return re.compile(r'\s*' + re.escape(before) + name + re.escape(after))


def _topic_of(source: str, path: str, topics: list[Topic]) -> str:
    '''Short name of the topic of a file.

    A line ``// Typ: Analysis`` comes first, then the middle dot of the header, then
    the file name.
    '''
    known = {name.casefold(): topic.short for topic in topics for name in (topic.short, topic.name)}
    for line in source.splitlines():
        if match := _TYPE_LINE.fullmatch(line):
            if match.group(1) == _NO_TYPE:
                return ''
            if match.group(1).casefold() in known:
                return known[match.group(1).casefold()]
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


def with_topic(source: str, path: str, short: str, topics: list[Topic]) -> str:
    '''The source with a line that gives the file another topic, or none without *short*.'''
    names = {name.casefold() for topic in topics for name in (topic.short, topic.name)}

    def is_old(line):
        dot = _DOT_LINE.fullmatch(line)
        return _TYPE_LINE.fullmatch(line) or (dot and dot.group(1).casefold() in names)

    lines = [line for line in source.split('\n') if not is_old(line)] or ['']
    if not short and not _topic_of('\n'.join(lines), path, topics):
        return '\n'.join(lines)
    # The title has to stay in the first line.
    lines.insert(1 if _TITLE.fullmatch(lines[0].strip()) else 0, f'// Typ: {short or _NO_TYPE}')
    return '\n'.join(lines)


def with_known_topic(source: str, path: str, topics: list[Topic]) -> str:
    '''The source with a line for its topic, if the header or the name tells it.'''
    if any(_TYPE_LINE.fullmatch(line) for line in source.splitlines()):
        return source
    short = _topic_of(source, path, topics)
    return with_topic(source, path, short, topics) if short else source


def describe_pdf(path: str, chosen: str | None, settings: Settings) -> dict:
    '''Like :func:`describe`, for a PDF file; *chosen* is None if nobody chose a topic.'''
    known = {topic.short for topic in settings.topics}
    topic = _topic_of('', path.removesuffix('.pdf'), settings.topics) if chosen is None else chosen
    return {'title': '', 'topic': topic if topic in known else '', 'sections': []}


def describe(source: str, path: str, settings: Settings) -> dict:
    '''Title, topic and names of the parts of a file, but nothing else of its text.'''
    lines = source.splitlines()
    first = next((line for line in lines if not _TYPE_LINE.fullmatch(line)), '')
    title = _TITLE.fullmatch(first.strip())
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
def read_settings(user=Depends(get_current_user)):
    '''Types of tasks and texts that mark their parts. Only administrators see the classes.'''
    settings = load()
    if is_global_admin(user):
        return settings
    return settings.model_copy(update={
        'topics': [topic.model_copy(update={'classes': []}) for topic in settings.topics]})


@router.put('')
def save_settings(body: Settings, user=Depends(require_global_admin),
                  images=Depends(get_page_images)):
    '''Change the settings for everybody.'''
    logger.info('Settings changed (user: %s)', user.username)
    _store(body)
    if not body.pdf.keep_pages:
        images.clear()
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
        current = for_bucket(body, bucket)
        for entry in files.list(bucket.slug):
            if entry.type != 'file' or not entry.path.endswith('-A.typ'):
                continue
            source = (files.read(bucket.slug, entry.path) or {}).get('content') or ''
            found = describe(source, entry.path, current)
            parts = sum(len(section['parts']) for section in found['sections'])
            result['tasks'] += 1
            result['parts'] += parts
            result['topics'][found['topic']] = result['topics'].get(found['topic'], 0) + 1
            if not parts:
                result['without_parts'].append(f'{bucket.name or bucket.slug}: {entry.path}')
    return result
