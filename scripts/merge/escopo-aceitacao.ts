#!/usr/bin/env tsx
// Escopo da aceitação (CEO 10/10, sessão interativa) — PARTE A: encurtar o run da aceitação rodando só as jornadas
// da ÁREA tocada pela PR, com FALLBACK OBRIGATÓRIO à suíte COMPLETA quando a PR toca núcleo/compartilhado ou quando
// não dá para mapear a área com segurança. NUNCA "pula": o pior caso é rodar tudo.
//
// A serialização entre PRs NÃO muda (um banco de testes só; o grupo de concorrência demo-e2e/aceitacao-testes continua
// FIFO, uma por vez). O que muda é o TAMANHO de cada run. O cancelamento do lixo da própria PR é a PARTE B, já feita
// na triagem do aceitacao-pr.yml ("cancela runs antigos da mesma PR").
//
// Decisão (decidirEscopo) é PURA e testada pelo gate scripts/gates/check-escopo-aceitacao.ts. O CLI (main) junta os
// insumos de verdade (arquivos da PR via gh api; lista de specs via fs) e imprime JSON em stdout:
//   {"full":true|false,"specs":[...],"motivo":"..."}
// O passo do workflow lê esse JSON e monta o alvo do `npx playwright test`.
//
// Rede de segurança do sistema (por que o escopo é aceitável): o veredito que BLOQUEIA migration é o
// aceitacao-pos-migration.yml em produção (roda a suíte COMPLETA pós-merge), e a aceitacao-main.yml roda a suíte
// COMPLETA de hora em hora no banco de testes ("vermelho = corrigir em 1 h ou reverter"). Um escopo que erre por falta
// cai nessas redes — mas, por isso mesmo, qualquer dúvida aqui vira "roda tudo".
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { posix } from 'node:path'
import { QUARENTENA_CRITICOS, tokensDoSpec, ehCritico } from '../../e2e/quarentena'

export const DIR_ACEITACAO = 'e2e/jornadas/aceitacao'

// Tokens de caminho que NÃO identificam área (estrutura/genéricos). Ficam de fora ao extrair a área da PR.
const GENERICOS = new Set([
  'src', 'app', 'dashboard', 'page', 'tsx', 'index', 'route', 'api', 'layout', 'default', 'client', 'server',
  'components', 'component', 'lib', 'libs', 'hooks', 'hook', 'utils', 'util', 'types', 'type', 'contexts', 'context',
  'providers', 'provider', 'middleware', 'new', 'edit', 'list', 'form', 'modal', 'table', 'card', 'view', 'tab', 'tabs',
  'panel', 'section', 'item', 'items', 'detail', 'details', 'actions', 'action', 'use', 'get', 'set', 'data', 'props',
  'style', 'styles', 'css', 'json', 'test', 'tests', 'spec', 'e2e', 'jornadas', 'aceitacao', 'public', 'assets',
  'img', 'images', 'icon', 'icons', 'helpers', 'helper', 'shared', 'common', 'ui',
])

// Tokens de FEATURE dos arquivos tocados (minúsculas, 3+ letras, sem genéricos). Ex.:
// "src/app/dashboard/obras/cronograma/page.tsx" → ['obras','cronograma'].
export function tokensDeArquivos(arquivos: string[]): string[] {
  const out = new Set<string>()
  for (const f of arquivos) {
    for (const seg of f.toLowerCase().replace(/\.[a-z0-9]+$/, '').split(/[^a-z0-9]+/)) {
      if (seg.length >= 3 && !GENERICOS.has(seg)) out.add(seg)
    }
  }
  return [...out]
}

