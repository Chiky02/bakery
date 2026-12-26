import { requireFeature } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { CarteraClient } from "./cartera-client";
import type { CarteraMovimiento, Cliente } from "@/types";

export default async function CarteraPage() {
  const { panaderia } = await requireFeature("cartera");
  const supabase = await createClient();

  const [{ data: clientes }, { data: movs }] = await Promise.all([
    supabase
      .from("clientes")
      .select("*")
      .eq("panaderia_id", panaderia.id)
      .eq("activo", true)
      .order("nombre"),
    supabase
      .from("cartera_movimientos")
      .select("*")
      .eq("panaderia_id", panaderia.id)
      .order("created_at", { ascending: false })
      .limit(120),
  ]);

  return (
    <CarteraClient
      clientes={(clientes as Cliente[]) ?? []}
      movimientos={(movs as CarteraMovimiento[]) ?? []}
    />
  );
}
