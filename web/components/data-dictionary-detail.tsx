"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Loader2,
  MessageSquare,
  Pencil,
  RefreshCw,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { DataDictionaryTableDialog } from "@/components/data-dictionary-table-dialog";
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
import { getSqlDataSources } from "@/lib/notebooks";
import type { DataSourceOption } from "@/lib/data-sources";
import {
  createDictionaryComment,
  DICTIONARY_COMMENT_CATEGORIES,
  DICTIONARY_FIELD_TYPES,
  deleteDictionaryComment,
  getDictionaryTable,
  listDictionaryComments,
  refreshDictionaryPartitions,
  toggleDictionaryFavorite,
  updateDictionaryComment,
  updateDictionaryField,
  type DictionaryComment,
  type DictionaryCommentCategory,
  type DictionaryField,
  type DictionaryTable,
} from "@/lib/data-dictionary";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const PAGE_SIZE = 20;
const PAGE_SIZE_OPTIONS = [10, 20, 50];
type PartitionSortKey = "name" | "rowCount" | null;

const FIELD_LABELS: Record<
  "field_name" | "field_type" | "description" | "remark",
  string
> = {
  field_name: "字段名",
  field_type: "类型",
  description: "注释",
  remark: "备注",
};

function timeAgo(value: string): string {
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return value;
  const minutes = Math.floor((Date.now() - time) / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return new Date(time).toLocaleDateString("zh-CN");
}

/** A table cell that reveals a pencil on hover and edits just that value. */
function EditableCell({
  field,
  column,
  value,
  canEdit,
  mono = false,
  typeSelect = false,
  onSaved,
}: {
  field: DictionaryField;
  column: keyof typeof FIELD_LABELS;
  value: string;
  canEdit: boolean;
  mono?: boolean;
  typeSelect?: boolean;
  onSaved: (updated: DictionaryField) => void;
}) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(value);
  const [saving, setSaving] = React.useState(false);
  const customType = React.useRef(
    typeSelect && !(DICTIONARY_FIELD_TYPES as readonly string[]).includes(value)
  );
  const cancelRef = React.useRef(false);
  const doneRef = React.useRef(false);

  React.useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);

  if (!canEdit || field.id == null) {
    return <span className={mono ? "font-mono text-xs" : "text-sm"}>{value || "—"}</span>;
  }

  async function save(next?: string) {
    if (doneRef.current || cancelRef.current) return;
    const finalValue = next ?? draft;
    if (finalValue.trim() === value) {
      doneRef.current = true;
      setEditing(false);
      return;
    }
    doneRef.current = true;
    setSaving(true);
    try {
      const updated = await updateDictionaryField(field.id!, { [column]: finalValue });
      onSaved(updated);
      setEditing(false);
      toast.success("已保存");
    } catch (cause) {
      doneRef.current = false;
      toast.error(cause instanceof ApiError ? cause.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  if (editing) {
    return (
      <div className="flex items-center gap-1">
        {typeSelect && !customType.current ? (
          <Select
            value={(DICTIONARY_FIELD_TYPES as readonly string[]).includes(draft) ? draft : "__custom__"}
            onValueChange={(next) => {
              if (next === "__custom__") {
                customType.current = true;
                setDraft("");
              } else {
                setDraft(next);
                void save(next);
              }
            }}
          >
            <SelectTrigger className="h-7 w-28 text-xs">
              <SelectValue placeholder="选择类型" />
            </SelectTrigger>
            <SelectContent>
              {DICTIONARY_FIELD_TYPES.map((type) => (
                <SelectItem key={type} value={type}>
                  {type}
                </SelectItem>
              ))}
              <SelectItem value="__custom__">自定义 / DECIMAL…</SelectItem>
            </SelectContent>
          </Select>
        ) : (
          <Input
            autoFocus
            value={draft}
            disabled={saving}
            placeholder="如 DECIMAL(18,2)"
            className="h-7 w-28 text-xs"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void save();
              if (event.key === "Escape") {
                doneRef.current = true;
                setEditing(false);
              }
            }}
          />
        )}
        <button
          type="button"
          title="保存"
          disabled={saving}
          className="shrink-0 rounded p-0.5 text-emerald-600 hover:bg-emerald-50"
          onClick={() => void save()}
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
        className={`min-w-0 flex-1 truncate ${mono ? "font-mono text-xs" : "text-sm"}`}
        title={value}
      >
        {value || "—"}
      </span>
      <button
        type="button"
        title={`修改${FIELD_LABELS[column]}`}
        className="shrink-0 rounded p-0.5 text-slate-400 opacity-0 transition group-hover/cell:opacity-100 hover:text-emerald-600"
        onClick={() => {
          cancelRef.current = false;
          doneRef.current = false;
          customType.current =
            typeSelect && !(DICTIONARY_FIELD_TYPES as readonly string[]).includes(value);
          setDraft(value);
          setEditing(true);
        }}
      >
        <Pencil className="h-3 w-3" />
      </button>
    </div>
  );
}

export function DataDictionaryDetail() {
  const router = useRouter();
  const { can, data: session } = useSession();
  const canEdit = can("action:dataDictionary:edit");
  const [tableId, setTableId] = React.useState(0);
  const [table, setTable] = React.useState<DictionaryTable | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");
  const [copied, setCopied] = React.useState(false);
  const [partitionPage, setPartitionPage] = React.useState(1);
  const [partitionPageSize, setPartitionPageSize] = React.useState(PAGE_SIZE);
  const [fieldPage, setFieldPage] = React.useState(1);
  const [fieldPageSize, setFieldPageSize] = React.useState(PAGE_SIZE);
  const [comments, setComments] = React.useState<DictionaryComment[]>([]);
  const [commentFilter, setCommentFilter] = React.useState<DictionaryCommentCategory | "全部">("全部");
  const [commentCategory, setCommentCategory] =
    React.useState<DictionaryCommentCategory>("其他");
  const [commentDraft, setCommentDraft] = React.useState("");
  const [submittingComment, setSubmittingComment] = React.useState(false);
  const [editingCommentId, setEditingCommentId] = React.useState<number | null>(null);
  const [editCommentDraft, setEditCommentDraft] = React.useState("");
  const [editCommentCategory, setEditCommentCategory] =
    React.useState<DictionaryCommentCategory>("其他");
  const [favoriting, setFavoriting] = React.useState(false);
  const [partitionSort, setPartitionSort] = React.useState<{
    key: PartitionSortKey;
    desc: boolean;
  } | null>(null);
  const [refreshing, setRefreshing] = React.useState(false);
  const [dataSources, setDataSources] = React.useState<DataSourceOption[]>([]);
  const [refreshSourceId, setRefreshSourceId] = React.useState("");
  const [refreshOpen, setRefreshOpen] = React.useState(false);
  const [editOpen, setEditOpen] = React.useState(false);
  // 受控页签：非分区表不提供「分区信息」页签，若当前停在该页签（如编辑后变为非分区）自动回到字段信息。
  const [activeTab, setActiveTab] = React.useState<"fields" | "partitions" | "comments">("fields");

  React.useEffect(() => {
    if (table && !table.isPartition && activeTab === "partitions") setActiveTab("fields");
  }, [table, activeTab]);

  React.useEffect(() => {
    getSqlDataSources()
      .then((list) => {
        setDataSources(list);
        setRefreshSourceId((current) => current || (list[0] ? String(list[0].id) : ""));
      })
      .catch(() => setDataSources([]));
  }, []);

  React.useEffect(() => {
    const rawId = new URLSearchParams(window.location.search).get("table");
    const id = Number(rawId);
    if (!rawId || !Number.isInteger(id) || id <= 0) {
      setError("未指定要查看的库表");
      setLoading(false);
      return;
    }
    setTableId(id);

    let active = true;
    getDictionaryTable(id)
      .then((result) => {
        if (active) setTable(result);
      })
      .catch((cause) => {
        if (active) {
          setError(cause instanceof ApiError ? cause.message : "读取字段信息失败");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    if (!tableId) return;
    let active = true;
    listDictionaryComments(tableId)
      .then((items) => {
        if (active) setComments(items);
      })
      .catch(() => {
        if (active) setComments([]);
      });
    return () => {
      active = false;
    };
  }, [tableId]);

  const filteredComments =
    commentFilter === "全部"
      ? comments
      : comments.filter((item) => item.category === commentFilter);

  function handleFieldSaved(updated: DictionaryField) {
    setTable((current) =>
      current
        ? {
            ...current,
            fields: current.fields?.map((item) =>
              item.id === updated.id ? updated : item
            ),
          }
        : current
    );
  }

  async function submitComment() {
    const content = commentDraft.trim();
    if (!content || !tableId) return;
    setSubmittingComment(true);
    try {
      const created = await createDictionaryComment(tableId, {
        category: commentCategory,
        content,
      });
      setComments((items) => [created, ...items]);
      setCommentDraft("");
      toast.success("评论已发表");
    } catch (cause) {
      toast.error(cause instanceof ApiError ? cause.message : "发表评论失败");
    } finally {
      setSubmittingComment(false);
    }
  }

  function startCommentEdit(comment: DictionaryComment) {
    setEditingCommentId(comment.id);
    setEditCommentDraft(comment.content);
    setEditCommentCategory(comment.category);
  }

  async function saveCommentEdit() {
    const content = editCommentDraft.trim();
    if (editingCommentId == null || !content) return;
    try {
      const updated = await updateDictionaryComment(editingCommentId, {
        category: editCommentCategory,
        content,
      });
      setComments((items) => items.map((item) => (item.id === updated.id ? updated : item)));
      setEditingCommentId(null);
      toast.success("评论已更新");
    } catch (cause) {
      toast.error(cause instanceof ApiError ? cause.message : "更新评论失败");
    }
  }

  async function removeComment(id: number) {
    try {
      await deleteDictionaryComment(id);
      setComments((items) => items.filter((item) => item.id !== id));
      toast.success("评论已删除");
    } catch (cause) {
      toast.error(cause instanceof ApiError ? cause.message : "删除评论失败");
    }
  }

  function closeTab() {
    if (window.opener) {
      window.close();
      return;
    }
    router.push("/workspace/dictionary/");
  }

  function copyName() {
    if (!table) return;
    const fullName = table.databaseName
      ? `${table.databaseName}.${table.tableName}`
      : table.tableName;
    void navigator.clipboard
      .writeText(fullName)
      .then(() => {
        setCopied(true);
        toast.success(`已复制：${fullName}`);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => toast.error("复制失败，请手动复制"));
  }

  async function toggleFavorite() {
    if (!table || favoriting) return;
    setFavoriting(true);
    try {
      const result = await toggleDictionaryFavorite(table.id);
      setTable({ ...table, isFavorite: result.isFavorite });
      toast.success(result.isFavorite ? "已加入我的收藏" : "已取消收藏");
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "操作失败");
    } finally {
      setFavoriting(false);
    }
  }

  function openRefresh() {
    if (!table) return;
    // Prefer the data source saved with the table, fall back to the first visible one.
    const preferred = table.defaultDataSourceId
      ? String(table.defaultDataSourceId)
      : dataSources[0]
        ? String(dataSources[0].id)
        : "";
    setRefreshSourceId(preferred);
    setRefreshOpen(true);
  }

  async function doRefresh() {
    if (!table || !refreshSourceId) {
      toast.error("请先选择 Impala / Hive 数据源");
      return;
    }
    setRefreshing(true);
    try {
      const result = await refreshDictionaryPartitions(table.id, Number(refreshSourceId));
      setTable(result);
      setPartitionPage(1);
      setRefreshOpen(false);
      toast.success(
        result.countError
          ? `分区已刷新，但数据量统计失败：${result.countError}`
          : `分区已刷新：${result.partitionCount} 个分区`
      );
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "刷新分区失败");
    } finally {
      setRefreshing(false);
    }
  }

  const fields = table?.fields ?? [];
  const fieldPageCount = Math.max(1, Math.ceil(fields.length / fieldPageSize));
  const currentFieldPage = Math.min(fieldPage, fieldPageCount);
  const pagedFields = fields.slice(
    (currentFieldPage - 1) * fieldPageSize,
    currentFieldPage * fieldPageSize
  );

  const sortedPartitions = React.useMemo(() => {
    const source = table?.partitions ?? [];
    if (!partitionSort) return source;
    const copy = [...source];
    copy.sort((a, b) => {
      const av = partitionSort.key === "rowCount" ? (a.rowCount ?? -1) : a.name;
      const bv = partitionSort.key === "rowCount" ? (b.rowCount ?? -1) : b.name;
      const cmp =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : String(av).localeCompare(String(bv));
      return partitionSort.desc ? -cmp : cmp;
    });
    return copy;
  }, [table, partitionSort]);
  const partitionPageCount = Math.max(1, Math.ceil(sortedPartitions.length / partitionPageSize));
  const currentPartitionPage = Math.min(partitionPage, partitionPageCount);
  const pagedPartitions = sortedPartitions.slice(
    (currentPartitionPage - 1) * partitionPageSize,
    currentPartitionPage * partitionPageSize
  );

  function partitionSortHeader(key: Exclude<PartitionSortKey, null>, label: string, className = "") {
    const active = partitionSort?.key === key;
    const Icon = !active ? ArrowUpDown : partitionSort?.desc ? ArrowDown : ArrowUp;
    return (
      <TableHead className={className}>
        <button
          type="button"
          className="inline-flex items-center gap-1 hover:text-slate-900"
          onClick={() => {
            setPartitionSort((current) => {
              if (!current || current.key !== key) return { key, desc: false };
              if (!current.desc) return { key, desc: true };
              return null;
            });
            setPartitionPage(1);
          }}
        >
          {label}
          <Icon className={`h-3 w-3 ${active ? "text-emerald-600" : "text-slate-300"}`} />
        </button>
      </TableHead>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <Button variant="outline" size="sm" onClick={closeTab}>
          <ArrowLeft className="h-4 w-4" /> 关闭标签页
        </Button>
        {table && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={favoriting}
              onClick={() => void toggleFavorite()}
            >
              <Star
                className={`h-4 w-4 ${table.isFavorite ? "fill-amber-400 text-amber-500" : ""}`}
              />
              {table.isFavorite ? "已收藏" : "收藏"}
            </Button>
            {/* 仅分区表提供「刷新分区」；非分区表的分区信息由「编辑库表」里的获取动作同步 */}
            {table.isPartition && (
              <Button variant="outline" size="sm" onClick={openRefresh}>
                <RefreshCw className="h-4 w-4" /> 刷新分区
              </Button>
            )}
            {canEdit && (
              <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
                <Pencil className="h-4 w-4" /> 编辑库表
              </Button>
            )}
          </div>
        )}
      </div>

      {loading ? (
        <div className="flex h-64 items-center justify-center rounded-xl border bg-card text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载中…
        </div>
      ) : error || !table ? (
        <div className="flex h-64 flex-col items-center justify-center gap-3 rounded-xl border bg-card text-sm text-muted-foreground">
          <span>{error || "未找到该库表"}</span>
          <Button variant="outline" size="sm" onClick={() => router.push("/workspace/dictionary/")}>
            返回数据字典
          </Button>
        </div>
      ) : (
        <>
          <div className="rounded-xl border bg-card p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-xl font-semibold tracking-tight font-mono">
                    {table.databaseName}.{table.tableName}
                  </h1>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-slate-400 hover:text-slate-700"
                    title="复制库表名"
                    onClick={copyName}
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </Button>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  {table.description || "手动登记的库表字段信息"}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{table.category || "未分类"}</Badge>
                <Badge variant="outline">{table.tableOwner || "未指定属主"}</Badge>
                {table.isPartition ? <Badge>分区表</Badge> : null}
                {table.isDeprecated ? <Badge variant="destructive">已弃用</Badge> : null}
              </div>
            </div>
            <div className="mt-4 grid gap-2 text-xs text-muted-foreground sm:grid-cols-2 lg:grid-cols-4">
              <span>字段数：{table.fields?.length ?? table.fieldCount}</span>
              <span>分区数：{table.isPartition ? table.partitionCount : 0}</span>
              <span>最新分区：{table.latestPartition || "—"}</span>
              <span>最早分区：{table.earliestPartition || "—"}</span>
            </div>
          </div>

          <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)}>
            <TabsList>
              <TabsTrigger value="fields">字段信息 ({fields.length})</TabsTrigger>
              {/* 仅分区表提供「分区信息」页签 */}
              {table.isPartition && (
                <TabsTrigger value="partitions">分区信息 ({table.partitionCount})</TabsTrigger>
              )}
              <TabsTrigger value="comments">
                <MessageSquare className="mr-1.5 h-3.5 w-3.5" /> 评论 ({comments.length})
              </TabsTrigger>
            </TabsList>

            <TabsContent value="fields">
              <div className="rounded-xl border bg-card shadow-sm">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12 text-center">#</TableHead>
                      <TableHead className="w-44">字段名</TableHead>
                      <TableHead className="w-32">类型</TableHead>
                      <TableHead className="w-56">注释</TableHead>
                      <TableHead>备注</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pagedFields.length ? (
                      pagedFields.map((field, index) => (
                        <TableRow key={field.id ?? index} className="hover:bg-slate-50/70">
                          <TableCell className="text-center text-xs text-muted-foreground">
                            {(currentFieldPage - 1) * fieldPageSize + index + 1}
                          </TableCell>
                          <TableCell>
                            <EditableCell
                              field={field}
                              column="field_name"
                              value={field.fieldName}
                              canEdit={canEdit}
                              mono
                              onSaved={handleFieldSaved}
                            />
                          </TableCell>
                          <TableCell>
                            <EditableCell
                              field={field}
                              column="field_type"
                              value={field.fieldType}
                              canEdit={canEdit}
                              mono
                              typeSelect
                              onSaved={handleFieldSaved}
                            />
                          </TableCell>
                          <TableCell>
                            <EditableCell
                              field={field}
                              column="description"
                              value={field.description}
                              canEdit={canEdit}
                              onSaved={handleFieldSaved}
                            />
                          </TableCell>
                          <TableCell>
                            <EditableCell
                              field={field}
                              column="remark"
                              value={field.remark}
                              canEdit={canEdit}
                              onSaved={handleFieldSaved}
                            />
                          </TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={5} className="h-24 text-center text-xs text-muted-foreground">
                          该表尚未登记字段
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    每页
                    <Select
                      value={String(fieldPageSize)}
                      onValueChange={(value) => {
                        setFieldPageSize(Number(value));
                        setFieldPage(1);
                      }}
                    >
                      <SelectTrigger className="h-7 w-16">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {PAGE_SIZE_OPTIONS.map((size) => (
                          <SelectItem key={size} value={String(size)}>{size}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    条
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground">
                      共 {fields.length} 个字段 · 第 {currentFieldPage}/{fieldPageCount} 页
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-7 w-7"
                        disabled={currentFieldPage <= 1}
                        title="上一页"
                        onClick={() => setFieldPage((p) => Math.max(1, p - 1))}
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-7 w-7"
                        disabled={currentFieldPage >= fieldPageCount}
                        title="下一页"
                        onClick={() => setFieldPage((p) => Math.min(fieldPageCount, p + 1))}
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </TabsContent>

            {table.isPartition && (
            <TabsContent value="partitions">
              <div className="rounded-xl border bg-card shadow-sm">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-16 text-center">#</TableHead>
                      {partitionSortHeader("name", "分区")}
                      {partitionSortHeader("rowCount", "数据量", "w-40 text-right")}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pagedPartitions.length ? (
                      pagedPartitions.map((item, index) => (
                        <TableRow key={`${item.name}-${index}`}>
                          <TableCell className="text-center text-xs text-muted-foreground">
                            {(currentPartitionPage - 1) * partitionPageSize + index + 1}
                          </TableCell>
                          <TableCell className="font-mono text-xs">{item.name}</TableCell>
                          <TableCell className="text-right font-mono text-xs">
                            {item.rowCount == null ? "—" : item.rowCount.toLocaleString()}
                          </TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={3} className="h-24 text-center text-xs text-muted-foreground">
                          {table.isPartition ? "该表暂无分区数据" : "该表不是分区表"}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    每页
                    <Select
                      value={String(partitionPageSize)}
                      onValueChange={(value) => {
                        setPartitionPageSize(Number(value));
                        setPartitionPage(1);
                      }}
                    >
                      <SelectTrigger className="h-7 w-16">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {PAGE_SIZE_OPTIONS.map((size) => (
                          <SelectItem key={size} value={String(size)}>{size}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    条
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground">
                      共 {sortedPartitions.length} 个分区 · 第 {currentPartitionPage}/{partitionPageCount} 页
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-7 w-7"
                        disabled={currentPartitionPage <= 1}
                        title="上一页"
                        onClick={() => setPartitionPage((p) => Math.max(1, p - 1))}
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-7 w-7"
                        disabled={currentPartitionPage >= partitionPageCount}
                        title="下一页"
                        onClick={() => setPartitionPage((p) => Math.min(partitionPageCount, p + 1))}
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </TabsContent>
            )}

            <TabsContent value="comments">
              <div className="space-y-4">
                <div className="rounded-xl border bg-card p-4 shadow-sm">
                  <div className="mb-3 flex items-center gap-2">
                    <MessageSquare className="h-4 w-4 text-slate-500" />
                    <h2 className="text-sm font-semibold">发表评论</h2>
                  </div>
                  <div className="flex flex-wrap items-start gap-2">
                    <Select
                      value={commentCategory}
                      onValueChange={(value) =>
                        setCommentCategory(value as DictionaryCommentCategory)
                      }
                    >
                      <SelectTrigger className="w-32">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {DICTIONARY_COMMENT_CATEGORIES.map((category) => (
                          <SelectItem key={category} value={category}>
                            {category}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <textarea
                      value={commentDraft}
                      onChange={(event) => setCommentDraft(event.target.value)}
                      placeholder="写下这张表的关联逻辑、使用注意事项或其他说明…"
                      rows={2}
                      className="min-h-[64px] min-w-[240px] flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus:ring-1 focus:ring-ring"
                    />
                    <Button
                      disabled={submittingComment || !commentDraft.trim()}
                      onClick={() => void submitComment()}
                    >
                      {submittingComment && (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      )}
                      发表
                    </Button>
                  </div>
                </div>

                <div className="rounded-xl border bg-card shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
                    <h2 className="text-sm font-semibold">
                      全部评论 ({comments.length})
                      {commentFilter !== "全部" && (
                        <span className="ml-2 font-normal text-muted-foreground">
                          · {commentFilter} {filteredComments.length} 条
                        </span>
                      )}
                    </h2>
                    <Select
                      value={commentFilter}
                      onValueChange={(value) =>
                        setCommentFilter(value as DictionaryCommentCategory | "全部")
                      }
                    >
                      <SelectTrigger className="h-8 w-32 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="全部">全部主题</SelectItem>
                        {DICTIONARY_COMMENT_CATEGORIES.map((category) => (
                          <SelectItem key={category} value={category}>
                            {category}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {filteredComments.length ? (
                    <ul className="divide-y">
                      {filteredComments.map((comment) => {
                        const own = comment.userId === session.user?.id || session.is_admin;
                        const editing = editingCommentId === comment.id;
                        return (
                          <li key={comment.id} className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-50 text-[10px] font-medium text-emerald-700">
                                {comment.authorName.slice(0, 1)}
                              </span>
                              <span className="text-xs font-medium">{comment.authorName}</span>
                              <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-normal">
                                {comment.category}
                              </Badge>
                              <span className="text-xs text-muted-foreground">
                                {timeAgo(comment.createdAt)}
                              </span>
                              {own && !editing && (
                                <div className="ml-auto flex items-center gap-1">
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6 text-slate-400 hover:text-emerald-600"
                                    title="编辑评论"
                                    onClick={() => startCommentEdit(comment)}
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6 text-slate-400 hover:text-rose-600"
                                    title="删除评论"
                                    onClick={() => void removeComment(comment.id)}
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </Button>
                                </div>
                              )}
                            </div>
                            {editing ? (
                              <div className="mt-2 flex flex-wrap items-start gap-2">
                                <Select
                                  value={editCommentCategory}
                                  onValueChange={(value) =>
                                    setEditCommentCategory(value as DictionaryCommentCategory)
                                  }
                                >
                                  <SelectTrigger className="w-32">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {DICTIONARY_COMMENT_CATEGORIES.map((category) => (
                                      <SelectItem key={category} value={category}>
                                        {category}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <textarea
                                  value={editCommentDraft}
                                  onChange={(event) => setEditCommentDraft(event.target.value)}
                                  rows={2}
                                  className="min-h-[64px] min-w-[240px] flex-1 rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-ring"
                                />
                                <Button size="sm" onClick={() => void saveCommentEdit()}>
                                  保存
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setEditingCommentId(null)}
                                >
                                  取消
                                </Button>
                              </div>
                            ) : (
                              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-700">
                                {comment.content}
                              </p>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <div className="flex h-24 items-center justify-center text-xs text-muted-foreground">
                      {commentFilter === "全部"
                        ? "暂无评论，欢迎补充信息"
                        : `暂无「${commentFilter}」主题的评论`}
                    </div>
                  )}
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </>
      )}

      <Dialog open={refreshOpen} onOpenChange={setRefreshOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>刷新分区信息</DialogTitle>
            <DialogDescription>
              重新执行 SHOW PARTITIONS 更新分区数、最新/最早分区及各分区数据量。请选择用于连接数仓的数据源。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-600">数据源</label>
            <Select value={refreshSourceId} onValueChange={setRefreshSourceId}>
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
            <Button variant="outline" onClick={() => setRefreshOpen(false)}>
              取消
            </Button>
            <Button disabled={refreshing || !refreshSourceId} onClick={() => void doRefresh()}>
              {refreshing && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              刷新
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DataDictionaryTableDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        table={table}
        onSaved={() => {
          setEditOpen(false);
          if (!tableId) return;
          getDictionaryTable(tableId)
            .then((result) => {
              setTable(result);
              setFieldPage(1);
              setPartitionPage(1);
            })
            .catch((cause) =>
              toast.error(cause instanceof ApiError ? cause.message : "读取库表信息失败")
            );
        }}
      />
    </div>
  );
}
