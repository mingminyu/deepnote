"use client";

import { Boxes } from "lucide-react";
import { ModulePage } from "@/components/module-page";
import { PermissionGate } from "@/components/permission-gate";

export default function ModelsPage() {
  return (
    <PermissionGate permission="menu:modeling.models">
      <ModulePage
        title="模型库"
        description="管理训练完成与已发布的模型"
        icon={Boxes}
      />
    </PermissionGate>
  );
}
