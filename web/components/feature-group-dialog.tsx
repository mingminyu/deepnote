"use client";

import * as React from "react";
import { CalendarClock, Loader2, Play, Plus, Save, Trash2, WandSparkles } from "lucide-react";
import { toast } from "sonner";

import NotebookCodeEditor from "@/components/notebook-code-editor";
import { SqlResultTable } from "@/components/sql-result-table";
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ApiError } from "@/lib/api";
import type { DataSourceOption } from "@/lib/data-sources";
import {
  createFeatureGroup,
  featureGroupFromServer,
  getFeatureGroup,
  listFeatureDimensions,
  newFeatureGroup,
  previewFeatureGroup,
  updateFeatureGroup,
  type FeatureCategory,
  type FeatureDimension,
  type FeatureGroupInput,
  type FeatureGroupPreviewResult,
  type FeatureVariableInput,
  type ScheduleType,
} from "@/lib/features";
import { getSqlDataSources } from "@/lib/notebooks";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupId: number | null;
  categories: FeatureCategory[];
  onSaved: () => void;
}

const WEEKDAYS = [
  { value: "1", label: "周一" },
  { value: "2", label: "周二" },
  { value: "3", label: "周三" },
  { value: "4", label: "周四" },
  { value: "5", label: "周五" },
  { value: "6", label: "周六" },
  { value: "7", label: "周日" },
];

const DATA_TYPES = ["STRING", "BIGINT", "INT", "DOUBLE", "DECIMAL", "BOOLEAN", "DATE", "TIMESTAMP"];

const GRAIN_OPTIONS: { value: "user" | "loan"; label: string; dimensions: string[]; columns: string }[] = [
  { value: "user", label: "用户", dimensions: ["cust_no"], columns: "cust_no + batchdate" },
  { value: "loan", label: "借据", dimensions: ["cust_no", "loan_no"], columns: "cust_no + loan_no + batchdate" },
];

function blankVariable(): FeatureVariableInput {
  return { name: "", value_column: "", data_type: "STRING", category: "", subcategory: "", description: "", is_active: true };
}

