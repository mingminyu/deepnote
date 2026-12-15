"use client";

import { BarChart3 } from "lucide-react";
import { ModulePage } from "@/components/module-page";
import { PermissionGate } from "@/components/permission-gate";

export default function ChartsPage() {
  return (
    <PermissionGate permission="menu:analysis.charts">
      <ModulePage
        title="可视化"
        description="构建指标图表与交互式看板"
        icon={BarChart3}
      />
    </PermissionGate>
  );
}
