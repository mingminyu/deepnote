/**
 * 终端语义解析器：把 tqdm / rich 等进度条输出的 ANSI 转义序列解析为带样式的行。
 *
 * 处理 \r 回车覆盖、\n 换行、\b 退格、制表符与 CSI 光标/擦除/SGR 颜色序列，
 * 使流式进度条在浏览器输出区原地刷新，并保留 colour='green' 与 rich 的彩色高亮。
 */

import type { CSSProperties } from "react";

export interface AnsiStyle {
  fg?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  inverse?: boolean;
}

export interface AnsiSegment {
  text: string;
  style: AnsiStyle;
}

export type AnsiLine = AnsiSegment[];

interface Cell {
  ch: string;
  style: AnsiStyle;
}

/** 标准 16 色在浅色输出区上的可读配色（xterm 风格）。 */
const ANSI_16 = [
  "#1e293b", // 0 black
  "#e11d48", // 1 red
  "#16a34a", // 2 green
  "#ca8a04", // 3 yellow
  "#2563eb", // 4 blue
  "#a21caf", // 5 magenta
  "#0891b2", // 6 cyan
  "#64748b", // 7 white
  "#475569", // 8 bright black
  "#f43f5e", // 9 bright red
  "#22c55e", // 10 bright green
  "#eab308", // 11 bright yellow
  "#3b82f6", // 12 bright blue
  "#c026d3", // 13 bright magenta
  "#06b6d4", // 14 bright cyan
  "#94a3b8", // 15 bright white
];

const CUBE_LEVELS = [0, 95, 135, 175, 215, 255];

