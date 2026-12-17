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
