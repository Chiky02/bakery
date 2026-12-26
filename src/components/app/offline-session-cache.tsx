"use client";

import { useEffect } from "react";
import { useBakery } from "@/lib/use-bakery-id";
import { navForRole } from "@/lib/permissions";
import {
  OFFLINE_SESSION_COOKIE,
  serializeOfflineSession,
} from "@/lib/offline-session";

/** Guarda el contexto de sesión y precarga las pantallas del menú para usarlas sin red. */
export function OfflineSessionCache() {
  const ctx = useBakery();

  useEffect(() => {
    const snapshot = serializeOfflineSession({
      profile: ctx.profile,
      panaderia: ctx.panaderia,
      rol: ctx.rol,
      roleLabel: ctx.roleLabel,
      permisos: ctx.permisos,
      memberships: ctx.memberships,
      plataformaAdmin: ctx.plataformaAdmin,
      isPlatformOperator: ctx.isPlatformOperator,
      impersonating: ctx.impersonating,
      impersonatingUser: ctx.impersonatingUser,
    });
    document.cookie = `${OFFLINE_SESSION_COOKIE}=${snapshot}; path=/; max-age=${60 * 60 * 24 * 14}; SameSite=Lax`;
    try {
      localStorage.setItem(OFFLINE_SESSION_COOKIE, snapshot);
    } catch {
      /* ignore quota */
    }
  }, [ctx]);

  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.onLine) return;
    const hrefs = navForRole(ctx.rol, ctx.permisos, {
      plataformaAdmin: ctx.plataformaAdmin,
    }).map((item) => item.href);
    const unique = Array.from(new Set(["/dashboard", "/mostrador", "/mesas", ...hrefs]));
    for (const href of unique) {
      void fetch(href, { credentials: "same-origin" }).catch(() => undefined);
    }
  }, [ctx.rol, ctx.permisos, ctx.plataformaAdmin]);

  return null;
}
