// Gate RD-109 (Eng. Chefe 12/12/2026) · main vermelha 16:41Z: a #8934 criou uma cópia de segurança com
// CREATE TABLE ... AS sem RLS e legível pelo anon; o @pos (seguranca-search-path-prb) só pegou em produção.
// Prova a régua scripts/merge/migration-tabela-rls.ts (casos) e que ela roda no check_migrations (check exigido).
import { readFileSync } from 'node:fs'
import { tabelasSemProtecao } from '../merge/migration-tabela-rls'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }
const reprova = (s: string) => tabelasSemProtecao(s).length > 0

// O caso real da #8934 reprova.
ok(reprova(`CREATE TABLE IF NOT EXISTS public.blueprint_tela_requisito_bkp_rd100_1214 AS
  SELECT id, tela_nome FROM public.blueprint_tela_requisito WHERE false;`), 'CREATE TABLE ... AS sem RLS (caso #8934) reprova')
ok(reprova('CREATE TABLE public.t (id int); ALTER TABLE public.t ENABLE ROW LEVEL SECURITY;'), 'RLS sem REVOKE anon reprova')
ok(reprova('CREATE TABLE public.t (id int); REVOKE ALL ON public.t FROM anon;'), 'REVOKE sem RLS reprova')
ok(reprova('CREATE TABLE t (id int); ALTER TABLE t ENABLE ROW LEVEL SECURITY; REVOKE ALL ON outra FROM anon;'), 'REVOKE de outra tabela não cobre')
ok(reprova('-- ALTER TABLE t ENABLE ROW LEVEL SECURITY;\nCREATE TABLE t (id int); REVOKE ALL ON t FROM anon;'), 'RLS só em comentário não vale')

// Protegida passa.
ok(!reprova(`CREATE TABLE IF NOT EXISTS public.t (id int);
ALTER TABLE public.t ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.t FROM anon, PUBLIC;`), 'tabela com RLS + REVOKE anon passa')
ok(!reprova('CREATE TABLE "t" (id int); ALTER TABLE IF EXISTS t ENABLE ROW LEVEL SECURITY; REVOKE SELECT ON t, u FROM PUBLIC;'), 'aspas, IF EXISTS e lista no REVOKE passam')
ok(!reprova('CREATE TABLE t (id int); ALTER TABLE t ENABLE ROW LEVEL SECURITY; REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;'), 'REVOKE em todas as tabelas do schema cobre')
ok(!reprova('CREATE OR REPLACE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $f$ BEGIN CREATE TEMP TABLE x (i int); END $f$;'), 'tabela dentro de corpo de função não conta')
ok(!reprova('CREATE TABLE auditoria.t (id int);'), 'tabela fora do public não conta')
ok(!reprova('ALTER TABLE public.t ADD COLUMN x int;'), 'migration sem tabela nova passa')

// Roda no check_migrations (exigido pela fila) e o escopo do workflow inclui a régua.
const wf = readFileSync('.github/workflows/check-migrations.yml', 'utf8')
ok(/tsx scripts\/merge\/migration-tabela-rls\.ts/.test(wf), 'check_migrations roda migration-tabela-rls.ts')
ok(/migration-tabela-rls\\\.ts/.test(wf), 'mudar a régua aciona o check_migrations (escopo)')

if (falhas) { console.error(`\n${falhas} falha(s) no gate check-migration-tabela-rls`); process.exit(1) }
console.log('\ncheck-migration-tabela-rls: OK')
