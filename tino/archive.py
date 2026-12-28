'''Several buckets and the settings in one ZIP archive, e.g. at the end of a school year.

Each bucket is a ZIP archive of its own in it, which can be imported again. The
settings are JSON files. Left out are secrets (login, API keys) and everything
about people: members of groups, their traffic lights, wishes and feedback.
'''

import json
import logging
import os
import re
import tempfile
import zipfile
from datetime import date
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from . import config, membership, packages, settings, tags
from .dependencies import get_bucket_service, get_file_service, require_global_admin

logger = logging.getLogger(__name__)

router = APIRouter(prefix='/api/archive', tags=['archive'])

_ABOUT = '''Archiv aus MATHINO vom {day}

Buckets/
  Für jeden Bucket eine ZIP-Datei mit allen Aufgaben, Bildern und PDFs.
  Zurückholen: in MATHINO auf den Namen des Buckets oben klicken und die
  ZIP-Datei wieder importieren.

Einstellungen/
  einstellungen.json   Aufgabentypen, Tags, Farben, Teile, Word-Vorgaben
  buckets.json         Name, Freigaben, Reihenfolge, Sperren, Typen der PDFs
                       und Tags der Lehrkraft für jeden Bucket
  klassen.json         Klassen und Gruppen, ohne die Namen der Mitglieder
  pakete.json          Arbeitspakete
  Schriften/           hochgeladene Schriften
  Diese Dateien sind zum Nachsehen. MATHINO liest sie nicht von selbst ein.

Nicht enthalten sind Passwörter und Schlüssel, die Namen von Schülern, ihre
Ampeln, Wünsche und Rückmeldungen.
'''


def _bucket(bucket, files) -> dict:
    '''What belongs to a bucket but is not in its files.'''
    slug = bucket.slug
    return {
        **bucket.model_dump(),
        'order': [entry.path for entry in files.list_ordered(slug) if entry.ranks],
        'locked_until': {path: time.isoformat() for path, time in files.releases.times(slug).items()},
        'pdf_types': files.pdf_topics.all(slug),
        'tags': {path: entry['tags'] for path, entry in tags.shared(slug).items() if entry.get('tags')},
    }


def _groups() -> dict:
    '''Classes and own groups, but not who is in them.'''
    return {
        'classes': membership.class_looks(),
        'groups': {name: {'includes': group['includes']} for name, group in membership.own_groups().items()},
    }


def _packages() -> list[dict]:
    keys = packages.Package.model_fields
    return [{key: value for key, value in package.items() if key in keys} for package in packages.all_packages()]


def _name(bucket, used: set[str]) -> str:
    '''Name of the archive of a bucket; two buckets may be called the same.'''
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]', '-', bucket.name or bucket.slug).strip(' .') or bucket.slug
    if name.casefold() in used:
        name = f'{name} ({bucket.slug})'
    used.add(name.casefold())
    return name


def build(chosen, files) -> Path:
    '''Write the archive to a temporary file and return its path.'''
    handle, name = tempfile.mkstemp(suffix='.zip')
    os.close(handle)
    used = set()
    try:
        with zipfile.ZipFile(name, 'w', zipfile.ZIP_DEFLATED) as archive:
            archive.writestr('LIESMICH.txt', _ABOUT.format(day=date.today().strftime('%d.%m.%Y')).replace('\n', '\r\n'))
            for bucket in chosen:
                part = files.zip(bucket.slug)
                try:
                    archive.write(part, f'Buckets/{_name(bucket, used)}.zip', zipfile.ZIP_STORED)
                finally:
                    part.unlink(missing_ok=True)
            for title, data in (
                ('einstellungen', settings.load().model_dump()),
                ('buckets', [_bucket(bucket, files) for bucket in chosen]),
                ('klassen', _groups()),
                ('pakete', _packages()),
            ):
                archive.writestr(f'Einstellungen/{title}.json', json.dumps(data, ensure_ascii=False, indent=2))
            if config.TINO_FONT_DIR.is_dir():
                for font in sorted(config.TINO_FONT_DIR.iterdir()):
                    if font.is_file() and not font.name.startswith('.'):
                        archive.write(font, f'Einstellungen/Schriften/{font.name}')
    except BaseException:
        Path(name).unlink(missing_ok=True)
        raise
    return Path(name)


@router.get('')
def download(bucket: list[str] = Query(min_length=1, max_length=500), user=Depends(require_global_admin),
             buckets=Depends(get_bucket_service), files=Depends(get_file_service)):
    '''Some buckets and the settings as one ZIP archive.'''
    chosen = [buckets.get(slug) for slug in dict.fromkeys(bucket)]
    if None in chosen:
        raise HTTPException(404, 'Bucket not found')
    logger.info('Archive of %d buckets (user: %s)', len(chosen), user.username)
    path = build(chosen, files)
    return FileResponse(path, filename=f'MATHINO Archiv {date.today().isoformat()}.zip', media_type='application/zip',
                        background=BackgroundTask(path.unlink, missing_ok=True))
