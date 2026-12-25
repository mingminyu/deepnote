"use client";

/** Lucide `database-cog`（v1.63.0）官方 SVG 路径；当前项目的 lucide-react 尚未导出该图标。 */
export function DatabaseCogIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="m14.305 19.53.923-.382" />
      <path d="m15.228 16.852-.923-.383" />
      <path d="m16.852 15.228-.383-.923" />
      <path d="m16.852 20.772-.383.924" />
      <path d="m19.148 15.228.383-.923" />
      <path d="m19.53 21.696-.382-.924" />
      <path d="m20.772 16.852.924-.383" />
      <path d="m20.772 19.148.924.383" />
      <path d="M21 10.5V5" />
      <path d="M3 12a9 3 0 0 0 7.599 2.963" />
      <path d="M3 5v14a9 3 0 0 0 8.148 2.987" />
      <circle cx="18" cy="18" r="3" />
      <ellipse cx="12" cy="5" rx="9" ry="3" />
    </svg>
  );
}

// 官方 Python 双色 Logo（蓝 #3776AB / 黄 #FFD43B），路径来自 Devicon（MIT）。
// 与 data-source-icon.tsx 保持一致的裸图形渲染方式，无背景瓦片。
const PYTHON_BLUE_PATH =
  "M63.391 1.988c-4.222.02-8.252.379-11.8 1.007-10.45 1.846-12.346 5.71-12.346 12.837v9.411h24.693v3.137H29.977c-7.176 0-13.46 4.313-15.426 12.521-2.268 9.405-2.368 15.291 0 25.156 1.755 7.311 5.947 12.519 13.124 12.519h8.491v-11.283c0-8.151 7.051-15.34 15.426-15.34h24.665c6.866 0 12.346-5.654 12.346-12.548V15.833c0-6.693-5.646-11.72-12.346-12.837-4.273-.71-8.704-1.034-12.91-1.008zM50.037 9.557c2.55 0 4.634 2.117 4.634 4.721 0 2.593-2.083 4.69-4.634 4.69-2.56 0-4.633-2.097-4.633-4.69-.001-2.604 2.073-4.721 4.633-4.721z";
const PYTHON_YELLOW_PATH =
  "M91.682 28.38v10.966c0 8.5-7.208 15.655-15.426 15.655H51.591c-6.756 0-12.346 5.783-12.346 12.549v23.515c0 6.691 5.818 10.628 12.346 12.547 7.816 2.297 15.312 2.713 24.665 0 6.216-1.801 12.346-5.423 12.346-12.547v-9.412H63.938v-3.138h37.012c7.176 0 9.852-5.005 12.348-12.519 2.578-7.735 2.473-15.174 0-25.15-1.774-7.145-5.161-12.521-12.348-12.521h-9.268zM77.809 87.927c2.561 0 4.634 2.097 4.634 4.692 0 2.602-2.074 4.719-4.634 4.719-2.55 0-4.633-2.117-4.633-4.719 0-2.595 2.083-4.692 4.633-4.692z";

export function PythonIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 128 128"
      className={`size-4 shrink-0 ${className ?? ""}`}
      role="img"
      aria-label="Python"
    >
      <path d={PYTHON_BLUE_PATH} fill="#3776AB" />
      <path d={PYTHON_YELLOW_PATH} fill="#FFD43B" />
    </svg>
  );
}

/** Markdown 官方 M↓ 标志，紫色用于与 Python / SQL 区分。 */
export function MarkdownIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`size-4 shrink-0 ${className ?? ""}`}
      role="img"
      aria-label="Markdown"
    >
      <rect x="1.5" y="4.5" width="21" height="15" rx="2.5" fill="none" stroke="#8b5cf6" strokeWidth="1.7" />
      <path
        d="M5 15.5V8.5h2.5l2.5 3.4 2.5-3.4H15v7h-2v-4l-2.5 3.2L8 11.5v4H5z"
        fill="#8b5cf6"
      />
      <path
        d="M18.2 8.5v5.4m0 0-1.6-1.6m1.6 1.6 1.6-1.6"
        fill="none"
        stroke="#8b5cf6"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 媒体单元图标（青绿色播放器），同时代表音频与视频。 */
export function MediaIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`size-4 shrink-0 ${className ?? ""}`}
      role="img"
      aria-label="媒体"
    >
      <rect
        x="2"
        y="4.5"
        width="20"
        height="15"
        rx="2.5"
        fill="none"
        stroke="#0d9488"
        strokeWidth="1.7"
      />
      <path d="M10 9.2 15.2 12 10 14.8V9.2Z" fill="#0d9488" />
      <path
        d="M5 8v8"
        fill="none"
        stroke="#0d9488"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function LanguageIcon({
  language,
  className,
}: {
  language: string;
  className?: string;
}) {
  if (language === "python") return <PythonIcon className={className} />;
  if (language === "markdown") return <MarkdownIcon className={className} />;
  if (language === "media") return <MediaIcon className={className} />;
  return <DatabaseCogIcon className={`size-4 shrink-0 text-sky-500 ${className ?? ""}`} />;
}
