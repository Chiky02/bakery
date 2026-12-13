import { describe, expect, it } from "vitest";
import * as XLSX from "@e965/xlsx";
import { parseCatalogWorkbook } from "./catalog-import";

function workbookBuffer(sheets: Record<string, unknown[][]>) {
  const workbook = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return XLSX.write(workbook, { type: "array", bookType: "xlsx" });
}

describe("parseCatalogWorkbook", () => {
  it("parses products and categories, preserving barcode text and optional stock", () => {
    const file = workbookBuffer({
      Productos: [
        ["Nombre", "Categoría", "Precio", "Código de barras", "Stock", "Disponible"],
        ["Pan campesino", "Panadería", 3500, "001234", 12, "Sí"],
      ],
      Categorias: [
        ["Nombre", "Medida"],
        ["Panadería", "unidad"],
      ],
    });

    const parsed = parseCatalogWorkbook(file, "venta");

    expect(parsed.errores).toEqual([]);
    expect(parsed.items).toEqual([
      {
        fila: 2,
        nombre: "Pan campesino",
        categoria: "Panadería",
        precio: 3500,
        codigo_barras: "001234",
        stock: 12,
        disponible: true,
      },
    ]);
    expect(parsed.categorias).toEqual([
      { fila: 2, nombre: "Panadería", medida: "unidad" },
    ]);
  });

  it("parses raw material supplier, pricing, barcodes and lot fields", () => {
    const file = workbookBuffer({
      Insumos: [
        ["Nombre", "Proveedor", "Categoría", "Precio unitario", "Precio caja", "Código barras EAN 13", "Código barras EAN 14", "Lote", "FV", "Unidad base", "Unidad compra", "Unidades por presentación", "Stock"],
        ["Harina 50kg", "Harinas del Valle", "Harinas", 98000, 490000, "770000000011", "17700000000114", "HT-2601", "2027-06-30", "Kilogramo", "bulto", 50, 20],
      ],
    });

    const parsed = parseCatalogWorkbook(file, "materia_prima");

    expect(parsed.errores).toEqual([]);
    expect(parsed.items).toEqual([
      {
        fila: 2,
        nombre: "Harina 50kg",
        categoria: "Harinas",
        control_stock: true,
        proveedor: "Harinas del Valle",
        precio_unitario: 98000,
        precio_presentacion: 490000,
        codigo_barras_ean13: "770000000011",
        codigo_barras: "770000000011",
        codigo_barras_ean14: "17700000000114",
        lote: "HT-2601",
        fecha_vencimiento: "2027-06-30",
        unidad_base: "kg",
        unidad_compra: "bulto",
        unidades_por_presentacion: 50,
        stock: 20,
      },
    ]);
  });

  it("rejects malformed rows and defaults raw materials to stock control", () => {
    const file = workbookBuffer({
      Insumos: [
        ["Nombre", "Categoría", "Stock"],
        ["Harina", "Secos", 8],
        ["", "Secos", 3],
      ],
    });

    const parsed = parseCatalogWorkbook(file, "materia_prima");

    expect(parsed.items).toEqual([
      {
        fila: 2,
        nombre: "Harina",
        categoria: "Secos",
        control_stock: true,
        stock: 8,
      },
    ]);
    expect(parsed.errores).toContain("Fila 3: nombre y categoría son obligatorios.");
  });
});
