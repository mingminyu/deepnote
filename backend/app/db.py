"""SQLite storage and schema bootstrap."""

import os
import sqlite3
from datetime import datetime
from pathlib import Path

from .auth import encrypt_password, hash_password
from .catalog import BUILTIN_PERMISSIONS

DB_PATH = Path(
    os.getenv("DEEPNOTE_DB_PATH", "./backend/data/deepnote.db")
).resolve()


def now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


def connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


SCHEMA = """
CREATE TABLE IF NOT EXISTS roles (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL UNIQUE,
    code        TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    is_builtin  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    password_enc  TEXT NOT NULL DEFAULT '',
    department    TEXT NOT NULL DEFAULT '',
    avatar        TEXT NOT NULL DEFAULT '',
    role_id       INTEGER NOT NULL REFERENCES roles(id),
    is_active     INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
    role_id       INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    permission_key TEXT NOT NULL,
    PRIMARY KEY (role_id, permission_key)
);

CREATE TABLE IF NOT EXISTS user_permissions (
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permission_key TEXT NOT NULL,
    mode          TEXT NOT NULL CHECK (mode IN ('grant', 'deny')),
    PRIMARY KEY (user_id, permission_key)
);

-- Database connections usable by batch jobs and Notebook SQL cells.
-- Each connection belongs to its creator; other users need an explicit share
-- record before they can see or use it. Names are unique per owner, not
-- globally, because every user has their own private connection namespace.
-- Passwords are Fernet-encrypted with the same vault as user passwords;
-- `extra` holds arbitrary key/value connection options as JSON.
CREATE TABLE IF NOT EXISTS data_sources (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    type          TEXT NOT NULL CHECK (type IN ('doris', 'hive', 'impala', 'mysql', 'redis')),
    host          TEXT NOT NULL,
    port          INTEGER NOT NULL,
    username      TEXT NOT NULL DEFAULT '',
    password_enc  TEXT NOT NULL DEFAULT '',
    extra         TEXT NOT NULL DEFAULT '{}',
    description   TEXT NOT NULL DEFAULT '',
    is_active     INTEGER NOT NULL DEFAULT 1,
    owner_id      INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    UNIQUE (owner_id, name)
);

-- Explicit grants: a shared user can use the connection in selectors but
-- cannot edit, delete, view its password or re-share it.
CREATE TABLE IF NOT EXISTS data_source_shares (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    data_source_id  INTEGER NOT NULL,
    user_id         INTEGER NOT NULL,
    created_at      TEXT NOT NULL,
    UNIQUE (data_source_id, user_id)
);

-- Manually maintained data dictionary: one row per table, with an ordered
-- list of fields saved as child rows. Entries are shared across all users who
-- can see the menu; editing is controlled by action:dataDictionary:* keys.
CREATE TABLE IF NOT EXISTS data_dictionary_tables (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    database_name  TEXT NOT NULL,
    table_name     TEXT NOT NULL,
    category       TEXT NOT NULL DEFAULT '',
    table_owner    TEXT NOT NULL DEFAULT '',
    description    TEXT NOT NULL DEFAULT '',
    is_partition   INTEGER NOT NULL DEFAULT 0,
    partition_count INTEGER NOT NULL DEFAULT 0,
    latest_partition TEXT NOT NULL DEFAULT '',
    earliest_partition TEXT NOT NULL DEFAULT '',
    default_data_source_id INTEGER NOT NULL DEFAULT 0,
    is_deprecated  INTEGER NOT NULL DEFAULT 0,
    owner_id       INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    UNIQUE (database_name, table_name)
);

-- Per-user favorites of dictionary tables (personal, not shared).
CREATE TABLE IF NOT EXISTS data_dictionary_favorites (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    table_id    INTEGER NOT NULL REFERENCES data_dictionary_tables(id) ON DELETE CASCADE,
    user_id     INTEGER NOT NULL,
    created_at  TEXT NOT NULL,
    UNIQUE (table_id, user_id)
);

-- Table-level comments, grouped into four fixed topics.
CREATE TABLE IF NOT EXISTS data_dictionary_comments (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    table_id    INTEGER NOT NULL REFERENCES data_dictionary_tables(id) ON DELETE CASCADE,
    user_id     INTEGER NOT NULL,
    category    TEXT NOT NULL DEFAULT '其他',
    content     TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

-- Per-partition row counts for a dictionary table, captured via SHOW PARTITIONS.
CREATE TABLE IF NOT EXISTS data_dictionary_partitions (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    table_id       INTEGER NOT NULL REFERENCES data_dictionary_tables(id) ON DELETE CASCADE,
    partition_name TEXT NOT NULL,
    row_count      INTEGER,
    sort_order     INTEGER NOT NULL DEFAULT 0,
    UNIQUE (table_id, partition_name)
);

CREATE TABLE IF NOT EXISTS data_dictionary_categories (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL UNIQUE,
    sort_order    INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL
);

-- Databases eligible for the SQL-cell "添加到数据字典" shortcut. Maintained in
-- the data dictionary UI; seeded once on first creation (see init_db).
CREATE TABLE IF NOT EXISTS data_dictionary_databases (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL UNIQUE,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

-- Feature store: one row per feature definition. `sql_text` returns cust_no,
-- dt and a value column; `value_column` picks which output column becomes
-- feature_value when the label table is written back to the warehouse.
-- Feature values are NOT stored locally -- the build writes them into the
-- long-format label table (cust_no, dt, feature_name, feature_value,
-- batchdate) in the warehouse, so the 数据集 module can pivot a wide table.
CREATE TABLE IF NOT EXISTS feature_definitions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT NOT NULL UNIQUE,
    category        TEXT NOT NULL DEFAULT '',
    subcategory     TEXT NOT NULL DEFAULT '',
    -- 所属特征组 id（>0）；旧库中的 0 会在 init_db() 迁移时逐条建组归拢。
    group_id        INTEGER NOT NULL DEFAULT 0,
    data_source_id  INTEGER NOT NULL DEFAULT 0,
    value_column    TEXT NOT NULL DEFAULT '',
    data_type       TEXT NOT NULL DEFAULT 'STRING',
    sql_text        TEXT NOT NULL DEFAULT '',
    target_table    TEXT NOT NULL DEFAULT '',
    batch_date      TEXT NOT NULL DEFAULT '',
    description     TEXT NOT NULL DEFAULT '',
    owner_id        INTEGER NOT NULL DEFAULT 0,
    is_active       INTEGER NOT NULL DEFAULT 1,
    -- Dimensions are the key columns of the label table, chosen via checkboxes.
    -- cust_no is always present; dt is optional. Stored as a comma list.
    dimensions      TEXT NOT NULL DEFAULT 'cust_no,dt',
    -- Scheduling: type daily|weekly|interval, time HH:MM, weekday 1-7,
    -- interval in minutes. next_run_at is an ISO string (lexicographically
    -- comparable) claimed by the scheduler before each run.
    schedule_enabled INTEGER NOT NULL DEFAULT 0,
    schedule_type   TEXT NOT NULL DEFAULT 'daily',
    schedule_time   TEXT NOT NULL DEFAULT '02:00',
    schedule_weekday INTEGER NOT NULL DEFAULT 1,
    schedule_interval_minutes INTEGER NOT NULL DEFAULT 60,
    next_run_at     TEXT,
    last_run_at     TEXT,
    last_build_at   TEXT,
    last_build_rows INTEGER NOT NULL DEFAULT 0,
    last_build_status TEXT NOT NULL DEFAULT '',
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

-- Feature groups: one SQL definition that yields several feature variables.
-- The group owns the shared SQL / data source / dimensions / target table /
-- batch date / schedule. Each variable is a row in feature_definitions with
-- group_id pointing here; the shared fields are mirrored onto those rows so
-- the existing per-feature build/preview/history logic keeps working.
CREATE TABLE IF NOT EXISTS feature_groups (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT NOT NULL UNIQUE,
    description     TEXT NOT NULL DEFAULT '',
    category        TEXT NOT NULL DEFAULT '',
    data_source_id  INTEGER NOT NULL DEFAULT 0,
    sql_text        TEXT NOT NULL DEFAULT '',
    dimensions      TEXT NOT NULL DEFAULT 'cust_no,dt',
    target_table    TEXT NOT NULL DEFAULT '',
    batch_date      TEXT NOT NULL DEFAULT '',
    schedule_enabled INTEGER NOT NULL DEFAULT 0,
    schedule_type   TEXT NOT NULL DEFAULT 'daily',
    schedule_time   TEXT NOT NULL DEFAULT '02:00',
    schedule_weekday INTEGER NOT NULL DEFAULT 1,
    schedule_interval_minutes INTEGER NOT NULL DEFAULT 60,
    next_run_at     TEXT,
    last_run_at     TEXT,
    last_build_at   TEXT,
    last_build_status TEXT NOT NULL DEFAULT '',
    owner_id        INTEGER NOT NULL DEFAULT 0,
    is_active       INTEGER NOT NULL DEFAULT 1,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

-- Per-user favorites of feature groups (personal, not shared).
CREATE TABLE IF NOT EXISTS feature_group_favorites (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id    INTEGER NOT NULL REFERENCES feature_groups(id) ON DELETE CASCADE,
    user_id     INTEGER NOT NULL,
    created_at  TEXT NOT NULL,
    UNIQUE (group_id, user_id)
);

-- Per-user authorization on a feature group: view / run / edit.
-- Owner always has full access regardless of rows here. A group with no rows
-- is treated as "inherit global role" for backward compatibility.
CREATE TABLE IF NOT EXISTS feature_group_permissions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id    INTEGER NOT NULL REFERENCES feature_groups(id) ON DELETE CASCADE,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permission  TEXT NOT NULL CHECK (permission IN ('view', 'run', 'edit')),
    created_at  TEXT NOT NULL,
    UNIQUE (group_id, user_id)
);

-- Feature categories: shared label list, referenced by name string.
CREATE TABLE IF NOT EXISTS feature_categories (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL UNIQUE,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
);

-- Feature subclasses: second-level taxonomy nested under a category. Each
-- subclass belongs to one category (by name); names are unique within a
-- category. Features reference both category and subcategory by name string.
CREATE TABLE IF NOT EXISTS feature_subcategories (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    category    TEXT NOT NULL DEFAULT '',
    name        TEXT NOT NULL,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    UNIQUE (category, name)
);

-- Append-only build log so a feature's recomputations stay traceable.
CREATE TABLE IF NOT EXISTS feature_builds (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    feature_id    INTEGER NOT NULL REFERENCES feature_definitions(id) ON DELETE CASCADE,
    feature_name  TEXT NOT NULL,
    batch_date    TEXT NOT NULL DEFAULT '',
    status        TEXT NOT NULL CHECK (status IN ('success', 'failed')),
    row_count     INTEGER NOT NULL DEFAULT 0,
    error         TEXT NOT NULL DEFAULT '',
    sql_text      TEXT NOT NULL DEFAULT '',
    elapsed_ms    INTEGER NOT NULL DEFAULT 0,
    built_by      INTEGER NOT NULL DEFAULT 0,
    build_trigger TEXT NOT NULL DEFAULT 'manual',
    created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS data_dictionary_fields (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    table_id      INTEGER NOT NULL REFERENCES data_dictionary_tables(id) ON DELETE CASCADE,
    field_name    TEXT NOT NULL,
    field_type    TEXT NOT NULL DEFAULT '',
    is_primary_key INTEGER NOT NULL DEFAULT 0,
    is_nullable   INTEGER NOT NULL DEFAULT 1,
    default_value TEXT NOT NULL DEFAULT '',
    description   TEXT NOT NULL DEFAULT '',
    is_related    INTEGER NOT NULL DEFAULT 0,
    remark        TEXT NOT NULL DEFAULT '',
    sort_order    INTEGER NOT NULL DEFAULT 0,
    UNIQUE (table_id, field_name)
);

CREATE INDEX IF NOT EXISTS idx_users_created_at ON users(created_at);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_data_sources_updated_at ON data_sources(updated_at);
-- idx_data_sources_owner is created after migrations so old databases that
-- lack owner_id can be upgraded first.
CREATE INDEX IF NOT EXISTS idx_data_source_shares_user ON data_source_shares(user_id);
CREATE INDEX IF NOT EXISTS idx_data_source_shares_source ON data_source_shares(data_source_id);
CREATE INDEX IF NOT EXISTS idx_data_dictionary_tables_updated ON data_dictionary_tables(updated_at);
CREATE INDEX IF NOT EXISTS idx_data_dictionary_fields_table ON data_dictionary_fields(table_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_data_dictionary_partitions_table ON data_dictionary_partitions(table_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_data_dictionary_comments_table ON data_dictionary_comments(table_id, created_at);
CREATE INDEX IF NOT EXISTS idx_feature_definitions_category ON feature_definitions(category);
CREATE INDEX IF NOT EXISTS idx_feature_builds_feature ON feature_builds(feature_id, created_at);
-- subclass index is created after migrations so old databases can be upgraded first.
-- schedule index is created after migrations so old databases can be upgraded first.
-- favorites index is created after migrations so old databases can be upgraded first.

-- Analysis workspace (Notebook-style). Directories are owned per user and may
-- be nested via parent_id (0 = root). A notebook keeps its cells (including
-- per-cell comments and last execution results) as a JSON array so one save
-- writes the whole document atomically. Version snapshots keep the full JSON
-- document so restore is a single-row copy.
CREATE TABLE IF NOT EXISTS analysis_dirs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id    INTEGER NOT NULL,
    parent_id   INTEGER NOT NULL DEFAULT 0,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    sort_order  INTEGER NOT NULL DEFAULT 0,
    archived    INTEGER NOT NULL DEFAULT 0,
    pinned      INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    deleted_at  TEXT
);

CREATE TABLE IF NOT EXISTS analysis_notebooks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id    INTEGER NOT NULL,
    dir_id      INTEGER NOT NULL DEFAULT 0,
    name        TEXT NOT NULL,
    kernel      TEXT NOT NULL DEFAULT '',
    cells       TEXT NOT NULL DEFAULT '[]',
    sort_order  INTEGER NOT NULL DEFAULT 0,
    width_mode  TEXT NOT NULL DEFAULT 'default',
    default_data_source_id INTEGER NOT NULL DEFAULT 0,
    font_size   INTEGER NOT NULL DEFAULT 13,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    deleted_at  TEXT
);

CREATE TABLE IF NOT EXISTS analysis_versions (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    notebook_id   INTEGER NOT NULL,
    version       INTEGER NOT NULL,
    label         TEXT NOT NULL DEFAULT '',
    snapshot      TEXT NOT NULL,
    is_auto       INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL,
    UNIQUE (notebook_id, version)
);

-- Per-notebook sharing. The owner always has the highest level; every other
-- user needs an explicit grant. Levels are cumulative: read < edit < copy < delete.
CREATE TABLE IF NOT EXISTS analysis_notebook_shares (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    notebook_id  INTEGER NOT NULL,
    user_id      INTEGER NOT NULL,
    permission   TEXT NOT NULL CHECK (permission IN ('read', 'edit', 'copy', 'delete')),
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    UNIQUE (notebook_id, user_id)
);

-- Permission requests: a user asks the owner for read / edit / copy access.
-- At most one pending request per (notebook, user, requested level); resolved
-- rows are kept as history and do not block a fresh request later.
CREATE TABLE IF NOT EXISTS analysis_notebook_permission_requests (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    notebook_id  INTEGER NOT NULL,
    user_id      INTEGER NOT NULL,
    permission   TEXT NOT NULL CHECK (permission IN ('read', 'edit', 'copy')),
    message      TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at   TEXT NOT NULL,
    resolved_at  TEXT,
    resolved_by  INTEGER
);

-- Datasets: reusable analysis tables created in three ways —
--   upload : local CSV / Excel parsed and loaded into a new Impala/Hive table
--   table  : an existing Impala/Hive table registered by database + table name
--   feature: selected feature-store features materialised into a wide table
-- Columns are stored as JSON: [{"name": ..., "type": ..., "comment": ...}].
-- Name is unique per owner so private datasets do not collide across users.
CREATE TABLE IF NOT EXISTS datasets (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    name            TEXT NOT NULL,
    description     TEXT NOT NULL DEFAULT '',
    source_type     TEXT NOT NULL CHECK (source_type IN ('upload', 'table', 'feature')),
    data_source_id  INTEGER NOT NULL DEFAULT 0,
    database_name   TEXT NOT NULL DEFAULT '',
    table_name      TEXT NOT NULL DEFAULT '',
    columns_json    TEXT NOT NULL DEFAULT '[]',
    row_count       INTEGER NOT NULL DEFAULT 0,
    sql_text        TEXT NOT NULL DEFAULT '',
    feature_ids     TEXT NOT NULL DEFAULT '[]',
    batch_date      TEXT NOT NULL DEFAULT '',
    batch_date_end  TEXT NOT NULL DEFAULT '',
    file_name       TEXT NOT NULL DEFAULT '',
    status          TEXT NOT NULL DEFAULT 'success' CHECK (status IN ('success', 'failed')),
    error           TEXT NOT NULL DEFAULT '',
    is_favorite     INTEGER NOT NULL DEFAULT 0,
    owner_id        INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    UNIQUE (owner_id, name)
);
CREATE INDEX IF NOT EXISTS idx_datasets_owner ON datasets(owner_id);

-- Reusable model reference snippets saved from notebook cells. Content is a
-- snapshot (source + formatted output) so later cell edits or notebook
-- deletion never mutate what was shown to the model. summary / metadata_json
-- support keyword + model-index recall; embedding is a local ONNX vector.
CREATE TABLE IF NOT EXISTS model_references (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id           INTEGER NOT NULL,
    title              TEXT NOT NULL,
    category           TEXT NOT NULL DEFAULT '',
    language           TEXT NOT NULL DEFAULT 'python',
    content_mode       TEXT NOT NULL DEFAULT 'source_output'
                       CHECK (content_mode IN ('source', 'output', 'source_output')),
    source_text        TEXT NOT NULL DEFAULT '',
    output_text        TEXT NOT NULL DEFAULT '',
    summary            TEXT NOT NULL DEFAULT '',
    metadata_json      TEXT NOT NULL DEFAULT '{}',
    source_notebook_id INTEGER,
    source_cell_id     TEXT NOT NULL DEFAULT '',
    is_default         INTEGER NOT NULL DEFAULT 0,
    embedding_model    TEXT NOT NULL DEFAULT '',
    embedding          BLOB,
    created_at         TEXT NOT NULL,
    updated_at         TEXT NOT NULL,
    deleted_at         TEXT
);
CREATE INDEX IF NOT EXISTS idx_model_references_owner ON model_references(owner_id, deleted_at);

-- Per-user model provider configuration from "AI模型 → 模型管理". Persisted
-- server-side (previously browser localStorage only) so the config survives
-- cache clears and device changes; apiKey is Fernet-encrypted at rest.
CREATE TABLE IF NOT EXISTS ai_model_providers (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id     INTEGER NOT NULL,
    provider_key TEXT NOT NULL,
    kind         TEXT NOT NULL DEFAULT 'custom',
    name         TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'configured',
    vendor_key   TEXT NOT NULL DEFAULT '',
    provider_id  TEXT NOT NULL DEFAULT '',
    display_name TEXT NOT NULL DEFAULT '',
    protocol     TEXT NOT NULL DEFAULT 'openai-chat',
    api_base_url TEXT NOT NULL DEFAULT '',
    api_key_enc  TEXT NOT NULL DEFAULT '',
    models       TEXT NOT NULL DEFAULT '[]',
    sort_order   INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    UNIQUE (owner_id, provider_key)
);
CREATE INDEX IF NOT EXISTS idx_model_references_default ON model_references(owner_id, is_default, deleted_at);

-- trigram tokenizer handles Chinese substrings without an external segmenter.
CREATE VIRTUAL TABLE IF NOT EXISTS model_references_fts USING fts5(
    reference_id UNINDEXED,
    title,
    summary,
    source_text,
    output_text,
    metadata_text,
    tokenize='trigram'
);

CREATE INDEX IF NOT EXISTS idx_analysis_dirs_owner ON analysis_dirs(owner_id);
CREATE INDEX IF NOT EXISTS idx_analysis_notebooks_owner ON analysis_notebooks(owner_id);
CREATE INDEX IF NOT EXISTS idx_analysis_versions_notebook ON analysis_versions(notebook_id);
CREATE INDEX IF NOT EXISTS idx_analysis_shares_user ON analysis_notebook_shares(user_id);
CREATE INDEX IF NOT EXISTS idx_analysis_shares_notebook ON analysis_notebook_shares(notebook_id);
CREATE INDEX IF NOT EXISTS idx_analysis_requests_notebook ON analysis_notebook_permission_requests(notebook_id, status);
CREATE INDEX IF NOT EXISTS idx_analysis_requests_user ON analysis_notebook_permission_requests(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_analysis_requests_pending
    ON analysis_notebook_permission_requests(notebook_id, user_id, permission)
    WHERE status = 'pending';

-- Shared notebook template marketplace: snapshots of analysis notebooks that
-- any workspace member can use to create their own notebook.
CREATE TABLE IF NOT EXISTS notebook_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category    TEXT NOT NULL DEFAULT '通用',
    tags        TEXT NOT NULL DEFAULT '[]',
    owner_id    INTEGER NOT NULL,
    source_notebook_id INTEGER,
    source_notebook_name TEXT NOT NULL DEFAULT '',
    cells       TEXT NOT NULL DEFAULT '[]',
    cell_count  INTEGER NOT NULL DEFAULT 0,
    kernel      TEXT NOT NULL DEFAULT '',
    width_mode  TEXT NOT NULL DEFAULT 'default',
    default_data_source_id INTEGER NOT NULL DEFAULT 0,
    font_size   INTEGER NOT NULL DEFAULT 13,
    usage_count INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    deleted_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_notebook_templates_owner ON notebook_templates(owner_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_notebook_templates_category ON notebook_templates(category, deleted_at);

-- AI conversation persistence per notebook (one active session per notebook+user).
-- Only model identity is stored; API keys stay in the browser's model config.
CREATE TABLE IF NOT EXISTS ai_chat_sessions (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    notebook_id   INTEGER NOT NULL,
    user_id       INTEGER NOT NULL,
    goal          TEXT NOT NULL DEFAULT '',
    plan_mode     INTEGER NOT NULL DEFAULT 0,
    model_id      TEXT NOT NULL DEFAULT '',
    model_label   TEXT NOT NULL DEFAULT '',
    provider_kind TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    deleted_at    TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_chat_sessions_active
    ON ai_chat_sessions(notebook_id, user_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS ai_chat_messages (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id           INTEGER NOT NULL,
    client_id            TEXT NOT NULL,
    role                 TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content              TEXT NOT NULL DEFAULT '',
    images_json          TEXT NOT NULL DEFAULT '[]',
    model_id             TEXT NOT NULL DEFAULT '',
    model_label          TEXT NOT NULL DEFAULT '',
    used_references_json TEXT NOT NULL DEFAULT '[]',
    execution_status     TEXT NOT NULL DEFAULT '',
    feedback             TEXT NOT NULL DEFAULT ''
                         CHECK (feedback IN ('', 'adopted', 'rejected')),
    feedback_at          TEXT,
    created_at           TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_chat_messages_client
    ON ai_chat_messages(session_id, client_id);
CREATE INDEX IF NOT EXISTS idx_ai_chat_messages_session ON ai_chat_messages(session_id, id);

-- Appendable reuse feedback per assistant message and injected reference.
-- Drives adoption-weighted recall and stale-reference review prompts.
CREATE TABLE IF NOT EXISTS reference_feedback (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER NOT NULL,
    notebook_id   INTEGER NOT NULL,
    client_id     TEXT NOT NULL,
    reference_id  INTEGER NOT NULL,
    status        TEXT NOT NULL CHECK (status IN ('adopted', 'rejected')),
    source        TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'auto_exec')),
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_reference_feedback_target
    ON reference_feedback(user_id, client_id, reference_id);
CREATE INDEX IF NOT EXISTS idx_reference_feedback_ref ON reference_feedback(reference_id, status);
"""

