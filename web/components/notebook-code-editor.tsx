"use client";

import Editor, { loader, type Monaco } from "@monaco-editor/react";
import * as React from "react";
import type * as monacoNs from "monaco-editor";

import {
  completePython,
  type PythonCompletionPayload,
  type CellLanguage,
} from "@/lib/notebooks";

// Monaco 资源自托管于 public/monaco/vs（内网部署不依赖 CDN）
loader.config({ paths: { vs: "/monaco/vs" } });

const MONACO_LANGUAGE: Record<CellLanguage, string> = {
  python: "python",
  sql: "sql",
  markdown: "markdown",
  media: "plaintext",
};

// --------------------------------------------------------------------------- //
// 通用 SQL 代码补全：关键词 + 常用函数 + 语句模板（仅注册一次）
// --------------------------------------------------------------------------- //
const SQL_KEYWORDS = [
  "SELECT", "FROM", "WHERE", "GROUP BY", "HAVING", "ORDER BY", "LIMIT", "OFFSET",
  "JOIN", "INNER JOIN", "LEFT JOIN", "RIGHT JOIN", "FULL OUTER JOIN", "CROSS JOIN",
  "ON", "AS", "AND", "OR", "NOT", "NULL", "IS NULL", "IS NOT NULL", "IN", "NOT IN",
  "BETWEEN", "LIKE", "EXISTS", "UNION", "UNION ALL", "DISTINCT", "INSERT INTO",
  "VALUES", "UPDATE", "SET", "DELETE FROM", "CREATE TABLE", "CREATE VIEW",
  "CREATE INDEX", "CREATE DATABASE", "DROP TABLE", "DROP VIEW", "ALTER TABLE",
  "ADD COLUMN", "PRIMARY KEY", "FOREIGN KEY", "REFERENCES", "WITH", "CASE",
  "WHEN", "THEN", "ELSE", "END", "CAST", "ASC", "DESC", "USE", "SHOW", "DESCRIBE",
  "EXPLAIN", "TRUNCATE", "COMMIT", "ROLLBACK", "BEGIN", "TRANSACTION",
];

const SQL_FUNCTIONS = [
  "COUNT", "SUM", "AVG", "MIN", "MAX", "ROUND", "CONCAT", "SUBSTR", "SUBSTRING",
  "UPPER", "LOWER", "LENGTH", "TRIM", "ABS", "CEIL", "FLOOR", "COALESCE", "NULLIF",
  "IF", "IFNULL", "NOW", "CURRENT_DATE", "DATE_FORMAT", "DATEDIFF", "DATE_ADD",
  "DATE_SUB", "ROW_NUMBER", "RANK", "DENSE_RANK", "MD5", "REGEXP_REPLACE",
];

const SQL_SNIPPETS: Array<{ label: string; body: string; detail: string }> = [
  {
    label: "SELECT * FROM …",
    body: "SELECT *\nFROM ${1:table}\nLIMIT ${2:100};",
    detail: "查询全表（模板）",
  },
  {
    label: "SELECT … WHERE …",
    body: "SELECT ${1:columns}\nFROM ${2:table}\nWHERE ${3:condition}\nLIMIT ${4:100};",
    detail: "条件查询（模板）",
  },
  {
    label: "SELECT … GROUP BY …",
    body: "SELECT ${1:dim}, COUNT(*) AS cnt\nFROM ${2:table}\nGROUP BY ${1:dim}\nORDER BY cnt DESC;",
    detail: "分组统计（模板）",
  },
  {
    label: "SELECT … JOIN …",
    body: "SELECT a.${1:col}, b.${2:col}\nFROM ${3:table_a} a\nLEFT JOIN ${4:table_b} b\n  ON a.${5:key} = b.${5:key};",
    detail: "关联查询（模板）",
  },
  {
    label: "INSERT INTO … VALUES …",
    body: "INSERT INTO ${1:table} (${2:column})\nVALUES (${3:value});",
    detail: "插入数据（模板）",
  },
  {
    label: "UPDATE … SET …",
    body: "UPDATE ${1:table}\nSET ${2:column} = ${3:value}\nWHERE ${4:condition};",
    detail: "更新数据（模板）",
  },
  {
    label: "CREATE TABLE …",
    body: "CREATE TABLE ${1:table} (\n  ${2:id BIGINT},\n  ${3:name STRING}\n);",
    detail: "建表（模板）",
  },
];

