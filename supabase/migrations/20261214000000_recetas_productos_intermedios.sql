-- Permite usar productos elaborados como insumos y valida ciclos recursivos.

CREATE OR REPLACE FUNCTION public.receta_tiene_ciclo(p_producto UUID, p_insumo UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cycle BOOLEAN;
BEGIN
  IF p_producto = p_insumo THEN
    RETURN true;
  END IF;

  WITH RECURSIVE dependencias AS (
    SELECT ri.producto_id AS producto_id,
           ri.insumo_id AS insumo_id,
           ARRAY[ri.producto_id, ri.insumo_id] AS ruta
    FROM public.receta_items ri
    WHERE ri.producto_id = p_insumo

    UNION ALL

    SELECT ri.producto_id,
           ri.insumo_id,
           ruta || ri.insumo_id
    FROM public.receta_items ri
    JOIN dependencias d ON d.insumo_id = ri.producto_id
    WHERE NOT ri.insumo_id = ANY (ruta)
  )
  SELECT EXISTS (
    SELECT 1
    FROM dependencias
    WHERE insumo_id = p_producto
  ) INTO v_cycle;

  RETURN v_cycle;
END;
$$;

CREATE OR REPLACE FUNCTION public.guardar_receta(p_producto UUID, p_items JSONB)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prod RECORD;
  v_line JSONB;
  v_insumo UUID;
  v_qty NUMERIC;
  v_ins RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado';
  END IF;

  SELECT id, panaderia_id, producible, tipo
  INTO v_prod
  FROM public.productos
  WHERE id = p_producto
  FOR UPDATE;

  IF v_prod.id IS NULL OR NOT public.is_member(v_prod.panaderia_id) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;
  IF NOT COALESCE(v_prod.producible, false)
     OR COALESCE(v_prod.tipo::text, 'venta') = 'materia_prima' THEN
    RAISE EXCEPTION 'Solo se arma receta de productos que se elaboran en el local';
  END IF;

  IF NOT public.usuario_tiene_permiso(v_prod.panaderia_id, 'produccion_recetas')
     AND NOT COALESCE((SELECT plataforma_admin FROM public.profiles WHERE id = auth.uid()), false) THEN
    RAISE EXCEPTION 'Sin permiso para editar recetas';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Receta inválida';
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_insumo := NULLIF(v_line->>'insumo_id', '')::uuid;
    v_qty := (v_line->>'cantidad_por_unidad')::numeric;
    IF v_insumo IS NULL OR v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Cada insumo necesita cantidad mayor a 0';
    END IF;

    SELECT id, panaderia_id, tipo, producible, nombre, unidad_base
    INTO v_ins
    FROM public.productos
    WHERE id = v_insumo;

    IF v_ins.id IS NULL
       OR v_ins.panaderia_id <> v_prod.panaderia_id
       OR (
         COALESCE(v_ins.tipo::text, 'venta') <> 'materia_prima'
         AND NOT COALESCE(v_ins.producible, false)
       ) THEN
      RAISE EXCEPTION 'El insumo debe ser materia prima o un producto elaborado de este local';
    END IF;

    IF public.receta_tiene_ciclo(p_producto, v_insumo) THEN
      RAISE EXCEPTION 'La receta genera una dependencia circular con %', v_ins.nombre;
    END IF;
  END LOOP;

  DELETE FROM public.receta_items
  WHERE producto_id = p_producto AND panaderia_id = v_prod.panaderia_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_insumo := NULLIF(v_line->>'insumo_id', '')::uuid;
    v_qty := (v_line->>'cantidad_por_unidad')::numeric;
    INSERT INTO public.receta_items (panaderia_id, producto_id, insumo_id, cantidad_por_unidad)
    VALUES (v_prod.panaderia_id, p_producto, v_insumo, v_qty);
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.receta_tiene_ciclo(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guardar_receta(UUID, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.receta_tiene_ciclo(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.guardar_receta(UUID, JSONB) TO authenticated;

NOTIFY pgrst, 'reload schema';
