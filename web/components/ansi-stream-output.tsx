"use client";

import React from "react";
import { effectiveStyle, parseAnsiStream } from "@/lib/ansi-stream";

/** 渲染保留 ANSI 颜色的终端输出（tqdm / rich 进度条、彩色日志）。 */
export function AnsiStreamOutput({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const lines = React.useMemo(() => parseAnsiStream(text), [text]);
  return (
    <pre className={`whitespace-pre-wrap ${className ?? ""}`}>
      {lines.map((line, row) => (
        <React.Fragment key={row}>
          {row > 0 ? "\n" : null}
          {line.map((seg, col) => (
            <span key={col} style={effectiveStyle(seg.style)}>
              {seg.text}
            </span>
          ))}
        </React.Fragment>
      ))}
    </pre>
  );
}
