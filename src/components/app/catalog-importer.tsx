"use client";

import { useState } from "react";
import * as XLSX from "@e965/xlsx";
import { parseCatalogWorkbook, type CatalogImportKind } from "@/lib/catalog-import";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Upload } from "lucide-react";

type Props = {
  kind: CatalogImportKind;
  canImportCategories: boolean;
  onImportedAction: () => void;
};

type ImportResult = {
  creados: number;
  actualizados: number;
  categorias_creadas: number;
  categorias_actualizadas: number;
  errores: string[];
};

const productHeaders = [
  "nombre",
  "categoria",
  "precio",
  "codigo_barras",
  "disponible",
  "encargable",
  "control_stock",
  "stock",
  "stock_minimo",
  "producible",
  "pasa_cocina",
  "orden",
  "unidad_base",
  "rendimiento_por_unidad",
  "merma_porcentaje",
];

const rawMaterialHeaders = [
  "nombre",
  "proveedor",
  "categoria",
  "precio_unitario",
  "precio_presentacion",
  "codigo_barras_ean13",
  "codigo_barras_ean14",
  "lote",
  "fecha_vencimiento",
  "unidad_base",
  "unidad_compra",
  "unidades_por_presentacion",
  "factor_presentacion_base",
  "disponible",
  "control_stock",
  "stock",
  "stock_minimo",
  "lote_controlado",
];

