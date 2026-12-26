import { describe, expect, it } from "vitest";
import { formatCantidad, lineSubtotal, normalizeSaleQty, stockDisponible } from "./venta-cantidad";

describe("venta por peso", () => {
  it("acepta peso con tres decimales", () => {
    expect(normalizeSaleQty(0.375, true)).toBe(0.375);
    expect(normalizeSaleQty(1.2345, true)).toBe(1.235);
  });

  it("exige unidades enteras si no es peso", () => {
    expect(normalizeSaleQty(2.9, false)).toBe(2);
    expect(normalizeSaleQty(0.4, false)).toBeNull();
  });

  it("redondea el subtotal en pesos", () => {
    expect(lineSubtotal(8000, 0.375)).toBe(3000);
  });

  it("descuenta lo reservado del stock vendible", () => {
    expect(stockDisponible(10, 3)).toBe(7);
  });

  it("muestra el peso en el ticket", () => {
    expect(formatCantidad(0.35, true, "kg")).toBe("0,35 kg");
  });
});
