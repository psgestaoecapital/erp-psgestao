// Gate · Varredura automática de telas (P0 CEO 10/12, caixa cc515a7a).
// Prova por leitura estática que o robô e o workflow respeitam as 4 regras inegociáveis:
//   (1) SÓ DEMO: toda empresa que o robô abre é de demonstração (prefixo b0700000-) e há guarda em runtime.
//   (2) SÓ LEITURA da DEMO: a única escrita é a cobertura (fn_blueprint_cobertura_registrar); nunca grava
//       dado da DEMO (dbInsert/dbPatch/dbDelete/dbInsertMany/fn_demo_reset/resetar/purgar).
//   (3) rota → requisito: o robô enumera blueprint_tela_requisito.rota_padrao e agrupa por rota.
//   (4) VIÉS do "atendido": default "nao_avaliavel"; NUNCA rebaixa um "atendido" já gravado; "quebrado" com foto.
// Mais: o workflow não pede escrita no repo e fica FORA da raia demo-e2e.

import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const ROBO = join('scripts', 'varredura', 'varrer-telas.ts')
const WF = join('.github', 'workflows', 'varredura-telas.yml')

let falhas = 0
function ok(cond: boolean, msg: string): void {
  if (cond) { console.log(`  ok · ${msg}`) } else { console.error(`  FALHA · ${msg}`); falhas++ }
}

ok(existsSync(ROBO), `robô existe em ${ROBO}`)
ok(existsSync(WF), `workflow existe em ${WF}`)
if (!existsSync(ROBO) || !existsSync(WF)) { console.error('\ncheck-varredura-telas: arquivos ausentes'); process.exit(1) }

const robo = readFileSync(ROBO, 'utf8')
const wf = readFileSync(WF, 'utf8')

// (1) SÓ DEMO — toda id mapeada começa com b0700000- e há guarda de runtime.
const idsMapeadas = [...robo.matchAll(/'(b0700000-[0-9a-f-]+)'/g)].map((m) => m[1])
ok(idsMapeadas.length >= 1, `mapeia ao menos uma DEMO (${idsMapeadas.length})`)
ok(idsMapeadas.every((id) => id.startsWith('b0700000-')), 'toda empresa mapeada é DEMO (prefixo b0700000-)')
ok(/\.startsWith\('b0700000-'\)/.test(robo), 'guarda de runtime: aborta se o company_id não for DEMO')

// (2) SÓ LEITURA da DEMO — nenhuma escrita de dado da DEMO.
// Forma de CHAMADA (nome seguido de "("), para não casar com os nomes citados no comentário do robô.
const proibidos = ['dbInsert', 'dbPatch', 'dbDelete', 'dbInsertMany', 'resetarDemo', 'purgarReceberDemo', 'purgarProdutosDemo', 'purgarOrcamentosDemo', 'soltarTravaDemo']
for (const p of proibidos) ok(!new RegExp(`\\b${p}\\s*\\(`).test(robo), `não chama escrita/efeito na DEMO: ${p}()`)
// Nenhuma RPC de reset/limpeza da DEMO (nomes de função SQL): coberto também pela whitelist de RPC abaixo.
ok(!/fn_demo_reset|fn_demo_limpar|fn_e2e_/.test(robo.replace(/\/\/[^\n]*/g, '')), 'não chama RPC de reset/limpeza da DEMO (fora de comentário)')
const rpcs = [...robo.matchAll(/rpc<[^>]*>\('([a-z_]+)'|rpc\('([a-z_]+)'/g)].map((m) => m[1] || m[2])
ok(rpcs.length >= 1 && rpcs.every((f) => f === 'fn_blueprint_cobertura_registrar'), `única RPC de escrita é a cobertura (viu: ${rpcs.join(',') || 'nenhuma'})`)

// (3) rota → requisito — enumera o blueprint pela rota_padrao e agrupa por rota.
ok(/blueprint_tela_requisito/.test(robo), 'lê blueprint_tela_requisito')
ok(/rota_padrao/.test(robo), 'enumera por rota_padrao')
ok(/porRota/.test(robo), 'agrupa os requisitos por rota (mapeamento rota→requisito)')

// (4) VIÉS do "atendido".
ok(/'nao_avaliavel'/.test(robo), 'default conservador: grava "nao_avaliavel" quando não prova na tela')
ok(/latest === 'atendido'[\s\S]{0,120}continue/.test(robo), 'NUNCA rebaixa um "atendido" já gravado (rota no ar → continue)')
ok(/status: 'quebrado'/.test(robo), 'rota quebrada → "quebrado" (com a foto como prova)')
ok(/foto_url/.test(robo), 'anexa a foto como evidência (foto_url)')

// Workflow: não escreve no repo e fica fora da raia demo-e2e.
ok(/contents:\s*read/.test(wf) && !/contents:\s*write/.test(wf), 'workflow é read-only no repo (contents: read)')
ok(!/group:\s*demo-e2e/.test(wf), 'workflow NÃO entra na raia demo-e2e')
ok(/deploy-migrations\.yml\/runs/.test(wf) && /conclusion/.test(wf), 'schedule só roda após deploy-migrations verde (guarda)')

if (falhas) { console.error(`\ncheck-varredura-telas: ${falhas} falha(s)`); process.exit(1) }
console.log('\nVarredura de telas: ok (só DEMO, só leitura, rota→requisito, viés do atendido)')
