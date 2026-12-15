import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiFeature } from "@/lib/api-context";
import { hasPermiso } from "@/lib/permissions";

const itemSchema = z.object({
  producto_id: z.string().uuid(),
  cantidad: z.number().positive().max(100_000),
  cantidad_real: z.number().positive().max(100_000).optional(),
  consumos_reales: z.array(z.object({
    insumo_id: z.string().uuid(),
    cantidad: z.number().positive().max(1_000_000),
  })).max(40).optional(),
});

const crearSchema = z.object({
  notas: z.string().max(500).optional().nullable(),
  items: z.array(itemSchema).min(1).max(50),
});

/** Historial + productos elaborables del local. */
export async function GET() {
  const result = await requireApiFeature("produccion");
  if (result instanceof NextResponse) return result;
  const { ctx, supabase } = result;

  const [
    { data: registros, error: regErr },
    { data: productos, error: prodErr },
    { data: recetas, error: recetasErr },
    { data: insumoCatalogo, error: insumosErr },
  ] = await Promise.all([
      supabase
        .from("produccion_registros")
        .select("id, producto_id, cantidad, cantidad_real, modo_consumo, notas, costo_total, creado_por, created_at, anulado, anulado_at, nota_anulacion, productos(nombre)")
        .eq("panaderia_id", ctx.panaderia.id)
        .order("created_at", { ascending: false })
        .limit(80),
      supabase
        .from("productos")
        .select("id, nombre, stock, control_stock, producible, tipo, unidad_base, rendimiento_por_unidad, merma_porcentaje")
        .eq("panaderia_id", ctx.panaderia.id)
        .eq("producible", true)
        .order("nombre"),
      supabase
        .from("receta_items")
        .select("producto_id, insumo_id, cantidad_por_unidad")
        .eq("panaderia_id", ctx.panaderia.id),
      supabase
        .from("productos")
        .select("id, nombre, unidad_base, producible")
        .eq("panaderia_id", ctx.panaderia.id)
        .eq("tipo", "materia_prima"),
    ]);

  if (regErr) return NextResponse.json({ error: regErr.message }, { status: 400 });
  if (prodErr) return NextResponse.json({ error: prodErr.message }, { status: 400 });
  if (recetasErr) return NextResponse.json({ error: recetasErr.message }, { status: 400 });
  if (insumosErr) return NextResponse.json({ error: insumosErr.message }, { status: 400 });

  const insumosById = new Map((insumoCatalogo ?? []).map((insumo) => [insumo.id, insumo]));
  const recetaByProducto = new Map<string, Array<Record<string, unknown>>>();
  for (const receta of recetas ?? []) {
    const list = recetaByProducto.get(receta.producto_id) ?? [];
    const insumo = insumosById.get(receta.insumo_id);
    list.push({
      insumo_id: receta.insumo_id,
      cantidad_por_unidad: receta.cantidad_por_unidad,
      insumo_nombre: insumo?.nombre ?? "Insumo",
      unidad_base: insumo?.unidad_base ?? "unidad",
    });
    recetaByProducto.set(receta.producto_id, list);
  }

  const recetaCounts = new Map<string, number>();
  for (const receta of recetas ?? []) {
    recetaCounts.set(receta.producto_id, (recetaCounts.get(receta.producto_id) ?? 0) + 1);
  }

  return NextResponse.json({
    registros: registros ?? [],
    productos: (productos ?? [])
      .filter((p) => (p.tipo ?? "venta") !== "materia_prima")
      .map((p) => ({
        ...p,
        receta_count: recetaCounts.get(p.id) ?? 0,
        receta_items: recetaByProducto.get(p.id) ?? [],
      })),
    puede_registrar: hasPermiso("produccion_crear", ctx.permisos, ctx.rol),
    puede_recetas: hasPermiso("produccion_recetas", ctx.permisos, ctx.rol),
  });
}

/** Registra una tanda: sube stock del producto y descuenta la receta si existe. */
export async function POST(request: Request) {
  const result = await requireApiFeature("produccion");
  if (result instanceof NextResponse) return result;
  const { ctx, supabase } = result;

  if (!hasPermiso("produccion_crear", ctx.permisos, ctx.rol)) {
    return NextResponse.json(
      { error: "No tienes permiso para registrar producción" },
      { status: 403 },
    );
  }

  let body: z.infer<typeof crearSchema>;
  try {
    body = crearSchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  }

  const ids = body.items.map((i) => i.producto_id);
  if (new Set(ids).size !== ids.length) {
    return NextResponse.json(
      { error: "No repitas el mismo producto. Suma la cantidad en una sola línea." },
      { status: 400 },
    );
  }

  const notas = body.notas?.trim() || null;
  const rpcItems = body.items.map((item) => {
    const original = item as typeof item & {
      cantidad_real?: number;
      consumos_reales?: Array<{ insumo_id: string; cantidad: number }>;
    };
    return {
      producto_id: original.producto_id,
      cantidad: original.cantidad,
      ...(original.cantidad_real ? { cantidad_real: original.cantidad_real } : {}),
      ...(original.consumos_reales?.length
        ? { consumos_reales: original.consumos_reales }
        : {}),
    };
  });

  const { data, error } = await supabase.rpc("registrar_produccion_lote", {
    p_items: rpcItems,
    p_notas: notas,
  });

  if (error) {
    const msg = error.message ?? "No se pudo registrar";
    const status = /sin permiso|no autorizado|no autenticado/i.test(msg)
      ? 403
      : /insuficiente|no se elabora|inválid|repet/i.test(msg)
        ? 409
        : 400;
    return NextResponse.json({ error: msg }, { status });
  }

  return NextResponse.json({ ok: true, cantidad: data ?? body.items.length });
}
