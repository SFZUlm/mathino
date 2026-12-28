'''Cuts a PDF file into several ones, between its pages.'''

from io import BytesIO
from pathlib import Path

from pypdf import PdfReader, PdfWriter
from pypdf.errors import PyPdfError


def split(source: Path, starts: list[int]) -> list[bytes]:
    '''One file for each of the pages where a part begins, counted from 1.

    Raises ValueError if there are no such pages or the file can't be read.
    '''
    try:
        reader = PdfReader(source)
        count = len(reader.pages)
        if starts[0] != 1 or starts != sorted(set(starts)) or starts[-1] > count:
            raise ValueError('There are no such pages')
        parts = []
        for first, end in zip(starts, [*starts[1:], count + 1], strict=True):
            writer = PdfWriter()
            writer.append(reader, pages=(first - 1, end - 1), import_outline=False)
            data = BytesIO()
            writer.write(data)
            parts.append(data.getvalue())
        return parts
    # Broken files make pypdf fail in many ways.
    except (PyPdfError, ArithmeticError, AttributeError, KeyError, NotImplementedError,
            RecursionError, TypeError) as err:
        raise ValueError('This PDF file cannot be split') from err
