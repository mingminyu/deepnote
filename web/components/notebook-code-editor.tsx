"use client";

import Editor, { loader, type Monaco } from "@monaco-editor/react";
import * as React from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import type * as monacoNs from "monaco-editor";

import {
  completePython,
  type PythonCompletionPayload,
  type CellLanguage,
} from "@/lib/notebooks";
import {
  getDictionaryCompletionTables,
  loadDictionaryCompletion,
  type DictionaryCompletionTable,
} from "@/lib/data-dictionary";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

// Monaco 资源自托管于 public/monaco/vs（内网部署不依赖 CDN）
loader.config({ paths: { vs: "/monaco/vs" } });

const MONACO_LANGUAGE: Record<CellLanguage, string> = {
  python: "python",
  sql: "sql",
  markdown: "markdown",
  media: "plaintext",
};

/** 快捷键提示前缀：macOS 用 ⌘，其余用 Ctrl（与 Monaco 默认键位一致）。 */
const MOD_KEY =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)
    ? "⌘"
    : "Ctrl";

/** 自绘右键菜单的单项：标签 + 可选快捷键提示；禁用态灰显、不可点击。 */
function ContextMenuItem({
  label,
  hint,
  disabled = false,
  onSelect,
}: {
  label: string;
  hint?: string;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onSelect}
      className={`flex w-full items-center justify-between gap-6 px-3 py-1.5 text-left ${
        disabled
          ? "cursor-default text-slate-300"
          : "hover:bg-slate-100 focus:bg-slate-100 focus:outline-none"
      }`}
    >
      <span>{label}</span>
      {hint && <span className="font-sans text-[11px] text-slate-400">{hint}</span>}
    </button>
  );
}

function ContextMenuSeparator() {
  return <div className="my-1 border-t border-slate-100" />;
}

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

// --------------------------------------------------------------------------- //
// SQL 补全的字典元数据来自 web/lib/data-dictionary.ts 的共享缓存
// （getDictionaryCompletionTables / loadDictionaryCompletion：10 分钟 TTL，
//   失败 30 秒内不重试；provider 每次键入时惰性触发加载）
// ---------------------------------------------------------------------------

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 解析 FROM / JOIN 后的表引用与别名：alias → 表引用；表引用本身也入表以便 `表.字段` 直解。 */
function buildSqlAliasMap(text: string): Map<string, string> {
  const map = new Map<string, string>();
  const stop = new Set([
    "where", "group", "order", "on", "left", "right", "inner", "outer",
    "full", "cross", "union", "limit", "having", "select", "set", "values",
    "into", "join", "from", "as",
  ]);
  const re = /\b(?:from|join)\s+([A-Za-z0-9_.]+|`[^`]+`)(?:\s+(?:as\s+)?([A-Za-z_][A-Za-z0-9_]*))?(?=[\s,;)]|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const tableRef = match[1].replace(/`/g, "");
    const alias = match[2];
    if (alias && !stop.has(alias.toLowerCase())) map.set(alias.toLowerCase(), tableRef);
    map.set(tableRef.toLowerCase(), tableRef);
  }
  return map;
}

