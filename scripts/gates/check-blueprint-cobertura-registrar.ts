// Gate · fn_blueprint_cobertura_registrar (CEO aprovou 05/12/2026) — reauditoria de cobertura SEM PR.
// A funcao grava blueprint_tela_cobertura por chamada (SELECT), tirando ~1/3 das PRs do Hub (so cobertura) da fila.
// Gate ESTATICO (sem rede/banco): confere que a migration que cria a funcao valida item VALIDO, item INVALIDO
// (status errado) e item REPETIDO, e que ela e aditiva/append-only e bem guardada. Casos provados em producao
// (BEGIN...ROLLBACK, RD-38): valido -> inseridos 1; status errado -> 1 erro; repetido (entre chamadas e no lote) -> ignorado.
import { readFileSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const ARQ = 'supabase/migrations/20261207190045_blueprint_cobertura_registrar.sql'
const mig = readFileSync(ARQ, 'utf8')
const sql = mig.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')

// 1) cria a funcao esperada, SECURITY DEFINER com search_path fixo
ok(/CREATE OR REPLACE FUNCTION public\.fn_blueprint_cobertura_registrar\(p_itens jsonb\)/.test(sql), 'cria fn_blueprint_cobertura_registrar(jsonb)')
ok(/SECURITY DEFINER/.test(sql) && /SET search_path TO 'public'/.test(sql), 'SECURITY DEFINER com search_path public')

// 2) guarda: equipe PS ativa OU sessao de servico (auth.uid() nulo)
ok(/fn_dev_painel_pode_ver\(\)\s+OR\s+auth\.uid\(\)\s+IS NULL/.test(sql), 'guarda: equipe PS ou sessao de servico')

// 3) item INVALIDO por status errado: so os 5 status permitidos passam
ok(/NOT IN \('atendido', 'parcial', 'ausente', 'quebrado', 'nao_avaliavel'\)/.test(sql), 'status restrito aos 5 permitidos (item invalido rejeitado)')

// 4) item VALIDO exige evidencia nao vazia com >= 20 caracteres e requisito existente
ok(/length\(btrim\(v_evidencia\)\) < 20/.test(sql), 'evidencia nao vazia (>= 20 caracteres)')
ok(/FROM public\.blueprint_tela_requisito r WHERE r\.id = v_rid/.test(sql), 'requisito tem de existir')

// 5) item REPETIDO e ignorado — dentro do lote (chave) e contra o ultimo registro gravado
ok(/v_chave = ANY \(v_vistos\)/.test(sql), 'repetido no mesmo lote: ignorado pela chave')
ok(/ORDER BY c\.avaliado_em DESC, c\.id DESC/.test(sql) && /IS NOT DISTINCT FROM v_status AND v_last_ev IS NOT DISTINCT FROM v_evidencia/.test(sql), 'repetido ao ultimo registro: ignorado')

// 6) append-only: so INSERT em blueprint_tela_cobertura, nunca UPDATE/DELETE; avaliado_em = now()
ok(/INSERT INTO public\.blueprint_tela_cobertura/.test(sql), 'grava por INSERT (append-only)')
ok(!/\b(UPDATE|DELETE|TRUNCATE|DROP)\b/i.test(sql), 'nada de UPDATE/DELETE/TRUNCATE/DROP (so acrescenta)')
ok(/'avaliado_em'|avaliado_em,|,\s*now\(\)\)/.test(sql) && /now\(\)/.test(sql), 'avaliado_em = now()')

// 7) devolve {inseridos, ignorados, erros}
ok(/jsonb_build_object\('inseridos', *v_inseridos, *'ignorados', *v_ignorados, *'erros', *v_erros\)/.test(sql), 'retorna {inseridos, ignorados, erros}')

// 8) REVOKE PUBLIC/anon; GRANT authenticated, service_role
ok(/REVOKE ALL ON FUNCTION public\.fn_blueprint_cobertura_registrar\(jsonb\) FROM PUBLIC, anon;/.test(sql), 'REVOKE PUBLIC/anon')
ok(/GRANT EXECUTE ON FUNCTION public\.fn_blueprint_cobertura_registrar\(jsonb\) TO authenticated, service_role;/.test(sql), 'GRANT authenticated, service_role')

// 9) so toca a tabela de cobertura (nada em outra tabela, alem de LER o requisito)
ok(!/INSERT INTO public\.(?!blueprint_tela_cobertura)/.test(sql), 'INSERT so em blueprint_tela_cobertura')

if (falhas) { console.error(`\ncheck-blueprint-cobertura-registrar: ${falhas} falha(s)`); process.exit(1) }
console.log('\nfn_blueprint_cobertura_registrar: ok (valido/invalido/repetido, aditiva, guardada)')
