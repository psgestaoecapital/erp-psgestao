// Gate (Jordana · núcleo) — cliente digitado na OS nasce no Cadastro geral (erp_clientes) e fica ligado à OS.
// Núcleo compartilhado: wrapper fn_os_cliente_inline + correção one-shot dos dados antigos. Estático, sem rede.
import { readFileSync, readdirSync } from 'node:fs'
import { analisarMigration } from './_migration-segura-lib'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

const dir = 'supabase/migrations'
const arq = readdirSync(dir).filter((f) => f.endsWith('_os_cliente_cadastro.sql')).sort().pop()
if (!arq) { console.error('✗ migration *_os_cliente_cadastro.sql não encontrada'); process.exit(1) }
const sql = readFileSync(`${dir}/${arq}`, 'utf8')

// (1) wrapper de runtime
ok(sql.includes('CREATE OR REPLACE FUNCTION public.fn_os_cliente_inline'), 'função fn_os_cliente_inline')
ok(/PERFORM public\.fn__guarda_empresa\(p_company_id\)/.test(sql), 'fn_os_cliente_inline confere a empresa (fn__guarda_empresa)')
ok(/REVOKE ALL ON FUNCTION public\.fn_os_cliente_inline\([^)]*\) FROM anon/.test(sql), 'REVOKE anon · fn_os_cliente_inline')
ok(/public\.fn_cliente_criar_inline\(/.test(sql), 'reaproveita fn_cliente_criar_inline (dedup por documento)')
ok(/public\.fn_os_vincular_cliente\(/.test(sql), 'liga pela fn_os_vincular_cliente')
ok(sql.includes("'nome_existe'") && /candidatos/.test(sql), 'sem documento + homônimo → nome_existe + candidatos (tela decide)')
ok(sql.includes("'ja_faturada'"), 'recusa OS faturada')
ok(/origem\s*=\s*'os'/.test(sql), "carimba erp_clientes.origem = 'os'")

// (2) correção one-shot dos dados antigos
ok(sql.includes('CREATE OR REPLACE FUNCTION public.fn__corrigir_os_cliente_cadastro'), 'função de correção one-shot')
ok(/REVOKE ALL ON FUNCTION public\.fn__corrigir_os_cliente_cadastro\(\) FROM anon/.test(sql), 'REVOKE anon · correção')
ok(/cliente_id IS NULL/.test(sql), 'correção só OS sem cliente_id')
ok(/COALESCE\(titulos_gerados,false\)\s*=\s*false/.test(sql) && /lancamento_id IS NULL/.test(sql), 'correção só OS NÃO faturadas')
ok(/COALESCE\(excluida,false\)\s*=\s*false/.test(sql), 'correção não toca OS excluídas')
ok(/NULLIF\(regexp_replace\(COALESCE\(cliente_cnpj,''\), '\\D', '', 'g'\), ''\) IS NOT NULL/.test(sql), 'correção só OS COM documento')
ok(/INSERT INTO audit_log_global/.test(sql) && /valor_anterior/.test(sql), 'guarda valor anterior em audit_log_global (desfazer)')
ok(/UPDATE erp_os SET cliente_id[\s\S]{0,120}WHERE id = r\.id AND cliente_id IS NULL/.test(sql), 'UPDATE idempotente (WHERE cliente_id IS NULL)')
ok(/SELECT public\.fn__corrigir_os_cliente_cadastro\(\)\s*;/.test(sql), 'roda a correção uma vez no deploy')

// (3) migration aditiva + ajuda RD-95
ok(analisarMigration(sql).length === 0, `migration aditiva RD-97 (${JSON.stringify(analisarMigration(sql))})`)
ok(sql.includes("'os.cliente.cadastrar'"), 'ajuda RD-95 (os.cliente.cadastrar)')

// (4) front · ficha da OS
const card = readFileSync('src/components/comum/OrdemServicoCard.tsx', 'utf8')
ok(/fn_os_cliente_inline/.test(card), 'ficha chama fn_os_cliente_inline')
ok(/Cadastrar este cliente/.test(card), 'ficha tem botão "Cadastrar este cliente"')
ok(/dupCandidatos/.test(card) && /Cadastrar como NOVO cliente/.test(card), 'ficha trata duplicidade (usar existente × novo)')
ok(/ligarClienteExistente/.test(card) && /fn_os_vincular_cliente/.test(card), 'ficha liga ao existente pela fn_os_vincular_cliente')
ok(/Trocar \/ re-vincular cliente/.test(card), 'mantém "Trocar / re-vincular cliente"')
ok(/chave="os\.cliente\.cadastrar"/.test(card), 'ajuda RD-95 "?" no botão de cadastrar')

// (5) front · caminho de CRIAÇÃO (recepção)
const recep = readFileSync('src/app/dashboard/oficina/recepcao/page.tsx', 'utf8')
ok(/fn_os_cliente_inline/.test(recep), 'recepção também cadastra+liga o cliente digitado na criação')

if (falhas) { console.error(`\ncheck-os-cliente-cadastro: ${falhas} falha(s)`); process.exit(1) }
console.log('check-os-cliente-cadastro OK')
