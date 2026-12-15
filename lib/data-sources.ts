export type DataSourceType = "impala" | "hive";

export interface DataSourceOption {
  id: number;
  name: string;
  type: DataSourceType;
  host: string;
  port: number;
}

export interface DataSourceRow extends DataSourceOption {
  username: string;
  hasPassword: boolean;
  extra: Record<string, string>;
  description: string;
  createdAt: string;
  updatedAt: string;
  canViewPassword?: boolean;
}

export const DATA_SOURCE_TYPE_LABELS: Record<DataSourceType, string> = {
  impala: "Impala",
  hive: "Hive",
};

export function defaultPortFor(type: DataSourceType): number {
  return type === "impala" ? 21050 : 10000;
}
