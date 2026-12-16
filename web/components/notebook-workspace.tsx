"use client";

import * as React from "react";
import {
  ArchiveRestore,
  ChartNoAxesCombined,
  ChevronRight,
  History,
  RefreshCw,
  Save,
  Settings,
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSession } from "@/lib/auth";
import type { DataSourceOption } from "@/lib/data-sources";
import * as notebooksApi from "@/lib/notebooks";
import {
  DEFAULT_NOTEBOOK_FONT_SIZE,
  NOTEBOOK_FONT_SIZES,
  errMsg,
  type AnalysisDir,
  type KernelOption,
  type NotebookCell,
  type NotebookDetail,
  type NotebookFontSize,
  type NotebookMeta,
  type NotebookVersion,
  type NotebookWidthMode,
  type TreePayload,
} from "@/lib/notebooks";
import { NotebookCell as CellView } from "@/components/notebook-cell";
import { NotebookSidebar } from "@/components/notebook-sidebar";
import { NotebookTabs, type OpenTab } from "@/components/notebook-tabs";
import { useConfirm } from "@/components/confirm-dialog";
import { DataSourceIcon } from "@/components/data-source-icon";

const DEFAULT_TREE: TreePayload = { dirs: [], notebooks: [] };

/** 鼠标与键盘无操作多久后触发自动保存（毫秒）。 */
const AUTO_SAVE_IDLE_MS = 1_000;

