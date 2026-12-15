"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import {
  ArrowDown,
  ArrowUp,
  Braces,
  Database,
  Loader2,
  MessageSquare,
  Play,
  Plus,
  Send,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  CellComment,
  CellLanguage,
  NotebookCell,
  SqlResult,
} from "@/lib/notebooks";
import type { DataSourceOption } from "@/lib/data-sources";

const NotebookCodeEditor = dynamic(() => import("./notebook-code-editor"), {
  ssr: false,
  loading: () => (
    <div className="h-12 px-3 py-2 text-xs text-slate-400">编辑器加载中…</div>
  ),
});

interface CellProps {
  cell: NotebookCell;
  index: number;
  total: number;
  running: boolean;
  showInsert: boolean;
  dataSources: DataSourceOption[];
  author: string;
  onChange: (patch: Partial<NotebookCell>) => void;
  onInsert: (index: number) => void;
  onDelete: (index: number) => void;
  onMove: (index: number, direction: -1 | 1) => void;
  onRun: () => void;
  onAddComment: (content: string) => void;
  onDeleteComment: (commentId: string) => void;
}

function SqlResultView({ result }: { result: SqlResult }) {
  return (
    <div className="border-t border-slate-100 bg-white px-3 py-2">
      <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
        {result.ok ? (
          <>
            <span className="font-medium text-emerald-700">执行成功</span>
            <span>返回 {result.row_count} 行{result.truncated ? "（仅展示前 1000 行）" : ""}</span>
            <span>语句耗时 {result.elapsed_ms} ms</span>
            <span>运行时间 {result.finished_at}</span>
            <span>EXPLAIN {result.explain_ok ? "预检通过" : "未启用"}</span>
            {result.retries > 0 && <span className="text-amber-600">重试 {result.retries} 次</span>}
          </>
        ) : (
          <span className="font-medium text-rose-600">执行失败</span>
        )}
      </div>
      {result.error ? (
        <div className="rounded border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs text-rose-700">
          <span className="font-medium">[{result.error.stage}]</span> {result.error.message}
          {result.retries > 0 && ` · 已重试 ${result.retries} 次`}
        </div>
      ) : result.columns.length === 0 ? (
        <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-500">
          语句执行成功，无返回数据集
        </div>
      ) : (
        <div className="max-h-72 overflow-auto rounded border border-slate-200">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 bg-slate-50 text-slate-600">
              <tr>
                <th className="w-10 border-b border-r border-slate-200 px-2 py-1.5 font-medium text-slate-400">#</th>
                {result.columns.map((column, i) => (
                  <th key={i} className="whitespace-nowrap border-b border-slate-200 px-2.5 py-1.5 font-medium">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular-nums text-slate-700">
              {result.rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="hover:bg-emerald-50/40">
                  <td className="border-b border-r border-slate-100 px-2 py-1 text-slate-400">{rowIndex + 1}</td>
                  {row.map((value, colIndex) => (
                    <td key={colIndex} className="max-w-[320px] truncate border-b border-slate-100 px-2.5 py-1" title={value === null ? "NULL" : String(value)}>
                      {value === null ? <span className="italic text-slate-400">NULL</span> : String(value)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function NotebookCell({
  cell,
  index,
  total,
  running,
  showInsert,
  dataSources,
  author,
  onChange,
  onInsert,
  onDelete,
  onMove,
  onRun,
  onAddComment,
  onDeleteComment,
}: CellProps) {
  const [editing, setEditing] = React.useState(false);
  const [commentsOpen, setCommentsOpen] = React.useState(false);
  const [draft, setDraft] = React.useState("");

  function submitComment() {
    const content = draft.trim();
    if (!content) return;
    onAddComment(content);
    setDraft("");
  }

  return (
    <div onKeyDownCapture={(event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        onRun();
      }
    }}>
      {showInsert && (
        <div className="relative h-3">
          <button
            type="button"
            title="在上方插入单元"
            onClick={() => onInsert(index)}
            className="absolute left-1/2 top-0 z-10 flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-500 shadow-sm hover:border-emerald-400 hover:text-emerald-600"
          >
            <Plus className="h-3 w-3" />
          </button>
        </div>
      )}

      <div className="group rounded-lg border border-slate-200 bg-white shadow-sm transition-colors focus-within:border-emerald-300">
        <div className="flex items-center gap-2 px-3 py-1.5">
          {cell.language === "python" ? (
            <Braces className="h-4 w-4 text-violet-500" />
          ) : (
            <Database className="h-4 w-4 text-sky-500" />
          )}
          <Select
            value={cell.language}
            onValueChange={(value) => onChange({ language: value as CellLanguage })}
          >
            <SelectTrigger className="h-7 w-[92px] border-slate-200 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="python">Python</SelectItem>
              <SelectItem value="sql">SQL</SelectItem>
            </SelectContent>
          </Select>
          {cell.language === "sql" && (
            <>
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600">
                <Checkbox
                  checked={cell.explain}
                  onCheckedChange={(checked) => onChange({ explain: Boolean(checked) })}
                  className="h-3.5 w-3.5"
                />
                EXPLAIN 预检
              </label>
              <Select
                value={cell.dataSourceId ? String(cell.dataSourceId) : "0"}
                onValueChange={(value) => onChange({ dataSourceId: Number(value) })}
              >
                <SelectTrigger className="h-7 w-[150px] border-slate-200 text-xs">
                  <SelectValue placeholder="选择数据源" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">选择数据源</SelectItem>
                  {dataSources.map((source) => (
                    <SelectItem key={source.id} value={String(source.id)}>
                      {source.name} · {source.type.toUpperCase()}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          )}
          <div className="ml-auto flex items-center gap-0.5">
            <span className="mr-1 text-[11px] text-slate-400">
              {cell.executionCount ? `[${cell.executionCount}]` : ""}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-emerald-600 hover:bg-emerald-50"
              title="运行单元 (⌘/Ctrl+Enter)"
              disabled={running}
              onClick={onRun}
            >
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            </Button>
            <div className="hidden items-center group-hover:flex">
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-slate-400"
                title="上移单元"
                disabled={index === 0}
                onClick={() => onMove(index, -1)}
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-slate-400"
                title="下移单元"
                disabled={index === total - 1}
                onClick={() => onMove(index, 1)}
              >
                <ArrowDown className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-slate-400 hover:text-rose-600"
                title="删除单元"
                onClick={() => onDelete(index)}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>

        <div
          className="cursor-text border-t border-slate-100 px-1 py-1"
          onClick={() => setEditing(true)}
        >
          <NotebookCodeEditor
            value={cell.source}
            language={cell.language}
            editable={editing}
            onChange={(value) => onChange({ source: value })}
            onFocus={() => setEditing(true)}
          />
        </div>

        {cell.language === "python" && cell.outputs.length > 0 && (
          <div className="max-h-80 overflow-auto border-t border-slate-100 bg-slate-50/70 px-3 py-2 font-mono text-xs">
            {cell.outputs.map((output, i) =>
              output.output_type === "error" ? (
                <pre key={i} className="whitespace-pre-wrap text-rose-600">
                  {output.ename}: {output.evalue}
                  {output.traceback ? `\n${output.traceback}` : ""}
                </pre>
              ) : (
                <pre
                  key={i}
                  className={`whitespace-pre-wrap ${
                    output.name === "stderr" ? "text-amber-700" : "text-slate-700"
                  }`}
                >
                  {output.text}
                </pre>
              )
            )}
          </div>
        )}
        {cell.language === "sql" && cell.sqlResult && (
          <SqlResultView result={cell.sqlResult} />
        )}

        <div className="border-t border-slate-100 px-3 py-1">
          <button
            type="button"
            onClick={() => setCommentsOpen((value) => !value)}
            className="flex items-center gap-1 text-[11px] text-slate-500 hover:text-emerald-600"
          >
            <MessageSquare className="h-3 w-3" /> 评论 ({cell.comments.length})
          </button>
          {commentsOpen && (
            <div className="space-y-2 py-1.5">
              {cell.comments.map((comment: CellComment) => (
                <div key={comment.id} className="flex items-start gap-2 text-xs">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">
                    {comment.author}
                  </span>
                  <span className="flex-1 whitespace-pre-wrap text-slate-700">{comment.content}</span>
                  <span className="text-[10px] text-slate-400">{comment.createdAt}</span>
                  <button
                    type="button"
                    title="删除评论"
                    onClick={() => onDeleteComment(comment.id)}
                    className="text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
              <div className="flex items-center gap-1.5">
                <input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      submitComment();
                    }
                  }}
                  placeholder="记录结论或协作上下文…"
                  className="h-7 flex-1 rounded border border-slate-200 px-2 text-xs outline-none focus:border-emerald-400"
                />
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-emerald-600"
                  title="发送评论"
                  disabled={!draft.trim()}
                  onClick={submitComment}
                >
                  <Send className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      {index === total - 1 && (
        <div className="relative h-3">
          <button
            type="button"
            title="在下方插入单元"
            onClick={() => onInsert(index + 1)}
            className="absolute left-1/2 top-0 z-10 flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-500 shadow-sm hover:border-emerald-400 hover:text-emerald-600"
          >
            <Plus className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
}
