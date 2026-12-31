"use client";

import * as React from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  Database,
  Eye,
  Loader2,
  Pencil,
  Plus,
  ScanSearch,
  Search,
  Settings2,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { DataDictionaryCategoryDialog } from "@/components/data-dictionary-category-dialog";
import { DataDictionaryTableDialog } from "@/components/data-dictionary-table-dialog";
import { useSession } from "@/lib/auth";
import { ApiError } from "@/lib/api";
import type { DataSourceOption } from "@/lib/data-sources";
import {
  deleteDictionaryTable,
  fetchDictionaryTableInfo,
  getDictionaryTable,
  listDictionaryCategories,
  listDictionaryDatabaseConfig,
  listDictionaryDatabases,
  listDictionaryTables,
  toggleDictionaryFavorite,
  updateDictionaryDatabaseConfig,
  type DictionaryCategory,
  type DictionaryTable,
} from "@/lib/data-dictionary";
import { getSqlDataSources } from "@/lib/notebooks";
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
  DropdownMenuItem,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type SortKey = "name" | "category" | "fieldCount" | "commentCount" | "updatedAt" | "default";
type ColumnKey = "category" | "description" | "tableOwner" | "isPartition" | "partitionCount" | "latestPartition" | "earliestPartition" | "fieldCount" | "commentCount" | "isDeprecated" | "ownerName" | "updatedAt";

interface ColumnDef {
  key: ColumnKey;
  label: string;
  /** 默认是否显示；分区信息列默认隐藏。 */
  visibleByDefault: boolean;
}

/** 可调宽度的列：库表（左固定）+ 动态数据列 + 操作（右固定，收藏星标并入操作列）。 */
type ResizeKey = "name" | ColumnKey | "action";

/** 「操作」列右侧冻结，不设固定宽度（吸收表格剩余宽度）；最小宽度容纳收藏 / 获取 / 编辑 / 删除四个 28px 图标按钮。 */
const ACTION_MIN_WIDTH = 150;

/**
 * 各列默认宽度（px），均可通过表头右缘拖动调整。
 * 表格使用 table-layout: fixed：列宽严格等于设定值，「库表」列的 left: 0 冻结因此始终精确。
 */
const DEFAULT_WIDTH: Record<ResizeKey, number> = {
  // 库表 / 属主 / 更新时间三列要求展示完整信息：默认宽度按最长常见值给出，并允许换行兜底。
  name: 460,
  category: 112,
  description: 260,
  tableOwner: 140,
  isPartition: 80,
  partitionCount: 80,
  latestPartition: 160,
  earliestPartition: 160,
  fieldCount: 96,
  commentCount: 88,
  isDeprecated: 88,
  ownerName: 112,
  updatedAt: 170,
  action: ACTION_MIN_WIDTH,
};
/** 最小宽度均 ≥ 表头文字宽度（含 16px×2 内边距），避免拖到最窄时表头被裁切。 */
const MIN_WIDTH: Record<ResizeKey, number> = {
  name: 160,
  category: 72,
  description: 120,
  tableOwner: 60,
  isPartition: 60,
  partitionCount: 72,
  latestPartition: 80,
  earliestPartition: 80,
  fieldCount: 88,
  commentCount: 88,
  isDeprecated: 60,
  ownerName: 72,
  updatedAt: 100,
  action: ACTION_MIN_WIDTH,
};
const MAX_COLUMN_WIDTH = 640;

const COLUMNS: ColumnDef[] = [
  { key: "category", label: "分类", visibleByDefault: true },
  { key: "description", label: "说明", visibleByDefault: true },
  { key: "tableOwner", label: "属主", visibleByDefault: true },
  { key: "isPartition", label: "分区", visibleByDefault: true },
  { key: "partitionCount", label: "分区数", visibleByDefault: false },
  { key: "latestPartition", label: "最新分区", visibleByDefault: false },
  { key: "earliestPartition", label: "最早分区", visibleByDefault: false },
  { key: "fieldCount", label: "字段数", visibleByDefault: true },
  { key: "commentCount", label: "评论数", visibleByDefault: true },
  { key: "isDeprecated", label: "状态", visibleByDefault: true },
  { key: "ownerName", label: "创建人", visibleByDefault: true },
  { key: "updatedAt", label: "更新时间", visibleByDefault: true },
];

