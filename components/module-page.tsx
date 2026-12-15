"use client";

import type { LucideIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function ModulePage({
  title,
  description,
  icon: Icon,
}: {
  title: string;
  description: string;
  icon: LucideIcon;
}) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {["总数量 12", "本周新增 3", "最近更新 2 小时前"].map((label) => (
          <Card key={label}>
            <CardHeader className="pb-2">
              <CardDescription>{label}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tabular-nums">
                {label.split(" ")[1] ?? "—"}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card className="min-h-[420px]">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Icon className="h-4 w-4" /> {title}
          </CardTitle>
          <CardDescription>演示页面 · 数据由后端接口统一提供</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex min-h-[300px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed text-center">
            <Icon className="h-8 w-8 text-muted-foreground/60" />
            <p className="text-sm font-medium">暂无内容</p>
            <p className="text-xs text-muted-foreground">该模块为工作台示例页面</p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
