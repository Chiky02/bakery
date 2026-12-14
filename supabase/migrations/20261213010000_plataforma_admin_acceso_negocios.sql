-- El administrador de plataforma puede acceder a todos los negocios sin ser miembro.
-- La impersonación sigue siendo una vista simulada separada.

CREATE OR REPLACE FUNCTION public.is_member(p_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE id = auth.uid()
        AND plataforma_admin = true
    )
    OR EXISTS (
      SELECT 1
      FROM public.miembros
      WHERE panaderia_id = p_id
        AND user_id = auth.uid()
        AND activo = true
    );
$$;

NOTIFY pgrst, 'reload schema';
