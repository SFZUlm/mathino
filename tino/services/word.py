'''Turns Word documents (.docx) into Typst files.

Pandoc reads the document; it runs in its sandbox, so a document can't make it
open other files. In between, its tree is changed: exercises (``Aufgabe 1``) and
their parts (``a)``) are written in the way MATHINO finds them, and images go to
the image folder of the bucket.

Whatever gets lost is counted, so that the user knows what to look for.
'''

import json
import logging
import re
import subprocess
import zipfile
from dataclasses import dataclass, field
from io import BytesIO
from pathlib import PurePosixPath
from xml.etree import ElementTree

import pypandoc

logger = logging.getLogger(__name__)

IMAGE_DIR = 'bilder'

TASK = 'task'
SOLUTION = 'solution'
CONTENT = 'content'
SUFFIXES = {TASK: '-A.typ', SOLUTION: '-L.typ', CONTENT: '.typ'}
_HEADERS = {TASK: 'Übung', SOLUTION: 'Lösung', CONTENT: 'Material'}

#: Lines at the beginning of every converted file, unless administrators change them.
DEFAULT_HEADER = '''#set page(margin: 2cm)
#set text(lang: "de", size: 11pt)
#set table(stroke: 0.5pt, align: left)'''

MAX_BYTES = 50 * 1024 * 1024
_MAX_UNPACKED = 300 * 1024 * 1024
_MAX_TEXT = 40 * 1024 * 1024
_TIMEOUT = 60

#: Images that Typst can show.
_IMAGES = {'.gif', '.jpeg', '.jpg', '.png', '.svg', '.webp'}

#: Ends the text of a part until everything is put together; no document can contain it.
_END = '\x01'

#: Name of the only part of an exercise without parts; it is not printed.
_WHOLE = 'ganz'

_W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
_EXERCISE = re.compile(r'Aufgabe\s+(\d{1,3}[a-z]?)\b\s*([:.)]?)\s*', re.IGNORECASE)
_PART = re.compile(r'([a-z])\)(.*)', re.DOTALL)
_LENGTH = re.compile(r'([\d.]+)(in|cm|mm|pt|px)')
_CM = {'in': 2.54, 'cm': 1, 'mm': 0.1, 'pt': 2.54 / 72, 'px': 2.54 / 96}


class WordError(ValueError):
    '''A document that can't be converted.'''


@dataclass
class Converted:
    '''A Typst file, the images it uses and what got lost on the way.'''

    source: str = ''
    images: dict[str, bytes] = field(default_factory=dict)
    parts: int = 0
    notes: dict[str, int] = field(default_factory=dict)


def _raw(text: str) -> dict:
    return {'t': 'RawBlock', 'c': ['typst', text]}


def _raw_inline(text: str) -> dict:
    return {'t': 'RawInline', 'c': ['typst', text]}


def _string(text: str) -> str:
    '''A Typst string.'''
    return '"' + text.replace('\\', '\\\\').replace('"', '\\"') + '"'


def plain(inlines: list) -> str:
    '''The text of some inlines, without any markup.'''
    result = ''
    for item in inlines:
        kind, content = item['t'], item.get('c')
        if kind == 'Str':
            result += content
        elif kind in ('Space', 'SoftBreak', 'LineBreak'):
            result += ' '
        elif kind in ('Code', 'Math', 'RawInline'):
            result += content[1]
        elif kind in ('Link', 'Span', 'Quoted', 'Cite'):
            result += plain(content[1])
        elif isinstance(content, list):
            result += plain([part for part in content if isinstance(part, dict) and 't' in part])
    return result


def _drop(inlines: list, count: int) -> list:
    '''Without the first characters; the markup of the rest stays.'''
    result = []
    for item in inlines:
        length = len(plain([item]))
        if not count or not length:
            result.append(item)
        elif count < length:
            if item['t'] == 'Str':
                result.append({'t': 'Str', 'c': item['c'][count:]})
            elif isinstance(item.get('c'), list) and item['c'] and isinstance(item['c'][0], dict) \
                    and item['t'] not in ('Quoted', 'Math'):
                result.append({'t': item['t'], 'c': _drop(item['c'], count)})
            else:
                result.append(item)
            count = 0
        else:
            count -= length
    return _trim(result)