# Sibling-name uniqueness applies to *live* rows only so items sitting in the
# trash release their names. Created in init_db AFTER the analysis tables have
# been migrated to the deleted_at shape — old tables lack the column, so these
# statements must not run inside SCHEMA.
ANALYSIS_TRASH_INDEXES = """
CREATE UNIQUE INDEX IF NOT EXISTS uq_analysis_dirs_sibling
    ON analysis_dirs(owner_id, parent_id, name) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_analysis_notebooks_sibling
    ON analysis_notebooks(owner_id, dir_id, name) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_analysis_dirs_deleted ON analysis_dirs(deleted_at);
CREATE INDEX IF NOT EXISTS idx_analysis_notebooks_deleted ON analysis_notebooks(deleted_at);
"""


def _table_sql(name: str) -> str:
    start = SCHEMA.index(f"CREATE TABLE IF NOT EXISTS {name}")
    end = SCHEMA.index(");", start) + 2
    return SCHEMA[start:end].replace("CREATE TABLE IF NOT EXISTS", "CREATE TABLE", 1)


# Seeded into data_dictionary_databases the first time the table is created
# only — clearing the list in the UI is never undone by a restart.
DICTIONARY_DEFAULT_DATABASES = ("haier_afterloan_dev", "haier_model", "haier_report")


