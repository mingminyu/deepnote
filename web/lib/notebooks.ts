import { api } from "@/lib/api";
import type { DataSourceOption } from "@/lib/data-sources";

export interface AnalysisDir {
  id: number;
  parentId: number;
  name: string;
  sortOrder: number;
}

export interface NotebookMeta {
  id: number;
  dirId: number;
  name: string;
  kernel: string;
  sortOrder: number;
  updatedAt: string;
}

export interface CellComment {
  id: string;
  author: string;
  content: string;
  createdAt: string;
}

export type CellLanguage = "python" | "sql";

export interface CellOutput {
  output_type: "stream" | "error" | "execute_result";
  name?: "stdout" | "stderr";
  text?: string;
  ename?: string;
  evalue?: string;
  traceback?: string;
}

export interface SqlResult {
  ok: boolean;
  columns: string[];
  rows: (string | number | boolean | null)[][];
  row_count: number;
  truncated: boolean;
  elapsed_ms: number;
  finished_at: string;
  explain_ok: boolean;
  retries: number;
  error: { stage: string; message: string } | null;
}

export interface NotebookCell {
  id: string;
  language: CellLanguage;
  source: string;
  explain: boolean;
  dataSourceId: number;
  outputs: CellOutput[];
  executionCount: number | null;
  sqlResult?: SqlResult | null;
  comments: CellComment[];
}

export interface NotebookDetail {
  id: number;
  dirId: number;
  name: string;
  kernel: string;
  cells: NotebookCell[];
  createdAt: string;
  updatedAt: string;
}

export interface TreePayload {
  dirs: AnalysisDir[];
  notebooks: NotebookMeta[];
}

export interface KernelOption {
  id: string;
  name: string;
  path: string;
  isDefault: string;
}

export interface NotebookVersion {
  version: number;
  label: string;
  isAuto: boolean;
  createdAt: string;
}

export interface NotebookSavePayload {
  name: string;
  kernel: string;
  cells: NotebookCell[];
}

export interface PythonRunResult {
  ok: boolean;
  execution_count: number;
  outputs: CellOutput[];
}

export function newCell(language: CellLanguage = "python"): NotebookCell {
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    language,
    source: "",
    explain: true,
    dataSourceId: 0,
    outputs: [],
    executionCount: null,
    sqlResult: null,
    comments: [],
  };
}

export function getTree() {
  return api<TreePayload>("/api/notebooks/tree");
}

export function getNotebook(id: number) {
  return api<NotebookDetail>(`/api/notebooks/${id}`);
}

export function saveNotebook(id: number, payload: NotebookSavePayload) {
  return api<NotebookDetail>(`/api/notebooks/${id}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function createDir(name: string, parentId = 0) {
  return api<AnalysisDir>("/api/notebooks/dirs", {
    method: "POST",
    body: JSON.stringify({ name, parent_id: parentId }),
  });
}

export function updateDir(id: number, name: string, parentId: number) {
  return api<AnalysisDir>(`/api/notebooks/dirs/${id}`, {
    method: "PUT",
    body: JSON.stringify({ name, parent_id: parentId }),
  });
}

export function deleteDir(id: number) {
  return api<void>(`/api/notebooks/dirs/${id}`, { method: "DELETE" });
}

export function createNotebook(dirId = 0, name = "未命名笔记") {
  return api<NotebookDetail>("/api/notebooks", {
    method: "POST",
    body: JSON.stringify({ dir_id: dirId, name }),
  });
}

export function deleteNotebook(id: number) {
  return api<void>(`/api/notebooks/${id}`, { method: "DELETE" });
}

export function moveNotebook(id: number, dirId: number) {
  return api<NotebookDetail>(`/api/notebooks/${id}/move`, {
    method: "POST",
    body: JSON.stringify({ dir_id: dirId }),
  });
}

export function getKernels() {
  return api<KernelOption[]>("/api/notebooks/kernels");
}

export function getSqlDataSources() {
  return api<DataSourceOption[]>("/api/data-sources/options").then((list) =>
    list.filter((item) => item.type === "impala" || item.type === "hive")
  );
}

export function runPython(notebookId: number, code: string) {
  return api<PythonRunResult>("/api/notebooks/execute/python", {
    method: "POST",
    body: JSON.stringify({ notebook_id: notebookId, code }),
  });
}

export function runSql(dataSourceId: number, sql: string, explain: boolean) {
  return api<SqlResult>("/api/notebooks/execute/sql", {
    method: "POST",
    body: JSON.stringify({
      data_source_id: dataSourceId,
      sql,
      explain,
      max_retries: 3,
    }),
  });
}

export function getVersions(notebookId: number) {
  return api<NotebookVersion[]>(`/api/notebooks/${notebookId}/versions`);
}

export function createVersion(notebookId: number, label = "") {
  return api<{ version: number; createdAt: string }>(
    `/api/notebooks/${notebookId}/versions`,
    { method: "POST", body: JSON.stringify({ label }) }
  );
}

export function restoreVersion(notebookId: number, version: number) {
  return api<NotebookDetail>(`/api/notebooks/${notebookId}/versions/${version}/restore`, {
    method: "POST",
  });
}

export function deleteVersion(notebookId: number, version: number) {
  return api<void>(`/api/notebooks/${notebookId}/versions/${version}`, {
    method: "DELETE",
  });
}
