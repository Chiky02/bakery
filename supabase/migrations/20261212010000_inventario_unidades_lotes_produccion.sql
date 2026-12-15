-- Unidad base, lotes FEFO y reversión de tandas de producción.

ALTER TABLE public.produccion_registros
  ADD COLUMN IF NOT EXISTS anulado BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS anulado_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS anulado_por UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS nota_anulacion TEXT,
  ADD COLUMN IF NOT EXISTS cantidad_real NUMERIC,
  ADD COLUMN IF NOT EXISTS modo_consumo TEXT NOT NULL DEFAULT 'receta'
    CHECK (modo_consumo IN ('receta', 'real'));

ALTER TABLE public.recepcion_items
  ADD COLUMN IF NOT EXISTS cantidad_base NUMERIC(14, 3) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.insumo_lotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  panaderia_id UUID NOT NULL REFERENCES public.panaderias(id) ON DELETE CASCADE,
  insumo_id UUID NOT NULL REFERENCES public.productos(id) ON DELETE RESTRICT,
  recepcion_id UUID REFERENCES public.recepciones(id) ON DELETE SET NULL,
  recepcion_item_id UUID REFERENCES public.recepcion_items(id) ON DELETE SET NULL,
  proveedor_id UUID REFERENCES public.proveedores(id) ON DELETE SET NULL,
  proveedor_insumo_id UUID REFERENCES public.proveedor_insumos(id) ON DELETE SET NULL,
  codigo_barras_ean13 TEXT,
  codigo_barras_ean14 TEXT,
  unidad_compra TEXT,
  unidades_por_presentacion NUMERIC(12, 3) NOT NULL DEFAULT 1,
  lote TEXT,
  fecha_vencimiento DATE,
  UNIQUE NULLS NOT DISTINCT (
    panaderia_id, insumo_id, proveedor_id, codigo_barras_ean13,
    codigo_barras_ean14, lote, fecha_vencimiento
  ),
  cantidad_inicial NUMERIC(14, 3) NOT NULL CHECK (cantidad_inicial >= 0),
  cantidad_disponible NUMERIC(14, 3) NOT NULL CHECK (cantidad_disponible >= 0),
  costo_unitario_base NUMERIC(14, 3) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_insumo_lotes_fefo
  ON public.insumo_lotes(panaderia_id, insumo_id, fecha_vencimiento, created_at);
CREATE INDEX IF NOT EXISTS idx_insumo_lotes_disponible
  ON public.insumo_lotes(panaderia_id, insumo_id, cantidad_disponible);

CREATE TABLE IF NOT EXISTS public.insumo_consumos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  panaderia_id UUID NOT NULL REFERENCES public.panaderias(id) ON DELETE CASCADE,
  produccion_id UUID NOT NULL REFERENCES public.produccion_registros(id) ON DELETE RESTRICT,
  insumo_id UUID NOT NULL REFERENCES public.productos(id) ON DELETE RESTRICT,
  lote_id UUID REFERENCES public.insumo_lotes(id) ON DELETE SET NULL,
  cantidad_base NUMERIC(14, 3) NOT NULL CHECK (cantidad_base > 0),
  costo_unitario_base NUMERIC(14, 3) NOT NULL DEFAULT 0,
  costo_total NUMERIC(14, 3) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_insumo_consumos_produccion
  ON public.insumo_consumos(produccion_id);

ALTER TABLE public.insumo_lotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.insumo_consumos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "insumo_lotes_member" ON public.insumo_lotes;
CREATE POLICY "insumo_lotes_member" ON public.insumo_lotes
  FOR ALL TO authenticated
  USING (public.is_member(panaderia_id))
  WITH CHECK (public.is_member(panaderia_id));

DROP POLICY IF EXISTS "insumo_consumos_member" ON public.insumo_consumos;
CREATE POLICY "insumo_consumos_member" ON public.insumo_consumos
  FOR ALL TO authenticated
  USING (public.is_member(panaderia_id))
  WITH CHECK (public.is_member(panaderia_id));

DO $$
DECLARE
  v_constraint TEXT;
BEGIN
  SELECT c.conname INTO v_constraint
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  WHERE t.relname = 'stock_movimientos'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%tipo%';
  IF v_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.stock_movimientos DROP CONSTRAINT IF EXISTS %I', v_constraint);
  END IF;
END $$;

ALTER TABLE public.stock_movimientos
  ADD CONSTRAINT stock_movimientos_tipo_check
  CHECK (tipo IN (
    'entrada', 'salida', 'ajuste', 'venta', 'recepcion', 'produccion', 'consumo',
    'anulacion', 'produccion_anulacion', 'merma', 'devolucion', 'encargo_abono', 'encargo_pago'
 ));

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

