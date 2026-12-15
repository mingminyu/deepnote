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

CREATE INDEX IF NOT EXISTS idx_users_created_at ON users(created_at);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_data_sources_updated_at ON data_sources(updated_at);
-- idx_data_sources_owner is created after migrations so old databases that
-- lack owner_id can be upgraded first.
CREATE INDEX IF NOT EXISTS idx_data_source_shares_user ON data_source_shares(user_id);
CREATE INDEX IF NOT EXISTS idx_data_source_shares_source ON data_source_shares(data_source_id);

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
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    UNIQUE (owner_id, parent_id, name)
);

CREATE TABLE IF NOT EXISTS analysis_notebooks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id    INTEGER NOT NULL,
    dir_id      INTEGER NOT NULL DEFAULT 0,
    name        TEXT NOT NULL,
    kernel      TEXT NOT NULL DEFAULT '',
    cells       TEXT NOT NULL DEFAULT '[]',
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    UNIQUE (owner_id, dir_id, name)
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

CREATE INDEX IF NOT EXISTS idx_analysis_dirs_owner ON analysis_dirs(owner_id);
CREATE INDEX IF NOT EXISTS idx_analysis_notebooks_owner ON analysis_notebooks(owner_id);
CREATE INDEX IF NOT EXISTS idx_analysis_versions_notebook ON analysis_versions(notebook_id);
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
