"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Hammer, Loader2, XCircle } from "lucide-react";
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
import { batchBuildFeatures, type BatchBuildResult, type Feature } from "@/lib/features";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  features: Feature[];
  onBuilt: () => void;
}

export function FeatureBatchBuildDialog({ open, onOpenChange, features, onBuilt }: Props) {
  const [batchDate, setBatchDate] = React.useState("");
  const [building, setBuilding] = React.useState(false);
  const [results, setResults] = React.useState<BatchBuildResult[] | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setResults(null);
    const dates = Array.from(new Set(features.map((item) => item.batchDate).filter(Boolean)));
    setBatchDate(dates.length === 1 ? dates[0] : "");
  }, [open, features]);

  async function handleBuild() {
    if (!batchDate.trim()) {
      toast.error("请输入批次日期");
      return;
    }
    setBuilding(true);
    try {
      const result = await batchBuildFeatures(features.map((item) => item.id), batchDate.trim());
      setResults(result);
      const ok = result.filter((item) => item.ok).length;
      toast.success(`批量构建完成：${ok}/${result.length} 成功`);
      onBuilt();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "批量构建失败");
    } finally {
      setBuilding(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>批量构建 · {features.length} 个特征</DialogTitle>
          <DialogDescription>
            按统一批次日期依次构建所选特征，每个特征独立记录成功或失败。
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto py-4">
          <div className="space-y-1.5">
            <Label htmlFor="batch-build-date">批次日期（batchdate）</Label>
            <Input
              id="batch-build-date"
              value={batchDate}
              placeholder="2026-12-19"
              onChange={(event) => setBatchDate(event.target.value)}
            />
          </div>

          <div className="rounded-md border">
            <div className="max-h-40 divide-y overflow-y-auto">
              {features.map((item) => (
                <div key={item.id} className="flex items-center justify-between px-3 py-2 text-sm">
                  <span className="font-mono text-emerald-700">{item.name}</span>
                  <span className="text-xs text-slate-400">{item.dimensions.join("+")}</span>
                </div>
              ))}
            </div>
          </div>

          {results && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-slate-600">构建结果</p>
              <div className="max-h-48 divide-y overflow-y-auto rounded-md border">
                {results.map((item) => (
                  <div key={item.id} className="flex items-start gap-2 px-3 py-2 text-xs">
                    {item.ok ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    ) : (
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                    )}
                    <div className="min-w-0">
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
            <span>构建会覆盖各特征当前批次与 feature_name 的分区，请确认批次日期无误。</span>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>关闭</Button>
          <Button disabled={building || features.length === 0} onClick={() => void handleBuild()}>
            {building ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Hammer className="mr-1.5 h-3.5 w-3.5" />
            )}
            开始构建
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
