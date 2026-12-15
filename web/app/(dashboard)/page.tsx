"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Activity, BookOpen, Database, TrendingUp } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PermissionGate } from "@/components/permission-gate";

const trend = [
  { day: "周一", runs: 18 },
  { day: "周二", runs: 24 },
  { day: "周三", runs: 21 },
  { day: "周四", runs: 32 },
  { day: "周五", runs: 28 },
  { day: "周六", runs: 14 },
  { day: "周日", runs: 11 },
];

const stats = [
  { label: "数据集", value: "12", hint: "本周 +3", icon: Database },
  { label: "笔记本", value: "28", hint: "本周 +5", icon: BookOpen },
  { label: "运行任务", value: "146", hint: "成功率 96.2%", icon: Activity },
  { label: "已发布模型", value: "5", hint: "本周 +1", icon: TrendingUp },
];

function Overview() {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">概览</h1>
        <p className="text-sm text-muted-foreground">欢迎回到你的个人工作区</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map(({ label, value, hint, icon: Icon }) => (
          <Card key={label}>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardDescription>{label}</CardDescription>
              <Icon className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tabular-nums">{value}</div>
              <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>任务运行趋势</CardTitle>
          <CardDescription>最近 7 天每日运行次数</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="h-[320px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trend} margin={{ top: 10, right: 12, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="runsFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--chart-2)" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="var(--chart-2)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="day" axisLine={false} tickLine={false} />
                <YAxis axisLine={false} tickLine={false} />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="runs"
                  stroke="var(--chart-3)"
                  strokeWidth={2}
                  fill="url(#runsFill)"
                  name="运行次数"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default function HomePage() {
  return (
    <PermissionGate permission="menu:workspace.overview">
      <Overview />
    </PermissionGate>
  );
}
