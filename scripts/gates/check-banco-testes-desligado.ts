// Gate — Bancos de teste DESLIGADOS no código (CEO 08/12): os projetos de teste e os 13 segredos TEST_* foram excluídos.
// Nada foi apagado do código: tudo fica RELIGÁVEL pela variável do repositório BANCO_TESTES_ATIVO=true (+ reprovisionar
// projetos/segredos). Este gate prova, só lendo os arquivos:
//  1. nenhum uso de secrets.TEST_* sem a chave: todo JOB que lê um segredo TEST_* tem `vars.BANCO_TESTES_ATIVO == 'true'`
//     no `if:` do job, ou a própria expressão do segredo vem guardada por ela;
//  2. montar-banco-testes, esteira-reset-3h, aceitacao-main e reconciliar-vaga: os jobs reais exigem a chave e um job
//     `banco-desligado` (só com a chave desligada) dá o aviso com o caminho para religar;
//  3. montar-banco-testes sem o gatilho workflow_run (só disparo manual);
//  4. aceitacao-pr: desligado, a triagem dispensa a aceitação com o aviso e o grupo cai no demo-e2e;
//  5. vigia-runs sem montar/aceitacao-main no VIGIADOS; registrar-esteira sem "Aceitação da main (banco de testes)";
//  6. scripts/banco-testes/ continua no repositório (religável).
import { existsSync, readdirSync, readFileSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }
const CHAVE = "vars.BANCO_TESTES_ATIVO == 'true'"
const AVISO = '::notice::Banco de testes desativado (CEO 08/12) — religar: variável BANCO_TESTES_ATIVO=true + reprovisionar projetos/segredos'
const W = '.github/workflows'

// separa os jobs (chave com 2 espaços dentro de `jobs:`) → { nome: texto do job }
function jobs(y: string): Record<string, string> {
  const i = y.search(/^jobs:\s*$/m)
  if (i < 0) return {}
  const corpo = y.slice(i).split('\n').slice(1)
  const out: Record<string, string> = {}
  let atual = ''
  for (const l of corpo) {
    const m = /^  ([A-Za-z0-9_-]+):\s*$/.exec(l)
    if (m) { atual = m[1]; out[atual] = ''; continue }
    if (atual) out[atual] += l + '\n'
  }
  return out
}
const ifDoJob = (j: string): string => {
  const m = /^    if:\s*(>-?\s*\n((?:      .*\n)+)|(.*)\n)/m.exec(j)
  return m ? (m[2] ?? m[3] ?? '').replace(/\s+/g, ' ') : ''
}

// 1) nenhum secrets.TEST_* sem a chave
for (const f of readdirSync(W).filter((x) => /\.ya?ml$/.test(x))) {
  const y = readFileSync(`${W}/${f}`, 'utf8')
  if (!/secrets\.TEST_/.test(y)) continue
  for (const [nome, j] of Object.entries(jobs(y))) {
    if (!/secrets\.TEST_/.test(j)) continue
    const guardaJob = ifDoJob(j).includes(CHAVE)
    const soltas = j.split('\n').filter((l) => /secrets\.TEST_/.test(l) && !l.includes(`${CHAVE} && secrets.TEST_`))
    ok(guardaJob || soltas.length === 0, `${f} › ${nome}: secrets.TEST_* só com a chave BANCO_TESTES_ATIVO`)
  }
}

// 2) os 4 workflows do banco de testes
for (const f of ['montar-banco-testes.yml', 'esteira-reset-3h.yml', 'aceitacao-main.yml', 'reconciliar-vaga.yml']) {
  const y = readFileSync(`${W}/${f}`, 'utf8')
  const js = jobs(y)
  const d = js['banco-desligado'] ?? ''
  ok(ifDoJob(d).includes("vars.BANCO_TESTES_ATIVO != 'true'") && d.includes(AVISO), `${f}: job banco-desligado dá o aviso de religar quando a chave está desligada`)
  for (const [nome, j] of Object.entries(js)) {
    if (nome === 'banco-desligado') continue
    ok(ifDoJob(j).includes(CHAVE), `${f} › ${nome}: só roda com BANCO_TESTES_ATIVO=true`)
  }
}

// 3) montar só manual
const montar = readFileSync(`${W}/montar-banco-testes.yml`, 'utf8')
const gatilhos = montar.slice(montar.search(/^on:/m), montar.search(/^(concurrency|jobs|permissions):/m))
ok(!/^\s+workflow_run:/m.test(gatilhos) && /^\s+workflow_dispatch:/m.test(gatilhos), 'montar-banco-testes: sem workflow_run, só workflow_dispatch')

// 4) aceitacao-pr
const pr = readFileSync(`${W}/aceitacao-pr.yml`, 'utf8')
ok(pr.includes(AVISO) && /BANCO_TESTES_ATIVO: \$\{\{ vars\.BANCO_TESTES_ATIVO \}\}/.test(pr) && /if \[ "\$\{BANCO_TESTES_ATIVO:-\}" != true \]; then[\s\S]{0,400}rodar=false/.test(pr),
  'aceitacao-pr: desligado, a triagem dispensa a aceitação com o aviso (nunca roda contra a produção)')
ok(/group: \$\{\{ vars\.ACEITACAO_BANCO == 'testes' && vars\.BANCO_TESTES_ATIVO == 'true' && \(/.test(pr) && /\|\| 'demo-e2e' \}\}/.test(pr),
  'aceitacao-pr: com ACEITACAO_BANCO=testes e o banco desligado, o grupo cai no demo-e2e')
ok(ifDoJob(jobs(pr)['aceitacao'] ?? '').includes(CHAVE), 'aceitacao-pr › aceitacao: só roda com o banco de testes ligado')

// 5) vigia e registrar-esteira
const vigia = readFileSync(`${W}/vigia-runs.yml`, 'utf8')
ok(/VIGIADOS:/.test(vigia) && !/VIGIADOS:[^\n]*(montar-banco-testes|aceitacao-main)\.yml/.test(vigia), 'vigia-runs: montar-banco-testes e aceitacao-main fora do VIGIADOS')
const reg = readFileSync(`${W}/registrar-esteira.yml`, 'utf8')
ok(!/workflows:[^\n]*Aceitação da main \(banco de testes\)/.test(reg), 'registrar-esteira: não ouve mais a "Aceitação da main (banco de testes)"')

// 6) religável: nada apagado
ok(existsSync('scripts/banco-testes') && readdirSync('scripts/banco-testes').length > 0, 'scripts/banco-testes/ continua no repositório')
ok(/Bancos de teste DESLIGADOS \(CEO 08\/12\)/.test(readFileSync('AGENTS.md', 'utf8')), 'AGENTS.md registra o desligamento e como religar')

if (falhas) { console.error(`\ncheck-banco-testes-desligado: ${falhas} falha(s)`); process.exit(1) }
console.log('\nBancos de teste desligados no código (religável): ok')
