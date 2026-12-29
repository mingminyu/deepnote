"""REST API: authentication, users, roles, data sources and permissions."""

import base64
import binascii
import json
import re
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
    AvatarUpdate,
    DataSourceActiveUpdate,
    DataSourceCreate,
    DataSourceEntry,
    DataSourceShareUpdate,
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

AVATAR_DATA_URL = re.compile(
    r"^data:image/(png|jpeg|jpg|gif|webp);base64,(.+)$", re.IGNORECASE | re.DOTALL
)
AVATAR_SIGNATURES = (
    b"\x89PNG\r\n\x1a\n",
    b"\xff\xd8\xff",
    b"GIF87a",
    b"GIF89a",
    b"RIFF",
)


def normalize_avatar(value: str) -> str:
    """Accept an empty value (default avatar) or a small image data URL."""
    if not value:
        return ""
    match = AVATAR_DATA_URL.fullmatch(value)
    if not match:
        raise HTTPException(status_code=400, detail="头像仅支持 PNG / JPEG / GIF / WebP 图片")
    try:
        raw = base64.b64decode(match.group(2), validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail="头像图片数据无效")
    if not raw or len(raw) > 1024 * 1024:
        raise HTTPException(status_code=400, detail="头像图片不能超过 1 MB")
    if not any(raw.startswith(signature) for signature in AVATAR_SIGNATURES):
        raise HTTPException(status_code=400, detail="头像图片格式不受支持")
    return value


# --------------------------------------------------------------------------- #
# Auth helpers
# --------------------------------------------------------------------------- #
def public_user(row: Any) -> dict[str, Any]:
    return {
        "id": row["id"],
        "username": row["username"],
        "name": row["name"],
        "department": row["department"],
        "avatar": row["avatar"] if "avatar" in row.keys() else "",
        "role_id": row["role_id"],
        "role_code": row["role_code"],
        "role_name": row["role_name"],
        "is_active": bool(row["is_active"]),
        "created_at": row["created_at"],
    }


def current_user(
    authorization: str | None = Header(default=None),
    token: str | None = Query(default=None),
) -> dict[str, Any]:
    from .auth import decode_token

    # <audio>/<video> src cannot carry an Authorization header; allow a
    # short-lived query token fallback (same token as the WebSocket endpoint).
    if authorization and authorization.lower().startswith("bearer "):
        raw_token = authorization.split(" ", 1)[1].strip()
    elif token:
        raw_token = token.strip()
    else:
        raise HTTPException(status_code=401, detail="未登录或登录已失效")
    user_id = decode_token(raw_token)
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


@router.put("/auth/avatar")
def update_avatar(
    body: AvatarUpdate, user: dict[str, Any] = Depends(current_user)
):
    avatar = normalize_avatar(body.avatar)
    with connect() as conn:
        conn.execute(
            "UPDATE users SET avatar = ?, updated_at = ? WHERE id = ?",
            (avatar, now_iso(), user["id"]),
        )
        row = conn.execute(USER_SELECT + "WHERE u.id = ?", (user["id"],)).fetchone()
    return public_user(row)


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
        # Keep the user's connections reachable by transferring them to the
        # admin performing the deletion. Names are unique per owner, so rename
        # any collisions with the admin's existing connections before moving.
        owned = conn.execute(
            "SELECT id, name FROM data_sources WHERE owner_id = ?", (user_id,)
        ).fetchall()
        for item in owned:
            final_name = item["name"]
            if conn.execute(
                "SELECT 1 FROM data_sources WHERE owner_id = ? AND name = ? AND id != ?",
                (user["id"], final_name, item["id"]),
            ).fetchone():
                final_name = next_copy_name(conn, final_name, user["id"])
            conn.execute(
                "UPDATE data_sources SET name = ?, owner_id = ? WHERE id = ?",
                (final_name, user["id"], item["id"]),
            )
        conn.execute("DELETE FROM data_source_shares WHERE user_id = ?", (user_id,))
        conn.execute(
            "DELETE FROM data_dictionary_favorites WHERE user_id = ?", (user_id,)
        )
        conn.execute(
            "DELETE FROM data_dictionary_comments WHERE user_id = ?", (user_id,)
        )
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
# Data sources (Doris / Hive / Impala / MySQL / Redis connections)
# --------------------------------------------------------------------------- #
DATA_SOURCE_SELECT = (
    "SELECT ds.*, owner.username AS owner_username, owner.name AS owner_name "
    "FROM data_sources ds LEFT JOIN users owner ON owner.id = ds.owner_id "
)


def is_admin(user: dict[str, Any]) -> bool:
    return user["role_code"] == "admin"


