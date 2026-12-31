"use client";

import * as React from "react";
import katex from "katex";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import {
  Bug,
  Check,
  ChevronRight,
  CircleHelp,
  Copy,
  Flame,
  FlaskConical,
  Info,
  MessageSquareQuote,
  NotebookText,
  OctagonAlert,
  Paperclip,
  TriangleAlert,
  Zap,
} from "lucide-react";
import { useRouter } from "next/navigation";

import {
  ADMONITION_TYPES,
  parseZensical,
  toggleTaskLine,
  type Attrs,
  type MdBlock,
  type MdInline,
  type MdListItem,
} from "@/lib/zensical-markdown";
import { ZensicalToc, type TocEntry } from "@/components/zensical-toc";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("sh", bash);
hljs.registerLanguage("shell", bash);
hljs.registerLanguage("css", css);
hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("js", javascript);
hljs.registerLanguage("json", json);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("md", markdown);
hljs.registerLanguage("python", python);
hljs.registerLanguage("py", python);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("ts", typescript);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("html", xml);
hljs.registerLanguage("yaml", yaml);
hljs.registerLanguage("yml", yaml);

/** Zensical modern 主题官方 admonition 图标（Lucide）。 */
const ADMONITION_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  note: Paperclip,
  abstract: NotebookText,
  info: Info,
  tip: Flame,
  success: Check,
  question: CircleHelp,
  warning: TriangleAlert,
  failure: OctagonAlert,
  danger: Zap,
  bug: Bug,
  example: FlaskConical,
  quote: MessageSquareQuote,
};

function attrProps(attrs?: Attrs, baseClassName?: string): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  if (!attrs) {
    if (baseClassName) props.className = baseClassName;
    return props;
  }
  const classes = [baseClassName, attrs.class].filter(Boolean).join(" ");
  if (classes) props.className = classes;
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") continue;
    if (key === "id" || key === "title" || key === "target" || key === "rel" || key === "lang" || key === "dir") {
      props[key] = value;
    } else if (key.startsWith("data-")) {
      props[key] = value;
    }
  }
  return props;
}

function highlightLine(code: string, language: string): string {
  const lower = language.toLowerCase();
  if (!lower || !hljs.getLanguage(lower) || code.length > 100000) return "";
  try {
    return hljs.highlight(code, { language: lower, ignoreIllegals: true }).value;
  } catch {
    return "";
  }
}

function CodeBlock({
  language,
  code,
  title,
  linenums,
  hlLines,
  attrs,
}: {
  language: string;
  code: string;
  title?: string;
  linenums?: string;
  hlLines: number[];
  attrs?: Attrs;
}) {
  const [copied, setCopied] = React.useState(false);
  const lines = React.useMemo(() => code.split("\n"), [code]);
  const useLines = Boolean(linenums) || hlLines.length > 0;
  const startLine = linenums ? Math.max(1, parseInt(linenums.split(/\s+/)[0], 10) || 1) : 1;
  const highlighted = React.useMemo(
    () => (useLines ? lines.map((line) => highlightLine(line, language)) : [highlightLine(code, language)]),
    [useLines, lines, code, language]
  );
  const hlSet = React.useMemo(() => new Set(hlLines), [hlLines]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // 剪贴板不可用时静默忽略
    }
  }

  return (
    <div className="zm-code" {...attrProps(attrs, "zm-code")}>
      <div className="zm-code-head">
        <span className="zm-code-title">{title || language || "代码"}</span>
        <button type="button" className="zm-code-copy" onClick={copy} title="复制代码">
          {copied ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
          <span>{copied ? "已复制" : "复制"}</span>
        </button>
      </div>
      <pre className="zm-code-pre">
        <code className={language ? `language-${language}` : undefined}>
          {useLines ? (
            lines.map((line, index) => {
              const num = startLine + index;
              const html = highlighted[index];
              return (
                <span
                  key={index}
                  className={`zm-code-line${hlSet.has(num) ? " zm-code-line-hl" : ""}`}
                  data-linenum={linenums ? String(num) : undefined}
                >
                  {html ? (
                    <span dangerouslySetInnerHTML={{ __html: html + "\n" }} />
                  ) : (
                    line + "\n"
                  )}
                </span>
              );
            })
          ) : highlighted[0] ? (
            <span dangerouslySetInnerHTML={{ __html: highlighted[0] }} />
          ) : (
            code
          )}
        </code>
      </pre>
    </div>
  );
}