export default function NotebookWorkspace() {
  const { data: session } = useSession();
  const user = session.user;
  const [tree, setTree] = React.useState<TreePayload>(DEFAULT_TREE);
  const [activeId, setActiveId] = React.useState<number | null>(null);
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
  const [runningId, setRunningId] = React.useState<string | null>(null);
  const [versionsOpen, setVersionsOpen] = React.useState(false);
  const [versions, setVersions] = React.useState<NotebookVersion[]>([]);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [settingsBusy, setSettingsBusy] = React.useState(false);
  const [settingsDraft, setSettingsDraft] = React.useState<{
    widthMode: NotebookWidthMode;
    defaultDataSourceId: number;
    fontSize: NotebookFontSize;
  }>({ widthMode: "default", defaultDataSourceId: 0, fontSize: DEFAULT_NOTEBOOK_FONT_SIZE });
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
  const { confirm, confirmDialog } = useConfirm();

  function commitTitleEdit() {
    setTitleEditing(false);
    const name = titleDraft.trim();
    if (!notebook || !name || name === notebook.name) return;
    mutate((current) => ({ ...current, name }));
    void flushSave().then(() => refreshTree());
    toast.success("笔记已重命名");
  }

  function startTitleEdit() {
    if (!notebook) return;
    if (notebookArchived(notebook.dirId)) {
      toast.error("项目已归档，解除归档后才能编辑");
      return;
    }
    setTitleDraft(notebook.name);
    setTitleEditing(true);
  }

  const notebookRef = React.useRef<NotebookDetail | null>(notebook);
  const statusRef = React.useRef(saveStatus);
  const saveChainRef = React.useRef<Promise<unknown>>(Promise.resolve());
  notebookRef.current = notebook;
  statusRef.current = saveStatus;

  /** 所有保存请求串行执行，避免自动保存与设置保存相互覆盖。 */
  function persistNotebook(
    current: NotebookDetail,
    settings?: {
      widthMode?: NotebookWidthMode;
      defaultDataSourceId?: number;
      fontSize?: NotebookFontSize;
    }
  ) {
    const payload = {
      name: current.name,
      kernel: current.kernel,
      cells: current.cells,
      width_mode: settings?.widthMode ?? current.widthMode,
      default_data_source_id:
        settings?.defaultDataSourceId ?? current.defaultDataSourceId,
      font_size: settings?.fontSize ?? current.fontSize,
    };
    const job = saveChainRef.current.then(() =>
      notebooksApi.saveNotebook(current.id, payload)
    );
    saveChainRef.current = job.then(
      () => undefined,
      () => undefined
    );
    return job;
  }

  /** 打开设置弹窗时从服务端最新数据初始化草稿。 */
  async function openSettings() {
    if (!notebook) return;
    setSettingsDraft({
      widthMode: notebook.widthMode,
      defaultDataSourceId: notebook.defaultDataSourceId,
      fontSize: notebook.fontSize,
    });
    setSettingsOpen(true);
    try {
      const fresh = await notebooksApi.getNotebook(notebook.id);
      setSettingsDraft({
        widthMode: fresh.widthMode,
        defaultDataSourceId: fresh.defaultDataSourceId,
        fontSize: fresh.fontSize,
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
    try {
      const saved = await persistNotebook(current, settingsDraft);
      setNotebook(saved);
      setSaveStatus("saved");
      setSettingsOpen(false);
      toast.success("笔记设置已保存");
    } catch (error) {
      toast.error(`保存设置失败：${errMsg(error)}`);
    } finally {
      setSettingsBusy(false);
    }
  }

  const refreshTree = React.useCallback(async () => {
    const data = await notebooksApi.getTree();
    setTree(data);
    setTreeVersion((version) => version + 1);
    return data;
  }, []);

  // 打开的标签（含固定状态）持久化，刷新页面后恢复。
  React.useEffect(() => {
    window.localStorage.setItem("deepnote.analysis.openTabs", JSON.stringify(openTabs));
  }, [openTabs]);

  React.useEffect(() => {
    refreshTree()
      .then((data) => {
        // 清理已被删除 / 移入垃圾箱的笔记标签。
        const validIds = new Set(data.notebooks.map((item) => item.id));
        setOpenTabs((tabs) => tabs.filter((tab) => validIds.has(tab.id)));
        setActiveId((current) => {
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
  }, []);

  React.useEffect(() => {
    if (activeId === null) {
      setNotebook(null);
      setSettingsOpen(false);
      return;
    }
    setSettingsOpen(false);
    notebooksApi
      .getNotebook(activeId)
      .then((data) => {
        setNotebook(data);
        setSaveStatus("saved");
      })
      .catch((error) => toast.error(errMsg(error)));
  }, [activeId]);

  React.useEffect(() => {
    window.localStorage.setItem("deepnote.analysis.sidebarWidth", String(sidebarWidth));
  }, [sidebarWidth]);

  // 自动保存：等待鼠标与键盘无操作 AUTO_SAVE_IDLE_MS 后写盘，编辑过程中不打断。
  const lastActivityRef = React.useRef(Date.now());

  React.useEffect(() => {
    const mark = () => {
      lastActivityRef.current = Date.now();
    };
    const events: Array<keyof WindowEventMap> = [
      "pointerdown",
      "keydown",
      "mousemove",
      "wheel",
    ];
    events.forEach((event) =>
      window.addEventListener(event, mark, { passive: true })
    );
    return () => events.forEach((event) => window.removeEventListener(event, mark));
  }, []);

  React.useEffect(() => {
    if (!notebook || saveStatus !== "dirty") return;
    const timer = window.setInterval(async () => {
      if (Date.now() - lastActivityRef.current < AUTO_SAVE_IDLE_MS) return;
      const current = notebookRef.current;
      if (!current) return;
      setSaveStatus("saving");
      try {
        const saved = await persistNotebook(current);
        setNotebook(saved);
        setSaveStatus("saved");
        setTree((previous) => ({
          ...previous,
          notebooks: previous.notebooks.map((item) =>
            item.id === saved.id ? { ...item, name: saved.name, kernel: saved.kernel } : item
          ),
        }));
      } catch (error) {
        toast.error(`自动保存失败：${errMsg(error)}`);
        setSaveStatus("dirty");
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [notebook, saveStatus]);

  function mutate(update: (current: NotebookDetail) => NotebookDetail) {
    setNotebook((previous) => (previous ? update(previous) : previous));
    setSaveStatus("dirty");
  }

  async function flushSave() {
    const current = notebookRef.current;
    if (!current || statusRef.current !== "dirty") return;
    // 归档项目只读：不允许保存，避免后端 403。
    if (notebookArchived(current.dirId)) return;
    try {
      const saved = await persistNotebook(current);
      setNotebook(saved);
      setSaveStatus("saved");
    } catch (error) {
      toast.error(`保存失败：${errMsg(error)}`);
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

  async function createDir(parentId: number, name: string) {
    if (!name.trim()) return;
    try {
      await notebooksApi.createDir(name.trim(), parentId);
      if (parentId) setExpandedDirs((previous) => new Set(previous).add(parentId));
      setActiveDirId(parentId);
      await refreshTree();
      toast.success("目录已创建");
    } catch (error) {
      toast.error(errMsg(error));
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

  async function deleteNotebookItem(item: NotebookMeta) {
    if (
      !(await confirm({
        title: `删除笔记「${item.name}」？`,
        description: "笔记将移入垃圾箱，10 天后自动清除。",
        confirmText: "移入垃圾箱",
        destructive: true,
      }))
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

  function insertCell(index: number) {
    mutate((current) => {
      const cells = [...current.cells];
      cells.splice(index, 0, notebooksApi.newCell("python"));
      return { ...current, cells };
    });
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

  function addComment(cellId: string, content: string) {
    const cell = notebook?.cells.find((item) => item.id === cellId);
    if (!cell) return;
    const author = user?.name || user?.username || "我";
    patchCell(cellId, {
      comments: [
        ...cell.comments,
        {
          id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
          author,
          content,
          createdAt: new Date().toISOString(),
        },
      ],
    });
  }

  function updateComment(cellId: string, commentId: string, content: string) {
    const cell = notebook?.cells.find((item) => item.id === cellId);
    if (!cell) return;
    patchCell(cellId, {
      comments: cell.comments.map((comment) =>
        comment.id === commentId ? { ...comment, content } : comment
      ),
    });
  }

  function deleteComment(cellId: string, commentId: string) {
    const cell = notebook?.cells.find((item) => item.id === cellId);
    if (!cell) return;
    patchCell(cellId, {
      comments: cell.comments.filter((comment) => comment.id !== commentId),
    });
  }

  async function runCell(cellId: string) {
    if (!notebook) return;
    const cell = notebook.cells.find((item) => item.id === cellId);
    if (!cell) return;
    if (!cell.source.trim()) {
      toast.error("单元内容为空，请先输入代码");
      return;
    }
    if (cell.language === "sql") {
      const dataSourceId = cell.dataSourceId || notebook.defaultDataSourceId;
      if (!dataSourceId) {
        toast.error("请先在笔记设置中选择默认数据源，或为该单元选择数据源");
        return;
      }
      setRunningId(cellId);
      try {
        const result = await notebooksApi.runSql(dataSourceId, cell.source, true);
        patchCell(cellId, { sqlResult: result });
        if (!result.ok) toast.error(`SQL 执行失败：${result.error?.message ?? "未知错误"}`);
      } catch (error) {
        toast.error(errMsg(error));
      } finally {
        setRunningId(null);
      }
      return;
    }
    setRunningId(cellId);
    try {
      const result = await notebooksApi.runPython(notebook.id, cell.source);
      patchCell(cellId, {
        outputs: result.outputs,
        executionCount: result.execution_count,
        startedAt: result.started_at,
        durationMs: result.duration_ms,
      });
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setRunningId(null);
    }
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
      setNotebook(restored);
      setSaveStatus("saved");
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
        setNotebook(fresh);
        setSaveStatus("saved");
      }
      toast.success(`项目「${dir.name}」已解除归档，可继续编辑`);
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  const statusLabel =
    saveStatus === "saving" ? "保存中…" : saveStatus === "dirty" ? "编辑中…" : "已保存";
  const statusClass =
    saveStatus === "dirty"
      ? "border-amber-200 bg-amber-50 text-amber-700"
      : saveStatus === "saving"
        ? "border-slate-200 bg-slate-50 text-slate-500"
        : "border-emerald-200 bg-emerald-50 text-emerald-700";

  const notebookLocked = notebook ? notebookArchived(notebook.dirId) : false;
  /** 锁定当前笔记的归档项目（自身或最近的归档祖先），用于解除归档。 */
  const lockedByDir = notebook
    ? (dirPath(notebook.dirId)
        .slice()
        .reverse()
        .find((dir) => dir.archived) ?? null)
    : null;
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
      name: tree.notebooks.find((item) => item.id === tab.id)?.name ?? "未知笔记",
    }))
    .filter((tab) => tab.name !== "未知笔记");
  const dirtyIds =
    saveStatus === "dirty" && activeId !== null ? new Set([activeId]) : new Set<number>();

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-white">
      {confirmDialog}
      <NotebookSidebar
        dirs={tree.dirs}
        notebooks={tree.notebooks}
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
          <button
            type="button"
            onClick={() => setActiveId(null)}
            className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-emerald-50 hover:text-emerald-700"
          >
            <ChartNoAxesCombined className="h-3.5 w-3.5 text-emerald-600" />
            数据分析
          </button>
          {notebook &&
            dirPath(notebook.dirId).map((dir) => (
              <React.Fragment key={dir.id}>
                <ChevronRight className="h-3 w-3 shrink-0 text-slate-300" />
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
              </React.Fragment>
            ))}
          {notebook && (
            <>
              <ChevronRight className="h-3 w-3 shrink-0 text-slate-300" />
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
              <Badge variant="outline" className={`text-[11px] ${statusClass}`}>
                {statusLabel}
              </Badge>
              {notebookLocked && (
                <Badge
                  variant="outline"
                  className="border-slate-200 bg-slate-100 text-[11px] text-slate-500"
                  title="项目已归档：笔记只读，仅可运行"
                >
                  已归档
                </Badge>
              )}
              <Select
                value={notebook.kernel || "__default__"}
                onValueChange={(value) =>
                  mutate((current) => ({
                    ...current,
                    kernel: value === "__default__" ? "" : value,
                  }))
                }
              >
                <SelectTrigger className="h-7 w-[180px] border-slate-200 text-xs" title="选择 Python 内核">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__default__">默认（自动探测）</SelectItem>
                  {kernels
                    .filter((kernel) => kernel.id)
                    .map((kernel) => (
                      <SelectItem key={kernel.id} value={kernel.id} title={kernel.path}>
                        {kernel.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <div className="ml-auto flex items-center gap-0.5">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-slate-500"
                  title="笔记设置"
                  onClick={() => void openSettings()}
                >
                  <Settings className="h-4 w-4" />
                </Button>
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
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-slate-500"
                  title="重新加载笔记"
                  onClick={async () => {
                    await flushSave();
                    const data = await notebooksApi.getNotebook(notebook.id);
                    setNotebook(data);
                    setSaveStatus("saved");
                  }}
                >
                  <RefreshCw className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-slate-500"
                  title="版本历史"
                  onClick={openVersions}
                >
                  <History className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-emerald-600"
                  title={notebookLocked ? "项目已归档，不可保存版本" : "保存版本"}
                  disabled={notebookLocked}
                  onClick={saveVersion}
                >
                  <Save className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto bg-slate-50/50 px-6 py-3">
              <div className={`mx-auto ${widthClass}`}>
                {notebook.cells.map((cell, index) => (
                  <CellView
                    key={cell.id}
                    cell={cell}
                    index={index}
                    total={notebook.cells.length}
                    running={runningId === cell.id}
                    dataSources={dataSources}
                    fontSize={notebook.fontSize}
                    currentUser={user?.name || user?.username || "我"}
                    locked={notebookLocked}
                    onChange={(patch) => patchCell(cell.id, patch)}
                    onInsert={insertCell}
                    onDelete={removeCell}
                    onDuplicate={duplicateCell}
                    onReorder={reorderCell}
                    onRun={() => runCell(cell.id)}
                    onAddComment={(content) => addComment(cell.id, content)}
                    onUpdateComment={(commentId, content) =>
                      updateComment(cell.id, commentId, content)
                    }
                    onDeleteComment={(commentId) => deleteComment(cell.id, commentId)}
                  />
                ))}
              </div>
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

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>笔记设置</DialogTitle>
            <DialogDescription>
              设置笔记宽度、代码与输出的字体大小、默认数据源；SQL 单元可单独选择数据源，否则使用这里的默认值。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-1">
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
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-600">默认数据源</label>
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
              disabled={notebookLocked || settingsBusy}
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
                      disabled={notebookLocked}
                      title={notebookLocked ? "项目已归档，不可恢复版本" : undefined}
                      onClick={() => restoreVersion(version.version)}
                    >
                      恢复
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-xs text-rose-600"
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
    </div>
  );
}
