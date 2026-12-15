"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

type BrandMarkProps = React.SVGProps<SVGSVGElement> & {
  tone?: "primary" | "sidebar";
};

/**
 * Pure outline icon: an open notebook with a rising trend line.
 * Strokes use an emerald gradient — no filled background box, no gray.
 */
export function BrandMark({
  tone: _tone = "primary",
  className,
  ...props
}: BrandMarkProps) {
  void _tone;
  // React.useId keeps gradient ids unique when several marks render on one page.
  const gradientId = `brand-${React.useId().replace(/:/g, "")}`;

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke={`url(#${gradientId})`}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label="Deepnote"
      className={cn("size-4", className)}
      {...props}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#6ee7b7" />
          <stop offset="55%" stopColor="#10b981" />
          <stop offset="100%" stopColor="#047857" />
        </linearGradient>
      </defs>
      {/* open notebook */}
      <path d="M12 6.6c-2-1.5-4.8-2.3-8.5-2.3v13.4c3.7 0 6.5.8 8.5 2.3V6.6Z" />
      <path d="M12 6.6c2-1.5 4.8-2.3 8.5-2.3v13.4c-3.7 0-6.5.8-8.5 2.3V6.6Z" />
      <path d="M12 6.6v13.4" />
      {/* rising trend line with endpoint on the right page */}
      <path d="m14.2 14.1 2.1-2.3 1.6 1.4 3-4.2" />
      <circle cx="20.9" cy="9" r="1.05" fill={`url(#${gradientId})`} stroke="none" />
    </svg>
  );
}
