"use client";

import * as React from "react";
import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ZensicalMarkdown } from "@/components/zensical-markdown";

interface SyntaxExample {
  title: string;
  description: string;
  syntax: string;
}

const EXAMPLES: SyntaxExample[] = [
  {
    title: "提示块（Admonitions）",
    description: "!!! 类型 \"标题\"，内容缩进 4 空格；支持 note / tip / warning / danger / success / example 等类型，可嵌套。",
    syntax: `!!! tip "提示标题"
    支持 **加粗**、[链接](https://zensical.org) 与嵌套内容：

    ??? warning "折叠的子提示"
        这是折叠内容

    !!! note
        无自定义标题时使用默认标题`,
  },
  {
    title: "可折叠块（Details）",
    description: "??? 默认收起，???+ 默认展开；配合提示类型使用。",
    syntax: `???+ note "默认展开"
    点击标题可收起，适合放详细推导。

??? question "点击展开答案"
    答案是 **42**。`,
  },
  {
    title: "内容标签（Content Tabs）",
    description: "连续的 === \"标签名\" 自动组合为一组可切换标签。",
    syntax: `=== "Python"
    \`\`\`python
    print("hello")
    \`\`\`

=== "SQL"
    \`\`\`sql
    SELECT 1;
    \`\`\``,
  },
  {
    title: "行内增强语法",
    description: "==高亮==、^上标^、~下标~、~~删除线~~、^^插入^^、:emoji: 短码。",
    syntax: `这是 ==高亮文本==、H~2~O、x^2^、~~已废弃~~、^^新增内容^^ 和 :tada: 庆祝。`,
  },
  {
    title: "代码围栏属性",
    description: "支持 title、linenums、hl_lines（行号与高亮行），右上角可一键复制。",
    syntax: `\`\`\`python title="analysis.py" linenums="1" hl_lines="2 4"
import pandas as pd
df = pd.read_csv("data.csv")
# 高亮行
print(df.head())
\`\`\``,
  },
  {
    title: "任务列表与表格",
    description: "预览中可直接点击复选框反向勾选源码；表格支持左/中/右对齐。",
    syntax: `- [x] 已完成数据清洗
- [ ] 待完成建模

| 指标 | 数值 | 结论 |
| :--- | ---: | :---: |
| 准确率 | 0.92 | 达标 |
| 召回率 | 0.88 | 待优化 |`,
  },
  {
    title: "数学公式（Arithmatex）",
    description: "行内 $...$，块级 $$...$$（同时支持 \\( \\) 与 \\[ \\]），由自托管 KaTeX 离线渲染。",
    syntax: `行内公式 $E = mc^2$ 与 \\(a^2 + b^2 = c^2\\)。

$$
\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}
$$`,
  },
  {
    title: "脚注、缩写、GitHub Callout",
    description: "脚注用 [^1] 定义；缩写用 *[HTML]: ...；> [!NOTE] 兼容 GitHub 提示语法。",
    syntax: `HTML[^1] 是网页基础，也可写 ==属性列表=={: .custom }。

[^1]: 超文本标记语言。
*[HTML]: Hyper Text Markup Language

> [!WARNING]
> GitHub 风格提示块同样支持。`,
  },
];

export function ZensicalSyntaxDialog({
  open,
  onOpenChange,
  onInsert,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInsert?: (snippet: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Zensical Markdown 语法速查</DialogTitle>
          <DialogDescription>
            兼容 Zensical / Material for MkDocs（Python-Markdown + PyMdown Extensions）常用语法，全部离线渲染。点击「插入」可将示例写入当前 Markdown 单元；若笔记中还没有 Markdown 单元，将自动新建一个并渲染预览。
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          {EXAMPLES.map((example) => (
            <div
              key={example.title}
              className="rounded-lg border border-slate-200 bg-white p-3"
            >
              <div className="mb-2 flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-slate-800">{example.title}</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">{example.description}</div>
                </div>
                {onInsert && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-6 shrink-0 gap-1 px-2 text-[11px]"
                    onClick={() => onInsert(example.syntax)}
                  >
                    <Plus className="size-3" /> 插入
                  </Button>
                )}
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                <pre className="overflow-x-auto rounded border border-slate-200 bg-slate-50 p-2 font-mono text-[11px] leading-relaxed text-slate-700">
                  {example.syntax}
                </pre>
                <div className="rounded border border-slate-200 bg-white p-2 text-xs">
                  <ZensicalMarkdown source={example.syntax} toc={false} />
                </div>
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
