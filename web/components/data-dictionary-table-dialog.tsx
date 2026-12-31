"use client";

import * as React from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import {
  Check,
  ChevronDown,
  Loader2,
  ScanSearch,
  Search,
} from "lucide-react";
import { toast } from "sonner";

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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ApiError } from "@/lib/api";
import type { DataSourceOption } from "@/lib/data-sources";
import { getSqlDataSources } from "@/lib/notebooks";
import {
  createDictionaryTable,
  describeDictionaryTable,
  listDictionaryCategories,
  newDictionaryField,
  showDictionaryPartitions,
  updateDictionaryTable,
  type DictionaryCategory,
  type DictionaryField,
  type DictionaryPartition,
  type DictionaryTable,
} from "@/lib/data-dictionary";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  table: DictionaryTable | null;
  onSaved: () => void;
}

/** 把「库.表」拆成库名与表名；无点号时库名为空。 */
function splitQualified(value: string): { database: string; table: string } {
  const raw = value.trim();
  const dot = raw.indexOf(".");
  if (dot <= 0) return { database: "", table: raw };
  return {
    database: raw.slice(0, dot).trim(),
    table: raw.slice(dot + 1).trim(),
  };
}

function joinQualified(database: string, table: string): string {
  return database ? `${database}.${table}` : table;
}

