"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Hammer, Loader2 } from "lucide-react";
import { toast } from "sonner";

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
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError } from "@/lib/api";
import {
  buildFeature,
  listFeatureBuilds,
  type Feature,
  type FeatureBuild,
  type FeatureBuildResult,
} from "@/lib/features";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  feature: Feature | null;
  onBuilt: () => void;
}

export function FeatureBuildDialog({ open, onOpenChange, feature, onBuilt }: Props) {
  const [batchDate, setBatchDate] = React.useState("");
  const [builds, setBuilds] = React.useState<FeatureBuild[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [building, setBuilding] = React.useState(false);
  const [result, setResult] = React.useState<FeatureBuildResult | null>(null);

  const load = React.useCallback(async () => {
    if (!feature) return;
    setLoading(true);
    try {
      setBuilds(await listFeatureBuilds(feature.id));
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "加载构建记录失败");
    } finally {
      setLoading(false);
    }
  }, [feature]);

  React.useEffect(() => {
    if (!open || !feature) return;
    setBatchDate(feature.batchDate);
    setResult(null);
    void load();
  }, [open, feature, load]);

  async function handleBuild() {
    if (!feature) return;
    if (!batchDate.trim()) {
      toast.error("请输入批次日期");
      return;
    }
    setBuilding(true);
    try {
      const built = await buildFeature(feature.id, batchDate.trim());
      setResult(built);
      toast.success(`构建完成：批次 ${built.batchDate}`);
      await load();
      onBuilt();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "构建失败");
    } finally {
      setBuilding(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>构建特征 · {feature?.name ?? ""}</DialogTitle>
          <DialogDescription>
            用特征 SQL 生成 INSERT OVERWRITE 语句，把值写入数仓长表（按 batchdate + feature_name 分区，重建同批次幂等）。
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto py-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div>
              <p className="text-[11px] text-slate-400">数据维度</p>
              <p className="font-mono text-sm text-slate-700">{feature?.dimensions?.join(" + ") || "—"}</p>
            </div>
            <div>
              <p className="text-[11px] text-slate-400">值列</p>
              <p className="font-mono text-sm text-slate-700">{feature?.valueColumn || "—"}</p>
            </div>
            <div>
              <p className="text-[11px] text-slate-400">目标标签表</p>
              <p className="font-mono text-sm text-slate-700">{feature?.targetTable || "—"}</p>
            </div>
            <div>
              <p className="text-[11px] text-slate-400">数据源</p>
              <p className="text-sm text-slate-700">{feature?.dataSourceName || "—"}</p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="build-batch-date">批次日期（batchdate）</Label>
            <Input
              id="build-batch-date"
              value={batchDate}
              placeholder="2026-12-19"
              onChange={(event) => setBatchDate(event.target.value)}
            />
          </div>

          {result && (
            <div className="rounded-md border border-emerald-200 bg-emerald-50/60 p-3 text-xs">
              <div className="flex items-center gap-1.5 font-medium text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                构建成功 · 耗时 {result.elapsedMs}ms · EXPLAIN 预检通过
              </div>
              <p className="mt-1 text-slate-500">
                写入批次 {result.batchDate}，维度 {result.dimensions?.join(" + ") || "—"}，可在数据集模块按特征圈选生成宽表。
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            <p className="text-xs font-medium text-slate-600">构建记录（最近 50 次）</p>
            <div className="max-h-64 overflow-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-20">批次</TableHead>
                    <TableHead className="w-20">状态</TableHead>
                    <TableHead className="w-16">来源</TableHead>
                    <TableHead className="w-24">操作人</TableHead>
                    <TableHead className="w-20 text-right">耗时</TableHead>
                    <TableHead>说明</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? (
                    <TableRow>
                      <TableCell colSpan={6} className="h-16 text-center text-xs text-slate-400">
                        <Loader2 className="mr-1.5 inline h-3.5 w-3.5 animate-spin" /> 加载中…
                      </TableCell>
                    </TableRow>
                  ) : builds.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="h-16 text-center text-xs text-slate-400">
                        暂无构建记录
                      </TableCell>
                    </TableRow>
                  ) : (
                    builds.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell className="font-mono text-xs">{item.batchDate || "—"}</TableCell>
                        <TableCell>
                          {item.status === "success" ? (
                            <Badge className="font-normal">成功</Badge>
                          ) : (
                            <Badge variant="destructive" className="font-normal">失败</Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="font-normal text-[10px]">
                            {item.buildTrigger === "schedule" ? "定时" : "手动"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-slate-500">{item.builderName}</TableCell>
                        <TableCell className="text-right font-mono text-xs text-slate-400">
                          {item.elapsedMs}ms
                        </TableCell>
                        <TableCell className="max-w-xs truncate text-xs text-slate-500" title={item.error}>
                          {item.error || "INSERT OVERWRITE 写入成功"}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </div>

          <div className="flex items-start gap-1.5 rounded-md bg-amber-50 p-2 text-[11px] text-amber-700">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              目标长表需按 (batchdate, feature_name) 分区，逻辑列为 cust_no / dt / feature_name /
              feature_value / batchdate。构建仅覆盖当前特征与批次的分区，同一批次的其他特征不受影响。
            </span>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>关闭</Button>
          <Button disabled={building} onClick={() => void handleBuild()}>
            {building ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Hammer className="mr-1.5 h-3.5 w-3.5" />
            )}
            执行构建
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
