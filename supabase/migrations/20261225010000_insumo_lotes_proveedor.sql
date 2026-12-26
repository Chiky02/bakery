-- La migración 20261212010000 se aplicó y después se le agregaron columnas.
-- CREATE TABLE IF NOT EXISTS no las creó en bases que ya tenían insumo_lotes.
-- Sin proveedor_id, PostgREST no puede unir lotes con proveedores.

ALTER TABLE public.insumo_lotes
  ADD COLUMN IF NOT EXISTS proveedor_id UUID,
  ADD COLUMN IF NOT EXISTS proveedor_insumo_id UUID,
  ADD COLUMN IF NOT EXISTS codigo_barras_ean13 TEXT,
  ADD COLUMN IF NOT EXISTS codigo_barras_ean14 TEXT,
  ADD COLUMN IF NOT EXISTS unidad_compra TEXT,
  ADD COLUMN IF NOT EXISTS unidades_por_presentacion NUMERIC(12, 3) NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'insumo_lotes_proveedor_id_fkey'
  ) THEN
    ALTER TABLE public.insumo_lotes
      ADD CONSTRAINT insumo_lotes_proveedor_id_fkey
      FOREIGN KEY (proveedor_id) REFERENCES public.proveedores(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'insumo_lotes_proveedor_insumo_id_fkey'
  ) THEN
    ALTER TABLE public.insumo_lotes
      ADD CONSTRAINT insumo_lotes_proveedor_insumo_id_fkey
      FOREIGN KEY (proveedor_insumo_id) REFERENCES public.proveedor_insumos(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'insumo_lotes_identidad_key'
  ) THEN
    ALTER TABLE public.insumo_lotes
      ADD CONSTRAINT insumo_lotes_identidad_key
      UNIQUE NULLS NOT DISTINCT (
        panaderia_id, insumo_id, proveedor_id, codigo_barras_ean13,
        codigo_barras_ean14, lote, fecha_vencimiento
      );
  END IF;
END $$;

-- El ajuste por lote necesita p_lote_id. La función publicada quedó en la firma anterior.
CREATE OR REPLACE FUNCTION public.ajustar_stock(
  p_producto UUID,
  p_cantidad NUMERIC,
  p_tipo TEXT,
  p_referencia TEXT DEFAULT NULL,
  p_notas TEXT DEFAULT NULL,
  p_lote_id UUID DEFAULT NULL
)
RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pan UUID;
  v_stock NUMERIC;
  v_control BOOLEAN;
  v_nombre TEXT;
  v_admin BOOLEAN;
  v_lote RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado';
  END IF;

  SELECT panaderia_id, stock, control_stock, nombre
  INTO v_pan, v_stock, v_control, v_nombre
  FROM public.productos
  WHERE id = p_producto
  FOR UPDATE;

  IF v_pan IS NULL OR NOT public.is_member(v_pan) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;

  SELECT COALESCE(plataforma_admin, false) INTO v_admin
  FROM public.profiles WHERE id = auth.uid();

  IF p_tipo IN ('entrada', 'ajuste') THEN
    IF NOT v_admin AND NOT public.usuario_tiene_permiso(v_pan, 'inventario_ajustar') THEN
      RAISE EXCEPTION 'sin permiso para ajustar stock';
    END IF;
  ELSIF p_tipo = 'venta' THEN
    IF p_cantidad >= 0 THEN RAISE EXCEPTION 'la venta solo descuenta stock'; END IF;
  ELSIF p_tipo = 'anulacion' THEN
    IF p_cantidad <= 0 THEN RAISE EXCEPTION 'la anulación solo devuelve stock'; END IF;
  ELSIF p_tipo = 'recepcion' THEN
    IF p_cantidad <= 0 THEN RAISE EXCEPTION 'la recepción solo aumenta stock'; END IF;
  ELSIF p_tipo IN ('produccion', 'consumo', 'produccion_anulacion') THEN
    IF NOT v_admin AND NOT public.usuario_tiene_permiso(v_pan, 'produccion_crear') THEN
      RAISE EXCEPTION 'Sin permiso para modificar stock por producción';
    END IF;
  ELSE
    RAISE EXCEPTION 'tipo de movimiento no permitido';
  END IF;

  v_stock := COALESCE(v_stock, 0) + p_cantidad;
  IF v_stock < 0 THEN
    IF COALESCE(v_control, false) THEN
      RAISE EXCEPTION 'Stock insuficiente para %', COALESCE(v_nombre, 'producto');
    END IF;
    v_stock := 0;
  END IF;

  IF p_lote_id IS NOT NULL THEN
    SELECT id, panaderia_id, insumo_id, cantidad_disponible
    INTO v_lote
    FROM public.insumo_lotes
    WHERE id = p_lote_id
    FOR UPDATE;
    IF v_lote.id IS NULL
       OR v_lote.panaderia_id <> v_pan
       OR v_lote.insumo_id <> p_producto THEN
      RAISE EXCEPTION 'Lote no pertenece al insumo';
    END IF;
    IF p_cantidad < 0 AND v_lote.cantidad_disponible < ABS(p_cantidad) THEN
      RAISE EXCEPTION 'Stock insuficiente en el lote';
    END IF;
    IF p_cantidad < 0 THEN
      UPDATE public.insumo_lotes
      SET cantidad_disponible = cantidad_disponible + p_cantidad,
          updated_at = now()
      WHERE id = p_lote_id;
    ELSE
      UPDATE public.insumo_lotes
      SET cantidad_disponible = cantidad_disponible + p_cantidad,
          cantidad_inicial = GREATEST(cantidad_inicial, cantidad_disponible + p_cantidad),
          updated_at = now()
      WHERE id = p_lote_id;
    END IF;
  END IF;

  PERFORM set_config('sissa.stock_write', 'on', true);

  UPDATE public.productos
  SET stock = v_stock,
      disponible = CASE
        WHEN control_stock AND v_stock <= 0 THEN false
        WHEN control_stock AND v_stock > 0 THEN true
        ELSE disponible
      END,
      updated_at = now()
  WHERE id = p_producto;

  INSERT INTO public.stock_movimientos (
    panaderia_id, producto_id, tipo, cantidad, stock_despues,
    referencia, notas, creado_por
  ) VALUES (
    v_pan, p_producto, p_tipo, p_cantidad, v_stock,
    p_referencia, p_notas, auth.uid()
  );

  RETURN v_stock;
END;
$$;

DROP FUNCTION IF EXISTS public.ajustar_stock(UUID, NUMERIC, TEXT, TEXT, TEXT);

REVOKE ALL ON FUNCTION public.ajustar_stock(UUID, NUMERIC, TEXT, TEXT, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ajustar_stock(UUID, NUMERIC, TEXT, TEXT, TEXT, UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
