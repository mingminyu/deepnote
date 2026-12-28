"use client";

import * as React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * 单元输出容器：内容超过 collapsedHeight 时默认折叠，提供「展开全部 / 收起」。
 * 以真实内容高度判断溢出，兼容自动换行、字号调节与 ANSI 彩色输出。
 */
export function CollapsibleOutput({
  children,
  collapsedHeight = 320,
  lineCount,
  className,
  contentClassName,
  fadeClassName = "from-slate-50",
  style,
}: {
  children: React.ReactNode;
  /** 折叠时保留的最大高度（px），默认 320px（与原有输出区高度一致）。 */
  collapsedHeight?: number;
  /** 输出总行数，用于折叠条上的提示文案。 */
  lineCount?: number;
  className?: string;
  contentClassName?: string;
  /** 折叠底部渐隐层的起始渐变色，需与输出区底色一致。 */
  fadeClassName?: string;
  style?: React.CSSProperties;
}) {
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const [overflow, setOverflow] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);

  React.useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const measure = () => setOverflow(el.scrollHeight > collapsedHeight + 4);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [collapsedHeight]);

  // 重新运行后输出变短时自动回到折叠态，避免残留展开状态
  React.useEffect(() => {
    if (!overflow && expanded) setExpanded(false);
  }, [overflow, expanded]);

  const collapsed = overflow && !expanded;

  return (
    <div className={cn("relative", className)}>
      <div className="relative">
        <div
          ref={contentRef}
          className={cn(collapsed && "overflow-hidden", contentClassName)}
          style={collapsed ? { ...style, maxHeight: collapsedHeight } : style}
        >
          {children}
        </div>
        {collapsed && (
          <div
            className={cn(
              "pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t to-transparent",
              fadeClassName
            )}
            aria-hidden="true"
          />
        )}
      </div>
      {overflow && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className={cn(
            "flex w-full items-center justify-center gap-1 border-t py-1.5 text-[11px] transition-colors",
            collapsed
              ? "border-slate-200 bg-slate-100/80 text-slate-600 hover:bg-slate-200/70 hover:text-slate-800"
              : "border-slate-100 bg-slate-50/70 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
          )}
        >
          {expanded ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" /> 收起输出
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              展开全部输出{lineCount && lineCount > 0 ? `（共 ${lineCount} 行）` : ""}
            </>
          )}
        </button>
      )}
    </div>
  );
}
