-- Venta por peso, pedidos mayoristas, reserva de stock y cartera

ALTER TABLE public.productos
  ADD COLUMN IF NOT EXISTS venta_por_peso BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS unidad_peso TEXT NOT NULL DEFAULT 'kg',
  ADD COLUMN IF NOT EXISTS stock_reservado NUMERIC(14, 3) NOT NULL DEFAULT 0;

ALTER TABLE public.productos
  DROP CONSTRAINT IF EXISTS productos_unidad_peso_chk;
ALTER TABLE public.productos
  ADD CONSTRAINT productos_unidad_peso_chk CHECK (unidad_peso IN ('kg', 'lb'));

ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS tipo TEXT NOT NULL DEFAULT 'mostrador',
  ADD COLUMN IF NOT EXISTS cupo_credito INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS saldo_cartera INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS descuento_pct NUMERIC(5, 2) NOT NULL DEFAULT 0;

ALTER TABLE public.clientes
  DROP CONSTRAINT IF EXISTS clientes_tipo_chk;
ALTER TABLE public.clientes
  ADD CONSTRAINT clientes_tipo_chk CHECK (tipo IN ('mostrador', 'mayorista'));

ALTER TABLE public.items_cuenta
  ALTER COLUMN cantidad TYPE NUMERIC(14, 3) USING cantidad::numeric;

CREATE TABLE IF NOT EXISTS public.cliente_precios (
  cliente_id UUID NOT NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  producto_id UUID NOT NULL REFERENCES public.productos(id) ON DELETE CASCADE,
  precio INTEGER NOT NULL CHECK (precio >= 0),
  PRIMARY KEY (cliente_id, producto_id)
);

CREATE TABLE IF NOT EXISTS public.pedidos_mayoristas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  panaderia_id UUID NOT NULL REFERENCES public.panaderias(id) ON DELETE CASCADE,
  cliente_id UUID NOT NULL REFERENCES public.clientes(id) ON DELETE RESTRICT,
  estado TEXT NOT NULL DEFAULT 'borrador'
    CHECK (estado IN ('borrador', 'confirmado', 'despachado', 'cancelado')),
  fecha_entrega DATE,
  notas TEXT,
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  a_credito BOOLEAN NOT NULL DEFAULT true,
  creado_por UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pedido_mayorista_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pedido_id UUID NOT NULL REFERENCES public.pedidos_mayoristas(id) ON DELETE CASCADE,
  producto_id UUID NOT NULL REFERENCES public.productos(id) ON DELETE RESTRICT,
  nombre TEXT NOT NULL,
  cantidad NUMERIC(14, 3) NOT NULL CHECK (cantidad > 0),
  precio INTEGER NOT NULL CHECK (precio >= 0),
  subtotal INTEGER NOT NULL CHECK (subtotal >= 0)
);

CREATE TABLE IF NOT EXISTS public.cartera_movimientos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  panaderia_id UUID NOT NULL REFERENCES public.panaderias(id) ON DELETE CASCADE,
  cliente_id UUID NOT NULL REFERENCES public.clientes(id) ON DELETE RESTRICT,
  tipo TEXT NOT NULL CHECK (tipo IN ('cargo', 'abono')),
  monto INTEGER NOT NULL CHECK (monto > 0),
  saldo_despues INTEGER NOT NULL CHECK (saldo_despues >= 0),
  pedido_id UUID REFERENCES public.pedidos_mayoristas(id) ON DELETE SET NULL,
  medio_pago TEXT,
  notas TEXT,
  creado_por UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pedidos_mayoristas_pan
  ON public.pedidos_mayoristas (panaderia_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pedido_items_pedido
  ON public.pedido_mayorista_items (pedido_id);
CREATE INDEX IF NOT EXISTS idx_cartera_cliente
  ON public.cartera_movimientos (panaderia_id, cliente_id, created_at DESC);

ALTER TABLE public.cliente_precios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pedidos_mayoristas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pedido_mayorista_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cartera_movimientos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "cliente_precios_member" ON public.cliente_precios;
CREATE POLICY "cliente_precios_member" ON public.cliente_precios FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.clientes c
      WHERE c.id = cliente_id AND public.is_member(c.panaderia_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.clientes c
      WHERE c.id = cliente_id AND public.is_member(c.panaderia_id)
    )
  );

DROP POLICY IF EXISTS "pedidos_mayoristas_member" ON public.pedidos_mayoristas;
CREATE POLICY "pedidos_mayoristas_member" ON public.pedidos_mayoristas FOR ALL TO authenticated
  USING (public.is_member(panaderia_id))
  WITH CHECK (public.is_member(panaderia_id));

