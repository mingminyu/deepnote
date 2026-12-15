"""REST API: authentication, users, roles, data sources and permissions."""

import json
from typing import Any, Callable

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response, status

from .auth import (
    create_token,
    decrypt_password,
    encrypt_password,
    hash_password,
    verify_password,
)
from .catalog import ALL_PERMISSIONS, CATALOG, VALID_KEYS
from .db import connect, now_iso
from .schemas import (
    DataSourceActiveUpdate,
    DataSourceCreate,
    DataSourceEntry,
    DataSourceUpdate,
    LoginRequest,
    PermissionOverrides,
    RoleCreate,
    RoleUpdate,
    UserCreate,
    UserUpdate,
)

router = APIRouter(prefix="/api")

USER_SELECT = (
    "SELECT u.*, r.code AS role_code, r.name AS role_name "
    "FROM users u JOIN roles r ON r.id = u.role_id "
)


# --------------------------------------------------------------------------- #
# Auth helpers
# --------------------------------------------------------------------------- #
def public_user(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "username": row["username"],
        "name": row["name"],
        "department": row["department"],
        "role_id": row["role_id"],
        "role_code": row["role_code"],
        "role_name": row["role_name"],
        "is_active": bool(row["is_active"]),
        "created_at": row["created_at"],
    }


