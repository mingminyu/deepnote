"use client";

import * as React from "react";
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import type { AnalysisDir, NotebookMeta } from "@/lib/notebooks";

interface SidebarProps {
  dirs: AnalysisDir[];
  notebooks: NotebookMeta[];
  activeId: number | null;
  activeDirId: number;
  expandedDirs: Set<number>;
  width: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onWidthChange: (width: number) => void;
  onToggleDir: (id: number) => void;
  onSelectDir: (id: number) => void;
  onSelectNotebook: (id: number) => void;
  onCreateDir: (parentId: number) => void;
  onCreateNotebook: (dirId: number) => void;
  onRenameDir: (dir: AnalysisDir) => void;
  onDeleteDir: (dir: AnalysisDir) => void;
  onRenameNotebook: (notebook: NotebookMeta) => void;
  onDeleteNotebook: (notebook: NotebookMeta) => void;
  onMoveDir: (dirId: number, parentId: number) => void;
  onMoveNotebook: (notebookId: number, dirId: number) => void;
}

export function NotebookSidebar(props: SidebarProps) {
  const {
    dirs,
    notebooks,
    activeId,
    activeDirId,
    expandedDirs,
    width,
    collapsed,
    onToggleCollapse,
    onWidthChange,
    onToggleDir,
    onSelectDir,
    onSelectNotebook,
    onCreateDir,
    onCreateNotebook,
    onRenameDir,
    onDeleteDir,
    onRenameNotebook,
    onDeleteNotebook,
    onMoveDir,
    onMoveNotebook,
  } = props;
  const [dropTarget, setDropTarget] = React.useState<string | null>(null);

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

  function renderLevel(parentId: number, depth: number): React.ReactNode {
    const childDirs = dirs
      .filter((dir) => dir.parentId === parentId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
    const childNotebooks = notebooks
      .filter((notebook) => notebook.dirId === parentId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

    return (
      <>
        {childDirs.map((dir) => {
          const open = expandedDirs.has(dir.id);
          const key = `dir-${dir.id}`;
          return (
            <div key={dir.id}>
              <div
                draggable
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
                className={`group flex cursor-pointer items-center gap-1 rounded-md py-1.5 pr-1 text-[13px] hover:bg-emerald-50 ${
                  activeDirId === dir.id && activeId === null
                    ? "bg-emerald-50 text-emerald-700"
                    : "text-slate-700"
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
                  <FolderOpen className="h-4 w-4 shrink-0 text-amber-500" />
                ) : (
                  <Folder className="h-4 w-4 shrink-0 text-amber-500" />
                )}
                <span className="min-w-0 flex-1 truncate" title={dir.name}>
                  {dir.name}
                </span>
                <span className="hidden items-center gap-0.5 group-hover:flex">
                  <button
                    type="button"
                    title="在此目录新建笔记"
                    className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-emerald-600"
                    onClick={(event) => {
                      event.stopPropagation();
                      onCreateNotebook(dir.id);
                      if (!open) onToggleDir(dir.id);
                    }}
                  >
                    <FilePlus2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="重命名目录"
                    className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-emerald-600"
                    onClick={(event) => {
                      event.stopPropagation();
                      onRenameDir(dir);
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="删除目录"
                    className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-rose-600"
                    onClick={(event) => {
                      event.stopPropagation();
                      onDeleteDir(dir);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </span>
              </div>
              {open && renderLevel(dir.id, depth + 1)}
            </div>
          );
        })}

        {childNotebooks.map((notebook) => {
          const key = `note-${notebook.id}`;
          const selected = activeId === notebook.id;
          return (
            <div
              key={notebook.id}
              draggable
              onDragStart={(event) =>
                event.dataTransfer.setData(
                  "text/plain",
                  JSON.stringify({ kind: "note", id: notebook.id })
                )
              }
              onDragOver={(event) => event.preventDefault()}
              onClick={() => onSelectNotebook(notebook.id)}
              className={`group flex cursor-pointer items-center gap-2 rounded-md py-1.5 pr-1 text-[13px] ${
                selected
                  ? "border border-emerald-200 bg-emerald-50 font-medium text-emerald-700"
                  : "text-slate-700 hover:bg-emerald-50"
              } ${dropTarget === key ? "ring-1 ring-emerald-400" : ""}`}
              style={{ paddingLeft: 22 + depth * 14 }}
              title={notebook.name}
            >
              <FileCode2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span className="min-w-0 flex-1 truncate">{notebook.name}</span>
              <span className="hidden items-center gap-0.5 group-hover:flex">
                <button
                  type="button"
                  title="重命名笔记"
                  className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-emerald-600"
                  onClick={(event) => {
                    event.stopPropagation();
                    onRenameNotebook(notebook);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="删除笔记"
                  className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-rose-600"
                  onClick={(event) => {
                    event.stopPropagation();
                    onDeleteNotebook(notebook);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </span>
            </div>
          );
        })}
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
          onClick={() => onCreateNotebook(activeDirId)}
        >
          <FilePlus2 className="h-4 w-4" />
        </Button>
      </div>
    );
  }

  return (
    <div
      className="relative flex shrink-0 flex-col border-r border-slate-200 bg-white"
      style={{ width }}
    >
      <div className="flex h-11 items-center justify-between border-b border-slate-100 px-3">
        <span className="text-sm font-semibold text-slate-800">数据分析</span>
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            title="新建目录"
            onClick={() => onCreateDir(activeDirId)}
          >
            <FolderPlus className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            title="新建笔记"
            onClick={() => onCreateNotebook(activeDirId)}
          >
            <FilePlus2 className="h-4 w-4" />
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
      <div
        className="flex-1 overflow-y-auto px-2 py-2"
        onDragOver={(event) => {
          event.preventDefault();
          setDropTarget("root");
        }}
        onDragLeave={() => setDropTarget(null)}
        onDrop={(event) => handleDrop(event, 0, "root")}
      >
        {dirs.length === 0 && notebooks.length === 0 ? (
          <div className="mt-10 px-3 text-center text-xs leading-5 text-slate-400">
            暂无笔记
            <br />
            点击上方 + 创建目录或笔记
          </div>
        ) : (
          renderLevel(0, 0)
        )}
      </div>
      <div
        className="absolute right-0 top-0 z-10 h-full w-1 cursor-col-resize hover:bg-emerald-300"
        onMouseDown={startResize}
        title="拖拽调整宽度"
      />
    </div>
  );
}
