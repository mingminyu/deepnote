"use client";

import * as React from "react";
import { Layers3 } from "lucide-react";

import { FeatureBuildLogPanel } from "@/components/feature-build-log-panel";
import { FeatureGroupManager, type FeatureNavigateTarget } from "@/components/feature-group-manager";
import { PermissionGate } from "@/components/permission-gate";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * Feature warehouse — a single window. The former three tabs (feature groups /
 * execution logs / history backfill) are merged: the group table is the main
 * view and the run records open in a dialog. Manual backfill vs scheduled
 * batches are distinguished by the log panel's source filter (build_trigger).
 */
export default function FeaturesPage() {
  const [recordsOpen, setRecordsOpen] = React.useState(false);
  const [focusGroupId, setFocusGroupId] = React.useState<number | null>(null);

  function handleNavigate(_target: FeatureNavigateTarget, groupId?: number) {
    setFocusGroupId(groupId ?? null);
    setRecordsOpen(true);
  }

  return (
    <PermissionGate permission="menu:dataSources.features">
      <div className="space-y-3">
        <FeatureGroupManager onNavigate={handleNavigate} />

        <Dialog open={recordsOpen} onOpenChange={setRecordsOpen}>
          <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden sm:max-w-6xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Layers3 className="h-5 w-5 text-violet-600" /> 运行记录
              </DialogTitle>
            </DialogHeader>
            <div className="min-h-0 flex-1 overflow-y-auto pt-3">
              <FeatureBuildLogPanel focusGroupId={focusGroupId} />
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </PermissionGate>
  );
}
