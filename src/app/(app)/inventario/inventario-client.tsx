"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useBakery, useBakeryId } from "@/lib/use-bakery-id";
import { hasPermiso } from "@/lib/permissions";
import type { Producto } from "@/types";
import { formatCOP, formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

const LOTES_PAGE_SIZE = 20;
const PRODUCTOS_PAGE_SIZE = 20;

type Lote = {
  id: string;
  insumo_id: string;
  proveedor_id?: string | null;
  codigo_barras_ean13?: string | null;
  codigo_barras_ean14?: string | null;
  lote?: string | null;
  fecha_vencimiento?: string | null;
  cantidad_inicial: number;
  cantidad_disponible: number;
  unidad_compra?: string | null;
  productos?: { nombre?: string } | null;
  proveedores?: { nombre?: string } | null;
};

type Seccion = "productos" | "lotes" | "kardex" | "minimo" | "ajuste";

type Mov = {
  id: string;
  tipo: string;
  cantidad: number;
  stock_despues: number;
  notas?: string | null;
  created_at: string;
  producto_id: string;
  productos?: { nombre?: string } | null;
};

export function InventarioClient({
  initialProductos,
}: {
  initialProductos: Producto[];
}) {
  const { panaderiaId } = useBakeryId();
  const { permisos, rol } = useBakery();
  const canAdjustStock = hasPermiso("inventario_ajustar", permisos, rol);
  const [productos, setProductos] = useState(initialProductos);
  const [q, setQ] = useState("");
  const [soloBajos, setSoloBajos] = useState(false);
  const [productosPage, setProductosPage] = useState(1);
  const [msg, setMsg] = useState("");
  const [seccion, setSeccion] = useState<Seccion>("productos");
  const [ajusteId, setAjusteId] = useState<string | null>(null);
  const [ajusteNombre, setAjusteNombre] = useState("");
  const [ajusteQty, setAjusteQty] = useState("");
  const [ajusteNotas, setAjusteNotas] = useState("");
  const [minId, setMinId] = useState<string | null>(null);
  const [minVal, setMinVal] = useState("");
  const [movs, setMovs] = useState<Mov[]>([]);
  const [kardexProducto, setKardexProducto] = useState("");
  const [kardexNombre, setKardexNombre] = useState("");
  const [minNombre, setMinNombre] = useState("");
  const [lotes, setLotes] = useState<Lote[]>([]);
  const [loteAjusteId, setLoteAjusteId] = useState<string | null>(null);
  const [loteAjusteQty, setLoteAjusteQty] = useState("");
  const [loteAjusteNotas, setLoteAjusteNotas] = useState("");
  const hoyMs = useMemo(() => new Date().setHours(0, 0, 0, 0), []);
  const [lotesPage, setLotesPage] = useState(1);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return productos.filter((p) => {
      if (!p.control_stock) return false;
      if (soloBajos && Number(p.stock ?? 0) > Number(p.stock_minimo ?? 0)) return false;
      if (!term) return true;
      return (
        p.nombre.toLowerCase().includes(term) ||
        (p.codigo_barras ?? "").includes(term)
      );
    });
  }, [productos, q, soloBajos]);

  const productosTotalPages = Math.max(1, Math.ceil(filtered.length / PRODUCTOS_PAGE_SIZE));
  const productosCurrentPage = Math.min(productosPage, productosTotalPages);
  const productosPageItems = filtered.slice(
    (productosCurrentPage - 1) * PRODUCTOS_PAGE_SIZE,
    productosCurrentPage * PRODUCTOS_PAGE_SIZE,
  );

  const lotesTotalPages = Math.max(1, Math.ceil(lotes.length / LOTES_PAGE_SIZE));
  const lotesCurrentPage = Math.min(lotesPage, lotesTotalPages);
  const lotesPageItems = lotes.slice(
    (lotesCurrentPage - 1) * LOTES_PAGE_SIZE,
    lotesCurrentPage * LOTES_PAGE_SIZE,
  );

  useEffect(() => {
    setLotesPage(1);
  }, [lotes.length]);

  const hoy = new Date(hoyMs).toISOString().slice(0, 10);
  const vencidos = lotes.filter((lote) => lote.fecha_vencimiento && lote.fecha_vencimiento < hoy).length;
  const proximos = lotes.filter((lote) => {
    if (!lote.fecha_vencimiento || lote.fecha_vencimiento < hoy) return false;
    const dias = Math.ceil((new Date(`${lote.fecha_vencimiento}T00:00:00`).getTime() - hoyMs) / 86400000);
    return dias <= 30;
  }).length;

  const bajos = useMemo(
    () =>
      productos.filter(
        (p) =>
          p.control_stock && Number(p.stock ?? 0) <= Number(p.stock_minimo ?? 0),
      ),
    [productos],
  );

  async function reload() {
    if (!panaderiaId) return;
    const supabase = createClient();
    const { data } = await supabase
      .from("productos")
      .select("*, categorias(nombre)")
      .eq("panaderia_id", panaderiaId)
      .eq("control_stock", true)
      .order("nombre");
    setProductos((data as Producto[]) ?? []);
  }

  const loadLotes = useCallback(async () => {
    if (!panaderiaId) return;
    const supabase = createClient();
    const lotesQuery = () =>
      supabase
        .from("insumo_lotes")
        .select("*, productos(nombre), proveedores(nombre)")
        .eq("panaderia_id", panaderiaId)
        .gt("cantidad_disponible", 0)
        .order("fecha_vencimiento", { ascending: true, nullsFirst: false });
    let { data, error } = await lotesQuery();
    if (error && /proveedores/i.test(error.message)) {
      const retry = await supabase
        .from("insumo_lotes")
        .select("*, productos(nombre)")
        .eq("panaderia_id", panaderiaId)
        .gt("cantidad_disponible", 0)
        .order("fecha_vencimiento", { ascending: true, nullsFirst: false });
      data = retry.data;
      error = retry.error;
    }
    if (error) {
      setMsg(`No se pudieron cargar los lotes: ${error.message}`);
      return;
    }
    setLotes((data as Lote[]) ?? []);
  }, [panaderiaId]);

  const loadKardex = useCallback(async (productoId?: string) => {
    if (!panaderiaId) return;
    const supabase = createClient();
    let query = supabase
      .from("stock_movimientos")
      .select("id, tipo, cantidad, stock_despues, notas, created_at, producto_id, productos(nombre)")
      .eq("panaderia_id", panaderiaId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (productoId) query = query.eq("producto_id", productoId);
    const { data } = await query;
    setMovs((data as Mov[]) ?? []);
  }, [panaderiaId]);

  useEffect(() => {
    void loadKardex();
    void loadLotes();
  }, [panaderiaId, loadKardex, loadLotes]);

  async function aplicarAjuste() {
    if (!canAdjustStock || !ajusteId) return;
    const qty = Number(ajusteQty);
    if (!Number.isFinite(qty) || qty === 0) {
      setMsg("Indica una cantidad distinta de 0 (+ entrada / − salida)");
      return;
    }
    const supabase = createClient();
    const { error } = await supabase.rpc("ajustar_stock", {
      p_producto: ajusteId,
      p_cantidad: qty,
      p_tipo: qty > 0 ? "entrada" : "ajuste",
      p_notas: ajusteNotas.trim() || "Ajuste inventario",
    });
    if (error) {
      setMsg(error.message);
      return;
    }
    setAjusteId(null);
    setAjusteQty("");
    setAjusteNotas("");
    setMsg("Stock actualizado");
    setSeccion("productos");
    await reload();
    await loadKardex(kardexProducto || undefined);
  }

  async function ajustarLote() {
    if (!canAdjustStock || !loteAjusteId) return;
    const qty = Number(loteAjusteQty);
    if (!Number.isFinite(qty) || qty === 0) {
      setMsg("Indica una cantidad distinta de 0 para el lote");
      return;
    }
    const lote = lotes.find((item) => item.id === loteAjusteId);
    if (!lote) return;
    const supabase = createClient();
    const { error } = await supabase.rpc("ajustar_stock", {
      p_producto: lote.insumo_id,
      p_cantidad: qty,
      p_tipo: qty > 0 ? "entrada" : "ajuste",
      p_referencia: lote.id,
      p_notas: loteAjusteNotas.trim() || "Ajuste por lote",
      p_lote_id: lote.id,
    });
    if (error) {
      setMsg(error.message);
      return;
    }
    setLoteAjusteId(null);
    setLoteAjusteQty("");
    setLoteAjusteNotas("");
    setMsg("Lote actualizado");
    setSeccion("lotes");
    await reload();
    await loadLotes();
  }

  async function guardarMinimo() {
    if (!minId) return;
    const supabase = createClient();
    const { error } = await supabase
      .from("productos")
      .update({ stock_minimo: Number(minVal) || 0 })
      .eq("id", minId);
    if (error) {
      setMsg(
        /stock_minimo/i.test(error.message)
          ? "Aplica la migración (npm run db:push) para stock mínimo"
          : error.message,
      );
      return;
    }
    setMinId(null);
    setMsg("Stock mínimo guardado");
    setSeccion("productos");
    await reload();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Inventario</h1>
        <p className="text-sm text-stone-500">
          Stock controlado, alertas de mínimo y kardex de movimientos
        </p>
      </div>

      {msg && <p className="text-sm text-orange-700">{msg}</p>}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Card>
          <p className="text-sm text-stone-500">Con control de stock</p>
          <p className="text-2xl font-bold">{productos.length}</p>
        </Card>
        <Card>
          <p className="text-sm text-stone-500">En o bajo mínimo</p>
          <p className="text-2xl font-bold text-amber-700">{bajos.length}</p>
        </Card>
        <Card>
          <p className="text-sm text-stone-500">Lotes vencidos</p>
          <p className="text-2xl font-bold text-red-700">{vencidos}</p>
        </Card>
        <Card>
          <p className="text-sm text-stone-500">Vencen en 30 días</p>
          <p className="text-2xl font-bold text-amber-700">{proximos}</p>
        </Card>
        <Card>
          <p className="text-sm text-stone-500">Movimientos recientes</p>
          <p className="text-2xl font-bold">{movs.length}</p>
        </Card>
      </div>

      <div className="tabs-scroll">
        {(
          [
            { id: "productos", label: "Productos" },
            { id: "lotes", label: "Lotes" },
            { id: "kardex", label: "Kardex" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setMsg("");
              if (tab.id === "kardex") {
                setKardexProducto("");
                setKardexNombre("");
                void loadKardex();
              }
              setSeccion(tab.id);
            }}
            className={
              seccion === tab.id
                ? "border-b-2 border-orange-600 px-3 py-2 text-sm font-semibold text-orange-900"
                : "px-3 py-2 text-sm font-medium text-stone-500 hover:text-stone-800"
            }
          >
            {tab.label}
          </button>
        ))}
      </div>

      {seccion === "lotes" && (
      <Card id="lotes" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Lotes disponibles</CardTitle>
          <Badge color="info">FEFO por vencimiento</Badge>
        </div>
        {lotes.length === 0 ? (
          <p className="text-sm text-stone-500">
            No hay lotes disponibles. Las recepciones con lote aparecerán aquí.
          </p>
        ) : (
          <ul className="divide-y">
            {lotesPageItems.map((lote) => {
              const vencido = lote.fecha_vencimiento
                ? lote.fecha_vencimiento < new Date().toISOString().slice(0, 10)
                : false;
              const dias = lote.fecha_vencimiento
                ? Math.ceil((new Date(`${lote.fecha_vencimiento}T00:00:00`).getTime() - hoyMs) / 86400000)
                : null;
              const color = vencido ? "danger" : dias !== null && dias <= 7 ? "warning" : dias !== null && dias <= 30 ? "info" : "success";
              return (
                <li key={lote.id} className="py-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-medium">{lote.productos?.nombre ?? "Insumo"}</p>
                      <p className="text-xs text-stone-500">
                        Lote {lote.lote || "sin lote"}
                        {lote.proveedores?.nombre ? ` · ${lote.proveedores.nombre}` : ""}
                        {lote.codigo_barras_ean13 ? ` · EAN13 ${lote.codigo_barras_ean13}` : ""}
                        {lote.codigo_barras_ean14 ? ` · EAN14 ${lote.codigo_barras_ean14}` : ""}
                      </p>
                      <p className="text-xs text-stone-500">
                        Vence {lote.fecha_vencimiento || "sin fecha"}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge color={color}>
                        {lote.cantidad_disponible} disponibles
                        {vencido ? " · vencido" : dias !== null && dias <= 7 ? ` · vence en ${dias} días` : dias !== null && dias <= 30 ? ` · vence en ${dias} días` : ""}
                      </Badge>
                      {canAdjustStock && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setMsg("");
                            setAjusteId(null);
                            setLoteAjusteId(lote.id);
                            setLoteAjusteQty("");
                            setLoteAjusteNotas("");
                            setSeccion("ajuste");
                          }}
                        >
                          Ajustar
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {lotesTotalPages > 1 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <p className="text-xs text-stone-500">
              Página {lotesCurrentPage} de {lotesTotalPages} · {lotes.length} lotes
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={lotesCurrentPage <= 1}
                onClick={() => setLotesPage((current) => Math.max(1, current - 1))}
              >
                Anterior
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={lotesCurrentPage >= lotesTotalPages}
                onClick={() => setLotesPage((current) => Math.min(lotesTotalPages, current + 1))}
              >
                Siguiente
              </Button>
            </div>
          </div>
        )}
      </Card>
      )}

      {seccion === "productos" && (
      <Card className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[12rem] flex-1">
            <label className="text-xs font-medium">Buscar</label>
            <Input
              className="mt-1"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setProductosPage(1);
              }}
              placeholder="Nombre o código…"
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={soloBajos}
              onChange={(e) => {
                setSoloBajos(e.target.checked);
                setProductosPage(1);
              }}
            />
            Solo bajos
          </label>
        </div>

        <ul className="divide-y">
          {productosPageItems.map((p) => {
            const stock = Number(p.stock ?? 0);
            const min = Number(p.stock_minimo ?? 0);
            const bajo = stock <= min;
            return (
              <li
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
              >
                <div>
                  <p className="font-medium">{p.nombre}</p>
                  <p className="text-xs text-stone-500">
                    {p.tipo === "materia_prima" ? "Insumo" : "Venta"}
                    {p.codigo_barras ? ` · ${p.codigo_barras}` : ""}
                    {p.precio ? ` · ${formatCOP(p.precio)}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge color={bajo ? "warning" : "success"}>
                    Stock {stock}
                    {min > 0 ? ` / mín ${min}` : ""}
                  </Badge>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setMsg("");
                      setKardexProducto(p.id);
                      setKardexNombre(p.nombre);
                      void loadKardex(p.id);
                      setSeccion("kardex");
                    }}
                  >
                    Kardex
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setMsg("");
                      setMinId(p.id);
                      setMinNombre(p.nombre);
                      setMinVal(String(p.stock_minimo ?? 0));
                      setSeccion("minimo");
                    }}
                  >
                    Mínimo
                  </Button>
                  {canAdjustStock && (
                    <Button
                      size="sm"
                      onClick={() => {
                        setMsg("");
                        setLoteAjusteId(null);
                        setAjusteId(p.id);
                        setAjusteNombre(p.nombre);
                        setAjusteQty("");
                        setAjusteNotas("");
                        setSeccion("ajuste");
                      }}
                    >
                      Ajustar
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
          {filtered.length === 0 && (
            <li className="py-4 text-stone-500">
              No hay productos con control de stock
              {soloBajos ? " bajo el mínimo" : ""}. Actívalo en Productos o Insumos.
            </li>
          )}
        </ul>
        {productosTotalPages > 1 && (
          <nav aria-label="Paginación del inventario" className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <p className="text-xs text-stone-500">
              Página {productosCurrentPage} de {productosTotalPages} · {filtered.length} productos
            </p>
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="secondary" disabled={productosCurrentPage <= 1} onClick={() => setProductosPage(productosCurrentPage - 1)}>
                Anterior
              </Button>
              <Button type="button" size="sm" variant="secondary" disabled={productosCurrentPage >= productosTotalPages} onClick={() => setProductosPage(productosCurrentPage + 1)}>
                Siguiente
              </Button>
            </div>
          </nav>
        )}
      </Card>
      )}

      {seccion === "ajuste" && canAdjustStock && ajusteId && (
        <Card className="space-y-3">
          <CardTitle>Ajuste de {ajusteNombre}</CardTitle>
          <p className="text-sm text-stone-500">
            Stock actual: {Number(productos.find((p) => p.id === ajusteId)?.stock ?? 0)}.
            Positivo suma y negativo resta.
          </p>
          <Input
            type="text"
            inputMode="decimal"
            placeholder="Cantidad (+/−)"
            value={ajusteQty}
            onChange={(e) => setAjusteQty(e.target.value.replace(",", "."))}
          />
          <Input
            placeholder="Motivo (opcional)"
            value={ajusteNotas}
            onChange={(e) => setAjusteNotas(e.target.value)}
          />
          <div className="flex gap-2">
            <Button onClick={() => void aplicarAjuste()}>Aplicar</Button>
            <Button
              variant="ghost"
              onClick={() => {
                setAjusteId(null);
                setSeccion("productos");
              }}
            >
              Volver a productos
            </Button>
          </div>
        </Card>
      )}

      {seccion === "ajuste" && canAdjustStock && loteAjusteId && (
        <Card className="space-y-3">
          <CardTitle>
            Ajuste del lote {lotes.find((lote) => lote.id === loteAjusteId)?.lote || "sin lote"}
          </CardTitle>
          <p className="text-sm text-stone-500">
            {lotes.find((lote) => lote.id === loteAjusteId)?.productos?.nombre ?? "Insumo"}
            {" · "}
            disponibles {lotes.find((lote) => lote.id === loteAjusteId)?.cantidad_disponible ?? 0}.
            Positivo suma y negativo resta.
          </p>
          <Input
            type="number"
            step="0.001"
            placeholder="+/− cantidad"
            value={loteAjusteQty}
            onChange={(e) => setLoteAjusteQty(e.target.value)}
          />
          <Input
            placeholder="Motivo"
            value={loteAjusteNotas}
            onChange={(e) => setLoteAjusteNotas(e.target.value)}
          />
          <div className="flex gap-2">
            <Button onClick={() => void ajustarLote()}>Aplicar</Button>
            <Button
              variant="ghost"
              onClick={() => {
                setLoteAjusteId(null);
                setSeccion("lotes");
              }}
            >
              Volver a lotes
            </Button>
          </div>
        </Card>
      )}

      {seccion === "minimo" && minId && (
        <Card id="minimo" className="space-y-3">
          <CardTitle>Stock mínimo de {minNombre}</CardTitle>
          <p className="text-sm text-stone-500">
            Cuando el stock quede en este número o por debajo, el producto aparece en la alerta.
            Guardar el mínimo no cambia el stock.
          </p>
          <Input
            type="text"
            inputMode="decimal"
            value={minVal}
            onChange={(e) => setMinVal(e.target.value.replace(",", "."))}
          />
          <div className="flex gap-2">
            <Button onClick={() => void guardarMinimo()}>Guardar</Button>
            <Button
              variant="ghost"
              onClick={() => {
                setMinId(null);
                setSeccion("productos");
              }}
            >
              Volver a productos
            </Button>
          </div>
        </Card>
      )}

      {seccion === "kardex" && (
      <Card id="kardex">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{kardexNombre ? `Kardex de ${kardexNombre}` : "Kardex reciente"}</CardTitle>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setKardexProducto("");
              setKardexNombre("");
              void loadKardex();
            }}
          >
            Ver todos
          </Button>
        </div>
        <ul className="mt-3 max-h-96 divide-y overflow-y-auto text-sm">
          {movs.map((m) => (
            <li key={m.id} className="py-2">
              <div className="flex justify-between gap-2">
                <span className="font-medium">
                  {m.productos?.nombre ?? "Producto"}
                </span>
                <span className={Number(m.cantidad) < 0 ? "text-red-600" : "text-emerald-700"}>
                  {Number(m.cantidad) > 0 ? "+" : ""}
                  {m.cantidad} · queda {m.stock_despues}
                </span>
              </div>
              <p className="text-xs text-stone-400">
                {m.tipo} · {formatDateTime(m.created_at)}
                {m.notas ? ` · ${m.notas}` : ""}
              </p>
            </li>
          ))}
          {movs.length === 0 && (
            <li className="py-3 text-stone-500">Sin movimientos aún</li>
          )}
        </ul>
      </Card>
      )}
    </div>
  );
}
