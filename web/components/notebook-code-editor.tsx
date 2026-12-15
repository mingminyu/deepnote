"use client";

import type * as React from "react";
import CodeMirror from "@uiw/react-codemirror";
import { python } from "@codemirror/lang-python";
import { sql } from "@codemirror/lang-sql";

import type { CellLanguage } from "@/lib/notebooks";

export default function NotebookCodeEditor({
  value,
  language,
  editable,
  onChange,
  onFocus,
  onKeyDown,
}: {
  value: string;
  language: CellLanguage;
  editable: boolean;
  onChange: (value: string) => void;
  onFocus?: () => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLDivElement>) => void;
}) {
  return (
    <CodeMirror
      value={value}
      theme="light"
      editable={editable}
      extensions={language === "python" ? [python()] : [sql()]}
      basicSetup={{
        lineNumbers: true,
        foldGutter: true,
        highlightActiveLine: editable,
        highlightActiveLineGutter: editable,
        autocompletion: editable,
      }}
      placeholder="空单元 – 点击编辑"
      onChange={onChange}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      className="text-[13px] [&_.cm-editor]:bg-transparent [&_.cm-gutters]:bg-transparent [&_.cm-content]:py-1"
    />
  );
}