def _trim(inlines: list) -> list:
    '''Without spaces and line breaks at both ends.'''
    blank = ('Space', 'SoftBreak', 'LineBreak')
    start, end = 0, len(inlines)
    while start < end and inlines[start]['t'] in blank:
        start += 1
    while end > start and inlines[end - 1]['t'] in blank:
        end -= 1
    return inlines[start:end]


# ── What Pandoc doesn't tell ──


def _parse(archive: zipfile.ZipFile, name: str) -> ElementTree.Element:
    data = archive.read(name)
    if b'<!DOCTYPE' in data[:2000]:
        raise WordError('The document is broken')
    try:
        return ElementTree.fromstring(data)
    except ElementTree.ParseError as err:
        raise WordError('The document is broken') from err


def _number(element: ElementTree.Element | None, name: str) -> int | None:
    '''A whole number in an attribute, or None.'''
    value = element.get(f'{_W}{name}', '') if element is not None else ''
    return abs(int(value)) if re.fullmatch(r'-?\d{1,6}', value) else None


def _page(root: ElementTree.Element) -> str:
    '''Size, margins and columns of the last section, which is mostly the only one.'''
    sections = list(root.iter(f'{_W}sectPr'))
    if not sections:
        return ''
    size, margins = sections[-1].find(f'{_W}pgSz'), sections[-1].find(f'{_W}pgMar')

    def length(twips):
        return f'{twips / 1440 * 2.54:.2f}'.rstrip('0').rstrip('.') + 'cm'

    parts = []
    width, height = _number(size, 'w'), _number(size, 'h')
    if width and height and (abs(width - 11906) > 20 or abs(height - 16838) > 20):
        parts += [f'width: {length(width)}', f'height: {length(height)}']
    sides = [(side, _number(margins, side)) for side in ('top', 'bottom', 'left', 'right')]
    if sides := [f'{side}: {length(value)}' for side, value in sides if value is not None]:
        parts.append(f'margin: ({", ".join(sides)})')
    columns = _number(sections[-1].find(f'{_W}cols'), 'num')
    if columns and 1 < columns < 5 and len(sections) == 1:
        parts.append(f'columns: {columns}')
    return f'#set page({", ".join(parts)})' if parts else ''


def _font_size(root: ElementTree.Element, styles: ElementTree.Element | None) -> str:
    '''The size most of the text has.'''
    own, based, default, fallback = {}, {}, '', 20
    if styles is not None:
        fallback = _number(styles.find(f'{_W}docDefaults/{_W}rPrDefault/{_W}rPr/{_W}sz'), 'val') or fallback
        for style in styles.iter(f'{_W}style'):
            name = style.get(f'{_W}styleId', '')
            own[name] = _number(style.find(f'{_W}rPr/{_W}sz'), 'val')
            parent = style.find(f'{_W}basedOn')
            based[name] = parent.get(f'{_W}val', '') if parent is not None else ''
            if style.get(f'{_W}type') == 'paragraph' and style.get(f'{_W}default') in ('1', 'true'):
                default = name

    def of_style(name):
        for _ in range(len(own) + 1):
            if own.get(name):
                return own[name]
            name = based.get(name, '')
        return fallback

    sizes = {}
    for para in root.iter(f'{_W}p'):
        style = para.find(f'{_W}pPr/{_W}pStyle')
        usual = of_style(style.get(f'{_W}val', '') if style is not None else default)
        for run in para.findall(f'{_W}r'):
            size = _number(run.find(f'{_W}rPr/{_W}sz'), 'val') or usual
            sizes[size] = sizes.get(size, 0) + sum(len(text.text or '') for text in run.iter(f'{_W}t'))
    size = max(sizes, key=sizes.get) if any(sizes.values()) else of_style(default)
    return f'#set text(size: {size / 2:g}pt)'


