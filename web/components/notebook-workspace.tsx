"use client";

import * as React from "react";
import { flushSync } from "react-dom";
import {
  ArchiveRestore,
  ArrowLeftFromLine,
  BookOpen,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronRight,
  History,
  Play,
  RefreshCw,
  Save,
  Settings,
  Square,
  Upload,
  Users,
} from "lucide-react";
import { toast } from "sonner";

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
import { useSession } from "@/lib/auth";
import type { DataSourceOption } from "@/lib/data-sources";
import {
  importDictionaryTable,
  listDictionaryDatabaseConfig,
} from "@/lib/data-dictionary";
import * as notebooksApi from "@/lib/notebooks";
import {
  buildCellReference,
  collectCellTags,
  DEFAULT_NOTEBOOK_FONT_SIZE,
  NOTEBOOK_FONT_SIZES,
  errMsg,
  type AnalysisDir,
  type CellReference,
  type KernelOption,
  type NotebookCell,
  type NotebookDetail,
  type NotebookFontSize,
  type NotebookMeta,
  type NotebookPermission,
  type NotebookVersion,
  type NotebookWidthMode,
  type SharedNotebook,
  type TreePayload,
} from "@/lib/notebooks";
import { NotebookAiInput } from "@/components/notebook-ai-input";
import { parseAiReplyBlocks, type AiStreamEvent } from "@/lib/ai";
import { NotebookTagsPanel } from "@/components/notebook-tags-panel";
import {
  NotebookBottomDock,
  type BottomDockTab,
  type TerminalSession,
} from "@/components/notebook-bottom-dock";
import { NotebookCell as CellView } from "@/components/notebook-cell";
import { NotebookShareDialog } from "@/components/notebook-share-dialog";
import { UploadTemplateDialog } from "@/components/notebook-template-manager";
import { ReferenceSaveDialog } from "@/components/reference-save-dialog";
import { NotebookSidebar } from "@/components/notebook-sidebar";
import { NotebookTabs, type OpenTab } from "@/components/notebook-tabs";
import { useConfirm } from "@/components/confirm-dialog";
import { DataSourceIcon } from "@/components/data-source-icon";
import { ZensicalSyntaxDialog } from "@/components/zensical-syntax-dialog";
import { useTocPreferences, ZensicalToc } from "@/components/zensical-toc";
import { collectDocumentToc, headingPrefixForCell } from "@/components/zensical-markdown";

const DEFAULT_TREE: TreePayload = { dirs: [], notebooks: [] };

/** 服务端 ISO 时间戳（YYYY-MM-DDTHH:mm:ss）→「YYYY-MM-DD HH:mm」。 */
function formatUpdatedAt(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(value);
  return match ? `${match[1]} ${match[2]}` : value;
}

/** 分享笔记按档位判断；自己的笔记（无 permission）恒为最高档。 */
function hasNotebookPermission(
  notebook: NotebookDetail | null,
  level: NotebookPermission
): boolean {
  if (!notebook) return false;
  if (!notebook.permission) return true;
  return (
    notebooksApi.PERMISSION_RANK[notebook.permission] >=
    notebooksApi.PERMISSION_RANK[level]
  );
}

/** 单元格内容停止变更多久后触发自动保存（毫秒）。 */
const AUTO_SAVE_IDLE_MS = 1_000;