let sqlCompletionRegistered = false;

// --------------------------------------------------------------------------- //
// Jupyter 式 Python 补全：由常驻内核返回运行时变量 + IPython/Jedi 结果
// --------------------------------------------------------------------------- //
let pythonCompletionRegistered = false;
let pythonCompletionContext = { notebookId: 0, kernel: "" };
let pythonKindMap: Record<string, monacoNs.languages.CompletionItemKind> = {};
const pythonCompletionCache = new Map<string, PythonCompletionPayload>();

function registerPythonCompletions(
  monaco: Monaco,
  notebookId: number,
  kernel: string
) {
  if (
    pythonCompletionContext.notebookId !== notebookId ||
    pythonCompletionContext.kernel !== kernel
  ) {
    pythonCompletionCache.clear();
  }
  pythonCompletionContext = { notebookId, kernel };
  if (pythonCompletionRegistered) return;
  pythonCompletionRegistered = true;
  const K = monaco.languages.CompletionItemKind;
  pythonKindMap = {
    module: K.Module,
    function: K.Function,
    method: K.Method,
    class: K.Class,
    keyword: K.Keyword,
    file: K.File,
    folder: K.Folder,
    variable: K.Variable,
    property: K.Property,
  };

  monaco.languages.registerCompletionItemProvider("python", {
    triggerCharacters: ["."],
    provideCompletionItems: async (
      model: monacoNs.editor.ITextModel,
      position: monacoNs.Position,
      token: monacoNs.CancellationToken
    ) => {
      const ctx = pythonCompletionContext;
      if (!ctx.notebookId) return { suggestions: [] };
      const code = model.getValue();
      const cursor = model.getOffsetAt(position);
      const cacheKey = `${ctx.notebookId}|${ctx.kernel}|${cursor}|${code.slice(
        Math.max(0, cursor - 400),
        cursor
      )}`;
      let payload = pythonCompletionCache.get(cacheKey);
      if (!payload) {
        try {
          payload = await completePython(ctx.notebookId, code, cursor);
          if (pythonCompletionCache.size >= 80) pythonCompletionCache.clear();
          pythonCompletionCache.set(cacheKey, payload);
        } catch {
          return { suggestions: [] };
        }
      }
      if (token.isCancellationRequested || !payload.completions.length) {
        return { suggestions: [] };
      }
      const start = model.getPositionAt(
        Math.max(0, Math.min(payload.start, code.length))
      );
      const end = model.getPositionAt(
        Math.max(0, Math.min(payload.end, code.length))
      );
      const range = {
        startLineNumber: start.lineNumber,
        startColumn: start.column,
        endLineNumber: end.lineNumber,
        endColumn: end.column,
      };
      return {
        suggestions: payload.completions.map((item, index) => ({
          label: item.label,
          kind: pythonKindMap[item.kind] ?? K.Property,
          detail: item.detail || undefined,
          insertText: item.label,
          range,
          sortText: item.sortText ?? String(index).padStart(4, "0"),
        })),
      };
    },
  });
}

function registerSqlCompletions(monaco: Monaco) {
  if (sqlCompletionRegistered) return;
  sqlCompletionRegistered = true;

  monaco.languages.registerCompletionItemProvider("sql", {
    triggerCharacters: ["."],
    provideCompletionItems(model: monacoNs.editor.ITextModel, position: monacoNs.Position) {
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      const { Keyword, Function: FunctionKind, Snippet } =
        monaco.languages.CompletionItemKind;

      const suggestions = [
        ...SQL_KEYWORDS.map((kw) => ({
          label: kw,
          kind: Keyword,
          insertText: kw,
          detail: "SQL 关键词",
          range,
        })),
        ...SQL_FUNCTIONS.map((fn) => ({
          label: fn,
          kind: FunctionKind,
          insertText: `${fn}(\${1:})`,
          insertTextRules:
            monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          detail: "SQL 函数",
          range,
        })),
        ...SQL_SNIPPETS.map((snippet) => ({
          label: snippet.label,
          kind: Snippet,
          insertText: snippet.body,
          insertTextRules:
            monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          detail: snippet.detail,
          range,
        })),
      ];
      return { suggestions };
    },
  });
}

