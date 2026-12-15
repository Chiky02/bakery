-- Entregas parciales: cada llamada a recibir_recepcion ingresa solo la diferencia contra lo ya ingresado.

ALTER TABLE public.recepcion_items
  ADD COLUMN IF NOT EXISTS cantidad_ingresada NUMERIC(14, 3) NOT NULL DEFAULT 0;

-- Recepciones ya procesadas: lo ingresado equivale a lo registrado como recibido.
UPDATE public.recepcion_items ri
SET cantidad_ingresada = ri.cantidad_recibida
FROM public.recepciones r
WHERE r.id = ri.recepcion_id
  AND r.estado IN ('recibida', 'parcial');

CREATE OR REPLACE FUNCTION public.recibir_recepcion(p_recepcion UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec RECORD;
  v_item RECORD;
  v_prod RECORD;
  v_rel RECORD;
  v_supplier UUID;
  v_ean13 TEXT;
  v_ean14 TEXT;
  v_unidad_compra TEXT;
  v_presentacion_qty NUMERIC;
  v_lote_existente UUID;
  v_qty_pedida NUMERIC;
  v_qty_recibida NUMERIC;
  v_qty_ingresada NUMERIC;
  v_delta NUMERIC;
  v_qty_base NUMERIC;
  v_factor NUMERIC;
  v_costo_base NUMERIC;
  v_pendiente BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado';
  END IF;

  SELECT id, panaderia_id, estado, proveedor_id
  INTO v_rec
  FROM public.recepciones
  WHERE id = p_recepcion
  FOR UPDATE;

  IF v_rec.id IS NULL OR NOT public.is_member(v_rec.panaderia_id) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;
  IF NOT public.usuario_tiene_permiso(v_rec.panaderia_id, 'recepciones_crear')
     AND NOT COALESCE((SELECT plataforma_admin FROM public.profiles WHERE id = auth.uid()), false) THEN
    RAISE EXCEPTION 'Sin permiso para recibir';
  END IF;
  IF v_rec.estado = 'recibida' THEN
    RAISE EXCEPTION 'Ya estaba recibida';
  END IF;
  IF v_rec.estado = 'cancelada' THEN
    RAISE EXCEPTION 'La recepción está cancelada';
  END IF;

  v_supplier := v_rec.proveedor_id;

  FOR v_item IN
    SELECT * FROM public.recepcion_items
    WHERE recepcion_id = p_recepcion
    FOR UPDATE
  LOOP
    v_qty_pedida := COALESCE(v_item.cantidad_pedida, 0);
    v_qty_recibida := COALESCE(v_item.cantidad_recibida, 0);
    v_qty_ingresada := COALESCE(v_item.cantidad_ingresada, 0);

    IF v_qty_recibida < v_qty_ingresada THEN
      RAISE EXCEPTION 'La cantidad recibida de % no puede ser menor a lo ya ingresado', v_item.descripcion;
    END IF;

    v_delta := v_qty_recibida - v_qty_ingresada;
    IF v_delta = 0 THEN
      CONTINUE;
    END IF;

    v_prod := NULL;
    IF v_item.producto_id IS NOT NULL THEN
      SELECT id, panaderia_id, nombre, unidad_base, unidad_compra,
             COALESCE(factor_presentacion_base, unidades_por_presentacion, 1) AS factor,
             codigo_barras, codigo_barras_ean14,
             COALESCE(lote_controlado, false) AS lote_controlado
      INTO v_prod
      FROM public.productos
      WHERE id = v_item.producto_id
        AND panaderia_id = v_rec.panaderia_id;
    END IF;

    IF v_prod.id IS NULL THEN
      UPDATE public.recepcion_items
      SET cantidad_ingresada = v_qty_recibida,
          cantidad_base = COALESCE(cantidad_base, 0) + v_delta
      WHERE id = v_item.id;
      CONTINUE;
    END IF;

    IF v_prod.lote_controlado
       AND (v_item.lote IS NULL OR btrim(v_item.lote) = '' OR v_item.fecha_vencimiento IS NULL) THEN
      RAISE EXCEPTION 'El insumo % requiere lote y fecha de vencimiento', v_prod.nombre;
    END IF;

    v_factor := 1;
    IF v_item.unidad IS NOT NULL
       AND lower(v_item.unidad) <> lower(COALESCE(v_prod.unidad_base, 'unidad')) THEN
      v_factor := v_prod.factor;
      IF v_item.proveedor_insumo_id IS NOT NULL THEN
        SELECT unidades_por_presentacion
        INTO v_rel
        FROM public.proveedor_insumos
        WHERE id = v_item.proveedor_insumo_id
          AND producto_id = v_item.producto_id;
        IF FOUND THEN
          v_factor := COALESCE(v_rel.unidades_por_presentacion, v_factor);
        END IF;
      END IF;
    END IF;
    v_qty_base := v_delta * v_factor;

    UPDATE public.recepcion_items
    SET cantidad_ingresada = v_qty_recibida,
        cantidad_base = COALESCE(cantidad_base, 0) + v_qty_base
    WHERE id = v_item.id;

    PERFORM public.ajustar_stock(
      v_item.producto_id,
      v_qty_base,
      'recepcion',
      p_recepcion::text,
      v_item.descripcion
    );

    UPDATE public.productos
    SET control_stock = true,
        unidad_base = COALESCE(unidad_base, 'unidad'),
        updated_at = now()
    WHERE id = v_item.producto_id
      AND panaderia_id = v_rec.panaderia_id;

    v_costo_base := CASE
      WHEN v_qty_base > 0 THEN COALESCE(v_item.costo_unitario, 0) / v_factor
      ELSE 0
    END;

    v_ean13 := v_prod.codigo_barras;
    v_ean14 := v_prod.codigo_barras_ean14;
    v_unidad_compra := v_prod.unidad_compra;
    v_presentacion_qty := v_prod.factor;
    IF v_item.proveedor_insumo_id IS NOT NULL THEN
      SELECT codigo_barras_ean13,
             codigo_barras_ean14,
             unidad_compra,
             unidades_por_presentacion
      INTO v_ean13, v_ean14, v_unidad_compra, v_presentacion_qty
      FROM public.proveedor_insumos
      WHERE id = v_item.proveedor_insumo_id;
    END IF;

    SELECT id INTO v_lote_existente
    FROM public.insumo_lotes
    WHERE panaderia_id = v_rec.panaderia_id
      AND insumo_id = v_item.producto_id
      AND proveedor_id IS NOT DISTINCT FROM v_supplier
      AND codigo_barras_ean13 IS NOT DISTINCT FROM v_ean13
      AND codigo_barras_ean14 IS NOT DISTINCT FROM v_ean14
      AND lote IS NOT DISTINCT FROM NULLIF(v_item.lote, '')
      AND fecha_vencimiento IS NOT DISTINCT FROM v_item.fecha_vencimiento
    LIMIT 1
    FOR UPDATE;

    IF v_lote_existente IS NOT NULL THEN
      UPDATE public.insumo_lotes
      SET cantidad_inicial = cantidad_inicial + v_qty_base,
          cantidad_disponible = cantidad_disponible + v_qty_base,
          updated_at = now()
      WHERE id = v_lote_existente;
    ELSE
      INSERT INTO public.insumo_lotes (
        panaderia_id, insumo_id, recepcion_id, recepcion_item_id,
        proveedor_id, proveedor_insumo_id, codigo_barras_ean13,
        codigo_barras_ean14, unidad_compra, unidades_por_presentacion,
        lote, fecha_vencimiento, cantidad_inicial, cantidad_disponible,
        costo_unitario_base
      ) VALUES (
        v_rec.panaderia_id, v_item.producto_id, p_recepcion, v_item.id,
        v_supplier, v_item.proveedor_insumo_id, v_ean13,
        v_ean14, v_unidad_compra, COALESCE(v_presentacion_qty, 1),
        NULLIF(v_item.lote, ''), v_item.fecha_vencimiento,
        v_qty_base, v_qty_base, v_costo_base
      );
    END IF;

    UPDATE public.recepcion_items
    SET codigo_catalogo = COALESCE(codigo_catalogo, lote)
    WHERE id = v_item.id;
  END LOOP;

  SELECT EXISTS (
    SELECT 1 FROM public.recepcion_items
    WHERE recepcion_id = p_recepcion
      AND COALESCE(cantidad_recibida, 0) < COALESCE(cantidad_pedida, 0)
  ) INTO v_pendiente;

  UPDATE public.recepciones
  SET estado = CASE WHEN v_pendiente THEN 'parcial' ELSE 'recibida' END,
      fecha_recepcion = CURRENT_DATE,
      recibido_por = auth.uid(),
      updated_at = now()
  WHERE id = p_recepcion;
END;
$$;
