"""Request / response schemas."""

from typing import Any, Literal, Optional

from pydantic import BaseModel, Field


class LoginRequest(BaseModel):
    username: str
    password: str


class UserCreate(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)
    department: str = ""
    role_id: int
    is_active: bool = True


class UserUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    department: str = ""
    role_id: int
    is_active: bool = True
    password: Optional[str] = Field(default=None, max_length=128)


class PermissionOverrides(BaseModel):
    # key -> grant | deny. Only deltas from the role baseline are stored.
    overrides: dict[str, Literal["grant", "deny"]] = Field(default_factory=dict)
    reset: bool = False


class RoleCreate(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    code: str = Field(min_length=1, max_length=64)
    description: str = ""
    permission_keys: list[str] = Field(default_factory=list)


class RoleUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    description: str = ""
    permission_keys: list[str] = Field(default_factory=list)


class DataSourceEntry(BaseModel):
    key: str = Field(min_length=1, max_length=64)
    value: str = Field(default="", max_length=500)


class DataSourceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    type: Literal["doris", "hive", "impala", "mysql", "redis"]
    host: str = Field(min_length=1, max_length=255)
    port: int = Field(ge=1, le=65535)
    username: str = Field(default="", max_length=128)
    password: str = Field(default="", max_length=500)
    extra: list[DataSourceEntry] = Field(default_factory=list)
    description: str = Field(default="", max_length=500)
    is_active: bool = True


class DataSourceUpdate(DataSourceCreate):
    # Omitted / null means "keep the stored password" when editing.
    password: Optional[str] = Field(default=None, max_length=500)


class DataSourceActiveUpdate(BaseModel):
    is_active: bool


class DataSourceShareUpdate(BaseModel):
    user_ids: list[int] = Field(default_factory=list)


# --------------------------------------------------------------------------- #
# Analysis workspace (folders / notebooks / versions / execution)
# --------------------------------------------------------------------------- #
class AnalysisDirCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    parent_id: int = 0


class AnalysisDirUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    parent_id: int = 0
    sort_order: Optional[int] = None


class AnalysisNotebookCreate(BaseModel):
    dir_id: int = 0
    name: str = Field(min_length=1, max_length=100)


class AnalysisNotebookSave(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    kernel: str = ""
    cells: list[dict[str, Any]] = Field(default_factory=list)
    width_mode: str = "default"
    default_data_source_id: int = 0
    font_size: int = 13


class AnalysisNotebookMove(BaseModel):
    dir_id: int = 0
    sort_order: Optional[int] = None


class AnalysisVersionCreate(BaseModel):
    label: str = ""


# Notebook sharing: four cumulative levels (read < edit < copy < delete).
class NotebookShareItem(BaseModel):
    user_id: int
    permission: Literal["read", "edit", "copy", "delete"]


class NotebookSharesUpdate(BaseModel):
    shares: list[NotebookShareItem] = Field(default_factory=list)


class PermissionRequestCreate(BaseModel):
    """A shared user asks the owner for a higher notebook permission level."""

    permission: Literal["edit", "copy"]
    message: str = Field(default="", max_length=500)


class NotebookCommentWrite(BaseModel):
    cell_id: str = Field(min_length=1, max_length=128)
    content: str = Field(min_length=1, max_length=2000)
    comment_id: Optional[str] = None  # set to edit an existing comment


class NotebookCommentDelete(BaseModel):
    cell_id: str = Field(min_length=1, max_length=128)
    comment_id: str = Field(min_length=1, max_length=128)


class PythonExecRequest(BaseModel):
    notebook_id: int
    kernel: str = ""
    code: str


class SqlExecRequest(BaseModel):
    data_source_id: int
    sql: str
    explain: bool = True
    max_retries: int = 3
    unlimited_rows: bool = False


class DictionaryFieldInput(BaseModel):
    field_name: str = Field(min_length=1, max_length=128)
    field_type: str = Field(default="", max_length=128)
    is_primary_key: bool = False
    is_nullable: bool = True
    # default_value is kept for backward compatibility with older payloads,
    # but the dictionary UI no longer exposes it.
    default_value: str = Field(default="", max_length=255)
    description: str = Field(default="", max_length=500)
    is_related: bool = False
    remark: str = Field(default="", max_length=500)


# Inline field editing from the detail table patches only the visible columns.
class DictionaryFieldPatch(BaseModel):
    field_name: Optional[str] = Field(default=None, min_length=1, max_length=128)
    field_type: Optional[str] = Field(default=None, max_length=128)
    description: Optional[str] = Field(default=None, max_length=500)
    remark: Optional[str] = Field(default=None, max_length=500)


class DictionaryPartitionInput(BaseModel):
    partition_name: str = Field(min_length=1, max_length=512)
    row_count: int | None = None


class DictionaryTableInput(BaseModel):
    database_name: str = Field(min_length=1, max_length=128)
    table_name: str = Field(min_length=1, max_length=128)
    category: str = Field(default="", max_length=255)
    table_owner: str = Field(default="", max_length=255)
    description: str = Field(default="", max_length=1000)
    is_partition: bool = False
    partition_count: int = Field(default=0, ge=0)
    latest_partition: str = Field(default="", max_length=512)
    earliest_partition: str = Field(default="", max_length=512)
    default_data_source_id: int = Field(default=0, ge=0)
    is_deprecated: bool = False
    fields: list[DictionaryFieldInput] = Field(default_factory=list)
    partitions: list[DictionaryPartitionInput] = Field(default_factory=list)


# Inline editing from the list table patches one visible column at a time.
class DictionaryTablePatch(BaseModel):
    category: Optional[str] = Field(default=None, max_length=255)
    description: Optional[str] = Field(default=None, max_length=1000)
    table_owner: Optional[str] = Field(default=None, max_length=255)
    is_deprecated: Optional[bool] = None


class DictionaryCategoryInput(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    sort_order: int = Field(default=0, ge=0)


class DictionaryCategoryUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    sort_order: int = Field(default=0, ge=0)


DICTIONARY_COMMENT_CATEGORIES = ("关联逻辑", "字段使用", "分区信息", "其他")


class DictionaryCommentInput(BaseModel):
    category: Literal["关联逻辑", "字段使用", "分区信息", "其他"] = "其他"
    content: str = Field(min_length=1, max_length=2000)


class DescribeTableRequest(BaseModel):
    data_source_id: int
    database_name: str = Field(default="", max_length=128)
    table_name: str = Field(min_length=1, max_length=128)


class ShowPartitionsRequest(BaseModel):
    data_source_id: int
    database_name: str = Field(default="", max_length=128)
    table_name: str = Field(min_length=1, max_length=128)


class RefreshPartitionsRequest(BaseModel):
    data_source_id: int
