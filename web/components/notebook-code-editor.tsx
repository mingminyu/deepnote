"use client";

import Editor, { loader, type Monaco } from "@monaco-editor/react";
import type * as React from "react";
import type * as monacoNs from "monaco-editor";

import type { CellLanguage } from "@/lib/notebooks";

// Monaco 资源自托管于 public/monaco/vs（内网部署不依赖 CDN）
loader.config({ paths: { vs: "/monaco/vs" } });

const MONACO_LANGUAGE: Record<CellLanguage, string> = {
  python: "python",
  sql: "sql",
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
    body: "INSERT INTO ${1:table} (${2:columns})\nVALUES (${3:values});",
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
  onChange,
  onFocus,
  onKeyDown,
  readOnlyMessage = "归档状态下无法编辑",
}: {
  value: string;
  language: CellLanguage;
  editable: boolean;
  fontSize: number;
  onChange: (value: string) => void;
  onFocus?: () => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  readOnlyMessage?: string;
}) {
  // 行高随字号缩放（13px 时保持原 20px 行高），Monaco 需显式高度：按行数估算
  const lineHeight = Math.round(fontSize * 20 / 13);
  const lineCount = Math.max(value.split("\n").length, 1);
  const height = lineCount * lineHeight + 12;

  return (
    <div onKeyDown={onKeyDown}>
      <Editor
        height={height}
        theme="vs"
        language={MONACO_LANGUAGE[language]}
        value={value}
        onChange={(next) => onChange(next ?? "")}
        onMount={(editor, monaco) => {
          registerSqlCompletions(monaco);
          editor.onDidFocusEditorText(() => onFocus?.());
        }}
        loading={null}
        options={{
          readOnly: !editable,
          readOnlyMessage: { value: readOnlyMessage },
          fontSize,
          lineHeight,
          fontFamily:
            "ui-monospace, SFMono-Regular, Menlo, Monaco, 'JetBrains Mono', monospace",
          minimap: { enabled: false },
          lineNumbers: "on",
          lineNumbersMinChars: 2,
          folding: true,
          foldingHighlight: editable,
          showFoldingControls: "mouseover",
          glyphMargin: false,
          renderLineHighlight: editable ? "line" : "none",
          scrollBeyondLastLine: false,
          overviewRulerLanes: 0,
          hideCursorInOverviewRuler: true,
          wordWrap: "on",
          scrollbar: {
            verticalScrollbarSize: 8,
            horizontalScrollbarSize: 8,
            alwaysConsumeMouseWheel: false,
          },
          padding: { top: 4, bottom: 4 },
          contextmenu: editable,
          quickSuggestions: editable,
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
  );
}
