'''Tests for turning Word documents into Typst files.'''

import shutil
import subprocess
import zipfile
from io import BytesIO

import pytest

from tino import dependencies, settings
from tino.services import word

from .conftest import EDITOR, VIEWER

URL = '/api/buckets/proj/files/word'
PNG = bytes.fromhex(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489'
    '0000000d49444154789c6360606060000000050001a5f645400000000049454e44ae426082')
NS = ('xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
      'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
      'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
      'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" '
      'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" '
      'xmlns:o="urn:schemas-microsoft-com:office:office"')
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PACKAGE = 'http://schemas.openxmlformats.org/package/2006'


def para(text, style='', more=''):
    style = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ''
    return f'<w:p>{style}<w:r><w:t xml:space="preserve">{text}</w:t></w:r>{more}</w:p>'


def image(target='rId9', crop=''):
    return (
        '<w:r><w:drawing><wp:inline><wp:extent cx="1800000" cy="1800000"/>'
        '<wp:docPr id="1" name="x"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/'
        'drawingml/2006/picture"><pic:pic><pic:blipFill>'
        f'<a:blip r:embed="{target}"/>{crop}</pic:blipFill><pic:spPr><a:xfrm>'
        '<a:ext cx="1800000" cy="1800000"/></a:xfrm></pic:spPr></pic:pic></a:graphicData></a:graphic>'
        '</wp:inline></w:drawing></w:r>')


def docx(body, **extra):
    '''The smallest document that Pandoc reads.'''
    buffer = BytesIO()
    styles = ''.join(f'<w:style w:type="paragraph" w:styleId="{key}"><w:name w:val="{name}"/></w:style>'
                     for key, name in (('Title', 'Title'), ('H1', 'heading 1'), ('H2', 'heading 2')))
    with zipfile.ZipFile(buffer, 'w') as archive:
        archive.writestr('[Content_Types].xml', f'<Types xmlns="{PACKAGE}/content-types"/>')
        archive.writestr('_rels/.rels', f'<Relationships xmlns="{PACKAGE}/relationships"><Relationship '
                         f'Id="rId1" Type="{REL}/officeDocument" Target="word/document.xml"/></Relationships>')
        archive.writestr('word/_rels/document.xml.rels', f'<Relationships xmlns="{PACKAGE}/relationships">'
                         f'<Relationship Id="rId1" Type="{REL}/styles" Target="styles.xml"/>'
                         f'<Relationship Id="rId8" Type="{REL}/image" Target="media/image2.wmf"/>'
                         f'<Relationship Id="rId9" Type="{REL}/image" Target="media/image1.png"/></Relationships>')
        archive.writestr('word/styles.xml', f'<w:styles {NS}>{styles}</w:styles>')
        archive.writestr('word/document.xml', f'<w:document {NS}><w:body>{body}</w:body></w:document>')
        archive.writestr('word/media/image1.png', PNG)
        archive.writestr('word/media/image2.wmf', b'x')
        for name, content in extra.items():
            archive.writestr(f'word/{name}.xml', content)
    return buffer.getvalue()


def convert(body, kind=word.TASK, topic='', **extra):
    return word.convert(docx(body, **extra), 'Blatt', kind, topic)


def test_title_and_topic():
    result = convert(para('Lineare Funktionen', 'Title') + para('Text'), topic='Analysis')
    lines = result.source.splitlines()
    assert lines[0] == '// Blatt: Lineare Funktionen'
    assert '= Lineare Funktionen' in lines
    assert 'Übung #sym.dot.c Analysis' in lines


def test_file_name_is_the_title_if_there_is_none():
    assert convert(para('Text')).source.startswith('// Blatt: Blatt\n')


def test_typed_parts():
    result = convert(para('a) Eins') + para('b)Zwei') + para('Text') + para('x) kein Teil'))
    assert '#teil("a")[Eins]\n' in result.source
    assert '#teil("b")[Zwei]\n' in result.source
    assert 'teil("x")' not in result.source
    assert result.parts == 2


def test_parts_separated_by_line_breaks():
    body = '<w:p><w:r><w:t>Rechne:</w:t><w:br/><w:t>a) 1</w:t><w:br/><w:t>b) 2</w:t></w:r></w:p>'
    result = convert(body)
    assert '\nRechne:\n\n#teil("a")[1]\n\n#teil("b")[2]' in result.source


