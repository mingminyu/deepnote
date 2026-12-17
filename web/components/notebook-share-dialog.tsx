"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ApiError } from "@/lib/api";
import {
  approvePermissionRequest,
  getPermissionRequests,
  getShareableUsers,
  getShares,
  rejectPermissionRequest,
  updateShares,
  PERMISSION_LABELS,
  type NotebookDetail,
  type NotebookPermission,
  type NotebookShareableUser,
  type PermissionRequest,
} from "@/lib/notebooks";

const LEVELS: NotebookPermission[] = ["read", "edit", "copy", "delete"];
const NONE = "none";

export function NotebookShareDialog({
  open,
  onOpenChange,
  notebook,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  notebook: NotebookDetail | null;
  onSaved: () => void;
}) {
  const [users, setUsers] = React.useState<NotebookShareableUser[]>([]);
  const [grants, setGrants] = React.useState<Record<number, NotebookPermission>>({});
  const [search, setSearch] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [requests, setRequests] = React.useState<PermissionRequest[]>([]);
  const [busyRequestId, setBusyRequestId] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (!open || !notebook) return;
    let active = true;
    setLoading(true);
    setSearch("");
    Promise.all([
      getShareableUsers(),
      getShares(notebook.id),
      getPermissionRequests(notebook.id),
    ])
      .then(([all, shares, pending]) => {
        if (!active) return;
        setUsers(all);
        setRequests(pending);
        setGrants(
          Object.fromEntries(shares.map((item) => [item.userId, item.permission]))
        );
      })
      .catch((error) => {
        if (active) {
          toast.error(
            error instanceof ApiError ? error.message : "加载授权用户失败"
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, notebook?.id, notebook]);

  async function save() {
    if (!notebook) return;
    setSaving(true);
    try {
      await updateShares(
        notebook.id,
        Object.entries(grants)
          .filter(([, permission]) => permission)
          .map(([userId, permission]) => ({
            userId: Number(userId),
            permission,
          }))
      );
      toast.success(`已更新「${notebook.name}」的访问权限`);
      onOpenChange(false);
      onSaved();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "保存授权失败");
    } finally {
      setSaving(false);
    }
  }

  async function resolveRequest(requestId: number, action: "approve" | "reject") {
    if (!notebook || busyRequestId !== null) return;
    setBusyRequestId(requestId);
    try {
      const pending =
        action === "approve"
          ? await approvePermissionRequest(notebook.id, requestId)
          : await rejectPermissionRequest(notebook.id, requestId);
      const shares = await getShares(notebook.id);
      setRequests(pending);
      setGrants(
        Object.fromEntries(shares.map((item) => [item.userId, item.permission]))
      );
      toast.success(action === "approve" ? "已通过申请并更新授权" : "已驳回申请");
      onSaved();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "处理申请失败");
    } finally {
      setBusyRequestId(null);
    }
  }

  function setGrant(userId: number, value: string) {
    setGrants((current) => {
      const next = { ...current };
      if (value === NONE) delete next[userId];
      else next[userId] = value as NotebookPermission;
      return next;
    });
  }

  const keyword = search.trim().toLowerCase();
  const visibleUsers = users.filter(
    (item) =>
      !keyword ||
      item.name.toLowerCase().includes(keyword) ||
      item.username.toLowerCase().includes(keyword) ||
      item.department.toLowerCase().includes(keyword)
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>访问权限</DialogTitle>
          <DialogDescription>
            为「{notebook?.name ?? ""}」授权其他用户。权限逐级包含：可阅读 → 可编辑 → 可复制 → 可删除；所有被授权者均可评论。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索姓名、账号或部门"
            className="h-9"
          />

          {requests.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-600">
                待处理申请（{requests.length}）
              </div>
              <div className="max-h-40 divide-y overflow-y-auto rounded-lg border bg-amber-50/30">
                {requests.map((request) => (
                  <div
                    key={request.id}
                    className="flex items-center gap-2 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">
                        {request.name}
                        <span className="ml-2 font-normal text-muted-foreground">
                          @{request.username}
                        </span>
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        申请{PERMISSION_LABELS[request.permission]}
                        {request.message ? ` · ${request.message}` : ""}
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyRequestId !== null}
                      onClick={() => void resolveRequest(request.id, "reject")}
                    >
                      驳回
                    </Button>
                    <Button
                      size="sm"
                      disabled={busyRequestId !== null}
                      onClick={() => void resolveRequest(request.id, "approve")}
                    >
                      通过
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>已授权 {Object.keys(grants).length} 位用户</span>
            <span>你是所有者，始终拥有最高权限</span>
          </div>

          <div className="max-h-80 divide-y overflow-y-auto rounded-lg border">
            {loading ? (
              <div className="flex h-32 items-center justify-center">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : visibleUsers.length === 0 ? (
              <div className="flex h-24 items-center justify-center text-sm text-muted-foreground">
                暂无可授权的用户
              </div>
            ) : (
              visibleUsers.map((user) => (
                <div
                  key={user.id}
                  className="flex items-center gap-3 px-3 py-2.5 hover:bg-muted/40"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">
                      {user.name}
                      <span className="ml-2 font-normal text-muted-foreground">
                        @{user.username}
                      </span>
                    </div>
                    {user.department ? (
                      <div className="truncate text-xs text-muted-foreground">
                        {user.department}
                      </div>
                    ) : null}
                  </div>
                  <Select
                    value={grants[user.id] ?? NONE}
                    onValueChange={(value) => setGrant(user.id, value)}
                  >
                    <SelectTrigger className="h-8 w-28">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>不授权</SelectItem>
                      {LEVELS.map((level) => (
                        <SelectItem key={level} value={level}>
                          {PERMISSION_LABELS[level]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={() => void save()} disabled={loading || saving}>
            {saving ? <Loader2 className="animate-spin" /> : null}
            保存授权
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
