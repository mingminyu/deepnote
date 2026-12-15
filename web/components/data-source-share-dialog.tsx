"use client";

import * as React from "react";
import { Loader2, UserRoundCheck } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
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
import { api, ApiError } from "@/lib/api";
import type { DataSourceRow, ShareableUser } from "@/lib/data-sources";

export function DataSourceShareDialog({
  open,
  onOpenChange,
  dataSource,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dataSource: DataSourceRow | null;
  onSaved: () => void;
}) {
  const [users, setUsers] = React.useState<ShareableUser[]>([]);
  const [selected, setSelected] = React.useState<Set<number>>(new Set());
  const [search, setSearch] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!open || !dataSource) return;
    let active = true;
    setLoading(true);
    setSearch("");
    Promise.all([
      api<ShareableUser[]>("/api/data-sources/shareable-users"),
      api<ShareableUser[]>(`/api/data-sources/${dataSource.id}/shares`),
    ])
      .then(([all, granted]) => {
        if (!active) return;
        setUsers(all);
        setSelected(new Set(granted.map((item) => item.id)));
      })
      .catch((error) => {
        if (active) {
          toast.error(error instanceof ApiError ? error.message : "加载可授权用户失败");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, dataSource]);

  function toggle(id: number) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function save() {
    if (!dataSource) return;
    setSaving(true);
    try {
      await api(`/api/data-sources/${dataSource.id}/shares`, {
        method: "PUT",
        body: JSON.stringify({ user_ids: Array.from(selected) }),
      });
      toast.success(`已更新「${dataSource.name}」的授权用户`);
      onOpenChange(false);
      onSaved();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "保存授权失败");
    } finally {
      setSaving(false);
    }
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
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>授权用户</DialogTitle>
          <DialogDescription>
            被授权用户可以查看并使用「{dataSource?.name ?? ""}」，但不能修改、删除或查看密码。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="relative">
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索姓名、账号或部门"
              className="h-9"
            />
          </div>

          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>已选择 {selected.size} 位用户</span>
            {dataSource ? (
              <Badge variant="secondary" className="font-normal">
                创建者：{dataSource.ownerName}
              </Badge>
            ) : null}
          </div>

          <div className="max-h-72 overflow-y-auto rounded-lg border">
            {loading ? (
              <div className="flex h-32 items-center justify-center">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : visibleUsers.length === 0 ? (
              <div className="flex h-24 items-center justify-center text-sm text-muted-foreground">
                暂无可授权的用户
              </div>
            ) : (
              <div className="divide-y">
                {visibleUsers.map((item) => (
                  <label
                    key={item.id}
                    className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-muted/50"
                  >
                    <Checkbox
                      checked={selected.has(item.id)}
                      onCheckedChange={() => toggle(item.id)}
                      aria-label={`授权给 ${item.name}`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">
                        {item.name}
                        <span className="ml-2 font-normal text-muted-foreground">
                          @{item.username}
                        </span>
                      </div>
                      {item.department ? (
                        <div className="truncate text-xs text-muted-foreground">
                          {item.department}
                        </div>
                      ) : null}
                    </div>
                    {selected.has(item.id) ? (
                      <UserRoundCheck className="h-4 w-4 shrink-0 text-primary" />
                    ) : null}
                  </label>
                ))}
              </div>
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