DROP POLICY IF EXISTS "pedido_items_member" ON public.pedido_mayorista_items;
CREATE POLICY "pedido_items_member" ON public.pedido_mayorista_items FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.pedidos_mayoristas p
      WHERE p.id = pedido_id AND public.is_member(p.panaderia_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.pedidos_mayoristas p
      WHERE p.id = pedido_id AND public.is_member(p.panaderia_id)
    )
  );

DROP POLICY IF EXISTS "cartera_member" ON public.cartera_movimientos;
CREATE POLICY "cartera_member" ON public.cartera_movimientos FOR ALL TO authenticated
  USING (public.is_member(panaderia_id))
  WITH CHECK (public.is_member(panaderia_id));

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
  v_reservado NUMERIC;
  v_control BOOLEAN;
  v_nombre TEXT;
  v_admin BOOLEAN;
  v_lote RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado';
  END IF;

  SELECT panaderia_id, stock, COALESCE(stock_reservado, 0), control_stock, nombre
  INTO v_pan, v_stock, v_reservado, v_control, v_nombre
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

  IF p_tipo = 'venta' AND COALESCE(v_control, false) AND v_stock < COALESCE(v_reservado, 0) THEN
    RAISE EXCEPTION 'Stock reservado para pedidos mayoristas: %', COALESCE(v_nombre, 'producto');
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

