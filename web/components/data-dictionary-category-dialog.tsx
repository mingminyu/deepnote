"use client";

import * as React from "react";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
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
  createDictionaryCategory,
  deleteDictionaryCategory,
  listDictionaryCategories,
  updateDictionaryCategory,
  type DictionaryCategory,
} from "@/lib/data-dictionary";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}

export function DataDictionaryCategoryDialog({
  open,
  onOpenChange,
  onChanged,
}: Props) {
  const [categories, setCategories] = React.useState<DictionaryCategory[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [name, setName] = React.useState("");
  const [editing, setEditing] = React.useState<DictionaryCategory | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<DictionaryCategory | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      setCategories(await listDictionaryCategories());
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "加载分类失败");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;
    void load();
    setName("");
    setEditing(null);
    setDeleteTarget(null);
  }, [open, load]);

  async function handleSubmit() {
    const value = name.trim();
    if (!value) {
      toast.error("请输入分类名称");
      return;
    }
    setBusy(true);
    try {
      if (editing) {
        await updateDictionaryCategory(editing.id, {
          name: value,
          sort_order: editing.sortOrder,
        });
        toast.success("已更新分类");
      } else {
        await createDictionaryCategory({ name: value, sort_order: categories.length });
        toast.success("已新增分类");
      }
      setName("");
      setEditing(null);
      await load();
      onChanged();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "保存分类失败");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await deleteDictionaryCategory(deleteTarget.id);
      toast.success(`已删除分类「${deleteTarget.name}」`);
      setDeleteTarget(null);
      if (editing?.id === deleteTarget.id) {
        setEditing(null);
        setName("");
      }
      await load();
      onChanged();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "删除分类失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>管理表分类</DialogTitle>
          <DialogDescription>
            先定义分类，新增或编辑库表时即可下拉选择。重命名会同步更新已使用该分类的库表。
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2">
          <Input
            value={name}
            placeholder="输入分类名称，如 客户 / 订单 / 风控"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void handleSubmit();
            }}
          />
          <Button onClick={() => void handleSubmit()} disabled={busy}>
            {editing ? (
              <Pencil className="mr-1.5 h-3.5 w-3.5" />
            ) : (
              <Plus className="mr-1.5 h-3.5 w-3.5" />
            )}
            {editing ? "保存" : "新增"}
          </Button>
          {editing && (
            <Button
              variant="ghost"
              onClick={() => {
                setEditing(null);
                setName("");
              }}
            >
              取消
            </Button>
          )}
        </div>

        <div className="max-h-72 overflow-y-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-14 text-center">#</TableHead>
                <TableHead>分类名称</TableHead>
                <TableHead className="w-24 text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={3} className="h-20 text-center text-xs text-slate-400">
                    <Loader2 className="mr-1.5 inline h-3.5 w-3.5 animate-spin" /> 加载中…
                  </TableCell>
                </TableRow>
              ) : categories.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={3} className="h-20 text-center text-xs text-slate-400">
                    暂无分类，先在上方输入名称新增
                  </TableCell>
                </TableRow>
              ) : (
                categories.map((category, index) => (
                  <TableRow key={category.id}>
                    <TableCell className="text-center text-xs text-slate-400">
                      {index + 1}
                    </TableCell>
                    <TableCell className="text-sm">{category.name}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-slate-500"
                          title="重命名"
                          onClick={() => {
                            setEditing(category);
                            setName(category.name);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-slate-500 hover:text-rose-600"
                          title="删除"
                          onClick={() => setDeleteTarget(category)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>完成</Button>
        </DialogFooter>
      </DialogContent>

      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>确认删除分类</DialogTitle>
            <DialogDescription>
              删除「{deleteTarget?.name ?? ""}」后，使用该分类的库表分类将清空，字段信息不受影响。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void handleDelete()}>
              {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
