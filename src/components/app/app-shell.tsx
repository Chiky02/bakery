"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { navForRole, canAccess } from "@/lib/permissions";
import { useBakery } from "@/lib/use-bakery-id";
import { cn } from "@/lib/utils";
import type { Notificacion, Panaderia } from "@/types";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Bell, Menu, X } from "lucide-react";

const BOTTOM_NAV_HREFS = [
  "/dashboard",
  "/mostrador",
  "/mesas",
  "/cocina",
  "/caja",
  "/produccion",
  "/encargos",
];

function MobileBottomNav({
  nav,
  pathname,
  onOpenMenu,
}: {
  nav: ReturnType<typeof navForRole>;
  pathname: string;
  onOpenMenu: () => void;
}) {
  const preferred = BOTTOM_NAV_HREFS.map((href) => nav.find((item) => item.href === href)).filter(
    (item): item is ReturnType<typeof navForRole>[number] => !!item,
  );
  const items = (preferred.length >= 2 ? preferred : nav).slice(0, 4);

  return (
    <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white/95 pb-[max(0.25rem,env(safe-area-inset-bottom))] backdrop-blur-sm lg:hidden">
      <ul className="flex">
        {items.map((item) => {
          const Icon = item.icon;
          const active =
            item.href === "/mesas"
              ? pathname === "/mesas" ||
                (pathname.startsWith("/mesas/") && !pathname.startsWith("/mesas/gestion"))
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <li key={item.href} className="min-w-0 flex-1">
              <Link
                href={item.href}
                prefetch={false}
                className={cn(
                  "flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium leading-tight",
                  active ? "text-orange-800" : "text-stone-500",
                )}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span className="max-w-full truncate">{item.label}</span>
              </Link>
            </li>
          );
        })}
        <li className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onOpenMenu}
            className="flex min-h-14 w-full flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium text-stone-500"
          >
            <Menu className="h-5 w-5" />
            Menú
          </button>
        </li>
      </ul>
    </nav>
  );
}
import { notificationHref } from "@/lib/notifications";
import { ImpersonateBanner, ImpersonateControls } from "@/components/app/impersonate-controls";
import { OfflineBanner } from "@/components/app/offline-banner";
import { SessionKeepAlive } from "@/components/app/session-keep-alive";

