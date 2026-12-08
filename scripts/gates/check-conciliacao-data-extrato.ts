// Gate (sócia Jordana · Pdois): a conciliação passa a alinhar a DATA da baixa à data do extrato
// (data_transacao) — corrige o caixa do dia — e corrige as baixas antigas. Núcleo financeiro.
// Estático, sem rede.
//
// Invariantes:
//  - coluna aditiva data_antes_conciliacao nas duas tabelas de baixa;
//  - fn_pagar/receber_conciliacao_sync: nos 3 pontos de vínculo grava data = d.data (guardando a
//    original) e o desfazer (passo a, baixa manual) restaura a data original;
//  - fn__correcao_conc_data_extrato_v1(): corrige baixas antigas, pula as que cruzam o corte,
//    recalcula data_pagamento e dispara o DRE; roda uma vez (SELECT) e é idempotente;
//  - a migration é ADITIVA pelo RD-97 (UPDATE em domínio só dentro de corpo de função).
import { readFileSync, readdirSync } from 'node:fs'
import { analisarMigration } from './_migration-segura-lib'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }
const conta = (s: string, re: RegExp) => (s.match(re) ?? []).length

const dir = 'supabase/migrations'
const arq = readdirSync(dir).filter((f) => f.endsWith('_conciliacao_data_extrato.sql')).sort().pop()
if (!arq) { console.error('✗ migration *_conciliacao_data_extrato.sql não encontrada'); process.exit(1) }
const sql = readFileSync(`${dir}/${arq}`, 'utf8')

// coluna aditiva
ok(/ALTER TABLE public\.erp_pagar_baixa\s+ADD COLUMN IF NOT EXISTS data_antes_conciliacao date/.test(sql), 'coluna data_antes_conciliacao em erp_pagar_baixa')
ok(/ALTER TABLE public\.erp_receber_baixa\s+ADD COLUMN IF NOT EXISTS data_antes_conciliacao date/.test(sql), 'coluna data_antes_conciliacao em erp_receber_baixa')

// funções de sync redefinidas
ok(sql.includes('CREATE OR REPLACE FUNCTION public.fn_pagar_conciliacao_sync'), 'redefine fn_pagar_conciliacao_sync')
ok(sql.includes('CREATE OR REPLACE FUNCTION public.fn_receber_conciliacao_sync'), 'redefine fn_receber_conciliacao_sync')

// os 3 pontos de vínculo gravam a data do extrato (d.data) guardando a original.
// 2 funções × 3 pontos = 6 ocorrências de "data = d.data" e de guardar a original.
ok(conta(sql, /data = d\.data/g) >= 6, 'grava data = d.data nos 3 pontos (pagar+receber)')
ok(conta(sql, /data_antes_conciliacao = COALESCE\(data_antes_conciliacao, data\)/g) >= 6, 'guarda a data original ao alinhar')

// desfazer (passo a, baixa manual): restaura a data original e limpa a marca
ok(conta(sql, /data = COALESCE\(data_antes_conciliacao, data\)/g) >= 2, 'desfazer restaura a data original (pagar+receber)')
ok(conta(sql, /data_antes_conciliacao = NULL/g) >= 2, 'desfazer limpa data_antes_conciliacao')

// correção dos dados antigos
ok(sql.includes('CREATE OR REPLACE FUNCTION public.fn__correcao_conc_data_extrato_v1'), 'função de correção em massa')
ok(/NOT EXISTS \(SELECT 1 FROM public\.erp_empresa_corte_historico[\s\S]*?data_corte[\s\S]*?<=[\s\S]*?\)\)/.test(sql), 'pula baixas que cruzam o corte da empresa')
ok(conta(sql, /UPDATE public\.erp_pagar t\s+SET data_pagamento/g) >= 1 && conta(sql, /UPDATE public\.erp_receber t\s+SET data_pagamento/g) >= 1, 'recalcula data_pagamento dos títulos afetados')
ok(sql.includes('fn_psgc_recalcular_dre_mes'), 'dispara o recálculo do DRE caixa dos meses afetados')
ok(/SELECT public\.fn__correcao_conc_data_extrato_v1\(\)/.test(sql), 'roda a correção uma vez na migration')
ok(/REVOKE ALL ON FUNCTION public\.fn__correcao_conc_data_extrato_v1\(\) FROM anon/.test(sql), 'REVOKE anon da função de correção')

// RD-97: migration aditiva (UPDATE de domínio só em corpo de função, isento)
ok(analisarMigration(sql).length === 0, `migration aditiva pelo RD-97 (${JSON.stringify(analisarMigration(sql))})`)

if (falhas) { console.error(`\ncheck-conciliacao-data-extrato: ${falhas} falha(s)`); process.exit(1) }
console.log('check-conciliacao-data-extrato OK')
