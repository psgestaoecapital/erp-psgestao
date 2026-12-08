// Gate (Jordana · Code: jordana-manual) — "Estornar pagamento escolhendo qual (inclusive em título parcial)" em
// Despesas a pagar (NÚCLEO financeiro). Checagem ESTÁTICA (sem rede/banco): garante que a função de banco e a tela
// não regridam no que a spec exige. Não substitui a prova RD-52 local nem a aceitação.
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (cond) console.log(`  ✓ ${msg}`); else { console.error(`  ✗ ${msg}`); falhas++ } }

// ── 1) Migration da função fn_pagar_estornar_baixa ──
const migs = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql'))
const migFn = migs.find((f) => /_pagar_estornar_baixa\.sql$/.test(f))
ok(!!migFn, 'migration *_pagar_estornar_baixa.sql existe')
if (migFn) {
  const sql = readFileSync(`supabase/migrations/${migFn}`, 'utf8')
  ok(/faixa de segundos|segundos.*20|^20\d{10}20_/m.test(migFn) || /20$/.test(migFn.slice(0, 14)), 'versão na faixa de segundos 20 (jordana)')
  ok(/CREATE OR REPLACE FUNCTION\s+public\.fn_pagar_estornar_baixa\s*\(\s*p_baixa_id\s+uuid\s*,\s*p_motivo\s+text/i.test(sql), 'cria fn_pagar_estornar_baixa(p_baixa_id uuid, p_motivo text)')
  ok(/SECURITY DEFINER/i.test(sql), 'função é SECURITY DEFINER')
  ok(/PERFORM\s+public\.fn__guarda_empresa\s*\(/i.test(sql), 'confere acesso à empresa (fn__guarda_empresa)')
  ok(/REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.fn_pagar_estornar_baixa\([^)]*\)\s+FROM\s+anon\s*;/i.test(sql), 'REVOKE ... FROM anon em linha própria')
  ok(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fn_pagar_estornar_baixa\([^)]*\)\s+TO\s+authenticated\s*;/i.test(sql), 'GRANT EXECUTE ... TO authenticated')
  ok(/ADD COLUMN IF NOT EXISTS\s+estorno_motivo\s+text/i.test(sql), 'coluna estorno_motivo (aditiva, idempotente)')
  ok(/motivo_obrigatorio/.test(sql), 'recusa sem motivo (motivo_obrigatorio)')
  ok(/bloqueado_conciliado/.test(sql) && /movimento_banco_id\s+IS NOT NULL/i.test(sql), 'recusa baixa conciliada (movimento_banco_id)')
  ok(/ja_estornado/.test(sql), 'idempotente: baixa já estornada não dá erro')
  ok(/erp_lancamento_log/.test(sql) && /audit_log_global/.test(sql) && /ESTORNOU_PAGAMENTO/.test(sql), 'trilha em erp_lancamento_log + audit_log_global (ESTORNOU_PAGAMENTO)')
  ok(/ON CONFLICT \(chave\) DO NOTHING/.test(sql) &&
     /financeiro\.historico_pagamentos\.estornar\b/.test(sql) &&
     /financeiro\.historico_pagamentos\.estornar_todos/.test(sql) &&
     /financeiro\.historico_pagamentos\.estorno_motivo/.test(sql), 'semeia as 3 chaves de ajuda "?" (idempotente)')
  // NÃO altera fn_pagar_cancelar_pagamento (mantém o "Estornar todos" como está)
  ok(!/CREATE OR REPLACE FUNCTION\s+public\.fn_pagar_cancelar_pagamento/i.test(sql), 'não redefine fn_pagar_cancelar_pagamento')
}

// ── 2) Tela: Histórico de pagamentos ──
const painel = readFileSync('src/components/financeiro/HistoricoPagamentosPanel.tsx', 'utf8')
ok(/\.rpc\(\s*'fn_pagar_estornar_baixa'/.test(painel), 'painel chama fn_pagar_estornar_baixa')
ok(/\.rpc\(\s*'fn_pagar_cancelar_pagamento'/.test(painel), 'painel chama fn_pagar_cancelar_pagamento (Estornar todos)')
ok(/historico-estornar-todos/.test(painel), 'botão "Estornar todos" presente')
ok(/historico-estornar-linha\b/.test(painel) && /historico-estornar-linha-conciliada/.test(painel), 'Estornar por linha + variante desabilitada (conciliada)')
ok(/disabled/.test(painel) && /Desvincule na conciliação/.test(painel), 'linha conciliada: botão desabilitado com dica')
ok(/historico-estorno-motivo/.test(painel) && /!motivo\.trim\(\)/.test(painel), 'confirmação com MOTIVO obrigatório')
ok(/historico-pagamentos-estornada/.test(painel) && /line-through/.test(painel) && /Estornado/.test(painel), 'estornos aparecem como linha riscada "Estornado"')
ok(/setReloadKey/.test(painel), 'atualiza o painel (totais/situação) sem recarregar a página')
// Receber NÃO ganha estorno nesta entrega (só reportado): a ação é guardada por tipo === 'pagar'
ok(/podeEstornar\s*=\s*tipo === 'pagar'/.test(painel), "ação de estorno só em Despesas a pagar (tipo === 'pagar')")

// ── 3) Conciliação: aviso item 6 (sem mudar comportamento) ──
const inbox = readFileSync('src/app/dashboard/financeiro/conciliacao/inbox/page.tsx', 'utf8')
ok(/O pagamento registrado à mão foi mantido\. Para desfazer, estorne pelo Histórico de pagamentos do título\./.test(inbox),
   'desvincular avisa que o pagamento manual foi mantido (aponta o Histórico)')

if (falhas) { console.error(`\ncheck-pagar-estornar-baixa: ${falhas} falha(s)`); process.exit(1) }
console.log('\ncheck-pagar-estornar-baixa: ok')
