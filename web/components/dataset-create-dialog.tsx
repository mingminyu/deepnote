"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Database,
  FileSpreadsheet,
  Layers3,
  Loader2,
  Search,
  Sparkles,
  Table2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { CollapsibleSql } from "@/components/collapsible-sql";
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { DataSourceOption } from "@/lib/data-sources";
import {
  createDataset,
  parseDatasetUpload,
  previewDatasetTable,
  previewFeatureSql,
  type Dataset,
  type DatasetColumn,
  type DatasetSourceType,
  type UploadParseResult,
} from "@/lib/datasets";
import { listFeatureGroups, type Feature, type FeatureGroup } from "@/lib/features";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dataSources: DataSourceOption[];
  onCreated: (dataset: Dataset) => void;
}

const warehouseSources = (list: DataSourceOption[]) =>
  list.filter((ds) => ds.type === "impala" || ds.type === "hive");

export function DatasetCreateDialog({ open, onOpenChange, dataSources, onCreated }: Props) {
  const [tab, setTab] = React.useState<DatasetSourceType>("upload");

  // shared fields
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [dataSourceId, setDataSourceId] = React.useState<number>(0);
  const [databaseName, setDatabaseName] = React.useState("");
  const [tableName, setTableName] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  // upload flow
  const [parsed, setParsed] = React.useState<UploadParseResult | null>(null);
  const [parsing, setParsing] = React.useState(false);

  // table flow
  const [describing, setDescribing] = React.useState(false);
  const [tableColumns, setTableColumns] = React.useState<DatasetColumn[]>([]);

  // feature flow: group tree on the left, selected features on the right
  const [featureGroups, setFeatureGroups] = React.useState<FeatureGroup[]>([]);
  const [loadingTree, setLoadingTree] = React.useState(false);
  const [expanded, setExpanded] = React.useState<number[]>([]);
  const [featureSearch, setFeatureSearch] = React.useState("");
  const [availableIds, setAvailableIds] = React.useState<number[]>([]);
  const [selected, setSelected] = React.useState<Feature[]>([]);
  const [removeIds, setRemoveIds] = React.useState<number[]>([]);
  const [startDate, setStartDate] = React.useState("");
  const [endDate, setEndDate] = React.useState("");
  const [grain, setGrain] = React.useState<"user" | "loan">("user");
  const [featureSql, setFeatureSql] = React.useState("");
  const [previewingSql, setPreviewingSql] = React.useState(false);

  const sources = warehouseSources(dataSources);

  React.useEffect(() => {
    if (open && sources.length && !dataSourceId) setDataSourceId(sources[0].id);
  }, [open, sources, dataSourceId]);

  React.useEffect(() => {
    if (!open || tab !== "feature") return;
    let cancelled = false;
    setLoadingTree(true);
    listFeatureGroups()
      .then((groups) => {
        if (cancelled) return;
        setFeatureGroups(groups);
        setExpanded((prev) => (prev.length ? prev : groups.map((group) => group.id)));
      })
      .catch(() => {
        if (cancelled) return;
        setFeatureGroups([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingTree(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, tab]);

  const reset = () => {
    setName("");
    setDescription("");
    setDatabaseName("");
    setTableName("");
    setParsed(null);
    setTableColumns([]);
    setAvailableIds([]);
    setSelected([]);
    setRemoveIds([]);
    setFeatureSearch("");
    setStartDate("");
    setEndDate("");
    setFeatureSql("");
  };

  const handleClose = () => {
    if (submitting) return;
    reset();
    onOpenChange(false);
  };

  // ---- Way 1: upload ----------------------------------------------------
  const handleFile = async (file: File) => {
    setParsing(true);
    setParsed(null);
    try {
      const ext = file.name.split(".").pop()?.toLowerCase();
      let payload: { file_name: string; content?: string; excel_base64?: string };
      if (ext === "xlsx" || ext === "xls") {
        // Read Excel as base64; parsing happens on the backend via openpyxl.
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const result = String(reader.result ?? "");
            resolve(result.slice(result.indexOf(",") + 1));
          };
          reader.onerror = () => reject(new Error("读取文件失败"));
          reader.readAsDataURL(file);
        });
        payload = { file_name: file.name, excel_base64: base64 };
      } else {
        payload = { file_name: file.name, content: await file.text() };
      }
      const result = await parseDatasetUpload(payload);
      setParsed(result);
      if (!name) setName(file.name.replace(/\.[^.]+$/, ""));
      if (!tableName) setTableName(`ds_${Date.now()}`);
      if (result.truncated) toast.info(`数据较大，仅预览前 ${result.rows.length} 行`);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "文件解析失败");
    } finally {
      setParsing(false);
    }
  };

  // ---- Way 2: describe existing table ----------------------------------
  const handleDescribe = async () => {
    if (!dataSourceId || !tableName) {
      toast.error("请先选择数据源并填写表名");
      return;
    }
    setDescribing(true);
    try {
      const result = await previewDatasetTable({
        data_source_id: dataSourceId,
        database_name: databaseName,
        table_name: tableName,
      });
      if (result.ok) {
        setTableColumns(result.columns);
        toast.success(`已读取 ${result.columns.length} 个字段`);
      } else {
        toast.error(result.error || "DESCRIBE 失败，可手动填写字段或留空");
        setTableColumns([]);
      }
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "读取表结构失败");
    } finally {
      setDescribing(false);
    }
  };

  // ---- Way 3: feature groups -> partitioned wide table ------------------
  const allFeatures = React.useMemo(
    () => featureGroups.flatMap((group) => group.variables ?? []),
    [featureGroups]
  );
  const selectedSet = React.useMemo(
    () => new Set(selected.map((item) => item.id)),
    [selected]
  );

  const treeNodes = React.useMemo(() => {
    return featureGroups.map((group) => ({
      id: group.id,
      name: group.name,
      meta: `${group.category || "未分类"} · ${group.variables?.length ?? 0} 个特征`,
      features: group.variables ?? [],
    }));
  }, [featureGroups]);

  const filteredNodes = React.useMemo(() => {
    const keyword = featureSearch.trim().toLowerCase();
    if (!keyword) return treeNodes;
    return treeNodes
      .map((node) => ({
        ...node,
        features: node.name.toLowerCase().includes(keyword)
          ? node.features
          : node.features.filter(
              (item) =>
                item.name.toLowerCase().includes(keyword) ||
                (item.description || "").toLowerCase().includes(keyword)
            ),
      }))
      .filter((node) => node.features.length > 0);
  }, [treeNodes, featureSearch]);

  const toggleAvailable = (id: number) => {
    setAvailableIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleGroupAvailable = (items: Feature[]) => {
    const pending = items.filter((item) => !selectedSet.has(item.id)).map((item) => item.id);
    if (!pending.length) return;
    const allChecked = pending.every((id) => availableIds.includes(id));
    setAvailableIds((prev) =>
      allChecked
        ? prev.filter((id) => !pending.includes(id))
        : Array.from(new Set([...prev, ...pending]))
    );
  };

  const addFeatures = () => {
    const added = allFeatures.filter(
      (item) => availableIds.includes(item.id) && !selectedSet.has(item.id)
    );
    if (!added.length) {
      toast.info("请先勾选左侧特征");
      return;
    }
    setSelected((prev) => [...prev, ...added]);
    setAvailableIds([]);
  };

  const removeFeatures = () => {
    setSelected((prev) => prev.filter((item) => !removeIds.includes(item.id)));
    setRemoveIds([]);
  };

  const handlePreviewFeatureSql = async () => {
    if (!dataSourceId || !tableName || selected.length === 0 || !startDate) {
      toast.error("请选择数据源、填写目标表与开始日期，并在右侧加入特征");
      return;
    }
    setPreviewingSql(true);
    try {
      const result = await previewFeatureSql({
        data_source_id: dataSourceId,
        database_name: databaseName,
        table_name: tableName,
        feature_ids: selected.map((item) => item.id),
        batch_date: startDate,
        batch_date_end: endDate || startDate,
        grain,
      });
      setFeatureSql(result.sql);
      toast.success(
        `已生成 ${result.featureCount} 个特征、${result.dates.length} 个分区的 SQL`
      );
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "生成 SQL 失败");
    } finally {
      setPreviewingSql(false);
    }
  };

  // ---- submit -----------------------------------------------------------
  const handleSubmit = async () => {
    if (!name.trim()) {
      toast.error("请填写数据集名称");
      return;
    }
    if (!dataSourceId) {
      toast.error("请选择数据源");
      return;
    }
    if (!tableName.trim()) {
      toast.error("请填写目标表名");
      return;
    }
    if (tab === "upload" && !parsed) {
      toast.error("请先上传文件并解析");
      return;
    }
    if (tab === "feature" && selected.length === 0) {
      toast.error("请至少添加一个特征");
      return;
    }
    if (tab === "feature" && !startDate) {
      toast.error("请填写开始日期");
      return;
    }

    const columns = tab === "upload" ? parsed?.columns ?? [] : tab === "table" ? tableColumns : [];
    setSubmitting(true);
    try {
      const created = await createDataset({
        name: name.trim(),
        description: description.trim(),
        source_type: tab,
        data_source_id: dataSourceId,
        database_name: databaseName.trim(),
        table_name: tableName.trim(),
        columns,
        row_count: tab === "upload" ? parsed?.rowCount ?? 0 : 0,
        feature_ids: tab === "feature" ? selected.map((item) => item.id) : [],
        batch_date: tab === "feature" ? startDate : "",
        batch_date_end: tab === "feature" ? endDate || startDate : "",
        grain: tab === "feature" ? grain : "user",
        file_name: tab === "upload" ? parsed?.fileName ?? "" : "",
        rows: tab === "upload" ? parsed?.rows ?? [] : [],
        execute: true,
      });
      if (created.status === "failed") {
        toast.warning("数据集已保存，但建表执行失败：" + created.error);
      } else {
        toast.success("数据集创建成功");
      }
      onCreated(created);
      handleClose();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "创建失败");
    } finally {
      setSubmitting(false);
    }
  };

  const sourceSelect = (
    <div className="space-y-1.5">
      <Label>数据源（Impala / Hive）</Label>
      <Select value={String(dataSourceId)} onValueChange={(v) => setDataSourceId(Number(v))}>
        <SelectTrigger>
          <SelectValue placeholder="选择数据源" />
        </SelectTrigger>
        <SelectContent>
          {sources.length === 0 && (
            <div className="px-2 py-4 text-center text-xs text-slate-400">暂无 Impala/Hive 数据源</div>
          )}
          {sources.map((ds) => (
            <SelectItem key={ds.id} value={String(ds.id)}>
              {ds.name} · {ds.type.toUpperCase()}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(v) => (v ? onOpenChange(true) : handleClose())}>
      <DialogContent
        className={cn(
          "overflow-hidden p-6",
          tab === "feature" ? "max-w-5xl" : "max-w-3xl"
        )}
      >
        {/* 滚动放在内层，避免原生滚动条的方角与弹窗圆角叠加 */}
        <div className="flex max-h-[calc(88vh-3rem)] flex-col gap-4 overflow-y-auto pr-2">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Database className="h-5 w-5 text-violet-600" /> 新建数据集
          </DialogTitle>
          <DialogDescription>选择一种方式创建数据集，最终都会在 Impala/Hive 中形成一张可复用的表。</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>数据集名称 <span className="text-rose-500">*</span></Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：用户画像宽表" />
          </div>
          <div className="space-y-1.5">
            <Label>描述</Label>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="可选，说明用途" />
          </div>
        </div>

        <Tabs value={tab} onValueChange={(v) => setTab(v as DatasetSourceType)}>
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="upload" className="gap-1.5">
              <FileSpreadsheet className="h-3.5 w-3.5" /> 上传文件
            </TabsTrigger>
            <TabsTrigger value="table" className="gap-1.5">
              <Table2 className="h-3.5 w-3.5" /> 指定表
            </TabsTrigger>
            <TabsTrigger value="feature" className="gap-1.5">
              <Sparkles className="h-3.5 w-3.5" /> 从特征仓库
            </TabsTrigger>
          </TabsList>

          {/* Way 1 */}
          <TabsContent value="upload" className="space-y-3 pt-3">
            <div className="rounded-lg border border-dashed p-5 text-center">
              <input
                type="file"
                accept=".csv,.tsv,.txt,.xlsx,.xls"
                className="hidden"
                id="dataset-file-input"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFile(file);
                  e.target.value = "";
                }}
              />
              <label htmlFor="dataset-file-input" className="cursor-pointer">
                <FileSpreadsheet className="mx-auto h-8 w-8 text-slate-400" />
                <p className="mt-2 text-sm font-medium">点击上传本地 CSV / Excel 文件</p>
                <p className="mt-1 text-xs text-slate-400">自动解析表头、推断字段类型并生成建表语句</p>
              </label>
            </div>
            {parsing && (
              <div className="flex items-center justify-center gap-2 py-3 text-sm text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" /> 正在解析文件…
              </div>
            )}
            {parsed && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm">
                  <Badge variant="secondary">{parsed.fileName}</Badge>
                  <span className="text-slate-500">{parsed.rowCount} 行 · {parsed.columns.length} 列</span>
                </div>
                <div className="max-h-40 overflow-auto rounded border">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-slate-50">
                      <tr>
                        {parsed.columns.map((c) => (
                          <th key={c.name} className="border-b px-2 py-1.5 text-left font-medium">
                            {c.name} <span className="text-slate-400">({c.type})</span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {parsed.rows.slice(0, 5).map((row, i) => (
                        <tr key={i}>
                          {parsed.columns.map((_, j) => (
                            <td key={j} className="border-b px-2 py-1 text-slate-600">{row[j] ?? ""}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              {sourceSelect}
              <div className="space-y-1.5">
                <Label>数据库名</Label>
                <Input value={databaseName} onChange={(e) => setDatabaseName(e.target.value)} placeholder="例如：dw（可留空）" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>目标表名 <span className="text-rose-500">*</span></Label>
              <Input value={tableName} onChange={(e) => setTableName(e.target.value)} placeholder="新建表的名称" />
            </div>
          </TabsContent>

          {/* Way 2 */}
          <TabsContent value="table" className="space-y-3 pt-3">
            <p className="rounded-md bg-slate-50 p-2.5 text-xs text-slate-500">
              直接指定 Impala/Hive 中已存在的表，登记为数据集。系统会尝试读取字段结构。
            </p>
            <div className="grid grid-cols-2 gap-3">
              {sourceSelect}
              <div className="space-y-1.5">
                <Label>数据库名</Label>
                <Input value={databaseName} onChange={(e) => setDatabaseName(e.target.value)} placeholder="例如：dw" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>表名 <span className="text-rose-500">*</span></Label>
              <div className="flex gap-2">
                <Input value={tableName} onChange={(e) => setTableName(e.target.value)} placeholder="已存在的表名" />
                <Button variant="outline" onClick={handleDescribe} disabled={describing}>
                  {describing ? <Loader2 className="h-4 w-4 animate-spin" /> : "读取字段"}
                </Button>
              </div>
            </div>
            {tableColumns.length > 0 && (
              <div className="space-y-1.5">
                <Label>字段结构（{tableColumns.length} 个）</Label>
                <div className="max-h-32 overflow-auto rounded border p-2 text-xs">
                  {tableColumns.map((c) => (
                    <div key={c.name} className="flex justify-between py-0.5">
                      <span className="font-mono">{c.name}</span>
                      <span className="text-slate-400">{c.type}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </TabsContent>

          {/* Way 3 */}
          <TabsContent value="feature" className="space-y-3 pt-3">
            <p className="rounded-md bg-violet-50 p-2.5 text-xs text-violet-700">
              按特征组展开勾选特征，右侧决定最终进入宽表的特征；目标表以 <code className="font-mono">batchdate</code> 作为唯一分区，时间范围内逐日覆盖写入。
            </p>
            <div className="grid grid-cols-3 gap-3">
              {sourceSelect}
              <div className="space-y-1.5">
                <Label>数据库名</Label>
                <Input value={databaseName} onChange={(e) => setDatabaseName(e.target.value)} placeholder="例如：dw（可留空）" />
              </div>
              <div className="space-y-1.5">
                <Label>目标表名 <span className="text-rose-500">*</span></Label>
                <Input value={tableName} onChange={(e) => setTableName(e.target.value)} placeholder="新建宽表名称" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label>数据粒度</Label>
                <Select value={grain} onValueChange={(v) => setGrain(v as "user" | "loan")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="user">用户（cust_no）</SelectItem>
                    <SelectItem value="loan">借据（cust_no + loan_no）</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>开始日期 <span className="text-rose-500">*</span></Label>
                <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>结束日期（含）</Label>
                <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} min={startDate} />
              </div>
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-2">
              {/* Available: feature-group tree */}
              <div className="flex min-w-0 flex-col rounded-lg border">
                <div className="space-y-2 border-b p-2">
                  <div className="flex items-center gap-1.5 text-sm font-medium">
                    <Layers3 className="h-4 w-4 text-violet-600" /> 可选特征（按特征组）
                  </div>
                  <div className="relative">
                    <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                    <Input
                      className="h-8 pl-8 text-xs"
                      value={featureSearch}
                      onChange={(e) => setFeatureSearch(e.target.value)}
                      placeholder="搜索特征组 / 特征名 / 描述"
                    />
                  </div>
                </div>
                <div className="h-64 space-y-1 overflow-auto p-2">
                  {loadingTree && (
                    <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> 正在加载特征仓库…
                    </div>
                  )}
                  {!loadingTree && filteredNodes.length === 0 && (
                    <p className="py-8 text-center text-xs text-slate-400">暂无特征组或特征</p>
                  )}
                  {filteredNodes.map((node) => {
                    const pending = node.features
                      .filter((item) => !selectedSet.has(item.id))
                      .map((item) => item.id);
                    const checkedCount = pending.filter((id) => availableIds.includes(id)).length;
                    const groupState: boolean | "indeterminate" =
                      pending.length === 0
                        ? false
                        : checkedCount === pending.length
                          ? true
                          : checkedCount > 0
                            ? "indeterminate"
                            : false;
                    const isExpanded = expanded.includes(node.id);
                    return (
                      <div key={node.id}>
                        <div className="flex items-center gap-2 rounded bg-slate-50 px-2 py-1.5">
                          <button
                            type="button"
                            className="text-slate-400 hover:text-slate-700"
                            onClick={() =>
                              setExpanded((prev) =>
                                isExpanded
                                  ? prev.filter((id) => id !== node.id)
                                  : [...prev, node.id]
                              )
                            }
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <Checkbox
                            checked={groupState}
                            disabled={pending.length === 0}
                            onCheckedChange={() => toggleGroupAvailable(node.features)}
                          />
                          <button
                            type="button"
                            className="flex-1 truncate text-left text-xs font-medium"
                            onClick={() =>
                              setExpanded((prev) =>
                                isExpanded
                                  ? prev.filter((id) => id !== node.id)
                                  : [...prev, node.id]
                              )
                            }
                          >
                            {node.name}
                          </button>
                          <span className="shrink-0 text-[10px] text-slate-400">{node.meta}</span>
                        </div>
                        {isExpanded && (
                          <div className="ml-6 space-y-0.5 py-0.5">
                            {node.features.map((item) => (
                              <label
                                key={item.id}
                                className={cn(
                                  "flex items-center gap-2 rounded px-1.5 py-1 text-xs",
                                  selectedSet.has(item.id)
                                    ? "opacity-60"
                                    : "cursor-pointer hover:bg-slate-50"
                                )}
                                title={item.description || undefined}
                              >
                                <Checkbox
                                  checked={selectedSet.has(item.id) || availableIds.includes(item.id)}
                                  disabled={selectedSet.has(item.id)}
                                  onCheckedChange={() => toggleAvailable(item.id)}
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="flex items-center justify-between gap-1">
                                    <span className="truncate font-medium">{item.name}</span>
                                    <span className="shrink-0 font-mono text-[10px] text-slate-400">
                                      {item.valueColumn}
                                    </span>
                                  </span>
                                  {item.description && (
                                    <span className="block truncate text-[10px] text-slate-500">
                                      {item.description}
                                    </span>
                                  )}
                                  {selectedSet.has(item.id) && (
                                    <span className="text-[10px] text-emerald-600">已添加</span>
                                  )}
                                </span>
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Transfer controls */}
              <div className="flex flex-col items-center justify-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={addFeatures}
                  disabled={availableIds.length === 0}
                >
                  添加 <ArrowRight className="ml-1 h-3.5 w-3.5" />
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={removeFeatures}
                  disabled={removeIds.length === 0}
                >
                  <ArrowLeft className="mr-1 h-3.5 w-3.5" /> 移除
                </Button>
              </div>

              {/* Selected */}
              <div className="flex min-w-0 flex-col rounded-lg border">
                <div className="flex items-center justify-between border-b p-2">
                  <div className="flex items-center gap-1.5 text-sm font-medium">
                    <Sparkles className="h-4 w-4 text-violet-600" /> 已选特征（{selected.length}）
                  </div>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-6 text-xs"
                    onClick={() => setSelected([])}
                    disabled={selected.length === 0}
                  >
                    清空
                  </Button>
                </div>
                <div className="h-64 space-y-0.5 overflow-auto p-2">
                  {selected.length === 0 && (
                    <p className="py-8 text-center text-xs text-slate-400">
                      从左侧勾选特征组或特征后点击「添加」
                    </p>
                  )}
                  {selected.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-slate-50"
                      title={item.description || undefined}
                    >
                      <Checkbox
                        checked={removeIds.includes(item.id)}
                        onCheckedChange={() =>
                          setRemoveIds((prev) =>
                            prev.includes(item.id)
                              ? prev.filter((id) => id !== item.id)
                              : [...prev, item.id]
                          )
                        }
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-1">
                          <span className="truncate font-medium">{item.name}</span>
                          <span className="shrink-0 text-[10px] text-slate-400">
                            {item.groupName || "未命名特征组"}
                          </span>
                        </span>
                        {item.description && (
                          <span className="block truncate text-[10px] text-slate-500">
                            {item.description}
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        className="shrink-0 text-slate-400 hover:text-rose-600"
                        title="移除该特征"
                        onClick={() =>
                          setSelected((prev) => prev.filter((x) => x.id !== item.id))
                        }
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <Button variant="outline" size="sm" onClick={handlePreviewFeatureSql} disabled={previewingSql}>
                {previewingSql ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Code2 className="h-3.5 w-3.5" />}
                预览生成 SQL
              </Button>
              <span className="text-xs text-slate-500">
                {startDate
                  ? `将按 ${startDate} 至 ${endDate || startDate} 生成 ${Math.max(
                      1,
                      Math.round(
                        (new Date(endDate || startDate).getTime() - new Date(startDate).getTime()) /
                          86400000
                      ) + 1
                    )} 个 batchdate 分区`
                  : "请先指定数据时间范围"}
              </span>
            </div>
            {featureSql && <CollapsibleSql sql={featureSql} label="生成 SQL" previewLines={6} />}
          </TabsContent>
        </Tabs>

        <DialogFooter>
          <Button variant="ghost" onClick={handleClose} disabled={submitting}>取消</Button>
          <Button onClick={handleSubmit} disabled={submitting}>
            {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
            创建数据集
          </Button>
        </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
