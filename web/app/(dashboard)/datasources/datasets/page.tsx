"use client";

import { Table2 } from "lucide-react";

import { ModulePage } from "@/components/module-page";
import { PermissionGate } from "@/components/permission-gate";

export default function DatasetsPage() {
  return (
    <PermissionGate permission="menu:dataSources.datasets">
      <ModulePage
        title="数据集"
        description="统一管理与复用分析数据集，供数据查询、分析与模型训练调用。"
        icon={Table2}
      />
    </PermissionGate>
  );
}
