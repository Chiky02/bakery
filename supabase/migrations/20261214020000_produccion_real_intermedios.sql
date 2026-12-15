-- Consumo real de productos elaborados: descuenta sus propias recetas en vez de lotes inexistentes.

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
  v_produccion UUID;
  v_pan UUID;
  v_insumos JSONB;
  v_consumo JSONB;
  v_insumo UUID;
  v_cantidad NUMERIC;
  v_count INTEGER := 0;
  v_seen TEXT[] := ARRAY[]::TEXT[];
  v_es_intermedio BOOLEAN;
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

    IF v_producto IS NULL OR v_tandas IS NULL OR v_tandas <= 0 THEN
      RAISE EXCEPTION 'Producto o cantidad inválida';
    END IF;
    IF v_producto::text = ANY (v_seen) THEN
      RAISE EXCEPTION 'No repitas el mismo producto en la tanda';
    END IF;
    v_seen := v_seen || v_producto::text;

    v_produccion := public.registrar_produccion(v_producto, v_tandas, p_notas, v_real);
    SELECT panaderia_id INTO v_pan FROM public.produccion_registros WHERE id = v_produccion;

    IF v_real IS NOT NULL OR (v_insumos IS NOT NULL AND jsonb_typeof(v_insumos) = 'array') THEN
      UPDATE public.produccion_registros
      SET cantidad_real = v_real,
          modo_consumo = CASE WHEN v_insumos IS NOT NULL AND jsonb_array_length(v_insumos) > 0 THEN 'real' ELSE 'receta' END
      WHERE id = v_produccion;
    END IF;

    IF v_insumos IS NOT NULL AND jsonb_typeof(v_insumos) = 'array' THEN
      FOR v_consumo IN
        SELECT insumo_id, lote_id, SUM(cantidad_base) AS cantidad_base
        FROM public.insumo_consumos
        WHERE produccion_id = v_produccion
        GROUP BY insumo_id, lote_id
      LOOP
        PERFORM public.ajustar_stock(
          v_consumo.insumo_id,
          v_consumo.cantidad_base,
          'produccion_anulacion',
          v_produccion::text,
          'Devolver consumo teórico reemplazado por consumo real'
        );
        IF v_consumo.lote_id IS NOT NULL THEN
          UPDATE public.insumo_lotes
          SET cantidad_disponible = cantidad_disponible + v_consumo.cantidad_base,
              updated_at = now()
          WHERE id = v_consumo.lote_id;
        END IF;
      END LOOP;

      DELETE FROM public.insumo_consumos
      WHERE produccion_id = v_produccion;

      FOR v_consumo IN SELECT value FROM jsonb_array_elements(v_insumos)
      LOOP
        v_insumo := NULLIF(v_consumo->>'insumo_id', '')::uuid;
        v_cantidad := (v_consumo->>'cantidad')::numeric;
        IF v_insumo IS NULL OR v_cantidad IS NULL OR v_cantidad <= 0 THEN
          RAISE EXCEPTION 'Consumo real inválido';
        END IF;

        SELECT EXISTS (
          SELECT 1 FROM public.productos p
          WHERE p.id = v_insumo
            AND (COALESCE(p.producible, false) OR COALESCE(p.tipo::text, 'venta') <> 'materia_prima')
        ) INTO v_es_intermedio;

        IF v_es_intermedio THEN
          -- Descuenta el producto elaborado y, recursivamente, sus materias primas.
          PERFORM public.consumir_producto_intermedio(v_pan, v_insumo, v_cantidad, v_produccion, 1);
        ELSE
          PERFORM public.ajustar_stock(
            v_insumo,
            -(v_cantidad),
            'produccion',
            v_produccion::text,
            'Consumo real por producción'
          );

          DECLARE
            v_remaining NUMERIC := v_cantidad;
            v_lote RECORD;
            v_take NUMERIC;
          BEGIN
            FOR v_lote IN
              SELECT id, cantidad_disponible, costo_unitario_base
              FROM public.insumo_lotes
              WHERE panaderia_id = v_pan
                AND insumo_id = v_insumo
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
                v_pan, v_produccion, v_insumo, v_lote.id, v_take,
                COALESCE(v_lote.costo_unitario_base, 0),
                v_take * COALESCE(v_lote.costo_unitario_base, 0)
              );
              v_remaining := v_remaining - v_take;
            END LOOP;
            IF v_remaining > 0 THEN
              RAISE EXCEPTION 'Stock insuficiente para consumo real';
            END IF;
          END;
        END IF;
      END LOOP;
    END IF;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_produccion_lote(JSONB, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.registrar_produccion_lote(JSONB, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