function registerSqlCompletions(monaco: Monaco) {
  if (sqlCompletionRegistered) return;
  sqlCompletionRegistered = true;
  void loadDictionaryCompletion();

  // 标识符（可含库前缀）→ 字典表：先按 全限定名 / 表名 直配，再走别名映射。
  function resolveTableMeta(
    ident: string,
    aliasMap: Map<string, string>
  ): DictionaryCompletionTable | null {
    const tables = getDictionaryCompletionTables();
    const cleaned = ident.replace(/[`"[\]]/g, "").toLowerCase();
    if (!cleaned) return null;
    const direct = tables.find(
      (item) =>
        item.qualified.toLowerCase() === cleaned ||
        item.table.toLowerCase() === cleaned
    );
    if (direct) return direct;
    const ref = aliasMap.get(cleaned);
    if (!ref) return null;
    const refLower = ref.toLowerCase();
    return (
      tables.find(
        (item) =>
          item.qualified.toLowerCase() === refLower ||
          item.table.toLowerCase() === refLower
      ) ?? null
    );
  }

  function columnSuggestions(
    meta: DictionaryCompletionTable,
    range: { startLineNumber: number; endLineNumber: number; startColumn: number; endColumn: number },
    K: monacoNs.languages.CompletionItemKind,
    withOrigin: boolean
  ): monacoNs.languages.CompletionItem[] {
    return meta.fields.map((field) => ({
      label: field.name,
      kind: K,
      detail:
        [field.type, field.comment].filter(Boolean).join(" · ") +
        (withOrigin ? ` · ${meta.qualified}` : ""),
      insertText: field.name,
      range,
      sortText: `2${field.name.toLowerCase()}`,
    }));
  }

  monaco.languages.registerCompletionItemProvider("sql", {
    triggerCharacters: ["."],
    provideCompletionItems(
      model: monacoNs.editor.ITextModel,
      position: monacoNs.Position,
      token: monacoNs.CancellationToken
    ) {
      void loadDictionaryCompletion();
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      const { Keyword, Function: FunctionKind, Snippet, Struct, Field } =
        monaco.languages.CompletionItemKind;

      const baseSuggestions: monacoNs.languages.CompletionItem[] = [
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

      const tables = getDictionaryCompletionTables();
      if (!tables.length || token.isCancellationRequested) {
        return { suggestions: baseSuggestions };
      }

      const lineText = model.getLineContent(position.lineNumber);
      const beforeWord = lineText.slice(0, word.startColumn - 1);
      const fullText = model.getValue();

      // `表名.` / `库.表.` / `别名.`：提示该表的字段（仅列建议，避免关键词噪音）
      const dotMatch = /([A-Za-z0-9_.]+)\.$/.exec(beforeWord);
      if (dotMatch) {
        const aliasMap = buildSqlAliasMap(fullText);
        const meta = resolveTableMeta(dotMatch[1], aliasMap);
        if (meta && meta.fields.length) {
          return { suggestions: columnSuggestions(meta, range, Field, false) };
        }
        // 标识符无法解析（临时表 / 未登记表）：退回常规建议
      }

      // 表名建议：`库.表` 全限定名优先，其后为裸表名
      const tableSuggestions: monacoNs.languages.CompletionItem[] = [];
      for (const item of tables) {
        tableSuggestions.push({
          label: item.qualified,
          kind: Struct,
          detail: item.description || item.category || undefined,
          insertText: item.qualified,
          range,
          sortText: `0${item.qualified.toLowerCase()}`,
        });
        tableSuggestions.push({
          label: item.table,
          kind: Struct,
          detail: item.description ? `库 ${item.database} · ${item.description}` : `库 ${item.database}`,
          insertText: item.table,
          range,
          sortText: `1${item.table.toLowerCase()}`,
        });
      }

      // 已引用表的字段建议：SQL 文本中出现 全限定名 或 表名 即纳入
      const columnPool: monacoNs.languages.CompletionItem[] = [];
      const seen = new Set<string>();
      for (const item of tables) {
        const referenced =
          new RegExp(`\\b${escapeRegExp(item.qualified)}\\b`, "i").test(fullText) ||
          new RegExp(`\\b${escapeRegExp(item.table)}\\b`, "i").test(fullText);
        if (!referenced) continue;
        for (const field of item.fields) {
          const key = `${item.qualified}.${field.name.toLowerCase()}`;
          if (seen.has(key)) continue;
          seen.add(key);
          columnPool.push({
            label: field.name,
            kind: Field,
            detail:
              [field.type, field.comment].filter(Boolean).join(" · ") +
              ` · ${item.qualified}`,
            insertText: field.name,
            range,
            sortText: `3${field.name.toLowerCase()}`,
          });
          if (columnPool.length >= 300) break;
        }
        if (columnPool.length >= 300) break;
      }

      return {
        suggestions: [...baseSuggestions, ...tableSuggestions, ...columnPool],
      };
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
  dictionaryDatabases = [],
  dictionaryEnabled = false,
  onAddToDictionary,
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
  /** 数据字典可导入库白名单（小写比较）；右键「添加到数据字典」仅对白名单库的 `库.表` 出现。 */
  dictionaryDatabases?: string[];
  /** 是否启用右键菜单（通常为用户具备 dataDictionary:create 权限）；关闭时 Monaco 无右键菜单。 */
  dictionaryEnabled?: boolean;
  onAddToDictionary?: (qualifiedName: string) => void;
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
  highlightModeRef.current = highlightMode;
  onLineNumberClickRef.current = onLineNumberClick;
  // 右键菜单用到的最新 props（onMount 只执行一次，通过 ref 读取最新值）。
  const dictionaryDatabasesRef = React.useRef<string[]>(dictionaryDatabases);
  const dictionaryEnabledRef = React.useRef(dictionaryEnabled);
  const onAddToDictionaryRef = React.useRef(onAddToDictionary);
  dictionaryDatabasesRef.current = dictionaryDatabases;
  dictionaryEnabledRef.current = dictionaryEnabled;
  onAddToDictionaryRef.current = onAddToDictionary;
   // 自绘右键菜单（Monaco 自带菜单关闭）：添加到数据字典（条件显示）/ 查看表信息（条件显示）/ 替换 / 剪切 / 复制 / 粘贴
  const [contextMenu, setContextMenu] = React.useState<{
    x: number;
    y: number;
    /** 鼠标处 / 选区命中的白名单库 `库.表`；为 null 时不显示「添加到数据字典」 */
    tableName: string | null;
    /** 鼠标处 / 选区命中的已登记字典表；非 null 时显示「查看表信息」 */
    tableMeta: DictionaryCompletionTable | null;
  } | null>(null);
  const contextMenuHandlerRef = React.useRef<{ node: HTMLElement; handler: (event: MouseEvent) => void } | null>(null);
  /** 数据字典表名橙色高亮（SQL 单元）：decorations 集合与防抖重算入口。 */
  const decorationsRef = React.useRef<monacoNs.editor.IEditorDecorationsCollection | null>(null);
  const highlightTimerRef = React.useRef<number | null>(null);
  const tableHighlightRefreshRef = React.useRef<(() => void) | null>(null);

  // 非 SQL 语言时清除表名高亮；切回 SQL 时重算
  React.useEffect(() => {
    if (language === "sql") {
      tableHighlightRefreshRef.current?.();
      return;
    }
    decorationsRef.current?.clear();
    decorationsRef.current = null;
  }, [language]);

  React.useEffect(
    () => () => {
      mouseDisposableRef.current?.dispose();
      const attached = contextMenuHandlerRef.current;
      if (attached) attached.node.removeEventListener("contextmenu", attached.handler, true);
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    },
    []
  );

  React.useEffect(() => {
    if (!contextMenu) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setContextMenu(null);
    };
    const onReflow = () => setContextMenu(null);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onReflow);
    window.addEventListener("blur", onReflow);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("blur", onReflow);
    };
  }, [contextMenu]);

  /** 触发 Monaco 内置 action（剪切 / 复制 / 粘贴 / 替换），与原生右键菜单行为一致。 */
  function runEditorAction(actionId: string) {
    editorRef.current?.trigger("deepnote-context-menu", actionId, {});
    setContextMenu(null);
  }

  /** 提取选区或鼠标位置处的标识符 token（保留原始大小写，去反引号）。 */
  function tokenAt(
    editor: monacoNs.editor.IStandaloneCodeEditor,
    mousePosition?: monacoNs.IPosition | null
  ): string {
    const model = editor.getModel();
    const selection = editor.getSelection();
    if (!model || !selection) return "";
    const useSelection =
      !selection.isEmpty() &&
      (!mousePosition || selection.containsPosition(mousePosition));
    let text = "";
    if (useSelection) {
      text = model.getValueInRange(selection);
    } else {
      const pos = mousePosition ?? selection.getPosition();
      const lineText = model.getLineContent(pos.lineNumber);
      let start = Math.min(Math.max(pos.column - 1, 0), lineText.length);
      let end = start;
      while (start > 0 && /[A-Za-z0-9_.]/.test(lineText[start - 1])) start -= 1;
      if (end < lineText.length && /[A-Za-z0-9_.]/.test(lineText[end])) {
        while (end < lineText.length && /[A-Za-z0-9_.]/.test(lineText[end])) end += 1;
      }
      text = lineText.slice(start, end);
    }
    return text.trim().replace(/[`"[\]]+/g, "");
  }

  /** 标识符 → 已登记的字典表（全限定名 / 裸表名，大小写不敏感）。 */
  function resolveRegisteredTable(
    editor: monacoNs.editor.IStandaloneCodeEditor,
    mousePosition?: monacoNs.IPosition | null
  ): DictionaryCompletionTable | null {
    const token = tokenAt(editor, mousePosition);
    const cleaned = token.toLowerCase();
    if (!cleaned) return null;
    return (
      getDictionaryCompletionTables().find(
        (item) =>
          item.qualified.toLowerCase() === cleaned ||
          item.table.toLowerCase() === cleaned
      ) ?? null
    );
  }

  /** 选区 / 鼠标处为「白名单库的 库.表」时返回 `库.表`（供添加到数据字典）。 */
  function qualifiedDictionaryTable(
    editor: monacoNs.editor.IStandaloneCodeEditor,
    mousePosition?: monacoNs.IPosition | null
  ): string | null {
    const token = tokenAt(editor, mousePosition);
    const match = /^([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)$/.exec(token);
    if (!match) return null;
    const db = match[1].toLowerCase();
    if (!dictionaryDatabasesRef.current.some((item) => item.toLowerCase() === db)) {
      return null;
    }
    return `${match[1]}.${match[2]}`;
  }

  /** 表信息弹窗（右键「查看表信息」）：字段（可复制）/ 是否分区表 / 复制表字段。 */
  const [tableInfo, setTableInfo] = React.useState<DictionaryCompletionTable | null>(null);
  const [copiedField, setCopiedField] = React.useState<string | null>(null);
  const [fieldsCopied, setFieldsCopied] = React.useState(false);

  function copyFieldName(name: string) {
    navigator.clipboard
      .writeText(name)
      .then(() => {
        setCopiedField(name);
        window.setTimeout(() => setCopiedField(null), 1200);
      })
      .catch(() => toast.error("复制失败"));
  }

  function copyTableFields(meta: DictionaryCompletionTable) {
    // 多行格式：SELECT / FROM 大写，每个字段独立一行（首个字段无逗号前缀）。
    const statement = [
      "SELECT",
      ...meta.fields.map(
        (field, index) => `${index === 0 ? "    " : "  , "}${field.name}`
      ),
      `FROM ${meta.qualified}`,
    ].join("\n");
    navigator.clipboard
      .writeText(statement)
      .then(() => {
        setFieldsCopied(true);
        toast.success("已复制表字段");
        window.setTimeout(() => setFieldsCopied(false), 1500);
      })
      .catch(() => toast.error("复制失败"));
  }

  // 高亮层铺满整行（含行号列），与 Zensical 代码块 hl_lines 一致；
  // Monaco 的 isWholeLine 装饰只覆盖内容区，无法覆盖行号列，故用底层背景层实现。
  // 高亮与「行高亮编辑模式」解耦：无论模式开关状态，已有高亮始终显示，且不参与代码执行。
  const visibleHighlightLines = highlightLines.filter(
    (line) => line >= 1 && line <= lineCount
  );
  const highlightVisible = highlightMode || visibleHighlightLines.length > 0;
  const wrapperClass = [
    "relative z-[1] focus-within:z-[60]",
    highlightVisible ? "nb-highlight-mode" : "",
    highlightMode ? "nb-highlight-interactive" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="relative" onKeyDown={onKeyDown}>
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
          // 数据字典表名橙色高亮：内容变化后 400ms 防抖重算（SQL 单元；元数据加载完成后也刷新）
          // 优先高亮「库名.表名」整体（qualified），裸表名 occurrences 用前后环视排除
          // 出现在限定名内的情况，避免重复装饰。
          if (language === "sql") {
            const refreshTableHighlight = () => {
              const model = editor.getModel();
              if (!model) return;
              const tables = getDictionaryCompletionTables();
              const ranges: monacoNs.IRange[] = [];
              if (tables.length) {
                const text = model.getValue();
                if (text.length <= 100_000) {
                  const seen = new Set<string>();
                  for (const table of tables) {
                    const qualified = escapeRegExp(table.qualified);
                    const bare = escapeRegExp(table.table);
                    const key = table.qualified.toLowerCase();
                    if (seen.has(key)) continue;
                    seen.add(key);
                    if (!text.toLowerCase().includes(table.qualified.toLowerCase()) &&
                        !text.toLowerCase().includes(bare.toLowerCase())) {
                      continue;
                    }
                    const pattern =
                      `(?<![A-Za-z0-9_])${qualified}(?![A-Za-z0-9_])` +
                      `|(?<![A-Za-z0-9_.])${bare}(?![A-Za-z0-9_])`;
                    const matches = model.findMatches(
                      pattern,
                      false,
                      true,
                      false,
                      "",
                      false,
                      100
                    );
                    for (const item of matches) ranges.push(item.range);
                    if (ranges.length >= 400) break;
                  }
                }
              }
              decorationsRef.current?.clear();
              decorationsRef.current = editor.createDecorationsCollection(
                ranges.slice(0, 400).map((range) => ({
                  range,
                  options: { inlineClassName: "dd-table-highlight" },
                }))
              );
            };
            const scheduleTableHighlight = () => {
              if (highlightTimerRef.current) {
                window.clearTimeout(highlightTimerRef.current);
              }
              highlightTimerRef.current = window.setTimeout(refreshTableHighlight, 400);
            };
            tableHighlightRefreshRef.current = refreshTableHighlight;
            editor.onDidChangeModelContent(scheduleTableHighlight);
            scheduleTableHighlight();
            loadDictionaryCompletion().then(scheduleTableHighlight);
          }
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
          // 自绘右键菜单：Monaco 自带菜单已关闭（contextmenu: false），这里在捕获阶段拦截 contextmenu，
          // 弹出「添加到数据字典（命中白名单库的 库.表 且有权限时）/ 替换 / 剪切 / 复制 / 粘贴」。
          const node = editor.getDomNode();
          if (node) {
            const handler = (event: MouseEvent) => {
              event.preventDefault();
              event.stopPropagation();
              const target = editor.getTargetAtClientPoint(event.clientX, event.clientY);
              const mousePosition = target?.position ?? null;
              const tableName = dictionaryEnabledRef.current
                ? qualifiedDictionaryTable(editor, mousePosition)
                : null;
              const tableMeta = resolveRegisteredTable(editor, mousePosition);
              const width = 176;
              const x = Math.min(event.clientX, window.innerWidth - width - 8);
              const y = Math.min(event.clientY, window.innerHeight - 260);
              setContextMenu({ x, y, tableName, tableMeta });
            };
            node.addEventListener("contextmenu", handler, true);
            contextMenuHandlerRef.current = { node, handler };
          }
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
          // 单元格不提供 Monaco 右键菜单；SQL 单元的「添加到数据字典」由自绘菜单实现
          contextmenu: false,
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

      {/* 自绘右键菜单：点击遮罩 / Esc / 窗口失焦关闭；项：添加到数据字典（条件）/ 替换 / 剪切 / 复制 / 粘贴 */}
      {contextMenu && (
        <>
          <div
            className="fixed inset-0 z-[99]"
            onMouseDown={() => setContextMenu(null)}
            onContextMenu={(event) => {
              event.preventDefault();
              setContextMenu(null);
            }}
          />
          <div
            role="menu"
            className="fixed z-[100] min-w-[176px] rounded-md border border-slate-200 bg-white py-1 text-xs text-slate-700 shadow-lg"
            style={{ left: contextMenu.x, top: contextMenu.y }}
          >
            {contextMenu.tableMeta && (
              <ContextMenuItem
                label="查看表信息"
                onSelect={() => {
                  setTableInfo(contextMenu.tableMeta);
                  setContextMenu(null);
                }}
              />
            )}
            {contextMenu.tableName && (
              <ContextMenuItem
                label="添加到数据字典"
                onSelect={() => {
                  onAddToDictionaryRef.current?.(contextMenu.tableName ?? "");
                  setContextMenu(null);
                }}
              />
            )}
            {(contextMenu.tableMeta || contextMenu.tableName) && (
              <ContextMenuSeparator />
            )}
            <ContextMenuItem
              label="替换"
              hint={`${MOD_KEY}F2`}
              disabled={!editable}
              onSelect={() => runEditorAction("editor.action.changeAll")}
            />
            <ContextMenuSeparator />
            <ContextMenuItem
              label="剪切"
              hint={`${MOD_KEY}X`}
              disabled={!editable}
              onSelect={() => runEditorAction("editor.action.clipboardCutAction")}
            />
            <ContextMenuItem
              label="复制"
              hint={`${MOD_KEY}C`}
              onSelect={() => runEditorAction("editor.action.clipboardCopyAction")}
            />
            <ContextMenuItem
              label="粘贴"
              hint={`${MOD_KEY}V`}
              disabled={!editable}
              onSelect={() => runEditorAction("editor.action.clipboardPasteAction")}
            />
          </div>
        </>
      )}

      {/* 「查看表信息」弹窗：字段（点击复制字段名）/ 是否分区表 / 复制表字段 */}
      {tableInfo && (
        <Dialog open onOpenChange={(open) => !open && setTableInfo(null)}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="break-all font-mono text-base">
                {tableInfo.qualified}
              </DialogTitle>
              <DialogDescription className="flex flex-wrap items-center gap-2">
                {tableInfo.description && (
                  <span className="text-slate-600">{tableInfo.description}</span>
                )}
                <span
                  className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                    tableInfo.isPartition
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {tableInfo.isPartition
                    ? `分区表 · ${tableInfo.partitionCount} 个分区`
                    : "非分区表"}
                </span>
                <span className="text-slate-500">{tableInfo.fields.length} 个字段</span>
              </DialogDescription>
            </DialogHeader>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600">
                字段（点击复制字段名）
              </span>
              <Button
                variant="outline"
                size="sm"
                className="h-7"
                onClick={() => copyTableFields(tableInfo)}
              >
                {fieldsCopied ? (
                  <Check className="mr-1.5 h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="mr-1.5 h-3.5 w-3.5" />
                )}
                {fieldsCopied ? "已复制表字段" : "复制表字段"}
              </Button>
            </div>
            <div className="nb-scrollbar-thin max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-md border">
              {tableInfo.fields.length === 0 ? (
                <p className="px-3 py-4 text-center text-xs text-slate-400">
                  该表尚未登记字段
                </p>
              ) : (
                tableInfo.fields.map((field) => (
                  <button
                    key={field.name}
                    type="button"
                    title={`点击复制字段名 ${field.name}`}
                    onClick={() => copyFieldName(field.name)}
                    className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-slate-50"
                  >
                    <span className="min-w-0 flex-1 truncate font-mono text-emerald-700">
                      {field.name}
                    </span>
                    {copiedField === field.name ? (
                      <Check className="h-3 w-3 shrink-0 text-emerald-600" />
                    ) : (
                      <Copy className="h-3 w-3 shrink-0 text-slate-300" />
                    )}
                    <span className="w-28 shrink-0 truncate text-right font-mono text-[10px] text-slate-400">
                      {field.type}
                    </span>
                    <span
                      className="hidden w-32 shrink-0 truncate text-slate-400 sm:block"
                      title={field.comment}
                    >
                      {field.comment || "—"}
                    </span>
                  </button>
                ))
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