def current_user(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    from .auth import decode_token

    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="未登录或登录已失效")
    token = authorization.split(" ", 1)[1].strip()
    user_id = decode_token(token)
    if user_id is None:
        raise HTTPException(status_code=401, detail="登录已过期，请重新登录")
    with connect() as conn:
        row = conn.execute(USER_SELECT + "WHERE u.id = ?", (user_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=401, detail="用户不存在")
    if not row["is_active"]:
        raise HTTPException(status_code=403, detail="账号已被停用")
    return public_user(row)


def permission_set(conn, user: dict[str, Any]) -> set[str]:
    """Role baseline, then per-user grant/deny overrides."""
    if user["role_code"] == "admin":
        return set(ALL_PERMISSIONS)
    keys = {
        row["permission_key"]
        for row in conn.execute(
            "SELECT permission_key FROM role_permissions WHERE role_id = ?",
            (user["role_id"],),
        )
    }
    for row in conn.execute(
        "SELECT permission_key, mode FROM user_permissions WHERE user_id = ?",
        (user["id"],),
    ):
        if row["mode"] == "grant":
            keys.add(row["permission_key"])
        else:
            keys.discard(row["permission_key"])
    return keys


def has_permission(conn, user: dict[str, Any], key: str) -> bool:
    return key in permission_set(conn, user)


def require(key: str) -> Callable[..., dict[str, Any]]:
    def dependency(user: dict[str, Any] = Depends(current_user)) -> dict[str, Any]:
        with connect() as conn:
            if not has_permission(conn, user, key):
                raise HTTPException(status_code=403, detail="没有权限执行此操作")
        return user

    return dependency


def count_active_admins(conn) -> int:
    return conn.execute(
        "SELECT COUNT(*) FROM users u JOIN roles r ON r.id = u.role_id "
        "WHERE r.code = 'admin' AND u.is_active = 1"
    ).fetchone()[0]


def validate_keys(keys: list[str]) -> None:
    invalid = sorted(set(keys) - VALID_KEYS)
    if invalid:
        raise HTTPException(status_code=400, detail=f"无效的权限标识: {', '.join(invalid)}")


# --------------------------------------------------------------------------- #
# Authentication
# --------------------------------------------------------------------------- #
@router.post("/auth/login")
def login(body: LoginRequest):
    with connect() as conn:
        row = conn.execute(
            USER_SELECT + "WHERE u.username = ?", (body.username.strip(),)
        ).fetchone()
    if row is None or not verify_password(body.password, row["password_hash"]):
        raise HTTPException(status_code=401, detail="账号或密码错误")
    if not row["is_active"]:
        raise HTTPException(status_code=403, detail="账号已被停用")
    return {"token": create_token(row["id"]), "user": public_user(row)}


@router.post("/auth/logout")
def logout(user: dict[str, Any] = Depends(current_user)):
    # Tokens are stateless; the client discards it. The dependency still
    # validates that the caller holds a live session.
    return {"ok": True}


@router.get("/auth/me")
def me(user: dict[str, Any] = Depends(current_user)):
    with connect() as conn:
        permissions = sorted(permission_set(conn, user))
    return {
        "user": user,
        "permissions": permissions,
        "is_admin": user["role_code"] == "admin",
    }


@router.get("/catalog")
def catalog(user: dict[str, Any] = Depends(current_user)):
    return {**CATALOG, "allPermissions": ALL_PERMISSIONS}


@router.get("/health")
def health():
    return {"status": "ok"}


# --------------------------------------------------------------------------- #
# Users
# --------------------------------------------------------------------------- #
@router.get("/users")
def list_users(
    response: Response,
    search: str = "",
    status_filter: str = Query(default="all", alias="status"),
    sort: str = "created_at",
    order: str = "desc",
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    user: dict[str, Any] = Depends(require("action:users:view")),
):
    where = ["1 = 1"]
    params: list[Any] = []
    if search.strip():
        term = f"%{search.strip()}%"
        where.append("(u.username LIKE ? OR u.name LIKE ? OR u.department LIKE ?)")
        params.extend([term, term, term])
    if status_filter == "active":
        where.append("u.is_active = 1")
    elif status_filter == "inactive":
        where.append("u.is_active = 0")

    sort_column = {
        "created_at": "u.created_at",
        "username": "u.username",
        "name": "u.name",
    }.get(sort, "u.created_at")
    direction = "ASC" if order.lower() == "asc" else "DESC"
    clause = " AND ".join(where)

    with connect() as conn:
        total = conn.execute(
            f"SELECT COUNT(*) FROM users u WHERE {clause}", params
        ).fetchone()[0]
        rows = conn.execute(
            USER_SELECT
            + f"WHERE {clause} ORDER BY {sort_column} {direction}, u.id DESC "
            "LIMIT ? OFFSET ?",
            [*params, page_size, (page - 1) * page_size],
        ).fetchall()
        can_view_password = has_permission(conn, user, "action:users:view-password")

    items = []
    for row in rows:
        item = public_user(row)
        item["canViewPassword"] = can_view_password
        items.append(item)

    response.headers["X-Total-Count"] = str(total)
    return {"items": items, "total": total, "page": page, "pageSize": page_size}


@router.post("/users", status_code=status.HTTP_201_CREATED)
def create_user(
    body: UserCreate, user: dict[str, Any] = Depends(require("action:users:create"))
):
    username = body.username.strip()
    name = body.name.strip()
    if not username or not name or not body.password:
        raise HTTPException(status_code=400, detail="账号、姓名、密码为必填项")
    with connect() as conn:
        if conn.execute("SELECT 1 FROM users WHERE username = ?", (username,)).fetchone():
            raise HTTPException(status_code=409, detail="账号已存在")
        if conn.execute("SELECT 1 FROM roles WHERE id = ?", (body.role_id,)).fetchone() is None:
            raise HTTPException(status_code=400, detail="角色不存在")
        ts = now_iso()
        cursor = conn.execute(
            "INSERT INTO users (username, name, password_hash, password_enc, department, "
            "role_id, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                username,
                name,
                hash_password(body.password),
                encrypt_password(body.password),
                body.department.strip(),
                body.role_id,
                int(body.is_active),
                ts,
                ts,
            ),
        )
        row = conn.execute(USER_SELECT + "WHERE u.id = ?", (cursor.lastrowid,)).fetchone()
    return public_user(row)


