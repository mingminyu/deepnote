"use client";

import * as React from "react";
import { Database, Loader2, Pencil, Plus, Search, Settings2, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { DataDictionaryCategoryDialog } from "@/components/data-dictionary-category-dialog";
import { DataDictionaryTableDialog } from "@/components/data-dictionary-table-dialog";
import { useSession } from "@/lib/auth";
import { ApiError } from "@/lib/api";
import {
  deleteDictionaryTable,
  getDictionaryTable,
  listDictionaryCategories,
  listDictionaryDatabases,
  listDictionaryTables,
  type DictionaryCategory,
  type DictionaryTable,
} from "@/lib/data-dictionary";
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

export function DataDictionaryManager() {
  const { can } = useSession();
  const canView = can("action:dataDictionary:view");
  const canCreate = can("action:dataDictionary:create");
  const canEdit = can("action:dataDictionary:edit");
  const canDelete = can("action:dataDictionary:delete");

  const [rows, setRows] = React.useState<DictionaryTable[]>([]);
  const [databases, setDatabases] = React.useState<string[]>([]);
  const [categories, setCategories] = React.useState<DictionaryCategory[]>([]);
  const [search, setSearch] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [database, setDatabase] = React.useState("all");
  const [category, setCategory] = React.useState("all");
  const [loading, setLoading] = React.useState(true);
  const [reloadKey, setReloadKey] = React.useState(0);

  const [formOpen, setFormOpen] = React.useState(false);
  const [formTable, setFormTable] = React.useState<DictionaryTable | null>(null);
  const [detail, setDetail] = React.useState<DictionaryTable | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<DictionaryTable | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [categoryDialogOpen, setCategoryDialogOpen] = React.useState(false);

  const reload = React.useCallback(() => setReloadKey((value) => value + 1), []);

  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  React.useEffect(() => {
    if (!canView) return;
    let active = true;
    setLoading(true);
    listDictionaryTables({
      search: debouncedSearch,
      database: database === "all" ? "" : database,
      category: category === "all" ? "" : category,
    })
      .then((result) => {
        if (active) setRows(result);
      })
      .catch((error) => {
        if (active) {
          toast.error(error instanceof ApiError ? error.message : "加载数据字典失败");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canView, debouncedSearch, database, category, reloadKey]);

  React.useEffect(() => {
    if (!canView) return;
    listDictionaryDatabases()
      .then(setDatabases)
      .catch(() => setDatabases([]));
  }, [canView, reloadKey]);

  React.useEffect(() => {
    if (!canView) return;
    listDictionaryCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
  }, [canView, reloadKey]);

  async function openDetail(row: DictionaryTable) {
    setDetailLoading(true);
    setDetail(null);
    try {
      const result = await getDictionaryTable(row.id);
      setDetail(result);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "读取字段信息失败");
    } finally {
      setDetailLoading(false);
    }
  }

  async function openEdit(row: DictionaryTable) {
    try {
      const result = await getDictionaryTable(row.id);
      setFormTable(result);
      setFormOpen(true);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "读取库表信息失败");
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteDictionaryTable(deleteTarget.id);
      toast.success(`已删除 ${deleteTarget.databaseName}.${deleteTarget.tableName}`);
      setDeleteTarget(null);
      reload();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "删除失败");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-64">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              className="pl-8"
              placeholder="搜索库名、表名或说明"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <Select value={database} onValueChange={setDatabase}>
            <SelectTrigger className="w-48">
              <SelectValue placeholder="全部库" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部库</SelectItem>
              {databases.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger className="w-40">
              <SelectValue placeholder="全部分类" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部分类</SelectItem>
              {categories.map((item) => (
                <SelectItem key={item.id} value={item.name}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-xs text-slate-400">共 {rows.length} 张表</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canCreate && (
            <Button
              variant="outline"
              onClick={() => setCategoryDialogOpen(true)}
            >
              <Settings2 className="mr-1.5 h-4 w-4" /> 管理分类
            </Button>
          )}
          {canCreate && (
            <Button
              onClick={() => {
                setFormTable(null);
                setFormOpen(true);
              }}
            >
              <Plus className="mr-1.5 h-4 w-4" /> 添加库表
            </Button>
          )}
        </div>
      </div>

      <div className="rounded-lg border bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-32">库名</TableHead>
              <TableHead className="w-40">表名</TableHead>
              <TableHead className="w-28">分类</TableHead>
              <TableHead className="w-28">表归属</TableHead>
              <TableHead className="w-20 text-center">分区</TableHead>
              <TableHead className="w-28">最新分区</TableHead>
              <TableHead className="w-28">最早分区</TableHead>
              <TableHead>说明</TableHead>
              <TableHead className="w-20 text-center">字段数</TableHead>
              <TableHead className="w-24">创建人</TableHead>
              <TableHead className="w-32">更新时间</TableHead>
              <TableHead className="w-20 text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={12} className="h-24 text-center text-sm text-slate-400">
                  <Loader2 className="mr-1.5 inline h-4 w-4 animate-spin" /> 加载中…
                </TableCell>
              </TableRow>
            ) : rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={12} className="h-32 text-center">
                  <Database className="mx-auto h-8 w-8 text-slate-300" />
                  <p className="mt-2 text-sm text-slate-500">暂无库表</p>
                  <p className="text-xs text-slate-400">点击「添加库表」开始登记</p>
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-mono text-xs">{row.databaseName}</TableCell>
                  <TableCell>
                    <button
                      type="button"
                      className="font-mono text-sm text-emerald-700 hover:underline"
                      onClick={() => void openDetail(row)}
                    >
                      {row.tableName}
                    </button>
                  </TableCell>
                  <TableCell className="text-sm text-slate-600">{row.category || "—"}</TableCell>
                  <TableCell className="text-sm text-slate-600">{row.tableOwner || "—"}</TableCell>
                  <TableCell className="text-center">
                    {row.isPartition ? (
                      <Badge variant="secondary" className="font-normal">是</Badge>
                    ) : (
                      <span className="text-xs text-slate-300">—</span>
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-slate-400">
                    {row.latestPartition || "—"}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-slate-400">
                    {row.earliestPartition || "—"}
                  </TableCell>
                  <TableCell className="max-w-md truncate text-sm text-slate-600">
                    {row.description || "—"}
                  </TableCell>
                  <TableCell className="text-center">
                    <Badge variant="secondary" className="font-normal">
                      {row.fieldCount}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm text-slate-600">{row.ownerName}</TableCell>
                  <TableCell className="font-mono text-xs text-slate-400">
                    {row.updatedAt.replace("T", " ")}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      {canEdit && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-slate-500"
                          title="编辑库表"
                          onClick={() => void openEdit(row)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {canDelete && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-slate-500 hover:text-rose-600"
                          title="删除库表"
                          onClick={() => setDeleteTarget(row)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <DataDictionaryTableDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        table={formTable}
        onSaved={reload}
      />

      <DataDictionaryCategoryDialog
        open={categoryDialogOpen}
        onOpenChange={setCategoryDialogOpen}
        onChanged={() => {
          reload();
          listDictionaryCategories()
            .then(setCategories)
            .catch(() => setCategories([]));
        }}
      />

      <Dialog open={detail !== null || detailLoading} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>
              {detail ? `${detail.databaseName}.${detail.tableName}` : "字段信息"}
            </DialogTitle>
            <DialogDescription>{detail?.description || "手动登记的库表字段信息"}</DialogDescription>
          </DialogHeader>
          {detailLoading ? (
            <div className="flex h-40 items-center justify-center text-sm text-slate-400">
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> 加载中…
            </div>
          ) : detail ? (
            <div className="rounded-md border">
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
                  {detail.fields?.length ? (
                    detail.fields.map((field, index) => (
                      <TableRow key={field.id ?? index}>
                        <TableCell className="text-center text-xs text-slate-400">
                          {index + 1}
                        </TableCell>
                        <TableCell className="font-mono text-xs">{field.fieldName}</TableCell>
                        <TableCell className="font-mono text-xs">{field.fieldType || "—"}</TableCell>
                        <TableCell>
                          <div className="flex gap-1">
                            {field.isPrimaryKey && (
                              <Badge className="h-5 px-1.5 text-[10px]">主键</Badge>
                            )}
                            <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-normal">
                              {field.isNullable ? "可空" : "非空"}
                            </Badge>
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs text-slate-500">
                          {field.defaultValue || "—"}
                        </TableCell>
                        <TableCell className="text-sm text-slate-600">
                          {field.description || "—"}
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={6} className="h-24 text-center text-xs text-slate-400">
                        该表尚未登记字段
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDetail(null)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>确认删除</DialogTitle>
            <DialogDescription>
              将删除「{deleteTarget ? `${deleteTarget.databaseName}.${deleteTarget.tableName}` : ""}」及其全部字段信息，此操作不可恢复。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
            <Button variant="destructive" disabled={deleting} onClick={() => void confirmDelete()}>
              {deleting && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
