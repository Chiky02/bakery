-- Consumo recursivo: los productos elaborados usados en recetas bajan su stock
-- y, si tienen receta propia, tambien consumen sus materias primas.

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
  v_need NUMERIC;
  v_lote RECORD;
  v_remaining NUMERIC;
  v_take NUMERIC;
BEGIN
  IF p_profundidad > 20 THEN
    RAISE EXCEPTION 'Dependencia recursiva excesiva';
  END IF;

  SELECT id, panaderia_id, stock, nombre, producible, unidad_base
  INTO v_prod
  FROM public.productos
  WHERE id = p_producto_intermedio
    AND panaderia_id = p_panaderia
  FOR UPDATE;

  IF v_prod.id IS NULL THEN
    RAISE EXCEPTION 'Producto intermedio no encontrado';
  END IF;

  IF COALESCE(v_prod.stock, 0) < p_cantidad THEN
    RAISE EXCEPTION 'Stock insuficiente de % (hace falta %)', v_prod.nombre, p_cantidad;
  END IF;

  PERFORM public.ajustar_stock(
    p_producto_intermedio,
    -p_cantidad,
    'produccion',
    p_produccion::text,
    'Uso como insumo producido'
  );

  v_remaining := p_cantidad;
  FOR v_lote IN
    SELECT id, cantidad_disponible, costo_unitario_base
    FROM public.insumo_lotes
    WHERE panaderia_id = p_panaderia
      AND insumo_id = p_producto_intermedio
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
      p_panaderia, p_produccion, p_producto_intermedio, v_lote.id, v_take,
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
      p_panaderia, p_produccion, p_producto_intermedio, NULL, v_remaining, 0, 0
    );
  END IF;

  FOR v_item IN
    SELECT ri.insumo_id, ri.cantidad_por_unidad,
           p.producible, p.tipo, p.stock, p.nombre
    FROM public.receta_items ri
    JOIN public.productos p ON p.id = ri.insumo_id
    WHERE ri.producto_id = p_producto_intermedio
      AND ri.panaderia_id = p_panaderia
  LOOP
    v_need := v_item.cantidad_por_unidad * p_cantidad;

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
      IF COALESCE(v_item.stock, 0) < v_need THEN
        RAISE EXCEPTION 'Stock insuficiente de % (hace falta %)', v_item.nombre, v_need;
      END IF;

      PERFORM public.ajustar_stock(
        v_item.insumo_id,
        -v_need,
        'produccion',
        p_produccion::text,
        'Consumo recursivo por producto intermedio'
      );

      v_remaining := v_need;
      FOR v_lote IN
        SELECT id, cantidad_disponible, costo_unitario_base
        FROM public.insumo_lotes
        WHERE panaderia_id = p_panaderia
          AND insumo_id = v_item.insumo_id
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
          p_panaderia, p_produccion, v_item.insumo_id, v_lote.id, v_take,
          COALESCE(v_lote.costo_unitario_base, 0),
          v_take * COALESCE(v_lote.costo_unitario_base, 0)
        );
        v_remaining := v_remaining - v_take;
      END LOOP;
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.consumir_producto_intermedio(UUID, UUID, NUMERIC, UUID, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consumir_producto_intermedio(UUID, UUID, NUMERIC, UUID, INTEGER) TO authenticated;

NOTIFY pgrst, 'reload schema';
