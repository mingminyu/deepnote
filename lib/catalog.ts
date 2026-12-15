import rawCatalog from "@/shared/catalog.json";

export interface MenuNode {
  key: string;
  title: string;
  path?: string;
  icon?: string;
  children?: MenuNode[];
}

export interface ActionDef {
  key: string;
  title: string;
}

export interface ActionScope {
  key: string;
  title: string;
  actions: ActionDef[];
}

export interface Catalog {
  menus: MenuNode[];
  actionScopes: ActionScope[];
  builtinRolePermissions: Record<string, string[]>;
  allPermissions?: string[];
}

export const catalog = rawCatalog as Catalog;

export const MENU_KEYS = catalog.menus.flatMap((menu) => [
  menu.key,
  ...(menu.children ?? []).map((child) => child.key),
]);

export const ACTION_KEYS = catalog.actionScopes.flatMap((scope) =>
  scope.actions.map((action) => `action:${scope.key}:${action.key}`)
);

export const ALL_PERMISSION_KEYS = [
  ...MENU_KEYS.map((key) => `menu:${key}`),
  ...ACTION_KEYS,
];

export function normalizePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed === "" ? "/" : `${trimmed}/`;
}

export function findMenu(pathname: string) {
  const path = normalizePath(pathname);
  for (const menu of catalog.menus) {
    const child = menu.children?.find((item) => item.path === path);
    if (child) return { menu, child };
  }
  return null;
}