def init_db() -> None:
    with connect() as conn:
        had_dictionary_databases = (
            conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' "
                "AND name = 'data_dictionary_databases'"
            ).fetchone()
            is not None
        )
        conn.executescript(SCHEMA)
        if not had_dictionary_databases:
            ts = now_iso()
            conn.executemany(
                "INSERT OR IGNORE INTO data_dictionary_databases "
                "(name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?)",
                [
                    (name, index, ts, ts)
                    for index, name in enumerate(DICTIONARY_DEFAULT_DATABASES)
                ],
            )

        # Existing databases created before account avatars need the column.
        user_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(users)").fetchall()
        }
        if "avatar" not in user_columns:
            conn.execute(
                "ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT ''"
            )

        # Menu regroup: 特征仓库 moved from 工作台 to 数据应用, so its permission
        # key changed from menu:workspace.features to menu:dataSources.features.
        # Preserve grants/denies already stored for built-in or custom roles.
        conn.execute(
            "INSERT OR IGNORE INTO role_permissions (role_id, permission_key) "
            "SELECT role_id, 'menu:dataSources.features' FROM role_permissions "
            "WHERE permission_key = 'menu:workspace.features'"
        )
        conn.execute(
            "INSERT OR IGNORE INTO user_permissions (user_id, permission_key, mode) "
            "SELECT user_id, 'menu:dataSources.features', mode FROM user_permissions "
            "WHERE permission_key = 'menu:workspace.features'"
        )
        conn.execute(
            "DELETE FROM role_permissions WHERE permission_key = 'menu:workspace.features'"
        )
        conn.execute(
            "DELETE FROM user_permissions WHERE permission_key = 'menu:workspace.features'"
        )

        # Additive migrations for databases created before the enable/disable
        # flag and the owner column existed.
        columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(data_sources)").fetchall()
        }
        if "is_active" not in columns:
            conn.execute(
                "ALTER TABLE data_sources "
                "ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1"
            )
        if "owner_id" not in columns:
            conn.execute(
                "ALTER TABLE data_sources "
                "ADD COLUMN owner_id INTEGER NOT NULL DEFAULT 0"
            )

        # SQLite cannot ALTER CHECK constraints or UNIQUE indexes, so rebuild
        # data_sources when its stored definition is still the old one. Passing
        # rows through keeps every existing connection intact; unowned rows are
        # assigned to the admin account after the seed data is created below.
        definition = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'data_sources'"
        ).fetchone()
        sql = (definition["sql"] if definition else "") or ""
        if "mysql" not in sql or "owner_id" not in sql or "UNIQUE (owner_id, name)" not in sql:
            conn.execute("ALTER TABLE data_sources RENAME TO data_sources_legacy")
            conn.execute(_table_sql("data_sources"))
            conn.execute(
                "INSERT INTO data_sources (id, name, type, host, port, username, "
                "password_enc, extra, description, is_active, owner_id, created_at, updated_at) "
                "SELECT id, name, type, host, port, username, password_enc, extra, "
                "description, is_active, owner_id, created_at, updated_at "
                "FROM data_sources_legacy"
            )
            conn.execute("DROP TABLE data_sources_legacy")
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_data_sources_updated_at "
                "ON data_sources(updated_at)"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_data_sources_owner ON data_sources(owner_id)"
            )

        # Analysis workspace: migrate to the trash-enabled schema (deleted_at
        # column + partial sibling-name unique index). Old tables carry a
        # table-level UNIQUE which would block reusing the name of an item
        # sitting in the trash, so they must be rebuilt with data intact.
        for table, legacy_unique in (
            ("analysis_dirs", "UNIQUE (owner_id, parent_id, name)"),
            ("analysis_notebooks", "UNIQUE (owner_id, dir_id, name)"),
        ):
            definition = conn.execute(
                "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
                (table,),
            ).fetchone()
            if definition is None:
                continue  # fresh database; SCHEMA already created the new shape
            sql = (definition["sql"] or "")
            if "deleted_at" in sql and legacy_unique not in sql:
                continue  # already on the trash-enabled definition
            conn.execute(f"ALTER TABLE {table} RENAME TO {table}_legacy")
            conn.execute(_table_sql(table))
            conn.execute(
                f"INSERT INTO {table} "
                f"(id, owner_id, {'parent_id' if table == 'analysis_dirs' else 'dir_id'}, "
                "name, sort_order, created_at, updated_at, deleted_at) "
                f"SELECT id, owner_id, "
                f"{'parent_id' if table == 'analysis_dirs' else 'dir_id'}, "
                "name, sort_order, created_at, updated_at, NULL "
                f"FROM {table}_legacy"
            )
            conn.execute(f"DROP TABLE {table}_legacy")

        # Safe now: both fresh and migrated analysis tables carry deleted_at.
        conn.executescript(ANALYSIS_TRASH_INDEXES)

        # Permission requests originally allowed only edit / copy; users with no
        # access at all also need to request read on a reference's source
        # notebook. SQLite cannot ALTER CHECK, so rebuild the table in place.
        req_def = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' "
            "AND name = 'analysis_notebook_permission_requests'"
        ).fetchone()
        if req_def is not None and "'read'" not in (req_def["sql"] or ""):
            conn.execute(
                "ALTER TABLE analysis_notebook_permission_requests "
                "RENAME TO analysis_notebook_permission_requests_legacy"
            )
            conn.execute(_table_sql("analysis_notebook_permission_requests"))
            conn.execute(
                "INSERT INTO analysis_notebook_permission_requests "
                "(id, notebook_id, user_id, permission, message, status, created_at, resolved_at, resolved_by) "
                "SELECT id, notebook_id, user_id, permission, message, status, created_at, resolved_at, resolved_by "
                "FROM analysis_notebook_permission_requests_legacy"
            )
            conn.execute("DROP TABLE analysis_notebook_permission_requests_legacy")
            conn.executescript(
                "CREATE INDEX IF NOT EXISTS idx_analysis_requests_notebook "
                "ON analysis_notebook_permission_requests(notebook_id, status);"
                "CREATE INDEX IF NOT EXISTS idx_analysis_requests_user "
                "ON analysis_notebook_permission_requests(user_id);"
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_analysis_requests_pending "
                "ON analysis_notebook_permission_requests(notebook_id, user_id, permission) "
                "WHERE status = 'pending';"
            )

        # Additive migrations for analysis tables created before archiving and
        # per-notebook display settings existed (simple ADD COLUMN — no rebuild
        # needed since none of these columns participate in constraints).
        dir_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(analysis_dirs)").fetchall()
        }
        if "archived" not in dir_columns:
            conn.execute(
                "ALTER TABLE analysis_dirs ADD COLUMN archived INTEGER NOT NULL DEFAULT 0"
            )
        if "pinned" not in dir_columns:
            conn.execute(
                "ALTER TABLE analysis_dirs ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0"
            )
        if "description" not in dir_columns:
            conn.execute(
                "ALTER TABLE analysis_dirs "
                "ADD COLUMN description TEXT NOT NULL DEFAULT ''"
            )

        # Impala SHOW PARTITIONS ends with a "Total" summary row; older parser
        # versions stored it as a fake partition. Purge leftovers (exact name —
        # real partition specs always contain "=").
        conn.execute(
            "DELETE FROM data_dictionary_partitions WHERE partition_name = 'Total'"
        )
        nb_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(analysis_notebooks)").fetchall()
        }
        if "width_mode" not in nb_columns:
            conn.execute(
                "ALTER TABLE analysis_notebooks "
                "ADD COLUMN width_mode TEXT NOT NULL DEFAULT 'default'"
            )
        if "default_data_source_id" not in nb_columns:
            conn.execute(
                "ALTER TABLE analysis_notebooks "
                "ADD COLUMN default_data_source_id INTEGER NOT NULL DEFAULT 0"
            )
        if "font_size" not in nb_columns:
            conn.execute(
                "ALTER TABLE analysis_notebooks "
                "ADD COLUMN font_size INTEGER NOT NULL DEFAULT 13"
            )

        # Additive migrations for data_dictionary_tables created before the
        # new fields (category, table_owner, is_partition, partitions) existed.
        dd_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(data_dictionary_tables)").fetchall()
        }
        for col in (
            ("category", "TEXT NOT NULL DEFAULT ''"),
            ("table_owner", "TEXT NOT NULL DEFAULT ''"),
            ("is_partition", "INTEGER NOT NULL DEFAULT 0"),
            ("partition_count", "INTEGER NOT NULL DEFAULT 0"),
            ("latest_partition", "TEXT NOT NULL DEFAULT ''"),
            ("earliest_partition", "TEXT NOT NULL DEFAULT ''"),
            ("default_data_source_id", "INTEGER NOT NULL DEFAULT 0"),
            ("is_deprecated", "INTEGER NOT NULL DEFAULT 0"),
        ):
            if col[0] not in dd_columns:
                conn.execute(f"ALTER TABLE data_dictionary_tables ADD COLUMN {col[0]} {col[1]}")

        # Additive migrations for data_dictionary_fields created before the
        # is_related / remark columns existed.
        field_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(data_dictionary_fields)").fetchall()
        }
        for col in (
            ("is_related", "INTEGER NOT NULL DEFAULT 0"),
            ("remark", "TEXT NOT NULL DEFAULT ''"),
        ):
            if col[0] not in field_columns:
                conn.execute(f"ALTER TABLE data_dictionary_fields ADD COLUMN {col[0]} {col[1]}")

        # Feature store dimensions + scheduling. Existing databases created
        # before these fields keep their definitions (default cust_no + dt,
        # scheduling off) and gain the new columns additively.
        feature_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(feature_definitions)").fetchall()
        }
        for col in (
            ("subcategory", "TEXT NOT NULL DEFAULT ''"),
            ("group_id", "INTEGER NOT NULL DEFAULT 0"),
            ("data_type", "TEXT NOT NULL DEFAULT 'STRING'"),
            ("dimensions", "TEXT NOT NULL DEFAULT 'cust_no,dt'"),
            ("schedule_enabled", "INTEGER NOT NULL DEFAULT 0"),
            ("schedule_type", "TEXT NOT NULL DEFAULT 'daily'"),
            ("schedule_time", "TEXT NOT NULL DEFAULT '02:00'"),
            ("schedule_weekday", "INTEGER NOT NULL DEFAULT 1"),
            ("schedule_interval_minutes", "INTEGER NOT NULL DEFAULT 60"),
            ("next_run_at", "TEXT"),
            ("last_run_at", "TEXT"),
        ):
            if col[0] not in feature_columns:
                conn.execute(f"ALTER TABLE feature_definitions ADD COLUMN {col[0]} {col[1]}")
        # Existing feature_groups predating category keep their data; add it
        # additively so old databases gain the column without a rebuild.
        group_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(feature_groups)").fetchall()
        }
        if "category" not in group_columns:
            conn.execute(
                "ALTER TABLE feature_groups ADD COLUMN category TEXT NOT NULL DEFAULT ''"
            )
        build_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(feature_builds)").fetchall()
        }
        if "build_trigger" not in build_columns:
            conn.execute(
                "ALTER TABLE feature_builds ADD COLUMN build_trigger TEXT NOT NULL DEFAULT 'manual'"
            )
        # Datasets created before the feature time-range upgrade only had a
        # single batch_date; keep them intact and add the optional end date.
        dataset_columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(datasets)").fetchall()
        }
        if "batch_date_end" not in dataset_columns:
            conn.execute(
                "ALTER TABLE datasets ADD COLUMN batch_date_end TEXT NOT NULL DEFAULT ''"
            )
        # 所有特征必须归属特征组：旧库中的独立特征（group_id = 0）逐条迁移为
        # 单变量特征组，保留 SQL / 维度 / 目标表 / 调度；构建历史按 feature_id
        # 关联，不受影响。迁移后不存在独立特征。
        orphan_features = conn.execute(
            "SELECT * FROM feature_definitions "
            "WHERE group_id = 0 OR group_id IS NULL ORDER BY id"
        ).fetchall()
        if orphan_features:
            migrated_at = now_iso()
            for feature in orphan_features:
                group_name = f"迁移组·{feature['name']}"
                base_name = group_name
                suffix = 2
                while conn.execute(
                    "SELECT 1 FROM feature_groups WHERE name = ?", (group_name,)
                ).fetchone():
                    group_name = f"{base_name}（{suffix}）"
                    suffix += 1
                cursor = conn.execute(
                    "INSERT INTO feature_groups "
                    "(name, description, category, data_source_id, sql_text, dimensions, "
                    " target_table, batch_date, schedule_enabled, schedule_type, schedule_time, "
                    " schedule_weekday, schedule_interval_minutes, next_run_at, last_run_at, "
                    " last_build_at, last_build_status, owner_id, is_active, created_at, updated_at) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (
                        group_name, feature["description"], feature["category"],
                        feature["data_source_id"], feature["sql_text"], feature["dimensions"],
                        feature["target_table"], feature["batch_date"],
                        feature["schedule_enabled"], feature["schedule_type"],
                        feature["schedule_time"], feature["schedule_weekday"],
                        feature["schedule_interval_minutes"], feature["next_run_at"],
                        feature["last_run_at"], feature["last_build_at"],
                        feature["last_build_status"], feature["owner_id"],
                        feature["is_active"], migrated_at, migrated_at,
                    ),
                )
                conn.execute(
                    "UPDATE feature_definitions SET group_id = ?, updated_at = ? WHERE id = ?",
                    (int(cursor.lastrowid), migrated_at, feature["id"]),
                )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_feature_definitions_schedule "
            "ON feature_definitions(schedule_enabled, next_run_at)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_feature_definitions_subcategory "
            "ON feature_definitions(category, subcategory)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_feature_definitions_group "
            "ON feature_definitions(group_id)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_feature_groups_schedule "
            "ON feature_groups(schedule_enabled, next_run_at)"
        )

        # favorites index depends on columns introduced by the schema/migrations.
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_data_dictionary_favorites_table "
            "ON data_dictionary_favorites(table_id, user_id)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_feature_group_favorites_group "
            "ON feature_group_favorites(group_id, user_id)"
        )

        # 旧版参考内容摘要把 source_text 前三行拼进了 summary，列表卡片会露出源码。
        # 仅精确剥离这段源码，保留标题与输出概览，并同步 FTS5 摘要列；
        # source_text 保持不变，召回与对话上下文不受影响。
        for row in conn.execute(
            "SELECT id, summary, source_text FROM model_references "
            "WHERE summary LIKE '%;%' OR summary LIKE '%；%'"
        ).fetchall():
            summary = row["summary"] or ""
            first_code = " ".join((row["source_text"] or "").strip().splitlines()[:3])[:180]
            if not first_code.strip():
                continue
            cleaned = summary
            for marker in ("；" + first_code, "；" + first_code.strip()):
                if marker in cleaned:
                    cleaned = cleaned.replace(marker, "", 1)
                    break
            if cleaned != summary:
                conn.execute(
                    "UPDATE model_references SET summary = ? WHERE id = ?",
                    (cleaned, row["id"]),
                )
                conn.execute(
                    "UPDATE model_references_fts SET summary = ? WHERE reference_id = ?",
                    (cleaned, row["id"]),
                )

        for code, name, description in (
            ("admin", "管理员", "拥有全部菜单与操作权限"),
            ("user", "普通用户", "默认角色，可管理自己的连接并授权他人使用"),
        ):
            row = conn.execute("SELECT id FROM roles WHERE code = ?", (code,)).fetchone()
            if row is None:
                conn.execute(
                    "INSERT INTO roles (name, code, description, is_builtin, created_at) "
                    "VALUES (?, ?, ?, 1, ?)",
                    (name, code, description, now_iso()),
                )

        if conn.execute("SELECT 1 FROM users LIMIT 1").fetchone() is None:
            admin_role_id = conn.execute(
                "SELECT id FROM roles WHERE code = 'admin'"
            ).fetchone()["id"]
            ts = now_iso()
            conn.execute(
                "INSERT INTO users (username, name, password_hash, password_enc, department, "
                "role_id, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)",
                (
                    "admin",
                    "系统管理员",
                    hash_password("admin"),
                    encrypt_password("admin"),
                    "系统管理",
                    admin_role_id,
                    ts,
                    ts,
                ),
            )

        for role_code, keys in BUILTIN_PERMISSIONS.items():
            role = conn.execute(
                "SELECT id FROM roles WHERE code = ?", (role_code,)
            ).fetchone()
            if role is None or not keys:
                continue
            # Only seed once; inserting the same primary key is a no-op.
            for key in keys:
                conn.execute(
                    "INSERT OR IGNORE INTO role_permissions (role_id, permission_key) "
                    "VALUES (?, ?)",
                    (role["id"], key),
                )

        # Connections created before ownership existed become admin-owned.
        admin_id = conn.execute(
            "SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id "
            "WHERE r.code = 'admin' ORDER BY u.id LIMIT 1"
        ).fetchone()
        if admin_id is not None:
            conn.execute(
                "UPDATE data_sources SET owner_id = ? WHERE owner_id = 0",
                (admin_id["id"],),
            )

        # Safe now that every data_sources table has the owner_id column.
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_data_sources_owner ON data_sources(owner_id)"
        )
