"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/workspace/analysis/");
  }, [router]);

  return (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      正在进入数据分析…
    </div>
  );
}
