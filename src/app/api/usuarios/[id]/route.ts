import { NextResponse } from "next/server";
import { requireApiContext } from "@/lib/api-context";
import { hasPermiso } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import { getServiceClient } from "@/lib/supabase/admin";
import { z } from "zod";

const patchSchema = z.object({
  role_id: z.string().uuid().optional(),
  activo: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const result = await requireApiContext();
  if (result instanceof NextResponse) return result;
  const { ctx } = result;

  if (!ctx.plataformaAdmin && !hasPermiso("usuarios", ctx.permisos, ctx.rol)) {
    return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
  }

  const { id } = await params;

  try {
    const body = patchSchema.parse(await request.json());
    if (body.role_id === undefined && body.activo === undefined) {
      return NextResponse.json({ error: "Sin cambios" }, { status: 400 });
    }

    const supabase = await createClient();
    const { data: member } = await supabase
      .from("miembros")
      .select("id, user_id, panaderia_id, rol")
      .eq("id", id)
      .eq("panaderia_id", ctx.panaderia.id)
      .maybeSingle();

    if (!member) return NextResponse.json({ error: "Miembro no encontrado" }, { status: 404 });

    const updates: Record<string, unknown> = {};
    if (body.activo !== undefined) {
      if (ctx.plataformaAdmin) {
        const admin = getServiceClient();
        const { error: profileError } = await admin
          .from("profiles")
          .update({ activo: body.activo, ...(body.activo ? {} : { panaderia_activa_id: null }) })
          .eq("id", member.user_id);
        if (profileError) return NextResponse.json({ error: profileError.message }, { status: 400 });
      }
      updates.activo = body.activo;
    }

    if (!ctx.plataformaAdmin && body.activo === false && member.rol === "dueno") {
      return NextResponse.json({ error: "No puedes desactivar al dueño del local" }, { status: 403 });
    }

    if (member.user_id === ctx.profile.id) {
      return NextResponse.json({ error: "No puedes desactivar o cambiar tu propia cuenta desde aquí" }, { status: 400 });
    }

    if (body.role_id) {
      const { data: role } = await supabase
        .from("roles")
        .select("id, rol_base, activo")
        .eq("id", body.role_id)
        .eq("panaderia_id", ctx.panaderia.id)
        .maybeSingle();

      if (!role || !role.activo) {
        return NextResponse.json({ error: "Rol inválido" }, { status: 400 });
      }
      updates.role_id = role.id;
      if (!ctx.plataformaAdmin && role.rol_base === "dueno") {
        return NextResponse.json({ error: "Solo el administrador de plataforma puede asignar el rol Dueño" }, { status: 403 });
      }
      updates.rol = role.rol_base;
    }

    const { error } = await supabase.from("miembros").update(updates).eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  }
}
