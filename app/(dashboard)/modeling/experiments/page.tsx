"use client";

import { FlaskConical } from "lucide-react";
import { ModulePage } from "@/components/module-page";
import { PermissionGate } from "@/components/permission-gate";

export default function ExperimentsPage() {
  return (
    <PermissionGate permission="menu:modeling.experiments">
      <ModulePage
        title="实验管理"
        description="跟踪建模实验与指标对比"
        icon={FlaskConical}
      />
    </PermissionGate>
  );
}
