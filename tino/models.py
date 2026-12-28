'''Pydantic models for API request/response schemas.'''

from datetime import datetime
from typing import Annotated

from pydantic import AwareDatetime, BaseModel, Field, field_validator

# ── Auth ──


def current_role(role):
    '''The former role ``committer`` is an ``editor`` today.'''
    return 'editor' if role == 'committer' else role


class User(BaseModel):
    '''Authenticated user with group memberships.'''
    username: str
    email: str
    groups: list[str]
    api_key_access: dict[str, str] | None = None
    '''Per-bucket role map for API key authenticated requests (``None`` for OIDC users).'''


# ── Buckets ──


class AccessEntry(BaseModel):
    '''Maps a Keycloak group to a role within a bucket.'''
    group: str
    role: str  # reader | viewer | editor

    @field_validator('role', mode='before')
    @classmethod
    def _current(cls, value):
        return current_role(value)


Slug = Annotated[str, Field(pattern=r'^[a-z0-9]+(?:-[a-z0-9]+)*$', min_length=1, max_length=50)]


class BucketCreate(BaseModel):
    '''Request body for creating a new bucket.'''
    slug: Slug
    name: str = Field('', max_length=50)
    description: str = ''
    access: list[AccessEntry] = []
    mcp_instructions: str = ''


class BucketOrder(BaseModel):
    '''All buckets in the order of the list.'''
    slugs: list[str] = Field(max_length=1000)


class BucketUpdate(BaseModel):
    '''Request body for updating bucket metadata. Omitted fields are unchanged.'''
    name: str | None = Field(None, max_length=50)
    description: str | None = None
    access: list[AccessEntry] | None = None
    mcp_instructions: str | None = None


class BucketInfo(BaseModel):
    '''Bucket metadata returned by the API.'''
    slug: str
    name: str = ''
    description: str
    access: list[AccessEntry]
    mcp_instructions: str = ''


# ── Files ──


class FileCreate(BaseModel):
    '''Request body for creating a new file in a bucket.'''
    path: str
    content: str = ''


class FileSave(BaseModel):
    '''Request body for saving file content.

    The web editor sets *live*: what it saves comes from the shared document,
    which may already have newer changes by others.
    '''
    content: str
    live: bool = False


class FileTransfer(BaseModel):
    '''Request body for moving a file or directory into another bucket.'''
    path: str
    target_bucket: Slug
    target_path: str


class FileEntry(BaseModel):
    '''Single entry in a file listing.'''
    path: str
    type: str  # file | directory
    ranks: list[int | None] | None = None
    '''Place of each part of the path in its folder, if somebody chose one.'''
    release: datetime | None = None
    '''Readers may see the file from then on; only if that is still to come.'''
    solution_release: datetime | None = None
    '''The same for the solution of a task, even if there is no such file yet.'''


class FileRelease(BaseModel):
    '''From when on readers may see a file; at once without a time.'''
    path: str = Field(min_length=1, max_length=500)
    time: AwareDatetime | None = None


class FileTopic(BaseModel):
    '''Short name of the topic of a file; empty for none.'''
    path: str = Field(min_length=1, max_length=500)
    topic: str = Field('', max_length=40)


class PdfPart(BaseModel):
    '''A part of a PDF file, up to where the next one begins.'''
    first: int = Field(ge=1)
    name: str = Field(min_length=1, max_length=150)
    topic: str = Field('', max_length=40)


class PdfSplit(BaseModel):
    '''Cut a PDF file into parts, in the same folder.'''
    path: str = Field(min_length=1, max_length=500)
    parts: list[PdfPart] = Field(min_length=2, max_length=200)
    keep: bool = False
    '''Without it the file goes to the trash.'''


class FileOrder(BaseModel):
    '''Names in a folder in the order of the list.'''
    folder: str = Field('', max_length=1000)
    names: list[Annotated[str, Field(min_length=1, max_length=300)]] = Field(max_length=5000)


class FileEdit(BaseModel):
    '''A single exact-string replacement, as used by the MCP ``edit_file`` tool.'''
    old_string: str = Field(
        description='Exact text to replace, including whitespace and indentation.',
    )
    new_string: str = Field(description='Replacement text.')
    replace_all: bool = Field(
        False, description='Replace every occurrence instead of requiring a unique match.',
    )


# ── Search ──


class SearchSnippet(BaseModel):
    '''A single content line that matched a search query.'''
    line: int
    text: str


class SearchResult(BaseModel):
    '''A file whose name and/or content matched a search query.'''
    bucket: str
    path: str
    name_match: bool = False
    snippets: list[SearchSnippet] = []


# ── Git ──


class CommitRequest(BaseModel):
    '''Request body for committing selected files.'''
    files: list[str]
    message: str


class CommitInfo(BaseModel):
    '''Metadata for a single git commit.'''
    sha: str
    message: str
    author: str
    timestamp: str
    deleted: bool = False


class FileStatus(BaseModel):
    '''Git status of a single file in the working tree.'''
    path: str
    status: str  # modified | untracked | deleted


class DiffEntry(BaseModel):
    '''Unified diff output for a single file.'''
    path: str
    diff: str


class RestoreRequest(BaseModel):
    '''Request body for restoring files from a specific commit.'''
    ref: str
    paths: list[str]


# ── Templates ──


class TemplateInit(BaseModel):
    '''Request body for initializing a bucket from a Typst template.'''
    name: str
    namespace: str = 'preview'
    version: str
    target_dir: str = ''


# ── API Keys ──


class ApiKeyInfo(BaseModel):
    '''API key metadata returned by the API (no raw token or hash).'''
    id: str
    label: str
    created: str
    access: dict[str, str]


class ApiKeyCreate(BaseModel):
    '''Request body for creating or updating an API key.'''
    label: str
    access: dict[str, str] = {}


class ApiKeyCreated(BaseModel):
    '''Response when an API key is first created — includes the raw token (shown once only).'''
    token: str
    id: str
    label: str
    created: str
    access: dict[str, str]


# ── Fonts ──


class FontEntry(BaseModel):
    '''Metadata for an installed font file.'''
    filename: str
    size: int
