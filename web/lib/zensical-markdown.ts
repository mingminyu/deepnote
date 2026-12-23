/**
 * Zensical / Material for MkDocs 风格 Markdown 解析器（零外部解析依赖）。
 *
 * 输出 AST 而不是 HTML 字符串，配合 React 渲染从构造上避免 XSS：
 * - 原始 HTML 一律按纯文本转义展示；
 * - 链接 / 图片 URL 经过协议白名单过滤；
 * - 属性列表只保留安全的展示属性。
 *
 * 覆盖语法：标准 Markdown、表格、提示块（!!!）、折叠块（??? / ???+）、
 * GitHub callouts（> [!NOTE]）、内容标签（===）、任务列表、==高亮==、
 * ^上标^ / ~下标~ / ^^插入^^ / ~~删除~~、数学公式（$ $、$$ $$、\( \)、\[ \]）、
 * 脚注、定义列表、缩写、属性列表（{: ... }）、emoji 短码、围栏代码属性
 * （title / linenums / hl_lines）。
 */

export type Attrs = Record<string, string>;

interface InlineBase {
  attrs?: Attrs;
}

export type MdInline =
  | (InlineBase & { type: "text"; value: string })
  | (InlineBase & {
      type: "strong" | "em" | "del" | "mark" | "sup" | "sub" | "ins";
      children: MdInline[];
    })
  | (InlineBase & { type: "code"; value: string })
  | (InlineBase & {
      type: "link";
      href: string;
      title?: string;
      children: MdInline[];
    })
  | (InlineBase & { type: "image"; src: string; alt: string; title?: string })
  | (InlineBase & { type: "math"; value: string; display: boolean })
  | (InlineBase & { type: "footnoteRef"; id: string })
  | (InlineBase & { type: "emoji"; name: string; char: string })
  | (InlineBase & {
      type: "abbr";
      key: string;
      title: string;
      children: MdInline[];
    })
  | (InlineBase & { type: "br" });

export interface MdListItem {
  checked?: boolean;
  /** 任务项在原始 Markdown 中的 0-based 行号，用于反向勾选。 */
  taskLine?: number;
  children: MdBlock[];
}

export type MdBlock =
  | (InlineBase & { type: "heading"; level: number; children: MdInline[] })
  | (InlineBase & { type: "paragraph"; children: MdInline[] })
  | (InlineBase & { type: "blockquote"; children: MdBlock[] })
  | (InlineBase & {
      type: "list";
      ordered: boolean;
      start: number;
      items: MdListItem[];
    })
  | (InlineBase & {
      type: "code";
      language: string;
      code: string;
      title?: string;
      linenums?: string;
      hlLines: number[];
    })
  | (InlineBase & { type: "mathBlock"; value: string })
  | (InlineBase & { type: "hr" })
  | (InlineBase & {
      type: "table";
      header: MdInline[][];
      alignments: ("left" | "center" | "right" | null)[];
      rows: MdInline[][][];
    })
  | (InlineBase & {
      type: "admonition";
      kind: string;
      title: string | null;
      collapsed: "none" | "closed" | "open";
      inline?: "start" | "end";
      children: MdBlock[];
    })
  | (InlineBase & { type: "tabs"; tabs: { title: string; children: MdBlock[] }[] })
  | (InlineBase & {
      type: "definitionList";
      items: { term: MdInline[]; definitions: MdBlock[][] }[];
    })
  | { type: "footnotes"; items: { id: string; children: MdBlock[] }[] };

export interface ParsedMarkdown {
  blocks: MdBlock[];
  footnotes: { id: string; children: MdBlock[] }[];
  abbreviations: Record<string, string>;
}

/** Zensical 内置提示块类型与默认标题（中文）。 */
export const ADMONITION_TYPES: Record<string, { label: string; icon: string }> = {
  note: { label: "备注", icon: "note" },
  abstract: { label: "摘要", icon: "abstract" },
  summary: { label: "摘要", icon: "abstract" },
  tldr: { label: "摘要", icon: "abstract" },
  info: { label: "信息", icon: "info" },
  tip: { label: "提示", icon: "tip" },
  hint: { label: "提示", icon: "tip" },
  important: { label: "重要", icon: "tip" },
  success: { label: "成功", icon: "success" },
  check: { label: "成功", icon: "success" },
  done: { label: "成功", icon: "success" },
  question: { label: "问题", icon: "question" },
  help: { label: "问题", icon: "question" },
  faq: { label: "问题", icon: "question" },
  warning: { label: "警告", icon: "warning" },
  caution: { label: "警告", icon: "warning" },
  attention: { label: "警告", icon: "warning" },
  failure: { label: "失败", icon: "failure" },
  fail: { label: "失败", icon: "failure" },
  missing: { label: "失败", icon: "failure" },
  danger: { label: "危险", icon: "danger" },
  error: { label: "错误", icon: "danger" },
  bug: { label: "Bug", icon: "bug" },
  example: { label: "示例", icon: "example" },
  quote: { label: "引用", icon: "quote" },
  cite: { label: "引用", icon: "quote" },
};

