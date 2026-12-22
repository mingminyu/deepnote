"use client";

import * as React from "react";
import { ChevronDown, ChevronRight, ListTree } from "lucide-react";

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
}: {
  entries: TocEntry[];
  bodyRef: React.RefObject<HTMLDivElement>;
}) {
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
      const scroller = findScrollContainer(bodyRef.current);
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
    const scroller = findScrollContainer(bodyRef.current);
    const target: EventTarget = scroller ?? window;
    target.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    update();
    return () => {
      target.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [entries, bodyRef]);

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

  return (
    <aside className="zm-toc" aria-label="文档目录">
      <div className="zm-toc-head">
        <span className="zm-toc-title">
          <ListTree className="size-3" /> 目录
        </span>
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
      </div>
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
    </aside>
  );
}
