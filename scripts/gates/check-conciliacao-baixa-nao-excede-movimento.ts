/**
 * Gate (jordana-manual): a baixa gerada ao AJUSTAR VALORES na conciliação não pode exceder o movimento do extrato.
 *
 * Defeito de campo (RD-38, provado no dado — KGF AUTOCENTER / Auto Mecânica Gean, título SALÁRIO GEAN):
 * fn_conciliacao_ajustar_valores fazia `valor_pago := valor_final + juros + multa − desconto` (o líquido INTEIRO),
 * ignorando o que o título já tinha pago e o valor do movimento. Um título de R$ 8.000 com baixa prévia de
 * R$ 1.442,69, ao conciliar um movimento de R$ 5.000, ficava com valor_pago = 8.000 e o guarda de valor_pago gerava
 * uma baixa de R$ 6.557,31 ligada a um movimento de R$ 5.000 — R$ 1.557,31 a mais que o extrato.
 *
 * Correção (só quando p_movimento_id vier preenchido; SEM movimento o comportamento é INALTERADO, inclusive o
 * fechamento agrupado que chama a função com p_movimento_id = NULL):
 *   valor_pago := LEAST(valor_pago_ANTES + valor_do_movimento, líquido)
 * mais duas travas: (a) o movimento não excede o saldo em aberto; (b) a soma das baixas já ligadas ao movimento + a
 * nova não passa do valor do movimento (cobre o agrupado).
 *
 * Cobre: (A) a migration (cap LEAST + travas + caminho NULL inalterado + REVOKE anon/GRANT); (B) a tela
 * AjustarValoresModal, cujo caminho PARCIAL vira UMA ÚNICA RPC atômica com p_movimento_id (fim do "ERRO na tela").
 */
import { readFileSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✘ ${m}`) } else console.log(`✓ ${m}`) }

// ── (A) migration ─────────────────────────────────────────────────────────────────────────────────
const mig = readFileSync('supabase/migrations/20261213170020_conciliacao_ajustar_valores_baixa_nao_excede_movimento.sql', 'utf8')

ok(/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.fn_conciliacao_ajustar_valores\(p_lancamento_id uuid, p_tipo text, p_valor_juros numeric[^)]*p_movimento_id uuid[^)]*\)/.test(mig),
   'migration: recria fn_conciliacao_ajustar_valores com a MESMA assinatura (7 parâmetros) — sem overload')
ok(/SECURITY DEFINER/.test(mig) && /SET search_path TO 'public', 'pg_temp'/.test(mig),
   'migration: SECURITY DEFINER + search_path fixo')
ok(/get_user_company_ids\(\)/.test(mig) && /is_admin\(\)/.test(mig),
   'migration: mantém a guarda de empresa (get_user_company_ids/is_admin) — check_fn_guards')

// caminho SEM movimento inalterado
ok(/IF\s+p_movimento_id\s+IS\s+NULL\s+THEN[\s\S]{0,400}?v_net\s*:=\s*v_liquido\s*;/.test(mig),
   'migration: SEM p_movimento_id o valor_pago = líquido (comportamento inalterado, cobre o agrupado)')

// cap do valor_pago com movimento
ok(/v_net\s*:=\s*LEAST\(\s*round\(\s*v_pago_antes\s*\+\s*v_mov_abs\s*,\s*2\s*\)\s*,\s*v_liquido\s*\)/.test(mig),
   'migration: COM movimento, valor_pago = LEAST(pago_antes + movimento, líquido)')
ok(/v_delta\s*:=\s*round\(\s*v_net\s*-\s*v_pago_antes\s*,\s*2\s*\)/.test(mig),
   'migration: a baixa gerada (delta) = valor_pago novo − pago antes = valor do movimento')

// movimento lido do banco (não confia no cliente) + guarda de empresa do movimento
ok(/FROM\s+public\.conciliacao_movimento\s+WHERE\s+id\s*=\s*p_movimento_id/.test(mig),
   'migration: lê o valor do movimento do próprio banco (não confia no valor do cliente)')
ok(/'movimento_nao_encontrado'/.test(mig) && /'movimento_de_outra_empresa'/.test(mig),
   'migration: recusa movimento inexistente e de outra empresa')

// TRAVA (a)
ok(/round\(v_mov_abs,\s*2\)\s*>\s*round\(v_liquido\s*-\s*v_pago_antes,\s*2\)\s*\+\s*0\.01[\s\S]{0,260}?RAISE\s+EXCEPTION/.test(mig),
   'migration: TRAVA (a) — movimento > saldo em aberto do título → RAISE EXCEPTION')
// TRAVA (b)
ok(/movimento_banco_id\s*=\s*p_movimento_id\s+AND\s+deleted_at\s+IS\s+NULL/.test(mig),
   'migration: TRAVA (b) soma as baixas ATIVAS já ligadas ao movimento (as duas tabelas)')
ok(/round\(v_baixas_mov\s*\+\s*v_delta,\s*2\)\s*>\s*round\(v_mov_abs,\s*2\)\s*\+\s*0\.01[\s\S]{0,260}?RAISE\s+EXCEPTION/.test(mig),
   'migration: TRAVA (b) — baixas ligadas + nova > valor do movimento → RAISE EXCEPTION (cobre o agrupado)')
ok((mig.match(/erp_receber_baixa/g) || []).length >= 1 && (mig.match(/erp_pagar_baixa/g) || []).length >= 1,
   'migration: TRAVA (b) cobre pagar E receber')

// atomicidade: RAISE em match não conciliado (desfaz o UPDATE do título)
ok(/v_match_status\s*<>\s*'conciliado'\s+THEN[\s\S]{0,180}?RAISE\s+EXCEPTION/.test(mig),
   'migration: conciliação não aplicada → RAISE (tudo ou nada; o UPDATE do título é desfeito)')
ok(/USING ERRCODE = 'P0001'/.test(mig), 'migration: travas usam ERRCODE P0001 (mensagem em português para a tela)')

// REVOKE/GRANT
ok(/REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.fn_conciliacao_ajustar_valores\(uuid,\s*text,\s*numeric,\s*numeric,\s*text,\s*numeric,\s*uuid\)\s+FROM\s+anon/i.test(mig),
   'migration: REVOKE anon ancorado (check_fn_guards)')
ok(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fn_conciliacao_ajustar_valores\(uuid,\s*text,\s*numeric,\s*numeric,\s*text,\s*numeric,\s*uuid\)\s+TO\s+authenticated/i.test(mig),
   'migration: GRANT EXECUTE a authenticated')

// NÃO corrige dado de cliente (só função)
ok(!/\bUPDATE\s+erp_(pagar|receber)_baixa\b/i.test(mig) && !/\bDELETE\s+FROM\b/i.test(mig),
   'migration: não corrige dado de cliente (sem UPDATE/DELETE de baixa existente) — o sócio trata na tela')

// ── (B) tela AjustarValoresModal ────────────────────────────────────────────────────────────────────
const tela = readFileSync('src/components/conciliacao/AjustarValoresModal.tsx', 'utf8')

// caminho PARCIAL: uma única RPC atômica quando há movimento vinculado
const parcial = tela.slice(tela.indexOf("recebeuMenos && modo === 'parcial'"))
ok(/if\s*\(\s*movimentoId\s*\)\s*\{[\s\S]{0,420}?supabase\.rpc\('fn_conciliacao_ajustar_valores'[\s\S]{0,260}?p_movimento_id:\s*movimentoId/.test(parcial),
   'tela: caminho PARCIAL com movimento = UMA chamada atômica a fn_conciliacao_ajustar_valores(p_movimento_id)')
// a RPC de ajuste NÃO é seguida de registrar_pagamento no mesmo caminho (fim das 2 chamadas)
const blocoMovimento = parcial.slice(parcial.indexOf('if ( movimentoId') >= 0 ? parcial.indexOf('if (movimentoId') : 0)
ok(!/p_movimento_id:\s*movimentoId[\s\S]{0,220}?(fn_pagar_registrar_pagamento|fn_receber_registrar_recebimento)/.test(parcial),
   'tela: no caminho com movimento não há 2ª chamada registrar_pagamento (era o "ERRO na tela")')
ok(/onConciliado/.test(parcial),
   'tela: trata o retorno conciliado (recarrega sem rodar aplicar_match de novo)')

if (falhas) { console.error(`\n[check-conciliacao-baixa-nao-excede-movimento] ${falhas} falha(s) — build bloqueado.`); process.exit(1) }
console.log('\n[check-conciliacao-baixa-nao-excede-movimento] OK — baixa do ajuste nunca excede o movimento do extrato.')
