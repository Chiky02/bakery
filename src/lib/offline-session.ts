import type { SessionContext } from "@/types";

export const OFFLINE_SESSION_COOKIE = "sissa-offline-ctx";

export type OfflineSessionSnapshot = Pick<
  SessionContext,
  | "profile"
  | "panaderia"
  | "rol"
  | "roleLabel"
  | "permisos"
  | "memberships"
  | "plataformaAdmin"
  | "isPlatformOperator"
  | "impersonating"
  | "impersonatingUser"
>;

export function parseOfflineSession(raw: string | undefined | null): OfflineSessionSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(decodeURIComponent(raw)) as OfflineSessionSnapshot;
    if (!parsed?.profile?.id || !parsed?.panaderia?.id || !parsed?.rol) return null;
    return {
      ...parsed,
      memberships: parsed.memberships ?? [],
      permisos: parsed.permisos ?? [],
      plataformaAdmin: !!parsed.plataformaAdmin,
      isPlatformOperator: !!parsed.isPlatformOperator,
      impersonating: parsed.impersonating ?? null,
      impersonatingUser: parsed.impersonatingUser ?? null,
    };
  } catch {
    return null;
  }
}

export function serializeOfflineSession(value: OfflineSessionSnapshot): string {
  return encodeURIComponent(JSON.stringify(value));
}

export function hasSupabaseAuthCookie(
  cookies: { name: string; value?: string }[],
): boolean {
  return cookies.some(
    (c) => /auth-token/i.test(c.name) && Boolean(c.value && c.value.length > 8),
  );
}

export function isAuthNetworkError(error: { message?: string; name?: string } | null | undefined) {
  if (!error) return false;
  const text = `${error.name ?? ""} ${error.message ?? ""}`;
  return /fetch|network|timeout|AuthRetryable|Failed to fetch|ENOTFOUND|ECONNRESET|ECONNREFUSED|offline|Load failed/i.test(
    text,
  );
}
