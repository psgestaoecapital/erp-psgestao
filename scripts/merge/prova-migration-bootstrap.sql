-- Bootstrap do Postgres efêmero da prova de migration (prova-migration-pr.yml).
-- A imagem supabase/postgres (major 17) já traz os papéis anon/authenticated/service_role e as extensões; o
-- `supabase db dump` NÃO exporta os schemas gerenciados (auth/storage). Aqui garantimos o mínimo que uma migration
-- de produção costuma referenciar, para não dar FALSO-vermelho:
--   - schema auth + helpers auth.uid()/auth.role()/auth.jwt()/auth.email();
--   - o ledger supabase_migrations.schema_migrations;
--   - os papéis (idempotente, caso a imagem base não os traga);
--   - schema extensions + extensões comuns (best-effort: a que faltar na imagem é ignorada).
-- Roda ANTES da restauração do esquema de produção. Nunca escreve dado de cliente (só estrutura).

create schema if not exists auth;
create schema if not exists storage;
create schema if not exists extensions;
create schema if not exists supabase_migrations;

create table if not exists supabase_migrations.schema_migrations (
  version    text primary key,
  name       text,
  statements text[]
);

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon')          then create role anon          nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role')  then create role service_role  nologin noinherit bypassrls; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then create role authenticator  login noinherit password 'postgres'; end if;
end $$;

-- Helpers do schema auth (os mesmos nomes/semântica do PostgREST).
create or replace function auth.uid() returns uuid
  language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid; $$;

create or replace function auth.role() returns text
  language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.role', true), '')::text; $$;

create or replace function auth.email() returns text
  language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.email', true), '')::text; $$;

create or replace function auth.jwt() returns jsonb
  language sql stable
  as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb; $$;

-- Extensões comuns (best-effort): uma de cada vez, ignorando a que não existir na imagem.
do $$
declare ext text;
begin
  foreach ext in array array['uuid-ossp','pgcrypto','pg_trgm','unaccent','btree_gist','citext'] loop
    begin
      execute format('create extension if not exists %I with schema extensions', ext);
    exception when others then
      raise notice 'extensão % indisponível na imagem (ignorada): %', ext, sqlerrm;
    end;
  end loop;
end $$;
