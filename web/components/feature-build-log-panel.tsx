"use client";

import * as React from "react";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, Search, XCircle } from "lucide-react";
import { toast } from "sonner";

import { CollapsibleSql } from "@/components/collapsible-sql";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { listFeatureBuildLogs, type FeatureBuildLog } from "@/lib/features";

// Run origin groups: manual runs (manual + backfill) vs scheduled batches.
function originOf(trigger: string): "manual" | "schedule" {
  return trigger === "schedule" ? "schedule" : "manual";
}
function originLabel(trigger: string): string {
  return originOf(trigger) === "schedule" ? "任务调度" : "手动执行";
}

interface Props {
  /** Feature group id to filter by when navigated from the group table. */
  focusGroupId?: number | null;
}

// Sticky first-four columns: execution time / batch date / feature / status.
const COL = {
  time: { width: 155, left: 0 },
  batch: { width: 105, left: 155 },
  feature: { width: 220, left: 260 },
  status: { width: 70, left: 480 },
} as const;
const PIN_HEAD = "sticky z-30 bg-slate-100";
const PIN_BODY = "sticky z-10 bg-white group-hover:bg-slate-50";

export function FeatureBuildLogPanel({ focusGroupId }: Props) {
  const [rows, setRows] = React.useState<FeatureBuildLog[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [date, setDate] = React.useState("");
  const [status, setStatus] = React.useState("all");
  const [trigger, setTrigger] = React.useState("all");
  const [origin, setOrigin] = React.useState("all"); // all | manual | schedule
  const [search, setSearch] = React.useState("");
  const [debounced, setDebounced] = React.useState("");

  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = React.useCallback(() => {
    let active = true;
    setLoading(true);
    listFeatureBuildLogs({
      date,
      status: status === "all" ? "" : status,
      trigger: trigger === "all" ? "" : trigger,
      search: debounced,
      groupId: focusGroupId ?? undefined,
      limit: 500,
    })
      .then((data) => { if (active) setRows(data); })
      .catch((error) => {
        if (active) toast.error(error instanceof ApiError ? error.message : "加载执行日志失败");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [date, status, trigger, debounced, focusGroupId]);

  React.useEffect(() => load(), [load]);

  // Origin filter is applied client-side because manual runs span two trigger values.
  const shownRows = origin === "all" ? rows : rows.filter((r) => originOf(r.buildTrigger) === origin);
  const manualCount = rows.filter((r) => originOf(r.buildTrigger) === "manual").length;
  const scheduleCount = rows.filter((r) => originOf(r.buildTrigger) === "schedule").length;

  return (
    <div className="space-y-3 pt-2">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-slate-50/60 p-1.5">
        <span className="px-1 text-xs font-medium text-slate-500">运行来源</span>
        <Button
          variant={origin === "all" ? "secondary" : "ghost"}
          size="sm"
          onClick={() => setOrigin("all")}
        >
          全部 <span className="ml-1 text-[10px] text-slate-400">{rows.length}</span>
        </Button>
        <Button
          variant={origin === "manual" ? "secondary" : "ghost"}
          size="sm"
          onClick={() => setOrigin("manual")}
          className={origin === "manual" ? "text-violet-700" : ""}
        >
          手动执行 <span className="ml-1 text-[10px] text-slate-400">{manualCount}</span>
        </Button>
        <Button
          variant={origin === "schedule" ? "secondary" : "ghost"}
          size="sm"
          onClick={() => setOrigin("schedule")}
          className={origin === "schedule" ? "text-blue-700" : ""}
        >
          任务调度 <span className="ml-1 text-[10px] text-slate-400">{scheduleCount}</span>
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-52">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            className="pl-8"
            placeholder="搜索特征名 / SQL / 报错"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Input
          type="date"
          className="w-40"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          title="按批次日期筛选"
        />
        {date && (
          <Button variant="ghost" size="sm" onClick={() => setDate("")}>清除日期</Button>
        )}
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部状态</SelectItem>
            <SelectItem value="success">成功</SelectItem>
            <SelectItem value="failed">失败</SelectItem>
          </SelectContent>
        </Select>
        <Select value={trigger} onValueChange={setTrigger}>
          <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部来源</SelectItem>
            <SelectItem value="manual">手动执行</SelectItem>
            <SelectItem value="schedule">任务调度</SelectItem>
            <SelectItem value="backfill">手动回刷</SelectItem>
          </SelectContent>
        </Select>
        <Button variant="outline" size="sm" onClick={load} title="刷新">
          <RefreshCw className="mr-1 h-3.5 w-3.5" /> 刷新
        </Button>
        {focusGroupId != null && (
          <Badge variant="secondary" className="font-normal">
            特征组 #{focusGroupId}
          </Badge>
        )}
        <span className="ml-auto text-xs text-slate-400">
          共 {shownRows.length} 条 · 成功 {shownRows.filter((r) => r.status === "success").length} · 失败 {shownRows.filter((r) => r.status === "failed").length}
        </span>
      </div>

      <div className="overflow-hidden rounded-lg border bg-white">
        <div className="max-h-[560px] overflow-auto">
          <Table className="table-fixed">
            <colgroup>
              <col style={{ width: COL.time.width }} />
              <col style={{ width: COL.batch.width }} />
              <col style={{ width: COL.feature.width }} />
              <col style={{ width: COL.status.width }} />
              <col style={{ width: 110 }} />
              <col style={{ width: 130 }} />
              <col style={{ width: 90 }} />
              <col style={{ width: 420 }} />
            </colgroup>
            <TableHeader className="sticky top-0 z-20">
              <TableRow className="bg-slate-100 hover:bg-slate-100">
                <TableHead style={{ left: COL.time.left }} className={`whitespace-nowrap ${PIN_HEAD}`}>执行时间</TableHead>
                <TableHead style={{ left: COL.batch.left }} className={`whitespace-nowrap ${PIN_HEAD}`}>批次日期</TableHead>
                <TableHead style={{ left: COL.feature.left }} className={`whitespace-nowrap ${PIN_HEAD}`}>特征 / 特征组</TableHead>
                <TableHead style={{ left: COL.status.left }} className={`whitespace-nowrap ${PIN_HEAD}`}>状态</TableHead>
                <TableHead className="whitespace-nowrap">来源</TableHead>
                <TableHead className="whitespace-nowrap">行数 / 耗时</TableHead>
                <TableHead className="whitespace-nowrap">执行人</TableHead>
                <TableHead className="whitespace-nowrap">SQL / 报错信息</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow className="group">
                  <TableCell colSpan={8} className="h-28 text-center text-sm text-slate-400">
                    <Loader2 className="mr-1.5 inline h-4 w-4 animate-spin" /> 加载中…
                  </TableCell>
                </TableRow>
              ) : shownRows.length === 0 ? (
                <TableRow className="group">
                  <TableCell colSpan={8} className="h-28 text-center text-sm text-slate-400">
                    暂无执行日志
                  </TableCell>
                </TableRow>
              ) : (
                shownRows.map((row) => (
                  <TableRow key={row.id} className="group align-top hover:bg-slate-50">
                    <TableCell style={{ left: COL.time.left }} className={`whitespace-nowrap text-xs text-slate-500 ${PIN_BODY}`}>
                      {row.createdAt ? new Date(row.createdAt).toLocaleString("zh-CN", { hour12: false }) : "—"}
                    </TableCell>
                    <TableCell style={{ left: COL.batch.left }} className={`whitespace-nowrap font-mono text-xs text-slate-600 ${PIN_BODY}`}>
                      {row.batchDate || "—"}
                    </TableCell>
                    <TableCell style={{ left: COL.feature.left }} className={PIN_BODY}>
                      <div className="flex flex-col">
                        <span className="break-all font-medium text-slate-800">{row.featureName}</span>
                        {row.groupName && <span className="break-all text-[11px] text-slate-400">组：{row.groupName}</span>}
                      </div>
                    </TableCell>
                    <TableCell style={{ left: COL.status.left }} className={PIN_BODY}>
                      {row.status === "success" ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-label="成功" />
                      ) : (
                        <XCircle className="h-4 w-4 text-rose-600" aria-label="失败" />
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <span className={`text-xs font-medium ${originOf(row.buildTrigger) === "schedule" ? "text-blue-600" : "text-violet-600"}`}>
                        {originLabel(row.buildTrigger)}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-slate-500">
                      {row.rowCount} 行 / {row.elapsedMs} ms
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-slate-500">{row.builderName}</TableCell>
                    <TableCell className="min-w-[320px]">
                      <div className="space-y-1.5">
                        <CollapsibleSql sql={row.sqlText} label="执行 SQL" />
                        {row.status === "failed" && row.error && (
                          <div className="flex items-start gap-1.5 rounded-md bg-rose-50 p-2 text-[11px] text-rose-700">
                            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                            <span className="break-all">{row.error}</span>
                          </div>
                        )}
                      </div>
                    </TableCell>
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
