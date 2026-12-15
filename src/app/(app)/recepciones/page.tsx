"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Producto, Proveedor, ProveedorInsumo, Recepcion } from "@/types";
import { formatCOP } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Eye, Pencil, Trash2, Plus, Check } from "lucide-react";
import { useBakery } from "@/lib/use-bakery-id";
import { hasPermiso } from "@/lib/permissions";
import { ProductSearchSelect } from "@/components/app/product-search-select";
import { OcrScanPanel } from "@/components/app/ocr-scan-panel";
import type { OcrAcceptedLine } from "@/components/app/ocr-lines-review-modal";
import { resolveUnidades } from "@/lib/unidades-medida";

type DraftItem = {
  descripcion: string;
  producto_id: string;
  cantidad_pedida: string;
  unidad: string;
  costo_unitario: string;
  lote: string;
  fecha_vencimiento: string;
  proveedor_insumo_id: string;
};

const emptyItem = (): DraftItem => ({
  descripcion: "",
  producto_id: "",
  cantidad_pedida: "1",
  unidad: "unidad",
  costo_unitario: "",
  lote: "",
  fecha_vencimiento: "",
  proveedor_insumo_id: "",
});

type ProvForm = {
  id?: string;
  nombre: string;
  telefono: string;
  nit: string;
  contacto: string;
  direccion: string;
  ciudad: string;
  email: string;
  diasEntrega: string;
  condiciones: string;
};

const emptyProv = (): ProvForm => ({
  nombre: "",
  telefono: "",
  nit: "",
  contacto: "",
  direccion: "",
  ciudad: "",
  email: "",
  diasEntrega: "",
  condiciones: "",
});

