// Gate (CEO 05/12 RD-107 INEGOCIÁVEL; P0 CEO 07/12 08:23 "a fila NÃO prioriza PR de lei") — legislação na FRENTE da fila.
// "Regra de prioridade sem código na fila = regra que não existe" (lição da esteira): a PR cujo TÍTULO ou CORPO contém
// "RD-107" ou "RADAR" (item de legislação/norma) é reordenada para o começo da fila — na frente de FILA_FRENTE, hub,
// prioridade e do resto (a0; só perde para main vermelha). Só a POSIÇÃO muda: continua exigindo MERGE AUTORIZADO (se
// revisada), gates, build/preview, aceitação e as regras de migration (crítica-solo, patch-id). NÃO libera via rápida.
import { readFileSync } from 'node:fs'
import { SCRIPT_FILA, comFilaSimulada, merges, temFerramentas } from '../merge/fila-simulada'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// ── leitura do script ──
const sh = readFileSync(SCRIPT_FILA, 'utf8')
ok(/_rd107=''; \[ "\$FILA_RD107" = 1 \][\s\S]*?test\("RD-\?107\|RADAR"; "i"\)/.test(sh),
  'calcula _rd107 pela presença de "RD-107"/"RADAR" (case-insensitive) no título+corpo, atrás da chave FILA_RD107')
ok(/\(\.title \/\/ ""\) \+ " " \+ \(\.body \/\/ ""\)/.test(sh),
  'a detecção RD-107/RADAR olha TÍTULO e CORPO da PR')
ok(/fila=\$\(echo \$_rd107 \$_frente \$_hub \$_prioridade \$_prio \$_resto\)/.test(sh),
  'ordem da fila: RD-107 → frente → hub → prioridade → FILA_PRIORIDADE → resto')
// SEM bypass: _rd107 só reordena; as travas de via/criticidade continuam presas a n_hub / SENSIVEL, nunca ao RD-107.
ok(!/_rd107[\s\S]{0,400}?(via=revisada|via=rapida|n_critica=1|n_hub=1)/.test(sh),
  'RD-107 NÃO mexe em via/criticidade (só reordena)')

// ── fila simulada (roda o fila-merge.sh de verdade) ──
const A = 'create table public.t_a (id int);\n'
const comum = { labels: ['fila-merge'], aceitacao: 'success' as const }

if (!temFerramentas()) console.log('… cenários da fila pulados: jq ou git ausente')
else comFilaSimulada((rodar) => {
  // 1) RD-107 (por TÍTULO) fura a fila: #2 (RADAR) publica ANTES da #1 comum que entrou primeiro.
  let x = rodar([{ n: 1, ...comum }, { n: 2, titulo: 'feat(ge/fiscal · RADAR RD-107): base legal', ...comum }])
  ok(merges(x.escritas)[0] === 2, 'RD-107 por título: vai na frente de uma PR comum que entrou antes')

  // 2) RD-107 vence até a via expressa 'hub' (legislação é a0, na frente de tudo).
  x = rodar([{ n: 1, labels: ['hub'], aceitacao: 'success' }, { n: 2, titulo: 'RADAR NT 2026.008', ...comum }])
  ok(merges(x.escritas)[0] === 2, 'RD-107 vai na frente até da label hub')

  // 3) detecção pelo CORPO (título neutro): #2 tem "RD-107" só no corpo e mesmo assim fura a fila.
  x = rodar([{ n: 1, ...comum }, { n: 2, titulo: 'PR 2', corpo: 'Norma: Decreto 13.194/2026 · RD-107', ...comum }])
  ok(merges(x.escritas)[0] === 2, 'RD-107 detectado no corpo também reordena')

  // 3b) CEO 11/12: norma no TÍTULO (sem RD-107/RADAR) também vai na frente — NR-, eSocial, NT 20xx, Decreto…
  x = rodar([{ n: 1, ...comum }, { n: 2, titulo: 'feat(ehs/matriz · PGR · NR-1): plano de ação', ...comum }])
  ok(merges(x.escritas)[0] === 2, 'norma no título (NR-1) vai na frente de uma PR comum que entrou antes')
  x = rodar([{ n: 1, ...comum }, { n: 2, titulo: 'feat(fiscal · RTC NT 2026.005): gTribSN', ...comum }])
  ok(merges(x.escritas)[0] === 2, 'norma no título (RTC NT 2026.005) vai na frente')
  x = rodar([{ n: 2, ...comum }, { n: 3, titulo: 'feat(crm): botão novo no quadro', ...comum }])
  ok(merges(x.escritas)[0] === 2, 'título sem norma não fura a fila (ordem de entrada mantida)')

  // 4) SEM bypass: RD-107 + 'revisao-eng-chefe' SEM autorização NÃO publica (ao contrário do hub).
  x = rodar([{ n: 1, titulo: 'RADAR x', labels: ['fila-merge', 'revisao-eng-chefe'], aceitacao: 'success' }])
  ok(merges(x.escritas).length === 0, 'RD-107 NÃO dá via rápida: revisada sem autorização não publica')

  // 4b) a MESMA PR, agora autorizada pelo revisor, publica (prova que só faltava a autorização, não a posição).
  x = rodar([{ n: 1, titulo: 'RADAR x', labels: ['fila-merge', 'revisao-eng-chefe'], autorizada: true, aceitacao: 'success', migration: true, sqlMigration: A }])
  ok(merges(x.escritas).join() === '1', 'RD-107 revisada + autorizada publica normalmente')

  // 5) FILA_RD107=0 desliga a reordenação: a ordem volta a ser por entrada (#1 comum antes da #2 RADAR).
  x = rodar([{ n: 1, ...comum }, { n: 2, titulo: 'RADAR x', ...comum }], false, 5000, { FILA_RD107: '0' })
  ok(merges(x.escritas)[0] === 1, 'FILA_RD107=0 desliga a reordenação (volta à ordem de entrada)')
})

if (falhas) { console.error(`\ncheck-fila-rd107: ${falhas} falha(s)`); process.exit(1) }
console.log('\ncheck-fila-rd107: ok')
