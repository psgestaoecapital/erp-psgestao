// Gate (CEO 08/12 — DEMO-primeiro pós-merge, "fila que se reacorda"): roda scripts/merge/fila-redisparo.sh DE VERDADE
// contra um `gh` falso e prova: redispara quando a rodada publicou e sobrou backlog; NÃO redispara sem backlog, sem
// publicação, com rodada queued/pending (antes ou depois da espera), com cota baixa; no máximo 1 disparo por rodada;
// espera dentro de 60–120 s. Também confere a ligação no fila-merge.yml (passo após a rodada, com o FILA_MERGE_TOKEN,
// schedule */5 mantido) e o arquivo gravado no trap EXIT do fila-merge.sh.
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const SCRIPT = resolve('scripts/merge/fila-redisparo.sh')
const falhas: string[] = []
const ok = (c: boolean, m: string) => { if (!c) falhas.push(m) }

type Cen = { merges?: number | null; cota?: number; elegiveis?: number; queued?: number; pending?: number; queuedDepois?: number; despachoFalha?: boolean }
type Res = { out: string; dispatches: number; espera: number | null; status: number }

function rodar(c: Cen): Res {
  const d = mkdtempSync(join(tmpdir(), 'redisparo-gate-'))
  try {
    const arq = join(d, 'arq'); const calls = join(d, 'calls'); const slept = join(d, 'slept')
    if (c.merges !== null) writeFileSync(arq, `merges=${c.merges ?? 0}\n`)
    writeFileSync(calls, '')
    // gh falso: responde pelo caminho; conta dispatch; o queued muda depois da espera (arquivo 'slept')
    const gh = `#!/usr/bin/env bash
echo "$*" >> ${calls}
a="$*"
case "$a" in
  *rate_limit*) echo ${c.cota ?? 5000};;
  *"/pulls?"*) echo ${c.elegiveis ?? 3};;
  *"status=queued"*) if [ -f ${slept} ]; then echo ${c.queuedDepois ?? c.queued ?? 0}; else echo ${c.queued ?? 0}; fi;;
  *"status=pending"*) echo ${c.pending ?? 0};;
  *dispatches*) ${c.despachoFalha ? 'exit 1' : 'echo ok'};;
  *) exit 1;;
esac
`
    writeFileSync(join(d, 'gh'), gh); chmodSync(join(d, 'gh'), 0o755)
    writeFileSync(join(d, 'dorme'), `#!/usr/bin/env bash\necho "$1" > ${slept}\n`); chmodSync(join(d, 'dorme'), 0o755)
    const r = spawnSync('bash', [SCRIPT], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${d}:${process.env.PATH}`, REPO: 'o/r', FILA_REDISPARO_ARQ: c.merges === null ? '' : arq, REDISPARO_SLEEP: join(d, 'dorme') },
    })
    const linhas = readFileSync(calls, 'utf8').split('\n')
    let espera: number | null = null
    try { espera = Number(readFileSync(slept, 'utf8').trim()) } catch { espera = null }
    return { out: (r.stdout || '') + (r.stderr || ''), dispatches: linhas.filter((l) => l.includes('dispatches')).length, espera, status: r.status ?? -1 }
  } finally { rmSync(d, { recursive: true, force: true }) }
}

if (spawnSync('sh', ['-c', 'command -v bash']).status !== 0) { console.log('check-fila-redisparo: bash ausente — pulado'); process.exit(0) }

// 1) publicou + backlog + nada pendente + cota alta → 1 disparo, espera 60–120 s
for (let i = 0; i < 5; i++) {
  const r = rodar({ merges: 2, elegiveis: 4 })
  ok(r.dispatches === 1, `cenário 1: esperava 1 disparo, veio ${r.dispatches} (${r.out})`)
  ok(r.espera !== null && r.espera >= 60 && r.espera <= 120, `cenário 1: espera fora de 60–120 s (${r.espera})`)
  ok(r.status === 0, 'cenário 1: o passo nunca falha')
}
// 2) sem backlog → não dispara
ok(rodar({ merges: 2, elegiveis: 0 }).dispatches === 0, 'cenário 2: sem PR elegível não pode redisparar')
// 3) rodada não publicou → não dispara (o schedule cobre)
ok(rodar({ merges: 0 }).dispatches === 0, 'cenário 3: rodada sem publicação não redispara')
ok(rodar({ merges: null }).dispatches === 0, 'cenário 3b: sem arquivo da rodada não redispara')
// 4) já há rodada queued ou pending → não dispara
ok(rodar({ merges: 1, queued: 1 }).dispatches === 0, 'cenário 4: rodada queued já existe')
ok(rodar({ merges: 1, pending: 1 }).dispatches === 0, 'cenário 4b: rodada pending já existe')
// 5) rodada entrou na fila DURANTE a espera → não dispara
ok(rodar({ merges: 1, queued: 0, queuedDepois: 1 }).dispatches === 0, 'cenário 5: rodada nova durante a espera')
// 6) cota baixa (<= 1000) → não dispara
ok(rodar({ merges: 1, cota: 900 }).dispatches === 0, 'cenário 6: cota 900 não pode redisparar')
ok(rodar({ merges: 1, cota: 1000 }).dispatches === 0, 'cenário 6b: cota 1000 (não acima) não redispara')
// 7) dispatch falhou → passo segue verde, sem retentar (máx. 1)
{ const r = rodar({ merges: 1, despachoFalha: true }); ok(r.status === 0 && r.dispatches === 1, `cenário 7: falha no dispatch não retenta nem quebra (${r.dispatches})`) }

// Ligação estática
const wf = readFileSync('.github/workflows/fila-merge.yml', 'utf8')
ok(/cron: '\*\/5 \* \* \* \*'/.test(wf), 'fila-merge.yml: schedule */5 deve continuar como rede de segurança')
ok(/run: scripts\/merge\/fila-merge\.sh[\s\S]*name: Reacordar a fila[\s\S]*if: always\(\)[\s\S]*GH_TOKEN: \$\{\{ secrets\.FILA_MERGE_TOKEN \}\}[\s\S]*FILA_REDISPARO_ARQ: \/tmp\/fila-redisparo[\s\S]*run: scripts\/merge\/fila-redisparo\.sh/.test(wf),
  'fila-merge.yml: passo "Reacordar a fila" após a rodada, com FILA_MERGE_TOKEN e o mesmo FILA_REDISPARO_ARQ')
ok((wf.match(/FILA_REDISPARO_ARQ: \/tmp\/fila-redisparo/g) || []).length === 2, 'fila-merge.yml: o fila-merge.sh também recebe FILA_REDISPARO_ARQ')
const sh = readFileSync('scripts/merge/fila-merge.sh', 'utf8')
ok(/trap 'gravar_redisparo; flush_estado/.test(sh), 'fila-merge.sh: o trap EXIT grava o arquivo do redisparo')
ok(/printf 'merges=%s\\n' "\$\{merges:-0\}"/.test(sh), 'fila-merge.sh: gravar_redisparo escreve merges=<n>')

// @pos TEM PRIORIDADE NO demo-e2e (regra 4): pos-primeiro.sh contra gh falso
function posPrimeiro(esperandoPorCiclos: number): { ceder: string; ciclos: number } {
  const d = mkdtempSync(join(tmpdir(), 'pos-primeiro-gate-'))
  try {
    const cont = join(d, 'cont'); const out = join(d, 'out'); writeFileSync(cont, '0'); writeFileSync(out, '')
    // o @pos fica "queued" enquanto o contador de esperas < esperandoPorCiclos
    writeFileSync(join(d, 'gh'), `#!/usr/bin/env bash\nc=$(cat ${cont}); case "$*" in *status=queued*) if [ "$c" -lt ${esperandoPorCiclos} ]; then echo 1; else echo 0; fi;; *) echo 0;; esac\n`)
    writeFileSync(join(d, 'dorme'), `#!/usr/bin/env bash\necho $(( $(cat ${cont}) + 1 )) > ${cont}\n`)
    chmodSync(join(d, 'gh'), 0o755); chmodSync(join(d, 'dorme'), 0o755)
    spawnSync('bash', [resolve('scripts/merge/pos-primeiro.sh')], { encoding: 'utf8', env: { ...process.env, PATH: `${d}:${process.env.PATH}`, REPO: 'o/r', GITHUB_OUTPUT: out, POS_PRIMEIRO_SLEEP: join(d, 'dorme'), POS_PRIMEIRO_CICLO: '60', POS_PRIMEIRO_ESPERA_MAX: '300' } })
    return { ceder: (readFileSync(out, 'utf8').match(/ceder=(\w+)/) || [])[1] || '', ciclos: Number(readFileSync(cont, 'utf8')) }
  } finally { rmSync(d, { recursive: true, force: true }) }
}
{ const r = posPrimeiro(0); ok(r.ceder === 'false' && r.ciclos === 0, `pos-primeiro: sem @pos esperando segue na hora (${JSON.stringify(r)})`) }
{ const r = posPrimeiro(2); ok(r.ceder === 'false' && r.ciclos === 2, `pos-primeiro: @pos esperando → espera e segue quando ele sai (${JSON.stringify(r)})`) }
{ const r = posPrimeiro(99); ok(r.ceder === 'true' && r.ciclos === 5, `pos-primeiro: @pos esperando além do teto → desiste (${JSON.stringify(r)})`) }
for (const [f, job] of [['pdca-noturno.yml', 'jornadas'], ['jornadas-revenda.yml', 'jornadas'], ['juiz-revenda.yml', 'auditar']]) {
  const y = readFileSync(`.github/workflows/${f}`, 'utf8')
  ok(new RegExp(`pos-primeiro:[\\s\\S]*run: scripts/merge/pos-primeiro\\.sh[\\s\\S]*\\n  ${job}:\\n    needs: pos-primeiro\\n    if: needs\\.pos-primeiro\\.outputs\\.ceder != 'true'`).test(y), `${f}: job ${job} espera o pos-primeiro (prioridade do @pos no demo-e2e)`)
}

if (falhas.length) { console.error('check-fila-redisparo: FALHOU\n - ' + falhas.join('\n - ')); process.exit(1) }
console.log('check-fila-redisparo: OK (redispara com backlog; não redispara sem backlog/publicação, com rodada pendente ou cota baixa; máx. 1/rodada; @pos com prioridade no demo-e2e)')