/** 单元格宽度样式：每列显式设宽（min = max = width），内容在列内截断；「库表」列另带 left: 0。 */
function cellStyle(width: number, left?: number): React.CSSProperties {
  return left === undefined
    ? { width, minWidth: width, maxWidth: width }
    : { left, width, minWidth: width, maxWidth: width };
}
/** 「库表」列：左侧冻结（唯一的左固定列）+ 白底遮住横向滚动的内容 + 右边线分隔。 */
const PIN_TH = "sticky z-30 border-r border-slate-100 bg-white";
const PIN_TD = "sticky z-20 border-r border-slate-100 bg-white group-hover:bg-slate-50/70";
/** 「操作」列：右侧冻结（left 由浏览器按 right:0 计算，不受列宽影响）。 */
const PIN_RIGHT_TH = "sticky right-0 z-30 border-l border-slate-100 bg-white";
const PIN_RIGHT_TD = "sticky right-0 z-20 border-l border-slate-100 bg-white group-hover:bg-slate-50/70";

/**
 * 单行截断文本：仅当实际被截断（scrollWidth > clientWidth）时才设置 title，完整显示时不弹 tooltip。
 * `wrap` 为 true 时改为自动换行（任意位置断行），始终展示完整内容、不截断也不需要 tooltip。
 */
function TruncatedText({
  text,
  empty = "—",
  className = "",
  wrap = false,
}: {
  text: string;
  empty?: string;
  className?: string;
  wrap?: boolean;
}) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const [title, setTitle] = React.useState<string | undefined>(undefined);
  const syncTitle = () => {
    const el = ref.current;
    if (!el) return;
    setTitle(el.scrollWidth > el.clientWidth + 1 ? text || empty : undefined);
  };
  if (wrap) {
    return (
      <span className={`block min-w-0 whitespace-normal break-all leading-5 ${className}`}>
        {text || empty}
      </span>
    );
  }
  return (
    <span
      ref={ref}
      className={`block min-w-0 truncate ${className}`}
      title={title}
      onMouseEnter={syncTitle}
      onMouseMove={syncTitle}
    >
      {text || empty}
    </span>
  );
}

/** 表头右缘的列宽拖动手柄：按住左右拖动调整列宽（悬停显示 1px 竖线）。 */
function ColumnResizer({ onStart }: { onStart: (clientX: number) => void }) {
  return (
    <span
      aria-hidden="true"
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onStart(event.clientX);
      }}
      className="absolute right-0 top-0 z-10 h-full w-1.5 cursor-col-resize select-none after:absolute after:left-1/2 after:top-1/2 after:h-4 after:w-px after:-translate-x-1/2 after:-translate-y-1/2 after:bg-emerald-500 after:opacity-0 after:transition-opacity hover:after:opacity-100"
    />
  );
}

