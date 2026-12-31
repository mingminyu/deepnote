"use client";

import * as React from "react";
import {
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { ProviderIcon, VendorIcon } from "@/components/provider-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  MODEL_PROVIDERS_STORAGE_KEY,
  fetchModelProviders,
  loadModelProviders,
  saveModelProviders,
  type ConfiguredModel,
  type ModelEntry,
  type ModelProvider,
  type ProviderKind,
  type ProviderStatus,
} from "@/lib/model-providers";
import { discoverModels } from "@/lib/ai";
import { errMsg } from "@/lib/notebooks";
import { cn } from "@/lib/utils";

// 内置目录：参考图中的 OpenAI / Anthropic / Kimi / amazon-bedrock 等。
const BUILTIN_PROVIDERS = [
  "openai",
  "anthropic",
  "amazon-bedrock",
  "kimi",
  "deepseek",
  "google-gemini",
  "azure-openai",
  "ollama",
] as const;

// 每个内置提供商对应的环境变量与 API 密钥占位提示。
const ENV_HINTS: Record<string, string> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  "amazon-bedrock": "AWS_BEARER_TOKEN_BEDROCK",
  kimi: "MOONSHOT_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  "google-gemini": "GEMINI_API_KEY",
  "azure-openai": "AZURE_OPENAI_API_KEY",
  ollama: "OLLAMA_API_KEY",
};

const PROTOCOLS = [
  { value: "openai-chat", label: "OpenAI Chat Completions" },
  { value: "anthropic", label: "Anthropic Messages" },
  { value: "gemini", label: "Google Gemini" },
] as const;

const REASONING_LEVEL_HINT =
  "API 参数值会写入请求的推理强度字段（如 OpenAI 的 reasoning_effort），默认与档位名相同；如有不同，以模型提供商的 API 文档为准。只有模型支持关闭思考时才添加 Off；它不需要填写参数值，配置中已写入的值会保留并发送。";

function newModel(): ModelEntry {
  return {
    modelId: "",
    displayName: "",
    contextWindow: "1M",
    maxOutput: "128K",
    inputText: true,
    inputImage: false,
    reasoning: false,
    reasoningLevels: [
      { level: "low", apiValue: "low" },
      { level: "medium", apiValue: "medium" },
      { level: "high", apiValue: "high" },
    ],
  };
}

