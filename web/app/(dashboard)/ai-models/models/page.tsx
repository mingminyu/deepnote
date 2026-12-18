"use client";

import { BrainCircuit } from "lucide-react";

import { ModulePage } from "@/components/module-page";
import { PermissionGate } from "@/components/permission-gate";

export default function ModelsPage() {
  return (
    <PermissionGate permission="menu:aiModels.models">
      <ModulePage
        title="模型管理"
        description="统一管理 AI 模型的接入、配置与发布"
        icon={BrainCircuit}
      />
    </PermissionGate>
  );
}
