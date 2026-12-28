'''Tests for paths in Typst files that are moved to another folder.'''

SOURCE = '''// 2015: IQB
#import "vorlage.typ": *
#import "@preview/cetz:0.4.2"
#image("bilder/a.svg", width: 5cm) "bilder/fehlt.svg" "Text."
#image("/bilder/a.svg") #let b(n) = image("bilder/" + n)
#link("a.pdf")[PDF] #link("https://x.de/a.svg")
'''
MOVED = SOURCE.replace('"vorlage.typ"', '"/vorlage.typ"').replace(
    'image("bilder/a.svg"', 'image("/bilder/a.svg"').replace('"bilder/" +', '"/bilder/" +')


def _fill(files, bucket):
    files.write(bucket, 'x-A.typ', SOURCE)
    files.write(bucket, 'vorlage.typ', '')
    files.write(bucket, 'bilder/a.svg', '<svg/>')
    files.write(bucket, 'a.pdf', '')


def _read(files, bucket, path):
    return files.read(bucket, path)['content']


def test_moved_file_finds_its_images(files, bucket):
    _fill(files, bucket)
    assert files.rename(bucket, 'x-A.typ', 'y-A.typ')
    assert _read(files, bucket, 'y-A.typ') == SOURCE
    assert files.rename(bucket, 'y-A.typ', 'IQB/2015/y-A.typ')
    assert _read(files, bucket, 'IQB/2015/y-A.typ') == MOVED


def test_moved_folder(files, bucket):
    files.write(bucket, 'k/x.typ', '#image("eigen.svg") #image("../bilder/a.svg")')
    files.write(bucket, 'k/eigen.svg', '')
    files.write(bucket, 'bilder/a.svg', '')
    files.rename_dir(bucket, 'k', 'neu/tief/k')
    assert _read(files, bucket, 'neu/tief/k/x.typ') == '#image("eigen.svg") #image("/bilder/a.svg")'


def test_files_moved_before_are_corrected_once(files, bucket, tmp_path):
    _fill(files, bucket)
    files.write(bucket, 'IQB/2015/x-A.typ', SOURCE.replace('\n', '\r\n'))
    done = tmp_path / '.done'
    files.correct_paths(done)
    assert (tmp_path / bucket / 'IQB/2015/x-A.typ').read_bytes().decode() == MOVED.replace('\n', '\r\n')
    assert _read(files, bucket, 'x-A.typ') == SOURCE
    files.write(bucket, 'IQB/2015/x-A.typ', SOURCE)
    files.correct_paths(done)
    assert _read(files, bucket, 'IQB/2015/x-A.typ') == SOURCE