def _layout(archive: zipfile.ZipFile, root: ElementTree.Element) -> list[str]:
    '''Paper, margins and size of the text of the document, in Typst.'''
    styles = _parse(archive, 'word/styles.xml') if 'word/styles.xml' in archive.namelist() else None
    return [line for line in (_page(root), _font_size(root, styles)) if line]


def _look_for_losses(archive: zipfile.ZipFile, root: ElementTree.Element) -> tuple[dict[str, int], list[str]]:
    '''Count what Pandoc leaves out, and return the text of the text boxes.'''

    # Word stores drawings twice, the second time for old versions.
    for parent in list(root.iter()):
        for child in [item for item in parent if item.tag.endswith('}Fallback')]:
            parent.remove(child)

    boxes, notes = [], dict.fromkeys(('boxes', 'drawings', 'formulas', 'cropped', 'header'), 0)
    for item in root.iter():
        name = item.tag.rsplit('}', 1)[-1]
        if name == 'txbxContent':
            text = '\n'.join(''.join(run.text or '' for run in para.iter(f'{_W}t'))
                             for para in item.iter(f'{_W}p')).strip()
            if text:
                notes['boxes'] += 1
                boxes.append(text)
        elif name == 'wsp' and not any(sub.tag.endswith('}txbxContent') for sub in item.iter()):
            notes['drawings'] += 1
        elif name == 'graphicData' and item.get('uri', '').endswith(('/chart', '/diagram')):
            notes['drawings'] += 1
        elif name == 'OLEObject' and item.get('ProgID', '').startswith('Equation'):
            notes['formulas'] += 1
        elif name == 'srcRect' and any(int(value) for value in item.attrib.values()
                                       if value.lstrip('-').isdigit()):
            notes['cropped'] += 1

    for entry in archive.namelist():
        if re.fullmatch(r'word/(header|footer)\d*\.xml', entry) \
                and re.search(rb'<w:t[ >][^<]*[^\s<][^<]*</w:t>', archive.read(entry)):
            notes['header'] = 1
    return notes, boxes


# ── Changing the tree ──


