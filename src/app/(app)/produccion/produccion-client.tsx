"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { hasPermiso } from "@/lib/permissions";
import { useBakery } from "@/lib/use-bakery-id";
import { ProductSearchSelect } from "@/components/app/product-search-select";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Plus, Save, Trash2 } from "lucide-react";

type ProdRow = {
  id: string;
  nombre: string;
  stock?: number | null;
  receta_count?: number;
};

type Registro = {
  id: string;
  cantidad: number;
  notas?: string | null;
  created_at: string;
  anulado?: boolean;
  anulado_at?: string | null;
  nota_anulacion?: string | null;
  productos?: { nombre?: string } | null;
};

type Insumo = { id: string; nombre: string; stock?: number | null; unidad_base?: string };

type RecetaLine = { insumo_id: string; cantidad_por_unidad: string };

type LineaTanda = { key: string; producto_id: string; cantidad: string };

type Tab = "registrar" | "historial" | "receta";

function lineaVacia(): LineaTanda {
  return { key: crypto.randomUUID(), producto_id: "", cantidad: "" };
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
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/produccion");
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error ?? "No se pudo cargar producción");
      return;
    }
    setProductos(body.productos ?? []);
    setRegistros(body.registros ?? []);
    setProductoId((prev) => prev || body.productos?.[0]?.id || "");
  }, []);

  const loadReceta = useCallback(async (id: string) => {
    if (!id) {
      setLineas([]);
      setInsumos([]);
      return;
    }
    const res = await fetch(`/api/produccion/recetas?producto_id=${encodeURIComponent(id)}`);
    const body = await res.json().catch(() => ({}));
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

  useEffect(() => {
    if (tab !== "receta" || !productoId) return;
    const timeoutId = window.setTimeout(() => {
      void loadReceta(productoId);
    }, 0);
    return () => window.clearTimeout(timeoutId);
  }, [tab, productoId, loadReceta]);

  const opcionesProducto = useMemo(
    () =>
      productos.map((p) => ({
        id: p.id,
        label: p.nombre,
        hint: [
          p.stock != null ? `stock ${p.stock}` : "",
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
            ? `stock ${i.stock} ${i.unidad_base ?? "unidad"}`
            : i.unidad_base
              ? `unidad base ${i.unidad_base}`
              : undefined,
      })),
    [insumos],
  );

  async function registrar(e: React.FormEvent) {
    e.preventDefault();
    if (!canCreate) return;
    setError("");
    setMsg("");
    const items = lineasTanda
      .filter((l) => l.producto_id && Number(l.cantidad) > 0)
      .map((l) => ({ producto_id: l.producto_id, cantidad: Number(l.cantidad) }));
    if (items.length === 0) {
      setError("Agrega al menos un producto con cantidad.");
      return;
    }
    if (new Set(items.map((i) => i.producto_id)).size !== items.length) {
      setError("No repitas el mismo producto. Suma la cantidad en una sola línea.");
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
        ? "Producción registrada. El stock del producto ya subió."
        : `Se registraron ${items.length} productos. El stock ya subió.`,
    );
    await load();
    setTab("historial");
  }

  async function anularProduccion(registro: Registro) {
    if (!canCreate || registro.anulado) return;
    const respuesta = window.prompt("Motivo de la anulación (opcional):");
    if (respuesta === null) return;
    const nota = respuesta.trim() || null;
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
    await Promise.all([load(), loadReceta(productoId)]);
  }

  async function eliminarReceta() {
    if (!canRecipes || !productoId || !recetaExiste) return;
    if (!confirm("¿Eliminar la receta completa? La producción futura no descontará estos insumos.")) {
      return;
    }
    setLoading(true);
    const res = await fetch(`/api/produccion/recetas?producto_id=${encodeURIComponent(productoId)}`, {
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
    await Promise.all([load(), loadReceta(productoId)]);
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

      <div className="flex gap-2 border-b border-stone-200 pb-px">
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
                <div key={line.key} className="grid gap-2 sm:grid-cols-[1fr_8rem_auto]">
                  <div>
                    {idx === 0 && (
                      <label className="mb-1 block text-sm font-medium">Producto</label>
                    )}
                    <ProductSearchSelect
                      options={opcionesProducto}
                      value={line.producto_id}
                      allowEmpty={false}
                      placeholder="Buscar pan, galletas…"
                      onChange={(id) => {
                        const next = [...lineasTanda];
                        next[idx] = { ...line, producto_id: id };
                        setLineasTanda(next);
                      }}
                    />
                  </div>
                  <div>
                    {idx === 0 && (
                      <label className="mb-1 block text-sm font-medium">Cantidad</label>
                    )}
                    <Input
                      type="number"
                      min="0.001"
                      step="0.001"
                      placeholder="Cantidad"
                      value={line.cantidad}
                      onChange={(e) => {
                        const next = [...lineasTanda];
                        next[idx] = { ...line, cantidad: e.target.value };
                        setLineasTanda(next);
                      }}
                    />
                  </div>
                  <div className={idx === 0 ? "sm:pt-6" : ""}>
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
              ))}
              <div>
                <label className="mb-1 block text-sm font-medium">Notas</label>
                <Input
                  placeholder="Turno mañana, horno 2…"
                  value={notas}
                  onChange={(e) => setNotas(e.target.value)}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setLineasTanda([...lineasTanda, lineaVacia()])}
                >
                  Agregar producto
                </Button>
                <Button type="submit" disabled={loading}>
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
                      {r.notas ? ` · ${r.notas}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge color={r.anulado ? "danger" : "success"}>
                      {r.anulado ? "Anulada" : `+${r.cantidad}`}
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

      {tab === "receta" && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Receta por unidad</CardTitle>
            <Badge color={recetaExiste ? "success" : "warning"}>
              {recetaExiste ? "Receta configurada" : "Sin receta"}
            </Badge>
          </div>
          <p className="text-sm text-stone-500">
            Registra cuánto consume cada insumo en su unidad base por unidad producida. Sin receta,
            la producción solo incrementa el producto terminado.
          </p>
          {productos.length === 0 ? (
            <p className="text-sm text-stone-500">Primero marca productos como producibles.</p>
          ) : (
            <form onSubmit={guardarReceta} className="space-y-3">
              <ProductSearchSelect
                options={opcionesProducto}
                value={productoId}
                allowEmpty={false}
                placeholder="Buscar producto de la receta…"
                onChange={(id) => {
                  setProductoId(id);
                  setRecetaExiste(false);
                  setError("");
                  setMsg("");
                }}
              />
              {lineas.map((line, idx) => (
                <div key={idx} className="grid gap-2 sm:grid-cols-[1fr_8rem_auto]">
                  <ProductSearchSelect
                    options={opcionesInsumo}
                    value={line.insumo_id}
                    allowEmpty
                    emptyLabel="Elegir insumo"
                    placeholder="Buscar insumo…"
                    onChange={(id) => {
                      if (!canRecipes) return;
                      const next = [...lineas];
                      next[idx] = { ...line, insumo_id: id };
                      setLineas(next);
                    }}
                  />
                  <Input
                    type="number"
                    min="0.001"
                    step="0.001"
                    placeholder="Por unidad"
                    value={line.cantidad_por_unidad}
                    disabled={!canRecipes}
                    onChange={(e) => {
                      const next = [...lineas];
                      next[idx] = { ...line, cantidad_por_unidad: e.target.value };
                      setLineas(next);
                    }}
                  />
                  {canRecipes && (
                    <Button
                      type="button"
                      variant="ghost"
                      title="Quitar insumo"
                      aria-label="Quitar insumo de la receta"
                      onClick={() => setLineas(lineas.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              ))}
              {canRecipes && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() =>
                      setLineas([...lineas, { insumo_id: "", cantidad_por_unidad: "" }])
                    }
                    className="gap-2"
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
              )}
              {!canRecipes && (
                <p className="text-xs text-stone-500">Puedes consultar la receta, no editarla.</p>
              )}
            </form>
          )}
        </Card>
      )}
    </div>
  );
}
