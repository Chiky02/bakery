"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Categoria, Producto } from "@/types";
import { normalizeUnidad, resolveUnidades } from "@/lib/unidades-medida";
import { useBakery, useBakeryId } from "@/lib/use-bakery-id";
import { hasPermiso } from "@/lib/permissions";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { CatalogImporter } from "@/components/app/catalog-importer";
import { BarcodeScannerDialog } from "@/components/app/barcode-scanner-dialog";
import { ArrowLeft, Camera, Pencil, Settings2, Trash2, Plus } from "lucide-react";
import { formatCOP } from "@/lib/format";
import Link from "next/link";

const PAGE_SIZE = 20;

export default function InsumosPage() {
  const { panaderiaId } = useBakeryId();
  const { permisos, rol, panaderia, plataformaAdmin } = useBakery();
  const canList = hasPermiso("insumos", permisos, rol);
  const canCreate = hasPermiso("insumos_crear", permisos, rol);
  const canCategorias = hasPermiso("productos_categorias", permisos, rol);
  const canAdjustStock = hasPermiso("inventario_ajustar", permisos, rol);
  const canInventario = hasPermiso("inventario", permisos, rol);
  const canManageUnidades = rol === "dueno" || rol === "admin" || plataformaAdmin;
  const [items, setItems] = useState<Producto[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [nombre, setNombre] = useState("");
  const [barras, setBarras] = useState("");
  const [ean14, setEan14] = useState("");
  const [precioUnitario, setPrecioUnitario] = useState("");
  const [precioPresentacion, setPrecioPresentacion] = useState("");
  const [unidadBase, setUnidadBase] = useState("");
  const [unidadCompra, setUnidadCompra] = useState("");
  const [factorPresentacionBase, setFactorPresentacionBase] = useState("");
  const [loteControlado, setLoteControlado] = useState(false);
  const [stock, setStock] = useState("");
  const [unidades, setUnidades] = useState(() => resolveUnidades(panaderia.unidades_medida));
  const [mostrarUnidades, setMostrarUnidades] = useState(false);
  const [nuevaUnidad, setNuevaUnidad] = useState("");
  const [categoriaId, setCategoriaId] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [tab, setTab] = useState<"listado" | "crear">(canList ? "listado" : "crear");
  const [page, setPage] = useState(1);
  const [escaneo, setEscaneo] = useState<13 | 14 | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [categoriaFiltro, setCategoriaFiltro] = useState("");

  const load = useCallback(async () => {
    if (!panaderiaId) return;
    const supabase = createClient();
    const [{ data: cats }, { data: prods }] = await Promise.all([
      supabase.from("categorias").select("*").eq("panaderia_id", panaderiaId).order("nombre"),
      supabase
        .from("productos")
        .select("*, categorias(*)")
        .eq("panaderia_id", panaderiaId)
        .eq("tipo", "materia_prima")
        .order("nombre"),
    ]);
    setCategorias((cats as Categoria[]) ?? []);
    setItems((prods as Producto[]) ?? []);
  }, [panaderiaId]);

  const termino = busqueda.trim().toLowerCase();
  const filtrados = items.filter(
    (i) =>
      (!categoriaFiltro || i.categoria_id === categoriaFiltro) &&
      (!termino ||
        [i.nombre, i.codigo_barras, i.codigo_barras_ean14, i.categorias?.nombre].some((v) =>
          v?.toLowerCase().includes(termino),
        )),
  );
  const totalPages = Math.max(1, Math.ceil(filtrados.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filtrados.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [busqueda, categoriaFiltro, items.length]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timeoutId);
  }, [load]);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (!canCreate || !panaderiaId || !nombre.trim() || !categoriaId || !unidadBase || !unidadCompra) return;
    const supabase = createClient();
    const mismaUnidad = normalizeUnidad(unidadBase) === normalizeUnidad(unidadCompra);
    const equivalencia = mismaUnidad ? 1 : Number(factorPresentacionBase) || 1;

    if (editId) {
      const payload = {
        nombre: nombre.trim(),
        categoria_id: categoriaId,
        codigo_barras: barras.trim() || null,
        codigo_barras_ean14: ean14.trim() || null,
        precio_unitario: precioUnitario === "" ? null : Number(precioUnitario),
        precio_presentacion: precioPresentacion === "" ? null : Number(precioPresentacion),
        unidad_base: normalizeUnidad(unidadBase),
        unidad_compra: normalizeUnidad(unidadCompra),
        unidades_por_presentacion: equivalencia,
        factor_presentacion_base: equivalencia,
        lote_controlado: loteControlado,
        updated_at: new Date().toISOString(),
      };
      const { error } = await supabase
        .from("productos")
        .update(payload)
        .eq("id", editId);
      if (error) {
        setMsg(error.message);
        return;
      }
      setMsg("Insumo actualizado");
    } else {
      const payload = {
        panaderia_id: panaderiaId,
        nombre: nombre.trim(),
        categoria_id: categoriaId,
        precio: 0,
        disponible: true,
        tipo: "materia_prima" as const,
        codigo_barras: barras.trim() || null,
        codigo_barras_ean14: ean14.trim() || null,
        precio_unitario: precioUnitario === "" ? null : Number(precioUnitario),
        precio_presentacion: precioPresentacion === "" ? null : Number(precioPresentacion),
        unidad_base: normalizeUnidad(unidadBase),
        unidad_compra: normalizeUnidad(unidadCompra),
        unidades_por_presentacion: equivalencia,
        factor_presentacion_base: equivalencia,
        lote_controlado: loteControlado,
        orden: 0,
        control_stock: true,
        stock: canAdjustStock ? Number(stock) || 0 : 0,
      };
      let { error } = await supabase.from("productos").insert(payload);
      if (
        error &&
        /column|schema cache|Could not find/i.test(error.message) &&
        (error.message.includes("control_stock") || error.message.includes("stock"))
      ) {
        const without = {
          panaderia_id: payload.panaderia_id,
          nombre: payload.nombre,
          categoria_id: payload.categoria_id,
          precio: payload.precio,
          disponible: payload.disponible,
          tipo: payload.tipo,
          codigo_barras: payload.codigo_barras,
          orden: payload.orden,
        };
        ({ error } = await supabase.from("productos").insert(without));
      }
      if (error) {
        setMsg(error.message);
        return;
      }
      setMsg("Insumo creado con control de stock");
    }

    setNombre("");
    setBarras("");
    setEan14("");
    setPrecioUnitario("");
    setPrecioPresentacion("");
    setUnidadBase("");
    setUnidadCompra("");
    setFactorPresentacionBase("");
    setLoteControlado(false);
    setStock("");
    setEditId(null);
    await load();
    if (canList) setTab("listado");
  }

  function editar(item: Producto) {
    if (!canCreate) return;
    setEditId(item.id);
    setNombre(item.nombre);
    setBarras(item.codigo_barras ?? "");
    setEan14(item.codigo_barras_ean14 ?? "");
    setPrecioUnitario(item.precio_unitario == null ? "" : String(item.precio_unitario));
    setPrecioPresentacion(item.precio_presentacion == null ? "" : String(item.precio_presentacion));
    const base = normalizeUnidad(item.unidad_base ?? "");
    const compra = normalizeUnidad(item.unidad_compra ?? "");
    setUnidadBase(base);
    setUnidadCompra(compra);
    if (base || compra) setUnidades(resolveUnidades([...unidades, base, compra]));
    setFactorPresentacionBase(String(item.factor_presentacion_base ?? item.unidades_por_presentacion ?? 1));
    setLoteControlado(!!item.lote_controlado);
    setCategoriaId(item.categoria_id);
    setStock(String(item.stock ?? 0));
    setMsg("");
    setTab("crear");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function nuevoInsumo() {
    setEditId(null);
    setNombre("");
    setBarras("");
    setEan14("");
    setPrecioUnitario("");
    setPrecioPresentacion("");
    setUnidadBase("");
    setUnidadCompra("");
    setFactorPresentacionBase("");
    setLoteControlado(false);
    setStock("");
    setCategoriaId("");
    setMsg("");
    setTab("crear");
  }

  async function guardarUnidades(next: string[]) {
    if (!panaderiaId || !canManageUnidades) return false;
    const normalized = resolveUnidades(next);
    const supabase = createClient();
    const { error } = await supabase
      .from("panaderias")
      .update({ unidades_medida: normalized, updated_at: new Date().toISOString() })
      .eq("id", panaderiaId);
    if (error) {
      setMsg(error.message);
      return false;
    }
    setUnidades(normalized);
    return true;
  }

  async function crearUnidad() {
    const unidad = normalizeUnidad(nuevaUnidad);
    if (!unidad) {
      setMsg("Escribe el nombre de la unidad");
      return;
    }
    if (unidades.includes(unidad)) {
      setMsg(`La unidad "${unidad}" ya existe`);
      return;
    }
    if (await guardarUnidades([...unidades, unidad])) {
      setNuevaUnidad("");
      setMsg(`Unidad ${unidad} creada`);
    }
  }

  async function borrarUnidad(unidad: string) {
    const enUso = items.some(
      (item) =>
        normalizeUnidad(item.unidad_base ?? "") === unidad ||
        normalizeUnidad(item.unidad_compra ?? "") === unidad,
    );
    if (enUso) {
      setMsg(`No puedes borrar ${unidad}: hay insumos que la usan`);
      return;
    }
    if (!confirm(`¿Borrar la unidad ${unidad}?`)) return;
    await guardarUnidades(unidades.filter((item) => item !== unidad));
  }

  async function ajustar(id: string, delta: number) {
    if (!canAdjustStock) return;
    const supabase = createClient();
    const { error } = await supabase.rpc("ajustar_stock", {
      p_producto: id,
      p_cantidad: delta,
      p_tipo: delta >= 0 ? "entrada" : "ajuste",
    });
    if (error) {
      setMsg(error.message);
      return;
    }
    load();
  }

  async function borrar(id: string) {
    if (!canCreate) return;
    if (!confirm("¿Borrar este insumo?")) return;
    const supabase = createClient();
    await supabase.from("productos").delete().eq("id", id);
    load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Materia prima</h1>
          <p className="text-sm text-stone-500">
            Harina, huevos, levadura, masa… No aparece en menú QR ni al mesero. Las recepciones
            suman stock automáticamente.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(canCreate || canCategorias) && (
            <CatalogImporter
              kind="materia_prima"
              canImportCategories={canCategorias}
              onImportedAction={() => void load()}
            />
          )}
          {canManageUnidades && (
            <Button
              type="button"
              variant="secondary"
              className="gap-2"
              onClick={() => setMostrarUnidades((current) => !current)}
            >
              <Settings2 className="h-4 w-4" />
              Unidades
            </Button>
          )}
          {tab === "listado" && canCreate && (
            <Button type="button" className="gap-2" onClick={nuevoInsumo}>
              <Plus className="h-4 w-4" />
              Nuevo insumo
            </Button>
          )}
        </div>
      </div>

      <div className="tabs-scroll">
        {canList && (
          <button
            type="button"
            onClick={() => setTab("listado")}
            className={
              tab === "listado"
                ? "border-b-2 border-orange-600 px-3 py-2 text-sm font-semibold text-orange-900"
                : "px-3 py-2 text-sm font-medium text-stone-500 hover:text-stone-800"
            }
          >
            Listado
          </button>
        )}
        {canCreate && (
          <button
            type="button"
            onClick={nuevoInsumo}
            className={
              tab === "crear"
                ? "border-b-2 border-orange-600 px-3 py-2 text-sm font-semibold text-orange-900"
                : "px-3 py-2 text-sm font-medium text-stone-500 hover:text-stone-800"
            }
          >
            {editId ? "Editar" : "Crear"}
          </button>
        )}
      </div>

      {mostrarUnidades && canManageUnidades && (
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Unidades de materia prima</CardTitle>
            <Button type="button" size="sm" variant="ghost" onClick={() => setMostrarUnidades(false)}>
              Cerrar
            </Button>
          </div>
          <p className="text-xs text-stone-500">
            Las unidades se guardan en una forma única; kilogramo, kilo y kg quedan como kg.
          </p>
          <div className="flex flex-wrap gap-2">
            {unidades.map((unidad) => (
              <div key={unidad} className="flex items-center gap-1 rounded-md border px-2 py-1 text-sm">
                <span>{unidad}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  title={`Borrar ${unidad}`}
                  aria-label={`Borrar unidad ${unidad}`}
                  onClick={() => void borrarUnidad(unidad)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
          <div className="flex gap-2">
            <Input
              placeholder="Nueva unidad, ej. bote o kilo"
              value={nuevaUnidad}
              onChange={(event) => setNuevaUnidad(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void crearUnidad();
                }
              }}
            />
            <Button type="button" className="gap-1" onClick={() => void crearUnidad()}>
              <Plus className="h-4 w-4" /> Agregar
            </Button>
          </div>
        </Card>
      )}

      {escaneo && (
        <BarcodeScannerDialog
          formato={escaneo}
          onCerrar={() => setEscaneo(null)}
          onDetectado={(codigo) => {
            if (escaneo === 13) setBarras(codigo);
            else setEan14(codigo);
            setMsg(`EAN ${escaneo} escaneado correctamente`);
            setEscaneo(null);
          }}
        />
      )}

      {tab === "crear" && canCreate && (
        <Card className="w-full space-y-3">
          <CardTitle>{editId ? "Editar insumo" : "Nuevo insumo"}</CardTitle>
          <form onSubmit={guardar} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Input
              placeholder="Nombre (ej. Harina 50kg)"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              required
            />
            <div className="flex gap-2">
              <Input
                placeholder="Código de barras EAN 13"
                value={barras}
                onChange={(e) => setBarras(e.target.value)}
              />
              <Button type="button" variant="secondary" aria-label="Escanear EAN 13" title="Escanear EAN 13" onClick={() => setEscaneo(13)}>
                <Camera className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex gap-2">
              <Input
                placeholder="Código de barras EAN 14"
                value={ean14}
                onChange={(e) => setEan14(e.target.value)}
              />
              <Button type="button" variant="secondary" aria-label="Escanear EAN 14" title="Escanear EAN 14" onClick={() => setEscaneo(14)}>
                <Camera className="h-4 w-4" />
              </Button>
            </div>
            <Input
              type="number"
              min="0"
              step="0.001"
              placeholder="Precio unitario"
              value={precioUnitario}
              onChange={(e) => setPrecioUnitario(e.target.value)}
            />
            <Input
              type="number"
              min="0"
              step="0.001"
              placeholder="Precio presentación/caja"
              value={precioPresentacion}
              onChange={(e) => setPrecioPresentacion(e.target.value)}
            />
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Unidad de stock y receta</span>
              <select
                className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                value={unidadBase}
                onChange={(e) => setUnidadBase(e.target.value)}
                required
                aria-label="Unidad de stock y receta"
              >
                <option value="">Selecciona la unidad</option>
                {unidades.map((unidad) => (
                  <option key={unidad} value={unidad}>{unidad}</option>
                ))}
              </select>
              <span className="mt-1 block text-xs text-stone-500">
                En esta unidad se guarda el inventario y se descuentan las recetas.
              </span>
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Unidad de compra o recepción</span>
              <select
                className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
                value={unidadCompra}
                onChange={(e) => setUnidadCompra(e.target.value)}
                required
                aria-label="Unidad de compra o recepción"
              >
                <option value="">Selecciona la presentación</option>
                {unidades.map((unidad) => (
                  <option key={unidad} value={unidad}>{unidad}</option>
                ))}
              </select>
              <span className="mt-1 block text-xs text-stone-500">
                Así llega del proveedor: bulto, caja, botella, paquete o la misma unidad.
              </span>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={loteControlado}
                onChange={(e) => setLoteControlado(e.target.checked)}
              />
              Controlar lote y vencimiento
            </label>
            {normalizeUnidad(unidadBase) &&
            normalizeUnidad(unidadCompra) &&
            normalizeUnidad(unidadBase) !== normalizeUnidad(unidadCompra) ? (
              <label className="block text-sm sm:col-span-2 lg:col-span-4">
                <span className="mb-1 block font-medium">
                  1 {unidadCompra} suma cuántos {unidadBase} al inventario
                </span>
                <Input
                  type="number"
                  min="0.001"
                  step="0.001"
                  placeholder={`Ej. 50 ${unidadBase}`}
                  value={factorPresentacionBase}
                  onChange={(e) => setFactorPresentacionBase(e.target.value)}
                  required
                />
                <span className="mt-1 block text-xs text-stone-500">
                  Al recibir 1 {unidadCompra} el stock sube esa cantidad de {unidadBase}. La receta
                  descuenta en {unidadBase}.
                </span>
              </label>
            ) : (
              <p className="text-xs text-stone-500 sm:col-span-2 lg:col-span-4">
                La compra y el inventario usan la misma unidad
                {unidadBase ? `: ${unidadBase}` : ""}. Recibir 1 suma 1 al stock.
              </p>
            )}
            {!editId && canAdjustStock && (
              <Input
                type="number"
                step="0.001"
                placeholder="Stock inicial"
                value={stock}
                onChange={(e) => setStock(e.target.value)}
              />
            )}
            <select
              className="rounded-lg border px-3 py-2 text-sm"
              value={categoriaId}
              required
              onChange={(e) => setCategoriaId(e.target.value)}
              aria-label="Categoría"
            >
              <option value="">Categoría</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </select>
            <Button type="submit">{editId ? "Actualizar" : "Guardar"}</Button>
          </form>
          {msg && <p className="text-sm text-stone-500">{msg}</p>}
          {canList && (
            <Button
              type="button"
              variant="ghost"
              className="gap-2"
              onClick={() => {
                setEditId(null);
                setMsg("");
                setTab("listado");
              }}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Listado
            </Button>
          )}
        </Card>
      )}

      {tab === "listado" && canList && (
        <Card>
          <CardTitle>Inventario de insumos ({filtrados.length} de {items.length})</CardTitle>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <Input
              placeholder="Buscar nombre, EAN13 o EAN14…"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
            />
            <select
              className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
              value={categoriaFiltro}
              onChange={(e) => setCategoriaFiltro(e.target.value)}
              aria-label="Filtrar por categoría"
            >
              <option value="">Todas las categorías</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>{c.nombre}</option>
              ))}
            </select>
          </div>
          {msg && tab === "listado" && <p className="mt-2 text-sm text-stone-500">{msg}</p>}
          {filtrados.length === 0 && (
            <p className="mt-4 text-sm text-stone-500">Ningún insumo coincide con el filtro.</p>
          )}
          <ul className="mt-3 divide-y">
            {pageItems.map((i) => (
              <li
                key={i.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
              >
                <div>
                  <p className="font-medium">{i.nombre}</p>
                  <p className="text-xs text-stone-500">
                    {i.categorias?.nombre}
                    {i.codigo_barras ? ` · EAN13 ${i.codigo_barras}` : ""}
                    {i.codigo_barras_ean14 ? ` · EAN14 ${i.codigo_barras_ean14}` : ""}
                  </p>
                  <p className="text-xs text-stone-500">
                    {(() => {
                      const base = i.unidad_base ?? "unidad";
                      const compra = i.unidad_compra ?? base;
                      const factor = Number(i.factor_presentacion_base ?? i.unidades_por_presentacion ?? 1);
                      if (normalizeUnidad(compra) === normalizeUnidad(base)) {
                        return `Inventario en ${base}`;
                      }
                      return `1 ${compra} = ${factor} ${base}`;
                    })()}
                    {i.precio_unitario != null ? ` · Unitario ${formatCOP(i.precio_unitario)}` : ""}
                    {i.precio_presentacion != null
                      ? ` · Presentación ${formatCOP(i.precio_presentacion)}`
                      : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge color="info">Stock {i.stock ?? 0} {i.unidad_base ?? "unidad"}</Badge>
                  {i.lote_controlado && (
                    canInventario ? (
                      <Link href="/inventario#lotes" className="text-xs font-medium text-orange-700 underline">
                        Lotes y vencimientos
                      </Link>
                    ) : (
                      <Badge color="warning">Control de lote</Badge>
                    )
                  )}
                  {canAdjustStock && (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => ajustar(i.id, 1)}>
                        +1
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => ajustar(i.id, -1)}>
                        −1
                      </Button>
                    </>
                  )}
                  {canCreate && (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        title="Editar"
                        aria-label="Editar"
                        onClick={() => editar(i)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => borrar(i.id)}>
                        Borrar
                      </Button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {totalPages > 1 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <p className="text-xs text-stone-500">
                Página {currentPage} de {totalPages} · {items.length} insumos
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                >
                  Anterior
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={currentPage >= totalPages}
                  onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                >
                  Siguiente
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