class _Converter:
    '''Changes the tree of one document.'''

    def __init__(self, archive: zipfile.ZipFile, base: str, kind: str):
        self._archive = archive
        self._base = PurePosixPath(base).name
        self._kind = kind
        self._names: dict[str, str] = {}
        self.images: dict[str, bytes] = {}
        self.lost_images = 0
        self.parts = 0
        self.repeated = 0
        self.uses_whole = False

    # ── Inlines ──

    def inlines(self, items: list) -> list:
        '''Leave out anchors and links to them, and write images in Typst.'''
        result = []
        for item in items:
            kind, content = item['t'], item.get('c')
            if kind == 'Image':
                result.append(_raw_inline(self._image(item, boxed=True)))
            elif kind in ('Span', 'Cite') or (kind == 'Link' and content[2][0].startswith('#')):
                result += self.inlines(content[1])
            elif kind == 'Link':
                result.append({'t': 'Link', 'c': [['', [], []], self.inlines(content[1]), content[2]]})
            elif kind == 'Quoted':
                result.append({'t': kind, 'c': [content[0], self.inlines(content[1])]})
            elif kind == 'Note':
                result.append({'t': kind, 'c': self.simple(content)})
            elif kind == 'RawInline':
                continue
            elif isinstance(content, list) and kind not in ('Code', 'Math'):
                result.append({'t': kind, 'c': self.inlines(content)})
            else:
                result.append(item)
        return result

    def _image(self, item: dict, *, boxed: bool = False) -> str:
        attributes, _alt, (target, _title) = item['c']
        name = self._store(target)
        if name is None:
            self.lost_images += 1
            text = '#text(fill: red)[\\[Bild oder Formel fehlt\\]]'
            return text if boxed else text.removeprefix('#')
        width = next((value for key, value in attributes[2] if key == 'width'), '')
        length = _LENGTH.fullmatch(width)
        size = f', width: {float(length[1]) * _CM[length[2]]:.1f}cm' if length else ''
        call = f'image({_string(f"/{IMAGE_DIR}/{name}")}{size})'
        return f'#box({call})' if boxed else call

    def _store(self, target: str) -> str | None:
        '''Keep an image of the document under a new name, once for all its uses.'''
        if target in self._names:
            return self._names[target]
        suffix = PurePosixPath(target).suffix.lower()
        if suffix not in _IMAGES:
            return None
        try:
            data = self._archive.read(f'word/{target}')
        except KeyError:
            return None
        name = f'{self._base}-{len(self.images) + 1}{suffix}'
        self.images[name] = data
        self._names[target] = name
        return name

    # ── Blocks ──

    def simple(self, blocks: list) -> list:
        '''Blocks in which no parts are looked for.'''
        result = []
        for block in blocks:
            kind, content = block['t'], block.get('c')
            if kind in ('Para', 'Plain'):
                result.append(self._paragraph(block))
            elif kind == 'Header':
                result.append({'t': kind, 'c': [content[0], ['', [], []], self.inlines(content[2])]})
            elif kind == 'Div':
                result += self.simple(content[1])
            elif kind == 'BlockQuote':
                # Word users indent with it, they don't quote.
                result += self.simple(content)
            elif kind == 'BulletList':
                result.append({'t': kind, 'c': [self.simple(item) for item in content]})
            elif kind == 'OrderedList':
                result.append({'t': kind, 'c': [content[0], [self.simple(item) for item in content[1]]]})
            elif kind == 'Table':
                result.append({'t': kind, 'c': self._table(content)})
            elif kind == 'Figure':
                result += self.simple(content[2])
                if caption := [part for part in content[1][1] if part['t'] in ('Para', 'Plain')]:
                    result += self.simple(caption)
            elif kind == 'HorizontalRule':
                result.append(_raw('#line(length: 100%, stroke: 0.5pt)'))
            elif kind != 'RawBlock':
                result.append(block)
        return result

    def _paragraph(self, block: dict) -> dict:
        '''Images on their own are centred, like MATHINO does it everywhere.'''
        items = _trim(block['c'])
        images = [item for item in items if item['t'] == 'Image']
        if images and all(item['t'] in ('Image', 'Space', 'SoftBreak', 'LineBreak') for item in items):
            if len(images) == 1:
                return _raw(f'#align(center, {self._image(images[0])})')
            return _raw('#align(center)[' + ' '.join(self._image(item, boxed=True) for item in images) + ']')
        return {'t': block['t'], 'c': self.inlines(items)}

    def _table(self, content: list) -> list:
        '''Tables without a name, with everything in their cells changed as well.'''
        def rows(items):
            return [[attributes, [[*cell[:4], self.simple(cell[4])] for cell in cells]]
                    for attributes, cells in items]

        _attributes, _caption, columns, head, bodies, foot = content
        return [
            ['', [], []], [None, []], columns, [head[0], rows(head[1])],
            [[body[0], body[1], rows(body[2]), rows(body[3])] for body in bodies],
            [foot[0], rows(foot[1])],
        ]

    # ── Exercises and parts ──

    def task(self, blocks: list) -> list:
        '''Blocks with exercises and parts written for MATHINO.'''
        exercises = [('', [], [])]
        for block in self._flat(blocks):
            number, heading, text = self._exercise(block)
            if number:
                exercises.append((number, heading, [{'t': 'Para', 'c': text}] if text else []))
            else:
                exercises[-1][2].append(block)

        result = []
        for number, heading, content in exercises:
            changed, parts = self._parts(content)
            if number:
                title = f'*Aufgabe {number}*'
                result.append({'t': 'Para', 'c': [_raw_inline(title), *self.inlines(heading)]})
                if not parts and content:
                    self.uses_whole = True
                    self.parts += 1
                    changed = [_raw(f'#teil("{_WHOLE}")['), *changed, _raw(f']{_END}')]
            result += changed
        return result

    def _flat(self, blocks: list) -> list:
        '''Take lists and paragraphs apart where a new exercise or part begins.'''
        # Indented paragraphs are quotes for Pandoc.
        while any(block['t'] in ('BlockQuote', 'Div') for block in blocks):
            blocks = [inner for block in blocks for inner in (
                block['c'] if block['t'] == 'BlockQuote' else
                block['c'][1] if block['t'] == 'Div' else [block])]
        result = []
        lists = [block['c'] for block in blocks if block['t'] == 'OrderedList']
        numbered = [(attributes, items) for attributes, items in lists
                    if attributes[1]['t'] in ('Decimal', 'DefaultStyle')]
        has_letters = any(sub['t'] == 'OrderedList' and sub['c'][0][1]['t'] == 'LowerAlpha'
                          for _attributes, items in numbered for item in items for sub in item)
        has_others = any(self._exercise(block)[0] or self._part(block) for block in blocks) \
            or any(attributes[1]['t'] == 'LowerAlpha' for attributes, _items in lists)

        for block in blocks:
            kind, content = block['t'], block.get('c')
            style = content[0][1]['t'] if kind == 'OrderedList' else ''
            if style == 'LowerAlpha':
                for index, item in enumerate(content[1]):
                    result.append({'t': 'Part', 'c': (self._letter(content[0][0] + index), item)})
            elif style in ('Decimal', 'DefaultStyle') and has_letters:
                for index, item in enumerate(content[1]):
                    result.append({'t': 'Exercise', 'c': str(content[0][0] + index)})
                    result += self._flat(item)
            elif style in ('Decimal', 'DefaultStyle') and not has_others:
                for index, item in enumerate(content[1]):
                    result.append({'t': 'Part', 'c': (str(content[0][0] + index), item)})
            elif kind in ('Para', 'Plain'):
                result += self._split(block)
            else:
                result.append(block)
        return result

    @staticmethod
    def _letter(number: int) -> str:
        return chr(ord('a') + number - 1) if 1 <= number <= 26 else str(number)

    def _split(self, block: dict) -> list:
        '''Parts are often only separated by a line break.'''
        pieces = [[]]
        for index, item in enumerate(block['c']):
            follows = _trim(block['c'][index + 1:]) if item['t'] == 'LineBreak' else []
            if follows and self._part({'t': 'Para', 'c': follows}):
                pieces.append([])
            else:
                pieces[-1].append(item)
        return [{'t': 'Para', 'c': _trim(piece)} for piece in pieces if _trim(piece)]

    @staticmethod
    def _exercise(block: dict) -> tuple[str, list, list]:
        '''Number, title and first paragraph of an exercise that begins here.'''
        nothing = ('', [], [])
        if block['t'] == 'Exercise':
            return block['c'], [], []
        if block['t'] not in ('Header', 'Para'):
            return nothing
        inlines = _trim(block['c'][2] if block['t'] == 'Header' else block['c'])
        text = plain(inlines)
        match = _EXERCISE.match(text)
        if not match:
            return nothing
        rest = _drop(inlines, match.end())
        if not rest:
            return match[1], [], []
        if block['t'] == 'Para' and (len(text) > 80 or text.endswith(('.', '?', '!'))):
            # "Aufgabe 1: Berechne x." is an exercise, "Aufgabe 1 ist schwer." a sentence.
            return (match[1], [], rest) if match[2] else nothing
        return match[1], [{'t': 'Space'}, {'t': 'Strong', 'c': rest}], []

    @staticmethod
    def _part(block: dict) -> tuple[str, list] | None:
        '''Letter and text of a part that was typed as "a) …".'''
        if block['t'] not in ('Para', 'Plain'):
            return None
        items = _trim(block['c'])
        if not items:
            return None
        first, rest = items[0], items[1:]
        if first['t'] in ('Strong', 'Emph') and first['c']:
            inner = first['c'][0]
            match = _PART.fullmatch(inner['c']) if inner['t'] == 'Str' else None
            if match:
                left = _trim([{'t': 'Str', 'c': match[2]}, *first['c'][1:]] if match[2] else first['c'][1:])
                return match[1], [*([{'t': first['t'], 'c': left}] if left else []), *_trim(rest)]
            return None
        match = _PART.fullmatch(first['c']) if first['t'] == 'Str' else None
        if not match:
            return None
        return match[1], _trim([{'t': 'Str', 'c': match[2]}, *rest] if match[2] else rest)

    def _parts(self, blocks: list) -> tuple[list, int]:
        '''Write the parts of one exercise.'''
        result, seen, expected = [], set(), 'a'
        for block in blocks:
            if block['t'] == 'Part':
                name, content = block['c']
            else:
                typed = self._part(block)
                # Typed letters count only in their order, others are just text.
                if not typed or typed[0] not in ('a', expected):
                    result += self.simple([block])
                    continue
                name, content = typed[0], [{'t': 'Para', 'c': typed[1]}]
            if name in seen:
                self.repeated += 1
            else:
                self.parts += 1
            seen.add(name)
            expected = chr(ord(name) + 1) if len(name) == 1 else ''
            result += [_raw(f'#teil("{name}")['), *self.simple(content), _raw(f']{_END}')]
        return result, len(seen)


