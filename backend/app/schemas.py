"""Request / response schemas."""

from typing import Literal, Optional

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
