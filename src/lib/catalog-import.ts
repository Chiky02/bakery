import * as XLSX from "@e965/xlsx";
import { normalizeUnidad } from "@/lib/unidades-medida";

export type CatalogImportKind = "venta" | "materia_prima";

export type CatalogImportItem = {
  fila: number;
  nombre: string;
  categoria: string;
  precio?: number;
  codigo_barras?: string;
  disponible?: boolean;
  encargable?: boolean;
  control_stock?: boolean;
  stock?: number;
  stock_minimo?: number;
  producible?: boolean;
  pasa_cocina?: boolean;
  orden?: number;
  proveedor?: string;
  precio_unitario?: number;
  precio_presentacion?: number;
  codigo_barras_ean13?: string;
  codigo_barras_ean14?: string;
  lote?: string;
  fecha_vencimiento?: string;
  unidad_base?: string;
  lote_controlado?: boolean;
  unidad_compra?: string;
  unidades_por_presentacion?: number;
  factor_presentacion_base?: number;
  rendimiento_por_unidad?: number;
  merma_porcentaje?: number;
};

export type CatalogImportCategory = {
  fila: number;
  nombre: string;
  medida: string;
};

export type CatalogWorkbook = {
  items: CatalogImportItem[];
  categorias: CatalogImportCategory[];
  errores: string[];
};

function normalizeHeader(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function readCell(row: Record<string, unknown>, names: string[]) {
  const keys = new Map(Object.keys(row).map((key) => [normalizeHeader(key), key]));
  for (const name of names) {
    const key = keys.get(normalizeHeader(name));
    if (key !== undefined) return row[key];
  }
  return undefined;
}

function text(value: unknown) {
  return value === undefined || value === null ? "" : String(value).trim();
}

function excelDate(value: unknown): string | undefined {
  const raw = text(value);
  if (!raw) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const serial = Number(raw);
  if (!Number.isFinite(serial) || serial < 1) return raw;
  const excelEpoch = new Date(Date.UTC(1899, 11, 30));
  const date = new Date(excelEpoch.getTime() + serial * 86400000);
  return date.toISOString().slice(0, 10);
}

function optionalNumber(value: unknown, label: string, rowNumber: number, errors: string[]) {
  if (value === undefined || value === null || text(value) === "") return undefined;
  const number = typeof value === "number" ? value : Number(text(value));
  if (!Number.isFinite(number) || number < 0) {
    errors.push(`Fila ${rowNumber}: "${label}" debe ser un número igual o mayor que cero.`);
    return undefined;
  }
  return number;
}

function optionalBoolean(value: unknown, label: string, rowNumber: number, errors: string[]) {
  if (value === undefined || value === null || text(value) === "") return undefined;
  if (typeof value === "boolean") return value;
  const normalized = normalizeHeader(text(value));
  if (["si", "true", "1", "activo"].includes(normalized)) return true;
  if (["no", "false", "0", "inactivo"].includes(normalized)) return false;
  errors.push(`Fila ${rowNumber}: "${label}" debe ser Sí o No.`);
  return undefined;
}

function rowsFromSheet(sheet: XLSX.WorkSheet) {
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: "",
    raw: true,
  });
}

