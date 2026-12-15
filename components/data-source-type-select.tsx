"use client";

import * as React from "react";
import { Check, ChevronDown, Database } from "lucide-react";

import { DataSourceIcon } from "@/components/data-source-icon";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DATA_SOURCE_TYPE_LABELS, type DataSourceType } from "@/lib/data-sources";
import { cn } from "@/lib/utils";

const TYPES: DataSourceType[] = ["impala", "hive"];

export function DataSourceTypeSelect({
  value,
  onChange,
  includeAll = false,
  id,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  includeAll?: boolean;
  id?: string;
  className?: string;
}) {
  const selectedLabel =
    value === "all"
      ? "全部类型"
      : (DATA_SOURCE_TYPE_LABELS[value as DataSourceType] ?? value);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          className={cn("w-full justify-between gap-2 font-normal", className)}
        >
          <span className="flex min-w-0 items-center gap-2">
            {value === "all" ? (
              <Database className="size-4 shrink-0 text-muted-foreground" />
            ) : (
              <DataSourceIcon type={value} className="size-4 shrink-0" />
            )}
            <span className="truncate">{selectedLabel}</span>
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-[var(--radix-dropdown-menu-trigger-width)] min-w-32"
      >
        {includeAll ? (
          <DropdownMenuItem
            onSelect={() => onChange("all")}
            className="flex items-center justify-between gap-2"
          >
            <span className="flex items-center gap-2">
              <Database className="size-4 text-muted-foreground" /> 全部类型
            </span>
            {value === "all" ? <Check className="size-4" /> : null}
          </DropdownMenuItem>
        ) : null}
        {TYPES.map((type) => (
          <DropdownMenuItem
            key={type}
            onSelect={() => onChange(type)}
            className="flex items-center justify-between gap-2"
          >
            <span className="flex items-center gap-2">
              <DataSourceIcon type={type} className="size-4" />
              {DATA_SOURCE_TYPE_LABELS[type]}
            </span>
            {value === type ? <Check className="size-4" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