def shared_user_ids(conn, data_source_id: int) -> list[int]:
    return [
        row["user_id"]
        for row in conn.execute(
            "SELECT user_id FROM data_source_shares WHERE data_source_id = ? ORDER BY user_id",
            (data_source_id,),
        )
    ]


def data_source_visible(
    conn, user: dict[str, Any], row: Any
) -> bool:
    """Owners and admins see everything; others only explicitly shared rows."""
    if is_admin(user) or row["owner_id"] == user["id"]:
        return True
    return conn.execute(
        "SELECT 1 FROM data_source_shares WHERE data_source_id = ? AND user_id = ?",
        (row["id"], user["id"]),
    ).fetchone() is not None


def can_manage_data_source(
    conn, user: dict[str, Any], row: Any
) -> bool:
    """Only owners (and admins) may edit / delete / view password / re-share."""
    if is_admin(user) or row["owner_id"] == user["id"]:
        return True
    return False


def load_visible_data_source(
    conn, user: dict[str, Any], data_source_id: int
) -> Any:
    row = conn.execute(
        DATA_SOURCE_SELECT + "WHERE ds.id = ?", (data_source_id,)
    ).fetchone()
    if row is None or not data_source_visible(conn, user, row):
        raise HTTPException(status_code=404, detail="数据源不存在")
    return row


def extra_to_json(entries: list[DataSourceEntry]) -> str:
    """Collapse the key/value rows submitted by the form into a JSON object."""
    extra: dict[str, str] = {}
    for entry in entries:
        key = entry.key.strip()
        if key:
            extra[key] = entry.value
    return json.dumps(extra, ensure_ascii=False)


def public_data_source(row: Any, conn, user: dict[str, Any]) -> dict[str, Any]:
    try:
        extra = json.loads(row["extra"] or "{}")
        if not isinstance(extra, dict):
            extra = {}
    except (json.JSONDecodeError, TypeError):
        extra = {}
    owner_id = row["owner_id"]
    can_manage = can_manage_data_source(conn, user, row)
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
        "ownerId": owner_id,
        "ownerName": row["owner_name"] or "—",
        "ownerUsername": row["owner_username"] or "",
        "isOwner": owner_id == user["id"],
        "canManage": can_manage,
        "sharedUserIds": shared_user_ids(conn, row["id"]) if can_manage else [],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
        # Password visibility additionally requires the action permission.
        "canViewPassword": can_manage
        and has_permission(conn, user, "action:dataSources:view-password"),
    }


@router.get("/data-sources/shareable-users")
def list_shareable_users(
    user: dict[str, Any] = Depends(require("action:dataSources:share")),
):
    """Active users that can be granted use of a connection (admins excluded)."""
    with connect() as conn:
        rows = conn.execute(
            USER_SELECT + "WHERE u.is_active = 1 AND r.code != 'admin' ORDER BY u.name ASC"
        ).fetchall()
    return [
        {
            "id": row["id"],
            "username": row["username"],
            "name": row["name"],
            "department": row["department"],
        }
        for row in rows
    ]


@router.get("/data-sources/options")
def list_data_source_options(
    user: dict[str, Any] = Depends(require("action:dataSources:view")),
):
    """Lightweight list for selectors in batch tasks and Notebook SQL cells.

    Only enabled connections visible to the current user (owned or shared)
    are returned so they cannot pick someone else's private connection.
    """
    where = ["ds.is_active = 1"]
    params: list[Any] = []
    if not is_admin(user):
        where.append(
            "(ds.owner_id = ? OR ds.id IN "
            "(SELECT data_source_id FROM data_source_shares WHERE user_id = ?))"
        )
        params.extend([user["id"], user["id"]])
    with connect() as conn:
        rows = conn.execute(
            "SELECT ds.id, ds.name, ds.type, ds.host, ds.port, ds.owner_id, "
            "owner.name AS owner_name FROM data_sources ds "
            "LEFT JOIN users owner ON owner.id = ds.owner_id WHERE "
            + " AND ".join(where)
            + " ORDER BY ds.name ASC",
            params,
        ).fetchall()
    return [
        {
            "id": row["id"],
            "name": row["name"],
            "type": row["type"],
            "host": row["host"],
            "port": row["port"],
            "ownerId": row["owner_id"],
            "ownerName": row["owner_name"] or "—",
        }
        for row in rows
    ]


