"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { ProductGrid } from "@/components/app/product-grid";
import { formatCOP } from "@/lib/format";
import { formatCantidad, lineSubtotal } from "@/lib/venta-cantidad";
import { loadVentaProductos } from "@/lib/productos";
import { SIN_TURNO_CAJA_MSG } from "@/lib/turno-caja-messages";
import { useBakeryId } from "@/lib/use-bakery-id";
import type { Cliente, ItemCuenta, Mesa, Producto, SubCuenta } from "@/types";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { ClientePicker } from "@/components/app/cliente-picker";
import { TurnoCajaRequiredBanner } from "@/components/app/turno-caja-banner";
import { Minus, Plus, Trash2 } from "lucide-react";
import { MobileAccountSheet } from "@/components/app/mobile-account-sheet";
import {
  comandaToItem,
  parseLocalItemId,
  publishComanda,
  patchHubComanda,
} from "@/lib/cocina-hub";
import { flushComandasLocales } from "@/lib/cocina-sync";
import {
  listComandasLocales,
  loadMesaCache,
  newClientRequestId,
  saveComandaLocal,
  saveMesaCache,
  type ComandaLocal,
} from "@/lib/offline/store";

export default function MesaDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { panaderiaId } = useBakeryId();
  const closingRef = useRef(false);
  /** Evita que el realtime dispare reload mientras nosotros mutamos. */
  const mutatingRef = useRef(0);
  const [mesa, setMesa] = useState<Mesa | null>(null);
  const [cuentaId, setCuentaId] = useState<string | null>(null);
  const [items, setItems] = useState<ItemCuenta[]>([]);
  const [subCuentas, setSubCuentas] = useState<SubCuenta[]>([]);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [search, setSearch] = useState("");
  const [nuevaSub, setNuevaSub] = useState("");
  const [medioPago, setMedioPago] = useState<"efectivo" | "electronico" | "mixto">("efectivo");
  const [cerrarMsg, setCerrarMsg] = useState("");
  const [cerrando, setCerrando] = useState(false);
  const [abriendo, setAbriendo] = useState(false);
  const [cuentaOpen, setCuentaOpen] = useState(false);
  const [emitirFactura, setEmitirFactura] = useState(false);
  const [ivaPct, setIvaPct] = useState("0");
  const [turnoAbierto, setTurnoAbierto] = useState(true);
  const [cocinaHabilitada, setCocinaHabilitada] = useState(true);
  const [avisoLocal, setAvisoLocal] = useState("");
  const [montoEfectivo, setMontoEfectivo] = useState("");
  const [montoElectronico, setMontoElectronico] = useState("");
  const [clienteId, setClienteId] = useState<string | null>(null);
  const [cliente, setCliente] = useState({
    nombre: "",
    documento: "",
    email: "",
    telefono: "",
    direccion: "",
  });

  function applyCliente(c: Cliente | null) {
    setClienteId(c?.id ?? null);
    if (!c) return;
    setCliente({
      nombre: c.nombre,
      documento: c.documento ?? "",
      email: c.email ?? "",
      telefono: c.telefono ?? "",
      direccion: c.direccion ?? "",
    });
  }

  /** Solo ítems + subcuentas (rápido). No recarga catálogo. */
  const refreshCuenta = useCallback(async (cid: string) => {
    if (closingRef.current) return;
    const supabase = createClient();
    const [{ data: its }, { data: subs }] = await Promise.all([
      supabase
        .from("items_cuenta")
        .select("*, productos(*)")
        .eq("cuenta_mesa_id", cid)
        .neq("estado", "cancelado")
        .order("created_at"),
      supabase.from("sub_cuentas").select("*").eq("cuenta_mesa_id", cid),
    ]);
    const cloud = (its as ItemCuenta[]) ?? [];
    const locals = (await listComandasLocales()).filter(
      (c) => c.cuenta_id === cid && c.estado !== "cancelado",
    );
    const cloudIds = new Set(cloud.map((i) => i.id));
    setItems([
      ...cloud,
      ...locals.filter((c) => !cloudIds.has(c.id)).map(comandaToItem),
    ]);
    setSubCuentas((subs as SubCuenta[]) ?? []);
  }, []);

  /** Carga inicial: mesa + catálogo + cuenta. */
  const bootstrap = useCallback(async () => {
    if (closingRef.current) return;
    const supabase = createClient();
    const { data: mesaData, error: mesaErr } = await supabase
      .from("mesas")
      .select("*")
      .eq("id", id)
      .single();

    if (mesaErr || !mesaData) {
      const cached = await loadMesaCache(id);
      if (!cached) return;
      setMesa(cached.mesa as Mesa);
      setProductos(cached.productos as Producto[]);
      setCocinaHabilitada(cached.cocina_habilitada);
      setCuentaId(cached.cuenta_id);
      setAvisoLocal(
        "Sin nube. Los pedidos nuevos quedan en este equipo y, si configuraste el de cocina, salen allá por el WiFi.",
      );
      if (cached.cuenta_id) {
        const locals = (await listComandasLocales()).filter(
          (c) => c.cuenta_id === cached.cuenta_id && c.estado !== "cancelado",
        );
        setItems(locals.map(comandaToItem));
      }
      return;
    }

    setMesa(mesaData as Mesa);
    const mesaRow = mesaData as Mesa;

    const [list, cuentaRes, negRes] = await Promise.all([
      loadVentaProductos(supabase, mesaRow.panaderia_id, { onlyDisponible: true }),
      supabase
        .from("cuentas_mesa")
        .select("*")
        .eq("mesa_id", id)
        .eq("estado", "abierta")
        .maybeSingle(),
      supabase
        .from("panaderias")
        .select("cocina_habilitada")
        .eq("id", mesaRow.panaderia_id)
        .maybeSingle(),
    ]);
    setProductos(list);
    const cocinaOn = negRes.data?.cocina_habilitada !== false;
    setCocinaHabilitada(cocinaOn);

    const cuenta = cuentaRes.data;
    await saveMesaCache({
      mesa_id: id,
      panaderia_id: mesaRow.panaderia_id,
      mesa: mesaRow,
      cuenta_id: cuenta?.id ?? null,
      productos: list,
      cocina_habilitada: cocinaOn,
      updated_at: new Date().toISOString(),
    });

    if (!cuenta) {
      setCuentaId(null);
      setItems([]);
      setSubCuentas([]);
      return;
    }

    setCuentaId(cuenta.id);
    if (typeof navigator === "undefined" || navigator.onLine) {
      await flushComandasLocales();
    }
    await refreshCuenta(cuenta.id);
  }, [id, refreshCuenta]);

  useEffect(() => {
    bootstrap();
    const supabase = createClient();
    const channel = supabase
      .channel(`mesa-${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "items_cuenta" }, () => {
        if (mutatingRef.current > 0 || closingRef.current) return;
        setCuentaId((cid) => {
          if (cid) void refreshCuenta(cid);
          return cid;
        });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cuentas_mesa" }, () => {
        if (mutatingRef.current > 0 || closingRef.current) return;
        void bootstrap();
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [id, bootstrap, refreshCuenta]);

  useEffect(() => {
    if (!panaderiaId) return;
    const supabase = createClient();
    void (async () => {
      const { data } = await supabase
        .from("turnos_caja")
        .select("id")
        .eq("panaderia_id", panaderiaId)
        .eq("estado", "abierto")
        .maybeSingle();
      setTurnoAbierto(!!data);
    })();
  }, [panaderiaId]);

  const total = items.reduce((s, i) => s + lineSubtotal(i.precio_al_momento, i.cantidad), 0);
  const filtered = productos.filter(
    (p) =>
      p.nombre.toLowerCase().includes(search.toLowerCase()) ||
      (p.codigo_barras ?? "").includes(search),
  );

  async function abrirMesa() {
    setAbriendo(true);
    setCerrarMsg("");
    const res = await fetch(`/api/mesas/${id}/abrir`, { method: "POST" });
    setAbriendo(false);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setCerrarMsg(body.error ?? "No se pudo abrir la mesa");
      return;
    }
    await bootstrap();
  }

  async function addProducto(producto: Producto, cantidad: number) {
    if (!cuentaId) return;
    const qty = producto.venta_por_peso
      ? Math.round(Math.max(0.001, cantidad) * 1000) / 1000
      : Math.max(1, cantidad);
    const existing = items.find(
      (i) =>
        i.producto_id === producto.id &&
        ["pendiente", "pendiente_confirmacion", "en_preparacion", "listo"].includes(i.estado),
    );

    const prev = items;
    if (existing) {
      setItems((list) =>
        list.map((i) =>
          i.id === existing.id ? { ...i, cantidad: i.cantidad + qty } : i,
        ),
      );
    } else {
      const tempId = `temp-${producto.id}-${Date.now()}`;
      setItems((list) => [
        ...list,
        {
          id: tempId,
          cuenta_mesa_id: cuentaId,
          sub_cuenta_id: null,
          producto_id: producto.id,
          cantidad: qty,
          precio_al_momento: producto.precio,
          origen: "mesero",
          estado: "pendiente",
          notas: null,
          productos: producto,
        },
      ]);
    }

    mutatingRef.current += 1;
    try {
      const offline = typeof navigator !== "undefined" && !navigator.onLine;
      let saved: ItemCuenta | null = null;
      if (!offline) {
        try {
          const res = await fetch(`/api/cuentas/${cuentaId}/items`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ producto_id: producto.id, origen: "mesero", cantidad: qty }),
          });
          if (res.ok) saved = (await res.json()) as ItemCuenta;
          else if (res.status < 500) {
            setItems(prev);
            return;
          }
        } catch {
          saved = null;
        }
      }

      if (!saved) {
        const localExisting = existing ? parseLocalItemId(existing.id) : null;
        const local = await guardarPedidoLocal(producto, qty, localExisting);
        if (!local) {
          setItems(prev);
          setAvisoLocal("Sin nube y no se pudo guardar el pedido en este equipo.");
          return;
        }
        setItems((list) => {
          const rest = list.filter(
            (i) => i.id !== local.id && i.id !== existing?.id && !i.id.startsWith(`temp-${producto.id}-`),
          );
          return [...rest, local];
        });
        return;
      }

      setAvisoLocal("");
      setItems((list) => {
        const rest = list.filter(
          (i) =>
            i.id !== saved.id &&
            i.id !== existing?.id &&
            !i.id.startsWith(`temp-${producto.id}-`),
        );
        return [...rest, saved];
      });
    } finally {
      mutatingRef.current -= 1;
    }
  }

  async function guardarPedidoLocal(
    producto: Producto,
    qty: number,
    existingLocalId: string | null,
  ): Promise<ItemCuenta | null> {
    if (!mesa || !cuentaId) return null;
    const pasa = cocinaHabilitada && producto.pasa_cocina !== false;
    if (existingLocalId) {
      const rows = await listComandasLocales();
      const current = rows.find((r) => r.id === existingLocalId);
      if (!current) return null;
      const next: ComandaLocal = { ...current, cantidad: current.cantidad + qty };
      await saveComandaLocal(next);
      if (pasa) {
        const ok = await patchHubComanda(existingLocalId, { cantidad: next.cantidad });
        setAvisoLocal(
          ok
            ? "Sin nube. Cocina lo ve por el WiFi del local."
            : "Guardado en este equipo. El de cocina no respondió: revisa la dirección en Configuración.",
        );
      }
      return comandaToItem(next);
    }

    const row: ComandaLocal = {
      id: newClientRequestId(),
      panaderia_id: mesa.panaderia_id,
      mesa_id: mesa.id,
      mesa_nombre: mesa.nombre,
      cuenta_id: cuentaId,
      producto_id: producto.id,
      nombre: producto.nombre,
      cantidad: qty,
      precio: producto.precio,
      estado: pasa ? "pendiente" : "listo",
      pasa_cocina: pasa,
      created_at: new Date().toISOString(),
      status: "pending",
    };
    await saveComandaLocal(row);
    if (pasa) {
      const ok = await publishComanda(row);
      setAvisoLocal(
        ok
          ? "Sin nube. Cocina lo ve por el WiFi del local."
          : "Guardado en este equipo. Configura el equipo de cocina en Configuración para que lo vean allá.",
      );
    } else {
      setAvisoLocal(
        "Sin nube. Quedó en la cuenta de este equipo y sube al volver la señal. Este producto no entra a cocina.",
      );
    }
    return comandaToItem(row);
  }

  async function setCantidad(itemId: string, cantidad: number) {
    const prev = items;
    if (cantidad <= 0) {
      setItems((list) => list.filter((i) => i.id !== itemId));
    } else {
      setItems((list) =>
        list.map((i) => (i.id === itemId ? { ...i, cantidad } : i)),
      );
    }

    mutatingRef.current += 1;
    try {
      const localId = parseLocalItemId(itemId);
      if (localId) {
        const rows = await listComandasLocales();
        const current = rows.find((r) => r.id === localId);
        if (!current) return;
        if (cantidad <= 0) {
          await saveComandaLocal({ ...current, estado: "cancelado" });
          await patchHubComanda(localId, { estado: "cancelado" });
        } else {
          await saveComandaLocal({ ...current, cantidad });
          await patchHubComanda(localId, { cantidad });
        }
        return;
      }

      const res = await fetch(`/api/items/${itemId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cantidad }),
      });
      if (!res.ok) {
        setItems(prev);
        return;
      }
      if (cantidad <= 0) return;
      const saved = (await res.json()) as ItemCuenta;
      setItems((list) => list.map((i) => (i.id === itemId ? saved : i)));
    } finally {
      mutatingRef.current -= 1;
    }
  }

  async function quitar(itemId: string) {
    const prev = items;
    setItems((list) => list.filter((i) => i.id !== itemId));

    mutatingRef.current += 1;
    try {
      const res = await fetch(`/api/items/${itemId}`, { method: "DELETE" });
      if (!res.ok) setItems(prev);
    } finally {
      mutatingRef.current -= 1;
    }
  }

  async function crearSubCuenta() {
    if (!cuentaId || !nuevaSub.trim()) return;
    mutatingRef.current += 1;
    try {
      await fetch(`/api/cuentas/${cuentaId}/sub-cuentas`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ etiqueta: nuevaSub.trim() }),
      });
      setNuevaSub("");
      await refreshCuenta(cuentaId);
    } finally {
      mutatingRef.current -= 1;
    }
  }

  async function asignarItem(itemId: string, subCuentaId: string | null) {
    const prev = items;
    setItems((list) =>
      list.map((i) => (i.id === itemId ? { ...i, sub_cuenta_id: subCuentaId } : i)),
    );
    mutatingRef.current += 1;
    try {
      const res = await fetch(`/api/items/${itemId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sub_cuenta_id: subCuentaId }),
      });
      if (!res.ok) setItems(prev);
    } finally {
      mutatingRef.current -= 1;
    }
  }

  async function cerrarMesa() {
    if (!cuentaId) return;
    if (total > 0 && !turnoAbierto) {
      setCerrarMsg(SIN_TURNO_CAJA_MSG);
      return;
    }
    if (emitirFactura && !cliente.nombre.trim()) {
      setCerrarMsg("Indica razón social / nombre del cliente para la factura");
      return;
    }
    setCerrando(true);
    setCerrarMsg("");
    closingRef.current = true;
    const detalleFactura = items.map((i) => ({
      producto_id: i.producto_id,
      nombre: i.productos?.nombre ?? "Ítem",
      cantidad: i.cantidad,
      precio: i.precio_al_momento,
    }));
    const res = await fetch(`/api/cuentas/${cuentaId}/cerrar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        medio_pago: medioPago,
        monto_efectivo: medioPago === "mixto" ? Number(montoEfectivo) || 0 : undefined,
        monto_electronico: medioPago === "mixto" ? Number(montoElectronico) || 0 : undefined,
      }),
    });
    if (!res.ok) {
      closingRef.current = false;
      setCerrando(false);
      const body = await res.json().catch(() => ({}));
      setCerrarMsg(body.error ?? "No se pudo cerrar la mesa");
      return;
    }

    if (emitirFactura && total > 0) {
      const fRes = await fetch("/api/facturas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origen: "mesa",
          cuenta_mesa_id: cuentaId,
          cliente_id: clienteId,
          cliente_nombre: cliente.nombre.trim(),
          cliente_documento: cliente.documento.trim() || null,
          cliente_email: cliente.email.trim() || null,
          cliente_telefono: cliente.telefono.trim() || null,
          cliente_direccion: cliente.direccion.trim() || null,
          medio_pago: medioPago,
          iva_porcentaje: Number(ivaPct) || 0,
          detalle: detalleFactura,
          notas: "Documento comercial de venta (no es factura electrónica DIAN).",
        }),
      });
      if (fRes.ok) {
        const f = await fRes.json();
        window.open(`/facturas/${f.id}`, "_blank");
      }
    }

    setCuentaId(null);
    setItems([]);
    router.replace("/mesas");
  }

  if (!mesa) return <p>Cargando...</p>;

  if (!cuentaId) {
    return (
      <div className="space-y-4">
        <div>
          <Link href="/mesas" className="text-sm text-orange-700 hover:underline">
            ← Mesas
          </Link>
          <h1 className="text-2xl font-bold">{mesa.nombre}</h1>
          <p className="text-sm text-stone-500">{mesa.zona} · libre</p>
        </div>
        <Card className="flex max-w-xl flex-col items-start gap-3 p-6">
          <CardTitle>Mesa sin cuenta abierta</CardTitle>
          <p className="text-sm text-stone-500">
            Abre la mesa para tomar pedidos. No se reabre sola al cerrar.
          </p>
          {cerrarMsg && <p className="text-sm text-red-600">{cerrarMsg}</p>}
          <Button onClick={abrirMesa} disabled={abriendo}>
            {abriendo ? "Abriendo..." : "Abrir mesa"}
          </Button>
        </Card>
      </div>
    );
  }

  const itemCount = items.reduce((s, i) => s + i.cantidad, 0);

  const itemsList = (
    <ul className="space-y-2">
      {items.length === 0 ? (
        <li className="text-sm text-stone-500">Sin ítems aún</li>
      ) : (
        items.map((item) => (
          <li key={item.id} className="rounded-lg bg-stone-50 p-2 text-sm">
            <div className="flex items-start justify-between gap-2">
              <span className="font-medium">{item.productos?.nombre}</span>
              <button
                type="button"
                onClick={() => quitar(item.id)}
                aria-label="Quitar"
                disabled={item.id.startsWith("temp-")}
              >
                <Trash2 className="h-4 w-4 text-red-600" />
              </button>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  className="rounded-lg border p-2.5"
                  disabled={item.id.startsWith("temp-")}
                  aria-label="Quitar uno"
                  onClick={() =>
                    setCantidad(
                      item.id,
                      item.cantidad - (item.productos?.venta_por_peso ? 0.05 : 1),
                    )
                  }
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-6 text-center font-medium">
                  {formatCantidad(
                    item.cantidad,
                    item.productos?.venta_por_peso,
                    item.productos?.unidad_peso === "lb" ? "lb" : "kg",
                  )}
                </span>
                <button
                  type="button"
                  className="rounded-lg border p-2.5"
                  disabled={item.id.startsWith("temp-")}
                  aria-label="Agregar uno"
                  onClick={() =>
                    setCantidad(
                      item.id,
                      item.cantidad + (item.productos?.venta_por_peso ? 0.05 : 1),
                    )
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
              <span>{formatCOP(lineSubtotal(item.precio_al_momento, item.cantidad))}</span>
            </div>
            {subCuentas.length > 0 && (
              <select
                className="mt-1 w-full rounded border px-1 py-0.5 text-xs"
                value={item.sub_cuenta_id ?? ""}
                disabled={item.id.startsWith("temp-")}
                onChange={(e) => asignarItem(item.id, e.target.value || null)}
              >
                <option value="">General</option>
                {subCuentas.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.etiqueta}
                  </option>
                ))}
              </select>
            )}
          </li>
        ))
      )}
    </ul>
  );

  const divisionBlock = (
    <div>
      <p className="text-sm font-semibold">División de cuenta</p>
      <div className="mt-2 flex gap-2">
        <Input
          placeholder="Ej: Persona 1"
          value={nuevaSub}
          onChange={(e) => setNuevaSub(e.target.value)}
        />
        <Button onClick={crearSubCuenta}>+</Button>
      </div>
      {subCuentas.map((s) => {
        const subTotal = items
          .filter((i) => i.sub_cuenta_id === s.id)
          .reduce((sum, i) => sum + lineSubtotal(i.precio_al_momento, i.cantidad), 0);
        return (
          <div key={s.id} className="mt-2 flex justify-between text-sm">
            <span>{s.etiqueta}</span>
            <span className="font-medium">{formatCOP(subTotal)}</span>
          </div>
        );
      })}
    </div>
  );

  const cerrarBlock = (
    <div className="shrink-0 border-t border-stone-200 pt-3">
      <p className="text-sm font-semibold">{total > 0 ? "Cerrar mesa" : "Liberar mesa"}</p>
      {total > 0 && !turnoAbierto && (
        <div className="mt-2">
          <TurnoCajaRequiredBanner abierto={false} />
        </div>
      )}
      {total > 0 ? (
        <>
          <select
            className="mt-2 w-full rounded-lg border px-3 py-2 text-sm"
            value={medioPago}
            onChange={(e) => setMedioPago(e.target.value as typeof medioPago)}
            disabled={!turnoAbierto}
          >
            <option value="efectivo">Efectivo</option>
            <option value="electronico">Electrónico</option>
            <option value="mixto">Mixto</option>
          </select>
          {medioPago === "mixto" && turnoAbierto && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Input
                type="number"
                placeholder="Efectivo"
                value={montoEfectivo}
                onChange={(e) => setMontoEfectivo(e.target.value)}
              />
              <Input
                type="number"
                placeholder="Electrónico"
                value={montoElectronico}
                onChange={(e) => setMontoElectronico(e.target.value)}
              />
            </div>
          )}
        </>
      ) : (
        <p className="mt-2 text-xs text-stone-500">
          Sin ítems cobrables: se libera la mesa y no se registra venta.
        </p>
      )}
      <p className="mt-2 text-xl font-bold text-orange-700">{formatCOP(total)}</p>
      {total > 0 && turnoAbierto && (
        <>
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={emitirFactura}
              onChange={(e) => setEmitirFactura(e.target.checked)}
            />
            Emitir factura de venta (impresa)
          </label>
          {emitirFactura && (
            <div className="mt-2 space-y-2">
              <p className="text-xs text-stone-500">
                Documento comercial para empresas. No es factura electrónica DIAN.
              </p>
              <ClientePicker selectedId={clienteId} onSelect={applyCliente} />
              <Input
                placeholder="Razón social / nombre *"
                value={cliente.nombre}
                onChange={(e) => {
                  setClienteId(null);
                  setCliente({ ...cliente, nombre: e.target.value });
                }}
              />
              <Input
                placeholder="NIT / CC"
                value={cliente.documento}
                onChange={(e) => setCliente({ ...cliente, documento: e.target.value })}
              />
              <Input
                placeholder="Email"
                value={cliente.email}
                onChange={(e) => setCliente({ ...cliente, email: e.target.value })}
              />
              <Input
                type="number"
                placeholder="% IVA (0 si no aplica)"
                value={ivaPct}
                onChange={(e) => setIvaPct(e.target.value)}
              />
            </div>
          )}
        </>
      )}
      {cerrarMsg && <p className="mt-2 text-sm text-red-600">{cerrarMsg}</p>}
      <Button
        className="mt-3 w-full"
        onClick={cerrarMesa}
        disabled={cerrando || (total > 0 && !turnoAbierto)}
      >
        {cerrando
          ? "Procesando..."
          : total > 0
            ? turnoAbierto
              ? "Cerrar y registrar venta"
              : "Abre turno de caja para cobrar"
            : "Liberar sin venta"}
      </Button>
    </div>
  );

  const mobileCuenta = (
    <div className="space-y-4">
      <div>
        <p className="mb-2 text-sm font-semibold">Ítems de la cuenta</p>
        {itemsList}
      </div>
      {divisionBlock}
      {cerrarBlock}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link href="/mesas" className="text-sm text-orange-700 hover:underline">
            ← Mesas
          </Link>
          <h1 className="text-2xl font-bold">{mesa.nombre}</h1>
        </div>
        <button type="button" className="lg:pointer-events-none" onClick={() => setCuentaOpen(true)}>
          <Badge color="info">{formatCOP(total)}</Badge>
        </button>
      </div>

      {!turnoAbierto && <TurnoCajaRequiredBanner abierto={false} />}
      {avisoLocal && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          {avisoLocal}
        </p>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Input
            placeholder="Buscar producto o código de barras..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <ProductGrid productos={filtered} onSelect={addProducto} compact />
        </div>

        <Card className="sticky top-4 hidden max-h-[calc(100dvh-6.5rem)] flex-col overflow-hidden lg:flex">
          <CardTitle className="shrink-0">Cuenta</CardTitle>
          <div className="mt-3 min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pr-1">
            <div>
              <p className="mb-2 text-sm font-semibold">Ítems</p>
              {itemsList}
            </div>
            {divisionBlock}
          </div>
          <div className="mt-3 shrink-0">{cerrarBlock}</div>
        </Card>

        <MobileAccountSheet
          title={mesa.nombre}
          total={total}
          count={itemCount}
          actionLabel={itemCount === 0 ? "Ver cuenta" : "Cobrar"}
          open={cuentaOpen}
          onOpenChange={setCuentaOpen}
        >
          {mobileCuenta}
        </MobileAccountSheet>
      </div>
    </div>
  );
}
