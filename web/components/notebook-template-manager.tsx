"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft,
  BookOpen,
  Clock,
  Eye,
  FileText,
  Folder,
  GitFork,
  Layers,
  Loader2,
  Play,
  Search,
  Trash2,
  Upload,
  User,
  Users,
} from "lucide-react";

import { CodeHighlight } from "@/components/code-highlight";
import { useConfirm } from "@/components/confirm-dialog";
import { LanguageIcon } from "@/components/language-icon";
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
import { useSession } from "@/lib/auth";
import { errMsg, getSharedNotebooks, getTree } from "@/lib/notebooks";
import {
  deleteNotebookTemplate,
  getNotebookTemplate,
  getNotebookTemplateMeta,
  listNotebookTemplates,
  uploadNotebookTemplate,
  useNotebookTemplate,
  type NotebookTemplate,
  type NotebookTemplateMeta,
} from "@/lib/notebook-templates";

function formatTime(value: string): string {
  if (!value) return "";
  const date = new Date(value.length === 19 ? `${value.replace("T", " ")}Z` : value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 16);
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function LANGUAGE_LABEL(language: string): string {
  if (language === "sql") return "SQL";
  if (language === "python") return "Python";
  if (language === "markdown") return "Markdown";
  if (language === "media") return "媒体";
  return language;
}

interface SourceOption {
  id: number;
  name: string;
  shared: boolean;
  ownerName?: string;
}

export interface UploadTemplateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUploaded?: () => void;
  defaultNotebookId?: number;
}

