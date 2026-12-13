import { NextResponse } from "next/server";
import { requireApiFeature } from "@/lib/api-context";

export async function GET() {
  const result = await requireApiFeature("inventario");
  if (result instanceof NextResponse) return result;
  const { ctx, supabase } = result;

  const { data, error } = await supabase
    .from("insumo_lotes")
    .select("id, insumo_id, lote, fecha_vencimiento, cantidad_disponible, costo_unitario_base, unidad_compra")
    .eq("panaderia_id", ctx.panaderia.id)
    .gt("cantidad_disponible", 0)
    .order("fecha_vencimiento", { ascending: true, nullsFirst: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ data: data ?? [] });
}