def test_exercises_are_sections():
    result = convert(
        para('Aufgabe 1: Geraden', 'H1') + para('a) Eins') + para('b) Zwei')
        + para('Aufgabe 2') + para('a) Drei')
        + para('Aufgabe 3: Berechne x.') + para('Aufgabe 1 war schwer.'))
    assert '\n*Aufgabe 1* #strong[Geraden]\n' in result.source
    assert '\n*Aufgabe 2*\n' in result.source
    assert '#teil("ganz")[Berechne x.\n\nAufgabe 1 war schwer.]' in result.source
    assert result.parts == 4
    assert not result.notes


def test_repeated_letters_are_reported():
    assert convert(para('a) Eins') + para('a) Zwei')).notes == {'repeated': 1}


def test_content_has_no_parts():
    result = convert(para('a) Eins'), word.CONTENT)
    assert '#teil' not in result.source
    assert '#let teil' not in result.source


def test_special_characters_are_only_text():
    result = convert(para('#eval("1") $x$ *y* @z') + para('Titel #1 "x"', 'Title'))
    assert '\\#eval' in result.source
    assert '\\$x\\$' in result.source


def test_images():
    result = convert(f'<w:p>{image()}</w:p>' + para('Text', more=image()) + f'<w:p>{image("rId8")}</w:p>')
    assert result.images == {'Blatt-1.png': PNG}
    assert '#align(center, image("/bilder/Blatt-1.png", width: 5.0cm))' in result.source
    assert 'Text#box(image("/bilder/Blatt-1.png", width: 5.0cm))' in result.source
    assert 'Bild oder Formel fehlt' in result.source
    assert result.notes == {'images': 1}


def test_losses_are_counted():
    box = '<w:r><w:pict><w:txbxContent>' + para('Im Feld') + '</w:txbxContent></w:pict></w:r>'
    result = convert(
        para('Text', more=box) + f'<w:p>{image(crop="<a:srcRect l=" + chr(34) + "9" + chr(34) + "/>")}</w:p>'
        + '<w:p><w:r><w:object><o:OLEObject ProgID="Equation.DSMT4"/></w:object></w:r></w:p>',
        header1=f'<w:hdr {NS}>{para("Klasse 7")}</w:hdr>', footer1=f'<w:ftr {NS}>{para(" ")}</w:ftr>')
    assert result.notes == {'boxes': 1, 'cropped': 1, 'formulas': 1, 'header': 1}
    assert '// Im Feld' in result.source


def test_formula():
    body = '<w:p><m:oMath><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>x</m:t></m:r></m:den></m:f></m:oMath></w:p>'
    assert '$1 / x$' in convert(body).source


@pytest.mark.parametrize('before, after', [
    (r'$f \( x \) = 2$', '$f(x) = 2$'),
    (r'$sin \( x \)$', '$sin (x)$'),
    (r'$1 / \( x \)$', r'$1 / \( x \)$'),
    (r'$\[ 0 ; 2 \)$', r'$\[ 0 ; 2 \)$'),
    (r'5 \$ \( x \) \$', r'5 \$ \( x \) \$'),
])
def test_brackets_in_formulas(before, after):
    assert word._tidy(before) == after  # pylint: disable=protected-access


@pytest.mark.parametrize('data', [b'', b'x' * 50, b'PK\x03\x04'])
def test_other_files_are_rejected(data):
    with pytest.raises(word.WordError):
        word.convert(data, 'x', word.TASK)


def test_doctype_is_rejected():
    buffer = BytesIO()
    with zipfile.ZipFile(buffer, 'w') as archive:
        archive.writestr('word/document.xml', '<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>')
    with pytest.raises(word.WordError):
        word.convert(buffer.getvalue(), 'x', word.TASK)


@pytest.mark.skipif(not shutil.which('typst'), reason='needs Typst')
def test_typst_accepts_the_result(tmp_path):
    table = '<w:tbl><w:tr><w:tc>' + para('1') + '</w:tc><w:tc>' + para('2') + '</w:tc></w:tr></w:tbl>'
    result = convert(para('Aufgabe 1') + para('a) #x') + table + para('Aufgabe 2') + para('$ \\ "')
                     + f'<w:p>{image("rId8")}</w:p>', topic='Analysis')
    (tmp_path / 'x.typ').write_text(result.source, encoding='utf-8')
    subprocess.run(['typst', 'compile', 'x.typ'], cwd=tmp_path, check=True)


