"use client";

import { Wand2 } from "lucide-react";

import { ModulePage } from "@/components/module-page";
import { PermissionGate } from "@/components/permission-gate";

export default function SkillsPage() {
  return (
    <PermissionGate permission="menu:aiModels.skills">
      <ModulePage
        title="技能管理"
        description="配置模型可用的技能与工具，供 AI 助手在会话中调用。"
        icon={Wand2}
      />
    </PermissionGate>
  );
}
