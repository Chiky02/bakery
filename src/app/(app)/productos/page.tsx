"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Categoria, Producto } from "@/types";
import { formatCOP } from "@/lib/format";
import { useBakery, useBakeryId } from "@/lib/use-bakery-id";
import { hasPermiso } from "@/lib/permissions";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { CatalogImporter } from "@/components/app/catalog-importer";
import { EyeOff, Eye, Pencil, Trash2, Cake, Camera, X } from "lucide-react";
import { normalizeUnidad, resolveUnidades } from "@/lib/unidades-medida";

const PAGE_SIZE = 20;

type Tab = "listado" | "crear" | "categorias";
type TriFilter = "" | "si" | "no";

type ProductForm = {
  id?: string;
  nombre: string;
  precio: string;
  categoria_id: string;
  disponible: boolean;
  encargable: boolean;
  control_stock: boolean;
  producible: boolean;
  pasa_cocina: boolean;
  stock: string;
  stock_minimo: string;
  orden: string;
  codigo_barras: string;
  codigo_barras_ean14: string;
  unidad_base: string;
  rendimiento_por_unidad: string;
  merma_porcentaje: string;
};

const emptyProduct = (categoriaId = ""): ProductForm => ({
  nombre: "",
  precio: "",
  categoria_id: categoriaId,
  disponible: true,
  encargable: false,
  control_stock: false,
  producible: false,
  pasa_cocina: false,
  stock: "0",
  stock_minimo: "0",
  orden: "",
  codigo_barras: "",
  codigo_barras_ean14: "",
  unidad_base: "",
  rendimiento_por_unidad: "",
  merma_porcentaje: "",
});

const selectClass =
  "rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm";

function formatQty(n: number) {
  return Number.isInteger(n)
    ? String(n)
    : n.toLocaleString("es-CO", { maximumFractionDigits: 3 });
}