CREATE OR REPLACE FUNCTION public.registrar_venta_mostrador(
  p_panaderia UUID,
  p_medio_pago medio_pago,
  p_detalle JSONB,
  p_turno_id UUID,
  p_monto_efectivo INTEGER DEFAULT 0,
  p_monto_electronico INTEGER DEFAULT 0
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
  v_total INTEGER := 0;
  v_line JSONB;
  v_prod RECORD;
  v_qty NUMERIC;
  v_precio INTEGER;
  v_sub INTEGER;
  v_detalle JSONB := '[]'::jsonb;
  v_turno_ok BOOLEAN;
  v_control BOOLEAN;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_member(p_panaderia) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM turnos_caja
    WHERE id = p_turno_id AND panaderia_id = p_panaderia AND estado = 'abierto'
  ) INTO v_turno_ok;
  IF NOT v_turno_ok THEN
    RAISE EXCEPTION 'No hay apertura de caja';
  END IF;

  IF p_detalle IS NULL OR jsonb_typeof(p_detalle) <> 'array' OR jsonb_array_length(p_detalle) = 0 THEN
    RAISE EXCEPTION 'Detalle vacío';
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_detalle)
  LOOP
    SELECT id, nombre, precio, disponible, COALESCE(tipo, 'venta') AS tipo,
           COALESCE(control_stock, false) AS control_stock,
           COALESCE(venta_por_peso, false) AS venta_por_peso,
           COALESCE(unidad_peso, 'kg') AS unidad_peso
    INTO v_prod
    FROM productos
    WHERE id = (v_line->>'producto_id')::uuid
      AND panaderia_id = p_panaderia
    FOR UPDATE;

    IF v_prod.id IS NULL OR NOT v_prod.disponible OR v_prod.tipo = 'materia_prima' THEN
      RAISE EXCEPTION 'Producto no disponible';
    END IF;

    IF v_prod.venta_por_peso THEN
      v_qty := ROUND(COALESCE((v_line->>'cantidad')::numeric, 0), 3);
      IF v_qty <= 0 THEN
        RAISE EXCEPTION 'Indica el peso de %', v_prod.nombre;
      END IF;
    ELSE
      v_qty := GREATEST(1, floor(COALESCE((v_line->>'cantidad')::numeric, 0)));
    END IF;

    v_precio := COALESCE(v_prod.precio, 0);
    v_sub := ROUND(v_precio * v_qty);
    v_total := v_total + v_sub;
    v_detalle := v_detalle || jsonb_build_array(jsonb_build_object(
      'producto_id', v_prod.id,
      'nombre', v_prod.nombre,
      'cantidad', v_qty,
      'precio', v_precio,
      'subtotal', v_sub,
      'venta_por_peso', v_prod.venta_por_peso,
      'unidad_peso', v_prod.unidad_peso
    ));
  END LOOP;

  IF p_medio_pago = 'efectivo' THEN
    p_monto_efectivo := v_total;
    p_monto_electronico := 0;
  ELSIF p_medio_pago = 'electronico' THEN
    p_monto_efectivo := 0;
    p_monto_electronico := v_total;
  ELSIF COALESCE(p_monto_efectivo, 0) + COALESCE(p_monto_electronico, 0) <> v_total THEN
    RAISE EXCEPTION 'El desglose mixto no cuadra con el total';
  END IF;

  INSERT INTO ventas_mostrador (
    panaderia_id, total, medio_pago, detalle, registrado_por, turno_id,
    monto_efectivo, monto_electronico
  ) VALUES (
    p_panaderia, v_total, p_medio_pago, v_detalle, auth.uid(), p_turno_id,
    COALESCE(p_monto_efectivo, 0), COALESCE(p_monto_electronico, 0)
  )
  RETURNING id INTO v_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(v_detalle)
  LOOP
    SELECT COALESCE(control_stock, false) INTO v_control
    FROM productos WHERE id = (v_line->>'producto_id')::uuid;
    IF v_control THEN
      PERFORM public.ajustar_stock(
        (v_line->>'producto_id')::uuid,
        -((v_line->>'cantidad')::numeric),
        'venta',
        v_id::text,
        'Venta mostrador'
      );
    END IF;
  END LOOP;

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.confirmar_pedido_mayorista(p_pedido UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ped RECORD;
  v_item RECORD;
  v_prod RECORD;
  v_disp NUMERIC;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado';
  END IF;

  SELECT * INTO v_ped FROM public.pedidos_mayoristas WHERE id = p_pedido FOR UPDATE;
  IF v_ped.id IS NULL OR NOT public.is_member(v_ped.panaderia_id) THEN
    RAISE EXCEPTION 'Pedido no encontrado';
  END IF;
  IF v_ped.estado <> 'borrador' THEN
    RAISE EXCEPTION 'Solo se confirma un pedido en borrador';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pedido_mayorista_items WHERE pedido_id = p_pedido) THEN
    RAISE EXCEPTION 'El pedido no tiene productos';
  END IF;

  FOR v_item IN
    SELECT * FROM public.pedido_mayorista_items WHERE pedido_id = p_pedido
  LOOP
    SELECT id, nombre, stock, COALESCE(stock_reservado, 0) AS stock_reservado,
           COALESCE(control_stock, false) AS control_stock
    INTO v_prod
    FROM public.productos
    WHERE id = v_item.producto_id AND panaderia_id = v_ped.panaderia_id
    FOR UPDATE;

    IF v_prod.id IS NULL THEN
      RAISE EXCEPTION 'Producto no encontrado';
    END IF;
    IF v_prod.control_stock THEN
      v_disp := COALESCE(v_prod.stock, 0) - COALESCE(v_prod.stock_reservado, 0);
      IF v_disp < v_item.cantidad THEN
        RAISE EXCEPTION 'Stock insuficiente para %', v_prod.nombre;
      END IF;
      PERFORM set_config('sissa.stock_write', 'on', true);
      UPDATE public.productos
      SET stock_reservado = COALESCE(stock_reservado, 0) + v_item.cantidad,
          updated_at = now()
      WHERE id = v_prod.id;
    END IF;
  END LOOP;

  UPDATE public.pedidos_mayoristas
  SET estado = 'confirmado', updated_at = now()
  WHERE id = p_pedido;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancelar_pedido_mayorista(p_pedido UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ped RECORD;
  v_item RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado';
  END IF;

  SELECT * INTO v_ped FROM public.pedidos_mayoristas WHERE id = p_pedido FOR UPDATE;
  IF v_ped.id IS NULL OR NOT public.is_member(v_ped.panaderia_id) THEN
    RAISE EXCEPTION 'Pedido no encontrado';
  END IF;
  IF v_ped.estado IN ('despachado', 'cancelado') THEN
    RAISE EXCEPTION 'Este pedido ya no se puede cancelar';
  END IF;

  IF v_ped.estado = 'confirmado' THEN
    FOR v_item IN
      SELECT i.*, COALESCE(p.control_stock, false) AS control_stock
      FROM public.pedido_mayorista_items i
      JOIN public.productos p ON p.id = i.producto_id
      WHERE i.pedido_id = p_pedido
    LOOP
      IF v_item.control_stock THEN
        PERFORM set_config('sissa.stock_write', 'on', true);
        UPDATE public.productos
        SET stock_reservado = GREATEST(0, COALESCE(stock_reservado, 0) - v_item.cantidad),
            updated_at = now()
        WHERE id = v_item.producto_id;
      END IF;
    END LOOP;
  END IF;

  UPDATE public.pedidos_mayoristas
  SET estado = 'cancelado', updated_at = now()
  WHERE id = p_pedido;
END;
$$;

CREATE OR REPLACE FUNCTION public.despachar_pedido_mayorista(
  p_pedido UUID,
  p_a_credito BOOLEAN DEFAULT true
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ped RECORD;
  v_cli RECORD;
  v_item RECORD;
  v_nuevo_saldo INTEGER;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado';
  END IF;

  SELECT * INTO v_ped FROM public.pedidos_mayoristas WHERE id = p_pedido FOR UPDATE;
  IF v_ped.id IS NULL OR NOT public.is_member(v_ped.panaderia_id) THEN
    RAISE EXCEPTION 'Pedido no encontrado';
  END IF;
  IF v_ped.estado <> 'confirmado' THEN
    RAISE EXCEPTION 'Confirma el pedido antes de despachar';
  END IF;

  SELECT * INTO v_cli FROM public.clientes WHERE id = v_ped.cliente_id FOR UPDATE;
  IF v_cli.id IS NULL THEN
    RAISE EXCEPTION 'Cliente no encontrado';
  END IF;

  IF p_a_credito THEN
    IF COALESCE(v_cli.cupo_credito, 0) <= 0 THEN
      RAISE EXCEPTION 'Este cliente no tiene cupo de crédito';
    END IF;
    IF COALESCE(v_cli.saldo_cartera, 0) + v_ped.total > v_cli.cupo_credito THEN
      RAISE EXCEPTION 'El pedido supera el cupo de crédito del cliente';
    END IF;
  END IF;

  FOR v_item IN
    SELECT i.*, COALESCE(p.control_stock, false) AS control_stock
    FROM public.pedido_mayorista_items i
    JOIN public.productos p ON p.id = i.producto_id
    WHERE i.pedido_id = p_pedido
  LOOP
    IF v_item.control_stock THEN
      PERFORM set_config('sissa.stock_write', 'on', true);
      UPDATE public.productos
      SET stock_reservado = GREATEST(0, COALESCE(stock_reservado, 0) - v_item.cantidad),
          updated_at = now()
      WHERE id = v_item.producto_id;
      PERFORM public.ajustar_stock(
        v_item.producto_id,
        -v_item.cantidad,
        'venta',
        p_pedido::text,
        'Despacho mayorista'
      );
    END IF;
  END LOOP;

  IF p_a_credito THEN
    v_nuevo_saldo := COALESCE(v_cli.saldo_cartera, 0) + v_ped.total;
    UPDATE public.clientes
    SET saldo_cartera = v_nuevo_saldo, updated_at = now()
    WHERE id = v_cli.id;
    INSERT INTO public.cartera_movimientos (
      panaderia_id, cliente_id, tipo, monto, saldo_despues, pedido_id, notas, creado_por
    ) VALUES (
      v_ped.panaderia_id, v_cli.id, 'cargo', v_ped.total, v_nuevo_saldo, p_pedido,
      'Despacho a crédito', auth.uid()
    );
  END IF;

  UPDATE public.pedidos_mayoristas
  SET estado = 'despachado', a_credito = p_a_credito, updated_at = now()
  WHERE id = p_pedido;
END;
$$;

CREATE OR REPLACE FUNCTION public.registrar_abono_cartera(
  p_cliente UUID,
  p_monto INTEGER,
  p_medio_pago TEXT DEFAULT 'efectivo',
  p_notas TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cli RECORD;
  v_nuevo INTEGER;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado';
  END IF;
  IF p_monto IS NULL OR p_monto <= 0 THEN
    RAISE EXCEPTION 'El abono debe ser mayor a cero';
  END IF;

  SELECT * INTO v_cli FROM public.clientes WHERE id = p_cliente FOR UPDATE;
  IF v_cli.id IS NULL OR NOT public.is_member(v_cli.panaderia_id) THEN
    RAISE EXCEPTION 'Cliente no encontrado';
  END IF;
  IF p_monto > COALESCE(v_cli.saldo_cartera, 0) THEN
    RAISE EXCEPTION 'El abono supera el saldo pendiente';
  END IF;

  v_nuevo := COALESCE(v_cli.saldo_cartera, 0) - p_monto;
  UPDATE public.clientes
  SET saldo_cartera = v_nuevo, updated_at = now()
  WHERE id = v_cli.id;

  INSERT INTO public.cartera_movimientos (
    panaderia_id, cliente_id, tipo, monto, saldo_despues, medio_pago, notas, creado_por
  ) VALUES (
    v_cli.panaderia_id, v_cli.id, 'abono', p_monto, v_nuevo, p_medio_pago, p_notas, auth.uid()
  );

  RETURN v_nuevo;
END;
$$;

REVOKE ALL ON FUNCTION public.confirmar_pedido_mayorista(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancelar_pedido_mayorista(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.despachar_pedido_mayorista(UUID, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.registrar_abono_cartera(UUID, INTEGER, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.confirmar_pedido_mayorista(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancelar_pedido_mayorista(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.despachar_pedido_mayorista(UUID, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_abono_cartera(UUID, INTEGER, TEXT, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
