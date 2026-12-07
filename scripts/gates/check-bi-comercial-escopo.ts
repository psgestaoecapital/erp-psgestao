// Gate · Escopo do BI comercial (P0 CEO 02/12) — sem rede. Protege o app dos vendedores contra vazamento.
//
// Regra do CEO: cada vendedor ve SOMENTE os proprios dados; o lider ve tudo. A guarda e public.fn_bi_comercial_scope.
// Invariante: TODA funcao public.fn_bi_comercial_* / public.fn_com_* cuja DEFINICAO FINAL (ultimo CREATE OR REPLACE
// nas migrations) le uma das fontes sensiveis abaixo TEM de chamar fn_bi_comercial_scope — a menos que esteja na
// lista EXCECOES (explicita, com motivo). Fontes sensiveis (venda crua, linha a linha, sem escopo embutido):
//   - bi_comercial_venda_item_mv
//   - bi_comercial_devolucao_mv
//   - fn_com_venda_item
// Alem disso: a venda crua fn_com_venda_item precisa continuar TRANCADA (REVOKE EXECUTE ... FROM authenticated),
// para nenhum logado le-la direto (no achado de 02/12 devolvia 5.050 linhas da empresa toda ao vendedor 80012).
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const MIG_DIR = join(process.cwd(), 'supabase', 'migrations')
let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const FONTES = [/bi_comercial_venda_item_mv/i, /bi_comercial_devolucao_mv/i, /\bfn_com_venda_item\b/i]

// Funcoes que leem fonte sensivel mas NAO usam fn_bi_comercial_scope — cada uma com o motivo auditado.
const EXCECOES: Record<string, string> = {
  // Venda crua, sem escopo de vendedor. EXECUTE revogado de authenticated/anon nesta PR: so funcoes internas
  // SECURITY DEFINER (base/painel, que aplicam escopo) e o service_role podem chama-la.
  fn_com_venda_item: 'venda crua trancada (REVOKE EXECUTE de authenticated); so interno/service_role',
  // Manutencao: faz REFRESH das MVs. Nunca teve EXECUTE para authenticated (so postgres/service_role).
  fn_bi_comercial_item_refresh: 'manutencao (refresh de MV); sem EXECUTE para authenticated',
  // Auto-escopo proprio: le com_vendedor_acesso + fn_com_equipe e restringe a venda a subarvore do vinculo do
  // usuario (vendedor ve o dele; supervisor a equipe dele). Nao usa fn_bi_comercial_scope, mas e escopada.
  fn_bi_comercial_painel: 'auto-escopo via com_vendedor_acesso + fn_com_equipe (subarvore do vinculo)',
  // Bloco de montagem da equipe/hierarquia: le a MV so para o NOME do vendedor (fallback), nunca valor de venda;
  // sem EXECUTE para authenticated (so postgres/service_role).
  fn_com_equipe: 'hierarquia/nome; le a MV so para o nome (nao valor); sem EXECUTE para authenticated',
  // Administracao > Vendedores: funcoes de ADMIN, guardadas por fn_com_vendedor_acesso_pode (dono/admin da empresa),
  // nunca executaveis por um vendedor comum — por isso nao usam o escopo de vendedor.
  fn_com_vendedor_acesso_listar: 'admin-only (fn_com_vendedor_acesso_pode); nao e acessivel ao vendedor',
  fn_com_vendedor_acesso_previa: 'admin-only (fn_com_vendedor_acesso_pode); nao e acessivel ao vendedor',
  fn_com_vendedor_acesso_salvar: 'admin-only (fn_com_vendedor_acesso_pode); nao e acessivel ao vendedor',
}

// Corpo de uma funcao (do cabeçalho ate o fecho do dollar-tag). Generico para qualquer dollar-tag.
function corpoDe(sql: string, from: number): { body: string; end: number } | null {
  const abre = sql.indexOf('AS $', from)
  if (abre < 0) return null
  const tagStart = abre + 3
  const tagEnd = sql.indexOf('$', tagStart + 1) + 1
  if (tagEnd <= tagStart) return null
  const tag = sql.slice(tagStart, tagEnd)
  const bodyStart = tagEnd
  const bodyEnd = sql.indexOf(tag, bodyStart)
  if (bodyEnd < 0) return null
  return { body: sql.slice(bodyStart, bodyEnd), end: bodyEnd + tag.length }
}

