"use client";

import * as React from "react";
import {
  Ban,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Code2,
  History,
  Layers3,
  Loader2,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Star,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { CollapsibleSql } from "@/components/collapsible-sql";
import { FeatureGroupBuildDialog } from "@/components/feature-group-build-dialog";
import { FeatureGroupDialog } from "@/components/feature-group-dialog";
import { FeatureGroupPermissionDialog } from "@/components/feature-group-permission-dialog";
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError } from "@/lib/api";
import { useSession } from "@/lib/auth";
import {
  deleteFeatureGroup,
  listFeatureCategories,
  listFeatureGroups,
  toggleFeatureGroupActive,
  toggleFeatureGroupFavorite,
  updateFeatureGroupSchedule,
  type FeatureGroup,
  type FeatureCategory,
} from "@/lib/features";

function scheduleLabel(group: FeatureGroup): string {
  if (!group.scheduleEnabled) return "未开启";
  if (group.scheduleType === "interval") return `每 ${group.scheduleIntervalMinutes} 分钟`;
  if (group.scheduleType === "weekly") {
    const names = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];
    return `每周 ${names[group.scheduleWeekday] || ""} ${group.scheduleTime}`;
  }
  return `每天 ${group.scheduleTime}`;
}

function statusLabel(status: string): { text: string; className: string } {
  if (status === "success") return { text: "成功", className: "text-emerald-600" };
  if (status === "partial") return { text: "部分", className: "text-amber-600" };
  if (status === "failed") return { text: "失败", className: "text-rose-600" };
  return { text: "—", className: "text-slate-400" };
}

/** 高亮文本中匹配搜索词的部分。 */
function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded bg-amber-200 px-0.5 text-inherit">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  );
}

export type FeatureNavigateTarget = "logs" | "backfill";

interface Props {
  /** Navigate to the unified run-records view, optionally focusing a group. */
  onNavigate?: (target: FeatureNavigateTarget, groupId?: number) => void;
}