# ── Pandoc ──


def _pandoc(data: bytes, *arguments: str) -> bytes:
    try:
        result = subprocess.run(
            [pypandoc.get_pandoc_path(), '--sandbox', *arguments, '+RTS', '-M1G', '-RTS'],
            input=data, capture_output=True, timeout=_TIMEOUT, check=False,
        )
    except subprocess.TimeoutExpired as err:
        raise WordError('Converting takes too long') from err
    if result.returncode:
        logger.warning('Pandoc failed: %s', result.stderr.decode('utf-8', 'replace')[:500])
        raise WordError('The document could not be read')
    return result.stdout


def _is_title(block: dict) -> bool:
    return block['t'] == 'Header' and not _EXERCISE.match(plain(block['c'][2]).strip())


def _take_title(document: dict) -> str:
    '''Text of the title, or of a heading at the very beginning; it is taken out.'''
    meta = document['meta'].get('title')
    title = plain(meta['c']) if meta and meta['t'] == 'MetaInlines' else ''
    if not title.strip() and document['blocks'] and _is_title(document['blocks'][0]):
        title = plain(document['blocks'].pop(0)['c'][2])
    return ' '.join(title.split())


def _level_headings(blocks: list) -> None:
    '''The title is the only heading of the first level.'''
    levels = [block['c'][0] for block in blocks if block['t'] == 'Header']
    for block in blocks:
        if block['t'] == 'Header':
            block['c'][0] += 2 - min(levels)


