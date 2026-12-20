"use client";

import * as React from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Boxes,
  CalendarClock,
  CheckCircle2,
  Copy,
  Database,
  Hammer,
  Layers3,
  Loader2,
  Pencil,
  Plus,
  Search,
  Settings2,
  Trash2,
  Zap,
} from "lucide-react";
import { toast } from "sonner";

import { FeatureBatchBuildDialog } from "@/components/feature-batch-build-dialog";
import { FeatureBuildDialog } from "@/components/feature-build-dialog";
import { FeatureCategoryDialog } from "@/components/feature-category-dialog";
import { FeatureDialog } from "@/components/feature-dialog";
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
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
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
import { Switch } from "@/components/ui/switch";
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
  deleteFeature,
  duplicateFeature,
  getFeatureStats,
  listFeatureCategories,
  listFeatureSubcategories,
  listFeatures,
  patchFeature,
  updateFeatureSchedule,
  type Feature,
  type FeatureCategory,
  type FeatureStats,
  type FeatureSubcategory,
  type ScheduleType,
} from "@/lib/features";

type SortKey = "name" | "category" | "lastBuildAt" | "nextRunAt" | "default";
type ColumnKey =
  | "category"
  | "subcategory"
  | "groupName"
  | "dimensions"
  | "dataSourceName"
  | "valueColumn"
  | "dataType"
  | "targetTable"
  | "batchDate"
  | "isActive"
  | "schedule"
  | "lastBuildStatus"
  | "lastBuildAt"
  | "ownerName"
  | "description";

interface ColumnDef {
  key: ColumnKey;
  label: string;
  visibleByDefault: boolean;
  required?: boolean;
}

const PIN_WIDTH = { name: 220 } as const;
const COLUMNS: ColumnDef[] = [
  { key: "category", label: "分类", visibleByDefault: true },
  { key: "subcategory", label: "子类", visibleByDefault: true },
  { key: "groupName", label: "特征组", visibleByDefault: true },
  { key: "dimensions", label: "数据维度", visibleByDefault: true },
  { key: "description", label: "说明", visibleByDefault: true, required: true },
  { key: "dataSourceName", label: "数据源", visibleByDefault: true },
  { key: "valueColumn", label: "值列", visibleByDefault: false },
  { key: "dataType", label: "数据类型", visibleByDefault: true },
  { key: "targetTable", label: "标签表", visibleByDefault: false },
  { key: "batchDate", label: "默认批次", visibleByDefault: false },
  { key: "isActive", label: "状态", visibleByDefault: true },
  { key: "schedule", label: "调度", visibleByDefault: true },
  { key: "lastBuildStatus", label: "构建结果", visibleByDefault: true },
  { key: "lastBuildAt", label: "最近构建", visibleByDefault: true },
  { key: "ownerName", label: "创建人", visibleByDefault: false },
];

function pinStyle(width: number): React.CSSProperties {
  return { left: 0, width, minWidth: width, maxWidth: width };
}
const PIN_TH = "sticky left-0 z-30 border-r border-slate-100 bg-slate-50";
const PIN_TD = "sticky left-0 z-20 border-r border-slate-100 bg-white group-hover:bg-slate-50";

const EMPTY_STATS: FeatureStats = {
  total: 0, active: 0, inactive: 0, scheduled: 0,
  buildTotal: 0, buildSuccess: 0, successRate: 0,
};

function scheduleLabel(row: Feature): string {
  if (!row.scheduleEnabled) return "未开启";
  if (row.scheduleType === "interval") return `每 ${row.scheduleIntervalMinutes} 分钟`;
  if (row.scheduleType === "weekly") {
    const names = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];
    return `每周 ${names[row.scheduleWeekday] || ""} ${row.scheduleTime}`;
  }
  return `每天 ${row.scheduleTime}`;
}

