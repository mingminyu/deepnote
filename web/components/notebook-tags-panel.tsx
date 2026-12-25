"use client";

import * as React from "react";
import { Search, Tag, X } from "lucide-react";

import { LanguageIcon } from "@/components/language-icon";
import { collectCellTags, type NotebookCell } from "@/lib/notebooks";

/** 右侧目录下方的「标签」面板：按标签筛选单元并点击快速跳转。 */
export function NotebookTagsPanel({
  cells,
  onJump,
}: {
  cells: NotebookCell[];
  onJump: (cellId: string) => void;
}) {
  const [selected, setSelected] = React.useState<string[]>([]);
  const [query, setQuery] = React.useState("");
  const tags = React.useMemo(() => collectCellTags(cells), [cells]);
  const tagNames = React.useMemo(() => new Set(tags.map((item) => item.name)), [tags]);

  // 删除标签或单元时清理已不存在的筛选条件
  React.useEffect(() => {
    setSelected((prev) => {
      const next = prev.filter((name) => tagNames.has(name));
      return next.length === prev.length ? prev : next;
    });
  }, [tagNames]);

  const keyword = query.trim().toLowerCase();
  const visibleTags = React.useMemo(
    () =>
      keyword
        ? tags.filter((item) => item.name.toLowerCase().includes(keyword))
        : tags,
    [tags, keyword]
  );

  const filteredCells = React.useMemo(() => {
    return cells
      .map((cell, index) => ({ cell, index }))
      .filter(({ cell }) => {
        const cellTags = cell.tags ?? [];
        if (selected.length > 0 && !selected.some((name) => cellTags.includes(name))) {
          return false;
        }
        if (!keyword) return true;
        return (
          cellTags.some((name) => name.toLowerCase().includes(keyword)) ||
          cell.source.toLowerCase().includes(keyword)
        );
      });
  }, [cells, selected, keyword]);

  function toggleTag(name: string) {
    setSelected((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]
    );
  }

  return (
    <section className="zm-toc-tags" aria-label="单元标签">
      <div className="zm-toc-head">
        <span className="zm-toc-title">
          <Tag className="size-3" /> 标签
          {tags.length > 0 && (
            <span className="zm-toc-tags-count">{tags.length}</span>
          )}
        </span>
        {selected.length > 0 && (
          <button
            type="button"
            className="zm-toc-toggle-all"
            onClick={() => setSelected([])}
            title="清除标签筛选"
            aria-label="清除标签筛选"
          >
            <X className="size-3" />
          </button>
        )}
      </div>

      {tags.length === 0 ? (
        <div className="zm-toc-tags-empty">给单元添加标签后可在此筛选与跳转</div>
      ) : (
        <>
          <div className="zm-toc-tags-search">
            <Search className="size-3 shrink-0 text-slate-400" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="筛选标签或内容"
              aria-label="筛选标签或内容"
            />
          </div>
          <div className="zm-toc-tags-cloud">
            {visibleTags.map((item) => {
              const active = selected.includes(item.name);
              return (
                <button
                  key={item.name}
                  type="button"
                  className={`zm-toc-tag-chip${active ? " zm-toc-tag-chip-active" : ""}`}
                  onClick={() => toggleTag(item.name)}
                  title={
                    active
                      ? `取消筛选 #${item.name}`
                      : `筛选 #${item.name}（${item.count} 个单元）`
                  }
                >
                  <span>#{item.name}</span>
                  <span className="zm-toc-tag-count">{item.count}</span>
                </button>
              );
            })}
            {visibleTags.length === 0 && (
              <div className="zm-toc-tags-empty">没有匹配的标签</div>
            )}
          </div>
          <div className="zm-toc-tags-caption">
            {selected.length > 0
              ? `已筛选 ${filteredCells.length} 个单元`
              : `全部 ${filteredCells.length} 个单元`}
          </div>
          <div className="zm-toc-tags-cells">
            {filteredCells.map(({ cell, index }) => {
              const label =
                cell.language === "media"
                  ? cell.mediaName || (cell.source.trim() ? "媒体单元" : "空媒体单元")
                  : cell.source.trim().split("\n")[0] || "空单元";
              return (
                <button
                  key={cell.id}
                  type="button"
                  className="zm-toc-tags-cell"
                  title={`跳转到第 ${index + 1} 个单元：${label}`}
                  onClick={() => onJump(cell.id)}
                >
                  <LanguageIcon language={cell.language} className="size-3" />
                  <span className="zm-toc-tags-cell-index">#{index + 1}</span>
                  <span className="zm-toc-tags-cell-label">{label}</span>
                </button>
              );
            })}
            {filteredCells.length === 0 && (
              <div className="zm-toc-tags-empty">没有匹配的单元</div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