function StatusHint({ status }: { status: ProviderStatus }) {
  if (status === "logged-in") {
    return (
      <span className="flex items-center gap-1.5 text-sm font-medium text-emerald-600">
        <span className="h-2 w-2 rounded-full bg-emerald-500" /> 已登录
      </span>
    );
  }
  if (status === "configured") {
    return (
      <span className="flex items-center gap-1.5 text-sm font-medium text-emerald-600">
        <span className="h-2 w-2 rounded-full bg-emerald-500" /> 已配置
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1.5 text-sm font-medium text-red-500">
      <span className="h-2 w-2 rounded-full bg-red-500" /> 未配置 API 密钥
    </span>
  );
}

function ModelCard({
  model,
  index,
  onChange,
  onRemove,
}: {
  model: ModelEntry;
  index: number;
  onChange: (patch: Partial<ModelEntry>) => void;
  onRemove: () => void;
}) {
  const [expanded, setExpanded] = React.useState(true);
  return (
    <div className="rounded-xl border bg-background p-4">
      <div className="flex items-center gap-2">
        <div className="grid flex-1 grid-cols-1 gap-2 sm:grid-cols-2">
          <Input
            value={model.modelId}
            onChange={(e) => onChange({ modelId: e.target.value })}
            placeholder="模型 ID"
            aria-label={`模型 ${index + 1} 的模型 ID`}
          />
          <Input
            value={model.displayName}
            onChange={(e) => onChange({ displayName: e.target.value })}
            placeholder="显示名称"
            aria-label={`模型 ${index + 1} 的显示名称`}
          />
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0"
          onClick={() => setExpanded((v) => !v)}
          aria-label={expanded ? "折叠模型设置" : "展开模型设置"}
        >
          <ChevronDown className={cn("h-4 w-4 transition-transform", !expanded && "-rotate-90")} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
          onClick={onRemove}
          aria-label="删除模型"
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>

      {expanded ? (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label className="text-sm font-normal text-muted-foreground">上下文窗口</Label>
              <Input
                value={model.contextWindow}
                onChange={(e) => onChange({ contextWindow: e.target.value })}
                placeholder="1M"
              />
            </div>
            <div className="space-y-2">
              <Label className="text-sm font-normal text-muted-foreground">最大输出 token 数</Label>
              <Input
                value={model.maxOutput}
                onChange={(e) => onChange({ maxOutput: e.target.value })}
                placeholder="128K"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-sm font-normal text-muted-foreground">输入类型</Label>
            <div className="flex items-center gap-6">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={model.inputText}
                  onCheckedChange={(v) => onChange({ inputText: v === true })}
                />
                文本
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={model.inputImage}
                  onCheckedChange={(v) => onChange({ inputImage: v === true })}
                />
                图片
              </label>
            </div>
          </div>

          <div className="rounded-lg border bg-muted/30 px-3 py-2">
            <div className="flex items-center justify-between">
              <TooltipProvider delayDuration={200}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="flex items-center gap-1.5 text-sm">
                      推理等级
                      <CircleHelp className="h-3.5 w-3.5 cursor-help text-muted-foreground" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="top" align="start" className="max-w-md text-left leading-relaxed">
                    {REASONING_LEVEL_HINT}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
              <Switch
                checked={model.reasoning}
                onCheckedChange={(v) => onChange({ reasoning: v })}
                aria-label="推理等级"
              />
            </div>

            {model.reasoning ? (
              <div className="mt-3 space-y-2 border-t pt-3">
                <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-3 px-0.5 text-xs text-muted-foreground">
                  <span>档位</span>
                  <span>API 参数值</span>
                  <span className="w-8" />
                </div>
                {(model.reasoningLevels ?? []).map((item, index) => (
                  <div key={index} className="grid grid-cols-[1fr_1fr_auto] items-center gap-3">
                    <Select
                      value={item.level}
                      onValueChange={(value) =>
                        onChange({
                          reasoningLevels: (model.reasoningLevels ?? []).map((entry, i) =>
                            i === index ? { ...entry, level: value } : entry
                          ),
                        })
                      }
                    >
                      <SelectTrigger className="h-9">
                        <SelectValue placeholder="选择档位" />
                      </SelectTrigger>
                      <SelectContent>
                        {["low", "medium", "high", "off"].map((level) => (
                          <SelectItem key={level} value={level}>
                            {level}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      value={item.apiValue}
                      onChange={(event) =>
                        onChange({
                          reasoningLevels: (model.reasoningLevels ?? []).map((entry, i) =>
                            i === index ? { ...entry, apiValue: event.target.value } : entry
                          ),
                        })
                      }
                      placeholder="与档位名相同"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-9 w-8 text-muted-foreground hover:text-destructive"
                      aria-label="删除档位"
                      onClick={() =>
                        onChange({
                          reasoningLevels: (model.reasoningLevels ?? []).filter(
                            (_, i) => i !== index
                          ),
                        })
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    onChange({
                      reasoning: true,
                      reasoningLevels: [
                        ...(model.reasoningLevels ?? []),
                        { level: "low", apiValue: "low" },
                      ],
                    })
                  }
                >
                  <Plus className="h-4 w-4" /> 添加档位
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ModelsSection({
  models,
  onChange,
  onDiscover,
}: {
  models: ModelEntry[];
  onChange: (models: ModelEntry[]) => void;
  onDiscover: () => Promise<{ id: string; name: string }[]>;
}) {
  const [open, setOpen] = React.useState(true);
  const [fetching, setFetching] = React.useState(false);

  function addModel() {
    onChange([...models, newModel()]);
    setOpen(true);
  }

  async function fetchModels() {
    setFetching(true);
    try {
      const found = await onDiscover();
      if (!found.length) {
        toast.info("上游未返回模型，请确认 API 地址与密钥后重试，或点击「添加模型」手动填写。");
        return;
      }
      // 按模型 ID 去重：已存在的保留其显示名，新增的补齐默认字段。
      const existing = new Set(models.map((m) => m.modelId.trim()).filter(Boolean));
      const added = found.filter((m) => m.id && !existing.has(m.id));
      onChange([
        ...models,
        ...added.map(
          (m): ModelEntry => ({
            ...newModel(),
            modelId: m.id,
            displayName: m.name || m.id,
          })
        ),
      ]);
      toast.success(
        added.length
          ? `获取到 ${found.length} 个模型，新增 ${added.length} 个。`
          : `获取到 ${found.length} 个模型，均已在列表中。`
      );
      setOpen(true);
    } catch (error) {
      toast.error(`获取模型列表失败：${errMsg(error)}`);
    } finally {
      setFetching(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-1 text-sm font-medium"
        >
          模型
          <ChevronDown className={cn("h-4 w-4 transition-transform", !open && "-rotate-90")} />
          {models.length ? (
            <span className="ml-1 text-xs font-normal text-muted-foreground">({models.length})</span>
          ) : null}
        </button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={fetching}
          onClick={() => void fetchModels()}
        >
          <RefreshCw className={cn("h-4 w-4", fetching && "animate-spin")} />
          获取可用模型
        </Button>
      </div>

      {open ? (
        <>
          {models.length === 0 ? (
            <div className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
              未添加模型；添加后只提供列表中的模型
            </div>
          ) : (
            <div className="space-y-3">
              {models.map((model, index) => (
                <ModelCard
                  key={index}
                  model={model}
                  index={index}
                  onChange={(patch) =>
                    onChange(models.map((m, i) => (i === index ? { ...m, ...patch } : m)))
                  }
                  onRemove={() => onChange(models.filter((_, i) => i !== index))}
                />
              ))}
            </div>
          )}
          <Button type="button" variant="outline" size="sm" onClick={addModel}>
            <Plus className="h-4 w-4" /> 添加模型
          </Button>
        </>
      ) : null}
    </div>
  );
}

function AddProviderDialog({
  open,
  onOpenChange,
  provider,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  provider: ModelProvider | null;
  onSave: (provider: ModelProvider) => void;
}) {
  const isEdit = provider !== null;
  const initialTab: "builtin" | "custom" =
    provider?.kind === "custom" ? "custom" : "builtin";

  const [tab, setTab] = React.useState<"builtin" | "custom">(initialTab);
  const [builtinKey, setBuiltinKey] = React.useState<string>(
    provider?.kind === "builtin" ? provider.providerKey ?? "openai" : "openai"
  );
  const [apiKey, setApiKey] = React.useState(provider?.apiKey ?? "");
  const [providerId, setProviderId] = React.useState(provider?.providerId ?? "");
  const [displayName, setDisplayName] = React.useState(
    provider?.kind === "custom" ? provider.displayName ?? "" : ""
  );
  const [protocol, setProtocol] = React.useState(provider?.protocol ?? "openai-chat");
  const [apiBaseUrl, setApiBaseUrl] = React.useState(provider?.apiBaseUrl ?? "");
  const [models, setModels] = React.useState<ModelEntry[]>(provider?.models ?? []);
  const [advancedOpen, setAdvancedOpen] = React.useState(false);

  // 每次打开时按传入的 provider 重置草稿，避免编辑态残留。
  React.useEffect(() => {
    if (!open) return;
    setTab(provider?.kind === "custom" ? "custom" : "builtin");
    setBuiltinKey(provider?.kind === "builtin" ? provider.providerKey ?? "openai" : "openai");
    setApiKey(provider?.apiKey ?? "");
    setProviderId(provider?.providerId ?? "");
    setDisplayName(provider?.kind === "custom" ? provider.displayName ?? "" : "");
    setProtocol(provider?.protocol ?? "openai-chat");
    setApiBaseUrl(provider?.apiBaseUrl ?? "");
    setModels(provider?.models ?? []);
    setAdvancedOpen(false);
  }, [open, provider]);

  const envName = ENV_HINTS[builtinKey] ?? "API_KEY";

  // 用当前弹窗里填写的连接参数构造发现请求。
  async function handleDiscover(): Promise<{ id: string; name: string }[]> {
    if (!apiBaseUrl.trim()) {
      throw new Error("请先填写 API 地址");
    }
    const model: ConfiguredModel = {
      id: providerId || builtinKey,
      label: displayName || providerId || builtinKey,
      modelId: models[0]?.modelId ?? "",
      providerName: displayName || providerId || builtinKey,
      apiKey: apiKey.trim(),
      apiBaseUrl: apiBaseUrl.trim(),
      protocol: tab === "custom" ? protocol : "openai-chat",
      providerKind: tab,
      providerKey: tab === "builtin" ? builtinKey : "",
    };
    return discoverModels(model);
  }

  function submit() {
    if (tab === "custom") {
      const id = providerId.trim();
      if (!id) {
        toast.error("请填写 Provider ID");
        return;
      }
      if (!/^[a-z]/.test(id)) {
        toast.error("Provider ID 需以小写字母开头");
        return;
      }
      if (!/^[a-z0-9-]+$/.test(id)) {
        toast.error("Provider ID 只能包含小写字母、数字与连字符");
        return;
      }
      const saved: ModelProvider = {
        id: provider?.id ?? id,
        kind: "custom",
        name: displayName.trim() || id,
        displayName: displayName.trim(),
        providerId: id,
        protocol,
        apiBaseUrl: apiBaseUrl.trim(),
        apiKey: apiKey.trim(),
        status: apiKey.trim() ? "configured" : "unconfigured",
        models,
      };
      onSave(saved);
      return;
    }

    const saved: ModelProvider = {
      id: provider?.id ?? builtinKey,
      kind: "builtin",
      name: builtinKey,
      providerKey: builtinKey,
      apiKey: apiKey.trim(),
      status: apiKey.trim() ? "configured" : "unconfigured",
      models,
    };
    onSave(saved);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? "编辑模型提供商" : "添加模型提供商"}</DialogTitle>
          <DialogDescription>
            {isEdit ? "修改提供商配置与模型列表。" : "选择一个模型提供商并完成配置。"}
          </DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => setTab(v as "builtin" | "custom")}>
          <TabsList className="grid h-auto w-full grid-cols-2 gap-1 p-1">
            <TabsTrigger value="builtin" disabled={isEdit && provider?.kind !== "builtin"}>
              第三方模型提供商
            </TabsTrigger>
            <TabsTrigger value="custom" disabled={isEdit && provider?.kind !== "custom"}>
              自定义模型 API
            </TabsTrigger>
          </TabsList>

          <TabsContent value="builtin" className="space-y-4">
            <p className="text-sm text-muted-foreground">
              从内置目录中选择提供商，填入其 API 密钥即可使用。
            </p>

            <div className="space-y-2">
              <Label>提供商</Label>
              <Select value={builtinKey} onValueChange={setBuiltinKey}>
                <SelectTrigger>
                  <SelectValue placeholder="选择提供商" />
                </SelectTrigger>
                <SelectContent>
                  {BUILTIN_PROVIDERS.map((item) => (
                    <SelectItem key={item} value={item}>
                      {item}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label className="flex items-center gap-1.5">
                API 密钥
                <CircleHelp className="h-3.5 w-3.5 text-muted-foreground" />
              </Label>
              <Input
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={`留空使用环境认证（${envName}）`}
                type="password"
                autoComplete="off"
              />
              {!apiKey.trim() ? (
                <p className="text-sm text-amber-600">
                  未检测到环境变量。请填写 API 密钥，或设置环境变量 {envName}。
                </p>
              ) : null}
            </div>

            <Separator />

            <ModelsSection models={models} onChange={setModels} onDiscover={handleDiscover} />

            <Separator />

            <button
              type="button"
              className="flex items-center gap-1 text-sm text-muted-foreground"
              onClick={() => setAdvancedOpen((v) => !v)}
            >
              {advancedOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              高级设置
            </button>
            {advancedOpen ? (
              <p className="rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
                暂无更多高级选项。
              </p>
            ) : null}
          </TabsContent>

          <TabsContent value="custom" className="space-y-4">
            <p className="text-sm text-muted-foreground">
              连接中转站、自部署服务或其他兼容 OpenAI / Anthropic / Gemini 协议的接口，需填写 API 地址、协议和模型。
            </p>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Provider ID</Label>
                <Input
                  value={providerId}
                  onChange={(e) => setProviderId(e.target.value)}
                  placeholder="acme-gateway"
                />
              </div>
              <div className="space-y-2">
                <Label>显示名称</Label>
                <Input
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="显示名称"
                />
              </div>
            </div>
            <p className="-mt-2 text-sm text-muted-foreground">
              以小写字母开头的标识，在请求中唯一标识该提供商，并用于派生凭据名。
            </p>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>API 协议</Label>
                <Select value={protocol} onValueChange={setProtocol}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PROTOCOLS.map((p) => (
                      <SelectItem key={p.value} value={p.value}>
                        {p.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>API 地址</Label>
                <Input
                  value={apiBaseUrl}
                  onChange={(e) => setApiBaseUrl(e.target.value)}
                  placeholder="https://gateway.example/v1"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label>API 密钥</Label>
              <Input
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="输入 API 密钥"
                type="password"
                autoComplete="off"
              />
            </div>

            <Separator />

            <ModelsSection models={models} onChange={setModels} onDiscover={handleDiscover} />
          </TabsContent>
        </Tabs>

        <DialogFooter className="border-t pt-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={submit}>{isEdit ? "保存" : tab === "custom" ? "创建提供商" : "保存"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ModelsManager() {
  // 服务端为唯一数据源；首次进入时若本地有旧配置（历史 localStorage 版）则自动迁移。
  const [providers, setProviders] = React.useState<ModelProvider[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<ModelProvider | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<ModelProvider | null>(null);

  const providersRef = React.useRef<ModelProvider[]>(providers);
  providersRef.current = providers;
  const savingRef = React.useRef(false);
  const pendingSaveRef = React.useRef(false);

  // 串行保存：编辑进行中再有变更则等当前请求结束后补存最新值。
  const persistRemote = React.useCallback(() => {
    if (savingRef.current) {
      pendingSaveRef.current = true;
      return;
    }
    savingRef.current = true;
    saveModelProviders(providersRef.current)
      .catch(() => toast.error("模型提供商配置保存失败，请重试或检查服务是否可用"))
      .finally(() => {
        savingRef.current = false;
        if (pendingSaveRef.current) {
          pendingSaveRef.current = false;
          persistRemote();
        }
      });
  }, []);

  // 首次加载：服务端优先；服务端为空且本地有旧配置（历史 localStorage 版）时自动迁移。
  React.useEffect(() => {
    let active = true;
    fetchModelProviders()
      .then((result) => {
        if (!active) return;
        if ((result.providers ?? []).length > 0) {
          setProviders(result.providers);
        } else {
          const local = loadModelProviders();
          if (local.length > 0) {
            setProviders(local);
            persistRemote();
          }
        }
      })
      .catch(() => {
        // 服务不可用时回退本地旧配置，保证页面可看可改（联网后经保存效果同步）。
        if (active) setProviders(loadModelProviders());
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
    // persistRemote 为稳定引用。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 配置变更：镜像 localStorage（保持 AI 输入框 storage 事件联动）+ 保存到服务端。
  React.useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(MODEL_PROVIDERS_STORAGE_KEY, JSON.stringify(providers));
    } catch {
      // ignore quota / privacy errors
    }
    persistRemote();
  }, [providers, loaded, persistRemote]);

  function openAdd() {
    setEditing(null);
    setDialogOpen(true);
  }

  function openEdit(provider: ModelProvider) {
    setEditing(provider);
    setDialogOpen(true);
  }

  function handleSave(saved: ModelProvider) {
    setProviders((current) => {
      const exists = current.some((p) => p.id === saved.id);
      return exists
        ? current.map((p) => (p.id === saved.id ? saved : p))
        : [...current, saved];
    });
    setDialogOpen(false);
    setEditing(null);
    toast.success(`已保存「${saved.name}」`);
  }

  function handleDelete() {
    if (!deleteTarget) return;
    setProviders((current) => current.filter((p) => p.id !== deleteTarget.id));
    toast.success(`已删除「${deleteTarget.name}」`);
    setDeleteTarget(null);
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">填入各提供商的 API 密钥即可使用其模型。</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {providers.map((provider) => {
          const usableModels = (provider.models ?? []).filter((m) => (m.modelId ?? "").trim());
          return (
            <div
              key={provider.id}
              className="flex min-h-[126px] flex-col justify-between gap-3 rounded-xl border bg-card p-5 shadow-sm transition-shadow hover:shadow-md"
            >
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <ProviderIcon provider={provider} className="size-5 shrink-0" />
                  <span className="truncate text-base font-medium">{provider.name}</span>
                  {provider.kind === "custom" ? (
                    <Badge variant="secondary" className="font-normal">
                      自定义
                    </Badge>
                  ) : null}
                  <StatusHint status={provider.status} />
                </div>
                {usableModels.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {usableModels.map((model, index) => (
                      <Badge
                        key={`${model.modelId}-${index}`}
                        variant="outline"
                        className="gap-1 font-normal"
                        title={model.modelId}
                      >
                        <VendorIcon
                          name={`${model.modelId} ${model.displayName ?? ""}`}
                        />
                        <span className="max-w-[180px] truncate">
                          {(model.displayName ?? "").trim() || model.modelId}
                        </span>
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">暂无可用模型</p>
                )}
              </div>
              <div className="flex items-center justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => openEdit(provider)}>
                  编辑
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  onClick={() => setDeleteTarget(provider)}
                >
                  删除
                </Button>
              </div>
            </div>
          );
        })}

        <button
          type="button"
          onClick={openAdd}
          className="flex min-h-[126px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed text-sm font-medium text-muted-foreground transition-colors hover:border-primary/50 hover:bg-accent hover:text-foreground"
        >
          <Plus className="h-5 w-5" /> 添加模型提供商
        </button>
      </div>

      <AddProviderDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        provider={editing}
        onSave={handleSave}
      />

      <Dialog open={deleteTarget !== null} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>确认删除</DialogTitle>
            <DialogDescription>
              将删除模型提供商「{deleteTarget?.name ?? ""}」，此操作不可恢复。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
            <Button variant="destructive" onClick={handleDelete}>
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