/** Inline editors for the visible list columns. */
function FeatureCellEditor({
  feature,
  column,
  value,
  mode = "text",
  options,
  onSaved,
}: {
  feature: Feature;
  column: "category" | "subcategory" | "description" | "batch_date";
  value: string;
  mode?: "text" | "select";
  options?: { value: string; label: string }[];
  onSaved: (updated: Feature) => void;
}) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(value);
  const [saving, setSaving] = React.useState(false);
  const doneRef = React.useRef(false);

  React.useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  async function save(next: string) {
    if (doneRef.current) return;
    if (next.trim() === value) {
      doneRef.current = true;
      setEditing(false);
      return;
    }
    doneRef.current = true;
    setSaving(true);
    try {
      const updated = await patchFeature(feature.id, { [column]: next });
      onSaved(updated);
      setEditing(false);
      toast.success("已保存");
    } catch (error) {
      doneRef.current = false;
      toast.error(error instanceof ApiError ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  if (editing) {
    if (mode === "select") {
      return (
        <div className="flex items-center gap-1">
          <Select
            value={draft || "__none__"}
            onValueChange={(v) => {
              const next = v === "__none__" ? "" : v;
              setDraft(next);
              void save(next);
            }}
          >
            <SelectTrigger className="h-7 w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">未分类</SelectItem>
              {options?.map((item) => (
                <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <button
            type="button"
            title="取消"
            className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-100"
            onClick={() => {
              doneRef.current = true;
              setEditing(false);
            }}
          >
            ×
          </button>
        </div>
      );
    }
    return (
      <div className="flex items-center gap-1">
        <Input
          autoFocus
          value={draft}
          disabled={saving}
          className="h-7 text-xs"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void save(draft);
            if (event.key === "Escape") {
              doneRef.current = true;
              setEditing(false);
            }
          }}
        />
        <button
          type="button"
          title="保存"
          disabled={saving}
          className="shrink-0 rounded p-0.5 text-emerald-600 hover:bg-emerald-50"
          onClick={() => void save(draft)}
        >
          ✓
        </button>
        <button
          type="button"
          title="取消"
          className="shrink-0 rounded p-0.5 text-slate-400 hover:bg-slate-100"
          onClick={() => {
            doneRef.current = true;
            setEditing(false);
          }}
        >
          ×
        </button>
      </div>
    );
  }

  return (
    <div className="group/cell relative flex min-h-6 items-center gap-1">
      <span className="min-w-0 flex-1 truncate text-sm text-slate-600" title={value || undefined}>
        {value || "—"}
      </span>
      <button
        type="button"
        title="点击编辑"
        className="shrink-0 rounded p-0.5 text-slate-400 opacity-0 transition group-hover/cell:opacity-100 hover:text-emerald-600"
        onClick={() => {
          doneRef.current = false;
          setDraft(value);
          setEditing(true);
        }}
      >
        <Pencil className="h-3 w-3" />
      </button>
    </div>
  );
}

export function FeatureManager() {
  const { can } = useSession();
  const canView = can("action:features:view");
  const canCreate = can("action:features:create");
  const canEdit = can("action:features:edit");
  const canDelete = can("action:features:delete");
  const canBuild = can("action:features:build");

  const [rows, setRows] = React.useState<Feature[]>([]);
  const [categories, setCategories] = React.useState<FeatureCategory[]>([]);
  const [subcategories, setSubcategories] = React.useState<FeatureSubcategory[]>([]);
  const [stats, setStats] = React.useState<FeatureStats>(EMPTY_STATS);
  const [search, setSearch] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [category, setCategory] = React.useState("all");
  const [subcategory, setSubcategory] = React.useState("all");
  const [active, setActive] = React.useState("");
  const [dimension, setDimension] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [reloadKey, setReloadKey] = React.useState(0);

  const [sort, setSort] = React.useState<{ key: SortKey; desc: boolean } | null>(null);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);
  const [visible, setVisible] = React.useState<Record<string, boolean>>(() =>
    Object.fromEntries(COLUMNS.map((col) => [col.key, col.visibleByDefault]))
  );
  const [selected, setSelected] = React.useState<Set<number>>(new Set());

  const [formOpen, setFormOpen] = React.useState(false);
  const [formFeatureId, setFormFeatureId] = React.useState<number | null>(null);
  const [categoryDialogOpen, setCategoryDialogOpen] = React.useState(false);
  const [buildFeature, setBuildFeature] = React.useState<Feature | null>(null);
  const [batchBuildOpen, setBatchBuildOpen] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<Feature | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const reload = React.useCallback(() => setReloadKey((value) => value + 1), []);

  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  React.useEffect(() => {
    if (!canView) return;
    let activeFlag = true;
    setLoading(true);
    listFeatures({
      search: debouncedSearch,
      category: category === "all" ? "" : category,
      subcategory: subcategory === "all" ? "" : subcategory,
      active: active as "true" | "false" | "",
      dimension,
    })
      .then((result) => {
        if (activeFlag) setRows(result);
      })
      .catch((error) => {
        if (activeFlag) toast.error(error instanceof ApiError ? error.message : "加载特征失败");
      })
      .finally(() => {
        if (activeFlag) setLoading(false);
      });
    return () => {
      activeFlag = false;
    };
  }, [canView, debouncedSearch, category, subcategory, active, dimension, reloadKey]);

  const loadCategories = React.useCallback(() => {
    Promise.all([listFeatureCategories(), listFeatureSubcategories()])
      .then(([cats, subs]) => {
        setCategories(cats);
        setSubcategories(subs);
      })
      .catch(() => {
        setCategories([]);
        setSubcategories([]);
      });
  }, []);

  const loadStats = React.useCallback(() => {
    getFeatureStats()
      .then(setStats)
      .catch(() => setStats(EMPTY_STATS));
  }, []);

  React.useEffect(() => {
    if (!canView) return;
    loadCategories();
    loadStats();
  }, [canView, loadCategories, loadStats, reloadKey]);

  React.useEffect(() => {
    setPage(1);
  }, [debouncedSearch, category, subcategory, active, dimension, pageSize]);

  // When the category filter changes, drop a now-invalid subclass filter.
  React.useEffect(() => {
    if (subcategory === "all") return;
    const match = subcategories.find((s) => s.name === subcategory);
    if (category !== "all" && match && match.category !== category) setSubcategory("all");
  }, [category, subcategory, subcategories]);

  const sortedRows = React.useMemo(() => {
    if (!sort) return rows;
    const copy = [...rows];
    copy.sort((a, b) => {
      const av = sortValue(a, sort.key);
      const bv = sortValue(b, sort.key);
      const cmp =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : String(av).localeCompare(String(bv), "zh-CN");
      return sort.desc ? -cmp : cmp;
    });
    return copy;
  }, [rows, sort]);

  const total = sortedRows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pagedRows = sortedRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const allOnPageSelected = pagedRows.length > 0 && pagedRows.every((row) => selected.has(row.id));

  function toggleSort(key: SortKey) {
    setSort((current) => {
      if (!current || current.key !== key) return { key, desc: false };
      if (!current.desc) return { key, desc: true };
      return null;
    });
  }

  function sortHeader(key: SortKey, label: string, className = "") {
    const isActive = sort?.key === key;
    const Icon = !isActive ? ArrowUpDown : sort?.desc ? ArrowDown : ArrowUp;
    return (
      <TableHead className={className}>
        <button
          type="button"
          className="inline-flex items-center gap-1 hover:text-slate-900"
          onClick={() => toggleSort(key)}
        >
          {label}
          <Icon className={`h-3 w-3 ${isActive ? "text-emerald-600" : "text-slate-300"}`} />
        </button>
      </TableHead>
    );
  }

  function handleSaved(updated: Feature) {
    setRows((current) =>
      current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item))
    );
  }

  async function toggleActive(row: Feature) {
    try {
      const updated = await patchFeature(row.id, { is_active: !row.isActive });
      handleSaved(updated);
      loadStats();
      toast.success(updated.isActive ? "已启用" : "已停用");
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "操作失败");
    }
  }

  async function toggleSchedule(row: Feature) {
    try {
      const updated = await updateFeatureSchedule(row.id, { enabled: !row.scheduleEnabled });
      handleSaved(updated);
      loadStats();
      toast.success(updated.scheduleEnabled ? "已开启调度" : "已关闭调度");
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "操作失败");
    }
  }

  async function handleDuplicate(row: Feature) {
    try {
      const created = await duplicateFeature(row.id);
      toast.success(`已复制为「${created.name}」`);
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "复制失败");
    }
  }

  function toggleRowSelected(id: number) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectPage() {
    setSelected((current) => {
      const next = new Set(current);
      if (allOnPageSelected) pagedRows.forEach((row) => next.delete(row.id));
      else pagedRows.forEach((row) => next.add(row.id));
      return next;
    });
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteFeature(deleteTarget.id);
      toast.success(`已删除特征「${deleteTarget.name}」`);
      setDeleteTarget(null);
      setSelected((current) => {
        const next = new Set(current);
        next.delete(deleteTarget.id);
        return next;
      });
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "删除失败");
    } finally {
      setDeleting(false);
    }
  }

  function cellFor(row: Feature, key: ColumnKey) {
    switch (key) {
      case "category":
        return canEdit ? (
          <FeatureCellEditor
            feature={row}
            column="category"
            value={row.category}
            mode="select"
            options={categories.map((item) => ({ value: item.name, label: item.name }))}
            onSaved={handleSaved}
          />
        ) : (
          <span className="text-sm text-slate-600">{row.category || "—"}</span>
        );
      case "subcategory":
        return canEdit ? (
          <FeatureCellEditor
            feature={row}
            column="subcategory"
            value={row.subcategory || ""}
            mode="select"
            options={subcategories
              .filter((s) => s.category === row.category)
              .map((s) => ({ value: s.name, label: s.name }))}
            onSaved={handleSaved}
          />
        ) : (
          <span className="text-sm text-slate-600">{row.subcategory || "—"}</span>
        );
      case "groupName":
        return row.groupId ? (
          <Badge variant="outline" className="border-violet-200 text-violet-700">
            <Layers3 className="mr-1 h-3 w-3" />{row.groupName || "特征组"}
          </Badge>
        ) : (
          <span className="text-xs text-slate-400">—</span>
        );
      case "dimensions":
        return (
          <div className="flex flex-col gap-0.5">
            <Badge variant="outline" className="w-fit text-[10px] font-normal">
              {row.grain === "loan" ? "借据" : "用户"}
            </Badge>
            <span className="font-mono text-[10px] text-slate-400">
              {(row.dimensions ?? ["cust_no"]).join(" + ")} + batchdate
            </span>
          </div>
        );
      case "description":
        return canEdit ? (
          <div className="max-w-xs">
            <FeatureCellEditor
              feature={row}
              column="description"
              value={row.description}
              onSaved={handleSaved}
            />
          </div>
        ) : (
          <span className="block max-w-xs truncate text-sm text-slate-600" title={row.description}>
            {row.description || "—"}
          </span>
        );
      case "dataSourceName":
        return <span className="text-sm text-slate-600">{row.dataSourceName}</span>;
      case "valueColumn":
        return <span className="font-mono text-xs text-slate-600">{row.valueColumn}</span>;
      case "dataType":
        return (
          <Badge variant="secondary" className="font-mono text-[10px] font-normal">
            {row.dataType || "STRING"}
          </Badge>
        );
      case "targetTable":
        return <span className="font-mono text-xs text-slate-500">{row.targetTable || "—"}</span>;
      case "batchDate":
        return canEdit ? (
          <FeatureCellEditor
            feature={row}
            column="batch_date"
            value={row.batchDate}
            onSaved={handleSaved}
          />
        ) : (
          <span className="font-mono text-xs text-slate-500">{row.batchDate || "—"}</span>
        );
      case "isActive":
        return (
          <button type="button" disabled={!canEdit} onClick={() => void toggleActive(row)}>
            {row.isActive ? (
              <Badge className="font-normal">启用</Badge>
            ) : (
              <Badge variant="secondary" className="font-normal">停用</Badge>
            )}
          </button>
        );
      case "schedule":
        return (
          <div className="flex items-center gap-2">
            <Switch
              checked={row.scheduleEnabled}
              disabled={!canBuild}
              onCheckedChange={() => void toggleSchedule(row)}
              aria-label="切换调度"
            />
            <div className="flex flex-col">
              <span className={`text-xs ${row.scheduleEnabled ? "text-emerald-700" : "text-slate-400"}`}>
                {scheduleLabel(row)}
              </span>
              {row.scheduleEnabled && row.nextRunAt && (
                <span className="font-mono text-[10px] text-slate-400">
                  下次 {row.nextRunAt.replace("T", " ")}
                </span>
              )}
            </div>
          </div>
        );
      case "lastBuildStatus":
        if (!row.lastBuildStatus) return <span className="text-xs text-slate-300">—</span>;
        return row.lastBuildStatus === "success" ? (
          <Badge className="font-normal">成功</Badge>
        ) : (
          <Badge variant="destructive" className="font-normal">失败</Badge>
        );
      case "lastBuildAt":
        return (
          <span className="font-mono text-xs text-slate-400">
            {row.lastBuildAt ? `${row.lastBuildAt.replace("T", " ")}（${row.lastBuildRows} 行）` : "—"}
          </span>
        );
      case "ownerName":
        return <span className="text-sm text-slate-600">{row.ownerName}</span>;
    }
  }

  const visibleColumns = COLUMNS.filter((col) => col.required || visible[col.key]);
  const colSpan = visibleColumns.length + 3; // 选择 + 名称 + 操作
  const selectedFeatures = rows.filter((row) => selected.has(row.id));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "特征总数", value: stats.total, icon: Layers3, tone: "text-slate-500" },
          { label: "启用中", value: stats.active, icon: CheckCircle2, tone: "text-emerald-600" },
          { label: "调度任务", value: stats.scheduled, icon: CalendarClock, tone: "text-violet-600" },
          { label: "构建成功率", value: `${stats.successRate}%`, icon: Zap, tone: "text-amber-600" },
        ].map((card) => (
          <div key={card.label} className="flex items-center gap-3 rounded-lg border bg-white p-3.5 shadow-sm">
            <div className="rounded-md bg-slate-50 p-2">
              <card.icon className={`h-5 w-5 ${card.tone}`} />
            </div>
            <div>
              <p className="text-xs text-slate-400">{card.label}</p>
              <p className="text-xl font-semibold text-slate-800">{card.value}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-64">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              className="pl-8"
              placeholder="搜索特征名、说明或 SQL"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger className="w-36">
              <SelectValue placeholder="全部分类" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部分类</SelectItem>
              {categories.map((item) => (
                <SelectItem key={item.id} value={item.name}>{item.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={subcategory} onValueChange={setSubcategory}>
            <SelectTrigger className="w-32">
              <SelectValue placeholder="全部子类" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部子类</SelectItem>
              {subcategories
                .filter((s) => category === "all" || s.category === category)
                .map((item) => (
                  <SelectItem key={item.id} value={item.name}>{item.name}</SelectItem>
                ))}
            </SelectContent>
          </Select>
          <Select value={dimension || "all"} onValueChange={(v) => setDimension(v === "all" ? "" : v)}>
            <SelectTrigger className="w-32">
              <SelectValue placeholder="全部维度" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部维度</SelectItem>
              <SelectItem value="cust_no">用户</SelectItem>
              <SelectItem value="dt">用户+日期</SelectItem>
            </SelectContent>
          </Select>
          <Select value={active || "all"} onValueChange={(v) => setActive(v === "all" ? "" : v)}>
            <SelectTrigger className="w-28">
              <SelectValue placeholder="全部状态" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部状态</SelectItem>
              <SelectItem value="true">启用</SelectItem>
              <SelectItem value="false">停用</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canBuild && selected.size > 0 && (
            <Button size="sm" onClick={() => setBatchBuildOpen(true)}>
              <Hammer className="mr-1.5 h-4 w-4" /> 批量构建（{selected.size}）
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                <Boxes className="mr-1.5 h-4 w-4" /> 列显示
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>显示的列</DropdownMenuLabel>
              {COLUMNS.map((col) => (
                <DropdownMenuCheckboxItem
                  key={col.key}
                  checked={col.required ? true : visible[col.key]}
                  disabled={col.required}
                  onCheckedChange={(checked) =>
                    setVisible((current) => ({ ...current, [col.key]: checked === true }))
                  }
                >
                  {col.label}{col.required ? "（必显）" : ""}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {canCreate && (
            <Button variant="outline" size="sm" onClick={() => setCategoryDialogOpen(true)}>
              <Settings2 className="mr-1.5 h-4 w-4" /> 管理分类
            </Button>
          )}
          {canCreate && (
            <Button size="sm" onClick={() => { setFormFeatureId(null); setFormOpen(true); }}>
              <Plus className="mr-1.5 h-4 w-4" /> 新建特征
            </Button>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border bg-white">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50/80">
                <TableHead className={`w-10 ${PIN_TH}`}>
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-emerald-600"
                    checked={allOnPageSelected}
                    onChange={toggleSelectPage}
                    aria-label="选择本页"
                  />
                </TableHead>
                {sortHeader("name", "特征名称", `${PIN_TH} whitespace-nowrap`)}
                {COLUMNS.map((col) => {
                  if (!(col.required || visible[col.key])) return null;
                  if (col.key === "category") return sortHeader("category", col.label, "whitespace-nowrap");
                  if (col.key === "schedule") return sortHeader("nextRunAt", col.label, "whitespace-nowrap");
                  return (
                    <TableHead key={col.key} className="whitespace-nowrap">
                      {col.label}
                    </TableHead>
                  );
                })}
                <TableHead className="w-28 text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={colSpan} className="h-24 text-center text-sm text-slate-400">
                    <Loader2 className="mr-1.5 inline h-4 w-4 animate-spin" /> 加载中…
                  </TableCell>
                </TableRow>
              ) : pagedRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={colSpan} className="h-32 text-center">
                    <Database className="mx-auto h-8 w-8 text-slate-300" />
                    <p className="mt-2 text-sm text-slate-500">暂无特征</p>
                    <p className="text-xs text-slate-400">点击「新建特征」用 SQL 定义一个特征</p>
                  </TableCell>
                </TableRow>
              ) : (
                pagedRows.map((row) => (
                  <TableRow key={row.id} className={`group hover:bg-slate-50/70 ${selected.has(row.id) ? "bg-emerald-50/40" : ""}`}>
                    <TableCell className={`w-10 ${PIN_TD}`}>
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5 accent-emerald-600"
                        checked={selected.has(row.id)}
                        onChange={() => toggleRowSelected(row.id)}
                        aria-label={`选择 ${row.name}`}
                      />
                    </TableCell>
                    <TableCell className={PIN_TD}>
                      <div className="flex items-center gap-1">
                        <span className="truncate font-mono text-sm font-medium text-emerald-700" title={row.name}>
                          {row.name}
                        </span>
                      </div>
                    </TableCell>
                    {COLUMNS.filter((col) => col.required || visible[col.key]).map((col) => (
                      <TableCell key={col.key} className="whitespace-nowrap">
                        {cellFor(row, col.key)}
                      </TableCell>
                    ))}
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-0.5">
                        {canBuild && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-slate-400 hover:text-emerald-600"
                            title="构建特征"
                            onClick={() => setBuildFeature(row)}
                          >
                            <Hammer className="h-4 w-4" />
                          </Button>
                        )}
                        {canCreate && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-slate-400 hover:text-slate-700"
                            title="复制特征"
                            onClick={() => void handleDuplicate(row)}
                          >
                            <Copy className="h-4 w-4" />
                          </Button>
                        )}
                        {canEdit && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-slate-400 hover:text-slate-700"
                            title="编辑特征"
                            onClick={() => { setFormFeatureId(row.id); setFormOpen(true); }}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                        )}
                        {canDelete && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-slate-400 hover:text-rose-600"
                            title="删除特征"
                            onClick={() => setDeleteTarget(row)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            每页
            <Select value={String(pageSize)} onValueChange={(value) => setPageSize(Number(value))}>
              <SelectTrigger className="h-7 w-16">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[10, 20, 50].map((size) => (
                  <SelectItem key={size} value={String(size)}>{size}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            条
          </div>
          <div className="flex items-center gap-3">
            {selected.size > 0 && (
              <button
                type="button"
                className="text-xs text-emerald-600 hover:underline"
                onClick={() => setSelected(new Set())}
              >
                清除已选 {selected.size}
              </button>
            )}
            <span className="text-xs text-muted-foreground">共 {total} 个特征</span>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2"
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                上一页
              </Button>
              <span className="text-xs text-muted-foreground">{currentPage} / {totalPages}</span>
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2"
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                下一页
              </Button>
            </div>
          </div>
        </div>
      </div>

      <FeatureDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        featureId={formFeatureId}
        categories={categories}
        subcategories={subcategories}
        onSaved={() => { reload(); loadCategories(); }}
      />

      <FeatureCategoryDialog
        open={categoryDialogOpen}
        onOpenChange={setCategoryDialogOpen}
        onChanged={() => { reload(); loadCategories(); }}
      />

      <FeatureBuildDialog
        open={buildFeature !== null}
        onOpenChange={(open) => !open && setBuildFeature(null)}
        feature={buildFeature}
        onBuilt={reload}
      />

      <FeatureBatchBuildDialog
        open={batchBuildOpen}
        onOpenChange={setBatchBuildOpen}
        features={selectedFeatures}
        onBuilt={reload}
      />

      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>确认删除</DialogTitle>
            <DialogDescription>
              将删除特征「{deleteTarget?.name ?? ""}」及其构建历史，此操作不可恢复。数仓中已写入的标签数据不受影响。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>取消</Button>
            <Button variant="destructive" disabled={deleting} onClick={() => void confirmDelete()}>
              {deleting && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function sortValue(row: Feature, key: SortKey): string | number {
  switch (key) {
    case "name":
      return row.name;
    case "category":
      return row.category;
    case "lastBuildAt":
      return row.lastBuildAt || "";
    case "nextRunAt":
      return row.nextRunAt || "";
    default:
      return row.id;
  }
}
