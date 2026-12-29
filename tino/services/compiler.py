'''Typst compiler service. Shells out to the system `typst` binary to produce SVG or PDF output.'''

import json
import logging
import os
import re
import subprocess
import tempfile
from pathlib import Path

from pypdf import PdfReader, PdfWriter, Transformation
from pypdf.errors import PyPdfError
from pypdf.generic import ArrayObject, FloatObject, NameObject

logger = logging.getLogger(__name__)

_COMPILE_TIMEOUT = 30

#: So many pages of a PDF file are shown, with this resolution.
MAX_PDF_PAGES = 200
_PDF_PPI = 180

# Typst error/warning header and its `  ┌─ file:line:col` location line.
_SEVERITY_RE = re.compile(r'^(error|warning): ?(.*)$')
_HELP_RE     = re.compile(r'^help:')
_LOCATION_RE = re.compile(r'^\s*┌─\s+(.*):(\d+):(\d+)\s*$')


class CompileError(RuntimeError):
    '''Failed Typst compilation holding its diagnostics and raw stderr.'''

    def __init__(self, stderr: str, diagnostics: list[dict]):
        super().__init__(stderr or 'Compilation failed')
        self.diagnostics = diagnostics


def parse_diagnostics(stderr: str) -> list[dict]:
    '''Pull the individual errors out of Typst's stderr.

    File, line and column are None when Typst gives no position.
    '''
    diagnostics: list[dict] = []
    current: dict | None = None

    for raw_line in stderr.splitlines():
        severity = _SEVERITY_RE.match(raw_line)
        if severity:
            current = {
                'severity': severity.group(1),
                'message': severity.group(2).strip(),
                'file': None, 'line': None, 'column': None,
            }
            diagnostics.append(current)
            continue

        # Skip help blocks, but let them close the current error.
        if _HELP_RE.match(raw_line):
            current = None
            continue

        location = _LOCATION_RE.match(raw_line)
        if location and current and current['file'] is None:
            current['file']   = location.group(1)
            current['line']   = int(location.group(2))
            current['column'] = int(location.group(3))

    return diagnostics


def _enlarge_pages(path: Path, crop: float) -> None:
    '''Enlarge the content of all pages of a PDF until the margins are cut.

    The pages keep their size, so that they can be printed as they are. The
    content grows until the area left after cutting the strips fits the page.
    '''
    writer = PdfWriter(clone_from=path)
    for page in writer.pages:
        box = page.mediabox
        width, height = float(box.width), float(box.height)
        strip = min(width, height) * crop
        scale = min(width / (width - 2 * strip), height / (height - 2 * strip))
        shift_x = (1 - scale) * (float(box.left) + width / 2)
        shift_y = (1 - scale) * (float(box.bottom) + height / 2)
        page.add_transformation(Transformation((scale, 0, 0, scale, shift_x, shift_y)))

        # Links are not part of the content and have to follow it.
        for item in page.get('/Annots') or []:
            link = item.get_object()
            for key in ('/Rect', '/QuadPoints'):
                if key in link:
                    link[NameObject(key)] = ArrayObject(
                        FloatObject(float(value) * scale + (shift_y if index % 2 else shift_x))
                        for index, value in enumerate(link[key])
                    )
    writer.write(path)


