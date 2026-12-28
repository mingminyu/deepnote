"use client";

import * as React from "react";
import { BookmarkPlus, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { CodeHighlight } from "@/components/code-highlight";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { errMsg, formatCellOutput, type NotebookCell } from "@/lib/notebooks";
import { createReference, type ReferenceContentMode, type ReferenceItem } from "@/lib/references";

interface ReferenceSaveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  cell: NotebookCell | null;
  cellIndex: number;
  notebookId: number;
  onSaved?: (item: ReferenceItem) => void;
}

const LANGUAGE_LABEL: Record<string, string> = {
  python: "Python",
  sql: "SQL",
  markdown: "Markdown",
  media: "媒体",
};

/** 从 notebook 单元格一键存入历史参考内容。 */
export function ReferenceSaveDialog({
  open,
  onOpenChange,
  cell,
  cellIndex,
  notebookId,
  onSaved,
}: ReferenceSaveDialogProps) {
  const [title, setTitle] = React.useState("");
  const [category, setCategory] = React.useState("");
  const [contentMode, setContentMode] = React.useState<ReferenceContentMode>("source_output");
  const [isDefault, setIsDefault] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  const sourceText = cell?.source ?? "";
  const outputText = React.useMemo(() => (cell ? formatCellOutput(cell) : ""), [cell]);

  React.useEffect(() => {
    if (!open || !cell) return;
    const firstLine = sourceText.trim().split("\n")[0]?.trim() || "";
    setTitle(firstLine.slice(0, 80) || `单元 ${cellIndex} · ${LANGUAGE_LABEL[cell.language] ?? cell.language}`);
    setCategory("");
    setContentMode("source_output");
    setIsDefault(false);
  }, [open, cell, cellIndex, sourceText]);

  async function save() {
    if (!cell) return;
    setSaving(true);
    try {
      const item = await createReference({
        title: title.trim() || `单元 ${cellIndex}`,
        category: category.trim(),
        language: cell.language,
        contentMode,
        sourceText,
        outputText,
        sourceNotebookId: notebookId,
        sourceCellId: cell.id,
        isDefault,
      });
      toast.success(`已存入参考内容「${item.title}」${isDefault ? "，并设为默认参考" : ""}`);
      onSaved?.(item);
      onOpenChange(false);
    } catch (error) {
      toast.error(`存入失败：${errMsg(error)}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BookmarkPlus className="h-4 w-4 text-emerald-600" /> 存入模型参考内容
          </DialogTitle>
          <DialogDescription>
            将「单元 {cellIndex}」的内容保存为快照，后续可在任意笔记的 AI 对话中手动勾选或自动召回作为参考。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="reference-title">标题</Label>
              <Input
                id="reference-title"
                value={title}
                maxLength={120}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="例如：逾期率计算口径"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reference-category">分类（可选）</Label>
              <Input
                id="reference-category"
                value={category}
                maxLength={60}
                onChange={(event) => setCategory(event.target.value)}
                placeholder="例如：催收指标 / 常用 SQL"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Label className="shrink-0">保存内容</Label>
              <Select
                value={contentMode}
                onValueChange={(value) => setContentMode(value as ReferenceContentMode)}
              >
                <SelectTrigger className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="source_output">源码 + 输出</SelectItem>
                  <SelectItem value="source">仅源码</SelectItem>
                  <SelectItem value="output">仅输出</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Switch id="reference-default" checked={isDefault} onCheckedChange={setIsDefault} />
              <Label htmlFor="reference-default" className="cursor-pointer">
                设为默认参考（每次自动注入）
              </Label>
            </div>
          </div>

          <div className="space-y-2">
            <Label>内容预览</Label>
            <div className="max-h-56 space-y-2 overflow-y-auto rounded-md border bg-slate-50 p-3 text-xs">
              {contentMode !== "output" && (
                <div>
                  <div className="mb-1 text-[11px] font-medium text-slate-500">源码</div>
                  <CodeHighlight
                    code={sourceText.trim() || "（空）"}
                    language={cell?.language}
                    className="whitespace-pre-wrap break-all"
                  />
                </div>
              )}
              {contentMode !== "source" && (
                <div>
                  <div className="mb-1 text-[11px] font-medium text-slate-500">输出</div>
                  <pre className="whitespace-pre-wrap break-all font-mono text-slate-600">
                    {outputText || "（无输出）"}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            取消
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            存入参考
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
