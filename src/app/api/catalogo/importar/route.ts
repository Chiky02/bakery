import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiContext } from "@/lib/api-context";
import { hasPermiso } from "@/lib/permissions";
import { normalizeUnidad } from "@/lib/unidades-medida";

const itemSchema = z.object({
  fila: z.number().int().positive(),
  nombre: z.string().trim().min(1).max(160),
  categoria: z.string().trim().min(1).max(120),
  precio: z.number().int().nonnegative().optional(),
  codigo_barras: z.string().trim().max(80).optional(),
  disponible: z.boolean().optional(),
  encargable: z.boolean().optional(),
  control_stock: z.boolean().optional(),
  stock: z.number().finite().nonnegative().optional(),
  stock_minimo: z.number().finite().nonnegative().optional(),
  producible: z.boolean().optional(),
  pasa_cocina: z.boolean().optional(),
  lote_controlado: z.boolean().optional(),
  orden: z.number().int().nonnegative().optional(),
  proveedor: z.string().trim().max(160).optional(),
  precio_unitario: z.number().finite().nonnegative().optional(),
  precio_presentacion: z.number().finite().nonnegative().optional(),
  codigo_barras_ean13: z.string().trim().max(80).optional(),
  codigo_barras_ean14: z.string().trim().max(80).optional(),
  lote: z.string().trim().max(120).optional(),
  fecha_vencimiento: z.string().trim().max(40).optional(),
  unidad_base: z.string().trim().max(40).optional(),
  unidad_compra: z.string().trim().max(40).optional(),
  unidades_por_presentacion: z.number().finite().positive().optional(),
  factor_presentacion_base: z.number().finite().positive().optional(),
  rendimiento_por_unidad: z.number().finite().positive().optional(),
  merma_porcentaje: z.number().finite().min(0).max(100).optional(),
});

const categorySchema = z.object({
  fila: z.number().int().positive(),
  nombre: z.string().trim().min(1).max(120),
  medida: z.string().trim().min(1).max(40),
});

const schema = z.object({
  tipo: z.enum(["venta", "materia_prima"]),
  items: z.array(itemSchema).max(500),
  categorias: z.array(categorySchema).max(300),
});

function normalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("es");
}

function productKey(categoryId: string, name: string) {
  return `${categoryId}:${normalize(name)}`;
}

