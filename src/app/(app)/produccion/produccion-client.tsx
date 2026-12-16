"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { hasPermiso } from "@/lib/permissions";
import { useBakery } from "@/lib/use-bakery-id";
import { ProductSearchSelect } from "@/components/app/product-search-select";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { formatCOP } from "@/lib/format";
import { ArrowLeft, Eye, Pencil, Plus, Save, Trash2 } from "lucide-react";

function formatQty(n: number) {
  const rounded = Math.round((Number(n) || 0) * 1000) / 1000;
  return String(rounded);
}

const RECETAS_PAGE_SIZE = 10;

type ProdRow = {
  id: string;
  nombre: string;
  stock?: number | null;
  unidad_base?: string;
  rendimiento_por_unidad?: number;
  merma_porcentaje?: number;
  receta_count?: number;
  receta_items?: Array<{
    insumo_id: string;
    cantidad_por_unidad: number;
    insumo_nombre: string;
    unidad_base: string;
  }>;
};

type ConsumoHistorial = { nombre: string; unidad: string; cantidad: number };

type Registro = {
  id: string;
  cantidad: number;
  tandas?: number | null;
  cantidad_real?: number | null;
  modo_consumo?: "receta" | "real";
  notas?: string | null;
  created_at: string;
  anulado?: boolean;
  costo_total?: number | null;
  anulado_at?: string | null;
  nota_anulacion?: string | null;
  productos?: { nombre?: string; unidad_base?: string | null } | null;
  consumos?: ConsumoHistorial[];
};

type PreviewConsumo = {
  insumo_id: string;
  nombre: string;
  unidad: string;
  necesario: number;
  disponible: number;
  desde_stock: number;
  elaborado: number;
  faltante: number;
  motivo?: string | null;
  ajustado?: boolean;
};

type PreviewLinea = {
  producto_id: string;
  producto_nombre: string;
  unidad: string;
  tandas: number;
  entra: number;
  consumos: PreviewConsumo[];
};

type Insumo = {
  id: string;
  nombre: string;
  stock?: number | null;
  unidad_base?: string;
  producible?: boolean;
};

type RecetaLine = { insumo_id: string; cantidad_por_unidad: string };

type LineaTanda = {
  key: string;
  producto_id: string;
  cantidad: string;
  cantidad_real: string;
  consumo_real: Record<string, string>;
};

type Tab = "registrar" | "historial" | "receta";
type RecetaModo = "listado" | "ver" | "editar";

function lineaVacia(): LineaTanda {
  return { key: crypto.randomUUID(), producto_id: "", cantidad: "", cantidad_real: "", consumo_real: {} };
}

