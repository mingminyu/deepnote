import type { Metadata } from "next";
import "@xterm/xterm/css/xterm.css";
import "./globals.css";
import "@/styles/zensical-markdown.css";
import { SessionProvider } from "@/lib/auth";
import { Toaster } from "@/components/ui/sonner";

export const metadata: Metadata = {
  title: "Deepnote · 数据分析工作台",
  description: "个人 Notebook 式数据分析工作台",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <link rel="stylesheet" href="/katex/katex.min.css" />
      </head>
      <body>
        <SessionProvider>{children}</SessionProvider>
        <Toaster />
      </body>
    </html>
  );
}
