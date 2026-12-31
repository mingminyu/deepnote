"use client";

import * as React from "react";
import { FileCode2, MoreHorizontal, Pin, PinOff, Trash2, X } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface OpenTab {
  id: number;
  pinned: boolean;
}

interface NotebookTabsProps {
  tabs: Array<OpenTab & { name: string }>;
  activeId: number | null;
  dirtyIds: Set<number>;
  onActivate: (id: number) => void;
  onClose: (id: number) => void;
  onTogglePin: (id: number) => void;
  onCloseLeft: (id: number) => void;
  onCloseRight: (id: number) => void;
  onCloseOthers: (id: number) => void;
  /** 删除标签对应的笔记（移入垃圾箱，带确认）。 */
  onDelete: (id: number) => void;
}

/**
 * 已打开笔记的标签栏。固定标签不会被单个关闭或三种批量关闭影响，
 * 需先取消固定。右键标签或点击「更多」按钮弹出操作菜单。
 */
export function NotebookTabs({
  tabs,
  activeId,
  dirtyIds,
  onActivate,
  onClose,
  onTogglePin,
  onCloseLeft,
  onCloseRight,
  onCloseOthers,
  onDelete,
}: NotebookTabsProps) {
  const [menuFor, setMenuFor] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (menuFor !== null && !tabs.some((tab) => tab.id === menuFor)) {
      setMenuFor(null);
    }
  }, [tabs, menuFor]);

  if (tabs.length === 0) return null;

  return (
    <div className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b border-slate-200 bg-slate-50/80">
      {tabs.map((tab, index) => {
        const active = tab.id === activeId;
        const leftClosable = tabs.slice(0, index).some((item) => !item.pinned);
        const rightClosable = tabs.slice(index + 1).some((item) => !item.pinned);
        const othersClosable = tabs.some(
          (item, i) => i !== index && !item.pinned
        );
        return (
          <DropdownMenu
            key={tab.id}
            open={menuFor === tab.id}
            onOpenChange={(open) => setMenuFor(open ? tab.id : null)}
          >
            <div
              className={`group/tab relative flex max-w-[220px] shrink-0 cursor-pointer items-center gap-1.5 border-r border-slate-200 px-2.5 text-xs transition-colors after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 ${
                active
                  ? "bg-white font-medium text-emerald-700 after:bg-emerald-500"
                  : "text-slate-500 hover:bg-white/70 after:bg-transparent"
              }`}
              title={tab.name}
              onClick={() => onActivate(tab.id)}
              onContextMenu={(event) => {
                event.preventDefault();
                setMenuFor(tab.id);
              }}
            >
              <FileCode2
                className={`h-3.5 w-3.5 shrink-0 ${
                  active ? "text-emerald-600" : "text-slate-400"
                }`}
              />
              <span className="truncate">{tab.name}</span>
              {dirtyIds.has(tab.id) && (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                  title="未保存"
                />
              )}
              {tab.pinned && (
                <Pin className="h-3 w-3 shrink-0 text-amber-500" />
              )}
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  onClick={(event) => event.stopPropagation()}
                  className="ml-0.5 shrink-0 rounded p-0.5 text-slate-400 opacity-0 hover:bg-slate-100 hover:text-slate-600 group-hover/tab:opacity-100 data-[state=open]:opacity-100"
                  title="标签操作"
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </button>
              </DropdownMenuTrigger>
            </div>
            <DropdownMenuContent align="start" className="text-xs">
              <DropdownMenuItem onSelect={() => onTogglePin(tab.id)}>
                {tab.pinned ? (
                  <PinOff className="h-3.5 w-3.5" />
                ) : (
                  <Pin className="h-3.5 w-3.5" />
                )}
                {tab.pinned ? "取消固定" : "固定标签"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={tab.pinned}
                title={tab.pinned ? "请先取消固定再关闭" : undefined}
                onSelect={() => onClose(tab.id)}
              >
                <X className="h-3.5 w-3.5" /> 关闭
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!leftClosable}
                inset
                onSelect={() => onCloseLeft(tab.id)}
              >
                关闭左侧
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!rightClosable}
                inset
                onSelect={() => onCloseRight(tab.id)}
              >
                关闭右侧
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!othersClosable}
                inset
                onSelect={() => onCloseOthers(tab.id)}
              >
                关闭其他
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-rose-600 focus:text-rose-600"
                onSelect={() => onDelete(tab.id)}
              >
                <Trash2 className="h-3.5 w-3.5" /> 删除
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        );
      })}
    </div>
  );
}
