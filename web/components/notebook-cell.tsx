"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  BookmarkPlus,
  Check,
  ChevronDown,
  CircleCheck,
  CircleX,
  Copy,
  Eraser,
  Eye,
  GripVertical,
  Highlighter,
  Hourglass,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Search,
  Sparkles,
  Square,
  Tag,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import * as PopoverPrimitive from "@radix-ui/react-popover";
import { DataSourceIcon } from "@/components/data-source-icon";
import { LanguageIcon } from "@/components/language-icon";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  errMsg,
  getHighlightLines,
  type CellComment,
  type CellLanguage,
  type NotebookCell,
  type SqlResult,
} from "@/lib/notebooks";
import { submitAiFeedback } from "@/lib/ai-session";
import type { DataSourceOption } from "@/lib/data-sources";
import { SqlResultTable } from "@/components/sql-result-table";
import { AnsiStreamOutput } from "@/components/ansi-stream-output";
import { CollapsibleOutput } from "@/components/notebook-output";
import { parseAnsiStream } from "@/lib/ansi-stream";
import { ZensicalMarkdown } from "@/components/zensical-markdown";
import { NotebookMediaCell } from "@/components/notebook-media-cell";

const NotebookCodeEditor = dynamic(() => import("./notebook-code-editor"), {
  ssr: false,
  loading: () => (
    <div className="h-12 px-3 py-2 text-xs text-slate-400">编辑器加载中…</div>
  ),
});

interface CellProps {
  cell: NotebookCell;
  notebookId?: number;
  kernel?: string;
  index: number;
  total: number;
  running: boolean;
  /** 已提交但等待前面的单元执行完毕（同一笔记串行排队）。 */
  queued?: boolean;
  dataSources: DataSourceOption[];
  fontSize: number;
  currentUser: string;
  /** 项目归档或权限不足时锁定编辑：仅可运行与评论。 */
  locked?: boolean;
  /** 只读原因，仅用于 Monaco 的只读提示，不在每个单元重复展示徽标。 */
  readOnlyReason?: string;
  /** 从标题栏「语法」弹窗插入示例后，通知目标 Markdown 单元切到预览。 */
  previewToken?: number;
  /** 文档级 TOC 启用时关闭单元格内 TOC，并使用稳定标题 ID 供跳转命中。 */
  toc?: boolean;
  headingPrefix?: string;
  /** 笔记内已有标签，供单元标签选择器快速复用。 */
  availableTags?: string[];
  /** 从右侧标签面板跳转命中时短暂高亮。 */
  flash?: boolean;
  onChange: (patch: Partial<NotebookCell>) => void;
  onInsert: (index: number, language: CellLanguage) => void;
  onDelete: (index: number) => void;
  onDuplicate: (index: number) => void;
  onReorder: (from: number, to: number) => void;
  onRun: () => void;
  onStop: () => void;
  onAi: (cell: NotebookCell) => void;
  /** 将本单元内容存入模型参考内容库。 */
  onSaveReference: (cell: NotebookCell) => void;
  /** 该单元是否已被底部 AI 输入框引用（图标变紫并带光晕）。 */
  aiReferenced?: boolean;
  /** 单元代码区获得焦点时通知工作区，用于确定 AI 代码写入目标。 */
  onFocus: () => void;
  onAddComment: (content: string) => void;
  onUpdateComment: (commentId: string, content: string) => void;
  onDeleteComment: (commentId: string) => void;
  /** 数据字典可导入库白名单：SQL 单元右键「添加到数据字典」仅对这些库的 `库.表` 出现。 */
  dictionaryDatabases?: string[];
  /** 是否具备 dataDictionary:create 权限（决定是否打开右键菜单）。 */
  dictionaryEnabled?: boolean;
  /** 右键「添加到数据字典」回调，参数为 `库.表`。 */
  onAddToDictionary?: (qualifiedName: string) => void;
  /** 双击标签重命名：跨整个笔记更新该标签（工作区实现）。 */
  onRenameTag?: (oldName: string, newName: string) => void;
}

const DRAG_MIME = "application/x-deepnote-cell";

/** Bootstrap Icons 的 OpenAI 图标（16×16 网格），颜色由按钮/内联样式决定。 */
function OpenAiIcon({
  className,
  fill,
}: {
  className?: string;
  fill?: string;
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill={fill ?? "currentColor"}
      className={className}
      aria-hidden="true"
    >
      <path d="M14.949 6.547a3.94 3.94 0 0 0-.348-3.273 4.11 4.11 0 0 0-4.4-1.934A4.1 4.1 0 0 0 8.423.2 4.15 4.15 0 0 0 6.305.086a4.1 4.1 0 0 0-1.891.948 4.04 4.04 0 0 0-1.158 1.753 4.1 4.1 0 0 0-1.563.679A4 4 0 0 0 .554 4.72a3.99 3.99 0 0 0 .502 4.731 3.94 3.94 0 0 0 .346 3.274 4.11 4.11 0 0 0 4.402 1.933c.382.425.852.764 1.377.995.526.231 1.095.35 1.67.346 1.78.002 3.358-1.132 3.901-2.804a4.1 4.1 0 0 0 1.563-.68 4 4 0 0 0 1.14-1.253 3.99 3.99 0 0 0-.506-4.716m-6.097 8.406a3.05 3.05 0 0 1-1.945-.694l.096-.054 3.23-1.838a.53.53 0 0 0 .265-.455v-4.49l1.366.778q.02.011.025.035v3.722c-.003 1.653-1.361 2.992-3.037 2.996m-6.53-2.75a2.95 2.95 0 0 1-.36-2.01l.095.057L5.29 12.09a.53.53 0 0 0 .527 0l3.949-2.246v1.555a.05.05 0 0 1-.022.041L6.473 13.3c-1.454.826-3.311.335-4.15-1.098m-.85-6.94A3.02 3.02 0 0 1 3.07 3.949v3.785a.51.51 0 0 0 .262.451l3.93 2.237-1.366.779a.05.05 0 0 1-.048 0L2.585 9.342a2.98 2.98 0 0 1-1.113-4.094zm11.216 2.571L8.747 5.576l1.362-.776a.05.05 0 0 1 .048 0l3.265 1.86a3 3 0 0 1 1.173 1.207 2.96 2.96 0 0 1-.27 3.2 3.05 3.05 0 0 1-1.36.997V8.279a.52.52 0 0 0-.276-.445m1.36-2.015-.097-.057-3.226-1.855a.53.53 0 0 0-.53 0L6.249 6.153V4.598a.04.04 0 0 1 .019-.04L9.533 2.7a3.07 3.07 0 0 1 3.257.139c.474.325.843.778 1.066 1.303.223.526.289 1.103.191 1.664zM5.503 8.575 4.139 7.8a.05.05 0 0 1-.026-.037V4.049c0-.57.166-1.127.476-1.607s.752-.864 1.275-1.105a3.08 3.08 0 0 1 3.234.41l-.096.054-3.23 1.838a.53.53 0 0 0-.265.455zm.742-1.577 1.758-1 1.762 1v2l-1.755 1-1.762-1z" />
    </svg>
  );
}

