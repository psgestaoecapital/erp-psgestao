// Gate (Jordana · Oficina/Pátio) — botão "Imprimir OS" + indicar mecânico/auxiliar no card do Pátio, e conserto
// da fn_os_mecanico_adicionar (papel válido). Estático, sem rede/banco.
import { readFileSync, readdirSync } from 'node:fs'
import { analisarMigration } from './_migration-segura-lib'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// (1) migration — conserto da fn_os_mecanico_adicionar com papel
const dir = 'supabase/migrations'
const arq = readdirSync(dir).filter((f) => f.endsWith('_os_mecanico_adicionar_papel.sql')).sort().pop()
if (!arq) { console.error('✗ migration *_os_mecanico_adicionar_papel.sql não encontrada'); process.exit(1) }
const sql = readFileSync(`${dir}/${arq}`, 'utf8')
const code = sql.replace(/--[^\n]*/g, '')

ok(/DROP FUNCTION IF EXISTS public\.fn_os_mecanico_adicionar\(uuid,\s*text\)\s*;/.test(code), 'DROP da versão antiga de 2 args (IF EXISTS)')
ok(/CREATE OR REPLACE FUNCTION public\.fn_os_mecanico_adicionar\(p_os_id uuid,\s*p_nome text,\s*p_papel text DEFAULT 'responsavel'\)/.test(code),
   "CREATE com p_papel text DEFAULT 'responsavel' (compatível com 2 args)")
ok(/SECURITY DEFINER/.test(code), 'SECURITY DEFINER')
ok(/NOT IN \('responsavel',\s*'auxiliar'\)/.test(code) && /Papel inválido/.test(sql), 'valida papel (responsavel|auxiliar) com mensagem')
ok(/fn_texto_busca_norm/.test(code) && /ja_indicado/.test(code), 'mantém dedup por nome normalizado (não duplica)')
ok(/get_user_company_ids\(\)/.test(code) && /is_admin\(\)/.test(code), 'guarda de empresa (get_user_company_ids/is_admin)')
ok(/REVOKE ALL ON FUNCTION public\.fn_os_mecanico_adicionar\(uuid, text, text\) FROM anon/.test(code), 'REVOKE anon (assinatura de 3 args)')
ok(/GRANT EXECUTE ON FUNCTION public\.fn_os_mecanico_adicionar\(uuid, text, text\) TO authenticated/.test(code), 'GRANT authenticated')
ok(/INSERT INTO erp_os_mecanico[^;]*papel[^;]*VALUES[^;]*v_papel[^;]*;/.test(code),
   "INSERT grava o v_papel validado (não mais o literal 'mecanico' que violava a constraint)")
ok(analisarMigration(sql).length === 0, `migration aditiva (DROP+CREATE do mesmo nome = redefinível) (${JSON.stringify(analisarMigration(sql))})`)

// (2) Pátio — card de gestão (cardAberto) ganha o botão Imprimir OS (mecânico já existia nele)
const patio = readFileSync('src/app/dashboard/oficina/patio/page.tsx', 'utf8')
ok(/data-testid="patio-imprimir-os"/.test(patio) && /otc\/imprimir\/\$\{cardAberto\.id\}/.test(patio),
   'cardAberto: botão Imprimir OS reaproveitando a rota da ficha (otc/imprimir)')

// (3) Visão de Execução (tablet/operador) — botão Imprimir OS + designação mecânico/auxiliar
const exec = readFileSync('src/components/oficina/VisaoExecucaoModal.tsx', 'utf8')
ok(/data-testid="exec-imprimir-os"/.test(exec) && /otc\/imprimir\/\$\{osId\}/.test(exec),
   'VisaoExecucaoModal: botão Imprimir OS (mesma rota da ficha)')
ok(/fn_os_designar_responsavel/.test(exec) && /fn_os_add_auxiliar/.test(exec), 'designa responsável e auxiliar (RPCs do pátio)')
ok(/fn_os_remover_mecanico/.test(exec), 'remove mecânico (RD-98)')
ok(/fn_oficina_mecanicos_cadastrados/.test(exec), 'lista de nomes cadastrados')
ok(/data-testid="exec-mec-responsavel"/.test(exec) && /data-testid="exec-mec-auxiliar"/.test(exec), 'botões Responsável e + Auxiliar')
ok(/chave="oficina\.patio\.designar_mecanico"/.test(exec), 'ajuda RD-95 "?" no campo de mecânico')

// (4) ficha (OSMecanicosCard) passa o papel ao chamar a função consertada
const card = readFileSync('src/components/comum/OSMecanicosCard.tsx', 'utf8')
ok(/p_papel:\s*papel/.test(card) && /fn_os_mecanico_adicionar/.test(card), 'ficha passa p_papel (1º responsável, demais auxiliar)')

if (falhas) { console.error(`\ncheck-oficina-patio-imprimir-mecanico: ${falhas} falha(s)`); process.exit(1) }
console.log('check-oficina-patio-imprimir-mecanico OK')
