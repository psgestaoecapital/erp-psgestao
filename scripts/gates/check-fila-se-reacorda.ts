// Gate (FRENTE C — Eng. Chefe 09/12, caixas 744cc3b6/c3a500fd; harness reaproveitado da #8193): a fila se reacorda
// sozinha, com gatilho ÚNICO e debounced, e não depende mais do pull_request_target (bloqueado pelo GitHub em repositório
// público desde 02/12/2026 — 100% startup_failure). Roda scripts/merge/fila-redisparo.sh DE VERDADE contra um `gh` falso:
// redispara quando a rodada publicou OU não terminou (estouro de tempo) e sobrou backlog; NÃO redispara se terminou sem
// publicar, sem backlog, com rodada queued/pending (antes ou depois da espera), com cota baixa; no máximo 1 disparo; espera
// 60–90 s. Confere também a ligação no fila-merge.yml (sem pull_request_target; build-pr verde como gatilho; passo após a
// rodada) e o arquivo gravado no trap EXIT do fila-merge.sh.
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const SCRIPT = resolve('scripts/merge/fila-redisparo.sh')
const falhas: string[] = []
const ok = (c: boolean, m: string) => { if (!c) falhas.push(m) }

type Cen = { resultado?: string; merges?: number | null; cota?: number; elegiveis?: number; queued?: number; pending?: number; queuedDepois?: number; despachoFalha?: boolean }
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
      env: { ...process.env, PATH: `${d}:${process.env.PATH}`, REPO: 'o/r', FILA_REDISPARO_ARQ: c.merges === null ? '' : arq, REDISPARO_SLEEP: join(d, 'dorme'), RODADA_RESULTADO: c.resultado ?? 'success' },
    })
    const linhas = readFileSync(calls, 'utf8').split('\n')
    let espera: number | null = null
    try { espera = Number(readFileSync(slept, 'utf8').trim()) } catch { espera = null }
    return { out: (r.stdout || '') + (r.stderr || ''), dispatches: linhas.filter((l) => l.includes('dispatches')).length, espera, status: r.status ?? -1 }
  } finally { rmSync(d, { recursive: true, force: true }) }
}

if (spawnSync('sh', ['-c', 'command -v bash']).status !== 0) { console.log('check-fila-se-reacorda: bash ausente — pulado'); process.exit(0) }

