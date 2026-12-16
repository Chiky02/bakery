import { NextResponse } from "next/server";
import { z } from "zod";
import { requireApiFeature } from "@/lib/api-context";

const itemSchema = z.object({
  producto_id: z.string().uuid(),
  cantidad: z.number().positive().max(100_000),
  cantidad_real: z.number().positive().max(100_000).optional(),
  consumos_reales: z
    .array(
      z.object({
        insumo_id: z.string().uuid(),
        cantidad: z.number().positive().max(1_000_000),
      }),
    )
    .max(40)
    .optional(),
});

const schema = z.object({
  items: z.array(itemSchema).max(50),
});

/** Misma cuenta que el registro, sin mover stock. */
export async function POST(request: Request) {
  const result = await requireApiFeature("produccion");
  if (result instanceof NextResponse) return result;
  const { supabase } = result;

  let body: z.infer<typeof schema>;
  try {
    body = schema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  }

  const { data, error } = await supabase.rpc("previsualizar_produccion", {
    p_items: body.items,
  });

  if (error) {
    return NextResponse.json({ error: error.message ?? "No se pudo calcular" }, { status: 400 });
  }

  const lineas = typeof data === "string" ? JSON.parse(data) : (data ?? []);
  return NextResponse.json({ lineas });
}