export function FeatureGroupDialog({ open, onOpenChange, groupId, categories, onSaved }: Props) {
  const [draft, setDraft] = React.useState<FeatureGroupInput>(newFeatureGroup());
  const [dataSources, setDataSources] = React.useState<DataSourceOption[]>([]);
  const [dimensions, setDimensions] = React.useState<FeatureDimension[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [previewing, setPreviewing] = React.useState(false);
  const [extracting, setExtracting] = React.useState(false);
  const [preview, setPreview] = React.useState<FeatureGroupPreviewResult | null>(null);

  React.useEffect(() => {
    if (!open) return;
    getSqlDataSources()
      .then(setDataSources)
      .catch(() => setDataSources([]));
    listFeatureDimensions()
      .then(setDimensions)
      .catch(() => setDimensions([]));
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    setPreview(null);
    if (groupId === null) {
      const fresh = newFeatureGroup();
      if (dataSources.length) fresh.data_source_id = dataSources[0].id;
      setDraft(fresh);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    getFeatureGroup(groupId)
      .then((group) => {
        if (active) setDraft(featureGroupFromServer(group));
      })
      .catch((error) => {
        if (active) toast.error(error instanceof ApiError ? error.message : "加载特征组失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, groupId, dataSources.length]);

  function patch(changes: Partial<FeatureGroupInput>) {
    setDraft((current) => ({ ...current, ...changes }));
  }

  function patchVariable(index: number, changes: Partial<FeatureVariableInput>) {
    setDraft((current) => ({
      ...current,
      variables: current.variables.map((v, i) => (i === index ? { ...v, ...changes } : v)),
    }));
  }

  function addVariable() {
    setDraft((current) => ({ ...current, variables: [...current.variables, blankVariable()] }));
  }

  function removeVariable(index: number) {
    setDraft((current) => ({
      ...current,
      variables: current.variables.filter((_, i) => i !== index),
    }));
  }

  async function handlePreview() {
    if (!draft.data_source_id) {
      toast.error("请先选择数据源");
      return;
    }
    const columns = draft.variables.map((v) => v.value_column.trim()).filter(Boolean);
    if (!columns.length) {
      toast.error("请先为至少一个变量填写值列");
      return;
    }
    setPreviewing(true);
    try {
      const result = await previewFeatureGroup({
        data_source_id: draft.data_source_id,
        sql: draft.sql_text,
        dimensions: draft.dimensions,
        value_columns: columns,
      });
      setPreview(result);
      if (result.ok && !result.valid) {
        toast.info("字段校验未通过：请检查下方缺失的维度列 / 值列");
      }
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "预览 SQL 失败");
    } finally {
      setPreviewing(false);
    }
  }

  async function handleAutoExtract() {
    if (!draft.data_source_id) {
      toast.error("请先选择数据源");
      return;
    }
    if (!draft.sql_text.trim()) {
      toast.error("请先填写加工 SQL");
      return;
    }
    setExtracting(true);
    try {
      // 复用预览接口（EXPLAIN + 限制行数 SELECT）拿到 SQL 全部输出列。
      // value_columns 传空数组以跳过值列校验，只取 columns。
      const result = await previewFeatureGroup({
        data_source_id: draft.data_source_id,
        sql: draft.sql_text,
        dimensions: draft.dimensions,
        value_columns: [],
      });
      if (!result.ok) {
        toast.error(result.error?.message ?? "执行 SQL 失败，无法提取特征");
        return;
      }
      // 维度列（cust_no / dt）是主键，不作为特征变量
      const dimensionColumns = new Set(dimensions.map((d) => d.column.toLowerCase()));
      const columns = (result.columns ?? []).filter(
        (col) => col && !dimensionColumns.has(col.toLowerCase())
      );
      if (!columns.length) {
        toast.info("SQL 输出列中没有可提取的特征列（维度列已排除）");
        return;
      }
      const extracted: FeatureVariableInput[] = columns.map((col) => ({
        ...blankVariable(),
        name: col,
        value_column: col,
      }));
      patch({ variables: extracted });
      setPreview(result);
      toast.success(`已自动提取 ${extracted.length} 个特征（已排除维度列）`);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "自动提取特征失败");
    } finally {
      setExtracting(false);
    }
  }

  async function handleSave() {
    if (!draft.name.trim()) {
      toast.error("请输入特征组名称");
      return;
    }
    if (!draft.data_source_id) {
      toast.error("请选择数据源");
      return;
    }
    if (!draft.sql_text.trim()) {
      toast.error("请输入 SQL");
      return;
    }
    if (!draft.target_table.trim()) {
      toast.error("请输入目标标签表");
      return;
    }
    if (!draft.dimensions.length) {
      toast.error("请至少选择一个维度");
      return;
    }
    if (!draft.variables.length) {
      toast.error("请至少添加一个变量");
      return;
    }
    for (let i = 0; i < draft.variables.length; i += 1) {
      const v = draft.variables[i];
      if (!v.name.trim()) {
        toast.error(`请填写第 ${i + 1} 个变量的名称`);
        return;
      }
      if (!v.value_column.trim()) {
        toast.error(`请填写变量「${v.name}」的值列`);
        return;
      }
    }
    setSaving(true);
    try {
      if (groupId === null) {
        await createFeatureGroup(draft);
        toast.success("已新建特征组");
      } else {
        await updateFeatureGroup(groupId, draft);
        toast.success("已保存特征组");
      }
      onSaved();
      onOpenChange(false);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  const previewAsSqlResult = preview
    ? {
        ok: preview.ok,
        columns: preview.columns,
        rows: preview.rows,
        row_count: preview.row_count,
        truncated: preview.truncated,
        max_rows: preview.max_rows,
        applied_limit: preview.applied_limit,
        elapsed_ms: preview.elapsed_ms,
        finished_at: preview.finished_at,
        explain_ok: preview.explain_ok,
        retries: preview.retries,
        error: preview.error,
      }
    : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] flex-col gap-0 overflow-hidden sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{groupId === null ? "新建特征组" : "编辑特征组"}</DialogTitle>
          <DialogDescription>
            一段 SQL 加工出多个特征变量，每个变量对应 SQL 输出的一个列；构建时统一写入长表。
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto py-4">
          {loading ? (
            <div className="flex h-40 items-center justify-center text-sm text-slate-400">
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> 加载中…
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="group-name">特征组名称</Label>
                  <Input
                    id="group-name"
                    value={draft.name}
                    placeholder="如 用户基础属性组"
                    onChange={(event) => patch({ name: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>特征组分类</Label>
                  <Select
                    value={draft.category || "__none__"}
                    onValueChange={(value) => patch({ category: value === "__none__" ? "" : value })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="未分类" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">未分类</SelectItem>
                      {categories.map((c) => (
                        <SelectItem key={c.id} value={c.name}>{c.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>数据源（Impala / Hive）</Label>
                  <Select
                    value={draft.data_source_id ? String(draft.data_source_id) : ""}
                    onValueChange={(value) => patch({ data_source_id: Number(value) })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="选择数据源" />
                    </SelectTrigger>
                    <SelectContent>
                      {dataSources.map((item) => (
                        <SelectItem key={item.id} value={String(item.id)}>
                          {item.name}（{item.type.toUpperCase()}）
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-2 rounded-lg border bg-slate-50/60 p-3">
                <div className="flex items-center justify-between">
                  <Label>数据粒度（决定标签表粒度）</Label>
                  <span className="text-[11px] text-slate-400">batchdate 为分区字段</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {GRAIN_OPTIONS.map((option) => {
                    const active = draft.dimensions.includes("loan_no")
                      ? option.value === "loan"
                      : option.value === "user";
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => patch({ dimensions: option.dimensions })}
                        className={`flex flex-col items-start gap-0.5 rounded-md border px-3 py-2 text-left text-sm transition-colors ${
                          active ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "bg-white hover:bg-slate-50"
                        }`}
                      >
                        <span className="font-medium">{option.label}</span>
                        <span className={`font-mono text-[11px] ${active ? "text-emerald-600" : "text-slate-400"}`}>
                          {option.columns}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label>加工 SQL</Label>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7"
                    disabled={previewing}
                    onClick={() => void handlePreview()}
                  >
                    {previewing ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    预览并校验字段
                  </Button>
                </div>
                <div className="overflow-hidden rounded-md border">
                  <NotebookCodeEditor
                    value={draft.sql_text}
                    language="sql"
                    editable
                    fontSize={13}
                    onChange={(value) => patch({ sql_text: value })}
                  />
                </div>
                <p className="text-[11px] text-slate-400">
                  查询需返回所选维度列与所有变量的值列；预览会用 EXPLAIN 校验并自动检查字段是否齐全。
                </p>
              </div>

              {preview && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {preview.ok ? (
                      <span className="text-emerald-600">
                        预览成功 · {preview.row_count} 行 · {preview.elapsed_ms}ms
                      </span>
                    ) : (
                      <span className="text-rose-600">
                        预览失败：{preview.error?.message ?? "未知错误"}
                      </span>
                    )}
                    {preview.ok && preview.missingDimensions.length > 0 && (
                      <span className="text-amber-600">缺少维度列：{preview.missingDimensions.join("、")}</span>
                    )}
                    {preview.ok && preview.missingValueColumns.length > 0 && (
                      <span className="text-amber-600">缺少值列：{preview.missingValueColumns.join("、")}</span>
                    )}
                    {preview.ok && preview.valid && (
                      <span className="text-emerald-600">字段校验通过</span>
                    )}
                  </div>
                  {previewAsSqlResult && preview.rows.length > 0 && (
                    <SqlResultTable result={previewAsSqlResult} fontSize={12} />
                  )}
                </div>
              )}

              <div className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center justify-between">
                  <div>
                    <Label>特征变量（{draft.variables.length}）</Label>
                    <p className="text-[11px] text-slate-400">每个变量对应 SQL 输出的一个列，写入独立的 feature_name 分区。</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7"
                      disabled={extracting}
                      onClick={() => void handleAutoExtract()}
                      title="执行 SQL 并按输出列自动生成所有特征变量（自动排除维度列）"
                    >
                      {extracting ? (
                        <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <WandSparkles className="mr-1 h-3.5 w-3.5" />
                      )}
                      自动提取所有特征
                    </Button>
                    <Button variant="outline" size="sm" className="h-7" onClick={addVariable}>
                      <Plus className="mr-1 h-3.5 w-3.5" /> 添加变量
                    </Button>
                  </div>
                </div>
                <div className="space-y-3">
                  {draft.variables.map((v, index) => (
                    <div key={index} className="space-y-2 rounded-md border bg-slate-50/50 p-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-slate-500">变量 {index + 1}</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 text-rose-600 hover:text-rose-700"
                          disabled={draft.variables.length === 1}
                          onClick={() => removeVariable(index)}
                        >
                          <Trash2 className="mr-1 h-3.5 w-3.5" /> 删除
                        </Button>
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                        <div className="space-y-1">
                          <Label className="text-[11px]">变量名（feature_name）</Label>
                          <Input
                            value={v.name}
                            placeholder="cust_age"
                            onChange={(e) => patchVariable(index, { name: e.target.value })}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px]">值列（SQL 输出列）</Label>
                          <Input
                            value={v.value_column}
                            placeholder="cust_age"
                            className="font-mono"
                            onChange={(e) => patchVariable(index, { value_column: e.target.value })}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px]">数据类型</Label>
                          <Select
                            value={v.data_type || "STRING"}
                            onValueChange={(value) => patchVariable(index, { data_type: value })}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="STRING" />
                            </SelectTrigger>
                            <SelectContent>
                              {DATA_TYPES.map((type) => (
                                <SelectItem key={type} value={type}>{type}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px]">分类</Label>
                          <Select
                            value={v.category || "__none__"}
                            onValueChange={(value) => patchVariable(index, { category: value === "__none__" ? "" : value })}
                          >
                            <SelectTrigger>
                              <SelectValue placeholder="未分类" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__none__">未分类</SelectItem>
                              {categories.map((c) => (
                                <SelectItem key={c.id} value={c.name}>{c.name}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px]">说明</Label>
                          <Input
                            value={v.description}
                            placeholder="口径简述"
                            onChange={(e) => patchVariable(index, { description: e.target.value })}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="group-target-table">目标标签表</Label>
                  <Input
                    id="group-target-table"
                    value={draft.target_table}
                    placeholder="dwd.dws_cust_feature_label"
                    onChange={(e) => patch({ target_table: e.target.value })}
                  />
                  <p className="text-[11px] text-slate-400">数仓长表，按 (batchdate, feature_name) 分区。</p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="group-batch-date">默认批次日期</Label>
                  <Input
                    id="group-batch-date"
                    value={draft.batch_date}
                    placeholder="2026-12-19（构建时可覆盖）"
                    onChange={(e) => patch({ batch_date: e.target.value })}
                  />
                </div>
              </div>

              <div className="space-y-3 rounded-lg border bg-slate-50/60 p-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="h-4 w-4 text-emerald-600" />
                    <Label className="cursor-pointer" htmlFor="group-schedule-enabled">开启调度（自动构建全部变量）</Label>
                  </div>
                  <Switch
                    id="group-schedule-enabled"
                    checked={draft.schedule_enabled}
                    onCheckedChange={(checked) => patch({ schedule_enabled: checked })}
                  />
                </div>
                {draft.schedule_enabled && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label>调度周期</Label>
                      <Select
                        value={draft.schedule_type}
                        onValueChange={(value) => patch({ schedule_type: value as ScheduleType })}
                      >
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="daily">每天</SelectItem>
                          <SelectItem value="weekly">每周</SelectItem>
                          <SelectItem value="interval">间隔</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {draft.schedule_type === "interval" ? (
                      <div className="space-y-1.5">
                        <Label>间隔（分钟）</Label>
                        <Input
                          type="number"
                          min={1}
                          value={draft.schedule_interval_minutes}
                          onChange={(e) => patch({ schedule_interval_minutes: Number(e.target.value) || 1 })}
                        />
                      </div>
                    ) : (
                      <>
                        <div className="space-y-1.5">
                          <Label>执行时间</Label>
                          <Input
                            type="time"
                            value={draft.schedule_time}
                            onChange={(e) => patch({ schedule_time: e.target.value })}
                          />
                        </div>
                        {draft.schedule_type === "weekly" && (
                          <div className="space-y-1.5">
                            <Label>星期</Label>
                            <Select
                              value={String(draft.schedule_weekday)}
                              onValueChange={(value) => patch({ schedule_weekday: Number(value) })}
                            >
                              <SelectTrigger><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {WEEKDAYS.map((day) => (
                                  <SelectItem key={day.value} value={day.value}>{day.label}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="group-description">说明</Label>
                <textarea
                  id="group-description"
                  value={draft.description}
                  rows={2}
                  placeholder="该组 SQL 的用途与口径"
                  className="min-h-[64px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus:ring-1 focus:ring-ring"
                  onChange={(event) => patch({ description: event.target.value })}
                />
              </div>
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button disabled={saving || loading} onClick={() => void handleSave()}>
            {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            <Save className="mr-1.5 h-3.5 w-3.5" />
            {groupId === null ? "新建" : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
