// Gate (Jordana · Code: jordana-manual) — "Desconto por ITEM na OS" (NÚCLEO compartilhado: oficina).
// Checagem ESTÁTICA (sem rede/banco): garante que a migration e a tela não regridam no que a spec exige.
// Não substitui a prova RD-52 local nem a aceitação. Spec (pedido Jordana): desconto em item específico (peça/serviço),
// líquido do item = preco*qty − desconto; alçada SOMADA (itens + OS) vs teto; NF-e carrega desconto por peça; OS faturada trava.
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (cond) console.log(`  ✓ ${msg}`); else { console.error(`  ✗ ${msg}`); falhas++ } }

// ── 1) Migration: colunas + funções ──
const migs = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql'))
const migFile = migs.find((f) => /_os_desconto_por_item\.sql$/.test(f))
ok(!!migFile, 'migration *_os_desconto_por_item.sql existe')
if (migFile) {
  const sql = readFileSync(`supabase/migrations/${migFile}`, 'utf8')
  // versão na faixa de segundos :20 (jordana) — campo de segundos do timestamp do NOME do arquivo
  ok(/^\d{12}20_/.test(migFile), 'versão na faixa de segundos 20 (jordana)')

  // 1a) colunas de desconto no item (aditivas, idempotentes) + CHECK >=0 e <= preco*qty
  ok(/ALTER TABLE[^;]*erp_os_diagnostico_item[\s\S]*?ADD COLUMN IF NOT EXISTS\s+desconto_valor\s+numeric/i.test(sql), 'coluna desconto_valor (aditiva/idempotente)')
  for (const c of ['desconto_percentual', 'desconto_concedido_por', 'desconto_concedido_em', 'desconto_aprovado_por', 'desconto_motivo']) {
    ok(new RegExp(`ADD COLUMN IF NOT EXISTS\\s+${c}\\b`, 'i').test(sql), `coluna ${c} (aditiva/idempotente)`)
  }
  ok(/desconto_valor\s+numeric\(12,2\)\s+NOT NULL\s+DEFAULT\s+0/i.test(sql), 'desconto_valor NOT NULL DEFAULT 0 (OS antigas = 0, sem backfill)')
  ok(/CHECK\s*\(\s*desconto_valor\s*>=\s*0/i.test(sql) && /desconto_valor\s*<=\s*COALESCE\(\s*preco/i.test(sql), 'CHECK desconto_valor entre 0 e preco*quantidade')

  // 1b) fn_os_item_aplicar_desconto NOVA + guarda + REVOKE/GRANT
  ok(/CREATE OR REPLACE FUNCTION\s+public\.fn_os_item_aplicar_desconto\s*\(\s*p_item_id\s+uuid\s*,\s*p_desconto_valor\s+numeric/i.test(sql), 'cria fn_os_item_aplicar_desconto(p_item_id, p_desconto_valor, ...)')
  ok(/fn_os_item_aplicar_desconto[\s\S]*?SECURITY DEFINER/i.test(sql), 'fn_os_item_aplicar_desconto é SECURITY DEFINER')
  ok(/fn_os_item_aplicar_desconto[\s\S]*?SET search_path TO 'public'/i.test(sql), 'search_path fixo')
  ok(/REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.fn_os_item_aplicar_desconto\([^)]*\)\s+FROM\s+PUBLIC\s*;/i.test(sql), 'REVOKE ALL ... FROM PUBLIC')
  ok(/REVOKE[\s\S]*ON\s+FUNCTION\s+public\.fn_os_item_aplicar_desconto\([^)]*\)\s+FROM\s+anon\s*;/i.test(sql), 'REVOKE ... FROM anon em linha própria')
  ok(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fn_os_item_aplicar_desconto\([^)]*\)\s+TO\s+authenticated\s*;/i.test(sql), 'GRANT EXECUTE ... TO authenticated')

  // 1c) regras da função: faturada bloqueia; não passa do valor do item; alçada SOMA (itens + OS) vs teto; valor 0 remove
  ok(/precisa_aprovacao/.test(sql), 'retorna precisa_aprovacao quando acima do teto')
  ok(/desconto_os_teto_pct/.test(sql), 'usa o teto desconto_os_teto_pct da empresa')
  ok(/titulos_gerados|lancamento_id|faturad/i.test(sql), 'bloqueia item de OS já faturada')
  // a soma é descontos de itens + desconto da OS
  ok(/SUM\([^)]*desconto_valor[^)]*\)[\s\S]{0,400}desconto_valor/i.test(sql) || /desconto.*itens/i.test(sql), 'alçada soma descontos de itens + OS')

  // 1d) recálculo do total: líquido dos itens + trigger recalcula quando SÓ o desconto do item muda
  ok(/CREATE OR REPLACE FUNCTION\s+public\.fn_os_recalcular_total_interno/i.test(sql), 'ajusta fn_os_recalcular_total_interno')
  ok(/CREATE OR REPLACE FUNCTION\s+public\.fn_os_item_recalcular_total/i.test(sql), 'ajusta fn_os_item_recalcular_total (trigger)')
  ok(/NEW\.desconto_valor\s+IS NOT DISTINCT FROM\s+OLD\.desconto_valor/i.test(sql), 'trigger recalcula quando só o desconto do item muda (desconto_valor na condição NOT DISTINCT)')

  // 1e) fn_os_aplicar_desconto: bruto considera itens já com desconto, teto somado
  ok(/CREATE OR REPLACE FUNCTION\s+public\.fn_os_aplicar_desconto/i.test(sql), 'ajusta fn_os_aplicar_desconto (teto somado itens + OS)')

  // 1f) NF-e: desconto por peça = desconto do próprio item + rateio da OS sobre o LÍQUIDO
  ok(/CREATE OR REPLACE FUNCTION\s+public\.fn_os_nfe_preparar/i.test(sql), 'ajusta fn_os_nfe_preparar')
  ok(/desconto_item/.test(sql) && /desconto_rateado/.test(sql), 'NF-e por peça carrega desconto_item + desconto_rateado')
  ok(/subtotal_liq|LÍQUID|liquid/i.test(sql), 'rateio da OS sobre o valor LÍQUIDO (base líquida)')
  ok(/LEAST\(/.test(sql), 'mantém LEAST(desconto, subtotal) por item')

  // 1g) NFS-e: valor dos serviços líquido do desconto do item (OS-level fora, como hoje)
  ok(/CREATE OR REPLACE FUNCTION\s+public\.fn_os_nfse_preparar/i.test(sql), 'ajusta fn_os_nfse_preparar (serviços líquidos do desconto do item)')

  // 1h) Impressão/comparativo: por item valor cheio/desconto/líquido
  ok(/CREATE OR REPLACE FUNCTION\s+public\.fn_os_imprimir_dados/i.test(sql), 'ajusta fn_os_imprimir_dados (cheio/desconto/líquido por item)')
  ok(/CREATE OR REPLACE FUNCTION\s+public\.fn_oficina_diagnostico_obter/i.test(sql), 'fn_oficina_diagnostico_obter devolve desconto/valor_liquido por item')

  // 1i) ajuda "?" (RD-95) — chaves novas idempotentes
  ok(/erp_ajuda_campo/.test(sql) && /'os\.item_desconto'/.test(sql) && /'os\.item_desconto_motivo'/.test(sql), 'semeia ajuda os.item_desconto e os.item_desconto_motivo')
  ok(/ON CONFLICT \(chave\) DO/.test(sql), 'ajuda idempotente (ON CONFLICT chave)')
}

