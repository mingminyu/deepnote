"use client";

import { Database } from "lucide-react";
import { ModulePage } from "@/components/module-page";
import { PermissionGate } from "@/components/permission-gate";

export default function DatasetsPage() {
  return (
    <PermissionGate permission="menu:workspace.datasets">
      <ModulePage
        title="数据集"
        description="管理导入的数据表与数据源"
        icon={Database}
      />
    </PermissionGate>
  );
}