@router.get("/users/{user_id}")
def get_user(
    user_id: int, user: dict[str, Any] = Depends(require("action:users:view"))
):
    with connect() as conn:
        row = conn.execute(USER_SELECT + "WHERE u.id = ?", (user_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="用户不存在")
    return public_user(row)


@router.put("/users/{user_id}")
def update_user(
    user_id: int,
    body: UserUpdate,
    user: dict[str, Any] = Depends(require("action:users:edit")),
):
    with connect() as conn:
        target = conn.execute(USER_SELECT + "WHERE u.id = ?", (user_id,)).fetchone()
        if target is None:
            raise HTTPException(status_code=404, detail="用户不存在")
        if conn.execute("SELECT 1 FROM roles WHERE id = ?", (body.role_id,)).fetchone() is None:
            raise HTTPException(status_code=400, detail="角色不存在")

        demoting_self = user_id == user["id"] and (
            not body.is_active or body.role_id != target["role_id"]
        )
        if demoting_self:
            raise HTTPException(status_code=400, detail="不能停用或修改自己的角色")
        if target["role_code"] == "admin" and (
            body.role_id != target["role_id"] or not body.is_active
        ):
            if count_active_admins(conn) <= 1:
                raise HTTPException(status_code=400, detail="至少需要保留一名启用的管理员")

        if body.password:
            conn.execute(
                "UPDATE users SET name = ?, department = ?, role_id = ?, is_active = ?, "
                "password_hash = ?, password_enc = ?, updated_at = ? WHERE id = ?",
                (
                    body.name.strip(),
                    body.department.strip(),
                    body.role_id,
                    int(body.is_active),
                    hash_password(body.password),
                    encrypt_password(body.password),
                    now_iso(),
                    user_id,
                ),
            )
        else:
            conn.execute(
                "UPDATE users SET name = ?, department = ?, role_id = ?, is_active = ?, "
                "updated_at = ? WHERE id = ?",
                (
                    body.name.strip(),
                    body.department.strip(),
                    body.role_id,
                    int(body.is_active),
                    now_iso(),
                    user_id,
                ),
            )
        row = conn.execute(USER_SELECT + "WHERE u.id = ?", (user_id,)).fetchone()
    return public_user(row)


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(
    user_id: int, user: dict[str, Any] = Depends(require("action:users:delete"))
):
    with connect() as conn:
        target = conn.execute(USER_SELECT + "WHERE u.id = ?", (user_id,)).fetchone()
        if target is None:
            raise HTTPException(status_code=404, detail="用户不存在")
        if user_id == user["id"]:
            raise HTTPException(status_code=400, detail="不能删除当前登录账号")
        if target["role_code"] == "admin" and count_active_admins(conn) <= 1:
            raise HTTPException(status_code=400, detail="至少需要保留一名启用的管理员")
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))


@router.get("/users/{user_id}/password")
def get_password(
    user_id: int,
    user: dict[str, Any] = Depends(require("action:users:view-password")),
):
    with connect() as conn:
        row = conn.execute(
            "SELECT password_enc FROM users WHERE id = ?", (user_id,)
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="用户不存在")
    plain = decrypt_password(row["password_enc"])
    if plain is None:
        raise HTTPException(status_code=404, detail="该账号未存储可查看的原始密码")
    return {"password": plain}


@router.get("/users/{user_id}/permissions")
def get_user_permissions(
    user_id: int, user: dict[str, Any] = Depends(require("action:users:edit"))
):
    with connect() as conn:
        target = conn.execute(USER_SELECT + "WHERE u.id = ?", (user_id,)).fetchone()
        if target is None:
            raise HTTPException(status_code=404, detail="用户不存在")
        role_keys = [
            row["permission_key"]
            for row in conn.execute(
                "SELECT permission_key FROM role_permissions WHERE role_id = ?",
                (target["role_id"],),
            )
        ]
        overrides = {
            row["permission_key"]: row["mode"]
            for row in conn.execute(
                "SELECT permission_key, mode FROM user_permissions WHERE user_id = ?",
                (user_id,),
            )
        }
        effective = sorted(permission_set(conn, public_user(target)))
    return {
        "roleCode": target["role_code"],
        "roleName": target["role_name"],
        "rolePermissions": role_keys,
        "overrides": overrides,
        "effective": effective,
    }


@router.put("/users/{user_id}/permissions")
def set_user_permissions(
    user_id: int,
    body: PermissionOverrides,
    user: dict[str, Any] = Depends(require("action:users:edit")),
):
    validate_keys(list(body.overrides))
    with connect() as conn:
        target = conn.execute(USER_SELECT + "WHERE u.id = ?", (user_id,)).fetchone()
        if target is None:
            raise HTTPException(status_code=404, detail="用户不存在")
        if target["role_code"] == "admin":
            raise HTTPException(status_code=400, detail="管理员始终拥有全部权限")
        if body.reset:
            conn.execute("DELETE FROM user_permissions WHERE user_id = ?", (user_id,))
        else:
            for key, mode in body.overrides.items():
                conn.execute(
                    "INSERT INTO user_permissions (user_id, permission_key, mode) VALUES (?, ?, ?) "
                    "ON CONFLICT(user_id, permission_key) DO UPDATE SET mode = excluded.mode",
                    (user_id, key, mode),
                )
        effective = sorted(permission_set(conn, public_user(target)))
    return {"effective": effective, "ok": True}


