import type { Cliente } from "@/types";

export function precioParaCliente(
  precioLista: number,
  cliente?: Pick<Cliente, "descuento_pct"> | null,
  precioEspecial?: number | null,
): number {
  if (precioEspecial != null && Number.isFinite(precioEspecial)) {
    return Math.max(0, Math.round(precioEspecial));
  }
  const desc = Math.min(100, Math.max(0, Number(cliente?.descuento_pct) || 0));
  return Math.max(0, Math.round((Number(precioLista) || 0) * (1 - desc / 100)));
}