function MathNode({ value, display }: { value: string; display: boolean }) {
  const html = React.useMemo(() => {
    try {
      return katex.renderToString(value, {
        displayMode: display,
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      return "";
    }
  }, [value, display]);

  if (!html) return <code className="zm-math-fallback">{value}</code>;
  return display ? (
    <div className="zm-math-block" dangerouslySetInnerHTML={{ __html: html }} />
  ) : (
    <span className="zm-math-inline" dangerouslySetInnerHTML={{ __html: html }} />
  );
}

function InlineNodes({
  nodes,
  footnotePrefix,
}: {
  nodes: MdInline[];
  footnotePrefix: string;
}) {
  return (
    <>
      {nodes.map((node, index) => {
        const key = `${node.type}-${index}`;
        const props = attrProps(node.attrs);
        switch (node.type) {
          case "text":
            return <React.Fragment key={key}>{node.value}</React.Fragment>;
          case "strong":
            return <strong key={key} {...props}><InlineNodes nodes={node.children} footnotePrefix={footnotePrefix} /></strong>;
          case "em":
            return <em key={key} {...props}><InlineNodes nodes={node.children} footnotePrefix={footnotePrefix} /></em>;
          case "del":
            return <del key={key} {...props}><InlineNodes nodes={node.children} footnotePrefix={footnotePrefix} /></del>;
          case "mark":
            return <mark key={key} {...props}><InlineNodes nodes={node.children} footnotePrefix={footnotePrefix} /></mark>;
          case "sup":
            return <sup key={key} {...props}><InlineNodes nodes={node.children} footnotePrefix={footnotePrefix} /></sup>;
          case "sub":
            return <sub key={key} {...props}><InlineNodes nodes={node.children} footnotePrefix={footnotePrefix} /></sub>;
          case "ins":
            return <ins key={key} {...props}><InlineNodes nodes={node.children} footnotePrefix={footnotePrefix} /></ins>;
          case "code":
            return <code key={key} className={`zm-inline-code${props.className ? ` ${props.className}` : ""}`} {...props}>{node.value}</code>;
          case "link": {
            // 站内链接（以 / 开头）同页打开，由 ZensicalMarkdown 根节点拦截后走客户端路由；
            // 外部链接保持新标签页。
            const href = node.href ?? "";
            const internal = href.startsWith("/") && !href.startsWith("//");
            return (
              <a
                key={key}
                href={href}
                title={node.title}
                target={node.attrs?.target ?? (internal ? undefined : "_blank")}
                rel="noopener noreferrer"
                {...props}
              >
                <InlineNodes nodes={node.children} footnotePrefix={footnotePrefix} />
              </a>
            );
          }
          case "image":
            return <img key={key} src={node.src} alt={node.alt} title={node.title} loading="lazy" {...props} />;
          case "math":
            return <MathNode key={key} value={node.value} display={node.display} />;
          case "footnoteRef":
            return (
              <sup key={key} className="zm-footnote-ref">
                <a
                  id={`${footnotePrefix}-ref-${node.id}`}
                  href={`#${footnotePrefix}-fn-${node.id}`}
                  title="跳转到脚注"
                >
                  [{node.id}]
                </a>
              </sup>
            );
          case "emoji":
            return <span key={key} className="zm-emoji" title={`:${node.name}:`} {...props}>{node.char}</span>;
          case "abbr":
            return <abbr key={key} title={node.title} {...props}>{node.key}</abbr>;
          case "br":
            return <br key={key} />;
          default:
            return null;
        }
      })}
    </>
  );
}

function TabGroup({
  tabs,
  attrs,
  footnotePrefix,
  onToggleTask,
}: {
  tabs: { title: string; children: MdBlock[] }[];
  attrs?: Attrs;
  footnotePrefix: string;
  onToggleTask?: (line: number) => void;
}) {
  const [active, setActive] = React.useState(0);
  const current = Math.min(active, tabs.length - 1);
  return (
    <div className="zm-tabs" {...attrProps(attrs, "zm-tabs")}>
      <div className="zm-tabs-bar" role="tablist">
        {tabs.map((tab, index) => (
          <button
            key={index}
            type="button"
            role="tab"
            aria-selected={index === current}
            className={`zm-tab${index === current ? " zm-tab-active" : ""}`}
            onClick={() => setActive(index)}
          >
            {tab.title}
          </button>
        ))}
      </div>
      <div className="zm-tabs-panel" role="tabpanel">
        <BlockNodes
          blocks={tabs[current]?.children ?? []}
          footnotePrefix={footnotePrefix}
          onToggleTask={onToggleTask}
        />
      </div>
    </div>
  );
}

function Admonition({
  kind,
  title,
  collapsed,
  inline,
  children,
  attrs,
  footnotePrefix,
  onToggleTask,
}: {
  kind: string;
  title: string | null;
  collapsed: "none" | "closed" | "open";
  inline?: "start" | "end";
  children: MdBlock[];
  attrs?: Attrs;
  footnotePrefix: string;
  onToggleTask?: (line: number) => void;
}) {
  const detailsRef = React.useRef<HTMLDetailsElement>(null);
  React.useEffect(() => {
    if (detailsRef.current) detailsRef.current.open = collapsed === "open";
  }, [collapsed]);
  const meta = ADMONITION_TYPES[kind.toLowerCase()];
  const Icon = ADMONITION_ICONS[meta?.icon ?? "info"] ?? Info;
  const className = `zm-admonition zm-admonition--${meta?.icon ?? "info"}${inline ? ` zm-admonition--inline-${inline}` : ""}`;
  const titleNode = (
    <div className="zm-admonition-title">
      <Icon className="zm-admonition-icon" />
      <span>{title ?? meta?.label ?? "备注"}</span>
      {collapsed !== "none" && <ChevronRight className="zm-admonition-chevron" />}
    </div>
  );
  const bodyNode = (
    <div className="zm-admonition-body">
      <BlockNodes
        blocks={children}
        footnotePrefix={footnotePrefix}
        onToggleTask={onToggleTask}
      />
    </div>
  );
  if (collapsed !== "none") {
    // 正文必须放在 <summary> 之外：浏览器仅折叠 summary 之后的兄弟节点，
    // 若把正文也塞进 summary，无论 ??? 是否展开都会始终可见。
    return (
      <details
        ref={detailsRef}
        className={className}
        {...attrProps(attrs)}
      >
        <summary className="zm-admonition-summary">{titleNode}</summary>
        {bodyNode}
      </details>
    );
  }
  return (
    <div className={className} {...attrProps(attrs)}>
      {titleNode}
      {bodyNode}
    </div>
  );
}

function ListBlock({
  block,
  footnotePrefix,
  onToggleTask,
}: {
  block: Extract<MdBlock, { type: "list" }>;
  footnotePrefix: string;
  onToggleTask?: (line: number) => void;
}) {
  const Tag = block.ordered ? "ol" : "ul";
  return (
    <Tag
      className={`zm-list${block.ordered ? " zm-list-ordered" : ""}`}
      start={block.ordered && block.start !== 1 ? block.start : undefined}
      {...attrProps(block.attrs)}
    >
      {block.items.map((item: MdListItem, index) => (
        <li key={index} className={item.checked !== undefined ? "zm-task-item" : undefined}>
          {item.checked !== undefined && (
            <input
              type="checkbox"
              className="zm-task-checkbox"
              checked={item.checked}
              disabled={!onToggleTask || item.taskLine == null}
              onChange={() => {
                if (item.taskLine != null) onToggleTask?.(item.taskLine);
              }}
            />
          )}
          <BlockNodes
            blocks={item.children}
            footnotePrefix={footnotePrefix}
            onToggleTask={onToggleTask}
          />
        </li>
      ))}
    </Tag>
  );
}

function collectFootnoteIds(blocks: MdBlock[]): string[] {
  const ids = new Set<string>();
  function visitInline(nodes: MdInline[]) {
    for (const node of nodes) {
      if (node.type === "footnoteRef") ids.add(node.id);
      else if ("children" in node && Array.isArray(node.children)) {
        visitInline(node.children as MdInline[]);
      }
    }
  }
  function visitBlocks(list: MdBlock[]) {
    for (const block of list) {
      if (block.type === "footnotes") continue;
      if ("children" in block && Array.isArray(block.children)) {
        if (block.type === "admonition" || block.type === "blockquote") {
          visitBlocks(block.children as MdBlock[]);
        } else {
          visitInline(block.children as MdInline[]);
        }
      }
      if (block.type === "table") {
        block.header.forEach(visitInline);
        block.rows.forEach((row) => row.forEach(visitInline));
      }
      if (block.type === "tabs") block.tabs.forEach((tab) => visitBlocks(tab.children));
      if (block.type === "definitionList") {
        block.items.forEach((item) => {
          visitInline(item.term);
          item.definitions.forEach(visitBlocks);
        });
      }
      if (block.type === "list") block.items.forEach((item) => visitBlocks(item.children));
    }
  }
  visitBlocks(blocks);
  return [...ids];
}

/** 由渲染器注入「标题块 → 锚点 id」，供 TOC 跳转定位（仅 1~4 级）。 */
const HeadingIdContext = React.createContext<Map<MdBlock, string> | null>(null);

function inlineText(nodes: MdInline[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case "text":
        case "code":
        case "math":
          return node.value;
        case "emoji":
          return node.char;
        case "abbr":
          return node.key;
        case "footnoteRef":
          return "";
        case "br":
          return " ";
        default:
          return "children" in node && Array.isArray(node.children)
            ? inlineText(node.children as MdInline[])
            : "";
      }
    })
    .join("")
    .trim();
}

