"use client";

import * as React from "react";
import {
  Code2,
  Database,
  FileSpreadsheet,
  Loader2,
  MoreHorizontal,
  Plus,
  Search,
  Sparkles,
  Star,
  Table2,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { CollapsibleSql } from "@/components/collapsible-sql";
import { DatasetCreateDialog } from "@/components/dataset-create-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import {
  deleteDataset,
  listDatasets,
  toggleDatasetFavorite,
  type Dataset,
  type DatasetSourceType,
} from "@/lib/datasets";
import { getSqlDataSources } from "@/lib/notebooks";

const SOURCE_META: Record<DatasetSourceType, { label: string; icon: React.ElementType; className: string }> = {
  upload: { label: "文件上传", icon: FileSpreadsheet, className: "text-sky-600" },
  table: { label: "指定表", icon: Table2, className: "text-slate-600" },
  feature: { label: "特征仓库", icon: Sparkles, className: "text-violet-600" },
};

export function DatasetManager() {
  const [datasets, setDatasets] = React.useState<Dataset[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [debounced, setDebounced] = React.useState("");
  const [sourceFilter, setSourceFilter] = React.useState("all");
  const [favoriteOnly, setFavoriteOnly] = React.useState(false);
  const [dataSources, setDataSources] = React.useState<DataSourceOption[]>([]);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [detail, setDetail] = React.useState<Dataset | null>(null);

  React.useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const load = React.useCallback(() => {
    setLoading(true);
    Promise.all([
      listDatasets({ search: debounced, sourceType: sourceFilter, favorite: favoriteOnly }),
      getSqlDataSources(),
    ])
      .then(([rows, sources]) => {
        setDatasets(rows);
        setDataSources(sources);
      })
      .catch((error) => {
        toast.error(error instanceof ApiError ? error.message : "加载数据集失败");
      })
      .finally(() => setLoading(false));
  }, [debounced, sourceFilter, favoriteOnly]);

  React.useEffect(() => {
    load();
  }, [load]);

  const handleFavorite = async (ds: Dataset) => {
    try {
      const updated = await toggleDatasetFavorite(ds.id);
      setDatasets((prev) => prev.map((x) => (x.id === ds.id ? updated : x)));
      if (detail?.id === ds.id) setDetail(updated);
      toast.success(updated.isFavorite ? "已收藏" : "已取消收藏");
      if (favoriteOnly && !updated.isFavorite) load();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "操作失败");
    }
  };

  const handleDelete = async (ds: Dataset) => {
    if (!window.confirm(`确定删除数据集「${ds.name}」吗？此操作不可撤销。`)) return;
    try {
      await deleteDataset(ds.id);
      toast.success("已删除数据集");
      load();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "删除失败");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            className="w-64 pl-8"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索数据集名称 / 说明 / 表名"
          />
        </div>
        <Select value={sourceFilter} onValueChange={setSourceFilter}>
          <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部来源</SelectItem>
            <SelectItem value="upload">文件上传</SelectItem>
            <SelectItem value="table">指定表</SelectItem>
            <SelectItem value="feature">特征仓库</SelectItem>
          </SelectContent>
        </Select>
        <Button
          variant={favoriteOnly ? "secondary" : "outline"}
          size="sm"
          onClick={() => setFavoriteOnly((v) => !v)}
        >
          <Star className={`mr-1.5 h-4 w-4 ${favoriteOnly ? "fill-amber-400 text-amber-400" : ""}`} />
          我的收藏
        </Button>
        <Button className="ml-auto" onClick={() => setCreateOpen(true)}>
          <Plus className="mr-1.5 h-4 w-4" /> 新建数据集
        </Button>
      </div>

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="whitespace-nowrap">数据集名称</TableHead>
              <TableHead className="whitespace-nowrap">来源</TableHead>
              <TableHead className="whitespace-nowrap">物理表</TableHead>
              <TableHead className="whitespace-nowrap">字段数</TableHead>
              <TableHead className="whitespace-nowrap">行数</TableHead>
              <TableHead className="whitespace-nowrap">状态</TableHead>
              <TableHead className="whitespace-nowrap">创建人</TableHead>
              <TableHead className="whitespace-nowrap">更新时间</TableHead>
              <TableHead className="whitespace-nowrap text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={9} className="h-32 text-center">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-400" />
                </TableCell>
              </TableRow>
            ) : datasets.length === 0 ? (
              <TableRow>
                <TableCell colSpan={9} className="h-32 text-center text-sm text-slate-400">
                  暂无数据集，点击「新建数据集」开始创建
                </TableCell>
              </TableRow>
            ) : (
              datasets.map((ds) => {
                const meta = SOURCE_META[ds.sourceType] ?? SOURCE_META.table;
                const Icon = meta.icon;
                return (
                  <TableRow key={ds.id}>
                    <TableCell>
                      <button
                        className="text-left font-medium text-slate-800 hover:text-violet-600"
                        onClick={() => setDetail(ds)}
                      >
                        <Database className="mr-1.5 inline h-3.5 w-3.5 text-violet-500" />
                        {ds.name}
                      </button>
                      {ds.description && (
                        <span className="mt-0.5 block max-w-[240px] truncate text-xs text-slate-400">
                          {ds.description}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <span className={`inline-flex items-center gap-1 text-xs ${meta.className}`}>
                        <Icon className="h-3.5 w-3.5" /> {meta.label}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-slate-600">
                      {[ds.databaseName, ds.tableName].filter(Boolean).join(".") || "—"}
                      <span className="mt-0.5 block text-[10px] text-slate-400">{ds.dataSourceName}</span>
                    </TableCell>
                    <TableCell className="text-xs text-slate-600">{ds.columns.length}</TableCell>
                    <TableCell className="text-xs text-slate-600">{ds.rowCount || "—"}</TableCell>
                    <TableCell>
                      <Badge variant={ds.status === "success" ? "default" : "destructive"} className="text-xs">
                        {ds.status === "success" ? "就绪" : "建表失败"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-slate-600">{ds.ownerName}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-slate-500">
                      {new Date(ds.updatedAt).toLocaleString("zh-CN", { hour12: false })}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-0.5">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          title="查看 SQL / 字段"
                          onClick={() => setDetail(ds)}
                        >
                          <Code2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          title={ds.isFavorite ? "取消收藏" : "收藏"}
                          onClick={() => handleFavorite(ds)}
                        >
                          <Star className={`h-3.5 w-3.5 ${ds.isFavorite ? "fill-amber-400 text-amber-400" : ""}`} />
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-7 w-7">
                              <MoreHorizontal className="h-3.5 w-3.5" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => setDetail(ds)}>查看详情</DropdownMenuItem>
                            <DropdownMenuItem onClick={() => handleFavorite(ds)}>
                              {ds.isFavorite ? "取消收藏" : "加入收藏"}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="text-rose-600"
                              onSelect={() => handleDelete(ds)}
                            >
                              <Trash2 className="mr-2 h-3.5 w-3.5" /> 删除
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <DatasetCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        dataSources={dataSources}
        onCreated={() => load()}
      />

      <Dialog open={!!detail} onOpenChange={(v) => (!v ? setDetail(null) : undefined)}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Database className="h-5 w-5 text-violet-600" /> {detail?.name}
            </DialogTitle>
            <DialogDescription>
              {detail && [detail.databaseName, detail.tableName].filter(Boolean).join(".")} · {detail?.dataSourceName}
            </DialogDescription>
          </DialogHeader>
          {detail && (
            <div className="space-y-4">
              {detail.description && <p className="text-sm text-slate-600">{detail.description}</p>}
              <div className="grid grid-cols-3 gap-3 text-sm">
                <div>
                  <p className="text-xs text-slate-400">来源</p>
                  <p className="font-medium">{detail ? SOURCE_META[detail.sourceType]?.label : ""}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-400">行数</p>
                  <p className="font-medium">{detail.rowCount || "—"}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-400">状态</p>
                  <p className="font-medium">{detail.status === "success" ? "就绪" : "建表失败"}</p>
                </div>
              </div>
              {detail.sourceType === "feature" && detail.batchDate && (
                <div className="rounded-md bg-violet-50 p-2.5 text-xs text-violet-700">
                  数据时间范围：{detail.batchDate}
                  {detail.batchDateEnd && detail.batchDateEnd !== detail.batchDate
                    ? ` 至 ${detail.batchDateEnd}（按天分区）`
                    : "（单日分区）"}
                </div>
              )}
              {detail.error && (
                <div className="rounded-md bg-rose-50 p-2.5 text-xs text-rose-700">{detail.error}</div>
              )}
              {detail.columns.length > 0 && (
                <div>
                  <p className="mb-1.5 text-sm font-medium">字段结构（{detail.columns.length}）</p>
                  <div className="max-h-40 overflow-auto rounded border">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-slate-50">
                        <tr><th className="px-2 py-1.5 text-left">字段名</th><th className="px-2 py-1.5 text-left">类型</th></tr>
                      </thead>
                      <tbody>
                        {detail.columns.map((c) => (
                          <tr key={c.name}>
                            <td className="border-b px-2 py-1 font-mono">{c.name}</td>
                            <td className="border-b px-2 py-1 text-slate-500">{c.type}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              {detail.sqlText && detail.sqlText !== `注册已有表：${[detail.databaseName, detail.tableName].filter(Boolean).join(".")}` && (
                <div>
                  <p className="mb-1.5 text-sm font-medium">建表 SQL</p>
                  <CollapsibleSql sql={detail.sqlText} previewLines={8} />
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
