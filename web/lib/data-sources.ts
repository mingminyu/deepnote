export type DataSourceType = "doris" | "hive" | "impala" | "mysql" | "redis";

/** Types in alphabetical order; reused by the selector so ordering stays consistent. */
export const DATA_SOURCE_TYPES: DataSourceType[] = [
  "doris",
  "hive",
  "impala",
  "mysql",
  "redis",
];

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
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  canViewPassword?: boolean;
}

export const DATA_SOURCE_TYPE_LABELS: Record<DataSourceType, string> = {
  doris: "Doris",
  hive: "Hive",
  impala: "Impala",
  mysql: "MySQL",
  redis: "Redis",
};

export function defaultPortFor(type: DataSourceType): number {
  switch (type) {
    case "doris":
      return 9030;
    case "hive":
      return 10000;
    case "impala":
      return 21050;
    case "mysql":
      return 3306;
    case "redis":
      return 6379;
  }
}