export function FeatureGroupManager({ onNavigate }: Props) {
  const { can } = useSession();
  const canView = can("action:features:view");
  const canCreate = can("action:features:create");

  const [rows, setRows] = React.useState<FeatureGroup[]>([]);
  const [expanded, setExpanded] = React.useState<Set<number>>(new Set());
  const [categories, setCategories] = React.useState<FeatureCategory[]>([]);
  const [search, setSearch] = React.useState("");
  const [debounced, setDebounced] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [reloadKey, setReloadKey] = React.useState(0);

  // Filters
  const [filterCategory, setFilterCategory] = React.useState("all");
  const [filterGrain, setFilterGrain] = React.useState("all");
  const [filterStatus, setFilterStatus] = React.useState("all");
  const [onlyFavorite, setOnlyFavorite] = React.useState(false);

  const [formOpen, setFormOpen] = React.useState(false);
  const [editId, setEditId] = React.useState<number | null>(null);
  const [buildGroup, setBuildGroup] = React.useState<FeatureGroup | null>(null);
  const [permissionGroup, setPermissionGroup] = React.useState<FeatureGroup | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<FeatureGroup | null>(null);
  const [sqlGroup, setSqlGroup] = React.useState<FeatureGroup | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const reload = React.useCallback(() => setReloadKey((v) => v + 1), []);

  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  React.useEffect(() => {
    if (!canView) return;
    let active = true;
    setLoading(true);
    listFeatureGroups(debounced)
      .then((data) => { if (active) setRows(data); })
      .catch((error) => {
        if (active) toast.error(error instanceof ApiError ? error.message : "加载特征组失败");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [canView, debounced, reloadKey]);

  React.useEffect(() => {
    listFeatureCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
  }, [reloadKey]);

  // 搜索命中组内特征名时，自动展开该组以展示匹配的特征。
  React.useEffect(() => {
    const q = debounced.trim().toLowerCase();
    if (!q) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const g of rows) {
        if (g.variables.some((v) => v.name.toLowerCase().includes(q)) && !next.has(g.id)) {
          next.add(g.id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [rows, debounced]);

  const visibleRows = React.useMemo(() => {
    return rows.filter((g) => {
      if (onlyFavorite && !g.isFavorite) return false;
      if (filterCategory !== "all" && (g.category || "") !== filterCategory) return false;
      if (filterGrain !== "all" && g.grain !== filterGrain) return false;
      if (filterStatus !== "all" && (g.lastBuildStatus || "none") !== filterStatus) return false;
      return true;
    });
  }, [rows, onlyFavorite, filterCategory, filterGrain, filterStatus]);

  function resetFilters() {
    setSearch("");
    setFilterCategory("all");
    setFilterGrain("all");
    setFilterStatus("all");
    setOnlyFavorite(false);
  }

  async function toggleSchedule(group: FeatureGroup) {
    try {
      const updated = await updateFeatureGroupSchedule(group.id, { enabled: !group.scheduleEnabled });
      toast.success(updated.scheduleEnabled ? "已开启调度" : "已关闭调度");
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "操作失败");
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteFeatureGroup(deleteTarget.id);
      toast.success("已删除特征组及其变量");
      setDeleteTarget(null);
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "删除失败");
    } finally {
      setDeleting(false);
    }
  }

  async function handleFavorite(group: FeatureGroup) {
    try {
      const result = await toggleFeatureGroupFavorite(group.id);
      toast.success(result.isFavorite ? "已加入收藏" : "已取消收藏");
      setRows((current) =>
        current.map((item) => item.id === group.id ? { ...item, isFavorite: result.isFavorite } : item)
      );
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "操作失败");
    }
  }

  async function handleToggleActive(group: FeatureGroup) {
    try {
      const updated = await toggleFeatureGroupActive(group.id);
      toast.success(updated.isActive ? "已启用特征组" : "已禁用特征组");
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "操作失败");
    }
  }

  const canRunGroup = (g: FeatureGroup) => g.canRun !== false;
  const canEditGroup = (g: FeatureGroup) => g.canEdit !== false;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 pt-2">
        <div className="relative w-56">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            className="pl-8"
            placeholder="搜索特征组名称 / 说明 / 特征名"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <Select value={filterCategory} onValueChange={setFilterCategory}>
          <SelectTrigger className="w-32"><SelectValue placeholder="特征组分类" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部分类</SelectItem>
            {categories.map((c) => (
              <SelectItem key={c.id} value={c.name}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={filterGrain} onValueChange={setFilterGrain}>
          <SelectTrigger className="w-28"><SelectValue placeholder="数据粒度" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部粒度</SelectItem>
            <SelectItem value="user">用户</SelectItem>
            <SelectItem value="loan">借据</SelectItem>
          </SelectContent>
        </Select>
        <Select value={filterStatus} onValueChange={setFilterStatus}>
          <SelectTrigger className="w-28"><SelectValue placeholder="执行状态" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部状态</SelectItem>
            <SelectItem value="success">成功</SelectItem>
            <SelectItem value="partial">部分</SelectItem>
            <SelectItem value="failed">失败</SelectItem>
            <SelectItem value="none">未运行</SelectItem>
          </SelectContent>
        </Select>
        <Button
          variant={onlyFavorite ? "secondary" : "outline"}
          size="sm"
          className={onlyFavorite ? "border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100" : ""}
          onClick={() => setOnlyFavorite((v) => !v)}
        >
          <Star className={`mr-1 h-3.5 w-3.5 ${onlyFavorite ? "fill-amber-400 text-amber-500" : ""}`} />
          我的收藏
        </Button>
        <Button variant="ghost" size="sm" onClick={resetFilters}>重置</Button>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => onNavigate?.("logs")}>
            <History className="mr-1 h-3.5 w-3.5" /> 运行记录
          </Button>
          {canCreate && (
            <Button size="sm" onClick={() => { setEditId(null); setFormOpen(true); }}>
              <Plus className="mr-1.5 h-4 w-4" /> 新建特征组
            </Button>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border bg-white">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50/80">
                <TableHead className="w-9" />
                <TableHead className="whitespace-nowrap">特征组ID</TableHead>
                <TableHead className="whitespace-nowrap">特征组名</TableHead>
                <TableHead className="whitespace-nowrap">特征组描述</TableHead>
                <TableHead className="whitespace-nowrap">特征组分类</TableHead>
                <TableHead className="whitespace-nowrap">数据粒度</TableHead>
                <TableHead className="whitespace-nowrap">调度时间</TableHead>
                <TableHead className="whitespace-nowrap">最近运行时间</TableHead>
                <TableHead className="whitespace-nowrap">最近运行状态</TableHead>
                <TableHead className="whitespace-nowrap">最近更新时间</TableHead>
                <TableHead className="whitespace-nowrap">创建人</TableHead>
                <TableHead className="whitespace-nowrap text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={12} className="h-32 text-center text-sm text-slate-400">
                    <Loader2 className="mr-1.5 inline h-4 w-4 animate-spin" /> 加载中…
                  </TableCell>
                </TableRow>
              ) : visibleRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={12} className="h-32 text-center text-sm text-slate-400">
                    暂无特征组
                  </TableCell>
                </TableRow>
              ) : (
                visibleRows.map((group) => {
                  const isOpen = expanded.has(group.id);
                  const st = statusLabel(group.lastBuildStatus || "");
                  return (
                    <React.Fragment key={group.id}>
                      <TableRow className={`group ${group.isActive ? "" : "opacity-60"}`}>
                        <TableCell>
                          <button
                            type="button"
                            className="flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                            onClick={() =>
                              setExpanded((prev) => {
                                const next = new Set(prev);
                                if (next.has(group.id)) next.delete(group.id);
                                else next.add(group.id);
                                return next;
                              })
                            }
                            aria-label={isOpen ? "收起特征" : "展开特征"}
                          >
                            {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          </button>
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs text-slate-500">{group.id}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <Layers3 className="h-4 w-4 shrink-0 text-violet-600" />
                            <span className="max-w-[160px] truncate font-medium text-slate-800" title={group.name}>{group.name}</span>
                          </div>
                        </TableCell>
                        <TableCell className="max-w-[220px]">
                          <span className="block truncate text-sm text-slate-600" title={group.description}>
                            {group.description || "—"}
                          </span>
                        </TableCell>
                        <TableCell>
                          {group.category ? (
                            <Badge variant="outline" className="whitespace-nowrap">{group.category}</Badge>
                          ) : (
                            <span className="text-sm text-slate-400">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <span className="text-xs text-slate-700">
                            {group.grain === "loan" ? "借据" : "用户"}
                          </span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              className="h-3.5 w-3.5 accent-emerald-600"
                              checked={group.scheduleEnabled}
                              disabled={!canEditGroup(group)}
                              onChange={() => void toggleSchedule(group)}
                              aria-label="切换调度"
                            />
                            <span className={`text-xs ${group.scheduleEnabled ? "text-emerald-700" : "text-slate-400"}`}>
                              {scheduleLabel(group)}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <span className="text-xs text-slate-500">
                            {group.lastBuildAt ? new Date(group.lastBuildAt).toLocaleString("zh-CN", { hour12: false }) : "—"}
                          </span>
                        </TableCell>
                        <TableCell>
                          {group.lastBuildStatus ? (
                            <Badge variant="outline" className={st.className}>{st.text}</Badge>
                          ) : (
                            <span className="text-sm text-slate-400">—</span>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <span className="text-xs text-slate-500">
                            {group.updatedAt ? new Date(group.updatedAt).toLocaleString("zh-CN", { hour12: false }) : "—"}
                          </span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <span className="text-xs text-slate-600">{group.ownerName || "—"}</span>
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-0.5">
                            {canRunGroup(group) && (
                              <Button variant="ghost" size="icon" className="h-7 w-7 text-emerald-600" title="运行" onClick={() => setBuildGroup(group)}>
                                <Play className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            {canEditGroup(group) && (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                title="编辑"
                                onClick={() => { setEditId(group.id); setFormOpen(true); }}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              title={group.isFavorite ? "取消收藏" : "加入收藏"}
                              onClick={() => void handleFavorite(group)}
                            >
                              <Star className={`h-3.5 w-3.5 ${group.isFavorite ? "fill-amber-400 text-amber-500" : "text-slate-400"}`} />
                            </Button>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" className="h-7 w-7" title="更多操作">
                                  <MoreHorizontal className="h-4 w-4" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-40">
                                <DropdownMenuItem onSelect={() => setPermissionGroup(group)}>
                                  <ShieldCheck className="mr-2 h-3.5 w-3.5" /> 授权管理
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => setSqlGroup(group)}>
                                  <Code2 className="mr-2 h-3.5 w-3.5" /> 查看SQL
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => onNavigate?.("backfill", group.id)}>
                                  <History className="mr-2 h-3.5 w-3.5" /> 历史分区
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => onNavigate?.("logs", group.id)}>
                                  <CalendarClock className="mr-2 h-3.5 w-3.5" /> 执行日志
                                </DropdownMenuItem>
                                {canEditGroup(group) && (
                                  <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem onSelect={() => void handleToggleActive(group)}>
                                      <Ban className="mr-2 h-3.5 w-3.5" /> {group.isActive ? "禁用" : "启用"}
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      className="text-rose-600 focus:text-rose-700"
                                      onSelect={() => setDeleteTarget(group)}
                                    >
                                      <Trash2 className="mr-2 h-3.5 w-3.5" /> 删除
                                    </DropdownMenuItem>
                                  </>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </TableCell>
                      </TableRow>
                      {isOpen && (
                        <TableRow className="bg-slate-50/60">
                          <TableCell colSpan={12} className="px-6 py-3">
                            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-500">
                              <CalendarClock className="h-3.5 w-3.5" /> 组内特征（{group.variables.length}）
                            </div>
                            {group.variables.length === 0 ? (
                              <p className="py-2 text-xs text-slate-400">该特征组暂无特征</p>
                            ) : (
                              <Table className="rounded-md border bg-white">
                                <TableHeader>
                                  <TableRow className="bg-white">
                                    <TableHead className="whitespace-nowrap">特征ID</TableHead>
                                    <TableHead className="whitespace-nowrap">特征名</TableHead>
                                    <TableHead className="whitespace-nowrap">数据类型</TableHead>
                                    <TableHead className="whitespace-nowrap">特征描述</TableHead>
                                    <TableHead className="whitespace-nowrap">特征分类</TableHead>
                                  </TableRow>
                                </TableHeader>
                                <TableBody>
                                  {group.variables.map((variable) => (
                                    <TableRow key={variable.id}>
                                      <TableCell className="whitespace-nowrap font-mono text-xs text-slate-500">{variable.id}</TableCell>
                                      <TableCell className="font-medium text-slate-700">
                                        <Highlight text={variable.name} query={debounced} />
                                      </TableCell>
                                      <TableCell>
                                        <Badge variant="secondary" className="font-mono text-[10px]">{variable.dataType || "STRING"}</Badge>
                                      </TableCell>
                                      <TableCell className="max-w-[360px]">
                                        <span className="block truncate text-sm text-slate-500" title={variable.description}>
                                          {variable.description || "—"}
                                        </span>
                                      </TableCell>
                                      <TableCell>
                                        {variable.category ? (
                                          <Badge variant="outline">{variable.category}</Badge>
                                        ) : (
                                          <span className="text-sm text-slate-400">—</span>
                                        )}
                                      </TableCell>
                                    </TableRow>
                                  ))}
                                </TableBody>
                              </Table>
                            )}
                          </TableCell>
                        </TableRow>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      <FeatureGroupDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        groupId={editId}
        categories={categories}
        onSaved={reload}
      />
      <FeatureGroupBuildDialog
        open={buildGroup !== null}
        onOpenChange={(open) => { if (!open) setBuildGroup(null); }}
        group={buildGroup}
        onBuilt={reload}
      />
      <FeatureGroupPermissionDialog
        open={permissionGroup !== null}
        onOpenChange={(open) => { if (!open) setPermissionGroup(null); }}
        group={permissionGroup}
        onSaved={reload}
      />

      <Dialog open={sqlGroup !== null} onOpenChange={(open) => { if (!open) setSqlGroup(null); }}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>加工 SQL · {sqlGroup?.name ?? ""}</DialogTitle>
            <DialogDescription>该特征组共享的加工 SQL，用于生成组内全部变量。</DialogDescription>
          </DialogHeader>
          {sqlGroup && (
            <div className="py-2">
              <CollapsibleSql
                sql={sqlGroup.sqlText}
                label="加工 SQL"
                className="max-w-none"
                defaultOpen
              />
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={deleteTarget !== null} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>删除特征组</DialogTitle>
            <DialogDescription>
              删除「{deleteTarget?.name}」会同时删除组内全部变量及其构建记录，此操作不可撤销。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>取消</Button>
            <Button variant="destructive" disabled={deleting} onClick={() => void handleDelete()}>
              {deleting && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
