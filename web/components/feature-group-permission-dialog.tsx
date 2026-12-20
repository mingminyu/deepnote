"use client";

import * as React from "react";
import { Loader2, Plus, ShieldCheck, Trash2 } from "lucide-react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ApiError } from "@/lib/api";
import {
  getFeatureGroupPermissions,
  setFeatureGroupPermissions,
  type FeatureGroup,
  type GroupPermissionItem,
} from "@/lib/features";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  group: FeatureGroup | null;
  onSaved: () => void;
}

const PERMISSION_LABEL: Record<string, string> = {
  view: "查看",
  run: "运行",
  edit: "编辑",
};

export function FeatureGroupPermissionDialog({ open, onOpenChange, group, onSaved }: Props) {
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [acl, setAcl] = React.useState<GroupPermissionItem[]>([]);
  const [ownerId, setOwnerId] = React.useState<number>(0);
  const [users, setUsers] = React.useState<{ id: number; name: string; username: string }[]>([]);
  const [newUserId, setNewUserId] = React.useState("");

  React.useEffect(() => {
    if (!open || !group) return;
    setLoading(true);
    setNewUserId("");
    getFeatureGroupPermissions(group.id)
      .then((res) => {
        setAcl(res.acl);
        setOwnerId(res.ownerId);
        setUsers(res.users);
      })
      .catch((error) => {
        toast.error(error instanceof ApiError ? error.message : "加载授权失败");
      })
      .finally(() => setLoading(false));
  }, [open, group]);

  const availableUsers = users.filter(
    (u) => u.id !== ownerId && !acl.some((a) => a.userId === u.id)
  );

  function addUser() {
    if (!newUserId) return;
    const uid = Number(newUserId);
    const user = users.find((u) => u.id === uid);
    if (!user) return;
    setAcl((prev) => [...prev, { userId: uid, userName: user.name || user.username, permission: "view" }]);
    setNewUserId("");
  }

  function updatePermission(userId: number, permission: GroupPermissionItem["permission"]) {
    setAcl((prev) => prev.map((a) => (a.userId === userId ? { ...a, permission } : a)));
  }

  function removeUser(userId: number) {
    setAcl((prev) => prev.filter((a) => a.userId !== userId));
  }

  async function handleSave() {
    if (!group) return;
    setSaving(true);
    try {
      await setFeatureGroupPermissions(group.id, acl);
      toast.success("已保存特征组授权");
      onSaved();
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "保存授权失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-600" /> 授权管理 · {group?.name ?? ""}
          </DialogTitle>
          <DialogDescription>
            将特征组授权给其他用户，权限分为查看（只读）、运行（可执行回刷）、编辑（可修改配置与授权）。所有者始终拥有全部权限。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">已授权用户</span>
            <Badge variant="secondary" className="font-normal">{acl.length} 人</Badge>
          </div>

          {loading ? (
            <div className="flex h-24 items-center justify-center text-sm text-slate-400">
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> 加载中…
            </div>
          ) : (
            <div className="space-y-1.5">
              {acl.length === 0 && (
                <p className="rounded-md border border-dashed p-4 text-center text-xs text-slate-400">
                  尚未授权其他用户，当前仅所有者可访问
                </p>
              )}
              {acl.map((item) => (
                <div
                  key={item.userId}
                  className="flex items-center gap-3 rounded-md border px-3 py-2"
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 text-xs font-medium text-slate-600">
                    {(item.userName || "?").slice(0, 1)}
                  </span>
                  <span className="flex-1 truncate text-sm text-slate-700">{item.userName}</span>
                  <Select
                    value={item.permission}
                    onValueChange={(v) => updatePermission(item.userId, v as GroupPermissionItem["permission"])}
                  >
                    <SelectTrigger className="w-24">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="view">{PERMISSION_LABEL.view}</SelectItem>
                      <SelectItem value="run">{PERMISSION_LABEL.run}</SelectItem>
                      <SelectItem value="edit">{PERMISSION_LABEL.edit}</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-slate-400 hover:text-rose-600"
                    onClick={() => removeUser(item.userId)}
                    title="移除授权"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <Select value={newUserId} onValueChange={setNewUserId}>
              <SelectTrigger className="flex-1">
                <SelectValue placeholder="选择要授权的用户" />
              </SelectTrigger>
              <SelectContent>
                {availableUsers.length === 0 ? (
                  <div className="p-2 text-xs text-slate-400">没有可添加的活跃用户</div>
                ) : (
                  availableUsers.map((u) => (
                    <SelectItem key={u.id} value={String(u.id)}>
                      {u.name || u.username}（{u.username}）
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" onClick={addUser} disabled={!newUserId}>
              <Plus className="mr-1 h-3.5 w-3.5" /> 添加
            </Button>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button disabled={saving || loading} onClick={() => void handleSave()}>
            {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            保存授权
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
