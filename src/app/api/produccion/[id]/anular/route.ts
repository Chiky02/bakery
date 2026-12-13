import { NextResponse } from "next/server";
import { requireApiFeature } from "@/lib/api-context";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const result = await requireApiFeature("produccion");
  if (result instanceof NextResponse) return result;
  const { supabase } = result;

  const body = await request.json().catch(() => ({}));
  const nota = typeof body.nota === "string" ? body.nota.trim() : null;
  const { error } = await supabase.rpc("anular_produccion", {
    p_produccion: id,
    p_nota: nota,
  });

  if (error) {
    const status = /sin permiso|no autenticado|no autorizado/i.test(error.message) ? 403 : 400;
    return NextResponse.json({ error: error.message }, { status });
  }

  return NextResponse.json({ ok: true });
}
