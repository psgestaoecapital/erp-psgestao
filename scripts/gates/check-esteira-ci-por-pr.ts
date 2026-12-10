/**
 * Gate (conserto-esteira, Eng. Chefe 09/12, item 3620b90e — "CI por PR não satura runner").
 *
 * Medido em 09/12 17:04–17:12Z: 28 PRs ganharam commit novo na mesma rodada da fila → 112 runs de CI por PR (4 por PR:
 * build-pr, check_migrations, check_fn_guards, check_menu); 20 jobs rodando + 39 na fila do GitHub e a própria "Fila de
 * merge" e o deploy-migrations QUEUED esperando runner. Este gate prova, nos arquivos de workflow:
 *  1. todo workflow disparado por pull_request/pull_request_target tem `concurrency` POR PR com `cancel-in-progress: true`
 *     (run superado morre e libera runner) — EXCETO os que não podem morrer no meio porque escrevem estado;
 *  2. as guardas que são "por área" não gastam runner fora da área: check_fn_guards só com migration, check_menu só com
 *     src/app (filtro `paths` — nenhum dos dois é exigido pelo nome);
 *  3. check_migrations é EXIGIDO PELO NOME (ruleset da main) → NÃO usa `paths` (sumiria e travaria o merge): tem um passo
 *     de segundos que lê o diff e sai verde ("nada a checar") sem checkout/npm ci; qualquer dúvida → roda a régua inteira.
 *     O passo é EXECUTADO aqui contra um `gh` simulado (cenário a cenário).
 *   tsx scripts/gates/check-esteira-ci-por-pr.ts
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const WF = join('.github', 'workflows')
const ler = (f: string) => readFileSync(join(WF, f), 'utf8')
// bloco `on:` (até a próxima chave de nível 0)
const blocoOn = (s: string) => { const m = s.match(/^on:\s*\n([\s\S]*?)(?=^\S)/m); return m ? m[1] : '' }
const disparaPorPr = (s: string) => /^ {2}pull_request(_target)?:/m.test(blocoOn(s))
// concurrency de NÍVEL 0 (workflow inteiro)
const concTopo = (s: string) => { const m = s.match(/^concurrency:\s*\n((?: {2}.*\n|\s*#.*\n)+)/m); return m ? m[1] : '' }

// Não podem ser cancelados no meio (escrevem estado: merge/update-branch, ledger de entrega, re-run de aceitação) — ficam
// como estão. deploy-migrations e aceitacao-pos-migration nem disparam por PR (push/workflow_run na main).
const EXCECOES: Record<string, string> = {
  'fila-merge.yml': 'mergeia/atualiza PRs — cancelar no meio deixaria merge/update-branch pela metade (grupo serial próprio)',
  'registrar-entrega.yml': 'grava o ledger erp_dev_entrega — cancelar perderia o evento (grupo sem cancelamento)',
  'prova-migration-pr.yml': 'faz `supabase db dump` da PRODUÇÃO — cancelar no meio deixa a sessão do dump órfã segurando ~1.500 travas e derruba o deploy-migrations (Eng. Chefe 10/12, main vermelha 14:57Z)',
  'aceitacao-etiqueta.yml': 're-roda a aceitação do head ao etiquetar (escreve estado de run)',
}

const arquivos = readdirSync(WF).filter((f) => f.endsWith('.yml'))
const porPr = arquivos.filter((f) => disparaPorPr(ler(f)))
ok(porPr.length >= 8, `workflows disparados por PR encontrados (${porPr.length}): ${porPr.join(', ')}`)
for (const f of porPr) {
  const s = ler(f)
  if (EXCECOES[f]) { ok(true, `${f}: EXCEÇÃO — ${EXCECOES[f]}`); continue }
  const c = concTopo(s)
  ok(/group:\s*\S*\$\{\{\s*github\.event\.pull_request\.number/.test(c) && /cancel-in-progress:\s*(true|\$\{\{[^}]*pull_request)/.test(c),
    `${f}: concurrency POR PR com cancel-in-progress (run superado libera o runner)`)
}
// as exceções seguem sem cancelar no meio
ok(!/cancel-in-progress:\s*true/.test(ler('fila-merge.yml')), 'fila-merge.yml: continua sem cancel-in-progress (nunca interrompe merge/update-branch)')
ok(/cancel-in-progress:\s*false/.test(ler('registrar-entrega.yml')), 'registrar-entrega.yml: continua sem cancelamento')

// 2. guardas por área com paths
const fn = blocoOn(ler('check-fn-guards.yml')); const menu = blocoOn(ler('check-menu.yml'))
ok(/paths:[\s\S]*'supabase\/migrations\/\*\*'/.test(fn) && /'scripts\/check-fn-guards\.ts'/.test(fn) && /'scripts\/anon-funcoes-aprovadas\.ts'/.test(fn),
  'check_fn_guards: só roda quando a PR toca migration (ou a própria guarda/lista de anon)')
ok(/paths:[\s\S]*'src\/app\/\*\*'/.test(menu) && /'scripts\/menu-rotas-baseline\.json'/.test(menu) && /'scripts\/check-menu-rotas\.ts'/.test(menu),
  'check_menu: só roda quando a PR toca src/app (ou a régua/baseline)')

// 3. check_migrations: exigido pelo nome → sem paths, com passo "nada a checar"
const mig = ler('check-migrations.yml')
ok(!/^\s+paths(-ignore)?:/m.test(blocoOn(mig)), 'check_migrations: SEM filtro paths (é exigido pelo nome no ruleset — não pode sumir)')
const passos = mig.slice(mig.indexOf('steps:'))
const idxEscopo = passos.indexOf('id: escopo')
ok(idxEscopo > 0 && idxEscopo < passos.indexOf('actions/checkout'), 'check_migrations: o passo "escopo" roda ANTES do checkout (verde em segundos)')
const depois = passos.slice(passos.indexOf('actions/checkout') - 20)
const usos = depois.split(/\n {6}- /).slice(1)
ok(usos.length >= 4 && usos.every((u) => /if: steps\.escopo\.outputs\.rodar == '1'/.test(u)),
  'check_migrations: checkout, setup-node, npm ci e a régua só rodam com rodar=1')

// executa o script do passo "escopo" contra um gh simulado
const m = mig.match(/id: escopo[\s\S]*?run: \|\n([\s\S]*?)\n\n/)
const script = m ? m[1].split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n') : ''
ok(script.length > 0, 'script do passo "escopo" extraído')
if (script) {
  const tmp = mkdtempSync(join(tmpdir(), 'escopo-'))
  try {
    const bin = join(tmp, 'bin'); spawnSync('mkdir', ['-p', bin])
    writeFileSync(join(bin, 'gh'), '#!/usr/bin/env bash\n[ "${GH_FALHA:-0}" = 1 ] && exit 1\nprintf "%s" "$ARQS"\n'); chmodSync(join(bin, 'gh'), 0o755)
    const rodar = (arqs: string[], extra: Record<string, string> = {}) => {
      const out = join(tmp, 'out'); writeFileSync(out, '')
      const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ARQS: arqs.join('\n'), GITHUB_OUTPUT: out, REPO: 'o/r', N: '7', GH_TOKEN: 'x', ...extra } })
      return { status: r.status, saida: readFileSync(out, 'utf8').trim(), log: `${r.stdout}${r.stderr}` }
    }
    let r = rodar(['src/app/dashboard/x/page.tsx', 'src/lib/y.ts'])
    ok(r.status === 0 && r.saida === 'rodar=0' && /nada a checar/.test(r.log), 'escopo: PR só de tela/lib → rodar=0, "nada a checar" (verde em segundos)')
    r = rodar(['src/a.ts', 'supabase/migrations/20261210120000_x.sql'])
    ok(r.saida === 'rodar=1', 'escopo: PR com migration → roda a régua inteira')
    r = rodar(['supabase/migrations/20261210120000_novo.sql', 'supabase/migrations/20261201000000_antigo.sql'])
    ok(r.saida === 'rodar=1', 'escopo: migration renomeada (previous_filename também listado) → roda')
    r = rodar(['scripts/check-migration-versions.ts'])
    ok(r.saida === 'rodar=1', 'escopo: PR que muda a própria régua → roda')
    r = rodar(['package-lock.json'])
    ok(r.saida === 'rodar=1', 'escopo: PR que muda dependências → roda')
    r = rodar(['.github/workflows/check-migrations.yml'])
    ok(r.saida === 'rodar=1', 'escopo: PR que muda este workflow → roda')
    r = rodar(['src/a.ts'], { GH_FALHA: '1' })
    ok(r.status === 0 && r.saida === 'rodar=1', 'escopo: API falhou ao listar os arquivos → roda a régua inteira (fail-safe)')
    r = rodar([])
    ok(r.saida === 'rodar=1', 'escopo: lista vazia (não deu para provar que não há migration) → roda')
    r = rodar(['src/a.ts'], { N: '' })
    ok(r.saida === 'rodar=1', 'escopo: disparo manual (sem PR) → roda a régua inteira')
  } finally { rmSync(tmp, { recursive: true, force: true }) }
}

if (falhas) { console.error(`\ncheck-esteira-ci-por-pr: ${falhas} falha(s)`); process.exit(1) }
console.log('\nCI por PR não satura runner (concurrency por PR + escopo por área + check exigido nunca some): ok')
