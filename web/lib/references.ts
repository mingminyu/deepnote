import { api } from "@/lib/api";

export type ReferenceContentMode = "source" | "output" | "source_output";

export interface ReferenceItem {
  id: number;
  title: string;
  category: string;
  language: string;
  contentMode: ReferenceContentMode;
  sourceText: string;
  outputText: string;
  summary: string;
  metadata: Record<string, unknown>;
  sourceNotebookId: number | null;
  sourceCellId: string;
  isDefault: boolean;
  embeddingReady: boolean;
  adoptedCount: number;
  rejectedCount: number;
  adoptionRate: number;
  needsReview: boolean;
  lastFeedbackAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReferenceSource {
  status: "none" | "accessible" | "no_permission" | "deleted" | "missing";
  notebookId: number | null;
  notebookName: string;
  ownerName: string;
  permission: "" | "owner" | "read" | "edit" | "copy" | "delete";
  pendingRequest: boolean;
}

export interface ReferenceMeta {
  total: number;
  categories: { name: string; count: number }[];
  embeddingAvailable: boolean;
  embeddingModel: string;
  /** 向量未启用时的原因（缺依赖 / 缺模型文件 / 加载失败），启用时为空串。 */
  embeddingUnavailableReason?: string;
  feedbackSummary?: {
    totalFeedback: number;
    needsReviewCount: number;
    reviewThreshold: number;
  };
}

export interface ReferenceCreateInput {
  title: string;
  category: string;
  language: string;
  contentMode: ReferenceContentMode;
  sourceText: string;
  outputText: string;
  summary?: string;
  metadata?: Record<string, unknown>;
  sourceNotebookId?: number | null;
  sourceCellId?: string;
  isDefault?: boolean;
}

export function listReferences(params?: {
  q?: string;
  category?: string;
  language?: string;
}): Promise<{ items: ReferenceItem[] }> {
  const query = new URLSearchParams();
  if (params?.q) query.set("q", params.q);
  if (params?.category) query.set("category", params.category);
  if (params?.language) query.set("language", params.language);
  const suffix = query.toString();
  return api<{ items: ReferenceItem[] }>(`/api/references${suffix ? `?${suffix}` : ""}`);
}

export function getReferenceMeta(): Promise<ReferenceMeta> {
  return api<ReferenceMeta>("/api/references/meta");
}

export function getReferenceSource(id: number): Promise<ReferenceSource> {
  return api<ReferenceSource>(`/api/references/${id}/source`);
}

export function createReference(input: ReferenceCreateInput): Promise<ReferenceItem> {
  return api<ReferenceItem>("/api/references", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateReference(
  id: number,
  input: Partial<ReferenceCreateInput>
): Promise<ReferenceItem> {
  return api<ReferenceItem>(`/api/references/${id}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function toggleReferenceDefault(id: number): Promise<ReferenceItem> {
  return api<ReferenceItem>(`/api/references/${id}/default`, { method: "POST" });
}

export function deleteReference(id: number): Promise<{ ok: boolean }> {
  return api<{ ok: boolean }>(`/api/references/${id}`, { method: "DELETE" });
}

export function recallReferences(query: string, topN = 12): Promise<{ items: ReferenceItem[] }> {
  return api<{ items: ReferenceItem[] }>("/api/references/recall", {
    method: "POST",
    body: JSON.stringify({ query, topN }),
  });
}
