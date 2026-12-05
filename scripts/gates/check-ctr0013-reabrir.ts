// Gate (Jordana · Pdois) — reabrir o CTR-2026-0013 para a aba "Solicitações & Fee".
// Ajuste de dados de UM contrato em produção (não é núcleo, mas mexe em contrato financeiro).
// Função one-shot SECURITY DEFINER, idempotente, travada no id/empresa. Estático, sem rede/banco.
import { readFileSync, readdirSync } from 'node:fs'
import { analisarMigration } from './_migration-segura-lib'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

const dir = 'supabase/migrations'
const arq = readdirSync(dir).filter((f) => f.endsWith('_ctr0013_reabrir_solicitacao.sql')).sort().pop()
if (!arq) { console.error('✗ migration *_ctr0013_reabrir_solicitacao.sql não encontrada'); process.exit(1) }
const sql = readFileSync(`${dir}/${arq}`, 'utf8')
// código sem comentários de linha (`-- ...`): os "NÃO toca" conferem o CÓDIGO, não o cabeçalho que cita os nomes.
const code = sql.replace(/--[^\n]*/g, '')

const ID = '7debe730-e31f-416b-977a-390c25366d13'       // CTR-2026-0013
const EMP = '36b69d77-b4ea-414b-8519-2ff6621c8de7'      // Pdois

// (1) função one-shot
ok(sql.includes('CREATE OR REPLACE FUNCTION public.fn__ctr0013_reabrir_solicitacao'), 'função fn__ctr0013_reabrir_solicitacao')
ok(/SECURITY DEFINER/.test(sql), 'SECURITY DEFINER')
ok(sql.includes(ID), 'id do contrato hardcoded (CTR-2026-0013)')
ok(sql.includes(EMP), 'empresa Pdois hardcoded')

// (2) grants: REVOKE anon + só service_role (one-shot sem parâmetro, roda no deploy sem auth.uid())
ok(/REVOKE ALL ON FUNCTION public\.fn__ctr0013_reabrir_solicitacao\(\) FROM anon/.test(sql), 'REVOKE anon (linha própria)')
ok(/REVOKE ALL ON FUNCTION public\.fn__ctr0013_reabrir_solicitacao\(\) FROM PUBLIC/.test(sql), 'REVOKE PUBLIC')
ok(/GRANT EXECUTE ON FUNCTION public\.fn__ctr0013_reabrir_solicitacao\(\) TO service_role/.test(sql), 'GRANT só service_role')
ok(/ci-sem-guarda: fn__ctr0013_reabrir_solicitacao/.test(sql), 'escape ci-sem-guarda justificado (one-shot sem parâmetro)')

// (3) comportamento: ativo -> solicitado, idempotente
ok(/status\s*<>\s*'ativo'/.test(sql), 'idempotente: só age se estiver ativo (no-op nos demais)')
ok(/UPDATE erp_contratos SET status = 'solicitado'[\s\S]{0,160}status = 'ativo'/.test(sql), "UPDATE status -> 'solicitado' só quando 'ativo'")
ok(/GET DIAGNOSTICS\s+\w+\s*=\s*ROW_COUNT/.test(sql), 'confere ROW_COUNT (corrida)')

// (4) evento + auditoria do estado anterior (desfazer)
ok(/INSERT INTO erp_contratos_eventos[\s\S]{0,260}'reaberto_para_solicitacao'/.test(sql), "evento 'reaberto_para_solicitacao'")
ok(sql.includes('Reaberto a pedido da sócia para elaboração do contrato'), 'justificativa da sócia no evento')
ok(/INSERT INTO audit_log_global[\s\S]{0,400}'reaberto_para_solicitacao'/.test(sql), 'auditoria em audit_log_global')
ok(/valor_anterior/.test(sql) && /'total_titulos_gerados'/.test(sql) && /'total_faturado'/.test(sql),
   'auditoria guarda status + total_titulos_gerados + total_faturado anteriores')

// (5) NÃO recria título/parcela/fee, NÃO usa o caminho que gera parcelas, NÃO toca anexo/P&M
ok(!/fn_contrato_mudar_status/.test(code), 'NÃO chama fn_contrato_mudar_status')
ok(!/fn_contrato_gerar_parcelas/.test(code), 'NÃO chama fn_contrato_gerar_parcelas (não recria título)')
ok(!/INSERT INTO erp_receber/i.test(code) && !/UPDATE erp_receber/i.test(code), 'NÃO cria/restaura erp_receber')
ok(!/erp_contrato_parcelas/.test(code), 'NÃO toca erp_contrato_parcelas')
ok(!/agency_contratos/.test(code), 'NÃO toca o fee P&M (agency_contratos)')
ok(!/erp_contratos_arquivos/.test(code), 'NÃO apaga o anexo (erp_contratos_arquivos)')

// (6) migration aditiva (escrita fica no corpo da função SECURITY DEFINER) + roda uma vez
ok(analisarMigration(sql).length === 0, `migration aditiva RD-97 (${JSON.stringify(analisarMigration(sql))})`)
ok(/SELECT public\.fn__ctr0013_reabrir_solicitacao\(\)\s*;/.test(sql), 'executa a reabertura uma vez no deploy')

if (falhas) { console.error(`\ncheck-ctr0013-reabrir: ${falhas} falha(s)`); process.exit(1) }
console.log('check-ctr0013-reabrir OK')
