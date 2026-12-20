"use client";

import * as React from "react";
import { ChevronDown, ChevronRight, Copy } from "lucide-react";
import { toast } from "sonner";

import { cn } from "@/lib/utils";

interface Props {
  sql: string;
  /** 折叠时展示的预览行数 */
  previewLines?: number;
  className?: string;
  defaultOpen?: boolean;
  label?: string;
}

const SQL_KEYWORDS = new Set([
  "SELECT", "FROM", "WHERE", "INSERT", "OVERWRITE", "INTO", "TABLE", "PARTITION",
  "VALUES", "UPDATE", "DELETE", "CREATE", "ALTER", "DROP", "TRUNCATE", "MERGE",
  "CAST", "AS", "AND", "OR", "NOT", "NULL", "IS", "IN", "LIKE", "BETWEEN", "EXISTS",
  "DISTINCT", "GROUP", "BY", "ORDER", "HAVING", "LIMIT", "OFFSET", "UNION", "ALL",
  "JOIN", "LEFT", "RIGHT", "FULL", "INNER", "OUTER", "CROSS", "ON", "USING",
  "CASE", "WHEN", "THEN", "ELSE", "END", "WITH", "RECURSIVE", "ASC", "DESC",
  "STRING", "INT", "BIGINT", "SMALLINT", "DOUBLE", "FLOAT", "DECIMAL", "BOOLEAN",
  "TIMESTAMP", "DATE", "TRUE", "FALSE", "INTERVAL", "OVER", "ROWS", "RANGE",
]);

const SQL_FUNCTIONS = new Set([
  "SUM", "COUNT", "AVG", "MIN", "MAX", "COALESCE", "NVL", "IFNULL", "CONCAT",
  "SUBSTR", "SUBSTRING", "TRIM", "LOWER", "UPPER", "ROUND", "ABS", "DATE_FORMAT",
  "TO_DATE", "CAST", "MAX", "ROW_NUMBER", "RANK", "DENSE_RANK", "PARTITION",
]);

/** 对单行 SQL 做轻量语法高亮（字符串 / 注释 / 数字 / 关键字 / 函数）。 */
function highlightSqlLine(line: string): React.ReactNode[] {
  const regex = /('(?:[^']|'')*'|`(?:[^`]|``)*`|--[^\n]*|\b[A-Za-z_][A-Za-z0-9_]*\b|\b\d+(?:\.\d+)?\b)/g;
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(line)) !== null) {
    if (match.index > last) nodes.push(line.slice(last, match.index));
    const token = match[0];
    let cls = "";
    if (token.startsWith("'") || token.startsWith("`")) {
      cls = "text-amber-300";
    } else if (token.startsWith("--")) {
      cls = "text-slate-500 italic";
    } else if (/^\d/.test(token)) {
      cls = "text-orange-300";
    } else if (SQL_KEYWORDS.has(token.toUpperCase())) {
      cls = "text-sky-300 font-medium";
    } else if (SQL_FUNCTIONS.has(token.toUpperCase())) {
      cls = "text-violet-300";
    }
    nodes.push(<span key={key++} className={cls}>{token}</span>);
    last = match.index + token.length;
  }
  if (last < line.length) nodes.push(line.slice(last));
  return nodes;
}

/** SQL 代码块：默认折叠为单行预览，点击展开完整内容（带行号 + 语法高亮），支持复制。 */
export function CollapsibleSql({
  sql,
  previewLines = 1,
  className,
  defaultOpen = false,
  label = "SQL",
}: Props) {
  const [open, setOpen] = React.useState(defaultOpen);
  const lines = React.useMemo(() => (sql || "").split("\n"), [sql]);
  const preview = lines.slice(0, previewLines).join(" ").trim() || "（无 SQL）";

  function copy() {
    navigator.clipboard
      .writeText(sql || "")
      .then(() => toast.success("已复制 SQL"))
      .catch(() => toast.error("复制失败"));
  }

  return (
    <div className={cn("overflow-hidden rounded-md border bg-slate-950", className)}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11px] text-slate-300 hover:bg-slate-900"
      >
        {open ? <ChevronDown className="h-3 w-3 shrink-0" /> : <ChevronRight className="h-3 w-3 shrink-0" />}
        <span className="shrink-0 font-medium text-slate-400">{label}</span>
        {!open && <span className="truncate font-mono text-slate-500">{preview}</span>}
      </button>
      {open && (
        <div className="border-t border-slate-800">
          <div className="flex justify-end px-2 pt-1">
            <button
              type="button"
              onClick={copy}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            >
              <Copy className="h-3 w-3" /> 复制
            </button>
          </div>
          <pre className="max-h-64 overflow-auto px-2.5 pb-2.5 font-mono text-[11px] leading-5 text-slate-200">
            {lines.map((line, i) => (
              <div key={i} className="flex">
                <span className="mr-3 inline-block w-6 shrink-0 select-none text-right text-slate-600">{i + 1}</span>
                <span className="whitespace-pre-wrap break-all">{highlightSqlLine(line)}</span>
              </div>
            ))}
          </pre>
        </div>
      )}
    </div>
  );
}