/** 从现有笔记上传模板快照；可由模板市场或数据分析顶栏唤起。 */
export function UploadTemplateDialog({
  open,
  onOpenChange,
  onUploaded,
  defaultNotebookId,
}: UploadTemplateDialogProps) {
  const { can } = useSession();
  const [sources, setSources] = React.useState<SourceOption[]>([]);
  const [sourceQuery, setSourceQuery] = React.useState("");
  const [sourceId, setSourceId] = React.useState<number | null>(null);
  const [title, setTitle] = React.useState("");
  const [category, setCategory] = React.useState("通用");
  const [description, setDescription] = React.useState("");
  const [tagsText, setTagsText] = React.useState("");
  const [loadingSources, setLoadingSources] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoadingSources(true);
    Promise.all([getTree(), getSharedNotebooks()])
      .then(([tree, shared]) => {
        if (cancelled) return;
        const options: SourceOption[] = [
          ...tree.notebooks.map((item) => ({
            id: item.id,
            name: item.name,
            shared: false,
          })),
          ...shared.map((item) => ({
            id: item.id,
            name: item.name,
            shared: true,
            ownerName: item.ownerName,
          })),
        ];
        setSources(options);
        const initial =
          defaultNotebookId && options.some((item) => item.id === defaultNotebookId)
            ? defaultNotebookId
            : options[0]?.id ?? null;
        setSourceId(initial);
        setTitle(
          initial ? options.find((item) => item.id === initial)?.name ?? "" : ""
        );
      })
      .catch((error) => toast.error(`加载笔记列表失败：${errMsg(error)}`))
      .finally(() => {
        if (!cancelled) setLoadingSources(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, defaultNotebookId]);

  const filteredSources = React.useMemo(() => {
    const query = sourceQuery.trim().toLowerCase();
    if (!query) return sources;
    return sources.filter((item) => item.name.toLowerCase().includes(query));
  }, [sources, sourceQuery]);

  function selectSource(option: SourceOption) {
    setSourceId(option.id);
    setTitle(option.name);
  }

  async function handleSubmit() {
    if (!sourceId) {
      toast.error("请选择要上传的源笔记");
      return;
    }
    setSubmitting(true);
    try {
      const tags = tagsText
        .split(/[,，\s]+/)
        .map((item) => item.trim())
        .filter(Boolean);
      await uploadNotebookTemplate({
        sourceNotebookId: sourceId,
        title: title.trim(),
        category: category.trim() || "通用",
        description: description.trim(),
        tags,
      });
      toast.success("模板已上传，工作区成员现在可以直接使用");
      onUploaded?.();
      onOpenChange(false);
      setDescription("");
      setTagsText("");
      setSourceQuery("");
    } catch (error) {
      toast.error(`上传失败：${errMsg(error)}`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>上传笔记为模板</DialogTitle>
          <DialogDescription>
            将现有笔记的代码结构保存为共享模板快照，不含运行结果与评论；后续修改原笔记不会影响已上传的模板。
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          {!can("action:notebookTemplates:create") ? (
            <p className="text-sm text-rose-600">当前账号没有上传模板的权限。</p>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label className="text-xs">选择源笔记</Label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <Input
                    value={sourceQuery}
                    onChange={(event) => setSourceQuery(event.target.value)}
                    placeholder="搜索笔记名称..."
                    className="h-8 pl-8 text-xs"
                  />
                </div>
                <div className="max-h-40 overflow-y-auto rounded-md border border-slate-200">
                  {loadingSources ? (
                    <div className="flex items-center justify-center gap-1 py-6 text-xs text-slate-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> 加载中…
                    </div>
                  ) : filteredSources.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-400">
                      暂无可选笔记
                    </div>
                  ) : (
                    filteredSources.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => selectSource(option)}
                        className={`flex w-full items-center gap-2 border-b border-slate-100 px-2.5 py-1.5 text-left text-xs last:border-b-0 hover:bg-slate-50 ${
                          sourceId === option.id ? "bg-emerald-50 text-emerald-800" : "text-slate-700"
                        }`}
                      >
                        <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span className="min-w-0 flex-1 truncate">{option.name}</span>
                        {option.shared && (
                          <span className="shrink-0 text-[10px] text-slate-400">
                            共享 · {option.ownerName}
                          </span>
                        )}
                      </button>
                    ))
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="template-title" className="text-xs">模板名称</Label>
                  <Input
                    id="template-title"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="模板名称"
                    className="h-8 text-xs"
                    maxLength={120}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="template-category" className="text-xs">分类</Label>
                  <Input
                    id="template-category"
                    value={category}
                    onChange={(event) => setCategory(event.target.value)}
                    placeholder="如：数据分析"
                    className="h-8 text-xs"
                    maxLength={60}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="template-desc" className="text-xs">模板说明</Label>
                <textarea
                  id="template-desc"
                  value={description}
                  rows={3}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="描述适用场景与包含的分析步骤"
                  className="min-h-[68px] w-full rounded-md border border-input bg-background px-3 py-2 text-xs outline-none placeholder:text-muted-foreground focus:ring-1 focus:ring-ring"
                  maxLength={500}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="template-tags" className="text-xs">标签（逗号分隔）</Label>
                <Input
                  id="template-tags"
                  value={tagsText}
                  onChange={(event) => setTagsText(event.target.value)}
                  placeholder="如：Python, 清洗, 月度报表"
                  className="h-8 text-xs"
                />
              </div>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            size="sm"
            disabled={submitting || !sourceId || !can("action:notebookTemplates:create")}
            onClick={() => void handleSubmit()}
          >
            {submitting && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            上传模板
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function NotebookTemplateManager() {
  const router = useRouter();
  const { confirm, confirmDialog } = useConfirm();
  const { can } = useSession();

  const [items, setItems] = React.useState<NotebookTemplate[]>([]);
  const [meta, setMeta] = React.useState<NotebookTemplateMeta | null>(null);
  const [dirs, setDirs] = React.useState<{ id: number; name: string; archived: boolean }[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [category, setCategory] = React.useState("all");
  const [mine, setMine] = React.useState(false);
  const [uploadOpen, setUploadOpen] = React.useState(false);
  const [preview, setPreview] = React.useState<NotebookTemplate | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [useTarget, setUseTarget] = React.useState<NotebookTemplate | null>(null);
  const [useName, setUseName] = React.useState("");
  const [useDirId, setUseDirId] = React.useState("0");
  const [using, setUsing] = React.useState(false);

  /** 返回进入模板市场之前的页面；直接打开无历史时兜底回数据分析。 */
  function handleBack() {
    if (typeof window !== "undefined" && (document.referrer || window.history.length > 1)) {
      window.history.back();
      return;
    }
    router.push("/workspace/analysis/");
  }

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [list, stats, tree] = await Promise.all([
        listNotebookTemplates({ q: search, category, mine }),
        getNotebookTemplateMeta({ q: search, category, mine }),
        getTree(),
      ]);
      setItems(list.items);
      setMeta(stats);
      setDirs(tree.dirs.filter((dir) => !dir.archived));
    } catch (error) {
      toast.error(`加载模板市场失败：${errMsg(error)}`);
    } finally {
      setLoading(false);
    }
  }, [search, category, mine]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => void load(), 200);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function openPreview(template: NotebookTemplate) {
    setPreview(template);
    setPreviewLoading(true);
    try {
      const detail = await getNotebookTemplate(template.id);
      setPreview(detail);
    } catch (error) {
      toast.error(`加载模板详情失败：${errMsg(error)}`);
    } finally {
      setPreviewLoading(false);
    }
  }

  function openUse(template: NotebookTemplate) {
    setUseTarget(template);
    setUseName(template.title);
    setUseDirId("0");
  }

  async function handleUse() {
    if (!useTarget) return;
    setUsing(true);
    try {
      const created = await useNotebookTemplate(useTarget.id, {
        name: useName.trim() || useTarget.title,
        dirId: Number(useDirId) || 0,
      });
      toast.success(`已根据模板创建笔记「${created.name}」`);
      setUseTarget(null);
      router.push(`/workspace/analysis/?notebook=${created.id}`);
    } catch (error) {
      toast.error(`创建笔记失败：${errMsg(error)}`);
    } finally {
      setUsing(false);
    }
  }

  async function handleDelete(template: NotebookTemplate) {
    const ok = await confirm({
      title: "删除模板",
      description: `确定删除「${template.title}」吗？已根据该模板创建的笔记不受影响。`,
      confirmText: "删除模板",
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteNotebookTemplate(template.id);
      toast.success("模板已删除");
      if (preview?.id === template.id) setPreview(null);
      await load();
    } catch (error) {
      toast.error(`删除失败：${errMsg(error)}`);
    }
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <Button
          variant="outline"
          size="sm"
          className="h-7 text-xs"
          title="返回进入模板市场之前的页面"
          onClick={handleBack}
        >
          <ArrowLeft className="mr-1 h-3 w-3" />
          返回
        </Button>
        {can("action:notebookTemplates:create") && (
          <Button size="sm" className="h-7 text-xs" onClick={() => setUploadOpen(true)}>
            <Upload className="mr-1 h-3 w-3" />
            上传笔记
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-56">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索模板名称 / 说明 / 标签"
            className="h-7 pl-7 text-xs"
          />
        </div>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger className="h-7 w-36 text-xs">
            <SelectValue placeholder="全部分类" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部分类</SelectItem>
            {(meta?.categories ?? []).map((item) => (
              <SelectItem key={item.name} value={item.name}>
                {item.name}（{item.count}）
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <label className="flex cursor-pointer items-center gap-1 text-[11px] text-slate-600">
          <input
            type="checkbox"
            className="h-3.5 w-3.5"
            checked={mine}
            onChange={(event) => setMine(event.target.checked)}
          />
          只看我上传的
        </label>
        <div className="ml-auto flex items-center gap-2.5 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1">
            <BookOpen className="h-3 w-3 text-emerald-600" />
            共 {meta?.total ?? items.length} 个模板
          </span>
          <span className="inline-flex items-center gap-1">
            <Users className="h-3 w-3 text-slate-400" />
            我上传 {meta?.myCount ?? 0} 个
          </span>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" /> 加载中…
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-md border bg-white py-10 text-center text-xs text-slate-400">
          暂无符合条件的模板，可在数据分析工作台上传现有笔记。
        </div>
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {items.map((item) => (
            <div
              key={item.id}
              className="group flex flex-col overflow-hidden rounded-lg border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all duration-150 hover:border-emerald-200 hover:shadow-[0_6px_16px_-6px_rgba(16,185,129,0.18)] motion-safe:hover:-translate-y-0.5"
            >
              <div className="h-0.5 w-full bg-gradient-to-r from-emerald-500/85 via-emerald-400/45 to-transparent opacity-0 transition-opacity duration-150 group-hover:opacity-100" />
              <div className="flex flex-1 flex-col p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex max-w-[72%] items-center gap-1.5 truncate rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium leading-4 text-emerald-700">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                    <span className="truncate">{item.category}</span>
                  </span>
                  <span
                    className="inline-flex shrink-0 items-center gap-0.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium leading-4 text-slate-500 tabular-nums"
                    title="被使用次数"
                  >
                    <GitFork className="h-2.5 w-2.5" /> {item.usageCount}
                  </span>
                </div>
                <div
                  className="mt-2 truncate text-[13px] font-semibold leading-5 text-slate-900"
                  title={item.title}
                >
                  {item.title}
                </div>
                <p
                  className="mt-0.5 line-clamp-1 text-[11px] leading-4 text-slate-500"
                  title={item.description || "暂无说明"}
                >
                  {item.description || "暂无说明"}
                </p>
                {item.tags.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1">
                    {item.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded bg-slate-100/80 px-1.5 py-0.5 text-[10px] leading-4 text-slate-600"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
                <div className="mt-2 flex items-center gap-2.5 text-[10px] leading-4 text-slate-500">
                  <span className="inline-flex min-w-0 items-center gap-1">
                    <User className="h-3 w-3 shrink-0 text-slate-400" />
                    <span className="truncate">{item.creatorName || "未知用户"}</span>
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
                    <Layers className="h-3 w-3 text-slate-400" />
                    {item.cellCount} 个单元
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
                    <Clock className="h-3 w-3 text-slate-400" />
                    {formatTime(item.updatedAt)}
                  </span>
                </div>
              </div>
              {/* 底部操作栏 px-3 与正文 p-3 对齐，使「删除」右边缘与右上「引用次数」徽标对齐；主按钮 flex-1 撑满，不留空白 */}
              <div className="flex items-center gap-1.5 border-t border-slate-100 bg-slate-50/60 px-3 py-1.5">
                <Button
                  size="sm"
                  className="h-6 flex-1 rounded bg-emerald-700 text-[11px] font-medium shadow-sm hover:bg-emerald-800 [&_svg]:size-3"
                  disabled={!can("action:notebookTemplates:view")}
                  onClick={() => openUse(item)}
                >
                  <Play className="mr-1 fill-current" /> 使用模板
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 rounded border border-slate-200 bg-white text-slate-500 hover:border-emerald-200 hover:text-emerald-700 [&_svg]:size-3"
                  title="预览模板内容"
                  onClick={() => void openPreview(item)}
                >
                  <Eye />
                </Button>
                {item.canManage && can("action:notebookTemplates:delete") && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 rounded border border-slate-200 bg-white text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 [&_svg]:size-3"
                    title="删除模板"
                    onClick={() => void handleDelete(item)}
                  >
                    <Trash2 />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <UploadTemplateDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        onUploaded={() => void load()}
      />

      <Dialog open={preview !== null} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{preview?.title ?? "模板详情"}</DialogTitle>
            <DialogDescription>
              {preview
                ? `${preview.category} · ${preview.creatorName} · ${preview.cellCount} 个单元 · 已使用 ${preview.usageCount} 次${
                    preview.sourceNotebookName ? ` · 来源笔记：${preview.sourceNotebookName}` : ""
                  }`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {preview?.description && (
            <p className="rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
              {preview.description}
            </p>
          )}
          {previewLoading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" /> 加载单元…
            </div>
          ) : (
            <div className="space-y-3 py-1">
              {(preview?.cells ?? []).map((cell, index) => (
                <div key={cell.id} className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                    <span className="text-slate-400">#{index + 1}</span>
                    <LanguageIcon language={cell.language} />
                    <span>{LANGUAGE_LABEL(cell.language)}</span>
                  </div>
                  <CodeHighlight
                    code={cell.source || "（空单元）"}
                    language={cell.language}
                    className="max-h-56"
                  />
                </div>
              ))}
              {!preview?.cells?.length && (
                <div className="py-8 text-center text-xs text-slate-400">该模板没有可预览的单元</div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPreview(null)}>
              关闭
            </Button>
            {preview && (
              <Button size="sm" onClick={() => {
                const target = preview;
                setPreview(null);
                openUse(target);
              }}>
                <Play className="mr-1.5 h-3.5 w-3.5 fill-current" /> 使用此模板创建笔记
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={useTarget !== null} onOpenChange={(open) => !open && setUseTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>根据模板创建笔记</DialogTitle>
            <DialogDescription>
              将复制「{useTarget?.title}」的 {useTarget?.cellCount ?? 0} 个单元到你的工作区，创建后可自由编辑与运行。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="use-name" className="text-xs">新笔记名称</Label>
              <Input
                id="use-name"
                value={useName}
                onChange={(event) => setUseName(event.target.value)}
                className="h-8 text-xs"
                maxLength={120}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">保存到项目</Label>
              <Select value={useDirId} onValueChange={setUseDirId}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="根目录" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">根目录</SelectItem>
                  {dirs.map((dir) => (
                    <SelectItem key={dir.id} value={String(dir.id)}>
                      <span className="inline-flex items-center gap-1.5">
                        <Folder className="h-3.5 w-3.5 text-slate-400" />
                        {dir.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setUseTarget(null)}>
              取消
            </Button>
            <Button size="sm" disabled={using} onClick={() => void handleUse()}>
              {using && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              创建并打开
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {confirmDialog}
    </div>
  );
}
