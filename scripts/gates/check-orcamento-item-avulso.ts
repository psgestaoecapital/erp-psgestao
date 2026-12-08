/**
 * Gate de build (CEO 01/12) — ITEM AVULSO (texto livre) no orçamento. Trava no estático:
 *   1) migration aditiva: coluna `avulso` em erp_orcamentos_itens E erp_pedidos_itens; as DUAS check-constraints de
 *      referência aceitam o serviço avulso (servico sem servico_id, com descrição); fn_orcamento_salvar_itens e
 *      fn_converter_orcamento_em_pedido re-criadas (gravam/copiam avulso) com REVOKE anon; ajuda das 5 chaves;
 *   2) tela: ItemOrc tem `avulso`; botão "+ Item avulso"; branch de linha avulsa; filtro de validade aceita avulso;
 *      selo AVULSO; busca unificada oferece "usar como item avulso" (onAvulso).
 *   npm run gates -- orcamento-item-avulso
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✘ ${m}`) } else console.log(`✓ ${m}`) }

// 1) migration
const dir = join(__dirname, '../..', 'supabase/migrations')
const arq = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().reverse()
  .find((f) => readFileSync(join(dir, f), 'utf8').includes('ALTER TABLE public.erp_orcamentos_itens ADD COLUMN IF NOT EXISTS avulso'))
ok(!!arq, `migration do item avulso encontrada (${arq ?? '—'})`)
const s = arq ? readFileSync(join(dir, arq), 'utf8') : ''
ok(/ALTER TABLE public\.erp_orcamentos_itens ADD COLUMN IF NOT EXISTS avulso boolean NOT NULL DEFAULT false/.test(s), 'coluna avulso em erp_orcamentos_itens')
ok(/ALTER TABLE public\.erp_pedidos_itens\s+ADD COLUMN IF NOT EXISTS avulso boolean NOT NULL DEFAULT false/.test(s), 'coluna avulso em erp_pedidos_itens')
// o caso de serviço avulso nas DUAS constraints
const casoServicoAvulso = /tipo_item\s*=\s*'servico'\s+AND\s+servico_id IS NULL\s+AND\s+avulso\s+AND\s+coalesce\(btrim\(servico_descricao\),''\)\s*<>\s*''/g
ok((s.match(casoServicoAvulso) || []).length >= 2, 'as 2 constraints (orçamento + pedido) aceitam serviço avulso')
ok(/ADD CONSTRAINT chk_orc_item_ref_compativel/.test(s) && /ADD CONSTRAINT chk_ped_item_ref_compativel/.test(s), 'reescreve as 2 check-constraints de referência')
// casos antigos preservados (produto avulso + despesa)
ok(/tipo_item\s*=\s*'produto'\s+AND\s+produto_id IS NULL\s+AND\s+produto_nome IS NOT NULL/.test(s), 'produto avulso continua aceito')
ok(/tipo_item\s*=\s*'despesa'\s+AND\s+produto_nome IS NOT NULL/.test(s), 'despesa/omisso continua aceito (orçamento)')
// funções gravam/copiam avulso + REVOKE anon
ok(/CREATE OR REPLACE FUNCTION public\.fn_orcamento_salvar_itens/.test(s) && /REVOKE ALL ON FUNCTION public\.fn_orcamento_salvar_itens\([^)]*\) FROM PUBLIC, anon/.test(s), 'fn_orcamento_salvar_itens re-criada + REVOKE anon')
ok(/CREATE OR REPLACE FUNCTION public\.fn_converter_orcamento_em_pedido/.test(s) && /REVOKE ALL ON FUNCTION public\.fn_converter_orcamento_em_pedido\(uuid\) FROM PUBLIC, anon/.test(s), 'fn_converter_orcamento_em_pedido re-criada + REVOKE anon')
ok(/INSERT INTO erp_pedidos_itens[\s\S]*\bavulso\b[\s\S]*COALESCE\(avulso, false\)/.test(s), 'conversão copia a coluna avulso para o pedido')
// ajuda: 5 chaves
for (const c of ['orcamentos.item.avulso', 'orcamentos.item.avulso_natureza', 'orcamentos.item.unidade', 'orcamentos.item.preco_unitario', 'orcamentos.item.desconto'])
  ok(s.includes(`'${c}'`), `ajuda semeada: ${c}`)

// 2) tela
const pg = readFileSync(join(__dirname, '../..', 'src/app/dashboard/orcamentos/page.tsx'), 'utf8')
ok(/avulso\?:boolean/.test(pg), 'ItemOrc tem o campo avulso')
ok(/EMPTY_ITEM_AVULSO/.test(pg) && /const addItemAvulso=/.test(pg), 'template + handler do item avulso')
ok(/data-testid="orc-add-avulso"/.test(pg), 'botão "+ Item avulso (texto livre)"')
ok(/i\.avulso \? !!\(i\.produto_nome\|\|''\)\.trim\(\)/.test(pg), 'filtro de validade aceita avulso pela descrição')
ok(/avulso:!!i\.avulso/.test(pg), 'serialização grava avulso (payload/insert)')
ok(/AVULSO/.test(pg) && /PencilLine/.test(pg), 'selo AVULSO com ícone lucide (sem emoji)')
ok(/list="orc-unidades"/.test(pg) && /UNIDADES_MEDIDA/.test(pg), 'unidade com datalist do sistema (aceita digitar nova)')
ok(/alterarNaturezaAvulso/.test(pg) && /orcamentos\.item\.avulso_natureza/.test(pg), 'natureza Serviço/Produto na linha avulsa + ajuda')
ok(/Item \$\{n\} \(avulso\): falta a descrição/.test(pg), 'validação por item com o motivo (CEO 01/12)')

// 3) busca unificada
const bu = readFileSync(join(__dirname, '../..', 'src/components/orcamento/BuscaItemUnificada.tsx'), 'utf8')
ok(/onAvulso\?:/.test(bu) && /data-testid="orc-busca-avulso"/.test(bu), 'busca unificada oferece "usar como item avulso"')

if (falhas > 0) { console.error(`\n[check-orcamento-item-avulso] ${falhas} verificação(ões) falharam`); process.exit(1) }
console.log('\n[check-orcamento-item-avulso] OK')