# --------------------------------------------------------------------------- #
# Roles
# --------------------------------------------------------------------------- #
def role_payload(row, conn) -> dict[str, Any]:
    keys = [
        r["permission_key"]
        for r in conn.execute(
            "SELECT permission_key FROM role_permissions WHERE role_id = ? ORDER BY permission_key",
            (row["id"],),
        )
    ]
    user_count = conn.execute(
        "SELECT COUNT(*) FROM users WHERE role_id = ?", (row["id"],)
    ).fetchone()[0]
    return {
        "id": row["id"],
        "name": row["name"],
        "code": row["code"],
        "description": row["description"],
        "isBuiltin": bool(row["is_builtin"]),
        "permissionKeys": keys,
        "userCount": user_count,
        "createdAt": row["created_at"],
    }


@router.get("/roles")
def list_roles(user: dict[str, Any] = Depends(require("action:roles:view"))):
    with connect() as conn:
        rows = conn.execute("SELECT * FROM roles ORDER BY is_builtin DESC, id ASC").fetchall()
        return [role_payload(row, conn) for row in rows]


@router.post("/roles", status_code=status.HTTP_201_CREATED)
def create_role(
    body: RoleCreate, user: dict[str, Any] = Depends(require("action:roles:create"))
):
    validate_keys(body.permission_keys)
    code = body.code.strip()
    with connect() as conn:
        if conn.execute("SELECT 1 FROM roles WHERE code = ?", (code,)).fetchone():
            raise HTTPException(status_code=409, detail="角色标识已存在")
        if conn.execute("SELECT 1 FROM roles WHERE name = ?", (body.name.strip(),)).fetchone():
            raise HTTPException(status_code=409, detail="角色名称已存在")
        cursor = conn.execute(
            "INSERT INTO roles (name, code, description, is_builtin, created_at) "
            "VALUES (?, ?, ?, 0, ?)",
            (body.name.strip(), code, body.description.strip(), now_iso()),
        )
        role_id = cursor.lastrowid
        for key in set(body.permission_keys):
            conn.execute(
                "INSERT INTO role_permissions (role_id, permission_key) VALUES (?, ?)",
                (role_id, key),
            )
        row = conn.execute("SELECT * FROM roles WHERE id = ?", (role_id,)).fetchone()
        return role_payload(row, conn)


@router.put("/roles/{role_id}")
def update_role(
    role_id: int,
    body: RoleUpdate,
    user: dict[str, Any] = Depends(require("action:roles:edit")),
):
    validate_keys(body.permission_keys)
    with connect() as conn:
        row = conn.execute("SELECT * FROM roles WHERE id = ?", (role_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="角色不存在")
        if row["code"] == "admin":
            raise HTTPException(status_code=400, detail="管理员角色权限不可修改")
        conn.execute(
            "UPDATE roles SET name = ?, description = ? WHERE id = ?",
            (body.name.strip(), body.description.strip(), role_id),
        )
        conn.execute("DELETE FROM role_permissions WHERE role_id = ?", (role_id,))
        for key in set(body.permission_keys):
            conn.execute(
                "INSERT INTO role_permissions (role_id, permission_key) VALUES (?, ?)",
                (role_id, key),
            )
        row = conn.execute("SELECT * FROM roles WHERE id = ?", (role_id,)).fetchone()
        return role_payload(row, conn)


@router.delete("/roles/{role_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_role(
    role_id: int, user: dict[str, Any] = Depends(require("action:roles:delete"))
):
    with connect() as conn:
        row = conn.execute("SELECT * FROM roles WHERE id = ?", (role_id,)).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="角色不存在")
        if row["is_builtin"]:
            raise HTTPException(status_code=400, detail="内置角色不可删除")
        fallback = conn.execute("SELECT id FROM roles WHERE code = 'user'").fetchone()["id"]
        conn.execute("UPDATE users SET role_id = ? WHERE role_id = ?", (fallback, role_id))
        conn.execute("DELETE FROM roles WHERE id = ?", (role_id,))


# --------------------------------------------------------------------------- #
# Data sources (Impala / Hive connections)
# --------------------------------------------------------------------------- #
def extra_to_json(entries: list[DataSourceEntry]) -> str:
    """Collapse the key/value rows submitted by the form into a JSON object."""
    extra: dict[str, str] = {}
    for entry in entries:
        key = entry.key.strip()
        if key:
            extra[key] = entry.value
    return json.dumps(extra, ensure_ascii=False)


