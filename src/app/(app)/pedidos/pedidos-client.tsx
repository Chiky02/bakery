"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useBakery, useBakeryId } from "@/lib/use-bakery-id";
import { hasPermiso } from "@/lib/permissions";
import { formatCOP, formatDate } from "@/lib/format";
import { formatCantidad, lineSubtotal, stockDisponible } from "@/lib/venta-cantidad";
import { precioParaCliente } from "@/lib/precio-cliente";
import type { Cliente, PedidoMayorista, Producto } from "@/types";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

const ESTADO: Record<string, "warning" | "info" | "success" | "danger"> = {
  borrador: "warning",
  confirmado: "info",
  despachado: "success",
  cancelado: "danger",
};

type Linea = { producto_id: string; cantidad: string };

export function PedidosClient({
  initial,
  clientes,
  productos,
}: {
  initial: PedidoMayorista[];
  clientes: Cliente[];
  productos: Producto[];
}) {
  const { panaderiaId } = useBakeryId();
  const { permisos, rol } = useBakery();
  const canCreate = hasPermiso("pedidos_crear", permisos, rol);
  const [list, setList] = useState(initial);
  const [msg, setMsg] = useState("");
  const [clienteId, setClienteId] = useState(clientes.find((c) => c.tipo === "mayorista")?.id ?? "");
  const [fecha, setFecha] = useState("");
  const [notas, setNotas] = useState("");
  const [lineas, setLineas] = useState<Linea[]>([{ producto_id: "", cantidad: "1" }]);
  const [busy, setBusy] = useState(false);

  const cliente = clientes.find((c) => c.id === clienteId) ?? null;
  const byId = useMemo(() => new Map(productos.map((p) => [p.id, p])), [productos]);

  async function reload() {
    if (!panaderiaId) return;
    const supabase = createClient();
    const { data, error } = await supabase
      .from("pedidos_mayoristas")
      .select("*, clientes(id, nombre, cupo_credito, saldo_cartera), pedido_mayorista_items(*)")
      .eq("panaderia_id", panaderiaId)
      .order("created_at", { ascending: false })
      .limit(80);
    if (error) {
      setMsg(
        /pedidos_mayoristas|schema cache|Could not find/i.test(error.message)
          ? "Aplica la migración (npm run db:push) para pedidos mayoristas."
          : error.message,
      );
      return;
    }
    setList((data as PedidoMayorista[]) ?? []);
  }

  async function crear(e: React.FormEvent) {
    e.preventDefault();
    if (!canCreate || !panaderiaId || !cliente) return;
    const supabase = createClient();
    const { data: especiales } = await supabase
      .from("cliente_precios")
      .select("producto_id, precio")
      .eq("cliente_id", cliente.id);
    const especial = new Map((especiales ?? []).map((r) => [r.producto_id, r.precio]));

    const items = [];
    for (const linea of lineas) {
      const p = byId.get(linea.producto_id);
      const qty = Number(linea.cantidad.replace(",", "."));
      if (!p || !Number.isFinite(qty) || qty <= 0) continue;
      const precio = precioParaCliente(p.precio, cliente, especial.get(p.id) ?? null);
      items.push({
        producto_id: p.id,
        nombre: p.nombre,
        cantidad: qty,
        precio,
        subtotal: lineSubtotal(precio, qty),
      });
    }
    if (items.length === 0) {
      setMsg("Agrega al menos un producto con cantidad.");
      return;
    }
    const total = items.reduce((s, i) => s + i.subtotal, 0);
    setBusy(true);
    const { data: pedido, error } = await supabase
      .from("pedidos_mayoristas")
      .insert({
        panaderia_id: panaderiaId,
        cliente_id: cliente.id,
        fecha_entrega: fecha || null,
        notas: notas.trim() || null,
        total,
        estado: "borrador",
      })
      .select("id")
      .single();
    if (error || !pedido) {
      setBusy(false);
      setMsg(error?.message ?? "No se creó el pedido");
      return;
    }
    const { error: itemsErr } = await supabase.from("pedido_mayorista_items").insert(
      items.map((i) => ({ ...i, pedido_id: pedido.id })),
    );
    setBusy(false);
    if (itemsErr) {
      setMsg(itemsErr.message);
      return;
    }
    setMsg("Pedido creado en borrador. Confírmalo para reservar stock.");
    setLineas([{ producto_id: "", cantidad: "1" }]);
    setNotas("");
    await reload();
  }

  async function rpc(fn: string, args: Record<string, unknown>, ok: string) {
    setBusy(true);
    const supabase = createClient();
    const { error } = await supabase.rpc(fn, args);
    setBusy(false);
    if (error) {
      setMsg(error.message);
      return;
    }
    setMsg(ok);
    await reload();
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Pedidos mayoristas</h1>
        <p className="text-sm text-stone-500">
          Varias líneas, reserva al confirmar y despacho que descuenta inventario. El crédito queda en cartera.
        </p>
      </div>
      {msg && <p className="text-sm text-orange-800">{msg}</p>}

      {canCreate && (
        <Card className="space-y-3">
          <CardTitle>Nuevo pedido</CardTitle>
          <form onSubmit={(e) => void crear(e)} className="space-y-3">
            <select
              className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
              value={clienteId}
              onChange={(e) => setClienteId(e.target.value)}
              required
            >
              <option value="">Cliente</option>
              {clientes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                  {c.tipo === "mayorista" ? " · mayorista" : ""}
                </option>
              ))}
            </select>
            {cliente && (
              <p className="text-xs text-stone-500">
                Cupo {formatCOP(cliente.cupo_credito ?? 0)} · saldo {formatCOP(cliente.saldo_cartera ?? 0)}
                {(cliente.descuento_pct ?? 0) > 0 ? ` · descuento ${cliente.descuento_pct}%` : ""}
              </p>
            )}
            <Input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
            {lineas.map((linea, idx) => {
              const p = byId.get(linea.producto_id);
              return (
                <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_8rem_auto]">
                  <select
                    className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                    value={linea.producto_id}
                    onChange={(e) =>
                      setLineas((rows) =>
                        rows.map((r, i) => (i === idx ? { ...r, producto_id: e.target.value } : r)),
                      )
                    }
                  >
                    <option value="">Producto</option>
                    {productos.map((prod) => (
                      <option key={prod.id} value={prod.id}>
                        {prod.nombre}
                        {prod.control_stock
                          ? ` · disp. ${stockDisponible(prod.stock, prod.stock_reservado)}`
                          : ""}
                      </option>
                    ))}
                  </select>
                  <Input
                    inputMode="decimal"
                    value={linea.cantidad}
                    onChange={(e) =>
                      setLineas((rows) =>
                        rows.map((r, i) => (i === idx ? { ...r, cantidad: e.target.value } : r)),
                      )
                    }
                    placeholder={p?.venta_por_peso ? p.unidad_peso ?? "kg" : "Cant."}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setLineas((rows) => rows.filter((_, i) => i !== idx))}
                  >
                    Quitar
                  </Button>
                </div>
              );
            })}
            <Button
              type="button"
              variant="secondary"
              onClick={() => setLineas((rows) => [...rows, { producto_id: "", cantidad: "1" }])}
            >
              Otra línea
            </Button>
            <Input placeholder="Notas" value={notas} onChange={(e) => setNotas(e.target.value)} />
            <Button type="submit" disabled={busy || !clienteId}>
              Guardar borrador
            </Button>
          </form>
        </Card>
      )}

      <Card>
        <CardTitle>Pedidos ({list.length})</CardTitle>
        <ul className="mt-3 divide-y text-sm">
          {list.map((p) => (
            <li key={p.id} className="space-y-2 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{p.clientes?.nombre ?? "Cliente"}</p>
                  <p className="text-xs text-stone-500">
                    {formatCOP(p.total)}
                    {p.fecha_entrega ? ` · entrega ${formatDate(p.fecha_entrega)}` : ""}
                    {p.a_credito && p.estado === "despachado" ? " · a crédito" : ""}
                  </p>
                </div>
                <Badge color={ESTADO[p.estado] ?? "default"}>{p.estado}</Badge>
              </div>
              <ul className="text-xs text-stone-600">
                {(p.pedido_mayorista_items ?? []).map((item) => (
                  <li key={item.id}>
                    {item.nombre} · {formatCantidad(item.cantidad)} · {formatCOP(item.subtotal)}
                  </li>
                ))}
              </ul>
              {canCreate && p.estado === "borrador" && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void rpc("confirmar_pedido_mayorista", { p_pedido: p.id }, "Stock reservado.")
                    }
                  >
                    Confirmar y reservar
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      void rpc("cancelar_pedido_mayorista", { p_pedido: p.id }, "Pedido cancelado.")
                    }
                  >
                    Cancelar
                  </Button>
                </div>
              )}
              {canCreate && p.estado === "confirmado" && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void rpc(
                        "despachar_pedido_mayorista",
                        { p_pedido: p.id, p_a_credito: true },
                        "Despachado a crédito. El saldo quedó en cartera.",
                      )
                    }
                  >
                    Despachar a crédito
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() =>
                      void rpc(
                        "despachar_pedido_mayorista",
                        { p_pedido: p.id, p_a_credito: false },
                        "Despachado y cobrado. El stock ya salió.",
                      )
                    }
                  >
                    Despachar cobrado
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busy}
                    onClick={() =>
                      void rpc("cancelar_pedido_mayorista", { p_pedido: p.id }, "Reserva liberada.")
                    }
                  >
                    Cancelar
                  </Button>
                </div>
              )}
            </li>
          ))}
          {list.length === 0 && <li className="py-4 text-stone-500">Aún no hay pedidos mayoristas.</li>}
        </ul>
      </Card>
    </div>
  );
}
