import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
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