def public_data_source(row: Any, can_view_password: bool = False) -> dict[str, Any]:
    try:
        extra = json.loads(row["extra"] or "{}")
        if not isinstance(extra, dict):
            extra = {}
    except (json.JSONDecodeError, TypeError):
        extra = {}
    return {
        "id": row["id"],
        "name": row["name"],
        "type": row["type"],
        "host": row["host"],
        "port": row["port"],
        "username": row["username"],
        # The secret itself is only available via the dedicated password endpoint.
        "hasPassword": bool(row["password_enc"]),
        "extra": extra,
        "description": row["description"],
        "isActive": bool(row["is_active"]),
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
        "canViewPassword": can_view_password,
    }


@router.get("/data-sources/options")
def list_data_source_options(
    user: dict[str, Any] = Depends(require("action:dataSources:view")),
):
    """Lightweight list for selectors in batch tasks and Notebook SQL cells.

    Disabled connections are intentionally excluded so they cannot be picked
    as a runtime data source.
    """
    with connect() as conn:
        rows = conn.execute(
            "SELECT id, name, type, host, port FROM data_sources "
            "WHERE is_active = 1 ORDER BY name ASC"
        ).fetchall()
    return [dict(row) for row in rows]


@router.get("/data-sources")
def list_data_sources(
    search: str = "",
    type_filter: str = Query(default="all", alias="type"),
    user: dict[str, Any] = Depends(require("action:dataSources:view")),
):
    where = ["1 = 1"]
    params: list[Any] = []
    if search.strip():
        term = f"%{search.strip()}%"
        where.append("(name LIKE ? OR host LIKE ? OR username LIKE ? OR description LIKE ?)")
        params.extend([term, term, term, term])
    if type_filter in ("doris", "hive", "impala", "mysql", "redis"):
        where.append("type = ?")
        params.append(type_filter)
    with connect() as conn:
        rows = conn.execute(
            "SELECT * FROM data_sources WHERE "
            + " AND ".join(where)
            + " ORDER BY is_active DESC, updated_at DESC, id DESC",
            params,
        ).fetchall()
        can_view_password = has_permission(conn, user, "action:dataSources:view-password")
    return [public_data_source(row, can_view_password) for row in rows]


@router.post("/data-sources", status_code=status.HTTP_201_CREATED)
def create_data_source(
    body: DataSourceCreate,
    user: dict[str, Any] = Depends(require("action:dataSources:create")),
):
    name, host = body.name.strip(), body.host.strip()
    if not name or not host:
        raise HTTPException(status_code=400, detail="连接名称和 HOST 为必填项")
    with connect() as conn:
        if conn.execute("SELECT 1 FROM data_sources WHERE name = ?", (name,)).fetchone():
            raise HTTPException(status_code=409, detail="连接名称已存在")
        ts = now_iso()
        cursor = conn.execute(
            "INSERT INTO data_sources (name, type, host, port, username, password_enc, "
            "extra, description, is_active, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                name,
                body.type,
                host,
                body.port,
                body.username.strip(),
                encrypt_password(body.password) if body.password else "",
                extra_to_json(body.extra),
                body.description.strip(),
                1 if body.is_active else 0,
                ts,
                ts,
            ),
        )
        row = conn.execute("SELECT * FROM data_sources WHERE id = ?", (cursor.lastrowid,)).fetchone()
        can_view_password = has_permission(conn, user, "action:dataSources:view-password")
    return public_data_source(row, can_view_password)


def next_copy_name(conn, name: str) -> str:
    candidate = f"{name} 副本"
    suffix = 2
    while conn.execute(
        "SELECT 1 FROM data_sources WHERE name = ?", (candidate,)
    ).fetchone():
        candidate = f"{name} 副本 {suffix}"
        suffix += 1
    return candidate


@router.post("/data-sources/{data_source_id}/duplicate", status_code=status.HTTP_201_CREATED)
def duplicate_data_source(
    data_source_id: int,
    user: dict[str, Any] = Depends(require("action:dataSources:create")),
):
    """Clone a connection, including its encrypted password and extra options."""
    with connect() as conn:
        row = conn.execute(
            "SELECT * FROM data_sources WHERE id = ?", (data_source_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="数据源不存在")
        ts = now_iso()
        cursor = conn.execute(
            "INSERT INTO data_sources (name, type, host, port, username, password_enc, "
            "extra, description, is_active, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                next_copy_name(conn, row["name"]),
                row["type"],
                row["host"],
                row["port"],
                row["username"],
                row["password_enc"],
                row["extra"],
                row["description"],
                row["is_active"],
                ts,
                ts,
            ),
        )
        created = conn.execute(
            "SELECT * FROM data_sources WHERE id = ?", (cursor.lastrowid,)
        ).fetchone()
        can_view_password = has_permission(conn, user, "action:dataSources:view-password")
    return public_data_source(created, can_view_password)


