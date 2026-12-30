-- Usuarios compartidos de la version web. Se ejecuta una vez en Supabase.
-- La clave publica de la web solo puede usar las tres funciones: ni tocar la
-- tabla ni borrar usuarios. No hay contraseñas, por decision del usuario:
-- quien sepa un nombre puede entrar con el.
create table if not exists public.usuarios (
  clave    text primary key check (char_length(clave) between 1 and 40),
  nombre   text not null check (char_length(nombre) between 1 and 20),
  version  integer not null default 1,
  datos    jsonb not null check (jsonb_typeof(datos) = 'object' and octet_length(datos::text) < 1000000),
  creado   timestamptz not null default now(),
  cambiado timestamptz not null default now()
);
alter table public.usuarios enable row level security;
revoke all on public.usuarios from public, anon, authenticated;

create or replace function public.listar_usuarios()
returns table (clave text, nombre text, version integer, datos jsonb)
language sql stable security definer set search_path = ''
as $$ select u.clave, u.nombre, u.version, u.datos from public.usuarios u order by u.creado $$;

-- Devuelve false si el nombre ya esta cogido.
create or replace function public.crear_usuario(p_clave text, p_nombre text, p_datos jsonb)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if (select count(*) from public.usuarios) >= 50 then
    raise exception 'Ya no caben más usuarios';
  end if;
  insert into public.usuarios (clave, nombre, datos) values (p_clave, p_nombre, p_datos)
  on conflict do nothing;
  return found;
end $$;

-- Devuelve false si otro dispositivo guardo antes: hay que releer y repetir.
create or replace function public.guardar_usuario(p_clave text, p_version integer, p_datos jsonb)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  update public.usuarios set datos = p_datos, version = version + 1, cambiado = now()
  where clave = p_clave and version = p_version;
  return found;
end $$;

revoke execute on function public.listar_usuarios(), public.crear_usuario(text, text, jsonb),
  public.guardar_usuario(text, integer, jsonb) from public, authenticated;
grant execute on function public.listar_usuarios(), public.crear_usuario(text, text, jsonb),
  public.guardar_usuario(text, integer, jsonb) to anon;
