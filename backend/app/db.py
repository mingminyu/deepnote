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

-- Database connections shared by batch jobs and Notebook SQL cells.
-- Passwords are Fernet-encrypted with the same vault as user passwords;
-- `extra` holds arbitrary key/value connection options as JSON.
CREATE TABLE IF NOT EXISTS data_sources (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL UNIQUE,
    type          TEXT NOT NULL CHECK (type IN ('doris', 'hive', 'impala', 'mysql', 'redis')),
    host          TEXT NOT NULL,
    port          INTEGER NOT NULL,
    username      TEXT NOT NULL DEFAULT '',
    password_enc  TEXT NOT NULL DEFAULT '',
    extra         TEXT NOT NULL DEFAULT '{}',
    description   TEXT NOT NULL DEFAULT '',
    is_active     INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_created_at ON users(created_at);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_data_sources_updated_at ON data_sources(updated_at);
"""


def init_db() -> None:
    with connect() as conn:
        conn.executescript(SCHEMA)

        # Databases created before the enable/disable flag existed are upgraded
        # in place; existing connections stay enabled by default.
        columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(data_sources)").fetchall()
        }
        if "is_active" not in columns:
            conn.execute(
                "ALTER TABLE data_sources "
                "ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1"
            )

        # SQLite cannot ALTER a CHECK constraint, so rebuild the table when the
        # stored definition still limits connections to the original two types.
        # The DDL is taken from SCHEMA to keep a single source of truth.
        definition = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'data_sources'"
        ).fetchone()
        if definition and "mysql" not in (definition["sql"] or ""):
            start = SCHEMA.index("CREATE TABLE IF NOT EXISTS data_sources")
            end = SCHEMA.index(");", start) + 2
            create_sql = SCHEMA[start:end].replace(
                "CREATE TABLE IF NOT EXISTS", "CREATE TABLE", 1
            )
            conn.execute("ALTER TABLE data_sources RENAME TO data_sources_legacy")
            conn.execute(create_sql)
            conn.execute(
                "INSERT INTO data_sources (id, name, type, host, port, username, "
                "password_enc, extra, description, is_active, created_at, updated_at) "
                "SELECT id, name, type, host, port, username, password_enc, extra, "
                "description, is_active, created_at, updated_at FROM data_sources_legacy"
            )
            conn.execute("DROP TABLE data_sources_legacy")
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_data_sources_updated_at "
                "ON data_sources(updated_at)"
            )

        for code, name, description in (
            ("admin", "管理员", "拥有全部菜单与操作权限"),
            ("user", "普通用户", "默认角色，仅可访问工作台与数据分析"),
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
