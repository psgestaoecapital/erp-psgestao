// Gate (CEO 29/11 07:56, FOCO P&M — "veja por que a esteira está vazia") — label 'prioridade' SEM bypass.
// A label 'prioridade' coloca a PR logo DEPOIS das 'hub' e ANTES do resto da fila, e NADA mais: diferente de 'hub',
// NÃO libera via rápida nem lote aditivo. A PR 'prioridade' continua exigindo MERGE AUTORIZADO (se revisada), gates,
// build/preview e aceitação — só a POSIÇÃO na fila muda. Objetivo: destravar as PRs da P&M, que entravam no fim da
// fila (ordem por antiguidade) atrás de ~80 PRs antigas de Hub/GE/EHS.
import { readFileSync } from 'node:fs'
import { SCRIPT_FILA, comFilaSimulada, merges, temFerramentas } from '../merge/fila-simulada'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// ── leitura do script ──
const sh = readFileSync(SCRIPT_FILA, 'utf8')
ok(/_prioridade=''; for pn in \$fila; do grep -qw "\$pn" <<< "\$_frente" && continue; grep -qw "\$pn" <<< "\$_hub" && continue;[\s\S]*?index\("prioridade"\)/.test(sh),
  'calcula _prioridade pela label prioridade (e não reconta uma PR que já é frente ou hub)')
ok(/fila=\$\(echo \$_rd107 \$_frente \$_hub \$_prioridade \$_prio \$_resto\)/.test(sh),
  'ordem da fila: RD-107 → frente → hub → prioridade → FILA_PRIORIDADE → resto')
// SEM bypass: as travas de via/criticidade continuam presas a n_hub, nunca à label prioridade.
ok(!/index\("prioridade"\)[\s\S]{0,400}?(via=revisada|via=rapida|n_critica=1|n_hub=1)/.test(sh),
  'prioridade NÃO mexe em via/criticidade (só reordena)')
ok(/\[ "\$n_hub" = 0 \] && jq -e --arg l "\$SENSIVEL"[^\n]*via=revisada/.test(sh),
  'a via revisada continua decidida por n_hub (prioridade não a libera)')

// ── fila simulada (roda o fila-merge.sh de verdade) ──
const A = 'create table public.t_a (id int);\n'
const comum = { labels: ['fila-merge'], aceitacao: 'success' as const }
const prioridade = { labels: ['fila-merge', 'prioridade'], aceitacao: 'success' as const }

if (!temFerramentas()) console.log('… cenários da fila pulados: jq ou git ausente')
else comFilaSimulada((rodar) => {
  // 1) prioridade fura a fila: a #2 ('prioridade') publica ANTES da #1 comum que entrou primeiro.
  let x = rodar([{ n: 1, ...comum }, { n: 2, ...prioridade }])
  ok(merges(x.escritas)[0] === 2, 'prioridade: vai na frente de uma PR comum que entrou antes')

  // 2) hub ainda vence prioridade (hub é a via expressa; prioridade vem logo depois).
  x = rodar([{ n: 1, ...prioridade }, { n: 2, labels: ['hub'], aceitacao: 'success' }])
  ok(merges(x.escritas)[0] === 2, 'hub continua na frente da prioridade')

  // 3) SEM bypass: PR 'prioridade' + 'revisao-eng-chefe' SEM autorização NÃO publica (ao contrário do hub).
  x = rodar([{ n: 1, labels: ['fila-merge', 'prioridade', 'revisao-eng-chefe'], aceitacao: 'success' }])
  ok(merges(x.escritas).length === 0, 'prioridade NÃO dá via rápida: revisada sem autorização não publica')

  // 3b) a MESMA PR, agora autorizada pelo revisor, publica (prova que só faltava a autorização, não a posição).
  x = rodar([{ n: 1, labels: ['fila-merge', 'prioridade', 'revisao-eng-chefe'], autorizada: true, aceitacao: 'success', migration: true, sqlMigration: A }])
  ok(merges(x.escritas).join() === '1', 'prioridade revisada + autorizada publica normalmente')
})

if (falhas) { console.error(`\ncheck-fila-prioridade: ${falhas} falha(s)`); process.exit(1) }
console.log('\ncheck-fila-prioridade: ok')