@router.get("/data-sources")
def list_data_sources(
    search: str = "",
    type_filter: str = Query(default="all", alias="type"),
    user: dict[str, Any] = Depends(require("action:dataSources:view")),
):
    where = ["1 = 1"]
    params: list[Any] = []
    if not is_admin(user):
        where.append(
            "(ds.owner_id = ? OR ds.id IN "
            "(SELECT data_source_id FROM data_source_shares WHERE user_id = ?))"
        )
        params.extend([user["id"], user["id"]])
    if search.strip():
        term = f"%{search.strip()}%"
        where.append(
            "(ds.name LIKE ? OR ds.host LIKE ? OR ds.username LIKE ? OR ds.description LIKE ?)"
        )
        params.extend([term, term, term, term])
    if type_filter in ("doris", "hive", "impala", "mysql", "redis"):
        where.append("ds.type = ?")
        params.append(type_filter)
    with connect() as conn:
        rows = conn.execute(
            DATA_SOURCE_SELECT + "WHERE "
            + " AND ".join(where)
            + " ORDER BY ds.is_active DESC, ds.updated_at DESC, ds.id DESC",
            params,
        ).fetchall()
        return [public_data_source(row, conn, user) for row in rows]


@router.post("/data-sources", status_code=status.HTTP_201_CREATED)
def create_data_source(
    body: DataSourceCreate,
    user: dict[str, Any] = Depends(require("action:dataSources:create")),
):
    name, host = body.name.strip(), body.host.strip()
    if not name or not host:
        raise HTTPException(status_code=400, detail="连接名称和 HOST 为必填项")
    with connect() as conn:
        if conn.execute(
            "SELECT 1 FROM data_sources WHERE name = ? AND owner_id = ?",
            (name, user["id"]),
        ).fetchone():
            raise HTTPException(status_code=409, detail="连接名称已存在")
        ts = now_iso()
        cursor = conn.execute(
            "INSERT INTO data_sources (name, type, host, port, username, password_enc, "
            "extra, description, is_active, owner_id, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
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
                user["id"],
                ts,
                ts,
            ),
        )
        row = conn.execute(
            DATA_SOURCE_SELECT + "WHERE ds.id = ?", (cursor.lastrowid,)
        ).fetchone()
        return public_data_source(row, conn, user)


def next_copy_name(conn, name: str, owner_id: int) -> str:
    candidate = f"{name} 副本"
    suffix = 2
    while conn.execute(
        "SELECT 1 FROM data_sources WHERE name = ? AND owner_id = ?",
        (candidate, owner_id),
    ).fetchone():
        candidate = f"{name} 副本 {suffix}"
        suffix += 1
    return candidate


@router.post("/data-sources/{data_source_id}/duplicate", status_code=status.HTTP_201_CREATED)
def duplicate_data_source(
    data_source_id: int,
    user: dict[str, Any] = Depends(require("action:dataSources:create")),
):
    """Clone a connection into the caller's own namespace.

    Shared users are allowed to duplicate a visible connection as a starting
    point; the copy belongs to the caller, including password and extra options.
    """
    with connect() as conn:
        row = load_visible_data_source(conn, user, data_source_id)
        ts = now_iso()
        cursor = conn.execute(
            "INSERT INTO data_sources (name, type, host, port, username, password_enc, "
            "extra, description, is_active, owner_id, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                next_copy_name(conn, row["name"], user["id"]),
                row["type"],
                row["host"],
                row["port"],
                row["username"],
                row["password_enc"],
                row["extra"],
                row["description"],
                row["is_active"],
                user["id"],
                ts,
                ts,
            ),
        )
        created = conn.execute(
            DATA_SOURCE_SELECT + "WHERE ds.id = ?", (cursor.lastrowid,)
        ).fetchone()
        return public_data_source(created, conn, user)


@router.get("/data-sources/{data_source_id}")
def get_data_source(
    data_source_id: int,
    user: dict[str, Any] = Depends(require("action:dataSources:view")),
):
    with connect() as conn:
        row = load_visible_data_source(conn, user, data_source_id)
        return public_data_source(row, conn, user)


@router.get("/data-sources/{data_source_id}/password")
def get_data_source_password(
    data_source_id: int,
    user: dict[str, Any] = Depends(require("action:dataSources:view-password")),
):
    with connect() as conn:
        row = load_visible_data_source(conn, user, data_source_id)
        if not can_manage_data_source(conn, user, row):
            raise HTTPException(status_code=403, detail="只有连接的创建者或管理员可以查看密码")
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
        row = load_visible_data_source(conn, user, data_source_id)
        if not can_manage_data_source(conn, user, row):
            raise HTTPException(status_code=403, detail="只有连接的创建者或管理员可以编辑")
        if conn.execute(
            "SELECT 1 FROM data_sources WHERE name = ? AND owner_id = ? AND id != ?",
            (name, row["owner_id"], data_source_id),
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
            DATA_SOURCE_SELECT + "WHERE ds.id = ?", (data_source_id,)
        ).fetchone()
        return public_data_source(updated, conn, user)


