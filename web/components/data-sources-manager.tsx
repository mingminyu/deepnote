"use client";

import * as React from "react";
import {
  Copy,
  Ellipsis,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  Search,
  Share2,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { DataSourceDialog } from "@/components/data-source-dialog";
import { DataSourceIcon } from "@/components/data-source-icon";
import { DataSourceShareDialog } from "@/components/data-source-share-dialog";
import { DataSourceTypeSelect } from "@/components/data-source-type-select";
import { NoAccess } from "@/components/permission-gate";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/auth";
import { DATA_SOURCE_TYPE_LABELS, type DataSourceRow } from "@/lib/data-sources";

export function DataSourcesManager() {
  const { can } = useSession();
  const canView = can("action:dataSources:view");
  const canCreate = can("action:dataSources:create");
  const canEdit = can("action:dataSources:edit");
  const canDelete = can("action:dataSources:delete");
  const canViewPassword = can("action:dataSources:view-password");
  const canShare = can("action:dataSources:share");

  const [rows, setRows] = React.useState<DataSourceRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [typeFilter, setTypeFilter] = React.useState("all");
  const [reloadKey, setReloadKey] = React.useState(0);

  const [formSource, setFormSource] = React.useState<DataSourceRow | null | undefined>(undefined);
  const [passwordTarget, setPasswordTarget] = React.useState<DataSourceRow | null>(null);
  const [passwordValue, setPasswordValue] = React.useState("");
  const [passwordLoading, setPasswordLoading] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<DataSourceRow | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [togglingId, setTogglingId] = React.useState<number | null>(null);
  const [shareTarget, setShareTarget] = React.useState<DataSourceRow | null>(null);

  const reload = React.useCallback(() => setReloadKey((value) => value + 1), []);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  React.useEffect(() => {
    if (!canView) return;
    let active = true;
    setLoading(true);
    const query = new URLSearchParams({
      search: debouncedSearch,
      type: typeFilter,
    });
    api<DataSourceRow[]>(`/api/data-sources?${query.toString()}`)
      .then((result) => {
        if (active) setRows(result);
      })
      .catch((error) => {
        if (active) {
          toast.error(error instanceof ApiError ? error.message : "加载数据源失败");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canView, debouncedSearch, typeFilter, reloadKey]);

  async function duplicateSource(row: DataSourceRow) {
    try {
      const created = await api<DataSourceRow>(
        `/api/data-sources/${row.id}/duplicate`,
        { method: "POST" }
      );
      toast.success(`已复制为「${created.name}」`);
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "复制失败");
    }
  }

  async function toggleActive(row: DataSourceRow, nextActive: boolean) {
    setTogglingId(row.id);
    try {
      const updated = await api<DataSourceRow>(
        `/api/data-sources/${row.id}/active`,
        { method: "PATCH", body: JSON.stringify({ is_active: nextActive }) }
      );
      setRows((current) =>
        current
          .map((item) => (item.id === row.id ? updated : item))
          .sort(
            (a, b) =>
              Number(b.isActive) - Number(a.isActive) ||
              b.updatedAt.localeCompare(a.updatedAt) ||
              b.id - a.id
          )
      );
      toast.success(updated.isActive ? `已启用「${row.name}」` : `已禁用「${row.name}」`);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "切换启用状态失败");
    } finally {
      setTogglingId(null);
    }
  }

  async function openPassword(row: DataSourceRow) {
    setPasswordTarget(row);
    setPasswordValue("");
    setPasswordLoading(true);
    try {
      const result = await api<{ password: string }>(`/api/data-sources/${row.id}/password`);
      setPasswordValue(result.password || "（未设置密码）");
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "读取密码失败");
      setPasswordTarget(null);
    } finally {
      setPasswordLoading(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api(`/api/data-sources/${deleteTarget.id}`, { method: "DELETE" });
      toast.success(`已删除连接「${deleteTarget.name}」`);
      setDeleteTarget(null);
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "删除失败");
    } finally {
      setDeleting(false);
    }
  }

  if (!canView) return <NoAccess />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">数据源</h1>
          <p className="text-sm text-muted-foreground">
            管理自己的数据库连接，可授权其他用户使用；供任务跑批与 Notebook SQL 单元选择
          </p>
        </div>
        {canCreate ? (
          <Button size="sm" onClick={() => setFormSource(null)}>
            <Plus className="h-4 w-4" /> 新增连接
          </Button>
        ) : null}
      </div>

      <div className="rounded-xl border bg-card shadow-sm">
        <div className="flex flex-wrap items-center gap-3 border-b p-4">
          <div className="relative w-full sm:w-72">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索名称、HOST、用户名或备注"
              className="h-9 pl-9"
            />
          </div>
          <DataSourceTypeSelect
            value={typeFilter}
            onChange={setTypeFilter}
            includeAll
            className="h-9 w-40"
          />
          <div className="ml-auto text-xs text-muted-foreground">共 {rows.length} 条连接</div>
        </div>

        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="whitespace-nowrap">连接</TableHead>
              <TableHead className="whitespace-nowrap">类型</TableHead>
              <TableHead className="whitespace-nowrap">归属</TableHead>
              <TableHead className="whitespace-nowrap">状态</TableHead>
              <TableHead className="whitespace-nowrap">HOST / 端口</TableHead>
              <TableHead className="whitespace-nowrap">用户名</TableHead>
              <TableHead className="whitespace-nowrap">其他信息</TableHead>
              <TableHead className="whitespace-nowrap">更新时间</TableHead>
              <TableHead className="whitespace-nowrap text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={9} className="h-40 text-center">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
                </TableCell>
              </TableRow>
            ) : rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="h-40 text-center text-sm text-muted-foreground">
                  暂无数据源连接
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => {
                const extras = Object.entries(row.extra ?? {});
                const actions: React.ReactNode[] = [];
                if (canCreate) {
                  actions.push(
                    <DropdownMenuItem key="duplicate" onSelect={() => void duplicateSource(row)}>
                      <Copy /> 复制为我的连接
                    </DropdownMenuItem>
                  );
                }
                if (row.canManage && canEdit) {
                  actions.push(
                    <DropdownMenuItem key="edit" onSelect={() => setFormSource(row)}>
                      <Pencil /> 编辑
                    </DropdownMenuItem>
                  );
                }
                if (row.canManage && canShare) {
                  actions.push(
                    <DropdownMenuItem key="share" onSelect={() => setShareTarget(row)}>
                      <Share2 /> 授权用户
                      {row.sharedUserIds.length ? ` (${row.sharedUserIds.length})` : ""}
                    </DropdownMenuItem>
                  );
                }
                if (row.canViewPassword && canViewPassword) {
                  actions.push(
                    <DropdownMenuItem key="password" onSelect={() => void openPassword(row)}>
                      <KeyRound /> 查看密码
                    </DropdownMenuItem>
                  );
                }
                if (row.canManage && canDelete) {
                  if (actions.length) actions.push(<DropdownMenuSeparator key="separator" />);
                  actions.push(
                    <DropdownMenuItem
                      key="delete"
                      className="text-destructive focus:text-destructive"
                      onSelect={() => setDeleteTarget(row)}
                    >
                      <Trash2 /> 删除
                    </DropdownMenuItem>
                  );
                }
                return (
                  <TableRow
                    key={row.id}
                    className={row.isActive ? undefined : "opacity-60"}
                  >
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <DataSourceIcon type={row.type} />
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium" title={row.name}>
                            {row.name}
                          </div>
                          {row.description ? (
                            <div className="truncate text-xs text-muted-foreground" title={row.description}>
                              {row.description}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="font-normal">
                        {DATA_SOURCE_TYPE_LABELS[row.type] ?? row.type}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {row.isOwner ? (
                        <Badge variant="default" className="font-normal">我创建的</Badge>
                      ) : (
                        <div className="text-xs">
                          <div className="text-foreground">{row.ownerName}</div>
                          <div className="text-muted-foreground">共享给我</div>
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {row.canManage && canEdit ? (
                        <div className="flex items-center gap-2">
                          <Switch
                            checked={row.isActive}
                            disabled={togglingId === row.id}
                            onCheckedChange={(checked) => void toggleActive(row, checked)}
                            aria-label={row.isActive ? "禁用该连接" : "启用该连接"}
                          />
                          <span className="text-xs text-muted-foreground">
                            {row.isActive ? "已启用" : "已禁用"}
                          </span>
                        </div>
                      ) : (
                        <Badge
                          variant={row.isActive ? "secondary" : "outline"}
                          className="font-normal"
                        >
                          {row.isActive ? "已启用" : "已禁用"}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="font-mono text-xs">{row.host}</div>
                      <div className="text-xs text-muted-foreground">端口 {row.port}</div>
                    </TableCell>
                    <TableCell>
                      <span className="text-sm text-muted-foreground">{row.username || "—"}</span>
                    </TableCell>
                    <TableCell>
                      {extras.length === 0 ? (
                        <span className="text-sm text-muted-foreground">—</span>
                      ) : (
                        <div className="flex max-w-56 flex-wrap gap-1">
                          {extras.slice(0, 2).map(([key, value]) => (
                            <Badge key={key} variant="outline" className="font-mono text-[11px]">
                              {key}={value || "—"}
                            </Badge>
                          ))}
                          {extras.length > 2 ? (
                            <Badge variant="outline" className="text-[11px]">
                              +{extras.length - 2}
                            </Badge>
                          ) : null}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <span className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                        {row.updatedAt.replace("T", " ")}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      {actions.length ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-8 w-8">
                              <Ellipsis className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-40">
                            <DropdownMenuLabel>连接操作</DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            {actions}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <DataSourceDialog
        open={formSource !== undefined}
        onOpenChange={(open) => {
          if (!open) setFormSource(undefined);
        }}
        dataSource={formSource ?? null}
        onSaved={reload}
      />

      <DataSourceShareDialog
        open={shareTarget !== null}
        onOpenChange={(open) => {
          if (!open) setShareTarget(null);
        }}
        dataSource={shareTarget}
        onSaved={reload}
      />

      <Dialog
        open={passwordTarget !== null}
        onOpenChange={(open) => {
          if (!open) setPasswordTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>查看连接密码</DialogTitle>
            <DialogDescription>{passwordTarget?.name ?? ""}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <Input
              value={passwordLoading ? "" : passwordValue}
              readOnly
              className="font-mono"
              placeholder="读取中…"
            />
            <Button
              variant="outline"
              size="icon"
              disabled={passwordLoading}
              onClick={() => {
                void navigator.clipboard.writeText(passwordValue);
                toast.success("已复制密码");
              }}
              aria-label="复制密码"
            >
              <Copy />
            </Button>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPasswordTarget(null)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>确认删除</DialogTitle>
            <DialogDescription>
              将删除连接「{deleteTarget?.name ?? ""}」，此操作不可恢复。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={() => void confirmDelete()}
              disabled={deleting}
            >
              {deleting ? <Loader2 className="animate-spin" /> : null}
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
