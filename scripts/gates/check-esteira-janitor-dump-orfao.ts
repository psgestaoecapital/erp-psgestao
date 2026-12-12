// Gate (RD-109 · esteira · 12/12/2026) — janitor de pg_dump ÓRFÃO que derrubava o deploy-migrations.
//
// Incidente 12/12 19:40–20:29Z: sessões `idle in transaction` do `supabase db dump` (prova-migration-pr) via pooler
// (application_name=Supavisor) ficavam órfãs segurando ~1.500 AccessShareLocks e o ALTER ENABLE RLS do deploy morria por
// statement_timeout (57014). Este gate garante que o janitor existe com a assinatura INEQUÍVOCA (para não matar sessão
// legítima) e agendado por pg_cron. Checagem estática da migration.
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const dir = 'supabase/migrations'
const arq = readdirSync(dir).find((f) => f.includes('esteira_janitor_dump_orfao') && f.endsWith('.sql'))
ok(!!arq, 'migration do janitor de dump órfão existe em supabase/migrations/')

if (arq) {
  const sql = readFileSync(`${dir}/${arq}`, 'utf8')
  const low = sql.toLowerCase()

  // A função existe e termina sessões.
  ok(/create\s+or\s+replace\s+function\s+public\.fn_matar_dump_orfao/i.test(sql), 'cria public.fn_matar_dump_orfao')
  ok(/pg_terminate_backend/i.test(sql), 'usa pg_terminate_backend')

  // Assinatura INEQUÍVOCA — todos os filtros de segurança presentes (sem eles, mataria sessão legítima):
  ok(/state\s*=\s*'idle in transaction'/i.test(sql), "filtra state = 'idle in transaction'")
  ok(/application_name\s*=\s*'supavisor'/i.test(low), "filtra application_name = 'Supavisor' (pooler)")
  ok(/backend_type\s*=\s*'client backend'/i.test(low), "filtra backend_type = 'client backend'")
  ok(/accesssharelock/i.test(low), 'conta travas AccessShareLock (assinatura de pg_dump)')
  ok(/xact_start\s*<\s*now\(\)\s*-\s*make_interval/i.test(low), 'exige transação idle há alguns minutos (xact_start < now()-N)')
  ok(/having\s+count\([^)]*\)\s*>=/i.test(low), 'exige um número grande de travas (HAVING count >= limiar)')
  ok(/pg_backend_pid\(\)/i.test(sql), 'nunca mata a própria sessão (pid <> pg_backend_pid())')

  // SECURITY DEFINER com search_path fixo (segurança da função).
  ok(/security\s+definer/i.test(low), 'função é SECURITY DEFINER (dona postgres, pode terminar sessão)')
  ok(/set\s+search_path\s*=\s*pg_catalog/i.test(low), 'search_path fixo (pg_catalog, ...)')

  // Protegida contra anon/authenticated.
  ok(/revoke\s+all\s+on\s+function\s+public\.fn_matar_dump_orfao[^;]*from\s+anon/i.test(sql), 'REVOKE da função para anon/PUBLIC')

  // Tabela de log nasce protegida (RLS + revoke).
  ok(/create\s+table\s+if\s+not\s+exists\s+public\.erp_esteira_dump_orfao_log/i.test(sql), 'cria tabela de log erp_esteira_dump_orfao_log')
  ok(/enable\s+row\s+level\s+security/i.test(low) && /erp_esteira_dump_orfao_log/i.test(sql), 'log com RLS ligada')
  ok(/revoke\s+all\s+on\s+table\s+public\.erp_esteira_dump_orfao_log[^;]*from\s+anon/i.test(sql), 'REVOKE do log para anon/PUBLIC')

  // Agendado por pg_cron, idempotente.
  ok(/cron\.schedule\(\s*'esteira-matar-dump-orfao'/i.test(sql), 'agenda cron esteira-matar-dump-orfao')
  ok(/cron\.unschedule\(\s*'esteira-matar-dump-orfao'\s*\)/i.test(sql), 'idempotente: unschedule antes de reagendar')
  ok(/'\*\/2 \* \* \* \*'/.test(sql), 'cron a cada 2 min (*/2)')
}

if (falhas) { console.error(`\n${falhas} falha(s) no gate check-esteira-janitor-dump-orfao`); process.exit(1) }
console.log('\n✅ check-esteira-janitor-dump-orfao OK')