// Percorre todas as migrations e devolve a DEFINICAO FINAL (ultimo CREATE OR REPLACE) de cada fn_bi_comercial_*/fn_com_*.
export function definicoesFinais(sqls: string[]): Map<string, string> {
  const re = /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.(fn_(?:bi_comercial|com)_[a-z0-9_]+)\s*\(/gi
  const fim = new Map<string, string>()
  for (const sql of sqls) {
    let m: RegExpExecArray | null
    re.lastIndex = 0
    while ((m = re.exec(sql))) {
      const nome = m[1].toLowerCase()
      const c = corpoDe(sql, m.index)
      if (c) { fim.set(nome, c.body); re.lastIndex = c.end }
    }
  }
  return fim
}

// Analisa um conjunto de SQL: devolve a lista de problemas (pura, testavel).
export function analisar(sqls: string[]): string[] {
  const falta: string[] = []
  const defs = definicoesFinais(sqls)
  for (const [nome, body] of defs) {
    const semComentario = body.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
    const leFonte = FONTES.some((r) => r.test(semComentario))
    if (!leFonte) continue
    if (EXCECOES[nome]) continue
    if (!/fn_bi_comercial_scope/i.test(semComentario))
      falta.push(`${nome} le fonte sensivel do comercial mas NAO chama fn_bi_comercial_scope (vazamento de escopo)`)
  }
  // A venda crua precisa estar trancada: ao menos um REVOKE de EXECUTE de authenticated em fn_com_venda_item.
  const todo = sqls.join('\n')
  const trancada = /REVOKE\s+(?:ALL|EXECUTE)[\s\S]*?ON\s+FUNCTION\s+public\.fn_com_venda_item\s*\([^)]*\)[\s\S]*?FROM[^;]*\bauthenticated\b/i.test(todo)
  if (!trancada)
    falta.push('fn_com_venda_item sem REVOKE EXECUTE de authenticated (venda crua destrancada)')
  return falta
}

function autoteste(): void {
  const erros: string[] = []
  // bom: totais le a MV e chama scope; venda_item trancada.
  const bom = [
    `CREATE OR REPLACE FUNCTION public.fn_bi_comercial_totais(a uuid) RETURNS jsonb AS $fn$
       DECLARE x jsonb; BEGIN x := public.fn_bi_comercial_scope(a);
       RETURN (SELECT 1 FROM public.bi_comercial_venda_item_mv m); END $fn$;`,
    `REVOKE EXECUTE ON FUNCTION public.fn_com_venda_item(uuid, date, date) FROM authenticated, anon, PUBLIC;`,
  ]
  if (analisar(bom).length) erros.push('autoteste: SQL bom reprovou — ' + analisar(bom).join('; '))

  // ruim 1: totais le a MV e NAO chama scope.
  const ruim1 = [
    `CREATE OR REPLACE FUNCTION public.fn_bi_comercial_totais(a uuid) RETURNS jsonb AS $fn$
       BEGIN RETURN (SELECT 1 FROM public.bi_comercial_venda_item_mv m); END $fn$;`,
    `REVOKE EXECUTE ON FUNCTION public.fn_com_venda_item(uuid, date, date) FROM authenticated;`,
  ]
  if (!analisar(ruim1).some((x) => /nao chama fn_bi_comercial_scope/i.test(x)))
    erros.push('autoteste: funcao sem escopo passou (deveria reprovar)')

  // ruim 2: venda crua destrancada.
  const ruim2 = [`CREATE OR REPLACE FUNCTION public.fn_bi_comercial_totais(a uuid) RETURNS jsonb AS $fn$
       DECLARE x jsonb; BEGIN x := public.fn_bi_comercial_scope(a);
       RETURN (SELECT 1 FROM public.bi_comercial_venda_item_mv m); END $fn$;`]
  if (!analisar(ruim2).some((x) => /fn_com_venda_item sem REVOKE/i.test(x)))
    erros.push('autoteste: venda crua destrancada passou (deveria reprovar)')

  // ultima definicao vence: def antiga sem scope seguida de nova com scope -> passa.
  const regr = [
    `CREATE OR REPLACE FUNCTION public.fn_bi_comercial_totais(a uuid) RETURNS jsonb AS $fn$
       BEGIN RETURN (SELECT 1 FROM public.bi_comercial_venda_item_mv m); END $fn$;`,
    `CREATE OR REPLACE FUNCTION public.fn_bi_comercial_totais(a uuid) RETURNS jsonb AS $fn$
       DECLARE x jsonb; BEGIN x := public.fn_bi_comercial_scope(a);
       RETURN (SELECT 1 FROM public.bi_comercial_venda_item_mv m); END $fn$;`,
    `REVOKE EXECUTE ON FUNCTION public.fn_com_venda_item(uuid, date, date) FROM authenticated;`,
  ]
  if (analisar(regr).length) erros.push('autoteste: ultima-definicao-vence falhou — ' + analisar(regr).join('; '))

  if (erros.length) { console.error('✗ check:bi-comercial-escopo — ' + erros.join(' | ')); process.exit(1) }
}

function main(): void {
  autoteste()
  let arquivos: string[]
  try {
    arquivos = readdirSync(MIG_DIR).filter((f) => f.endsWith('.sql'))
  } catch {
    console.log('✓ check:bi-comercial-escopo — sem pasta de migrations (nada a conferir).')
    process.exit(0)
  }
  // Le so o que menciona o dominio comercial (reduz custo; funcoes vivem nesses arquivos).
  const sqls = arquivos
    .sort()
    .map((f) => { try { return readFileSync(join(MIG_DIR, f), 'utf8') } catch { return '' } })
    .filter((s) => /fn_bi_comercial_|fn_com_venda_item|bi_comercial_venda_item_mv|bi_comercial_devolucao_mv/i.test(s))

  const falta = analisar(sqls)
  for (const f of falta) ok(false, f)
  if (falhas === 0)
    console.log(`✓ check:bi-comercial-escopo — toda fn_bi_comercial_*/fn_com_* que le venda crua chama fn_bi_comercial_scope (excecoes: ${Object.keys(EXCECOES).join(', ')}) e fn_com_venda_item esta trancada.`)
  process.exit(falhas === 0 ? 0 : 1)
}

main()
