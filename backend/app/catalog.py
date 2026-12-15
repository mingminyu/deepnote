"""Single source of truth for menus and permission keys (shared with the frontend)."""

import json
from pathlib import Path

CATALOG_PATH = Path(__file__).resolve().parents[2] / "shared" / "catalog.json"
CATALOG = json.loads(CATALOG_PATH.read_text(encoding="utf-8"))

MENUS = CATALOG["menus"]
ACTION_SCOPES = CATALOG["actionScopes"]
BUILTIN_PERMISSIONS = CATALOG["builtinRolePermissions"]

MENU_KEYS = [m["key"] for m in MENUS] + [
    child["key"] for m in MENUS for child in m["children"]
]
ACTION_KEYS = [
    f"action:{scope['key']}:{action['key']}"
    for scope in ACTION_SCOPES
    for action in scope["actions"]
]
ALL_PERMISSIONS = [f"menu:{key}" for key in MENU_KEYS] + ACTION_KEYS
VALID_KEYS = set(ALL_PERMISSIONS)
