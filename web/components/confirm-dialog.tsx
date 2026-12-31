"use client";

import * as React from "react";
import { TriangleAlert } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  /** 危险操作时确认按钮显示为红色。 */
  destructive?: boolean;
  /** 要求用户输入该字符串（如对象名称）后确认按钮才可用，用于高危删除。 */
  confirmValue?: string;
}

/**
 * 基于 Dialog 的确认框，替代 window.confirm。
 * 用法：const { confirm, confirmDialog } = useConfirm();
 *      if (!(await confirm({ title: "..." }))) return;
 *      render: {confirmDialog}
 * 传入 confirmValue 时要求用户输入该字符串（如「测试」）后确认按钮才可用。
 */
export function useConfirm() {
  const [options, setOptions] = React.useState<ConfirmOptions | null>(null);
  const [typed, setTyped] = React.useState("");
  const resolverRef = React.useRef<((value: boolean) => void) | null>(null);

  const settle = React.useCallback(
    (value: boolean) => {
      resolverRef.current?.(value);
      resolverRef.current = null;
      setOptions(null);
      setTyped("");
    },
    []
  );

  const confirm = React.useCallback((next: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      resolverRef.current?.(false);
      resolverRef.current = resolve;
      setTyped("");
      setOptions(next);
    });
  }, []);

  const matched =
    !options?.confirmValue || typed.trim() === options.confirmValue;

  const confirmDialog = (
    <Dialog
      open={options !== null}
      onOpenChange={(open) => {
        if (!open) settle(false);
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {options?.destructive && (
              <TriangleAlert className="h-5 w-5 shrink-0 text-rose-500" />
            )}
            {options?.title}
          </DialogTitle>
          {options?.description && (
            <DialogDescription>{options.description}</DialogDescription>
          )}
        </DialogHeader>
        {options?.confirmValue && (
          <div className="space-y-1.5">
            <Input
              autoFocus
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && matched) settle(true);
              }}
              placeholder={`输入「${options.confirmValue}」以确认`}
              className="text-xs"
            />
            <p className="text-[11px] leading-4 text-slate-400">
              此操作不可直接撤销：请输入「{options.confirmValue}」后确认。
            </p>
          </div>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => settle(false)}
          >
            {options?.cancelText ?? "取消"}
          </Button>
          <Button
            size="sm"
            variant={options?.destructive ? "destructive" : "default"}
            disabled={!matched}
            onClick={() => settle(true)}
          >
            {options?.confirmText ?? "确定"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { confirm, confirmDialog };
}