export function CatalogImporter({ kind, canImportCategories, onImportedAction }: Props) {
  const [open, setOpen] = useState(false);
  const [fileName, setFileName] = useState("");
  const [itemsCount, setItemsCount] = useState(0);
  const [categoriesCount, setCategoriesCount] = useState(0);
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [items, setItems] = useState<ReturnType<typeof parseCatalogWorkbook>["items"]>([]);
  const [categories, setCategories] = useState<ReturnType<typeof parseCatalogWorkbook>["categorias"]>(
    [],
  );
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  const title = kind === "venta" ? "Productos" : "Insumos";
  const sheetName = kind === "venta" ? "Productos" : "Insumos";
  const errors = [...parseErrors, ...importErrors];

  function downloadTemplate() {
    const workbook = XLSX.utils.book_new();
    const itemHeaders = kind === "venta" ? productHeaders : rawMaterialHeaders;
    const itemExamples =
      kind === "venta"
        ? [
            ["Pan francés", "Panadería", 1500, "770000000001", "Sí", "No", "Sí", 100, 20, "Sí", "No", 10, "unidad", 1, 0],
            ["Gaseosa 350ml", "Bebidas", 3500, "770000000002", "Sí", "No", "Sí", 24, 6, "No", "No", 20, "unidad", 1, 0],
            ["Pastel de chocolate", "Pastelería", 18000, "770000000003", "Sí", "Sí", "Sí", 3, 1, "Sí", "Sí", 30, "porción", 1, 0],
          ]
        : [
            ["Harina de trigo 50 kg", "Harinas del Valle", "Harinas", 98000, 490000, "770000000011", "17700000000114", "HT-2601", "2027-06-30", "kg", "bulto", 50, 50, "Sí", "Sí", 20, 5, "Sí"],
            ["Azúcar blanca 25 kg", "Distribuciones Dulce", "Alimentos secos", 72000, 360000, "770000000012", "17700000000121", "AZ-2602", "2027-12-15", "kg", "bulto", 25, 25, "Sí", "Sí", 10, 3, "Sí"],
            ["Mantequilla 500 g", "Lácteos Norte", "Lácteos", 8500, 102000, "770000000013", "17700000000138", "MT-2603", "2027-03-20", "g", "caja", 12, 500, "Sí", "Sí", 36, 12, "Sí"],
          ];
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet([itemHeaders, ...itemExamples]),
      sheetName,
    );
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet([
        ["nombre", "medida"],
        [kind === "venta" ? "Panadería" : "Harinas", kind === "venta" ? "unidad" : "kg"],
        [kind === "venta" ? "Bebidas" : "Lácteos", kind === "venta" ? "unidad" : "kg"],
        [kind === "venta" ? "Pastelería" : "Alimentos secos", kind === "venta" ? "unidad" : "kg"],
      ]),
      "Categorias",
    );
    XLSX.writeFile(workbook, `plantilla-${kind === "venta" ? "productos" : "insumos"}.xlsx`);
  }

  async function selectFile(file?: File) {
    setResult(null);
    setParseErrors([]);
    setImportErrors([]);
    setItems([]);
    setCategories([]);
    setFileName(file?.name ?? "");
    if (!file) {
      setItemsCount(0);
      setCategoriesCount(0);
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setItemsCount(0);
      setCategoriesCount(0);
      setParseErrors(["El archivo no puede superar 10 MB."]);
      return;
    }
    try {
      const parsed = parseCatalogWorkbook(await file.arrayBuffer(), kind);
      setItems(parsed.items);
      setCategories(parsed.categorias);
      setItemsCount(parsed.items.length);
      setCategoriesCount(parsed.categorias.length);
      setParseErrors(parsed.errores);
    } catch (error) {
      setParseErrors([
        error instanceof Error ? error.message : "No se pudo leer el archivo seleccionado.",
      ]);
    }
  }

  async function importFile() {
    setBusy(true);
    setResult(null);
    setImportErrors([]);
    try {
      const response = await fetch("/api/catalogo/importar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tipo: kind, items, categorias: categories }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setImportErrors([body.error ?? "No se pudo importar el archivo."]);
        return;
      }
      setResult(body as ImportResult);
      setImportErrors((body.errores as string[]) ?? []);
      onImportedAction();
    } catch (error) {
      setImportErrors([
        error instanceof Error ? error.message : "No se pudo importar el archivo.",
      ]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <Button type="button" variant="secondary" className="gap-2" onClick={() => setOpen(!open)}>
        <Upload className="h-4 w-4" />
        Importar Excel
      </Button>
      {open && (
        <Card className="mt-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle>Importar {title} desde Excel</CardTitle>
              <p className="mt-1 text-sm text-stone-600">
                Usa las hojas “{sheetName}” y “Categorias”. Las categorías que falten se crean;
                los registros existentes se actualizan por código de barras o por nombre y
                categoría.
              </p>
            </div>
            <Button type="button" variant="ghost" onClick={downloadTemplate}>
              Descargar plantilla
            </Button>
          </div>
          <input
            type="file"
            accept=".xlsx,.xls"
            aria-label={`Seleccionar Excel de ${title.toLowerCase()}`}
            onChange={(event) => void selectFile(event.target.files?.[0])}
            className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-stone-100 file:px-3 file:py-2"
          />
          {fileName && (
            <p className="text-sm text-stone-600">
              {fileName}: {itemsCount} artículos · {categoriesCount} categorías
            </p>
          )}
          {fileName && itemsCount === 0 && categoriesCount === 0 && errors.length === 0 && (
            <p className="text-sm text-amber-700">El archivo no contiene filas para importar.</p>
          )}
          {categoriesCount > 0 && !canImportCategories && (
            <p className="text-sm text-red-600">
              Tu rol no permite importar categorías. Quita la hoja “Categorias” o solicita ese
              permiso.
            </p>
          )}
          {errors.length > 0 && (
            <ul className="list-inside list-disc space-y-1 text-sm text-red-600">
              {errors.slice(0, 8).map((error, index) => (
                <li key={`${index}-${error}`}>{error}</li>
              ))}
              {errors.length > 8 && <li>Y {errors.length - 8} errores más.</li>}
            </ul>
          )}
          {result && (
            <p className="text-sm text-emerald-700">
              Importación terminada: {result.creados} creados, {result.actualizados} actualizados;
              categorías: {result.categorias_creadas} creadas y{" "}
              {result.categorias_actualizadas} actualizadas.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={
                busy ||
                (items.length === 0 && categories.length === 0) ||
                (categories.length > 0 && !canImportCategories)
              }
              onClick={() => void importFile()}
            >
              {busy ? "Importando…" : "Importar"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cerrar
            </Button>
          </div>
          <p className="text-xs text-stone-500">
            Precio en pesos. En insumos, <strong>unidad_base</strong> es la unidad del inventario y de las recetas.
            <strong>unidad_compra</strong> es cómo llega del proveedor. <strong>factor_presentacion_base</strong> responde
            cuánto stock suma 1 unidad de compra: 1 bulto = 50 kg. Ese mismo número puede ir en
            unidades_por_presentacion. EAN 13/14 identifica la presentación; lote y vencimiento se
            registran al recibir. El stock solo se modifica si tu rol puede ajustar inventario.
          </p>
        </Card>
      )}
    </div>
  );
}
