"use client";

import * as React from "react";
import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  Copy,
  CopyMinus,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  Layers,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  PinOff,
  RotateCcw,
  Search,
  Share2,
  Trash2,
  Users,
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
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  duplicateNotebook,
  emptyTrash,
  errMsg,
  getTrash,
  purgeDir,
  purgeNotebook,
  requestNotebookPermission,
  restoreDir,
  restoreNotebook,
  type RequestablePermission,
  type SharedNotebook,
  type TrashPayload,
} from "@/lib/notebooks";
import type {
  AnalysisDir,
  NotebookMeta,
  NotebookPermission,
} from "@/lib/notebooks";
import {
  PERMISSION_LABELS,
  PERMISSION_RANK,
} from "@/lib/notebooks";
import { useConfirm } from "@/components/confirm-dialog";
import { useSession } from "@/lib/auth";

/** 垃圾箱保留天数（与后端 TRASH_RETENTION_DAYS 一致）。 */
const TRASH_RETENTION_DAYS = 10;

function daysLeft(deletedAt: string): number {
  const elapsed = Date.now() - new Date(deletedAt).getTime();
  const remain = TRASH_RETENTION_DAYS - elapsed / 86_400_000;
  return Math.max(1, Math.ceil(remain));
}

/** deletedAt（ISO）→「12-16 11:21」 */
function deletedTime(deletedAt: string): string {
  const date = new Date(deletedAt);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 自己的笔记不带 permission 字段，视为拥有最高权限。 */
function notebookCan(
  notebook: NotebookMeta,
  level: NotebookPermission
): boolean {
  if (!notebook.permission) return true;
  return PERMISSION_RANK[notebook.permission] >= PERMISSION_RANK[level];
}

function isOwnNotebook(notebook: NotebookMeta): boolean {
  return !notebook.permission;
}

function TrashDialog({
  open,
  onOpenChange,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 任一操作成功后刷新目录树；弹窗保持打开以显示最新列表。 */
  onChanged: () => void;
}) {
  const [data, setData] = React.useState<TrashPayload>({ dirs: [], notebooks: [] });
  const [busy, setBusy] = React.useState(false);
  const { confirm, confirmDialog } = useConfirm();

  const load = React.useCallback(() => {
    getTrash()
      .then(setData)
      .catch((error) => toast.error(errMsg(error)));
  }, []);

  React.useEffect(() => {
    if (open) load();
  }, [open, load]);

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      load();
      onChanged();
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setBusy(false);
    }
  }

  const totalCount = data.dirs.length + data.notebooks.length;

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>垃圾箱</DialogTitle>
          <DialogDescription>
            删除的目录与笔记在此保留 {TRASH_RETENTION_DAYS} 天，到期后自动清除。
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-80 space-y-1 overflow-y-auto rounded-md border border-slate-100 p-2">
          {totalCount === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">垃圾箱是空的</p>
          ) : (
            <>
              {data.dirs.map((dir) => (
                <div
                  key={`dir-${dir.id}`}
                  className="flex items-center gap-2 rounded px-2 py-1.5 text-[13px] hover:bg-slate-50"
                >
                  <Folder className="h-4 w-4 shrink-0 text-amber-500" />
                  <span className="min-w-0 flex-1 truncate text-slate-700">{dir.name}</span>
                  <span
                    className="shrink-0 text-[11px] text-slate-400"
                    title={`删除于 ${new Date(dir.deletedAt).toLocaleString("zh-CN", { hour12: false })}`}
                  >
                    {deletedTime(dir.deletedAt)}
                  </span>
                  <span className="w-16 shrink-0 text-right text-[11px] text-slate-400">
                    {daysLeft(dir.deletedAt)} 天后清除
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    title="恢复"
                    disabled={busy}
                    onClick={() =>
                      run(() => restoreDir(dir.id), `项目「${dir.name}」已恢复`)
                    }
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    title="彻底删除"
                    disabled={busy}
                    onClick={async () => {
                      if (
                        !(await confirm({
                          title: `彻底删除项目「${dir.name}」？`,
                          description: "目录及其全部内容将被永久删除，该操作不可恢复。",
                          confirmText: "彻底删除",
                          destructive: true,
                        }))
                      )
                        return;
                      run(() => purgeDir(dir.id), `项目「${dir.name}」已彻底删除`);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
              {data.notebooks.map((notebook) => (
                <div
                  key={`note-${notebook.id}`}
                  className="flex items-center gap-2 rounded px-2 py-1.5 text-[13px] hover:bg-slate-50"
                >
                  <FileCode2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span className="min-w-0 flex-1 truncate text-slate-700">
                    {notebook.name}
                  </span>
                  <span
                    className="shrink-0 text-[11px] text-slate-400"
                    title={`删除于 ${new Date(notebook.deletedAt).toLocaleString("zh-CN", { hour12: false })}`}
                  >
                    {deletedTime(notebook.deletedAt)}
                  </span>
                  <span className="w-16 shrink-0 text-right text-[11px] text-slate-400">
                    {daysLeft(notebook.deletedAt)} 天后清除
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    title="恢复"
                    disabled={busy}
                    onClick={() =>
                      run(
                        () => restoreNotebook(notebook.id),
                        `笔记「${notebook.name}」已恢复`
                      )
                    }
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    title="彻底删除"
                    disabled={busy}
                    onClick={async () => {
                      if (
                        !(await confirm({
                          title: `彻底删除笔记「${notebook.name}」？`,
                          description: "笔记及其版本快照将被永久删除，该操作不可恢复。",
                          confirmText: "彻底删除",
                          destructive: true,
                        }))
                      )
                        return;
                      run(
                        () => purgeNotebook(notebook.id),
                        `笔记「${notebook.name}」已彻底删除`
                      );
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={busy || totalCount === 0}
            onClick={async () => {
              if (
                !(await confirm({
                  title: "清空垃圾箱？",
                  description: "其中全部内容将被彻底删除且不可恢复。",
                  confirmText: "清空",
                  destructive: true,
                }))
              )
                return;
              run(emptyTrash, "垃圾箱已清空");
            }}
          >
            清空垃圾箱
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {confirmDialog}
  </>
  );
}

interface SidebarProps {
  dirs: AnalysisDir[];
  notebooks: NotebookMeta[];
  sharedNotebooks: SharedNotebook[];
  activeId: number | null;
  activeDirId: number;
  expandedDirs: Set<number>;
  width: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onWidthChange: (width: number) => void;
  onToggleDir: (id: number) => void;
  onCollapseAllDirs: () => void;
  onSelectDir: (id: number) => void;
  onSelectNotebook: (id: number) => void;
  /** 创建项目；返回是否成功（void 视为成功），供弹窗决定关闭还是保留。 */
  onCreateDir: (
    parentId: number,
    name: string,
    description: string
  ) => Promise<boolean> | void;
  onCreateNotebook: (dirId: number, name: string) => void;
  onRenameDir: (dir: AnalysisDir, name: string) => void;
  onDeleteDir: (dir: AnalysisDir) => void;
  onArchiveDir: (dir: AnalysisDir) => void;
  onUnarchiveDir: (dir: AnalysisDir) => void;
  onPinDir: (dir: AnalysisDir) => void;
  onUnpinDir: (dir: AnalysisDir) => void;
  onRenameNotebook: (notebook: NotebookMeta, name: string) => void;
  onDuplicateNotebook: (notebook: NotebookMeta) => void;
  onDeleteNotebook: (notebook: NotebookMeta) => void;
  onShareNotebook: (notebook: NotebookMeta) => void;
  onMoveDir: (dirId: number, parentId: number) => void;
  onMoveNotebook: (notebookId: number, dirId: number) => void;
  /** 每次目录树变化时递增，用于刷新垃圾箱计数。 */
  refreshSignal: number;
  onRefreshTree: () => void;
}

/** 行内新建仅用于笔记；项目新建走 Dialog（createDirOpen）。 */
type CreatingState = { parentId: number } | null;
type EditingState = { kind: "dir" | "note"; id: number } | null;

function InlineNameInput({
  initialValue,
  placeholder,
  onCommit,
  onCancel,
}: {
  initialValue: string;
  placeholder: string;
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = React.useState(initialValue);
  const committedRef = React.useRef(false);

  function commit() {
    if (committedRef.current) return;
    committedRef.current = true;
    const name = value.trim();
    if (!name || name === initialValue) onCancel();
    else onCommit(name);
  }

  return (
    <input
      autoFocus
      value={value}
      placeholder={placeholder}
      onChange={(event) => setValue(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        } else if (event.key === "Escape") {
          committedRef.current = true;
          onCancel();
        }
      }}
      onBlur={commit}
      className="h-6 min-w-0 flex-1 rounded border border-emerald-300 bg-white px-1.5 text-[13px] outline-none"
    />
  );
}

export function NotebookSidebar(props: SidebarProps) {
  const { can } = useSession();
  const {
    dirs,
    notebooks,
    sharedNotebooks,
    activeId,
    activeDirId,
    expandedDirs,
    width,
    collapsed,
    onToggleCollapse,
    onWidthChange,
    onToggleDir,
    onCollapseAllDirs,
    onSelectDir,
    onSelectNotebook,
    onCreateDir,
    onCreateNotebook,
    onRenameDir,
    onDeleteDir,
    onArchiveDir,
    onUnarchiveDir,
    onPinDir,
    onUnpinDir,
    onRenameNotebook,
    onDuplicateNotebook,
    onDeleteNotebook,
    onShareNotebook,
    onMoveDir,
    onMoveNotebook,
    refreshSignal,
    onRefreshTree,
  } = props;
  const [dropTarget, setDropTarget] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState<CreatingState>(null);
  // 新建项目弹窗：名称、描述、提交中状态；提交失败时保留弹窗让用户改名。
  const [createDirOpen, setCreateDirOpen] = React.useState(false);
  const [createDirName, setCreateDirName] = React.useState("");
  const [createDirDesc, setCreateDirDesc] = React.useState("");
  const [createDirBusy, setCreateDirBusy] = React.useState(false);
  const [editing, setEditing] = React.useState<EditingState>(null);
  const [trashOpen, setTrashOpen] = React.useState(false);
  const [trashCount, setTrashCount] = React.useState(0);
  const [search, setSearch] = React.useState("");
  const [archivedOpen, setArchivedOpen] = React.useState(false);
  const [sharedOpen, setSharedOpen] = React.useState(true);
  const [openMenuKey, setOpenMenuKey] = React.useState<string | null>(null);
  const [requestTarget, setRequestTarget] = React.useState<{
    notebook: SharedNotebook;
    permission: RequestablePermission;
  } | null>(null);
  const [requestMessage, setRequestMessage] = React.useState("");
  const [requestBusy, setRequestBusy] = React.useState(false);

  const query = search.trim().toLowerCase();
  const isSearching = query.length > 0;

  /** 搜索过滤：项目名 / 项目描述匹配 → 显示项目全部内容；笔记名匹配 → 只显示该笔记；均保留祖先链。 */
  const { filteredDirs, filteredNotebooks } = React.useMemo(() => {
    if (!isSearching) return { filteredDirs: dirs, filteredNotebooks: notebooks };
    const keep = new Set<number>();
    const matchedDirIds = new Set<number>();
    for (const dir of dirs) {
      if (
        dir.name.toLowerCase().includes(query) ||
        dir.description.toLowerCase().includes(query)
      ) {
        keep.add(dir.id);
        matchedDirIds.add(dir.id);
      }
    }
    for (const notebook of notebooks) {
      if (notebook.name.toLowerCase().includes(query)) keep.add(notebook.dirId);
    }
    const byId = new Map(dirs.map((dir) => [dir.id, dir]));
    for (const id of [...keep]) {
      let parentId = byId.get(id)?.parentId ?? 0;
      while (parentId && !keep.has(parentId) && byId.has(parentId)) {
        keep.add(parentId);
        parentId = byId.get(parentId)!.parentId;
      }
    }
    return {
      filteredDirs: dirs.filter((dir) => keep.has(dir.id)),
      filteredNotebooks: notebooks.filter(
        (notebook) =>
          notebook.name.toLowerCase().includes(query) ||
          matchedDirIds.has(notebook.dirId)
      ),
    };
  }, [dirs, notebooks, isSearching, query]);

  /** 归档子树：显式归档的项目及其所有后代（含其中的笔记）。 */
  const archivedScopes = React.useMemo(() => {
    const roots = new Set<number>(
      filteredDirs.filter((dir) => dir.archived).map((dir) => dir.id)
    );
    const ids = new Set<number>(roots);
    let changed = true;
    while (changed) {
      changed = false;
      for (const dir of filteredDirs) {
        if (ids.has(dir.parentId) && !ids.has(dir.id)) {
          ids.add(dir.id);
          changed = true;
        }
      }
    }
    return {
      ids,
      rootCount: roots.size,
      activeDirs: filteredDirs.filter((dir) => !ids.has(dir.id)),
      activeNotebooks: filteredNotebooks.filter(
        (note) => !ids.has(note.dirId)
      ),
      // 归档根可能挂在普通项目下，改写为 parentId=0 以便从归档分组顶部渲染。
      archivedDirs: filteredDirs
        .filter((dir) => ids.has(dir.id))
        .map((dir) => (roots.has(dir.id) ? { ...dir, parentId: 0 } : dir)),
      archivedNotebooks: filteredNotebooks.filter((note) =>
        ids.has(note.dirId)
      ),
    };
  }, [filteredDirs, filteredNotebooks]);

  const filteredShared = React.useMemo(() => {
    if (!isSearching) return sharedNotebooks;
    return sharedNotebooks.filter(
      (note) =>
        note.name.toLowerCase().includes(query) ||
        note.ownerName.toLowerCase().includes(query)
    );
  }, [sharedNotebooks, isSearching, query]);

  React.useEffect(() => {
    getTrash()
      .then((data) =>
        setTrashCount(data.dirs.length + data.notebooks.length)
      )
      .catch(() => setTrashCount(0));
  }, [refreshSignal]);

  function handleTrashChanged() {
    onRefreshTree();
  }

  function openRequestDialog(
    notebook: SharedNotebook,
    permission: RequestablePermission
  ) {
    setRequestMessage("");
    setRequestTarget({ notebook, permission });
  }

  async function submitRequest() {
    if (!requestTarget || requestBusy) return;
    setRequestBusy(true);
    try {
      await requestNotebookPermission(
        requestTarget.notebook.id,
        requestTarget.permission,
        requestMessage
      );
      toast.success("申请已提交，等待所有者处理");
      setRequestTarget(null);
      setRequestMessage("");
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setRequestBusy(false);
    }
  }

  function beginCreateNote(parentId: number) {
    setEditing(null);
    setCreating({ parentId });
    if (parentId && !expandedDirs.has(parentId)) onToggleDir(parentId);
  }

  /** 新建项目：弹窗输入名称与描述（项目仅创建在根目录）。 */
  function openCreateDir() {
    setEditing(null);
    setCreating(null);
    setCreateDirName("");
    setCreateDirDesc("");
    setCreateDirOpen(true);
  }

  async function submitCreateDir() {
    const name = createDirName.trim();
    if (!name || createDirBusy) return;
    setCreateDirBusy(true);
    try {
      const ok = (await onCreateDir(0, name, createDirDesc)) ?? true;
      if (ok) setCreateDirOpen(false);
      else setCreateDirName(name);
    } finally {
      setCreateDirBusy(false);
    }
  }

  function startResize(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    const move = (e: MouseEvent) =>
      onWidthChange(
        Math.min(460, Math.max(180, startWidth + e.clientX - startX))
      );
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  }

  function handleDrop(
    event: React.DragEvent<HTMLElement>,
    targetDirId: number,
    targetKey: string
  ) {
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(null);
    const raw = event.dataTransfer.getData("text/plain");
    if (!raw) return;
    try {
      const payload = JSON.parse(raw) as { kind: "dir" | "note"; id: number };
      if (payload.kind === "note") {
        if (payload.id !== targetDirId) onMoveNotebook(payload.id, targetDirId);
      } else if (payload.kind === "dir" && payload.id !== targetDirId) {
        onMoveDir(payload.id, targetDirId);
      }
    } catch {
      // Ignore foreign drag payloads.
    }
  }

  function renderLevel(
    parentId: number,
    depth: number,
    scopeDirs = filteredDirs,
    scopeNotebooks = filteredNotebooks,
    archivedScope = false
  ): React.ReactNode {
    const childDirs = scopeDirs
      .filter((dir) => dir.parentId === parentId)
      .sort(
        (a, b) =>
          Number(b.pinned) - Number(a.pinned) ||
          Number(a.archived) - Number(b.archived) ||
          a.sortOrder - b.sortOrder ||
          a.id - b.id
      );
    const childNotebooks = scopeNotebooks
      .filter((notebook) => notebook.dirId === parentId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

    return (
      <>
        {childDirs.map((dir) => {
          const open = isSearching || expandedDirs.has(dir.id);
          const key = `dir-${dir.id}`;
          const isEditing =
            editing?.kind === "dir" && editing.id === dir.id;
          return (
            <div key={dir.id}>
              <div
                draggable={!isEditing}
                onDragStart={(event) =>
                  event.dataTransfer.setData(
                    "text/plain",
                    JSON.stringify({ kind: "dir", id: dir.id })
                  )
                }
                onDragOver={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setDropTarget(key);
                }}
                onDragLeave={() => setDropTarget(null)}
                onDrop={(event) => handleDrop(event, dir.id, key)}
                onClick={() => {
                  onSelectDir(dir.id);
                  if (!open) onToggleDir(dir.id);
                }}
                className={`group flex cursor-pointer items-center gap-1 rounded-md py-1.5 pr-1 text-[13px] ${
                  activeDirId === dir.id && activeId === null
                    ? dir.pinned
                      ? "bg-orange-100 text-orange-800"
                      : "bg-emerald-50 text-emerald-700"
                    : dir.pinned
                      ? "bg-orange-50 text-orange-800 hover:bg-orange-100"
                      : dir.archived
                        ? "text-slate-400 hover:bg-slate-50"
                        : "text-slate-700 hover:bg-emerald-50"
                } ${dropTarget === key ? "ring-1 ring-emerald-400" : ""}`}
                style={{ paddingLeft: 8 + depth * 14 }}
              >
                <button
                  type="button"
                  className="flex h-4 w-4 shrink-0 items-center justify-center text-slate-400"
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleDir(dir.id);
                  }}
                >
                  {open ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                </button>
                {open ? (
                  <FolderOpen
                    className={`h-4 w-4 shrink-0 ${dir.pinned ? "text-orange-500" : "text-amber-500"}`}
                  />
                ) : (
                  <Folder
                    className={`h-4 w-4 shrink-0 ${dir.pinned ? "text-orange-500" : "text-amber-500"}`}
                  />
                )}
                {isEditing ? (
                  <InlineNameInput
                    initialValue={dir.name}
                    placeholder="项目名称"
                    onCommit={(name) => {
                      setEditing(null);
                      void onRenameDir(dir, name);
                    }}
                    onCancel={() => setEditing(null)}
                  />
                ) : (
                  <span className="flex min-w-0 flex-1 items-center gap-1">
                    <span
                      className="min-w-0 flex-1 truncate"
                      title={
                        dir.description
                          ? `${dir.name}\n${dir.description}\n（双击重命名）`
                          : `${dir.name}（双击重命名）`
                      }
                      onDoubleClick={(event) => {
                        event.stopPropagation();
                        setCreating(null);
                        setEditing({ kind: "dir", id: dir.id });
                      }}
                    >
                      {dir.name}
                    </span>
                    {dir.archived && (
                      <span
                        className="shrink-0 rounded bg-slate-100 px-1 text-[10px] text-slate-400"
                        title="已归档项目不可编辑，仅可运行"
                      >
                        已归档
                      </span>
                    )}
                  </span>
                )}
                <span
                  className={`flex items-center gap-0.5 transition-opacity ${
                    openMenuKey === `dir-${dir.id}`
                      ? "opacity-100"
                      : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                  }`}
                >
                  <DropdownMenu
                    open={openMenuKey === `dir-${dir.id}`}
                    onOpenChange={(open) =>
                      setOpenMenuKey(open ? `dir-${dir.id}` : null)
                    }
                  >
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        title="更多操作"
                        className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-emerald-600"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <MoreHorizontal className="h-3.5 w-3.5" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="text-xs">
                      {!dir.archived && (
                        <DropdownMenuItem
                          onSelect={() => beginCreateNote(dir.id)}
                        >
                          <FilePlus2 className="h-3.5 w-3.5" /> 新建笔记
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem
                        onSelect={() =>
                          dir.pinned ? onUnpinDir(dir) : onPinDir(dir)
                        }
                      >
                        {dir.pinned ? (
                          <PinOff className="h-3.5 w-3.5" />
                        ) : (
                          <Pin className="h-3.5 w-3.5" />
                        )}
                        {dir.pinned ? "取消置顶" : "置顶项目"}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => {
                          setCreating(null);
                          setEditing({ kind: "dir", id: dir.id });
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" /> 重命名
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() =>
                          dir.archived ? onUnarchiveDir(dir) : onArchiveDir(dir)
                        }
                      >
                        {dir.archived ? (
                          <ArchiveRestore className="h-3.5 w-3.5" />
                        ) : (
                          <Archive className="h-3.5 w-3.5" />
                        )}
                        {dir.archived ? "解除归档" : "归档项目"}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-rose-600 focus:text-rose-600"
                        onSelect={() => onDeleteDir(dir)}
                      >
                        <Trash2 className="h-3.5 w-3.5" /> 删除项目
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </span>
              </div>
              {open && renderLevel(dir.id, depth + 1, scopeDirs, scopeNotebooks, archivedScope)}
            </div>
          );
        })}

        {childNotebooks.map((notebook) => {
          const key = `note-${notebook.id}`;
          const selected = activeId === notebook.id;
          const isEditing =
            editing?.kind === "note" && editing.id === notebook.id;
          return (
            <div
              key={notebook.id}
              draggable={!isEditing && isOwnNotebook(notebook)}
              onDragStart={(event) =>
                event.dataTransfer.setData(
                  "text/plain",
                  JSON.stringify({ kind: "note", id: notebook.id })
                )
              }
              onDragOver={(event) => event.preventDefault()}
              onClick={() => {
                if (!isEditing) onSelectNotebook(notebook.id);
              }}
              className={`group flex cursor-pointer items-center gap-2 rounded-md py-1.5 pr-1 text-[13px] ${
                selected
                  ? "border border-emerald-200 bg-emerald-50 font-medium text-emerald-700"
                  : "text-slate-700 hover:bg-emerald-50"
              } ${dropTarget === key ? "ring-1 ring-emerald-400" : ""}`}
              style={{ paddingLeft: 22 + depth * 14 }}
              title={
                isEditing
                  ? undefined
                  : isOwnNotebook(notebook)
                    ? `${notebook.name}（双击重命名）`
                    : `${notebook.name} · ${notebook.ownerName} 共享 · ${PERMISSION_LABELS[notebook.permission!]}`
              }
            >
              <FileCode2 className="h-4 w-4 shrink-0 text-emerald-600" />
              {isEditing ? (
                <InlineNameInput
                  initialValue={notebook.name}
                  placeholder="笔记名称"
                  onCommit={(name) => {
                    setEditing(null);
                    void onRenameNotebook(notebook, name);
                  }}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <span className="flex min-w-0 flex-1 items-center gap-1">
                  <span
                    className="min-w-0 flex-1 truncate"
                    onDoubleClick={(event) => {
                      if (!notebookCan(notebook, "edit")) return;
                      event.stopPropagation();
                      setCreating(null);
                      setEditing({ kind: "note", id: notebook.id });
                    }}
                  >
                    {notebook.name}
                  </span>
                  {!isOwnNotebook(notebook) && (
                    <span
                      className="shrink-0 rounded bg-sky-50 px-1 text-[10px] text-sky-600"
                      title={`由 ${notebook.ownerName} 共享`}
                    >
                      {PERMISSION_LABELS[notebook.permission!]}
                    </span>
                  )}
                </span>
              )}
              <span
                className={`flex items-center gap-0.5 transition-opacity ${
                  openMenuKey === `note-${notebook.id}`
                    ? "opacity-100"
                    : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                }`}
              >
                <DropdownMenu
                  open={openMenuKey === `note-${notebook.id}`}
                  onOpenChange={(open) =>
                    setOpenMenuKey(open ? `note-${notebook.id}` : null)
                  }
                >
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      title="更多操作"
                      className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-emerald-600"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="text-xs">
                    {notebookCan(notebook, "edit") && (
                      <DropdownMenuItem
                        onSelect={() => {
                          setCreating(null);
                          setEditing({ kind: "note", id: notebook.id });
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" /> 重命名
                      </DropdownMenuItem>
                    )}
                    {notebookCan(notebook, "copy") && (
                      <DropdownMenuItem
                        onSelect={() => onDuplicateNotebook(notebook)}
                      >
                        <Copy className="h-3.5 w-3.5" /> 复制笔记
                      </DropdownMenuItem>
                    )}
                    {isOwnNotebook(notebook) && (
                      <DropdownMenuItem
                        onSelect={() => onShareNotebook(notebook)}
                      >
                        <Share2 className="h-3.5 w-3.5" /> 访问权限
                      </DropdownMenuItem>
                    )}
                    {notebookCan(notebook, "delete") && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-rose-600 focus:text-rose-600"
                          onSelect={() => onDeleteNotebook(notebook)}
                        >
                          <Trash2 className="h-3.5 w-3.5" /> 删除笔记
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </span>
            </div>
          );
        })}

        {creating && !archivedScope && creating.parentId === parentId && (
          <div
            className="flex items-center gap-2 py-1.5 text-[13px]"
            style={{ paddingLeft: 22 + depth * 14 }}
          >
            <FileCode2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <InlineNameInput
              initialValue=""
              placeholder="笔记名称"
              onCommit={(name) => {
                setCreating(null);
                void onCreateNotebook(parentId, name);
              }}
              onCancel={() => setCreating(null)}
            />
          </div>
        )}
      </>
    );
  }

  if (collapsed) {
    return (
      <div className="flex w-9 shrink-0 flex-col items-center border-r border-slate-200 bg-white py-3">
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          title="展开目录侧栏"
          onClick={onToggleCollapse}
        >
          <PanelLeftOpen className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="mt-2 h-7 w-7"
          title="新建笔记"
          onClick={() => {
            beginCreateNote(activeDirId);
            if (collapsed) onToggleCollapse();
          }}
        >
          <FilePlus2 className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="mt-auto h-7 w-7"
          title="垃圾箱"
          onClick={() => setTrashOpen(true)}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
        <TrashDialog
          open={trashOpen}
          onOpenChange={setTrashOpen}
          onChanged={handleTrashChanged}
        />
      </div>
    );
  }

  return (
    <div
      className="relative flex shrink-0 flex-col border-r border-slate-200 bg-white"
      style={{ width }}
    >
      <div className="flex h-10 items-center justify-end border-b border-slate-100 px-3">
        <div className="flex items-center gap-0.5">
          {can("menu:workspace.templates") && (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              title="模板市场"
              aria-label="模板市场"
              onClick={() => {
                window.location.href = "/workspace/templates/";
              }}
            >
              <Layers className="h-4 w-4" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            title="在根目录新建项目"
            onClick={openCreateDir}
          >
            <FolderPlus className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            title="新建笔记"
            onClick={() => beginCreateNote(activeDirId)}
          >
            <FilePlus2 className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            title="折叠所有项目"
            onClick={onCollapseAllDirs}
          >
            <CopyMinus className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            title="折叠侧栏"
            onClick={onToggleCollapse}
          >
            <PanelLeftClose className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <div className="px-2 pb-1 pt-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索项目或笔记"
            className="h-7 w-full rounded-md border border-slate-200 bg-slate-50 pl-7 pr-6 text-xs text-slate-700 outline-none placeholder:text-slate-400 focus:border-emerald-300 focus:bg-white"
          />
          {search && (
            <button
              type="button"
              title="清空搜索"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-600"
              onClick={() => setSearch("")}
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>
      <div
        className="flex-1 overflow-y-auto px-2 py-2"
        onDragOver={(event) => {
          event.preventDefault();
          setDropTarget("root");
        }}
        onDragLeave={() => setDropTarget(null)}
        onDrop={(event) => handleDrop(event, 0, "root")}
      >
        {archivedScopes.activeDirs.length === 0 &&
        archivedScopes.activeNotebooks.length === 0 &&
        archivedScopes.ids.size === 0 &&
        filteredShared.length === 0 &&
        !creating ? (
          <div className="mt-10 px-3 text-center text-xs leading-5 text-slate-400">
            {isSearching ? (
              <>
                未找到匹配结果
                <br />
                换个关键词试试
              </>
            ) : (
              <>
                暂无笔记
                <br />
                点击上方 + 创建项目或笔记
              </>
            )}
          </div>
        ) : (
          <>
            {renderLevel(
              0,
              0,
              archivedScopes.activeDirs,
              archivedScopes.activeNotebooks
            )}
            {archivedScopes.ids.size > 0 && (
              <div className="mt-1 border-t border-slate-100 pt-1">
                <button
                  type="button"
                  className="flex w-full items-center gap-1 rounded-md px-1 py-1.5 text-[13px] text-slate-500 hover:bg-slate-50"
                  onClick={() => setArchivedOpen((value) => !value)}
                >
                  {archivedOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  )}
                  <Archive className="h-4 w-4 shrink-0 text-slate-400" />
                  <span className="flex-1 text-left">已归档项目</span>
                  <span className="rounded-full bg-slate-100 px-1.5 text-[11px] text-slate-500">
                    {archivedScopes.rootCount}
                  </span>
                </button>
                {archivedOpen &&
                  renderLevel(
                    0,
                    0,
                    archivedScopes.archivedDirs,
                    archivedScopes.archivedNotebooks,
                    true
                  )}
              </div>
            )}
            {filteredShared.length > 0 && (
              <div className="mt-1 border-t border-slate-100 pt-1">
                <button
                  type="button"
                  className="flex w-full items-center gap-1 rounded-md px-1 py-1.5 text-[13px] text-slate-500 hover:bg-slate-50"
                  onClick={() => setSharedOpen((value) => !value)}
                >
                  {sharedOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  )}
                  <Users className="h-4 w-4 shrink-0 text-sky-500" />
                  <span className="flex-1 text-left">共享给我</span>
                  <span className="rounded-full bg-slate-100 px-1.5 text-[11px] text-slate-500">
                    {filteredShared.length}
                  </span>
                </button>
                {sharedOpen &&
                  filteredShared.map((notebook) => (
                    <div
                      key={`shared-${notebook.id}`}
                      onClick={() => onSelectNotebook(notebook.id)}
                      className={`group flex cursor-pointer items-center gap-2 rounded-md py-1.5 pl-6 pr-1 text-[13px] ${
                        activeId === notebook.id
                          ? "border border-emerald-200 bg-emerald-50 font-medium text-emerald-700"
                          : "text-slate-700 hover:bg-emerald-50"
                      }`}
                      title={`${notebook.name} · 来自 ${notebook.ownerName}`}
                    >
                      <FileCode2 className="h-4 w-4 shrink-0 text-emerald-600" />
                      <span className="min-w-0 flex-1 truncate">
                        {notebook.name}
                      </span>
                      <span className="shrink-0 rounded bg-sky-50 px-1 text-[10px] text-sky-600">
                        {PERMISSION_LABELS[notebook.permission]}
                      </span>
                      <DropdownMenu
                        open={openMenuKey === `shared-${notebook.id}`}
                        onOpenChange={(open) =>
                          setOpenMenuKey(open ? `shared-${notebook.id}` : null)
                        }
                      >
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            title="更多操作"
                            className={`rounded p-0.5 text-slate-400 transition-opacity hover:bg-white hover:text-emerald-600 ${
                              openMenuKey === `shared-${notebook.id}`
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-100 focus:opacity-100"
                            }`}
                            onClick={(event) => event.stopPropagation()}
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="text-xs">
                          {!notebookCan(notebook, "edit") && (
                            <DropdownMenuItem
                              onSelect={() => openRequestDialog(notebook, "edit")}
                            >
                              <Pencil className="h-3.5 w-3.5" /> 申请编辑权限
                            </DropdownMenuItem>
                          )}
                          {!notebookCan(notebook, "copy") && (
                            <DropdownMenuItem
                              onSelect={() => openRequestDialog(notebook, "copy")}
                            >
                              <Copy className="h-3.5 w-3.5" /> 申请复制权限
                            </DropdownMenuItem>
                          )}
                          {(notebookCan(notebook, "copy") ||
                            notebookCan(notebook, "delete")) && (
                            <DropdownMenuSeparator />
                          )}
                          {notebookCan(notebook, "copy") && (
                            <DropdownMenuItem
                              onSelect={() => onDuplicateNotebook(notebook)}
                            >
                              <Copy className="h-3.5 w-3.5" /> 复制笔记
                            </DropdownMenuItem>
                          )}
                          {notebookCan(notebook, "delete") && (
                            <DropdownMenuItem
                              className="text-rose-600 focus:text-rose-600"
                              onSelect={() => onDeleteNotebook(notebook)}
                            >
                              <Trash2 className="h-3.5 w-3.5" /> 删除笔记
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  ))}
              </div>
            )}
          </>
        )}
      </div>
      <button
        type="button"
        className="flex w-full shrink-0 items-center gap-2 border-t border-slate-100 px-3 py-2 text-[13px] text-slate-600 hover:bg-emerald-50"
        onClick={() => setTrashOpen(true)}
      >
        <Trash2 className="h-4 w-4 shrink-0" />
        <span className="flex-1 text-left">垃圾箱</span>
        {trashCount > 0 && (
          <span className="rounded-full bg-slate-200 px-1.5 text-[11px] text-slate-600">
            {trashCount}
          </span>
        )}
      </button>
      <Dialog
        open={requestTarget !== null}
        onOpenChange={(open) => {
          if (!open && !requestBusy) setRequestTarget(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              申请{PERMISSION_LABELS[requestTarget?.permission ?? "edit"]}权限
            </DialogTitle>
            <DialogDescription>
              向「{requestTarget?.notebook.ownerName ?? "所有者"}」申请笔记「
              {requestTarget?.notebook.name ?? ""}」的
              {PERMISSION_LABELS[requestTarget?.permission ?? "edit"]}权限，所有者通过后即可生效。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-600">申请说明（选填）</label>
            <textarea
              value={requestMessage}
              maxLength={500}
              rows={3}
              onChange={(event) => setRequestMessage(event.target.value)}
              placeholder="简单说明用途，帮助所有者判断"
              className="w-full resize-none rounded-md border border-slate-200 px-2.5 py-2 text-xs outline-none placeholder:text-slate-400 focus:border-emerald-300"
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={requestBusy}
              onClick={() => setRequestTarget(null)}
            >
              取消
            </Button>
            <Button size="sm" disabled={requestBusy} onClick={() => void submitRequest()}>
              {requestBusy ? "提交中…" : "提交申请"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* 新建项目弹窗：Enter 提交、Esc 关闭；提交失败（如重名）时保留弹窗与已填名称 */}
      <Dialog
        open={createDirOpen}
        onOpenChange={(open) => {
          if (!open && !createDirBusy) setCreateDirOpen(false);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>新建项目</DialogTitle>
            <DialogDescription>
              项目创建在根目录，用于归类笔记；创建后可在项目下新建笔记。
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void submitCreateDir();
            }}
          >
            <div className="space-y-1.5">
              <label htmlFor="new-dir-name" className="text-xs font-medium text-slate-600">
                项目名称
              </label>
              <input
                id="new-dir-name"
                autoFocus
                value={createDirName}
                maxLength={100}
                onChange={(event) => setCreateDirName(event.target.value)}
                placeholder="请输入项目名称"
                className="w-full rounded-md border border-slate-200 px-2.5 py-2 text-xs outline-none placeholder:text-slate-400 focus:border-emerald-300"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="new-dir-desc" className="text-xs font-medium text-slate-600">
                项目描述
                <span className="ml-1 font-normal text-slate-400">（选填）</span>
              </label>
              <textarea
                id="new-dir-desc"
                value={createDirDesc}
                maxLength={500}
                rows={3}
                onChange={(event) => setCreateDirDesc(event.target.value)}
                onKeyDown={(event) => {
                  // 描述框内 Enter 换行；⌘/Ctrl+Enter 直接提交
                  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                    event.preventDefault();
                    void submitCreateDir();
                  }
                }}
                placeholder="简单说明项目用途，悬停项目名时展示"
                className="w-full resize-none rounded-md border border-slate-200 px-2.5 py-2 text-xs leading-5 outline-none placeholder:text-slate-400 focus:border-emerald-300"
              />
            </div>
            <DialogFooter className="pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={createDirBusy}
                onClick={() => setCreateDirOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" size="sm" disabled={createDirBusy || !createDirName.trim()}>
                {createDirBusy ? "创建中…" : "创建"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <TrashDialog
        open={trashOpen}
        onOpenChange={setTrashOpen}
        onChanged={handleTrashChanged}
      />
      <div
        className="absolute right-0 top-0 z-10 h-full w-1 cursor-col-resize hover:bg-emerald-300"
        onMouseDown={startResize}
        title="拖拽调整宽度"
      />
    </div>
  );
}