export async function POST(request: Request) {
  const result = await requireApiContext();
  if (result instanceof NextResponse) return result;
  const { ctx, supabase } = result;

  try {
    const body = schema.parse(await request.json());
    const canImportItems =
      ctx.plataformaAdmin ||
      hasPermiso(
        body.tipo === "venta" ? "productos_crear" : "insumos_crear",
        ctx.permisos,
        ctx.rol,
      );
    const canImportCategories = hasPermiso(
      "productos_categorias",
      ctx.permisos,
      ctx.rol,
    ) || ctx.plataformaAdmin;
    const canAdjustStock =
      ctx.plataformaAdmin || hasPermiso("inventario_ajustar", ctx.permisos, ctx.rol);

    if (body.items.length > 0 && !canImportItems) {
      return NextResponse.json({ error: "Sin permiso para importar estos artículos" }, { status: 403 });
    }
    if (body.categorias.length > 0 && !canImportCategories) {
      return NextResponse.json({ error: "Sin permiso para importar categorías" }, { status: 403 });
    }
    if (body.items.length === 0 && body.categorias.length === 0) {
      return NextResponse.json({ error: "El archivo no contiene filas para importar" }, { status: 400 });
    }

    const [{ data: existingCategories, error: categoriesError }, { data: existingProducts, error: productsError }, { data: existingSuppliers, error: suppliersError }] =
      await Promise.all([
        supabase
          .from("categorias")
          .select("id, nombre, medida, orden")
          .eq("panaderia_id", ctx.panaderia.id),
        supabase
          .from("productos")
          .select(
            "id, nombre, categoria_id, precio, codigo_barras, codigo_barras_ean14, precio_unitario, precio_presentacion, unidad_base, unidad_compra, unidades_por_presentacion, factor_presentacion_base, rendimiento_por_unidad, merma_porcentaje, lote_controlado, vida_util_dias, proveedor_preferido_id, tipo, disponible, encargable, control_stock, stock, stock_minimo, producible, pasa_cocina, orden",
          )
          .eq("panaderia_id", ctx.panaderia.id),
        supabase
          .from("proveedores")
          .select("id, nombre")
          .eq("panaderia_id", ctx.panaderia.id),
      ]);

    if (categoriesError) {
      return NextResponse.json({ error: categoriesError.message }, { status: 400 });
    }
    if (productsError) {
      return NextResponse.json({ error: productsError.message }, { status: 400 });
    }
    if (suppliersError) {
      return NextResponse.json({ error: suppliersError.message }, { status: 400 });
    }

    const categoryByName = new Map(
      (existingCategories ?? []).map((category) => [normalize(category.nombre), category]),
    );
    const categoryChanges = new Map<
      string,
      { id: string; panaderia_id: string; nombre: string; medida: string; orden: number }
    >();
    const errors: string[] = [];

    for (const category of body.categorias) {
      const key = normalize(category.nombre);
      if (categoryChanges.has(key)) {
        errors.push(`Categorías, fila ${category.fila}: nombre duplicado en el archivo.`);
        continue;
      }
      const existing = categoryByName.get(key);
      const record = {
        id: existing?.id ?? crypto.randomUUID(),
        panaderia_id: ctx.panaderia.id,
        nombre: category.nombre,
        medida: category.medida,
        orden: existing?.orden ?? 0,
      };
      categoryByName.set(key, record);
      categoryChanges.set(key, record);
    }

    for (const item of body.items) {
      const key = normalize(item.categoria);
      if (!categoryByName.has(key)) {
        const record = {
          id: crypto.randomUUID(),
          panaderia_id: ctx.panaderia.id,
          nombre: item.categoria,
          medida: "unidad",
          orden: 0,
        };
        categoryByName.set(key, record);
        categoryChanges.set(key, record);
      }
    }

    const categoriesToSave = [...categoryChanges.values()];
    if (categoriesToSave.length > 0 && !canImportCategories) {
      return NextResponse.json(
        { error: "No tienes permiso para crear las categorías que faltan" },
        { status: 403 },
      );
    }
    if (categoriesToSave.length > 0) {
      const { error } = await supabase
        .from("categorias")
        .upsert(categoriesToSave, { onConflict: "id" });
      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
    }

    const productRows = (existingProducts ?? []).filter((product) => product.tipo === body.tipo);
    const byBarcode = new Map<string, typeof productRows>();
    const byNameAndCategory = new Map<string, (typeof productRows)[number]>();
    for (const product of productRows) {
      const categoryId = product.categoria_id;
      byNameAndCategory.set(productKey(categoryId, product.nombre), product);
      if (product.codigo_barras?.trim()) {
        const barcode = product.codigo_barras.trim();
        byBarcode.set(barcode, [...(byBarcode.get(barcode) ?? []), product]);
      }
    }

    const writes: Array<{
      fila: number;
      id: string;
      existing: (typeof productRows)[number] | undefined;
      targetStock?: number;
      payload: Record<string, string | number | boolean | null>;
    }> = [];
    const usedExisting = new Set<string>();
    const usedNewKeys = new Set<string>();
    const usedBarcodes = new Set<string>();

    for (const item of body.items) {
      const category = categoryByName.get(normalize(item.categoria));
      if (!category) {
        errors.push(`Fila ${item.fila}: no se pudo resolver la categoría "${item.categoria}".`);
        continue;
      }
      if (body.tipo === "venta" && item.precio === undefined) {
        errors.push(`Fila ${item.fila}: el precio es obligatorio para productos.`);
        continue;
      }
      if (item.stock !== undefined && !canAdjustStock) {
        errors.push(`Fila ${item.fila}: no tienes permiso para importar o ajustar stock.`);
        continue;
      }

      const barcode = item.codigo_barras?.trim() || "";
      if (barcode && usedBarcodes.has(barcode)) {
        errors.push(`Fila ${item.fila}: el código de barras aparece más de una vez en el archivo.`);
        continue;
      }
      const barcodeMatches = barcode ? byBarcode.get(barcode) ?? [] : [];
      if (barcodeMatches.length > 1) {
        errors.push(`Fila ${item.fila}: el código de barras ya está repetido en este negocio.`);
        continue;
      }
      const existing =
        barcodeMatches[0] ??
        byNameAndCategory.get(productKey(category.id, item.nombre));
      const key = productKey(category.id, item.nombre);
      const conflictingProduct = byNameAndCategory.get(key);
      if (conflictingProduct && conflictingProduct.id !== existing?.id) {
        errors.push(
          `Fila ${item.fila}: ya existe "${item.nombre}" en la categoría "${category.nombre}".`,
        );
        continue;
      }
      if (existing ? usedExisting.has(existing.id) : usedNewKeys.has(key)) {
        errors.push(`Fila ${item.fila}: este artículo aparece más de una vez en el archivo.`);
        continue;
      }
      if (existing) usedExisting.add(existing.id);
      else usedNewKeys.add(key);
      if (barcode) usedBarcodes.add(barcode);

      const id = existing?.id ?? crypto.randomUUID();
      const payload = {
        id,
        panaderia_id: ctx.panaderia.id,
        nombre: item.nombre,
        categoria_id: category.id,
        precio: body.tipo === "venta" ? item.precio! : 0,
        codigo_barras: barcode || existing?.codigo_barras || null,
        tipo: body.tipo,
        disponible: item.disponible ?? existing?.disponible ?? true,
        encargable:
          body.tipo === "venta" ? item.encargable ?? existing?.encargable ?? false : false,
        control_stock:
          item.control_stock ?? existing?.control_stock ?? body.tipo === "materia_prima",
        stock_minimo: item.stock_minimo ?? existing?.stock_minimo ?? 0,
        producible:
          body.tipo === "venta" ? item.producible ?? existing?.producible ?? false : false,
        pasa_cocina:
          body.tipo === "venta" ? item.pasa_cocina ?? existing?.pasa_cocina ?? true : false,
        codigo_barras_ean14:
          body.tipo === "materia_prima"
            ? item.codigo_barras_ean14 ?? existing?.codigo_barras_ean14 ?? null
            : existing?.codigo_barras_ean14 ?? null,
        precio_unitario:
          body.tipo === "materia_prima"
            ? item.precio_unitario ?? existing?.precio_unitario ?? null
            : existing?.precio_unitario ?? null,
        precio_presentacion:
          body.tipo === "materia_prima"
            ? item.precio_presentacion ?? existing?.precio_presentacion ?? null
            : existing?.precio_presentacion ?? null,
        unidad_base:
          body.tipo === "materia_prima"
            ? normalizeUnidad(item.unidad_base ?? existing?.unidad_base ?? "unidad")
            : existing?.unidad_base ?? "unidad",
        unidad_compra:
          body.tipo === "materia_prima"
            ? normalizeUnidad(item.unidad_compra ?? existing?.unidad_compra ?? "unidad")
            : existing?.unidad_compra ?? null,
        unidades_por_presentacion:
          body.tipo === "materia_prima"
            ? item.unidades_por_presentacion ?? existing?.unidades_por_presentacion ?? 1
            : existing?.unidades_por_presentacion ?? 1,
        factor_presentacion_base:
          body.tipo === "materia_prima"
            ? item.factor_presentacion_base ?? existing?.factor_presentacion_base ?? item.unidades_por_presentacion ?? existing?.unidades_por_presentacion ?? 1
            : existing?.factor_presentacion_base ?? 1,
        rendimiento_por_unidad:
          body.tipo === "venta"
            ? item.rendimiento_por_unidad ?? existing?.rendimiento_por_unidad ?? 1
            : existing?.rendimiento_por_unidad ?? 1,
        merma_porcentaje:
          body.tipo === "venta"
            ? item.merma_porcentaje ?? existing?.merma_porcentaje ?? 0
            : existing?.merma_porcentaje ?? 0,
        lote_controlado:
          body.tipo === "materia_prima"
            ? item.lote_controlado ?? (item.lote !== undefined || item.fecha_vencimiento !== undefined)
            : existing?.lote_controlado ?? false,
        orden: existing?.orden ?? 0,
        updated_at: new Date().toISOString(),
      };
      writes.push({
        fila: item.fila,
        id,
        existing,
        targetStock: item.stock,
        payload,
      });
    }

    if (writes.length > 0) {
      const { error } = await supabase
        .from("productos")
        .upsert(
          writes.map((write) => write.payload),
          { onConflict: "id" },
        );
      if (error) {
        return NextResponse.json(
          { error: `No se guardaron los artículos: ${error.message}` },
          { status: 400 },
        );
      }
    }

    if (body.tipo === "materia_prima") {
      const supplierByName = new Map(
        (existingSuppliers ?? []).map((supplier) => [normalize(supplier.nombre), supplier]),
      );

      for (const write of writes) {
        const item = body.items.find((row) => row.fila === write.fila);
        if (!item?.proveedor) continue;

        const supplierKey = normalize(item.proveedor);
        let supplier = supplierByName.get(supplierKey);
        if (!supplier) {
          const { data: created, error: supplierCreateError } = await supabase
            .from("proveedores")
            .insert({
              panaderia_id: ctx.panaderia.id,
              nombre: item.proveedor,
              activo: true,
            })
            .select("id, nombre")
            .single();
          if (supplierCreateError) {
            errors.push(`Fila ${write.fila}: no se pudo crear el proveedor: ${supplierCreateError.message}`);
            continue;
          }
          supplier = created;
          supplierByName.set(supplierKey, created);
        }

        const relationPayload = {
          panaderia_id: ctx.panaderia.id,
          proveedor_id: supplier.id,
          producto_id: write.id,
          codigo_catalogo: item.codigo_barras_ean13 ?? null,
          nombre_catalogo: item.nombre,
          codigo_barras_ean13: item.codigo_barras_ean13 ?? item.codigo_barras ?? null,
          codigo_barras_ean14: item.codigo_barras_ean14 ?? null,
          presentacion: item.unidad_compra ?? null,
          unidad_base: item.unidad_base ? normalizeUnidad(item.unidad_base) : null,
          unidad_compra: item.unidad_compra ? normalizeUnidad(item.unidad_compra) : null,
          unidades_por_presentacion: item.unidades_por_presentacion ?? 1,
          costo_unitario: item.precio_unitario ?? null,
          costo_presentacion: item.precio_presentacion ?? null,
          activo: true,
          preferido: true,
          updated_at: new Date().toISOString(),
        };
        const { error: relationError } = await supabase
          .from("proveedor_insumos")
          .upsert(relationPayload, { onConflict: "proveedor_id,producto_id" });
        if (relationError) {
          errors.push(`Fila ${write.fila}: no se pudo vincular el proveedor: ${relationError.message}`);
        }
      }
    }

    const stockWrites = writes.filter((write) => write.targetStock !== undefined);
    for (let start = 0; start < stockWrites.length; start += 20) {
      const batch = stockWrites.slice(start, start + 20);
      const stockResults = await Promise.all(
        batch.map(async (write) => {
          if (write.targetStock === undefined) return { write, error: null };
          const currentStock = Number(write.existing?.stock ?? 0);
          const delta = write.targetStock - currentStock;
          if (Math.abs(delta) < 0.0000001) return { write, error: null };
          const { error } = await supabase.rpc("ajustar_stock", {
            p_producto: write.id,
            p_cantidad: delta,
            p_tipo: "ajuste",
            p_notas: "Importación desde Excel",
          });
          return { write, error };
        }),
      );
      for (const { write, error } of stockResults) {
        if (error) {
          errors.push(`Fila ${write.fila}: no se pudo ajustar el stock: ${error.message}`);
        }
      }
    }

    return NextResponse.json({
      creados: writes.filter((write) => !write.existing).length,
      actualizados: writes.filter((write) => !!write.existing).length,
      categorias_creadas: categoriesToSave.filter(
        (category) => !existingCategories?.some((existing) => existing.id === category.id),
      ).length,
      categorias_actualizadas: categoriesToSave.filter((category) =>
        existingCategories?.some((existing) => existing.id === category.id),
      ).length,
      errores: errors,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "El contenido del archivo no es válido" }, { status: 400 });
    }
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "El contenido del archivo no es válido" }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : "No se pudo importar el catálogo";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