function timeAgo(value: string): string {
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return value;
  const minutes = Math.floor((Date.now() - time) / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return new Date(time).toLocaleDateString("zh-CN");
}

const AVATAR_COLORS = [
  "bg-emerald-500",
  "bg-sky-500",
  "bg-violet-500",
  "bg-amber-500",
  "bg-rose-500",
  "bg-teal-500",
];

function Avatar({ name }: { name: string }) {
  const color =
    AVATAR_COLORS[
      Math.abs(
        [...name].reduce((acc, ch) => acc + ch.charCodeAt(0), 0)
      ) % AVATAR_COLORS.length
    ];
  return (
    <span
      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-medium text-white ${color}`}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function formatDuration(ms?: number): string {
  if (ms == null || Number.isNaN(ms)) return "—";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.round(ms)} ms`;
}

/** 统计单元输出行数（ANSI 流按终端语义解析，异常栈按换行统计）。 */
function countOutputLines(outputs: NotebookCell["outputs"]): number {
  let total = 0;
  for (const output of outputs) {
    if (output.output_type === "error") {
      total +=
        `${output.ename}: ${output.evalue}\n${output.traceback ?? ""}`.split("\n")
          .length;
    } else if (output.text) {
      total += parseAnsiStream(output.text).length;
    }
  }
  return total;
}

function SqlResultView({
  result,
  fontSize,
  sql,
}: {
  result: SqlResult;
  fontSize: number;
  /** 产生结果的 SQL 文本，供结果表按数据字典匹配字段注释。 */
  sql?: string;
}) {
  return (
    <div className="border-t border-slate-100 bg-white px-3 py-2">
      <div
        className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-500"
        style={{ fontSize: Math.max(10, fontSize - 2) }}
      >
        {result.ok ? (
          <>
            <span className="font-medium text-emerald-700">执行成功</span>
            <span>
              展示 {result.row_count} 行
              {result.truncated ? `（最多 ${result.max_rows ?? 10000} 行）` : ""}
              {result.applied_limit ? ` · 已自动 LIMIT ${result.applied_limit}` : ""}
            </span>
            <span>时长 {formatDuration(result.elapsed_ms)}</span>
            <span>运行时间 {result.finished_at}</span>
            <span>
              EXPLAIN{" "}
              {result.explain_ok
                ? "预检通过"
                : result.explain_skipped
                  ? "预检跳过（非 SELECT 语句）"
                  : "未启用"}
            </span>
            {result.retries > 0 && <span className="text-amber-600">重试 {result.retries} 次</span>}
          </>
        ) : (
          <span className="font-medium text-rose-600">执行失败</span>
        )}
      </div>
      {result.error ? (
        <CollapsibleOutput
          collapsedHeight={160}
          lineCount={`[${result.error.stage}] ${result.error.message}`.split("\n").length}
          className="overflow-hidden rounded border border-rose-200 bg-rose-50"
          contentClassName="px-2.5 py-2 text-rose-700"
          fadeClassName="from-rose-50"
          style={{ fontSize }}
        >
          <span className="font-medium">[{result.error.stage}]</span> {result.error.message}
          {result.retries > 0 && ` · 已重试 ${result.retries} 次`}
        </CollapsibleOutput>
      ) : result.columns.length === 0 ? (
        <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-2 text-slate-500" style={{ fontSize }}>
          语句执行成功，无返回数据集
        </div>
      ) : (
        <SqlResultTable result={result} fontSize={fontSize} sql={sql} />
      )}
    </div>
  );
}

function CommentPanel({
  comments,
  currentUser,
  panelRef,
  onAdd,
  onUpdate,
  onDelete,
}: {
  comments: CellComment[];
  currentUser: string;
  panelRef: React.Ref<HTMLDivElement>;
  onAdd: (content: string) => void;
  onUpdate: (commentId: string, content: string) => void;
  onDelete: (commentId: string) => void;
}) {
  const [draft, setDraft] = React.useState("");
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editDraft, setEditDraft] = React.useState("");

  function submit() {
    const content = draft.trim();
    if (!content) return;
    onAdd(content);
    setDraft("");
  }

  return (
    <div
      ref={panelRef}
      className="absolute right-2 top-7 z-40 w-[340px] rounded-lg border border-slate-200 bg-white shadow-lg"
    >
      <div className="max-h-72 space-y-3 overflow-y-auto px-3 py-3">
        {comments.length === 0 && (
          <p className="py-2 text-center text-xs text-slate-400">暂无评论，写下第一条结论吧</p>
        )}
        {comments.map((comment) => (
          <div key={comment.id} className="flex items-start gap-2">
            <Avatar name={comment.author} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-xs">
                <span className="font-semibold text-slate-700">
                  {comment.author}
                  {comment.author === currentUser && (
                    <span className="font-normal text-slate-400">（我）</span>
                  )}
                </span>
                <span className="text-[10px] text-slate-400">{timeAgo(comment.createdAt)}</span>
                <span className="ml-auto flex items-center gap-1">
                  <button
                    type="button"
                    title="编辑评论"
                    className="text-slate-400 hover:text-emerald-600"
                    onClick={() => {
                      setEditingId(comment.id);
                      setEditDraft(comment.content);
                    }}
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    title="删除评论"
                    className="text-slate-400 hover:text-rose-600"
                    onClick={() => onDelete(comment.id)}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </span>
              </div>
              {editingId === comment.id ? (
                <div className="mt-1 flex items-center gap-1">
                  <input
                    autoFocus
                    value={editDraft}
                    onChange={(event) => setEditDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        const content = editDraft.trim();
                        if (content) onUpdate(comment.id, content);
                        setEditingId(null);
                      } else if (event.key === "Escape") {
                        setEditingId(null);
                      }
                    }}
                    className="h-7 w-full rounded border border-emerald-300 px-2 text-xs outline-none"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 shrink-0 px-2 text-xs"
                    onClick={() => {
                      const content = editDraft.trim();
                      if (content) onUpdate(comment.id, content);
                      setEditingId(null);
                    }}
                  >
                    保存
                  </Button>
                </div>
              ) : (
                <p className="mt-0.5 whitespace-pre-wrap break-words text-xs text-slate-700">
                  {comment.content}
                </p>
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="border-t border-slate-100 px-3 py-2">
        <div className="flex items-center gap-2 rounded-lg border border-slate-200 px-2 py-1.5 focus-within:border-emerald-400">
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                submit();
              }
            }}
            placeholder="添加评论"
            className="h-6 flex-1 bg-transparent text-xs outline-none placeholder:text-slate-400"
          />
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6 shrink-0 rounded-full bg-slate-100 text-slate-500 hover:bg-emerald-100 hover:text-emerald-600"
            title="发送评论"
            disabled={!draft.trim()}
            onClick={submit}
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}

/** 点击「+」后可选的单元类型，顺序与文案与底部 AI 命令面板保持一致。 */
const INSERT_BLOCKS: {
  language: CellLanguage;
  title: string;
  desc: string;
  keywords: string;
}[] = [
  {
    language: "python",
    title: "Python 代码",
    desc: "可执行 Python 单元",
    keywords: "python py code 代码",
  },
  {
    language: "markdown",
    title: "Markdown",
    desc: "标题、段落与富文本",
    keywords: "markdown md 文本 段落 标题",
  },
  {
    language: "sql",
    title: "SQL",
    desc: "查询数据库、DataFrame 或 CSV 文件",
    keywords: "sql 查询 数据库 impala hive",
  },
  {
    language: "media",
    title: "媒体",
    desc: "音频 / 视频，支持本地文件或 URL",
    keywords: "media 媒体 音频 视频 audio video 本地 上传 url 链接",
  },
];

function InsertDivider({
  onInsert,
  hidden,
}: {
  onInsert: (language: CellLanguage) => void;
  hidden?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  const searchRef = React.useRef<HTMLInputElement>(null);

  const filtered = React.useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return INSERT_BLOCKS;
    return INSERT_BLOCKS.filter((item) =>
      `${item.title} ${item.desc} ${item.keywords}`
        .toLowerCase()
        .includes(keyword)
    );
  }, [query]);

  function resetAndClose(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) {
      setQuery("");
      setActive(0);
    }
  }

  function choose(language: CellLanguage) {
    onInsert(language);
    resetAndClose(false);
  }

  function handleKeyDown(event: React.KeyboardEvent) {
    if (!filtered.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((current) => (current + 1) % filtered.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) => (current - 1 + filtered.length) % filtered.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const picked = filtered[Math.min(active, filtered.length - 1)];
      if (picked) choose(picked.language);
    }
  }

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={resetAndClose}>
      <div
        className={`group/div relative flex h-5 items-center justify-center ${
          hidden ? "invisible" : ""
        }`}
      >
        <div className="absolute inset-x-1 top-1/2 h-px -translate-y-1/2 bg-transparent transition-colors group-hover/div:bg-emerald-300" />
        <PopoverPrimitive.Trigger asChild>
          <button
            type="button"
            title="在此添加单元"
            aria-label="在此添加单元"
            className={`z-10 h-5 w-5 items-center justify-center rounded-full border border-emerald-300 bg-white text-emerald-600 shadow-sm transition-transform hover:scale-110 ${
              open ? "flex" : "hidden group-hover/div:flex"
            }`}
          >
            <Plus className="h-3 w-3" />
          </button>
        </PopoverPrimitive.Trigger>
      </div>

      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side="bottom"
          align="center"
          sideOffset={6}
          avoidCollisions
          collisionPadding={12}
          className="z-[70] w-[320px] rounded-xl border border-slate-200 bg-white p-2 shadow-xl outline-none"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            searchRef.current?.focus();
          }}
          onKeyDown={handleKeyDown}
        >
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-2 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100">
            <Search className="h-4 w-4 shrink-0 text-slate-400" />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              placeholder="搜索单元类型…"
              aria-label="搜索单元类型"
              className="w-full bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400"
            />
          </div>

          <div className="mt-1.5 max-h-80 overflow-y-auto">
            {filtered.map((item, idx) => (
              <button
                key={item.language}
                type="button"
                onMouseEnter={() => setActive(idx)}
                onClick={() => choose(item.language)}
                className={`flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors ${
                  idx === Math.min(active, filtered.length - 1)
                    ? "bg-slate-100"
                    : "hover:bg-slate-50"
                }`}
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 [&_svg]:size-5">
                  <LanguageIcon language={item.language} />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-slate-800">
                    {item.title}
                  </span>
                  <span className="block truncate text-xs text-slate-500">
                    {item.desc}
                  </span>
                </span>
              </button>
            ))}
            {filtered.length === 0 && (
              <div className="px-3 py-6 text-center text-xs text-slate-400">
                没有匹配的单元类型
              </div>
            )}
          </div>

          <div className="mt-1 border-t border-slate-100 px-2 pt-1.5 text-[10px] text-slate-400">
            ↑↓ 选择 · Enter 插入 · Esc 取消
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export function NotebookCell({
  cell,
  notebookId = 0,
  kernel = "",
  index,
  total,
  running,
  queued = false,
  dataSources,
  fontSize,
  currentUser,
  locked = false,
  readOnlyReason = "项目已归档",
  previewToken = 0,
  toc = true,
  headingPrefix,
  availableTags = [],
  flash = false,
  onChange,
  onInsert,
  onDelete,
  onDuplicate,
  onReorder,
  onRun,
  onStop,
  onAi,
  onSaveReference,
  aiReferenced = false,
  onFocus,
  onAddComment,
  onUpdateComment,
  onDeleteComment,
  dictionaryDatabases = [],
  dictionaryEnabled = false,
  onAddToDictionary,
  onRenameTag,
}: CellProps) {
  const [editing, setEditing] = React.useState(false);
  const [commentsOpen, setCommentsOpen] = React.useState(false);
  const [moreOpen, setMoreOpen] = React.useState(false);
  const [dragOver, setDragOver] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const [markdownMode, setMarkdownMode] = React.useState<"edit" | "preview">(
    cell.source.trim() ? "preview" : "edit"
  );
  const [highlightMode, setHighlightMode] = React.useState(false);
  const [tagOpen, setTagOpen] = React.useState(false);
  const [tagDraft, setTagDraft] = React.useState("");
  const [sqlSettingsOpen, setSqlSettingsOpen] = React.useState(false);
  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const commentBtnRef = React.useRef<HTMLButtonElement | null>(null);
  const tagWrapRef = React.useRef<HTMLDivElement | null>(null);
  const sqlSettingsRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!previewToken) return;
    setMarkdownMode("preview");
  }, [previewToken]);

  React.useEffect(() => {
    if (!commentsOpen) return;
    function onMouseDown(event: MouseEvent) {
      const target = event.target as Node;
      if (panelRef.current?.contains(target)) return;
      if (commentBtnRef.current?.contains(target)) return;
      setCommentsOpen(false);
    }
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [commentsOpen]);

  React.useEffect(() => {
    if (!tagOpen) return;
    function onMouseDown(event: MouseEvent) {
      if (tagWrapRef.current?.contains(event.target as Node)) return;
      setTagOpen(false);
    }
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [tagOpen]);

  React.useEffect(() => {
    if (!sqlSettingsOpen) return;
    function onMouseDown(event: MouseEvent) {
      const target = event.target as HTMLElement;
      if (sqlSettingsRef.current?.contains(target)) return;
      // Select 下拉内容通过 Radix Portal 渲染在弹层之外，不应误关闭设置面板
      if (target.closest("[data-radix-popper-content-wrapper]")) return;
      setSqlSettingsOpen(false);
    }
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [sqlSettingsOpen]);

  // 复制代码反馈：图标短暂切换为对勾，定时器在单元卸载时清理。
  const [codeCopied, setCodeCopied] = React.useState(false);
  const codeCopyTimerRef = React.useRef<number | null>(null);
  React.useEffect(
    () => () => {
      if (codeCopyTimerRef.current) window.clearTimeout(codeCopyTimerRef.current);
    },
    []
  );

  /** 把本单元源码写入剪贴板；只读 / 归档状态下同样可用（仅复制，不改笔记）。 */
  function copyCode() {
    navigator.clipboard
      .writeText(cell.source)
      .then(() => {
        setCodeCopied(true);
        toast.success("已复制代码");
        if (codeCopyTimerRef.current) window.clearTimeout(codeCopyTimerRef.current);
        codeCopyTimerRef.current = window.setTimeout(() => setCodeCopied(false), 1500);
      })
      .catch(() => toast.error("复制失败"));
  }

  // AI 回合采纳反馈：对本轮注入的参考直接在单元格内标记（回流优化召回排序）。
  // 反馈按 用户 + 会话轮次 记录在服务端，不写入共享的单元 JSON。
  const aiRound = cell.aiRound ?? null;
  const [aiFeedback, setAiFeedback] = React.useState<"adopted" | "rejected" | null>(null);
  const [aiFeedbackBusy, setAiFeedbackBusy] = React.useState(false);
  /** 「查看思考与决策过程」弹窗。 */
  const [aiProcessOpen, setAiProcessOpen] = React.useState(false);

  async function handleAiFeedback(value: "adopted" | "rejected") {
    if (!aiRound || !notebookId || aiFeedback || aiFeedbackBusy) return;
    setAiFeedbackBusy(true);
    try {
      await submitAiFeedback({
        notebookId,
        clientId: aiRound.clientId,
        feedback: value,
      });
      setAiFeedback(value);
      toast.success(
        value === "adopted"
          ? "已记录「采纳」，后续召回将优先推荐这类参考"
          : "已记录「无效」，连续未采纳的参考将提示复核"
      );
    } catch (error) {
      toast.error(`反馈提交失败：${errMsg(error)}`);
    } finally {
      setAiFeedbackBusy(false);
    }
  }

  const cellTags = cell.tags ?? [];

  // 双击重命名标签：行内输入 + doneRef 防止 Enter 后 blur 重复提交。
  const [renamingTag, setRenamingTag] = React.useState<{ old: string; draft: string } | null>(null);
  const renameDoneRef = React.useRef(false);

  function startRenameTag(tag: string) {
    renameDoneRef.current = false;
    setRenamingTag({ old: tag, draft: tag });
  }

  function cancelRenameTag() {
    renameDoneRef.current = true;
    setRenamingTag(null);
  }

  function commitRenameTag() {
    if (renameDoneRef.current || !renamingTag) return;
    renameDoneRef.current = true;
    const oldName = renamingTag.old;
    // 与 addTag 一致的清洗规则：去首尾空格与行首 #，截断 24 字。
    const next = renamingTag.draft.trim().replace(/^#+/, "").slice(0, 24);
    setRenamingTag(null);
    if (!next || next === oldName) return;
    onRenameTag?.(oldName, next);
  }

  function addTag(raw: string) {
    const clean = raw.trim().replace(/^#+/, "").slice(0, 24);
    if (!clean || cellTags.includes(clean) || locked) return;
    onChange({ tags: [...cellTags, clean] });
  }

  function removeTag(tag: string) {
    if (locked) return;
    onChange({ tags: cellTags.filter((item) => item !== tag) });
  }

  function handleDragStart(event: React.DragEvent) {
    event.dataTransfer.setData(DRAG_MIME, String(index));
    event.dataTransfer.effectAllowed = "move";
    setDragging(true);
  }

  function handleDragOver(event: React.DragEvent) {
    if (!event.dataTransfer.types.includes(DRAG_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDragOver(true);
  }

  function handleDrop(event: React.DragEvent) {
    if (!event.dataTransfer.types.includes(DRAG_MIME)) return;
    event.preventDefault();
    setDragOver(false);
    const from = Number(event.dataTransfer.getData(DRAG_MIME));
    if (Number.isNaN(from) || from === index) return;
    onReorder(from, index);
  }

  const highlightLines = getHighlightLines(cell);

  /** 点击行号：切换该行高亮（与 Zensical 代码块 hl_lines 同款效果）。 */
  function handleLineNumberClick(line: number) {
    if (locked) return;
    const next = highlightLines.includes(line)
      ? highlightLines.filter((item) => item !== line)
      : [...highlightLines, line].sort((a, b) => a - b);
    onChange({ highlightLines: next });
  }

  // 最近一次运行状态：有执行计数即已运行过，再按语言判断成功 / 失败。
  // 重新运行（含排队中）时立即隐藏旧状态，待本次执行结束后再展示。Markdown 单元不执行。
  const hasRun =
    cell.language !== "markdown" &&
    cell.language !== "media" &&
    cell.executionCount != null &&
    !running &&
    !queued;
  const runOk =
    hasRun &&
    (cell.language === "sql"
      ? cell.sqlResult?.ok === true
      : !cell.outputs.some((output) => output.output_type === "error"));

  const toolbarVisible =
    "opacity-0 group-hover:opacity-100 focus-within:opacity-100" +
    (running || queued || dragging || commentsOpen || moreOpen || tagOpen
      ? " !opacity-100"
      : "");
  /** 已被 AI 输入框引用的单元：快捷工具条常驻显示，不依赖悬浮或聚焦。 */
  const quickToolbarVisible = aiReferenced
    ? `${toolbarVisible} !opacity-100`
    : toolbarVisible;

  return (
    <div
      onKeyDownCapture={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          if (cell.language === "markdown") setMarkdownMode("preview");
          else if (cell.language !== "media") onRun();
        }
      }}
    >
      {index === 0 && (
        <InsertDivider onInsert={(language) => onInsert(0, language)} hidden={locked} />
      )}

      <div
        data-cell-id={cell.id}
        className={`group relative rounded-lg transition-shadow ${
          dragOver ? "ring-2 ring-emerald-300" : ""
        }`}
        onDragOver={handleDragOver}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
      >
        {/* 外侧拖动把手：悬停显示，支持上下拖动排序 */}
        {!locked && (
          <div
            draggable
            onDragStart={handleDragStart}
            onDragEnd={() => setDragging(false)}
            title="拖动调整单元顺序"
            className={`absolute -left-7 top-2 z-20 hidden h-7 w-6 cursor-grab items-center justify-center rounded text-slate-300 hover:text-slate-500 active:cursor-grabbing md:flex ${toolbarVisible}`}
          >
            <GripVertical className="h-4 w-4" />
          </div>
        )}

        {/* 评论按钮：已有评论时常驻显示（蓝点标记），点击展开评论详情 */}
        <div
          className={`absolute -top-3.5 right-3 z-40 ${
            cell.comments.length > 0 ? "" : toolbarVisible
          }`}
        >
          <button
            ref={commentBtnRef}
            type="button"
            title={cell.comments.length > 0 ? `查看 ${cell.comments.length} 条评论` : "评论"}
            className="relative flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 shadow-sm transition-colors hover:bg-slate-50"
            onClick={() => setCommentsOpen((value) => !value)}
          >
            <span className="relative inline-flex">
              <MessageSquare className="h-3.5 w-3.5" />
              {cell.comments.length > 0 && (
                <span className="absolute right-0 top-0 h-1.5 w-1.5 rounded-full bg-blue-500 ring-1 ring-white" />
              )}
            </span>
          </button>
        </div>

        {/* 悬浮工具条：运行 / AI 助手 / 复制代码 / 存入参考 / 上移 / 下移 / 删除 / 更多 */}
        <div
          className={`absolute -top-3.5 right-[3.75rem] z-30 flex h-8 items-center gap-0.5 rounded-lg border border-slate-200 bg-white px-1 shadow-md [&_button_svg]:size-3.5 ${quickToolbarVisible}`}
        >
          {cell.language !== "media" && (
            <Button
              variant="ghost"
              size="icon"
              className={
                running
                  ? "h-7 w-7 text-rose-600 hover:bg-rose-50"
                  : "h-7 w-7 text-emerald-600 hover:bg-emerald-50"
              }
              title={
                running
                  ? "停止运行"
                  : queued
                    ? "排队等待中"
                    : cell.language === "markdown"
                      ? "运行并渲染预览 (⌘/Ctrl+Enter)"
                      : "运行单元 (⌘/Ctrl+Enter)"
              }
              disabled={queued}
              onClick={
                running
                  ? onStop
                  : cell.language === "markdown"
                    ? () => setMarkdownMode("preview")
                    : onRun
              }
            >
              {running ? (
                <Square className="h-3.5 w-3.5" fill="currentColor" />
              ) : queued ? (
                <Hourglass className="h-3.5 w-3.5 text-amber-500" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className={`h-7 w-7 transition-all ${
              aiReferenced
                ? "ai-cell-ref-glow rounded-full bg-violet-100 text-violet-600 ring-1 ring-violet-300 hover:bg-violet-200/80"
                : "text-emerald-600 hover:bg-emerald-50"
            }`}
            title={
              aiReferenced
                ? "已引用到 AI 输入框（再次点击取消引用）"
                : "AI 助手（引用本单元输入与输出）"
            }
            onClick={(event) => {
              // 取消引用时主动失焦，避免按钮残留焦点使工具条无法立即隐藏。
              if (aiReferenced) event.currentTarget.blur();
              onAi(cell);
            }}
          >
            <OpenAiIcon
              className="h-3.5 w-3.5"
              fill={aiReferenced ? "#7c3aed" : undefined}
            />
          </Button>
          {cell.language !== "media" && (
            <Button
              variant="ghost"
              size="icon"
              className={`h-7 w-7 ${
                codeCopied
                  ? "bg-emerald-50 text-emerald-600 hover:bg-emerald-50 hover:text-emerald-600"
                  : "text-slate-500 hover:bg-slate-100"
              }`}
              title={codeCopied ? "已复制代码" : "复制代码"}
              aria-label="复制代码"
              onClick={copyCode}
            >
              {codeCopied ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-slate-500 hover:bg-emerald-50 hover:text-emerald-600"
            title="存入参考内容（供 AI 后续参考）"
            onClick={() => onSaveReference(cell)}
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
          </Button>
          {!locked && (
            <>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-slate-500 hover:bg-slate-100"
                title="上移单元"
                disabled={index === 0}
                onClick={() => onReorder(index, index - 1)}
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-slate-500 hover:bg-slate-100"
                title="下移单元"
                disabled={index === total - 1}
                onClick={() => onReorder(index, index + 1)}
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </Button>
            </>
          )}
          {!locked && (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
              title="删除单元"
              onClick={() => onDelete(index)}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
          {!locked && (
            <DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-slate-500 hover:bg-slate-100"
                  title="更多"
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="text-xs">
                <DropdownMenuItem onClick={() => onDuplicate(index)}>
                  <Copy className="h-3.5 w-3.5" /> 复制单元
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    onChange({
                      outputs: [],
                      sqlResult: null,
                      executionCount: null,
                    })
                  }
                >
                  <Eraser className="h-3.5 w-3.5" /> 清空输出
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {/* 单元主体 */}
        <div
          className={`rounded-lg border border-slate-200 bg-white shadow-sm transition-colors focus-within:border-emerald-300${
            flash ? " ring-2 ring-emerald-400 ring-offset-2" : ""
          }`}
        >
          <div className="flex items-center gap-2 px-3 py-1.5">
            {cell.language === "sql" ? (
              <div ref={sqlSettingsRef} className="relative shrink-0">
                <button
                  type="button"
                  disabled={locked}
                  className={`relative flex h-7 w-7 items-center justify-center rounded transition-colors hover:bg-slate-100 disabled:cursor-not-allowed ${
                    sqlSettingsOpen ? "bg-slate-100" : ""
                  }`}
                  title="SQL 单元设置：数据源与行数限制"
                  aria-label="SQL 单元设置"
                  onClick={() => setSqlSettingsOpen((value) => !value)}
                >
                  <LanguageIcon language="sql" />
                  {(!!cell.dataSourceId || cell.unlimitedRows) && (
                    <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-emerald-500 ring-1 ring-white" />
                  )}
                </button>
                {sqlSettingsOpen && !locked && (
                  <div
                    className="absolute left-0 top-8 z-50 w-64 rounded-lg border border-slate-200 bg-white p-3 shadow-lg"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <div className="mb-1.5 text-xs font-medium text-slate-700">数据源</div>
                    <Select
                      value={cell.dataSourceId ? String(cell.dataSourceId) : "0"}
                      onValueChange={(value) => onChange({ dataSourceId: Number(value) })}
                    >
                      <SelectTrigger className="h-8 w-full border-slate-200 text-xs">
                        <SelectValue placeholder="选择数据源" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0">默认数据源</SelectItem>
                        {dataSources.map((source) => (
                          <SelectItem key={source.id} value={String(source.id)}>
                            <span className="flex items-center gap-1.5">
                              <DataSourceIcon type={source.type} className="size-3.5" />
                              <span>{source.name}</span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-700">解除行数限制</div>
                        <div className="text-[10px] leading-4 text-slate-400">
                          关闭时未写 LIMIT 会自动追加 LIMIT 500
                        </div>
                      </div>
                      <Switch
                        checked={cell.unlimitedRows === true}
                        aria-label="解除行数限制"
                        onCheckedChange={(checked) =>
                          onChange({ unlimitedRows: checked })
                        }
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <LanguageIcon language={cell.language} />
            )}
            <Select
              value={cell.language}
              disabled={locked}
              onValueChange={(value) => {
                const language = value as CellLanguage;
                onChange({ language });
                if (language === "markdown") {
                  setMarkdownMode(cell.source.trim() ? "preview" : "edit");
                }
              }}
            >
              <SelectTrigger className="h-7 w-[118px] shrink-0 border-slate-200 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="python">Python</SelectItem>
                <SelectItem value="sql">SQL</SelectItem>
                <SelectItem value="markdown">Markdown</SelectItem>
                <SelectItem value="media">媒体</SelectItem>
              </SelectContent>
            </Select>
            {cell.aiGenerated && (
              /* AI 徽标即「查看思考与决策过程」入口：展示该轮检索与决策步骤 */
              <button
                type="button"
                title="AI 生成的单元 — 点击查看思考与决策过程"
                onClick={(event) => {
                  event.stopPropagation();
                  setAiProcessOpen(true);
                }}
                className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-0.5 rounded-full border border-violet-200 bg-violet-50 px-1.5 text-[10px] font-medium text-violet-700 transition-colors hover:border-violet-300 hover:bg-violet-100"
              >
                <Sparkles className="size-2.5" /> AI
                <ChevronDown className="size-2.5" />
              </button>
            )}
            <div ref={tagWrapRef} className="relative shrink-0">
              <Button
                variant="ghost"
                size="icon"
                className={`h-7 w-7 ${
                  cellTags.length > 0
                    ? "text-emerald-600 hover:bg-emerald-50"
                    : "text-slate-500 hover:bg-slate-100"
                }`}
                title={cellTags.length > 0 ? `单元标签：${cellTags.join("、")}` : "添加单元标签"}
                aria-label="单元标签"
                disabled={locked}
                onClick={() => setTagOpen((value) => !value)}
              >
                <Tag className="size-3.5" />
                {cellTags.length > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-emerald-600 px-0.5 text-[9px] font-semibold text-white">
                    {cellTags.length}
                  </span>
                )}
              </Button>
              {tagOpen && !locked && (
                <div
                  className="absolute left-0 top-8 z-50 w-60 rounded-lg border border-slate-200 bg-white p-2 shadow-lg"
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className="flex items-center gap-1">
                    <input
                      autoFocus
                      value={tagDraft}
                      onChange={(event) => setTagDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          addTag(tagDraft);
                          setTagDraft("");
                        } else if (event.key === "Escape") {
                          setTagOpen(false);
                        }
                      }}
                      placeholder="输入标签后回车"
                      aria-label="输入标签"
                      className="h-7 min-w-0 flex-1 rounded border border-slate-200 px-2 text-xs outline-none focus:border-emerald-400"
                    />
                    <button
                      type="button"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                      title="添加标签"
                      onClick={() => {
                        addTag(tagDraft);
                        setTagDraft("");
                      }}
                    >
                      <Plus className="size-3.5" />
                    </button>
                  </div>
                  {cellTags.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {cellTags.map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700"
                        >
                          #{tag}
                          <button
                            type="button"
                            title={`移除 ${tag}`}
                            onClick={() => removeTag(tag)}
                          >
                            <X className="size-2.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  {availableTags.filter(
                    (name) =>
                      !cellTags.includes(name) &&
                      name.toLowerCase().includes(tagDraft.trim().toLowerCase())
                  ).length > 0 && (
                    <div className="mt-2 border-t border-slate-100 pt-1.5">
                      <div className="mb-1 text-[10px] text-slate-400">已有标签</div>
                      <div className="flex flex-wrap gap-1">
                        {availableTags
                          .filter(
                            (name) =>
                              !cellTags.includes(name) &&
                              name.toLowerCase().includes(tagDraft.trim().toLowerCase())
                          )
                          .slice(0, 12)
                          .map((name) => (
                            <button
                              key={name}
                              type="button"
                              className="rounded-full border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 hover:border-emerald-300 hover:text-emerald-700"
                              onClick={() => addTag(name)}
                            >
                              + #{name}
                            </button>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
            {/* 行高亮按钮与左侧「单元标签」紧凑排列：头部 gap-2 叠加 -ml-1.5 后实际间距 2px */}
            {(cell.language === "python" || cell.language === "sql") && (
              <Button
                variant="ghost"
                size="icon"
                className={`h-7 w-7 shrink-0 -ml-1.5 ${
                  highlightMode
                    ? "bg-amber-50 text-amber-700 hover:bg-amber-100"
                    : "text-slate-500 hover:bg-slate-100"
                }`}
                aria-label="切换行高亮编辑模式"
                onClick={() => setHighlightMode((value) => !value)}
              >
                <Highlighter className="size-3.5" />
              </Button>
            )}
            {cell.language === "markdown" && (
              <div className="flex shrink-0 items-center gap-1">
                <div className="flex h-7 items-center rounded-md border border-slate-200 bg-slate-50 p-0.5">
                  <button
                    type="button"
                    disabled={locked}
                    className={`flex h-6 items-center gap-1 whitespace-nowrap rounded px-2 text-[11px] transition-colors ${
                      markdownMode === "edit"
                        ? "bg-white font-medium text-emerald-700 shadow-sm"
                        : "text-slate-500 hover:text-slate-700"
                    }`}
                    onClick={() => setMarkdownMode("edit")}
                  >
                    <Pencil className="size-3" /> 编辑
                  </button>
                  <button
                    type="button"
                    className={`flex h-6 items-center gap-1 whitespace-nowrap rounded px-2 text-[11px] transition-colors ${
                      markdownMode === "preview"
                        ? "bg-white font-medium text-emerald-700 shadow-sm"
                        : "text-slate-500 hover:text-slate-700"
                    }`}
                    onClick={() => setMarkdownMode("preview")}
                  >
                    <Eye className="size-3" /> 预览
                  </button>
                </div>
              </div>
            )}
          </div>

          {(cellTags.length > 0 || (!locked && tagOpen)) && (
            <div className="flex flex-wrap items-center gap-1 border-t border-slate-100 bg-slate-50/60 px-3 py-1.5">
              {cellTags.map((tag) =>
                renamingTag?.old === tag ? (
                  /* 双击重命名：行内输入框，Enter / 失焦提交，Esc 取消 */
                  <input
                    key={`rename-${tag}`}
                    autoFocus
                    value={renamingTag.draft}
                    maxLength={24}
                    onChange={(event) =>
                      setRenamingTag({ old: tag, draft: event.target.value })
                    }
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        commitRenameTag();
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        cancelRenameTag();
                      }
                    }}
                    onBlur={commitRenameTag}
                    onClick={(event) => event.stopPropagation()}
                    onDoubleClick={(event) => event.stopPropagation()}
                    className="h-6 w-28 rounded-full border border-emerald-400 bg-white px-2 text-[11px] text-emerald-700 outline-none"
                  />
                ) : (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700"
                    title={locked ? `#${tag}` : `#${tag}（双击重命名）`}
                    onDoubleClick={
                      locked
                        ? undefined
                        : (event) => {
                            event.stopPropagation();
                            startRenameTag(tag);
                          }
                    }
                  >
                    #{tag}
                    {!locked && (
                      <button
                        type="button"
                        title={`移除标签 ${tag}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          removeTag(tag);
                        }}
                        onDoubleClick={(event) => event.stopPropagation()}
                      >
                        <X className="size-2.5" />
                      </button>
                    )}
                  </span>
                )
              )}
              {!locked && (
                <button
                  type="button"
                  className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-slate-300 px-2 py-0.5 text-[11px] text-slate-500 hover:border-emerald-400 hover:text-emerald-700"
                  onClick={() => setTagOpen(true)}
                >
                  <Plus className="size-2.5" /> 标签
                </button>
              )}
            </div>
          )}

          {cell.language === "markdown" && markdownMode === "preview" ? (
            <div
              className="border-t border-slate-100 px-4 py-3"
              style={{ "--zm-font-size": `${fontSize}px` } as React.CSSProperties}
              onDoubleClick={() => {
                if (!locked) setMarkdownMode("edit");
              }}
              title={locked ? undefined : "双击切换到编辑模式"}
            >
              <ZensicalMarkdown
                source={cell.source}
                toc={toc}
                headingPrefix={headingPrefix}
                onSourceChange={
                  locked ? undefined : (next) => onChange({ source: next })
                }
              />
            </div>
          ) : cell.language === "media" ? (
            <NotebookMediaCell
              cell={cell}
              notebookId={notebookId}
              locked={locked}
              onChange={onChange}
            />
          ) : (
            <div
              className={`cursor-text border-t border-slate-100 px-1 pt-1 ${
                hasRun ? "pb-3" : "pb-1"
              }`}
              onClick={() => {
                if (!locked) setEditing(true);
              }}
            >
              <NotebookCodeEditor
                value={cell.source}
                language={cell.language}
                editable={editing && !locked}
                fontSize={fontSize}
                notebookId={notebookId}
                kernel={kernel}
                highlightMode={
                  (cell.language === "python" || cell.language === "sql") &&
                  highlightMode
                }
                highlightLines={highlightLines}
                onLineNumberClick={handleLineNumberClick}
                readOnlyMessage={`${readOnlyReason}，无法编辑`}
                onChange={(value) => onChange({ source: value })}
                onFocus={() => {
                  if (!locked) setEditing(true);
                  onFocus();
                }}
                // 仅 SQL 单元提供「添加到数据字典」右键项
                dictionaryDatabases={cell.language === "sql" ? dictionaryDatabases : []}
                dictionaryEnabled={cell.language === "sql" && dictionaryEnabled}
                onAddToDictionary={onAddToDictionary}
              />
            </div>
          )}

          {/* 运行状态：绿勾（失败为红叉）居中骑在分割线上；代码区底部留白保证不遮挡最后一行 */}
          {hasRun && (
            <div className="relative h-0 border-t border-slate-100">
              <span
                className="absolute -top-[7px] left-3 z-10 flex h-3.5 w-3.5 items-center justify-center bg-white"
                title={runOk ? "运行成功" : "运行失败"}
              >
                {runOk ? (
                  <CircleCheck className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <CircleX className="h-3.5 w-3.5 text-rose-600" />
                )}
              </span>
            </div>
          )}

          {cell.language === "python" && cell.outputs.length > 0 && (
            <CollapsibleOutput
              key={cell.startedAt ?? ""}
              className="bg-slate-50/70"
              contentClassName="px-3 py-2 font-mono"
              lineCount={countOutputLines(cell.outputs)}
              style={{
                fontSize,
                fontFamily: "'SF Mono', Menlo, Monaco, Consolas, 'Courier New', monospace",
              }}
            >
              {cell.startedAt && (
                <div
                  className="mb-1 flex flex-wrap gap-x-3 gap-y-0.5 font-sans text-slate-500"
                  style={{ fontSize: Math.max(10, fontSize - 2) }}
                >
                  <span>运行时间 {cell.startedAt}</span>
                  {cell.durationMs != null && (
                    <span>时长 {formatDuration(cell.durationMs)}</span>
                  )}
                </div>
              )}
              {cell.outputs.map((output, i) =>
                output.output_type === "error" ? (
                  <pre key={i} className="whitespace-pre-wrap text-rose-600">
                    {output.ename}: {output.evalue}
                    {output.traceback ? `\n${output.traceback}` : ""}
                  </pre>
                ) : (
                  <AnsiStreamOutput
                    key={i}
                    text={output.text ?? ""}
                    className={
                      output.name === "stderr" ? "text-amber-700" : "text-slate-700"
                    }
                  />
                )
              )}
            </CollapsibleOutput>
          )}
          {cell.language === "sql" && cell.sqlResult && (
            <SqlResultView
              result={cell.sqlResult}
              fontSize={fontSize}
              sql={cell.source}
            />
          )}

          {/* AI 回合参考反馈条：替代原 AI 输入框内的反馈条，就地采纳 / 标记无效 */}
          {aiRound && aiRound.references.length > 0 && (
            <div className="mx-3 mb-2 flex flex-wrap items-center gap-1.5 rounded-md border border-violet-100 bg-violet-50/70 px-2.5 py-1 text-[11px] text-violet-700">
              <Bookmark className="h-3 w-3 shrink-0 text-violet-500" />
              <span className="shrink-0">本轮参考 {aiRound.references.length} 条</span>
              <span
                className="min-w-0 max-w-[280px] truncate text-violet-500"
                title={aiRound.references
                  .map((ref) => `#${ref.id} ${ref.title}`.trim())
                  .join("、")}
              >
                {aiRound.references
                  .slice(0, 3)
                  .map((ref) => `#${ref.id} ${ref.title}`.trim())
                  .join("、")}
              </span>
              {aiFeedback ? (
                <span className="ml-auto shrink-0 rounded bg-white px-1.5 py-0.5 text-emerald-700">
                  已反馈：{aiFeedback === "adopted" ? "采纳" : "无效"}
                </span>
              ) : (
                <div className="ml-auto flex items-center gap-1">
                  <button
                    type="button"
                    title="标记本轮参考有效，后续优先召回"
                    disabled={aiFeedbackBusy}
                    onClick={() => void handleAiFeedback("adopted")}
                    className="flex items-center gap-1 rounded px-1.5 py-0.5 text-violet-700 transition-colors hover:bg-white"
                  >
                    {aiFeedbackBusy ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <ThumbsUp className="h-3 w-3" />
                    )}
                    采纳
                  </button>
                  <button
                    type="button"
                    title="标记本轮参考无效，连续未采纳将提示复核"
                    disabled={aiFeedbackBusy}
                    onClick={() => void handleAiFeedback("rejected")}
                    className="flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-500 transition-colors hover:bg-white hover:text-rose-600"
                  >
                    <ThumbsDown className="h-3 w-3" /> 无效
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {commentsOpen && (
          <CommentPanel
            comments={cell.comments}
            currentUser={currentUser}
            panelRef={panelRef}
            onAdd={onAddComment}
            onUpdate={onUpdateComment}
            onDelete={onDeleteComment}
          />
        )}
      </div>

      <InsertDivider
        onInsert={(language) => onInsert(index + 1, language)}
        hidden={locked}
      />

      {/* 「查看思考与决策过程」弹窗：Agentic 检索步骤 + 注入参考清单 */}
      <Dialog open={aiProcessOpen} onOpenChange={setAiProcessOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-violet-500" /> AI 思考与决策过程
            </DialogTitle>
            <DialogDescription>
              本单元由 AI 生成。以下为该轮对话的参考检索与决策过程。
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-80 space-y-3 overflow-y-auto pr-1 text-xs">
            {(aiRound?.steps ?? []).length === 0 &&
              (aiRound?.references ?? []).length === 0 && (
                <p className="text-slate-400">本轮对话未使用历史参考，模型直接生成。</p>
              )}
            {(aiRound?.steps ?? []).map((step) => {
              const tool =
                step.tool === "search_data_dictionary"
                  ? "search_data_dictionary"
                  : "search_references";
              return (
              <div
                key={step.step}
                className="rounded-md border border-violet-100 bg-violet-50/50 p-2.5"
              >
                <div className="mb-1 flex items-center gap-1.5 font-medium text-violet-700">
                  <span className="flex h-4 w-4 items-center justify-center rounded-full bg-violet-500 text-[10px] text-white">
                    {step.step}
                  </span>
                  第 {step.step} 步 ·{" "}
                  {tool === "search_data_dictionary"
                    ? "数据字典检索"
                    : "参考内容检索"}
                </div>
                {step.thought && (
                  <p className="text-slate-600">
                    <span className="font-medium text-slate-500">Thought：</span>
                    {step.thought}
                  </p>
                )}
                <p className="break-all text-slate-600">
                  <span className="font-medium text-slate-500">Action：</span>
                  <span className="font-mono">
                    {tool}(query="{step.query}")
                  </span>
                </p>
                <p className="text-slate-600">
                  <span className="font-medium text-slate-500">Observation：</span>
                  {tool === "search_data_dictionary"
                    ? step.found.length > 0
                      ? `匹配到 ${step.found.length} 张数据字典表（含字段结构）`
                      : "数据字典中未找到相关表"
                    : step.found.length > 0
                      ? `命中 ${step.found.length} 条参考`
                      : "未找到相关参考"}
                </p>
                {step.found.length > 0 && (
                  <ul className="mt-1 space-y-0.5 pl-3 text-slate-500">
                    {step.found.map((title, index) => (
                      <li key={index} className="list-disc">
                        「{title}」
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              );
            })}
            {(aiRound?.references ?? []).length > 0 && (
              <div className="rounded-md border bg-slate-50 p-2.5">
                <p className="mb-1 font-medium text-slate-600">本轮最终注入的参考</p>
                <ul className="space-y-0.5 text-slate-600">
                  {aiRound!.references.map((ref) => (
                    <li key={ref.id}>
                      #{ref.id} {ref.title}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setAiProcessOpen(false)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
