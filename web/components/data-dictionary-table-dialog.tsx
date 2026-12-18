"use client";

import * as React from "react";
import {
  Loader2,
  ScanSearch,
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

  React.useEffect(() => {
    if (!open) return;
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
    setFetching(true);
    try {
      const payload = {
        data_source_id: Number(sourceId),
        database_name: database,
        table_name: name,
      };
      const [describeResult, partitionResult] = await Promise.all([
        describeDictionaryTable(payload),
        showDictionaryPartitions(payload),
      ]);
      const nextFields: DictionaryField[] = describeResult.fields
        .filter((field) => !field.is_partition)
        .map((field) => ({
          ...newDictionaryField(),
          fieldName: field.field_name,
          fieldType: field.field_type,
          description: field.description,
        }));
      setFields(nextFields);
      if (describeResult.description) setDescription(describeResult.description);
      if (describeResult.owner) setTableOwner(describeResult.owner);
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
      toast.error(error instanceof ApiError ? error.message : "获取表信息失败");
    } finally {
      setFetching(false);
    }
  }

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
            选择数据源后点击获取按钮，自动读取表信息；字段信息可点击表名进行查看和编辑。
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-md border border-emerald-100 bg-emerald-50/50 p-3">
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-600">库表名</label>
              <Input
                value={qualifiedName}
                placeholder="如 risk_db.t_customer"
                onChange={(event) => setQualifiedName(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-600">分类</label>
              <Select
                value={category || "__none__"}
                onValueChange={(v) => setCategory(v === "__none__" ? "" : v)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="选择分类" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">未分类</SelectItem>
                  {categories.map((item) => (
                    <SelectItem key={item.id} value={item.name}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
                title="获取表结构"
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

        <div className="grid gap-3 sm:grid-cols-2">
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
