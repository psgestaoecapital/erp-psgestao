// Gate (Frioeste PR3, CEO 02/12): a ficha de tempos resolve a rota PELA ESTRUTURA (raia compartilhada), a medição
// carrega o produto, e o Mapa escolhe produto por busca com sugestões. Guarda o contrato para não regredir:
//  - migration: prod_tarefa_tempo.produto_id; do_medido agrupa por COALESCE(tt.produto_id, f.produto_id); cronômetro
//    com p_produto_id; ficha resolve via prod_estrutura.fluxo_id; novas RPCs com REVOKE anon; conserto Frioeste escopado.
//  - ficha (tela): liga a rota por fn_prod_produto_ligar_fluxo (NUNCA fn_prod_fluxo_salvar modo 'especifico') e grava
//    rendimento por fn_prod_estrutura_pct (fonte manual, não 'cronometrado').
//  - mapa (tela): o Entra/Sai usa BuscaProduto com auto-seleção de 1 resultado.
// Só checagem estática (sem rede/banco).
import { readFileSync, existsSync } from 'node:fs'

const MIG = 'supabase/migrations/20261204122000_prod_ficha_rota_estrutura.sql'
const FICHA = 'src/app/dashboard/produtividade/ficha-tempos/page.tsx'
const MAPA = 'src/app/dashboard/produtividade/mapa/page.tsx'
const FRIOESTE = '975365cc-9e5a-4251-9022-68c6bfde10d8'

let falhas = 0
const req = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error(`✗ ${msg}`) } else { console.log(`✓ ${msg}`) } }
const ler = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : '')

const mig = ler(MIG)
req(mig.length > 0, `migration existe: ${MIG}`)
req(/ALTER TABLE\s+public\.prod_tarefa_tempo[\s\S]*ADD COLUMN IF NOT EXISTS\s+produto_id/i.test(mig), 'prod_tarefa_tempo ganha produto_id (aditivo)')
req(mig.includes('COALESCE(tt.produto_id, f.produto_id)'), 'do_medido agrupa por COALESCE(tt.produto_id, f.produto_id)')
req(/fn_prod_tarefa_cronometro_salvar\([^)]*p_produto_id uuid/i.test(mig.replace(/\n/g, ' ')), 'cronômetro recebe p_produto_id')
req(/FROM public\.prod_estrutura e[\s\S]*JOIN public\.prod_fluxo f ON f\.id = e\.fluxo_id/i.test(mig), 'ficha resolve a rota pela estrutura (e.fluxo_id)')
// novas RPCs com REVOKE anon
for (const fn of ['fn_prod_produto_ligar_fluxo', 'fn_prod_posto_cargo_salvar', 'fn_prod_cargo_funcao_salvar', 'fn_prod_tempo_padrao_do_medido', 'fn_prod_ficha_tempos', 'fn_prod_tarefa_cronometro_salvar']) {
  req(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\(`).test(mig), `${fn}: REVOKE anon no arquivo`)
}
// conserto Frioeste escopado: empresa + especifico + sem medição (idempotente, não varre tudo)
req(mig.includes(FRIOESTE) && /modo = 'especifico'/.test(mig) && /NOT EXISTS[\s\S]*prod_tarefa_tempo/i.test(mig),
  'conserto Frioeste escopado (empresa + especifico + sem medição)')

const ficha = ler(FICHA)
req(ficha.includes("rpc('fn_prod_produto_ligar_fluxo'"), 'ficha liga a rota por fn_prod_produto_ligar_fluxo')
req(!/rpc\('fn_prod_fluxo_salvar'[\s\S]*modo: 'especifico'/.test(ficha), "ficha NÃO liga a rota travando a raia (modo 'especifico')")
req(ficha.includes("rpc('fn_prod_estrutura_pct'"), 'ficha grava rendimento por fn_prod_estrutura_pct')
req(!/p_fonte_padrao: 'cronometrado'/.test(ficha), "ficha NÃO marca rendimento como 'cronometrado'")
req(ficha.includes('p_produto_id: produtoId'), 'cronômetro da ficha envia o produto medido')
req(ficha.includes('Escolha a bola (origem) antes de medir'), 'Medir exige origem quando o produto tem origens')

const mapa = ler(MAPA)
req(/function BuscaProduto\(/.test(mapa), 'Mapa tem BuscaProduto (busca com sugestões)')
req(/matches\.length === 1 && matches\[0\]\.id !== valor/.test(mapa), 'BuscaProduto auto-seleciona quando há 1 resultado')
req(/<BuscaProduto[\s\S]*testid="prod-es-origem"/.test(mapa) && /<BuscaProduto[\s\S]*testid="prod-es-saida"/.test(mapa), 'Entra e Sai usam BuscaProduto')

if (falhas) { console.error(`\n${falhas} verificação(ões) do contrato ficha/mapa (PR3) falharam.`); process.exit(1) }
console.log('✓ PR3 ficha/mapa: contrato da rota pela estrutura + busca do Mapa OK')