export default function ProductosPage() {
  const { panaderiaId } = useBakeryId();
  const { permisos, rol, panaderia } = useBakery();
  const canList = hasPermiso("productos", permisos, rol);
  const canCreate = hasPermiso("productos_crear", permisos, rol);
  const canCategorias = hasPermiso("productos_categorias", permisos, rol);
  const canAdjustStock = hasPermiso("inventario_ajustar", permisos, rol);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [unidades] = useState(() => resolveUnidades(panaderia.unidades_medida));
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [search, setSearch] = useState("");
  const [categoriaFiltro, setCategoriaFiltro] = useState("");
  const [disponibleFiltro, setDisponibleFiltro] = useState<TriFilter>("");
  const [encargableFiltro, setEncargableFiltro] = useState<TriFilter>("");
  const [stockFiltro, setStockFiltro] = useState<TriFilter>("");
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState<Tab>(canList ? "listado" : canCreate ? "crear" : "categorias");
  const [form, setForm] = useState<ProductForm>(emptyProduct());
  const [catNombre, setCatNombre] = useState("");
  const [catMedida, setCatMedida] = useState("unidad");
  const [editingCat, setEditingCat] = useState<Categoria | null>(null);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerError, setScannerError] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const scannerStreamRef = useRef<MediaStream | null>(null);
  const scannerFrameRef = useRef<number | null>(null);

  async function load() {
    if (!panaderiaId) return;
    const supabase = createClient();
    const [{ data: cats }, { data: prods }] = await Promise.all([
      supabase
        .from("categorias")
        .select("*")
        .eq("panaderia_id", panaderiaId)
        .order("orden"),
      supabase
        .from("productos")
        .select("*, categorias(*)")
        .eq("panaderia_id", panaderiaId)
        .order("orden")
        .order("nombre")
        .order("id"),
    ]);
    setCategorias((cats as Categoria[]) ?? []);
    const all = (prods as Producto[]) ?? [];
    setProductos(all.filter((p) => (p.tipo ?? "venta") !== "materia_prima"));
    if (!form.categoria_id && cats?.[0]) {
      setForm((f) => ({ ...f, categoria_id: cats[0].id }));
    }
  }

  useEffect(() => {
    load();
  }, [panaderiaId]);

  useEffect(() => {
    setPage(1);
  }, [search, categoriaFiltro, disponibleFiltro, encargableFiltro, stockFiltro]);

  useEffect(() => {
    return () => {
      scannerStreamRef.current?.getTracks().forEach((track) => track.stop());
      if (scannerFrameRef.current != null) cancelAnimationFrame(scannerFrameRef.current);
    };
  }, []);

  function clearFeedback() {
    setMsg("");
    setError("");
  }

  function stopScanner() {
    if (scannerFrameRef.current != null) {
      cancelAnimationFrame(scannerFrameRef.current);
      scannerFrameRef.current = null;
    }
    scannerStreamRef.current?.getTracks().forEach((track) => track.stop());
    scannerStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  function closeScanner() {
    stopScanner();
    setScannerOpen(false);
  }

  function aplicarCodigoEscaneado(raw: string) {
    const codigo = raw.replace(/[^0-9]/g, "");
    if (codigo.length === 13) {
      setForm((current) => ({ ...current, codigo_barras: codigo }));
      setMsg("EAN 13 escaneado correctamente");
    } else if (codigo.length === 14) {
      setForm((current) => ({ ...current, codigo_barras_ean14: codigo }));
      setMsg("EAN 14 escaneado correctamente");
    } else {
      setScannerError(`Código detectado con ${codigo.length} dígitos. Solo se aceptan EAN 13 o EAN 14.`);
      return;
    }
    closeScanner();
  }

  async function startScanner() {
    setScannerError("");
    if (!("mediaDevices" in navigator) || !("BarcodeDetector" in window)) {
      setScannerError("Este navegador no permite escaneo directo. Puedes usar la cámara para tomar una foto o escribir el código manualmente.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      scannerStreamRef.current = stream;
      if (!videoRef.current) return;
      videoRef.current.srcObject = stream;
      await videoRef.current.play();

      type BrowserBarcodeDetector = new (options?: { formats?: string[] }) => {
        detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>>;
      };
      const Detector = (window as unknown as { BarcodeDetector: BrowserBarcodeDetector }).BarcodeDetector;
      const detector = new Detector();

      const scan = async () => {
        if (!videoRef.current || !scannerStreamRef.current) return;
        try {
          const codes = await detector.detect(videoRef.current);
          const code = codes.find((item) => {
            const digits = item.rawValue.replace(/[^0-9]/g, "");
            return digits.length === 13 || digits.length === 14;
          });
          if (code) {
            aplicarCodigoEscaneado(code.rawValue);
            return;
          }
        } catch {
          // El siguiente frame vuelve a intentar la detección.
        }
        scannerFrameRef.current = requestAnimationFrame(() => void scan());
      };
      await scan();
    } catch (cause) {
      stopScanner();
      setScannerError(cause instanceof Error
        ? `No se pudo abrir la cámara: ${cause.message}`
        : "No se pudo abrir la cámara.");
    }
  }

  function openScanner() {
    setScannerError("");
    setScannerOpen(true);
  }

  useEffect(() => {
    if (scannerOpen) void startScanner();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scannerOpen]);

  async function scanPhoto(file: File) {
    setScannerError("");
    if (!("BarcodeDetector" in window)) {
      setScannerError("Este navegador no admite lectura de fotos. Escribe el código manualmente.");
      return;
    }
    try {
      type BrowserBarcodeDetector = new (options?: { formats?: string[] }) => {
        detect(source: ImageBitmap): Promise<Array<{ rawValue: string }>>;
      };
      const Detector = (window as unknown as { BarcodeDetector: BrowserBarcodeDetector }).BarcodeDetector;
      const detector = new Detector();
      const bitmap = await createImageBitmap(file);
      const codes = await detector.detect(bitmap);
      bitmap.close();
      const code = codes.find((item) => {
        const digits = item.rawValue.replace(/[^0-9]/g, "");
        return digits.length === 13 || digits.length === 14;
      });
      if (!code) {
        setScannerError("No se encontró un código EAN 13 o EAN 14 en la foto.");
        return;
      }
      aplicarCodigoEscaneado(code.rawValue);
    } catch (cause) {
      setScannerError(cause instanceof Error ? cause.message : "No se pudo leer la foto.");
    }
  }

  function goCrear(reset = true) {
    clearFeedback();
    if (reset) setForm(emptyProduct());
    setTab("crear");
  }

  function goListado() {
    clearFeedback();
    setTab("listado");
  }

  async function saveProduct(e: React.FormEvent) {
    e.preventDefault();
    if (!panaderiaId || !form.nombre.trim() || !form.categoria_id) return;
    if (form.producible && (!form.unidad_base || Number(form.rendimiento_por_unidad) <= 0)) {
      setError("Para productos producidos debes indicar unidad base y rendimiento por tanda.");
      return;
    }
    if (form.codigo_barras && !/^\d{13}$/.test(form.codigo_barras)) {
      setError("El código EAN 13 debe tener exactamente 13 dígitos.");
      return;
    }
    if (form.codigo_barras_ean14 && !/^\d{14}$/.test(form.codigo_barras_ean14)) {
      setError("El código EAN 14 debe tener exactamente 14 dígitos.");
      return;
    }
    setError("");
    const supabase = createClient();
    const payload = {
      panaderia_id: panaderiaId,
      nombre: form.nombre.trim(),
      precio: Math.max(0, Math.round(Number(form.precio) || 0)),
      categoria_id: form.categoria_id,
      disponible: form.disponible,
      encargable: form.encargable,
      control_stock: form.control_stock || form.producible,
      producible: form.producible,
      pasa_cocina: form.pasa_cocina,
      ...(form.id || !canAdjustStock ? {} : { stock: Number(form.stock) || 0 }),
      stock_minimo: Number(form.stock_minimo) || 0,
      orden: Number(form.orden) || 0,
      codigo_barras: form.codigo_barras.trim() || null,
      codigo_barras_ean14: form.codigo_barras_ean14.trim() || null,
      unidad_base: form.producible ? normalizeUnidad(form.unidad_base) : normalizeUnidad(form.unidad_base || "unidad"),
      rendimiento_por_unidad: form.producible
        ? Number(form.rendimiento_por_unidad)
        : 1,
      merma_porcentaje: form.producible
        ? Math.min(100, Math.max(0, Number(form.merma_porcentaje) || 0))
        : 0,
      tipo: "venta" as const,
      updated_at: new Date().toISOString(),
    };

    async function persist(
      op: "update" | "insert",
      data: typeof payload,
    ): Promise<string | null> {
      const res =
        op === "update"
          ? await supabase.from("productos").update(data).eq("id", form.id!)
          : await supabase.from("productos").insert(data);
      if (!res.error) return null;
      if (
        /column|schema cache|Could not find/i.test(res.error.message) &&
        (res.error.message.includes("encargable") ||
          res.error.message.includes("control_stock") ||
          res.error.message.includes("producible") ||
          res.error.message.includes("pasa_cocina") ||
          res.error.message.includes("stock_minimo") ||
          res.error.message.includes("codigo_barras_ean14") ||
          res.error.message.includes("unidad_base") ||
          res.error.message.includes("rendimiento_por_unidad") ||
          res.error.message.includes("merma_porcentaje") ||
          res.error.message.includes("stock"))
      ) {
        const {
          encargable: _e,
          control_stock: _c,
          producible: _p,
          pasa_cocina: _k,
          stock: _s,
          stock_minimo: _m,
          codigo_barras_ean14: _ean14,
          unidad_base: _unidadBase,
          rendimiento_por_unidad: _rendimiento,
          merma_porcentaje: _merma,
          ...without
        } = data;
        const res2 =
          op === "update"
            ? await supabase.from("productos").update(without).eq("id", form.id!)
            : await supabase.from("productos").insert(without);
        return res2.error?.message ?? null;
      }
      return res.error.message;
    }

    if (form.id) {
      const errMsg = await persist("update", payload);
      if (errMsg) {
        setError(errMsg);
        return;
      }
      if (canAdjustStock) {
        const prev = Number(productos.find((p) => p.id === form.id)?.stock ?? 0);
        const next = Number(form.stock) || 0;
        const delta = next - prev;
        if (Math.abs(delta) > 0.0000001) {
          const { error: stockErr } = await supabase.rpc("ajustar_stock", {
            p_producto: form.id,
            p_cantidad: delta,
            p_tipo: "ajuste",
            p_notas: "Ajuste desde productos",
          });
          if (stockErr) {
            setError(stockErr.message);
            await load();
            return;
          }
        }
      }
      setMsg("Producto actualizado");
    } else {
      const errMsg = await persist("insert", payload);
      if (errMsg) {
        setError(errMsg);
        return;
      }
      setMsg("Producto creado");
    }
    setForm(emptyProduct());
    await load();
    setTab("listado");
  }

  function editProduct(p: Producto) {
    clearFeedback();
    setForm({
      id: p.id,
      nombre: p.nombre,
      precio: String(p.precio),
      categoria_id: p.categoria_id,
      disponible: p.disponible,
      encargable: !!p.encargable,
      control_stock: !!p.control_stock || !!p.producible,
      producible: !!p.producible,
      pasa_cocina: p.pasa_cocina !== false,
      stock: String(p.stock ?? 0),
      stock_minimo: String(p.stock_minimo ?? 0),
      orden: String(p.orden),
      codigo_barras: p.codigo_barras ?? "",
      codigo_barras_ean14: p.codigo_barras_ean14 ?? "",
      unidad_base: p.unidad_base ? normalizeUnidad(p.unidad_base) : "",
      rendimiento_por_unidad: p.rendimiento_por_unidad == null ? "" : String(p.rendimiento_por_unidad),
      merma_porcentaje: p.merma_porcentaje == null ? "" : String(p.merma_porcentaje),
    });
    setTab("crear");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function deleteProduct(id: string) {
    if (!confirm("¿Eliminar este producto?")) return;
    const supabase = createClient();
    const { error: err } = await supabase.from("productos").delete().eq("id", id);
    if (err) {
      setError(err.message);
      return;
    }
    setMsg("Producto eliminado");
    await load();
  }

  async function toggleDisponible(id: string, disponible: boolean) {
    const supabase = createClient();
    await supabase.from("productos").update({ disponible: !disponible }).eq("id", id);
    await load();
  }

  async function toggleEncargable(id: string, encargable: boolean) {
    const supabase = createClient();
    const { error: err } = await supabase
      .from("productos")
      .update({ encargable: !encargable })
      .eq("id", id);
    if (err) {
      setError(
        err.message.includes("encargable")
          ? "Ejecuta la migración 20260907030000 (columna productos.encargable)"
          : err.message,
      );
      return;
    }
    await load();
  }

  async function saveCategoria(e: React.FormEvent) {
    e.preventDefault();
    if (!panaderiaId || !catNombre.trim()) return;
    setError("");
    const supabase = createClient();
    if (editingCat) {
      const { error: err } = await supabase
        .from("categorias")
        .update({ nombre: catNombre.trim(), medida: catMedida })
        .eq("id", editingCat.id);
      if (err) {
        setError(err.message);
        return;
      }
      setMsg("Categoría actualizada");
    } else {
      const { error: err } = await supabase.from("categorias").insert({
        panaderia_id: panaderiaId,
        nombre: catNombre.trim(),
        medida: catMedida,
        orden: categorias.length + 1,
      });
      if (err) {
        setError(err.message);
        return;
      }
      setMsg("Categoría creada");
    }
    setCatNombre("");
    setCatMedida("unidad");
    setEditingCat(null);
    await load();
  }

  async function deleteCategoria(id: string) {
    if (!confirm("¿Eliminar categoría? Debe estar sin productos.")) return;
    const supabase = createClient();
    const { error: err } = await supabase.from("categorias").delete().eq("id", id);
    if (err) {
      setError(err.message.includes("foreign") ? "Hay productos en esa categoría" : err.message);
      return;
    }
    setMsg("Categoría eliminada");
    await load();
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return productos.filter((p) => {
      if (categoriaFiltro && p.categoria_id !== categoriaFiltro) return false;
      if (disponibleFiltro === "si" && !p.disponible) return false;
      if (disponibleFiltro === "no" && p.disponible) return false;
      if (encargableFiltro === "si" && !p.encargable) return false;
      if (encargableFiltro === "no" && p.encargable) return false;
      if (stockFiltro === "si" && !p.control_stock) return false;
      if (stockFiltro === "no" && p.control_stock) return false;
      if (!q) return true;
      return (
        p.nombre.toLowerCase().includes(q) || (p.codigo_barras ?? "").includes(search.trim())
      );
    });
  }, [
    productos,
    search,
    categoriaFiltro,
    disponibleFiltro,
    encargableFiltro,
    stockFiltro,
  ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filtered.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  const hasActiveFilters =
    !!search ||
    !!categoriaFiltro ||
    !!disponibleFiltro ||
    !!encargableFiltro ||
    !!stockFiltro;

  function clearFilters() {
    setSearch("");
    setCategoriaFiltro("");
    setDisponibleFiltro("");
    setEncargableFiltro("");
    setStockFiltro("");
  }

  const tabs: { id: Tab; label: string; show: boolean }[] = [
    { id: "listado", label: "Listado", show: canList },
    { id: "crear", label: form.id ? "Editar" : "Crear", show: canCreate },
    { id: "categorias", label: "Categorías", show: canCategorias },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Productos</h1>
          <p className="text-sm text-stone-500">
            Catálogo de venta: crea en un apartado y consulta con filtros en otro
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(canCreate || canCategorias) && (
            <CatalogImporter
              kind="venta"
              canImportCategories={canCategorias}
              onImportedAction={() => void load()}
            />
          )}
          {tab === "listado" && canCreate && (
            <Button type="button" onClick={() => goCrear(true)}>
              Nuevo producto
            </Button>
          )}
        </div>
      </div>

      <div className="flex gap-2 border-b border-stone-200 pb-px">
        {tabs
          .filter((t) => t.show)
          .map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              if (t.id === "crear") goCrear(!form.id);
              else if (t.id === "listado") goListado();
              else {
                clearFeedback();
                setTab("categorias");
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

      {(msg || error) && (
        <p className={`text-sm ${error ? "text-red-600" : "text-emerald-700"}`}>
          {error || msg}
        </p>
      )}

      {tab === "categorias" && canCategorias && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="space-y-3">
            <CardTitle>{editingCat ? "Editar categoría" : "Nueva categoría"}</CardTitle>
            <form onSubmit={saveCategoria} className="space-y-3">
              <Input
                placeholder="Nombre"
                value={catNombre}
                onChange={(e) => setCatNombre(e.target.value)}
                required
              />
              <Input
                placeholder="Medida (unidad, litro…)"
                value={catMedida}
                onChange={(e) => setCatMedida(e.target.value)}
              />
              <div className="flex gap-2">
                <Button type="submit">{editingCat ? "Guardar" : "Crear"}</Button>
                {editingCat && (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setEditingCat(null);
                      setCatNombre("");
                      setCatMedida("unidad");
                    }}
                  >
                    Cancelar
                  </Button>
                )}
              </div>
            </form>
          </Card>
          <Card>
            <CardTitle>Listado ({categorias.length})</CardTitle>
            <ul className="mt-3 divide-y ">
              {categorias.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <p className="font-medium">{c.nombre}</p>
                    <p className="text-xs text-stone-500">{c.medida}</p>
                  </div>
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      title="Editar"
                      aria-label="Editar"
                      onClick={() => {
                        setEditingCat(c);
                        setCatNombre(c.nombre);
                        setCatMedida(c.medida);
                      }}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      title="Borrar"
                      aria-label="Borrar"
                      onClick={() => deleteCategoria(c.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}

      {tab === "crear" && canCreate && (
        <Card className="space-y-3">
          <CardTitle>{form.id ? "Editar producto" : "Nuevo producto"}</CardTitle>
          <form onSubmit={saveProduct} className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            <Input
              placeholder="Nombre"
              value={form.nombre}
              onChange={(e) => setForm({ ...form, nombre: e.target.value })}
              required
            />
            <Input
              type="number"
              min={0}
              placeholder="Precio (COP)"
              value={form.precio}
              onChange={(e) => setForm({ ...form, precio: e.target.value })}
              required
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-500">EAN 13</label>
                <Input
                  inputMode="numeric"
                  pattern="[0-9]{13}"
                  maxLength={13}
                  placeholder="Código EAN 13"
                  value={form.codigo_barras}
                  onChange={(e) => setForm({ ...form, codigo_barras: e.target.value.replace(/[^0-9]/g, "") })}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-stone-500">EAN 14</label>
                <Input
                  inputMode="numeric"
                  pattern="[0-9]{14}"
                  maxLength={14}
                  placeholder="Código EAN 14"
                  value={form.codigo_barras_ean14}
                  onChange={(e) => setForm({ ...form, codigo_barras_ean14: e.target.value.replace(/[^0-9]/g, "") })}
                />
              </div>
              <div className="sm:col-span-2">
                <Button type="button" size="sm" variant="secondary" className="gap-2" onClick={openScanner}>
                  <Camera className="h-4 w-4" />
                  Escanear EAN 13 / EAN 14
                </Button>
              </div>
            </div>
            <select
              className={selectClass}
              value={form.categoria_id}
              onChange={(e) => setForm({ ...form, categoria_id: e.target.value })}
              required
            >
              <option value="">Categoría</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </select>
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-500">Orden de presentación</label>
              <Input
                type="number"
                min="0"
                step="1"
                placeholder="Ej. 10"
                value={form.orden}
                onChange={(e) => setForm({ ...form, orden: e.target.value })}
              />
              <p className="mt-1 text-xs text-stone-500">
                Número menor = aparece antes en el catálogo.
              </p>
            </div>
            <div className="border-t border-stone-200 pt-3 md:col-span-2 lg:col-span-3">
              <p className="text-sm font-semibold text-stone-800">Datos de venta</p>
              <p className="mt-1 text-xs text-stone-500">Precio, disponibilidad y opciones del producto vendido.</p>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.disponible}
                onChange={(e) => setForm({ ...form, disponible: e.target.checked })}
              />
              Disponible
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.encargable}
                onChange={(e) => setForm({ ...form, encargable: e.target.checked })}
              />
              Encargable (tortas / especiales)
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.producible}
                onChange={(e) =>
                  setForm({
                    ...form,
                    producible: e.target.checked,
                    control_stock: e.target.checked ? true : form.control_stock,
                  })
                }
              />
              Se produce en el local (pan, galletas…)
            </label>
            {form.producible && (
              <>
                <div className="border-t border-stone-200 pt-3 md:col-span-2 lg:col-span-3">
                  <p className="text-sm font-semibold text-stone-800">Producción local</p>
                  <p className="mt-1 text-xs text-stone-500">Estos datos no eliminan la venta ni las opciones anteriores.</p>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-500">Unidad base del producto</label>
                  <select
                    className={selectClass}
                    value={form.unidad_base}
                    onChange={(e) => setForm({ ...form, unidad_base: e.target.value })}
                    required
                  >
                    <option value="">Unidad base</option>
                    {resolveUnidades([...unidades, form.unidad_base]).map((unidad) => (
                      <option key={unidad} value={unidad}>{unidad}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-500">Rendimiento por tanda</label>
                  <Input
                    type="number"
                    min="0.001"
                    step="0.001"
                    placeholder="Ej. 100 panes"
                    value={form.rendimiento_por_unidad}
                    onChange={(e) =>
                      setForm({ ...form, rendimiento_por_unidad: e.target.value })
                    }
                    required
                  />
                  <p className="mt-1 text-xs text-stone-500">
                    Cantidad que sube al stock cuando registras una tanda; ej. 100 panes por 1 tanda.
                  </p>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-stone-500">Merma porcentual</label>
                  <Input
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    placeholder="Ej. 5"
                    value={form.merma_porcentaje}
                    onChange={(e) => setForm({ ...form, merma_porcentaje: e.target.value })}
                  />
                  <p className="mt-1 text-xs text-stone-500">
                    Porcentaje adicional consumido como pérdida o desperdicio. Usa 0 si no aplica.
                  </p>
                </div>
              </>
            )}
            <div className="border-t border-stone-200 pt-3 md:col-span-2 lg:col-span-3">
              <p className="text-sm font-semibold text-stone-800">Inventario y operación</p>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.pasa_cocina}
                onChange={(e) => setForm({ ...form, pasa_cocina: e.target.checked })}
              />
              Pasa por cocina (plato por preparar)
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.control_stock || form.producible}
                disabled={form.producible}
                onChange={(e) => setForm({ ...form, control_stock: e.target.checked })}
              />
              Controlar stock
            </label>
            {form.control_stock && canAdjustStock && (
              <div>
                <label className="mb-1 block text-sm font-medium">Stock actual</label>
                <Input
                  type="number"
                  step="0.001"
                  placeholder="Ej. 24"
                  value={form.stock}
                  onChange={(e) => setForm({ ...form, stock: e.target.value })}
                />
                <p className="mt-1 text-xs text-stone-500">
                  Unidades disponibles ahora. Sube con producción o recepciones y baja al vender.
                </p>
              </div>
            )}
            {form.control_stock && !canAdjustStock && (
              <p className="text-xs text-stone-500 md:col-span-2 lg:col-span-3">
                El stock inicial y los ajustes los hace el dueño. Aquí solo activas el control.
              </p>
            )}
            {form.control_stock && (
              <div>
                <label className="mb-1 block text-sm font-medium">Stock mínimo (alerta)</label>
                <Input
                  type="number"
                  step="0.001"
                  placeholder="Ej. 10"
                  value={form.stock_minimo}
                  onChange={(e) => setForm({ ...form, stock_minimo: e.target.value })}
                />
                <p className="mt-1 text-xs text-stone-500">
                  Si el stock llega a este valor o menos, se marca como bajo. Usa 0 si no quieres
                  alerta.
                </p>
              </div>
            )}
            <div className="flex flex-wrap gap-2 md:col-span-2 lg:col-span-3">
              <Button type="submit">{form.id ? "Actualizar" : "Crear"}</Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setForm(emptyProduct());
                  goListado();
                }}
              >
                Volver al listado
              </Button>
            </div>
          </form>
        </Card>
      )}

      {scannerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="Escanear código EAN">
          <div className="w-full max-w-md rounded-lg bg-white p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold text-stone-900">Escanear código de barras</h2>
                <p className="text-xs text-stone-500">Acerca el EAN 13 o EAN 14 al centro.</p>
              </div>
              <Button type="button" size="sm" variant="ghost" onClick={closeScanner} aria-label="Cerrar escáner">
                <X className="h-4 w-4" />
              </Button>
            </div>
            <video
              ref={videoRef}
              className="aspect-[4/3] w-full rounded-md bg-stone-950 object-cover"
              muted
              playsInline
            />
            {scannerError && <p className="mt-3 text-sm text-red-600">{scannerError}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-stone-300 px-3 py-2 text-sm font-medium hover:bg-stone-50">
                <Camera className="h-4 w-4" />
                Tomar foto
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void scanPhoto(file);
                    event.target.value = "";
                  }}
                />
              </label>
              <Button type="button" variant="ghost" onClick={closeScanner}>Cancelar</Button>
            </div>
          </div>
        </div>
      )}

      {tab === "listado" && canList && (
        <>
          <Card className="space-y-3">
            <CardTitle>Filtros</CardTitle>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              <Input
                className="sm:col-span-2 lg:col-span-1 xl:col-span-2"
                placeholder="Buscar nombre o código…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                className={selectClass}
                value={categoriaFiltro}
                onChange={(e) => setCategoriaFiltro(e.target.value)}
                aria-label="Filtrar por categoría"
              >
                <option value="">Todas las categorías</option>
                {categorias.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
              <select
                className={selectClass}
                value={disponibleFiltro}
                onChange={(e) => setDisponibleFiltro(e.target.value as TriFilter)}
                aria-label="Filtrar por disponibilidad"
              >
                <option value="">Disponibilidad: todas</option>
                <option value="si">Solo disponibles</option>
                <option value="no">Solo agotados</option>
              </select>
              <select
                className={selectClass}
                value={encargableFiltro}
                onChange={(e) => setEncargableFiltro(e.target.value as TriFilter)}
                aria-label="Filtrar por encargable"
              >
                <option value="">Encargable: todos</option>
                <option value="si">Solo encargables</option>
                <option value="no">No encargables</option>
              </select>
              <select
                className={selectClass}
                value={stockFiltro}
                onChange={(e) => setStockFiltro(e.target.value as TriFilter)}
                aria-label="Filtrar por control de stock"
              >
                <option value="">Stock: todos</option>
                <option value="si">Con control de stock</option>
                <option value="no">Sin control de stock</option>
              </select>
            </div>
            {hasActiveFilters && (
              <div className="flex justify-end">
                <Button type="button" size="sm" variant="ghost" onClick={clearFilters}>
                  Limpiar filtros
                </Button>
              </div>
            )}
          </Card>

          <Card>
            <CardTitle>
              Productos ({filtered.length}
              {filtered.length !== productos.length ? ` de ${productos.length}` : ""})
            </CardTitle>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[52rem] text-left text-sm">
                <thead>
                  <tr className="border-b border-stone-200 text-xs uppercase tracking-wide text-stone-500">
                    <th className="py-2 pr-3 font-medium">Nombre</th>
                    <th className="py-2 pr-3 font-medium">Categoría</th>
                    <th className="py-2 pr-3 font-medium text-right">Precio</th>
                    <th className="py-2 pr-3 font-medium text-right">Stock</th>
                    <th className="py-2 pr-3 font-medium">Estado</th>
                    <th className="py-2 font-medium text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {pageItems.map((p) => {
                    const stock = Number(p.stock ?? 0);
                    const minimo = Number(p.stock_minimo ?? 0);
                    const bajo =
                      !!p.control_stock && minimo > 0 && stock <= minimo;
                    return (
                      <tr key={p.id}>
                        <td className="py-2.5 pr-3">
                          <p className="font-medium text-stone-900">{p.nombre}</p>
                          {p.codigo_barras && (
                            <p className="text-xs text-stone-400">EAN13: {p.codigo_barras}</p>
                          )}
                          {p.codigo_barras_ean14 && (
                            <p className="text-xs text-stone-400">EAN14: {p.codigo_barras_ean14}</p>
                          )}
                          {p.producible && (
                            <p className="text-xs text-stone-500">
                              Producción: {p.rendimiento_por_unidad ?? 1} {p.unidad_base ?? "unidad"}
                              {Number(p.merma_porcentaje ?? 0) > 0
                                ? ` · merma ${p.merma_porcentaje}%`
                                : " · sin merma"}
                              {` · orden ${p.orden ?? 0}`}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 text-stone-600">
                          {p.categorias?.nombre ?? "Sin categoría"}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-medium tabular-nums">
                          {formatCOP(p.precio)}
                        </td>
                        <td
                          className={`py-2.5 pr-3 text-right tabular-nums ${
                            bajo ? "font-medium text-amber-700" : "text-stone-700"
                          }`}
                          title={
                            p.control_stock
                              ? bajo
                                ? `Bajo el mínimo (${minimo})`
                                : "Con control de stock"
                              : "Sin control de stock"
                          }
                        >
                          {p.control_stock ? formatQty(stock) : "—"}
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge color={p.disponible ? "success" : "danger"}>
                              {p.disponible ? "Disponible" : "Agotado"}
                            </Badge>
                            {p.encargable && <Badge color="info">Encargable</Badge>}
                            {p.producible && <Badge color="warning">Se produce</Badge>}
                          </div>
                        </td>
                        <td className="py-2.5 text-right">
                          {canCreate && (
                            <div className="flex flex-wrap items-center justify-end gap-1">
                              <Button
                                size="sm"
                                variant="secondary"
                                title={p.disponible ? "Agotar" : "Disponible"}
                                aria-label={p.disponible ? "Agotar" : "Disponible"}
                                onClick={() => toggleDisponible(p.id, p.disponible)}
                              >
                                {p.disponible ? (
                                  <EyeOff className="h-4 w-4" />
                                ) : (
                                  <Eye className="h-4 w-4" />
                                )}
                              </Button>
                              <Button
                                size="sm"
                                variant={p.encargable ? "primary" : "secondary"}
                                title={p.encargable ? "Quitar encargable" : "Marcar encargable"}
                                aria-label="Encargable"
                                onClick={() => toggleEncargable(p.id, !!p.encargable)}
                              >
                                <Cake className="h-4 w-4" />
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                title="Editar"
                                aria-label="Editar"
                                onClick={() => editProduct(p)}
                              >
                                <Pencil className="h-4 w-4" />
                              </Button>
                              <Button
                                size="sm"
                                variant="danger"
                                title="Borrar"
                                aria-label="Borrar"
                                onClick={() => deleteProduct(p.id)}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {pageItems.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-4 text-sm text-stone-500">
                        {productos.length === 0
                          ? "Aún no hay productos. Crea el primero en la pestaña Crear."
                          : "Ningún producto coincide con los filtros."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-3">
                <p className="text-xs text-stone-500">
                  Página {currentPage} de {totalPages} · {PAGE_SIZE} por página
                </p>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={currentPage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Anterior
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={currentPage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Siguiente
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
