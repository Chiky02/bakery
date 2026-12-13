-- Catálogo ampliado de materia prima y relación múltiple proveedor-insumo.

ALTER TABLE public.productos
  ADD COLUMN IF NOT EXISTS codigo_barras_ean14 TEXT,
  ADD COLUMN IF NOT EXISTS precio_unitario NUMERIC(14, 3),
  ADD COLUMN IF NOT EXISTS precio_presentacion NUMERIC(14, 3),
  ADD COLUMN IF NOT EXISTS unidad_base TEXT NOT NULL DEFAULT 'unidad',
  ADD COLUMN IF NOT EXISTS unidad_compra TEXT,
  ADD COLUMN IF NOT EXISTS unidades_por_presentacion NUMERIC(12, 3) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS factor_presentacion_base NUMERIC(12, 3) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS lote_controlado BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS vida_util_dias INTEGER,
  ADD COLUMN IF NOT EXISTS rendimiento_por_unidad NUMERIC(12, 3) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS merma_porcentaje NUMERIC(5, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS proveedor_preferido_id UUID;

CREATE TABLE IF NOT EXISTS public.proveedor_insumos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  panaderia_id UUID NOT NULL REFERENCES public.panaderias(id) ON DELETE CASCADE,
  proveedor_id UUID NOT NULL REFERENCES public.proveedores(id) ON DELETE CASCADE,
  producto_id UUID NOT NULL REFERENCES public.productos(id) ON DELETE CASCADE,
  codigo_catalogo TEXT,
  nombre_catalogo TEXT,
  codigo_barras_ean13 TEXT,
  codigo_barras_ean14 TEXT,
  presentacion TEXT,
  unidad_base TEXT,
  unidad_compra TEXT,
  unidades_por_presentacion NUMERIC(12, 3) NOT NULL DEFAULT 1,
  costo_unitario NUMERIC(14, 3),
  costo_presentacion NUMERIC(14, 3),
  tiempo_entrega_dias INTEGER,
  cantidad_minima NUMERIC(12, 3) NOT NULL DEFAULT 0,
  activo BOOLEAN NOT NULL DEFAULT true,
  preferido BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (proveedor_id, producto_id)
);

CREATE INDEX IF NOT EXISTS idx_proveedor_insumos_panaderia
  ON public.proveedor_insumos(panaderia_id);
CREATE INDEX IF NOT EXISTS idx_proveedor_insumos_producto
  ON public.proveedor_insumos(producto_id);
CREATE INDEX IF NOT EXISTS idx_proveedor_insumos_proveedor
  ON public.proveedor_insumos(proveedor_id);

ALTER TABLE public.recepcion_items
  ADD COLUMN IF NOT EXISTS lote TEXT,
  ADD COLUMN IF NOT EXISTS fecha_vencimiento DATE,
  ADD COLUMN IF NOT EXISTS codigo_catalogo TEXT,
  ADD COLUMN IF NOT EXISTS proveedor_insumo_id UUID REFERENCES public.proveedor_insumos(id) ON DELETE SET NULL;

ALTER TABLE public.proveedor_insumos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "proveedor_insumos_select" ON public.proveedor_insumos;
CREATE POLICY "proveedor_insumos_select" ON public.proveedor_insumos
  FOR SELECT TO authenticated
  USING (public.is_member(panaderia_id));

DROP POLICY IF EXISTS "proveedor_insumos_write" ON public.proveedor_insumos;
CREATE POLICY "proveedor_insumos_write" ON public.proveedor_insumos
  FOR ALL TO authenticated
  USING (public.is_member(panaderia_id))
  WITH CHECK (public.is_member(panaderia_id));

CREATE OR REPLACE FUNCTION public.set_preferred_insumo_supplier()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.preferido AND NEW.activo THEN
    UPDATE public.proveedor_insumos
    SET preferido = false,
        updated_at = now()
    WHERE panaderia_id = NEW.panaderia_id
      AND producto_id = NEW.producto_id
      AND id <> NEW.id
      AND preferido;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_preferred_insumo_supplier ON public.proveedor_insumos;
CREATE TRIGGER trg_preferred_insumo_supplier
AFTER INSERT OR UPDATE OF preferido, activo, producto_id
ON public.proveedor_insumos
FOR EACH ROW
EXECUTE FUNCTION public.set_preferred_insumo_supplier();

NOTIFY pgrst, 'reload schema';
