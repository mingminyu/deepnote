"use client";

import * as React from "react";
import { ChevronDown, ChevronRight, EyeOff, ListTree, Pin, PinOff } from "lucide-react";

/** 文档级目录显示模式：hover = 默认收起、悬浮/点击右侧触发条展开；pinned = 固定占位常显。 */
export type TocMode = "hover" | "pinned";

const TOC_MODE_KEY = "deepnote.toc.mode";

/** 目录显示偏好：模式持久化到 localStorage，展开/收起状态供工具栏与侧栏共用。 */
export function useTocPreferences() {
  const [mode, setModeState] = React.useState<TocMode>("hover");
  /** 点击「目录」触发条后保持展开（悬浮模式）。 */
  const [open, setOpenState] = React.useState(false);
  /** 收起后抑制悬浮，直到鼠标离开目录区域再重新允许悬浮。 */
  const [suppressHover, setSuppressHover] = React.useState(false);

  React.useEffect(() => {
    try {
      const stored = window.localStorage.getItem(TOC_MODE_KEY);
      if (stored === "pinned" || stored === "hover") setModeState(stored);
    } catch {
      // localStorage 不可用时保持默认
    }
  }, []);

  const setMode = React.useCallback((next: TocMode) => {
    setModeState(next);
    try {
      window.localStorage.setItem(TOC_MODE_KEY, next);
    } catch {
      // 忽略存储异常
    }
    if (next === "hover") {
      setOpenState(false);
      setSuppressHover(true);
    }
  }, []);

  const setOpen = React.useCallback((next: boolean) => {
    setOpenState(next);
    if (next) setSuppressHover(false);
  }, []);

  /** 收起目录：回到悬浮模式并折叠为右侧触发条，保留触发条不消失。 */
  const collapse = React.useCallback(() => {
    setModeState("hover");
    setOpenState(false);
    setSuppressHover(true);
    try {
      window.localStorage.setItem(TOC_MODE_KEY, "hover");
    } catch {
      // 忽略存储异常
    }
  }, []);

  const clearSuppressHover = React.useCallback(() => setSuppressHover(false), []);

  return {
    mode,
    open,
    suppressHover,
    setMode,
    setOpen,
    collapse,
    clearSuppressHover,
  };
}

/** 文档标题条目（仅取 1~4 级标题） */
export interface TocEntry {
  id: string;
  level: number;
  text: string;
  /** 祖先标题 id，用于点击跳转时自动展开被折叠的上级 */
  parentIds: string[];
}

interface TocNode extends TocEntry {
  children: TocNode[];
}

