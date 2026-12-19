"use client";

import * as React from "react";
import {
  ArrowUp,
  Bot,
  CalendarDays,
  Check,
  ChevronDown,
  Download,
  Globe,
  Minimize2,
  Paperclip,
  Plus,
  ShieldCheck,
  Target,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  getConfiguredModels,
  MODEL_PROVIDERS_STORAGE_KEY,
  type ConfiguredModel,
} from "@/lib/model-providers";

/** 当前选中模型在 localStorage 中的键（跨笔记/刷新保留）。 */
const SELECTED_MODEL_KEY = "deepnote.analysis.selectedModel";

/** AI 助手对项目/工作区的操作权限范围（占位）。 */
const AI_SCOPES = [
  { id: "workspace-edit", label: "工作区内修改" },
  { id: "workspace-read", label: "工作区内只读" },
  { id: "current-only", label: "仅当前笔记" },
] as const;

interface PlusItem {
  key: string;
  icon: LucideIcon;
  label: string;
  command: string;
  hint?: string;
}

/** 「+」菜单：添加类（占位）。 */
const ADD_ITEMS: PlusItem[] = [
  { key: "file", icon: Paperclip, label: "文件", command: "file" },
  { key: "goal", icon: Target, label: "目标", command: "goal", hint: "设置或查看长期任务目标" },
  { key: "plan", icon: CalendarDays, label: "计划", command: "plan", hint: "进入或退出计划模式" },
];

/** 「+」菜单：指令类（占位）。已去掉「反馈」。 */
const COMMAND_ITEMS: PlusItem[] = [
  { key: "compact", icon: Minimize2, label: "压缩", command: "compact", hint: "压缩以上对话内容" },
  { key: "permission", icon: ShieldCheck, label: "权限", command: "permission", hint: "切换权限预设（沙箱模式与审批策略）" },
  { key: "model", icon: Bot, label: "模型", command: "model", hint: "选择本会话使用的模型" },
  { key: "export", icon: Download, label: "下载日志", command: "export", hint: "将当前会话内容导出为 ZIP" },
];

/**
 * 笔记底部的 AI 交互输入框（占位版），固定展示在内容区底部。
 * 交互、模型与权限范围均可操作，大模型调用留待后续接入。
 */
export function NotebookAiInput() {
  const [value, setValue] = React.useState("");
  // 模型列表来自「AI模型 → 模型管理」中配置的模型，实现联动。
  const [models, setModels] = React.useState<ConfiguredModel[]>([]);
  const [model, setModel] = React.useState<string>("");
  const [scope, setScope] = React.useState<string>(AI_SCOPES[0].id);

  // 首次挂载读取配置；监听 storage 事件实现同标签页内的实时联动。
  React.useEffect(() => {
    function refresh() {
      const list = getConfiguredModels();
      setModels(list);
      setModel((current) => {
        if (current && list.some((item) => item.id === current)) return current;
        // 尝试沿用上次保存的选择，否则回退到第一个模型。
        let saved = "";
        try {
          saved = window.localStorage.getItem(SELECTED_MODEL_KEY) ?? "";
        } catch {
          // ignore
        }
        const next = list.find((item) => item.id === saved)?.id ?? list[0]?.id ?? "";
        return next;
      });
    }
    refresh();
    function onStorage(event: StorageEvent) {
      if (event.key === MODEL_PROVIDERS_STORAGE_KEY || event.key === null) refresh();
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // 保存当前选择，供下次进入/刷新时沿用。
  function chooseModel(id: string) {
    setModel(id);
    try {
      window.localStorage.setItem(SELECTED_MODEL_KEY, id);
    } catch {
      // ignore
    }
  }

  const modelLabel =
    models.find((item) => item.id === model)?.label ??
    (models.length ? models[0].label : "选择模型");
  const scopeItem =
    AI_SCOPES.find((item) => item.id === scope) ?? AI_SCOPES[0];

  function send() {
    if (!value.trim()) return;
    // 大模型接入后续完善：这里只保留入口与交互反馈。
    toast.info("AI 助手接入中，敬请期待");
    setValue("");
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  }

  function onPlusItem(item: PlusItem) {
    toast.info(`${item.label}功能即将支持`);
  }

  function renderPlusItem(item: PlusItem) {
    const Icon = item.icon;
    return (
      <DropdownMenuItem
        key={item.key}
        onSelect={() => onPlusItem(item)}
        className="flex items-center gap-2 py-1.5"
      >
        <Icon className="h-3.5 w-3.5 shrink-0 text-slate-500" />
        <span className="shrink-0 text-slate-700">{item.label}</span>
        <span className="shrink-0 text-[11px] text-slate-400">{item.command}</span>
        {item.hint && (
          <span className="ml-auto pl-4 text-[11px] text-slate-400">{item.hint}</span>
        )}
      </DropdownMenuItem>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <textarea
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={onKeyDown}
        rows={2}
        placeholder="发消息或创建任务，/ 调用指令，@ 文件或对话"
        className="w-full resize-none border-0 bg-transparent text-sm leading-6 text-slate-700 outline-none placeholder:text-slate-400"
      />
      <div className="mt-1 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                title="添加上下文与指令"
                className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700"
              >
                <Plus className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="top" className="w-[440px] text-xs">
              <DropdownMenuLabel className="text-[11px] text-slate-400">添加</DropdownMenuLabel>
              {ADD_ITEMS.map(renderPlusItem)}
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-[11px] text-slate-400">指令</DropdownMenuLabel>
              {COMMAND_ITEMS.map(renderPlusItem)}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                title="设置 AI 的项目权限范围"
                className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-xs text-slate-600 transition-colors hover:bg-slate-100"
              >
                <Globe className="h-3.5 w-3.5 text-slate-500" />
                <span>{scopeItem.label}</span>
                <ChevronDown className="h-3 w-3 text-slate-400" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="top" className="w-40 text-xs">
              <DropdownMenuLabel className="text-[11px] text-slate-400">
                项目权限范围
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {AI_SCOPES.map((item) => (
                <DropdownMenuItem
                  key={item.id}
                  onSelect={() => setScope(item.id)}
                  className="flex items-center gap-1.5"
                >
                  {scope === item.id && <Check className="h-3.5 w-3.5 text-emerald-600" />}
                  <span className={scope === item.id ? "font-medium text-slate-800" : ""}>
                    {item.label}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                title="选择模型"
                className="flex h-7 items-center gap-1 rounded-md px-2 text-xs text-slate-600 transition-colors hover:bg-slate-100"
              >
                <span>{modelLabel}</span>
                <ChevronDown className="h-3 w-3 text-slate-400" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top" className="w-56 text-xs">
              <DropdownMenuLabel className="text-[11px] text-slate-400">
                选择模型
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {models.length ? (
                models.map((item) => (
                  <DropdownMenuItem
                    key={item.id}
                    onSelect={() => chooseModel(item.id)}
                    className="flex items-center gap-1.5"
                  >
                    {model === item.id && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />}
                    <span className={model === item.id ? "font-medium text-slate-800" : ""}>
                      {item.label}
                    </span>
                    <span className="ml-auto pl-2 text-[11px] text-slate-400">
                      {item.providerName}
                    </span>
                  </DropdownMenuItem>
                ))
              ) : (
                <div className="px-2 py-3 text-center text-[11px] leading-relaxed text-slate-400">
                  暂无可用模型
                  <br />
                  请先在「AI模型 → 模型管理」中添加
                </div>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <button
            type="button"
            title="发送"
            disabled={!value.trim()}
            onClick={send}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-500 text-white transition-colors hover:bg-blue-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ArrowUp className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