// ── 2) Tela da OS: ação por linha, editor R$/%, cheio-riscado/desconto/líquido, bloqueio pós-faturamento ──
const card = readFileSync('src/components/comum/OrdemServicoCard.tsx', 'utf8')
ok(/\.rpc\(\s*'fn_os_item_aplicar_desconto'/.test(card), 'tela chama fn_os_item_aplicar_desconto')
ok(/os-item-desconto-abrir-/.test(card), 'botão "desconto" por linha')
ok(/os-item-desconto-editor-/.test(card) && /os-item-desconto-input-/.test(card), 'editor por linha com entrada R$/%')
ok(/os-item-desconto-motivo-/.test(card), 'campo de motivo (opcional) por linha')
ok(/os-item-desconto-remover-/.test(card), 'remover desconto do item (RD-98)')
ok(/os-item-desconto-aprovar-/.test(card), 'aplicar com aprovação quando acima do teto (alçada)')
ok(/descItemModo === 'pct'/.test(card), 'R$ e % sincronizados (modo pct sobre o valor cheio)')
ok(/os-item-liquido-/.test(card) && /<s /.test(card), 'mostra valor cheio riscado + líquido')
ok(/faturada\s*\?\s*'🔒'|disabled=\{faturada\}/.test(card), 'bloqueia (desabilitado + explicação) se faturada')
ok(/chave="os\.item_desconto"/.test(card) && /chave="os\.item_desconto_motivo"/.test(card), 'RD-95: "?" nos campos novos')
ok(/it\.valor_liquido\s*\?\?\s*it\.subtotal/.test(card), 'Total da OS soma o LÍQUIDO dos itens')

// ── 3) NF-e: a tela soma o desconto por peça (desconto_rateado) e mostra na prévia ──
const nfe = readFileSync('src/components/comum/EmitirNFeOSButton.tsx', 'utf8')
ok(/desconto_rateado/.test(nfe), 'NF-e usa desconto_rateado por peça (item + OS)')
ok(/totalNFLiquido/.test(nfe), 'NF-e mostra total líquido (soma fecha com o emitível)')

if (falhas) { console.error(`\ncheck-os-desconto-item: ${falhas} falha(s)`); process.exit(1) }
console.log('\ncheck-os-desconto-item: ok')
