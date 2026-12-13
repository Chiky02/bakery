-- Normaliza aliases históricos de unidades para evitar duplicados y errores de conversión.

CREATE OR REPLACE FUNCTION public.normalizar_unidad(value TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE regexp_replace(lower(translate(COALESCE(value, ''), 'áéíóúñüÁÉÍÓÚÑÜ', 'aeiounuaeiounu')), '[^a-z0-9]', '', 'g')
    WHEN 'u' THEN 'unidad'
    WHEN 'un' THEN 'unidad'
    WHEN 'und' THEN 'unidad'
    WHEN 'unidades' THEN 'unidad'
    WHEN 'kilo' THEN 'kg'
    WHEN 'kilos' THEN 'kg'
    WHEN 'kilogramo' THEN 'kg'
    WHEN 'kilogramos' THEN 'kg'
    WHEN 'gr' THEN 'g'
    WHEN 'gramo' THEN 'g'
    WHEN 'gramos' THEN 'g'
    WHEN 'l' THEN 'litro'
    WHEN 'lt' THEN 'litro'
    WHEN 'litros' THEN 'litro'
    WHEN 'mililitro' THEN 'ml'
    WHEN 'mililitros' THEN 'ml'
    WHEN 'lb' THEN 'libra'
    WHEN 'lbs' THEN 'libra'
    WHEN 'libras' THEN 'libra'
    WHEN 'cajas' THEN 'caja'
    WHEN 'paquetes' THEN 'paquete'
    WHEN 'bultos' THEN 'bulto'
    ELSE regexp_replace(lower(translate(COALESCE(value, ''), 'áéíóúñüÁÉÍÓÚÑÜ', 'aeiounuaeiounu')), '[^a-z0-9]', '', 'g')
  END;
$$;

UPDATE public.panaderias
SET unidades_medida = (
  SELECT COALESCE(array_agg(DISTINCT public.normalizar_unidad(unidad) ORDER BY public.normalizar_unidad(unidad)), ARRAY[]::text[])
  FROM unnest(COALESCE(unidades_medida, ARRAY[]::text[])) AS unidad
  WHERE public.normalizar_unidad(unidad) <> ''
);

UPDATE public.productos
SET unidad_base = COALESCE(NULLIF(public.normalizar_unidad(unidad_base), ''), 'unidad'),
    unidad_compra = NULLIF(public.normalizar_unidad(unidad_compra), '');

UPDATE public.proveedor_insumos
SET unidad_base = NULLIF(public.normalizar_unidad(unidad_base), ''),
    unidad_compra = NULLIF(public.normalizar_unidad(unidad_compra), '');

NOTIFY pgrst, 'reload schema';
