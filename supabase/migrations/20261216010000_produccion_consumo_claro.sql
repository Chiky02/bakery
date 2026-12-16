-- Producción clara:
-- 1) Un producto elaborado dentro de una receta usa primero su stock.
--    Solo si falta, se elabora el resto y ahí sí se descuenta su receta.
-- 2) Un número de consumo real reemplaza solo ese insumo.
-- 3) Si no hay lotes, igual se puede producir contra el stock.
-- 4) La vista previa usa estas mismas cuentas.

ALTER TABLE public.produccion_registros
  ADD COLUMN IF NOT EXISTS tandas NUMERIC;

COMMENT ON COLUMN public.produccion_registros.tandas IS
  'Cuántas veces se aplicó la receta. cantidad es lo que entró al stock.';

COMMENT ON COLUMN public.receta_items.cantidad_por_unidad IS
  'Cantidad del insumo, en su unidad de stock, por cada tanda del producto.';

CREATE OR REPLACE FUNCTION public.descontar_insumo_produccion(
  p_panaderia UUID,
  p_insumo UUID,
  p_cantidad NUMERIC,
  p_produccion UUID,
  p_nota TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_stock NUMERIC;
  v_nombre TEXT;
  v_unidad TEXT;
  v_remaining NUMERIC;
  v_lote RECORD;
  v_take NUMERIC;
BEGIN
  IF p_cantidad IS NULL OR p_cantidad <= 0 THEN
    RETURN;
  END IF;

  SELECT COALESCE(stock, 0), nombre, COALESCE(NULLIF(btrim(unidad_base), ''), 'unidad')
  INTO v_stock, v_nombre, v_unidad
  FROM public.productos
  WHERE id = p_insumo
    AND panaderia_id = p_panaderia
  FOR UPDATE;

  IF v_nombre IS NULL THEN
    RAISE EXCEPTION 'Insumo no encontrado';
  END IF;

  IF v_stock < p_cantidad THEN
    RAISE EXCEPTION 'No alcanza %: se necesitan % % y hay % %',
      v_nombre, p_cantidad, v_unidad, v_stock, v_unidad;
  END IF;

  PERFORM public.ajustar_stock(
    p_insumo,
    -p_cantidad,
    'produccion',
    p_produccion::text,
    p_nota
  );

  v_remaining := p_cantidad;
  FOR v_lote IN
    SELECT id, cantidad_disponible, costo_unitario_base
    FROM public.insumo_lotes
    WHERE panaderia_id = p_panaderia
      AND insumo_id = p_insumo
      AND cantidad_disponible > 0
      AND (fecha_vencimiento IS NULL OR fecha_vencimiento >= CURRENT_DATE)
    ORDER BY fecha_vencimiento ASC NULLS LAST, created_at ASC
    FOR UPDATE
  LOOP
    EXIT WHEN v_remaining <= 0;
    v_take := LEAST(v_remaining, v_lote.cantidad_disponible);
    UPDATE public.insumo_lotes
    SET cantidad_disponible = cantidad_disponible - v_take,
        updated_at = now()
    WHERE id = v_lote.id;
    INSERT INTO public.insumo_consumos (
      panaderia_id, produccion_id, insumo_id, lote_id, cantidad_base,
      costo_unitario_base, costo_total
    ) VALUES (
      p_panaderia, p_produccion, p_insumo, v_lote.id, v_take,
      COALESCE(v_lote.costo_unitario_base, 0),
      v_take * COALESCE(v_lote.costo_unitario_base, 0)
    );
    v_remaining := v_remaining - v_take;
  END LOOP;

  IF v_remaining > 0 THEN
    INSERT INTO public.insumo_consumos (
      panaderia_id, produccion_id, insumo_id, lote_id, cantidad_base,
      costo_unitario_base, costo_total
    ) VALUES (
      p_panaderia, p_produccion, p_insumo, NULL, v_remaining, 0, 0
    );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.consumir_producto_intermedio(
  p_panaderia UUID,
  p_producto_intermedio UUID,
  p_cantidad NUMERIC,
  p_produccion UUID,
  p_profundidad INTEGER DEFAULT 0
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prod RECORD;
  v_item RECORD;
  v_usar NUMERIC;
  v_fabricar NUMERIC;
  v_rendimiento NUMERIC;
  v_merma NUMERIC;
  v_tandas NUMERIC;
  v_need NUMERIC;
  v_tiene_receta BOOLEAN;
BEGIN
  IF p_profundidad > 20 THEN
    RAISE EXCEPTION 'La receta se llama a sí misma demasiadas veces';
  END IF;
  IF p_cantidad IS NULL OR p_cantidad <= 0 THEN
    RETURN;
  END IF;

  SELECT id, nombre, COALESCE(stock, 0) AS stock,
         COALESCE(NULLIF(rendimiento_por_unidad, 0), 1) AS rendimiento,
         COALESCE(merma_porcentaje, 0) AS merma,
         COALESCE(NULLIF(btrim(unidad_base), ''), 'unidad') AS unidad
  INTO v_prod
  FROM public.productos
  WHERE id = p_producto_intermedio
    AND panaderia_id = p_panaderia
  FOR UPDATE;

  IF v_prod.id IS NULL THEN
    RAISE EXCEPTION 'Producto elaborado no encontrado';
  END IF;

  v_usar := LEAST(GREATEST(v_prod.stock, 0), p_cantidad);
  v_fabricar := p_cantidad - v_usar;
  v_rendimiento := v_prod.rendimiento;
  v_merma := v_prod.merma;

  IF v_usar > 0 THEN
    PERFORM public.descontar_insumo_produccion(
      p_panaderia,
      p_producto_intermedio,
      v_usar,
      p_produccion,
      'Uso de producto ya elaborado'
    );
  END IF;

  IF v_fabricar <= 0 THEN
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.receta_items
    WHERE producto_id = p_producto_intermedio
      AND panaderia_id = p_panaderia
  ) INTO v_tiene_receta;

  IF NOT v_tiene_receta THEN
    RAISE EXCEPTION 'No alcanza %: hay % % y se necesitan % %. No tiene receta para elaborar el resto.',
      v_prod.nombre, v_prod.stock, v_prod.unidad, p_cantidad, v_prod.unidad;
  END IF;

  v_tandas := v_fabricar / v_rendimiento;

  FOR v_item IN
    SELECT ri.insumo_id, ri.cantidad_por_unidad,
           p.producible, p.tipo, p.nombre
    FROM public.receta_items ri
    JOIN public.productos p ON p.id = ri.insumo_id
    WHERE ri.producto_id = p_producto_intermedio
      AND ri.panaderia_id = p_panaderia
  LOOP
    v_need := v_item.cantidad_por_unidad * v_tandas * (1 + v_merma / 100);
    IF COALESCE(v_item.producible, false)
       OR COALESCE(v_item.tipo::text, 'venta') <> 'materia_prima' THEN
      PERFORM public.consumir_producto_intermedio(
        p_panaderia,
        v_item.insumo_id,
        v_need,
        p_produccion,
        p_profundidad + 1
      );
    ELSE
      PERFORM public.descontar_insumo_produccion(
        p_panaderia,
        v_item.insumo_id,
        v_need,
        p_produccion,
        'Para elaborar ' || v_prod.nombre
      );
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.registrar_produccion(
  p_producto UUID,
  p_cantidad NUMERIC,
  p_notas TEXT DEFAULT NULL,
  p_cantidad_real NUMERIC DEFAULT NULL,
  p_overrides JSONB DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prod RECORD;
  v_item RECORD;
  v_need NUMERIC;
  v_override NUMERIC;
  v_rend NUMERIC;
  v_teorico NUMERIC;
  v_real NUMERIC;
  v_real_guardado NUMERIC;
  v_modo TEXT;
  v_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado';
  END IF;
  IF p_cantidad IS NULL OR p_cantidad <= 0 OR p_cantidad > 100000 THEN
    RAISE EXCEPTION 'Cantidad inválida';
  END IF;

  SELECT id, panaderia_id, nombre, producible, tipo,
         COALESCE(NULLIF(rendimiento_por_unidad, 0), 1) AS rendimiento,
         COALESCE(merma_porcentaje, 0) AS merma,
         COALESCE(NULLIF(btrim(unidad_base), ''), 'unidad') AS unidad
  INTO v_prod
  FROM public.productos
  WHERE id = p_producto
  FOR UPDATE;

  IF v_prod.id IS NULL OR NOT public.is_member(v_prod.panaderia_id) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;
  IF NOT COALESCE(v_prod.producible, false)
     OR COALESCE(v_prod.tipo::text, 'venta') = 'materia_prima' THEN
    RAISE EXCEPTION 'El producto no se elabora en el local';
  END IF;
  IF NOT public.usuario_tiene_permiso(v_prod.panaderia_id, 'produccion_crear')
     AND NOT COALESCE((SELECT plataforma_admin FROM public.profiles WHERE id = auth.uid()), false) THEN
    RAISE EXCEPTION 'Sin permiso para registrar producción';
  END IF;

  v_rend := v_prod.rendimiento;
  v_teorico := p_cantidad * v_rend;
  v_real := COALESCE(p_cantidad_real, v_teorico);
  IF v_real <= 0 THEN
    RAISE EXCEPTION 'La cantidad que entra al stock debe ser mayor que cero';
  END IF;
  v_real_guardado := CASE
    WHEN p_cantidad_real IS NOT NULL AND abs(p_cantidad_real - v_teorico) > 0.0005
      THEN p_cantidad_real
    ELSE NULL
  END;
  v_modo := CASE
    WHEN p_overrides IS NOT NULL
     AND jsonb_typeof(p_overrides) = 'array'
     AND jsonb_array_length(p_overrides) > 0
      THEN 'real'
    ELSE 'receta'
  END;

  INSERT INTO public.produccion_registros (
    panaderia_id, producto_id, cantidad, tandas, cantidad_real, modo_consumo, notas, creado_por
  ) VALUES (
    v_prod.panaderia_id, p_producto, v_real, p_cantidad, v_real_guardado, v_modo,
    NULLIF(btrim(COALESCE(p_notas, '')), ''), auth.uid()
  )
  RETURNING id INTO v_id;

  UPDATE public.productos
  SET control_stock = true, updated_at = now()
  WHERE id = p_producto;

  PERFORM public.ajustar_stock(
    p_producto,
    v_real,
    'produccion', v_id::text,
    COALESCE(NULLIF(btrim(COALESCE(p_notas, '')), ''), 'Producción')
  );

  FOR v_item IN
    SELECT ri.insumo_id, ri.cantidad_por_unidad, p.producible, p.tipo
    FROM public.receta_items ri
    JOIN public.productos p ON p.id = ri.insumo_id
    WHERE ri.producto_id = p_producto
      AND ri.panaderia_id = v_prod.panaderia_id
  LOOP
    v_override := NULL;
    IF p_overrides IS NOT NULL AND jsonb_typeof(p_overrides) = 'array' THEN
      SELECT (elem->>'cantidad')::numeric
      INTO v_override
      FROM jsonb_array_elements(p_overrides) elem
      WHERE elem->>'insumo_id' = v_item.insumo_id::text
        AND (elem->>'cantidad')::numeric > 0
      LIMIT 1;
    END IF;

    IF v_override IS NOT NULL THEN
      v_need := v_override;
    ELSE
      v_need := v_item.cantidad_por_unidad * p_cantidad * (1 + v_prod.merma / 100);
    END IF;

    IF COALESCE(v_item.producible, false)
       OR COALESCE(v_item.tipo::text, 'venta') <> 'materia_prima' THEN
      PERFORM public.consumir_producto_intermedio(
        v_prod.panaderia_id, v_item.insumo_id, v_need, v_id, 1
      );
    ELSE
      PERFORM public.descontar_insumo_produccion(
        v_prod.panaderia_id, v_item.insumo_id, v_need, v_id, 'Consumo por producción'
      );
    END IF;
  END LOOP;

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.registrar_produccion_lote(
  p_items JSONB,
  p_notas TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_line JSONB;
  v_producto UUID;
  v_tandas NUMERIC;
  v_real NUMERIC;
  v_insumos JSONB;
  v_count INTEGER := 0;
  v_seen TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Agrega al menos un producto';
  END IF;
  IF jsonb_array_length(p_items) > 50 THEN
    RAISE EXCEPTION 'Máximo 50 productos por tanda';
  END IF;

  FOR v_line IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    v_producto := NULLIF(v_line->>'producto_id', '')::uuid;
    v_tandas := (v_line->>'cantidad')::numeric;
    v_real := NULLIF(v_line->>'cantidad_real', '')::numeric;
    v_insumos := v_line->'consumos_reales';
    IF v_insumos IS NULL OR jsonb_typeof(v_insumos) <> 'array' OR jsonb_array_length(v_insumos) = 0 THEN
      v_insumos := NULL;
    END IF;

    IF v_producto IS NULL OR v_tandas IS NULL OR v_tandas <= 0 THEN
      RAISE EXCEPTION 'Producto o cantidad inválida';
    END IF;
    IF v_producto::text = ANY (v_seen) THEN
      RAISE EXCEPTION 'No repitas el mismo producto en la tanda';
    END IF;
    v_seen := v_seen || v_producto::text;

    PERFORM public.registrar_produccion(v_producto, v_tandas, p_notas, v_real, v_insumos);
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

DROP FUNCTION IF EXISTS public.registrar_produccion(UUID, NUMERIC, TEXT, NUMERIC);

CREATE OR REPLACE FUNCTION public.preview_reservar_stock(
  p_insumo UUID,
  p_need NUMERIC
)
RETURNS NUMERIC
LANGUAGE plpgsql
AS $$
DECLARE
  v_disp NUMERIC;
  v_tomar NUMERIC;
BEGIN
  INSERT INTO produccion_preview_stock (insumo_id, disponible)
  SELECT p_insumo, COALESCE(stock, 0)
  FROM public.productos
  WHERE id = p_insumo
  ON CONFLICT (insumo_id) DO NOTHING;

  SELECT disponible INTO v_disp
  FROM produccion_preview_stock
  WHERE insumo_id = p_insumo
  FOR UPDATE;

  v_disp := COALESCE(v_disp, 0);
  v_tomar := LEAST(GREATEST(v_disp, 0), GREATEST(p_need, 0));
  UPDATE produccion_preview_stock
  SET disponible = disponible - v_tomar
  WHERE insumo_id = p_insumo;
  RETURN v_tomar;
END;
$$;

CREATE OR REPLACE FUNCTION public.expandir_preview_consumo(
  p_panaderia UUID,
  p_producto UUID,
  p_tandas NUMERIC,
  p_overrides JSONB,
  p_profundidad INTEGER,
  p_motivo TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_item RECORD;
  v_need NUMERIC;
  v_override NUMERIC;
  v_antes NUMERIC;
  v_tomar NUMERIC;
  v_fabricar NUMERIC;
  v_merma NUMERIC;
  v_tiene_receta BOOLEAN;
  v_rows JSONB := '[]'::jsonb;
  v_child JSONB;
BEGIN
  IF p_profundidad > 20 THEN
    RAISE EXCEPTION 'La receta se llama a sí misma demasiadas veces';
  END IF;

  FOR v_item IN
    SELECT ri.insumo_id, ri.cantidad_por_unidad,
           p.nombre, p.producible, p.tipo, COALESCE(p.stock, 0) AS stock,
           COALESCE(NULLIF(p.rendimiento_por_unidad, 0), 1) AS rendimiento,
           COALESCE(p.merma_porcentaje, 0) AS merma,
           COALESCE(NULLIF(btrim(p.unidad_base), ''), 'unidad') AS unidad
    FROM public.receta_items ri
    JOIN public.productos p ON p.id = ri.insumo_id
    WHERE ri.producto_id = p_producto
      AND ri.panaderia_id = p_panaderia
  LOOP
    v_override := NULL;
    IF p_profundidad = 0 AND p_overrides IS NOT NULL AND jsonb_typeof(p_overrides) = 'array' THEN
      SELECT (elem->>'cantidad')::numeric
      INTO v_override
      FROM jsonb_array_elements(p_overrides) elem
      WHERE elem->>'insumo_id' = v_item.insumo_id::text
        AND (elem->>'cantidad')::numeric > 0
      LIMIT 1;
    END IF;

    IF v_override IS NOT NULL THEN
      v_need := v_override;
    ELSE
      SELECT COALESCE(merma_porcentaje, 0) INTO v_merma
      FROM public.productos
      WHERE id = p_producto;
      v_need := v_item.cantidad_por_unidad * p_tandas * (1 + COALESCE(v_merma, 0) / 100);
    END IF;

    INSERT INTO produccion_preview_stock (insumo_id, disponible)
    VALUES (v_item.insumo_id, COALESCE(v_item.stock, 0))
    ON CONFLICT (insumo_id) DO NOTHING;
    SELECT disponible INTO v_antes
    FROM produccion_preview_stock
    WHERE insumo_id = v_item.insumo_id;
    v_tomar := public.preview_reservar_stock(v_item.insumo_id, v_need);

    IF COALESCE(v_item.producible, false)
       OR COALESCE(v_item.tipo::text, 'venta') <> 'materia_prima' THEN
      v_fabricar := GREATEST(v_need - v_tomar, 0);
      SELECT EXISTS (
        SELECT 1 FROM public.receta_items
        WHERE producto_id = v_item.insumo_id AND panaderia_id = p_panaderia
      ) INTO v_tiene_receta;

      v_rows := v_rows || jsonb_build_array(jsonb_build_object(
        'insumo_id', v_item.insumo_id,
        'nombre', v_item.nombre,
        'unidad', v_item.unidad,
        'necesario', v_need,
        'disponible', COALESCE(v_antes, 0),
        'desde_stock', v_tomar,
        'elaborado', CASE WHEN v_tiene_receta THEN v_fabricar ELSE 0 END,
        'faltante', CASE WHEN v_tiene_receta THEN 0 ELSE v_fabricar END,
        'motivo', p_motivo,
        'ajustado', v_override IS NOT NULL
      ));

      IF v_fabricar > 0 AND v_tiene_receta THEN
        v_child := public.expandir_preview_consumo(
          p_panaderia,
          v_item.insumo_id,
          v_fabricar / v_item.rendimiento,
          NULL,
          p_profundidad + 1,
          'Para elaborar ' || v_item.nombre
        );
        v_rows := v_rows || COALESCE(v_child, '[]'::jsonb);
      END IF;
    ELSE
      v_rows := v_rows || jsonb_build_array(jsonb_build_object(
        'insumo_id', v_item.insumo_id,
        'nombre', v_item.nombre,
        'unidad', v_item.unidad,
        'necesario', v_need,
        'disponible', COALESCE(v_antes, 0),
        'desde_stock', v_tomar,
        'elaborado', 0,
        'faltante', GREATEST(v_need - v_tomar, 0),
        'motivo', p_motivo,
        'ajustado', v_override IS NOT NULL
      ));
    END IF;
  END LOOP;

  RETURN v_rows;
END;
$$;

CREATE OR REPLACE FUNCTION public.previsualizar_produccion(p_items JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_line JSONB;
  v_producto UUID;
  v_prod RECORD;
  v_tandas NUMERIC;
  v_real NUMERIC;
  v_entra NUMERIC;
  v_insumos JSONB;
  v_out JSONB := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RETURN '[]'::jsonb;
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS produccion_preview_stock (
    insumo_id UUID PRIMARY KEY,
    disponible NUMERIC NOT NULL
  ) ON COMMIT DROP;
  DELETE FROM produccion_preview_stock;

  FOR v_line IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    v_producto := NULLIF(v_line->>'producto_id', '')::uuid;
    v_tandas := (v_line->>'cantidad')::numeric;
    v_real := NULLIF(v_line->>'cantidad_real', '')::numeric;
    v_insumos := v_line->'consumos_reales';
    IF v_producto IS NULL OR v_tandas IS NULL OR v_tandas <= 0 THEN
      CONTINUE;
    END IF;

    SELECT id, panaderia_id, nombre,
           COALESCE(NULLIF(rendimiento_por_unidad, 0), 1) AS rendimiento,
           COALESCE(NULLIF(btrim(unidad_base), ''), 'unidad') AS unidad
    INTO v_prod
    FROM public.productos
    WHERE id = v_producto;

    IF v_prod.id IS NULL OR NOT public.is_member(v_prod.panaderia_id) THEN
      RAISE EXCEPTION 'No autorizado';
    END IF;

    v_entra := COALESCE(v_real, v_tandas * v_prod.rendimiento);
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'producto_id', v_producto,
      'producto_nombre', v_prod.nombre,
      'unidad', v_prod.unidad,
      'tandas', v_tandas,
      'entra', v_entra,
      'consumos', public.expandir_preview_consumo(
        v_prod.panaderia_id, v_producto, v_tandas, v_insumos, 0, NULL
      )
    ));
  END LOOP;

  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION public.descontar_insumo_produccion(UUID, UUID, NUMERIC, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.consumir_producto_intermedio(UUID, UUID, NUMERIC, UUID, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.registrar_produccion(UUID, NUMERIC, TEXT, NUMERIC, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.registrar_produccion_lote(JSONB, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.preview_reservar_stock(UUID, NUMERIC) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.expandir_preview_consumo(UUID, UUID, NUMERIC, JSONB, INTEGER, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.previsualizar_produccion(JSONB) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.consumir_producto_intermedio(UUID, UUID, NUMERIC, UUID, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_produccion(UUID, NUMERIC, TEXT, NUMERIC, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_produccion_lote(JSONB, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.previsualizar_produccion(JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';
