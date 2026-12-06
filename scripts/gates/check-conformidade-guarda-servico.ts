// Gate · RD-107 · guarda de fn_conformidade_registrar / fn_conformidade_evento_registrar
// A trilha de conformidade legal (norma + eventos) e gravada pela conexao de servico do MCP
// (aud8claudeps, radar diario), onde auth.uid() e nulo e auth.role() nao e 'service_role'.
// A guarda tem de aceitar 3 casos: (1) sessao de servico (service_role OU auth.uid() nulo),
// (2) equipe PS (fn_dev_painel_pode_ver), e RECUSAR (3) usuario autenticado de cliente
// (tem auth.uid() e nao e equipe PS). Gate ESTATICO (sem rede/banco): confere o texto da guarda
// na migration que faz o CREATE OR REPLACE das duas funcoes. Mesmo padrao do #7857.
import { readFileSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const ARQ = 'supabase/migrations/20261208180045_conformidade_guarda_sessao_servico.sql'
const mig = readFileSync(ARQ, 'utf8')
const sql = mig.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')

// guarda esperada (3 casos): service_role OU auth.uid() nulo (servico) OU equipe PS
const guarda = /coalesce\(auth\.role\(\),''\)\s*=\s*'service_role'\s+or\s+auth\.uid\(\)\s+is\s+null\s+or\s+public\.fn_dev_painel_pode_ver\(\)/gi
const casos = sql.match(guarda) || []

// as 2 funcoes
for (const fn of ['fn_conformidade_registrar', 'fn_conformidade_evento_registrar']) {
  ok(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`).test(sql), `CREATE OR REPLACE de ${fn}`)
}
// caso 1 (servico) + caso 2 (equipe PS) na guarda das DUAS funcoes
ok(casos.length === 2, 'guarda com os 3 casos (servico / equipe PS / cliente barrado) nas 2 funcoes')
// caso 3: so recusa (nega) quem nao cai nos ramos acima
ok(/if\s+not\s*\(\s*coalesce\(auth\.role\(\)/i.test(sql), 'usuario de cliente barrado (if NOT da guarda)')
ok(/raise exception 'acesso negado: somente equipe PS'/g.test(sql), 'mensagem de recusa preservada')

// SECURITY DEFINER com search_path fixo nas duas
ok((sql.match(/SECURITY DEFINER/g) || []).length === 2, 'SECURITY DEFINER nas 2 funcoes')
ok((sql.match(/SET search_path TO 'public'/g) || []).length === 2, "search_path 'public' nas 2 funcoes")

// aditiva: nada de DROP/TRUNCATE/DELETE/ALTER de estrutura
ok(!/\b(DROP|TRUNCATE)\b/i.test(sql), 'nada de DROP/TRUNCATE (aditiva)')

// REVOKE anon/PUBLIC e GRANT authenticated, service_role nas duas
ok((sql.match(/REVOKE ALL ON FUNCTION public\.fn_conformidade_\w+\([^)]*\) FROM PUBLIC, anon;/g) || []).length === 2, 'REVOKE PUBLIC/anon nas 2 funcoes')
ok((sql.match(/GRANT EXECUTE ON FUNCTION public\.fn_conformidade_\w+\([^)]*\) TO authenticated, service_role;/g) || []).length === 2, 'GRANT authenticated, service_role nas 2 funcoes')

if (falhas) { console.error(`\ncheck-conformidade-guarda-servico: ${falhas} falha(s)`); process.exit(1) }
console.log('\nconformidade guarda sessao de servico: ok (servico/equipe PS/cliente barrado, aditiva, guardada)')
