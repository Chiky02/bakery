/** Cantidad de venta: unidades enteras o peso con 3 decimales. */
export function normalizeSaleQty(cantidad: number, porPeso: boolean): number | null {
  if (!Number.isFinite(cantidad) || cantidad <= 0) return null;
  if (porPeso) {
    const qty = Math.round(cantidad * 1000) / 1000;
    return qty > 0 ? qty : null;
  }
  const qty = Math.floor(cantidad);
  return qty >= 1 ? qty : null;
}

export function lineSubtotal(precio: number, cantidad: number): number {
  return Math.round((Number(precio) || 0) * cantidad);
}

export function formatCantidad(cantidad: number, porPeso?: boolean, unidad = "kg"): string {
  const n = Number(cantidad) || 0;
  if (porPeso || !Number.isInteger(n)) {
    return `${n.toLocaleString("es-CO", { maximumFractionDigits: 3 })} ${porPeso ? unidad : ""}`.trim();
  }
  return String(n);
}

export function stockDisponible(stock?: number | null, reservado?: number | null): number {
  return Math.max(0, (Number(stock) || 0) - (Number(reservado) || 0));
}
