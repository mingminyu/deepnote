"use client";

import * as React from "react";
import {
  ArrowUp,
  Bookmark,
  Bot,
  CalendarDays,
  Check,
  ChevronDown,
  Download,
  Globe,
  Loader2,
  Minimize2,
  Paperclip,
  Plus,
  Search,
  ShieldCheck,
  Square,
  Target,
  X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  fetchModelProviders,
  getConfiguredModels,
  getConfiguredModelsFrom,
  MODEL_PROVIDERS_STORAGE_KEY,
  type ConfiguredModel,
} from "@/lib/model-providers";
import {
  chatWithAI,
  streamChatWithAI,
  type AiChatMessage,
  type AiStreamEvent,
} from "@/lib/ai";
import { errMsg, type CellLanguage, type CellReference } from "@/lib/notebooks";
import { listReferences, type ReferenceItem } from "@/lib/references";
import {
  getAiSession,
  getReferenceFeedback,
  saveAiSession,
  type AiSessionMessage,
  type AiSessionPayload,
} from "@/lib/ai-session";

/** 当前选中模型在 localStorage 中的键（跨笔记/刷新保留）。 */
const SELECTED_MODEL_KEY = "deepnote.analysis.selectedModel";

/** AI 助手对项目/工作区的操作权限范围（占位）。 */
const AI_SCOPES = [
  { id: "workspace-edit", label: "工作区内修改" },
  { id: "workspace-read", label: "工作区内只读" },
  { id: "current-only", label: "仅当前笔记" },
] as const;

interface CommandDef {
  /** 斜杠命令名（不含 /）。 */
  key: string;
  icon: LucideIcon;
  /** 「+」菜单里的短标签。 */
  label: string;
  /** 命令说明（斜杠面板展示）。 */
  desc: string;
}

/**
 * 斜杠命令与「+」菜单共用定义。
 * 输入 / 唤起命令窗口：/file /goal /plan /compact /permission /model /export。
 */
const SLASH_COMMANDS: CommandDef[] = [
  { key: "file", icon: Paperclip, label: "文件", desc: "附加文件，内容随消息发送" },
  { key: "goal", icon: Target, label: "目标", desc: "设置长期任务目标，作为上下文" },
  { key: "plan", icon: CalendarDays, label: "计划", desc: "进入/退出计划模式（先给计划再写码）" },
  { key: "compact", icon: Minimize2, label: "压缩", desc: "把以上对话压缩为摘要" },
  { key: "permission", icon: ShieldCheck, label: "权限", desc: "切换 AI 的项目权限范围" },
  { key: "model", icon: Bot, label: "模型", desc: "选择本会话使用的模型" },
  { key: "export", icon: Download, label: "下载日志", desc: "导出当前会话为 Markdown" },
];

/** 「+」菜单分组（与斜杠命令一一对应）。 */
const PLUS_ADD_KEYS = ["file", "goal", "plan"] as const;
const PLUS_COMMAND_KEYS = ["compact", "permission", "model", "export"] as const;
const COMMAND_BY_KEY = new Map(SLASH_COMMANDS.map((item) => [item.key, item]));

interface Bubble {
  id: string;
  role: "user" | "assistant";
  content: string;
  code?: string;
  /** 代码块的语言标签（python/sql），用于判断写入目标是否匹配。 */
  codeLanguage?: string;
  applied?: boolean;
  /** 回复已自动创建 SQL 单元（SQL 任务直接落 SQL 单元执行）。 */
  autoSql?: boolean;
  /** 是否已按默认数据源自动执行该 SQL 单元。 */
  autoSqlExecuted?: boolean;
  /** 用户消息附带的截图（data URL）。 */
  images?: string[];
  /** 用户消息附带的文本文件。 */
  files?: { name: string; size: number }[];
  /** 用户消息引用的单元（输入与输出已写入正文）。 */
  cells?: { name: string }[];
  /** 气泡种类：compact 表示压缩摘要。 */
  kind?: "compact";
  /** 会话持久化用的稳定消息 ID。 */
  clientId?: string;
  /** 生成该回复的模型标识与展示名（会话追溯）。 */
  modelId?: string;
  modelLabel?: string;
  /** 本轮实际注入 system prompt 的参考内容 ID。 */
  usedReferences?: number[];
  /** 本轮 AI 生成单元的执行结果：success / error。 */
  executionStatus?: string;
  /** 本轮参考内容的采纳反馈：采纳 / 无效。 */
  feedback?: "" | "adopted" | "rejected";
}

/** 输入行中的附件（粘贴截图、/file 选择的文件或单元 AI 图标引用的单元）。 */
interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: "image" | "text" | "cell";
  /** 图片的 data URL。 */
  dataUrl?: string;
  /** 文本文件内容（截断后）。 */
  text?: string;
  /** 引用单元的唯一 id，重复点击同一单元时替换旧芯片。 */
  cellId?: string;
  /** 引用单元语言，用于代码块语言标注。 */
  cellLanguage?: CellLanguage;
  /** 引用单元的输入源码与整理后的输出。 */
  cellInput?: string;
  cellOutput?: string;
}

const MAX_ATTACHMENTS = 4;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_TEXT_FILE_BYTES = 200 * 1024;
const MAX_TEXT_FILE_CHARS = 30_000;

interface NotebookAiInputProps {
  /** 当前目标单元的代码，作为 AI 上下文。 */
  currentCode: string;
  /** 当前目标单元语言。 */
  language: "python" | "sql";
  /** 递增时聚焦输入框（由单元上的 AI 图标触发）。 */
  focusToken: number;
  /** 与 focusToken 同批次下发的单元引用；reference 为 null 时取消该单元引用。 */
  referenceRequest?: {
    token: number;
    cellId: string;
    reference: CellReference | null;
  } | null;
  /** 当前输入框内被引用的单元 id 变化时通知工作区，用于高亮对应单元图标。 */
  onReferencedCellsChange?: (cellIds: string[]) => void;
  /** 流式事件交由工作区直接落入 Markdown / Python / SQL 单元。 */
  onAiStreamEvent?: (event: AiStreamEvent) => void;
  /** 由底部统一面板承载外框时，省略自身的圆角/边框/阴影。 */
  bare?: boolean;
  /** 是否开启历史参考内容自动召回（一次性混合检索）。 */
  autoRecall?: boolean;
  onAutoRecallChange?: (value: boolean) => void;
  /** Agentic 模式：模型通过 search_references 工具自主多轮检索（与自动召回互斥）。 */
  agenticRecall?: boolean;
  onAgenticRecallChange?: (value: boolean) => void;
  /** Agentic 模式下将数据字典外挂为知识库（search_data_dictionary 工具）。 */
  dictionaryKnowledge?: boolean;
  onDictionaryKnowledgeChange?: (value: boolean) => void;
  /** 当前笔记 ID，传入后 AI 会话按笔记落库并在重开时恢复。 */
  notebookId?: number;
  /** AI 生成单元执行完成信号，用于记录执行成功/失败并提示采纳反馈。 */
  executionSignal?: { token: number; status: "success" | "error" } | null;
}

/**
 * 笔记底部的 AI 交互输入框（harness）：流式生成并直接写入笔记本单元。
 * 回复内容不在输入框内展示，而是以 AI 标识的 Markdown / Python / SQL 单元呈现。
 * 模型与凭据来自「AI模型 → 模型管理」配置，经后端代理调用。
 */