export function DataDictionaryManager() {
  const router = useRouter();
  const { can } = useSession();
  const canView = can("action:dataDictionary:view");
  const canCreate = can("action:dataDictionary:create");
  const canEdit = can("action:dataDictionary:edit");
  const canDelete = can("action:dataDictionary:delete");

  const [rows, setRows] = React.useState<DictionaryTable[]>([]);
  const [databases, setDatabases] = React.useState<string[]>([]);
  const [categories, setCategories] = React.useState<DictionaryCategory[]>([]);
  const [search, setSearch] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [database, setDatabase] = React.useState("all");
  const [category, setCategory] = React.useState("all");
  const [favoritesOnly, setFavoritesOnly] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [reloadKey, setReloadKey] = React.useState(0);

  const [sort, setSort] = React.useState<{ key: SortKey; desc: boolean } | null>(null);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);
  const [visible, setVisible] = React.useState<Record<string, boolean>>(() =>
    Object.fromEntries(COLUMNS.map((col) => [col.key, col.visibleByDefault]))
  );

  const [formOpen, setFormOpen] = React.useState(false);
  const [formTable, setFormTable] = React.useState<DictionaryTable | null>(null);
  const [copiedId, setCopiedId] = React.useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<DictionaryTable | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [categoryDialogOpen, setCategoryDialogOpen] = React.useState(false);
  // 字典库配置（可导入库白名单）：已保存列表 + 弹窗草稿。
  const [dbConfigOpen, setDbConfigOpen] = React.useState(false);
  const [dbConfigDatabases, setDbConfigDatabases] = React.useState<string[]>([]);
  const [dbConfigDraft, setDbConfigDraft] = React.useState("");
  const [dbConfigSaving, setDbConfigSaving] = React.useState(false);

  // 列宽（拖动表头右缘调整）与「获取表信息」弹窗状态。
  const [colWidths, setColWidths] = React.useState<Partial<Record<ResizeKey, number>>>({});
  const [dataSources, setDataSources] = React.useState<DataSourceOption[]>([]);
  const [fetchTarget, setFetchTarget] = React.useState<DictionaryTable | null>(null);
  const [fetchSourceId, setFetchSourceId] = React.useState("");
  const [fetchingId, setFetchingId] = React.useState<number | null>(null);

  const reload = React.useCallback(() => setReloadKey((value) => value + 1), []);

  const widthOf = (key: ResizeKey) => colWidths[key] ?? DEFAULT_WIDTH[key];

  /** 开始拖动列宽：监听 document 的移动 / 抬起，拖动期间禁用选区并保持 col-resize 光标。 */
  function startResize(key: ResizeKey, startX: number) {
    const startWidth = widthOf(key);
    const onMove = (event: MouseEvent) => {
      const next = Math.min(
        MAX_COLUMN_WIDTH,
        Math.max(MIN_WIDTH[key], startWidth + event.clientX - startX)
      );
      setColWidths((prev) => ({ ...prev, [key]: next }));
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  React.useEffect(() => {
    getSqlDataSources()
      .then(setDataSources)
      .catch(() => setDataSources([]));
    listDictionaryDatabaseConfig()
      .then((result) => setDbConfigDatabases(result.databases))
      .catch(() => setDbConfigDatabases([]));
  }, []);

  /** 保存字典库配置：每行一个库名（忽略空行，去重），后端再次校验标识符合法性。 */
  async function saveDbConfig() {
    const names = Array.from(
      new Set(
        dbConfigDraft
          .split(/[\n,，;；]+/)
          .map((item) => item.trim().replace(/`+/g, "").toLowerCase())
          .filter(Boolean)
      )
    );
    setDbConfigSaving(true);
    try {
      const result = await updateDictionaryDatabaseConfig(names);
      setDbConfigDatabases(result.databases);
      setDbConfigOpen(false);
      toast.success(`已保存字典库配置：${result.databases.length} 个库`);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "保存失败");
    } finally {
      setDbConfigSaving(false);
    }
  }

  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  React.useEffect(() => {
    if (!canView) return;
    let active = true;
    setLoading(true);
    listDictionaryTables({
      search: debouncedSearch,
      database: database === "all" ? "" : database,
      category: category === "all" ? "" : category,
      favorite: favoritesOnly,
    })
      .then((result) => {
        if (active) setRows(result);
      })
      .catch((error) => {
        if (active) {
          toast.error(error instanceof ApiError ? error.message : "加载数据字典失败");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canView, debouncedSearch, database, category, favoritesOnly, reloadKey]);

  React.useEffect(() => {
    if (!canView) return;
    listDictionaryDatabases()
      .then(setDatabases)
      .catch(() => setDatabases([]));
    listDictionaryCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
  }, [canView, reloadKey]);

  React.useEffect(() => {
    setPage(1);
  }, [debouncedSearch, database, category, favoritesOnly, pageSize]);

  // 排序 + 分页（前端）：参考 coss.com TanStack 表格的分页栏样式。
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
  const pagedRows = sortedRows.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  function toggleSort(key: SortKey) {
    setSort((current) => {
      if (!current || current.key !== key) return { key, desc: false };
      if (!current.desc) return { key, desc: true };
      return null;
    });
  }

  function copyTableName(row: DictionaryTable) {
    const fullName = row.databaseName
      ? `${row.databaseName}.${row.tableName}`
      : row.tableName;
    void navigator.clipboard
      .writeText(fullName)
      .then(() => {
        setCopiedId(row.id);
        toast.success(`已复制：${fullName}`);
        window.setTimeout(() => setCopiedId(null), 1500);
      })
      .catch(() => toast.error("复制失败，请手动复制"));
  }

  function handleTableSaved(updated: DictionaryTable) {
    setRows((current) =>
      current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item))
    );
  }

  /** 操作列「编辑」：列表行不含字段明细，先拉取完整库表再打开编辑弹窗（避免以空字段覆盖已保存字段）。 */
  async function openEdit(row: DictionaryTable) {
    try {
      const full = await getDictionaryTable(row.id);
      setFormTable(full);
      setFormOpen(true);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "读取库表信息失败");
    }
  }

  /** 打开「获取表信息」弹窗：默认用该表保存的数据源，否则取第一个可见的 Impala / Hive 连接。 */
  function openFetch(row: DictionaryTable) {
    const preferred = row.defaultDataSourceId
      ? String(row.defaultDataSourceId)
      : dataSources[0]
        ? String(dataSources[0].id)
        : "";
    setFetchTarget(row);
    setFetchSourceId(preferred);
  }

  async function doFetch() {
    if (!fetchTarget || !fetchSourceId) {
      toast.error("请先选择 Impala / Hive 数据源");
      return;
    }
    setFetchingId(fetchTarget.id);
    try {
      const result = await fetchDictionaryTableInfo(fetchTarget.id, Number(fetchSourceId));
      handleTableSaved(result);
      setFetchTarget(null);
      toast.success(
        `已获取表信息：${result.fields?.length ?? 0} 个字段、${result.partitionCount} 个分区` +
          (result.countError ? `（${result.countError}）` : "")
      );
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "获取表信息失败");
    } finally {
      setFetchingId(null);
    }
  }

  async function toggleFavorite(row: DictionaryTable) {
    try {
      const result = await toggleDictionaryFavorite(row.id);
      setRows((current) =>
        current.map((item) =>
          item.id === row.id ? { ...item, isFavorite: result.isFavorite } : item
        )
      );
      if (favoritesOnly && !result.isFavorite) setReloadKey((v) => v + 1);
      toast.success(result.isFavorite ? "已加入我的收藏" : "已取消收藏");
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "操作失败");
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteDictionaryTable(deleteTarget.id);
      toast.success(`已删除 ${deleteTarget.databaseName}.${deleteTarget.tableName}`);
      setDeleteTarget(null);
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "删除失败");
    } finally {
      setDeleting(false);
    }
  }

  function sortHeader(
    key: SortKey,
    label: string,
    resizeKey: ResizeKey,
    className = "",
    style?: React.CSSProperties
  ) {
    const active = sort?.key === key;
    const Icon = !active ? ArrowUpDown : sort?.desc ? ArrowDown : ArrowUp;
    return (
      <TableHead className={`relative overflow-hidden ${className}`} style={style}>
        <button
          type="button"
          className="inline-flex items-center gap-1 hover:text-slate-900"
          onClick={() => toggleSort(key)}
        >
          {label}
          <Icon className={`h-3 w-3 ${active ? "text-emerald-600" : "text-slate-300"}`} />
        </button>
        <ColumnResizer onStart={(clientX) => startResize(resizeKey, clientX)} />
      </TableHead>
    );
  }

  /** 列表单元格只读展示（编辑统一走操作列「编辑」弹窗）；字号跟随表格（text-xs）。 */
  function cellFor(row: DictionaryTable, key: ColumnKey) {
    switch (key) {
      case "category":
        return <TruncatedText className="text-slate-600" text={row.category} />;
      case "description":
        return <TruncatedText className="text-slate-600" text={row.description} />;
      case "tableOwner":
        // 属主要求展示完整信息：允许换行，不截断。
        return <TruncatedText className="text-slate-600" text={row.tableOwner} wrap />;
      case "isPartition":
        return row.isPartition ? (
          <Badge variant="secondary" className="font-normal">是</Badge>
        ) : (
          <span className="text-slate-300">—</span>
        );
      case "partitionCount":
        return (
          <span className="font-mono text-slate-600">
            {row.isPartition ? row.partitionCount : "—"}
          </span>
        );
      case "latestPartition":
        return <TruncatedText className="font-mono text-slate-600" text={row.latestPartition} />;
      case "earliestPartition":
        return <TruncatedText className="font-mono text-slate-600" text={row.earliestPartition} />;
      case "fieldCount":
        return <span className="text-slate-600">{row.fieldCount}</span>;
      case "commentCount":
        return (
          <span className="text-slate-600" title={`${row.commentCount ?? 0} 条评论`}>
            {row.commentCount ?? 0}
          </span>
        );
      case "isDeprecated":
        return row.isDeprecated ? (
          <Badge variant="destructive" className="whitespace-nowrap font-normal">已弃用</Badge>
        ) : (
          <span className="whitespace-nowrap text-emerald-600">使用中</span>
        );
      case "ownerName":
        return <TruncatedText className="text-slate-600" text={row.ownerName} />;
      case "updatedAt":
        // 更新时间要求展示完整信息：允许换行，不截断；与其他文本列同为中性色。
        return <TruncatedText className="text-slate-600" text={row.updatedAt.replace("T", " ")} wrap />;
    }
  }

  const visibleColumns = COLUMNS.filter((col) => visible[col.key]);
  const colSpan = visibleColumns.length + 1 /* 库表列 */ + 1 /* 操作列 */;
  // 仅「库表」左固定（left: 0）、「操作」右固定（right: 0），其余列不冻结，无需计算偏移。
  // 表格最小宽度 = 各固定宽列之和 + 操作列最小宽度；超出容器时横向滚动，富余宽度全部给操作列。
  const tableMinWidth =
    widthOf("name") +
    visibleColumns.reduce((sum, col) => sum + widthOf(col.key), 0) +
    ACTION_MIN_WIDTH;

  return (
    <div className="space-y-4">
      {/* 工具栏：第一行筛选 + 操作按钮；「更多」下拉收纳管理分类 / 字典库配置 */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-52">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input
              className="h-8 pl-7 text-xs"
              placeholder="搜索库表名或说明"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <Select value={database} onValueChange={setDatabase}>
            <SelectTrigger className="h-8 w-32 text-xs">
              <SelectValue placeholder="全部库" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部库</SelectItem>
              {databases.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger className="h-8 w-32 text-xs">
              <SelectValue placeholder="全部分类" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部分类</SelectItem>
              {categories.map((item) => (
                <SelectItem key={item.id} value={item.name}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant={favoritesOnly ? "secondary" : "outline"}
            size="sm"
            onClick={() => setFavoritesOnly((value) => !value)}
          >
            <Star className={`mr-1.5 h-4 w-4 ${favoritesOnly ? "fill-amber-400 text-amber-500" : ""}`} />
            我的收藏
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                <Eye className="mr-1.5 h-4 w-4" /> 列显示
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>显示的列</DropdownMenuLabel>
              {COLUMNS.map((col) => (
                <DropdownMenuCheckboxItem
                  key={col.key}
                  checked={visible[col.key]}
                  onCheckedChange={(checked) =>
                    setVisible((current) => ({ ...current, [col.key]: checked === true }))
                  }
                >
                  {col.label}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {/* 「更多」下拉：收纳管理分类与字典库配置 */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                更多 <ChevronDown className="ml-0.5 h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="text-xs">
              {canCreate && (
                <DropdownMenuItem onSelect={() => setCategoryDialogOpen(true)}>
                  <Settings2 className="h-3.5 w-3.5" /> 管理分类
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={() => {
                  setDbConfigDraft(dbConfigDatabases.join("\n"));
                  setDbConfigOpen(true);
                }}
              >
                <Database className="h-3.5 w-3.5" /> 字典库配置
                {dbConfigDatabases.length > 0 && (
                  <span className="ml-auto rounded-full bg-slate-100 px-1.5 text-[10px] text-slate-500">
                    {dbConfigDatabases.length}
                  </span>
                )}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {canCreate && (
            <Button size="sm" onClick={() => { setFormTable(null); setFormOpen(true); }}>
              <Plus className="mr-1.5 h-4 w-4" /> 添加库表
            </Button>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border bg-white">
        <div className="overflow-x-auto">
          {/* table-fixed —— 列宽严格等于设定值；text-xs —— 整表字号 12px（表头本就 12px，正文随之缩小） */}
          <Table className="table-fixed text-xs" style={{ minWidth: tableMinWidth }}>
            <TableHeader>
              {/* 表头透明无背景色（仅靠表头行底部细线分隔）；每列右缘可拖动调宽 */}
              <TableRow className="hover:bg-transparent">
                {sortHeader("name", "库表", "name", `${PIN_TH} whitespace-nowrap`, cellStyle(widthOf("name"), 0))}
                {COLUMNS.map((col) => {
                  if (!visible[col.key]) return null;
                  if (col.key === "category") {
                    return sortHeader("category", col.label, "category", "whitespace-nowrap", cellStyle(widthOf("category")));
                  }
                  if (col.key === "fieldCount") return sortHeader("fieldCount", col.label, "fieldCount", "text-center whitespace-nowrap", cellStyle(widthOf("fieldCount")));
                  if (col.key === "commentCount") return sortHeader("commentCount", col.label, "commentCount", "text-center whitespace-nowrap", cellStyle(widthOf("commentCount")));
                  if (col.key === "updatedAt") return sortHeader("updatedAt", col.label, "updatedAt", "whitespace-nowrap", cellStyle(widthOf("updatedAt")));
                  return (
                    <TableHead
                      key={col.key}
                      className={
                        (col.key === "isPartition" || col.key === "partitionCount"
                          ? "text-center "
                          : "") + "relative overflow-hidden whitespace-nowrap"
                      }
                      style={cellStyle(widthOf(col.key))}
                    >
                      {col.label}
                      <ColumnResizer onStart={(clientX) => startResize(col.key, clientX)} />
                    </TableHead>
                  );
                })}
                {/* 操作列右侧冻结，不设宽度（吸收富余宽度），因此不提供拖动手柄 */}
                <TableHead className={`${PIN_RIGHT_TH} whitespace-nowrap text-right`}>操作</TableHead>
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
                    <p className="mt-2 text-sm text-slate-500">
                      {favoritesOnly ? "暂无收藏的库表" : "暂无库表"}
                    </p>
                    <p className="text-xs text-slate-400">
                      {favoritesOnly ? "点击操作列的星标即可收藏" : "点击「添加库表」开始登记"}
                    </p>
                  </TableCell>
                </TableRow>
              ) : (
                pagedRows.map((row) => (
                  <TableRow key={row.id} className="group hover:bg-slate-50/70">
                    <TableCell className={PIN_TD} style={cellStyle(widthOf("name"), 0)}>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          title="查看字段信息"
                          className="min-w-0 text-left hover:underline"
                          onClick={() =>
                            router.push(`/workspace/dictionary/?table=${row.id}`)
                          }
                        >
                          {/* 库表名要求展示完整信息：允许换行、不截断 */}
                          <TruncatedText
                            className="font-mono text-emerald-700"
                            text={`${row.databaseName}.${row.tableName}`}
                            wrap
                          />
                        </button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 shrink-0 text-slate-400 hover:text-slate-700"
                          title="复制库表名"
                          onClick={() => copyTableName(row)}
                        >
                          {copiedId === row.id ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </Button>
                      </div>
                    </TableCell>
                    {COLUMNS.filter((col) => visible[col.key]).map((col) => (
                      <TableCell
                        key={col.key}
                        className={`whitespace-nowrap ${col.key === "isPartition" || col.key === "fieldCount" || col.key === "commentCount" ? "text-center" : ""}`}
                        style={cellStyle(widthOf(col.key))}
                      >
                        {cellFor(row, col.key)}
                      </TableCell>
                    ))}
                    <TableCell className={`${PIN_RIGHT_TD} whitespace-nowrap text-right`}>
                      {/* 收藏 / 获取 / 编辑 / 删除：28px 按钮盒 + 2px 间距，紧凑排列 */}
                      <div className="flex items-center justify-end gap-0.5">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-slate-300 hover:text-amber-500"
                          title={row.isFavorite ? "取消收藏" : "加入我的收藏"}
                          onClick={() => void toggleFavorite(row)}
                        >
                          <Star
                            className={`h-3.5 w-3.5 ${row.isFavorite ? "fill-amber-400 text-amber-500" : ""}`}
                          />
                        </Button>
                        {canEdit && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-slate-400 hover:text-emerald-700"
                            title="获取表信息（从数仓重新读取字段、分区与表说明）"
                            disabled={fetchingId === row.id}
                            onClick={() => openFetch(row)}
                          >
                            {fetchingId === row.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <ScanSearch className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        )}
                        {canEdit && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-slate-400 hover:text-emerald-700"
                            title="编辑库表"
                            onClick={() => void openEdit(row)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {canDelete && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-slate-400 hover:text-rose-600"
                            title="删除库表"
                            onClick={() => setDeleteTarget(row)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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
            <Select
              value={String(pageSize)}
              onValueChange={(value) => setPageSize(Number(value))}
            >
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
            <span className="text-xs text-muted-foreground">共 {total} 张表</span>
            <span className="text-xs text-muted-foreground">第 {currentPage}/{totalPages} 页</span>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                className="h-7 w-7"
                disabled={currentPage <= 1}
                title="第一页"
                onClick={() => setPage(1)}
              >
                <ChevronsLeft className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="h-7 w-7"
                disabled={currentPage <= 1}
                title="上一页"
                onClick={() => setPage((v) => Math.max(1, v - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="h-7 w-7"
                disabled={currentPage >= totalPages}
                title="下一页"
                onClick={() => setPage((v) => Math.min(totalPages, v + 1))}
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="h-7 w-7"
                disabled={currentPage >= totalPages}
                title="最后一页"
                onClick={() => setPage(totalPages)}
              >
                <ChevronsRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </div>

      <DataDictionaryTableDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        table={formTable}
        onSaved={reload}
      />

      <DataDictionaryCategoryDialog
        open={categoryDialogOpen}
        onOpenChange={setCategoryDialogOpen}
        canEdit={canEdit}
        onChanged={() => {
          reload();
          listDictionaryCategories()
            .then(setCategories)
            .catch(() => setCategories([]));
        }}
      />

      <Dialog open={dbConfigOpen} onOpenChange={(open) => !open && setDbConfigOpen(false)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>字典库配置</DialogTitle>
            <DialogDescription>
              在数据分析的 SQL 单元中选中「库名.表名」右键「添加到数据字典」，仅对这里配置的库生效。每行一个库名，保存后立即生效。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label htmlFor="dictionary-db-config" className="text-xs font-medium text-slate-600">
              可导入的库（每行一个）
            </label>
            <textarea
              id="dictionary-db-config"
              value={dbConfigDraft}
              rows={8}
              readOnly={!canEdit}
              onChange={(event) => setDbConfigDraft(event.target.value)}
              placeholder={"haier_afterloan_dev\nhaier_model\nhaier_report"}
              className="w-full resize-none rounded-md border border-slate-200 px-2.5 py-2 font-mono text-xs leading-5 outline-none placeholder:text-slate-400 focus:border-emerald-300 read-only:bg-slate-50"
            />
            {!canEdit && (
              <p className="text-[11px] text-slate-400">当前账号无编辑权限，只能查看。</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDbConfigOpen(false)}>
              关闭
            </Button>
            {canEdit && (
              <Button disabled={dbConfigSaving} onClick={() => void saveDbConfig()}>
                {dbConfigSaving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                保存
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={fetchTarget !== null}
        onOpenChange={(open) => {
          if (!open && fetchingId === null) setFetchTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>获取表信息</DialogTitle>
            <DialogDescription>
              从数仓重新读取「{fetchTarget ? `${fetchTarget.databaseName}.${fetchTarget.tableName}` : ""}」
              的字段、分区与表说明并保存。已手工维护的字段属性（主键 / 可空 / 关联 / 备注）会保留，列类型跟随数仓。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-600">数据源</label>
            <Select value={fetchSourceId} onValueChange={setFetchSourceId}>
              <SelectTrigger>
                <SelectValue placeholder="选择 Impala / Hive" />
              </SelectTrigger>
              <SelectContent>
                {dataSources.map((source) => (
                  <SelectItem key={source.id} value={String(source.id)}>
                    {source.name} · {source.host}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={fetchingId !== null} onClick={() => setFetchTarget(null)}>
              取消
            </Button>
            <Button
              disabled={fetchingId !== null || !fetchSourceId}
              onClick={() => void doFetch()}
            >
              {fetchingId !== null && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              获取
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>确认删除</DialogTitle>
            <DialogDescription>
              将删除「{deleteTarget ? `${deleteTarget.databaseName}.${deleteTarget.tableName}` : ""}」及其全部字段信息，此操作不可恢复。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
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

function sortValue(row: DictionaryTable, key: SortKey): string | number {
  switch (key) {
    case "name":
      return `${row.databaseName}.${row.tableName}`;
    case "category":
      return row.category;
    case "fieldCount":
      return row.fieldCount;
    case "commentCount":
      return row.commentCount ?? 0;
    case "updatedAt":
      return row.updatedAt;
    default:
      return row.id;
  }
}