class CompilerService:
    '''Compiles .typ files to SVG or PDF by invoking the Typst CLI.'''

    def __init__(self, data_dir: Path, package_dir: Path | None = None,
                 font_dir: Path | None = None):
        self.data_dir = data_dir
        self.package_dir = package_dir
        self.font_dir = font_dir

    @staticmethod
    def version() -> str:
        '''Return the installed Typst CLI version string.'''
        result = subprocess.run(
            ['typst', '--version'],
            capture_output=True, text=True, check=True,
        )

        return result.stdout.strip()

    def compile_svg(self, slug: str, path: str) -> list[str]:
        '''Compile a Typst file and return a list of SVG strings (one per page).

        Raises FileNotFoundError if the source file doesn't exist,
        or RuntimeError if compilation fails (with the stderr message).
        '''
        return self.compile_svg_and_files(slug, path)[0]

    def compile_svg_and_files(self, slug: str, path: str) -> tuple[list[str], list[Path]]:
        '''Like :meth:`compile_svg`, also with all files Typst has read for it.

        The list is empty if Typst does not tell.
        '''
        bucket_dir, source = self._resolve_source(slug, path)
        logger.debug('Compiling SVG for %s/%s', slug, path)

        return self._render_svgs(source, bucket_dir)

    def compile_pdf(self, slug: str, path: str, crop: float = 0) -> Path:
        '''Compile a Typst file and return the path to the resulting PDF.

        ``crop`` is the strip to cut from every side, as a fraction of the shorter
        side of a page, like in the preview. The pages keep their size, the
        content is enlarged instead.

        Writes to a temporary file; the caller is responsible for deleting it
        (typically via a BackgroundTask on the FileResponse).
        Raises FileNotFoundError if the source file doesn't exist,
        or RuntimeError if compilation fails (with the stderr message).
        '''
        bucket_dir, source = self._resolve_source(slug, path)
        logger.info('Compiling PDF for %s/%s', slug, path)

        with tempfile.NamedTemporaryFile(suffix='.pdf', delete=False) as tmp:
            output = Path(tmp.name)

        try:
            self._run(source, output, bucket_dir)
            if crop:
                _enlarge_pages(output, crop)
        except Exception:
            output.unlink(missing_ok=True)
            raise

        return output

    def pdf_pages(self, slug: str, path: str) -> list[tuple[float, float]]:
        '''Width and height of the pages of a PDF file in the bucket, in points.

        Raises FileNotFoundError or RuntimeError, like compiling.
        '''
        _bucket_dir, source = self._resolve_source(slug, path)
        try:
            sizes = []
            for page in PdfReader(source).pages[:MAX_PDF_PAGES]:
                box = page.cropbox
                size = (round(float(box.width), 1), round(float(box.height), 1))
                sizes.append(size[::-1] if page.rotation % 180 else size)
            return sizes
        # Broken files make pypdf fail in many ways.
        except (PyPdfError, ArithmeticError, AttributeError, KeyError, NotImplementedError,
                RecursionError, TypeError, ValueError) as err:
            logger.warning('Unreadable PDF %s/%s: %s', slug, path, err)
            raise RuntimeError('This PDF file cannot be shown') from err

    def pdf_page(self, slug: str, path: str, number: int) -> bytes:
        '''One page of a PDF file in the bucket as a PNG image.'''
        bucket_dir, source = self._resolve_source(slug, path)
        name = json.dumps('/' + source.relative_to(bucket_dir).as_posix(), ensure_ascii=False)
        markup = f'#set page(width: auto, height: auto, margin: 0pt)\n#image({name}, page: {number:d})'
        result = subprocess.run(
            ['typst', 'compile', '--format', 'png', '--ppi', str(_PDF_PPI),
             '--root', str(bucket_dir), '-', '-'],
            input=markup.encode(), cwd=str(bucket_dir),
            capture_output=True, timeout=_COMPILE_TIMEOUT, check=False,
        )
        if result.returncode:
            logger.warning('Page %d of %s/%s failed: %s', number, slug, path,
                           result.stderr.decode('utf-8', 'replace')[:500])
            raise RuntimeError('This PDF file cannot be shown')
        return result.stdout

    # ── Internal ──

    def _render_svgs(self, source, bucket_dir):
        '''Compile a source file to SVG: one string per page, and the files it needs.'''
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / 'page-{n}.svg'
            needs = Path(tmp) / 'needs.json'
            self._run(source, output, bucket_dir, fmt='svg', needs=needs)

            pages = [
                svg_file.read_text(encoding='utf-8')
                for svg_file in sorted(Path(tmp).glob('page-*.svg'))
            ]
            try:
                files = json.loads(needs.read_text(encoding='utf-8'))['inputs']
            except (OSError, KeyError, ValueError):
                files = []
            return pages, [bucket_dir / file for file in files]

    def _resolve_source(self, slug, path):
        '''Validate that the source file exists and is inside the bucket.'''
        bucket_dir = (self.data_dir / slug).resolve()
        source     = (bucket_dir / path).resolve()

        if not source.is_relative_to(bucket_dir):
            raise FileNotFoundError(f'{path} is outside the bucket')

        if not source.is_file():
            raise FileNotFoundError(f'{path} not found in bucket {slug}')

        return bucket_dir, source

    def _run(self, source, output, root, fmt=None, needs=None):  # pylint: disable=too-many-arguments,too-many-positional-arguments
        '''Build the typst compile command, run it, and raise on failure.'''
        result = subprocess.run(
            self._build_cmd(source, output, root, fmt, needs),
            cwd=str(root),
            capture_output=True, text=True,
            timeout=_COMPILE_TIMEOUT, check=False,
        )

        if result.returncode != 0:
            stderr = self._strip_paths(result.stderr.strip(), root)
            logger.warning('Compilation failed for %s: %s', source, stderr)
            raise CompileError(stderr, parse_diagnostics(stderr))

    def _strip_paths(self, text, root):
        '''Strip absolute paths so only bucket-relative ones reach the client.'''
        # Normalize Windows paths (extended-length prefix & separators). Only on
        # Windows, as backslashes are legitimate in messages elsewhere (e.g. a
        # quoted Typst escape sequence).
        if os.name == 'nt':
            text = text.replace('\\\\?\\', '')
            text = text.replace('\\', '/')
        for base in (root, self.data_dir):
            base_posix = base.as_posix()
            text = text.replace(f'{base_posix}/', '').replace(base_posix, '')

        return text

    def _build_cmd(self, source, output, root, fmt=None, needs=None):  # pylint: disable=too-many-arguments,too-many-positional-arguments
        '''Assemble the typst compile argument list.'''
        cmd = ['typst', 'compile']

        if fmt:
            cmd.extend(['--format', fmt])

        if needs:
            cmd.extend(['--deps', str(needs)])

        if self.package_dir:
            cmd.extend(['--package-path', str(self.package_dir)])

        if self.font_dir and self.font_dir.is_dir():
            cmd.extend(['--font-path', str(self.font_dir)])

        cmd.extend(['--root', str(root), str(source), str(output)])

        return cmd
