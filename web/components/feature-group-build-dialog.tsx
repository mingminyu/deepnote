"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Loader2, Play, Search, XCircle } from "lucide-react";
import { toast } from "sonner";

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
import { ApiError } from "@/lib/api";
import {
  buildFeatureGroup,
  type FeatureGroup,
  type FeatureGroupBuildResult,
} from "@/lib/features";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  group: FeatureGroup | null;
  onBuilt: () => void;
}

function todayStr() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function FeatureGroupBuildDialog({ open, onOpenChange, group, onBuilt }: Props) {
  const [batchDate, setBatchDate] = React.useState("");
  const [batchDateEnd, setBatchDateEnd] = React.useState("");
  const [selected, setSelected] = React.useState<Set<number>>(new Set());
  const [featureSearch, setFeatureSearch] = React.useState("");
  const [building, setBuilding] = React.useState(false);
  const [result, setResult] = React.useState<FeatureGroupBuildResult | null>(null);

  React.useEffect(() => {
    if (!open || !group) return;
    setResult(null);
    setFeatureSearch("");
    const d = group.batchDate || todayStr();
    setBatchDate(d);
    setBatchDateEnd(d);
    // Default: all variables selected.
    setSelected(new Set(group.variables.map((v) => v.id)));
  }, [open, group]);

  const variables = group?.variables ?? [];
  const filteredVariables = variables.filter(
    (v) =>
      !featureSearch.trim() ||
      v.name.toLowerCase().includes(featureSearch.trim().toLowerCase()) ||
      (v.valueColumn || "").toLowerCase().includes(featureSearch.trim().toLowerCase())
  );
  const allSelected = variables.length > 0 && selected.size === variables.length;

  function toggleAll() {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(variables.map((v) => v.id)));
  }

  function toggleOne(id: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleBuild() {
    if (!group) return;
    if (!batchDate.trim()) {
      toast.error("请选择回刷开始日期");
      return;
    }
    if (batchDateEnd && batchDateEnd < batchDate) {
      toast.error("结束日期不能早于开始日期");
      return;
    }
    if (selected.size === 0) {
      toast.error("请至少勾选一个特征");
      return;
    }
    setBuilding(true);
    try {
      const res = await buildFeatureGroup(
        group.id,
        batchDate.trim(),
        [...selected],
        "backfill",
        batchDateEnd.trim() || batchDate.trim()
      );
      setResult(res);
      const dateCount = res.dates?.length ?? 1;
      toast.success(
        `运行完成：${res.successCount}/${res.totalCount} 个变量成功${dateCount > 1 ? `，覆盖 ${dateCount} 天` : ""}`
      );
      onBuilt();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "运行失败");
    } finally {
      setBuilding(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>运行特征组 · {group?.name ?? ""}</DialogTitle>
          <DialogDescription>
            统一校验共享 SQL 后，按顺序运行组内全部变量，每个变量独立记录成功或失败。
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto py-4">
          <div className="space-y-1.5">
            <Label>回刷日期范围</Label>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="date"
                className="w-40"
                value={batchDate}
                onChange={(event) => {
                  setBatchDate(event.target.value);
                  if (!batchDateEnd || batchDateEnd < event.target.value) setBatchDateEnd(event.target.value);
                }}
              />
              <span className="text-sm text-slate-400">至</span>
              <Input
                type="date"
                className="w-40"
                value={batchDateEnd}
                min={batchDate}
                onChange={(event) => setBatchDateEnd(event.target.value)}
              />
              <span className="text-xs text-slate-400">（起止同一天即单日回刷）</span>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label>回刷特征（默认全选）</Label>
              <button
                type="button"
                className="text-xs font-medium text-emerald-700 hover:underline"
                onClick={toggleAll}
              >
                {allSelected ? "取消全选" : "全选"}
              </button>
            </div>
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                className="pl-8"
                placeholder="搜索特征名或值列"
                value={featureSearch}
                onChange={(event) => setFeatureSearch(event.target.value)}
              />
            </div>
            <div className="rounded-md border">
              <div className="max-h-44 divide-y overflow-y-auto">
                {filteredVariables.length === 0 ? (
                  <div className="px-3 py-6 text-center text-xs text-slate-400">没有匹配的特征</div>
                ) : (
                  filteredVariables.map((item) => (
                    <label
                      key={item.id}
                      className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-slate-50"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 shrink-0 accent-emerald-600"
                          checked={selected.has(item.id)}
                          onChange={() => toggleOne(item.id)}
                        />
                        <span className="truncate font-mono text-emerald-700">{item.name}</span>
                      </span>
                      <span className="shrink-0 text-xs text-slate-400">{item.valueColumn}</span>
                    </label>
                  ))
                )}
              </div>
            </div>
            <p className="text-[11px] text-slate-400">
              已勾选 {selected.size} / {variables.length} 个特征
            </p>
          </div>

          {result && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-slate-600">
                运行结果（{result.successCount}/{result.totalCount} 成功）
              </p>
              {(result.perDate && result.perDate.length > 1) && (
                <div className="flex flex-wrap gap-1.5">
                  {result.perDate.map((d) => (
                    <span
                      key={d.batchDate}
                      className="rounded border bg-slate-50 px-2 py-0.5 font-mono text-[10px] text-slate-600"
                    >
                      {d.batchDate} · {d.successCount}/{d.totalCount}
                    </span>
                  ))}
                </div>
              )}
              <div className="max-h-48 divide-y overflow-y-auto rounded-md border">
                {result.results.map((item, idx) => (
                  <div key={`${item.id}-${item.batchDate ?? idx}`} className="flex items-start gap-2 px-3 py-2 text-xs">
                    {item.ok ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    ) : (
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                    )}
                    <div className="min-w-0">
                      {item.batchDate && (
                        <span className="mr-2 font-mono text-[10px] text-slate-400">{item.batchDate}</span>
                      )}
                      <span className="font-mono text-slate-700">{item.name}</span>
                      {!item.ok && <span className="ml-2 text-rose-600">{item.message}</span>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-start gap-1.5 rounded-md bg-amber-50 p-2 text-[11px] text-amber-700">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>运行会覆盖各变量当前批次与 feature_name 的分区，请先确认 SQL 字段校验通过。</span>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>关闭</Button>
          <Button disabled={building || !group} onClick={() => void handleBuild()}>
            {building ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="mr-1.5 h-3.5 w-3.5" />
            )}
            运行
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
