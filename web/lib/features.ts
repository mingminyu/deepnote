import { api } from "@/lib/api";
import type { SqlResult } from "@/lib/notebooks";

export interface FeatureCategory {
  id: number;
  name: string;
  sortOrder: number;
}

export interface FeatureSubcategory {
  id: number;
  category: string;
  name: string;
  sortOrder: number;
}

export interface FeatureDimension {
  key: string;
  label: string;
  column: string;
  required: boolean;
}

export type ScheduleType = "daily" | "weekly" | "interval";

export interface Feature {
  id: number;
  name: string;
  category: string;
  subcategory: string;
  groupId: number;
  groupName: string;
  dataSourceId: number;
  dataSourceName: string;
  dataSourceType: string;
  valueColumn: string;
  dataType: string;
  sqlText: string;
  targetTable: string;
  batchDate: string;
  dimensions: string[];
  grain: "user" | "loan";
  description: string;
  ownerId: number;
  ownerName: string;
  isActive: boolean;
  scheduleEnabled: boolean;
  scheduleType: ScheduleType;
  scheduleTime: string;
  scheduleWeekday: number;
  scheduleIntervalMinutes: number;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastBuildAt: string | null;
  lastBuildRows: number;
  lastBuildStatus: string;
  createdAt: string;
  updatedAt: string;
}

export interface FeatureBuild {
  id: number;
  featureId: number;
  featureName: string;
  batchDate: string;
  status: "success" | "failed";
  rowCount: number;
  error: string;
  sqlText: string;
  elapsedMs: number;
  builderName: string;
  buildTrigger: "manual" | "schedule";
  createdAt: string;
}

export interface FeatureGrain {
  value: "user" | "loan";
  label: string;
  dimensions: string[];
  columns: string;
}

export interface FeatureBuildLog {
  id: number;
  featureId: number;
  featureName: string;
  groupName: string;
  batchDate: string;
  status: "success" | "failed";
  rowCount: number;
  error: string;
  sqlText: string;
  dataType: string;
  elapsedMs: number;
  builderName: string;
  buildTrigger: "manual" | "schedule" | "backfill";
  createdAt: string;
}

export interface GroupBatch {
  batchDate: string;
  status: "success" | "failed";
  buildCount: number;
  lastAt: string;
}

export interface FeatureStats {
  total: number;
  active: number;
  inactive: number;
  scheduled: number;
  buildTotal: number;
  buildSuccess: number;
  successRate: number;
}

