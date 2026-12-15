"use client";

import * as React from "react";
import { Loader2, Pencil, Plus, ShieldCheck, Trash2, Users } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PermissionEditor } from "@/components/permission-editor";
import { ALL_PERMISSION_KEYS } from "@/lib/catalog";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/auth";

interface RoleRecord {
  id: number;
  name: string;
  code: string;
  description: string;
  isBuiltin: boolean;
  permissionKeys: string[];
  userCount: number;
  createdAt: string;
}

export function RolesManager() {
  const { can } = useSession();
  const [roles, setRoles] = React.useState<RoleRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [editing, setEditing] = React.useState<RoleRecord | "new" | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<RoleRecord | null>(null);
  const [saving, setSaving] = React.useState(false);

  const [name, setName] = React.useState("");
  const [code, setCode] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [keys, setKeys] = React.useState<string[]>([]);

  const load = React.useCallback(() => {
    setLoading(true);
    api<RoleRecord[]>("/api/roles")
      .then(setRoles)
      .catch((error) =>
        toast.error(error instanceof ApiError ? error.message : "加载角色失败")
      )
      .finally(() => setLoading(false));
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  React.useEffect(() => {
    if (editing === null) return;
    const role = editing === "new" ? null : editing;
    setName(role?.name ?? "");
    setCode(role?.code ?? "");
    setDescription(role?.description ?? "");
    setKeys(role?.code === "admin" ? ALL_PERMISSION_KEYS : role?.permissionKeys ?? []);
  }, [editing]);

  async function save() {
    if (!editing) return;
    if (!name.trim() || (editing === "new" && !code.trim())) {
      toast.error("角色名称和标识为必填项");
      return;
    }
    setSaving(true);
    try {
      if (editing === "new") {
        await api("/api/roles", {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(),
            code: code.trim(),
            description: description.trim(),
            permission_keys: keys,
          }),
        });
        toast.success("角色已创建");
      } else {
        await api(`/api/roles/${editing.id}`, {
          method: "PUT",
          body: JSON.stringify({
            name: name.trim(),
            description: description.trim(),
            permission_keys: keys,
          }),
        });
        toast.success("角色权限已更新");
      }
      setEditing(null);
      load();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "保存角色失败");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await api(`/api/roles/${deleteTarget.id}`, { method: "DELETE" });
      toast.success("角色已删除，原用户已转为普通用户");
      setDeleteTarget(null);
      load();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "删除角色失败");
    } finally {
      setSaving(false);
    }
  }

  const isAdminRole = editing !== "new" && editing?.code === "admin";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">角色权限</h1>
          <p className="text-sm text-muted-foreground">
            用角色统一配置菜单与操作权限，修改后对该角色下所有用户生效
          </p>
        </div>
        {can("action:roles:create") ? (
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" /> 新建角色
          </Button>
        ) : null}
      </div>

      <div className="rounded-xl border bg-card shadow-sm">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>角色</TableHead>
              <TableHead>标识</TableHead>
              <TableHead>说明</TableHead>
              <TableHead>权限数</TableHead>
              <TableHead>用户数</TableHead>
              <TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
                </TableCell>
              </TableRow>
            ) : (
              roles.map((role) => (
                <TableRow key={role.id}>
                  <TableCell>
                    <span className="flex items-center gap-2 font-medium">
                      <ShieldCheck className="h-4 w-4 text-muted-foreground" />
                      {role.name}
                      {role.isBuiltin ? (
                        <Badge variant="outline" className="text-[10px]">内置</Badge>
                      ) : null}
                    </span>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {role.code}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {role.description || "—"}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {role.code === "admin" ? "全部" : role.permissionKeys.length}
                  </TableCell>
                  <TableCell className="flex items-center gap-1 tabular-nums">
                    <Users className="h-3.5 w-3.5 text-muted-foreground" />
                    {role.userCount}
                  </TableCell>
                  <TableCell className="text-right">
                    {role.code === "admin" ? (
                      <span className="text-xs text-muted-foreground">不可修改</span>
                    ) : (
                      <div className="flex justify-end gap-1">
                        {can("action:roles:edit") ? (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => setEditing(role)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                        ) : null}
                        {can("action:roles:delete") && !role.isBuiltin ? (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive"
                            onClick={() => setDeleteTarget(role)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        ) : null}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {editing === "new" ? "新建角色" : `编辑角色 · ${editing?.name ?? ""}`}
            </DialogTitle>
            <DialogDescription>
              该角色的权限将应用到所有归属用户；用户仍可单独覆盖部分权限。
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="role-name">角色名称</Label>
              <Input
                id="role-name"
                value={name}
                disabled={isAdminRole}
                onChange={(event) => setName(event.target.value)}
                placeholder="如：数据分析师"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="role-code">角色标识</Label>
              <Input
                id="role-code"
                value={code}
                disabled={editing !== "new" || isAdminRole}
                onChange={(event) => setCode(event.target.value)}
                placeholder="如：analyst"
                className="font-mono"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="role-description">说明</Label>
              <Input
                id="role-description"
                value={description}
                disabled={isAdminRole}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="角色用途"
              />
            </div>
          </div>

          <PermissionEditor
            value={keys}
            onChange={setKeys}
            disabled={isAdminRole}
          />

          {isAdminRole ? (
            <div className="rounded-md bg-muted p-3 text-xs text-muted-foreground">
              管理员始终拥有全部权限，此角色不可修改。
            </div>
          ) : null}

          {!isAdminRole ? (
            <DialogFooter>
              <Button variant="outline" onClick={() => setEditing(null)}>取消</Button>
              <Button onClick={() => void save()} disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {editing === "new" ? "创建角色" : "保存权限"}
              </Button>
            </DialogFooter>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={deleteTarget !== null} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>确认删除角色</DialogTitle>
            <DialogDescription>
              删除「{deleteTarget?.name}」后，该角色下的用户将自动转为普通用户。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>取消</Button>
            <Button variant="destructive" onClick={() => void remove()} disabled={saving}>
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
