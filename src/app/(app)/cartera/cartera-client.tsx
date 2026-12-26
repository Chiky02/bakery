"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useBakery, useBakeryId } from "@/lib/use-bakery-id";
import { hasPermiso } from "@/lib/permissions";
import { formatCOP, formatDateTime } from "@/lib/format";
import type { CarteraMovimiento, Cliente } from "@/types";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

export function CarteraClient({
  clientes: initialClientes,
  movimientos: initialMovs,
}: {
  clientes: Cliente[];
  movimientos: CarteraMovimiento[];
}) {
  const { panaderiaId } = useBakeryId();
  const { permisos, rol } = useBakery();
  const canCobrar = hasPermiso("cartera_cobrar", permisos, rol);
  const [clientes, setClientes] = useState(initialClientes);
  const [movimientos, setMovimientos] = useState(initialMovs);
  const [clienteId, setClienteId] = useState(
    initialClientes.find((c) => (c.saldo_cartera ?? 0) > 0)?.id ?? "",
  );
  const [monto, setMonto] = useState("");
  const [medio, setMedio] = useState("efectivo");
  const [notas, setNotas] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const deudores = useMemo(
    () => clientes.filter((c) => (c.saldo_cartera ?? 0) > 0),
    [clientes],
  );
  const total = deudores.reduce((s, c) => s + (c.saldo_cartera ?? 0), 0);
  const selected = clientes.find((c) => c.id === clienteId) ?? null;
  const movsCliente = movimientos.filter((m) => !clienteId || m.cliente_id === clienteId);

  async function reload() {
    if (!panaderiaId) return;
    const supabase = createClient();
    const [{ data: cls, error }, { data: movs }] = await Promise.all([
      supabase.from("clientes").select("*").eq("panaderia_id", panaderiaId).eq("activo", true).order("nombre"),
      supabase
        .from("cartera_movimientos")
        .select("*")
        .eq("panaderia_id", panaderiaId)
        .order("created_at", { ascending: false })
        .limit(120),
    ]);
    if (error) {
      setMsg(
        /saldo_cartera|cartera_movimientos|schema cache|Could not find/i.test(error.message)
          ? "Aplica la migración (npm run db:push) para cartera."
          : error.message,
      );
      return;
    }
    setClientes((cls as Cliente[]) ?? []);
    setMovimientos((movs as CarteraMovimiento[]) ?? []);
  }

  async function abonar(e: React.FormEvent) {
    e.preventDefault();
    if (!canCobrar || !clienteId) return;
    const valor = Math.round(Number(monto) || 0);
    if (valor <= 0) {
      setMsg("Indica el valor del abono.");
      return;
    }
    setBusy(true);
    const supabase = createClient();
    const { error } = await supabase.rpc("registrar_abono_cartera", {
      p_cliente: clienteId,
      p_monto: valor,
      p_medio_pago: medio,
      p_notas: notas.trim() || null,
    });
    setBusy(false);
    if (error) {
      setMsg(error.message);
      return;
    }
    setMsg("Abono registrado.");
    setMonto("");
    setNotas("");
    await reload();
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Cartera</h1>
        <p className="text-sm text-stone-500">
          Saldos de clientes a crédito. Los encargos con abono siguen en su propia pantalla.
        </p>
      </div>
      {msg && <p className="text-sm text-orange-800">{msg}</p>}

      <Card>
        <CardTitle>Por cobrar {formatCOP(total)}</CardTitle>
        <ul className="mt-3 divide-y text-sm">
          {deudores.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 py-2">
              <button type="button" className="text-left" onClick={() => setClienteId(c.id)}>
                <p className="font-medium">{c.nombre}</p>
                <p className="text-xs text-stone-500">
                  Cupo {formatCOP(c.cupo_credito ?? 0)}
                  {(c.saldo_cartera ?? 0) > (c.cupo_credito ?? 0) ? " · sobre cupo" : ""}
                </p>
              </button>
              <Badge color="warning">{formatCOP(c.saldo_cartera ?? 0)}</Badge>
            </li>
          ))}
          {deudores.length === 0 && <li className="py-3 text-stone-500">Nadie debe en este momento.</li>}
        </ul>
      </Card>

      {canCobrar && (
        <Card className="space-y-3">
          <CardTitle>Registrar abono</CardTitle>
          <form onSubmit={(e) => void abonar(e)} className="grid gap-2 sm:grid-cols-2">
            <select
              className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm sm:col-span-2"
              value={clienteId}
              onChange={(e) => setClienteId(e.target.value)}
              required
            >
              <option value="">Cliente</option>
              {clientes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre} · debe {formatCOP(c.saldo_cartera ?? 0)}
                </option>
              ))}
            </select>
            <Input
              type="number"
              min={1}
              placeholder="Valor"
              value={monto}
              onChange={(e) => setMonto(e.target.value)}
            />
            <select
              className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
              value={medio}
              onChange={(e) => setMedio(e.target.value)}
            >
              <option value="efectivo">Efectivo</option>
              <option value="electronico">Electrónico</option>
            </select>
            <Input
              className="sm:col-span-2"
              placeholder="Notas"
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
            />
            {selected && (
              <p className="text-xs text-stone-500 sm:col-span-2">
                Saldo actual {formatCOP(selected.saldo_cartera ?? 0)}
              </p>
            )}
            <Button type="submit" disabled={busy || !clienteId}>
              Abonar
            </Button>
          </form>
        </Card>
      )}

      <Card>
        <CardTitle>Movimientos</CardTitle>
        <ul className="mt-3 divide-y text-sm">
          {movsCliente.map((m) => {
            const cli = clientes.find((c) => c.id === m.cliente_id);
            return (
              <li key={m.id} className="flex justify-between gap-2 py-2">
                <div>
                  <p className="font-medium">
                    {m.tipo === "cargo" ? "Cargo" : "Abono"} · {cli?.nombre ?? "Cliente"}
                  </p>
                  <p className="text-xs text-stone-500">
                    {formatDateTime(m.created_at)}
                    {m.notas ? ` · ${m.notas}` : ""}
                  </p>
                </div>
                <div className="text-right">
                  <p className={m.tipo === "cargo" ? "text-amber-800" : "text-emerald-700"}>
                    {m.tipo === "cargo" ? "+" : "−"}
                    {formatCOP(m.monto)}
                  </p>
                  <p className="text-xs text-stone-500">Saldo {formatCOP(m.saldo_despues)}</p>
                </div>
              </li>
            );
          })}
          {movsCliente.length === 0 && <li className="py-3 text-stone-500">Sin movimientos.</li>}
        </ul>
      </Card>
    </div>
  );
}