export interface FeatureGroup {
  id: number;
  name: string;
  description: string;
  category: string;
  dataSourceId: number;
  dataSourceName: string;
  dataSourceType: string;
  sqlText: string;
  dimensions: string[];
  grain: "user" | "loan";
  targetTable: string;
  batchDate: string;
  ownerId: number;
  ownerName: string;
  isActive: boolean;
  isFavorite: boolean;
  scheduleEnabled: boolean;
  scheduleType: ScheduleType;
  scheduleTime: string;
  scheduleWeekday: number;
  scheduleIntervalMinutes: number;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastBuildAt: string | null;
  lastBuildStatus: string;
  variableCount: number;
  variables: Feature[];
  /** Group-level authorization entries. */
  acl?: { userId: number; userName: string; permission: "view" | "run" | "edit" }[];
  /** The current user's effective permission on this group. */
  myPermission?: "view" | "run" | "edit";
  canRun?: boolean;
  canEdit?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GroupPermissionItem {
  userId: number;
  userName: string;
  permission: "view" | "run" | "edit";
}

export interface GroupPermissionsResponse {
  acl: GroupPermissionItem[];
  ownerId: number;
  users: { id: number; name: string; username: string }[];
}

/** One variable declared in a feature group editor. */
export interface FeatureVariableInput {
  id?: number;
  name: string;
  value_column: string;
  data_type: string;
  category: string;
  subcategory: string;
  description: string;
  is_active: boolean;
}

export interface FeatureGroupInput {
  name: string;
  description: string;
  category: string;
  data_source_id: number;
  sql_text: string;
  dimensions: string[];
  target_table: string;
  batch_date: string;
  variables: FeatureVariableInput[];
  is_active: boolean;
  schedule_enabled: boolean;
  schedule_type: ScheduleType;
  schedule_time: string;
  schedule_weekday: number;
  schedule_interval_minutes: number;
}

export interface FeatureGroupPreviewResult extends SqlResult {
  missingDimensions: string[];
  missingValueColumns: string[];
  valueColumns: string[];
  valueColumnOk: boolean;
  valid: boolean;
}

export interface FeatureGroupBuildResult {
  group: FeatureGroup;
  batchDate: string;
  batchDateEnd?: string;
  dates?: string[];
  perDate?: { batchDate: string; successCount: number; totalCount: number }[];
  validation: { columns: string[]; explainOk: boolean };
  results: { id: number; name: string; batchDate?: string; ok: boolean; message: string }[];
  successCount: number;
  totalCount: number;
}

export interface FeaturePreviewResult extends SqlResult {
  missingColumns: string[];
  missingDimensions: string[];
  dimensions: string[];
  valueColumn: string;
  valueColumnOk: boolean;
  valid: boolean;
}

export interface FeatureInput {
  name: string;
  category: string;
  subcategory: string;
  data_source_id: number;
  value_column: string;
  data_type: string;
  sql_text: string;
  target_table: string;
  batch_date: string;
  dimensions: string[];
  description: string;
  is_active: boolean;
  schedule_enabled: boolean;
  schedule_type: ScheduleType;
  schedule_time: string;
  schedule_weekday: number;
  schedule_interval_minutes: number;
}

export interface FeatureBuildResult {
  feature: Feature;
  batchDate: string;
  sqlText: string;
  dimensions: string[];
  trigger: string;
  elapsedMs: number;
  explainOk: boolean;
}

export interface BatchBuildResult {
  id: number;
  name: string;
  ok: boolean;
  message: string;
  batchDate: string;
}

export function newFeature(): FeatureInput {
  return {
    name: "",
    category: "",
    subcategory: "",
    data_source_id: 0,
    value_column: "feature_value",
    data_type: "STRING",
    sql_text:
      "SELECT cust_no, 0 AS feature_value\nFROM your_table\nWHERE batchdate = '2026-12-19'",
    target_table: "dwd.dws_cust_feature_label",
    batch_date: "",
    dimensions: ["cust_no"],
    description: "",
    is_active: true,
    schedule_enabled: false,
    schedule_type: "daily",
    schedule_time: "02:00",
    schedule_weekday: 1,
    schedule_interval_minutes: 60,
  };
}

export function featureFromServer(feature: Feature): FeatureInput {
  return {
    name: feature.name,
    category: feature.category,
    subcategory: feature.subcategory || "",
    data_source_id: feature.dataSourceId,
    value_column: feature.valueColumn,
    data_type: feature.dataType || "STRING",
    sql_text: feature.sqlText,
    target_table: feature.targetTable,
    batch_date: feature.batchDate,
    dimensions: feature.dimensions?.length ? feature.dimensions : ["cust_no"],
    description: feature.description,
    is_active: feature.isActive,
    schedule_enabled: feature.scheduleEnabled,
    schedule_type: feature.scheduleType || "daily",
    schedule_time: feature.scheduleTime || "02:00",
    schedule_weekday: feature.scheduleWeekday || 1,
    schedule_interval_minutes: feature.scheduleIntervalMinutes || 60,
  };
}

export function listFeatures(params: {
  search?: string;
  category?: string;
  subcategory?: string;
  active?: "true" | "false" | "";
  scheduled?: "true" | "false" | "";
  dimension?: string;
} = {}) {
  const query = new URLSearchParams();
  if (params.search) query.set("search", params.search);
  if (params.category) query.set("category", params.category);
  if (params.subcategory) query.set("subcategory", params.subcategory);
  if (params.active) query.set("active", params.active);
  if (params.scheduled) query.set("scheduled", params.scheduled);
  if (params.dimension) query.set("dimension", params.dimension);
  const suffix = query.toString();
  return api<Feature[]>(`/api/features${suffix ? `?${suffix}` : ""}`);
}

export function listFeatureCategories() {
  return api<FeatureCategory[]>("/api/features/categories");
}

export function listFeatureDimensions() {
  return api<FeatureDimension[]>("/api/features/dimensions");
}

export function getFeatureStats() {
  return api<FeatureStats>("/api/features/stats");
}

export function createFeatureCategory(input: { name: string; sort_order: number }) {
  return api<FeatureCategory>("/api/features/categories", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateFeatureCategory(id: number, input: { name: string; sort_order: number }) {
  return api<FeatureCategory>(`/api/features/categories/${id}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteFeatureCategory(id: number) {
  return api<void>(`/api/features/categories/${id}`, { method: "DELETE" });
}

export function listFeatureSubcategories(category?: string) {
  const query = category ? `?category=${encodeURIComponent(category)}` : "";
  return api<FeatureSubcategory[]>(`/api/features/subcategories${query}`);
}

export function createFeatureSubcategory(input: { category: string; name: string; sort_order: number }) {
  return api<FeatureSubcategory>("/api/features/subcategories", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateFeatureSubcategory(id: number, input: { category: string; name: string; sort_order: number }) {
  return api<FeatureSubcategory>(`/api/features/subcategories/${id}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteFeatureSubcategory(id: number) {
  return api<void>(`/api/features/subcategories/${id}`, { method: "DELETE" });
}

export function getFeature(id: number) {
  return api<Feature>(`/api/features/${id}`);
}

export function createFeature(input: FeatureInput) {
  return api<Feature>("/api/features", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateFeature(id: number, input: FeatureInput) {
  return api<Feature>(`/api/features/${id}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function patchFeature(
  id: number,
  patch: {
    category?: string;
    subcategory?: string;
    description?: string;
    is_active?: boolean;
    batch_date?: string;
    schedule_enabled?: boolean;
  }
) {
  return api<Feature>(`/api/features/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function updateFeatureSchedule(
  id: number,
  input: {
    enabled?: boolean;
    schedule_type?: ScheduleType;
    schedule_time?: string;
    schedule_weekday?: number;
    schedule_interval_minutes?: number;
  }
) {
  return api<Feature>(`/api/features/${id}/schedule`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function duplicateFeature(id: number) {
  return api<Feature>(`/api/features/${id}/duplicate`, { method: "POST" });
}

export function deleteFeature(id: number) {
  return api<void>(`/api/features/${id}`, { method: "DELETE" });
}

export function previewFeatureSql(input: {
  data_source_id: number;
  sql: string;
  value_column: string;
  dimensions: string[];
}) {
  return api<FeaturePreviewResult>("/api/features/preview", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function listFeatureGrains() {
  return api<FeatureGrain[]>("/api/features/grains");
}

export function listFeatureBuildLogs(params: {
  date?: string;
  status?: string;
  trigger?: string;
  search?: string;
  groupId?: number;
  limit?: number;
} = {}) {
  const query = new URLSearchParams();
  if (params.date) query.set("date", params.date);
  if (params.status) query.set("status", params.status);
  if (params.trigger) query.set("trigger", params.trigger);
  if (params.search) query.set("search", params.search);
  if (params.groupId) query.set("group_id", String(params.groupId));
  if (params.limit) query.set("limit", String(params.limit));
  const suffix = query.toString();
  return api<FeatureBuildLog[]>(`/api/features/build-logs${suffix ? `?${suffix}` : ""}`);
}

export function listFeatureGroupBatches(groupId: number) {
  return api<GroupBatch[]>(`/api/features/groups/${groupId}/batches`);
}

export function listFeatureBuilds(featureId: number) {
  return api<FeatureBuild[]>(`/api/features/${featureId}/builds`);
}

export function buildFeature(id: number, batchDate: string) {
  return api<FeatureBuildResult>(`/api/features/${id}/build`, {
    method: "POST",
    body: JSON.stringify({ batch_date: batchDate }),
  });
}

export function batchBuildFeatures(ids: number[], batchDate: string) {
  return api<BatchBuildResult[]>("/api/features/batch-build", {
    method: "POST",
    body: JSON.stringify({ ids, batch_date: batchDate }),
  });
}

// ---------------------------------------------------------------------------
// Feature groups (one SQL -> multiple variables)
// ---------------------------------------------------------------------------
export function newFeatureGroup(): FeatureGroupInput {
  return {
    name: "",
    description: "",
    category: "",
    data_source_id: 0,
    sql_text:
      "SELECT cust_no,\n       age AS cust_age,\n       city AS cust_city\nFROM your_table\nWHERE batchdate = '2026-12-19'",
    dimensions: ["cust_no"],
    target_table: "dwd.dws_cust_feature_label",
    batch_date: "",
    variables: [
      { name: "", value_column: "cust_age", data_type: "STRING", category: "", subcategory: "", description: "", is_active: true },
    ],
    is_active: true,
    schedule_enabled: false,
    schedule_type: "daily",
    schedule_time: "02:00",
    schedule_weekday: 1,
    schedule_interval_minutes: 60,
  };
}

export function featureGroupFromServer(group: FeatureGroup): FeatureGroupInput {
  return {
    name: group.name,
    description: group.description,
    category: group.category || "",
    data_source_id: group.dataSourceId,
    sql_text: group.sqlText,
    dimensions: group.dimensions?.length ? group.dimensions : ["cust_no"],
    target_table: group.targetTable,
    batch_date: group.batchDate,
    variables: group.variables.map((v) => ({
      id: v.id,
      name: v.name,
      value_column: v.valueColumn,
      data_type: v.dataType || "STRING",
      category: v.category,
      subcategory: v.subcategory,
      description: v.description,
      is_active: v.isActive,
    })),
    is_active: group.isActive,
    schedule_enabled: group.scheduleEnabled,
    schedule_type: group.scheduleType || "daily",
    schedule_time: group.scheduleTime || "02:00",
    schedule_weekday: group.scheduleWeekday || 1,
    schedule_interval_minutes: group.scheduleIntervalMinutes || 60,
  };
}

export function listFeatureGroups(search?: string) {
  const suffix = search ? `?search=${encodeURIComponent(search)}` : "";
  return api<FeatureGroup[]>(`/api/features/groups${suffix}`);
}

export function getFeatureGroup(id: number) {
  return api<FeatureGroup>(`/api/features/groups/${id}`);
}

export function createFeatureGroup(input: FeatureGroupInput) {
  return api<FeatureGroup>("/api/features/groups", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateFeatureGroup(id: number, input: FeatureGroupInput) {
  return api<FeatureGroup>(`/api/features/groups/${id}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteFeatureGroup(id: number) {
  return api<void>(`/api/features/groups/${id}`, { method: "DELETE" });
}

export function previewFeatureGroup(input: {
  data_source_id: number;
  sql: string;
  dimensions: string[];
  value_columns: string[];
}) {
  return api<FeatureGroupPreviewResult>("/api/features/groups/preview", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function buildFeatureGroup(
  id: number,
  batchDate: string,
  variableIds?: number[],
  trigger: "manual" | "backfill" = "manual",
  batchDateEnd?: string
) {
  return api<FeatureGroupBuildResult>(`/api/features/groups/${id}/build`, {
    method: "POST",
    body: JSON.stringify({
      batch_date: batchDate,
      batch_date_end: batchDateEnd ?? "",
      variable_ids: variableIds ?? [],
      trigger,
    }),
  });
}

export function updateFeatureGroupSchedule(
  id: number,
  input: {
    enabled?: boolean;
    schedule_type?: ScheduleType;
    schedule_time?: string;
    schedule_weekday?: number;
    schedule_interval_minutes?: number;
  }
) {
  return api<FeatureGroup>(`/api/features/groups/${id}/schedule`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function toggleFeatureGroupFavorite(id: number) {
  return api<{ isFavorite: boolean }>(`/api/features/groups/${id}/favorite`, {
    method: "POST",
  });
}

export function toggleFeatureGroupActive(id: number) {
  return api<FeatureGroup>(`/api/features/groups/${id}/active`, {
    method: "POST",
  });
}

export function getFeatureGroupPermissions(id: number) {
  return api<GroupPermissionsResponse>(`/api/features/groups/${id}/permissions`);
}

export function setFeatureGroupPermissions(
  id: number,
  items: { userId: number; permission: "view" | "run" | "edit" }[]
) {
  return api<{ acl: GroupPermissionItem[] }>(`/api/features/groups/${id}/permissions`, {
    method: "PUT",
    body: JSON.stringify({
      items: items.map((i) => ({ user_id: i.userId, permission: i.permission })),
    }),
  });
}
