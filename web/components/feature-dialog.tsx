"use client";

import * as React from "react";
import { CalendarClock, Loader2, Play, Save } from "lucide-react";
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
  createFeature,
  featureFromServer,
  getFeature,
  newFeature,
  previewFeatureSql,
  updateFeature,
  type FeatureCategory,
  type FeatureInput,
  type FeatureSubcategory,
  type FeaturePreviewResult,
  type ScheduleType,
} from "@/lib/features";
import { getSqlDataSources } from "@/lib/notebooks";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  featureId: number | null;
  categories: FeatureCategory[];
  subcategories: FeatureSubcategory[];
  onSaved: () => void;
}

const DATA_TYPES = ["STRING", "BIGINT", "INT", "DOUBLE", "DECIMAL", "BOOLEAN", "DATE", "TIMESTAMP"];
const GRAIN_OPTIONS: { value: "user" | "loan"; label: string; dimensions: string[]; columns: string }[] = [
  { value: "user", label: "用户", dimensions: ["cust_no"], columns: "cust_no + batchdate" },
  { value: "loan", label: "借据", dimensions: ["cust_no", "loan_no"], columns: "cust_no + loan_no + batchdate" },
];

const WEEKDAYS = [
  { value: "1", label: "周一" },
  { value: "2", label: "周二" },
  { value: "3", label: "周三" },
  { value: "4", label: "周四" },
  { value: "5", label: "周五" },
  { value: "6", label: "周六" },
  { value: "7", label: "周日" },
];

