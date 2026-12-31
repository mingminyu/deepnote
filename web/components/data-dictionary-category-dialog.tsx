"use client";

import * as React from "react";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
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
  reorderDictionaryCategories,
  updateDictionaryCategory,
  type DictionaryCategory,
} from "@/lib/data-dictionary";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
  /** 具备 dataDictionary:edit 权限时分类行可拖拽排序。 */
  canEdit: boolean;
}

interface SortableCategoryRowProps {
  category: DictionaryCategory;
  index: number;
  canEdit: boolean;
  onEdit: () => void;
  onDelete: () => void;
}

/** 分类行：拖拽手柄 + 行内容；拖拽期间半透明并禁用行内交互。 */
function SortableCategoryRow({
  category,
  index,
  canEdit,
  onEdit,
  onDelete,
}: SortableCategoryRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: category.id });
  return (
    <TableRow
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        zIndex: isDragging ? 10 : undefined,
      }}
      className={isDragging ? "opacity-70" : undefined}
    >
      <TableCell className="w-8 text-center">
        {canEdit ? (
          <button
            type="button"
            title="拖动调整顺序"
            className="cursor-grab touch-none rounded text-slate-300 hover:text-slate-500 active:cursor-grabbing"
            {...attributes}
            {...listeners}
          >
            <GripVertical className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </TableCell>
      <TableCell className="text-center text-xs text-slate-400">
        {index + 1}
      </TableCell>
      <TableCell className="text-sm">{category.name}</TableCell>
      <TableCell className="text-right">
        <div className="flex justify-end gap-1">
          {canEdit && (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-slate-500"
              title="重命名"
              onClick={onEdit}
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
          )}
          {canEdit && (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-slate-500 hover:text-rose-600"
              title="删除"
              onClick={onDelete}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}

export function DataDictionaryCategoryDialog({
  open,
  onOpenChange,
  onChanged,
  canEdit,
}: Props) {
  const [categories, setCategories] = React.useState<DictionaryCategory[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [name, setName] = React.useState("");
  const [editing, setEditing] = React.useState<DictionaryCategory | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [reordering, setReordering] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<DictionaryCategory | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 4 },
    })
  );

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

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = categories.findIndex((item) => item.id === active.id);
    const newIndex = categories.findIndex((item) => item.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const next = arrayMove(categories, oldIndex, newIndex);
    setCategories(next);
    setReordering(true);
    try {
      const saved = await reorderDictionaryCategories(next.map((item) => item.id));
      setCategories(saved);
      onChanged();
      toast.success("分类顺序已保存");
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "保存分类顺序失败");
      await load();
    } finally {
      setReordering(false);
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
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={(event) => {
              if (canEdit && !reordering) void handleDragEnd(event);
            }}
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8" />
                  <TableHead className="w-14 text-center">#</TableHead>
                  <TableHead>分类名称</TableHead>
                  <TableHead className="w-24 text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <SortableContext
                items={categories.map((item) => item.id)}
                strategy={verticalListSortingStrategy}
              >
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
                    <SortableCategoryRow
                      key={category.id}
                      category={category}
                      index={index}
                      canEdit={canEdit && !reordering && !busy}
                      onEdit={() => {
                        setEditing(category);
                        setName(category.name);
                      }}
                      onDelete={() => setDeleteTarget(category)}
                    />
                  ))
                )}
              </TableBody>
              </SortableContext>
            </Table>
          </DndContext>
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
