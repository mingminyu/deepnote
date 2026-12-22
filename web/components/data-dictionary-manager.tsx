"use client";

import * as React from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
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
import {
  deleteDictionaryTable,
  listDictionaryCategories,
  listDictionaryDatabases,
  listDictionaryTables,
  patchDictionaryTable,
  toggleDictionaryFavorite,
  type DictionaryCategory,
  type DictionaryTable,
} from "@/lib/data-dictionary";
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

/** 固定列宽度（px）：库表 / 收藏 / 分类 / 说明，横向滚动时左侧冻结。 */
const PIN_WIDTH = { name: 280, favorite: 56, category: 112, description: 260 } as const;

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

/** 固定列的定位样式：左侧冻结 + 固定宽度，避免横向滚动时错位。 */
function pinStyle(left: number, width: number): React.CSSProperties {
  return { left, width, minWidth: width, maxWidth: width };
}
const PIN_TH = "sticky z-30 border-r border-slate-100 bg-slate-50";
const PIN_TD = "sticky z-20 border-r border-slate-100 bg-white group-hover:bg-slate-50";

/** List-page cell that reveals a pencil on hover and patches one table column. */
function TableCellEditor({
  table,
  column,
  value,
  mode = "text",
  options,
  onSaved,
}: {
  table: DictionaryTable;
  column: "category" | "description" | "table_owner";
  value: string;
  mode?: "text" | "select";
  options?: { value: string; label: string }[];
  onSaved: (updated: DictionaryTable) => void;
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
      const updated = await patchDictionaryTable(table.id, { [column]: next });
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
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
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
            <X className="h-3.5 w-3.5" />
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
          <Check className="h-3.5 w-3.5" />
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
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div className="group/cell relative flex min-h-6 items-center gap-1">
      <span
        className="min-w-0 flex-1 truncate text-sm text-slate-600"
        title={value || undefined}
      >
        {value || "—"}
      </span>
      <button
        type="button"
        title={`修改${column === "category" ? "分类" : column === "table_owner" ? "属主" : "说明"}`}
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

  const reload = React.useCallback(() => setReloadKey((value) => value + 1), []);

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

  function sortHeader(key: SortKey, label: string, className = "", style?: React.CSSProperties) {
    const active = sort?.key === key;
    const Icon = !active ? ArrowUpDown : sort?.desc ? ArrowDown : ArrowUp;
    return (
      <TableHead className={className} style={style}>
        <button
          type="button"
          className="inline-flex items-center gap-1 hover:text-slate-900"
          onClick={() => toggleSort(key)}
        >
          {label}
          <Icon className={`h-3 w-3 ${active ? "text-emerald-600" : "text-slate-300"}`} />
        </button>
      </TableHead>
    );
  }

  function cellFor(row: DictionaryTable, key: ColumnKey) {
    switch (key) {
      case "category":
        return canEdit ? (
          <TableCellEditor
            table={row}
            column="category"
            value={row.category}
            mode="select"
            options={categories.map((item) => ({ value: item.name, label: item.name }))}
            onSaved={handleTableSaved}
          />
        ) : (
          <span className="text-sm text-slate-600">{row.category || "—"}</span>
        );
      case "description":
        return canEdit ? (
          <div className="max-w-md">
            <TableCellEditor
              table={row}
              column="description"
              value={row.description}
              onSaved={handleTableSaved}
            />
          </div>
        ) : (
          <span className="block max-w-md truncate text-sm text-slate-600" title={row.description}>
            {row.description || "—"}
          </span>
        );
      case "tableOwner":
        return canEdit ? (
          <TableCellEditor
            table={row}
            column="table_owner"
            value={row.tableOwner}
            onSaved={handleTableSaved}
          />
        ) : (
          <span className="text-sm text-slate-600">{row.tableOwner || "—"}</span>
        );
      case "isPartition":
        return row.isPartition ? (
          <Badge variant="secondary" className="font-normal">是</Badge>
        ) : (
          <span className="text-xs text-slate-300">—</span>
        );
      case "partitionCount":
        return (
          <span className="font-mono text-xs text-slate-600">
            {row.isPartition ? row.partitionCount : "—"}
          </span>
        );
      case "latestPartition":
        return <span className="font-mono text-xs text-slate-400">{row.latestPartition || "—"}</span>;
      case "earliestPartition":
        return <span className="font-mono text-xs text-slate-400">{row.earliestPartition || "—"}</span>;
      case "fieldCount":
        return <span className="text-sm text-slate-600">{row.fieldCount}</span>;
      case "commentCount":
        return (
          <span className="text-sm text-slate-600" title={`${row.commentCount ?? 0} 条评论`}>
            {row.commentCount ?? 0}
          </span>
        );
      case "isDeprecated":
        return row.isDeprecated ? (
          <Badge variant="destructive" className="whitespace-nowrap font-normal">已弃用</Badge>
        ) : (
          <span className="whitespace-nowrap text-xs text-emerald-600">使用中</span>
        );
      case "ownerName":
        return <span className="text-sm text-slate-600">{row.ownerName}</span>;
      case "updatedAt":
        return <span className="font-mono text-xs text-slate-400">{row.updatedAt.replace("T", " ")}</span>;
    }
  }

  const visibleColumns = COLUMNS.filter((col) => visible[col.key]);
  const colSpan = visibleColumns.length + 1 /* 库表列 */ + 1 /* 收藏列 */ + 1 /* 操作列 */;
  const pinCategoryLeft = PIN_WIDTH.name + PIN_WIDTH.favorite;
  const pinDescriptionLeft =
    pinCategoryLeft + (visible.category ? PIN_WIDTH.category : 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-64">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              className="pl-8"
              placeholder="搜索库表名或说明"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <Select value={database} onValueChange={setDatabase}>
            <SelectTrigger className="w-40">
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
            <SelectTrigger className="w-36">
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
          {canCreate && (
            <Button variant="outline" size="sm" onClick={() => setCategoryDialogOpen(true)}>
              <Settings2 className="mr-1.5 h-4 w-4" /> 管理分类
            </Button>
          )}
          {canCreate && (
            <Button size="sm" onClick={() => { setFormTable(null); setFormOpen(true); }}>
              <Plus className="mr-1.5 h-4 w-4" /> 添加库表
            </Button>
          )}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border bg-white">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50/80">
                {sortHeader("name", "库表", `${PIN_TH} whitespace-nowrap`, pinStyle(0, PIN_WIDTH.name))}
                <TableHead
                  className={`${PIN_TH} text-center`}
                  style={pinStyle(PIN_WIDTH.name, PIN_WIDTH.favorite)}
                  title="我的收藏"
                >
                  <Star className="mx-auto h-3.5 w-3.5 text-amber-400" />
                </TableHead>
                {COLUMNS.map((col) => {
                  if (!visible[col.key]) return null;
                  if (col.key === "category") return sortHeader("category", col.label, `${PIN_TH} whitespace-nowrap`, pinStyle(pinCategoryLeft, PIN_WIDTH.category));
                  if (col.key === "fieldCount") return sortHeader("fieldCount", col.label, "w-24 text-center whitespace-nowrap");
                  if (col.key === "commentCount") return sortHeader("commentCount", col.label, "w-20 text-center whitespace-nowrap");
                  if (col.key === "updatedAt") return sortHeader("updatedAt", col.label, "w-32 whitespace-nowrap");
                  return (
                    <TableHead
                      key={col.key}
                      className={
                        col.key === "description"
                          ? `${PIN_TH} whitespace-nowrap`
                          : col.key === "isPartition" || col.key === "partitionCount"
                            ? "w-20 text-center whitespace-nowrap"
                            : col.key === "isDeprecated"
                              ? "w-20 whitespace-nowrap"
                              : "w-28 whitespace-nowrap"
                      }
                      style={col.key === "description" ? pinStyle(pinDescriptionLeft, PIN_WIDTH.description) : undefined}
                    >
                      {col.label}
                    </TableHead>
                  );
                })}
                <TableHead className="w-16 text-right">操作</TableHead>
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
                      {favoritesOnly ? "点击列表行首的星标即可收藏" : "点击「添加库表」开始登记"}
                    </p>
                  </TableCell>
                </TableRow>
              ) : (
                pagedRows.map((row) => (
                  <TableRow key={row.id} className="hover:bg-slate-50/70">
                    <TableCell className={PIN_TD} style={pinStyle(0, PIN_WIDTH.name)}>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          title="查看字段信息"
                          className="truncate font-mono text-sm text-emerald-700 hover:underline"
                          onClick={() =>
                            router.push(`/workspace/dictionary/?table=${row.id}`)
                          }
                        >
                          {row.databaseName}.{row.tableName}
                        </button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 text-slate-400 hover:text-slate-700"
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
                    <TableCell className={`${PIN_TD} text-center`} style={pinStyle(PIN_WIDTH.name, PIN_WIDTH.favorite)}>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-slate-300 hover:text-amber-500"
                        title={row.isFavorite ? "取消收藏" : "加入我的收藏"}
                        onClick={() => void toggleFavorite(row)}
                      >
                        <Star
                          className={`h-4 w-4 ${row.isFavorite ? "fill-amber-400 text-amber-500" : ""}`}
                        />
                      </Button>
                    </TableCell>
                    {COLUMNS.filter((col) => visible[col.key]).map((col) => (
                      <TableCell
                        key={col.key}
                        className={`whitespace-nowrap ${col.key === "isPartition" || col.key === "fieldCount" || col.key === "commentCount" ? "text-center" : ""} ${col.key === "category" || col.key === "description" ? PIN_TD : ""}`}
                        style={
                          col.key === "category"
                            ? pinStyle(pinCategoryLeft, PIN_WIDTH.category)
                            : col.key === "description"
                              ? pinStyle(pinDescriptionLeft, PIN_WIDTH.description)
                              : undefined
                        }
                      >
                        {cellFor(row, col.key)}
                      </TableCell>
                    ))}
                    <TableCell className="text-right">
                      {canDelete && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-slate-400 hover:text-rose-600"
                          title="删除库表"
                          onClick={() => setDeleteTarget(row)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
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
        onChanged={() => {
          reload();
          listDictionaryCategories()
            .then(setCategories)
            .catch(() => setCategories([]));
        }}
      />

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