export function FeatureDialog({ open, onOpenChange, featureId, categories, subcategories, onSaved }: Props) {
  const [draft, setDraft] = React.useState<FeatureInput>(newFeature());
  const [dataSources, setDataSources] = React.useState<DataSourceOption[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [previewing, setPreviewing] = React.useState(false);
  const [preview, setPreview] = React.useState<FeaturePreviewResult | null>(null);
  const [valueOptions, setValueOptions] = React.useState<string[]>([]);

  React.useEffect(() => {
    if (!open) return;
    getSqlDataSources()
      .then(setDataSources)
      .catch(() => setDataSources([]));
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    setPreview(null);
    setValueOptions([]);
    if (featureId === null) {
      const fresh = newFeature();
      if (dataSources.length) fresh.data_source_id = dataSources[0].id;
      setDraft(fresh);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    getFeature(featureId)
      .then((feature) => {
        if (!active) return;
        setDraft(featureFromServer(feature));
      })
      .catch((error) => {
        if (active) toast.error(error instanceof ApiError ? error.message : "加载特征失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // dataSources loaded once per dialog open; new features pick the first source.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, featureId, dataSources.length]);

  function patch(changes: Partial<FeatureInput>) {
    setDraft((current) => {
      const next = { ...current, ...changes };
      // Changing the category invalidates a subclass picked from the old one.
      if (changes.category !== undefined && changes.category !== current.category) {
        const stillValid = subcategories.some(
          (s) => s.category === next.category && s.name === current.subcategory
        );
        if (!stillValid) next.subcategory = "";
      }
      return next;
    });
  }

  const availableSubcategories = subcategories.filter((s) => s.category === draft.category);

  async function handlePreview() {
    if (!draft.data_source_id) {
      toast.error("请先选择数据源");
      return;
    }
    setPreviewing(true);
    try {
      const result = await previewFeatureSql({
        data_source_id: draft.data_source_id,
        sql: draft.sql_text,
        value_column: draft.value_column,
        dimensions: draft.dimensions,
      });
      setPreview(result);
      if (result.ok) {
        setValueOptions(result.columns);
        if (!result.valueColumnOk && result.columns.length) {
          toast.info("请在「值列」中选择 SQL 输出中的一列作为 feature_value");
        }
      }
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "预览 SQL 失败");
    } finally {
      setPreviewing(false);
    }
  }

  async function handleSave() {
    if (!draft.name.trim()) {
      toast.error("请输入特征名称");
      return;
    }
    if (!draft.value_column.trim()) {
      toast.error("请输入值列");
      return;
    }
    if (!draft.sql_text.trim()) {
      toast.error("请输入特征 SQL");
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
    setSaving(true);
    try {
      if (featureId === null) {
        await createFeature(draft);
        toast.success("已新建特征");
      } else {
        await updateFeature(featureId, draft);
        toast.success("已保存特征");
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
      <DialogContent className="flex max-h-[92vh] flex-col gap-0 overflow-hidden sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{featureId === null ? "新建特征" : "编辑特征"}</DialogTitle>
          <DialogDescription>
            用 SQL 定义特征，勾选维度决定粒度，可选开启调度自动构建。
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
                  <Label htmlFor="feature-name">特征名称（feature_name）</Label>
                  <Input
                    id="feature-name"
                    value={draft.name}
                    placeholder="如 cust_age_bucket"
                    onChange={(event) => patch({ name: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>分类</Label>
                  <Select
                    value={draft.category || "__none__"}
                    onValueChange={(value) => patch({ category: value === "__none__" ? "" : value })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="未分类" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">未分类</SelectItem>
                      {categories.map((item) => (
                        <SelectItem key={item.id} value={item.name}>{item.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>子类</Label>
                  <Select
                    value={draft.subcategory || "__none__"}
                    onValueChange={(value) => patch({ subcategory: value === "__none__" ? "" : value })}
                    disabled={!draft.category}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={draft.category ? "无子类" : "先选分类"} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">无子类</SelectItem>
                      {availableSubcategories.map((item) => (
                        <SelectItem key={item.id} value={item.name}>{item.name}</SelectItem>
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
                <p className="text-[11px] text-slate-400">SQL 必须返回所选维度的列（借据粒度需返回 loan_no）。</p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                <div className="space-y-1.5">
                  <Label htmlFor="feature-value-column">值列（feature_value）</Label>
                  <Input
                    id="feature-value-column"
                    value={draft.value_column}
                    placeholder="feature_value"
                    onChange={(event) => patch({ value_column: event.target.value })}
                  />
                  {valueOptions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 text-[11px] text-slate-400">
                      <span>SQL 输出列：</span>
                      {valueOptions.map((column) => (
                        <button
                          key={column}
                          type="button"
                          onClick={() => patch({ value_column: column })}
                          className={`rounded border px-1.5 py-0.5 font-mono transition-colors ${
                            draft.value_column === column
                              ? "border-emerald-500 bg-emerald-50 text-emerald-700"
                              : "border-slate-200 hover:bg-slate-50"
                          }`}
                        >
                          {column}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="feature-data-type">数据类型</Label>
                  <Select
                    value={draft.data_type || "STRING"}
                    onValueChange={(value) => patch({ data_type: value })}
                  >
                    <SelectTrigger id="feature-data-type">
                      <SelectValue placeholder="STRING" />
                    </SelectTrigger>
                    <SelectContent>
                      {DATA_TYPES.map((type) => (
                        <SelectItem key={type} value={type}>{type}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label>特征 SQL</Label>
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
                    预览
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
                  查询需返回所选维度列与值列；预览会用 EXPLAIN 校验并展示最多 500 行样例。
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
                    {preview.ok && preview.missingColumns.length > 0 && (
                      <span className="text-amber-600">
                        缺少维度列：{preview.missingColumns.join("、")}
                      </span>
                    )}
                    {preview.ok && preview.valueColumn && !preview.valueColumnOk && (
                      <span className="text-amber-600">值列不在输出中</span>
                    )}
                  </div>
                  {previewAsSqlResult && preview.rows.length > 0 && (
                    <SqlResultTable result={previewAsSqlResult} fontSize={12} />
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="feature-target-table">目标标签表</Label>
                  <Input
                    id="feature-target-table"
                    value={draft.target_table}
                    placeholder="dwd.dws_cust_feature_label"
                    onChange={(event) => patch({ target_table: event.target.value })}
                  />
                  <p className="text-[11px] text-slate-400">
                    数仓长表，按 (batchdate, feature_name) 分区；构建写入所选维度列 + feature_value。
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="feature-batch-date">默认批次日期</Label>
                  <Input
                    id="feature-batch-date"
                    value={draft.batch_date}
                    placeholder="2026-12-19（构建时可覆盖）"
                    onChange={(event) => patch({ batch_date: event.target.value })}
                  />
                </div>
              </div>

              <div className="space-y-3 rounded-lg border bg-slate-50/60 p-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="h-4 w-4 text-emerald-600" />
                    <Label className="cursor-pointer" htmlFor="feature-schedule-enabled">
                      开启调度（自动构建）
                    </Label>
                  </div>
                  <Switch
                    id="feature-schedule-enabled"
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
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="daily">每天</SelectItem>
                          <SelectItem value="weekly">每周</SelectItem>
                          <SelectItem value="interval">间隔</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {draft.schedule_type === "interval" ? (
                      <div className="space-y-1.5">
                        <Label htmlFor="feature-schedule-interval">间隔（分钟）</Label>
                        <Input
                          id="feature-schedule-interval"
                          type="number"
                          min={1}
                          value={draft.schedule_interval_minutes}
                          onChange={(event) =>
                            patch({ schedule_interval_minutes: Number(event.target.value) || 1 })
                          }
                        />
                      </div>
                    ) : (
                      <>
                        <div className="space-y-1.5">
                          <Label htmlFor="feature-schedule-time">执行时间</Label>
                          <Input
                            id="feature-schedule-time"
                            type="time"
                            value={draft.schedule_time}
                            onChange={(event) => patch({ schedule_time: event.target.value })}
                          />
                        </div>
                        {draft.schedule_type === "weekly" && (
                          <div className="space-y-1.5">
                            <Label>星期</Label>
                            <Select
                              value={String(draft.schedule_weekday)}
                              onValueChange={(value) => patch({ schedule_weekday: Number(value) })}
                            >
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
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
                <p className="text-[11px] text-slate-400">
                  调度由后台服务按配置自动执行构建，批次日期取运行当天；仅启用的特征会被调度。
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="feature-description">说明</Label>
                <textarea
                  id="feature-description"
                  value={draft.description}
                  rows={2}
                  placeholder="特征口径、来源与使用场景"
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
            {featureId === null ? "新建" : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