@router.get("/data-sources/{data_source_id}")
def get_data_source(
    data_source_id: int,
    user: dict[str, Any] = Depends(require("action:dataSources:view")),
):
    with connect() as conn:
        row = conn.execute(
            "SELECT * FROM data_sources WHERE id = ?", (data_source_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="数据源不存在")
        can_view_password = has_permission(conn, user, "action:dataSources:view-password")
    return public_data_source(row, can_view_password)


@router.get("/data-sources/{data_source_id}/password")
def get_data_source_password(
    data_source_id: int,
    user: dict[str, Any] = Depends(require("action:dataSources:view-password")),
):
    with connect() as conn:
        row = conn.execute(
            "SELECT password_enc FROM data_sources WHERE id = ?", (data_source_id,)
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="数据源不存在")
    if not row["password_enc"]:
        return {"password": ""}
    plain = decrypt_password(row["password_enc"])
    if plain is None:
        raise HTTPException(status_code=404, detail="该连接未存储可查看的密码")
    return {"password": plain}


@router.put("/data-sources/{data_source_id}")
def update_data_source(
    data_source_id: int,
    body: DataSourceUpdate,
    user: dict[str, Any] = Depends(require("action:dataSources:edit")),
):
    name, host = body.name.strip(), body.host.strip()
    if not name or not host:
        raise HTTPException(status_code=400, detail="连接名称和 HOST 为必填项")
    with connect() as conn:
        row = conn.execute(
            "SELECT * FROM data_sources WHERE id = ?", (data_source_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="数据源不存在")
        if conn.execute(
            "SELECT 1 FROM data_sources WHERE name = ? AND id != ?", (name, data_source_id)
        ).fetchone():
            raise HTTPException(status_code=409, detail="连接名称已存在")
        # An absent or empty password keeps the previously stored secret.
        password_enc = row["password_enc"]
        if body.password:
            password_enc = encrypt_password(body.password)
        conn.execute(
            "UPDATE data_sources SET name = ?, type = ?, host = ?, port = ?, username = ?, "
            "password_enc = ?, extra = ?, description = ?, is_active = ?, updated_at = ? "
            "WHERE id = ?",
            (
                name,
                body.type,
                host,
                body.port,
                body.username.strip(),
                password_enc,
                extra_to_json(body.extra),
                body.description.strip(),
                1 if body.is_active else 0,
                now_iso(),
                data_source_id,
            ),
        )
        updated = conn.execute(
            "SELECT * FROM data_sources WHERE id = ?", (data_source_id,)
        ).fetchone()
        can_view_password = has_permission(conn, user, "action:dataSources:view-password")
    return public_data_source(updated, can_view_password)


@router.patch("/data-sources/{data_source_id}/active")
def set_data_source_active(
    data_source_id: int,
    body: DataSourceActiveUpdate,
    user: dict[str, Any] = Depends(require("action:dataSources:edit")),
):
    """Enable or disable a connection without touching its other settings."""
    with connect() as conn:
        row = conn.execute(
            "SELECT id FROM data_sources WHERE id = ?", (data_source_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="数据源不存在")
        conn.execute(
            "UPDATE data_sources SET is_active = ?, updated_at = ? WHERE id = ?",
            (1 if body.is_active else 0, now_iso(), data_source_id),
        )
        updated = conn.execute(
            "SELECT * FROM data_sources WHERE id = ?", (data_source_id,)
        ).fetchone()
        can_view_password = has_permission(conn, user, "action:dataSources:view-password")
    return public_data_source(updated, can_view_password)


@router.delete("/data-sources/{data_source_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_data_source(
    data_source_id: int,
    user: dict[str, Any] = Depends(require("action:dataSources:delete")),
):
    with connect() as conn:
        row = conn.execute(
            "SELECT id FROM data_sources WHERE id = ?", (data_source_id,)
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="数据源不存在")
        conn.execute("DELETE FROM data_sources WHERE id = ?", (data_source_id,))
