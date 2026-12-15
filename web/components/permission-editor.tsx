"use client";

import * as React from "react";
import { Layers3, MousePointerClick } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { catalog } from "@/lib/catalog";
import { cn } from "@/lib/utils";

export function PermissionEditor({
  value,
  onChange,
  baseline,
  disabled = false,
}: {
  value: string[];
  onChange: (keys: string[]) => void;
  baseline?: string[];
  disabled?: boolean;
}) {
  const selected = React.useMemo(() => new Set(value), [value]);
  const base = React.useMemo(() => new Set(baseline ?? []), [baseline]);

  function toggle(key: string, checked: boolean) {
    const next = new Set(selected);
    if (checked) next.add(key);
    else next.delete(key);
    onChange([...next]);
  }

  function toggleGroup(keys: string[], checked: boolean) {
    const next = new Set(selected);
    keys.forEach((key) => (checked ? next.add(key) : next.delete(key)));
    onChange([...next]);
  }

  function stateOf(keys: string[]): boolean | "indeterminate" {
    const count = keys.filter((key) => selected.has(key)).length;
    if (count === 0) return false;
    if (count === keys.length) return true;
    return "indeterminate";
  }

  return (
    <div className="space-y-5">
      <div>
        <div className="mb-2 flex items-center gap-2 text-sm font-medium">
          <Layers3 className="h-4 w-4 text-muted-foreground" /> 菜单访问权限
          <span className="text-xs font-normal text-muted-foreground">
            （勾选一级菜单会自动包含其下全部二级菜单）
          </span>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {catalog.menus.map((menu) => {
            const childKeys = (menu.children ?? []).map(
              (child) => `menu:${child.key}`
            );
            const groupKeys = [`menu:${menu.key}`, ...childKeys];
            const changed = groupKeys.some(
              (key) => selected.has(key) !== base.has(key)
            );
            return (
              <div key={menu.key} className="rounded-lg border p-3">
                <label className="flex cursor-pointer items-center gap-2">
                  <Checkbox
                    checked={stateOf(groupKeys)}
                    disabled={disabled}
                    onCheckedChange={(checked) =>
                      toggleGroup(groupKeys, checked === true)
                    }
                  />
                  <span className="text-sm font-medium">{menu.title}</span>
                  {baseline && changed ? (
                    <Badge variant="outline" className="ml-auto text-[10px]">
                      已覆盖
                    </Badge>
                  ) : null}
                </label>
                {menu.children?.length ? (
                  <div className="ml-6 mt-2 space-y-1.5 border-l pl-3">
                    {menu.children.map((child) => {
                      const key = `menu:${child.key}`;
                      const childChanged =
                        baseline && selected.has(key) !== base.has(key);
                      return (
                        <label
                          key={key}
                          className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground"
                        >
                          <Checkbox
                            checked={selected.has(key)}
                            disabled={disabled}
                            onCheckedChange={(checked) =>
                              toggle(key, checked === true)
                            }
                          />
                          <span>{child.title}</span>
                          {childChanged ? (
                            <span className="text-[10px] text-amber-600">覆盖</span>
                          ) : null}
                        </label>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <div className="mb-2 flex items-center gap-2 text-sm font-medium">
          <MousePointerClick className="h-4 w-4 text-muted-foreground" /> 操作权限
          <span className="text-xs font-normal text-muted-foreground">
            （控制页面内的按钮级操作）
          </span>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {catalog.actionScopes.map((scope) => {
            const keys = scope.actions.map((action) => `action:${scope.key}:${action.key}`);
            const changed = keys.some(
              (key) => selected.has(key) !== base.has(key)
            );
            return (
              <div key={scope.key} className="rounded-lg border p-3">
                <label className="flex cursor-pointer items-center gap-2">
                  <Checkbox
                    checked={stateOf(keys)}
                    disabled={disabled}
                    onCheckedChange={(checked) =>
                      toggleGroup(keys, checked === true)
                    }
                  />
                  <span className="text-sm font-medium">{scope.title}</span>
                  {baseline && changed ? (
                    <Badge variant="outline" className="ml-auto text-[10px]">
                      已覆盖
                    </Badge>
                  ) : null}
                </label>
                <div className="ml-6 mt-2 grid grid-cols-2 gap-1.5">
                  {scope.actions.map((action) => {
                    const key = `action:${scope.key}:${action.key}`;
                    return (
                      <label
                        key={key}
                        className={cn(
                          "flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
                        )}
                      >
                        <Checkbox
                          checked={selected.has(key)}
                          disabled={disabled}
                          onCheckedChange={(checked) =>
                            toggle(key, checked === true)
                          }
                        />
                        {action.title}
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
