// Gate (ANTI-RETRABALHO P0, CEO 09/12) — prova da migration ANTES do merge num Postgres efêmero.
// Duas partes:
//  (1) FIAÇÃO (estática, roda em qualquer lugar): o workflow prova-migration-pr.yml dispara em pull_request só quando
//      a PR toca supabase/migrations/**, usa a imagem supabase/postgres major 17 como serviço, NUNCA sobe o dump como
//      artifact, cacheia o esquema por hora, e o veredito aplica as migrations novas com ON_ERROR_STOP chamando o
//      script único scripts/merge/prova-migration-aplicar.sh.
//  (2) CENÁRIOS (dinâmicos, SÓ se houver Postgres local): com o MESMO script de aplicação — migration boa passa; JSON
//      inválido falha; ON CONFLICT sem alvo falha. Sem binário de Postgres (ex.: dev sem Postgres) o gate PULA os
//      cenários com aviso e vale pela fiação — nunca derruba a suíte de gates (que é informativa) por falta de banco.
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

// ---------- (1) FIAÇÃO ----------
const wf = readFileSync('.github/workflows/prova-migration-pr.yml', 'utf8')

ok(/on:\s*\n\s*pull_request:/.test(wf), 'dispara em pull_request')
ok(/paths:\s*\n\s*-\s*'supabase\/migrations\/\*\*'/.test(wf), 'só quando a PR toca supabase/migrations/**')
ok(/image:\s*supabase\/postgres:17\./.test(wf), 'serviço usa a imagem supabase/postgres major 17 (igual à produção)')
ok(/ON_ERROR_STOP/.test(wf), 'aplica as migrations com ON_ERROR_STOP (falha vira check vermelho)')
ok(/scripts\/merge\/prova-migration-aplicar\.sh/.test(wf), 'o veredito chama o script único de aplicação')
ok(/actions\/cache@v4/.test(wf) && /prova-schema-\$\{\{ steps\.hora\.outputs\.chave \}\}/.test(wf),
  'cacheia o esquema de produção por hora')
ok(/supabase db dump/.test(wf), 'o esquema vem de um dump schema-only (sem dado — LGPD)')
// NUNCA subir o dump como artifact (repo público): o único upload-artifact tolerado seria de OUTRA coisa; aqui não há.
ok(!/upload-artifact/.test(wf), 'NÃO sobe o dump (nem nada) como artifact (repo público, LGPD)')

const aplic = readFileSync('scripts/merge/prova-migration-aplicar.sh', 'utf8')
ok(/ON_ERROR_STOP=1/.test(aplic), 'o script de aplicação usa psql -v ON_ERROR_STOP=1')
ok(/:\s*"\$\{DBURL:/.test(aplic), 'o script exige DBURL (string de conexão)')

ok(existsSync('scripts/merge/prova-migration-bootstrap.sql'), 'existe o bootstrap (auth helpers + ledger)')

// ---------- (2) CENÁRIOS ----------
function acharBinPg(): string | null {
  // 1) PATH; 2) instalações típicas do Ubuntu (/usr/lib/postgresql/<major>/bin).
  const noPath = spawnSync('bash', ['-lc', 'command -v initdb && command -v pg_ctl && command -v psql'], { encoding: 'utf8' })
  if (noPath.status === 0) return '' // tudo no PATH
  const base = '/usr/lib/postgresql'
  if (existsSync(base)) {
    const versoes = readdirSync(base).sort((a, b) => Number(b) - Number(a)) // maior major primeiro
    for (const v of versoes) {
      const bin = join(base, v, 'bin')
      if (existsSync(join(bin, 'initdb')) && existsSync(join(bin, 'pg_ctl'))) return bin
    }
  }
  return null
}

const binDir = acharBinPg()
if (binDir === null) {
  console.log('• cenários dinâmicos PULADOS: sem binário de Postgres neste ambiente (vale pela fiação).')
} else {
  const temp = mkdtempSync(join(tmpdir(), 'prova-mig-'))
  const data = join(temp, 'pgdata')
  const sock = join(temp, 'sock')
  const porta = 54329
  const bin = (nome: string) => (binDir === '' ? nome : join(binDir, nome))
  const run = (cmd: string, args: string[], env?: NodeJS.ProcessEnv) =>
    spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, ...env } })

  let subiu = false
  try {
    const pw = join(temp, 'pw.txt'); writeFileSync(pw, 'postgres')
    const ini = run(bin('initdb'), ['-D', data, '-U', 'postgres', '--auth=trust', '-A', 'trust', '--pwfile', pw])
    if (ini.status !== 0) throw new Error('initdb falhou: ' + (ini.stderr || ini.stdout))
    mkdirSync(sock, { recursive: true })
    const start = run(bin('pg_ctl'), ['-D', data, '-w', '-t', '30', '-o', `-p ${porta} -k ${sock} -h ''`, 'start'])
    if (start.status !== 0) throw new Error('pg_ctl start falhou: ' + (start.stderr || start.stdout))
    subiu = true

    // Conexão por socket unix (sem TCP) — DBURL que o psql do script entende.
    const dburl = `postgresql://postgres@/postgres?host=${sock}&port=${porta}`

    const aplicarUm = (sql: string) => {
      const f = join(temp, `cenario-${Math.random().toString(36).slice(2)}.sql`)
      writeFileSync(f, sql)
      return run('bash', ['scripts/merge/prova-migration-aplicar.sh', f], { DBURL: dburl, GITHUB_STEP_SUMMARY: '' })
    }

    const boa = aplicarUm(`create table if not exists _prova_boa(id uuid primary key default gen_random_uuid(), nome text);
insert into _prova_boa(nome) values ('ok');`)
    ok(boa.status === 0, 'cenário A: migration boa (aditiva) PASSA no script de aplicação')

    const jsonRuim = aplicarUm(`select '{invalido'::jsonb;`)
    ok(jsonRuim.status !== 0, 'cenário B: JSON inválido FALHA (check vermelho)')

    const conflito = aplicarUm(`create table _prova_conf(id int, v text);
insert into _prova_conf values (1,'a') on conflict (id) do update set v = excluded.v;`)
    ok(conflito.status !== 0, 'cenário C: ON CONFLICT sem constraint de alvo FALHA (check vermelho)')
  } catch (e) {
    console.log('• cenários dinâmicos PULADOS: não consegui subir um Postgres efêmero (vale pela fiação):', String(e))
  } finally {
    if (subiu) run(bin('pg_ctl'), ['-D', data, '-m', 'immediate', 'stop'])
    try { rmSync(temp, { recursive: true, force: true }) } catch { /* noop */ }
  }
}

console.log(falhas === 0 ? '\nProva de migration (PR): ok' : `\n${falhas} falha(s)`)
process.exit(falhas === 0 ? 0 : 1)
