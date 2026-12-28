"use client";

import * as React from "react";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import sql from "highlight.js/lib/languages/sql";

import { cn } from "@/lib/utils";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("json", json);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("python", python);
hljs.registerLanguage("sql", sql);

const ALIASES: Record<string, string> = { py: "python", md: "markdown", sh: "bash" };

interface CodeHighlightProps {
  code: string;
  language?: string;
  className?: string;
}

/** 参考内容源码高亮：复用 highlight.js 与全局 hljs token 配色，无需外部 CDN。 */
export function CodeHighlight({ code, language, className }: CodeHighlightProps) {
  const highlighted = React.useMemo(() => {
    const raw = (language || "").toLowerCase();
    const lang = ALIASES[raw] ?? raw;
    if (!lang || !hljs.getLanguage(lang) || code.length > 100000) return "";
    try {
      return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
    } catch {
      return "";
    }
  }, [code, language]);

  return (
    <pre
      className={cn(
        "hljs overflow-x-auto rounded border border-slate-200 bg-slate-50 p-2.5 font-mono text-xs leading-relaxed text-slate-700",
        className
      )}
    >
      {highlighted ? (
        <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted }} />
      ) : (
        <code className="hljs">{code}</code>
      )}
    </pre>
  );
}