def test_own_header():
    source = word.convert(docx(para('x')), 'B', word.TASK, header='#set page(margin: 1cm)\n').source
    assert source.splitlines()[1] == '#set page(margin: 1cm)'
    assert '11pt' not in source


def test_layout_of_the_document():
    section = ('<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>'
               '<w:pgMar w:top="1417" w:bottom="1134" w:left="567" w:right="567"/><w:cols w:num="2"/></w:sectPr>')
    big = '<w:p><w:r><w:rPr><w:sz w:val="25"/></w:rPr><w:t>Viel mehr Text als sonst</w:t></w:r></w:p>'
    lines = word.convert(docx(para('kurz') + big + section), 'B', word.TASK, original=True).source.splitlines()
    assert lines[4] == ('#set page(width: 29.7cm, height: 21cm, '
                        'margin: (top: 2.5cm, bottom: 2cm, left: 1cm, right: 1cm), columns: 2)')
    assert lines[5] == '#set text(size: 12.5pt)'


def test_font_size_of_the_styles():
    styles = (f'<w:styles {NS}><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault>'
              '</w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="N"/>'
              '<w:style w:type="paragraph" w:styleId="A"><w:rPr><w:sz w:val="28"/></w:rPr></w:style>'
              '<w:style w:type="paragraph" w:styleId="B"><w:basedOn w:val="A"/></w:style></w:styles>')

    def size(body):
        root = word.ElementTree.fromstring(f'<w:document {NS}><w:body>{body}</w:body></w:document>')
        return word._font_size(root, word.ElementTree.fromstring(styles))  # pylint: disable=protected-access

    assert size(para('x')) == '#set text(size: 11pt)'
    assert size(para('x', 'B')) == '#set text(size: 14pt)'
    assert size('') == '#set text(size: 11pt)'


# ── HTTP ──


def _send(client, data=None, **fields):
    content = docx(para('a) Eins') + f'<w:p>{image()}</w:p>') if data is None else data
    return client.post(URL, files={'file': ('x.docx', content)}, data={'name': 'Neu', **fields})


def test_upload(login, acl_bucket):  # pylint: disable=unused-argument
    files = dependencies.get_file_service()
    files.upload('proj', 'bilder/Neu-1.png', b'other')
    client = login(EDITOR)
    resp = _send(client, topic='Ana')
    assert resp.status_code == 201
    assert resp.json() == {'path': 'Neu-A.typ', 'images': 1, 'parts': 1, 'notes': {}}
    source = files.read('proj', 'Neu-A.typ')['content']
    assert '"/bilder/Neu-1-2.png"' in source
    assert 'Analysis' in source
    assert files.resolve('proj', 'bilder/Neu-1.png').read_bytes() == b'other'
    assert _send(client).status_code == 409


@pytest.mark.parametrize('fields', [
    {'name': '../x'}, {'name': '.git/x'}, {'name': 'a/'}, {'kind': 'x'}, {'topic': 'unknown'}])
def test_bad_fields(login, acl_bucket, fields):  # pylint: disable=unused-argument
    assert _send(login(EDITOR), **fields).status_code == 400


def test_broken_document(login, acl_bucket):  # pylint: disable=unused-argument
    assert _send(login(EDITOR), b'x').status_code == 422


def test_viewer_may_not_upload(login, acl_bucket):  # pylint: disable=unused-argument
    assert _send(login(VIEWER)).status_code == 403


def test_header_of_the_settings(login, acl_bucket):  # pylint: disable=unused-argument
    chosen = settings.DEFAULTS.model_copy(update={'word': settings.Word(header='#set text(size: 9pt)')})
    settings._store(chosen)  # pylint: disable=protected-access
    client = login(EDITOR)
    assert client.get('/api/settings').json()['word'] == {'header': '#set text(size: 9pt)', 'original': False}
    assert _send(client, original='true').status_code == 201
    source = dependencies.get_file_service().read('proj', 'Neu-A.typ')['content']
    assert source.splitlines()[1:3] == ['#set text(size: 9pt)', '#set text(size: 10pt)']
