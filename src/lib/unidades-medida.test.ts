import { describe, expect, it } from "vitest";
import { normalizeUnidad, resolveUnidades, UNIDADES_MEDIDA_DEFAULT } from "./unidades-medida";

describe("resolveUnidades", () => {
  it("usa defaults si no hay custom", () => {
    expect(resolveUnidades(null)).toEqual([...UNIDADES_MEDIDA_DEFAULT]);
    expect(resolveUnidades([])).toEqual([...UNIDADES_MEDIDA_DEFAULT]);
  });

  it("deduplica aliases, mayúsculas y acentos", () => {
    expect(resolveUnidades([" Kg ", "kg", "kilogramo", "Bolsa", "Gramos"])).toEqual([
      "kg",
      "bolsa",
      "g",
    ]);
  });

  it("mantiene unidad base sin convertirla por alias", () => {
    expect(normalizeUnidad("litros")).toBe("litro");
    expect(normalizeUnidad("gramos")).toBe("g");
  });

  it("normaliza equivalencias conocidas", () => {
    expect(normalizeUnidad("KILOGRAMO")).toBe("kg");
    expect(normalizeUnidad("Lítros")).toBe("litro");
  });
});