function NavLinks({
  nav,
  pathname,
  onNavigate,
}: {
  nav: ReturnType<typeof navForRole>;
  pathname: string;
  onNavigate?: () => void;
}) {
  return (
    <>
      {nav.map((item) => {
        const Icon = item.icon;
        const active =
          item.href === "/mesas"
            ? pathname === "/mesas" ||
              (pathname.startsWith("/mesas/") && !pathname.startsWith("/mesas/gestion"))
            : item.href === "/mesas/gestion"
              ? pathname.startsWith("/mesas/gestion")
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            prefetch={false}
            onClick={onNavigate}
            className={cn(
              "flex items-center gap-2.5 rounded-lg px-3 py-3 text-sm font-medium transition-colors lg:py-2",
              active
                ? "bg-orange-100 text-orange-950"
                : "text-stone-600 hover:bg-stone-100",
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            {item.label}
          </Link>
        );
      })}
    </>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    profile,
    panaderia,
    rol,
    roleLabel,
    permisos,
    memberships,
    plataformaAdmin,
    isPlatformOperator,
    impersonating,
    impersonatingUser,
  } = useBakery();
  const pathname = usePathname();
  const router = useRouter();
  const nav = navForRole(rol, permisos, { plataformaAdmin });
  const isSimulating = !!impersonating || !!impersonatingUser;
  const [notifs, setNotifs] = useState<Notificacion[]>([]);
  const [openNotif, setOpenNotif] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    // Detalle de factura (impresión) y tickets: no exigir menú Facturas
    if (/^\/facturas\/[^/]+$/.test(pathname)) return;
    if (pathname.startsWith("/ventas")) return;
    if (pathname.startsWith("/panaderias")) return;
    if (!canAccess(rol, pathname, permisos, { plataformaAdmin })) {
      const fallback = nav[0]?.href ?? "/panaderias";
      router.replace(fallback);
    }
  }, [pathname, rol, permisos, nav, router, plataformaAdmin]);

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    async function loadNotifs() {
      const { data } = await supabase
        .from("notificaciones")
        .select("*")
        .eq("user_id", profile.id)
        .eq("panaderia_id", panaderia.id)
        .order("created_at", { ascending: false })
        .limit(30);
      if (!cancelled) setNotifs((data as Notificacion[]) ?? []);
    }

    loadNotifs();
    const interval = window.setInterval(loadNotifs, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [profile.id, panaderia.id]);

  const unread = notifs.filter((n) => !n.leida).length;

  async function markRead(id: string) {
    const supabase = createClient();
    await supabase.from("notificaciones").update({ leida: true }).eq("id", id);
    setNotifs((prev) => prev.map((n) => (n.id === id ? { ...n, leida: true } : n)));
  }

  async function dismissNotif(id: string, e?: React.MouseEvent) {
    e?.stopPropagation();
    const supabase = createClient();
    const { error } = await supabase.from("notificaciones").delete().eq("id", id);
    if (error) {
      await supabase.from("notificaciones").update({ leida: true }).eq("id", id);
    }
    setNotifs((prev) => prev.filter((n) => n.id !== id));
  }

  async function openNotifItem(n: Notificacion) {
    await markRead(n.id);
    setOpenNotif(false);
    router.push(notificationHref(n.tipo));
  }

  async function clearAll() {
    const supabase = createClient();
    const ids = notifs.map((n) => n.id);
    if (ids.length === 0) return;
    const { error } = await supabase.from("notificaciones").delete().in("id", ids);
    if (error) {
      await supabase.from("notificaciones").update({ leida: true }).in("id", ids);
    }
    setNotifs([]);
  }

  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    const supabase = createClient();
    await supabase.auth.signOut();
    document.cookie = "sissa-offline-ctx=; path=/; max-age=0";
    try {
      localStorage.removeItem("sissa-offline-ctx");
    } catch {
      /* ignore */
    }
    setLogoutOpen(false);
    router.push("/login");
    router.refresh();
  }

  async function switchBakery(id: string) {
    const supabase = createClient();
    await supabase.from("profiles").update({ panaderia_activa_id: id }).eq("id", profile.id);
    router.refresh();
  }

  const brand = panaderia.nombre_publico?.trim() || panaderia.nombre;
  const posSheet =
    pathname === "/mostrador" ||
    (pathname.startsWith("/mesas/") && !pathname.startsWith("/mesas/gestion"));
  const showBottomNav = !posSheet;

  return (
    <div className="flex h-dvh overflow-hidden bg-background">
      <SessionKeepAlive />
      <aside className="hidden h-dvh w-64 shrink-0 flex-col overflow-hidden border-r border-stone-200 bg-white lg:flex">
        <div className="shrink-0 border-b border-stone-200 p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-orange-700">
            Panel
          </p>
          <h1 className="mt-1 text-lg font-bold leading-tight">{brand}</h1>
          <p className="mt-1 text-sm text-stone-500">
            {profile.nombre} · {roleLabel}
          </p>
          {memberships.length > 1 && (
            <select
              className="mt-3 w-full rounded-lg border border-stone-200 bg-stone-50 px-2 py-1.5 text-sm"
              value={panaderia.id}
              onChange={(e) => switchBakery(e.target.value)}
            >
              {memberships.map((m) => (
                <option key={m.panaderia_id} value={m.panaderia_id}>
                  {(m.panaderias as Panaderia | undefined)?.nombre ?? m.panaderia_id}
                </option>
              ))}
            </select>
          )}
          {isPlatformOperator && (
            <div className="mt-3 border-t border-stone-100 pt-3">
              <ImpersonateControls
                impersonating={impersonating}
                impersonatingUser={impersonatingUser}
              />
            </div>
          )}
        </div>
        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
          <NavLinks nav={nav} pathname={pathname} />
        </nav>
        <div className="shrink-0 space-y-2 border-t border-stone-200 p-3">
          <Button variant="ghost" className="w-full" onClick={() => setLogoutOpen(true)}>
            Cerrar sesión
          </Button>
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <OfflineBanner />
        {isSimulating && (
          <ImpersonateBanner
            impersonating={impersonating}
            impersonatingUser={impersonatingUser}
          />
        )}
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-stone-200 bg-white px-3 py-3 lg:px-4">
          <div className="flex min-w-0 items-center gap-2 lg:hidden">
            <Button
              variant="ghost"
              size="sm"
              className="shrink-0"
              onClick={() => setMobileOpen(true)}
              aria-label="Abrir menú"
            >
              <Menu className="h-5 w-5" />
            </Button>
            <p className="truncate font-semibold">{brand}</p>
          </div>
          <div className="ml-auto flex items-center gap-1">
            <div className="relative">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setOpenNotif((v) => !v)}
                aria-label="Notificaciones"
              >
                <Bell className="h-4 w-4" />
                {unread > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-orange-600 px-1 text-[10px] text-white">
                    {unread}
                  </span>
                )}
              </Button>
              {openNotif && (
                <>
                  <button
                    type="button"
                    className="fixed inset-0 z-40 bg-stone-900/20 lg:hidden"
                    aria-label="Cerrar notificaciones"
                    onClick={() => setOpenNotif(false)}
                  />
                  <div className="fixed inset-x-3 top-16 z-50 flex max-h-[min(70dvh,28rem)] flex-col overflow-hidden rounded-xl border border-stone-200 bg-white shadow-lg lg:absolute lg:inset-x-auto lg:right-0 lg:top-auto lg:mt-2 lg:max-h-none lg:w-80">
                    <div className="flex items-center justify-between gap-2 border-b border-stone-100 px-3 py-2">
                      <p className="text-sm font-semibold">Notificaciones</p>
                      {notifs.length > 0 && (
                        <button
                          type="button"
                          className="shrink-0 text-xs text-stone-500 hover:text-orange-700"
                          onClick={clearAll}
                        >
                          Limpiar
                        </button>
                      )}
                    </div>
                    <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                      {notifs.length === 0 ? (
                        <li className="px-3 py-4 text-sm text-stone-500">Sin avisos</li>
                      ) : (
                        notifs.map((n) => (
                          <li
                            key={n.id}
                            className="flex items-start border-b border-stone-50 last:border-0"
                          >
                            <button
                              type="button"
                              className={cn(
                                "min-w-0 flex-1 px-3 py-2.5 text-left text-sm hover:bg-stone-50",
                                !n.leida && "bg-orange-50/70",
                              )}
                              onClick={() => openNotifItem(n)}
                            >
                              <p className="break-words font-medium text-stone-900">{n.titulo}</p>
                              {n.cuerpo && (
                                <p className="mt-0.5 line-clamp-3 break-words text-xs text-stone-500">
                                  {n.cuerpo}
                                </p>
                              )}
                            </button>
                            <button
                              type="button"
                              className="shrink-0 p-2 text-stone-400 hover:text-red-600"
                              title="Quitar"
                              aria-label="Quitar notificación"
                              onClick={(e) => dismissNotif(n.id, e)}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </li>
                        ))
                      )}
                    </ul>
                  </div>
                </>
              )}
            </div>
            <Button variant="ghost" size="sm" className="lg:hidden" onClick={() => setLogoutOpen(true)}>
              Salir
            </Button>
          </div>
        </header>

        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <button
              type="button"
              className="absolute inset-0 bg-stone-900/40"
              aria-label="Cerrar menú"
              onClick={() => setMobileOpen(false)}
            />
            <aside className="absolute inset-y-0 left-0 flex w-[min(20rem,88vw)] flex-col bg-white shadow-xl">
              <div className="flex items-start justify-between border-b border-stone-200 p-4">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-orange-700">
                    Panel
                  </p>
                  <p className="mt-1 truncate font-bold">{brand}</p>
                  <p className="mt-0.5 text-sm text-stone-500">
                    {profile.nombre} · {roleLabel}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Cerrar"
                >
                  <X className="h-5 w-5" />
                </Button>
              </div>
              {memberships.length > 1 && (
                <div className="border-b border-stone-100 px-4 py-3">
                  <select
                    className="w-full rounded-lg border border-stone-200 bg-stone-50 px-2 py-1.5 text-sm"
                    value={panaderia.id}
                    onChange={(e) => switchBakery(e.target.value)}
                  >
                    {memberships.map((m) => (
                      <option key={m.panaderia_id} value={m.panaderia_id}>
                        {(m.panaderias as Panaderia | undefined)?.nombre ?? m.panaderia_id}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {isPlatformOperator && (
                <div className="border-b border-stone-100 px-4 py-3">
                  <ImpersonateControls
                    impersonating={impersonating}
                    impersonatingUser={impersonatingUser}
                    compact
                  />
                </div>
              )}
              <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
                <NavLinks
                  nav={nav}
                  pathname={pathname}
                  onNavigate={() => setMobileOpen(false)}
                />
              </nav>
              <div className="border-t border-stone-200 p-3">
                <Button
                  variant="ghost"
                  className="w-full"
                  onClick={() => {
                    setMobileOpen(false);
                    setLogoutOpen(true);
                  }}
                >
                  Cerrar sesión
                </Button>
              </div>
            </aside>
          </div>
        )}

        <main
          className={cn(
            "min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-4 md:p-6 lg:p-8",
            showBottomNav && "pb-[calc(4.75rem+env(safe-area-inset-bottom))] lg:pb-8",
          )}
        >
          <div className="mx-auto w-full max-w-[88rem]">{children}</div>
        </main>
        {showBottomNav && (
          <MobileBottomNav
            nav={nav}
            pathname={pathname}
            onOpenMenu={() => setMobileOpen(true)}
          />
        )}
      </div>

      {logoutOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-stone-900/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="logout-title"
          onClick={() => !loggingOut && setLogoutOpen(false)}
        >
          <Card
            className="w-full max-w-sm space-y-3 shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <CardTitle id="logout-title">Cerrar sesión</CardTitle>
            <p className="text-sm text-stone-600">
              ¿Seguro que quieres salir del panel? Tendrás que volver a iniciar sesión.
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <Button
                variant="ghost"
                disabled={loggingOut}
                onClick={() => setLogoutOpen(false)}
              >
                Cancelar
              </Button>
              <Button disabled={loggingOut} onClick={() => void logout()}>
                {loggingOut ? "Saliendo…" : "Sí, cerrar sesión"}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