function color256(index: number): string {
  if (index < 0) return ANSI_16[0];
  if (index < 16) return ANSI_16[index];
  if (index < 232) {
    const offset = index - 16;
    const r = CUBE_LEVELS[Math.floor(offset / 36)];
    const g = CUBE_LEVELS[Math.floor((offset % 36) / 6)];
    const b = CUBE_LEVELS[offset % 6];
    return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  }
  const gray = 8 + (index - 232) * 10;
  return `#${[gray, gray, gray].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function applySgr(style: AnsiStyle, codes: number[]): AnsiStyle {
  const next: AnsiStyle = { ...style };
  for (let i = 0; i < codes.length; i += 1) {
    const code = codes[i];
    if (code === 0) {
      return {};
    }
    if (code === 1) next.bold = true;
    else if (code === 2) next.dim = true;
    else if (code === 3) next.italic = true;
    else if (code === 4) next.underline = true;
    else if (code === 7) next.inverse = true;
    else if (code === 22) {
      next.bold = false;
      next.dim = false;
    } else if (code === 23) next.italic = false;
    else if (code === 24) next.underline = false;
    else if (code === 27) next.inverse = false;
    else if (code >= 30 && code <= 37) next.fg = ANSI_16[code - 30];
    else if (code === 39) delete next.fg;
    else if (code >= 90 && code <= 97) next.fg = ANSI_16[code - 90 + 8];
    else if (code >= 40 && code <= 47) next.bg = ANSI_16[code - 40];
    else if (code === 49) delete next.bg;
    else if (code >= 100 && code <= 107) next.bg = ANSI_16[code - 100 + 8];
    else if (code === 38 || code === 48) {
      const slot = code === 38 ? "fg" : "bg";
      const kind = codes[i + 1];
      if (kind === 5 && codes[i + 2] != null) {
        next[slot] = color256(codes[i + 2]);
        i += 2;
      } else if (kind === 2 && codes[i + 4] != null) {
        const [r, g, b] = codes.slice(i + 2, i + 5);
        next[slot] = `#${[r, g, b]
          .map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0"))
          .join("")}`;
        i += 4;
      }
    }
  }
  return next;
}

/** 把带反显的样式转换为可直接用于 CSS 的颜色（默认浅底深字）。 */
export function effectiveStyle(style: AnsiStyle): CSSProperties {
  let fg = style.fg;
  let bg = style.bg;
  if (style.inverse) {
    const resolvedFg = fg ?? "#334155";
    const resolvedBg = bg ?? "#ffffff";
    fg = resolvedBg;
    bg = resolvedFg;
  }
  const css: CSSProperties = {};
  if (fg) css.color = fg;
  if (bg) css.backgroundColor = bg;
  if (style.bold) css.fontWeight = 700;
  if (style.dim) css.opacity = 0.65;
  if (style.italic) css.fontStyle = "italic";
  if (style.underline) css.textDecoration = "underline";
  return css;
}

/** 解析 ANSI 流，返回逐行带样式的文本片段。 */
export function parseAnsiStream(text: string): AnsiLine[] {
  const lines: Cell[][] = [[]];
  let row = 0;
  let col = 0;
  let style: AnsiStyle = {};

  const ensureRow = () => {
    while (lines.length <= row) lines.push([]);
  };
  const putChar = (ch: string) => {
    ensureRow();
    const line = lines[row];
    while (line.length < col) line.push({ ch: " ", style: {} });
    line[col] = { ch, style: { ...style } };
    col += 1;
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\r") {
      col = 0;
      continue;
    }
    if (ch === "\n") {
      row += 1;
      col = 0;
      ensureRow();
      continue;
    }
    if (ch === "\b") {
      col = Math.max(0, col - 1);
      continue;
    }
    if (ch === "\t") {
      const spaces = 4 - (col % 4);
      for (let k = 0; k < spaces; k += 1) putChar(" ");
      continue;
    }
    if (ch === "\u001b" && text[i + 1] === "[") {
      let j = i + 2;
      while (j < text.length && !/[A-Za-z@~]/.test(text[j])) j += 1;
      if (j >= text.length) break;
      const body = text.slice(i + 2, j);
      const final = text[j];
      const param = (fallback = 1) => {
        const match = body.match(/\d+/);
        return match ? Number(match[0]) : fallback;
      };
      if (final === "m") {
        const codes = body
          .split(";")
          .map((part) => (part === "" ? 0 : Number(part)))
          .filter((n) => Number.isFinite(n));
        style = applySgr(style, codes.length ? codes : [0]);
      } else {
        ensureRow();
        if (final === "A") {
          row = Math.max(0, row - param());
          col = Math.min(col, lines[row].length);
        } else if (final === "B") {
          row += param();
          ensureRow();
        } else if (final === "C") {
          col += param();
        } else if (final === "D") {
          col = Math.max(0, col - param());
        } else if (final === "G") {
          col = Math.max(0, param(1) - 1);
        } else if (final === "K") {
          const mode = body.split(";").pop() ?? "0";
          const line = lines[row];
          if (mode === "2") {
            lines[row] = [];
          } else if (mode === "1") {
            for (let k = 0; k <= col && k < line.length; k += 1) {
              line[k] = { ch: " ", style: {} };
            }
          } else {
            for (let k = col; k < line.length; k += 1) {
              line[k] = { ch: " ", style: {} };
            }
          }
        } else if (final === "J" && (body === "2" || body === "3")) {
          lines.length = 0;
          lines.push([]);
          row = 0;
          col = 0;
        }
        // 其余 CSI 序列（光标显隐 ?25l/?25h 等）忽略。
      }
      i = j;
      continue;
    }
    if (ch === "\u001b") continue;
    putChar(ch);
  }

  return lines.map((line) => {
    // 去掉行尾无样式空格，并把相邻同样式单元格合并为一个片段。
    let end = line.length;
    while (end > 0 && line[end - 1].ch === " ") end -= 1;
    const segments: AnsiSegment[] = [];
    for (let k = 0; k < end; k += 1) {
      const cell = line[k];
      const key = JSON.stringify(cell.style);
      const last = segments[segments.length - 1];
      if (last && JSON.stringify(last.style) === key) {
        last.text += cell.ch;
      } else {
        segments.push({ text: cell.ch, style: cell.style });
      }
    }
    return segments;
  });
}

/** 去掉 ANSI 颜色与控制序列后的纯文本（兼容旧调用）。 */
export function normalizeAnsiText(text: string): string {
  return parseAnsiStream(text)
    .map((line) => line.map((seg) => seg.text).join(""))
    .join("\n");
}
