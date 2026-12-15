"use client";

import * as React from "react";
import { Eye, EyeOff, Loader2, Plus, Trash2 } from "lucide-react";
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
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { DataSourceTypeSelect } from "@/components/data-source-type-select";
import { api, ApiError } from "@/lib/api";
import {
  defaultPortFor,
  type DataSourceRow,
  type DataSourceType,
} from "@/lib/data-sources";

interface KvRow {
  rowId: number;
  key: string;
  value: string;
}

export function DataSourceDialog({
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
  const [name, setName] = React.useState("");
  const [type, setType] = React.useState<DataSourceType>("impala");
  const [host, setHost] = React.useState("");
  const [port, setPort] = React.useState<number>(defaultPortFor("impala"));
  const [username, setUsername] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [isActive, setIsActive] = React.useState(true);
  const [kvRows, setKvRows] = React.useState<KvRow[]>([]);
  const [showPassword, setShowPassword] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const nextRowId = React.useRef(1);

  // Reset the form every time the dialog opens so edits never leak into a
  // subsequent "new connection" form.
  React.useEffect(() => {
    if (!open) return;
    const nextType = dataSource?.type ?? "impala";
    setName(dataSource?.name ?? "");
    setType(nextType);
    setHost(dataSource?.host ?? "");
    setPort(dataSource?.port ?? defaultPortFor(nextType));
    setUsername(dataSource?.username ?? "");
    setPassword("");
    setDescription(dataSource?.description ?? "");
    setIsActive(dataSource?.isActive ?? true);
    setKvRows(
      Object.entries(dataSource?.extra ?? {}).map(([key, value]) => ({
        rowId: nextRowId.current++,
        key,
        value,
      }))
    );
    setShowPassword(false);
  }, [open, dataSource]);

  function updateKv(rowId: number, field: "key" | "value", value: string) {
    setKvRows((rows) =>
      rows.map((row) => (row.rowId === rowId ? { ...row, [field]: value } : row))
    );
  }

  function changeType(nextType: DataSourceType) {
    setType(nextType);
    if (!dataSource) setPort(defaultPortFor(nextType));
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim() || !host.trim()) {
      toast.error("请填写连接名称和 HOST");
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      toast.error("端口号需为 1 - 65535 之间的整数");
      return;
    }
    const filled = kvRows.filter((row) => row.key.trim());
    const keys = filled.map((row) => row.key.trim());
    if (new Set(keys).size !== keys.length) {
      toast.error("其他信息的 Key 不能重复");
      return;
    }

    const payload = {
      name: name.trim(),
      type,
      host: host.trim(),
      port,
      username: username.trim(),
      password,
      description: description.trim(),
      is_active: isActive,
      extra: filled.map((row) => ({ key: row.key.trim(), value: row.value })),
    };

    setSaving(true);
    try {
      if (dataSource) {
        await api(`/api/data-sources/${dataSource.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        toast.success("连接已更新");
      } else {
        await api("/api/data-sources", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        toast.success("连接已创建");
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
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{dataSource ? "编辑数据源" : "新增数据源"}</DialogTitle>
          <DialogDescription>
            定义 Impala / Hive 连接信息，保存后可供任务跑批与 Notebook SQL 单元选择。
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="ds-name">
                连接名称 <span className="text-destructive">*</span>
              </Label>
              <Input
                id="ds-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="例如： Impala 生产集群"
                maxLength={64}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ds-type">数据库类型</Label>
              <DataSourceTypeSelect
                id="ds-type"
                value={type}
                onChange={(value) => changeType(value as DataSourceType)}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
            <div className="space-y-2">
              <Label htmlFor="ds-host">
                HOST <span className="text-destructive">*</span>
              </Label>
              <Input
                id="ds-host"
                value={host}
                onChange={(event) => setHost(event.target.value)}
                placeholder="例如： 172.19.255.36"
                maxLength={255}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ds-port">端口号</Label>
              <Input
                id="ds-port"
                type="number"
                min={1}
                max={65535}
                value={port || ""}
                onChange={(event) => setPort(Number(event.target.value))}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="ds-username">用户名</Label>
              <Input
                id="ds-username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="例如： yumingmin"
                maxLength={128}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ds-password">密码</Label>
              <div className="relative">
                <Input
                  id="ds-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={dataSource ? "留空表示不修改" : "连接密码"}
                  className="pr-10"
                  maxLength={500}
                  autoComplete="new-password"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute right-0 top-0 h-full w-10 text-muted-foreground"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? "隐藏密码" : "显示密码"}
                >
                  {showPassword ? <EyeOff /> : <Eye />}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">密码加密存储，列表接口不会返回明文。</p>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="ds-description">备注</Label>
            <Input
              id="ds-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="选填，例如：生产环境 / 只读账号"
              maxLength={500}
            />
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border px-3 py-3">
            <div className="space-y-0.5">
              <Label htmlFor="ds-active">启用该连接</Label>
              <p className="text-xs text-muted-foreground">
                关闭后不会出现在任务跑批与 Notebook SQL 的数据源选项中
              </p>
            </div>
            <Switch
              id="ds-active"
              checked={isActive}
              onCheckedChange={setIsActive}
              className="shrink-0"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>其他信息</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setKvRows((rows) => [
                    ...rows,
                    { rowId: nextRowId.current++, key: "", value: "" },
                  ])
                }
              >
                <Plus /> 添加一项
              </Button>
            </div>
            <div className="space-y-2">
              {kvRows.length === 0 ? (
                <p className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
                  暂无额外参数，例如 database、queue、authType 等
                </p>
              ) : (
                kvRows.map((row) => (
                  <div key={row.rowId} className="flex items-center gap-2">
                    <Input
                      value={row.key}
                      onChange={(event) => updateKv(row.rowId, "key", event.target.value)}
                      placeholder="Key"
                      className="w-1/3"
                      maxLength={64}
                      aria-label="参数 Key"
                    />
                    <Input
                      value={row.value}
                      onChange={(event) => updateKv(row.rowId, "value", event.target.value)}
                      placeholder="Value"
                      className="flex-1"
                      maxLength={500}
                      aria-label="参数 Value"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                      onClick={() =>
                        setKvRows((rows) => rows.filter((item) => item.rowId !== row.rowId))
                      }
                      aria-label="删除该参数"
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ))
              )}
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="animate-spin" /> : null}
              {dataSource ? "保存修改" : "创建连接"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