export default function NotebookCodeEditor({
  value,
  language,
  editable,
  fontSize,
  notebookId = 0,
  kernel = "",
  highlightMode = false,
  highlightLines = [],
  onLineNumberClick,
  onChange,
  onFocus,
  onKeyDown,
  readOnlyMessage = "归档状态下无法编辑",
}: {
  value: string;
  language: CellLanguage;
  editable: boolean;
  fontSize: number;
  /** 笔记 ID 与解释器，用于向常驻内核请求 Jupyter 式 Python 补全。 */
  notebookId?: number;
  kernel?: string;
  /** 行高亮编辑模式：开启后点击行号可新增 / 取消高亮；关闭时高亮仍显示但不影响编辑与运行。 */
  highlightMode?: boolean;
  highlightLines?: number[];
  onLineNumberClick?: (line: number) => void;
  onChange: (value: string) => void;
  onFocus?: () => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  readOnlyMessage?: string;
}) {
  // 行高随字号缩放（13px 时保持原 20px 行高），Monaco 需显式高度：
  // 先按行数估算，挂载后按真实内容高度同步，折叠代码时同步收缩，不留空白。
  const lineHeight = Math.round(fontSize * 20 / 13);
  const lineCount = Math.max(value.split("\n").length, 1);
  const estimatedHeight = lineCount * lineHeight + 12;
  const [contentHeight, setContentHeight] = React.useState<number | null>(null);
  const height = contentHeight ?? estimatedHeight;

  const editorRef = React.useRef<monacoNs.editor.IStandaloneCodeEditor | null>(null);
  const mouseDisposableRef = React.useRef<monacoNs.IDisposable | null>(null);
  const highlightModeRef = React.useRef(highlightMode);
  const onLineNumberClickRef = React.useRef(onLineNumberClick);
  const [, setEditorReady] = React.useState(false);
  const [contextMenuOpen, setContextMenuOpen] = React.useState(false);
  highlightModeRef.current = highlightMode;
  onLineNumberClickRef.current = onLineNumberClick;

  React.useEffect(() => () => mouseDisposableRef.current?.dispose(), []);

  // 高亮层铺满整行（含行号列），与 Zensical 代码块 hl_lines 一致；
  // Monaco 的 isWholeLine 装饰只覆盖内容区，无法覆盖行号列，故用底层背景层实现。
  // 高亮与「行高亮编辑模式」解耦：无论模式开关状态，已有高亮始终显示，且不参与代码执行。
  const visibleHighlightLines = highlightLines.filter(
    (line) => line >= 1 && line <= lineCount
  );
  const highlightVisible = highlightMode || visibleHighlightLines.length > 0;
  // Monaco 右键菜单挂载在 .monaco-editor 内部，默认 z-[1] 会被 DOM 中更靠后的
  // 相邻单元编辑器（同为 z-[1]）与悬浮工具条（z-30/z-40）盖住；聚焦时整体抬高层级，
  // 保证右键菜单始终位于所有单元之上。
  const wrapperClass = [
    contextMenuOpen ? "relative z-[60]" : "relative z-[1] focus-within:z-[60]",
    highlightVisible ? "nb-highlight-mode" : "",
    highlightMode ? "nb-highlight-interactive" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className="relative"
      onKeyDown={onKeyDown}
      onContextMenuCapture={() => setContextMenuOpen(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setContextMenuOpen(false);
        }
      }}
    >
      {visibleHighlightLines.length > 0 && (
        <div className="nb-highlight-overlay" aria-hidden="true">
          {visibleHighlightLines.map((line) => (
            <div
              key={line}
              className="nb-highlight-row"
              style={{ top: 4 + (line - 1) * lineHeight, height: lineHeight }}
            />
          ))}
        </div>
      )}
      <div className={wrapperClass}>
        <Editor
        height={height}
        theme="vs"
        language={MONACO_LANGUAGE[language]}
        value={value}
        onChange={(next) => onChange(next ?? "")}
        onMount={(editor, monaco) => {
          editorRef.current = editor;
          setEditorReady(true);
          // Monaco 折叠后隐藏行不再占位，按真实内容高度收缩编辑器（同时兼容自动换行）。
          const syncHeight = () => {
            const next = Math.ceil(editor.getContentHeight());
            if (next > 0) {
              setContentHeight((prev) =>
                prev !== null && Math.abs(prev - next) < 2 ? prev : next
              );
            }
          };
          editor.onDidContentSizeChange(syncHeight);
          editor.onDidChangeHiddenAreas(() => window.requestAnimationFrame(syncHeight));
          window.requestAnimationFrame(syncHeight);
          registerSqlCompletions(monaco);
          if (notebookId > 0) registerPythonCompletions(monaco, notebookId, kernel);
          editor.onDidFocusEditorText(() => {
            // 运行单元后变量可能变化，重新聚焦时清空补全缓存
            pythonCompletionCache.clear();
            onFocus?.();
          });
          mouseDisposableRef.current?.dispose();
          mouseDisposableRef.current = editor.onMouseDown((event) => {
            if (!highlightModeRef.current) return;
            if (event.target.type !== monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS)
              return;
            const line = event.target.position?.lineNumber;
            if (!line) return;
            event.event.preventDefault();
            event.event.stopPropagation();
            // Monaco 点击行号会顺带选中该行文本，清除选区以保持高亮视图干净
            editor.setSelection(new monaco.Selection(line, 1, line, 1));
            onLineNumberClickRef.current?.(line);
          });
        }}
        loading={null}
        options={{
          readOnly: !editable,
          readOnlyMessage: { value: readOnlyMessage },
          fontSize,
          lineHeight,
          // 固定使用等宽字体栈，保证空格与字母宽度一致（macOS 用 SF Mono/Menlo，Windows 用 Consolas）
          fontFamily: "'SF Mono', Menlo, Monaco, Consolas, 'Courier New', monospace",
          fontLigatures: false,
          letterSpacing: 0,
          minimap: { enabled: false },
          lineNumbers: "on",
          lineNumbersMinChars: 2,
          folding: true,
          foldingHighlight: editable,
          showFoldingControls: "mouseover",
          glyphMargin: false,
          renderLineHighlight: highlightVisible || !editable ? "none" : "line",
          scrollBeyondLastLine: false,
          overviewRulerLanes: 0,
          hideCursorInOverviewRuler: true,
          wordWrap: "on",
          // Markdown（Zensical）以 4 空格缩进表达嵌套结构，关闭自动缩进避免逐行累加缩进
          autoIndent: language === "markdown" ? "none" : "advanced",
          // SQL 统一 2 空格缩进；其余语言按内容检测（Python 仍保持 4 空格）
          tabSize: language === "sql" ? 2 : 4,
          insertSpaces: true,
          detectIndentation: language !== "markdown" && language !== "sql",
          scrollbar: {
            verticalScrollbarSize: 8,
            horizontalScrollbarSize: 8,
            alwaysConsumeMouseWheel: false,
          },
          padding: { top: 4, bottom: 4 },
          contextmenu: editable,
          quickSuggestions: editable && language === "python"
            ? { other: true, comments: false, strings: false }
            : editable,
          quickSuggestionsDelay: 80,
          suggestOnTriggerCharacters: true,
          wordBasedSuggestions: language === "python" ? "off" : "currentDocument",
          // Jupyter 习惯：Enter 换行、Tab 接受补全
          acceptSuggestionOnEnter: language === "python" ? "off" : "on",
          tabCompletion: "on",
          suggestSelection: "first",
          occurrencesHighlight: editable ? "singleFile" : "off",
          selectionHighlight: editable,
          matchBrackets: editable ? "near" : "never",
          guides: {
            indentation: editable,
            highlightActiveIndentation: editable,
          },
          placeholder: "空单元 – 点击编辑",
          lineDecorationsWidth: 6,
        }}
        />
      </div>
    </div>
  );
}
