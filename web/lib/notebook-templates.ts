import { api } from "@/lib/api";
import type { NotebookCell } from "@/lib/notebooks";

export interface NotebookTemplate {
  id: number;
  title: string;
  description: string;
  category: string;
  tags: string[];
  ownerId: number;
  creatorName: string;
  sourceNotebookId: number | null;
  sourceNotebookName: string;
  cellCount: number;
  usageCount: number;
  kernel: string;
  createdAt: string;
  updatedAt: string;
  canManage: boolean;
  cells?: NotebookCell[];
}

export interface NotebookTemplateMeta {
  total: number;
  myCount: number;
  categories: { name: string; count: number }[];
}

export function listNotebookTemplates(params?: {
  q?: string;
  category?: string;
  mine?: boolean;
}): Promise<{ items: NotebookTemplate[] }> {
  const query = new URLSearchParams();
  if (params?.q) query.set("q", params.q);
  if (params?.category && params.category !== "all") query.set("category", params.category);
  if (params?.mine) query.set("mine", "true");
  const suffix = query.toString();
  return api<{ items: NotebookTemplate[] }>(
    `/api/notebook-templates${suffix ? `?${suffix}` : ""}`
  );
}

export function getNotebookTemplateMeta(params?: {
  q?: string;
  category?: string;
  mine?: boolean;
}): Promise<NotebookTemplateMeta> {
  const query = new URLSearchParams();
  if (params?.q) query.set("q", params.q);
  if (params?.category && params.category !== "all") query.set("category", params.category);
  if (params?.mine) query.set("mine", "true");
  const suffix = query.toString();
  return api<NotebookTemplateMeta>(
    `/api/notebook-templates/meta${suffix ? `?${suffix}` : ""}`
  );
}

export function getNotebookTemplate(id: number): Promise<NotebookTemplate> {
  return api<NotebookTemplate>(`/api/notebook-templates/${id}`);
}

export function uploadNotebookTemplate(input: {
  sourceNotebookId: number;
  title?: string;
  description?: string;
  category?: string;
  tags?: string[];
}): Promise<NotebookTemplate> {
  return api<NotebookTemplate>("/api/notebook-templates", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function useNotebookTemplate(
  id: number,
  input: { name?: string; dirId?: number } = {}
): Promise<{ id: number; name: string; dirId: number }> {
  return api<{ id: number; name: string; dirId: number }>(
    `/api/notebook-templates/${id}/use`,
    {
      method: "POST",
      body: JSON.stringify(input),
    }
  );
}

export function deleteNotebookTemplate(id: number): Promise<void> {
  return api<void>(`/api/notebook-templates/${id}`, { method: "DELETE" });
}
