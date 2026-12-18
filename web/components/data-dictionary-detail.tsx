"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Loader2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  getDictionaryTable,
  type DictionaryTable,
} from "@/lib/data-dictionary";

export function DataDictionaryDetail() {
  const router = useRouter();
  const [table, setTable] = React.useState<DictionaryTable | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    const rawId = new URLSearchParams(window.location.search).get("table");
    const id = Number(rawId);
    if (!rawId || !Number.isInteger(id) || id <= 0) {
      setError("未指定要查看的库表");
      setLoading(false);
      return;
    }

    let active = true;
    getDictionaryTable(id)
      .then((result) => {
        if (active) setTable(result);
      })
      .catch((cause) => {
        if (active) {
          setError(cause instanceof ApiError ? cause.message : "读取字段信息失败");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function closeTab() {
    if (window.opener) {
      window.close();
      return;
    }
    router.push("/workspace/dictionary/");
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <Button variant="outline" size="sm" onClick={closeTab}>
          <ArrowLeft className="h-4 w-4" /> 关闭标签页
        </Button>
      </div>

      {loading ? (
        <div className="flex h-64 items-center justify-center rounded-xl border bg-card text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载中…
        </div>
      ) : error || !table ? (
        <div className="flex h-64 flex-col items-center justify-center gap-3 rounded-xl border bg-card text-sm text-muted-foreground">
          <span>{error || "未找到该库表"}</span>
          <Button variant="outline" size="sm" onClick={() => router.push("/workspace/dictionary/")}>
            返回数据字典
          </Button>
        </div>
      ) : (
        <>
          <div className="rounded-xl border bg-card p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-xl font-semibold tracking-tight">
                  {table.databaseName}.{table.tableName}
                </h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  {table.description || "手动登记的库表字段信息"}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{table.category || "未分类"}</Badge>
                <Badge variant="outline">{table.tableOwner || "未指定表归属"}</Badge>
                {table.isPartition ? <Badge>分区表</Badge> : null}
              </div>
            </div>
            <div className="mt-4 grid gap-2 text-xs text-muted-foreground sm:grid-cols-2 lg:grid-cols-4">
              <span>字段数：{table.fields?.length ?? table.fieldCount}</span>
              <span>最新分区：{table.latestPartition || "—"}</span>
              <span>最早分区：{table.earliestPartition || "—"}</span>
              <span>更新时间：{table.updatedAt || "—"}</span>
            </div>
          </div>

          <div className="rounded-xl border bg-card shadow-sm">
            <div className="border-b px-4 py-3">
              <h2 className="text-sm font-semibold">字段信息</h2>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-12 text-center">#</TableHead>
                  <TableHead className="w-40">字段名</TableHead>
                  <TableHead className="w-32">类型</TableHead>
                  <TableHead className="w-24">约束</TableHead>
                  <TableHead className="w-32">默认值</TableHead>
                  <TableHead>说明</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {table.fields?.length ? (
                  table.fields.map((field, index) => (
                    <TableRow key={field.id ?? index}>
                      <TableCell className="text-center text-xs text-muted-foreground">
                        {index + 1}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{field.fieldName}</TableCell>
                      <TableCell className="font-mono text-xs">{field.fieldType || "—"}</TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          {field.isPrimaryKey ? (
                            <Badge className="h-5 px-1.5 text-[10px]">主键</Badge>
                          ) : null}
                          <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-normal">
                            {field.isNullable ? "可空" : "非空"}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {field.defaultValue || "—"}
                      </TableCell>
                      <TableCell className="text-sm">{field.description || "—"}</TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={6} className="h-24 text-center text-xs text-muted-foreground">
                      该表尚未登记字段
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </div>
  );
}
