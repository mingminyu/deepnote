"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { Loader2, Play } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PermissionGate } from "@/components/permission-gate";

const SqlEditor = dynamic(() => import("@/components/sql-editor"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[320px] items-center justify-center rounded-md bg-zinc-950 text-sm text-zinc-400">
      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 编辑器加载中…
    </div>
  ),
});

const DEFAULT_SQL = `-- 在个人工作区中运行查询
SELECT
  user_id,
  event_name,
  event_time
FROM analytics.events
WHERE event_date = CURRENT_DATE
ORDER BY event_time DESC
LIMIT 100;`;

function SqlPage() {
  const [query, setQuery] = React.useState(DEFAULT_SQL);
  const [running, setRunning] = React.useState(false);

  function run() {
    if (!query.trim()) {
      toast.error("请输入 SQL 语句");
      return;
    }
    setRunning(true);
    window.setTimeout(() => {
      setRunning(false);
      toast.success("查询已提交（演示环境不返回数据）");
    }, 600);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">SQL 查询</h1>
          <p className="text-sm text-muted-foreground">编写并执行 SQL，探索你的数据</p>
        </div>
        <Button onClick={run} disabled={running}>
          {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          运行查询
        </Button>
      </div>
      <Card className="overflow-hidden">
        <CardHeader className="border-b py-3">
          <CardTitle className="text-sm">query.sql</CardTitle>
          <CardDescription>数据表只读查询</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <SqlEditor value={query} onChange={setQuery} />
        </CardContent>
      </Card>
    </div>
  );
}

export default function SqlQueryPage() {
  return (
    <PermissionGate permission="menu:analysis.sql">
      <SqlPage />
    </PermissionGate>
  );
}
