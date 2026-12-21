import { api } from "@/lib/api";

export type DatasetSourceType = "upload" | "table" | "feature";

export interface DatasetColumn {
  name: string;
  type: string;
  comment: string;
}

export interface Dataset {
  id: number;
  name: string;
  description: string;
  sourceType: DatasetSourceType;
  dataSourceId: number;
  dataSourceName: string;
  dataSourceType: string;
  databaseName: string;
  tableName: string;
  columns: DatasetColumn[];
  rowCount: number;
  sqlText: string;
  featureIds: number[];
  batchDate: string;
  batchDateEnd: string;
  fileName: string;
  status: "success" | "failed";
  error: string;
  isFavorite: boolean;
  ownerId: number;
  ownerName: string;
  createdAt: string;
  updatedAt: string;
}

export interface UploadParseResult {
  fileName: string;
  delimiter: string;
  columns: DatasetColumn[];
  rows: string[][];
  rowCount: number;
  truncated: boolean;
}

export interface DatasetCreateInput {
  name: string;
  description?: string;
  source_type: DatasetSourceType;
  data_source_id: number;
  database_name: string;
  table_name: string;
  columns: DatasetColumn[];
  row_count: number;
  sql_text?: string;
  feature_ids: number[];
  batch_date?: string;
  batch_date_end?: string;
  grain?: string;
  file_name?: string;
  rows?: string[][];
  execute?: boolean;
}

export function listDatasets(params: {
  search?: string;
  sourceType?: string;
  favorite?: boolean;
} = {}) {
  const query = new URLSearchParams();
  if (params.search) query.set("search", params.search);
  if (params.sourceType && params.sourceType !== "all") query.set("source_type", params.sourceType);
  if (params.favorite) query.set("favorite", "true");
  const suffix = query.toString();
  return api<Dataset[]>(`/api/datasets${suffix ? `?${suffix}` : ""}`);
}

export function getDataset(id: number) {
  return api<Dataset>(`/api/datasets/${id}`);
}

export function createDataset(input: DatasetCreateInput) {
  return api<Dataset>("/api/datasets", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function deleteDataset(id: number) {
  return api<void>(`/api/datasets/${id}`, { method: "DELETE" });
}

export function toggleDatasetFavorite(id: number) {
  return api<Dataset>(`/api/datasets/${id}/favorite`, { method: "POST" });
}

export function parseDatasetUpload(input: {
  file_name: string;
  content?: string;
  excel_base64?: string;
  delimiter?: string;
  max_rows?: number;
}) {
  return api<UploadParseResult>("/api/datasets/parse-upload", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function previewDatasetTable(params: {
  data_source_id: number;
  database_name: string;
  table_name: string;
}) {
  const query = new URLSearchParams();
  query.set("data_source_id", String(params.data_source_id));
  query.set("database_name", params.database_name);
  query.set("table_name", params.table_name);
  return api<{ ok: boolean; columns: DatasetColumn[]; error: string }>(
    `/api/datasets/preview-table?${query.toString()}`
  );
}

export function previewFeatureSql(input: {
  data_source_id: number;
  database_name: string;
  table_name: string;
  feature_ids: number[];
  batch_date: string;
  batch_date_end?: string;
  grain?: string;
}) {
  return api<{
    sql: string;
    statements: string[];
    featureCount: number;
    batchDate: string;
    batchDateEnd: string;
    dates: string[];
    columns: DatasetColumn[];
    partitionColumn: string;
    grain: string;
  }>("/api/datasets/preview-feature", {
    method: "POST",
    body: JSON.stringify(input),
  });
}
