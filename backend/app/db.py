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

-- Permission requests: a shared user asks the owner to raise their level.
-- At most one pending request per (notebook, user, requested level); resolved
-- rows are kept as history and do not block a fresh request later.
CREATE TABLE IF NOT EXISTS analysis_notebook_permission_requests (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    notebook_id  INTEGER NOT NULL,
    user_id      INTEGER NOT NULL,
    permission   TEXT NOT NULL CHECK (permission IN ('edit', 'copy')),
    message      TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at   TEXT NOT NULL,
    resolved_at  TEXT,
    resolved_by  INTEGER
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


def init_db() -> None:
    with connect() as conn:
        conn.executescript(SCHEMA)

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

        # favorites index depends on columns introduced by the schema/migrations.
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_data_dictionary_favorites_table "
            "ON data_dictionary_favorites(table_id, user_id)"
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
