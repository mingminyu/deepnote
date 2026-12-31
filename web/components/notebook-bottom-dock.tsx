"use client";

import * as React from "react";
import {
  PanelBottomClose,
  PanelBottomOpen,
  Plus,
  SquareTerminal,
  X,
} from "lucide-react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { API_BASE, getToken } from "@/lib/api";

export interface TerminalSession {
  id: number;
  label: string;
}

export type BottomDockTab = "ai" | "terminal";

/** 底部面板默认 / 最小 / 最大高度（px）；拖拽时上限还会受视口高度约束。 */
const DEFAULT_DOCK_HEIGHT = 150;
const MIN_DOCK_HEIGHT = 120;
const MAX_DOCK_HEIGHT = 640;

/** Bootstrap Icons `openai`（bi-openai）内联 SVG，避免额外字体依赖。 */
function OpenAiIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 16 16"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M14.949 6.547a3.94 3.94 0 0 0-.348-3.273 4.11 4.11 0 0 0-4.4-1.934A4.1 4.1 0 0 0 8.423.2 4.15 4.15 0 0 0 6.305.086a4.1 4.1 0 0 0-1.891.948 4.04 4.04 0 0 0-1.158 1.753 4.1 4.1 0 0 0-1.563.679A4 4 0 0 0 .554 4.72a3.99 3.99 0 0 0 .502 4.731 3.94 3.94 0 0 0 .346 3.274 4.11 4.11 0 0 0 4.402 1.933c.382.425.852.764 1.377.995.526.231 1.095.35 1.67.346 1.78.002 3.358-1.132 3.901-2.804a4.1 4.1 0 0 0 1.563-.68 4 4 0 0 0 1.14-1.253 3.99 3.99 0 0 0-.506-4.716m-6.097 8.406a3.05 3.05 0 0 1-1.945-.694l.096-.054 3.23-1.838a.53.53 0 0 0 .265-.455v-4.49l1.366.778q.02.011.025.035v3.722c-.003 1.653-1.361 2.992-3.037 2.996m-6.53-2.75a2.95 2.95 0 0 1-.36-2.01l.095.057L5.29 12.09a.53.53 0 0 0 .527 0l3.949-2.246v1.555a.05.05 0 0 1-.022.041L6.473 13.3c-1.454.826-3.311.335-4.15-1.098m-.85-6.94A3.02 3.02 0 0 1 3.07 3.949v3.785a.51.51 0 0 0 .262.451l3.93 2.237-1.366.779a.05.05 0 0 1-.048 0L2.585 9.342a2.98 2.98 0 0 1-1.113-4.094zm11.216 2.571L8.747 5.576l1.362-.776a.05.05 0 0 1 .048 0l3.265 1.86a3 3 0 0 1 1.173 1.207 2.96 2.96 0 0 1-.27 3.2 3.05 3.05 0 0 1-1.36.997V8.279a.52.52 0 0 0-.276-.445m1.36-2.015-.097-.057-3.226-1.855a.53.53 0 0 0-.53 0L6.249 6.153V4.598a.04.04 0 0 1 .019-.04L9.533 2.7a3.07 3.07 0 0 1 3.257.139c.474.325.843.778 1.066 1.303.223.526.289 1.103.191 1.664zM5.503 8.575 4.139 7.8a.05.05 0 0 1-.026-.037V4.049c0-.57.166-1.127.476-1.607s.752-.864 1.275-1.105a3.08 3.08 0 0 1 3.234.41l-.096.054-3.23 1.838a.53.53 0 0 0-.265.455zm.742-1.577 1.758-1 1.762 1v2l-1.755 1-1.762-1z" />
    </svg>
  );
}

interface NotebookBottomDockProps {
  notebookId: number;
  activeTab: BottomDockTab;
  onTabChange: (tab: BottomDockTab) => void;
  /** 与笔记正文一致的内容宽度类，保证 AI 输入与终端等宽对齐。 */
  widthClass: string;
  aiContent: React.ReactNode;
  sessions: TerminalSession[];
  activeId: number;
  onSelect: (id: number) => void;
  onNew: () => void;
  onClose: (id: number) => void;
  onCloseAll: () => void;
  /** 隐藏整个底部面板（AI 输入与终端一并收起；内容保持挂载，草稿与会话不丢）。 */
  hidden: boolean;
  onHiddenChange: (hidden: boolean) => void;
}

function terminalWsUrl(notebookId: number): string {
  const token = getToken() ?? "";
  const rawBase =
    API_BASE ||
    `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}`;
  const wsBase = rawBase.replace(/^http/, "ws").replace(/\/$/, "");
  return `${wsBase}/api/notebooks/${notebookId}/terminal/ws?token=${encodeURIComponent(token)}`;
}

