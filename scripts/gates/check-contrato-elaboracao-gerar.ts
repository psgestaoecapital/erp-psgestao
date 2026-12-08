// Gate (Jordana · Pdois): gerar/imprimir o contrato para contratos ATIVOS e (opção por empresa) impedir a
// ativação direta que pula a elaboração. Núcleo compartilhado (fn_contrato_mudar_status). Estático, sem rede.
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { analisarMigration } from './_migration-segura-lib'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

const dir = 'supabase/migrations'
const arq = readdirSync(dir).filter((f) => f.endsWith('_contrato_elaboracao_gerar_texto.sql')).sort().pop()
if (!arq) { console.error('✗ migration *_contrato_elaboracao_gerar_texto.sql não encontrada'); process.exit(1) }
const sql = readFileSync(`${dir}/${arq}`, 'utf8')

// (1) opção por empresa (nasce desligada)
ok(/ADD COLUMN IF NOT EXISTS exigir_elaboracao_antes_ativar boolean NOT NULL DEFAULT false/.test(sql), 'coluna exigir_elaboracao_antes_ativar (default false)')

// (2) trava em fn_contrato_mudar_status
ok(sql.includes('CREATE OR REPLACE FUNCTION public.fn_contrato_mudar_status'), 'redefine fn_contrato_mudar_status')
ok(/exigir_elaboracao_antes_ativar FROM erp_contratos_config/.test(sql), 'lê a opção da config')
ok(sql.includes("'elaboracao_obrigatoria'"), 'erro elaboracao_obrigatoria')
ok(sql.includes("'ativado_direto_assinado'") && /tipo = 'contrato_assinado'/.test(sql), 'exceção assinado fora do sistema + evento')
ok(/v_c\.status IN \('em_elaboracao','em_revisao','aguardando_aprovacao'\)/.test(sql), 'só ativa vindo da elaboração')
// não recria o gatilho de segregação (núcleo intocado)
ok(!/CREATE OR REPLACE FUNCTION public\.fn_contrato_segregacao_status/.test(sql), 'NÃO recria fn_contrato_segregacao_status')

// (3) gerar texto p/ ativo
ok(sql.includes('CREATE OR REPLACE FUNCTION public.fn_contrato_gerar_texto'), 'função fn_contrato_gerar_texto')
ok(sql.includes("'contrato_gerado'") && /texto_anterior/.test(sql), 'evento contrato_gerado + preserva texto anterior')
ok(/public\.fn_contrato_modelo_gerar\(p_company_id, p_modelo_id, p_contrato_id, true\)/.test(sql), 'reusa fn_contrato_modelo_gerar (grava)')
ok(/PERFORM public\.fn__guarda_empresa\(p_company_id\)/.test(sql), 'fn__guarda_empresa em gerar_texto')

// REVOKE anon nas duas
ok(/REVOKE ALL ON FUNCTION public\.fn_contrato_mudar_status\([^)]*\) FROM anon/.test(sql), 'REVOKE anon · mudar_status')
ok(/REVOKE ALL ON FUNCTION public\.fn_contrato_gerar_texto\([^)]*\) FROM anon/.test(sql), 'REVOKE anon · gerar_texto')

// aditiva + ajuda
ok(analisarMigration(sql).length === 0, `migration aditiva RD-97 (${JSON.stringify(analisarMigration(sql))})`)
ok(sql.includes("'ge.contrato.gerar_texto'") && sql.includes("'ge.contrato.exigir_elaboracao'"), 'ajuda RD-95')

// front
const pg = readFileSync('src/app/dashboard/contratos/page.tsx', 'utf8')
ok(/fn_contrato_gerar_texto/.test(pg), 'página salva via fn_contrato_gerar_texto')
ok(/\/imprimir`?,"_blank"\)|\/imprimir/.test(pg) && /Imprimir/.test(pg), 'página tem Imprimir / PDF')
ok(/elaboracao_obrigatoria/.test(pg), 'página mostra a mensagem elaboracao_obrigatoria')
const fee = readFileSync('src/components/ge/ContratosFeePanel.tsx', 'utf8')
ok(/exigir_elaboracao_antes_ativar/.test(fee) && /Exigir elaboração antes de ativar/.test(fee), 'toggle da opção no painel')
const modal = readFileSync('src/components/ge/ContratoFeeModal.tsx', 'utf8')
ok(/elaboracao_obrigatoria/.test(modal), 'modal de ativação traduz elaboracao_obrigatoria')

if (falhas) { console.error(`\ncheck-contrato-elaboracao-gerar: ${falhas} falha(s)`); process.exit(1) }
console.log('check-contrato-elaboracao-gerar OK')