/** 单元格稳定的标题 ID 前缀：文档级 TOC 与单元格渲染共用，保证点击跳转命中。 */
export function headingPrefixForCell(cellId: string): string {
  return `zm-${cellId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

/** 汇总整个笔记本所有 Markdown 单元格的 1~4 级标题，层级跨单元格连续。 */
export function collectDocumentToc(
  cells: { id: string; language: string; source: string }[]
): TocEntry[] {
  const entries: TocEntry[] = [];
  const stack: { level: number; id: string }[] = [];
  for (const cell of cells) {
    if (cell.language !== "markdown" || !cell.source.trim()) continue;
    const { entries: cellEntries } = collectHeadings(
      parseZensical(cell.source).blocks,
      headingPrefixForCell(cell.id),
      stack
    );
    entries.push(...cellEntries);
  }
  return entries;
}

function collectHeadings(
  blocks: MdBlock[],
  prefix: string,
  stack: { level: number; id: string }[] = []
): { headingIds: Map<MdBlock, string>; entries: TocEntry[] } {
  const headingIds = new Map<MdBlock, string>();
  const entries: TocEntry[] = [];
  let seq = 0;

  function visit(list: MdBlock[]) {
    for (const block of list) {
      if (block.type === "heading" && block.level >= 1 && block.level <= 4) {
        const id = `${prefix}-h-${++seq}`;
        headingIds.set(block, id);
        while (stack.length > 0 && stack[stack.length - 1].level >= block.level) {
          stack.pop();
        }
        entries.push({
          id,
          level: block.level,
          text: inlineText(block.children) || `标题 ${seq}`,
          parentIds: stack.map((item) => item.id),
        });
        stack.push({ level: block.level, id });
      }
      if (block.type === "admonition" || block.type === "blockquote") {
        visit(block.children);
      } else if (block.type === "tabs") {
        block.tabs.forEach((tab) => visit(tab.children));
      } else if (block.type === "list") {
        block.items.forEach((item) => visit(item.children));
      } else if (block.type === "definitionList") {
        block.items.forEach((item) => item.definitions.forEach(visit));
      }
    }
  }
  visit(blocks);
  return { headingIds, entries };
}

function BlockNodes({
  blocks,
  footnotePrefix,
  onToggleTask,
}: {
  blocks: MdBlock[];
  footnotePrefix: string;
  onToggleTask?: (line: number) => void;
}) {
  const headingIds = React.useContext(HeadingIdContext);
  return (
    <>
      {blocks.map((block, index) => {
        const key = `b-${index}-${block.type}`;
        switch (block.type) {
          case "heading": {
            const Tag = `h${block.level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
            const props = attrProps(block.attrs, `zm-h${block.level}`);
            const anchorId = headingIds?.get(block);
            return (
              <Tag key={key} {...props} {...(anchorId ? { id: anchorId } : {})}>
                <InlineNodes nodes={block.children} footnotePrefix={footnotePrefix} />
              </Tag>
            );
          }
          case "paragraph":
            return (
              <p key={key} {...attrProps(block.attrs, "zm-p")}>
                <InlineNodes nodes={block.children} footnotePrefix={footnotePrefix} />
              </p>
            );
          case "blockquote":
            return (
              <blockquote key={key} {...attrProps(block.attrs, "zm-blockquote")}>
                <BlockNodes blocks={block.children} footnotePrefix={footnotePrefix} />
              </blockquote>
            );
          case "list":
            return (
              <ListBlock
                key={key}
                block={block}
                footnotePrefix={footnotePrefix}
                onToggleTask={onToggleTask}
              />
            );
          case "code":
            return (
              <CodeBlock
                key={key}
                language={block.language}
                code={block.code}
                title={block.title}
                linenums={block.linenums}
                hlLines={block.hlLines}
                attrs={block.attrs}
              />
            );
          case "mathBlock":
            return <MathNode key={key} value={block.value} display />;
          case "hr":
            return <hr key={key} {...attrProps(block.attrs, "zm-hr")} />;
          case "table":
            return (
              <div key={key} className="zm-table-wrap">
                <table {...attrProps(block.attrs, "zm-table")}>
                  <thead>
                    <tr>
                      {block.header.map((cell, ci) => (
                        <th
                          key={ci}
                          style={{ textAlign: block.alignments[ci] ?? undefined }}
                        >
                          <InlineNodes nodes={cell} footnotePrefix={footnotePrefix} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, ri) => (
                      <tr key={ri}>
                        {row.map((cell, ci) => (
                          <td
                            key={ci}
                            style={{ textAlign: block.alignments[ci] ?? undefined }}
                          >
                            <InlineNodes nodes={cell} footnotePrefix={footnotePrefix} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "admonition":
            return (
              <Admonition
                key={key}
                kind={block.kind}
                title={block.title}
                collapsed={block.collapsed}
                inline={block.inline}
                attrs={block.attrs}
                footnotePrefix={footnotePrefix}
                onToggleTask={onToggleTask}
              >
                {block.children}
              </Admonition>
            );
          case "tabs":
            return (
              <TabGroup
                key={key}
                tabs={block.tabs}
                attrs={block.attrs}
                footnotePrefix={footnotePrefix}
                onToggleTask={onToggleTask}
              />
            );
          case "definitionList":
            return (
              <dl key={key} {...attrProps(block.attrs, "zm-def-list")}>
                {block.items.map((item, di) => (
                  <React.Fragment key={di}>
                    <dt><InlineNodes nodes={item.term} footnotePrefix={footnotePrefix} /></dt>
                    {item.definitions.map((defs, fi) => (
                      <dd key={fi}>
                        <BlockNodes blocks={defs} footnotePrefix={footnotePrefix} />
                      </dd>
                    ))}
                  </React.Fragment>
                ))}
              </dl>
            );
          case "footnotes":
            return null;
          default:
            return null;
        }
      })}
    </>
  );
}

/** Zensical 语法渲染组件：支持编辑内容即时预览、交互式标签、任务勾选与右侧 TOC。 */
export function ZensicalMarkdown({
  source,
  onSourceChange,
  toc = true,
  headingPrefix,
}: {
  source: string;
  /** 传入后预览中的任务列表复选框可直接反向勾选到单元格源码。 */
  onSourceChange?: (next: string) => void;
  /** 是否展示单元格内目录（文档级 TOC 启用时关闭）。 */
  toc?: boolean;
  /** 稳定的标题 ID 前缀，供文档级 TOC 跳转命中。 */
  headingPrefix?: string;
}) {
  const reactId = React.useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const footnotePrefix = headingPrefix ?? `zm-${reactId}`;
  const bodyRef = React.useRef<HTMLDivElement>(null);
  const [tocHovered, setTocHovered] = React.useState(false);
  const router = useRouter();

  /** 站内链接（以 / 开头）走客户端路由，避免整页刷新；修饰键 / 外部链接走原生行为。 */
  const handleInternalLinkClick = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        event.button !== 0
      ) {
        return;
      }
      const anchor = (event.target as HTMLElement).closest("a");
      if (!anchor) return;
      const href = anchor.getAttribute("href") ?? "";
      if (!href || !href.startsWith("/") || href.startsWith("//")) return;
      if (anchor.getAttribute("target") === "_blank") return;
      event.preventDefault();
      event.stopPropagation();
      router.push(href);
    },
    [router]
  );
  const parsed = React.useMemo(() => parseZensical(source), [source]);
  const { headingIds, entries } = React.useMemo(
    () => collectHeadings(parsed.blocks, footnotePrefix),
    [parsed, footnotePrefix]
  );
  const usedFootnotes = React.useMemo(() => {
    const used = new Set(collectFootnoteIds(parsed.blocks));
    return parsed.footnotes.filter((item) => used.has(item.id));
  }, [parsed]);

  const handleToggleTask = React.useCallback(
    (line: number) => {
      if (!onSourceChange) return;
      const next = toggleTaskLine(source, line);
      if (next !== source) onSourceChange(next);
    },
    [onSourceChange, source]
  );

  if (!source.trim()) {
    return <div className="zm-empty">空 Markdown 单元 – 点击「编辑」开始撰写</div>;
  }

  const withToc = toc && entries.length > 0;

  return (
    <HeadingIdContext.Provider value={headingIds}>
      <div
        className={`zm-doc${withToc ? " zm-doc-with-toc" : ""}${withToc && tocHovered ? " zm-toc-visible" : ""}`}
        onClickCapture={handleInternalLinkClick}
        onMouseMove={withToc ? () => setTocHovered(true) : undefined}
        onMouseLeave={withToc ? () => setTocHovered(false) : undefined}
      >
        <div className="zm-doc-body" ref={bodyRef}>
          <div className="zm-root">
            <BlockNodes
              blocks={parsed.blocks}
              footnotePrefix={footnotePrefix}
              onToggleTask={onSourceChange ? handleToggleTask : undefined}
            />
            {usedFootnotes.length > 0 && (
              <section className="zm-footnotes">
                <div className="zm-footnotes-title">脚注</div>
                <ol>
                  {usedFootnotes.map((item) => (
                    <li key={item.id} id={`${footnotePrefix}-fn-${item.id}`}>
                      <BlockNodes blocks={item.children} footnotePrefix={footnotePrefix} />
                      <a
                        href={`#${footnotePrefix}-ref-${item.id}`}
                        className="zm-footnote-back"
                        title="返回正文"
                      >
                        ↩
                      </a>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>
        </div>
        {withToc && <ZensicalToc entries={entries} bodyRef={bodyRef} />}
      </div>
    </HeadingIdContext.Provider>
  );
}