def convert(data: bytes, base: str, kind: str, topic: str = '', *,
            header: str = DEFAULT_HEADER, original: bool = False) -> Converted:
    '''Convert a document. *base* is the name of the file without its ending.

    The file begins with *header*. With *original*, paper, margins and size of the
    text are those of the document instead.
    '''
    if len(data) > MAX_BYTES:
        raise WordError('The document is too large')
    try:
        with zipfile.ZipFile(BytesIO(data)) as archive:
            infos = {info.filename: info.file_size for info in archive.infolist()}
            if 'word/document.xml' not in infos:
                raise WordError('This is no Word document (.docx)')
            if sum(infos.values()) > _MAX_UNPACKED or infos['word/document.xml'] > _MAX_TEXT:
                raise WordError('The document is too large')
            root = _parse(archive, 'word/document.xml')
            layout = _layout(archive, root) if original else []
            notes, boxes = _look_for_losses(archive, root)
            document = json.loads(_pandoc(data, '-f', 'docx', '-t', 'json'))
            title = _take_title(document)
            converter = _Converter(archive, base, kind)
            _level_headings(document['blocks'])
            blocks = converter.simple(document['blocks']) if kind == CONTENT \
                else converter.task(document['blocks'])
    except (zipfile.BadZipFile, NotImplementedError, RuntimeError) as err:
        raise WordError('This is no Word document (.docx)') from err

    document.update(blocks=blocks, meta={})
    body = _pandoc(json.dumps(document).encode(), '-f', 'json', '-t', 'typst', '--wrap=none')
    text = _tidy(body.decode('utf-8'))

    name = PurePosixPath(base).name
    title = title or name
    # The heading is made by Pandoc too, which knows what has to be escaped.
    heading = _pandoc(json.dumps({**document, 'blocks': [
        {'t': 'Header', 'c': [1, ['', [], []], [{'t': 'Str', 'c': title}]]},
    ]}).encode(), '-f', 'json', '-t', 'typst', '--wrap=none').decode('utf-8').strip()

    lines = [f'// {name.replace(":", " ")}: {title}', *header.strip().splitlines(), *layout]
    if converter.uses_whole:
        lines += [f'#let teil(name, body) = if name == "{_WHOLE}" {{ body }} else {{',
                  '  grid(columns: (1.6em, 1fr), strong[#name)], body)', '}']
    elif kind != CONTENT:
        lines.append('#let teil(name, body) = grid(columns: (1.6em, 1fr), strong[#name)], body)')
    lines += ['', heading]
    if topic:
        lines.append(f'{_HEADERS[kind]} #sym.dot.c {topic}')
    lines += ['', text]
    if boxes:
        lines += ['', '// ---------- Text aus den Textfeldern des Word-Dokuments ----------']
        lines += [f'// {line}' for box in boxes for line in [*box.splitlines(), '']]

    notes.update(images=max(0, converter.lost_images - notes['formulas']), repeated=converter.repeated)
    return Converted(
        source='\n'.join(lines).rstrip() + '\n',
        images=converter.images,
        parts=converter.parts,
        notes={key: count for key, count in notes.items() if count},
    )


