/**
 * Gate (P0 duplicidade zero, follow-up 09/12): o id_externo do extrato Sicoob (quando a API não manda id) não depende
 * mais da POSIÇÃO da linha no dia — só da ordem entre lançamentos IDÊNTICOS. Sem rede.
 *   tsx scripts/gates/check-sicoob-id-sem-ordem-do-dia.ts
 */
import { readFileSync } from 'node:fs'
import { atribuirIdsSicoob, hashIdExterno, type CamposSicoob } from '../../src/lib/banco/extrato/sicoobId'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✗ ${m}`) } else console.log(`✓ ${m}`) }

const A: CamposSicoob = { data: '2025-02-22', valor: 100, natureza: 'credito', descricao: 'PIX A', documento: null }
const TAR: CamposSicoob = { data: '2025-02-22', valor: 5, natureza: 'debito', descricao: 'TARIFA', documento: null }
const NOVO: CamposSicoob = { data: '2025-02-22', valor: 33, natureza: 'credito', descricao: 'PIX NOVO', documento: null }
const X: CamposSicoob = { data: '2025-02-23', valor: 60, natureza: 'credito', descricao: 'PIX X', documento: null }

// 1) Cenário do revisor (B1): sync1 [A, TAR]; sync2 [NOVO, A, TAR] — A e TAR mantêm o id.
const s1 = atribuirIdsSicoob('9', [A, TAR])
const s2 = atribuirIdsSicoob('9', [NOVO, A, TAR])
ok(s1[0] === s2[1] && s1[1] === s2[2], 'lançamento novo no começo do dia não muda o id dos que já vieram')

// 2) Reordenar o dia não muda nada.
const r1 = atribuirIdsSicoob('9', [A, TAR, NOVO])
const r2 = atribuirIdsSicoob('9', [NOVO, TAR, A])
ok(r1[0] === r2[2] && r1[1] === r2[1] && r1[2] === r2[0], 'ordem diferente do mesmo dia → mesmos ids')

// 3) Dois lançamentos idênticos continuam distintos e o conjunto é estável.
const d1 = atribuirIdsSicoob('9', [X, X])
const d2 = atribuirIdsSicoob('9', [X, A, X])
ok(d1[0] !== d1[1], 'dois idênticos no mesmo dia recebem ids diferentes')
ok(new Set(d1).size === 2 && d1[0] === d2[0] && d1[1] === d2[2], 'os dois idênticos mantêm os ids mesmo com outra linha no meio')

// 4) Compatibilidade com o id antigo: mesma fórmula; para o 1º do dia com conteúdo único, id igual ao antigo.
const antigoPrimeiroDoDia = `sicoob:9:${hashIdExterno([A.data, A.valor.toFixed(2), A.natureza, A.descricao, '', '1'])}`
ok(s1[0] === antigoPrimeiroDoDia, 'id do 1º lançamento do dia (conteúdo único) = id antigo')

// 5) Id que a API manda continua sendo usado.
ok(atribuirIdsSicoob('9', [{ ...A, idFornecido: '777' }])[0] === 'sicoob:9:777', 'id fornecido pela API prevalece')

// 6) O adaptador usa o atribuidor e não conta mais a ordem do dia inteiro.
const src = readFileSync('src/lib/banco/extrato/sicoob.ts', 'utf8')
ok(/atribuirIdsSicoob\(/.test(src), 'sicoob.ts usa atribuirIdsSicoob')
ok(!/ordemNoDiaByDia/.test(src), 'sicoob.ts não tem mais ordemNoDiaByDia')

if (falhas) { console.error(`\n[check-sicoob-id-sem-ordem-do-dia] ${falhas} regra(s) quebrada(s).`); process.exit(1) }
console.log('\n[check-sicoob-id-sem-ordem-do-dia] ok.')
