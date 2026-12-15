"use client";

import * as React from "react";
import {
  ChartNoAxesCombined,
  ChevronRight,
  History,
  RefreshCw,
  Save,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import type {
  AnalysisDir,
  KernelOption,
  NotebookCell,
  NotebookDetail,
  NotebookMeta,
  NotebookVersion,
  TreePayload,
} from "@/lib/notebooks";
import { NotebookCell as CellView } from "@/components/notebook-cell";
import { NotebookSidebar } from "@/components/notebook-sidebar";

function errMsg(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const DEFAULT_TREE: TreePayload = { dirs: [], notebooks: [] };

export default function NotebookWorkspace() {
  const { data: session } = useSession();
  const user = session.user;
  const [tree, setTree] = React.useState<TreePayload>(DEFAULT_TREE);
  const [activeId, setActiveId] = React.useState<number | null>(null);
  const [activeDirId, setActiveDirId] = React.useState(0);
  const [notebook, setNotebook] = React.useState<NotebookDetail | null>(null);
  const [saveStatus, setSaveStatus] = React.useState<"saved" | "dirty" | "saving">("saved");
  const [kernels, setKernels] = React.useState<KernelOption[]>([]);
  const [dataSources, setDataSources] = React.useState<DataSourceOption[]>([]);
  const [runningId, setRunningId] = React.useState<string | null>(null);
  const [versionsOpen, setVersionsOpen] = React.useState(false);
  const [versions, setVersions] = React.useState<NotebookVersion[]>([]);
  const [expandedDirs, setExpandedDirs] = React.useState<Set<number>>(new Set());
  const [sidebarWidth, setSidebarWidth] = React.useState(() => {
    if (typeof window === "undefined") return 250;
    const stored = Number(window.localStorage.getItem("deepnote.analysis.sidebarWidth"));
    return stored >= 180 && stored <= 460 ? stored : 250;
  });
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false);

  const notebookRef = React.useRef<NotebookDetail | null>(notebook);
  const statusRef = React.useRef(saveStatus);
  notebookRef.current = notebook;
  statusRef.current = saveStatus;

  const refreshTree = React.useCallback(async () => {
    const data = await notebooksApi.getTree();
    setTree(data);
    return data;
  }, []);

  React.useEffect(() => {
    refreshTree()
      .then((data) => {
        setActiveId((current) =>
          current === null && data.notebooks.length > 0 ? data.notebooks[0].id : current
        );
      })
      .catch((error) => toast.error(errMsg(error)));
    notebooksApi.getKernels().then(setKernels).catch(() => setKernels([]));
    notebooksApi.getSqlDataSources().then(setDataSources).catch(() => setDataSources([]));
  }, [refreshTree]);

  React.useEffect(() => {
    if (activeId === null) {
      setNotebook(null);
      return;
    }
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

  // Debounced autosave: every cell / kernel / name edit is persisted.
  React.useEffect(() => {
    if (!notebook || saveStatus !== "dirty") return;
    const timer = window.setTimeout(async () => {
      const current = notebookRef.current;
      if (!current) return;
      setSaveStatus("saving");
      try {
        const saved = await notebooksApi.saveNotebook(current.id, {
          name: current.name,
          kernel: current.kernel,
          cells: current.cells,
        });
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
    }, 800);
    return () => window.clearTimeout(timer);
  }, [notebook, saveStatus]);

  function mutate(update: (current: NotebookDetail) => NotebookDetail) {
    setNotebook((previous) => (previous ? update(previous) : previous));
    setSaveStatus("dirty");
  }

  async function flushSave() {
    const current = notebookRef.current;
    if (!current || statusRef.current !== "dirty") return;
    try {
      const saved = await notebooksApi.saveNotebook(current.id, {
        name: current.name,
        kernel: current.kernel,
        cells: current.cells,
      });
      setNotebook(saved);
      setSaveStatus("saved");
    } catch (error) {
      toast.error(`保存失败：${errMsg(error)}`);
    }
  }

  // ---------------------------------------------------------------- tree ----
  async function selectNotebook(id: number) {
    if (id === activeId) return;
    await flushSave();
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

  async function createDir(parentId: number) {
    const name = window.prompt("新目录名称", "新建目录");
    if (!name?.trim()) return;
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

  async function renameDir(dir: AnalysisDir) {
    const name = window.prompt("重命名目录", dir.name);
    if (!name?.trim() || name.trim() === dir.name) return;
    try {
      await notebooksApi.updateDir(dir.id, name.trim(), dir.parentId);
      await refreshTree();
      toast.success("目录已重命名");
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  async function deleteDir(dir: AnalysisDir) {
    if (!window.confirm(`删除目录「${dir.name}」？其中的笔记会移动到上级目录。`)) return;
    try {
      await notebooksApi.deleteDir(dir.id);
      if (activeDirId === dir.id) setActiveDirId(dir.parentId);
      await refreshTree();
      toast.success("目录已删除");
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

  async function createNotebookItem(dirId: number) {
    const name = window.prompt("笔记名称", "未命名笔记");
    if (!name?.trim()) return;
    try {
      const created = await notebooksApi.createNotebook(dirId, name.trim());
      if (dirId) setExpandedDirs((previous) => new Set(previous).add(dirId));
      setActiveDirId(dirId);
      await refreshTree();
      setActiveId(created.id);
      toast.success("笔记已创建");
    } catch (error) {
      toast.error(errMsg(error));
    }
  }

  async function renameNotebook(item: NotebookMeta) {
    const name = window.prompt("重命名笔记", item.name);
    if (!name?.trim() || name.trim() === item.name) return;
    if (item.id === activeId && notebook) {
      mutate((current) => ({ ...current, name: name.trim() }));
      await flushSave();
    } else {
      try {
        const current = await notebooksApi.getNotebook(item.id);
        await notebooksApi.saveNotebook(item.id, {
          name: name.trim(),
          kernel: current.kernel,
          cells: current.cells,
        });
      } catch (error) {
        toast.error(errMsg(error));
        return;
      }
    }
    await refreshTree();
    toast.success("笔记已重命名");
  }

  async function deleteNotebookItem(item: NotebookMeta) {
    if (!window.confirm(`删除笔记「${item.name}」？该操作不可撤销。`)) return;
    try {
      await notebooksApi.deleteNotebook(item.id);
      if (activeId === item.id) setActiveId(null);
      await refreshTree();
      toast.success("笔记已删除");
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

  function shiftCell(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || !notebook || target >= notebook.cells.length) return;
    mutate((current) => {
      const cells = [...current.cells];
      [cells[index], cells[target]] = [cells[target], cells[index]];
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
          createdAt: new Date().toLocaleString("zh-CN", { hour12: false }),
        },
      ],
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
    if (cell.language === "sql" && !cell.dataSourceId) {
      toast.error("请先为该 SQL 单元选择数据源");
      return;
    }
    setRunningId(cellId);
    try {
      if (cell.language === "python") {
        const result = await notebooksApi.runPython(notebook.id, cell.source);
        patchCell(cellId, {
          outputs: result.outputs,
          executionCount: result.execution_count,
        });
      } else {
        const result = await notebooksApi.runSql(cell.dataSourceId, cell.source, cell.explain);
        patchCell(cellId, { sqlResult: result });
        if (!result.ok) toast.error(`SQL 执行失败：${result.error?.message ?? "未知错误"}`);
      }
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
    if (!window.confirm(`确认恢复到版本 v${version}？恢复前会自动备份当前内容。`)) return;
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
    if (!notebook || !window.confirm(`删除版本快照 v${version}？`)) return;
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

  const statusLabel =
    saveStatus === "saving" ? "保存中…" : saveStatus === "dirty" ? "编辑中…" : "已保存";
  const statusClass =
    saveStatus === "dirty"
      ? "border-amber-200 bg-amber-50 text-amber-700"
      : saveStatus === "saving"
        ? "border-slate-200 bg-slate-50 text-slate-500"
        : "border-emerald-200 bg-emerald-50 text-emerald-700";

  return (
    <div className="flex h-[calc(100vh-7.5rem)] min-h-[520px] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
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
        onDeleteNotebook={deleteNotebookItem}
        onMoveDir={moveDir}
        onMoveNotebook={moveNotebookItem}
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

        {notebook ? (
          <>
            <div className="flex h-12 shrink-0 items-center gap-2 border-b border-slate-100 px-4">
              <h1 className="truncate text-sm font-semibold text-slate-800">{notebook.name}</h1>
              <Badge variant="outline" className={`text-[11px] ${statusClass}`}>
                {statusLabel}
              </Badge>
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
                  title="保存版本"
                  onClick={saveVersion}
                >
                  <Save className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto bg-slate-50/50 px-6 py-3">
              <div className="mx-auto max-w-4xl">
                {notebook.cells.map((cell, index) => (
                  <CellView
                    key={cell.id}
                    cell={cell}
                    index={index}
                    total={notebook.cells.length}
                    running={runningId === cell.id}
                    showInsert={index > 0}
                    dataSources={dataSources}
                    author={user?.name || user?.username || "我"}
                    onChange={(patch) => patchCell(cell.id, patch)}
                    onInsert={insertCell}
                    onDelete={removeCell}
                    onMove={shiftCell}
                    onRun={() => runCell(cell.id)}
                    onAddComment={(content) => addComment(cell.id, content)}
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
            <p className="text-xs">或从左侧目录栏新建目录与笔记</p>
          </div>
        )}
      </div>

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