const EMOJI: Record<string, string> = {
  smile: "😄", grinning: "😀", wink: "😉", laughing: "😆", sweat_smile: "😅",
  thinking: "🤔", neutral_face: "😐", sunglasses: "😎", heart_eyes: "😍",
  cry: "😢", sob: "😭", angry: "😠", rage: "😡", dizzy: "😵",
  thumbsup: "👍", "+1": "👍", thumbsdown: "👎", "-1": "👎",
  clap: "👏", wave: "👋", ok_hand: "👌", raised_hands: "🙌",pray: "🙏",
  tada: "🎉", sparkles: "✨", fire: "🔥", star: "⭐", star2: "🌟",
  check: "✅", white_check_mark: "✅", x: "❌", negative_squared_cross_mark: "❎",
  warning: "⚠️", no_entry: "⛔", bangbang: "‼️", question: "❓", grey_question: "❔",
  info: "ℹ️", bulb: "💡", memo: "📝", pencil: "📝", book: "📖", books: "📚",
  chart_with_upwards_trend: "📈", chart_with_downwards_trend: "📉", bar_chart: "📊",
  rocket: "🚀", ship: "🚢", bug: "🐛", wrench: "🔧", hammer: "🔨", gear: "⚙️",
  lock: "🔒", key: "🔑", magnet: "🧲", link: "🔗", paperclip: "📎",
  calendar: "📅", clock: "🕐", hourglass: "⏳", stopwatch: "⏱️",
  email: "📧", inbox_tray: "📥", outbox_tray: "📤", package: "📦",
  computer: "💻", desktop_computer: "🖥️", iphone: "📱", database: "🗄️",
  eyes: "👀", brain: "🧠", robot: "🤖", speech_balloon: "💬",
  heart: "❤️", blue_heart: "💙", green_heart: "💚", yellow_heart: "💛",
  purple_heart: "💜", 100: "💯", heavy_check_mark: "✔️",
  arrow_right: "➡️", arrow_left: "⬅️", arrow_up: "⬆️", arrow_down: "⬇️",
  white_circle: "⚪", red_circle: "🔴", green_circle: "🟢", yellow_circle: "🟡",
};

const SAFE_ATTR = /^(class|id|title|target|rel|lang|dir|align|data-[a-z0-9_-]+)$/i;

function sanitizeAttrs(raw: Attrs): Attrs {
  const result: Attrs = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!SAFE_ATTR.test(key)) continue;
    if (key.toLowerCase() === "class") {
      const classes = value
        .split(/\s+/)
        .filter((token) => /^[a-zA-Z0-9_-]+$/.test(token));
      if (classes.length) result.class = classes.join(" ");
    } else if (/^[a-zA-Z0-9_.:/ -]{0,200}$/.test(value)) {
      result[key] = value;
    }
  }
  return result;
}

