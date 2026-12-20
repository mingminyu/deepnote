const DEFAULT_AVATAR_CLASS =
  "bg-gradient-to-br from-emerald-400 to-teal-600 text-white";

export function parseAvatar(value: string): {
  src?: string;
  fallback: string;
  className: string;
} {
  if (value.startsWith("data:image/")) {
    return { src: value, fallback: "", className: "bg-muted" };
  }
  return { fallback: "", className: DEFAULT_AVATAR_CLASS };
}
