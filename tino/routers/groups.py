'''Groups and their members, only for administrators.'''

import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StringConstraints

from .. import config, membership, packages, settings
from ..auth import get_current_user, is_global_admin, resolve_role
from ..dependencies import get_bucket_service, require_global_admin
from ..models import User

logger = logging.getLogger(__name__)

router = APIRouter(prefix='/api/groups', tags=['groups'])

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class ClassLook(BaseModel):
    '''How a class is shown to administrators; what is empty is left as it is.'''
    colour: str = Field('', pattern=r'^(#[0-9a-f]{6})?$')
    short: Annotated[str, StringConstraints(strip_whitespace=True, max_length=4)] = ''


class Group(BaseModel):
    '''A group as it is entered.'''
    name: Name
    old_name: str | None = None
    members: list[Name] = Field([], max_length=2000)
    includes: list[Name] = Field([], max_length=200)
    is_class: bool | None = None
    '''Whether it can be picked beside the list of buckets; unchanged if omitted.'''
    look: ClassLook | None = None


class ClassMark(BaseModel):
    '''Whether a group is a class.'''
    name: Name
    is_class: bool
    look: ClassLook | None = None


def _overview(buckets) -> dict:
    '''All groups with their members, and everybody who logged in so far.'''
    own = membership.own_groups()
    people = {
        name: {**person, 'all_groups': membership.all_groups(name, person['groups'])}
        for name, person in membership.people().items()
    }
    for name in {name for group in own.values() for name in group['members']} - set(people):
        people[name] = {'name': '', 'groups': [], 'last_login': '',
                        'all_groups': membership.all_groups(name, [])}
    used = {}
    for bucket in buckets.list():
        for entry in bucket.access:
            used.setdefault(entry.group, []).append(
                {'bucket': bucket.name or bucket.slug, 'role': entry.role})
    names = {*own, *used, *config.TINO_ADMIN_GROUPS,
             *(group for person in people.values() for group in person['groups']),
             *(group for item in own.values() for group in item['includes'])}
    looks = membership.class_looks()
    return {
        'class_colours': membership.CLASS_COLOURS,
        'login_disabled': config.TINO_AUTH_DISABLED,
        'default_role': config.TINO_DEFAULT_ROLE,
        'admin_groups': sorted(config.TINO_ADMIN_GROUPS),
        'groups': [{
            'name': name,
            'is_own': name in own,
            'is_admin': name in config.TINO_ADMIN_GROUPS,
            'is_class': name in looks,
            'look': looks.get(name),
            'members': own.get(name, {}).get('members', []),
            'includes': own.get(name, {}).get('includes', []),
            'people': sorted(key for key, person in people.items() if name in person['all_groups']),
            'buckets': used.get(name, []),
        } for name in sorted(names, key=str.casefold)],
        'people': [{'username': key, **people[key]} for key in sorted(people, key=str.casefold)],
    }


@router.get('')
def read_groups(_user=Depends(require_global_admin), buckets=Depends(get_bucket_service)):
    '''All groups with their members, and everybody who logged in so far.'''
    return _overview(buckets)


@router.put('')
def save_group(body: Group, user=Depends(require_global_admin),
               buckets=Depends(get_bucket_service)):
    '''Make or change a group. With another name the buckets know it by that one, too.'''
    own = membership.own_groups()
    if body.old_name is not None and body.old_name not in own:
        raise HTTPException(404, 'Group not found')
    if body.name in config.TINO_ADMIN_GROUPS:
        raise HTTPException(409, 'Groups of administrators only come from the login service')
    if body.name != body.old_name and body.name in own:
        raise HTTPException(409, 'There is already a group with this name')
    includes = [item for item in dict.fromkeys(body.includes) if item not in (body.name, body.old_name)]
    membership.save_group(body.name, list(dict.fromkeys(body.members)), includes, body.old_name)
    if body.old_name not in (None, body.name):
        _rename_in_buckets(buckets, body.old_name, body.name, user)
        packages.rename_group(body.old_name, body.name)
        settings.rename_class(body.old_name, body.name)
    if body.is_class is not None:
        membership.set_class(body.name, body.is_class, body.look and body.look.model_dump())
        if not body.is_class:
            settings.rename_class(body.name, None)
    logger.info('Group saved: %s (user: %s)', body.name, user.username)
    return _overview(buckets)


def _rename_in_buckets(buckets, old: str, new: str, user) -> None:
    for bucket in buckets.list():
        if any(entry.group == old for entry in bucket.access):
            buckets.update(bucket.slug, access=[
                entry.model_copy(update={'group': new}) if entry.group == old else entry
                for entry in bucket.access
            ], user=user)


@router.get('/classes')
def read_classes(user=Depends(get_current_user), buckets=Depends(get_bucket_service)):
    '''The classes, each with all groups its members belong to and the buckets they may open.

    Everybody but administrators only gets the classes they are in, and only if there
    are several to choose from. Buckets that belong to none of them are in each one, so
    that nothing is missing.
    '''
    if not is_global_admin(user):
        return _own_classes(user, buckets)
    result = []
    for name, look in membership.class_looks().items():
        member = User(username='', email='', groups=membership.groups_of_class(name))
        result.append({'name': name, **look, 'groups': member.groups, 'buckets': [
            bucket.slug for bucket in buckets.list()
            if resolve_role(member, bucket.access, bucket.slug) is not None
        ]})
    return result


def _own_classes(user: User, buckets) -> list[dict]:
    mine = membership.own_classes(user)
    if len(mine) < 2:
        return []
    visible = {bucket.slug: bucket.access for bucket in buckets.list()
               if resolve_role(user, bucket.access, bucket.slug) is not None}
    opened = {name: {
        slug for slug, access in visible.items()
        if resolve_role(User(username='', email='', groups=membership.groups_of_class(name)), access, slug) is not None
    } for name in mine}
    others = set(visible).difference(*opened.values())
    return [{'name': name, **mine[name], 'buckets': [slug for slug in visible if slug in opened[name] | others]}
            for name in mine]


@router.put('/class')
def mark_class(body: ClassMark, user=Depends(require_global_admin),
               buckets=Depends(get_bucket_service)):
    '''Mark a group as a class, also one of the login service.'''
    if body.name in config.TINO_ADMIN_GROUPS:
        raise HTTPException(409, 'Administrators are no class')
    membership.set_class(body.name, body.is_class, body.look and body.look.model_dump())
    if not body.is_class:
        settings.rename_class(body.name, None)
    logger.info('Class %s: %s (user: %s)', body.name, body.is_class, user.username)
    return _overview(buckets)


@router.delete('')
def delete_group(name: str, user=Depends(require_global_admin),
                 buckets=Depends(get_bucket_service)):
    '''Delete a group made in MATHINO. Buckets keep its name, so none gets open to all.'''
    if name not in membership.own_groups():
        raise HTTPException(404, 'Group not found')
    membership.delete_group(name)
    settings.rename_class(name, None)
    logger.info('Group deleted: %s (user: %s)', name, user.username)
    return _overview(buckets)


@router.delete('/people')
def forget_person(username: str, user=Depends(require_global_admin),
                  buckets=Depends(get_bucket_service)):
    '''Take somebody off the list of those who logged in.'''
    membership.forget_person(username)
    logger.info('Person removed from the list (user: %s)', user.username)
    return _overview(buckets)