export default function RecepcionesPage() {
  const { profile, panaderia, permisos, rol } = useBakery();
  const panaderiaId = panaderia.id;
  const userId = profile.id;
  const canList = hasPermiso("recepciones", permisos, rol);
  const canCreate = hasPermiso("recepciones_crear", permisos, rol);
  const canProveedores = hasPermiso("recepciones_proveedores", permisos, rol);
  const unidades = resolveUnidades(panaderia.unidades_medida);
  const [recepciones, setRecepciones] = useState<Recepcion[]>([]);
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [proveedorInsumos, setProveedorInsumos] = useState<ProveedorInsumo[]>([]);
  const [tab, setTab] = useState<"lista" | "nueva" | "proveedores" | "nuevo-proveedor">(
    canList ? "lista" : canCreate ? "nueva" : "proveedores",
  );
  const [proveedorId, setProveedorId] = useState("");
  const [notas, setNotas] = useState("");
  const [items, setItems] = useState<DraftItem[]>([emptyItem()]);
  const [provForm, setProvForm] = useState<ProvForm>(emptyProv());
  const [viewProv, setViewProv] = useState<Proveedor | null>(null);
  const [selected, setSelected] = useState<Recepcion | null>(null);
  const [entregas, setEntregas] = useState<Record<string, string>>({});
  const [numeroFactura, setNumeroFactura] = useState("");
  const [fechaFactura, setFechaFactura] = useState("");
  const [descuento, setDescuento] = useState("");
  const [impuestos, setImpuestos] = useState("");
  const [costoEnvio, setCostoEnvio] = useState("");
  const [msg, setMsg] = useState("");

  async function loadAll(pid: string) {
    const supabase = createClient();
    const [{ data: recs }, { data: provs }, { data: prods }, { data: relaciones }] = await Promise.all([
      supabase
        .from("recepciones")
        .select("*, proveedores(*), recepcion_items(*)")
        .eq("panaderia_id", pid)
        .order("created_at", { ascending: false }),
      supabase.from("proveedores").select("*").eq("panaderia_id", pid).order("nombre"),
      supabase.from("productos").select("*").eq("panaderia_id", pid).order("nombre"),
      supabase.from("proveedor_insumos").select("*").eq("panaderia_id", pid).eq("activo", true),
    ]);
    setRecepciones((recs as Recepcion[]) ?? []);
    setProveedores((provs as Proveedor[]) ?? []);
    setProductos((prods as Producto[]) ?? []);
    setProveedorInsumos((relaciones as ProveedorInsumo[]) ?? []);
  }

  useEffect(() => {
    if (!panaderiaId) return;
    const timeoutId = window.setTimeout(() => {
      void loadAll(panaderiaId);
    }, 0);
    return () => window.clearTimeout(timeoutId);
  }, [panaderiaId]);

  function relacionProveedorInsumo(productoId: string, supplierId = proveedorId) {
    return proveedorInsumos.find(
      (relation) => relation.producto_id === productoId && relation.proveedor_id === supplierId,
    ) ?? null;
  }

  const totalEstimado = useMemo(
    () =>
      items.reduce(
        (s, i) => s + (Number(i.cantidad_pedida) || 0) * (Number(i.costo_unitario) || 0),
        0,
      ),
    [items],
  );

  const totalFinal = useMemo(
    () =>
      Math.max(
        0,
        totalEstimado - (Number(descuento) || 0) + (Number(impuestos) || 0) + (Number(costoEnvio) || 0),
      ),
    [totalEstimado, descuento, impuestos, costoEnvio],
  );

  function cantidadPendiente(item: { cantidad_pedida: number; cantidad_ingresada?: number }) {
    return Math.max(0, Number(item.cantidad_pedida) - Number(item.cantidad_ingresada ?? 0));
  }

  function abrirDetalle(rec: Recepcion) {
    const inicial: Record<string, string> = {};
    for (const item of rec.recepcion_items ?? []) {
      inicial[item.id] = String(cantidadPendiente(item));
    }
    setEntregas(inicial);
    setSelected(rec);
  }

  async function saveProveedor(e: React.FormEvent) {
    e.preventDefault();
    if (!panaderiaId || !provForm.nombre.trim()) return;
    const supabase = createClient();
    const payload = {
      panaderia_id: panaderiaId,
      nombre: provForm.nombre.trim(),
      telefono: provForm.telefono || null,
      email: provForm.email || null,
      nit: provForm.nit || null,
      contacto_nombre: provForm.contacto || null,
      direccion: provForm.direccion || null,
      ciudad: provForm.ciudad || null,
      dias_entrega: provForm.diasEntrega || null,
      condiciones_pago: provForm.condiciones || null,
      activo: true,
    };
    if (provForm.id) {
      const { error } = await supabase.from("proveedores").update(payload).eq("id", provForm.id);
      if (error) {
        setMsg(error.message);
        return;
      }
      setMsg("Proveedor actualizado");
    } else {
      const { error } = await supabase.from("proveedores").insert(payload);
      if (error) {
        setMsg(error.message);
        return;
      }
      setMsg("Proveedor creado");
    }
    setProvForm(emptyProv());
    setTab("proveedores");
    await loadAll(panaderiaId);
  }

  async function deleteProveedor(p: Proveedor) {
    if (!panaderiaId || !confirm(`¿Eliminar o desactivar ${p.nombre}?`)) return;
    const supabase = createClient();
    const { error } = await supabase.from("proveedores").delete().eq("id", p.id);
    if (error) {
      // soft-deactivate if FK
      const { error: e2 } = await supabase
        .from("proveedores")
        .update({ activo: false })
        .eq("id", p.id);
      if (e2) {
        setMsg(e2.message);
        return;
      }
      setMsg("Proveedor desactivado (tiene historial)");
    } else {
      setMsg("Proveedor eliminado");
    }
    await loadAll(panaderiaId);
  }

  function applyOcrLines(accepted: OcrAcceptedLine[]) {
    setItems((prev) => {
      const isBlank = (item: DraftItem) => !item.descripcion.trim() && !item.producto_id;
      const next = prev.every(isBlank) ? [] : [...prev];
      for (const line of accepted) {
        const existing = next.find((row) => row.producto_id === line.fk_product);
        if (existing) {
          existing.cantidad_pedida = String(
            (Number(existing.cantidad_pedida) || 0) + line.quantity,
          );
          const relacion = relacionProveedorInsumo(line.fk_product);
          if (relacion?.costo_unitario != null) existing.costo_unitario = String(relacion.costo_unitario);
          else if (line.unit_price > 0) existing.costo_unitario = String(line.unit_price);
          existing.proveedor_insumo_id = relacion?.id ?? "";
          if (!existing.descripcion.trim()) existing.descripcion = line.name;
          continue;
        }
        const relacion = relacionProveedorInsumo(line.fk_product);
        next.push({
          descripcion: line.name,
          producto_id: line.fk_product,
          cantidad_pedida: String(line.quantity),
          unidad: "unidad",
          costo_unitario: String(relacion?.costo_unitario ?? line.unit_price ?? 0),
          lote: "",
          fecha_vencimiento: "",
          proveedor_insumo_id: relacion?.id ?? "",
        });
      }
      return next.length > 0 ? next : [emptyItem()];
    });
    setMsg(`OCR: se aplicaron ${accepted.length} línea(s) al pedido`);
  }

  async function crearRecepcion(e: React.FormEvent) {
    e.preventDefault();
    if (!panaderiaId || !userId) return;
    const valid = items
      .map((i) => ({
        ...i,
        cantidad_pedida: Number(i.cantidad_pedida),
        costo_unitario: Number(i.costo_unitario) || 0,
      }))
      .filter((i) => (i.descripcion.trim() || i.producto_id) && i.cantidad_pedida > 0);
    if (valid.length === 0) {
      setMsg("Agrega al menos un ítem con cantidad");
      return;
    }
    const supabase = createClient();
    const numero = `RC-${Date.now().toString().slice(-6)}`;
    const { data: rec, error } = await supabase
      .from("recepciones")
      .insert({
        panaderia_id: panaderiaId,
        proveedor_id: proveedorId || null,
        numero,
        estado: "pendiente",
        fecha_pedido: new Date().toISOString().slice(0, 10),
        notas: notas || null,
        total_estimado: totalFinal,
        numero_factura: numeroFactura.trim() || null,
        fecha_factura: fechaFactura || null,
        descuento: Number(descuento) || 0,
        impuestos: Number(impuestos) || 0,
        costo_envio: Number(costoEnvio) || 0,
        creado_por: userId,
      })
      .select()
      .single();
    if (error || !rec) {
      setMsg(error?.message ?? "Error al crear");
      return;
    }
    const { error: itemsErr } = await supabase.from("recepcion_items").insert(
      valid.map((i) => ({
        recepcion_id: rec.id,
        producto_id: i.producto_id || null,
        descripcion: i.descripcion.trim() || "Ítem",
        cantidad_pedida: i.cantidad_pedida,
        cantidad_recibida: 0,
        unidad: i.unidad || "unidad",
        costo_unitario: i.costo_unitario,
        proveedor_insumo_id: i.proveedor_insumo_id || null,
        lote: i.lote.trim() || null,
        fecha_vencimiento: i.fecha_vencimiento || null,
      })),
    );
    if (itemsErr) {
      setMsg(itemsErr.message);
      return;
    }
    setItems([emptyItem()]);
    setNotas("");
    setProveedorId("");
    setNumeroFactura("");
    setFechaFactura("");
    setDescuento("");
    setImpuestos("");
    setCostoEnvio("");
    setTab("lista");
    setMsg("Orden de recepción creada");
    await loadAll(panaderiaId);
  }

  async function confirmarRecepcion(rec: Recepcion) {
    if (!panaderiaId || !userId) return;
    const items = rec.recepcion_items ?? [];
    const cantidades = items.map((item) => ({
      item_id: item.id,
      cantidad:
        Number(item.cantidad_ingresada ?? 0) + (Number(entregas[item.id]) || 0),
    }));
    if (items.every((item) => (Number(entregas[item.id]) || 0) <= 0)) {
      setMsg("Indica al menos una cantidad a recibir");
      return;
    }
    const res = await fetch(`/api/recepciones/${rec.id}/recibir`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cantidades }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg(body.error ?? "No se pudo registrar la recepción");
      return;
    }
    setSelected(null);
    setMsg("Entrega registrada · stock actualizado");
    await loadAll(panaderiaId);
  }

  async function anularRecepcion(rec: Recepcion) {
    if (!panaderiaId || !confirm(`¿Anular la recepción ${rec.numero ?? ""}? Se revertirá el stock ingresado.`)) return;
    const supabase = createClient();
    const { error } = await supabase.rpc("anular_recepcion", { p_recepcion: rec.id });
    if (error) {
      setMsg(error.message);
      return;
    }
    setSelected(null);
    setMsg("Recepción anulada");
    await loadAll(panaderiaId);
  }

  function estadoBadge(estado: string) {
    if (estado === "recibida") return "success" as const;
    if (estado === "cancelada") return "danger" as const;
    return "warning" as const;
  }

  const proveedoresActivos = proveedores.filter((p) => p.activo !== false);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Recepciones</h1>
          <p className="text-sm text-stone-500">
            Pedidos a proveedores y mercancía que entra a la panadería
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canList && (
            <Button
              variant={tab === "lista" ? "primary" : "secondary"}
              onClick={() => setTab("lista")}
            >
              Lista
            </Button>
          )}
          {canCreate && (
            <Button
              variant={tab === "nueva" ? "primary" : "secondary"}
              onClick={() => setTab("nueva")}
            >
              Nueva orden
            </Button>
          )}
          {canProveedores && (
            <>
              <Button
                variant={tab === "proveedores" ? "primary" : "secondary"}
                onClick={() => setTab("proveedores")}
              >
                Proveedores
              </Button>
              <Button
                variant={tab === "nuevo-proveedor" ? "primary" : "secondary"}
                onClick={() => {
                  setProvForm(emptyProv());
                  setTab("nuevo-proveedor");
                }}
              >
                Nuevo proveedor
              </Button>
            </>
          )}
        </div>
      </div>

      {msg && <p className="text-sm text-orange-700 ">{msg}</p>}

      {tab === "lista" && canList && (
        <div className="space-y-3">
          {recepciones.length === 0 ? (
            <Card>
              <p className="text-sm text-stone-500">No hay recepciones todavía.</p>
            </Card>
          ) : (
            recepciones.map((r) => (
              <Card key={r.id} className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-semibold">
                    {r.numero ?? r.id.slice(0, 8)} · {r.proveedores?.nombre ?? "Sin proveedor"}
                  </p>
                  <p className="text-sm text-stone-500">
                    Pedido {r.fecha_pedido ?? "—"} · {formatCOP(r.total_estimado)}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Badge color={estadoBadge(r.estado)}>{r.estado}</Badge>
                  <Button
                    size="sm"
                    variant="secondary"
                    title="Ver"
                    aria-label="Ver"
                    onClick={() => abrirDetalle(r)}
                  >
                    <Eye className="h-4 w-4" />
                  </Button>
                  {r.estado !== "recibida" && r.estado !== "cancelada" && (
                    <Button
                      size="sm"
                      title="Registrar entrega"
                      aria-label="Registrar entrega"
                      onClick={() => abrirDetalle(r)}
                    >
                      <Check className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {tab === "nueva" && canCreate && (
        <Card className="w-full max-w-5xl space-y-4">
          <CardTitle>Nueva orden / recepción</CardTitle>
          <form onSubmit={crearRecepcion} className="space-y-4">
            <div>
              <label className="text-sm font-medium">Proveedor</label>
              <select
                className="mt-1 w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm"
                value={proveedorId}
                onChange={(e) => {
                  const nextProveedorId = e.target.value;
                  setProveedorId(nextProveedorId);
                  setItems((current) =>
                    current.map((item) => {
                      if (!item.producto_id) return item;
                      const relation = proveedorInsumos.find(
                        (row) => row.producto_id === item.producto_id && row.proveedor_id === nextProveedorId,
                      );
                      return {
                        ...item,
                        proveedor_insumo_id: relation?.id ?? "",
                        costo_unitario:
                          relation?.costo_unitario != null
                            ? String(relation.costo_unitario)
                            : item.costo_unitario,
                        unidad: relation?.unidad_compra ?? item.unidad,
                      };
                    }),
                  );
                }}
              >
                <option value="">— Sin proveedor —</option>
                {proveedoresActivos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-3 md:grid-cols-5">
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-500">N.º factura</label>
                <Input
                  placeholder="Opcional"
                  value={numeroFactura}
                  onChange={(e) => setNumeroFactura(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-500">Fecha factura</label>
                <Input
                  type="date"
                  value={fechaFactura}
                  onChange={(e) => setFechaFactura(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-500">Descuento</label>
                <Input
                  inputMode="decimal"
                  placeholder="0"
                  value={descuento}
                  onChange={(e) => setDescuento(e.target.value.replace(/[^\d.,]/g, "").replace(",", "."))}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-500">Impuestos</label>
                <Input
                  inputMode="decimal"
                  placeholder="0"
                  value={impuestos}
                  onChange={(e) => setImpuestos(e.target.value.replace(/[^\d.,]/g, "").replace(",", "."))}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-500">Costo de envío</label>
                <Input
                  inputMode="decimal"
                  placeholder="0"
                  value={costoEnvio}
                  onChange={(e) => setCostoEnvio(e.target.value.replace(/[^\d.,]/g, "").replace(",", "."))}
                />
              </div>
            </div>
            <OcrScanPanel
              products={productos}
              supplierId={proveedorId || undefined}
              onApplyLines={applyOcrLines}
            />
            <div className="space-y-3">
              <p className="text-sm font-medium">Ítems</p>
              {items.map((item, idx) => (
                <div
                  key={idx}
                  className="grid gap-2 rounded-lg border border-stone-200 p-3 md:grid-cols-8"
                >
                  <div className="md:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-stone-500">
                      Producto
                    </label>
                    <ProductSearchSelect
                      id={`rec-prod-${idx}`}
                      name={`rec-prod-${idx}`}
                      options={productos.map((p) => ({
                        id: p.id,
                        label: p.nombre,
                        hint:
                          p.codigo_barras
                            ? `${p.codigo_barras} · base ${p.unidad_base ?? "unidad"}`
                            : `base ${p.unidad_base ?? "unidad"}`,
                      }))}
                      value={item.producto_id}
                      onChange={(id, opt) => {
                        const next = [...items];
                        const selectedProduct = productos.find((producto) => producto.id === id);
                        const relation = relacionProveedorInsumo(id);
                        next[idx] = {
                          ...item,
                          producto_id: id,
                          descripcion: opt?.label || item.descripcion,
                          proveedor_insumo_id: relation?.id ?? "",
                          costo_unitario:
                            relation?.costo_unitario != null
                              ? String(relation.costo_unitario)
                              : item.costo_unitario,
                          unidad:
                            relation?.unidad_compra
                              ?? (selectedProduct?.unidad_compra && selectedProduct.unidades_por_presentacion
                                ? selectedProduct.unidad_compra
                                : selectedProduct?.unidad_base ?? item.unidad),
                        };
                        setItems(next);
                      }}
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-stone-500">
                      Descripción
                    </label>
                    <Input
                      placeholder="Detalle opcional"
                      value={item.descripcion}
                      onChange={(e) => {
                        const next = [...items];
                        next[idx] = { ...item, descripcion: e.target.value };
                        setItems(next);
                      }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-500">Cantidad</label>
                    <Input
                      type="text"
                      inputMode="decimal"
                      placeholder="0"
                      value={item.cantidad_pedida}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/[^\d.,]/g, "").replace(",", ".");
                        const next = [...items];
                        next[idx] = { ...item, cantidad_pedida: raw };
                        setItems(next);
                      }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-500">Unidad</label>
                    <select
                      className="w-full rounded-lg border border-stone-200 bg-white px-2 py-2 text-sm"
                      value={item.unidad}
                      onChange={(e) => {
                        const next = [...items];
                        next[idx] = { ...item, unidad: e.target.value };
                        setItems(next);
                      }}
                    >
                      {unidades.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                      {!unidades.includes(item.unidad) && item.unidad && (
                        <option value={item.unidad}>{item.unidad}</option>
                      )}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-500">Lote</label>
                    <Input
                      placeholder="Opcional"
                      value={item.lote}
                      onChange={(e) => {
                        const next = [...items];
                        next[idx] = { ...item, lote: e.target.value };
                        setItems(next);
                      }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-500">Vencimiento</label>
                    <Input
                      type="date"
                      value={item.fecha_vencimiento}
                      onChange={(e) => {
                        const next = [...items];
                        next[idx] = { ...item, fecha_vencimiento: e.target.value };
                        setItems(next);
                      }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-stone-500">
                      Costo unitario
                    </label>
                    <Input
                      type="text"
                      inputMode="decimal"
                      placeholder="0"
                      value={item.costo_unitario}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/[^\d.,]/g, "").replace(",", ".");
                        const next = [...items];
                        next[idx] = { ...item, costo_unitario: raw };
                        setItems(next);
                      }}
                    />
                  </div>
                </div>
              ))}
              <Button
                type="button"
                variant="secondary"
                className="gap-1"
                onClick={() => setItems([...items, emptyItem()])}
              >
                <Plus className="h-4 w-4" /> Ítem
              </Button>
            </div>
            <p className="text-sm font-medium">
              Subtotal: {formatCOP(totalEstimado)} · Total: {formatCOP(totalFinal)}
            </p>
            <div>
              <label htmlFor="rec-notas" className="text-sm font-medium">
                Notas
              </label>
              <Input
                id="rec-notas"
                name="notas"
                className="mt-1"
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                placeholder="Opcional — al final de la orden"
              />
            </div>
            <Button type="submit">Guardar orden</Button>
          </form>
        </Card>
      )}

      {tab === "nuevo-proveedor" && canProveedores && (
        <Card className="w-full space-y-3">
          <CardTitle>{provForm.id ? "Editar proveedor" : "Nuevo proveedor"}</CardTitle>
          <form onSubmit={saveProveedor} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Input
              className="sm:col-span-2 lg:col-span-3"
              placeholder="Nombre / razón social"
              value={provForm.nombre}
              onChange={(e) => setProvForm({ ...provForm, nombre: e.target.value })}
              required
            />
            <Input
              placeholder="NIT"
              value={provForm.nit}
              onChange={(e) => setProvForm({ ...provForm, nit: e.target.value })}
            />
            <Input
              placeholder="Contacto"
              value={provForm.contacto}
              onChange={(e) => setProvForm({ ...provForm, contacto: e.target.value })}
            />
            <Input
              placeholder="Teléfono"
              value={provForm.telefono}
              onChange={(e) => setProvForm({ ...provForm, telefono: e.target.value })}
            />
            <Input
              placeholder="Email"
              value={provForm.email}
              onChange={(e) => setProvForm({ ...provForm, email: e.target.value })}
            />
            <Input
              className="sm:col-span-2"
              placeholder="Dirección"
              value={provForm.direccion}
              onChange={(e) => setProvForm({ ...provForm, direccion: e.target.value })}
            />
            <Input
              placeholder="Ciudad"
              value={provForm.ciudad}
              onChange={(e) => setProvForm({ ...provForm, ciudad: e.target.value })}
            />
            <Input
              placeholder="Días de entrega"
              value={provForm.diasEntrega}
              onChange={(e) => setProvForm({ ...provForm, diasEntrega: e.target.value })}
            />
            <Input
              className="sm:col-span-2 lg:col-span-3"
              placeholder="Condiciones de pago"
              value={provForm.condiciones}
              onChange={(e) => setProvForm({ ...provForm, condiciones: e.target.value })}
            />
            <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
              <Button type="submit">{provForm.id ? "Actualizar" : "Guardar"}</Button>
              <Button type="button" variant="ghost" onClick={() => setTab("proveedores")}>
                Cancelar
              </Button>
            </div>
          </form>
        </Card>
      )}

      {tab === "proveedores" && canProveedores && (
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <CardTitle>Listado de proveedores</CardTitle>
            <Button
              size="sm"
              className="gap-1"
              onClick={() => {
                setProvForm(emptyProv());
                setTab("nuevo-proveedor");
              }}
            >
              <Plus className="h-4 w-4" /> Nuevo
            </Button>
          </div>
          <ul className="divide-y ">
            {proveedoresActivos.length === 0 ? (
              <li className="py-4 text-sm text-stone-500">Sin proveedores.</li>
            ) : (
              proveedoresActivos.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <p className="font-medium">{p.nombre}</p>
                    <p className="text-sm text-stone-500">
                      {[p.nit && `NIT ${p.nit}`, p.contacto_nombre, p.telefono, p.ciudad]
                        .filter(Boolean)
                        .join(" · ") || "Sin datos extra"}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      title="Ver"
                      aria-label="Ver"
                      onClick={() => setViewProv(p)}
                    >
                      <Eye className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      title="Editar"
                      aria-label="Editar"
                      onClick={() => {
                        setProvForm({
                          id: p.id,
                          nombre: p.nombre,
                          telefono: p.telefono ?? "",
                          nit: p.nit ?? "",
                          contacto: p.contacto_nombre ?? "",
                          direccion: p.direccion ?? "",
                          ciudad: p.ciudad ?? "",
                          email: p.email ?? "",
                          diasEntrega: p.dias_entrega ?? "",
                          condiciones: p.condiciones_pago ?? "",
                        });
                        setTab("nuevo-proveedor");
                      }}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      title="Eliminar"
                      aria-label="Eliminar"
                      onClick={() => deleteProveedor(p)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </li>
              ))
            )}
          </ul>
        </Card>
      )}

      {viewProv && (
        <Card className="space-y-2">
          <div className="flex items-center justify-between">
            <CardTitle>{viewProv.nombre}</CardTitle>
            <Button variant="ghost" size="sm" onClick={() => setViewProv(null)}>
              Cerrar
            </Button>
          </div>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-stone-500">NIT</dt>
              <dd>{viewProv.nit || "—"}</dd>
            </div>
            <div>
              <dt className="text-stone-500">Contacto</dt>
              <dd>{viewProv.contacto_nombre || "—"}</dd>
            </div>
            <div>
              <dt className="text-stone-500">Teléfono</dt>
              <dd>{viewProv.telefono || "—"}</dd>
            </div>
            <div>
              <dt className="text-stone-500">Email</dt>
              <dd>{viewProv.email || "—"}</dd>
            </div>
            <div>
              <dt className="text-stone-500">Dirección</dt>
              <dd>{viewProv.direccion || "—"}</dd>
            </div>
            <div>
              <dt className="text-stone-500">Ciudad</dt>
              <dd>{viewProv.ciudad || "—"}</dd>
            </div>
            <div>
              <dt className="text-stone-500">Entrega</dt>
              <dd>{viewProv.dias_entrega || "—"}</dd>
            </div>
            <div>
              <dt className="text-stone-500">Pago</dt>
              <dd>{viewProv.condiciones_pago || "—"}</dd>
            </div>
          </dl>
        </Card>
      )}

      {selected && (
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <CardTitle>
              {selected.numero} — {selected.proveedores?.nombre ?? "Sin proveedor"}
            </CardTitle>
            <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>
              Cerrar
            </Button>
          </div>
          {(selected.numero_factura || selected.fecha_factura) && (
            <p className="text-sm text-stone-500">
              Factura {selected.numero_factura ?? "—"}
              {selected.fecha_factura ? ` · ${selected.fecha_factura}` : ""}
              {" · "}Descuento {formatCOP(selected.descuento ?? 0)} · Impuestos{" "}
              {formatCOP(selected.impuestos ?? 0)} · Envío {formatCOP(selected.costo_envio ?? 0)}
            </p>
          )}
          <p className="text-sm text-stone-500">Total {formatCOP(selected.total_estimado)}</p>
          <ul className="divide-y ">
            {(selected.recepcion_items ?? []).map((i) => {
              const ingresada = Number(i.cantidad_ingresada ?? 0);
              const pendiente = cantidadPendiente(i);
              return (
                <li key={i.id} className="flex flex-wrap justify-between gap-3 py-2 text-sm">
                  <span className="font-medium">{i.descripcion}</span>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {selected.estado !== "recibida" && selected.estado !== "cancelada" && (
                      <label className="text-xs text-stone-500">
                        Recibir ahora
                        <Input
                          type="text"
                          inputMode="decimal"
                          className="ml-2 inline-flex w-24"
                          value={entregas[i.id] ?? String(pendiente)}
                          onChange={(event) => {
                            const raw = event.target.value.replace(/[^\d.,]/g, "").replace(",", ".");
                            setEntregas((current) => ({ ...current, [i.id]: raw }));
                          }}
                        />
                      </label>
                    )}
                    <span>
                      Pedido {i.cantidad_pedida} {i.unidad} · Ingresado {ingresada} · Pendiente {pendiente} ·
                      Costo {formatCOP(i.costo_unitario)}
                      {i.lote ? ` · Lote ${i.lote}` : ""}
                      {i.fecha_vencimiento ? ` · Vence ${i.fecha_vencimiento}` : ""}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          {selected.estado !== "recibida" && selected.estado !== "cancelada" && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => confirmarRecepcion(selected)} className="gap-1">
                <Check className="h-4 w-4" /> Registrar entrega
              </Button>
              {canCreate && (
                <Button variant="danger" onClick={() => anularRecepcion(selected)} className="gap-1">
                  <Trash2 className="h-4 w-4" /> Anular recepción
                </Button>
              )}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