// Arquivos que NÃO vão para produção (CEO 09/12, Frente A item 1): não forçam a suíte e NÃO entram no escopo —
// uma mudança aqui não pode causar regressão no comportamento de produção que o @pos valida. São filtrados ANTES de
// qualquer classificação de núcleo. EXCEÇÃO: specs de aceitação ALTERADAS pela própria PR (e2e/jornadas/aceitacao/*.spec.ts)
// continuam entrando no alvo (tratadas à parte em decidirEscopo), para a PR provar o próprio teste.
//   docs/**, **/*.md → documentação; scripts/gates/** → checagem estática (não roda em produção);
//   .github/** → CI; e2e/** → testes (não é código de produção).
// scripts/ FORA de gates (ex.: scripts/merge) continua sendo tooling compartilhado que força a suíte (ver núcleo).
export function ehNaoProducao(f0: string): boolean {
  const f = f0.toLowerCase()
  return /\.md$/.test(f)
    || f.startsWith('docs/')
    || f.startsWith('scripts/gates/')
    || f.startsWith('.github/')
    || f.startsWith('e2e/')
}

// Compartilhado NÃO-core (CEO 09/12 item 2): componente/lib/hook/util que NÃO é núcleo e vai pelo GRAFO DE IMPORT —
// roda só as specs das telas que o importam, não a suíte inteira. Só é consultado DEPOIS de tocaNucleoOuCompartilhado
// devolver null (logo os core — auth/cliente supabase/layout/middleware — e as áreas críticas já saíram para full).
export function ehCompartilhadoNaoCore(f0: string): boolean {
  return /^src\/(components|lib|libs|hooks|utils|types|contexts|providers|server|styles|config)\//i.test(f0)
}

// Resolve, para um arquivo compartilhado, as "entradas" de rota (src/app/**: page.tsx, route.ts, layout…) que o
// importam TRANSITIVAMENTE (grafo de import). `null` = não deu para resolver com segurança (arquivo desconhecido do
// grafo) → o chamador roda a suíte COMPLETA (dúvida). `[]` = resolveu mas não alcança nenhuma tela → também roda tudo.
// Injetado (fs fica fora da decisão pura e testável): a CLI monta o grafo real; o gate passa um resolvedor de mentira.
export type ResolverImportadores = (arquivoCompartilhado: string) => string[] | null

