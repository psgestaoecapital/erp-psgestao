// Gate (sócia Jordana · FC Pisos): a tela "ISS por município" ganhou permissão PRÓPRIA dentro do
// subgrupo "notas_fiscais", em vez de herdar a trava de "administracao" (certificado A1). Núcleo
// compartilhado (RBAC / catálogo de módulos). Estático, sem rede.
//
// Invariantes:
//  - módulo novo fiscal_iss_municipios em module_catalog (subgrupo notas_fiscais, is_shared, rota própria);
//  - system_screens da rota alinhado ao módulo novo; vínculo em plan_modules (espelha fiscal_gov_nfse);
//  - guarda de NÍVEL nas RPCs (editar+ p/ incluir/editar; aprovar+ p/ encerrar vigência) via fn_acesso_efetivo;
//  - cadastrar passa a auditar; REVOKE anon; ajuda RD-95 do controle "encerrar";
//  - a tela esconde o formulário p/ quem só consulta (RD-98) e o campo "encerrar" p/ quem não é aprovar+.
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// Resolve pelo SUFIXO (a fila de merge pode renumerar o prefixo de 14 dígitos).
const dir = 'supabase/migrations'
const arq = readdirSync(dir).filter((f) => f.endsWith('_iss_municipios_permissao.sql')).sort().pop()
if (!arq) { console.error('✗ migration *_iss_municipios_permissao.sql não encontrada'); process.exit(1) }
const sql = readFileSync(`${dir}/${arq}`, 'utf8')

// módulo novo
ok(/INSERT INTO public\.module_catalog/.test(sql), 'insere módulo em module_catalog')
ok(sql.includes("'fiscal_iss_municipios'"), 'id do módulo fiscal_iss_municipios')
ok(sql.includes("'notas_fiscais'"), 'subgrupo notas_fiscais (herda a permissão do grupo Notas fiscais)')
ok(sql.includes("'/dashboard/configuracoes/fiscal/iss-municipios'"), 'rota própria do ISS')
ok(/ON CONFLICT \(id\) DO UPDATE/.test(sql), 'idempotente (ON CONFLICT DO UPDATE)')
ok(/rbac_isento/.test(sql) && /false/.test(sql), 'rbac_isento=false (passa pelo RBAC)')
ok(/NÃO concede 'administracao'|administracao/.test(sql), 'documenta que NÃO concede administracao')

// system_screens + plano
ok(/UPDATE public\.system_screens[\s\S]*fiscal_iss_municipios/.test(sql), 'alinha system_screens ao módulo novo')
ok(/INSERT INTO public\.plan_modules/.test(sql) && sql.includes("module_id = 'fiscal_gov_nfse'"), 'vincula ao plano espelhando fiscal_gov_nfse')
ok(/ON CONFLICT \(plan_id, module_id\) DO NOTHING/.test(sql), 'plan_modules idempotente')

// guardas de nível nas duas RPCs
ok(sql.includes('CREATE OR REPLACE FUNCTION public.fn_fiscal_iss_cadastrar'), 'redefine fn_fiscal_iss_cadastrar')
ok(sql.includes('CREATE OR REPLACE FUNCTION public.fn_fiscal_iss_alterar'), 'redefine fn_fiscal_iss_alterar')
ok((sql.match(/fn_acesso_efetivo\(auth\.uid\(\)/g) ?? []).length >= 2, 'guarda de nível via fn_acesso_efetivo nas duas RPCs')
ok((sql.match(/->'acessos'->>'notas_fiscais'/g) ?? []).length >= 2, 'lê o nível do subgrupo notas_fiscais')
ok((sql.match(/array_position\(ARRAY\['ver','filtrar','editar','aprovar'\][\s\S]*?'editar'\)/g) ?? []).length >= 2, 'exige editar+ p/ incluir/editar')
ok(/p_vigencia_fim IS DISTINCT FROM r\.vigencia_fim[\s\S]*?'aprovar'\)/.test(sql), 'encerrar vigência exige aprovar+')
ok(/'decidido'->>'tem_papel'/.test(sql), 'só aplica a guarda quando o usuário tem papel (admin/sem-papel como hoje)')

// cadastrar audita + REVOKE anon + ajuda
ok(/'fiscal_iss_cadastrar'/.test(sql) && /INSERT INTO audit_log_global/.test(sql), 'cadastrar passa a auditar')
ok(/REVOKE ALL ON FUNCTION public\.fn_fiscal_iss_cadastrar\([^)]*\) FROM anon/.test(sql), 'REVOKE anon (cadastrar)')
ok(/REVOKE ALL ON FUNCTION public\.fn_fiscal_iss_alterar\([^)]*\) FROM anon/.test(sql), 'REVOKE anon (alterar)')
ok(/GRANT EXECUTE ON FUNCTION public\.fn_fiscal_iss_cadastrar\([^)]*\) TO authenticated, service_role/.test(sql), 'GRANT só authenticated/service_role (cadastrar)')
ok(sql.includes("'fiscal.iss.vigencia_fim'"), 'ajuda RD-95 do controle "Vigência até (encerrar)"')

// tela gate RD-98
const tela = readFileSync('src/app/dashboard/configuracoes/fiscal/iss-municipios/page.tsx', 'utf8')
ok(tela.includes('fn_acesso_efetivo'), 'a tela resolve o nível do usuário')
ok(/setPodeEditar/.test(tela) && /setPodeEncerrar/.test(tela), 'estados de permissão (editar/encerrar)')
ok(/\{podeEditar &&[\s\S]*Cadastrar alíquota/.test(tela), 'esconde o formulário de quem só consulta (RD-98)')
ok(/!emEdicao && podeEditar &&/.test(tela), 'esconde o botão Editar de quem só consulta')
ok(/\{podeEncerrar &&[\s\S]*fiscal\.iss\.vigencia_fim/.test(tela), 'esconde "Vigência até (encerrar)" de quem não é aprovar+')
ok(tela.includes('chave="fiscal.iss.vigencia_fim"'), 'o "?" do controle encerrar (RD-95)')

if (falhas) { console.error(`\ncheck-iss-municipios-permissao: ${falhas} falha(s)`); process.exit(1) }
console.log('check-iss-municipios-permissao OK')