_MATH = re.compile(r'(?<!\\)\$((?:\\.|[^$\\])*)\$', re.DOTALL)


def _brackets(match: re.Match) -> str:
    '''``f(x)`` instead of ``f \\( x \\)``, where that means the same.'''
    text = match[1]
    if text.count('\\(') != text.count('\\)') or re.search(r'[/^_]\s*\\\(', text):
        return match[0]
    text = re.sub(r'\\\(\s*', '(', text)
    text = re.sub(r'\s*\\\)', ')', text)
    return f'${re.sub(r"(?<![A-Za-z0-9])([A-Za-z]) [(]", r"\1(", text)}$'


def _tidy(text: str) -> str:
    '''Write parts and tables like people do.'''
    text = re.sub(r'(#teil\("[^"]+"\)\[)\n+', r'\n\1', text)
    text = re.sub(rf'\n*\]{_END}\n*', ']\n\n', text)
    text = re.sub(r'#figure\(\n\s*align\(center\)\[#table\(', '#align(center)[#table(', text)
    text = re.sub(r'\)\]\n\s*, kind: table\n\s*\)', ')]\n', text)
    text = re.sub(r'\n +align: \((?:(?:auto|left),)+\),', '', text)
    text = text.replace('table.cell(align: left)[', '[')
    text = _MATH.sub(_brackets, text)
    text = re.sub(r'\n +table\.hline\(\),', '', text)
    text = re.sub(r'(?<=\n)(#align\(center)', r'\n\1', text)
    return re.sub(r'\n{3,}', '\n\n', text).strip()
