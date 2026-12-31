"use client";

import * as React from "react";
import {
  Bookmark,
  ExternalLink,
  Eye,
  FileText,
  Loader2,
  Lock,
  Search,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { CodeHighlight } from "@/components/code-highlight";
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
import { Switch } from "@/components/ui/switch";
import { useConfirm } from "@/components/confirm-dialog";
import { errMsg, requestNotebookPermission } from "@/lib/notebooks";
import {
  deleteReference,
  getReferenceMeta,
  getReferenceSource,
  listReferences,
  toggleReferenceDefault,
  updateReference,
  type ReferenceContentMode,
  type ReferenceItem,
  type ReferenceMeta,
  type ReferenceSource,
} from "@/lib/references";

const MODE_LABEL: Record<ReferenceContentMode, string> = {
  source_output: "源码+输出",
  source: "仅源码",
  output: "仅输出",
};

function formatTime(value: string): string {
  return (value || "").replace("T", " ").slice(0, 16);
}

/** 历史参考内容管理：检索、分类筛选、编辑、默认注入与删除。 */
export function ReferenceManager() {
  const { confirm, confirmDialog } = useConfirm();
  const [items, setItems] = React.useState<ReferenceItem[]>([]);
  const [meta, setMeta] = React.useState<ReferenceMeta | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [debounced, setDebounced] = React.useState("");
  const [category, setCategory] = React.useState("all");
  const [language, setLanguage] = React.useState("all");
  const [onlyReview, setOnlyReview] = React.useState(false);
  const [editing, setEditing] = React.useState<ReferenceItem | null>(null);
  const [editTitle, setEditTitle] = React.useState("");
  const [editCategory, setEditCategory] = React.useState("");
  const [editMode, setEditMode] = React.useState<ReferenceContentMode>("source_output");
  const [saving, setSaving] = React.useState(false);
  const [sourceMap, setSourceMap] = React.useState<Record<number, ReferenceSource>>({});
  const [sourceBusyId, setSourceBusyId] = React.useState<number | null>(null);
  const [requestTarget, setRequestTarget] = React.useState<ReferenceItem | null>(null);
  const [requestMessage, setRequestMessage] = React.useState("");
  const [requesting, setRequesting] = React.useState(false);

  React.useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [list, info] = await Promise.all([
        listReferences({
          q: debounced,
          category: category === "all" || category === "未分类" ? "" : category,
          language: language === "all" ? "" : language,
        }),
        getReferenceMeta(),
      ]);
      setItems(category === "未分类" ? list.items.filter((item) => !item.category) : list.items);
      setMeta(info);
    } catch (error) {
      toast.error(`加载参考内容失败：${errMsg(error)}`);
    } finally {
      setLoading(false);
    }
  }, [debounced, category, language]);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function ensureSource(item: ReferenceItem): Promise<ReferenceSource | undefined> {
    if (!item.sourceNotebookId) return undefined;
    if (sourceMap[item.id]) return sourceMap[item.id];
    const info = await getReferenceSource(item.id);
    setSourceMap((prev) => ({ ...prev, [item.id]: info }));
    return info;
  }

  function openEdit(item: ReferenceItem) {
    setEditing(item);
    setEditTitle(item.title);
    setEditCategory(item.category);
    setEditMode(item.contentMode);
    void ensureSource(item).catch(() => {});
  }

  async function saveEdit() {
    if (!editing) return;
    setSaving(true);
    try {
      await updateReference(editing.id, {
        title: editTitle.trim(),
        category: editCategory.trim(),
        contentMode: editMode,
      });
      toast.success("参考内容已更新");
      setEditing(null);
      await load();
    } catch (error) {
      toast.error(`保存失败：${errMsg(error)}`);
    } finally {
      setSaving(false);
    }
  }

  async function toggleDefault(item: ReferenceItem) {
    try {
      await toggleReferenceDefault(item.id);
      await load();
    } catch (error) {
      toast.error(`更新失败：${errMsg(error)}`);
    }
  }

  async function remove(item: ReferenceItem) {
    const ok = await confirm({
      title: "删除参考内容",
      description: `确定删除「${item.title}」吗？删除后将不再注入模型上下文。`,
      confirmText: "删除",
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteReference(item.id);
      toast.success("已删除");
      await load();
    } catch (error) {
      toast.error(`删除失败：${errMsg(error)}`);
    }
  }

  async function openSource(item: ReferenceItem) {
    if (!item.sourceNotebookId) {
      toast.info("该参考内容未关联原笔记");
      return;
    }
    setSourceBusyId(item.id);
    try {
      const info = await ensureSource(item);
      if (!info) return;
      if (info.status === "accessible" && info.notebookId) {
        const query = new URLSearchParams({ notebook: String(info.notebookId) });
        if (item.sourceCellId) query.set("cell", item.sourceCellId);
        window.location.assign(`/workspace/analysis/?${query.toString()}`);
        return;
      }
      if (info.status === "no_permission") {
        setRequestTarget(item);
        setRequestMessage(`希望查看参考「${item.title}」对应的原笔记内容`);
        return;
      }
      toast.info(info.status === "deleted" ? "原笔记已被删除" : "原笔记不存在，无法跳转");
    } catch (error) {
      toast.error(`获取原笔记状态失败：${errMsg(error)}`);
    } finally {
      setSourceBusyId(null);
    }
  }

  async function submitPermissionRequest() {
    if (!requestTarget?.sourceNotebookId) return;
    setRequesting(true);
    try {
      await requestNotebookPermission(
        requestTarget.sourceNotebookId,
        "read",
        requestMessage.trim()
      );
      setSourceMap((prev) => ({
        ...prev,
        [requestTarget.id]: {
          status: "no_permission",
          notebookId: requestTarget.sourceNotebookId,
          notebookName: prev[requestTarget.id]?.notebookName ?? "",
          ownerName: prev[requestTarget.id]?.ownerName ?? "",
          permission: "",
          pendingRequest: true,
        },
      }));
      toast.success("已向笔记所有者发送查看权限申请，通过后即可跳转查看");
      setRequestTarget(null);
    } catch (error) {
      toast.error(`申请失败：${errMsg(error)}`);
    } finally {
      setRequesting(false);
    }
  }

  function renderSourceButton(item: ReferenceItem, compact = false) {
    if (!item.sourceNotebookId) return null;
    const info = sourceMap[item.id];
    const busy = sourceBusyId === item.id;
    const needsRequest = info?.status === "no_permission";
    const pending = needsRequest && info.pendingRequest;
    return (
      <Button
        variant="ghost"
        size="sm"
        className={compact ? "h-5 gap-1 px-1.5 text-[11px] text-slate-500" : "h-7 gap-1 text-xs"}
        disabled={busy || pending}
        title={
          pending
            ? "已申请查看权限，等待所有者审批"
            : needsRequest
              ? "无查看权限，点击申请查看权限"
              : "跳转到原笔记对应单元"
        }
        onClick={() => void openSource(item)}
      >
        {busy ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : pending ? (
          <Lock className="h-3 w-3 text-amber-500" />
        ) : needsRequest ? (
          <Lock className="h-3 w-3 text-amber-600" />
        ) : (
          <ExternalLink className="h-3 w-3" />
        )}
        {pending
          ? "已申请查看"
          : needsRequest
            ? "申请查看权限"
            : info?.notebookName
              ? `原笔记：${info.notebookName}`
              : "原笔记"}
      </Button>
    );
  }

  const visibleItems = onlyReview ? items.filter((item) => item.needsReview) : items;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">参考内容</h1>
        <p className="text-sm text-muted-foreground">
          集中管理从 notebook 单元存入的参考片段，供 AI 助手在对话中勾选或自动召回。
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm text-slate-500">
          <Bookmark className="h-4 w-4 text-emerald-600" />
          共 {meta?.total ?? items.length} 条参考内容，来自 notebook 单元格的快照。
        </div>
        <div className="flex items-center gap-2">
          {(meta?.feedbackSummary?.totalFeedback ?? 0) > 0 && (
            <Badge variant="outline" className="text-xs text-slate-500">
              采纳反馈 {meta?.feedbackSummary?.totalFeedback} 次
            </Badge>
          )}
          <Badge
            variant="outline"
            className={`gap-1 text-xs ${
              meta?.embeddingAvailable
                ? ""
                : "cursor-help border-amber-200 bg-amber-50 text-amber-800"
            }`}
            title={
              meta?.embeddingAvailable
                ? undefined
                : meta?.embeddingUnavailableReason ||
                  "本地向量运行时不可用，当前使用关键词召回"
            }
          >
            <Sparkles className="h-3 w-3 text-violet-500" />
            {meta?.embeddingAvailable
              ? "本地向量召回已启用"
              : `向量未启用${meta?.embeddingUnavailableReason ? `：${meta.embeddingUnavailableReason}` : "（关键词召回）"}`}
          </Badge>
        </div>
      </div>

      {(meta?.feedbackSummary?.needsReviewCount ?? 0) > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <span>
            有 {meta?.feedbackSummary?.needsReviewCount} 条参考内容近期复用未被采纳，建议复核口径或更新代码。
          </span>
          <Button
            variant="outline"
            size="sm"
            className="h-6 border-amber-300 bg-white px-2 text-[11px] text-amber-800"
            onClick={() => setOnlyReview((value) => !value)}
          >
            {onlyReview ? "显示全部" : "只看待复核"}
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索标题 / 源码 / 输出"
            className="h-8 pl-8 text-xs"
          />
        </div>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger className="h-8 w-40 text-xs">
            <SelectValue placeholder="全部分类" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部分类</SelectItem>
            {(meta?.categories ?? []).map((item) => (
              <SelectItem key={item.name} value={item.name === "未分类" ? "未分类" : item.name}>
                {item.name}（{item.count}）
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={language} onValueChange={setLanguage}>
          <SelectTrigger className="h-8 w-32 text-xs">
            <SelectValue placeholder="全部语言" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部语言</SelectItem>
            <SelectItem value="python">Python</SelectItem>
            <SelectItem value="sql">SQL</SelectItem>
            <SelectItem value="markdown">Markdown</SelectItem>
            <SelectItem value="media">媒体</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="overflow-x-auto rounded-lg border bg-white">
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead className="whitespace-nowrap">参考内容</TableHead>
              <TableHead className="w-16 whitespace-nowrap">语言</TableHead>
              <TableHead className="w-24 whitespace-nowrap">范围</TableHead>
              <TableHead className="w-16 whitespace-nowrap">默认</TableHead>
              <TableHead className="w-24 whitespace-nowrap xl:table-cell hidden">向量</TableHead>
              <TableHead className="w-36 whitespace-nowrap xl:table-cell hidden">更新时间</TableHead>
              <TableHead className="w-20 whitespace-nowrap text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={7} className="py-10 text-center text-xs text-slate-400">
                  <Loader2 className="mx-auto mb-2 h-4 w-4 animate-spin" /> 加载中…
                </TableCell>
              </TableRow>
            ) : visibleItems.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-12 text-center text-xs text-slate-400">
                  {onlyReview
                    ? "暂无待复核的参考内容。"
                    : "暂无参考内容，可在数据分析 notebook 的单元工具条点击「存入参考」。"}
                </TableCell>
              </TableRow>
            ) : (
              visibleItems.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <div className="font-medium text-slate-800">{item.title}</div>
                    {item.summary && (
                      <div className="mt-0.5 line-clamp-1 max-w-xl text-[11px] text-slate-400">
                        {item.summary}
                      </div>
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      {item.category && (
                        <Badge variant="secondary" className="text-[10px]">
                          {item.category}
                        </Badge>
                      )}
                      {item.adoptedCount + item.rejectedCount > 0 && (
                        <Badge
                          variant="outline"
                          className="text-[10px] text-slate-500"
                          title={`采纳 ${item.adoptedCount} 次 / 无效 ${item.rejectedCount} 次`}
                        >
                          采纳率 {Math.round(item.adoptionRate * 100)}%
                        </Badge>
                      )}
                      {item.needsReview && (
                        <Badge
                          variant="outline"
                          className="border-amber-300 bg-amber-50 text-[10px] text-amber-700"
                          title="连续多次复用未被采纳，建议复核"
                        >
                          待复核
                        </Badge>
                      )}
                      {renderSourceButton(item, true)}
                      <span className="text-[10px] text-slate-400 xl:hidden">
                        {item.embeddingReady ? "已索引" : "未索引"} · {formatTime(item.updatedAt)}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-slate-600">
                    {item.language === "sql" ? "SQL" : item.language === "python" ? "Python" : item.language}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-slate-600">{MODE_LABEL[item.contentMode]}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Switch checked={item.isDefault} onCheckedChange={() => void toggleDefault(item)} />
                  </TableCell>
                  <TableCell className="whitespace-nowrap xl:table-cell hidden">
                    <Badge variant={item.embeddingReady ? "outline" : "secondary"} className="text-[10px]">
                      {item.embeddingReady ? "已索引" : "未索引"}
                    </Badge>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-slate-500 xl:table-cell hidden">
                    {formatTime(item.updatedAt)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    <Button variant="ghost" size="icon" className="h-7 w-7" title="查看 / 编辑" onClick={() => openEdit(item)}>
                      <Eye className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7 text-rose-500 hover:text-rose-600" title="删除" onClick={() => void remove(item)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>参考内容详情</DialogTitle>
            <DialogDescription>
              {editing
                ? `ID ${editing.id} · 更新于 ${formatTime(editing.updatedAt)}${
                    editing.adoptedCount + editing.rejectedCount > 0
                      ? ` · 采纳 ${editing.adoptedCount} 次 / 无效 ${editing.rejectedCount} 次${editing.needsReview ? "（待复核）" : ""}`
                      : ""
                  }`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            {editing?.sourceNotebookId ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <div className="flex items-center gap-1.5 text-slate-600">
                  <FileText className="h-3.5 w-3.5 text-slate-400" />
                  <span>
                    来源笔记：
                    {sourceMap[editing.id]?.notebookName || `ID ${editing.sourceNotebookId}`}
                    {sourceMap[editing.id]?.ownerName
                      ? ` · 所有者 ${sourceMap[editing.id].ownerName}`
                      : ""}
                    {sourceMap[editing.id]?.status === "no_permission"
                      ? sourceMap[editing.id].pendingRequest
                        ? " · 已申请查看权限，等待审批"
                        : " · 无查看权限"
                      : ""}
                  </span>
                </div>
                {renderSourceButton(editing)}
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="ref-edit-title">标题</Label>
                <Input id="ref-edit-title" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ref-edit-category">分类</Label>
                <Input id="ref-edit-category" value={editCategory} onChange={(e) => setEditCategory(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>保存范围</Label>
              <Select value={editMode} onValueChange={(v) => setEditMode(v as ReferenceContentMode)}>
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
            <div className="max-h-64 space-y-2 overflow-y-auto rounded-md border bg-slate-50 p-3 text-xs">
              {editing?.sourceText && (
                <div>
                  <div className="mb-1 text-[11px] font-medium text-slate-500">源码</div>
                  <CodeHighlight
                    code={editing.sourceText}
                    language={editing.language}
                    className="whitespace-pre-wrap break-all"
                  />
                </div>
              )}
              {editing?.outputText && (
                <div>
                  <div className="mb-1 text-[11px] font-medium text-slate-500">输出</div>
                  <pre className="whitespace-pre-wrap break-all font-mono text-slate-600">{editing.outputText}</pre>
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>关闭</Button>
            <Button onClick={() => void saveEdit()} disabled={saving}>保存修改</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={requestTarget !== null} onOpenChange={(open) => !open && setRequestTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-amber-600" /> 申请查看原笔记权限
            </DialogTitle>
            <DialogDescription>
              {requestTarget
                ? `你没有「${sourceMap[requestTarget.id]?.notebookName || `笔记 ID ${requestTarget.sourceNotebookId}`}」的查看权限，提交申请后由${sourceMap[requestTarget.id]?.ownerName ? `所有者 ${sourceMap[requestTarget.id].ownerName}` : "笔记所有者"}审批，通过后即可跳转查看。`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 py-2">
            <Label htmlFor="ref-request-message">申请说明</Label>
            <Input
              id="ref-request-message"
              value={requestMessage}
              maxLength={500}
              onChange={(event) => setRequestMessage(event.target.value)}
              placeholder="说明需要查看原笔记的原因"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRequestTarget(null)} disabled={requesting}>
              取消
            </Button>
            <Button onClick={() => void submitPermissionRequest()} disabled={requesting}>
              {requesting && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              <Send className="mr-1.5 h-3.5 w-3.5" />
              发送申请
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {confirmDialog}
    </div>
  );
}