function TerminalView({
  notebookId,
  sessionId,
  visible,
  onReady,
}: {
  notebookId: number;
  sessionId: number;
  visible: boolean;
  onReady?: (id: number, path: string) => void;
}) {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const fitRef = React.useRef<(() => void) | null>(null);
  const sendResizeRef = React.useRef<(() => void) | null>(null);
  const visibleRef = React.useRef(visible);
  visibleRef.current = visible;

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const term = new Terminal({
      convertEol: true,
      cursorBlink: true,
      fontSize: 12,
      lineHeight: 1.35,
      scrollback: 5000,
      fontFamily: "'SF Mono', Menlo, Monaco, Consolas, 'Courier New', monospace",
      theme: {
        background: "#0f172a",
        foreground: "#e2e8f0",
        cursor: "#34d399",
        selectionBackground: "#334155",
        black: "#1e293b",
        red: "#f87171",
        green: "#4ade80",
        yellow: "#facc15",
        blue: "#60a5fa",
        magenta: "#c084fc",
        cyan: "#22d3ee",
        white: "#e2e8f0",
        brightBlack: "#64748b",
        brightRed: "#fca5a5",
        brightGreen: "#86efac",
        brightYellow: "#fde047",
        brightBlue: "#93c5fd",
        brightMagenta: "#d8b4fe",
        brightCyan: "#67e8f9",
        brightWhite: "#f8fafc",
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    try {
      fit.fit();
    } catch {
      // 容器尚未完成布局时忽略一次
    }

    const ws = new WebSocket(terminalWsUrl(notebookId));

    const sendResize = () => {
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(
        JSON.stringify({
          type: "resize",
          cols: term.cols,
          rows: term.rows,
        })
      );
    };
    fitRef.current = () => {
      try {
        fit.fit();
      } catch {
        // 忽略零尺寸容器
      }
    };
    sendResizeRef.current = sendResize;

    ws.onopen = () => {
      sendResize();
    };
    ws.onmessage = (event) => {
      let msg: { type?: string; data?: string; path?: string; detail?: string };
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (msg.type === "output" && msg.data) {
        term.write(msg.data);
      } else if (msg.type === "ready" && msg.path) {
        onReady?.(sessionId, msg.path);
        sendResize();
      } else if (msg.type === "closed") {
        term.write("\r\n\x1b[33m[终端进程已退出]\x1b[0m\r\n");
      } else if (msg.type === "error") {
        term.write(`\r\n\x1b[31m${msg.detail ?? "终端启动失败"}\x1b[0m\r\n`);
      }
    };
    ws.onerror = () => {
      term.write("\r\n\x1b[31m[终端连接失败，请检查后端服务]\x1b[0m\r\n");
    };

    const dataSub = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "input", data }));
      }
    });

    const observer = new ResizeObserver(() => {
      if (!visibleRef.current) return;
      fitRef.current?.();
      sendResizeRef.current?.();
    });
    observer.observe(host);

    return () => {
      observer.disconnect();
      dataSub.dispose();
      ws.close();
      term.dispose();
      fitRef.current = null;
      sendResizeRef.current = null;
    };
    // 仅在会话创建时建立连接；visible 变化通过下方 effect 触发 fit/resize。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebookId, sessionId]);

  // 从 AI 标签切回终端标签时重新计算列宽/行高，避免显示错位。
  React.useEffect(() => {
    if (!visible) return;
    const raf = window.requestAnimationFrame(() => {
      fitRef.current?.();
      sendResizeRef.current?.();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [visible]);

  return <div ref={hostRef} className="h-full w-full bg-[#0f172a] px-2 py-1" />;
}

export function NotebookBottomDock({
  notebookId,
  activeTab,
  onTabChange,
  widthClass,
  aiContent,
  sessions,
  activeId,
  onSelect,
  onNew,
  onClose,
  onCloseAll,
  hidden,
  onHiddenChange,
}: NotebookBottomDockProps) {
  /** AI 输入与终端共用同一可拖拽高度，切换标签面板不跳动。 */
  const [height, setHeight] = React.useState(DEFAULT_DOCK_HEIGHT);
  const [resizing, setResizing] = React.useState(false);

  /** 拖动面板上沿：向上增大高度，向下缩小；与侧栏调宽保持同一实现风格。 */
  function startResize(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = height;
    // 上限随视口自适应，避免把笔记正文挤到不可见。
    const maxHeight = Math.min(
      MAX_DOCK_HEIGHT,
      Math.max(MIN_DOCK_HEIGHT, Math.floor(window.innerHeight * 0.7))
    );
    setResizing(true);
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";
    const move = (e: MouseEvent) =>
      setHeight(
        Math.min(maxHeight, Math.max(MIN_DOCK_HEIGHT, startHeight + startY - e.clientY))
      );
    const up = () => {
      setResizing(false);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  }

  return (
    <div className="shrink-0 bg-white px-6 pb-3 pt-1">
      <div className={`mx-auto ${widthClass}`}>
        {/* 隐藏后的恢复触发条：极窄占位，点击即恢复（内容保持挂载，AI 草稿与终端会话不丢） */}
        {hidden && (
          <button
            type="button"
            title="显示 AI 输入 / 终端面板"
            aria-label="显示 AI 输入 / 终端面板"
            onClick={() => onHiddenChange(false)}
            className="group flex h-7 w-full items-center justify-center gap-1.5 rounded-full border border-dashed border-slate-200 bg-slate-50 text-[11px] text-slate-400 transition-colors hover:border-violet-300 hover:bg-violet-50 hover:text-violet-600"
          >
            <PanelBottomOpen className="h-3.5 w-3.5" />
            <span>AI 输入 / 终端面板已隐藏，点击恢复</span>
          </button>
        )}
        <div style={{ display: hidden ? "none" : undefined }}>
        {/* 顶部拖拽条：向上拖动延伸输入框 / 终端高度，双击恢复默认 */}
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="拖动调整输入框高度"
          title="向上拖动增加高度，向下拖动缩小，双击恢复默认"
          onMouseDown={startResize}
          onDoubleClick={() => setHeight(DEFAULT_DOCK_HEIGHT)}
          className="group flex h-3 cursor-row-resize select-none items-center justify-center"
        >
          <span
            className={`h-1 w-10 rounded-full transition-colors ${
              resizing
                ? "bg-violet-400"
                : "bg-slate-200 group-hover:bg-violet-300"
            }`}
          />
        </div>
        <div
          className="flex overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
          style={{ height }}
        >
          {/* 左侧图标切换栏：AI 输入 / 终端，等宽图标按钮 */}
          <div className="flex w-9 shrink-0 flex-col items-center gap-1 border-r border-slate-100 pb-2 pt-1.5">
            <button
              type="button"
              title="AI 输入"
              aria-label="AI 输入"
              onClick={() => onTabChange("ai")}
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                activeTab === "ai"
                  ? "bg-violet-50 text-violet-600"
                  : "text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              }`}
            >
              <OpenAiIcon className="h-4 w-4" />
            </button>
            <button
              type="button"
              title="终端"
              aria-label="终端"
              onClick={() => onTabChange("terminal")}
              className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                activeTab === "terminal"
                  ? "bg-slate-100 text-slate-800"
                  : "text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              }`}
            >
              <SquareTerminal className="h-4 w-4" />
            </button>
            <button
              type="button"
              title="隐藏面板（AI 输入与终端）"
              aria-label="隐藏面板"
              onClick={() => onHiddenChange(true)}
              className="mt-auto flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600"
            >
              <PanelBottomClose className="h-4 w-4" />
            </button>
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            {/* 两个标签内容均保持挂载，切换时保留 AI 草稿与终端会话，且共用同一高度。 */}
            <div
              className="flex min-h-0 flex-1 flex-col justify-start"
              style={{ display: activeTab === "ai" ? "flex" : "none" }}
            >
              {aiContent}
            </div>
            <div
              className="flex min-h-0 flex-1 flex-col bg-[#0f172a]"
              style={{ display: activeTab === "terminal" ? "flex" : "none" }}
            >
          <div className="flex h-8 shrink-0 items-center gap-1 border-b border-slate-700 bg-slate-100 px-2 text-xs">
            {sessions.map((session) => (
              <button
                key={session.id}
                type="button"
                onClick={() => onSelect(session.id)}
                className={`flex h-6 items-center gap-1 rounded px-2 ${
                  activeId === session.id
                    ? "bg-white font-medium text-slate-800 shadow-sm"
                    : "text-slate-500 hover:bg-slate-200"
                }`}
              >
                {session.label}
                <span
                  role="button"
                  tabIndex={0}
                  title="关闭终端"
                  className="ml-0.5 rounded p-0.5 hover:bg-slate-200"
                  onClick={(event) => {
                    event.stopPropagation();
                    onClose(session.id);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.stopPropagation();
                      onClose(session.id);
                    }
                  }}
                >
                  <X className="h-3 w-3" />
                </span>
              </button>
            ))}
            <button
              type="button"
              title="新建终端"
              className="flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-200"
              onClick={onNew}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              title="关闭全部终端"
              className="ml-auto flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-200"
              onClick={onCloseAll}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="relative min-h-0 flex-1">
            {sessions.map((session) => (
              <div
                key={session.id}
                className="absolute inset-0"
                style={{ display: activeId === session.id ? "block" : "none" }}
              >
                <TerminalView
                  notebookId={notebookId}
                  sessionId={session.id}
                  visible={activeTab === "terminal" && activeId === session.id}
                />
              </div>
            ))}
          </div>
            </div>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
