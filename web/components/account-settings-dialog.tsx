"use client";

import * as React from "react";
import { Upload } from "lucide-react";
import { toast } from "sonner";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/api";
import { useSession, type AppUser } from "@/lib/auth";
import { parseAvatar } from "@/lib/avatars";
import { cn } from "@/lib/utils";

const MAX_AVATAR_BYTES = 1024 * 1024;
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

export function AccountSettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { data, update } = useSession();
  const user = data.user;
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [draft, setDraft] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const initial = user?.name.slice(0, 1) || "用";

  React.useEffect(() => {
    if (!open || !user) return;
    setDraft(user.avatar?.startsWith("data:image/") ? user.avatar : "");
  }, [open, user]);

  async function save() {
    if (!user) return;
    setSaving(true);
    try {
      await api<AppUser>("/api/auth/avatar", {
        method: "PUT",
        body: JSON.stringify({ avatar: draft }),
      });
      await update();
      toast.success("头像已更新");
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "头像保存失败");
    } finally {
      setSaving(false);
    }
  }

  function onFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!ALLOWED_TYPES.includes(file.type)) {
      toast.error("仅支持 PNG / JPEG / GIF / WebP 图片");
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      toast.error("头像图片不能超过 1 MB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setDraft(String(reader.result ?? ""));
    reader.onerror = () => toast.error("读取图片失败");
    reader.readAsDataURL(file);
  }

  if (!user) return null;

  const preview = parseAvatar(draft);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>账户设置</DialogTitle>
          <DialogDescription>修改当前账号的头像，上传图片后保存即可生效。</DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <div className="flex items-center gap-4 rounded-lg border p-4">
            <Avatar className="size-14 rounded-xl">
              {preview.src ? <AvatarImage src={preview.src} alt="头像预览" /> : null}
              <AvatarFallback className={cn("rounded-xl text-lg font-semibold", preview.className)}>
                {preview.fallback || initial}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{user.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                @{user.username} · {user.role_name}
              </p>
              <div className="mt-2 flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => fileRef.current?.click()}
                >
                  <Upload className="mr-1.5 h-4 w-4" /> 上传图片
                </Button>
                {draft ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setDraft("")}
                  >
                    恢复默认
                  </Button>
                ) : null}
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                className="hidden"
                onChange={onFileChange}
              />
            </div>
          </div>

          <div className="rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground">
            <p>账号：{user.username}</p>
            <p>姓名：{user.name}</p>
            <p>部门：{user.department || "—"}</p>
            <p>角色：{user.role_name}</p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? "保存中…" : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