export function parseCatalogWorkbook(
  data: ArrayBuffer,
  kind: CatalogImportKind,
): CatalogWorkbook {
  const result: CatalogWorkbook = { items: [], categorias: [], errores: [] };
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(data, { type: "array" });
  } catch {
    return { ...result, errores: ["No se pudo leer el archivo Excel."] };
  }

  const itemSheetName = kind === "venta" ? "Productos" : "Insumos";
  const itemSheet = workbook.Sheets[itemSheetName];
  const categorySheet = workbook.Sheets.Categorias;
  if (!itemSheet && !categorySheet) {
    return {
      ...result,
      errores: [`El archivo debe tener una hoja "${itemSheetName}" o "Categorias".`],
    };
  }

  if (categorySheet) {
    rowsFromSheet(categorySheet).forEach((row, index) => {
      const nombre = text(readCell(row, ["nombre", "categoria"]));
      if (!nombre) return;
      result.categorias.push({
        fila: index + 2,
        nombre,
        medida: text(readCell(row, ["medida", "unidad"])) || "unidad",
      });
    });
  }

  if (!itemSheet) return result;

  rowsFromSheet(itemSheet).forEach((row, index) => {
    const rowNumber = index + 2;
    const nombre = text(readCell(row, ["nombre", "producto", "insumo"]));
    const categoria = text(readCell(row, ["categoria"]));
    if (!nombre && !categoria) return;
    if (!nombre || !categoria) {
      result.errores.push(`Fila ${rowNumber}: nombre y categoría son obligatorios.`);
      return;
    }

    const item: CatalogImportItem = { fila: rowNumber, nombre, categoria };
    const rowErrorsBefore = result.errores.length;

    if (kind === "venta") {
      const precio = optionalNumber(
        readCell(row, ["precio", "precio cop"]),
        "precio",
        rowNumber,
        result.errores,
      );
      if (precio === undefined && result.errores.length === rowErrorsBefore) {
        result.errores.push(`Fila ${rowNumber}: el precio es obligatorio para productos.`);
      } else if (precio !== undefined) {
        if (!Number.isInteger(precio)) {
          result.errores.push(`Fila ${rowNumber}: el precio debe ser un valor entero en pesos.`);
        } else {
          item.precio = precio;
        }
      }
    }

    const unidadBase = text(readCell(row, ["unidad base"]));
    if (unidadBase) item.unidad_base = normalizeUnidad(unidadBase);
    const rendimiento = optionalNumber(readCell(row, ["rendimiento por unidad"]), "rendimiento por unidad", rowNumber, result.errores);
    if (rendimiento !== undefined) item.rendimiento_por_unidad = rendimiento;
    const merma = optionalNumber(readCell(row, ["merma porcentaje", "merma %"]), "merma porcentaje", rowNumber, result.errores);
    if (merma !== undefined) {
      if (merma > 100) result.errores.push(`Fila ${rowNumber}: "merma porcentaje" no puede superar 100.`);
      else item.merma_porcentaje = merma;
    }

    const barcode = text(readCell(row, ["codigo barras", "codigo de barras", "barcode", "codigo barras ean 13"]));
    if (barcode) item.codigo_barras = barcode;
    if (kind === "materia_prima") {
      item.codigo_barras_ean13 = barcode || undefined;
      const ean14 = text(readCell(row, ["codigo barras ean 14", "ean14"]));
      if (ean14) item.codigo_barras_ean14 = ean14;
      const proveedor = text(readCell(row, ["proveedor"]));
      if (proveedor) item.proveedor = proveedor;
      const precioUnitario = optionalNumber(readCell(row, ["precio unitario"]), "precio unitario", rowNumber, result.errores);
      if (precioUnitario !== undefined) item.precio_unitario = precioUnitario;
      const precioPresentacion = optionalNumber(readCell(row, ["precio caja", "precio presentacion"]), "precio caja", rowNumber, result.errores);
      if (precioPresentacion !== undefined) item.precio_presentacion = precioPresentacion;
      const lote = text(readCell(row, ["lote"]));
      if (lote) item.lote = lote;
      const fechaVencimiento = readCell(row, ["fv", "fecha vencimiento", "vencimiento"]);
      const vencimiento = excelDate(fechaVencimiento);
      if (vencimiento) item.fecha_vencimiento = vencimiento;
      const unidadBase = text(readCell(row, ["unidad base"]));
      if (unidadBase) item.unidad_base = normalizeUnidad(unidadBase);
      const unidadCompra = text(readCell(row, ["unidad compra", "presentacion"]));
      if (unidadCompra) item.unidad_compra = normalizeUnidad(unidadCompra);
      const unidadesPorPresentacion = optionalNumber(readCell(row, ["unidades por presentacion", "contenido"]), "unidades por presentacion", rowNumber, result.errores);
      if (unidadesPorPresentacion !== undefined) item.unidades_por_presentacion = unidadesPorPresentacion;
      const factorBase = optionalNumber(readCell(row, ["factor presentacion base", "factor conversion"]), "factor presentacion base", rowNumber, result.errores);
      if (factorBase !== undefined) item.factor_presentacion_base = factorBase;
      const rendimiento = optionalNumber(readCell(row, ["rendimiento por unidad"]), "rendimiento por unidad", rowNumber, result.errores);
      if (rendimiento !== undefined) item.rendimiento_por_unidad = rendimiento;
      const merma = optionalNumber(readCell(row, ["merma porcentaje", "merma %"]), "merma porcentaje", rowNumber, result.errores);
      if (merma !== undefined) {
        if (merma > 100) result.errores.push(`Fila ${rowNumber}: "merma porcentaje" no puede superar 100.`);
        else item.merma_porcentaje = merma;
      }
    }

    const orden = optionalNumber(readCell(row, ["orden", "orden de presentacion"]), "orden", rowNumber, result.errores);
    if (orden !== undefined) item.orden = Number.isInteger(orden) ? orden : undefined;

    const booleanColumns = [
      ["disponible", ["disponible", "activo"]],
      ["encargable", ["encargable"]],
      ["control_stock", ["control stock", "controla stock"]],
      ["producible", ["producible"]],
      ["pasa_cocina", ["pasa cocina", "cocina"]],
      ["lote_controlado", ["lote controlado", "control lote", "controla lote"]],
    ] as const;
    for (const [field, aliases] of booleanColumns) {
      const value = optionalBoolean(
        readCell(row, [...aliases]),
        field.replaceAll("_", " "),
        rowNumber,
        result.errores,
      );
      if (value !== undefined) item[field] = value;
    }

    const numberColumns = [
      ["stock", ["stock", "stock inicial"]],
      ["stock_minimo", ["stock minimo", "stock minimo alerta"]],
    ] as const;
    for (const [field, aliases] of numberColumns) {
      const value = optionalNumber(
        readCell(row, [...aliases]),
        field.replaceAll("_", " "),
        rowNumber,
        result.errores,
      );
      if (value !== undefined) item[field] = value;
    }

    if (kind === "materia_prima" && item.control_stock === undefined) {
      item.control_stock = true;
    }
    if (result.errores.length === rowErrorsBefore) result.items.push(item);
  });

  if (result.items.length > 500) {
    result.items = [];
    result.errores.push("El archivo puede contener como máximo 500 artículos por importación.");
  }
  if (result.categorias.length > 300) {
    result.categorias = [];
    result.errores.push("El archivo puede contener como máximo 300 categorías por importación.");
  }

  return result;
}
