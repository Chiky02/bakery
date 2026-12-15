-- Costo de producción: cada consumo recalcula el costo total de la producción (incluye intermedios)
-- y el costo unitario del producto producido. Se basa en costo_total de insumo_consumos
-- (precio de llegada de los lotes), no en precio_unitario.

-- insumo_consumos pudo crearse con una versión incompleta en la base remota.
ALTER TABLE public.insumo_consumos
  ADD COLUMN IF NOT EXISTS cantidad_base NUMERIC(14, 3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS costo_unitario_base NUMERIC(14, 3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS costo_total NUMERIC(14, 3) NOT NULL DEFAULT 0;

UPDATE public.insumo_consumos
SET costo_total = ROUND(cantidad_base * costo_unitario_base, 3)
WHERE costo_total = 0 AND costo_unitario_base > 0;

ALTER TABLE public.produccion_registros
  ADD COLUMN IF NOT EXISTS costo_total NUMERIC(14, 3) NOT NULL DEFAULT 0;

ALTER TABLE public.productos
  ADD COLUMN IF NOT EXISTS costo_unitario_produccion NUMERIC(14, 3);

CREATE OR REPLACE FUNCTION public.recalcular_costo_produccion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_produccion UUID := COALESCE(NEW.produccion_id, OLD.produccion_id);
  v_total NUMERIC;
  v_cantidad NUMERIC;
  v_producto UUID;
BEGIN
  IF v_produccion IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(SUM(costo_total), 0)
  INTO v_total
  FROM public.insumo_consumos
  WHERE produccion_id = v_produccion;

  UPDATE public.produccion_registros
  SET costo_total = v_total
  WHERE id = v_produccion
  RETURNING cantidad, producto_id INTO v_cantidad, v_producto;

  IF FOUND AND COALESCE(v_cantidad, 0) > 0 THEN
    UPDATE public.productos
    SET costo_unitario_produccion = ROUND(v_total / v_cantidad, 3)
    WHERE id = v_producto;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_recalcular_costo_produccion ON public.insumo_consumos;
CREATE TRIGGER trg_recalcular_costo_produccion
  AFTER INSERT OR UPDATE OR DELETE ON public.insumo_consumos
  FOR EACH ROW EXECUTE FUNCTION public.recalcular_costo_produccion();

-- Backfill de producciones existentes.
UPDATE public.produccion_registros pr
SET costo_total = sub.total
FROM (
  SELECT produccion_id, COALESCE(SUM(costo_total), 0) AS total
  FROM public.insumo_consumos
  GROUP BY produccion_id
) sub
WHERE sub.produccion_id = pr.id;

UPDATE public.productos p
SET costo_unitario_produccion = ROUND(last.costo_total / last.cantidad, 3)
FROM (
  SELECT DISTINCT ON (producto_id) producto_id, costo_total, cantidad
  FROM public.produccion_registros
  WHERE cantidad > 0
  ORDER BY producto_id, created_at DESC
) last
WHERE last.producto_id = p.id;
