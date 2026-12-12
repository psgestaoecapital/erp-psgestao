// Gate (Eng. Chefe 11/12) — vigia de versão de migration repetida na main. Prova o plano puro (qual arquivo fica, qual
// é renumerado, quando recusa) e a ligação do workflow (roda depois do deploy da main, abre PR conserto-main, avisa).
import { readFileSync } from 'node:fs'
import { planejar, proximaVersao } from '../merge/vigia-versao-duplicada'

const falhas: string[] = []
const ok = (c: boolean, m: string) => { if (!c) falhas.push(m) }
const agora = new Date('2026-12-11T12:00:00Z')

// 1) Caso real de 11/12: indústria rodou (ledger), NR-15 não → renumera a NR-15, mantém a indústria.
const real = planejar(
  ['20261213074500_outra.sql', '20261213074545_industria_rendimento_alerta_desvio_lote.sql', '20261213074545_ehs_m3_agente_nocivo_base.sql'],
  new Map([['20261213074545', 'industria_rendimento_alerta_desvio_lote']]), agora)
ok(real.acoes.length === 1 && real.recusas.length === 0, 'caso real: 1 ação, 0 recusa')
ok(real.acoes[0]?.de === '20261213074545_ehs_m3_agente_nocivo_base.sql', 'caso real: renumera o arquivo que NÃO está no ledger')
ok(real.acoes[0]?.manter === '20261213074545_industria_rendimento_alerta_desvio_lote.sql', 'caso real: mantém o que rodou')
ok(/^\d{12}45_ehs_m3_agente_nocivo_base\.sql$/.test(real.acoes[0]?.para ?? '') && real.acoes[0].para > '20261213074545', 'caso real: versão nova acima da última, mesma faixa (45), mesmo nome')

// 2) Ordem do nome não decide quando o ledger aponta o outro.
const inv = planejar(['20261213074545_a.sql', '20261213074545_b.sql'], new Map([['20261213074545', 'b']]), agora)
ok(inv.acoes[0]?.de === '20261213074545_a.sql', 'ledger manda: mantém b mesmo sendo o segundo em ordem')

// 3) Nada rodou: fica o primeiro em ordem de nome.
const nada = planejar(['20261213074545_b.sql', '20261213074545_a.sql'], new Map(), agora)
ok(nada.acoes.length === 1 && nada.acoes[0].manter === '20261213074545_a.sql', 'sem ledger: mantém o primeiro em ordem de nome')

// 4) Ledger com nome que não bate → recusa (nunca decide no escuro).
const estranho = planejar(['20261213074545_a.sql', '20261213074545_b.sql'], new Map([['20261213074545', 'c']]), agora)
ok(estranho.acoes.length === 0 && estranho.recusas.length === 1, 'ledger sem par: recusa')

// 5) Outro arquivo cita o nome → recusa.
const cit = planejar(['20261213074545_a.sql', '20261213074545_b.sql'], new Map([['20261213074545', 'a']]), agora, (f) => f.endsWith('_b.sql'))
ok(cit.acoes.length === 0 && cit.recusas.length === 1, 'citado por outro arquivo: recusa')

// 6) Três iguais: duas renumeradas, versões novas distintas e crescentes.
const tres = planejar(['20261213074545_a.sql', '20261213074545_b.sql', '20261213074545_c.sql'], new Map([['20261213074545', 'b']]), agora)
ok(tres.acoes.length === 2 && tres.acoes[0].para < tres.acoes[1].para, 'três iguais: duas renumeradas, sem colidir entre si')

// 7) Sem repetida: nada a fazer.
ok(planejar(['20261213074545_a.sql', '20261213074546_b.sql'], new Map(), agora).acoes.length === 0, 'sem repetida: plano vazio')

// 8) Teto RD-52: piso além de agora+2d → sem versão.
ok(proximaVersao('20261230000000', '45', agora) === null, 'teto RD-52: não gera versão no futuro distante')
ok(proximaVersao('20261210000000', '45', agora) === '20261211120045', 'piso no passado: usa agora')

// Workflow
const wf = readFileSync('.github/workflows/vigia-versao-migration.yml', 'utf8')
ok(/workflow_run:[\s\S]*Deploy Migrations \(Production\)[\s\S]*branches:\s*\[main\]/.test(wf), 'roda depois do deploy-migrations da main')
ok(/vigia-versao-duplicada\.ts/.test(wf), 'usa o plano do script')
ok(/--add-label conserto-main --add-label prioridade/.test(wf), 'PR com conserto-main + prioridade')
ok(/erp_truth_alerts/.test(wf) && /gilberto-esteira/.test(wf), 'avisa CEO (briefing) e o Code esteira')
ok(/token:\s*\$\{\{\s*secrets\.FILA_MERGE_TOKEN\s*\}\}/.test(wf), 'push com o PAT (o GITHUB_TOKEN não dispara a CI da PR)')

if (falhas.length) { console.error('check-vigia-versao-duplicada: FALHOU\n- ' + falhas.join('\n- ')); process.exit(1) }
console.log('check-vigia-versao-duplicada: ok (vigia renumera a versão repetida pelo ledger e avisa)')
