"use client";

import * as React from "react";
import { Loader2, RotateCcw } from "lucide-react";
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
import { PermissionEditor } from "@/components/permission-editor";
import { api, ApiError } from "@/lib/api";

type PermissionResponse = {
  roleCode: string;
  roleName: string;
  rolePermissions: string[];
  overrides: Record<string, "grant" | "deny">;
  effective: string[];
};

export function UserPermissionsDialog({
  open,
  onOpenChange,
  userId,
  userName,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: number | null;
  userName: string;
  onSaved: () => void;
}) {
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [effective, setEffective] = React.useState<string[]>([]);
  const [baseline, setBaseline] = React.useState<string[]>([]);
  const [isAdmin, setIsAdmin] = React.useState(false);

  React.useEffect(() => {
    if (!open || userId === null) return;
    setLoading(true);
    api<PermissionResponse>(`/api/users/${userId}/permissions`)
      .then((result) => {
        setEffective(result.effective);
        setBaseline(result.rolePermissions);
        setIsAdmin(result.roleCode === "admin");
      })
      .catch((error) =>
        toast.error(error instanceof ApiError ? error.message : "加载权限失败")
      )
      .finally(() => setLoading(false));
  }, [open, userId]);

  async function save(reset = false) {
    if (userId === null) return;
    setSaving(true);
    try {
      let body: { reset: boolean; overrides?: Record<string, "grant" | "deny"> } = {
        reset,
      };
      if (!reset) {
        const overrides: Record<string, "grant" | "deny"> = {};
        const base = new Set(baseline);
        const current = new Set(effective);
        new Set([...base, ...current]).forEach((key) => {
          if (base.has(key) !== current.has(key)) {
            overrides[key] = current.has(key) ? "grant" : "deny";
          }
        });
        body = { reset: false, overrides };
      }
      await api(`/api/users/${userId}/permissions`, {
        method: "PUT",
        body: JSON.stringify(body),
      });
      toast.success(reset ? "已重置为角色默认权限" : "权限已保存");
      onSaved();
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "保存权限失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>权限管理 · {userName}</DialogTitle>
          <DialogDescription>
            权限 = 角色默认 + 个人覆盖；带「覆盖」标记的项与角色默认不同。
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载中…
          </div>
        ) : isAdmin ? (
          <div className="rounded-lg border bg-muted/40 p-6 text-center text-sm text-muted-foreground">
            管理员始终拥有全部菜单与操作权限，无需单独配置。
          </div>
        ) : (
          <PermissionEditor
            value={effective}
            onChange={setEffective}
            baseline={baseline}
          />
        )}

        {!isAdmin && !loading ? (
          <DialogFooter className="sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              onClick={() => void save(true)}
              disabled={saving}
            >
              <RotateCcw className="h-4 w-4" /> 重置为角色默认
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                取消
              </Button>
              <Button type="button" onClick={() => void save()} disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                保存权限
              </Button>
            </div>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