@router.patch("/data-sources/{data_source_id}/active")
def set_data_source_active(
    data_source_id: int,
    body: DataSourceActiveUpdate,
    user: dict[str, Any] = Depends(require("action:dataSources:edit")),
):
    """Enable or disable a connection without touching its other settings."""
    with connect() as conn:
        row = load_visible_data_source(conn, user, data_source_id)
        if not can_manage_data_source(conn, user, row):
            raise HTTPException(status_code=403, detail="只有连接的创建者或管理员可以切换状态")
        conn.execute(
            "UPDATE data_sources SET is_active = ?, updated_at = ? WHERE id = ?",
            (1 if body.is_active else 0, now_iso(), data_source_id),
        )
        updated = conn.execute(
            DATA_SOURCE_SELECT + "WHERE ds.id = ?", (data_source_id,)
        ).fetchone()
        return public_data_source(updated, conn, user)


@router.delete("/data-sources/{data_source_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_data_source(
    data_source_id: int,
    user: dict[str, Any] = Depends(require("action:dataSources:delete")),
):
    with connect() as conn:
        row = load_visible_data_source(conn, user, data_source_id)
        if not can_manage_data_source(conn, user, row):
            raise HTTPException(status_code=403, detail="只有连接的创建者或管理员可以删除")
        conn.execute(
            "DELETE FROM data_source_shares WHERE data_source_id = ?", (data_source_id,)
        )
        conn.execute("DELETE FROM data_sources WHERE id = ?", (data_source_id,))


@router.get("/data-sources/{data_source_id}/shares")
def get_data_source_shares(
    data_source_id: int,
    user: dict[str, Any] = Depends(require("action:dataSources:share")),
):
    """Return the users currently authorized to use this connection."""
    with connect() as conn:
        row = load_visible_data_source(conn, user, data_source_id)
        if not can_manage_data_source(conn, user, row):
            raise HTTPException(status_code=403, detail="只有连接的创建者或管理员可以管理授权")
        rows = conn.execute(
            "SELECT u.id, u.username, u.name, u.department, s.created_at "
            "FROM data_source_shares s JOIN users u ON u.id = s.user_id "
            "WHERE s.data_source_id = ? ORDER BY u.name ASC",
            (data_source_id,),
        ).fetchall()
    return [
        {
            "id": item["id"],
            "username": item["username"],
            "name": item["name"],
            "department": item["department"],
            "createdAt": item["created_at"],
        }
        for item in rows
    ]


@router.put("/data-sources/{data_source_id}/shares")
def set_data_source_shares(
    data_source_id: int,
    body: DataSourceShareUpdate,
    user: dict[str, Any] = Depends(require("action:dataSources:share")),
):
    """Replace the authorized-user set for a connection (owner / admin only)."""
    with connect() as conn:
        row = load_visible_data_source(conn, user, data_source_id)
        if not can_manage_data_source(conn, user, row):
            raise HTTPException(status_code=403, detail="只有连接的创建者或管理员可以管理授权")
        requested = sorted(set(body.user_ids))
        if requested:
            placeholders = ",".join("?" for _ in requested)
            found = {
                item["id"]
                for item in conn.execute(
                    f"SELECT id FROM users WHERE is_active = 1 AND id IN ({placeholders})",
                    requested,
                ).fetchall()
            }
            invalid = [uid for uid in requested if uid not in found]
            if invalid:
                raise HTTPException(status_code=400, detail=f"无效的用户 ID: {invalid}")
        # The owner always retains access implicitly; do not store a self-grant.
        targets = [uid for uid in requested if uid != row["owner_id"]]
        conn.execute(
            "DELETE FROM data_source_shares WHERE data_source_id = ?", (data_source_id,)
        )
        ts = now_iso()
        for uid in targets:
            conn.execute(
                "INSERT INTO data_source_shares (data_source_id, user_id, created_at) "
                "VALUES (?, ?, ?)",
                (data_source_id, uid, ts),
            )
        updated = conn.execute(
            DATA_SOURCE_SELECT + "WHERE ds.id = ?", (data_source_id,)
        ).fetchone()
        return public_data_source(updated, conn, user)


# Analysis workspace routes are defined in their own module; importing here
# keeps the shared auth / data-source helpers available without duplication.
from .notebook_api import router as analysis_router  # noqa: E402
from .dictionary_api import router as dictionary_router  # noqa: E402
from .feature_api import router as feature_router  # noqa: E402
from .dataset_api import router as dataset_router  # noqa: E402
from .ai_api import router as ai_router  # noqa: E402
from .ai_session_api import router as ai_session_router  # noqa: E402
from .reference_api import router as reference_router  # noqa: E402
from .template_api import router as template_router  # noqa: E402

router.include_router(analysis_router)
router.include_router(dictionary_router)
router.include_router(feature_router)
router.include_router(dataset_router)
router.include_router(ai_router)
router.include_router(ai_session_router)
router.include_router(reference_router)
router.include_router(template_router)
