-- Reglas de recepción: solo materia prima, sin unidad por defecto, precios de compra, anulación y factura.

ALTER TABLE public.recepciones
  ALTER COLUMN total_estimado TYPE NUMERIC(14, 2),
  ADD COLUMN IF NOT EXISTS numero_factura TEXT,
  ADD COLUMN IF NOT EXISTS fecha_factura DATE,
  ADD COLUMN IF NOT EXISTS descuento NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (descuento >= 0),
  ADD COLUMN IF NOT EXISTS impuestos NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (impuestos >= 0),
  ADD COLUMN IF NOT EXISTS costo_envio NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (costo_envio >= 0);

ALTER TABLE public.recepcion_items
  ALTER COLUMN cantidad_pedida TYPE NUMERIC(14, 3),
  ALTER COLUMN cantidad_recibida TYPE NUMERIC(14, 3),
  ALTER COLUMN costo_unitario TYPE NUMERIC(14, 3);

CREATE TABLE IF NOT EXISTS public.precios_compra (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  panaderia_id UUID NOT NULL REFERENCES public.panaderias(id) ON DELETE CASCADE,
  producto_id UUID NOT NULL REFERENCES public.productos(id) ON DELETE CASCADE,
  proveedor_id UUID REFERENCES public.proveedores(id) ON DELETE SET NULL,
  recepcion_id UUID REFERENCES public.recepciones(id) ON DELETE SET NULL,
  fecha DATE NOT NULL DEFAULT CURRENT_DATE,
  cantidad_compra NUMERIC(14, 3) NOT NULL CHECK (cantidad_compra > 0),
  unidad_compra TEXT,
  costo_unitario NUMERIC(14, 3) NOT NULL CHECK (costo_unitario >= 0),
  costo_unitario_base NUMERIC(14, 3) NOT NULL CHECK (costo_unitario_base >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_precios_compra_producto
  ON public.precios_compra(panaderia_id, producto_id, fecha DESC);

ALTER TABLE public.precios_compra ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "precios_compra_member" ON public.precios_compra;
CREATE POLICY "precios_compra_member" ON public.precios_compra
  FOR ALL TO authenticated
  USING (public.is_member(panaderia_id))
  WITH CHECK (public.is_member(panaderia_id));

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

    IF v_item.producto_id IS NULL THEN
      RAISE EXCEPTION 'El ítem % no tiene insumo asociado', v_item.descripcion;
    END IF;

    SELECT id, panaderia_id, nombre, unidad_base, unidad_compra,
           COALESCE(factor_presentacion_base, unidades_por_presentacion, 1) AS factor,
           codigo_barras, codigo_barras_ean14,
           COALESCE(lote_controlado, false) AS lote_controlado,
           COALESCE(tipo::text, 'venta') AS tipo,
           COALESCE(producible, false) AS producible
    INTO v_prod
    FROM public.productos
    WHERE id = v_item.producto_id
      AND panaderia_id = v_rec.panaderia_id;

    IF v_prod.id IS NULL THEN
      RAISE EXCEPTION 'El insumo de % no existe en esta panadería', v_item.descripcion;
    END IF;
    IF v_prod.tipo <> 'materia_prima' OR v_prod.producible THEN
      RAISE EXCEPTION 'Solo se reciben materias primas; % no lo es', v_prod.nombre;
    END IF;
    IF v_prod.unidad_base IS NULL OR btrim(v_prod.unidad_base) = '' THEN
      RAISE EXCEPTION 'Define la unidad base de %', v_prod.nombre;
    END IF;
    IF v_prod.lote_controlado
       AND (v_item.lote IS NULL OR btrim(v_item.lote) = '' OR v_item.fecha_vencimiento IS NULL) THEN
      RAISE EXCEPTION 'El insumo % requiere lote y fecha de vencimiento', v_prod.nombre;
    END IF;

    v_factor := 1;
    IF v_item.unidad IS NOT NULL
       AND lower(v_item.unidad) <> lower(v_prod.unidad_base) THEN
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
    v_costo_base := CASE
      WHEN v_qty_base > 0 THEN COALESCE(v_item.costo_unitario, 0) / v_factor
      ELSE 0
    END;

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
        updated_at = now()
    WHERE id = v_item.producto_id
      AND panaderia_id = v_rec.panaderia_id;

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

    INSERT INTO public.precios_compra (
      panaderia_id, producto_id, proveedor_id, recepcion_id,
      cantidad_compra, unidad_compra, costo_unitario, costo_unitario_base
    ) VALUES (
      v_rec.panaderia_id, v_item.producto_id, v_supplier, p_recepcion,
      v_delta, v_item.unidad, COALESCE(v_item.costo_unitario, 0), v_costo_base
    );

    IF v_item.proveedor_insumo_id IS NOT NULL THEN
      UPDATE public.proveedor_insumos
      SET costo_unitario = COALESCE(v_item.costo_unitario, 0)
      WHERE id = v_item.proveedor_insumo_id;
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

CREATE OR REPLACE FUNCTION public.anular_recepcion(p_recepcion UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec RECORD;
  v_item RECORD;
  v_lote RECORD;
  v_qty NUMERIC;
  v_remaining NUMERIC;
  v_take NUMERIC;
  v_disponible NUMERIC;
  v_stock NUMERIC;
  v_control BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado';
  END IF;

  SELECT id, panaderia_id, estado
  INTO v_rec
  FROM public.recepciones
  WHERE id = p_recepcion
  FOR UPDATE;

  IF v_rec.id IS NULL OR NOT public.is_member(v_rec.panaderia_id) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;
  IF NOT public.usuario_tiene_permiso(v_rec.panaderia_id, 'recepciones_crear')
     AND NOT COALESCE((SELECT plataforma_admin FROM public.profiles WHERE id = auth.uid()), false) THEN
    RAISE EXCEPTION 'Sin permiso para anular';
  END IF;
  IF v_rec.estado = 'cancelada' THEN
    RAISE EXCEPTION 'La recepción ya está cancelada';
  END IF;

  IF v_rec.estado IN ('recibida', 'parcial') THEN
    FOR v_item IN
      SELECT * FROM public.recepcion_items
      WHERE recepcion_id = p_recepcion
        AND producto_id IS NOT NULL
        AND COALESCE(cantidad_ingresada, 0) > 0
      FOR UPDATE
    LOOP
      v_qty := COALESCE(v_item.cantidad_base, 0);
      IF v_qty <= 0 THEN
        CONTINUE;
      END IF;

      SELECT COALESCE(SUM(cantidad_disponible), 0) INTO v_disponible
      FROM public.insumo_lotes
      WHERE panaderia_id = v_rec.panaderia_id
        AND insumo_id = v_item.producto_id;
      IF v_disponible < v_qty THEN
        RAISE EXCEPTION 'Ya se consumió stock de %; no se puede anular la recepción', v_item.descripcion;
      END IF;

      v_remaining := v_qty;
      FOR v_lote IN
        SELECT id, cantidad_disponible
        FROM public.insumo_lotes
        WHERE panaderia_id = v_rec.panaderia_id
          AND insumo_id = v_item.producto_id
          AND cantidad_disponible > 0
        ORDER BY CASE WHEN recepcion_id = p_recepcion THEN 0 ELSE 1 END,
                 fecha_vencimiento ASC NULLS LAST, created_at ASC
        FOR UPDATE
      LOOP
        EXIT WHEN v_remaining <= 0;
        v_take := LEAST(v_remaining, v_lote.cantidad_disponible);
        UPDATE public.insumo_lotes
        SET cantidad_disponible = cantidad_disponible - v_take,
            updated_at = now()
        WHERE id = v_lote.id;
        v_remaining := v_remaining - v_take;
      END LOOP;

      PERFORM set_config('sissa.stock_write', 'on', true);

      SELECT COALESCE(stock, 0), COALESCE(control_stock, false)
      INTO v_stock, v_control
      FROM public.productos
      WHERE id = v_item.producto_id
      FOR UPDATE;

      v_stock := GREATEST(v_stock - v_qty, 0);

      UPDATE public.productos
      SET stock = v_stock,
          disponible = CASE WHEN v_control THEN v_stock > 0 ELSE disponible END,
          updated_at = now()
      WHERE id = v_item.producto_id;

      INSERT INTO public.stock_movimientos (
        panaderia_id, producto_id, tipo, cantidad, stock_despues,
        referencia, notas, creado_por
      ) VALUES (
        v_rec.panaderia_id, v_item.producto_id, 'ajuste', -v_qty, v_stock,
        p_recepcion::text, 'Anulación de recepción', auth.uid()
      );
    END LOOP;

    UPDATE public.recepcion_items
    SET cantidad_ingresada = 0,
        cantidad_base = 0
    WHERE recepcion_id = p_recepcion;
  END IF;

  UPDATE public.recepciones
  SET estado = 'cancelada',
      updated_at = now()
  WHERE id = p_recepcion;
END;
$$;

REVOKE ALL ON FUNCTION public.anular_recepcion(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.anular_recepcion(UUID) TO authenticated;
