"use client";

/**
 * Auth.js v4 client-shaped session layer.
 *
 * The app is a static export (no Next.js API routes), so the Auth.js v4 client
 * surface — SessionProvider / useSession / signIn / signOut / getSession — is
 * backed by the FastAPI HMAC session token instead of /api/auth/*.
 */

import * as React from "react";
import type { Session as NextAuthSession } from "next-auth";
import { api, ApiError, clearToken, getToken, setToken } from "@/lib/api";

export const AUTH_CHANGE_EVENT = "deepnote:auth-change";

export interface AppUser {
  id: number;
  username: string;
  name: string;
  department: string;
  avatar: string;
  role_id: number;
  role_code: string;
  role_name: string;
  is_active: boolean;
  created_at: string;
}

export type Session = Omit<NextAuthSession, "user"> & {
  user: AppUser | null;
  permissions: string[];
  is_admin: boolean;
};

export type SessionStatus = "loading" | "authenticated" | "unauthenticated";

type SessionContextValue = {
  data: Session;
  status: SessionStatus;
  update: () => Promise<Session>;
  can: (permission: string) => boolean;
};

const EMPTY_SESSION: Session = {
  user: null,
  permissions: [],
  is_admin: false,
  expires: "",
};

const SessionContext = React.createContext<SessionContextValue | null>(null);

async function fetchSession(): Promise<Session | null> {
  if (!getToken()) return null;
  try {
    const result = await api<{
      user: AppUser;
      permissions: string[];
      is_admin: boolean;
    }>("/api/auth/me");
    return {
      user: result.user,
      permissions: result.permissions,
      is_admin: result.is_admin,
      expires: "",
    };
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) clearToken();
    return null;
  }
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = React.useState<Session>(EMPTY_SESSION);
  const [status, setStatus] = React.useState<SessionStatus>("loading");

  const update = React.useCallback(async () => {
    const next = await fetchSession();
    setData(next ?? EMPTY_SESSION);
    setStatus(next ? "authenticated" : "unauthenticated");
    return next ?? EMPTY_SESSION;
  }, []);

  React.useEffect(() => {
    void update();
    const onChange = () => void update();
    window.addEventListener(AUTH_CHANGE_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(AUTH_CHANGE_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, [update]);

  const can = React.useCallback(
    (permission: string) =>
      status === "authenticated" &&
      (data.is_admin || data.permissions.includes(permission)),
    [status, data.is_admin, data.permissions]
  );

  const value = React.useMemo(
    () => ({ data, status, update, can }),
    [data, status, update, can]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const context = React.useContext(SessionContext);
  if (!context) throw new Error("useSession must be used inside SessionProvider");
  return context;
}

export async function signIn(username: string, password: string): Promise<Session> {
  const result = await api<{
    token: string;
    user: AppUser;
  }>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
  setToken(result.token);
  window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
  return { user: result.user, permissions: [], is_admin: false, expires: "" };
}

export async function signOut(): Promise<void> {
  // Clear the local session FIRST and synchronously. Logout must never depend
  // on a network round-trip, and the UI should react even if the backend hangs.
  clearToken();
  window.dispatchEvent(new Event(AUTH_CHANGE_EVENT));
  // Best-effort server notification, fire-and-forget: stateless tokens only
  // need to be discarded by the client, so a failed call must not block logout.
  try {
    void api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
  } catch {
    // ignore
  }
}

/**
 * Log out and hard-navigate to the login page.
 *
 * A full document navigation (instead of router.replace) guarantees the
 * session provider, dashboard layout and any cached page state are torn down,
 * which avoids "looks logged out but still authenticated" races in the
 * statically exported app.
 */
export async function signOutAndRedirect(): Promise<void> {
  await signOut();
  if (typeof window !== "undefined") {
    window.location.replace("/login/");
  }
}

export async function getSession(): Promise<Session | null> {
  return fetchSession();
}
