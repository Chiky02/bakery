const ALIASES: Record<string, string> = {
  u: "unidad",
  un: "unidad",
  unidades: "unidad",
  und: "unidad",
  kilo: "kg",
  kilos: "kg",
  kilogramo: "kg",
  kilogramos: "kg",
  gramo: "g",
  gramos: "g",
  gr: "g",
  l: "litro",
  litros: "litro",
  lt: "litro",
  mililitro: "ml",
  mililitros: "ml",
  libras: "libra",
  lb: "libra",
  lbs: "libra",
  cajas: "caja",
  paquetes: "paquete",
  paquetesa: "paquete",
  bultos: "bulto",
};

export function normalizeUnidad(value: string): string {
  const normalized = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  return ALIASES[normalized] ?? normalized;
}

/** Unidades de medida por defecto (recepciones / insumos). */
export const UNIDADES_MEDIDA_DEFAULT = [
  "unidad",
  "kg",
  "g",
  "litro",
  "ml",
  "libra",
  "paquete",
  "caja",
  "docena",
] as const;

export function resolveUnidades(custom?: string[] | null): string[] {
  const list = (custom ?? []).map((u) => u.trim()).filter(Boolean);
  if (list.length === 0) return [...UNIDADES_MEDIDA_DEFAULT];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of list) {
    const key = normalizeUnidad(u);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}
