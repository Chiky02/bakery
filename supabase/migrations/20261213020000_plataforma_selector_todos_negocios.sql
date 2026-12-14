-- El administrador de plataforma puede listar y seleccionar todos los negocios.

CREATE OR REPLACE FUNCTION public.my_panaderia_ids()
RETURNS SETOF UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id
  FROM public.panaderias
  WHERE EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND plataforma_admin = true
  )

  UNION

  SELECT panaderia_id
  FROM public.miembros
  WHERE user_id = auth.uid()
    AND activo = true;
$$;

DROP POLICY IF EXISTS "panaderias_update_owner" ON public.panaderias;
CREATE POLICY "panaderias_update_owner" ON public.panaderias
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND plataforma_admin = true
    )
    OR public.has_rol(id, ARRAY['dueno','admin']::user_role[])
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND plataforma_admin = true
    )
    OR public.has_rol(id, ARRAY['dueno','admin']::user_role[])
  );

NOTIFY pgrst, 'reload schema';
