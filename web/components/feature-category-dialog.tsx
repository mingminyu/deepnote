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
  createFeatureCategory,
  createFeatureSubcategory,
  deleteFeatureCategory,
  deleteFeatureSubcategory,
  listFeatureCategories,
  listFeatureSubcategories,
  updateFeatureCategory,
  updateFeatureSubcategory,
  type FeatureCategory,
  type FeatureSubcategory,
} from "@/lib/features";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}

type Tab = "category" | "subcategory";

export function FeatureCategoryDialog({ open, onOpenChange, onChanged }: Props) {
  const [tab, setTab] = React.useState<Tab>("category");
  const [categories, setCategories] = React.useState<FeatureCategory[]>([]);
  const [subcategories, setSubcategories] = React.useState<FeatureSubcategory[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [name, setName] = React.useState("");
  const [subCategory, setSubCategory] = React.useState("");
  const [editingCategory, setEditingCategory] = React.useState<FeatureCategory | null>(null);
  const [editingSub, setEditingSub] = React.useState<FeatureSubcategory | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<
    { kind: "category"; item: FeatureCategory } | { kind: "subcategory"; item: FeatureSubcategory } | null
  >(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [cats, subs] = await Promise.all([
        listFeatureCategories(),
        listFeatureSubcategories(),
      ]);
      setCategories(cats);
      setSubcategories(subs);
      if (!subCategory && cats.length) setSubCategory(cats[0].name);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "加载分类失败");
    } finally {
      setLoading(false);
    }
  }, [subCategory]);

  React.useEffect(() => {
    if (!open) return;
    setName("");
    setEditingCategory(null);
    setEditingSub(null);
    setDeleteTarget(null);
    setTab("category");
    void load();
    // load() is stable for this dialog lifecycle; re-run only on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function switchTab(next: Tab) {
    setTab(next);
    setName("");
    setEditingCategory(null);
    setEditingSub(null);
  }

  async function handleSubmitCategory() {
    const value = name.trim();
    if (!value) {
      toast.error("请输入分类名称");
      return;
    }
    setBusy(true);
    try {
      if (editingCategory) {
        await updateFeatureCategory(editingCategory.id, {
          name: value,
          sort_order: editingCategory.sortOrder,
        });
        toast.success("已更新分类");
      } else {
        await createFeatureCategory({ name: value, sort_order: categories.length });
        toast.success("已新增分类");
      }
      setName("");
      setEditingCategory(null);
      await load();
      onChanged();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "保存分类失败");
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitSub() {
    const value = name.trim();
    if (!value) {
      toast.error("请输入子类名称");
      return;
    }
    if (!subCategory) {
      toast.error("请先选择所属分类");
      return;
    }
    setBusy(true);
    try {
      if (editingSub) {
        await updateFeatureSubcategory(editingSub.id, {
          category: subCategory,
          name: value,
          sort_order: editingSub.sortOrder,
        });
        toast.success("已更新子类");
      } else {
        await createFeatureSubcategory({
          category: subCategory,
          name: value,
          sort_order: subcategories.filter((s) => s.category === subCategory).length,
        });
        toast.success("已新增子类");
      }
      setName("");
      setEditingSub(null);
      await load();
      onChanged();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "保存子类失败");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      if (deleteTarget.kind === "category") {
        await deleteFeatureCategory(deleteTarget.item.id);
        toast.success(`已删除分类「${deleteTarget.item.name}」`);
        if (editingCategory?.id === deleteTarget.item.id) {
          setEditingCategory(null);
          setName("");
        }
      } else {
        await deleteFeatureSubcategory(deleteTarget.item.id);
        toast.success(`已删除子类「${deleteTarget.item.name}」`);
        if (editingSub?.id === deleteTarget.item.id) {
          setEditingSub(null);
          setName("");
        }
      }
      setDeleteTarget(null);
      await load();
      onChanged();
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "删除失败");
    } finally {
      setBusy(false);
    }
  }

  const filteredSubs = subcategories.filter((s) => s.category === subCategory);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>管理特征分类</DialogTitle>
          <DialogDescription>
            先定义分类，再在分类下定义子类；新建或编辑特征时可下拉选择。重命名会同步更新已使用的特征。
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-1 border-b">
          <button
            type="button"
            onClick={() => switchTab("category")}
            className={`px-3 py-1.5 text-sm font-medium transition-colors ${
              tab === "category"
                ? "border-b-2 border-emerald-600 text-emerald-700"
                : "text-slate-500 hover:text-slate-800"
            }`}
          >
            分类
          </button>
          <button
            type="button"
            onClick={() => switchTab("subcategory")}
            className={`px-3 py-1.5 text-sm font-medium transition-colors ${
              tab === "subcategory"
                ? "border-b-2 border-emerald-600 text-emerald-700"
                : "text-slate-500 hover:text-slate-800"
            }`}
          >
            子类
          </button>
        </div>

        {tab === "category" ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Input
                value={name}
                placeholder="输入分类名称，如 客户画像 / 交易行为 / 风控"
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void handleSubmitCategory();
                }}
              />
              <Button onClick={() => void handleSubmitCategory()} disabled={busy}>
                {editingCategory ? (
                  <Pencil className="mr-1.5 h-3.5 w-3.5" />
                ) : (
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                )}
                {editingCategory ? "保存" : "新增"}
              </Button>
              {editingCategory && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setEditingCategory(null);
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
                    <TableHead className="w-20 text-center">子类数</TableHead>
                    <TableHead className="w-24 text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? (
                    <TableRow>
                      <TableCell colSpan={4} className="h-20 text-center text-xs text-slate-400">
                        <Loader2 className="mr-1.5 inline h-3.5 w-3.5 animate-spin" /> 加载中…
                      </TableCell>
                    </TableRow>
                  ) : categories.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className="h-20 text-center text-xs text-slate-400">
                        暂无分类，先在上方输入名称新增
                      </TableCell>
                    </TableRow>
                  ) : (
                    categories.map((category, index) => (
                      <TableRow key={category.id}>
                        <TableCell className="text-center text-xs text-slate-400">{index + 1}</TableCell>
                        <TableCell className="text-sm">{category.name}</TableCell>
                        <TableCell className="text-center text-xs text-slate-400">
                          {subcategories.filter((s) => s.category === category.name).length}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-slate-500"
                              title="重命名"
                              onClick={() => {
                                setEditingCategory(category);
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
                              onClick={() => setDeleteTarget({ kind: "category", item: category })}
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
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Select value={subCategory || "__none__"} onValueChange={(v) => { setSubCategory(v === "__none__" ? "" : v); setEditingSub(null); setName(""); }}>
                <SelectTrigger className="w-44">
                  <SelectValue placeholder="选择分类" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">未分类</SelectItem>
                  {categories.map((item) => (
                    <SelectItem key={item.id} value={item.name}>{item.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                value={name}
                placeholder="输入子类名称，如 基础属性 / 消费能力"
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void handleSubmitSub();
                }}
              />
              <Button onClick={() => void handleSubmitSub()} disabled={busy}>
                {editingSub ? (
                  <Pencil className="mr-1.5 h-3.5 w-3.5" />
                ) : (
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                )}
                {editingSub ? "保存" : "新增"}
              </Button>
              {editingSub && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setEditingSub(null);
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
                    <TableHead>子类名称</TableHead>
                    <TableHead className="w-32">所属分类</TableHead>
                    <TableHead className="w-24 text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? (
                    <TableRow>
                      <TableCell colSpan={4} className="h-20 text-center text-xs text-slate-400">
                        <Loader2 className="mr-1.5 inline h-3.5 w-3.5 animate-spin" /> 加载中…
                      </TableCell>
                    </TableRow>
                  ) : filteredSubs.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className="h-20 text-center text-xs text-slate-400">
                        该分类下暂无子类，先在上方输入名称新增
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredSubs.map((sub, index) => (
                      <TableRow key={sub.id}>
                        <TableCell className="text-center text-xs text-slate-400">{index + 1}</TableCell>
                        <TableCell className="text-sm">{sub.name}</TableCell>
                        <TableCell className="text-xs text-slate-500">{sub.category || "未分类"}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-slate-500"
                              title="重命名"
                              onClick={() => {
                                setEditingSub(sub);
                                setName(sub.name);
                                setSubCategory(sub.category);
                              }}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 text-slate-500 hover:text-rose-600"
                              title="删除"
                              onClick={() => setDeleteTarget({ kind: "subcategory", item: sub })}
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
          </div>
        )}

        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>完成</Button>
        </DialogFooter>
      </DialogContent>

      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>确认删除</DialogTitle>
            <DialogDescription>
              {deleteTarget?.kind === "category"
                ? `删除分类「${deleteTarget.item.name}」后，该分类及其下所有子类将删除，相关特征的分类与子类会清空，特征定义不受影响。`
                : `删除子类「${deleteTarget?.item.name ?? ""}」后，使用该子类的特征子类会清空，特征定义不受影响。`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>取消</Button>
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