REVOKE ALL ON FUNCTION public.ajustar_stock(UUID, NUMERIC, TEXT, TEXT, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ajustar_stock(UUID, NUMERIC, TEXT, TEXT, TEXT, UUID) TO authenticated;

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
  v_recepcion_parcial BOOLEAN := false;
  v_qty_base NUMERIC;
  v_factor NUMERIC;
  v_lote_id UUID;
  v_costo_base NUMERIC;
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

  v_supplier := v_rec.proveedor_id;

  UPDATE public.recepciones
  SET estado = 'recibida',
      fecha_recepcion = CURRENT_DATE,
      recibido_por = auth.uid(),
      updated_at = now()
  WHERE id = p_recepcion;

  FOR v_item IN
    SELECT * FROM public.recepcion_items
    WHERE recepcion_id = p_recepcion
  LOOP
    v_qty_pedida := COALESCE(v_item.cantidad_pedida, 0);
    v_qty_recibida := COALESCE(v_item.cantidad_recibida, v_qty_pedida, 0);
    IF v_qty_recibida < v_qty_pedida THEN
      v_recepcion_parcial := true;
    END IF;
    v_qty_base := v_qty_recibida;
    v_factor := 1;

    IF v_item.producto_id IS NOT NULL AND v_qty_recibida > 0 THEN
      SELECT id, panaderia_id, nombre, unidad_base, unidad_compra,
             COALESCE(factor_presentacion_base, unidades_por_presentacion, 1) AS factor,
             codigo_barras, codigo_barras_ean14,
             COALESCE(lote_controlado, false) AS lote_controlado
      INTO v_prod
      FROM public.productos
      WHERE id = v_item.producto_id
        AND panaderia_id = v_rec.panaderia_id;

      IF v_prod.id IS NOT NULL THEN
        IF v_prod.lote_controlado
           AND (v_item.lote IS NULL OR btrim(v_item.lote) = '' OR v_item.fecha_vencimiento IS NULL) THEN
          RAISE EXCEPTION 'El insumo % requiere lote y fecha de vencimiento', v_prod.nombre;
        END IF;
        IF v_item.unidad IS NULL
           OR lower(v_item.unidad) = lower(COALESCE(v_prod.unidad_base, 'unidad')) THEN
          v_factor := 1;
        ELSE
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
        v_qty_base := v_qty_recibida * v_factor;

        UPDATE public.recepcion_items
        SET cantidad_recibida = v_qty_pedida,
            cantidad_base = v_qty_base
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
      ELSE
        UPDATE public.recepcion_items
        SET cantidad_recibida = v_qty_pedida,
            cantidad_base = v_qty_pedida
        WHERE id = v_item.id;
      END IF;
    ELSE
      UPDATE public.recepcion_items
      SET cantidad_recibida = v_qty_pedida,
          cantidad_base = v_qty_pedida
      WHERE id = v_item.id;
    END IF;
  END LOOP;

  UPDATE public.recepciones
  SET estado = CASE WHEN v_recepcion_parcial THEN 'parcial' ELSE 'recibida' END,
      updated_at = now()
  WHERE id = p_recepcion;
END;
$$;

GRANT EXECUTE ON FUNCTION public.recibir_recepcion(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.registrar_produccion(
  p_producto UUID,
  p_cantidad NUMERIC,
  p_notas TEXT DEFAULT NULL,
  p_cantidad_real NUMERIC DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prod RECORD;
  v_item RECORD;
  v_lote RECORD;
  v_need NUMERIC;
  v_remaining NUMERIC;
  v_take NUMERIC;
  v_real NUMERIC;
  v_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado';
  END IF;
  IF p_cantidad IS NULL OR p_cantidad <= 0 OR p_cantidad > 100000 THEN
    RAISE EXCEPTION 'Cantidad inválida';
  END IF;

  SELECT id, panaderia_id, nombre, producible, tipo,
         COALESCE(rendimiento_por_unidad, 1) AS rendimiento_por_unidad,
         COALESCE(merma_porcentaje, 0) AS merma_porcentaje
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

  FOR v_item IN
    SELECT ri.insumo_id, ri.cantidad_por_unidad, p.stock, p.nombre,
           p.panaderia_id, p.tipo, p.producible
    FROM public.receta_items ri
    JOIN public.productos p ON p.id = ri.insumo_id
    WHERE ri.producto_id = p_producto
      AND ri.panaderia_id = v_prod.panaderia_id
    FOR UPDATE OF p
  LOOP
    IF v_item.panaderia_id <> v_prod.panaderia_id THEN
      RAISE EXCEPTION 'La receta tiene un insumo inválido';
    END IF;
    v_need := v_item.cantidad_por_unidad * p_cantidad * (1 + v_prod.merma_porcentaje / 100);
    IF COALESCE(v_item.stock, 0) < v_need THEN
      RAISE EXCEPTION 'Stock insuficiente de % (hace falta %)', v_item.nombre, v_need;
    END IF;
  END LOOP;

  v_real := COALESCE(p_cantidad_real, p_cantidad * v_prod.rendimiento_por_unidad);

  INSERT INTO public.produccion_registros (
    panaderia_id, producto_id, cantidad, notas, creado_por
  ) VALUES (
    v_prod.panaderia_id, p_producto,
    v_real,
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
    SELECT ri.insumo_id, ri.cantidad_por_unidad,
           p.producible, p.tipo
    FROM public.receta_items ri
    JOIN public.productos p ON p.id = ri.insumo_id
    WHERE ri.producto_id = p_producto
      AND ri.panaderia_id = v_prod.panaderia_id
  LOOP
    v_need := v_item.cantidad_por_unidad * p_cantidad * (1 + v_prod.merma_porcentaje / 100);

    IF COALESCE(v_item.producible, false)
       OR COALESCE(v_item.tipo::text, 'venta') <> 'materia_prima' THEN
      PERFORM public.consumir_producto_intermedio(
        v_prod.panaderia_id,
        v_item.insumo_id,
        v_need,
        v_id,
        1
      );
    ELSE
      PERFORM public.ajustar_stock(
        v_item.insumo_id,
        -v_need,
        'produccion',
        v_id::text,
        'Consumo por producción'
      );

      v_remaining := v_need;
      FOR v_lote IN
        SELECT id, cantidad_disponible
        FROM public.insumo_lotes
        WHERE panaderia_id = v_prod.panaderia_id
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
          v_prod.panaderia_id, v_id, v_item.insumo_id, v_lote.id, v_take,
          COALESCE((SELECT costo_unitario_base FROM public.insumo_lotes WHERE id = v_lote.id), 0),
          v_take * COALESCE((SELECT costo_unitario_base FROM public.insumo_lotes WHERE id = v_lote.id), 0)
        );
        v_remaining := v_remaining - v_take;
      END LOOP;
      IF v_remaining > 0 THEN
        RAISE EXCEPTION 'Stock disponible no permite FEFO para %', v_item.insumo_id;
      END IF;
    END IF;
  END LOOP;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_produccion(UUID, NUMERIC, TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.registrar_produccion(UUID, NUMERIC, TEXT, NUMERIC) TO authenticated;

CREATE OR REPLACE FUNCTION public.anular_produccion(
  p_produccion UUID,
  p_nota TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reg RECORD;
  v_consumo RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado';
  END IF;

  SELECT * INTO v_reg
  FROM public.produccion_registros
  WHERE id = p_produccion
  FOR UPDATE;

  IF v_reg.id IS NULL OR NOT public.is_member(v_reg.panaderia_id) THEN
    RAISE EXCEPTION 'Producción no encontrada';
  END IF;
  IF v_reg.anulado THEN
    RETURN true;
  END IF;
  IF NOT public.usuario_tiene_permiso(v_reg.panaderia_id, 'produccion_crear')
     AND NOT COALESCE((SELECT plataforma_admin FROM public.profiles WHERE id = auth.uid()), false) THEN
    RAISE EXCEPTION 'Sin permiso para anular producción';
  END IF;

  PERFORM public.ajustar_stock(
    v_reg.producto_id,
    -v_reg.cantidad,
    'produccion_anulacion',
    v_reg.id::text,
    'Anulación de producción'
  );

  FOR v_consumo IN
    SELECT insumo_id, lote_id, SUM(cantidad_base) AS cantidad
    FROM public.insumo_consumos
    WHERE produccion_id = v_reg.id
    GROUP BY insumo_id, lote_id
  LOOP
    PERFORM public.ajustar_stock(
      v_consumo.insumo_id,
      v_consumo.cantidad,
      'anulacion',
      v_reg.id::text,
      'Devolución por anulación de producción'
    );
    IF v_consumo.lote_id IS NOT NULL THEN
      UPDATE public.insumo_lotes
      SET cantidad_disponible = cantidad_disponible + v_consumo.cantidad,
          updated_at = now()
      WHERE id = v_consumo.lote_id;
    END IF;
  END LOOP;

  UPDATE public.produccion_registros
  SET anulado = true,
      anulado_at = now(),
      anulado_por = auth.uid(),
      nota_anulacion = NULLIF(btrim(COALESCE(p_nota, '')), '')
  WHERE id = v_reg.id;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.anular_produccion(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.anular_produccion(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
