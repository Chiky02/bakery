import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/types";
import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth";
import { cookies } from "next/headers";
import {
  OFFLINE_SESSION_COOKIE,
  hasSupabaseAuthCookie,
  parseOfflineSession,
} from "@/lib/offline-session";
import { canAccess, FEATURE_PERMISOS, hasPermiso } from "@/lib/permissions";

export async function requireApiContext(): Promise<
  { ctx: SessionContext; supabase: Awaited<ReturnType<typeof createClient>> } | NextResponse
> {
  const supabase = await createClient();
  const ctx = await getSessionContext();
  if (ctx) return { ctx, supabase };
  const store = await cookies();
  const offline = hasSupabaseAuthCookie(store.getAll())
    ? parseOfflineSession(store.get(OFFLINE_SESSION_COOKIE)?.value)
    : null;
  if (!offline) {
    return NextResponse.json({ error: "Sin panadería activa" }, { status: 401 });
  }
  return { ctx: offline, supabase };
}

/** Exige permiso de módulo (misma clave que el menú). */
export async function requireApiFeature(
  featureKey: string,
): Promise<
  { ctx: SessionContext; supabase: Awaited<ReturnType<typeof createClient>> } | NextResponse
> {
  const result = await requireApiContext();
  if (result instanceof NextResponse) return result;
  const { ctx, supabase } = result;
  const feature = FEATURE_PERMISOS.find((f) => f.key === featureKey);
  const href = feature?.href ?? `/${featureKey}`;
  if (!canAccess(ctx.rol, href, ctx.permisos, { plataformaAdmin: ctx.plataformaAdmin })) {
    return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
  }
  return { ctx, supabase };
}

/** Exige una clave concreta (no basta con otro permiso de la misma pantalla). */
export async function requireApiAnyPermiso(
  keys: string[],
): Promise<
  { ctx: SessionContext; supabase: Awaited<ReturnType<typeof createClient>> } | NextResponse
> {
  const result = await requireApiContext();
  if (result instanceof NextResponse) return result;
  const { ctx, supabase } = result;
  const ok =
    ctx.plataformaAdmin ||
    keys.some((key) => hasPermiso(key, ctx.permisos, ctx.rol));
  if (!ok) {
    return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
  }
  return { ctx, supabase };
}

export function assertRoles(
  ctx: SessionContext,
  roles: SessionContext["rol"][],
): NextResponse | null {
  if (!roles.includes(ctx.rol)) {
    return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
  }
  return null;
}

/** Solo admin de plataforma (profiles.plataforma_admin). */
export function assertPlatformAdmin(ctx: SessionContext): NextResponse | null {
  if (!ctx.plataformaAdmin) {
    return NextResponse.json(
      { error: "Solo el administrador de la plataforma puede hacer esto" },
      { status: 403 },
    );
  }
  return null;
}
