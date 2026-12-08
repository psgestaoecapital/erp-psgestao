// Gate (CEO 03/12 07:19 — FRIOESTE PRIMEIRO; Eng. Chefe a183e9bc "implemente o lever de código") — lista FILA_FRENTE.
// Uma lista fixa de PRs NO CÓDIGO (variável FILA_FRENTE, sem evento de label) vai na frente de TUDO: antes de 'hub' e
// de 'prioridade'. Só REORDENA — igual à 'prioridade', NÃO libera via rápida nem lote aditivo, não mexe em
// crítica-solo nem em patch-id: a PR continua exigindo MERGE AUTORIZADO (se revisada), gates, build/preview e aceitação.
// Objetivo: publicar as PRs da Frioeste (cliente com reuniões agora) à frente da fila, sem afrouxar nenhuma trava.
import { readFileSync } from 'node:fs'
import { SCRIPT_FILA, comFilaSimulada, merges, temFerramentas } from '../merge/fila-simulada'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// ── leitura do script ──
const sh = readFileSync(SCRIPT_FILA, 'utf8')
ok(/FILA_FRENTE=\$\{FILA_FRENTE:-'[0-9 ]+'\}/.test(sh),
  'FILA_FRENTE é uma lista fixa no código (com default sobreponível por env)')
ok(/_frente=''; for f in \$FILA_FRENTE; do grep -qw "\$f" <<< "\$fila"[\s\S]*?_frente="\$_frente \$f"; done/.test(sh),
  'calcula _frente só com as PRs da lista que estão de fato na fila')
ok(/fila=\$\(echo \$_rd107 \$_frente \$_hub \$_prioridade \$_prio \$_resto\)/.test(sh),
  'ordem da fila: RD-107 → frente → hub → prioridade → FILA_PRIORIDADE → resto')
// SEM bypass: as travas de via/criticidade continuam presas a n_hub, nunca à lista FILA_FRENTE.
ok(!/_frente=''[\s\S]{0,400}?(via=revisada|via=rapida|n_critica=1|n_hub=1)/.test(sh),
  'FILA_FRENTE NÃO mexe em via/criticidade (só reordena)')

// ── fila simulada (roda o fila-merge.sh de verdade, com FILA_FRENTE sobreposto) ──
const A = 'create table public.t_a (id int);\n'
const comum = { labels: ['fila-merge'], aceitacao: 'success' as const }

if (!temFerramentas()) console.log('… cenários da fila pulados: jq ou git ausente')
else comFilaSimulada((rodar) => {
  // 1) FILA_FRENTE fura a fila: a #2 (na lista) publica ANTES da #1 comum que entrou primeiro.
  let x = rodar([{ n: 1, ...comum }, { n: 2, ...comum }], false, 5000, { FILA_FRENTE: '2' })
  ok(merges(x.escritas)[0] === 2, 'FILA_FRENTE: a PR da lista vai na frente de uma PR comum que entrou antes')

  // 2) FILA_FRENTE vence até 'hub' (vai na frente de TUDO).
  x = rodar([{ n: 1, labels: ['hub'], aceitacao: 'success' }, { n: 2, ...comum }], false, 5000, { FILA_FRENTE: '2' })
  ok(merges(x.escritas)[0] === 2, 'FILA_FRENTE vai na frente até da via expressa hub')

  // 3) SEM bypass: PR na FILA_FRENTE + 'revisao-eng-chefe' SEM autorização NÃO publica (ao contrário do hub).
  x = rodar([{ n: 2, labels: ['fila-merge', 'revisao-eng-chefe'], aceitacao: 'success' }], false, 5000, { FILA_FRENTE: '2' })
  ok(merges(x.escritas).length === 0, 'FILA_FRENTE NÃO dá via rápida: revisada sem autorização não publica')

  // 3b) a MESMA PR, agora autorizada pelo revisor, publica (prova que só faltava a autorização, não a posição).
  x = rodar([{ n: 2, labels: ['fila-merge', 'revisao-eng-chefe'], autorizada: true, aceitacao: 'success', migration: true, sqlMigration: A }], false, 5000, { FILA_FRENTE: '2' })
  ok(merges(x.escritas).join() === '2', 'FILA_FRENTE revisada + autorizada publica normalmente')
})

if (falhas) { console.error(`\ncheck-fila-frente: ${falhas} falha(s)`); process.exit(1) }
console.log('\ncheck-fila-frente: ok')