export default function NotebookWorkspace() {
  const { data: session, can } = useSession();
  /** SQL 单元右键「添加到数据字典」需要 dataDictionary:create 权限，无权限时不打开右键菜单。 */
  const canImportDictionary = can("action:dataDictionary:create");
  const user = session.user;
  const [tree, setTree] = React.useState<TreePayload>(DEFAULT_TREE);
  const [sharedNotebooks, setSharedNotebooks] = React.useState<SharedNotebook[]>([]);
  const [shareOpen, setShareOpen] = React.useState(false);
  const [shareTarget, setShareTarget] = React.useState<NotebookDetail | null>(null);
  const [uploadTemplateOpen, setUploadTemplateOpen] = React.useState(false);
  const [activeId, setActiveId] = React.useState<number | null>(null);
  /** 最近获得焦点/点击 AI 图标的代码单元，作为 AI 代码写入目标。 */
  const [focusedCellId, setFocusedCellId] = React.useState<string | null>(null);
  /** 递增令牌：通知底部 AI 输入框聚焦文本框并插入单元引用。 */
  const [aiFocusToken, setAiFocusToken] = React.useState(0);
  const aiFocusSeqRef = React.useRef(0);
  const [aiReferenceRequest, setAiReferenceRequest] = React.useState<{
    token: number;
    cellId: string;
    /** null 表示取消该单元在输入框中的引用。 */
    reference: CellReference | null;
  } | null>(null);
  /** 底部 AI 输入框中当前被引用的单元 id，用于高亮对应单元的 AI 图标。 */
  const [referencedCellIds, setReferencedCellIds] = React.useState<string[]>([]);
  const [saveReferenceTarget, setSaveReferenceTarget] = React.useState<{
    cell: NotebookCell;
    index: number;
  } | null>(null);
  const [autoRecall, setAutoRecall] = React.useState(true);
  /** Agentic 模式：模型自主多轮检索参考内容（与自动召回互斥，优先生效）。 */
  const [agenticRecall, setAgenticRecall] = React.useState(false);
  /** 数据字典外挂为 AI 知识库（依赖自主检索模式）。 */
  const [dictionaryKnowledge, setDictionaryKnowledge] = React.useState(false);
  const referencedCellIdSet = React.useMemo(
    () => new Set(referencedCellIds),
    [referencedCellIds]
  );
  /** 流式 AI 回复当前写入的临时 Markdown 单元 id。 */
  const aiStreamCellIdRef = React.useRef<string | null>(null);
  const [openTabs, setOpenTabs] = React.useState<OpenTab[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem("deepnote.analysis.openTabs");
      if (!raw) return [];
      const parsed = JSON.parse(raw) as OpenTab[];
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((tab) => tab && typeof tab.id === "number")
        .map((tab) => ({ id: tab.id, pinned: Boolean(tab.pinned) }));
    } catch {
      return [];
    }
  });
  const [activeDirId, setActiveDirId] = React.useState(0);
  const [notebook, setNotebook] = React.useState<NotebookDetail | null>(null);
  const [saveStatus, setSaveStatus] = React.useState<"saved" | "dirty" | "saving">("saved");
  const [kernels, setKernels] = React.useState<KernelOption[]>([]);
  const [dataSources, setDataSources] = React.useState<DataSourceOption[]>([]);
  const [dictionaryDatabases, setDictionaryDatabases] = React.useState<string[]>([]);
  const [importingDictionary, setImportingDictionary] = React.useState(false);
  const [runningId, setRunningId] = React.useState<string | null>(null);
  const [queuedIds, setQueuedIds] = React.useState<string[]>([]);
  const [versionsOpen, setVersionsOpen] = React.useState(false);
  const [versions, setVersions] = React.useState<NotebookVersion[]>([]);
  const [syntaxOpen, setSyntaxOpen] = React.useState(false);
  const [markdownPreviewTarget, setMarkdownPreviewTarget] = React.useState<{
    id: string;
    token: number;
  } | null>(null);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [settingsBusy, setSettingsBusy] = React.useState(false);
  const [settingsDraft, setSettingsDraft] = React.useState<{
    widthMode: NotebookWidthMode;
    defaultDataSourceId: number;
    fontSize: NotebookFontSize;
    kernel: string;
  }>({
    widthMode: "default",
    defaultDataSourceId: 0,
    fontSize: DEFAULT_NOTEBOOK_FONT_SIZE,
    kernel: "",
  });
  const [expandedDirs, setExpandedDirs] = React.useState<Set<number>>(new Set());
  const [treeVersion, setTreeVersion] = React.useState(0);
  const [sidebarWidth, setSidebarWidth] = React.useState(() => {
    if (typeof window === "undefined") return 250;
    const stored = Number(window.localStorage.getItem("deepnote.analysis.sidebarWidth"));
    return stored >= 180 && stored <= 460 ? stored : 250;
  });
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false);
  const [titleEditing, setTitleEditing] = React.useState(false);
  const [titleDraft, setTitleDraft] = React.useState("");
  const [toolbarExtrasOpen, setToolbarExtrasOpen] = React.useState(true);
  const [bottomDockTab, setBottomDockTab] = React.useState<BottomDockTab>("ai");
  /** 底部面板（AI 输入 / 终端）隐藏开关；偏好持久化到 localStorage，全局生效。 */
  const [bottomDockHidden, setBottomDockHidden] = React.useState(false);
  const [terminalSessions, setTerminalSessions] = React.useState<TerminalSession[]>([]);
  const [activeTerminalId, setActiveTerminalId] = React.useState(0);
  const terminalSeqRef = React.useRef(0);
  /** AI 生成单元执行完成信号，驱动采纳反馈条展示执行结果。 */
  const [aiExecutionSignal, setAiExecutionSignal] = React.useState<{
    token: number;
    status: "success" | "error";
  } | null>(null);
  const aiExecSeqRef = React.useRef(0);
  const { confirm, confirmDialog } = useConfirm();

  function notifyAiExecution(status: "success" | "error") {
    setAiExecutionSignal({ token: (aiExecSeqRef.current += 1), status });
  }

  function commitTitleEdit() {
    setTitleEditing(false);
    const name = titleDraft.trim();
    if (!notebook || !name || name === notebook.name) return;
    if (!hasNotebookPermission(notebook, "edit")) return;
    mutate((current) => ({ ...current, name }));
    void flushSave().then(() => refreshTree());
    toast.success("笔记已重命名");
  }

  function startTitleEdit() {
    if (!notebook) return;
    if (!hasNotebookPermission(notebook, "edit")) {
      toast.error("你没有编辑该笔记的权限");
      return;
    }
    if (notebookArchived(notebook.dirId)) {
      toast.error("项目已归档，解除归档后才能编辑");
      return;
    }
    setTitleDraft(notebook.name);
    setTitleEditing(true);
  }

  const docScrollRef = React.useRef<HTMLDivElement>(null);
  const documentToc = React.useMemo(
    () => collectDocumentToc(notebook?.cells ?? []),
    [notebook?.cells]
  );
  const cellTags = React.useMemo(
    () => collectCellTags(notebook?.cells ?? []).map((item) => item.name),
    [notebook?.cells]
  );
  const [flashCellId, setFlashCellId] = React.useState<string | null>(null);
  const {
    mode: tocMode,
    open: tocOpen,
    suppressHover: tocSuppressHover,
    setMode: setTocMode,
    setOpen: setTocOpen,
    collapse: collapseToc,
    clearSuppressHover: clearTocSuppressHover,
  } = useTocPreferences();
  const notebookRef = React.useRef<NotebookDetail | null>(notebook);
  const statusRef = React.useRef(saveStatus);
  const saveChainRef = React.useRef<Promise<unknown>>(Promise.resolve());
  /** 自动保存并发保护：本地每次变更递增 editSeq；保存请求携带发起时的 seq，
   *  回写时若 seq 已落后说明期间又有新输入，绝不覆盖本地 cells / 清 dirty。 */
  const editSeqRef = React.useRef(0);
  const savedSeqRef = React.useRef(0);
  const savingRef = React.useRef(false);
  const lastEditRef = React.useRef(Date.now());
  // 单元执行：同一时刻最多一个单元真正运行，其余按提交顺序排队。
  const runQueueRef = React.useRef<string[]>([]);
  const runningRef = React.useRef<string | null>(null);
  const runAbortRef = React.useRef<AbortController | null>(null);
  notebookRef.current = notebook;
  statusRef.current = saveStatus;

  /** 所有保存请求串行执行，并携带发起时的编辑版本号。 */
  function persistNotebook(
    current: NotebookDetail,
    settings?: {
      widthMode?: NotebookWidthMode;
      defaultDataSourceId?: number;
      fontSize?: NotebookFontSize;
      kernel?: string;
    }
  ) {
    const seq = editSeqRef.current;
    const notebookId = current.id;
    const payload = {
      name: current.name,
      kernel: settings?.kernel ?? current.kernel,
      cells: current.cells,
      width_mode: settings?.widthMode ?? current.widthMode,
      default_data_source_id:
        settings?.defaultDataSourceId ?? current.defaultDataSourceId,
      font_size: settings?.fontSize ?? current.fontSize,
    };
    const job = saveChainRef.current.then(() =>
      notebooksApi.saveNotebook(notebookId, payload)
    );
    saveChainRef.current = job.then(
      () => undefined,
      () => undefined
    );
    return job.then((saved) => ({ saved, seq, notebookId }));
  }

  type SaveResult = Awaited<ReturnType<typeof persistNotebook>>;

  /** 仅同步时间戳与设置字段，不回写旧 cells；有新编辑时保留 dirty 等待下一轮保存。 */
  function finishSave(
    result: SaveResult,
    settings?: {
      widthMode?: NotebookWidthMode;
      defaultDataSourceId?: number;
      fontSize?: NotebookFontSize;
      kernel?: string;
    }
  ) {
    if (notebookRef.current?.id !== result.notebookId) return;
    if (result.seq === editSeqRef.current) {
      savedSeqRef.current = result.seq;
      setNotebook((previous) =>
        previous && previous.id === result.notebookId
          ? { ...previous, updatedAt: result.saved.updatedAt, ...(settings ?? {}) }
          : previous
      );
      setSaveStatus("saved");
    } else {
      setSaveStatus("dirty");
    }
  }

  /** 从服务端重新加载后重置版本基线，避免旧保存回写污染新状态。 */
  const pendingCellRef = React.useRef<string>("");

  function applyServerNotebook(data: NotebookDetail) {
    editSeqRef.current += 1;
    savedSeqRef.current = editSeqRef.current;
    setNotebook(data);
    setSaveStatus("saved");
    const targetCellId = pendingCellRef.current;
    pendingCellRef.current = "";
    if (targetCellId) {
      window.setTimeout(() => {
        const el = document.querySelector(`[data-cell-id="${CSS.escape(targetCellId)}"]`);
        if (!el) return;
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.classList.add("ring-2", "ring-emerald-400", "ring-offset-2");
        window.setTimeout(() => el.classList.remove("ring-2", "ring-emerald-400", "ring-offset-2"), 2200);
      }, 150);
    }
  }

  /** 打开设置弹窗时从服务端最新数据初始化草稿。 */
  async function openSettings() {
    if (!notebook) return;
    setSettingsDraft({
      widthMode: notebook.widthMode,
      defaultDataSourceId: notebook.defaultDataSourceId,
      fontSize: notebook.fontSize,
      kernel: notebook.kernel,
    });
    setSettingsOpen(true);
    try {
      const fresh = await notebooksApi.getNotebook(notebook.id);
      setSettingsDraft({
        widthMode: fresh.widthMode,
        defaultDataSourceId: fresh.defaultDataSourceId,
        fontSize: fresh.fontSize,
        kernel: fresh.kernel,
      });
    } catch {
      // 草稿已用本地数据初始化，读取失败时仍可编辑。
    }
  }

  /** 一次性保存宽度与默认数据源，关闭弹窗后再次打开读取最新值。 */
  async function saveSettings() {
    const current = notebookRef.current;
    if (!current) return;
    setSettingsBusy(true);
    savingRef.current = true;
    try {
      const result = await persistNotebook(current, settingsDraft);
      finishSave(result, settingsDraft);
      setSettingsOpen(false);
      toast.success("笔记设置已保存");
    } catch (error) {
      toast.error(`保存设置失败：${errMsg(error)}`);
    } finally {
      savingRef.current = false;
      setSettingsBusy(false);
    }
  }

  const refreshTree = React.useCallback(async () => {
    const [data, shared] = await Promise.all([
      notebooksApi.getTree(),
      notebooksApi.getSharedNotebooks(),
    ]);
    setTree(data);
    setSharedNotebooks(shared);
    setTreeVersion((version) => version + 1);
    return Object.assign(data, { shared });
  }, []);

  // 打开的标签（含固定状态）持久化，刷新页面后恢复。
  React.useEffect(() => {
    window.localStorage.setItem("deepnote.analysis.openTabs", JSON.stringify(openTabs));
  }, [openTabs]);

  React.useEffect(() => {
    // 支持从参考内容页以 ?notebook=<id>&cell=<cellId> 跳转并定位到原单元。
    const params = new URLSearchParams(window.location.search);
    const targetId = Number(params.get("notebook"));
    const targetCellId = params.get("cell") || "";
    if (params.has("notebook")) {
      params.delete("notebook");
      params.delete("cell");
      const qs = params.toString();
      window.history.replaceState(
        null,
        "",
        window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash
      );
    }
    pendingCellRef.current = targetCellId;
    refreshTree()
      .then((data) => {
        // 清理已被删除 / 移入垃圾箱的笔记标签（含共享笔记）。
        const validIds = new Set(data.shared.map((item) => item.id));
        data.notebooks.forEach((item) => validIds.add(item.id));
        setOpenTabs((tabs) => tabs.filter((tab) => validIds.has(tab.id)));
        setActiveId((current) => {
          if (Number.isInteger(targetId) && targetId > 0 && validIds.has(targetId)) {
            setOpenTabs((tabs) =>
              tabs.some((tab) => tab.id === targetId)
                ? tabs
                : [...tabs, { id: targetId, pinned: false }]
            );
            return targetId;
          }
          if (current !== null && validIds.has(current)) return current;
          if (data.notebooks.length > 0) {
            const first = data.notebooks[0].id;
            setOpenTabs((tabs) =>
              tabs.some((tab) => tab.id === first)
                ? tabs
                : [...tabs, { id: first, pinned: false }]
            );
            return first;
          }
          return null;
        });
      })
      .catch((error) => toast.error(errMsg(error)));
    notebooksApi.getKernels().then(setKernels).catch(() => setKernels([]));
    notebooksApi.getSqlDataSources().then(setDataSources).catch(() => setDataSources([]));
    // SQL 单元右键「添加到数据字典」仅对白名单库生效；读取失败则不提供该菜单项。
    listDictionaryDatabaseConfig()
      .then((result) => setDictionaryDatabases(result.databases))
      .catch(() => setDictionaryDatabases([]));
  }, []);

  React.useEffect(() => {
    // 切换笔记时丢弃尚未执行的排队单元，避免跨笔记执行。
    runQueueRef.current = [];
    setQueuedIds([]);
    runAbortRef.current?.abort();
    runningRef.current = null;
    setRunningId(null);
    setTerminalSessions([]);
    setActiveTerminalId(0);
    // 旧笔记的在途保存结果不得回写到新笔记状态。
    editSeqRef.current += 1;
    savedSeqRef.current = editSeqRef.current;
    if (activeId === null) {
      setNotebook(null);
      setSettingsOpen(false);
      return;
    }
    setSettingsOpen(false);
    notebooksApi
      .getNotebook(activeId)
      .then(applyServerNotebook)
      .catch((error) => toast.error(errMsg(error)));
  }, [activeId]);

  React.useEffect(() => {
    window.localStorage.setItem("deepnote.analysis.sidebarWidth", String(sidebarWidth));
  }, [sidebarWidth]);

  // 挂载后恢复底部面板隐藏偏好（渲染期保持展开，避免服务端水合不一致）。
  React.useEffect(() => {
    try {
      setBottomDockHidden(
        window.localStorage.getItem("deepnote.bottomDock.hidden") === "1"
      );
    } catch {
      // 隐私模式下读取失败时保持默认展开
    }
  }, []);

  // 切换笔记时关闭旧笔记的终端会话（终端工作目录绑定笔记所属项目）。
  React.useEffect(() => {
    setTerminalSessions([]);
    setActiveTerminalId(0);
    setBottomDockTab("ai");
  }, [activeId]);

  // 自动保存：以最后一次单元格内容变更为准，空闲 AUTO_SAVE_IDLE_MS 后写盘；
  // 保存期间继续输入不会回滚编辑器内容，而是保留 dirty 并排队保存最新版本。
  React.useEffect(() => {
    if (!notebook || saveStatus !== "dirty") return;
    const timer = window.setInterval(async () => {
      if (savingRef.current) return;
      if (Date.now() - lastEditRef.current < AUTO_SAVE_IDLE_MS) return;
      const current = notebookRef.current;
      if (!current) return;
      if (!hasNotebookPermission(current, "edit") || notebookArchived(current.dirId)) {
        setSaveStatus("saved");
        return;
      }
      savingRef.current = true;
      setSaveStatus("saving");
      try {
        const result = await persistNotebook(current);
        finishSave(result);
        setTree((previous) => ({
          ...previous,
          notebooks: previous.notebooks.map((item) =>
            item.id === result.saved.id
              ? { ...item, name: result.saved.name, kernel: result.saved.kernel }
              : item
          ),
        }));
      } catch (error) {
        toast.error(`自动保存失败：${errMsg(error)}`);
        setSaveStatus("dirty");
      } finally {
        savingRef.current = false;
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [notebook?.id, saveStatus]);

  function mutate(update: (current: NotebookDetail) => NotebookDetail) {
    editSeqRef.current += 1;
    lastEditRef.current = Date.now();
    setNotebook((previous) => (previous ? update(previous) : previous));
    setSaveStatus("dirty");
  }

  /** 立即落盘：等待在途保存结束，若期间又有输入则继续保存最新版本。 */
  async function flushSave() {
    for (let attempt = 0; attempt < 4; attempt++) {
      await saveChainRef.current;
      const current = notebookRef.current;
      if (!current) return;
      // 归档项目或权限不足时只读：不保存，避免后端 403。
      if (
        !hasNotebookPermission(current, "edit") ||
        notebookArchived(current.dirId)
      )
        return;
      if (savedSeqRef.current >= editSeqRef.current && statusRef.current === "saved")
        return;
      savingRef.current = true;
      setSaveStatus("saving");
      try {
        const result = await persistNotebook(current);
        finishSave(result);
        if (savedSeqRef.current >= editSeqRef.current) return;
      } catch (error) {
        toast.error(`保存失败：${errMsg(error)}`);
        setSaveStatus("dirty");
        return;
      } finally {
        savingRef.current = false;
      }
    }
  }

  // ---------------------------------------------------------------- tabs ----
  function toggleTabPin(id: number) {
    setOpenTabs((tabs) =>
      tabs.map((tab) => (tab.id === id ? { ...tab, pinned: !tab.pinned } : tab))
    );
  }

  /** 关闭一组标签；固定的标签与单个关闭都受保护，批量关闭自动跳过固定标签。 */
  async function closeTabs(idsToClose: number[], switchIfActive = true) {
    const closing = new Set(idsToClose);
    const remaining = openTabs.filter(
      (tab) => !closing.has(tab.id) || tab.pinned
    );
    if (remaining.length === openTabs.length) return;
    const activeClosed = switchIfActive && activeId !== null && closing.has(activeId);
    if (activeClosed) await flushSave();
    setOpenTabs(remaining);
    if (activeClosed) {
      // 切换到关闭位置相邻的标签，优先保留顺序中的前一个。
      const removedIndex = openTabs.findIndex((tab) => tab.id === activeId);
      const next =
        remaining[Math.min(removedIndex, remaining.length - 1)] ?? remaining[0];
      setActiveId(next ? next.id : null);
    }
  }

  function closeTab(id: number) {
    const tab = openTabs.find((item) => item.id === id);
    if (!tab || tab.pinned) return;
    void closeTabs([id]);
  }

  function closeTabsLeft(id: number) {
    const index = openTabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    void closeTabs(openTabs.slice(0, index).map((tab) => tab.id));
  }

  function closeTabsRight(id: number) {
    const index = openTabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    void closeTabs(openTabs.slice(index + 1).map((tab) => tab.id));
  }

  function closeTabsOthers(id: number) {
    void closeTabs(openTabs.filter((tab) => tab.id !== id).map((tab) => tab.id));
  }

  // ---------------------------------------------------------------- tree ----
  async function selectNotebook(id: number) {
    await flushSave();
    setOpenTabs((tabs) =>
      tabs.some((tab) => tab.id === id) ? tabs : [...tabs, { id, pinned: false }]
    );
    setActiveId(id);
  }

  function toggleDir(id: number) {
    setExpandedDirs((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** 创建项目；返回是否成功，供新建项目弹窗决定关闭还是保留让用户改名。 */
  async function createDir(
    parentId: number,
    name: string,
    description = ""
  ): Promise<boolean> {
    if (!name.trim()) return false;
    try {
      await notebooksApi.createDir(name.trim(), parentId, description.trim());
      if (parentId) setExpandedDirs((previous) => new Set(previous).add(parentId));
      setActiveDirId(parentId);
      await refreshTree();
      toast.success("目录已创建");
      return true;
    } catch (error) {
      toast.error(errMsg(error));
      return false;
    }
  }

  async function renameDir(dir: AnalysisDir, name: string) {
    if (!name.trim() || name.trim() === dir.name) return;
    try {
      await notebooksApi.updateDir(dir.id, name.trim(), dir.parentId);
      await refreshTree();
      toast.success("目录已重命名");
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  async function deleteDir(dir: AnalysisDir) {
    if (
      !(await confirm({
        title: `删除项目「${dir.name}」？`,
        description: "项目内的内容将移入垃圾箱，10 天后自动清除。",
        confirmText: "移入垃圾箱",
        destructive: true,
      }))
    )
      return;
    try {
      await notebooksApi.deleteDir(dir.id);
      if (activeDirId === dir.id) setActiveDirId(dir.parentId);
      await refreshTree();
      toast.success("已移入垃圾箱");
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  async function moveDir(dirId: number, parentId: number) {
    const dir = tree.dirs.find((item) => item.id === dirId);
    if (!dir || dir.parentId === parentId) return;
    try {
      await notebooksApi.updateDir(dirId, dir.name, parentId);
      await refreshTree();
      toast.success("目录已移动");
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  async function createNotebookItem(dirId: number, name: string) {
    if (!name.trim()) return;
    try {
      const created = await notebooksApi.createNotebook(dirId, name.trim());
      if (dirId) setExpandedDirs((previous) => new Set(previous).add(dirId));
      setActiveDirId(dirId);
      await refreshTree();
      setOpenTabs((tabs) =>
        tabs.some((tab) => tab.id === created.id)
          ? tabs
          : [...tabs, { id: created.id, pinned: false }]
      );
      setActiveId(created.id);
      toast.success("笔记已创建");
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  async function renameNotebook(item: NotebookMeta, name: string) {
    if (!name.trim() || name.trim() === item.name) return;
    if (notebookArchived(item.dirId)) {
      toast.error("项目已归档，解除归档后才能编辑");
      return;
    }
    if (item.id === activeId && notebook) {
      mutate((current) => ({ ...current, name: name.trim() }));
      await flushSave();
    } else {
      try {
        const current = await notebooksApi.getNotebook(item.id);
        await persistNotebook({ ...current, name: name.trim() });
      } catch (error) {
        toast.error(errMsg(error));
        return;
      }
    }
    await refreshTree();
    toast.success("笔记已重命名");
  }

  async function duplicateNotebookItem(item: NotebookMeta) {
    try {
      const copy = await notebooksApi.duplicateNotebook(item.id);
      setOpenTabs((tabs) =>
        tabs.some((tab) => tab.id === copy.id)
          ? tabs
          : [...tabs, { id: copy.id, pinned: false }]
      );
      await refreshTree();
      setActiveId(copy.id);
      toast.success(`已复制为「${copy.name}」`);
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  async function openShareDialog(item: NotebookMeta) {
    try {
      setShareTarget(await notebooksApi.getNotebook(item.id));
      setShareOpen(true);
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  async function deleteNotebookItem(item: NotebookMeta) {
    if (
      !(
        await confirm({
          title: `删除笔记「${item.name}」？`,
          description:
            "笔记将移入垃圾箱，10 天后自动清除。此操作不可直接撤销，需输入笔记名称确认。",
          confirmText: "移入垃圾箱",
          destructive: true,
          confirmValue: item.name,
        })
      )
    )
      return;
    try {
      await notebooksApi.deleteNotebook(item.id);
      setOpenTabs((tabs) => tabs.filter((tab) => tab.id !== item.id));
      if (activeId === item.id) {
        const remaining = openTabs.filter((tab) => tab.id !== item.id);
        setActiveId(remaining.length > 0 ? remaining[remaining.length - 1].id : null);
      }
      await refreshTree();
      toast.success("已移入垃圾箱");
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  async function moveNotebookItem(id: number, dirId: number) {
    try {
      await notebooksApi.moveNotebook(id, dirId);
      if (dirId) setExpandedDirs((previous) => new Set(previous).add(dirId));
      await refreshTree();
      toast.success("笔记已移动");
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  // ---------------------------------------------------------------- cells ----
  function patchCell(id: string, patch: Partial<NotebookCell>) {
    mutate((current) => ({
      ...current,
      cells: current.cells.map((cell) => (cell.id === id ? { ...cell, ...patch } : cell)),
    }));
  }

  /** 双击标签重命名：更新整个笔记中使用该标签的单元（标签为共享标识，改名保持分组语义）。 */
  function renameTag(oldName: string, newName: string) {
    let renamed = 0;
    for (const cell of notebookRef.current?.cells ?? []) {
      const tags = cell.tags ?? [];
      if (!tags.includes(oldName)) continue;
      const next = Array.from(
        new Set(tags.map((item) => (item === oldName ? newName : item)))
      );
      patchCell(cell.id, { tags: next });
      renamed += 1;
    }
    if (renamed > 0) toast.success(`标签已重命名为 #${newName}（${renamed} 个单元）`);
  }

  /** 从右侧「标签」面板快速跳转到指定单元并短暂高亮。 */
  function jumpToCell(cellId: string) {
    const el = document.getElementById(`nb-cell-${cellId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    setFlashCellId(cellId);
    window.setTimeout(() => {
      setFlashCellId((prev) => (prev === cellId ? null : prev));
    }, 1600);
  }

  /** AI 代码写入目标：最近聚焦的代码单元，否则第一个 Python / SQL 单元（跳过 Markdown 与媒体）。 */
  function aiTargetCell(): NotebookCell | undefined {
    if (!notebook || notebook.cells.length === 0) return undefined;
    return (
      notebook.cells.find(
        (cell) =>
          cell.id === focusedCellId &&
          cell.language !== "markdown" &&
          cell.language !== "media"
      ) ??
      notebook.cells.find(
        (cell) => cell.language !== "markdown" && cell.language !== "media"
      )
    );
  }

  /**
   * AI 流式回复直接落入笔记本：先创建带 AI 标识的 Markdown 承载单元实时显示增量，
   * 结束后按代码块拆分为 Markdown（AI 解读）/ Python / SQL 单元，SQL 单元自动执行。
   */
  function handleAiStreamEvent(event: AiStreamEvent) {
    if (event.type === "start") {
      const cell: NotebookCell = {
        ...notebooksApi.newCell("markdown"),
        source: "",
        aiGenerated: true,
      };
      aiStreamCellIdRef.current = cell.id;
      flushSync(() => {
        mutate((current) => ({ ...current, cells: [...current.cells, cell] }));
      });
      return;
    }
    if (event.type === "delta") {
      const id = aiStreamCellIdRef.current;
      if (!id) return;
      patchCellSilent(id, (cell) => ({ ...cell, source: cell.source + event.text }));
      return;
    }
    const id = aiStreamCellIdRef.current;
    aiStreamCellIdRef.current = null;
    if (!id) return;
    if (event.type === "cancel") {
      // 空承载单元移除；已有部分内容则保留为 AI Markdown 单元。
      mutate((current) => ({
        ...current,
        cells: current.cells.filter(
          (cell) => cell.id !== id || cell.source.trim().length > 0
        ),
      }));
      return;
    }
    const segments = parseAiReplyBlocks(event.reply);
    if (segments.length === 0) {
      mutate((current) => ({
        ...current,
        cells: current.cells.filter((cell) => cell.id !== id),
      }));
      return;
    }
    const finalCells: NotebookCell[] = segments.map((segment) => ({
      ...notebooksApi.newCell(
        segment.type === "markdown" ? "markdown" : segment.language
      ),
      source: segment.type === "markdown" ? segment.text : segment.code,
      aiGenerated: true,
    }));
    // 召回 / 引用内容来源标注：本轮注入了历史参考时，在首个 Markdown 段落末尾
    // 追加 `???+ quote` 可折叠来源块，条目链接可跳转到原笔记片段并高亮对应单元。
    const referenceDetails = event.referenceDetails ?? [];
    if (referenceDetails.length > 0) {
      const mdIndex = finalCells.findIndex((cell) => cell.language === "markdown");
      if (mdIndex >= 0) {
        const sourceLines = referenceDetails.map((ref) => {
          const where = ref.notebookName
            ? `笔记「${ref.notebookName}」${
                ref.cellIndex ? `第 ${ref.cellIndex} 个单元` : ""
              }`
            : "原笔记已删除或无来源信息";
          const link =
            ref.notebookId && ref.cellId
              ? `[${ref.title}](/workspace/analysis/?notebook=${ref.notebookId}&cell=${ref.cellId} "跳转到原笔记片段")`
              : ref.title;
          return `- ${link}（${ref.language || "markdown"}）← ${where}`;
        });
        const mdCell = finalCells[mdIndex];
        mdCell.source = `${mdCell.source.replace(/\s*$/, "")}\n\n???+ quote "内容来源"\n    ${sourceLines.join(
          "\n    "
        )}\n`;
      }
    }
    // AI 回合元信息挂到本轮首个单元：单元格内直接对注入的参考做采纳 / 无效反馈。
    if (referenceDetails.length > 0 || (event.agentSteps ?? []).length > 0) {
      finalCells[0] = {
        ...finalCells[0],
        aiRound: {
          clientId: event.clientId ?? "",
          references: referenceDetails.map((ref) => ({
            id: ref.id,
            title: ref.title,
          })),
          steps: event.agentSteps ?? [],
        },
      };
    }
    flushSync(() => {
      mutate((current) => {
        const index = current.cells.findIndex((cell) => cell.id === id);
        const cells = [...current.cells];
        if (index >= 0) cells.splice(index, 1, ...finalCells);
        else cells.push(...finalCells);
        return { ...current, cells };
      });
      const sqlCells = finalCells.filter((cell) => cell.language === "sql");
      if (sqlCells.length > 0) setFocusedCellId(sqlCells[0].id);
    });
    for (const cell of finalCells) {
      if (cell.language === "sql") runCell(cell.id);
    }
  }

  /** 评论由服务端写入，基于最新本地状态同步且不改变保存状态。 */
  function patchCellSilent(
    id: string,
    updater: (cell: NotebookCell) => NotebookCell
  ) {
    editSeqRef.current += 1;
    lastEditRef.current = Date.now();
    setNotebook((previous) =>
      previous
        ? {
            ...previous,
            cells: previous.cells.map((cell) =>
              cell.id === id ? updater(cell) : cell
            ),
          }
        : previous
    );
  }

  function insertCell(
    index: number,
    language: notebooksApi.CellLanguage = "python"
  ) {
    const cell = notebooksApi.newCell(language);
    mutate((current) => {
      const cells = [...current.cells];
      cells.splice(index, 0, cell);
      return { ...current, cells };
    });
    setFocusedCellId(cell.id);
  }

  /** 标题栏语法速查「插入」：写入最近聚焦的 Markdown 单元，没有则新建并立即渲染预览。 */
  function insertSyntaxSnippet(snippet: string) {
    const current = notebookRef.current;
    if (!current || notebookReadOnly) return;
    const withSnippet = (source: string) =>
      source.trim() ? `${source}\n\n${snippet}` : snippet;
    const target =
      current.cells.find(
        (cell) => cell.id === focusedCellId && cell.language === "markdown"
      ) ?? current.cells.find((cell) => cell.language === "markdown");
    if (target) {
      patchCell(target.id, { source: withSnippet(target.source) });
      setMarkdownPreviewTarget({ id: target.id, token: Date.now() });
    } else {
      const cell = notebooksApi.newCell("markdown");
      cell.source = snippet;
      mutate((prev) => ({ ...prev, cells: [...prev.cells, cell] }));
      setMarkdownPreviewTarget({ id: cell.id, token: Date.now() });
    }
    setSyntaxOpen(false);
  }

  function removeCell(index: number) {
    if (!notebook || notebook.cells.length <= 1) {
      toast.error("至少保留一个单元");
      return;
    }
    mutate((current) => ({
      ...current,
      cells: current.cells.filter((_, i) => i !== index),
    }));
  }

  // 将 from 位置的单元移动到 to 位置：to 是「移动完成后」该单元应处的最终下标。
  // 先移除 from 再直接插入到 target，不做偏移补偿。这样上移 (to=index-1)、
  // 下移 (to=index+1) 与拖动到任意位置 (to=目标下标) 都是同一语义；
  // 旧实现在 from < to 时额外减 1，导致下移一格「移了又移回原位」、拖动下移错位。
  function reorderCell(from: number, to: number) {
    if (!notebook) return;
    const target = Math.max(0, Math.min(notebook.cells.length - 1, to));
    if (from === target) return;
    mutate((current) => {
      const cells = [...current.cells];
      const [moved] = cells.splice(from, 1);
      cells.splice(target, 0, moved);
      return { ...current, cells };
    });
  }

  function duplicateCell(index: number) {
    if (!notebook) return;
    mutate((current) => {
      const source = current.cells[index];
      const copy: NotebookCell = {
        ...source,
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        outputs: [],
        sqlResult: null,
        executionCount: null,
        comments: [],
      };
      const cells = [...current.cells];
      cells.splice(index + 1, 0, copy);
      return { ...current, cells };
    });
  }

  async function addComment(cellId: string, content: string) {
    if (!notebook) return;
    try {
      const comment = await notebooksApi.addNotebookComment(
        notebook.id,
        cellId,
        content
      );
      patchCellSilent(cellId, (cell) => ({
        ...cell,
        comments: [...cell.comments, comment],
      }));
    } catch (error) {
      toast.error(`评论失败：${errMsg(error)}`);
    }
  }

  async function updateComment(
    cellId: string,
    commentId: string,
    content: string
  ) {
    if (!notebook) return;
    try {
      const saved = await notebooksApi.updateNotebookComment(
        notebook.id,
        cellId,
        commentId,
        content
      );
      patchCellSilent(cellId, (cell) => ({
        ...cell,
        comments: cell.comments.map((comment) =>
          comment.id === commentId ? saved : comment
        ),
      }));
    } catch (error) {
      toast.error(`修改评论失败：${errMsg(error)}`);
    }
  }

  async function deleteComment(cellId: string, commentId: string) {
    if (!notebook) return;
    try {
      await notebooksApi.deleteNotebookComment(notebook.id, cellId, commentId);
      patchCellSilent(cellId, (cell) => ({
        ...cell,
        comments: cell.comments.filter((comment) => comment.id !== commentId),
      }));
    } catch (error) {
      toast.error(`删除评论失败：${errMsg(error)}`);
    }
  }

  /** 真正执行一个单元；调用方保证同一时刻只有一个执行在进行。 */
  async function executeCell(cellId: string) {
    const current = notebookRef.current;
    const cell = current?.cells.find((item) => item.id === cellId);
    if (!current || !cell || cell.language === "markdown" || cell.language === "media") return;
    if (!cell.source.trim()) {
      toast.error("单元内容为空，请先输入代码");
      return;
    }

    const controller = new AbortController();
    runAbortRef.current = controller;

    try {
      if (cell.language === "sql") {
        // 数据源解析顺序：单元数据源 → 笔记默认数据源 → 第一个 Impala 连接 →
        // 第一个 Hive 连接（已启用连接中自动兜底，笔记默认未配置时开箱即用）。
        const dataSourceId =
          cell.dataSourceId ||
          current.defaultDataSourceId ||
          dataSources.find((source) => source.type === "impala")?.id ||
          dataSources.find((source) => source.type === "hive")?.id;
        if (!dataSourceId) {
          toast.error("请先在笔记设置中选择 SQL 数据源，或为该单元选择数据源");
          return;
        }
        // 重跑前清空旧结果与状态，避免本次执行期间残留上次的执行结果。
        patchCell(cellId, { sqlResult: null });
        const result = await notebooksApi.runSql(
          dataSourceId,
          cell.source,
          true,
          cell.unlimitedRows === true,
          controller.signal
        );
        if (controller.signal.aborted) return;
        patchCell(cellId, { sqlResult: result });
        if (cell.aiGenerated) notifyAiExecution(result.ok ? "success" : "error");
        if (!result.ok) toast.error(`SQL 执行失败：${result.error?.message ?? "未知错误"}`);
        return;
      }

      const d = new Date();
      const pad = (n: number, width = 2) => String(n).padStart(width, "0");
      const liveStartedAt = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
      // 重跑前清空旧输出、执行计数与时长，避免旧进度条与上次运行状态残留。
      patchCell(cellId, {
        outputs: [],
        executionCount: null,
        startedAt: undefined,
        durationMs: undefined,
      });
      // 流式输出仅更新视图，不触碰 editSeq / 自动保存；执行结束后由 patchCell 一次性落盘最终结果。
      const result = await notebooksApi.runPythonStream(
        current.id,
        cell.source,
        (name, text) => {
          if (controller.signal.aborted) return;
          setNotebook((previous) =>
            previous
              ? {
                  ...previous,
                  cells: previous.cells.map((item) => {
                    if (item.id !== cellId) return item;
                    const outputs = [...item.outputs];
                    const last = outputs[outputs.length - 1];
                    if (last?.output_type === "stream" && last.name === name) {
                      outputs[outputs.length - 1] = {
                        ...last,
                        text: (last.text ?? "") + text,
                      };
                    } else {
                      outputs.push({ output_type: "stream", name, text });
                    }
                    return {
                      ...item,
                      outputs,
                      startedAt: item.startedAt ?? liveStartedAt,
                    };
                  }),
                }
              : previous
          );
        },
        controller.signal
      );
      if (controller.signal.aborted) return;
      const stopped = result.outputs.some(
        (output) => output.output_type === "error" && output.ename === "KeyboardInterrupt"
      );
      patchCell(cellId, {
        outputs: result.outputs,
        executionCount: result.execution_count,
        startedAt: result.started_at,
        durationMs: result.duration_ms,
      });
      if (cell.aiGenerated) {
        notifyAiExecution(
          result.outputs.some((output) => output.output_type === "error")
            ? "error"
            : "success"
        );
      }
      if (stopped) toast.info("已停止运行");
    } catch (error) {
      if (!controller.signal.aborted) toast.error(errMsg(error));
    } finally {
      if (runAbortRef.current === controller) runAbortRef.current = null;
    }
  }

  /** 取出队首执行，结束后自动推进下一个；保证单元严格串行。 */
  function pumpQueue() {
    if (runningRef.current) return;
    const next = runQueueRef.current.shift();
    if (!next) {
      setQueuedIds([]);
      return;
    }
    runningRef.current = next;
    setQueuedIds([...runQueueRef.current]);
    setRunningId(next);
    void executeCell(next).finally(() => {
      runningRef.current = null;
      setRunningId(null);
      pumpQueue();
    });
  }

  /**
   * SQL 单元右键「添加到数据字典」：按该单元（或笔记默认）的数据源，一键把 `库.表` 导入数据字典。
   * 数据源解析与运行 SQL 一致；导入期间按钮 / 菜单防重入。
   */
  async function addToDictionary(cellId: string, qualifiedName: string) {
    if (importingDictionary) return;
    const dot = qualifiedName.indexOf(".");
    const databaseName = qualifiedName.slice(0, dot);
    const tableName = qualifiedName.slice(dot + 1);
    const current = notebookRef.current;
    const cell = current?.cells.find((item) => item.id === cellId);
    // 与运行 SQL 相同的解析顺序：单元数据源 → 笔记默认数据源 → 第一个 Impala / Hive 连接兜底
    const resolved =
      cell?.dataSourceId ||
      current?.defaultDataSourceId ||
      dataSources.find((s) => s.type === "impala" || s.type === "hive")?.id;
    if (!resolved) {
      toast.error("请先在笔记设置中选择 SQL 数据源，再添加到数据字典");
      return;
    }
    setImportingDictionary(true);
    try {
      const created = await importDictionaryTable({
        data_source_id: resolved,
        database_name: databaseName,
        table_name: tableName,
      });
      toast.success(
        `已添加到数据字典：${qualifiedName}（${created.fieldCount} 个字段、${created.partitionCount} 个分区）`
      );
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setImportingDictionary(false);
    }
  }

  function runCell(cellId: string) {
    if (!notebook) return;
    if (runningRef.current === cellId || runQueueRef.current.includes(cellId)) return;
    runQueueRef.current.push(cellId);
    setQueuedIds([...runQueueRef.current]);
    pumpQueue();
  }

  /** 自上而下按文档顺序串行运行所有代码单元（跳过 Markdown 与媒体）。 */
  function runAllCells() {
    const current = notebookRef.current;
    if (!current) return;
    for (const cell of current.cells) {
      if (cell.language === "markdown" || cell.language === "media") continue;
      runCell(cell.id);
    }
  }

  /** 中止整批运行：清空排队单元并中断当前正在执行的单元。 */
  function stopAllCells() {
    runQueueRef.current = [];
    setQueuedIds([]);
    if (runningRef.current) void stopCell(runningRef.current);
  }

  async function stopCell(cellId: string) {
    // 排队中的单元直接移出队列，无需后端中断。
    if (runQueueRef.current.includes(cellId)) {
      runQueueRef.current = runQueueRef.current.filter((id) => id !== cellId);
      setQueuedIds([...runQueueRef.current]);
      return;
    }
    if (runningRef.current !== cellId) return;
    runAbortRef.current?.abort();
    const current = notebookRef.current;
    const cell = current?.cells.find((item) => item.id === cellId);
    if (current && cell?.language !== "sql") {
      try {
        await notebooksApi.interruptPython(current.id);
      } catch (error) {
        toast.error(`停止失败：${errMsg(error)}`);
      }
    }
  }

  function openAiAssistant(cell: NotebookCell) {
    // 切到 AI 标签、聚焦输入框；已引用时再次点击则取消引用，否则插入/更新引用芯片。
    setBottomDockTab("ai");
    // 面板隐藏时唤起 AI 输入应自动恢复显示
    setBottomDockHiddenPersisted(false);
    setFocusedCellId(cell.id);
    const token = (aiFocusSeqRef.current += 1);
    const index = notebook?.cells.findIndex((item) => item.id === cell.id) ?? -1;
    const alreadyReferenced = referencedCellIdSet.has(cell.id);
    setAiReferenceRequest({
      token,
      cellId: cell.id,
      reference: alreadyReferenced
        ? null
        : buildCellReference(cell, index >= 0 ? index + 1 : 1),
    });
    setAiFocusToken(token);
  }

  function openSaveReference(cell: NotebookCell) {
    const index = notebook?.cells.findIndex((item) => item.id === cell.id) ?? -1;
    setSaveReferenceTarget({ cell, index: index >= 0 ? index + 1 : 1 });
  }

  function handleBottomTabChange(tab: BottomDockTab) {
    if (tab === "terminal" && terminalSessions.length === 0) {
      openNewTerminal();
      return;
    }
    setBottomDockTab(tab);
  }

  /** 切换底部面板隐藏并持久化（显式写存储，避免与挂载恢复互相覆盖）。 */
  function setBottomDockHiddenPersisted(hidden: boolean) {
    setBottomDockHidden(hidden);
    try {
      window.localStorage.setItem("deepnote.bottomDock.hidden", hidden ? "1" : "0");
    } catch {
      // 存储不可用时仅本次会话生效
    }
  }

  function openNewTerminal() {
    terminalSeqRef.current += 1;
    const id = terminalSeqRef.current;
    setTerminalSessions((prev) => [
      ...prev,
      { id, label: `终端 ${prev.length + 1}` },
    ]);
    setActiveTerminalId(id);
    setBottomDockTab("terminal");
    // 面板隐藏时打开终端应自动恢复显示
    setBottomDockHiddenPersisted(false);
  }

  function closeTerminal(id: number) {
    const remaining = terminalSessions.filter((item) => item.id !== id);
    if (activeTerminalId === id) {
      setActiveTerminalId(remaining[remaining.length - 1]?.id ?? 0);
    }
    if (remaining.length === 0) setBottomDockTab("ai");
    setTerminalSessions(remaining);
  }

  function closeAllTerminals() {
    setTerminalSessions([]);
    setActiveTerminalId(0);
    setBottomDockTab("ai");
  }

  // ------------------------------------------------------------- versions ----
  async function openVersions() {
    if (!notebook) return;
    try {
      setVersions(await notebooksApi.getVersions(notebook.id));
      setVersionsOpen(true);
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  async function saveVersion() {
    if (!notebook) return;
    await flushSave();
    try {
      const result = await notebooksApi.createVersion(notebook.id);
      toast.success(`版本 v${result.version} 已保存`);
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  async function restoreVersion(version: number) {
    if (!notebook) return;
    if (
      !(await confirm({
        title: `恢复到版本 v${version}？`,
        description: "恢复前会自动备份当前内容。",
        confirmText: "恢复",
      }))
    )
      return;
    try {
      const restored = await notebooksApi.restoreVersion(notebook.id, version);
      applyServerNotebook(restored);
      setVersions(await notebooksApi.getVersions(notebook.id));
      await refreshTree();
      toast.success(`已恢复到 v${version}（当前内容已自动备份）`);
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  async function removeVersion(version: number) {
    if (
      !notebook ||
      !(await confirm({
        title: `删除版本快照 v${version}？`,
        description: "删除后不可恢复。",
        confirmText: "删除",
        destructive: true,
      }))
    )
      return;
    try {
      await notebooksApi.deleteVersion(notebook.id, version);
      setVersions(await notebooksApi.getVersions(notebook.id));
      toast.success(`已删除 v${version}`);
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  function dirPath(dirId: number): AnalysisDir[] {
    const path: AnalysisDir[] = [];
    let current = dirId;
    while (current) {
      const dir = tree.dirs.find((item) => item.id === current);
      if (!dir) break;
      path.unshift(dir);
      current = dir.parentId;
    }
    return path;
  }

  /** 笔记所在项目（含任一祖先项目）是否处于归档状态。 */
  function notebookArchived(dirId: number): boolean {
    let current = dirId;
    while (current) {
      const dir = tree.dirs.find((item) => item.id === current);
      if (!dir) break;
      if (dir.archived) return true;
      current = dir.parentId;
    }
    return false;
  }

  async function handlePinDir(dir: AnalysisDir) {
    try {
      if (dir.pinned) await notebooksApi.unpinDir(dir.id);
      else await notebooksApi.pinDir(dir.id);
      await refreshTree();
      toast.success(dir.pinned ? `项目「${dir.name}」已取消置顶` : `项目「${dir.name}」已置顶`);
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  async function handleArchiveDir(dir: AnalysisDir) {
    try {
      await notebooksApi.archiveDir(dir.id);
      await refreshTree();
      toast.success(`项目「${dir.name}」已归档，项目内笔记只读`);
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  async function handleUnarchiveDir(dir: AnalysisDir) {
    try {
      await notebooksApi.unarchiveDir(dir.id);
      await refreshTree();
      // 等树刷新后重取笔记，恢复可编辑状态。
      if (notebook) {
        const fresh = await notebooksApi.getNotebook(notebook.id);
        applyServerNotebook(fresh);
      }
      toast.success(`项目「${dir.name}」已解除归档，可继续编辑`);
    } catch (error) {
      toast.error(errMsg(error));
    }
  }


  const notebookLocked = notebook ? notebookArchived(notebook.dirId) : false;
  const canEditNotebook = notebook ? hasNotebookPermission(notebook, "edit") : false;
  /** 归档或权限不足时整篇只读，但所有可见者仍可评论与运行。 */
  const notebookReadOnly = notebookLocked || !canEditNotebook;
  const readOnlyReason = !canEditNotebook ? "没有编辑权限" : "项目已归档";
  /** 锁定当前笔记的归档项目（自身或最近的归档祖先），用于解除归档。 */
  const lockedByDir = notebook
    ? (dirPath(notebook.dirId)
        .slice()
        .reverse()
        .find((dir) => dir.archived) ?? null)
    : null;
  // 设置里的解释器下拉沿用探测结果；旧笔记若存了当前机器探测不到的路径，补一项避免显示空白。
  const interpreterOptions = kernels.filter((kernel) => kernel.id);
  if (
    settingsDraft.kernel &&
    !interpreterOptions.some((item) => item.id === settingsDraft.kernel)
  ) {
    interpreterOptions.unshift({
      id: settingsDraft.kernel,
      name: settingsDraft.kernel,
      path: settingsDraft.kernel,
      isDefault: "false",
    });
  }
  const widthClass =
    notebook?.widthMode === "wide"
      ? "max-w-6xl"
      : notebook?.widthMode === "full"
        ? ""
        : "max-w-4xl";
  const widthOptions: { value: NotebookWidthMode; label: string }[] = [
    { value: "default", label: "默认" },
    { value: "wide", label: "较宽" },
    { value: "full", label: "全宽" },
  ];
  const tabViews = openTabs
    .map((tab) => ({
      ...tab,
      name:
        [...tree.notebooks, ...sharedNotebooks].find((item) => item.id === tab.id)
          ?.name ?? "未知笔记",
    }))
    .filter((tab) => tab.name !== "未知笔记");
  const dirtyIds =
    saveStatus === "dirty" && activeId !== null ? new Set([activeId]) : new Set<number>();

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-white">
      {confirmDialog}
      <UploadTemplateDialog
        open={uploadTemplateOpen}
        onOpenChange={setUploadTemplateOpen}
        defaultNotebookId={notebook?.id}
      />
      <NotebookShareDialog
        open={shareOpen}
        onOpenChange={setShareOpen}
        notebook={shareTarget}
        onSaved={() => void refreshTree()}
      />
      <NotebookSidebar
        dirs={tree.dirs}
        notebooks={tree.notebooks}
        sharedNotebooks={sharedNotebooks}
        activeId={activeId}
        activeDirId={activeDirId}
        expandedDirs={expandedDirs}
        width={sidebarWidth}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((value) => !value)}
        onWidthChange={setSidebarWidth}
        onToggleDir={toggleDir}
        onCollapseAllDirs={() => setExpandedDirs(new Set())}
        onSelectDir={(id) => {
          setActiveDirId(id);
          if (!expandedDirs.has(id)) toggleDir(id);
        }}
        onSelectNotebook={selectNotebook}
        onCreateDir={createDir}
        onCreateNotebook={createNotebookItem}
        onRenameDir={renameDir}
        onDeleteDir={deleteDir}
        onRenameNotebook={renameNotebook}
        onDuplicateNotebook={(notebook) => void duplicateNotebookItem(notebook)}
        onDeleteNotebook={deleteNotebookItem}
        onShareNotebook={(notebook) => void openShareDialog(notebook)}
        onMoveDir={moveDir}
        onMoveNotebook={moveNotebookItem}
        refreshSignal={treeVersion}
        onRefreshTree={() => void refreshTree()}
        onArchiveDir={(dir) => void handleArchiveDir(dir)}
        onUnarchiveDir={(dir) => void handleUnarchiveDir(dir)}
        onPinDir={(dir) => void handlePinDir(dir)}
        onUnpinDir={(dir) => void handlePinDir(dir)}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto whitespace-nowrap border-b border-slate-100 px-4 text-xs text-slate-500">
          {notebook && (
            <>
              {dirPath(notebook.dirId).slice(0, 1).map((dir) => (
                <React.Fragment key={dir.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveDirId(dir.id);
                      setExpandedDirs((previous) => new Set(previous).add(dir.id));
                    }}
                    className="rounded px-1 py-0.5 hover:bg-emerald-50 hover:text-emerald-700"
                  >
                    {dir.name}
                  </button>
                  <ChevronRight className="h-3 w-3 shrink-0 text-slate-300" />
                </React.Fragment>
              ))}
              <span className="px-1 font-medium text-slate-700">{notebook.name}</span>
            </>
          )}
        </div>

        <NotebookTabs
          tabs={tabViews}
          activeId={activeId}
          dirtyIds={dirtyIds}
          onActivate={(id) => void selectNotebook(id)}
          onClose={closeTab}
          onTogglePin={toggleTabPin}
          onCloseLeft={closeTabsLeft}
          onCloseRight={closeTabsRight}
          onCloseOthers={closeTabsOthers}
          onDelete={(id) => {
            const meta = [...tree.notebooks, ...sharedNotebooks].find(
              (item) => item.id === id
            );
            if (meta) void deleteNotebookItem(meta);
          }}
        />

        {notebook ? (
          <>
            <div className="flex h-12 shrink-0 items-center gap-2 border-b border-slate-100 px-4">
              {titleEditing ? (
                <input
                  autoFocus
                  value={titleDraft}
                  onChange={(event) => setTitleDraft(event.target.value)}
                  onBlur={commitTitleEdit}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitTitleEdit();
                    } else if (event.key === "Escape") {
                      setTitleEditing(false);
                    }
                  }}
                  className="h-7 w-56 rounded border border-emerald-300 px-2 text-sm font-semibold text-slate-800 outline-none"
                />
              ) : (
                <h1
                  className="cursor-text truncate text-sm font-semibold text-slate-800"
                  title="双击重命名笔记"
                  onDoubleClick={startTitleEdit}
                >
                  {notebook.name}
                </h1>
              )}
              {notebook.permission === "read" && (
                <Badge
                  variant="outline"
                  className="border-slate-200 bg-slate-100 text-[11px] text-slate-500"
                  title="他人共享的笔记，你只有阅读权限"
                >
                  仅阅读
                </Badge>
              )}
              {notebookLocked && (
                <Badge
                  variant="outline"
                  className="border-slate-200 bg-slate-100 text-[11px] text-slate-500"
                  title="项目已归档：笔记只读，仅可运行"
                >
                  已归档
                </Badge>
              )}
              <span
                className="shrink-0 whitespace-nowrap text-[11px] text-slate-400"
                title={`最后更新于 ${notebook.updatedAt}`}
              >
                更新时间: {formatUpdatedAt(notebook.updatedAt)}
              </span>
              <div className="ml-auto flex items-center gap-0.5">
                <div className="inline-flex h-7 items-center rounded-md border border-slate-200 bg-white">
                  <button
                    type="button"
                    title={
                      runningId || queuedIds.length > 0
                        ? "停止运行"
                        : "运行（自上而下依次运行所有单元格）"
                    }
                    onClick={
                      runningId || queuedIds.length > 0 ? stopAllCells : runAllCells
                    }
                    className={`flex h-full items-center gap-1.5 rounded-l-md px-2.5 text-xs font-medium ${
                      runningId || queuedIds.length > 0
                        ? "text-rose-600 hover:bg-rose-50"
                        : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {runningId || queuedIds.length > 0 ? (
                      <>
                        <Square className="h-3.5 w-3.5" fill="currentColor" /> 停止
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" /> 运行
                      </>
                    )}
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        title="更多运行操作"
                        className="flex h-full items-center rounded-r-md border-l border-slate-200 px-1.5 text-slate-500 hover:bg-slate-50"
                      >
                        <ChevronDown className="h-3.5 w-3.5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-24 min-w-0 text-xs">
                      <DropdownMenuItem
                        onSelect={runAllCells}
                        className="text-emerald-700 focus:text-emerald-700"
                      >
                        <Play className="mr-2 h-3.5 w-3.5" /> 运行
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={async () => {
                          if (runningId || runQueueRef.current.length > 0) {
                            toast.warning("请先停止正在运行的单元，再重启内核");
                            return;
                          }
                          try {
                            await notebooksApi.restartPython(notebook.id);
                            toast.success("内核已重启，变量已清空");
                          } catch (error) {
                            toast.error(`重启内核失败：${errMsg(error)}`);
                          }
                        }}
                      >
                        <RefreshCw className="mr-2 h-3.5 w-3.5" /> 重启
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-emerald-600"
                  title={notebookReadOnly ? `${readOnlyReason}，不可保存版本` : "保存"}
                  disabled={notebookReadOnly}
                  onClick={saveVersion}
                >
                  <Save className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-slate-500"
                  title="历史版本"
                  onClick={openVersions}
                >
                  <History className="h-4 w-4" />
                </Button>
                <button
                  type="button"
                  title={toolbarExtrasOpen ? "收起更多工具" : "展开更多工具"}
                  aria-label={toolbarExtrasOpen ? "收起更多工具" : "展开更多工具"}
                  aria-expanded={toolbarExtrasOpen}
                  onClick={() => setToolbarExtrasOpen((open) => !open)}
                  className="mx-0.5 flex h-7 w-5 items-center justify-center rounded hover:bg-slate-100"
                >
                  {toolbarExtrasOpen ? (
                    <span className="h-4 w-px bg-slate-200" />
                  ) : (
                    <ArrowLeftFromLine className="h-3.5 w-3.5 text-slate-500" />
                  )}
                </button>
                {toolbarExtrasOpen && (
                  <>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-slate-500"
                      title="Zensical Markdown 语法速查"
                      aria-label="Zensical Markdown 语法速查"
                      onClick={() => setSyntaxOpen(true)}
                    >
                      <BookOpen className="h-4 w-4" />
                    </Button>
                    {notebook.isOwner !== false && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-slate-500"
                        title="访问权限：授权其他用户"
                        onClick={() => {
                          setShareTarget(notebook);
                          setShareOpen(true);
                        }}
                      >
                        <Users className="h-4 w-4" />
                      </Button>
                    )}
                    {can("action:notebookTemplates:create") && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-slate-500"
                        title="上传当前笔记为共享模板"
                        aria-label="上传当前笔记为共享模板"
                        onClick={() => setUploadTemplateOpen(true)}
                      >
                        <Upload className="h-4 w-4" />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-slate-500"
                      title={canEditNotebook ? "笔记设置" : readOnlyReason}
                      disabled={!canEditNotebook}
                      onClick={() => void openSettings()}
                    >
                      <Settings className="h-4 w-4" />
                    </Button>
                  </>
                )}
                {notebookLocked && lockedByDir && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-amber-600"
                    title={`解除「${lockedByDir.name}」的归档以恢复编辑`}
                    onClick={() => void handleUnarchiveDir(lockedByDir)}
                  >
                    <ArchiveRestore className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </div>

            <div className="zm-toc-host flex min-h-0 flex-1">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <div
                  ref={docScrollRef}
                  className="min-h-0 flex-1 overflow-y-auto bg-slate-50/50 px-6 py-3"
                >
                  <div className={`mx-auto ${widthClass}`}>
                    {notebook.cells.map((cell, index) => (
                      <div
                        key={cell.id}
                        id={`nb-cell-${cell.id}`}
                        className="scroll-mt-4"
                      >
                        <CellView
                        cell={cell}
                        notebookId={notebook.id}
                        kernel={notebook.kernel}
                        index={index}
                        total={notebook.cells.length}
                        running={runningId === cell.id}
                        queued={queuedIds.includes(cell.id)}
                        dataSources={dataSources}
                        fontSize={notebook.fontSize}
                        currentUser={user?.name || user?.username || "我"}
                        locked={notebookReadOnly}
                        readOnlyReason={readOnlyReason}
                        previewToken={
                          markdownPreviewTarget?.id === cell.id
                            ? markdownPreviewTarget.token
                            : 0
                        }
                        toc={false}
                        headingPrefix={headingPrefixForCell(cell.id)}
                        availableTags={cellTags}
                        onRenameTag={renameTag}
                        flash={flashCellId === cell.id}
                        onChange={(patch) => patchCell(cell.id, patch)}
                        onInsert={insertCell}
                        onDelete={removeCell}
                        onDuplicate={duplicateCell}
                        onReorder={reorderCell}
                        onRun={() => runCell(cell.id)}
                        onStop={() => void stopCell(cell.id)}
                        onAi={openAiAssistant}
                        onSaveReference={openSaveReference}
                        aiReferenced={referencedCellIdSet.has(cell.id)}
                        onFocus={() => setFocusedCellId(cell.id)}
                        onAddComment={(content) => addComment(cell.id, content)}
                        onUpdateComment={(commentId, content) =>
                          updateComment(cell.id, commentId, content)
                        }
                        onDeleteComment={(commentId) => deleteComment(cell.id, commentId)}
                         dictionaryDatabases={dictionaryDatabases}
                         dictionaryEnabled={canImportDictionary}
                         onAddToDictionary={(name) => void addToDictionary(cell.id, name)}
                        />
                      </div>
                    ))}
                  </div>
                </div>
                <NotebookBottomDock
                  notebookId={notebook.id}
                  activeTab={bottomDockTab}
                  onTabChange={handleBottomTabChange}
                  widthClass={widthClass}
                  aiContent={
                    <NotebookAiInput
                      currentCode={aiTargetCell()?.source ?? ""}
                      language={aiTargetCell()?.language === "sql" ? "sql" : "python"}
                      focusToken={aiFocusToken}
                      referenceRequest={aiReferenceRequest}
                      onReferencedCellsChange={setReferencedCellIds}
                      onAiStreamEvent={handleAiStreamEvent}
                      autoRecall={autoRecall}
                      onAutoRecallChange={setAutoRecall}
                       agenticRecall={agenticRecall}
                       onAgenticRecallChange={setAgenticRecall}
                       dictionaryKnowledge={dictionaryKnowledge}
                       onDictionaryKnowledgeChange={setDictionaryKnowledge}
                      notebookId={notebook.id}
                      executionSignal={aiExecutionSignal}
                      bare
                    />
                  }
                  sessions={terminalSessions}
                  activeId={activeTerminalId}
                  onSelect={setActiveTerminalId}
                  onNew={openNewTerminal}
                  onClose={closeTerminal}
                  onCloseAll={closeAllTerminals}
                  hidden={bottomDockHidden}
                  onHiddenChange={setBottomDockHiddenPersisted}
                />
              </div>
              {(documentToc.length > 0 || cellTags.length > 0) && (
                <div className="hidden shrink-0 sm:block">
                  <ZensicalToc
                    entries={documentToc}
                    scrollRef={docScrollRef}
                    docMode
                    mode={tocMode}
                    open={tocOpen}
                    suppressHover={tocSuppressHover}
                    onModeChange={setTocMode}
                    onOpenChange={setTocOpen}
                    onCollapse={collapseToc}
                    onClearSuppressHover={clearTocSuppressHover}
                    footer={
                      <NotebookTagsPanel
                        cells={notebook.cells}
                        onJump={jumpToCell}
                      />
                    }
                  />
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-slate-400">
            <ChartNoAxesCombined className="h-10 w-10 text-emerald-200" />
            <p className="text-sm font-medium text-slate-500">选择一个笔记开始分析</p>
            <p className="text-xs">或从左侧项目栏新建项目与笔记</p>
          </div>
        )}
      </div>

      <ZensicalSyntaxDialog
        open={syntaxOpen}
        onOpenChange={setSyntaxOpen}
        onInsert={notebookReadOnly ? undefined : insertSyntaxSnippet}
      />

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>笔记设置</DialogTitle>
            <DialogDescription>
              设置 Python 解释器、SQL 数据源、笔记宽度、代码与输出的字体大小；SQL 单元可单独选择数据源，否则使用这里的默认值。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-600">Python 解释器</label>
              <Select
                value={settingsDraft.kernel || "__default__"}
                disabled={notebookLocked || settingsBusy}
                onValueChange={(value) =>
                  setSettingsDraft((draft) => ({
                    ...draft,
                    kernel: value === "__default__" ? "" : value,
                  }))
                }
              >
                <SelectTrigger className="h-auto min-h-11 w-full py-1.5 [&>span]:!line-clamp-none">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-72 w-[min(90vw,600px)] overflow-y-auto">
                  <SelectItem value="__default__" className="text-sm">默认（自动探测）</SelectItem>
                  {interpreterOptions.map((kernel) => (
                    <SelectItem
                      key={kernel.id}
                      value={kernel.id}
                      title={`${kernel.name} — ${kernel.path}`}
                      className="py-2"
                    >
                      <div className="flex min-w-0 flex-col items-start gap-0.5">
                        <span className="text-sm font-medium leading-tight">{kernel.name}</span>
                        <span className="max-w-full truncate font-mono text-[11px] leading-tight text-slate-400">
                          {kernel.path}
                        </span>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-slate-400">切换后下次运行启用新会话，变量不会跨解释器保留。</p>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-600">SQL 数据源</label>
              <Select
                value={String(settingsDraft.defaultDataSourceId)}
                disabled={notebookLocked || settingsBusy}
                onValueChange={(value) =>
                  setSettingsDraft((draft) => ({
                    ...draft,
                    defaultDataSourceId: Number(value),
                  }))
                }
              >
                <SelectTrigger className="h-8 w-full text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-64 overflow-y-auto">
                  <SelectItem value="0">不指定</SelectItem>
                  {dataSources.map((source) => (
                    <SelectItem key={source.id} value={String(source.id)}>
                      <span className="flex items-center gap-1.5">
                        <DataSourceIcon type={source.type} className="size-3.5" />
                        {source.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-600">笔记宽度</label>
              <Select
                value={settingsDraft.widthMode}
                disabled={notebookLocked || settingsBusy}
                onValueChange={(value) =>
                  setSettingsDraft((draft) => ({
                    ...draft,
                    widthMode: value as NotebookWidthMode,
                  }))
                }
              >
                <SelectTrigger className="h-8 w-full text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {widthOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-600">字体大小</label>
              <Select
                value={String(settingsDraft.fontSize)}
                disabled={notebookLocked || settingsBusy}
                onValueChange={(value) =>
                  setSettingsDraft((draft) => ({
                    ...draft,
                    fontSize: Number(value) as NotebookFontSize,
                  }))
                }
              >
                <SelectTrigger className="h-8 w-full text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {NOTEBOOK_FONT_SIZES.map((size) => (
                    <SelectItem key={size} value={String(size)}>
                      {size} px
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-slate-400">应用于代码编辑区与运行输出。</p>
            </div>
            {notebookLocked && (
              <p className="text-xs text-amber-600">项目已归档，解除归档后才能修改设置。</p>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={settingsBusy}
              onClick={() => setSettingsOpen(false)}
            >
              取消
            </Button>
            <Button
              size="sm"
              disabled={!canEditNotebook || settingsBusy}
              onClick={() => void saveSettings()}
            >
              {settingsBusy ? "保存中…" : "保存"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={versionsOpen} onOpenChange={setVersionsOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>版本历史</DialogTitle>
            <DialogDescription>
              版本号自动递增；恢复任一版本前会自动备份当前内容。
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-80 space-y-2 overflow-y-auto">
            {versions.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">暂无版本快照，点击右上角保存版本按钮创建。</p>
            ) : (
              versions.map((version) => (
                <div
                  key={version.version}
                  className="flex items-center gap-2 rounded border border-slate-200 px-3 py-2 text-xs"
                >
                  <span className="font-semibold text-emerald-700">v{version.version}</span>
                  <span className="text-slate-500">{version.createdAt}</span>
                  {version.isAuto && (
                    <Badge variant="outline" className="text-[10px]">自动备份</Badge>
                  )}
                  {version.label && <span className="truncate text-slate-600">{version.label}</span>}
                  <div className="ml-auto flex shrink-0 gap-1">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-6 px-2 text-xs"
                      disabled={!canEditNotebook}
                      title={!canEditNotebook ? readOnlyReason : undefined}
                      onClick={() => restoreVersion(version.version)}
                    >
                      恢复
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-xs text-rose-600"
                      disabled={!canEditNotebook}
                      onClick={() => removeVersion(version.version)}
                    >
                      删除
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
      <ReferenceSaveDialog
        open={saveReferenceTarget !== null}
        onOpenChange={(open) => !open && setSaveReferenceTarget(null)}
        cell={saveReferenceTarget?.cell ?? null}
        cellIndex={saveReferenceTarget?.index ?? 1}
        notebookId={notebook?.id ?? 0}
      />
    </div>
  );
}