/** 解析 Python-Markdown 属性列表 `{: .cls #id title="文本" }`。 */
export function parseAttrList(text: string): Attrs | null {
  const match = text.trim().match(/^\{:\s*(.*?)\s*\}\s*$/);
  if (!match) return null;
  const attrs: Attrs = {};
  const tokenRe = /([.#]?)([a-zA-Z][\w:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s}]+)))?/g;
  let found = false;
  for (const m of match[1].matchAll(tokenRe)) {
    found = true;
    const [, prefix, name, dq, sq, bare] = m;
    if (prefix === ".") attrs.class = [attrs.class, name].filter(Boolean).join(" ");
    else if (prefix === "#") attrs.id = name;
    else attrs[name] = dq ?? sq ?? bare ?? "";
  }
  return found ? sanitizeAttrs(attrs) : null;
}

/** 只放行安全协议，阻断 javascript: / data:text/html 等。 */
export function sanitizeUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (/^(https?:|mailto:|tel:|ftp:)/i.test(trimmed)) return trimmed;
  if (/^(data:image\/(png|gif|jpeg|webp|svg\+xml);base64,)/i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith("#") || trimmed.startsWith("/") || trimmed.startsWith("./") || trimmed.startsWith("../")) {
    return trimmed;
  }
  if (/^[a-zA-Z0-9_.-]+(\/[^:]*)?(\?[^#]*)?(#.*)?$/.test(trimmed)) return trimmed;
  return "";
}

function indentOf(line: string): number {
  const m = line.match(/^ */);
  return m ? m[0].length : 0;
}

function normalizeLines(source: string): string[] {
  return source
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/^\t+/, (tabs) => "    ".repeat(tabs.length)));
}

interface Definitions {
  lines: string[];
  links: Record<string, { href: string; title?: string }>;
  abbreviations: Record<string, string>;
  footnotes: Record<string, { lines: string[]; offset: number }>;
}

function extractDefinitions(lines: string[]): Definitions {
  const out = [...lines];
  const links: Definitions["links"] = {};
  const abbreviations: Definitions["abbreviations"] = {};
  const footnotes: Definitions["footnotes"] = {};

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const footnote = line.match(/^\[\^([^\]]+)\]:\s*(.*)$/);
    if (footnote) {
      const body: string[] = [footnote[2]];
      let j = i + 1;
      while (j < lines.length) {
        if (!lines[j].trim()) {
          // 允许脚注内部空行，但后面必须还有缩进行
          let k = j + 1;
          while (k < lines.length && !lines[k].trim()) k++;
          if (k < lines.length && indentOf(lines[k]) >= 4) {
            body.push("");
            j++;
            continue;
          }
          break;
        }
        if (indentOf(lines[j]) >= 4) {
          body.push(lines[j].slice(4));
          j++;
          continue;
        }
        break;
      }
      footnotes[footnote[1]] = { lines: body, offset: i + 1 };
      for (let k = i; k < j; k++) out[k] = "";
      i = j - 1;
      continue;
    }
    const abbr = line.match(/^\*\[([^\]]+)\]:\s*(.+?)\s*$/);
    if (abbr) {
      abbreviations[abbr[1]] = abbr[2];
      out[i] = "";
      continue;
    }
    const ref = line.match(/^\[([^\]]+)\]:\s*<?(\S+?)>?(?:\s+"([^"]*)"|\s+'([^']*)')?\s*$/);
    if (ref) {
      links[ref[1].toLowerCase()] = {
        href: sanitizeUrl(ref[2]),
        title: ref[3] ?? ref[4],
      };
      out[i] = "";
    }
  }
  return { lines: out, links, abbreviations, footnotes };
}

