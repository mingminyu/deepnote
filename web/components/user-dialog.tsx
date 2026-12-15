"use client";

import * as React from "react";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";

export interface RoleOption {
  id: number;
  name: string;
  code: string;
  isBuiltin: boolean;
}

export interface UserRow {
  id: number;
  username: string;
  name: string;
  department: string;
  role_id: number;
  role_code: string;
  role_name: string;
  is_active: boolean;
  created_at: string;
  canViewPassword: boolean;
}

export function UserDialog({
  open,
  onOpenChange,
  user,
  roles,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user?: UserRow | null;
  roles: RoleOption[];
  onSaved: () => void;
}) {
  const editing = Boolean(user);
  const [username, setUsername] = React.useState("");
  const [name, setName] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [department, setDepartment] = React.useState("");
  const [roleId, setRoleId] = React.useState<string>("");
  const [isActive, setIsActive] = React.useState(true);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setUsername(user?.username ?? "");
    setName(user?.name ?? "");
    setPassword("");
    setShowPassword(false);
    setDepartment(user?.department ?? "");
    setRoleId(String(user?.role_id ?? roles.find((r) => r.code === "user")?.id ?? ""));
    setIsActive(user?.is_active ?? true);
  }, [open, user, roles]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!username.trim() || !name.trim() || (!editing && !password)) {
      toast.error("账号、姓名和密码为必填项");
      return;
    }
    if (!roleId) {
      toast.error("请选择角色");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        username: username.trim(),
        name: name.trim(),
        department: department.trim(),
        role_id: Number(roleId),
        is_active: isActive,
        ...(password ? { password } : {}),
      };
      if (editing && user) {
        await api(`/api/users/${user.id}`, { method: "PUT", body: JSON.stringify(payload) });
        toast.success("用户已更新");
      } else {
        await api("/api/users", { method: "POST", body: JSON.stringify(payload) });
        toast.success("用户已创建");
      }
      onSaved();
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-[540px]">
        <DialogHeader>
          <DialogTitle>{editing ? "编辑用户" : "新增用户"}</DialogTitle>
          <DialogDescription>
            带 <span className="text-destructive">*</span> 的字段为必填项
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="dialog-username">
                账号 <span className="text-destructive">*</span>
              </Label>
              <Input
                id="dialog-username"
                value={username}
                disabled={editing}
                placeholder="登录账号"
                onChange={(event) => setUsername(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="dialog-name">
                姓名 <span className="text-destructive">*</span>
              </Label>
              <Input
                id="dialog-name"
                value={name}
                placeholder="用户姓名"
                onChange={(event) => setName(event.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="dialog-password">
                密码 <span className="text-destructive">*</span>
                {editing ? (
                  <span className="ml-1 font-normal text-muted-foreground">（留空不修改）</span>
                ) : null}
              </Label>
              <div className="relative">
                <Input
                  id="dialog-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  placeholder={editing ? "不修改请留空" : "登录密码"}
                  className="pr-9"
                  onChange={(event) => setPassword(event.target.value)}
                />
                <button
                  type="button"
                  aria-label={showPassword ? "隐藏密码" : "显示密码"}
                  onClick={() => setShowPassword((value) => !value)}
                  className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="dialog-department">部门（选填）</Label>
              <Input
                id="dialog-department"
                value={department}
                placeholder="所属部门"
                onChange={(event) => setDepartment(event.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>角色</Label>
              <Select value={roleId} onValueChange={setRoleId}>
                <SelectTrigger>
                  <SelectValue placeholder="选择角色" />
                </SelectTrigger>
                <SelectContent>
                  {roles.map((role) => (
                    <SelectItem key={role.id} value={String(role.id)}>
                      {role.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>状态</Label>
              <div className="flex h-9 items-center gap-3 rounded-md border px-3">
                <Switch id="dialog-active" checked={isActive} onCheckedChange={setIsActive} />
                <Label htmlFor="dialog-active" className="cursor-pointer font-normal">
                  {isActive ? "启用" : "停用"}
                </Label>
              </div>
            </div>
          </div>

          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {editing ? "保存修改" : "确认新增"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
