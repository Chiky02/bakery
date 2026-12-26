import { requireFeature } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PedidosClient } from "./pedidos-client";
import type { Cliente, PedidoMayorista, Producto } from "@/types";

export default async function PedidosPage() {
  const { panaderia } = await requireFeature("pedidos");
  const supabase = await createClient();

  const [{ data: pedidos }, { data: clientes }, { data: productos }] = await Promise.all([
    supabase
      .from("pedidos_mayoristas")
      .select("*, clientes(id, nombre, cupo_credito, saldo_cartera), pedido_mayorista_items(*)")
      .eq("panaderia_id", panaderia.id)
      .order("created_at", { ascending: false })
      .limit(80),
    supabase
      .from("clientes")
      .select("*")
      .eq("panaderia_id", panaderia.id)
      .eq("activo", true)
      .order("nombre"),
    supabase
      .from("productos")
      .select("id, nombre, precio, venta_por_peso, unidad_peso, stock, stock_reservado, control_stock, disponible, tipo")
      .eq("panaderia_id", panaderia.id)
      .eq("disponible", true)
      .order("nombre"),
  ]);

  return (
    <PedidosClient
      initial={(pedidos as PedidoMayorista[]) ?? []}
      clientes={(clientes as Cliente[]) ?? []}
      productos={((productos as Producto[]) ?? []).filter((p) => (p.tipo ?? "venta") !== "materia_prima")}
    />
  );
}