const FENCE_RE = /^(`{3,}|~{3,})\s*(.*)$/;
const ADMONITION_RE =
  /^(!!!|\?\?\?\+|\?\?\?)\s+([a-zA-Z][a-zA-Z0-9_-]*)(?:\s+(?:"([^"]*)"|'([^']*)'|([^\s]+)))?(?:\s+(inline(?:\s+end)?))?\s*$/;
const TAB_RE = /^===\s+(?:"([^"]*)"|'([^']*)'|(\S+))\s*$/;
const ATX_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR_RE = /^\s*([-*_])\s*(?:\1\s*){2,}$/;
const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;
const CALLOUT_RE = /^\[!([A-Z]+)\]\s*(.*)$/i;

function parseFenceInfo(info: string): {
  language: string;
  title?: string;
  linenums?: string;
  hlLines: number[];
} {
  let rest = info.trim();
  let language = "";
  const first = rest.match(/^([^\s{=]+)/);
  if (first) {
    language = first[1].toLowerCase();
    rest = rest.slice(first[0].length);
  }
  const title = rest.match(/(?:^|\s)title=(?:"([^"]*)"|'([^']*)'|(\S+))/);
  const linenums = rest.match(/(?:^|\s)linenums=(?:"([^"]*)"|'([^']*)'|(\S+))/);
  const hl = rest.match(/(?:^|\s)hl_lines=(?:"([^"]*)"|'([^']*)'|(\S+))/);
  const hlLines: number[] = [];
  if (hl) {
    const spec = hl[1] ?? hl[2] ?? hl[3] ?? "";
    for (const part of spec.split(/[\s,]+/)) {
      const range = part.match(/^(\d+)(?:-(\d+))?$/);
      if (!range) continue;
      const from = Number(range[1]);
      const to = Number(range[2] ?? range[1]);
      for (let n = from; n <= Math.min(to, from + 500); n++) hlLines.push(n);
    }
  }
  let n = linenums ? linenums[1] ?? linenums[2] ?? linenums[3] : undefined;
  if (n === "true" || n === "") n = "1";
  if (n === "false") n = undefined;
  return {
    language,
    title: title ? title[1] ?? title[2] ?? title[3] : undefined,
    linenums: n,
    hlLines,
  };
}

function collectIndented(
  lines: string[],
  start: number
): { content: string[]; next: number } {
  let j = start;
  while (j < lines.length && !lines[j].trim()) j++;
  if (j >= lines.length) return { content: [], next: lines.length };
  const firstIndent = indentOf(lines[j]);
  if (firstIndent < 2 || firstIndent > 4) return { content: [], next: start };
  const content: string[] = [];
  let k = start;
  while (k < lines.length) {
    if (!lines[k].trim()) {
      content.push("");
      k++;
      continue;
    }
    if (indentOf(lines[k]) >= firstIndent) {
      content.push(lines[k].slice(firstIndent));
      k++;
      continue;
    }
    break;
  }
  while (content.length && !content[content.length - 1].trim()) content.pop();
  return { content, next: k };
}

/** 判断某一行是否属于新的块级语法（用于终止未缩进的提示/折叠块正文）。 */
function isBlockBoundary(line: string, lines: string[], index: number): boolean {
  if (ADMONITION_RE.test(line)) return true;
  if (FENCE_RE.test(line)) return true;
  if (ATX_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (TAB_RE.test(line)) return true;
  if (line.trim() === "$$") return true;
  if (/^\s*>/.test(line)) return true;
  if (/^\{:\s*.*?\}\s*$/.test(line.trim())) return true;
  if (line.includes("|") && index + 1 < lines.length && TABLE_SEP_RE.test(lines[index + 1])) {
    return true;
  }
  return false;
}

/**
 * 收集提示块 / 折叠块正文：
 * 1. 优先按 2~4 空格缩进收集（与 Zensical 官方语法一致）；
 * 2. 若正文未缩进（例如 `??? question "标题"` 下一行直接写 `答案是 **42**。`），
 *    则吸收紧随其后的连续文本行，直到空行或下一个块级语法，避免正文掉到折叠块外而始终可见。
 */
function collectAdmonitionContent(
  lines: string[],
  start: number
): { content: string[]; next: number } {
  const indented = collectIndented(lines, start);
  if (indented.content.length > 0) return indented;
  const content: string[] = [];
  let k = start;
  while (k < lines.length && lines[k].trim()) {
    if (k > start && isBlockBoundary(lines[k], lines, k)) break;
    content.push(lines[k]);
    k++;
  }
  while (content.length && !content[content.length - 1].trim()) content.pop();
  return { content, next: k };
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i++;
    } else if (trimmed[i] === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += trimmed[i];
    }
  }
  cells.push(current.trim());
  return cells;
}

/** 在行内文本中查找结束分隔符（跳过转义与更长的同类分隔符串）。 */
function findClosingDelimiter(
  text: string,
  from: number,
  marker: string,
  sameChar: string
): number {
  let i = from;
  while (i < text.length) {
    if (text[i] === "\\") {
      i += 2;
      continue;
    }
    if (text.startsWith(marker, i)) {
      const before = i > 0 ? text[i - 1] : "";
      const after = text[i + marker.length] ?? "";
      if (before !== "\\" && before !== sameChar && after !== sameChar) return i;
      i += marker.length;
      continue;
    }
    i++;
  }
  return -1;
}

type InlineStyleType = "strong" | "em" | "del" | "mark" | "sup" | "sub" | "ins";

const INLINE_MARKERS: Record<string, InlineStyleType> = {
  "**": "strong",
  "__": "strong",
  "*": "em",
  _: "em",
  "~~": "del",
  "~": "sub",
  "==": "mark",
  "^^": "ins",
  "^": "sup",
};

function parseInline(
  text: string,
  linkDefs: Record<string, { href: string; title?: string }>,
  abbreviations: Record<string, string>
): MdInline[] {
  const nodes: MdInline[] = [];
  let i = 0;

  function pushText(value: string) {
    if (!value) return;
    const prev = nodes[nodes.length - 1];
    if (prev && prev.type === "text") prev.value += value;
    else nodes.push({ type: "text", value });
  }

  function attachAttrs(attrs: Attrs | null) {
    if (!attrs) return false;
    const last = nodes[nodes.length - 1];
    if (last && last.type !== "br") {
      last.attrs = { ...last.attrs, ...attrs };
      return true;
    }
    return false;
  }

  while (i < text.length) {
    const ch = text[i];

    // 反斜杠转义
    if (ch === "\\" && i + 1 < text.length && /[\\`*_{}\[\]()#+\-.!~=^>|:]/.test(text[i + 1])) {
      pushText(text[i + 1]);
      i += 2;
      continue;
    }

    // 行尾硬换行（两个及以上空格）
    if (ch === " " && / {2,}$/.test(text.slice(i)) && text.slice(i).trim()) {
      const m = text.slice(i).match(/^ {2,}/);
      nodes.push({ type: "br" });
      i += m ? m[0].length : 2;
      continue;
    }

    // 行内代码
    if (ch === "`") {
      let ticks = 1;
      while (text[i + ticks] === "`") ticks++;
      const fence = "`".repeat(ticks);
      const end = text.indexOf(fence, i + ticks);
      if (end > i + ticks) {
        nodes.push({ type: "code", value: text.slice(i + ticks, end).replace(/^ | $/g, "") });
        i = end + ticks;
        continue;
      }
    }

    // 数学公式 $$...$$ / $...$ / \(...\) / \[...\]
    if (ch === "$") {
      if (text.startsWith("$$", i)) {
        const end = text.indexOf("$$", i + 2);
        if (end > i + 2) {
          nodes.push({ type: "math", value: text.slice(i + 2, end).trim(), display: true });
          i = end + 2;
          continue;
        }
      }
      const end = text.indexOf("$", i + 1);
      const inner = end > i + 1 ? text.slice(i + 1, end) : "";
      if (
        end > i + 1 &&
        !/^\s/.test(inner) &&
        !/\s$/.test(inner) &&
        !/^\d+(\.\d+)?$/.test(inner) &&
        !inner.includes("\n")
      ) {
        nodes.push({ type: "math", value: inner, display: false });
        i = end + 1;
        continue;
      }
    }
    if (ch === "\\" && (text[i + 1] === "(" || text[i + 1] === "[")) {
      const close = text[i + 1] === "(" ? "\\)" : "\\]";
      const end = text.indexOf(close, i + 2);
      if (end > i + 2) {
        nodes.push({
          type: "math",
          value: text.slice(i + 2, end).trim(),
          display: text[i + 1] === "[",
        });
        i = end + 2;
        continue;
      }
    }

    // 属性列表（作用于前一个行内节点）
    if (text.startsWith("{:", i)) {
      const end = text.indexOf("}", i);
      if (end > i) {
        const attrs = parseAttrList(text.slice(i, end + 1));
        if (attrs && attachAttrs(attrs)) {
          i = end + 1;
          continue;
        }
      }
    }

    // 图片
    if (ch === "!" && text[i + 1] === "[") {
      const closeBracket = text.indexOf("]", i + 2);
      if (closeBracket > 0 && text[closeBracket + 1] === "(") {
        const closeParen = text.indexOf(")", closeBracket + 2);
        if (closeParen > closeBracket) {
          const alt = text.slice(i + 2, closeBracket);
          const target = text.slice(closeBracket + 2, closeParen).trim();
          const m = target.match(/^(\S+)(?:\s+(?:"([^"]*)"|'([^']*)'))?$/);
          if (m) {
            const src = sanitizeUrl(m[1]);
            if (src) nodes.push({ type: "image", src, alt, title: m[2] ?? m[3] });
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // 链接 / 脚注引用 / 参考链接
    if (ch === "[") {
      const footnote = text.slice(i).match(/^\[\^([^\]]+)\]/);
      if (footnote) {
        nodes.push({ type: "footnoteRef", id: footnote[1] });
        i += footnote[0].length;
        continue;
      }
      const closeBracket = findClosingDelimiter(text, i + 1, "]", "]");
      if (closeBracket > 0) {
        const label = text.slice(i + 1, closeBracket);
        if (text[closeBracket + 1] === "(") {
          const closeParen = text.indexOf(")", closeBracket + 2);
          if (closeParen > closeBracket) {
            const target = text.slice(closeBracket + 2, closeParen).trim();
            const m = target.match(/^(<?\S+?>?)(?:\s+(?:"([^"]*)"|'([^']*)'))?$/);
            if (m) {
              const href = sanitizeUrl(m[1].replace(/^<|>$/g, ""));
              if (href) {
                nodes.push({
                  type: "link",
                  href,
                  title: m[2] ?? m[3],
                  children: parseInline(label, linkDefs, abbreviations),
                });
                i = closeParen + 1;
                continue;
              }
            }
          }
        }
        // [label][ref] 或 [ref][]
        const refMatch = text.slice(closeBracket + 1).match(/^\[([^\]]*)\]/);
        if (refMatch) {
          const key = (refMatch[1] || label).toLowerCase();
          const def = linkDefs[key];
          if (def && def.href) {
            nodes.push({
              type: "link",
              href: def.href,
              title: def.title,
              children: parseInline(label, linkDefs, abbreviations),
            });
            i = closeBracket + 1 + refMatch[0].length;
            continue;
          }
        }
        const shortcut = linkDefs[label.toLowerCase()];
        if (shortcut && shortcut.href) {
          nodes.push({
            type: "link",
            href: shortcut.href,
            title: shortcut.title,
            children: [{ type: "text", value: label }],
          });
          i = closeBracket + 1;
          continue;
        }
      }
    }

    // 自动链接 <https://...>
    if (ch === "<") {
      const auto = text.slice(i).match(/^<(https?:\/\/[^\s<>]+|mailto:[^\s<>]+)>/);
      if (auto) {
        const href = sanitizeUrl(auto[1]);
        nodes.push({
          type: "link",
          href,
          children: [{ type: "text", value: auto[1] }],
        });
        i += auto[0].length;
        continue;
      }
    }

    // Emoji 短码
    if (ch === ":") {
      const emoji = text.slice(i).match(/^:([a-z0-9_+-]+):/i);
      if (emoji && EMOJI[emoji[1].toLowerCase()]) {
        nodes.push({
          type: "emoji",
          name: emoji[1],
          char: EMOJI[emoji[1].toLowerCase()],
        });
        i += emoji[0].length;
        continue;
      }
    }

    // 强调 / 高亮 / 上下标 / 删除线 / 插入
    if ("*_~=^".includes(ch)) {
      let run = 1;
      while (text[i + run] === ch) run++;
      const marker =
        ch === "*" || ch === "_" || ch === "~" || ch === "^"
          ? ch.repeat(Math.min(run, 2))
          : ch.repeat(2);
      if (marker.length <= run && INLINE_MARKERS[marker]) {
        const prev = i > 0 ? text[i - 1] : "";
        const next = text[i + marker.length] ?? "";
        const intrawordUnderscore = ch === "_" && /[a-zA-Z0-9]/.test(prev) && /[a-zA-Z0-9]/.test(next);
        if (!intrawordUnderscore && next.trim()) {
          const close = findClosingDelimiter(text, i + marker.length, marker, ch);
          if (close > i + marker.length) {
            const inner = text.slice(i + marker.length, close);
            if (inner.trim()) {
              nodes.push({
                type: INLINE_MARKERS[marker],
                children: parseInline(inner, linkDefs, abbreviations),
              });
              i = close + marker.length;
              continue;
            }
          }
        }
      }
    }

    pushText(ch);
    i++;
  }

  return applyAbbreviations(nodes, abbreviations);
}

function applyAbbreviations(
  nodes: MdInline[],
  abbreviations: Record<string, string>
): MdInline[] {
  const keys = Object.keys(abbreviations);
  if (!keys.length) return nodes;
  const re = new RegExp(`\\b(${keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "g");
  const result: MdInline[] = [];
  for (const node of nodes) {
    if (node.type !== "text" || !re.test(node.value)) {
      result.push(node);
      continue;
    }
    re.lastIndex = 0;
    let last = 0;
    for (const m of node.value.matchAll(re)) {
      const start = m.index ?? 0;
      if (start > last) result.push({ type: "text", value: node.value.slice(last, start) });
      result.push({
        type: "abbr",
        key: m[1],
        title: abbreviations[m[1]],
        children: [{ type: "text", value: m[1] }],
      });
      last = start + m[1].length;
    }
    if (last < node.value.length) {
      result.push({ type: "text", value: node.value.slice(last) });
    }
  }
  return result;
}

function parseBlocks(
  lines: string[],
  offset: number,
  ctx: { links: Record<string, { href: string; title?: string }>; abbreviations: Record<string, string> }
): MdBlock[] {
  const blocks: MdBlock[] = [];
  const inline = (text: string) => parseInline(text, ctx.links, ctx.abbreviations);
  let i = 0;

  function attachLast(attrs: Attrs | null) {
    if (!attrs || !blocks.length) return false;
    const last = blocks[blocks.length - 1];
    if (last.type === "footnotes") return false;
    last.attrs = { ...last.attrs, ...attrs };
    return true;
  }

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    // 独立属性行：作用于上一个块
    const standaloneAttr = line.trim().match(/^\{:\s*(.*?)\}\s*$/);
    if (standaloneAttr && blocks.length) {
      const attrs = parseAttrList(line.trim());
      if (attrs && attachLast(attrs)) {
        i++;
        continue;
      }
    }

    // 围栏代码块
    const fence = line.match(FENCE_RE);
    if (fence) {
      const marker = fence[1];
      const info = parseFenceInfo(fence[2]);
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(marker)) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: "code", ...info, code: codeLines.join("\n") });
      continue;
    }

    // 块级数学公式 $$ ... $$
    if (line.trim() === "$$") {
      const start = i + 1;
      i++;
      while (i < lines.length && lines[i].trim() !== "$$") i++;
      const value = lines.slice(start, i).join("\n").trim();
      if (i < lines.length) i++;
      blocks.push({ type: "mathBlock", value });
      continue;
    }

    // 提示块 / 折叠块
    const admonition = line.match(ADMONITION_RE);
    if (admonition) {
      const [, prefix, rawKind, dq, sq, bare, inlineMod] = admonition;
      const kind = rawKind.toLowerCase();
      const title = dq ?? sq ?? bare ?? null;
      const collapsed = prefix === "???+" ? "open" : prefix === "???" ? "closed" : "none";
      const { content, next } = collectAdmonitionContent(lines, i + 1);
      blocks.push({
        type: "admonition",
        kind,
        title: title === "" ? null : title ?? (ADMONITION_TYPES[kind]?.label ?? title ?? "备注"),
        collapsed,
        inline: inlineMod?.startsWith("end") ? "end" : inlineMod ? "start" : undefined,
        children: parseBlocks(content, offset + i + 1, ctx),
      });
      i = next;
      continue;
    }

    // 内容标签 === "Title"
    if (TAB_RE.test(line)) {
      const tabs: { title: string; children: MdBlock[] }[] = [];
      let cursor = i;
      while (cursor < lines.length) {
        const tabHeader = lines[cursor].match(TAB_RE);
        if (!tabHeader) break;
        const title = tabHeader[1] ?? tabHeader[2] ?? tabHeader[3];
        const { content, next } = collectIndented(lines, cursor + 1);
        tabs.push({
          title,
          children: parseBlocks(content, offset + cursor + 1, ctx),
        });
        cursor = next;
      }
      if (tabs.length) {
        blocks.push({ type: "tabs", tabs });
        i = cursor;
        continue;
      }
    }

    // ATX 标题
    const atx = line.match(ATX_RE);
    if (atx) {
      const trailingAttrs = atx[2].match(/\s+\{:\s*.*?\}\s*$/);
      const text = trailingAttrs ? atx[2].slice(0, trailingAttrs.index) : atx[2];
      blocks.push({
        type: "heading",
        level: atx[1].length,
        children: inline(text),
        attrs: trailingAttrs ? parseAttrList(trailingAttrs[0]) ?? undefined : undefined,
      });
      i++;
      continue;
    }

    // 水平分隔线
    if (HR_RE.test(line)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // 引用块 / GitHub callouts
    if (/^\s*>/.test(line)) {
      const quoteLines: string[] = [];
      const quoteStart = i;
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      const calloutMatch = (quoteLines[0] ?? "").match(CALLOUT_RE);
      if (calloutMatch) {
        const kind = calloutMatch[1].toLowerCase();
        const customTitle = calloutMatch[2].trim();
        quoteLines[0] = "";
        blocks.push({
          type: "admonition",
          kind: ADMONITION_TYPES[kind] ? kind : "note",
          title: customTitle || ADMONITION_TYPES[kind]?.label || "备注",
          collapsed: "none",
          children: parseBlocks(quoteLines, offset + quoteStart, ctx),
        });
      } else {
        blocks.push({
          type: "blockquote",
          children: parseBlocks(quoteLines, offset + quoteStart, ctx),
        });
      }
      continue;
    }

    // 表格
    if (line.includes("|") && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      const header = splitTableRow(line);
      const alignments = splitTableRow(lines[i + 1]).map((cell): "left" | "center" | "right" | null => {
        const left = cell.startsWith(":");
        const right = cell.endsWith(":");
        if (left && right) return "center";
        if (right) return "right";
        if (left) return "left";
        return null;
      });
      const rows: MdInline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]).map(inline));
        i++;
      }
      blocks.push({
        type: "table",
        header: header.map(inline),
        alignments,
        rows,
      });
      continue;
    }

    // 列表
    const listStart = line.match(LIST_RE);
    if (listStart) {
      const ordered = /\d/.test(listStart[2][0]);
      const baseIndent = listStart[1].length;
      const items: MdListItem[] = [];
      const startNum = ordered ? parseInt(listStart[2], 10) : 1;
      let cursor = i;
      while (cursor < lines.length) {
        const itemStartLine = offset + cursor;
        const itemMatch = lines[cursor].match(LIST_RE);
        if (!itemMatch || itemMatch[1].length !== baseIndent) break;
        if (ordered !== /\d/.test(itemMatch[2][0])) break;
        const marker = itemMatch[2];
        const contentIndent = baseIndent + marker.length + 1;
        const firstText = itemMatch[3];
        const itemLines: string[] = [firstText];
        const task = firstText.match(/^\[([ xX])\]\s+(.*)$/);
        if (task) itemLines[0] = task[2];
        cursor++;
        while (cursor < lines.length) {
          const nextLine = lines[cursor];
          if (!nextLine.trim()) {
            // 空行后若仍是同级或更深缩进，则属于当前列表
            let k = cursor + 1;
            while (k < lines.length && !lines[k].trim()) k++;
            if (k < lines.length && indentOf(lines[k]) >= contentIndent) {
              itemLines.push("");
              cursor++;
              continue;
            }
            break;
          }
          const nextIndent = indentOf(nextLine);
          const nextList = nextLine.match(LIST_RE);
          if (nextList && nextList[1].length === baseIndent) break;
          if (nextIndent >= contentIndent) {
            itemLines.push(nextLine.slice(contentIndent));
            cursor++;
            continue;
          }
          break;
        }
        const children = parseBlocks(itemLines, offset + itemStartLine, ctx);
        items.push({
          checked: task ? task[1].toLowerCase() === "x" : undefined,
          taskLine: task ? itemStartLine : undefined,
          children,
        });
      }
      if (items.length) {
        blocks.push({ type: "list", ordered, start: startNum, items });
        i = cursor;
        continue;
      }
    }

    // 定义列表
    if (i + 1 < lines.length && /^:\s+\S/.test(lines[i + 1])) {
      const items: { term: MdInline[]; definitions: MdBlock[][] }[] = [];
      let cursor = i;
      while (cursor < lines.length && lines[cursor].trim() && !/^:\s+/.test(lines[cursor])) {
        const term = lines[cursor];
        const defs: MdBlock[][] = [];
        cursor++;
        while (cursor < lines.length && /^:\s+/.test(lines[cursor])) {
          const defLines = [lines[cursor].replace(/^:\s+/, "")];
          cursor++;
          while (cursor < lines.length && lines[cursor].trim() && indentOf(lines[cursor]) >= 2) {
            defLines.push(lines[cursor].slice(2));
            cursor++;
          }
          defs.push(parseBlocks(defLines, offset + cursor - defLines.length, ctx));
        }
        items.push({ term: inline(term), definitions: defs });
      }
      if (items.length) {
        blocks.push({ type: "definitionList", items });
        i = cursor;
        continue;
      }
    }

    // 段落（含 Setext 标题与行尾属性）
    const paraLines: string[] = [line];
    i++;
    while (i < lines.length && lines[i].trim()) {
      const next = lines[i];
      if (
        FENCE_RE.test(next) ||
        ADMONITION_RE.test(next) ||
        ATX_RE.test(next) ||
        HR_RE.test(next) ||
        /^\s*>/.test(next) ||
        LIST_RE.test(next) ||
        TAB_RE.test(next) ||
        (next.includes("|") && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) ||
        /^:\s+\S/.test(next)
      ) {
        break;
      }
      paraLines.push(next);
      i++;
    }
    const lastLine = paraLines[paraLines.length - 1].trim();
    const trailingAttr = lastLine.match(/\{:\s*.*?\}\s*$/);
    const plainLast = trailingAttr
      ? paraLines[paraLines.length - 1].replace(/\{:\s*.*?\}\s*$/, "")
      : paraLines[paraLines.length - 1];
    paraLines[paraLines.length - 1] = plainLast;

    // Setext 标题（=== 一级，--- 二级）
    if (paraLines.length >= 2 && /^(=+|-+)\s*$/.test(paraLines[paraLines.length - 1].trim())) {
      const underline = paraLines.pop()!.trim();
      const level = underline[0] === "=" ? 1 : 2;
      blocks.push({
        type: "heading",
        level,
        children: inline(paraLines.join("\n")),
        attrs: trailingAttr ? parseAttrList(trailingAttr[0]) ?? undefined : undefined,
      });
      continue;
    }
    blocks.push({
      type: "paragraph",
      children: inline(paraLines.join("\n")),
      attrs: trailingAttr ? parseAttrList(trailingAttr[0]) ?? undefined : undefined,
    });
  }
  return blocks;
}

/** 解析 Zensical Markdown 源码为 AST。 */
export function parseZensical(source: string): ParsedMarkdown {
  const defs = extractDefinitions(normalizeLines(source));
  const ctx = { links: defs.links, abbreviations: defs.abbreviations };
  const blocks = parseBlocks(defs.lines, 0, ctx);
  const footnotes = Object.entries(defs.footnotes).map(([id, entry]) => ({
    id,
    children: parseBlocks(entry.lines, entry.offset, ctx),
  }));
  return { blocks, footnotes, abbreviations: defs.abbreviations };
}

/** 勾选 / 取消勾选指定行的任务列表项。 */
export function toggleTaskLine(source: string, lineNumber: number): string {
  const lines = normalizeLines(source);
  if (lineNumber < 0 || lineNumber >= lines.length) return source;
  const updated = lines[lineNumber].replace(/^(\s*(?:[-*+]|\d{1,9}[.)])\s+)\[([ xX])\]/, (_m, prefix: string, state: string) =>
    `${prefix}[${state.toLowerCase() === "x" ? " " : "x"}]`
  );
  if (updated === lines[lineNumber]) return source;
  lines[lineNumber] = updated;
  return lines.join("\n");
}
