-- Control de Flota IMT: notificaciones push a los teléfonos de los choferes.
-- Ejecutar UNA vez en Supabase > SQL Editor. Es seguro volver a ejecutarlo; no borra nada.

-- Claves de envío (VAPID). La clave privada queda en esta tabla, sin política de lectura:
-- solo la lee el proceso diario de GitHub con la clave de servicio.
create table if not exists public.push_cfg (k text primary key, v text not null);
alter table public.push_cfg enable row level security;

-- La app lee solo la clave pública, con esta función.
create or replace function public.push_pub() returns text
language sql security definer set search_path = public as $$ select v from public.push_cfg where k = 'public' $$;
grant execute on function public.push_pub() to anon, authenticated;

-- Cada teléfono guarda su nombre, sus vehículos favoritos y su suscripción (colección "chofer").
insert into public.perms (role, coll, op)
select r, 'chofer', o from unnest(array['op','mec','lav','comb','adm']) r, unnest(array['select','insert','update','delete']) o
on conflict do nothing;

-- La regla docs_guard limita a los teléfonos sin PIN (solo Operador) a guardar km y daños.
-- Se agrega una excepción para la colección "chofer" (nombre, favoritos y suscripción del teléfono).
-- Toma la definición actual de la función y le agrega esa excepción; es seguro ejecutarlo más de una vez.
do $$
declare d text;
begin
  d := pg_get_functiondef('public.docs_guard'::regproc);
  if position('new.coll = ''chofer''' in d) > 0 then
    raise notice 'La excepción para chofer ya estaba aplicada.';
    return;
  end if;
  d := replace(d, 'if not only_op then return new; end if;', 'if not only_op or new.coll = ''chofer'' then return new; end if;');
  if position('new.coll = ''chofer''' in d) = 0 then
    raise exception 'No se encontró el texto de docs_guard que había que cambiar';
  end if;
  execute d;
end $$;