// FALLBACK OBRIGATÓRIO à suíte COMPLETA: a PR toca NÚCLEO (o que, mudando, pode afetar QUALQUER vertical)?
// Devolve o motivo (1º arquivo que casa) ou null. Núcleo = migration/.sql não-aditiva, edge function, CORE compartilhado
// (auth, cliente supabase, layout/global, middleware, provider/contexto de sessão), config raiz, tooling scripts/ (fora
// de gates) e qualquer caminho em área crítica (fiscal/financeiro/RLS/NR-36/LGPD/Wealth). Componentes/libs NÃO-core
// deixaram de cair aqui (CEO 09/12 item 2): vão pelo grafo de import em decidirEscopo. Nome mantido por compatibilidade.
export function tocaNucleoOuCompartilhado(arquivos: string[], migAditivas: Set<string> = new Set()): string | null {
  for (const f0 of arquivos) {
    const f = f0.toLowerCase()
    // migration/SQL cujo CONTEÚDO é aditivo-seguro (só cria tabela nova e mexe só nela) NÃO força a suíte completa
    if ((f.startsWith('supabase/migrations/') || f.endsWith('.sql')) && migAditivas.has(f0)) continue
    if (f.startsWith('supabase/migrations/')) return `migration (${f0})`
    if (f.endsWith('.sql')) return `SQL — RLS/policy/grant/view/SECURITY DEFINER/guarda (${f0})`
    if (f.startsWith('supabase/functions/')) return `edge function (${f0})`
    // CORE compartilhado (CEO 09/12 item 3): só auth, cliente supabase, layout/global, middleware e provider/contexto
    // de sessão forçam a suíte completa. Os demais componentes/libs vão pelo grafo de import (ehCompartilhadoNaoCore).
    if (f === 'middleware.ts' || f === 'src/middleware.ts') return `middleware (núcleo) (${f0})`
    if (/^src\/lib\/(supabase|auth)\b/.test(f) || /^src\/lib\/[^/]*(supabase|auth)[^/]*\.(ts|tsx)$/.test(f)) return `lib de núcleo — auth/cliente supabase (${f0})`
    if (/^src\/app\/(layout|globals|global|providers|error|loading|not-found|template)/.test(f)) return `layout/global do app (${f0})`
    if (/^src\/(contexts|providers)\//.test(f) && /(auth|supabase|session|sessao|usuario|user)/.test(f)) return `provider/contexto de sessão (núcleo) (${f0})`
    if (f === 'package.json' || f === 'package-lock.json' || /^(tsconfig|next\.config|tailwind\.config|postcss\.config|playwright\.config|vercel\.json|eslint|\.env)/.test(f)) return `config raiz (${f0})`
    if (/^scripts\//.test(f)) return `tooling compartilhado (${f0})`
    if (QUARENTENA_CRITICOS.some((c) => f.includes(c))) return `área crítica — fiscal/financeiro/RLS/guarda/NR-36/LGPD/Wealth (${f0})`
  }
  return null
}

export type Escopo = { full: boolean; specs: string[]; motivo: string }

// Normaliza um identificador de tabela: tira aspas, prefixo de schema e espaços; minúsculas.
function normTabela(id: string): string {
  return id.replace(/["`]/g, '').replace(/^[a-z0-9_]+\./, '').toLowerCase().trim()
}

// Papéis/roles e pseudo-nomes que NÃO são tabela (aparecem em GRANT/REVOKE e podem ser citados com segurança).
const PSEUDO_NAO_TABELA = new Set([
  'public', 'authenticated', 'anon', 'service_role', 'postgres', 'current_user', 'session_user',
  'all', 'tables', 'functions', 'sequences', 'schema', 'row', 'security', 'level', 'if', 'exists', 'not', 'on',
])

// Uma migration é ADITIVA-SEGURA para o escopo da aceitação quando SÓ cria objetos NOVOS e só mexe neles — logo
// não pode alterar o comportamento de nenhuma vertical existente, e a aceitação pode rodar só a área da PR.
// É CONSERVADORA: qualquer sinal de alteração de objeto EXISTENTE (ALTER/DROP/CREATE OR REPLACE, função nova,
// INSERT/UPDATE/DELETE em tabela que não foi criada aqui, GRANT amplo) → false (o chamador roda a suíte completa).
// A rede de segurança continua: o aceitacao-pos-migration roda a suíte COMPLETA pós-merge em produção.
export function migracaoEhAditiva(sqlBruto: string): boolean {
  // remove comentários de linha (--) e de bloco (/* */)
  const sql = sqlBruto.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ')
  const low = sql.toLowerCase()

  // (1) precisa criar ao menos UMA tabela nova — senão não é "migration aditiva de tabela nova"
  const novas = new Set<string>()
  for (const m of low.matchAll(/\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?([a-z0-9_."`]+)/g)) novas.add(normTabela(m[1]))
  if (!novas.size) return false

  // (2) sinais DUROS de não-aditiva — qualquer um reprova (roda tudo)
  const duros: RegExp[] = [
    /\bcreate\s+or\s+replace\b/,                                   // substitui função/view/trigger existente
    /\bcreate\s+(or\s+replace\s+)?(function|view|procedure|materialized\s+view)\b/, // função/view nova = comportamento
    /\bdrop\s+(table|function|view|schema|type|sequence|materialized|column|constraint|index|publication)\b/,
    /\btruncate\b/,
    /\bdelete\s+from\b/,
    /\bupdate\s+[a-z0-9_."`]+\s+set\b/,
    /\balter\s+(function|view|type|schema|sequence|publication|default\s+privileges|role|system)\b/,
    /\bgrant\s+[\s\S]{0,120}?\bon\s+(all|database|schema)\b/,       // grant amplo (schema/all) é compartilhado
    /\brevoke\s+[\s\S]{0,120}?\bon\s+(all|database|schema)\b/,
  ]
  for (const re of duros) if (re.test(low)) return false

  // (3) todo ALVO explícito de operação (alter/insert/policy/grant/references/trigger/on table) precisa ser tabela NOVA
  // NB: `references <existente>` (FK) é SEGURO — só impõe integridade referencial, não altera a existente; fica de fora.
  const alvos: RegExp[] = [
    /\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([a-z0-9_."`]+)/g,
    /\binsert\s+into\s+([a-z0-9_."`]+)/g,
    /\bon\s+table\s+([a-z0-9_."`]+)/g,
    /\bcreate\s+policy\s+[a-z0-9_."`]+\s+on\s+([a-z0-9_."`]+)/g,
    /\bdrop\s+policy\s+[\s\S]{0,80}?\bon\s+([a-z0-9_."`]+)/g,
    /\bcreate\s+trigger\s+[a-z0-9_."`]+[\s\S]{0,200}?\bon\s+([a-z0-9_."`]+)/g,
    /\bdrop\s+trigger\s+[\s\S]{0,80}?\bon\s+([a-z0-9_."`]+)/g,
    /\bgrant\s+[\s\S]{0,120}?\bon\s+(?:table\s+)?([a-z0-9_."`]+)/g,
    /\brevoke\s+[\s\S]{0,120}?\bon\s+(?:table\s+)?([a-z0-9_."`]+)/g,
  ]
  for (const re of alvos) {
    for (const m of low.matchAll(re)) {
      const t = normTabela(m[1])
      if (t && !novas.has(t) && !PSEUDO_NAO_TABELA.has(t)) return false
    }
  }

  // (4) bloco DO/dynamic SQL (padrão da casa: FOREACH t IN ARRAY['tab1','tab2'] ... ENABLE RLS/CREATE POLICY):
  //     todo identificador entre aspas simples que PARECE nome de tabela (snake_case) precisa ser tabela NOVA.
  if (/\bdo\s+\$/.test(low) || /\bexecute\s+format\b/.test(low)) {
    for (const m of low.matchAll(/'([a-z_][a-z0-9_]*)'/g)) {
      const t = normTabela(m[1])
      // só exige para nomes que parecem tabela de domínio (>=4 chars, com _ ); ignora papéis/keywords
      if (t.length >= 4 && t.includes('_') && !novas.has(t) && !PSEUDO_NAO_TABELA.has(t)) {
        // tolera sufixos de policy/trigger derivados do nome da tabela nova (ex.: prod_tarefa_sel)
        const ehDerivado = [...novas].some((n) => t.startsWith(n + '_') || t === n)
        if (!ehDerivado) return false
      }
    }
  }
  return true
}

// Decisão final. `arquivos` = arquivos da PR; `specs` = TODAS as specs de aceitação disponíveis (caminhos).
// `migAditivas` = conjunto de migrations da PR cujo CONTEÚDO é aditivo-seguro (ver migracaoEhAditiva); quando uma
// migration está aqui, ela NÃO força a suíte completa (o chamador — main — lê o conteúdo e preenche este conjunto).
// `resolver` = grafo de import (CEO 09/12 item 2): para um arquivo compartilhado não-core, as telas que o importam.
//   Ausente → compartilhado não-core força a suíte completa (comportamento antigo, conservador).
// Três resultados possíveis:
//   • full=true  → roda a suíte COMPLETA (núcleo/compartilhado-core/dúvida; NUNCA pula);
//   • full=false, specs=[]  → ESCOPO VAZIO: só arquivos fora de produção → @pos verde SEM rodar (CEO 09/12 item 1);
//   • full=false, specs=[…] → roda só as jornadas da área (app direto + grafo de import dos compartilhados).
export function decidirEscopo(
  arquivos: string[],
  specs: string[],
  migAditivas: Set<string> = new Set(),
  resolver?: ResolverImportadores,
): Escopo {
  if (!arquivos.length) return { full: true, specs, motivo: 'sem lista de arquivos da PR — roda tudo (nunca pula)' }

  // specs de aceitação alteradas pela PRÓPRIA PR sempre entram (mesmo que todo o resto seja fora de produção)
  const specsAlterados = [...new Set(arquivos.filter((f) => new RegExp(`^${DIR_ACEITACAO}/.+\\.spec\\.ts$`).test(f)))].sort()

  // CEO 09/12 item 1: arquivos fora de produção não forçam nada e não entram no escopo.
  const prod = arquivos.filter((f) => !ehNaoProducao(f))
  if (!prod.length) {
    if (specsAlterados.length)
      return { full: false, specs: specsAlterados, motivo: `só arquivos fora de produção + ${specsAlterados.length} spec(s) da PR` }
    return { full: false, specs: [], motivo: 'só arquivos fora de produção (docs/.md/scripts-gates/.github/e2e) → @pos verde sem rodar' }
  }

  const nucleo = tocaNucleoOuCompartilhado(prod, migAditivas)
  if (nucleo) return { full: true, specs, motivo: `fallback núcleo/compartilhado: ${nucleo}` }

  // Fontes de token de área: arquivos de app diretos + migrations aditivas (como antes) + compartilhados via grafo.
  const migAdit = prod.filter((f) => (f.startsWith('supabase/migrations/') || /\.sql$/i.test(f)) && migAditivas.has(f))
  const appFiles = prod.filter((f) => /^src\/app\//i.test(f))
  const shared = prod.filter((f) => ehCompartilhadoNaoCore(f))
  const contadas = new Set([...migAdit, ...appFiles, ...shared])
  const outros = prod.filter((f) => !contadas.has(f))
  if (outros.length) return { full: true, specs, motivo: `arquivo de produção não mapeável com segurança (${outros[0]}) — roda tudo` }

  // Compartilhado não-core → grafo de import: só as telas que o importam.
  const entradasGrafo: string[] = []
  for (const sf of shared) {
    if (!resolver) return { full: true, specs, motivo: `compartilhado sem grafo de import (${sf}) — roda tudo` }
    const ent = resolver(sf)
    if (ent === null) return { full: true, specs, motivo: `compartilhado com grafo incompleto (${sf}) — roda tudo` }
    if (!ent.length) return { full: true, specs, motivo: `compartilhado não alcança nenhuma tela (${sf}) — roda tudo` }
    entradasGrafo.push(...ent)
  }

  const toks = [...new Set(tokensDeArquivos([...appFiles, ...migAdit, ...entradasGrafo]))]
  if (!toks.length) {
    if (specsAlterados.length) return { full: false, specs: specsAlterados, motivo: `${specsAlterados.length} spec(s) da PR (sem token de área)` }
    return { full: true, specs, motivo: 'não deu para extrair tokens de área com segurança — roda tudo' }
  }
  const porToken = specs.filter((s) => tokensDoSpec(s).some((t) => toks.includes(t)))
  const alvo = [...new Set([...specsAlterados, ...porToken])].sort()
  if (!alvo.length) return { full: true, specs, motivo: `nenhuma jornada casou com a área (${toks.join(',')}) — roda tudo (nunca pula)` }
  return { full: false, specs: alvo, motivo: `área isolada [${toks.join(',')}] → ${alvo.length} jornada(s)` }
}

// Specs de área CRÍTICA (fiscal/financeiro/RLS/guarda/NR-36/LGPD/Wealth) — reconhecidas pelo nome (ehCritico, mesma
// lista QUARENTENA_CRITICOS). Entram SEMPRE no escopo do @pos-migration: uma jornada crítica nunca é "pulada" por área.
export function specsCriticos(specs: string[]): string[] {
  return specs.filter(ehCritico)
}

// Escopo do @pos-migration da MAIN (ITEM 1, CEO 02/12). Ao contrário do preview de PR, aqui `arquivos` é a UNIÃO dos
// arquivos de TODO o lote publicado desde o último @pos (git diff BASE..HEAD, montado pelo workflow). A decisão é a
// mesma `decidirEscopo` (fallback OBRIGATÓRIO à suíte completa em núcleo/compartilhado/dúvida — e migration CRÍTICA cai
// nesse fallback, rodando tudo), mas quando o escopo é ISOLADO a gente SEMPRE une os specs CRÍTICOS (nunca pula uma
// jornada de segurança/fiscal/financeiro). NUNCA "pula": o pior caso continua sendo rodar tudo.
// Rede de segurança inalterada: este próprio job roda a suíte completa quando full=true; a aceitacao-main.yml roda a
// suíte completa de hora em hora. Um escopo que erre por falta cai nelas — por isso qualquer dúvida vira "roda tudo".
export function decidirEscopoPos(
  arquivos: string[],
  specs: string[],
  migAditivas: Set<string> = new Set(),
  resolver?: ResolverImportadores,
): Escopo {
  const base = decidirEscopo(arquivos, specs, migAditivas, resolver)
  if (base.full) return base
  // ESCOPO VAZIO (só arquivos fora de produção): não há jornada a rodar; os críticos também não entram — a mudança não
  // toca produção. @pos verde sem rodar. (Se a PR alterou um spec de aceitação, base.specs já traz esse spec.)
  if (!base.specs.length) return base
  const criticos = specsCriticos(specs)
  const alvo = [...new Set([...base.specs, ...criticos])].sort()
  const nCrit = alvo.length - base.specs.length
  return { full: false, specs: alvo, motivo: `${base.motivo} + ${criticos.length} crítico(s) sempre (${nCrit} a mais)` }
}

// ── CLI ───────────────────────────────────────────────────────────────────────────────────────────────────────────
function listarSpecs(): string[] {
  try {
    return readdirSync(DIR_ACEITACAO).filter((n) => n.endsWith('.spec.ts')).map((n) => `${DIR_ACEITACAO}/${n}`)
  } catch { return [] }
}

function arquivosDaPr(): string[] {
  const repo = process.env.REPO ?? ''
  const sha = process.env.SHA ?? ''
  let pr = process.env.PR ?? ''
  if (!repo) return []
  const gh = (p: string) => execFileSync('gh', ['api', '-H', 'Accept: application/vnd.github+json', p], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  try {
    if (!pr && sha) pr = String(JSON.parse(gh(`repos/${repo}/commits/${sha}/pulls`)).filter((p: { state: string }) => p.state === 'open')[0]?.number ?? '')
    if (!pr) return []
    const files = JSON.parse(gh(`repos/${repo}/pulls/${pr}/files?per_page=100`))
    return (files ?? []).map((f: { filename: string }) => f.filename)
  } catch { return [] }
}

// Lê, dos arquivos da PR que são migration/.sql, os que têm conteúdo ADITIVO-SEGURO (migracaoEhAditiva).
// O workflow faz checkout da PR, então os arquivos estão no disco. Falha ao ler um → NÃO entra (conservador: roda tudo).
function migracoesAditivas(arquivos: string[]): Set<string> {
  const out = new Set<string>()
  for (const f of arquivos) {
    if (!f.startsWith('supabase/migrations/') && !f.endsWith('.sql')) continue
    try {
      if (migracaoEhAditiva(readFileSync(f, 'utf8'))) out.add(f)
    } catch { /* não leu → não é aditiva-segura → roda tudo */ }
  }
  return out
}

// Modo @pos (ITEM 1): a lista de arquivos é a UNIÃO do lote (git diff BASE..HEAD), gravada pelo workflow em
// ARQUIVOS_FILE (um caminho por linha). Falha ao ler → lista vazia → decidirEscopoPos devolve full (roda tudo).
function arquivosDoLote(): string[] {
  const f = process.env.ARQUIVOS_FILE ?? ''
  if (!f) return []
  try { return readFileSync(f, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean) } catch { return [] }
}

// ── Grafo de import (CEO 09/12 item 2) ───────────────────────────────────────────────────────────────────────────
// Monta, a partir do checkout em disco, um resolvedor que diz quais ENTRADAS de rota (src/app/**) importam
// transitivamente um arquivo compartilhado. Lazy: só lê src/** na 1ª chamada (PR sem compartilhado nem paga o custo).
// Conservador: arquivo fora do grafo → null (roda tudo); alcança nenhuma tela → [] (roda tudo).
const EXT_FONTE = ['.ts', '.tsx']
function listarFontes(dir = 'src', acc: string[] = []): string[] {
  let nomes: string[]
  try { nomes = readdirSync(dir) } catch { return acc }
  for (const nome of nomes) {
    const p = `${dir}/${nome}`
    let ehDir = false
    try { ehDir = statSync(p).isDirectory() } catch { continue }
    if (ehDir) { if (nome !== 'node_modules') listarFontes(p, acc) }
    else if (EXT_FONTE.some((x) => nome.endsWith(x))) acc.push(p)
  }
  return acc
}

// Extrai os specifiers de import/export/require de um arquivo (from '…', import('…'), require('…'), import '…').
function extrairImports(txt: string): string[] {
  const out: string[] = []
  for (const m of txt.matchAll(/\b(?:from|import|require)\s*\(?\s*['"]([^'"]+)['"]/g)) out.push(m[1])
  return out
}

// Resolve um specifier (@/… ou relativo) para um caminho de fonte conhecido; bare module (react, next/…) → null.
function resolverEspec(fromFile: string, spec: string, fontes: Set<string>): string | null {
  let base: string
  if (spec.startsWith('@/')) base = `src/${spec.slice(2)}`
  else if (spec.startsWith('./') || spec.startsWith('../')) base = posix.normalize(posix.join(posix.dirname(fromFile), spec))
  else return null
  for (const cand of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
    if (fontes.has(cand)) return cand
  }
  return null
}

export function construirResolverFs(): ResolverImportadores {
  let importadoPor: Map<string, Set<string>> | null = null
  let fontes: Set<string> | null = null
  const montar = () => {
    const lista = listarFontes()
    fontes = new Set(lista)
    importadoPor = new Map()
    for (const f of lista) {
      let txt = ''
      try { txt = readFileSync(f, 'utf8') } catch { continue }
      for (const spec of extrairImports(txt)) {
        const alvo = resolverEspec(f, spec, fontes)
        if (!alvo) continue
        if (!importadoPor.has(alvo)) importadoPor.set(alvo, new Set())
        importadoPor.get(alvo)!.add(f)
      }
    }
  }
  return (arquivoCompartilhado: string) => {
    if (!importadoPor || !fontes) montar()
    if (!fontes!.has(arquivoCompartilhado)) return null // desconhecido do grafo → dúvida → roda tudo
    const vistos = new Set<string>([arquivoCompartilhado])
    const fila = [arquivoCompartilhado]
    const entradas = new Set<string>()
    while (fila.length) {
      const cur = fila.shift()!
      for (const quemImporta of importadoPor!.get(cur) ?? []) {
        if (/^src\/app\//i.test(quemImporta)) entradas.add(quemImporta)
        if (!vistos.has(quemImporta)) { vistos.add(quemImporta); fila.push(quemImporta) }
      }
    }
    return [...entradas]
  }
}

function main(): void {
  const modoPos = process.env.ESCOPO_MODO === 'pos'
  const arquivos = modoPos ? arquivosDoLote() : arquivosDaPr()
  const specs = listarSpecs()
  const migAditivas = migracoesAditivas(arquivos)
  const resolver = construirResolverFs()
  // Sem conseguir listar as specs localmente → roda tudo (o diretório é o alvo). Nunca pula.
  let d: Escopo
  if (!specs.length) d = { full: true, specs: [], motivo: 'não listei as specs localmente — roda tudo' }
  else d = modoPos ? decidirEscopoPos(arquivos, specs, migAditivas, resolver) : decidirEscopo(arquivos, specs, migAditivas, resolver)
  process.stdout.write(JSON.stringify(d))
}

// roda só como CLI (não quando importado pelo gate check-escopo-aceitacao.ts): exige a barra antes do nome exato
if (process.argv[1] && /\/escopo-aceitacao\.ts$/.test(process.argv[1])) main()