// 1) publicou + backlog + nada pendente + cota alta → 1 disparo, espera 60–90 s (debounce)
for (let i = 0; i < 5; i++) {
  const r = rodar({ merges: 2, elegiveis: 4 })
  ok(r.dispatches === 1, `cenário 1: esperava 1 disparo, veio ${r.dispatches} (${r.out})`)
  ok(r.espera !== null && r.espera >= 60 && r.espera <= 90, `cenário 1: espera fora de 60–90 s (${r.espera})`)
  ok(r.status === 0, 'cenário 1: o passo nunca falha')
}
// 2) sem backlog → não dispara
ok(rodar({ merges: 2, elegiveis: 0 }).dispatches === 0, 'cenário 2: sem PR elegível não pode redisparar')
// 3) rodada não publicou → não dispara (o schedule cobre)
ok(rodar({ merges: 0 }).dispatches === 0, 'cenário 3: rodada que TERMINOU sem publicação não redispara (sem polling)')
// 3c) rodada que NÃO terminou (estourou os 8 min, como a das 17:04Z de 09/12) → redispara mesmo sem publicação
ok(rodar({ merges: null, resultado: 'failure' }).dispatches === 1, 'cenário 3c: rodada que estourou o tempo (sem arquivo) redispara para avaliar o resto da lista')
ok(rodar({ merges: 0, resultado: 'cancelled' }).dispatches === 1, 'cenário 3d: rodada cancelada no meio redispara')
ok(rodar({ merges: null, resultado: 'failure', queued: 1 }).dispatches === 0, 'cenário 3e: rodada incompleta, mas já há outra queued → não dispara')
ok(rodar({ merges: null }).dispatches === 0, 'cenário 3b: sem arquivo da rodada não redispara')
// 4) já há rodada queued ou pending → não dispara
ok(rodar({ merges: 1, queued: 1 }).dispatches === 0, 'cenário 4: rodada queued já existe')
ok(rodar({ merges: 1, pending: 1 }).dispatches === 0, 'cenário 4b: rodada pending já existe')
// 5) rodada entrou na fila DURANTE a espera → não dispara
ok(rodar({ merges: 1, queued: 0, queuedDepois: 1 }).dispatches === 0, 'cenário 5: rodada nova durante a espera')
// 6) cota baixa (<= 2000) → não dispara
ok(rodar({ merges: 1, cota: 900 }).dispatches === 0, 'cenário 6: cota 900 não pode redisparar')
ok(rodar({ merges: 1, cota: 1000 }).dispatches === 0, 'cenário 6b: cota 1000 (não acima) não redispara')
// 6c) P0 COTA (09/12, rodada 48402781681 adiada com 874): o redisparo exige cota ACIMA de 2000 — sobra para as de evento
ok(rodar({ merges: 1, cota: 1500 }).dispatches === 0, 'cenário 6c: cota 1500 (abaixo de 2000) não redispara')
ok(rodar({ merges: 1, cota: 2000 }).dispatches === 0, 'cenário 6d: cota 2000 (não acima) não redispara')
ok(rodar({ merges: 1, cota: 2001 }).dispatches === 1, 'cenário 6e: cota 2001 redispara')
// 7) dispatch falhou → passo segue verde, sem retentar (máx. 1)
{ const r = rodar({ merges: 1, despachoFalha: true }); ok(r.status === 0 && r.dispatches === 1, `cenário 7: falha no dispatch não retenta nem quebra (${r.dispatches})`) }

// Ligação estática
const wf = readFileSync('.github/workflows/fila-merge.yml', 'utf8')
ok(/cron: '\*\/5 \* \* \* \*'/.test(wf), 'fila-merge.yml: schedule */5 deve continuar como rede de segurança')
ok(/run: scripts\/merge\/fila-merge\.sh[\s\S]*name: Reacordar a fila[\s\S]*if: always\(\)[\s\S]*GH_TOKEN: \$\{\{ secrets\.FILA_MERGE_TOKEN \}\}[\s\S]*FILA_REDISPARO_ARQ: \/tmp\/fila-redisparo[\s\S]*run: scripts\/merge\/fila-redisparo\.sh/.test(wf),
  'fila-merge.yml: passo "Reacordar a fila" após a rodada, com FILA_MERGE_TOKEN e o mesmo FILA_REDISPARO_ARQ')