export function NotebookAiInput({
  currentCode,
  language,
  focusToken,
  referenceRequest = null,
  onReferencedCellsChange,
  onAiStreamEvent,
  bare = false,
  autoRecall = true,
  onAutoRecallChange,
  agenticRecall = false,
  onAgenticRecallChange,
  dictionaryKnowledge = false,
  onDictionaryKnowledgeChange,
  notebookId,
  executionSignal = null,
}: NotebookAiInputProps) {
  /** 输入卡片容器：作为命令浮层的定位锚点，并用于判定浮层内交互。 */
  const containerRef = React.useRef<HTMLDivElement>(null);
  /** 富文本输入区（contentEditable）：文字与内嵌附件芯片混排，DOM 为内容事实来源。 */
  const editorRef = React.useRef<HTMLDivElement>(null);
  const [editorText, setEditorText] = React.useState("");
  /** 仅保存对话上下文（供 /compact 与 /export 使用），不在输入框区域渲染。 */
  const [bubbles, setBubbles] = React.useState<Bubble[]>([]);
  const [sending, setSending] = React.useState(false);
  const abortRef = React.useRef<AbortController | null>(null);
  /** Agentic 检索进度（status 事件），显示在发送态头部。 */
  const [agenticStatus, setAgenticStatus] = React.useState("");
  /** 内嵌附件数据（芯片 id -> 附件）。 */
  const attsRef = React.useRef<Map<string, Attachment>>(new Map());
  /** 上次上报的引用单元集合，避免逐字输入时重复触发父组件重渲染。 */
  const referencedIdsRef = React.useRef<string>("");
  const [canSend, setCanSend] = React.useState(false);
  /** 图片预览（灯箱）。 */
  const [previewSrc, setPreviewSrc] = React.useState<string | null>(null);
  // 目标、计划模式与命令面板状态。
  const [goal, setGoal] = React.useState("");
  const [planMode, setPlanMode] = React.useState(false);
  const [pendingCommand, setPendingCommand] = React.useState<null | "goal">(null);
  const [permissionPicking, setPermissionPicking] = React.useState(false);
  /** 「+」按钮打开的命令面板（与输入 / 同一面板）。 */
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [slashDismissed, setSlashDismissed] = React.useState(false);
  const [slashIndex, setSlashIndex] = React.useState(0);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  // 模型列表来自「AI模型 → 模型管理」中配置的模型，实现联动。
  const [models, setModels] = React.useState<ConfiguredModel[]>([]);
  const [model, setModel] = React.useState<string>("");
  const [scope, setScope] = React.useState<string>(AI_SCOPES[0].id);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");

  // 历史参考内容：手动勾选 + 默认参考 + 自动召回。
  const [refPickerOpen, setRefPickerOpen] = React.useState(false);
  const [refItems, setRefItems] = React.useState<ReferenceItem[]>([]);
  const [refLoading, setRefLoading] = React.useState(false);
  const [refQuery, setRefQuery] = React.useState("");
  const selectedRefIdsRef = React.useRef<number[]>([]);
  const [selectedRefIds, setSelectedRefIds] = React.useState<number[]>([]);

  // 会话落库（P-02）与参考采纳反馈（P-01）。
  const hydratedRef = React.useRef(false);
  const skipNextSaveRef = React.useRef(false);
  const saveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const payloadRef = React.useRef<AiSessionPayload | null>(null);
  const [feedbackTitles, setFeedbackTitles] = React.useState<Record<number, string>>({});

  function toggleReferenceId(id: number) {
    const next = selectedRefIds.includes(id)
      ? selectedRefIds.filter((item) => item !== id)
      : [...selectedRefIds, id].slice(0, 20);
    selectedRefIdsRef.current = next;
    setSelectedRefIds(next);
  }

  const loadReferences = React.useCallback(async (search = "") => {
    setRefLoading(true);
    try {
      const result = await listReferences({ q: search });
      setRefItems(result.items);
    } catch (error) {
      toast.error(`加载参考内容失败：${errMsg(error)}`);
    } finally {
      setRefLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!refPickerOpen) return;
    void loadReferences(refQuery);
  }, [refPickerOpen, refQuery, loadReferences]);

  // 首次挂载读取配置（服务端优先，本地镜像兜底）；storage 事件实现跨页联动。
  React.useEffect(() => {
    function apply(list: ConfiguredModel[]) {
      setModels(list);
      setModel((current) => {
        if (current && list.some((item) => item.id === current)) return current;
        // 尝试沿用上次保存的选择，否则回退到第一个模型。
        let saved = "";
        try {
          saved = window.localStorage.getItem(SELECTED_MODEL_KEY) ?? "";
        } catch {
          // ignore
        }
        const next = list.find((item) => item.id === saved)?.id ?? list[0]?.id ?? "";
        return next;
      });
    }
    function refresh() {
      // 本地镜像立即生效（模型管理页保存时会同步写入），再以服务端配置为准异步刷新。
      apply(getConfiguredModels());
      void fetchModelProviders()
        .then((result) => apply(getConfiguredModelsFrom(result.providers ?? [])))
        .catch(() => {
          // 服务不可用时保留本地镜像结果
        });
    }
    refresh();
    function onStorage(event: StorageEvent) {
      if (event.key === MODEL_PROVIDERS_STORAGE_KEY || event.key === null) refresh();
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  /** 当前会话快照：模型仅存标识，不落库 API Key。 */
  const buildSessionPayload = React.useCallback((): AiSessionPayload => {
    const selected = models.find((item) => item.id === model) ?? models[0];
    return {
      goal,
      planMode,
      modelId: selected?.modelId ?? "",
      modelLabel: selected?.label ?? "",
      providerKind: selected?.providerKind ?? "",
      messages: bubbles.map((b) => ({
        clientId: b.clientId ?? b.id,
        role: b.role,
        content: b.content,
        ...(b.images?.length ? { images: b.images } : {}),
        modelId: b.modelId ?? "",
        modelLabel: b.modelLabel ?? "",
        usedReferences: b.usedReferences ?? [],
        ...(b.kind ? { kind: b.kind } : {}),
        executionStatus: b.executionStatus ?? "",
        feedback: b.feedback ?? "",
      })),
    };
  }, [bubbles, goal, planMode, model, models]);

  const flushSessionSave = React.useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!notebookId || !hydratedRef.current || !payloadRef.current) return;
    try {
      await saveAiSession(notebookId, payloadRef.current);
    } catch {
      // 会话保存为尽力而为，不影响分析流程。
    }
  }, [notebookId]);

  // 按笔记加载历史会话与参考标题；切换笔记前先冲刷上一份会话草稿。
  React.useEffect(() => {
    if (!notebookId) return;
    let cancelled = false;
    hydratedRef.current = false;
    setBubbles([]);
    setGoal("");
    setPlanMode(false);
    void (async () => {
      try {
        const [sessionData, fbData] = await Promise.all([
          getAiSession(notebookId),
          getReferenceFeedback(),
        ]);
        if (cancelled) return;
        skipNextSaveRef.current = true;
        setBubbles(
          sessionData.messages
            .filter((m) => m.role === "user" || m.role === "assistant")
            .map((m: AiSessionMessage) => ({
            id: m.clientId,
            clientId: m.clientId,
            role: m.role as "user" | "assistant",
            content: m.content,
            images: m.images,
            modelId: m.modelId,
            modelLabel: m.modelLabel,
            usedReferences: m.usedReferences,
            kind: m.kind,
            executionStatus: m.executionStatus,
            feedback: m.feedback,
          }))
        );
        setGoal(sessionData.session?.goal ?? "");
        setPlanMode(Boolean(sessionData.session?.planMode));
        setFeedbackTitles(
          Object.fromEntries(fbData.items.map((item) => [item.referenceId, item.title]))
        );
      } catch {
        // 首次打开或网络异常时从空会话开始。
      } finally {
        if (!cancelled) hydratedRef.current = true;
      }
    })();
    return () => {
      cancelled = true;
      void flushSessionSave();
    };
  }, [notebookId, flushSessionSave]);

  // 对话、目标、计划模式变化时防抖写盘；服务端会保留已有采纳反馈与执行状态。
  React.useEffect(() => {
    if (!notebookId) return;
    payloadRef.current = buildSessionPayload();
    if (!hydratedRef.current) return;
    if (skipNextSaveRef.current) {
      skipNextSaveRef.current = false;
      return;
    }
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void flushSessionSave();
    }, 700);
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [bubbles, goal, planMode, model, models, notebookId, buildSessionPayload, flushSessionSave]);

  // AI 生成单元执行完成后，把成功/失败信号写回最近一条助手消息。
  React.useEffect(() => {
    if (!executionSignal?.token) return;
    const status = executionSignal.status;
    setBubbles((current) => {
      for (let i = current.length - 1; i >= 0; i -= 1) {
        if (current[i].role === "assistant") {
          if (current[i].executionStatus === status) return current;
          return current.map((item, index) =>
            index === i ? { ...item, executionStatus: status } : item
          );
        }
      }
      return current;
    });
  }, [executionSignal]);

  // 单元上的 AI 图标触发聚焦，并把该单元的输入与输出插入为引用芯片。
  React.useEffect(() => {
    if (focusToken > 0) editorRef.current?.focus();
    if (referenceRequest && referenceRequest.token === focusToken) {
      if (referenceRequest.reference) insertCellReference(referenceRequest.reference);
      else removeCellReference(referenceRequest.cellId);
    }
    // insertCellReference 只依赖 ref/syncEditorState，随 focusToken 触发一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusToken, referenceRequest]);

  // 保存当前选择，供下次进入/刷新时沿用。
  function chooseModel(id: string) {
    setModel(id);
    try {
      window.localStorage.setItem(SELECTED_MODEL_KEY, id);
    } catch {
      // ignore
    }
  }

  const selectedModel = models.find((item) => item.id === model) ?? models[0];
  const modelLabel = selectedModel?.label ?? (models.length ? models[0].label : "选择模型");
  const scopeItem =
    AI_SCOPES.find((item) => item.id === scope) ?? AI_SCOPES[0];

  // 模型选择器按「提供商自定义名称」分组展示配置的模型列表；
  // 搜索时按模型显示名 / 模型 ID / 提供商名不区分大小写过滤。
  const modelGroups = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<string, ConfiguredModel[]>();
    for (const item of models) {
      if (
        q &&
        !`${item.label} ${item.modelId} ${item.providerName}`
          .toLowerCase()
          .includes(q)
      ) {
        continue;
      }
      const bucket = map.get(item.providerName);
      if (bucket) bucket.push(item);
      else map.set(item.providerName, [item]);
    }
    return [...map.entries()].map(([provider, items]) => ({ provider, items }));
  }, [models, query]);

  /** 上报当前输入框中的单元引用 id（去重），仅在集合变化时回调。 */
  function notifyReferencedCells() {
    if (!onReferencedCellsChange) return;
    const ids = Array.from(
      new Set(
        Array.from(attsRef.current.values())
          .filter((att) => att.kind === "cell" && att.cellId)
          .map((att) => att.cellId as string)
      )
    );
    const key = ids.join("\u0000");
    if (key === referencedIdsRef.current) return;
    referencedIdsRef.current = key;
    onReferencedCellsChange(ids);
  }

  /** 同步输入区纯文本状态；并清理已删除芯片的附件数据。 */
  function syncEditorState() {
    const editor = editorRef.current;
    const next = editor?.innerText ?? "";
    setEditorText(next);
    setCanSend(next.trim().length > 0 || attsRef.current.size > 0);
    if (!next.startsWith("/")) setSlashDismissed(false);
    if (editor) {
      const live = new Set(
        Array.from(editor.querySelectorAll("[data-att-id]")).map(
          (el) => (el as HTMLElement).dataset.attId ?? ""
        )
      );
      for (const id of Array.from(attsRef.current.keys())) {
        if (!live.has(id)) attsRef.current.delete(id);
      }
      // 只剩换行/空白时清掉残留，保证占位符能重新显示。
      if (!editor.innerText.trim() && attsRef.current.size === 0 && editor.innerHTML) {
        if (/^(\s|<br\s*\/?>)*$/i.test(editor.innerHTML)) editor.innerHTML = "";
      }
    }
    notifyReferencedCells();
  }

  function onEditorInput() {
    syncEditorState();
    setSlashIndex(0);
  }

  /** 直接写入纯文本（清空输入 / 回填目标文字用）。 */
  function setEditorContent(next: string) {
    const editor = editorRef.current;
    if (editor) editor.innerText = next;
    syncEditorState();
  }

  /** 在光标处插入内嵌附件芯片；光标不在编辑器内时追加到末尾。 */
  function insertChip(att: Attachment) {
    const editor = editorRef.current;
    if (!editor) return;
    if (attsRef.current.size >= MAX_ATTACHMENTS) {
      toast.error(`最多附加 ${MAX_ATTACHMENTS} 个截图/文件`);
      return;
    }
    attsRef.current.set(att.id, att);

    const chip = document.createElement("span");
    chip.contentEditable = "false";
    chip.dataset.attId = att.id;
    chip.className =
      att.kind === "cell"
        ? "inline-flex max-w-[260px] items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-1.5 py-0.5 align-middle text-[11px] text-violet-700"
        : "inline-flex max-w-[220px] items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 align-middle text-[11px] text-slate-600";
    if (att.kind === "cell") {
      chip.title = `输入：\n${att.cellInput ?? ""}\n\n输出：\n${att.cellOutput ?? ""}`;
    }
    const icon = document.createElement("span");
    icon.textContent =
      att.kind === "image" ? "🖼" : att.kind === "cell" ? "📎" : "📄";
    icon.className = "shrink-0 text-[10px] leading-none";
    const name = document.createElement("span");
    name.textContent =
      att.kind === "cell" ? `${att.name}（输入+输出）` : att.name;
    name.className = "truncate";
    const remove = document.createElement("span");
    remove.textContent = "×";
    remove.title = "移除";
    remove.className =
      "shrink-0 cursor-pointer rounded-full px-1 text-slate-400 hover:bg-slate-200 hover:text-slate-600";
    chip.appendChild(icon);
    chip.appendChild(name);
    chip.appendChild(remove);
    if (att.kind === "image") {
      chip.classList.add("cursor-pointer", "hover:border-slate-300", "hover:bg-slate-100");
      chip.addEventListener("click", (event) => {
        if (event.target === remove) return;
        if (att.dataUrl) setPreviewSrc(att.dataUrl);
      });
    }
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      chip.remove();
      attsRef.current.delete(att.id);
      syncEditorState();
    });

    const selection = window.getSelection();
    let inserted = false;
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      const anchor = range.commonAncestorContainer;
      if (editor === anchor || editor.contains(anchor)) {
        range.deleteContents();
        range.insertNode(chip);
        const space = document.createTextNode("\u00a0");
        range.setStartAfter(chip);
        range.insertNode(space);
        range.setStartAfter(space);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        inserted = true;
      }
    }
    if (!inserted) {
      editor.appendChild(chip);
      editor.appendChild(document.createTextNode("\u00a0"));
      editor.focus();
      const caret = document.createRange();
      caret.selectNodeContents(editor);
      caret.collapse(false);
      selection?.removeAllRanges();
      selection?.addRange(caret);
    }
    syncEditorState();
  }

  /** 取消某个单元的引用芯片（用于再次点击单元 AI 图标时切换）。 */
  function removeCellReference(cellId: string) {
    const editor = editorRef.current;
    if (!editor) return;
    let changed = false;
    for (const [id, att] of Array.from(attsRef.current.entries())) {
      if (att.kind === "cell" && att.cellId === cellId) {
        editor.querySelector(`[data-att-id="${id}"]`)?.remove();
        attsRef.current.delete(id);
        changed = true;
      }
    }
    if (changed) syncEditorState();
  }

  /** 插入/替换单元引用芯片：同一单元重复点击时更新为最新输入与输出。 */
  function insertCellReference(reference: CellReference) {
    const editor = editorRef.current;
    if (!editor) return;
    for (const [id, att] of Array.from(attsRef.current.entries())) {
      if (att.kind === "cell" && att.cellId === reference.cellId) {
        editor.querySelector(`[data-att-id="${id}"]`)?.remove();
        attsRef.current.delete(id);
      }
    }
    insertChip({
      id: `cell-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: reference.label,
      mime: "text/plain",
      size: reference.input.length + reference.output.length,
      kind: "cell",
      cellId: reference.cellId,
      cellLanguage: reference.language,
      cellInput: reference.input,
      cellOutput: reference.output,
    });
    editor.focus();
  }

  function readImageFile(file: File) {
    if (file.size > MAX_IMAGE_BYTES) {
      toast.error(`「${file.name || "截图"}」超过 6MB，已跳过`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        insertChip({
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name || `截图 ${new Date().toLocaleTimeString()}`,
          mime: file.type,
          size: file.size,
          kind: "image",
          dataUrl: reader.result,
        });
      }
    };
    reader.readAsDataURL(file);
  }

  function readTextFile(file: File) {
    if (file.size > MAX_TEXT_FILE_BYTES) {
      toast.error(`「${file.name}」超过 200KB，无法附加`);
      return;
    }
    // 先按 UTF-8 解码；出现 U+FFFD（中文 Windows 下常见的 GBK 文件）时改用 GBK
    // 重试——否则模型拿到的是乱码，只能"写一段读文件的代码"而无法基于内容回答。
    const reader = new FileReader();
    reader.onload = () => {
      const buffer = reader.result as ArrayBuffer;
      let content = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
      let encoding = "UTF-8";
      if (content.includes("\uFFFD")) {
        try {
          const gbk = new TextDecoder("gbk", { fatal: false }).decode(buffer);
          if (!gbk.includes("\uFFFD")) {
            content = gbk;
            encoding = "GBK";
          }
        } catch {
          // 浏览器不支持 GBK 解码时保留 UTF-8 结果
        }
      }
      const truncated = content.length > MAX_TEXT_FILE_CHARS;
      insertChip({
        id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: file.name,
        mime:
          encoding === "GBK"
            ? "text/plain; charset=gbk"
            : file.type || "text/plain",
        size: file.size,
        kind: "text",
        text: truncated ? content.slice(0, MAX_TEXT_FILE_CHARS) : content,
      });
      if (truncated) {
        toast.info(
          `「${file.name}」内容较长，已截断到前 ${MAX_TEXT_FILE_CHARS} 字符`
        );
      }
    };
    reader.readAsArrayBuffer(file);
  }

  /** 粘贴截图：在光标处插入内嵌芯片；纯文本粘贴不受影响。 */
  function onPaste(event: React.ClipboardEvent<HTMLDivElement>) {
    const items = Array.from(event.clipboardData?.items ?? []);
    const images = items.filter(
      (item) => item.kind === "file" && item.type.startsWith("image/")
    );
    if (!images.length) return;
    event.preventDefault();
    const remain = Math.max(0, MAX_ATTACHMENTS - attsRef.current.size);
    images.slice(0, remain).forEach((item) => {
      const file = item.getAsFile();
      if (file) readImageFile(file);
    });
  }

  function onFilesPicked(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    const remain = Math.max(0, MAX_ATTACHMENTS - attsRef.current.size);
    files.slice(0, remain).forEach((file) => {
      if (file.type.startsWith("image/")) readImageFile(file);
      else readTextFile(file);
    });
  }

  /** 从编辑器 DOM 按文档顺序收集：纯文本（保留换行）、截图、文本附件、单元引用。 */
  function collectDraft(): {
    text: string;
    images: string[];
    files: Attachment[];
    cells: Attachment[];
  } {
    const textParts: string[] = [];
    const images: string[] = [];
    const files: Attachment[] = [];
    const cells: Attachment[] = [];
    const walk = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        textParts.push(node.nodeValue ?? "");
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node as HTMLElement;
      const attId = el.dataset?.attId;
      if (attId) {
        const att = attsRef.current.get(attId);
        if (att?.kind === "image" && att.dataUrl) images.push(att.dataUrl);
        else if (att?.kind === "text") files.push(att);
        else if (att?.kind === "cell") cells.push(att);
        return;
      }
      if (el.tagName === "BR") {
        textParts.push("\n");
        return;
      }
      for (const child of Array.from(el.childNodes)) walk(child);
    };
    if (editorRef.current) walk(editorRef.current);
    return { text: textParts.join("").replace(/\u00a0/g, " "), images, files, cells };
  }

  function clearEditor() {
    if (editorRef.current) editorRef.current.innerHTML = "";
    attsRef.current.clear();
    setEditorText("");
    setCanSend(false);
    notifyReferencedCells();
  }

  async function send() {
    if (sending || pendingCommand === "goal") return;
    if (!selectedModel) {
      toast.error("请先在「AI模型 → 模型管理」中配置模型与 API KEY");
      return;
    }
    if (!selectedModel.apiKey && selectedModel.providerKind === "custom") {
      toast.error("当前模型未配置 API KEY，请在模型管理中补充");
      return;
    }
    const draft = collectDraft();
    const text = draft.text.trim();
    if (
      !text &&
      draft.images.length === 0 &&
      draft.files.length === 0 &&
      draft.cells.length === 0
    ) {
      return;
    }

    // 引用单元格的输入与输出、附加的文本文件内容拼进消息正文；截图走独立的 images 字段。
    // markdown 单元内容以原文嵌入（不包代码围栏），模型引用时才会以 Markdown 而非代码块呈现。
    // 文件附件附带明确指令：模型应基于文件内容直接回答，而不是编写读取该文件的脚本。
    const cellBlocks = draft.cells
      .map((a) => {
        const input =
          a.cellLanguage === "markdown"
            ? a.cellInput ?? ""
            : `\`\`\`${a.cellLanguage ?? ""}\n${a.cellInput ?? ""}\n\`\`\``;
        return `[引用单元格：${a.name}]\n--- 输入 ---\n${input}\n--- 输出 ---\n\`\`\`\n${a.cellOutput ?? ""}\n\`\`\``;
      })
      .join("\n\n");
    const fileBlocks = draft.files
      .map(
        (a) =>
          `[附加文件：${a.name}（${a.size} 字节）]\n以下是该文件的完整内容，已随消息附加。\n\`\`\`\n${a.text}\n\`\`\`\n回答与该文件相关的问题（如统计行数、解释或定位具体函数）时，请直接基于以上文件内容作答；仅当用户明确要求编写脚本时才输出代码。`
      )
      .join("\n\n");
    const outgoing = [text, cellBlocks, fileBlocks].filter(Boolean).join("\n\n");

    const clientId = `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const userBubble: Bubble = {
      id: clientId,
      clientId,
      role: "user",
      content: outgoing,
      images: draft.images,
      files: draft.files.map((a) => ({ name: a.name, size: a.size })),
      cells: draft.cells.map((a) => ({ name: a.name })),
    };
    const history: AiChatMessage[] = [
      ...bubbles.map((b) => ({ role: b.role, content: b.content }) as AiChatMessage),
    ];
    // 目标与计划模式作为 system 上下文注入（后端会并入系统提示）。
    if (goal) {
      history.unshift({ role: "system", content: `当前任务目标：${goal}` });
    }
    if (planMode) {
      history.unshift({
        role: "system",
        content: "计划模式：先输出简要的分步计划（普通文本），确认思路后再给出最终代码。",
      });
    }
    history.push({
      role: "user",
      content: outgoing,
      ...(draft.images.length ? { images: draft.images } : {}),
    });
    setBubbles((current) => [...current, userBubble]);
    clearEditor();
    setMenuOpen(false);
    setSending(true);
    const controller = new AbortController();
    abortRef.current = controller;
    setAgenticStatus("");
    onAiStreamEvent?.({ type: "start" });
    try {
      const result = await streamChatWithAI(
        {
          messages: history,
          currentCode,
          language,
          model: selectedModel,
          referenceIds: selectedRefIdsRef.current,
          autoRecall: autoRecall && !agenticRecall,
          agenticRecall,
          dictionaryKnowledge: dictionaryKnowledge && agenticRecall,
        },
        (delta) => onAiStreamEvent?.({ type: "delta", text: delta }),
        controller.signal,
        (text) => setAgenticStatus(text)
      );
      selectedRefIdsRef.current = [];
      setSelectedRefIds([]);
      setAgenticStatus("");
      if (result.usedReferences?.length) {
        toast.info(`本轮已参考 ${result.usedReferences.length} 条历史参考内容`);
      }
      // 仅保留对话上下文（供 /compact、/export 与采纳反馈），回复正文直接落入笔记本单元。
      const assistantId = `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setBubbles((current) => [
        ...current,
        {
          id: assistantId,
          clientId: assistantId,
          role: "assistant",
          content: result.reply || "（无回复内容）",
          code: result.code || undefined,
          codeLanguage: result.codeLanguage || undefined,
          modelId: selectedModel.modelId,
          modelLabel: selectedModel.label,
          usedReferences: result.usedReferences ?? [],
        },
      ]);
      onAiStreamEvent?.({
        type: "done",
        reply: result.reply,
        model: selectedModel.label,
        clientId,
        referenceDetails: result.referenceDetails ?? [],
        agentSteps: result.agentSteps ?? [],
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        toast.info("已停止 AI 生成");
      } else {
        toast.error(`AI 调用失败：${errMsg(error)}`);
        // 移除刚才的用户气泡，避免对话历史与失败请求错位。
        setBubbles((current) => current.filter((item) => item.id !== userBubble.id));
        // 恢复正文文字（内嵌芯片无法原样恢复，文字不丢）。
        setEditorContent(text);
      }
      onAiStreamEvent?.({ type: "cancel" });
    } finally {
      abortRef.current = null;
      setSending(false);
      setAgenticStatus("");
    }
  }

  function stop() {
    abortRef.current?.abort();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    // 目标录入模式：Enter 保存（空则清除），Esc 取消。
    if (pendingCommand === "goal") {
      if (event.key === "Escape") {
        event.preventDefault();
        setPendingCommand(null);
        setEditorContent("");
      } else if (event.key === "Enter") {
        event.preventDefault();
        const next = editorText.trim();
        setGoal(next);
        setPendingCommand(null);
        setEditorContent("");
        toast.success(next ? "任务目标已保存，将作为对话上下文" : "任务目标已清除");
      }
      return;
    }
    // 权限二级选择面板：Esc 关闭。
    if (permissionPicking) {
      if (event.key === "Escape") {
        event.preventDefault();
        setPermissionPicking(false);
      }
      return;
    }
    // 命令面板（/ 或 + 唤起）：↑↓ 选择；输入为空或以 / 开头时 Enter/Tab 执行命令，
    // 有正文时 Enter 发送、方向键移动光标；Esc 关闭面板。
    if (panelVisible) {
      const text = editorText.trim();
      const commandMode = text === "" || text.startsWith("/");
      if (event.key === "ArrowDown" && commandMode) {
        event.preventDefault();
        setSlashIndex((index) => (index + 1) % slashItems.length);
        return;
      }
      if (event.key === "ArrowUp" && commandMode) {
        event.preventDefault();
        setSlashIndex((index) => (index - 1 + slashItems.length) % slashItems.length);
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && commandMode) {
        event.preventDefault();
        const command = slashItems[Math.min(slashIndex, slashItems.length - 1)];
        if (command) runCommand(command.key);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setMenuOpen(false);
        if (slashActive) setSlashDismissed(true);
        return;
      }
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) {
        // Shift+Enter 换行；contentEditable 中插入换行符。
        document.execCommand("insertLineBreak");
        syncEditorState();
      } else {
        void send();
      }
    }
  }

  // ---------------- 斜杠命令 / 附件 ----------------

  /** 输入 / 唤起命令窗口；Esc 关闭后，清掉开头的 / 才会再次唤起。 */
  const slashActive =
    pendingCommand === null &&
    !slashDismissed &&
    editorText.startsWith("/") &&
    !editorText.includes(" ");
  const slashQuery = slashActive ? editorText.slice(1).trim().toLowerCase() : "";
  const matchCommand = (item: CommandDef) =>
    !slashQuery || item.key.includes(slashQuery) || item.desc.toLowerCase().includes(slashQuery);
  /** 面板数据源：输入 / 过滤展示；点 + 展示全部（同时支持继续输入过滤）。 */
  const sourceActive = pendingCommand === null && (menuOpen || slashActive);
  /** 「添加」组与「指令」组分别过滤，键盘顺序 = 添加组在前。 */
  const addRows = sourceActive
    ? SLASH_COMMANDS.filter(
        (item) => (PLUS_ADD_KEYS as readonly string[]).includes(item.key) && matchCommand(item)
      )
    : [];
  const commandRows = sourceActive
    ? SLASH_COMMANDS.filter(
        (item) => (PLUS_COMMAND_KEYS as readonly string[]).includes(item.key) && matchCommand(item)
      )
    : [];
  const slashItems = [...addRows, ...commandRows];
  const panelVisible = sourceActive && slashItems.length > 0 && !permissionPicking;

  /** /compact：把当前对话压缩为一条摘要气泡。 */
  async function runCompact() {
    if (!bubbles.length) {
      toast.info("暂无对话内容可压缩");
      return;
    }
    if (!selectedModel) {
      toast.error("请先在「AI模型 → 模型管理」中配置模型与 API KEY");
      return;
    }
    setSending(true);
    try {
      const transcript = bubbles
        .map((b) => `${b.role === "user" ? "用户" : "助手"}：${b.content}`)
        .join("\n\n");
      const result = await chatWithAI({
        messages: [
          {
            role: "system",
            content:
              "你是会话压缩助手。把用户给出的对话历史压缩为简洁要点摘要：保留关键结论、已生成代码的说明与后续待办；直接输出摘要正文，不要输出代码块。",
          },
          { role: "user", content: transcript.slice(0, 40_000) },
        ],
        currentCode: "",
        language,
        model: selectedModel,
      });
      const compactId = `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setBubbles([
        {
          id: compactId,
          clientId: compactId,
          role: "assistant",
          content: `【历史摘要】\n${result.reply || "（空摘要）"}`,
          kind: "compact",
          modelId: selectedModel.modelId,
          modelLabel: selectedModel.label,
        },
      ]);
      toast.success("对话已压缩为摘要");
    } catch (error) {
      toast.error(`压缩失败：${errMsg(error)}`);
    } finally {
      setSending(false);
    }
  }

  /** /export：把已落库的当前会话导出为 Markdown，附带模型与参考版本追溯。 */
  function runExport() {
    const lines: string[] = [
      "# AI 会话记录",
      `- 导出时间：${new Date().toLocaleString()}`,
      ...(selectedModel
        ? [`- 当前模型：${selectedModel.providerName} / ${selectedModel.label}`]
        : []),
      ...(goal ? [`- 任务目标：${goal}`] : []),
      ...(planMode ? ["- 计划模式：开"] : []),
      ...(notebookId ? [`- 所属笔记：#${notebookId}`] : []),
      "",
      "---",
      "",
    ];
    for (const bubble of bubbles) {
      lines.push(`## ${bubble.role === "user" ? "👤 用户" : "🤖 助手"}`);
      if (bubble.role === "assistant" && (bubble.modelLabel || bubble.modelId)) {
        lines.push(`- 模型版本：${bubble.modelLabel || bubble.modelId}`);
      }
      if (bubble.usedReferences?.length) {
        const names = bubble.usedReferences
          .map((id) => `#${id} ${feedbackTitles[id] || ""}`.trim())
          .join("、");
        lines.push(`- 本轮参考：${names}`);
      }
      if (bubble.executionStatus) {
        lines.push(
          `- 代码执行：${bubble.executionStatus === "success" ? "通过" : "失败"}`
        );
      }
      if (bubble.feedback) {
        lines.push(`- 采纳反馈：${bubble.feedback === "adopted" ? "采纳" : "无效"}`);
      }
      if (bubble.images?.length) lines.push(`（含 ${bubble.images.length} 张截图）`);
      if (bubble.files?.length) {
        lines.push(bubble.files.map((f) => `（附加文件：${f.name}）`).join(" "));
      }
      if (bubble.cells?.length) {
        lines.push(bubble.cells.map((c) => `（引用单元格：${c.name}）`).join(" "));
      }
      lines.push("", bubble.content, "");
      if (bubble.code) {
        lines.push("```" + (bubble.codeLanguage || language), bubble.code, "```", "");
        if (bubble.applied) lines.push("> 已写入单元", "");
      }
    }
    const blob = new Blob([lines.join("\n")], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `ai-session-${new Date()
      .toISOString()
      .slice(0, 19)
      .replace(/[T:]/g, "-")}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
    toast.success("会话已导出为 Markdown");
  }

  /** 执行一个斜杠/菜单命令。 */
  function runCommand(key: string) {
    // 只有由「/xxx」命令文本触发时才清空输入；正文中通过 + 菜单执行时保留文字。
    const fromSlash =
      editorText.startsWith("/") && !editorText.includes(" ");
    switch (key) {
      case "file":
        fileInputRef.current?.click();
        break;
      case "goal":
        setPendingCommand("goal");
        setEditorContent(goal);
        setTimeout(() => editorRef.current?.focus(), 0);
        toast.info(
          goal
            ? "当前目标已填入，可修改后回车保存；清空后回车则删除目标"
            : "请输入任务目标，Enter 保存，Esc 取消"
        );
        break;
      case "plan":
        setPlanMode((v) => !v);
        toast.success(planMode ? "已退出计划模式" : "已进入计划模式：先给计划再写代码");
        break;
      case "compact":
        void runCompact();
        break;
      case "permission":
        setPermissionPicking(true);
        break;
      case "model":
        setPickerOpen(true);
        break;
      case "export":
        runExport();
        break;
      default:
        break;
    }
    if (key !== "goal" && fromSlash) setEditorContent("");
    setMenuOpen(false);
    setSlashDismissed(false);
    setSlashIndex(0);
  }

  /** 命令面板行：图标 + 中文名 + 命令名，右侧说明；支持键盘高亮与悬停同步。 */
  function renderSlashRow(item: CommandDef) {
    const Icon = item.icon;
    const index = slashItems.indexOf(item);
    const active = index === Math.min(slashIndex, slashItems.length - 1);
    return (
      <button
        key={item.key}
        type="button"
        onMouseDown={(event) => {
          event.preventDefault();
          runCommand(item.key);
        }}
        onMouseEnter={() => setSlashIndex(index)}
        className={`flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs ${
          active ? "bg-slate-100" : "hover:bg-slate-50"
        }`}
      >
        <Icon className="h-3.5 w-3.5 shrink-0 text-slate-500" />
        <span className="shrink-0 font-medium text-slate-700">{item.label}</span>
        <span className="shrink-0 text-[11px] text-slate-400">{item.key}</span>
        <span className="ml-auto truncate pl-4 text-[11px] text-slate-400">{item.desc}</span>
      </button>
    );
  }

  /** 关闭浮层时同步输入 / 与「+」菜单状态。 */
  function closeOverlay() {
    setMenuOpen(false);
    if (slashActive) setSlashDismissed(true);
    setPermissionPicking(false);
  }

  return (
    <PopoverPrimitive.Root
      open={panelVisible || permissionPicking}
      onOpenChange={(open) => {
        if (!open) closeOverlay();
      }}
    >
      <PopoverPrimitive.Anchor asChild>
        <div
          ref={containerRef}
          className={
            bare
              ? // bare 模式下嵌入统一底部面板：撑满面板高度，工具栏沉底。
                "flex min-h-0 flex-1 flex-col"
              : "rounded-xl border border-slate-200 bg-white shadow-sm"
          }
        >
          {sending && (
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-1.5 text-[11px] text-violet-600">
              <span className="flex items-center gap-1.5">
                <Loader2 className="h-3 w-3 animate-spin" />
                {agenticStatus || "AI 正在流式写入单元…"}
              </span>
              <button
                type="button"
                onClick={stop}
                className="flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700"
              >
                <Square className="h-2.5 w-2.5" /> 停止
              </button>
            </div>
          )}

          <div className="flex min-h-0 flex-1 flex-col px-4 py-3">
            {pendingCommand === "goal" && (
              <div className="mb-2 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-700">
                目标录入中：Enter 保存（清空则删除），Esc 取消
              </div>
            )}
            {/* 状态芯片：目标、计划模式（截图/文件已内嵌在文字行中） */}
            {(goal || planMode) && (
              <div className="mb-2 flex flex-wrap items-center gap-2">
                {goal && (
                  <span className="flex max-w-[280px] items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-700">
                    <Target className="h-3 w-3 shrink-0" />
                    <span className="truncate" title={goal}>{goal}</span>
                    <button
                      type="button"
                      title="清除目标"
                      onClick={() => {
                        setGoal("");
                        toast.info("已清除任务目标");
                      }}
                      className="shrink-0 text-amber-400 hover:text-amber-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                )}
                {planMode && (
                  <span className="flex items-center gap-1 rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] text-violet-700">
                    <CalendarDays className="h-3 w-3" /> 计划模式
                    <button
                      type="button"
                      title="退出计划模式"
                      onClick={() => setPlanMode(false)}
                      className="text-violet-400 hover:text-violet-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                )}
              </div>
            )}
            {/* 采纳反馈已移至生成的单元格内（aiRound）：保持输入框简洁 */}
            {/* 富文本输入区：文字与内嵌附件芯片混排，支持粘贴截图 */}
            <div
              ref={editorRef}
              contentEditable
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="true"
              aria-label="AI 输入框"
              data-placeholder={
                pendingCommand === "goal"
                  ? "输入任务目标，Enter 保存，Esc 取消"
                  : "发消息或创建任务，输入/调用指令"
              }
              onInput={onEditorInput}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              onBlur={() => setMenuOpen(false)}
              className="min-h-6 w-full flex-1 overflow-y-auto whitespace-pre-wrap break-words bg-transparent text-sm leading-6 text-slate-700 outline-none empty:before:pointer-events-none empty:before:content-[attr(data-placeholder)] empty:before:text-slate-400"
            />
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={onFilesPicked}
            />
            <div className="mt-1 flex items-center justify-between">
              <div className="flex items-center gap-2">
                {/* 「+」与输入 / 唤起同一命令面板 */}
                <button
                  type="button"
                  title="添加上下文与指令（与输入 / 相同）"
                  onMouseDown={(event) => {
                    // 阻止编辑器失焦，保证面板开合与键盘导航正常
                    event.preventDefault();
                    setMenuOpen((open) => !open);
                    if (menuOpen) setSlashDismissed(false);
                  }}
                  className={`flex h-7 w-7 items-center justify-center rounded-full border transition-colors ${
                    menuOpen
                      ? "border-blue-300 bg-blue-50 text-blue-600"
                      : "border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-700"
                  }`}
                >
                  <Plus className="h-4 w-4" />
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      title="设置 AI 的项目权限范围"
                      className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-xs text-slate-600 transition-colors hover:bg-slate-100"
                    >
                      <Globe className="h-3.5 w-3.5 text-slate-500" />
                      <span>{scopeItem.label}</span>
                      <ChevronDown className="h-3 w-3 text-slate-400" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" side="top" className="w-40 text-xs">
                    <DropdownMenuLabel className="text-[11px] text-slate-400">
                      项目权限范围
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    {AI_SCOPES.map((item) => (
                      <DropdownMenuItem
                        key={item.id}
                        onSelect={() => setScope(item.id)}
                        className="flex items-center gap-2"
                      >
                        {/* 固定左侧勾选位，未选中时保留占位，保证各项文字左对齐 */}
                        {scope === item.id ? (
                          <Check className="h-4 w-4 shrink-0 text-emerald-600" />
                        ) : (
                          <span className="h-4 w-4 shrink-0" />
                        )}
                        <span className={scope === item.id ? "font-medium text-slate-800" : ""}>
                          {item.label}
                        </span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
                <PopoverPrimitive.Root open={refPickerOpen} onOpenChange={setRefPickerOpen}>
                  <PopoverPrimitive.Trigger asChild>
                    <button
                      type="button"
                      title="选择历史参考内容（也可自动召回）"
                      className={`flex h-7 items-center gap-1 rounded-md px-1.5 text-xs transition-colors ${
                        selectedRefIds.length
                          ? "bg-emerald-50 text-emerald-700"
                          : "text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      <Bookmark className="h-3.5 w-3.5 text-emerald-600" />
                      <span>参考{selectedRefIds.length ? ` ${selectedRefIds.length}` : ""}</span>
                      <ChevronDown className="h-3 w-3 text-slate-400" />
                    </button>
                  </PopoverPrimitive.Trigger>
                  <PopoverPrimitive.Portal>
                    <PopoverPrimitive.Content
                      align="start"
                      side="top"
                      sideOffset={8}
                      className="z-50 w-80 rounded-lg border border-slate-200 bg-white p-2 shadow-lg outline-none"
                    >
                      <div className="mb-2 flex items-center justify-between px-1">
                        <span className="text-xs font-medium text-slate-700">历史参考内容</span>
                        <div className="flex items-center gap-2">
                          <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-500">
                            <input
                              type="checkbox"
                              checked={autoRecall && !agenticRecall}
                              onChange={(event) => {
                                const value = event.target.checked;
                                onAutoRecallChange?.(value);
                                if (value) onAgenticRecallChange?.(false);
                              }}
                            />
                            自动召回
                          </label>
                          <label
                            className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-500"
                            title="Agentic：模型通过 search_references 工具自主多轮检索历史参考"
                          >
                            <input
                              type="checkbox"
                              checked={agenticRecall}
                              onChange={(event) => {
                                const value = event.target.checked;
                                onAgenticRecallChange?.(value);
                                if (!value) onDictionaryKnowledgeChange?.(false);
                              }}
                            />
                            自主检索
                          </label>
                          <label
                            className={`flex items-center gap-1.5 text-[11px] ${
                              agenticRecall
                                ? "cursor-pointer text-slate-500"
                                : "cursor-not-allowed text-slate-300"
                            }`}
                            title={
                              agenticRecall
                                ? "数据字典外挂为知识库：模型可自主检索相关表与字段结构"
                                : "开启「自主检索」后可用"
                            }
                          >
                            <input
                              type="checkbox"
                              checked={dictionaryKnowledge}
                              disabled={!agenticRecall}
                              onChange={(event) =>
                                onDictionaryKnowledgeChange?.(event.target.checked)
                              }
                            />
                            数据字典
                          </label>
                        </div>
                      </div>
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <Input
                          value={refQuery}
                          onChange={(event) => setRefQuery(event.target.value)}
                          placeholder="搜索参考内容..."
                          className="h-8 border-slate-100 bg-slate-50 pl-8 text-xs focus-visible:ring-0"
                        />
                      </div>
                      <div className="mt-1 max-h-52 overflow-y-auto">
                        {refLoading ? (
                          <div className="py-6 text-center text-xs text-slate-400">
                            <Loader2 className="mx-auto mb-1 h-3.5 w-3.5 animate-spin" /> 加载中…
                          </div>
                        ) : refItems.length === 0 ? (
                          <div className="py-6 text-center text-xs text-slate-400">
                            暂无参考内容，可在 notebook 单元工具条点击「存入参考」
                          </div>
                        ) : (
                          refItems.map((item) => {
                            const checked = selectedRefIds.includes(item.id);
                            return (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => toggleReferenceId(item.id)}
                                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-slate-50"
                              >
                                <span
                                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                    checked
                                      ? "border-emerald-500 bg-emerald-500 text-white"
                                      : "border-slate-300"
                                  }`}
                                >
                                  {checked && <Check className="h-3 w-3" />}
                                </span>
                                <span className="min-w-0 flex-1 truncate text-slate-700">
                                  {item.title}
                                </span>
                                {item.needsReview && (
                                  <span
                                    className="shrink-0 rounded bg-amber-50 px-1 py-0.5 text-[10px] text-amber-700"
                                    title="连续多次未被采纳，建议复核"
                                  >
                                    待复核
                                  </span>
                                )}
                                {item.adoptedCount + item.rejectedCount > 0 && (
                                  <span className="shrink-0 text-[10px] text-slate-400">
                                    {Math.round(item.adoptionRate * 100)}%
                                  </span>
                                )}
                                {item.isDefault && (
                                  <span className="shrink-0 rounded bg-emerald-50 px-1 py-0.5 text-[10px] text-emerald-600">
                                    默认
                                  </span>
                                )}
                              </button>
                            );
                          })
                        )}
                      </div>
                      <div className="mt-1 border-t border-slate-100 px-1 pt-1.5 text-[11px] text-slate-400">
                        已勾选 {selectedRefIds.length} 条；默认参考与自动召回自动加入
                      </div>
                    </PopoverPrimitive.Content>
                  </PopoverPrimitive.Portal>
                </PopoverPrimitive.Root>
              </div>

              <div className="flex items-center gap-2">
                <PopoverPrimitive.Root
                  open={pickerOpen}
                  onOpenChange={(open) => {
                    setPickerOpen(open);
                    if (!open) setQuery("");
                  }}
                >
                  <PopoverPrimitive.Trigger asChild>
                    <button
                      type="button"
                      title="选择模型"
                      className="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-slate-600 transition-colors hover:bg-slate-100"
                    >
                      <span className="shrink-0 text-slate-500">模型</span>
                      <span className="max-w-[180px] truncate font-medium text-slate-800">
                        {modelLabel}
                      </span>
                      <ChevronDown className="h-3 w-3 shrink-0 text-slate-400" />
                    </button>
                  </PopoverPrimitive.Trigger>
                  <PopoverPrimitive.Portal>
                    <PopoverPrimitive.Content
                      align="end"
                      side="top"
                      sideOffset={6}
                      className="z-50 w-72 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg outline-none"
                    >
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <Input
                          value={query}
                          onChange={(event) => setQuery(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" && modelGroups.length) {
                              event.preventDefault();
                              chooseModel(modelGroups[0].items[0].id);
                              setPickerOpen(false);
                            }
                          }}
                          placeholder="搜索模型..."
                          className="h-8 border-slate-100 bg-slate-50 pl-8 text-xs focus-visible:ring-0"
                        />
                      </div>
                      <div className="mt-1 max-h-72 overflow-y-auto">
                        {modelGroups.length ? (
                          modelGroups.map((group) => (
                            <div key={group.provider}>
                              <div className="border-b border-slate-100 px-2 pb-1 pt-1.5 text-[11px] text-slate-400">
                                {group.provider}
                              </div>
                              {group.items.map((item) => {
                                const active = model === item.id;
                                return (
                                  <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => {
                                      chooseModel(item.id);
                                      setPickerOpen(false);
                                    }}
                                    className={`flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-left text-xs transition-colors hover:bg-slate-100 ${
                                      active ? "text-slate-800" : "text-slate-600"
                                    }`}
                                  >
                                    <span
                                      className={`truncate ${active ? "font-medium" : ""}`}
                                    >
                                      {item.label}
                                    </span>
                                    {active && (
                                      <Check className="ml-auto h-3.5 w-3.5 shrink-0 text-emerald-600" />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          ))
                        ) : (
                          <div className="px-2 py-3 text-center text-[11px] leading-relaxed text-slate-400">
                            {query ? (
                              "未匹配到模型"
                            ) : (
                              <>
                                暂无可用模型
                                <br />
                                请先在「AI模型 → 模型管理」中添加
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    </PopoverPrimitive.Content>
                  </PopoverPrimitive.Portal>
                </PopoverPrimitive.Root>
                {sending ? (
                  <button
                    type="button"
                    title="停止生成"
                    onClick={stop}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-600 text-white transition-colors hover:bg-slate-700"
                  >
                    <Square className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    title="发送"
                    disabled={!canSend || pendingCommand === "goal"}
                    onClick={() => void send()}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-500 text-white transition-colors hover:bg-blue-600 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
          {/* 图片预览灯箱：输入行芯片与气泡中的截图均可点开 */}
          {previewSrc && (
            <div
              className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-6"
              onClick={() => setPreviewSrc(null)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewSrc}
                alt="截图预览"
                className="max-h-[85vh] max-w-[90vw] rounded-lg shadow-2xl"
                onClick={(event) => event.stopPropagation()}
              />
              <button
                type="button"
                title="关闭预览"
                onClick={() => setPreviewSrc(null)}
                className="absolute right-5 top-5 rounded-full bg-white/10 p-2 text-white transition-colors hover:bg-white/20"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          )}
        </div>
      </PopoverPrimitive.Anchor>

      {/* 命令面板（/ 或 + 唤起）与 /permission 二级选择：浮于输入框上方，不挤压输入区与工具栏 */}
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={8}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onFocusOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (
              event.target instanceof Node &&
              containerRef.current?.contains(event.target)
            ) {
              event.preventDefault();
            }
          }}
          className="z-50 max-h-72 w-[var(--radix-popover-trigger-width)] overflow-y-auto rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg outline-none"
        >
          {permissionPicking ? (
            <div>
              <div className="px-2 pb-1 pt-1 text-[11px] text-slate-400">
                选择 AI 的项目权限范围
              </div>
              {AI_SCOPES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setScope(item.id);
                    setPermissionPicking(false);
                    if (editorText.startsWith("/") && !editorText.includes(" ")) {
                      setEditorContent("");
                    }
                    toast.success(`权限范围已切换：${item.label}`);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs text-slate-600 hover:bg-slate-50"
                >
                  {scope === item.id ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  ) : (
                    <span className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className={scope === item.id ? "font-medium text-slate-800" : ""}>
                    {item.label}
                  </span>
                </button>
              ))}
              <div className="border-t border-slate-100 px-3 py-1 text-[10px] text-slate-400">
                Esc 取消
              </div>
            </div>
          ) : (
            <>
              {addRows.length > 0 && (
                <>
                  <div className="px-2 pb-1 pt-1 text-[11px] text-slate-400">添加</div>
                  {addRows.map(renderSlashRow)}
                </>
              )}
              {commandRows.length > 0 && (
                <>
                  <div
                    className={`px-2 pb-1 text-[11px] text-slate-400 ${
                      addRows.length ? "pt-2" : "pt-1"
                    }`}
                  >
                    指令
                  </div>
                  {commandRows.map(renderSlashRow)}
                </>
              )}
            </>
          )}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
