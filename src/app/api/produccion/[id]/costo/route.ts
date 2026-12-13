import { NextResponse } from "next/server";
import { requireApiFeature } from "@/lib/api-context";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const result = await requireApiFeature("produccion");
  if (result instanceof NextResponse) return result;
  const { ctx, supabase } = result;

  const { data: consumos, error } = await supabase
    .from("insumo_consumos")
    .select("cantidad_base, costo_unitario_base, costo_total, insumo_id")
    .eq("panaderia_id", ctx.panaderia.id)
    .eq("produccion_id", id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const items = consumos ?? [];
  const costoTotal = items.reduce((sum, item) => sum + Number(item.costo_total ?? 0), 0);
  return NextResponse.json({ data: { costo_total: costoTotal, items } });
}