export function ProduccionClient() {
  const { permisos, rol } = useBakery();
  const canCreate = hasPermiso("produccion_crear", permisos, rol);
  const canRecipes = hasPermiso("produccion_recetas", permisos, rol);

  const [tab, setTab] = useState<Tab>(canCreate ? "registrar" : "historial");
  const [productos, setProductos] = useState<ProdRow[]>([]);
  const [registros, setRegistros] = useState<Registro[]>([]);
  const [productoId, setProductoId] = useState("");
  const [lineasTanda, setLineasTanda] = useState<LineaTanda[]>([lineaVacia()]);
  const [notas, setNotas] = useState("");
  const [insumos, setInsumos] = useState<Insumo[]>([]);
  const [lineas, setLineas] = useState<RecetaLine[]>([]);
  const [recetaExiste, setRecetaExiste] = useState(false);
  const [recetaModo, setRecetaModo] = useState<RecetaModo>("listado");
  const [recetaPage, setRecetaPage] = useState(1);
  const [cargandoReceta, setCargandoReceta] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [costosProduccion, setCostosProduccion] = useState<Record<string, number>>({});
  const [preview, setPreview] = useState<{
    loading: boolean;
    lineas: PreviewLinea[];
    error: string;
  }>({ loading: false, lineas: [], error: "" });

  const load = useCallback(async () => {
    const res = await fetch("/api/produccion");
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error ?? "No se pudo cargar producción");
      return;
    }
    setProductos(body.productos ?? []);
    setRegistros(body.registros ?? []);
    const registrosCargados = (body.registros ?? []) as Registro[];
    const resultados = await Promise.all(
      registrosCargados.slice(0, 20).map(async (registro) => {
        const response = await fetch(`/api/produccion/${registro.id}/costo`);
        const data = await response.json().catch(() => ({}));
        return [registro.id, Number(data.data?.costo_total ?? 0)] as const;
      }),
    );
    setCostosProduccion(Object.fromEntries(resultados));
    setProductoId((prev) => prev || body.productos?.[0]?.id || "");
  }, []);

  const loadReceta = useCallback(async (id: string) => {
    if (!id) {
      setLineas([]);
      setInsumos([]);
      setRecetaExiste(false);
      return;
    }
    setCargandoReceta(true);
    const res = await fetch(`/api/produccion/recetas?producto_id=${encodeURIComponent(id)}`);
    const body = await res.json().catch(() => ({}));
    setCargandoReceta(false);
    if (!res.ok) {
      setError(body.error ?? "No se pudo cargar la receta");
      return;
    }
    setInsumos(body.insumos ?? []);
    const items = (body.items ?? []) as { insumo_id: string; cantidad_por_unidad: number }[];
    setRecetaExiste(items.length > 0);
    setLineas(
      items.length
        ? items.map((i) => ({
            insumo_id: i.insumo_id,
            cantidad_por_unidad: String(i.cantidad_por_unidad),
          }))
        : [{ insumo_id: "", cantidad_por_unidad: "" }],
    );
  }, []);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timeoutId);
  }, [load]);

  const recetasTotalPages = Math.max(1, Math.ceil(productos.length / RECETAS_PAGE_SIZE));
  const recetasCurrentPage = Math.min(recetaPage, recetasTotalPages);
  const recetasPageItems = productos.slice(
    (recetasCurrentPage - 1) * RECETAS_PAGE_SIZE,
    recetasCurrentPage * RECETAS_PAGE_SIZE,
  );

  useEffect(() => {
    setRecetaPage(1);
  }, [productos.length]);

  function actualizarNumeroTandas(idx: number, cantidad: string) {
    const next = [...lineasTanda];
    const line = next[idx]!;
    const producto = productos.find((item) => item.id === line.producto_id);
    const tandas = Number(cantidad) || 0;
    const cantidadTeorica = Number(producto?.rendimiento_por_unidad ?? 0) * tandas;
    next[idx] = {
      ...line,
      cantidad,
      cantidad_real: cantidadTeorica > 0 ? String(cantidadTeorica) : line.cantidad_real,
    };
    setLineasTanda(next);
  }

  const opcionesProducto = useMemo(
    () =>
      productos.map((p) => ({
        id: p.id,
        label: p.nombre,
        hint: [
          p.stock != null ? `stock ${p.stock} ${p.unidad_base ?? "unidades"}` : "",
          p.rendimiento_por_unidad
            ? `${p.rendimiento_por_unidad} ${p.unidad_base ?? "unidades"} por tanda`
            : "",
          p.receta_count ? `${p.receta_count} insumo${p.receta_count === 1 ? "" : "s"}` : "sin receta",
        ]
          .filter(Boolean)
          .join(" · "),
      })),
    [productos],
  );

  const opcionesInsumo = useMemo(
    () =>
      insumos.map((i) => ({
        id: i.id,
        label: i.nombre,
        hint:
          i.stock != null
            ? `stock ${i.stock} · unidad base ${i.unidad_base ?? "SIN DEFINIR"}`
            : i.unidad_base
              ? `${i.producible ? "Producto elaborado" : "Materia prima"} · unidad base ${i.unidad_base}`
              : `${i.producible ? "Producto elaborado" : "Materia prima"} · unidad base SIN DEFINIR`,
      })),
    [insumos],
  );

  const vistaKey = JSON.stringify(
    lineasTanda.map((line) => ({
      producto_id: line.producto_id,
      cantidad: line.cantidad,
      cantidad_real: line.cantidad_real,
      consumo_real: line.consumo_real,
    })),
  );

  useEffect(() => {
    const items = lineasTanda
      .filter((line) => line.producto_id && Number(line.cantidad) > 0)
      .map((line) => ({
        producto_id: line.producto_id,
        cantidad: Number(line.cantidad),
        cantidad_real: line.cantidad_real ? Number(line.cantidad_real) : undefined,
        consumos_reales: Object.entries(line.consumo_real)
          .filter(([, cantidad]) => Number(cantidad) > 0)
          .map(([insumo_id, cantidad]) => ({ insumo_id, cantidad: Number(cantidad) })),
      }));
    if (items.length === 0) {
      setPreview({ loading: false, lineas: [], error: "" });
      return;
    }
    let cancelled = false;
    const timeoutId = window.setTimeout(() => {
      setPreview((current) => ({ ...current, loading: true, error: "" }));
      void fetch("/api/produccion/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      })
        .then(async (res) => {
          const body = await res.json().catch(() => ({}));
          if (cancelled) return;
          if (!res.ok) {
            setPreview({ loading: false, lineas: [], error: body.error ?? "No se pudo calcular" });
            return;
          }
          setPreview({ loading: false, lineas: body.lineas ?? [], error: "" });
        })
        .catch(() => {
          if (!cancelled) setPreview({ loading: false, lineas: [], error: "No se pudo calcular" });
        });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [vistaKey, lineasTanda]);

  async function registrar(e: React.FormEvent) {
    e.preventDefault();
    if (!canCreate) return;
    setError("");
    setMsg("");
    const items = lineasTanda
      .filter((l) => l.producto_id && Number(l.cantidad) > 0)
      .map((l) => ({
        producto_id: l.producto_id,
        cantidad: Number(l.cantidad),
        cantidad_real: l.cantidad_real ? Number(l.cantidad_real) : undefined,
        consumos_reales: Object.entries(l.consumo_real)
          .filter(([, cantidad]) => Number(cantidad) > 0)
          .map(([insumo_id, cantidad]) => ({ insumo_id, cantidad: Number(cantidad) })),
      }));
    if (items.length === 0) {
      setError("Agrega al menos un producto con cantidad.");
      return;
    }
    if (new Set(items.map((i) => i.producto_id)).size !== items.length) {
      setError("No repitas el mismo producto. Suma la cantidad en una sola línea.");
      return;
    }
    const falta = preview.lineas.some((linea) =>
      (linea.consumos ?? []).some((consumo) => Number(consumo.faltante) > 0),
    );
    if (falta) {
      setError("No alcanza la materia prima. Revisa la cuenta de abajo antes de registrar.");
      return;
    }
    setLoading(true);
    const res = await fetch("/api/produccion", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items,
        notas: notas.trim() || null,
      }),
    });
    const body = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      setError(body.error ?? "No se pudo registrar");
      return;
    }
    setLineasTanda([lineaVacia()]);
    setNotas("");
    setMsg(
      items.length === 1
        ? "Producción registrada. Entró el producto al stock y se descontó la receta."
        : `Se registraron ${items.length} productos. Entró el stock y se descontó cada receta.`,
    );
    await load();
    setTab("historial");
  }

  async function anularProduccion(registro: Registro) {
    if (!canCreate || registro.anulado) return;
    if (!window.confirm("¿Anular esta producción y revertir el stock consumido?")) return;
    const nota = null;
    setError("");
    setMsg("");
    const res = await fetch(`/api/produccion/${registro.id}/anular`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nota }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error ?? "No se pudo anular la producción");
      return;
    }
    setMsg("Producción anulada y stock revertido");
    await load();
  }

  async function guardarReceta(e: React.FormEvent) {
    e.preventDefault();
    if (!canRecipes || !productoId) return;
    setError("");
    setMsg("");
    const items = lineas
      .filter((l) => l.insumo_id && Number(l.cantidad_por_unidad) > 0)
      .map((l) => ({
        insumo_id: l.insumo_id,
        cantidad_por_unidad: Number(l.cantidad_por_unidad),
      }));
    if (items.length === 0) {
      setError("Agrega al menos un insumo válido a la receta.");
      return;
    }
    const sinUnidad = lineas.find((linea) => {
      const insumo = insumos.find((item) => item.id === linea.insumo_id);
      return linea.insumo_id && !insumo?.unidad_base?.trim();
    });
    if (sinUnidad) {
      const insumo = insumos.find((item) => item.id === sinUnidad.insumo_id);
      setError(`Define la unidad base de "${insumo?.nombre ?? "el insumo"}" en Materia prima antes de guardar la receta.`);
      return;
    }
    if (new Set(items.map((item) => item.insumo_id)).size !== items.length) {
      setError("No repitas el mismo insumo. Usa una sola línea y ajusta su cantidad.");
      return;
    }
    setLoading(true);
    const res = await fetch("/api/produccion/recetas", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ producto_id: productoId, items }),
    });
    const body = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      setError(body.error ?? "No se pudo guardar la receta");
      return;
    }
    setMsg("Receta guardada. Al producir se descontarán estos insumos.");
    setRecetaModo("listado");
    await load();
  }

  async function abrirReceta(id: string, modo: RecetaModo) {
    setProductoId(id);
    setRecetaModo(modo);
    setError("");
    setMsg("");
    await loadReceta(id);
  }

  async function eliminarReceta(id = productoId) {
    if (!canRecipes || !id) return;
    const producto = productos.find((item) => item.id === id);
    if (!producto?.receta_count) return;
    if (!confirm("¿Eliminar la receta completa? La producción futura no descontará estos insumos.")) {
      return;
    }
    setLoading(true);
    const res = await fetch(`/api/produccion/recetas?producto_id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    const body = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      setError(body.error ?? "No se pudo eliminar la receta");
      return;
    }
    setError("");
    setMsg("Receta eliminada");
    setRecetaModo("listado");
    await load();
  }

  const tabs: { id: Tab; label: string; show: boolean }[] = [
    { id: "historial", label: "Historial", show: true },
    { id: "registrar", label: "Registrar", show: canCreate },
    { id: "receta", label: "Receta", show: true },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Producción</h1>
        <p className="text-sm text-stone-500">
          El producto se crea en Productos, con la casilla “Se produce en el local”. Aquí registras
          una o varias tandas a la vez: el stock sube junto y, si hay receta, baja la materia prima.
        </p>
      </div>

      <div className="tabs-scroll">
        {tabs
          .filter((t) => t.show)
          .map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setError("");
                setTab(t.id);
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

      {error && <p className="text-sm text-red-600">{error}</p>}
      {msg && <p className="text-sm text-emerald-700">{msg}</p>}

      {tab === "registrar" && canCreate && (
        <Card className="space-y-3">
          <CardTitle>Registrar tanda</CardTitle>
          <p className="text-sm text-stone-500">
            Busca cada producto y anota cuánto salió. Pan y galletas pueden ir en la misma tanda:
            el stock de todos sube al registrar.
          </p>
          {productos.length === 0 ? (
            <p className="text-sm text-stone-500">
              Ningún producto está marcado para producirse aquí. En Productos, edita el pan o las
              galletas y activa “Se produce en el local”. Las gaseosas y demás compras no entran:
              su stock sube en Recepciones.
            </p>
          ) : (
            <form onSubmit={registrar} className="space-y-3">
              {lineasTanda.map((line, idx) => (
                <div key={line.key} className="space-y-2">
                  <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_9rem_minmax(0,13rem)_auto]">
                    <div className="min-w-0">
                      {idx === 0 && <label className="mb-1 block text-sm font-medium">Producto</label>}
                      <ProductSearchSelect
                        options={opcionesProducto}
                        value={line.producto_id}
                        allowEmpty={false}
                        placeholder="Buscar pan, galletas…"
                        onChange={(id) => {
                          const producto = productos.find((item) => item.id === id);
                          const tandas = Number(line.cantidad) || 1;
                          const teórica = Number(producto?.rendimiento_por_unidad ?? 0) * tandas;
                          const next = [...lineasTanda];
                          next[idx] = {
                            ...line,
                            producto_id: id,
                            cantidad_real: teórica > 0 ? String(teórica) : "",
                            consumo_real: {},
                          };
                          setLineasTanda(next);
                        }}
                      />
                    </div>
                    <div>
                      {idx === 0 && <label className="mb-1 block text-sm font-medium">Tandas</label>}
                      <div className="flex min-w-0">
                        <Input
                          type="number"
                          min="0.001"
                          step="0.001"
                          placeholder="2"
                          className="min-w-0 rounded-r-none"
                          value={line.cantidad}
                          onChange={(e) => actualizarNumeroTandas(idx, e.target.value)}
                        />
                        <span className="flex shrink-0 items-center rounded-r-lg border border-l-0 border-stone-300 bg-stone-50 px-3 text-xs font-medium text-stone-600">
                          tandas
                        </span>
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-sm font-medium text-stone-500">
                        Cantidad real
                        {(() => {
                          const producto = productos.find((item) => item.id === line.producto_id);
                          const teórica = Number(producto?.rendimiento_por_unidad ?? 0) * (Number(line.cantidad) || 0);
                          const real = Number(line.cantidad_real) || 0;
                          if (!producto || teórica <= 0 || real <= 0) return null;
                          const diferencia = real - teórica;
                          const merma = teórica > 0 ? (diferencia / teórica) * 100 : 0;
                          return ` · teórico ${teórica} · diferencia ${diferencia >= 0 ? "+" : ""}${diferencia} · variación ${merma.toFixed(2)}%`;
                        })()}
                      </label>
                      <div className="flex min-w-0">
                        <Input
                          type="number"
                          min="0.001"
                          step="0.001"
                          placeholder="Ej. 185"
                          className="min-w-0 rounded-r-none"
                          value={line.cantidad_real}
                          onChange={(e) => {
                            const next = [...lineasTanda];
                            next[idx] = { ...line, cantidad_real: e.target.value };
                            setLineasTanda(next);
                          }}
                        />
                        <span className="flex max-w-24 shrink-0 items-center truncate rounded-r-lg border border-l-0 border-stone-300 bg-stone-50 px-3 text-xs font-medium text-stone-600">
                          {productos.find((item) => item.id === line.producto_id)?.unidad_base ?? "unidades"}
                        </span>
                      </div>
                    </div>
                    <div className={idx === 0 ? "xl:pt-6" : ""}>
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={lineasTanda.length === 1}
                        onClick={() => setLineasTanda(lineasTanda.filter((l) => l.key !== line.key))}
                      >
                        Quitar
                      </Button>
                    </div>
                  </div>
                  {line.producto_id && (
                    <Card className="space-y-2 border-stone-200">
                      <p className="text-xs font-medium text-stone-600">Ajuste de esta producción</p>
                      <p className="text-xs text-stone-500">
                        Vacío usa la receta, con la merma. Un número reemplaza solo ese insumo, en el total de las tandas.
                      </p>
                      {(() => {
                        const producto = productos.find((item) => item.id === line.producto_id);
                        const receta = producto?.receta_items ?? [];
                        if (receta.length === 0) {
                          return <p className="text-xs text-stone-500">No hay receta configurada.</p>;
                        }
                        return receta.map((item) => {
                          const tandas = Number(line.cantidad) || 0;
                          const merma = Number(producto?.merma_porcentaje ?? 0);
                          const teorico = Number(item.cantidad_por_unidad) * tandas * (1 + merma / 100);
                          return (
                          <div key={item.insumo_id} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_12rem]">
                            <p className="min-w-0 text-sm">
                              <span className="font-medium">{item.insumo_nombre}</span>
                              <span className="mt-0.5 block text-xs text-stone-500">
                                Receta: {formatQty(teorico)} {item.unidad_base} en total
                              </span>
                            </p>
                            <div className="flex min-w-0">
                              <Input
                                type="number"
                                min="0"
                                step="0.001"
                                placeholder="Opcional"
                                className="min-w-0 rounded-r-none"
                                aria-label={`Consumo real de ${item.insumo_nombre}`}
                                value={line.consumo_real[item.insumo_id] ?? ""}
                                onChange={(event) => {
                                  const next = [...lineasTanda];
                                  next[idx] = {
                                    ...line,
                                    consumo_real: {
                                      ...line.consumo_real,
                                      [item.insumo_id]: event.target.value,
                                    },
                                  };
                                  setLineasTanda(next);
                                }}
                              />
                              <span className="flex max-w-24 shrink-0 items-center truncate rounded-r-lg border border-l-0 border-stone-300 bg-stone-50 px-3 text-xs font-medium text-stone-600">
                                {item.unidad_base || "sin unidad"}
                              </span>
                            </div>
                          </div>
                          );
                        });
                      })()}
                    </Card>
                  )}
                </div>
              ))}
              <div>
                <label className="mb-1 block text-sm font-medium">Notas</label>
                <Input
                  placeholder="Turno mañana, horno 2…"
                  value={notas}
                  onChange={(e) => setNotas(e.target.value)}
                />
              </div>
              {(preview.loading || preview.lineas.length > 0 || preview.error) && (
                <Card className="space-y-3 border-amber-200 bg-amber-50/40">
                  <CardTitle>Qué va a pasar</CardTitle>
                  {preview.loading ? (
                    <p className="text-sm text-stone-500">Calculando…</p>
                  ) : preview.error ? (
                    <p className="text-sm text-red-700">{preview.error}</p>
                  ) : (
                    preview.lineas.map((linea) => (
                      <div key={linea.producto_id} className="space-y-1 text-sm">
                        <p className="font-medium text-stone-900">
                          {formatQty(linea.tandas)} {Number(linea.tandas) === 1 ? "tanda" : "tandas"} de {linea.producto_nombre}: entran {formatQty(linea.entra)} {linea.unidad}
                        </p>
                        {(linea.consumos ?? []).length === 0 ? (
                          <p className="text-stone-500">Sin receta: no se descuenta materia prima.</p>
                        ) : (
                          <ul className="space-y-1">
                            {linea.consumos.map((item, index) => (
                              <li key={`${item.insumo_id}-${index}`} className={item.faltante > 0 ? "text-red-700" : "text-stone-700"}>
                                Salen {formatQty(item.necesario)} {item.unidad} de {item.nombre}
                                {item.motivo ? ` (${item.motivo.toLowerCase()})` : ""}
                                {item.ajustado ? " · número manual" : ""}
                                {item.elaborado > 0
                                  ? ` · usa ${formatQty(item.desde_stock)} del stock y elabora ${formatQty(item.elaborado)}`
                                  : ""}
                                {item.faltante > 0 ? ` · faltan ${formatQty(item.faltante)}` : ` · hay ${formatQty(item.disponible)}`}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))
                  )}
                </Card>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setLineasTanda([...lineasTanda, lineaVacia()])}
                >
                  Agregar producto
                </Button>
                <Button
                  type="submit"
                  disabled={
                    loading ||
                    preview.lineas.some((linea) =>
                      (linea.consumos ?? []).some((consumo) => Number(consumo.faltante) > 0),
                    )
                  }
                >
                  {loading ? "Registrando…" : "Registrar y subir stock"}
                </Button>
              </div>
            </form>
          )}
        </Card>
      )}

      {tab === "historial" && (
        <Card>
          <CardTitle>Tandas recientes</CardTitle>
          {registros.length === 0 ? (
            <p className="mt-3 text-sm text-stone-500">Aún no hay producción registrada.</p>
          ) : (
            <ul className="mt-3 divide-y text-sm">
              {registros.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <p className="font-medium">{r.productos?.nombre ?? "Producto"}</p>
                    <p className="text-xs text-stone-500">
                      {new Date(r.created_at).toLocaleString("es-CO", {
                        timeZone: "America/Bogota",
                      })}
                      {r.tandas != null ? ` · ${formatQty(Number(r.tandas))} ${Number(r.tandas) === 1 ? "tanda" : "tandas"}` : ""}
                      {r.notas ? ` · ${r.notas}` : ""}
                      {(r.costo_total != null || costosProduccion[r.id] != null)
                        ? ` · Costo insumos ${formatCOP(Number(r.costo_total ?? costosProduccion[r.id]))}`
                        : ""}
                    </p>
                    {(r.consumos ?? []).length > 0 && (
                      <p className="mt-1 text-xs text-stone-600">
                        Salió {r.consumos!.map((c) => `${formatQty(c.cantidad)} ${c.unidad} de ${c.nombre}`).join(" · ")}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge color={r.anulado ? "danger" : "success"}>
                      {r.anulado
                        ? "Anulada"
                        : `+${formatQty(Number(r.cantidad_real ?? r.cantidad))} ${r.productos?.unidad_base ?? ""}`.trim()}
                    </Badge>
                    {!r.anulado && canCreate && (
                      <Button
                        size="sm"
                        variant="danger"
                        type="button"
                        onClick={() => void anularProduccion(r)}
                      >
                        Anular
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {tab === "receta" && recetaModo === "listado" && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Recetas</CardTitle>
              <p className="mt-1 text-sm text-stone-500">
                Consulta y administra el consumo de materia prima de cada producto.
              </p>
            </div>
            <Badge color="info">{productos.filter((p) => p.receta_count).length} configuradas</Badge>
          </div>
          {productos.length === 0 ? (
            <p className="py-4 text-sm text-stone-500">Primero marca productos como producibles.</p>
          ) : (
            <ul className="divide-y">
              {recetasPageItems.map((producto) => {
                const items = producto.receta_items ?? [];
                return (
                  <li key={producto.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium">{producto.nombre}</p>
                        <Badge color={items.length > 0 ? "success" : "warning"}>
                          {items.length > 0 ? `${items.length} insumos` : "Sin receta"}
                        </Badge>
                      </div>
                      {items.length > 0 && (
                        <p className="mt-1 text-xs text-stone-500">
                          1 tanda
                          {producto.rendimiento_por_unidad
                            ? ` (${formatQty(Number(producto.rendimiento_por_unidad))} ${producto.unidad_base ?? "unidad"})`
                            : ""}
                          {": "}
                          {items
                            .slice(0, 3)
                            .map((item) => `${formatQty(Number(item.cantidad_por_unidad))} ${item.unidad_base} de ${item.insumo_nombre}`)
                            .join(" · ")}
                          {items.length > 3 ? ` · +${items.length - 3} más` : ""}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      {items.length > 0 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          title="Ver receta"
                          aria-label={`Ver receta de ${producto.nombre}`}
                          onClick={() => void abrirReceta(producto.id, "ver")}
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                      )}
                      {canRecipes && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          title={items.length > 0 ? "Editar receta" : "Crear receta"}
                          aria-label={items.length > 0 ? `Editar receta de ${producto.nombre}` : `Crear receta de ${producto.nombre}`}
                          onClick={() => void abrirReceta(producto.id, "editar")}
                        >
                          {items.length > 0 ? <Pencil className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                        </Button>
                      )}
                      {canRecipes && items.length > 0 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="danger"
                          title="Eliminar receta"
                          aria-label={`Eliminar receta de ${producto.nombre}`}
                          onClick={() => void eliminarReceta(producto.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {recetasTotalPages > 1 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <p className="text-xs text-stone-500">
                Página {recetasCurrentPage} de {recetasTotalPages} · {productos.length} productos
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={recetasCurrentPage <= 1}
                  onClick={() => setRecetaPage((current) => Math.max(1, current - 1))}
                >
                  Anterior
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={recetasCurrentPage >= recetasTotalPages}
                  onClick={() => setRecetaPage((current) => Math.min(recetasTotalPages, current + 1))}
                >
                  Siguiente
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {tab === "receta" && recetaModo !== "listado" && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                title="Volver a recetas"
                aria-label="Volver a recetas"
                onClick={() => {
                  setRecetaModo("listado");
                  setError("");
                  setMsg("");
                }}
              >
                <ArrowLeft className="h-4 w-4" />
              </Button>
              <CardTitle>{productos.find((p) => p.id === productoId)?.nombre ?? "Receta"}</CardTitle>
            </div>
            <Badge color={recetaExiste ? "success" : "warning"}>
              {recetaModo === "ver" ? "Consulta" : recetaExiste ? "Editar receta" : "Nueva receta"}
            </Badge>
          </div>

          {cargandoReceta ? (
            <p className="py-4 text-sm text-stone-500">Cargando receta…</p>
          ) : recetaModo === "ver" ? (
            <ul className="divide-y">
              {lineas.map((line) => {
                const insumo = insumos.find((item) => item.id === line.insumo_id);
                return (
                  <li key={line.insumo_id} className="flex items-center justify-between gap-3 py-3 text-sm">
                    <span className="font-medium">{insumo?.nombre ?? "Insumo"}</span>
                    <span className="text-stone-600">
                      {line.cantidad_por_unidad} {insumo?.unidad_base ?? "unidad"} por 1 tanda
                      {(() => {
                        const producto = productos.find((item) => item.id === productoId);
                        if (!producto?.rendimiento_por_unidad) return "";
                        return ` · esa tanda entra ${formatQty(Number(producto.rendimiento_por_unidad))} ${producto.unidad_base ?? "unidad"}`;
                      })()}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <form onSubmit={guardarReceta} className="space-y-3">
              {lineas.map((line, idx) => (
                <div key={`${idx}-${line.insumo_id}`} className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_15rem_auto]">
                  <ProductSearchSelect
                    options={opcionesInsumo}
                    value={line.insumo_id}
                    allowEmpty
                    emptyLabel="Elegir insumo"
                    placeholder="Buscar insumo…"
                    onChange={(id) => {
                      const next = [...lineas];
                      next[idx] = { ...line, insumo_id: id };
                      setLineas(next);
                    }}
                  />
                  <div>
                    <label className="block text-xs text-stone-500" htmlFor={`receta-cantidad-${idx}`}>
                      Cantidad por tanda
                    </label>
                    <div className="flex min-w-0">
                      <Input
                        id={`receta-cantidad-${idx}`}
                        type="number"
                        min="0.001"
                        step="0.001"
                        placeholder="0.001"
                        className="min-w-0 rounded-r-none"
                        value={line.cantidad_por_unidad}
                        onChange={(event) => {
                          const next = [...lineas];
                          next[idx] = { ...line, cantidad_por_unidad: event.target.value };
                          setLineas(next);
                        }}
                      />
                      <span className="flex max-w-24 shrink-0 items-center truncate rounded-r-lg border border-l-0 border-stone-300 bg-stone-50 px-3 text-xs font-semibold text-stone-600">
                        {insumos.find((item) => item.id === line.insumo_id)?.unidad_base || "sin unidad"}
                      </span>
                    </div>
                    {line.insumo_id && !insumos.find((item) => item.id === line.insumo_id)?.unidad_base?.trim() && (
                      <p className="mt-1 text-xs font-medium text-red-600">
                        Falta definir unidad base en Materia prima
                      </p>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    title="Quitar insumo"
                    aria-label="Quitar insumo de la receta"
                    onClick={() => setLineas(lineas.filter((_, index) => index !== idx))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="gap-2"
                  onClick={() => setLineas([...lineas, { insumo_id: "", cantidad_por_unidad: "" }])}
                >
                  <Plus className="h-4 w-4" />
                  Agregar insumo
                </Button>
                <Button type="submit" disabled={loading} className="gap-2">
                  <Save className="h-4 w-4" />
                  {loading ? "Guardando…" : "Guardar receta"}
                </Button>
                {recetaExiste && (
                  <Button
                    type="button"
                    variant="danger"
                    className="gap-2"
                    disabled={loading}
                    onClick={() => void eliminarReceta()}
                  >
                    <Trash2 className="h-4 w-4" />
                    Eliminar receta
                  </Button>
                )}
              </div>
            </form>
          )}
        </Card>
      )}
    </div>
  );
}
