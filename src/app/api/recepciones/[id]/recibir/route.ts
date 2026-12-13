import { NextResponse } from "next/server";
import { requireApiAnyPermiso } from "@/lib/api-context";

/** Marca recepción como recibida e incrementa stock (idempotente vía RPC). */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const result = await requireApiAnyPermiso(["recepciones_crear"]);
  if (result instanceof NextResponse) return result;
  const { ctx, supabase } = result;
  const body = await request.json().catch(() => ({}));
  const cantidades = body?.cantidades as Array<{ item_id: string; cantidad: number }> | undefined;
  const { data: rec } = await supabase
    .from("recepciones")
    .select("id, estado")
    .eq("id", id)
    .eq("panaderia_id", ctx.panaderia.id)
    .maybeSingle();

  if (!rec) return NextResponse.json({ error: "No encontrada" }, { status: 404 });
  if (rec.estado === "recibida") {
    return NextResponse.json({ error: "Ya estaba recibida" }, { status: 400 });
  }

  if (cantidades?.length) {
    for (const entrada of cantidades) {
      if (!entrada.item_id || !Number.isFinite(entrada.cantidad) || entrada.cantidad < 0) {
        return NextResponse.json({ error: "Cantidad recibida inválida" }, { status: 400 });
      }
      const { error: updateError } = await supabase
        .from("recepcion_items")
        .update({ cantidad_recibida: entrada.cantidad })
        .eq("id", entrada.item_id)
        .eq("recepcion_id", id);
      if (updateError) {
        return NextResponse.json({ error: updateError.message }, { status: 400 });
      }
    }
  }

  const { error } = await supabase.rpc("recibir_recepcion", { p_recepcion: id });

  if (error) {
    if (/recibir_recepcion|function/i.test(error.message)) {
      // Fallback legacy con lock optimista
      const { data: claimed, error: claimErr } = await supabase
        .from("recepciones")
        .update({
          estado: "recibida",
          fecha_recepcion: new Date().toISOString().slice(0, 10),
          recibido_por: ctx.profile.id,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id)
        .eq("panaderia_id", ctx.panaderia.id)
        .neq("estado", "recibida")
        .select("id")
        .maybeSingle();

      if (claimErr) return NextResponse.json({ error: claimErr.message }, { status: 400 });
      if (!claimed) {
        return NextResponse.json({ error: "Ya estaba recibida" }, { status: 400 });
      }

      const { data: full } = await supabase
        .from("recepciones")
        .select("*, recepcion_items(*)")
        .eq("id", id)
        .single();

      for (const line of full?.recepcion_items ?? []) {
        const qtyInput = cantidades?.find((entrada) => entrada.item_id === line.id)?.cantidad;
        const qty = qtyInput !== undefined
          ? qtyInput
          : Number(line.cantidad_recibida ?? line.cantidad_pedida) || 0;
        let qtyBase = qty;
        let factor = 1;
        let relation = null;
        if (line.producto_id && qty > 0) {
          const { data: producto } = await supabase
            .from("productos")
            .select("id, nombre, unidad_base, unidad_compra, unidades_por_presentacion, factor_presentacion_base, codigo_barras, codigo_barras_ean14, lote_controlado")
            .eq("id", line.producto_id)
            .eq("panaderia_id", ctx.panaderia.id)
            .maybeSingle();
          if (producto?.lote_controlado && (!line.lote || !line.fecha_vencimiento)) {
            await supabase.from("recepciones").update({ estado: "pendiente" }).eq("id", id);
            return NextResponse.json({ error: `El insumo ${producto.nombre} requiere lote y vencimiento` }, { status: 400 });
          }
          if (line.proveedor_insumo_id) {
            const { data } = await supabase
              .from("proveedor_insumos")
              .select("*")
              .eq("id", line.proveedor_insumo_id)
              .maybeSingle();
            relation = data;
          }
          factor = line.unidad && producto?.unidad_base && line.unidad.toLowerCase() !== producto.unidad_base.toLowerCase()
            ? Number(relation?.unidades_por_presentacion ?? producto.factor_presentacion_base ?? producto.unidades_por_presentacion ?? 1)
            : 1;
          qtyBase = qty * factor;
        }
        await supabase
          .from("recepcion_items")
          .update({ cantidad_recibida: qty, cantidad_base: qtyBase })
          .eq("id", line.id);
        if (line.producto_id && qty > 0) {
          await supabase.rpc("ajustar_stock", {
            p_producto: line.producto_id,
            p_cantidad: qtyBase,
            p_tipo: "recepcion",
            p_referencia: id,
            p_notas: line.descripcion,
          });
          await supabase.from("insumo_lotes").insert({
            panaderia_id: ctx.panaderia.id,
            insumo_id: line.producto_id,
            recepcion_id: id,
            recepcion_item_id: line.id,
            proveedor_id: full?.proveedor_id ?? null,
            proveedor_insumo_id: line.proveedor_insumo_id ?? null,
            codigo_barras_ean13: relation?.codigo_barras_ean13 ?? null,
            codigo_barras_ean14: relation?.codigo_barras_ean14 ?? null,
            unidad_compra: relation?.unidad_compra ?? null,
            unidades_por_presentacion: Number(relation?.unidades_por_presentacion ?? factor),
            lote: line.lote || null,
            fecha_vencimiento: line.fecha_vencimiento || null,
            cantidad_inicial: qtyBase,
            cantidad_disponible: qtyBase,
            costo_unitario_base: qtyBase > 0 ? (Number(line.costo_unitario) || 0) / factor : 0,
          });
          await supabase
            .from("productos")
            .update({ control_stock: true })
            .eq("id", line.producto_id)
            .eq("panaderia_id", ctx.panaderia.id);
        }
      }
      const { data: itemsEstado } = await supabase
        .from("recepcion_items")
        .select("cantidad_pedida, cantidad_recibida")
        .eq("recepcion_id", id);
      const parcial = (itemsEstado ?? []).some(
        (item) => Number(item.cantidad_recibida ?? 0) < Number(item.cantidad_pedida ?? 0),
      );
      await supabase
        .from("recepciones")
        .update({ estado: parcial ? "parcial" : "recibida" })
        .eq("id", id)
        .eq("panaderia_id", ctx.panaderia.id);
      return NextResponse.json({ ok: true, parcial });
    }
    if (/Ya estaba recibida/i.test(error.message)) {
      return NextResponse.json({ error: "Ya estaba recibida" }, { status: 400 });
    }
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true });
}
