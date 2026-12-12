// Gate (CEO/Eng. Chefe 09/12) — prova da migration ANTES do merge num Postgres efêmero do CI. Prova (1) a fiação do
// workflow .github/workflows/prova-migration-pr.yml (pull_request + paths supabase/migrations; service supabase/postgres
// major 17; pg_dump --schema-only COM privilégios e policies; cache do dump por 1 h; NUNCA sobe o dump como artifact;
// aplica pelo mesmo script scripts/ci/prova-migration-aplicar.sh com ON_ERROR_STOP) e (2) três cenários do script de
// aplicação (migration boa passa; JSON inválido falha; ON CONFLICT sem alvo falha).
//
// Gates rodam no gates.yml SEM banco (checagem estática). Os três cenários precisam de um Postgres: rodam só quando há
// um alcançável (env PROVA_PG_URL, ou localhost:5432 respondendo). Sem banco, são PULADOS com aviso — o gate segue
// verde e estático. O workflow prova-migration-pr.yml exercita o caminho real em toda PR com migration.
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { execSync, execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

// ---- (1) fiação do workflow ----
const WF = '.github/workflows/prova-migration-pr.yml'
ok(existsSync(WF), `${WF} existe`)
const wf = existsSync(WF) ? readFileSync(WF, 'utf8') : ''
ok(/on:[\s\S]*pull_request:/.test(wf), 'dispara em pull_request')
ok(/paths:[\s\S]*supabase\/migrations/.test(wf), 'só quando a PR toca supabase/migrations/**')
ok(/image:\s*supabase\/postgres:17\./.test(wf), 'service container supabase/postgres major 17 (traz anon/authenticated/service_role)')
// Dump SÓ do esquema (nenhum dado — LGPD): `supabase db dump` do CLI linkado (padrão = schema-only, sem papéis; nunca
// --data-only/--role-only) — mesmo CLI/link/segredos do deploy-migrations (CEO 10/12: o pooler fixo aws-0 não achava o
// tenant) — ou, alternativa, pg_dump --schema-only. Confere a linha de COMANDO, não comentário.
const dumpCli = /^\s*supabase db dump --linked\b(?![^\n]*--(data|role)-only)[^\n]*$/m.test(wf)
  && /supabase link --project-ref/.test(wf) && /supabase\/setup-cli@/.test(wf)
const dumpPg = /^\s*\S*pg_dump\b[^\n]*--schema-only/m.test(wf)
ok(dumpCli || dumpPg, 'dump só do esquema (supabase db dump --linked, ou pg_dump --schema-only) — nenhum dado, LGPD')
ok(!/aws-0-sa-east-1\.pooler/.test(wf.split('\n').filter(l => !/^\s*#/.test(l)).join('\n')),
  'não fixa o pooler aws-0-sa-east-1 (não acha o tenant do projeto) — a conexão vem do supabase link')
ok(!/--no-privileges/.test(wf) && !/--no-acl/.test(wf), 'mantém privilégios e policies no dump (para pegar erro de permissão)')
ok(/actions\/cache/.test(wf) && /schema-prod-/.test(wf), 'cacheia o dump por 1 h (actions/cache, chave por hora)')
ok(/\+%Y%m%d%H/.test(wf), 'a chave do cache é a HORA corrente (um pg_dump por hora, não por PR)')
ok(/scripts\/ci\/prova-migration-aplicar\.sh/.test(wf), 'aplica pelo mesmo script scripts/ci/prova-migration-aplicar.sh')
ok(/ON_ERROR_STOP|prova-migration-aplicar/.test(wf), 'falha no primeiro erro (ON_ERROR_STOP via o script de aplicação)')
// NUNCA subir o dump como artifact (repo público). Se houver upload-artifact, o path não pode ser o dump.
const subiuDump = /upload-artifact[\s\S]*?(schema-prod|\$\{\{\s*env\.ESQUEMA)/.test(wf)
ok(!subiuDump, 'NUNCA sobe o dump de esquema como artifact (repo público)')

// PREVENÇÃO RD-109 / lição esteira #2 — a prova CEDE A VEZ ao deploy-migrations da main ANTES do dump. O pg_dump do
// esquema segura ACCESS SHARE em ~1.500 objetos por ~10 min e bloqueia o ALTER do deploy-migrations (ACCESS EXCLUSIVE),
// derrubando a main (≥3×: 10/12 14:57Z/17:02Z, 12/12 19:40–20:27Z). Enquanto um deploy roda, nenhum dump novo começa →
// o conjunto de dumps só drena e o retry do deploy ganha a trava. Confere: permissão actions:read; o passo que lê os
// runs do deploy-migrations da main e espera; e que ele só roda no cache miss (quando de fato vai dumpar).
ok(/permissions:[\s\S]*?actions:\s*read/.test(wf), 'tem permissão actions: read (para ler os runs do deploy-migrations da main)')
const cede = wf.match(/- name:[^\n]*[Cc]ede a vez[\s\S]*?(?=\n {6}- )/)
ok(!!cede, 'há o passo "Cede a vez ao deploy-migrations" antes do dump')
if (cede) {
  const c = cede[0]
  ok(/if:\s*steps\.cache\.outputs\.cache-hit != 'true'/.test(c), 'o passo "cede a vez" só roda no cache miss (quando vai dumpar)')
  ok(/deploy-migrations\.yml\/runs\?branch=main/.test(c), 'lê os runs do deploy-migrations da main')
  ok(/in_progress[\s\S]*queued|queued[\s\S]*in_progress/.test(c) && /sleep\s+30/.test(c), 'espera (sleep) enquanto há deploy in_progress/queued')
}
// o dump só acontece depois do passo "cede a vez" (ordem no YAML)
ok(wf.indexOf('Cede a vez') < wf.indexOf('Dump do esquema de produção (schema-only'), 'o dump vem DEPOIS do passo "cede a vez"')

// ---- script de aplicação existe e tem as garantias ----
const script = resolve('scripts/ci/prova-migration-aplicar.sh')
ok(existsSync(script), 'scripts/ci/prova-migration-aplicar.sh existe')
const sh = existsSync(script) ? readFileSync(script, 'utf8') : ''
ok(/ON_ERROR_STOP=1/.test(sh), 'o script aplica as migrations com ON_ERROR_STOP=1')
ok(/GITHUB_STEP_SUMMARY/.test(sh), 'o script escreve o erro no resumo do job (GITHUB_STEP_SUMMARY)')
// GUARDA (CEO 10/12): restauração vazia = INCONCLUSIVA + exit 0 (infra da prova), nunca reprova a migration.
ok(/table_schema='public'\) >= 100/.test(sh) && /to_regclass\('public\.module_catalog'\)/.test(sh),
  'guarda confere o esquema restaurado (>= 100 tabelas no public e public.module_catalog) antes das migrations')
ok(/::warning::prova INCONCLUSIVA[\s\S]{0,400}exit 0/.test(sh), 'restauração vazia → ::warning:: INCONCLUSIVA e exit 0')
ok(/COMMENT ON EXTENSION/.test(sh), 'remove o COMMENT ON EXTENSION multilinha que o supabase db dump deixa órfão')

// ---- (2) cenários contra um Postgres, se houver ----
function pgDisponivel(): string | null {
  const url = process.env.PROVA_PG_URL
  if (url) return url
  const tent = 'postgresql://postgres:postgres@localhost:5432/postgres'
  try { execSync(`psql "${tent}" -c 'select 1' -tA`, { stdio: 'pipe', timeout: 5000 }); return tent } catch { return null }
}

const pg = pgDisponivel()
if (!pg) {
  console.log('• (cenários de aplicação PULADOS: sem Postgres alcançável — gates.yml roda estático. ' +
    'Defina PROVA_PG_URL para exercitá-los localmente; o prova-migration-pr.yml cobre o caminho real.)')
} else {
  const dir = mkdtempSync(join(tmpdir(), 'prova-mig-'))
  const roda = (sql: string): boolean => {
    const f = join(dir, 'm.sql'); writeFileSync(f, sql)
    try { execFileSync('bash', [script], { env: { ...process.env, PGURL: pg, MIGRACOES: f }, stdio: 'pipe' }); return true }
    catch { return false }
  }
  // schema limpo entre cenários
  const limpa = () => execSync(`psql "${pg}" -c 'drop schema if exists public cascade; create schema public;'`, { stdio: 'pipe' })
  limpa(); ok(roda('create table t (id int primary key); insert into t values (1);'), '(a) migration boa PASSA')
  limpa(); ok(!roda(`select '{invalido}'::jsonb;`), '(b) JSON inválido FALHA')
  limpa(); ok(!roda('create table t2 (id int); insert into t2 values (1) on conflict do update set id = 1;'),
    '(c) ON CONFLICT sem alvo FALHA')
  // (d)/(e) guarda da restauração: dump que não cria o public → INCONCLUSIVA e exit 0; esquema restaurado → reprova.
  const comEsquema = (schema: string, sql: string): { rc: number; out: string } => {
    const s = join(dir, 's.sql'); writeFileSync(s, schema); const f = join(dir, 'm.sql'); writeFileSync(f, sql)
    try {
      const out = execFileSync('bash', [script], { env: { ...process.env, PGURL: pg, SCHEMA_SQL: s, MIGRACOES: f }, stdio: 'pipe' })
      return { rc: 0, out: String(out) }
    } catch (e: any) { return { rc: e.status ?? 1, out: String(e.stdout ?? '') } }
  }
  const migRuim = 'insert into public.module_catalog values (1) on conflict do update set id = 1;'
  // dump como o do CLI: COMMENT ON EXTENSION multilinha comentado só na 1ª linha (com aspa no meio) + 100 tabelas.
  const dump = "CREATE EXTENSION IF NOT EXISTS plpgsql;\n-- COMMENT ON EXTENSION plpgsql IS 'linha 1\n2) job do d'' a; x\nfim';\n" +
    'create table public.module_catalog (id int primary key);\n' +
    "do $$ begin for i in 1..100 loop execute format('create table public.t_%s (id int)', i); end loop; end $$;\n"
  limpa(); const d = comEsquema("select 1;\ncreate table public.so_uma (id int;\n", migRuim)
  ok(d.rc === 0 && /INCONCLUSIVA/.test(d.out), '(d) restauração vazia → INCONCLUSIVA e exit 0 (não reprova a PR)')
  limpa(); const e = comEsquema(dump, migRuim)
  ok(e.rc !== 0 && !/INCONCLUSIVA/.test(e.out), '(e) migration que falha COM o esquema restaurado REPROVA')
  limpa(); ok(comEsquema(dump, 'insert into public.module_catalog values (1);').rc === 0,
    '(f) COMMENT ON EXTENSION multilinha órfão do dump é removido e o esquema restaura')
  limpa()
  rmSync(dir, { recursive: true, force: true })
}

console.log(falhas === 0 ? '\nProva da migration (Postgres efêmero): ok' : `\n${falhas} falha(s)`)
process.exit(falhas === 0 ? 0 : 1)
