// Gate · Acessos Onda 1 — trava de emergência das telas sensíveis (P0 · LGPD · CEO 01/12). Estático (sem rede/banco):
// prova a ESTRUTURA que garante os asserts do CEO. A matriz de comportamento (antes/depois, anônima) roda no banco e
// vai no corpo da PR.
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const migArq = readdirSync('supabase/migrations').filter((f) => /_acessos_onda1_telas_sensiveis\.sql$/.test(f))
ok(migArq.length === 1, `1 migration *_acessos_onda1_telas_sensiveis.sql (achei ${migArq.length})`)
const mig = migArq.length ? readFileSync(`supabase/migrations/${migArq[0]}`, 'utf8') : ''
const page = readFileSync('src/app/dashboard/admin/acessos/page.tsx', 'utf8')

// recorta o corpo de uma função CREATE OR REPLACE pelo nome (até o fim do dollar-quote).
function corpo(nome: string): string {
  const i = mig.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}`)
  if (i < 0) return ''
  const dq = mig.slice(i).match(/AS (\$[a-z]*\$)/)?.[1]
  if (!dq) return ''
  const start = mig.indexOf(dq, i)
  const end = mig.indexOf(`${dq};`, start + dq.length)
  return mig.slice(start, end)
}

// ── 1) Catálogo: coluna + CHECK + seed das 3 categorias ──
ok(/ADD COLUMN IF NOT EXISTS categoria_sensivel text/.test(mig), '1) coluna module_catalog.categoria_sensivel')
ok(/CHECK \(categoria_sensivel IS NULL OR categoria_sensivel IN \('financeiro','pessoas','custo_margem'\)\)/.test(mig), '1) CHECK das 3 categorias')
for (const [cat, amostra] of [['financeiro', 'conciliacao_geral'], ['pessoas', 'industrial_folha_pagamento'], ['custo_margem', 'pm_margem_job']] as const) {
  ok(new RegExp(`categoria_sensivel = '${cat}'[\\s\\S]*?'${amostra}'`).test(mig), `1) seed ${cat} inclui ${amostra}`)
}
ok(/'compliance_ponto'/.test(mig), "1) ponto do EHS (/dashboard/ehs/ponto) marcado como pessoas")

// ── 2) rbac_nivel_categoria: tabela + RLS + seed exato ──
ok(/CREATE TABLE IF NOT EXISTS public\.rbac_nivel_categoria/.test(mig) && /PRIMARY KEY \(nivel, categoria\)/.test(mig), '2) tabela rbac_nivel_categoria (PK nivel,categoria)')
ok(/ALTER TABLE public\.rbac_nivel_categoria ENABLE ROW LEVEL SECURITY/.test(mig), '2) RLS ligada')
ok(/GRANT SELECT ON public\.rbac_nivel_categoria TO authenticated/.test(mig) && /REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public\.rbac_nivel_categoria FROM authenticated/.test(mig), '2) leitura authenticated, escrita só service_role')
for (const r of ["('socio','financeiro')", "('socio','pessoas')", "('socio','custo_margem')", "('financeiro','financeiro')", "('financeiro','custo_margem')", "('diretor_area','financeiro')", "('gerente','custo_margem')", "('rh_industrial','pessoas')"]) {
  ok(mig.includes(r), `2) seed tem ${r}`)
}
ok(!/\('financeiro','pessoas'\)/.test(mig), '2) Financeiro NÃO recebe pessoas')
for (const nivel of ['supervisor', 'coordenador', 'operador', 'operacional', 'viewer', 'sst', 'comercial']) {
  ok(!new RegExp(`\\('${nivel}',`).test(mig), `2) nível ${nivel} sem categoria (nenhuma sensível)`)
}

// ── 3) fn_acesso_categoria_ok: ordem de decisão ──
const fAcc = corpo('fn_acesso_categoria_ok(p_company_id uuid, p_user_id uuid, p_categoria text)')
ok(/IF p_categoria IS NULL THEN RETURN true/.test(fAcc), '3.1) categoria NULL → true')
ok(/left\(u\.system_role, 3\) = 'PS_'/.test(fAcc), '3.2) PS_ → true')
ok(/camada = 'propriedade' THEN RETURN true/.test(fAcc), '3.3) papel de propriedade → true')
ok(/JOIN public\.rbac_nivel_categoria rnc ON rnc\.nivel = uc\.role AND rnc\.categoria = p_categoria/.test(fAcc), '3.4) sem papel → nível em rbac_nivel_categoria')
ok(!/tenant_user_roles/.test(fAcc), '3.4) CLIENT_OWNER NÃO entra na conta do nível (sem consultar tenant_user_roles)')

// ── 4) Menu (fn_modulos_sidebar_por_area): master não anula; gate sensível; vendedor sem BI da Planta ──
const fMenu = corpo('fn_modulos_sidebar_por_area(p_area_id text, p_company_id uuid DEFAULT NULL::uuid, p_user_id uuid DEFAULT NULL::uuid)')
ok(/rbac_papel rp WHERE rp\.slug = v_papel_slug AND rp\.camada = 'propriedade'[\s\S]*?CLIENT_OWNER[\s\S]*?v_papel_slug := NULL/.test(fMenu), '4) master só anula a Função quando o papel é de propriedade')
ok(/public\.fn_acesso_categoria_ok\(p_company_id, p_user_id, \(SELECT mcx\.categoria_sensivel/.test(fMenu), '4) gate de categoria sensível no menu')
ok(/t\.modulo_id = 'industrial_bi_planta' AND v_papel_slug IN \('industria_comercial','crm_vendedor'\)/.test(fMenu), '4/5) vendedor sem BI da Planta')

// ── 5) Link direto (fn_pode_acessar_rota): gate sensível antes do fail-open; consolidado; master estreito ──
const fRota = corpo('fn_pode_acessar_rota(p_rota text, p_area_id text DEFAULT NULL::text, p_company_id uuid DEFAULT NULL::uuid, p_user_id uuid DEFAULT NULL::uuid)')
ok(/SELECT mc\.categoria_sensivel INTO v_categoria/.test(fRota), '5) rota mapeia a tela sensível')
const idxGate = fRota.indexOf('v_categoria INTO v_categoria') >= 0 ? 0 : fRota.indexOf('IF v_categoria IS NOT NULL')
const idxFailopen = fRota.indexOf('IF v_papel_slug IS NULL THEN RETURN true')
ok(idxGate > 0 && idxFailopen > idxGate, '5) gate sensível vem ANTES do fail-open sem-papel (bloqueia link direto)')
ok(/NOT public\.fn_acesso_categoria_ok\(p_company_id, p_user_id, v_categoria\) THEN RETURN false/.test(fRota), '5) empresa única: exige o OK')
ok(/user_companies uc\s+WHERE uc\.user_id = p_user_id\s+AND NOT public\.fn_acesso_categoria_ok\(uc\.company_id/.test(fRota.replace(/\n/g, ' ')), '5) consolidado: exige OK em TODAS as empresas')
ok(/CLIENT_OWNER' AND t\.is_active\)\s*AND \(v_papel_slug IS NULL OR EXISTS \(SELECT 1 FROM public\.rbac_papel rp WHERE rp\.slug = v_papel_slug AND rp\.camada = 'propriedade'\)\)/.test(fRota.replace(/\n/g, ' ').replace(/\s+/g, ' ')), '5) master só "vê tudo" sem papel ou com papel de propriedade')

// ── 6) Selo + cadastro fechado (servidor) ──
const fCat = corpo('fn_acessos_categorias_empresa(p_company_id uuid)')
ok(/fn_acessos_pode_gerir\(p_company_id\)/.test(fCat) && /fn_acesso_categoria_ok\(p_company_id, uc\.user_id, c\)/.test(fCat), '6) fn_acessos_categorias_empresa com a mesma guarda + decisão')
ok(/PERFORM public\.fn_acessos_areas_obrigatorias\(p_areas, false\)/.test(corpo('fn_acessos_convidar_pessoa(p_company_id uuid, p_email text')), '6) convite recusa área vazia')
ok(/PERFORM public\.fn_acessos_areas_obrigatorias\(p_areas, true\)/.test(corpo('fn_acessos_salvar_pessoa(p_company_id uuid, p_user_id uuid')), '6) salvar recusa área vazia explícita (NULL mantém)')
for (const f of ['fn_acessos_convidar_pessoa(p_company_id uuid, p_email text', 'fn_acessos_salvar_pessoa(p_company_id uuid, p_user_id uuid']) {
  ok(/'adm','admin','acesso_total'|IN \('adm'/.test(corpo(f)), `6) ${f.split('(')[0]} recusa escalonar para admin`)
}

// ── 7) Frontend: cadastro nasce fechado + selo ──
ok(/const \[areas, setAreas\] = useState<Set<string>>\(new Set\(\)\);/.test(page), '7) AdicionarPessoa: áreas começam desmarcadas')
ok(/if \(areas\.size === 0\)/.test(page), '7) Salvar exige ao menos 1 área')
ok(/funcaoObrigatoria = papeisRbac\.length > 0/.test(page) && /if \(funcaoObrigatoria && !papelSlug\)/.test(page), '7) Função obrigatória quando a vertical tem funções')
ok(/Sem função: telas de Financeiro, Pessoas e Custos/.test(page), '7) aviso quando a vertical não tem funções')
ok(/data-testid="selo-sensivel"/.test(page) && /fn_acessos_categorias_empresa/.test(page), '7) selo de dados sensíveis na lista de pessoas')
ok(/🔒 sem dados sensíveis/.test(page), '7) selo "sem dados sensíveis" quando não vê nada')

if (falhas) { console.error(`\n${falhas} falha(s) — acessos onda 1`); process.exit(1) }
console.log('\nAcessos Onda 1 ok')
