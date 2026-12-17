"use client";

import * as React from "react";
import { Loader2, Plus, ScanSearch, Trash2 } from "lucide-react";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError } from "@/lib/api";
import type { DataSourceOption } from "@/lib/data-sources";
import { getSqlDataSources } from "@/lib/notebooks";
import {
  createDictionaryTable,
  describeDictionaryTable,
  listDictionaryCategories,
  newDictionaryField,
  updateDictionaryTable,
  type DictionaryCategory,
  type DictionaryField,
  type DictionaryTable,
} from "@/lib/data-dictionary";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  table: DictionaryTable | null;
  onSaved: () => void;
}

export function DataDictionaryTableDialog({
  open,
  onOpenChange,
  table,
  onSaved,
}: Props) {
  const [databaseName, setDatabaseName] = React.useState("");
  const [tableName, setTableName] = React.useState("");
  const [category, setCategory] = React.useState("");
  const [tableOwner, setTableOwner] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [isPartition, setIsPartition] = React.useState(false);
  const [latestPartition, setLatestPartition] = React.useState("");
  const [earliestPartition, setEarliestPartition] = React.useState("");
  const [fields, setFields] = React.useState<DictionaryField[]>([]);
  const [saving, setSaving] = React.useState(false);

  const [categories, setCategories] = React.useState<DictionaryCategory[]>([]);
  const [dataSources, setDataSources] = React.useState<DataSourceOption[]>([]);
  const [sourceId, setSourceId] = React.useState("");
  const [describing, setDescribing] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setDatabaseName(table?.databaseName ?? "");
    setTableName(table?.tableName ?? "");
    setCategory(table?.category ?? "");
    setTableOwner(table?.tableOwner ?? "");
    setDescription(table?.description ?? "");
    setIsPartition(table?.isPartition ?? false);
    setLatestPartition(table?.latestPartition ?? "");
    setEarliestPartition(table?.earliestPartition ?? "");
    setFields(
      table?.fields?.length ? table.fields.map((field) => ({ ...field })) : []
    );
    setSourceId("");
    listDictionaryCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
    getSqlDataSources()
      .then(setDataSources)
      .catch(() => setDataSources([]));
  }, [open, table]);

  function patchField(index: number, patch: Partial<DictionaryField>) {
    setFields((current) =>
      current.map((field, i) => (i === index ? { ...field, ...patch } : field))
    );
  }

  async function handleDescribe() {
    const name = tableName.trim();
    if (!name) {
      toast.error("请先输入表名");
      return;
    }
    if (!sourceId) {
      toast.error("请选择 Impala / Hive 数据源");
      return;
    }
    setDescribing(true);
    try {
      const result = await describeDictionaryTable({
        data_source_id: Number(sourceId),
        database_name: databaseName.trim(),
        table_name: name,
      });
      const nextFields: DictionaryField[] = result.fields
        .filter((field) => !field.is_partition)
        .map((field) => ({
          ...newDictionaryField(),
          fieldName: field.field_name,
          fieldType: field.field_type,
          description: field.description,
        }));
      setFields(nextFields);
      if (result.description) setDescription(result.description);
      const hasPartition = result.fields.some((field) => field.is_partition);
      if (hasPartition) setIsPartition(true);
      toast.success(`已获取 ${nextFields.length} 个字段`);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "获取表结构失败");
    } finally {
      setDescribing(false);
    }
  }

  async function handleSave() {
    const db = databaseName.trim();
    const name = tableName.trim();
    if (!db || !name) {
      toast.error("请填写库名与表名");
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
      database_name: db,
      table_name: name,
      category: category.trim(),
      table_owner: tableOwner.trim(),
      description: description.trim(),
      is_partition: isPartition,
      latest_partition: latestPartition.trim(),
      earliest_partition: earliestPartition.trim(),
      fields: fields.map((field) => ({
        field_name: field.fieldName.trim(),
        field_type: field.fieldType.trim(),
        is_primary_key: field.isPrimaryKey,
        is_nullable: field.isNullable,
        default_value: field.defaultValue.trim(),
        description: field.description.trim(),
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
            {table
              ? "可修改库表信息与字段，保存后工作区内所有成员均可查看。"
              : "选择 Impala / Hive 数据源并输入表名，点击「获取表结构」自动填充字段与表说明。"}
          </DialogDescription>
        </DialogHeader>

        {!table && (
          <div className="rounded-md border border-emerald-100 bg-emerald-50/50 p-3">
            <div className="grid gap-3 sm:grid-cols-[1.2fr_1fr_1fr_auto]">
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
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-600">库名</label>
                <Input
                  value={databaseName}
                  placeholder="如 risk_db"
                  onChange={(event) => setDatabaseName(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-600">表名</label>
                <Input
                  value={tableName}
                  placeholder="如 t_customer"
                  onChange={(event) => setTableName(event.target.value)}
                />
              </div>
              <div className="flex items-end">
                <Button
                  type="button"
                  variant="outline"
                  disabled={describing}
                  onClick={() => void handleDescribe()}
                >
                  {describing ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ScanSearch className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  获取表结构
                </Button>
              </div>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              通过 DESCRIBE 自动读取字段名、类型、字段注释与表含义；获取后仍可手动调整下方字段。
            </p>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          {table && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-600">库名</label>
                <Input
                  value={databaseName}
                  placeholder="如 risk_db"
                  onChange={(event) => setDatabaseName(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-600">表名</label>
                <Input
                  value={tableName}
                  placeholder="如 t_customer"
                  onChange={(event) => setTableName(event.target.value)}
                />
              </div>
            </>
          )}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-600">分类</label>
            <Select value={category || "__none__"} onValueChange={(v) => setCategory(v === "__none__" ? "" : v)}>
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
            <label className="text-xs font-medium text-slate-600">表归属</label>
            <Input
              value={tableOwner}
              placeholder="如 信贷组"
              onChange={(event) => setTableOwner(event.target.value)}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <label className="text-xs font-medium text-slate-600">是否分区表</label>
            <div className="flex items-center gap-2">
              <Checkbox
                checked={isPartition}
                onCheckedChange={(checked) => setIsPartition(checked === true)}
              />
              <span className="text-sm text-slate-600">是分区表</span>
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-600">最新分区</label>
            <Input
              value={latestPartition}
              placeholder="如 20261217"
              onChange={(event) => setLatestPartition(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-600">最早分区</label>
            <Input
              value={earliestPartition}
              placeholder="如 20260101"
              onChange={(event) => setEarliestPartition(event.target.value)}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <label className="text-xs font-medium text-slate-600">表说明 / 含义</label>
            <Input
              value={description}
              placeholder="简要描述该表的业务含义"
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-sm font-medium">字段信息</div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setFields((current) => [...current, newDictionaryField()])}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" /> 添加字段
            </Button>
          </div>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-32">字段名</TableHead>
                  <TableHead className="w-28">类型</TableHead>
                  <TableHead className="w-16 text-center">主键</TableHead>
                  <TableHead className="w-16 text-center">可空</TableHead>
                  <TableHead className="w-28">默认值</TableHead>
                  <TableHead>说明</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {fields.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="h-20 text-center text-xs text-slate-400">
                      暂无字段，可通过「获取表结构」自动填充，或点击「添加字段」手动录入
                    </TableCell>
                  </TableRow>
                ) : (
                  fields.map((field, index) => (
                    <TableRow key={index}>
                      <TableCell>
                        <Input
                          value={field.fieldName}
                          className="h-8"
                          placeholder="字段名"
                          onChange={(event) =>
                            patchField(index, { fieldName: event.target.value })
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          value={field.fieldType}
                          className="h-8"
                          placeholder="如 STRING"
                          onChange={(event) =>
                            patchField(index, { fieldType: event.target.value })
                          }
                        />
                      </TableCell>
                      <TableCell className="text-center">
                        <Checkbox
                          checked={field.isPrimaryKey}
                          aria-label="主键"
                          onCheckedChange={(checked) =>
                            patchField(index, { isPrimaryKey: checked === true })
                          }
                        />
                      </TableCell>
                      <TableCell className="text-center">
                        <Checkbox
                          checked={field.isNullable}
                          aria-label="可空"
                          onCheckedChange={(checked) =>
                            patchField(index, { isNullable: checked === true })
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          value={field.defaultValue}
                          className="h-8"
                          placeholder="默认值"
                          onChange={(event) =>
                            patchField(index, { defaultValue: event.target.value })
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          value={field.description}
                          className="h-8"
                          placeholder="字段说明"
                          onChange={(event) =>
                            patchField(index, { description: event.target.value })
                          }
                        />
                      </TableCell>
                      <TableCell>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-slate-400 hover:text-rose-600"
                          title="删除字段"
                          onClick={() =>
                            setFields((current) =>
                              current.filter((_, i) => i !== index)
                            )
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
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