ok((wf.match(/FILA_REDISPARO_ARQ: \/tmp\/fila-redisparo/g) || []).length === 2, 'fila-merge.yml: o fila-merge.sh também recebe FILA_REDISPARO_ARQ')
const sh = readFileSync('scripts/merge/fila-merge.sh', 'utf8')
ok(/trap '(cota_fim; )?gravar_redisparo; flush_estado/.test(sh), 'fila-merge.sh: o trap EXIT grava o arquivo do redisparo')
ok(/printf 'merges=%s\\n' "\$\{merges:-0\}"/.test(sh), 'fila-merge.sh: gravar_redisparo escreve merges=<n>')

// FRENTE C — gatilhos: sem pull_request_target (bloqueado pelo GitHub desde 02/12); build-pr VERDE acorda a fila
const blocoOn = (wf.match(/^on:\s*\n([\s\S]*?)(?=^\S)/m) || [])[1] || ''
ok(!/^ {2}pull_request_target:/m.test(blocoOn), 'fila-merge.yml: sem gatilho pull_request_target (100% startup_failure desde 02/12 — bloqueado por padrão em repo público)')
ok(/workflow_run:[\s\S]*'Build da PR \(compilação\)'[\s\S]*types: \[completed\]/.test(blocoOn), 'fila-merge.yml: o fim do build-pr acorda a fila (workflow_run)')
ok(/github\.event\.workflow_run\.name != 'Build da PR \(compilação\)' \|\| github\.event\.workflow_run\.conclusion == 'success'/.test(wf),
  'fila-merge.yml: build-pr que NÃO ficou verde é pulado no filtro do job (sem runner)')
ok(/concurrency:\s*\n\s*group: fila-merge\s*\n\s*cancel-in-progress: false/.test(wf), 'fila-merge.yml: concorrência do job mantém 1 rodada + 1 pendente (rajada de builds = 1 rodada)')
ok(/RODADA_RESULTADO: \$\{\{ steps\.rodada\.outcome \}\}/.test(wf) && /id: rodada/.test(wf), 'fila-merge.yml: o redisparo sabe se a rodada terminou (steps.rodada.outcome)')

// FRENTE C — pré-filtro do build-pr verde (scripts/merge/fila-prefiltro.sh) contra gh falso
type Pf = { evento?: string; wf?: string; pr?: string; draft?: boolean; state?: string; labels?: string[]; comentarios?: string[]; apiFalha?: boolean }
function prefiltro(c: Pf): string {
  const d = mkdtempSync(join(tmpdir(), 'prefiltro-gate-'))
  try {
    const out = join(d, 'out'); writeFileSync(out, '')
    const pj = JSON.stringify({ state: c.state ?? 'open', draft: !!c.draft, base: { ref: 'main' }, head: { repo: { full_name: 'o/r' } }, labels: (c.labels ?? []).map((name) => ({ name })) })
    writeFileSync(join(d, 'pj.json'), pj)
    writeFileSync(join(d, 'com.txt'), (c.comentarios ?? []).map((b) => b.split('\n')[0]).join('\n'))
    writeFileSync(join(d, 'gh'), `#!/usr/bin/env bash
${c.apiFalha ? 'exit 1' : ''}
case "$*" in
  *"/comments"*) cat ${join(d, 'com.txt')};;
  *"/commits/"*"/pulls"*) echo 7;;
  *"/pulls/"*) cat ${join(d, 'pj.json')};;
  *) exit 1;;
esac
`); chmodSync(join(d, 'gh'), 0o755)
    spawnSync('bash', [resolve('scripts/merge/fila-prefiltro.sh')], { encoding: 'utf8', env: { ...process.env, PATH: `${d}:${process.env.PATH}`, REPO: 'o/r', GITHUB_OUTPUT: out,
      EVENTO: c.evento ?? 'workflow_run', WF_NOME: c.wf ?? 'Build da PR (compilação)', PR_NUMERO: c.pr ?? '7', HEAD_SHA: 'abc' } })
    return (readFileSync(out, 'utf8').match(/rodar=(\d)/) || [])[1] ?? ''
  } finally { rmSync(d, { recursive: true, force: true }) }
}
ok(prefiltro({}) === '1', 'pré-filtro: via rápida Ready com build verde → roda a fila')
ok(prefiltro({ draft: true }) === '0', 'pré-filtro: rascunho → não roda (economia de cota)')
ok(prefiltro({ state: 'closed' }) === '0', 'pré-filtro: PR fechada → não roda')
ok(prefiltro({ labels: ['nao-publicar'] }) === '0', 'pré-filtro: nao-publicar → não roda')
ok(prefiltro({ labels: ['revisao-eng-chefe'] }) === '0', 'pré-filtro: revisada SEM autorização → não roda (o comentário de autorização acorda a fila)')
ok(prefiltro({ labels: ['revisao-eng-chefe'], comentarios: ['MERGE AUTORIZADO #7 — gilberto-revisor · patch-id ' + 'a'.repeat(40)] }) === '1', 'pré-filtro: revisada COM MERGE AUTORIZADO → roda (a fila confere o patch-id)')
ok(prefiltro({ labels: ['revisao-eng-chefe'], comentarios: ['Fila de merge: cita MERGE AUTORIZADO #7 — gilberto-revisor'] }) === '0', 'pré-filtro: aviso da fila citando a autorização não conta (1ª linha)')
ok(prefiltro({ labels: ['revisao-eng-chefe', 'ceo-aprovado'] }) === '1', 'pré-filtro: ceo-aprovado (OK de sócio) → roda')
ok(prefiltro({ labels: ['revisao-eng-chefe', 'hub'] }) === '1', 'pré-filtro: hub (via expressa) → roda')
ok(prefiltro({ apiFalha: true }) === '1', 'pré-filtro: erro de API → roda (fail-open, a fila nunca dorme por erro aqui)')
ok(prefiltro({ evento: 'push' }) === '1', 'pré-filtro: outro evento (push/comentário/schedule) → roda sempre')
ok(prefiltro({ wf: 'Deploy Migrations (Production)' }) === '1', 'pré-filtro: workflow_run da main (deploy/@pos) → roda sempre')
ok(prefiltro({ pr: '' }) === '1', 'pré-filtro: sem número no evento → acha a PR pelo SHA e decide por ela')
// AJUSTE #8299 (Eng. Chefe): o pré-filtro é um JOB PRÓPRIO, fora da concurrency — o descarte (rascunho, revisada sem
// autorização, nao-publicar) vira job `fila` PULADO, que não entra no grupo e nunca toma o lugar da rodada pendente de
// outra PR. Prova no YAML: (1) prefiltro fora da concurrency; (2) a fila depende dele; (3) fail-open em skipped e failure.
const jobs = wf.slice(wf.indexOf('\njobs:'))
const jobPre = (jobs.match(/\n  prefiltro:\n([\s\S]*?)(?=\n  [a-z][a-z_-]*:\n)/) || [])[1] || ''
const jobFila = (jobs.match(/\n  fila:\n([\s\S]*)$/) || [])[1] || ''
ok(jobPre.length > 0 && !/concurrency:/.test(jobPre.replace(/#[^\n]*/g, '')) && /run: scripts\/merge\/fila-prefiltro\.sh/.test(jobPre)
  && /outputs:\s*\n\s+rodar: \$\{\{ steps\.pf\.outputs\.rodar \}\}/.test(jobPre),
  'fila-merge.yml: (1) o prefiltro é um job próprio, SEM concurrency, que expõe outputs.rodar')
ok(/github\.event_name == 'workflow_run' && github\.event\.workflow_run\.name == 'Build da PR \(compilação\)' &&\s*github\.event\.workflow_run\.conclusion == 'success'/.test(jobPre),
  'fila-merge.yml: o prefiltro só roda no build-pr VERDE (workflow_run + conclusion success)')
ok(/^\s+needs: prefiltro\s*$/m.test(jobFila) && /concurrency:\s*\n\s*group: fila-merge/.test(jobFila),
  'fila-merge.yml: (2) o job fila (o que tem a concurrency) depende do prefiltro')
ok(/always\(\) && !cancelled\(\) &&\s*\(needs\.prefiltro\.result == 'skipped' \|\| needs\.prefiltro\.result == 'failure' \|\| needs\.prefiltro\.outputs\.rodar != '0'\)/.test(jobFila),
  'fila-merge.yml: (3) fail-open — prefiltro pulado (outros eventos) ou com falha → a fila roda; só rodar=0 pula')
ok(!/steps\.prefiltro/.test(jobFila), 'fila-merge.yml: nenhum passo da fila depende de steps.prefiltro (o descarte é no nível do job)')

if (falhas.length) { console.error('check-fila-se-reacorda: FALHOU\n - ' + falhas.join('\n - ')); process.exit(1) }
console.log('check-fila-se-reacorda: OK (redispara quando publicou ou não terminou, com backlog; não redispara sem backlog, com rodada pendente ou cota baixa; máx. 1/rodada; gatilho do build-pr verde no lugar do pull_request_target)')
