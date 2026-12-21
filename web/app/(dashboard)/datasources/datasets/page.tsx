"use client";

import { Table2 } from "lucide-react";

import { DatasetManager } from "@/components/dataset-manager";
import { PermissionGate } from "@/components/permission-gate";

export default function DatasetsPage() {
  return (
    <PermissionGate permission="menu:dataSources.datasets">
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">数据集</h1>
          <p className="text-sm text-muted-foreground">
            统一管理与复用分析数据集，支持上传文件、指定数仓表或从特征仓库生成，供数据查询、分析与模型训练调用。
          </p>
        </div>
        <DatasetManager />
      </div>
    </PermissionGate>
  );
}
