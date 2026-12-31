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


class AvatarUpdate(BaseModel):
    avatar: str = Field(default="", max_length=2_000_000)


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
    description: str = Field(default="", max_length=500)
    parent_id: int = 0


class AnalysisDirUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    parent_id: int = 0
    sort_order: Optional[int] = None
    # None keeps the stored description (rename / move must not wipe it).
    description: Optional[str] = Field(default=None, max_length=500)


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
    """A user asks the owner for read / edit / copy access to a notebook."""

    permission: Literal["read", "edit", "copy"]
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


class PythonCompleteRequest(BaseModel):
    notebook_id: int
    kernel: str = ""
    code: str
    cursor: int = 0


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


class DictionaryCategoryReorder(BaseModel):
    ids: list[int] = Field(default_factory=list, max_length=200)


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


# --------------------------------------------------------------------------- #
# Feature store (SQL-defined features + warehouse label-table write-back)
# --------------------------------------------------------------------------- #
class FeatureCategoryInput(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    sort_order: int = Field(default=0, ge=0)


class FeatureCategoryUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    sort_order: int = Field(default=0, ge=0)


class FeatureSubcategoryInput(BaseModel):
    category: str = Field(default="", max_length=64)
    name: str = Field(min_length=1, max_length=64)
    sort_order: int = Field(default=0, ge=0)


class FeatureSubcategoryUpdate(BaseModel):
    category: str = Field(default="", max_length=64)
    name: str = Field(min_length=1, max_length=64)
    sort_order: int = Field(default=0, ge=0)


class FeatureVariableInput(BaseModel):
    """One variable produced by a feature group's shared SQL."""
    id: Optional[int] = None
    name: str = Field(min_length=1, max_length=128)
    value_column: str = Field(default="", max_length=128)
    data_type: str = Field(default="STRING", max_length=32)
    category: str = Field(default="", max_length=64)
    subcategory: str = Field(default="", max_length=64)
    description: str = Field(default="", max_length=1000)
    is_active: bool = True


class FeatureGroupInput(BaseModel):
    """A group whose SQL yields multiple feature variables (columns)."""
    name: str = Field(min_length=1, max_length=128)
    description: str = Field(default="", max_length=1000)
    category: str = Field(default="", max_length=64)
    data_source_id: int = Field(default=0, ge=0)
    sql_text: str = Field(default="", max_length=100_000)
    dimensions: list[str] = Field(default_factory=lambda: ["cust_no"])
    target_table: str = Field(default="", max_length=255)
    batch_date: str = Field(default="", max_length=64)
    variables: list[FeatureVariableInput] = Field(default_factory=list)
    is_active: bool = True
    schedule_enabled: bool = False
    schedule_type: str = Field(default="daily", max_length=16)
    schedule_time: str = Field(default="02:00", max_length=5)
    schedule_weekday: int = Field(default=1, ge=1, le=7)
    schedule_interval_minutes: int = Field(default=60, ge=1, le=10080)


class FeatureGroupPreviewRequest(BaseModel):
    """Validate a group's SQL against all variable value columns + dimensions."""
    data_source_id: int
    sql: str
    dimensions: list[str] = Field(default_factory=lambda: ["cust_no"])
    value_columns: list[str] = Field(default_factory=list)


class FeatureGroupBuildRequest(BaseModel):
    batch_date: str = Field(default="", max_length=64)
    batch_date_end: str = Field(default="", max_length=64)  # optional range end (inclusive)
    variable_ids: list[int] = Field(default_factory=list)
    trigger: str = Field(default="manual", max_length=16)  # manual | backfill


class FeatureGroupPermissionInput(BaseModel):
    user_id: int
    permission: str = Field(max_length=16)  # view | run | edit


class FeatureGroupPermissionsInput(BaseModel):
    items: list[FeatureGroupPermissionInput] = Field(default_factory=list)


class FeatureGroupScheduleRequest(BaseModel):
    enabled: Optional[bool] = None
    schedule_type: Optional[str] = Field(default=None, max_length=16)
    schedule_time: Optional[str] = Field(default=None, max_length=5)
    schedule_weekday: Optional[int] = Field(default=None, ge=1, le=7)
    schedule_interval_minutes: Optional[int] = Field(default=None, ge=1, le=10080)


class FeatureInput(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    category: str = Field(default="", max_length=64)
    subcategory: str = Field(default="", max_length=64)
    data_source_id: int = Field(default=0, ge=0)
    value_column: str = Field(default="", max_length=128)
    data_type: str = Field(default="STRING", max_length=32)
    sql_text: str = Field(default="", max_length=100_000)
    target_table: str = Field(default="", max_length=255)
    batch_date: str = Field(default="", max_length=64)
    description: str = Field(default="", max_length=1000)
    is_active: bool = True
    dimensions: list[str] = Field(default_factory=lambda: ["cust_no"])
    schedule_enabled: bool = False
    schedule_type: str = Field(default="daily", max_length=16)
    schedule_time: str = Field(default="02:00", max_length=5)
    schedule_weekday: int = Field(default=1, ge=1, le=7)
    schedule_interval_minutes: int = Field(default=60, ge=1, le=10080)


class FeaturePatch(BaseModel):
    """Inline edit of one visible list column."""
    category: Optional[str] = Field(default=None, max_length=64)
    subcategory: Optional[str] = Field(default=None, max_length=64)
    description: Optional[str] = Field(default=None, max_length=1000)
    is_active: Optional[bool] = None
    batch_date: Optional[str] = Field(default=None, max_length=64)
    schedule_enabled: Optional[bool] = None
    schedule_type: Optional[str] = Field(default=None, max_length=16)
    schedule_time: Optional[str] = Field(default=None, max_length=5)
    schedule_weekday: Optional[int] = Field(default=None, ge=1, le=7)
    schedule_interval_minutes: Optional[int] = Field(default=None, ge=1, le=10080)


class FeaturePreviewRequest(BaseModel):
    data_source_id: int
    sql: str
    value_column: str = Field(default="", max_length=128)
    dimensions: list[str] = Field(default_factory=lambda: ["cust_no"])


class FeatureBuildRequest(BaseModel):
    batch_date: str = Field(default="", max_length=64)


class FeatureBatchBuildRequest(BaseModel):
    ids: list[int] = Field(default_factory=list)
    batch_date: str = Field(default="", max_length=64)


class FeatureScheduleRequest(BaseModel):
    """Enable/disable or update a feature's schedule without editing SQL."""
    enabled: Optional[bool] = None
    schedule_type: Optional[str] = Field(default=None, max_length=16)
    schedule_time: Optional[str] = Field(default=None, max_length=5)
    schedule_weekday: Optional[int] = Field(default=None, ge=1, le=7)
    schedule_interval_minutes: Optional[int] = Field(default=None, ge=1, le=10080)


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


class DatasetColumn(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    type: str = Field(default="STRING", max_length=64)
    comment: str = Field(default="", max_length=256)


class DatasetCreate(BaseModel):
    """Create a dataset from any of the three supported sources."""

    name: str = Field(min_length=1, max_length=128)
    description: str = Field(default="", max_length=500)
    source_type: str = Field(default="table", max_length=16)  # upload | table | feature
    data_source_id: int = 0
    database_name: str = Field(default="", max_length=128)
    table_name: str = Field(default="", max_length=128)
    columns: list[DatasetColumn] = Field(default_factory=list)
    row_count: int = 0
    sql_text: str = Field(default="", max_length=20000)
    feature_ids: list[int] = Field(default_factory=list)
    batch_date: str = Field(default="", max_length=64)
    batch_date_end: str = Field(default="", max_length=64)  # feature: inclusive range end
    grain: str = Field(default="user", max_length=16)  # feature: user | loan
    file_name: str = Field(default="", max_length=256)
    rows: list[list[str]] = Field(default_factory=list)  # upload: parsed data rows
    execute: bool = True  # whether to actually run the generated DDL against the warehouse


class DatasetUploadParseRequest(BaseModel):
    """Parse a CSV/TSV text payload or a base64-encoded Excel workbook."""

    file_name: str = Field(default="", max_length=256)
    content: str = Field(default="", max_length=8_000_000)
    excel_base64: str = Field(default="", max_length=12_000_000)
    delimiter: str = Field(default="", max_length=4)
    max_rows: int = 5000


class DatasetFeatureBuildRequest(BaseModel):
    """Generate the wide-table DDL for a set of selected features."""

    data_source_id: int = 0
    database_name: str = Field(default="", max_length=128)
    table_name: str = Field(min_length=1, max_length=128)
    feature_ids: list[int] = Field(default_factory=list)
    batch_date: str = Field(default="", max_length=64)
    batch_date_end: str = Field(default="", max_length=64)
    grain: str = Field(default="user", max_length=16)


class ShowPartitionsRequest(BaseModel):
    data_source_id: int
    database_name: str = Field(default="", max_length=128)
    table_name: str = Field(min_length=1, max_length=128)


class RefreshPartitionsRequest(BaseModel):
    data_source_id: int


# Replace the whole allow-list of databases eligible for the SQL-cell
# "添加到数据字典" shortcut (maintained in the data dictionary UI).
class DictionaryDatabaseConfigUpdate(BaseModel):
    databases: list[str] = Field(default_factory=list, max_length=200)


# Import a warehouse table straight into the dictionary (DESCRIBE + SHOW
# PARTITIONS executed server-side); used by the SQL cell context menu.
class DictionaryTableImport(BaseModel):
    data_source_id: int
    database_name: str = Field(min_length=1, max_length=128)
    table_name: str = Field(min_length=1, max_length=128)
    category: str = Field(default="", max_length=255)
