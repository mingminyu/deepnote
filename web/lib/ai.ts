import { api } from "@/lib/api";
import type { ConfiguredModel } from "@/lib/model-providers";

/** 一条对话消息。role 为 user / assistant / system。 */
export interface AiChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
  /** 附加截图（data:image/*;base64 URL），一般只随最新一条用户消息发送。 */
  images?: string[];
}

export interface AiChatResult {
  reply: string;
  code: string;
  /** 代码块的围栏语言标签（如 python/sql），无标签时为空。 */
  codeLanguage?: string;
  model: string;
}

/**
 * 调用后端 AI 代理：把当前选中模型的连接配置、对话历史与当前单元代码交给
 * 服务端，由服务端按协议转发到 LLM。API KEY 随请求体传输，不会暴露给第三方网关。
 */
/** 从模型提供商发现可用模型列表（OpenAI 兼容 /models 端点）。 */
export function discoverModels(model: ConfiguredModel): Promise<{ id: string; name: string }[]> {
  return api<{ models: { id: string; name: string }[] }>("/api/ai/models", {
    method: "POST",
    body: JSON.stringify({
      protocol: model.protocol,
      apiBaseUrl: model.apiBaseUrl,
      apiKey: model.apiKey,
      modelId: model.modelId,
      providerKind: model.providerKind,
      providerKey: model.providerKey,
    }),
  }).then((res) => res.models);
}

export function chatWithAI(input: {
  messages: AiChatMessage[];
  currentCode: string;
  language: "python" | "sql";
  model: ConfiguredModel;
}): Promise<AiChatResult> {
  return api<AiChatResult>("/api/ai/chat", {
    method: "POST",
    body: JSON.stringify({
      messages: input.messages,
      currentCode: input.currentCode,
      language: input.language,
      provider: {
        protocol: input.model.protocol,
        apiBaseUrl: input.model.apiBaseUrl,
        apiKey: input.model.apiKey,
        modelId: input.model.modelId,
        providerKind: input.model.providerKind,
        providerKey: input.model.providerKey,
      },
    }),
  });
}