function buildTree(entries: TocEntry[]): TocNode[] {
  const roots: TocNode[] = [];
  const byId = new Map<string, TocNode>();
  for (const entry of entries) {
    const node: TocNode = { ...entry, children: [] };
    byId.set(entry.id, node);
    const parentId = entry.parentIds[entry.parentIds.length - 1];
    const parent = parentId ? byId.get(parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

function collectParentIds(nodes: TocNode[]): string[] {
  const result: string[] = [];
  function walk(list: TocNode[]) {
    for (const node of list) {
      if (node.children.length > 0) {
        result.push(node.id);
        walk(node.children);
      }
    }
  }
  walk(nodes);
  return result;
}

/** 找到文档所在的可滚动祖先容器；若整页滚动则返回 null。 */
function findScrollContainer(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node && node !== document.body) {
    const style = window.getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function TocNodeItem({
  node,
  activeId,
  collapsed,
  onToggle,
  onJump,
}: {
  node: TocNode;
  activeId: string;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
  onJump: (entry: TocEntry) => void;
}) {
  const hasChildren = node.children.length > 0;
  const isCollapsed = collapsed.has(node.id);
  const isActive = activeId === node.id;

  return (
    <div className="zm-toc-node">
      <div
        className={`zm-toc-row${isActive ? " zm-toc-row-active" : ""}`}
        style={{ paddingLeft: `${6 + (node.level - 1) * 10}px` }}
      >
        {hasChildren ? (
          <button
            type="button"
            className="zm-toc-caret"
            onClick={() => onToggle(node.id)}
            title={isCollapsed ? "展开下级目录" : "折叠下级目录"}
            aria-label={isCollapsed ? "展开下级目录" : "折叠下级目录"}
          >
            {isCollapsed ? (
              <ChevronRight className="size-3" />
            ) : (
              <ChevronDown className="size-3" />
            )}
          </button>
        ) : (
          <span className="zm-toc-caret-spacer" />
        )}
        <button
          type="button"
          className="zm-toc-link"
          onClick={() => onJump(node)}
          title={node.text}
        >
          {node.text}
        </button>
      </div>
      {hasChildren && !isCollapsed && (
        <div className="zm-toc-children">
          {node.children.map((child) => (
            <TocNodeItem
              key={child.id}
              node={child}
              activeId={activeId}
              collapsed={collapsed}
              onToggle={onToggle}
              onJump={onJump}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Zensical 文档右侧目录：最多 4 级、可折叠、点击跳转并随滚动高亮当前章节。 */
export function ZensicalToc({
  entries,
  bodyRef,
  scrollRef,
  docMode = false,
  mode = "hover",
  open = false,
  suppressHover = false,
  onModeChange,
  onOpenChange,
  onCollapse,
  onClearSuppressHover,
  footer,
}: {
  entries: TocEntry[];
  bodyRef?: React.RefObject<HTMLDivElement | null>;
  /** 文档级 TOC 直接指定正文滚动容器，避免向上查找失准。 */
  scrollRef?: React.RefObject<HTMLDivElement | null>;
  /** 文档级侧栏模式（支持收起/悬浮显示/固定）。 */
  docMode?: boolean;
  /** 文档级显示模式。 */
  mode?: TocMode;
  /** 悬浮模式下是否已点击展开并保持。 */
  open?: boolean;
  /** 收起后是否抑制悬浮展开，直到鼠标离开触发区。 */
  suppressHover?: boolean;
  /** 切换悬浮显示 / 固定。 */
  onModeChange?: (mode: TocMode) => void;
  /** 点击展开（保持展开）。 */
  onOpenChange?: (open: boolean) => void;
  /** 收起目录（保留右侧触发条）。 */
  onCollapse?: () => void;
  /** 鼠标离开目录区域后解除悬浮抑制。 */
  onClearSuppressHover?: () => void;
  /** 目录列表下方的附加区块（如单元标签面板）。 */
  footer?: React.ReactNode;
}) {
  const getScroller = React.useCallback(
    () => scrollRef?.current ?? findScrollContainer(bodyRef?.current ?? null),
    [scrollRef, bodyRef]
  );
  const [activeId, setActiveId] = React.useState(entries[0]?.id ?? "");
  const [collapsed, setCollapsed] = React.useState<Set<string>>(() => new Set());
  const tree = React.useMemo(() => buildTree(entries), [entries]);
  const parentIds = React.useMemo(() => collectParentIds(tree), [tree]);

  React.useEffect(() => {
    setActiveId(entries[0]?.id ?? "");
    setCollapsed(new Set());
  }, [entries]);

  // 随滚动高亮当前章节：取最后一个已越过容器顶部阈值（88px）的标题
  React.useEffect(() => {
    if (entries.length === 0) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const els = entries
        .map((entry) => document.getElementById(entry.id))
        .filter((el): el is HTMLElement => Boolean(el));
      if (els.length === 0) return;
      const scroller = getScroller();
      const threshold = (scroller ? scroller.getBoundingClientRect().top : 0) + 88;
      let current = els[0].id;
      for (const el of els) {
        if (el.getBoundingClientRect().top <= threshold) current = el.id;
        else break;
      }
      // 滚动到底部时高亮最后一个章节，避免末尾短章节无法命中阈值
      if (
        scroller &&
        scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 8
      ) {
        current = els[els.length - 1].id;
      }
      setActiveId(current);
    };
    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(update);
    };
    const scroller = getScroller();
    const target: EventTarget = scroller ?? window;
    target.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    update();
    return () => {
      target.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [entries, getScroller]);

  const toggle = React.useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const jump = React.useCallback((entry: TocEntry) => {
    const el = document.getElementById(entry.id);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    setActiveId(entry.id);
    if (entry.parentIds.length > 0) {
      setCollapsed((prev) => {
        const next = new Set(prev);
        entry.parentIds.forEach((parentId) => next.delete(parentId));
        return next;
      });
    }
  }, []);

  const allCollapsed =
    parentIds.length > 0 && parentIds.every((id) => collapsed.has(id));
  const [hovered, setHovered] = React.useState(false);
  const expanded = mode === "pinned" || open || (hovered && !suppressHover);

  const head = (
    <div className="zm-toc-head">
      <span className="zm-toc-title">
        <ListTree className="size-3" /> 目录
      </span>
      <div className="zm-toc-actions">
        {parentIds.length > 0 && (
          <button
            type="button"
            className="zm-toc-toggle-all"
            onClick={() => setCollapsed(allCollapsed ? new Set() : new Set(parentIds))}
            title={allCollapsed ? "展开全部目录" : "折叠全部目录"}
            aria-label={allCollapsed ? "展开全部目录" : "折叠全部目录"}
          >
            {allCollapsed ? (
              <ChevronRight className="size-3" />
            ) : (
              <ChevronDown className="size-3" />
            )}
          </button>
        )}
        {docMode && (
          <>
            <button
              type="button"
              className={`zm-toc-toggle-all${mode === "pinned" ? " zm-toc-action-active" : ""}`}
              onClick={() => onModeChange?.(mode === "pinned" ? "hover" : "pinned")}
              title={mode === "pinned" ? "取消固定（改为悬浮显示）" : "固定目录"}
              aria-label={mode === "pinned" ? "取消固定（改为悬浮显示）" : "固定目录"}
            >
              {mode === "pinned" ? <PinOff className="size-3" /> : <Pin className="size-3" />}
            </button>
            <button
              type="button"
              className="zm-toc-toggle-all"
              onClick={onCollapse}
              title="收起目录"
              aria-label="收起目录"
            >
              <EyeOff className="size-3" />
            </button>
          </>
        )}
      </div>
    </div>
  );

  const nav = (
    <nav className="zm-toc-list">
      {tree.map((node) => (
        <TocNodeItem
          key={node.id}
          node={node}
          activeId={activeId}
          collapsed={collapsed}
          onToggle={toggle}
          onJump={jump}
        />
      ))}
    </nav>
  );

  if (docMode) {
    return (
      <div
        className={`zm-toc-dock zm-toc-dock--${mode}${expanded && mode !== "pinned" ? " zm-toc-dock--expanded" : ""}`}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => {
          setHovered(false);
          onClearSuppressHover?.();
        }}
      >
        <button
          type="button"
          className="zm-toc-rail"
          onClick={() => {
            if (mode === "pinned" || open) onCollapse?.();
            else onOpenChange?.(true);
          }}
          title={expanded ? "收起目录" : "悬浮或点击展开目录"}
          aria-label={expanded ? "收起目录" : "悬浮或点击展开目录"}
        >
          {expanded ? (
            <ChevronRight className="size-3" />
          ) : (
            <ListTree className="size-3" />
          )}
          <span>目录</span>
        </button>
        <aside className="zm-toc zm-toc--doc" aria-label="文档目录">
          {head}
          {entries.length > 0 && nav}
          {footer}
        </aside>
      </div>
    );
  }

  return (
    <aside className="zm-toc" aria-label="文档目录">
      {head}
      {nav}
    </aside>
  );
}
