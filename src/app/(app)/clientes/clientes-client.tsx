"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useBakery, useBakeryId } from "@/lib/use-bakery-id";
import { hasPermiso } from "@/lib/permissions";
import type { Cliente, Producto } from "@/types";
import { formatCOP } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

const empty = (): Omit<Cliente, "id" | "panaderia_id"> => ({
  nombre: "",
  documento: "",
  telefono: "",
  email: "",
  direccion: "",
  notas: "",
  activo: true,
  tipo: "mostrador",
  cupo_credito: 0,
  saldo_cartera: 0,
  descuento_pct: 0,
});

type Tab = "listado" | "crear";

export function ClientesClient({ initial }: { initial: Cliente[] }) {
  const { panaderiaId } = useBakeryId();
  const { permisos, rol } = useBakery();
  const canList = hasPermiso("clientes", permisos, rol);
  const canCreate = hasPermiso("clientes_crear", permisos, rol);

  const [list, setList] = useState(initial);
  const [q, setQ] = useState("");
  const [form, setForm] = useState(empty());
  const [editId, setEditId] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [tab, setTab] = useState<Tab>(canList ? "listado" : "crear");
  const [productos, setProductos] = useState<Producto[]>([]);
  const [precioProd, setPrecioProd] = useState("");
  const [precioValor, setPrecioValor] = useState("");
  const [precios, setPrecios] = useState<{ producto_id: string; precio: number; nombre: string }[]>([]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return list.filter((c) => c.activo !== false);
    return list.filter((c) => {
      if (c.activo === false) return false;
      return (
        c.nombre.toLowerCase().includes(term) ||
        (c.documento ?? "").toLowerCase().includes(term) ||
        (c.telefono ?? "").includes(term)
      );
    });
  }, [list, q]);

  async function reload() {
    if (!panaderiaId) return;
    const supabase = createClient();
    const { data } = await supabase
      .from("clientes")
      .select("*")
      .eq("panaderia_id", panaderiaId)
      .order("nombre");
    setList((data as Cliente[]) ?? []);
  }

  async function loadProductos() {
    if (!panaderiaId) return;
    const supabase = createClient();
    const { data } = await supabase
      .from("productos")
      .select("id, nombre, precio")
      .eq("panaderia_id", panaderiaId)
      .eq("disponible", true)
      .order("nombre");
    setProductos((data as Producto[]) ?? []);
  }

  async function loadPrecios(clienteId: string) {
    const supabase = createClient();
    const { data } = await supabase
      .from("cliente_precios")
      .select("producto_id, precio, productos(nombre)")
      .eq("cliente_id", clienteId);
    setPrecios(
      ((data ?? []) as { producto_id: string; precio: number; productos?: { nombre?: string } | null }[]).map(
        (r) => ({
          producto_id: r.producto_id,
          precio: r.precio,
          nombre: r.productos?.nombre ?? r.producto_id,
        }),
      ),
    );
  }

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (!canCreate || !panaderiaId || !form.nombre.trim()) return;
    const supabase = createClient();
    const payload = {
      panaderia_id: panaderiaId,
      nombre: form.nombre.trim(),
      documento: form.documento?.trim() || null,
      telefono: form.telefono?.trim() || null,
      email: form.email?.trim() || null,
      direccion: form.direccion?.trim() || null,
      notas: form.notas?.trim() || null,
      tipo: form.tipo === "mayorista" ? "mayorista" : "mostrador",
      cupo_credito: Math.max(0, Math.round(Number(form.cupo_credito) || 0)),
      descuento_pct: Math.min(100, Math.max(0, Number(form.descuento_pct) || 0)),
      updated_at: new Date().toISOString(),
    };

    if (editId) {
      const { error } = await supabase.from("clientes").update(payload).eq("id", editId);
      if (error) {
        setMsg(error.message);
        return;
      }
      setMsg("Cliente actualizado");
    } else {
      const { error } = await supabase.from("clientes").insert(payload);
      if (error) {
        setMsg(
          /clientes/i.test(error.message)
            ? "Aplica la migración (npm run db:push) para clientes"
            : error.message,
        );
        return;
      }
      setMsg("Cliente creado");
    }
    setForm(empty());
    setEditId(null);
    await reload();
    if (canList) setTab("listado");
  }

  function editar(c: Cliente) {
    if (!canCreate) return;
    setEditId(c.id);
    setForm({
      nombre: c.nombre,
      documento: c.documento ?? "",
      telefono: c.telefono ?? "",
      email: c.email ?? "",
      direccion: c.direccion ?? "",
      notas: c.notas ?? "",
      activo: c.activo !== false,
      tipo: c.tipo === "mayorista" ? "mayorista" : "mostrador",
      cupo_credito: c.cupo_credito ?? 0,
      saldo_cartera: c.saldo_cartera ?? 0,
      descuento_pct: c.descuento_pct ?? 0,
    });
    setTab("crear");
    void loadProductos();
    void loadPrecios(c.id);
  }

  function goCrear() {
    setEditId(null);
    setForm(empty());
    setMsg("");
    setTab("crear");
  }

  async function desactivar(id: string) {
    if (!canCreate) return;
    if (!confirm("¿Desactivar este cliente?")) return;
    const supabase = createClient();
    await supabase.from("clientes").update({ activo: false }).eq("id", id);
    await reload();
  }

  const tabs: { id: Tab; label: string; show: boolean }[] = [
    { id: "listado", label: "Listado", show: canList },
    { id: "crear", label: editId ? "Editar" : "Crear", show: canCreate },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Clientes</h1>
          <p className="text-sm text-stone-500">
            Directorio para facturas y encargos (NIT / teléfono / dirección)
          </p>
        </div>
        {tab === "listado" && canCreate && (
          <Button type="button" onClick={goCrear}>
            Nuevo cliente
          </Button>
        )}
      </div>

      <div className="tabs-scroll">
        {tabs
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                if (t.id === "crear") goCrear();
                else {
                  setEditId(null);
                  setForm(empty());
                  setTab("listado");
                }
              }}
              className={
                tab === t.id
                  ? "border-b-2 border-orange-600 px-3 py-2 text-sm font-semibold text-orange-900"
                  : "px-3 py-2 text-sm font-medium text-stone-500 hover:text-stone-800"
              }
            >
              {t.label}
            </button>
          ))}
      </div>

      {msg && <p className="text-sm text-orange-700">{msg}</p>}

      {tab === "crear" && canCreate && (
        <Card className="space-y-3">
          <CardTitle>{editId ? "Editar cliente" : "Nuevo cliente"}</CardTitle>
          <form onSubmit={guardar} className="grid gap-2 sm:grid-cols-2">
            <Input
              required
              placeholder="Nombre / razón social *"
              value={form.nombre ?? ""}
              onChange={(e) => setForm({ ...form, nombre: e.target.value })}
            />
            <Input
              placeholder="NIT / CC"
              value={form.documento ?? ""}
              onChange={(e) => setForm({ ...form, documento: e.target.value })}
            />
            <Input
              placeholder="Teléfono"
              value={form.telefono ?? ""}
              onChange={(e) => setForm({ ...form, telefono: e.target.value })}
            />
            <Input
              placeholder="Email"
              value={form.email ?? ""}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
            <Input
              className="sm:col-span-2"
              placeholder="Dirección"
              value={form.direccion ?? ""}
              onChange={(e) => setForm({ ...form, direccion: e.target.value })}
            />
            <Input
              className="sm:col-span-2"
              placeholder="Notas"
              value={form.notas ?? ""}
              onChange={(e) => setForm({ ...form, notas: e.target.value })}
            />
            <label className="text-sm">
              Tipo
              <select
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                value={form.tipo ?? "mostrador"}
                onChange={(e) =>
                  setForm({
                    ...form,
                    tipo: e.target.value === "mayorista" ? "mayorista" : "mostrador",
                  })
                }
              >
                <option value="mostrador">Mostrador</option>
                <option value="mayorista">Mayorista</option>
              </select>
            </label>
            <Input
              type="number"
              min={0}
              placeholder="Cupo de crédito"
              value={form.cupo_credito ?? 0}
              onChange={(e) => setForm({ ...form, cupo_credito: Number(e.target.value) || 0 })}
            />
            <Input
              type="number"
              min={0}
              max={100}
              placeholder="Descuento %"
              value={form.descuento_pct ?? 0}
              onChange={(e) => setForm({ ...form, descuento_pct: Number(e.target.value) || 0 })}
            />
            {editId && (form.saldo_cartera ?? 0) > 0 && (
              <p className="text-sm text-amber-800 sm:col-span-2">
                Saldo de cartera: {formatCOP(form.saldo_cartera ?? 0)}
              </p>
            )}
            {editId && form.tipo === "mayorista" && (
              <div className="space-y-2 rounded-lg border border-stone-200 p-3 sm:col-span-2">
                <p className="text-sm font-medium">Precio especial por producto</p>
                <div className="grid gap-2 sm:grid-cols-3">
                  <select
                    className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                    value={precioProd}
                    onChange={(e) => setPrecioProd(e.target.value)}
                  >
                    <option value="">Producto</option>
                    {productos.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nombre}
                      </option>
                    ))}
                  </select>
                  <Input
                    type="number"
                    min={0}
                    placeholder="Precio"
                    value={precioValor}
                    onChange={(e) => setPrecioValor(e.target.value)}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      if (!editId || !precioProd) return;
                      const supabase = createClient();
                      void supabase
                        .from("cliente_precios")
                        .upsert({
                          cliente_id: editId,
                          producto_id: precioProd,
                          precio: Math.max(0, Math.round(Number(precioValor) || 0)),
                        })
                        .then(() => loadPrecios(editId));
                    }}
                  >
                    Guardar precio
                  </Button>
                </div>
                <ul className="text-xs text-stone-600">
                  {precios.map((p) => (
                    <li key={p.producto_id}>
                      {p.nombre}: {formatCOP(p.precio)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit">{editId ? "Actualizar" : "Crear"}</Button>
              {editId && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setEditId(null);
                    setForm(empty());
                    if (canList) setTab("listado");
                  }}
                >
                  Cancelar
                </Button>
              )}
              {canList && !editId && (
                <Button type="button" variant="ghost" onClick={() => setTab("listado")}>
                  Volver al listado
                </Button>
              )}
            </div>
          </form>
        </Card>
      )}

      {tab === "listado" && canList && (
        <>
          <Input
            placeholder="Buscar por nombre, documento o teléfono…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />

          <Card>
            <CardTitle>Directorio ({filtered.length})</CardTitle>
            <ul className="mt-3 divide-y text-sm">
              {filtered.map((c) => (
                <li
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3"
                >
                  <div>
                    <p className="font-medium">{c.nombre}</p>
                    <p className="text-xs text-stone-500">
                      {[c.documento, c.telefono, c.email].filter(Boolean).join(" · ") ||
                        "Sin datos de contacto"}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    <Badge color="info">{c.tipo === "mayorista" ? "Mayorista" : "Activo"}</Badge>
                    {(c.saldo_cartera ?? 0) > 0 && (
                      <Badge color="warning">Debe {formatCOP(c.saldo_cartera ?? 0)}</Badge>
                    )}
                    {canCreate && (
                      <>
                        <Button size="sm" variant="secondary" onClick={() => editar(c)}>
                          Editar
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => void desactivar(c.id)}
                        >
                          Off
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              ))}
              {filtered.length === 0 && (
                <li className="py-4 text-stone-500">Sin clientes</li>
              )}
            </ul>
          </Card>
        </>
      )}
    </div>
  );
}
