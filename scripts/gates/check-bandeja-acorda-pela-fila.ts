// Gate (Eng. Chefe 10/12) — a BANDEJA DOS SÓCIOS acorda pela FILA. O schedule do bandeja-socios.yml quase não é
// entregue pelo GitHub (3 runs em 36 h em 09–10/12): a PR sensível nova não aparecia na Central e o OK do sócio não
// virava `ceo-aprovado`. O passo "Acordar a bandeja dos sócios" do fila-merge.yml roda scripts/merge/bandeja-acordar.sh,
// que dispara o bandeja-socios (workflow_dispatch) no máximo 1 vez a cada 10 min, sem empilhar run. Este gate roda o
// script DE VERDADE contra um `gh` falso e confere o passo no workflow.
import { mkdtempSync, writeFileSync, readFileSync, chmodSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'

const SCRIPT = resolve('scripts/merge/bandeja-acordar.sh')
const falhas: string[] = []
const ok = (c: boolean, m: string) => { if (!c) falhas.push(m) }
const AGORA = Date.parse('2026-12-11T01:00:00Z') / 1000

type Cen = { cota?: number; queued?: number; pending?: number; andando?: number; ultimoMinAtras?: number | null; despachoFalha?: boolean }
function rodar(c: Cen): { dispatches: number; status: number; out: string } {
  const d = mkdtempSync(join(tmpdir(), 'bandeja-gate-'))
  try {
    const calls = join(d, 'calls'); writeFileSync(calls, '')
    const ultimo = c.ultimoMinAtras === null ? '' : new Date((AGORA - 60 * (c.ultimoMinAtras ?? 30)) * 1000).toISOString()
    const gh = `#!/usr/bin/env bash
echo "$*" >> ${calls}
case "$*" in
  *rate_limit*) echo ${c.cota ?? 5000};;
  *"status=queued"*) echo ${c.queued ?? 0};;
  *"status=pending"*) echo ${c.pending ?? 0};;
  *"status=in_progress"*) echo ${c.andando ?? 0};;
  *"runs?per_page=1"*) echo "${ultimo}";;
  *dispatches*) ${c.despachoFalha ? 'exit 1' : 'echo ok'};;
  *) exit 1;;
esac
`
    writeFileSync(join(d, 'gh'), gh); chmodSync(join(d, 'gh'), 0o755)
    const r = spawnSync('bash', [SCRIPT], { encoding: 'utf8', env: { ...process.env, PATH: `${d}:${process.env.PATH}`, REPO: 'o/r', BANDEJA_AGORA: String(AGORA) } })
    const n = readFileSync(calls, 'utf8').split('\n').filter((l) => l.includes('dispatches')).length
    return { dispatches: n, status: r.status ?? -1, out: (r.stdout || '') + (r.stderr || '') }
  } finally { rmSync(d, { recursive: true, force: true }) }
}

if (spawnSync('sh', ['-c', 'command -v bash']).status !== 0) { console.log('check-bandeja-acorda-pela-fila: bash ausente — pulado'); process.exit(0) }

let r = rodar({ ultimoMinAtras: 30 })
ok(r.dispatches === 1 && r.status === 0, `último run há 30 min → 1 disparo (${r.out})`)
r = rodar({ ultimoMinAtras: null })
ok(r.dispatches === 1, `nenhum run anterior → 1 disparo (${r.out})`)
r = rodar({ ultimoMinAtras: 4 })
ok(r.dispatches === 0 && r.status === 0, `último run há 4 min → debounce, não dispara (${r.out})`)
r = rodar({ ultimoMinAtras: 10 })
ok(r.dispatches === 1, `último run há exatamente 10 min → dispara (${r.out})`)
for (const k of ['queued', 'pending', 'andando'] as const) {
  r = rodar({ ultimoMinAtras: 60, [k]: 1 })
  ok(r.dispatches === 0 && r.status === 0, `run da bandeja ${k} → não empilha outro (${r.out})`)
}
r = rodar({ ultimoMinAtras: 60, cota: 500 })
ok(r.dispatches === 0 && r.status === 0, `cota do PAT baixa → não dispara (${r.out})`)
r = rodar({ ultimoMinAtras: 60, despachoFalha: true })
ok(r.status === 0, `dispatch que falha nunca derruba a rodada da fila (${r.out})`)

const wf = readFileSync('.github/workflows/fila-merge.yml', 'utf8')
ok(/run: scripts\/merge\/fila-redisparo\.sh[\s\S]*name: Acordar a bandeja dos sócios[\s\S]*if: always\(\)[\s\S]*GH_TOKEN: \$\{\{ secrets\.FILA_MERGE_TOKEN \}\}[\s\S]*run: scripts\/merge\/bandeja-acordar\.sh/.test(wf),
  'fila-merge.yml: passo "Acordar a bandeja dos sócios" depois do redisparo, sempre, com o FILA_MERGE_TOKEN')
const bj = readFileSync('.github/workflows/bandeja-socios.yml', 'utf8')
ok(/workflow_dispatch:/.test(bj) && /cancel-in-progress: false/.test(bj), 'bandeja-socios.yml aceita workflow_dispatch e não cancela o run em curso')

if (falhas.length) { console.error('check-bandeja-acorda-pela-fila: FALHOU\n- ' + falhas.join('\n- ')); process.exit(1) }
console.log('check-bandeja-acorda-pela-fila: ok (dispara com debounce de 10 min, não empilha, respeita a cota, nunca falha a fila)')
