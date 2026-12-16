import { api } from "@/lib/api";
import type { DataSourceOption } from "@/lib/data-sources";

export function errMsg(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface AnalysisDir {
  id: number;
  parentId: number;
  name: string;
  sortOrder: number;
  archived: boolean;
  pinned: boolean;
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
  startedAt?: string;
  durationMs?: number;
}

/** 笔记内容宽度档位。 */
export type NotebookWidthMode = "default" | "wide" | "full";

/** 笔记编辑器与输出区的预设字号档位（像素）。 */
export const NOTEBOOK_FONT_SIZES = [12, 13, 14, 16, 18, 20] as const;
export type NotebookFontSize = (typeof NOTEBOOK_FONT_SIZES)[number];
export const DEFAULT_NOTEBOOK_FONT_SIZE: NotebookFontSize = 13;

export interface NotebookDetail {
  id: number;
  dirId: number;
  name: string;
  kernel: string;
  widthMode: NotebookWidthMode;
  defaultDataSourceId: number;
  fontSize: NotebookFontSize;
  cells: NotebookCell[];
  createdAt: string;
  updatedAt: string;
}

export interface TreePayload {
  dirs: AnalysisDir[];
  notebooks: NotebookMeta[];
}

export interface TrashDir {
  id: number;
  parentId: number;
  name: string;
  deletedAt: string;
}

export interface TrashNotebook {
  id: number;
  dirId: number;
  name: string;
  deletedAt: string;
}

export interface TrashPayload {
  dirs: TrashDir[];
  notebooks: TrashNotebook[];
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
  width_mode?: NotebookWidthMode;
  default_data_source_id?: number;
  font_size?: NotebookFontSize;
}

export interface PythonRunResult {
  ok: boolean;
  execution_count: number;
  outputs: CellOutput[];
  started_at?: string;
  finished_at?: string;
  duration_ms?: number;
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

export function archiveDir(id: number) {
  return api<void>(`/api/notebooks/dirs/${id}/archive`, { method: "POST" });
}

export function unarchiveDir(id: number) {
  return api<void>(`/api/notebooks/dirs/${id}/unarchive`, { method: "POST" });
}

export function pinDir(id: number) {
  return api<void>(`/api/notebooks/dirs/${id}/pin`, { method: "POST" });
}

export function unpinDir(id: number) {
  return api<void>(`/api/notebooks/dirs/${id}/unpin`, { method: "POST" });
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

export function duplicateNotebook(id: number) {
  return api<NotebookDetail>(`/api/notebooks/${id}/duplicate`, { method: "POST" });
}

export function getTrash() {
  return api<TrashPayload>("/api/notebooks/trash");
}

export function restoreNotebook(id: number) {
  return api<NotebookDetail>(`/api/notebooks/${id}/restore`, { method: "POST" });
}

export function restoreDir(id: number) {
  return api<void>(`/api/notebooks/dirs/${id}/restore`, { method: "POST" });
}

export function purgeNotebook(id: number) {
  return api<void>(`/api/notebooks/${id}/purge`, { method: "DELETE" });
}

export function purgeDir(id: number) {
  return api<void>(`/api/notebooks/dirs/${id}/purge`, { method: "DELETE" });
}

export function emptyTrash() {
  return api<void>("/api/notebooks/trash", { method: "DELETE" });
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
