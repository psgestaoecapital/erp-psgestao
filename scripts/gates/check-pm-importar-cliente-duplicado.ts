// Gate · P&M importar pauta (Eng. Chefe 04/12, Pdois): cliente com CADASTRO DUPLICADO nunca vira "não encontrado".
// Sem rede. Confere a migration (pelo sufixo, para a fila poder renumerar) e a tela.
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const nome = readdirSync('supabase/migrations').find((f) => f.endsWith('_pm_importacao_cliente_duplicado_principal.sql'))
ok(!!nome, 'existe a migration *_pm_importacao_cliente_duplicado_principal.sql')
const mig = nome ? readFileSync(`supabase/migrations/${nome}`, 'utf8') : ''
const corpo = (fn: string) => {
  const i = mig.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`)
  if (i < 0) return ''
  const f = mig.indexOf('$function$;', i)
  return mig.slice(i, f < 0 ? undefined : f)
}

// 1) principal: agência ligada → contrato ativo → jobs → tem CNPJ/CPF → ativo → o mais antigo
const nucleo = corpo('fn_pm_importacao_resolver_clientes_lote_nucleo')
ok(/ORDER BY c\.tem_ag DESC, c\.contrato DESC, \(c\.n_jobs > 0\) DESC, c\.n_jobs DESC,\s*c\.tem_doc DESC, c\.ativo DESC, c\.created_at ASC/.test(nucleo),
  'principal = ligado à agência → contrato ativo → tem jobs → TEM CNPJ/CPF → ativo → o mais antigo (Eng. Chefe 17h50)')
ok(/char_length\(COALESCE\(e\.documento_digitos, ''\)\) IN \(11, 14\) AND e\.documento_digitos !~ '\^\(\\d\)\\1\+\$'/.test(nucleo),
  'CNPJ/CPF válido = 11 ou 14 dígitos, não todos iguais')
ok(/'grupo', CASE WHEN cj\.n > 1 THEN 'duplicado' ELSE 'encontrado' END/.test(nucleo) && /'grupo', 'nao_existe'/.test(nucleo),
  'resolvedor em lote devolve 3 grupos: encontrado · duplicado · nao_existe')
ok(/'candidatos', CASE WHEN cj\.n > 1 THEN cj\.candidatos/.test(nucleo), 'duplicado leva os candidatos (seletor de troca, RD-98)')
ok(/cad AS MATERIALIZED/.test(nucleo), 'cadastro normalizado UMA vez (sem função por linha em volume, regra de 03/10)')
ok(/WHERE g\.erp_cliente_id IS NULL/.test(nucleo), 'cliente só da agência (sem cadastro geral) também é encontrado')
ok(/REVOKE ALL ON FUNCTION public\.fn_pm_importacao_resolver_clientes_lote_nucleo\(uuid, text\[\]\) FROM PUBLIC, anon, authenticated;/.test(mig),
  'núcleo sem guarda não é exposto a ninguém')

const lote = corpo('fn_pm_importacao_resolver_clientes_lote')
ok(/PERFORM public\.fn_agency_assert\(p_company_id\);/.test(lote), 'resolvedor em lote da tela valida a empresa')
ok(/REVOKE ALL ON FUNCTION public\.fn_pm_importacao_resolver_clientes_lote\(uuid, text\[\]\) FROM PUBLIC, anon;/.test(mig), 'resolvedor em lote fechado a anônimo')

// 2) conferência: usa o resolvedor; ambíguo nunca entra em "não encontrados"
const imp = corpo('fn_pm_importar_jobs_siga')
ok(/fn_pm_importacao_resolver_clientes_lote_nucleo\(p_company_id/.test(imp), 'conferência usa o resolvedor em lote (não tem mais comparador próprio)')
ok(!/FROM erp_clientes\s+WHERE company_id = p_company_id AND ativo IS NOT FALSE/.test(imp), 'o comparador antigo (count = 1 senão "não encontrado") saiu')
ok(/v_r->'match' IS NOT NULL/.test(imp) && /ELSIF NOT \(v_txt = ANY \(v_sem_cli\)\) THEN\s*v_sem_cli := v_sem_cli \|\| v_txt;/.test(imp),
  'só vai para "não encontrados" quem não tem match (duplicado tem match = principal)')
ok(/'clientes_duplicados', v_dup/.test(imp) && /'n_clientes_encontrados'/.test(imp), 'conferência devolve os 3 grupos')
ok(/cliente_erp_id/.test(imp) && /e\.company_id = p_company_id AND e\.excluido_em IS NULL/.test(imp), 'troca do seletor só vale para cadastro da própria empresa')
ok(/PERFORM public\.fn__guarda_empresa\(p_company_id\);/.test(imp) && /fn_acessos_pode_gerir\(p_company_id\)/.test(imp), 'só gestor da empresa importa (inalterado)')
ok(/IF p_gravar THEN\s*IF v_cli IS NULL AND v_erp IS NOT NULL THEN v_cli := public\.fn_pm_cliente_garantir/.test(imp), 'prévia não grava: espelho da agência só é criado com p_gravar')
ok(/REVOKE ALL ON FUNCTION public\.fn_pm_importar_jobs_siga\(uuid, jsonb, boolean\) FROM PUBLIC, anon;/.test(mig), 'função continua fechada a anônimo')

// 3) criar clientes em lote: só os que não existem, só gestor
const criar = corpo('fn_pm_importacao_criar_clientes')
ok(/IF x->>'grupo' <> 'nao_existe' THEN/.test(criar), '"Criar clientes" não cria de novo quem já existe (nem duplicado)')
ok(/fn_acessos_pode_gerir\(p_company_id\)/.test(criar) && /PERFORM public\.fn__guarda_empresa\(p_company_id\);/.test(criar), '"Criar clientes" só para o gestor da empresa')
ok(/'pm\.importacao\.clientes_duplicados'/.test(mig) && /'pm\.importacao\.clientes_criar'/.test(mig), '"?" das partes novas (RD-95)')

// Tela
const tela = readFileSync('src/app/dashboard/pm/importar-sistema-anterior/page.tsx', 'utf8')
ok(tela.includes('rpc("fn_pm_importacao_resolver_clientes_lote"'), 'tela liga os clientes numa chamada só (lote)')
ok(tela.includes('cliente(s) com cadastro duplicado — usamos o principal'), 'tela diz "X clientes com cadastro duplicado — usamos o principal"')
ok(tela.includes('data-testid="siga-cliente-duplicado-trocar"') && tela.includes('<AjudaCampo chave="pm.importacao.clientes_duplicados" />'), 'seletor para trocar o cadastro, com "?"')
ok(tela.includes('data-testid="siga-clientes-criar"') && tela.includes('rpc("fn_pm_importacao_criar_clientes"'), 'botão "Criar clientes" em lote')
ok(tela.includes('cliente_erp_id: esc.erp_cliente_id'), 'a troca do seletor vai no payload da conferência')
ok(!tela.includes('Clientes não encontrados no cadastro (o job entra sem cliente)'), 'o aviso antigo que misturava duplicado com não encontrado saiu')

if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1) }
console.log('\nImportar pauta · cliente duplicado: ok')