export function DataDictionaryTableDialog({
  open,
  onOpenChange,
  table,
  onSaved,
}: Props) {
  const [qualifiedName, setQualifiedName] = React.useState("");
  const [category, setCategory] = React.useState("");
  const [tableOwner, setTableOwner] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [isPartition, setIsPartition] = React.useState(false);
  const [isDeprecated, setIsDeprecated] = React.useState(false);
  const [partitionCount, setPartitionCount] = React.useState(0);
  const [latestPartition, setLatestPartition] = React.useState("");
  const [earliestPartition, setEarliestPartition] = React.useState("");
  const [fields, setFields] = React.useState<DictionaryField[]>([]);
  const [partitions, setPartitions] = React.useState<DictionaryPartition[]>([]);
  const [saving, setSaving] = React.useState(false);

  const [categories, setCategories] = React.useState<DictionaryCategory[]>([]);
  const [dataSources, setDataSources] = React.useState<DataSourceOption[]>([]);
  const [sourceId, setSourceId] = React.useState("");
  const [fetching, setFetching] = React.useState(false);
  // 分类选择器（Popover 组合框）：搜索关键词与开关状态。
  const [categoryPickerOpen, setCategoryPickerOpen] = React.useState(false);
  const [categoryQuery, setCategoryQuery] = React.useState("");
  /** 分类选项：未分类置顶 + 已定义分类；按搜索关键词过滤。 */
  const pickerItems = React.useMemo(() => {
    const query = categoryQuery.trim().toLowerCase();
    const items = [{ id: 0, name: "未分类", value: "" }, ...categories.map((item) => ({ id: item.id, name: item.name, value: item.name }))];
    if (!query) return items;
    return items.filter((item) => item.name.toLowerCase().includes(query));
  }, [categories, categoryQuery]);
  // 自动拉取：防抖定时器、请求序号（忽略过期响应）、最近一次已拉取的键（避免重复请求）。
  const autoFetchTimerRef = React.useRef<number | null>(null);
  const fetchSeqRef = React.useRef(0);
  const lastFetchKeyRef = React.useRef("");

  React.useEffect(
    () => () => {
      if (autoFetchTimerRef.current) window.clearTimeout(autoFetchTimerRef.current);
    },
    []
  );

  React.useEffect(() => {
    if (!open) return;
    lastFetchKeyRef.current = "";
    setQualifiedName(
      table ? joinQualified(table.databaseName, table.tableName) : ""
    );
    setCategory(table?.category ?? "");
    setTableOwner(table?.tableOwner ?? "");
    setDescription(table?.description ?? "");
    setIsPartition(table?.isPartition ?? false);
    setIsDeprecated(table?.isDeprecated ?? false);
    setPartitionCount(table?.partitionCount ?? 0);
    setLatestPartition(table?.latestPartition ?? "");
    setEarliestPartition(table?.earliestPartition ?? "");
    setFields(
      table?.fields?.length ? table.fields.map((field) => ({ ...field })) : []
    );
    setPartitions(
      table?.partitions?.length
        ? table.partitions.map((item) => ({ ...item }))
        : []
    );
    setSourceId(
      table?.defaultDataSourceId ? String(table.defaultDataSourceId) : ""
    );
    listDictionaryCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
    getSqlDataSources()
      .then(setDataSources)
      .catch(() => setDataSources([]));
  }, [open, table]);

  // 数据源默认选择：优先 Impala，其次 Hive（编辑模式沿用表上保存的来源，见上方 effect）。
  React.useEffect(() => {
    if (!open || !dataSources.length) return;
    if (sourceId) return;
    if (table?.defaultDataSourceId) return;
    const preferred =
      dataSources.find((source) => source.type === "impala") ??
      dataSources.find((source) => source.type === "hive");
    if (preferred) setSourceId(String(preferred.id));
  }, [open, dataSources, sourceId, table]);

  /**
   * 从数仓拉取表结构（DESCRIBE + SHOW PARTITIONS）并回填表单。
   * `auto` 为true 时表示由输入自动触发：已手填的表说明 / 属主不覆盖；过期响应按序号丢弃。
   */
  async function fetchTableInfo(opts: {
    sourceId: string;
    database: string;
    name: string;
    auto: boolean;
  }): Promise<void> {
    const key = `${opts.sourceId}|${opts.database}|${opts.name}`;
    lastFetchKeyRef.current = key;
    const seq = ++fetchSeqRef.current;
    setFetching(true);
    try {
      const payload = {
        data_source_id: Number(opts.sourceId),
        database_name: opts.database,
        table_name: opts.name,
      };
      const [describeResult, partitionResult] = await Promise.all([
        describeDictionaryTable(payload),
        showDictionaryPartitions(payload),
      ]);
      if (seq !== fetchSeqRef.current) return;
      const nextFields: DictionaryField[] = describeResult.fields
        .filter((field) => !field.is_partition)
        .map((field) => ({
          ...newDictionaryField(),
          fieldName: field.field_name,
          fieldType: field.field_type,
          description: field.description,
        }));
      setFields(nextFields);
      if (describeResult.description) setDescription((prev) => (opts.auto && prev.trim() ? prev : describeResult.description));
      if (describeResult.owner) setTableOwner((prev) => (opts.auto && prev.trim() ? prev : describeResult.owner));
      setIsPartition(partitionResult.isPartition);
      setPartitionCount(partitionResult.partitionCount);
      setLatestPartition(partitionResult.latestPartition);
      setEarliestPartition(partitionResult.earliestPartition);
      setPartitions(partitionResult.partitions);
      if (partitionResult.countError) toast.warning(partitionResult.countError);
      toast.success(
        `已获取 ${nextFields.length} 个字段、${partitionResult.partitionCount} 个分区`
      );
    } catch (error) {
      if (seq !== fetchSeqRef.current) return;
      toast.error(error instanceof ApiError ? error.message : "获取表信息失败");
    } finally {
      if (seq === fetchSeqRef.current) setFetching(false);
    }
  }

  /** 手动点击「获取表结构」：先校验再拉取，始终覆盖表说明 / 属主。 */
  async function handleFetch() {
    const { database, table: name } = splitQualified(qualifiedName);
    if (!name) {
      toast.error("请先填写库表名，格式为「库名.表名」");
      return;
    }
    if (!database) {
      toast.error("库表名需包含库名，格式为「库名.表名」");
      return;
    }
    if (!sourceId) {
      toast.error("请选择 Impala / Hive 数据源");
      return;
    }
    await fetchTableInfo({ sourceId, database, name, auto: false });
  }

  // 自动拉取：新建模式下，库表名（库名.表名）与数据源都已就绪时，停止输入 800ms 后自动获取；
  // 编辑模式不自动触发，避免覆盖已保存并可能手工维护过的字段。
  React.useEffect(() => {
    if (!open || table) return;
    const { database, table: name } = splitQualified(qualifiedName);
    if (!database || !name || !sourceId) return;
    const key = `${sourceId}|${database}|${name}`;
    if (key === lastFetchKeyRef.current) return;
    if (autoFetchTimerRef.current) window.clearTimeout(autoFetchTimerRef.current);
    autoFetchTimerRef.current = window.setTimeout(() => {
      autoFetchTimerRef.current = null;
      void fetchTableInfo({ sourceId, database, name, auto: true });
    }, 800);
    return () => {
      if (autoFetchTimerRef.current) {
        window.clearTimeout(autoFetchTimerRef.current);
        autoFetchTimerRef.current = null;
      }
    };
    // fetchTableInfo 只读取传入参数，不依赖组件内其他 state。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, table, qualifiedName, sourceId]);

  async function handleSave() {
    const { database, table: name } = splitQualified(qualifiedName);
    if (!database || !name) {
      toast.error("请填写库表名，格式为「库名.表名」");
      return;
    }
    const names: string[] = [];
    for (const field of fields) {
      const fieldName = field.fieldName.trim();
      if (!fieldName) {
        toast.error("字段名不能为空");
        return;
      }
      if (names.includes(fieldName.toLowerCase())) {
        toast.error(`字段名重复：${fieldName}`);
        return;
      }
      names.push(fieldName.toLowerCase());
    }
    const payload = {
      database_name: database,
      table_name: name,
      category: category.trim(),
      table_owner: tableOwner.trim(),
      description: description.trim(),
      is_partition: isPartition,
      partition_count: partitionCount,
      latest_partition: latestPartition.trim(),
      earliest_partition: earliestPartition.trim(),
      fields: fields.map((field) => ({
        field_name: field.fieldName.trim(),
        field_type: field.fieldType.trim(),
        is_primary_key: field.isPrimaryKey,
        is_nullable: field.isNullable,
        default_value: field.defaultValue.trim(),
        description: field.description.trim(),
        is_related: field.isRelated,
        remark: field.remark.trim(),
      })),
      default_data_source_id: Number(sourceId) || table?.defaultDataSourceId || 0,
      is_deprecated: isDeprecated,
      partitions: partitions.map((item) => ({
        partition_name: item.name,
        row_count: item.rowCount,
      })),
    };
    setSaving(true);
    try {
      if (table) {
        await updateDictionaryTable(table.id, payload);
        toast.success("已更新库表信息");
      } else {
        await createDictionaryTable(payload);
        toast.success("已添加库表");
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
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{table ? "编辑库表" : "添加库表"}</DialogTitle>
          <DialogDescription>
            填写「库名.表名」并选择 Impala / Hive 数据源后自动读取表结构；也可点击获取按钮重新读取。
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-md border border-emerald-100 bg-emerald-50/50 p-3">
          <div className="grid gap-3 sm:grid-cols-[1.6fr_1fr_1fr_auto]">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-600">库表名</label>
              <Input
                value={qualifiedName}
                placeholder="如 risk_db.t_customer，填好后自动获取"
                onChange={(event) => setQualifiedName(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-600">分类</label>
              {/* 分类选择器：Popover 组合框（搜索 + 固定高度滚动），替代 Select 避免下拉撑开 */}
              <PopoverPrimitive.Root
                open={categoryPickerOpen}
                onOpenChange={(open) => {
                  setCategoryPickerOpen(open);
                  if (!open) setCategoryQuery("");
                }}
              >
                <PopoverPrimitive.Trigger asChild>
                  <button
                    type="button"
                    className="flex h-9 w-full items-center justify-between whitespace-nowrap rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring data-[state=open]:ring-1 data-[state=open]:ring-ring"
                  >
                    <span className={`truncate ${category ? "text-slate-900" : "text-muted-foreground"}`}>
                      {category || "未分类"}
                    </span>
                    <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
                  </button>
                </PopoverPrimitive.Trigger>
                <PopoverPrimitive.Portal>
                  <PopoverPrimitive.Content
                    align="start"
                    side="bottom"
                    sideOffset={4}
                    className="z-50 w-[var(--radix-popover-trigger-width)] min-w-[8rem] rounded-md border bg-popover p-1 shadow-md outline-none"
                  >
                    <div className="relative p-1">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <Input
                        autoFocus
                        value={categoryQuery}
                        onChange={(event) => setCategoryQuery(event.target.value)}
                        placeholder="搜索分类..."
                        className="h-8 border-slate-100 bg-slate-50 pl-7 text-xs focus-visible:ring-0"
                      />
                    </div>
                    <div className="nb-scrollbar-thin max-h-48 overflow-y-auto pb-1">
                      {pickerItems.length === 0 ? (
                        <p className="px-2 py-4 text-center text-xs text-slate-400">
                          未找到匹配分类
                        </p>
                      ) : (
                        pickerItems.map((item) => {
                          const selected = category === item.value;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                setCategory(item.value);
                                setCategoryPickerOpen(false);
                                setCategoryQuery("");
                              }}
                              className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors ${
                                selected
                                  ? "bg-emerald-50 font-medium text-emerald-700"
                                  : "text-slate-700 hover:bg-slate-50"
                              }`}
                            >
                              <span className="truncate">{item.name}</span>
                              {selected && (
                                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </PopoverPrimitive.Content>
                </PopoverPrimitive.Portal>
              </PopoverPrimitive.Root>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-600">数据源</label>
              <Select value={sourceId} onValueChange={setSourceId}>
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
            <div className="flex items-end">
              <Button
                type="button"
                variant="outline"
                size="icon"
                title="获取表结构（填写库表名并选择数据源后会自动获取，可点击重新获取）"
                disabled={fetching}
                onClick={() => void handleFetch()}
              >
                {fetching ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ScanSearch className="h-4 w-4" />
                )}
              </Button>
            </div>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <label className="text-xs font-medium text-slate-600">表说明 / 含义</label>
            <Input
              value={description}
              placeholder="简要描述该表的业务含义（获取表结构后自动填充）"
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-600">属主</label>
            <Input
              value={tableOwner}
              placeholder="如 信贷组"
              onChange={(event) => setTableOwner(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-600">分区信息</label>
            <div className="flex h-9 items-center gap-2 rounded-md border bg-slate-50 px-3 text-xs text-slate-600">
              <Checkbox
                checked={isPartition}
                disabled
                aria-label="是否分区表"
              />
              <span>分区表</span>
              <span className="ml-auto font-mono">{partitionCount} 个分区</span>
            </div>
          </div>
          {(latestPartition || earliestPartition) && (
            <div className="space-y-1.5 sm:col-span-2 rounded-md border bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <span>最新分区：<span className="font-mono">{latestPartition || "—"}</span></span>
              <span className="ml-4">最早分区：<span className="font-mono">{earliestPartition || "—"}</span></span>
            </div>
          )}
          <label className="flex items-center gap-2 sm:col-span-2 text-xs text-slate-600">
            <Checkbox
              checked={isDeprecated}
              aria-label="是否已弃用"
              onCheckedChange={(checked) => setIsDeprecated(checked === true)}
            />
            标记为已弃用（该表已下线或不再维护）
          </label>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={() => void handleSave()} disabled={saving}>
            {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
