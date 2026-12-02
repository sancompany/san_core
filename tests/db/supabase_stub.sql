-- Reproduz, num Postgres puro, o mínimo do ambiente Supabase de que as migrations
-- dependem: os papéis anon/authenticated/service_role, o schema auth com auth.uid()
-- e os privilégios padrão que o Supabase concede em public. Só para teste.

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema auth;
create table auth.users (
  id                  uuid primary key,
  email               text,
  raw_user_meta_data  jsonb default '{}'
);

create function auth.uid() returns uuid language sql stable as $$
  -- igual ao do Supabase: sessão sem JWT (string vazia ou ausente) devolve null
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;

-- O Supabase concede tudo por padrão; as migrations precisam retirar o que não querem.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

-- O banco é compartilhado com a Mostraí (schema public): um objeto dela, com
-- os privilégios que ela tem, para o teste de isolamento provar que a
-- migration do Core não mexe em nada fora do schema `sancocore`.
create table public.mostrai_existente (id integer primary key);
grant select on public.mostrai_existente to anon, authenticated;
create function public.mostrai_funcao() returns integer language sql as $$ select 1 $$;

-- Storage do Supabase, no mínimo que a migration do acervo usa: buckets, objetos
-- com RLS e um bucket público da Mostraí ("criativos") com um arquivo, para o teste
-- provar que as políticas do Core só alcançam o bucket do Core.
create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (
  id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id), name text not null, owner uuid
);
alter table storage.objects enable row level security;
grant all on storage.buckets, storage.objects to anon, authenticated, service_role;
insert into storage.buckets (id, name, public) values ('criativos', 'criativos', true);
insert into storage.objects (bucket_id, name) values ('criativos', 'mostrai/anuncio.png');
