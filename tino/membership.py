'''Groups that administrators make in MATHINO, and the people who logged in so far.

The login service (OIDC) tells which groups somebody has. Administrators can add
groups of their own with members and with other groups in them. Both kinds count
for the access to buckets. Rights of administrators only come from the login
service: a group made here can never give them.
'''

import json
import logging
import os
import tempfile
from datetime import UTC, datetime
from threading import RLock

from . import config
from .models import User

logger = logging.getLogger(__name__)

_lock = RLock()
_cache = {}


def _load(name: str):
    '''Contents of a file; only read again after it changed.'''
    path = config.TINO_DATA_DIR / name
    try:
        stamp = path.stat().st_mtime_ns
        if _cache.get(path, (None,))[0] != stamp:
            _cache[path] = (stamp, json.loads(path.read_text(encoding='utf-8')))
        return _cache[path][1]
    except FileNotFoundError:
        return {}
    except ValueError:
        logger.exception('Ignoring broken file %s', path)
        return {}


def _store(name: str, data: dict) -> None:
    '''Write to a temporary file first, so that a crash never leaves half a file.'''
    path = config.TINO_DATA_DIR / name
    handle, temporary = tempfile.mkstemp(dir=path.parent, suffix='.tmp')
    with os.fdopen(handle, 'w', encoding='utf-8') as file:
        json.dump(data, file, ensure_ascii=False, indent=2)
    os.replace(temporary, path)
    _cache.pop(path, None)


# ── Groups ──


def own_groups() -> dict:
    '''Groups made in MATHINO: ``{name: {'members': […], 'includes': […]}}``.'''
    return _load('groups.json')


def all_groups(username: str, groups: list[str]) -> list[str]:
    '''The given groups and all own ones that follow from them and the name.'''
    result = dict.fromkeys(groups)
    remaining = {name: group for name, group in own_groups().items()
                 if name not in config.TINO_ADMIN_GROUPS and name not in result}
    found = True
    while found:
        found = [name for name, group in remaining.items()
                 if username in group['members'] or any(item in result for item in group['includes'])]
        for name in found:
            result[name] = None
            del remaining[name]
    return list(result)


def with_groups(user: User) -> User:
    '''The user with the own groups added to those of the login service.'''
    return user.model_copy(update={'groups': all_groups(user.username, user.groups)})


def save_group(name: str, members: list[str], includes: list[str], old: str | None) -> None:
    '''Make or change a group; ``old`` is its name before, if it is not new.'''
    with _lock:
        groups = {}
        for key, group in own_groups().items():
            groups[name if key == old else key] = {
                'members': group['members'],
                'includes': [name if item == old else item for item in group['includes']],
            }
        groups[name] = {'members': members, 'includes': includes}
        _store('groups.json', groups)
        if old not in (None, name) and old in classes():
            look = class_looks()[old]
            set_class(old, False)
            set_class(name, True, {'colour': look['colour']})


def delete_group(name: str) -> None:
    '''Delete a group, also from the groups that contain it.'''
    with _lock:
        _store('groups.json', {
            key: {**group, 'includes': [item for item in group['includes'] if item != name]}
            for key, group in own_groups().items() if key != name
        })
        if name in classes():
            set_class(name, False)


# ── Classes ──

CLASS_COLOURS = ('#9a7bff', '#12a5b0', '#e85fae', '#c07c50', '#7d8fa9', '#c266e0')
'''Far from red, yellow and green, which the traffic lights need, and from the usual blue.'''


def classes() -> list[str]:
    '''Groups that administrators can pick beside the list of buckets, one at a time.'''
    return _load('classes.json').get('groups', [])


def class_looks() -> dict[str, dict]:
    '''Colour and short name of each class: as chosen, else a free colour and a part of the name.'''
    chosen = _load('classes.json').get('looks', {})
    used = {look.get('colour') for look in chosen.values()}
    looks = {}
    for name in classes():
        look = chosen.get(name, {})
        colour = look.get('colour') or next(
            (item for item in CLASS_COLOURS if item not in used), CLASS_COLOURS[len(looks) % len(CLASS_COLOURS)])
        used.add(colour)
        looks[name] = {'colour': colour, 'short': look.get('short') or _short_name(name)}
    return looks


def _short_name(name: str) -> str:
    '''``7c`` for ``Physik 7c``, else the first letters.'''
    words = name.split()
    return next((word for word in words if any(char.isdigit() for char in word)), words[0])[:4]


def groups_of_class(name: str) -> list[str]:
    '''The class, the groups in it, and all groups its members therefore belong to.'''
    found = [name]
    own = own_groups()
    for group in found:
        found.extend(item for item in own.get(group, {}).get('includes', []) if item not in found)
    return all_groups('', found)


def own_classes(user: User) -> dict[str, dict]:
    '''Colour and short name of the classes somebody is in.'''
    return {name: look for name, look in class_looks().items() if name in user.groups}


def set_class(name: str, is_class: bool, look: dict | None = None) -> None:
    '''Mark a group as a class or take the mark away; ``look`` is its colour and short name.'''
    with _lock:
        looks = class_looks()
        groups = [item for item in classes() if item != name] + ([name] if is_class else [])
        if look:
            looks[name] = {**looks.get(name, {}), **{key: value for key, value in look.items() if value}}
        _store('classes.json', {
            'groups': sorted(groups, key=str.casefold),
            'looks': {key: value for key, value in looks.items() if key in groups},
        })
        if is_class:
            # A colour that was free now stays, whatever classes come later.
            _store('classes.json', {**_load('classes.json'), 'looks': class_looks()})


# ── People ──


def people() -> dict:
    '''Who logged in: ``{username: {'name': …, 'groups': […], 'last_login': …}}``.'''
    return _load('people.json')


def remember_login(username: str, name: str, groups: list[str]) -> None:
    '''Note who logged in with which groups, for the list of the administrators.'''
    with _lock:
        today = datetime.now(UTC).date().isoformat()
        _store('people.json', {
            **people(), username: {'name': name, 'groups': groups, 'last_login': today},
        })


def forget_person(username: str) -> None:
    '''Take somebody off the list; the next login adds them again.'''
    with _lock:
        _store('people.json', {key: item for key, item in people().items() if key != username})
