"use client";

import * as React from "react";
import { CheckCircle2, History, Loader2, Play, XCircle } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError } from "@/lib/api";
import {
  buildFeatureGroup,
  listFeatureBuildLogs,
  listFeatureGroupBatches,
  listFeatureGroups,
  type FeatureBuildLog,
  type FeatureGroup,
  type GroupBatch,
} from "@/lib/features";

interface Props {
  /** Feature group id to preselect when navigated from the group table. */
  focusGroupId?: number | null;
}

export function FeatureGroupBackfillPanel({ focusGroupId }: Props) {
  const [groups, setGroups] = React.useState<FeatureGroup[]>([]);
  const [groupId, setGroupId] = React.useState("");
  const [batches, setBatches] = React.useState<GroupBatch[]>([]);
  const [logs, setLogs] = React.useState<FeatureBuildLog[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [backfilling, setBackfilling] = React.useState<string>("");
  const [rangeStart, setRangeStart] = React.useState("");
  const [rangeEnd, setRangeEnd] = React.useState("");
  const [rangeRunning, setRangeRunning] = React.useState(false);

  const currentGroup = groups.find((g) => String(g.id) === groupId) ?? null;

  const loadLogs = React.useCallback(() => {
    listFeatureBuildLogs({ trigger: "backfill", limit: 500 })
      .then(setLogs)
      .catch(() => setLogs([]));
  }, []);

  React.useEffect(() => {
    listFeatureGroups()
      .then((data) => {
        setGroups(data);
        const preferred = focusGroupId && data.some((g) => g.id === focusGroupId)
          ? focusGroupId
          : data[0]?.id;
        if (preferred) setGroupId(String(preferred));
      })
      .catch(() => setGroups([]))
      .finally(() => setLoading(false));
    loadLogs();
  }, [loadLogs, focusGroupId]);

  React.useEffect(() => {
    if (!groupId) { setBatches([]); return; }
    listFeatureGroupBatches(Number(groupId))
      .then(setBatches)
      .catch(() => setBatches([]));
  }, [groupId]);

  async function handleBackfill(batchDate: string) {
    if (!currentGroup) return;
    const key = `${groupId}-${batchDate}`;
    setBackfilling(key);
    try {
      const res = await buildFeatureGroup(currentGroup.id, batchDate, [], "backfill");
      toast.success(`回刷完成：${batchDate} · ${res.successCount}/${res.totalCount} 个变量成功`);
      // 刷新历史批次与回刷记录
      listFeatureGroupBatches(currentGroup.id).then(setBatches).catch(() => {});
      loadLogs();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "回刷失败");
    } finally {
      setBackfilling("");
    }
  }

  async function handleRangeBackfill() {
    if (!currentGroup) {
      toast.error("请先选择特征组");
      return;
    }
    if (!rangeStart || !rangeEnd) {
      toast.error("请选择回刷数据时间范围的起止日期");
      return;
    }
    const start = new Date(`${rangeStart}T00:00:00`);
    const end = new Date(`${rangeEnd}T00:00:00`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
      toast.error("时间范围无效：开始日期不能晚于结束日期");
      return;
    }
    const dates: string[] = [];
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      dates.push(d.toISOString().slice(0, 10));
    }
    if (dates.length === 0) {
      toast.error("时间范围内没有日期");
      return;
    }
    setRangeRunning(true);
    let ok = 0;
    let failed = 0;
    try {
      for (const batchDate of dates) {
        try {
          const res = await buildFeatureGroup(currentGroup.id, batchDate, [], "backfill");
          ok += res.successCount;
          failed += res.totalCount - res.successCount;
        } catch {
          failed += currentGroup.variables.length || 1;
        }
      }
      toast.success(`时间范围回刷完成：${dates.length} 天 · 成功 ${ok} / 失败 ${failed}`);
      listFeatureGroupBatches(currentGroup.id).then(setBatches).catch(() => {});
      loadLogs();
    } finally {
      setRangeRunning(false);
    }
  }

  return (
    <div className="space-y-4 pt-2">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-slate-50/60 p-3">
        <History className="h-4 w-4 text-violet-600" />
        <span className="text-sm font-medium text-slate-700">历史分区回刷</span>
        <Select value={groupId} onValueChange={setGroupId}>
          <SelectTrigger className="w-64"><SelectValue placeholder="选择特征组" /></SelectTrigger>
          <SelectContent>
            {groups.map((g) => (
              <SelectItem key={g.id} value={String(g.id)}>{g.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-[11px] text-slate-400">
          选择历史批次日期，按当前 SQL 重新计算并覆盖对应 batchdate 分区
        </span>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-white p-3">
        <div className="space-y-1">
          <Label className="text-[11px]">开始日期</Label>
          <Input type="date" className="h-8 w-40" value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label className="text-[11px]">结束日期</Label>
          <Input type="date" className="h-8 w-40" value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)} />
        </div>
        <Button size="sm" disabled={rangeRunning} onClick={() => void handleRangeBackfill()}>
          {rangeRunning ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Play className="mr-1.5 h-3.5 w-3.5" />
          )}
          运行回刷
        </Button>
        <span className="text-[11px] text-slate-400">按天遍历所选范围，逐日覆盖对应 batchdate 分区</span>
      </div>

      <div>
        <p className="mb-2 text-xs font-medium text-slate-600">该组历史批次</p>
        <div className="overflow-hidden rounded-lg border bg-white">
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50/80">
                <TableHead className="whitespace-nowrap">批次日期</TableHead>
                <TableHead className="whitespace-nowrap">历史状态</TableHead>
                <TableHead className="whitespace-nowrap">构建次数</TableHead>
                <TableHead className="whitespace-nowrap">最近构建</TableHead>
                <TableHead className="whitespace-nowrap text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={5} className="h-20 text-center text-sm text-slate-400">
                  <Loader2 className="mr-1.5 inline h-4 w-4 animate-spin" /> 加载中…
                </TableCell></TableRow>
              ) : batches.length === 0 ? (
                <TableRow><TableCell colSpan={5} className="h-20 text-center text-sm text-slate-400">
                  该组暂无历史批次，可先在「特征组」Tab 构建
                </TableCell></TableRow>
              ) : (
                batches.map((b) => (
                  <TableRow key={b.batchDate}>
                    <TableCell className="whitespace-nowrap font-mono text-xs text-slate-700">{b.batchDate}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={b.status === "success" ? "text-emerald-600" : "text-rose-600"}>
                        {b.status === "success" ? "成功" : "含失败"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-slate-500">{b.buildCount}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-slate-500">
                      {b.lastAt ? new Date(b.lastAt).toLocaleString("zh-CN", { hour12: false }) : "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={backfilling !== ""}
                        onClick={() => void handleBackfill(b.batchDate)}
                      >
                        {backfilling === `${groupId}-${b.batchDate}` ? (
                          <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="mr-1 h-3.5 w-3.5" />
                        )}
                        运行回刷
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      <div>
        <p className="mb-2 text-xs font-medium text-slate-600">回刷记录</p>
        <div className="overflow-hidden rounded-lg border bg-white">
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50/80">
                <TableHead className="whitespace-nowrap">回刷时间</TableHead>
                <TableHead className="whitespace-nowrap">批次日期</TableHead>
                <TableHead className="whitespace-nowrap">特征</TableHead>
                <TableHead className="whitespace-nowrap">特征组</TableHead>
                <TableHead className="whitespace-nowrap">状态</TableHead>
                <TableHead className="whitespace-nowrap">操作人</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {logs.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="h-20 text-center text-sm text-slate-400">
                  暂无回刷记录
                </TableCell></TableRow>
              ) : (
                logs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="whitespace-nowrap text-xs text-slate-500">
                      {log.createdAt ? new Date(log.createdAt).toLocaleString("zh-CN", { hour12: false }) : "—"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-xs text-slate-700">{log.batchDate}</TableCell>
                    <TableCell className="text-sm text-slate-700">{log.featureName}</TableCell>
                    <TableCell className="text-xs text-slate-500">{log.groupName || "—"}</TableCell>
                    <TableCell>
                      {log.status === "success" ? (
                        <Badge variant="outline" className="text-emerald-600"><CheckCircle2 className="mr-1 h-3 w-3" />成功</Badge>
                      ) : (
                        <Badge variant="outline" className="text-rose-600"><XCircle className="mr-1 h-3 w-3" />失败</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-slate-500">{log.builderName}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}
