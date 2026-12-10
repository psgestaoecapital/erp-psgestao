// Revenda R1b · suporte às jornadas: ambiente, DB via service_role (asserção no banco) e sessão do bot.
// Nunca usar em produção de cliente — só a empresa de DEMONSTRAÇÃO (is_demo). O service_role fica no
// runner (GitHub Actions secrets), jamais no navegador.

import { createClient } from '@supabase/supabase-js'

export const DEMO_REVENDA = 'b0700000-0000-4000-a000-000000000003'

export const BASE_URL = process.env.PROD_BASE_URL || 'https://erp-psgestao.vercel.app'
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || ''
export const BOT_EMAIL = process.env.PLAYWRIGHT_USER_EMAIL || ''
export const BOT_PASSWORD = process.env.PLAYWRIGHT_USER_PASSWORD || ''

export function exigirEnv(): void {
  const faltando = [
    ['SUPABASE_URL', SUPABASE_URL], ['SUPABASE_SERVICE_ROLE_KEY', SERVICE_KEY],
    ['NEXT_PUBLIC_SUPABASE_ANON_KEY', ANON_KEY],
    ['PLAYWRIGHT_USER_EMAIL', BOT_EMAIL], ['PLAYWRIGHT_USER_PASSWORD', BOT_PASSWORD],
  ].filter(([, v]) => !v).map(([k]) => k)
  if (faltando.length) throw new Error('Faltam variáveis de ambiente: ' + faltando.join(', '))
}

export function projectRef(): string {
  return SUPABASE_URL.replace('https://', '').split('.')[0]
}
// Ref do projeto de PRODUÇÃO. Isolamento (Pilar 2): specs de aceitação que ESCREVEM em tabela GLOBAL sem isolamento
// por empresa (ex.: erp_agente_mensagem, a caixa dos agentes) NUNCA podem gravar contra a produção com o service_role.
// Elas pulam quando IS_PROD (test.skip(IS_PROD, ...)) e provam só no banco de testes da vaga. Incidente 13/10: um envio
// sem essa guarda soterrou a caixa real do gilberto-chamados/andre-code com 2.922 mensagens de teste.
export const PROD_REF = 'horsymhsinqcimflrtjo'
export const IS_PROD = projectRef() === PROD_REF
export function storageKey(): string {
  return `sb-${projectRef()}-auth-token`
}

// ── DB via service_role (só asserção/preparo de estado, sempre na empresa demo) ──────────────────────
const rest = () => ({
  url: SUPABASE_URL,
  headers: {
    apikey: SERVICE_KEY,
    Authorization: `Bearer ${SERVICE_KEY}`,
    'Content-Type': 'application/json',
  } as Record<string, string>,
})

export async function dbSelect<T = Record<string, unknown>>(
  tabela: string, query: string,
): Promise<T[]> {
  const { url, headers } = rest()
  const resp = await fetch(`${url}/rest/v1/${tabela}?${query}`, { headers })
  if (!resp.ok) throw new Error(`select ${tabela} falhou: ${resp.status} ${await resp.text()}`)
  return (await resp.json()) as T[]
}

export async function dbPatch(tabela: string, query: string, body: Record<string, unknown>): Promise<void> {
  const { url, headers } = rest()
  const resp = await fetch(`${url}/rest/v1/${tabela}?${query}`, {
    method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify(body),
  })
  if (!resp.ok) throw new Error(`patch ${tabela} falhou: ${resp.status} ${await resp.text()}`)
}

export async function dbInsert<T = Record<string, unknown>>(tabela: string, body: Record<string, unknown>): Promise<T> {
  const { url, headers } = rest()
  const resp = await fetch(`${url}/rest/v1/${tabela}`, {
    method: 'POST', headers: { ...headers, Prefer: 'return=representation' }, body: JSON.stringify(body),
  })
  if (!resp.ok) throw new Error(`insert ${tabela} falhou: ${resp.status} ${await resp.text()}`)
  return ((await resp.json()) as T[])[0]
}

export async function dbInsertMany(tabela: string, linhas: Record<string, unknown>[]): Promise<void> {
  const { url, headers } = rest()
  const resp = await fetch(`${url}/rest/v1/${tabela}`, {
    method: 'POST', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify(linhas),
  })
  if (!resp.ok) throw new Error(`insert em lote ${tabela} falhou: ${resp.status} ${await resp.text()}`)
}

export async function dbDelete(tabela: string, query: string): Promise<void> {
  const { url, headers } = rest()
  const resp = await fetch(`${url}/rest/v1/${tabela}?${query}`, {
    method: 'DELETE', headers: { ...headers, Prefer: 'return=minimal' },
  })
  if (!resp.ok) throw new Error(`delete ${tabela} falhou: ${resp.status} ${await resp.text()}`)
}

export async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { url, headers } = rest()
  const resp = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers, body: JSON.stringify(args),
  })
  if (!resp.ok) throw new Error(`rpc ${fn} falhou: ${resp.status} ${await resp.text()}`)
  return (await resp.json()) as T
}

// RD-78 · trava da demo (fn_e2e_trava_pegar/soltar, lease com validade). Suítes diferentes (aceitação do
// preview, juiz pós-merge, pós-migration) usam a MESMA empresa demo; sem exclusão mútua uma limpa a galeria /
// reseta a demo no meio da outra (26/09 13:12: runs 36244034978 × 36244291934, teste A caiu nos dois).
const TRAVA_DEMO = 'demo-revenda'
export function donoTrava(): string {
  return runUrl() ?? `local-${process.pid}-${Date.now()}`
}
// Espera máxima pela trava: TRAVA_DEMO_ESPERA_MIN (workflow) ou 20 min. Com várias PRs na fila da mesma demo, 20 min
// não bastava e a suíte desistia ANTES de rodar qualquer teste (27/09: 4 vermelhos falsos, 1 deles no veredito de produção).
const ESPERA_TRAVA_MS = (Number(process.env.TRAVA_DEMO_ESPERA_MIN) > 0 ? Number(process.env.TRAVA_DEMO_ESPERA_MIN) : 20) * 60_000
export async function pegarTravaDemo(dono: string, esperaMaxMs = ESPERA_TRAVA_MS): Promise<'pega' | 'sem-rpc'> {
  const inicio = Date.now()
  for (let i = 1; ; i++) {
    try {
      const r = await rpc<{ ok: boolean; dono: string; expira_em: string }>('fn_e2e_trava_pegar', { p_nome: TRAVA_DEMO, p_dono: dono, p_ttl_s: 1500 })
      if (r.ok) return 'pega'
      console.log(`[trava-demo] tentativa ${i}: em uso por ${r.dono} (até ${r.expira_em}) — esperando…`)
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      // migration ainda não aplicada (PR que a introduz): não trava a suíte — segue sem exclusão, com aviso
      if (/PGRST202|Could not find the function/i.test(m)) { console.warn('[trava-demo] fn_e2e_trava_pegar não existe ainda — seguindo SEM trava'); return 'sem-rpc' }
      // falha transitória do Supabase (520/502/503/504, PGRST002 "schema cache" logo após um deploy de migration):
      // não é motivo para derrubar a suíte — espera e tenta de novo dentro do mesmo prazo da trava.
      if (!/falhou: 5\d\d\b|PGRST002/.test(m)) throw e
      console.warn(`[trava-demo] tentativa ${i}: erro transitório do banco (${m.slice(0, 120)}) — tentando de novo…`)
    }
    if (Date.now() - inicio > esperaMaxMs) throw new Error(`[trava-demo] demo ocupada há mais de ${Math.round(esperaMaxMs / 60000)} min — não rodo em cima de outra suíte`)
    await new Promise((res) => setTimeout(res, 10_000))
  }
}
// @pos EM PARALELO POR DEMO (Eng. Chefe 09/12, decisão c; atrás de POS_PARALELO_ATIVO): cada RAIA (processo Playwright
// próprio) segura também a trava `demo:<id>` de CADA DEMO dela — duas raias nunca usam a mesma DEMO ao mesmo tempo, nem
// se o particionamento errar. Mesmo RPC da trava da suíte (fn_e2e_trava_pegar/soltar, lease com validade), sem migration.
// Dono = dono da suíte + "#raia-<n>" (a trava global da suíte é reentrante pelo dono — todas as raias do run a dividem).
export const DEMOS_CONHECIDAS = ['01', '02', '03', '04', '05', '06', '07', '08', '09'].map((n) => `b0700000-0000-4000-a000-0000000000${n}`)
export const travaDaDemo = (id: string) => `demo:${id}`
export async function pegarTravasDaRaia(demos: string[], dono: string, esperaMaxMs = ESPERA_TRAVA_MS): Promise<void> {
  for (const id of [...demos].sort()) {   // ordem fixa: sem impasse entre raias
    const inicio = Date.now()
    for (let i = 1; ; i++) {
      const r = await rpc<{ ok: boolean; dono: string; expira_em: string }>('fn_e2e_trava_pegar', { p_nome: travaDaDemo(id), p_dono: dono, p_ttl_s: 1500 })
      if (r.ok) { console.log(`[trava-demo] ${travaDaDemo(id)} pega por ${dono}`); break }
      console.log(`[trava-demo] ${travaDaDemo(id)} tentativa ${i}: em uso por ${r.dono} — esperando…`)
      if (Date.now() - inicio > esperaMaxMs) throw new Error(`[trava-demo] ${travaDaDemo(id)} ocupada há mais de ${Math.round(esperaMaxMs / 60000)} min`)
      await new Promise((res) => setTimeout(res, 5_000))
    }
  }
}
export async function soltarTravasDaRaia(demos: string[], dono: string): Promise<void> {
  for (const id of demos) {
    try { await rpc('fn_e2e_trava_soltar', { p_nome: travaDaDemo(id), p_dono: dono }) }
    catch (e) { console.warn(`[trava-demo] ${travaDaDemo(id)} não soltou (expira sozinha):`, e instanceof Error ? e.message : String(e)) }
  }
}
export const raiaAtual = (): string => process.env.POS_RAIA || ''
export const demosDaRaia = (): string[] => (process.env.POS_RAIA_DEMOS || '').split(/[\s,]+/).filter(Boolean)
export const donoDaRaia = (): string => `${donoTrava()}#raia-${raiaAtual()}`

export async function soltarTravaDemo(dono: string): Promise<void> {
  try { await rpc('fn_e2e_trava_soltar', { p_nome: TRAVA_DEMO, p_dono: dono }) }
  catch (e) { console.warn('[trava-demo] não soltou (expira sozinha):', e instanceof Error ? e.message : String(e)) }
}

// Purga durável do lixo de E2E nas demos (CEO 22/10): obras/centros marcados E2E que ficaram ativos porque um run
// cancelado/timeout pulou o afterAll. Rodada no passo "sempre" (e2e-trava-soltar), zera a acumulação antes que
// estoure o limite de 1000 linhas do PostgREST (dropdown "Centro de custo / obra"). Nunca derruba o run se falhar.
export async function purgarLeftoversDemo(): Promise<void> {
  try {
    const r = await rpc<{ centros_desativados?: number; obras_canceladas?: number }>('fn_e2e_purgar_leftovers_demo', {})
    console.log(`[purga-e2e] centros desativados: ${r?.centros_desativados ?? 0} · obras canceladas: ${r?.obras_canceladas ?? 0}`)
  } catch (e) { console.warn('[purga-e2e] não purgou (segue):', e instanceof Error ? e.message : String(e)) }
}

// Purga durável do lixo de E2E em erp_receber das demos (PDCA GE 13/11, tarefas 0c3345df/26111304).
// PROBLEMA (provado RD-38 no banco prod, DEMO Comércio GE b0700000-...-0004): 30 mil+ títulos de teste
// "Contas500 antigo/pendente" (e poucos "Aceitação #…/achado") vivos em erp_receber. Os specs que os criam
// (caminho-contas-mais-de-500-titulos, kgf-*, cartao-repasse-*) JÁ limpam por soft-delete no afterAll — mas o
// afterAll NÃO roda quando o run é CANCELADO/estoura timeout (o que acontece muito na esteira contínua), e aí
// 520+ linhas vazam por run. Como a tabela tem a trava BEFORE DELETE trg_bloqueia_delete_fisico (RD-30), a
// purga TAMBÉM é por SOFT-DELETE (dbPatch deleted_at) — UPDATE passa pela RLS e não dispara a trava.
// Roda no passo "sempre" (e2e-trava-soltar), que executa até em cancel/timeout: estanca o vazamento dos runs
// interrompidos E, rodada a rodada, zera o acúmulo histórico (idempotente: só pega deleted_at IS NULL).
// Marcadores DEDICADOS e2e, inconfundíveis — nunca casam os ~37 recebíveis reais da DEMO (conferido RD-38).
// Nunca lança: a purga é higiene, não pode derrubar o run.
const DEMO_COMERCIO = 'b0700000-0000-4000-a000-000000000004'
const DEMOS_PURGA = [DEMO_REVENDA, DEMO_COMERCIO]
// Os marcadores DEDICADOS e2e de erp_receber (Contas500 *, Aceitação #*/achado *, Regressão achado B *,
// Aceitação baixa por banco *, Aceitação unificar *, Caminho receber */conciliação *, Pedido MED-*) agora vivem
// SERVER-SIDE na função fn_e2e_purgar_receber_demo (migration 20261120013245) — ver purgarReceberDemo abaixo.
// PDCA GE 18/11 (0c3345df/26111304): a varredura marcador-a-marcador por PATCH do PostgREST fazia UM update cobrindo
// TODAS as linhas de um marcador. O marcador "Contas500 *" casa ~30 mil títulos vivos e o PATCH único estourava o
// timeout do pooler/PostgREST — erro engolido no catch, o lixo grande NUNCA drenava (ficava parado em ~30,3k). A purga
// virou SERVER-SIDE (fn_e2e_purgar_receber_demo): uma RPC só, soft-delete set-based em lotes de 5000 no banco, sem o
// round-trip gigante. Mesmos marcadores e2e (agora dentro da função, provados RD-38: 0 falso-positivo legítimo).
export async function purgarReceberDemo(): Promise<void> {
  try {
    const r = await rpc<{ receber_soft_deletados?: number }>('fn_e2e_purgar_receber_demo', {})
    console.log(`[purga-receber] títulos e2e soft-deletados: ${r?.receber_soft_deletados ?? 0}`)
  } catch (e) {
    console.warn('[purga-receber] não purgou (segue):', e instanceof Error ? e.message : String(e))
  }
}

// Purga durável do lixo de E2E em erp_produtos das demos (PDCA GE 14/11, tarefas 0c3345df/26111304).
// PROBLEMA (provado RD-38 no banco prod, DEMO Comércio GE b0700000-...-0004): ~20 mil produtos de teste
// vivos poluem /cadastros/produtos (RD-98 "listas só da empresa"). Os specs que os criam deveriam limpar no
// afterAll, mas ele NÃO roda quando o run é cancelado/estoura timeout (igual ao caso de erp_receber), e aí os
// produtos vazam. erp_produtos NÃO tem a trava RD-30, mas a purga é por SOFT-DELETE (dbPatch deleted_at) para
// não quebrar referência de títulos/NF-e que apontem para o produto. Roda no passo "sempre" (e2e-trava-soltar).
// Marcador DEDICADO e2e, inconfundível: prefixo "E2E " — nenhum produto real da DEMO começa com isso
// (conferido RD-38: 10.038 linhas "E2E *", nenhuma legítima). Os demais rótulos de teste ("… teste <código>")
// ficam para uma auditoria de marcador dedicada (risco de casar palavra "teste" de produto real).
// Idempotente (só pega deleted_at IS NULL). Nunca lança: a purga é higiene, não pode derrubar o run.
const MARCADORES_PRODUTOS_E2E = ['E2E *']
export async function purgarProdutosDemo(): Promise<void> {
  const agora = new Date().toISOString()
  let total = 0
  for (const company of DEMOS_PURGA) {
    for (const marca of MARCADORES_PRODUTOS_E2E) {
      try {
        const vivos = await dbSelect<{ id: string }>(
          'erp_produtos',
          `company_id=eq.${company}&deleted_at=is.null&nome=like.${encodeURIComponent(marca)}&select=id&limit=1`,
        )
        if (!vivos.length) continue
        await dbPatch(
          'erp_produtos',
          `company_id=eq.${company}&deleted_at=is.null&nome=like.${encodeURIComponent(marca)}`,
          { deleted_at: agora },
        )
        total++
      } catch (e) {
        console.warn(`[purga-produtos] ${company}/${marca} falhou (segue):`, e instanceof Error ? e.message : String(e))
      }
    }
  }
  console.log(`[purga-produtos] marcadores soft-deletados: ${total} (de ${DEMOS_PURGA.length * MARCADORES_PRODUTOS_E2E.length} varreduras)`)
}

// Purga durável do lixo de E2E em erp_orcamentos das demos (PDCA GE 14/11, tarefas 0c3345df/26111304).
// PROBLEMA (provado RD-38 no banco prod, DEMO Comércio GE b0700000-...-0004): ~1,4 mil orçamentos de teste
// vivos soterram o kanban de /dashboard/commerce/otc (Order-to-Cash) e a lista de orçamentos. O spec que os cria
// deveria limpar no afterAll, que NÃO roda em cancel/timeout do run (igual a erp_receber/erp_produtos), e aí vazam.
// erp_orcamentos tem deleted_at/deleted_by (exclusão do app é soft) — a purga é por SOFT-DELETE (dbPatch deleted_at),
// que passa pela RLS e NÃO dispara o trigger trg_orcamento_gera_obra (só reage a mudança de status, não de deleted_at).
// Marcador DEDICADO e2e, inconfundível: cliente_nome "Cliente Aceitação <N>" — o MESMO marcador "Aceitação" já usado
// na purga de erp_receber. Conferido RD-38 (14/11): 1.380 vivos casam, 0 orçamentos reais (todos têm numero "A<N>-*"
// gerado pelo spec; os reais são "ORC-2026-*", cliente comum). Idempotente (só pega deleted_at IS NULL). Nunca lança.
const MARCADORES_ORCAMENTOS_E2E = ['Cliente Aceitação *']
export async function purgarOrcamentosDemo(): Promise<void> {
  const agora = new Date().toISOString()
  let total = 0
  for (const company of DEMOS_PURGA) {
    for (const marca of MARCADORES_ORCAMENTOS_E2E) {
      try {
        const vivos = await dbSelect<{ id: string }>(
          'erp_orcamentos',
          `company_id=eq.${company}&deleted_at=is.null&cliente_nome=like.${encodeURIComponent(marca)}&select=id&limit=1`,
        )
        if (!vivos.length) continue
        await dbPatch(
          'erp_orcamentos',
          `company_id=eq.${company}&deleted_at=is.null&cliente_nome=like.${encodeURIComponent(marca)}`,
          { deleted_at: agora },
        )
        total++
      } catch (e) {
        console.warn(`[purga-orcamentos] ${company}/${marca} falhou (segue):`, e instanceof Error ? e.message : String(e))
      }
    }
  }
  console.log(`[purga-orcamentos] marcadores soft-deletados: ${total} (de ${DEMOS_PURGA.length * MARCADORES_ORCAMENTOS_E2E.length} varreduras)`)
}

// Reset da demo ao FIM da suíte (a demo pode ser mexida à vontade e volta ao seed).
export async function resetarDemo(): Promise<void> {
  await rpc('fn_demo_reset', { p_company_id: DEMO_REVENDA })
}

// RD-78 · ONDE a jornada rodou. Só o host canônico é 'producao'; qualquer outro *.vercel.app é 'preview'
// (fail-safe: host desconhecido nunca vira produção). JORNADA_HOST_PRODUCAO permite trocar o canônico.
export type Ambiente = 'producao' | 'preview' | 'local'
export function ambienteDaBase(base: string = BASE_URL): Ambiente {
  const host = new URL(base).host
  const canonico = process.env.JORNADA_HOST_PRODUCAO || 'erp-psgestao.vercel.app'
  if (host === canonico) return 'producao'
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return 'local'
  return 'preview'
}

// RD-78 · QUAL build está no ar: /sw.js é gerado com o cache "ps-shell-<VERCEL_GIT_COMMIT_SHA>" (src/app/sw.js).
// Público, sem sessão. Falhou → null (desconhecido), nunca um SHA inventado.
export async function shaServido(origem: string = new URL(BASE_URL).origin): Promise<string | null> {
  try {
    const r = await fetch(`${origem}/sw.js`, { cache: 'no-store' })
    if (!r.ok) return null
    const m = (await r.text()).match(/ps-shell-([0-9a-f]{7,40})/)
    return m ? m[1] : null
  } catch { return null }
}

function runUrl(): string | null {
  const { GITHUB_SERVER_URL: s, GITHUB_REPOSITORY: r, GITHUB_RUN_ID: id } = process.env
  return s && r && id ? `${s}/${r}/actions/runs/${id}` : null
}

// R1 item 1c · grava o resultado da jornada (verde/vermelho) em gold_jornada_resultado. A jornada VERDE
// prova o requisito mapeado (jornada_requisito) e prevalece sobre a foto do juiz (fn_blueprint_cobertura) —
// desde o RD-78, SÓ quando ambiente = 'producao'. Grava também o build servido, a URL e o link do run.
// Nunca lança: o registro é observabilidade, não pode derrubar a suíte.
export async function registrarJornada(jornada: string, status: 'verde' | 'vermelho', detalhe?: string): Promise<void> {
  try {
    await rpc('fn_jornada_registrar_resultado', {
      p_jornada: jornada, p_status: status, p_detalhe: detalhe ?? null, p_vertical: 'revenda_veiculos',
      p_ambiente: ambienteDaBase(), p_commit_sha: process.env.JORNADA_APP_SHA ?? null,
      p_base_url: BASE_URL, p_run_url: runUrl(),
    })
  } catch (e) {
    console.error(`[jornada ${jornada}] não gravou resultado (${status}):`, e instanceof Error ? e.message : String(e))
  }
}

// id do veículo da demo pelo modelo (robusto a mudança de id).
export async function veiculoIdPorModelo(modelo: string): Promise<string> {
  const rows = await dbSelect<{ id: string }>('veic_veiculo',
    `company_id=eq.${DEMO_REVENDA}&modelo=eq.${encodeURIComponent(modelo)}&deleted_at=is.null&select=id&limit=1`)
  if (!rows.length) throw new Error(`veículo demo "${modelo}" não encontrado`)
  return rows[0].id
}

// ── Sessão do bot (mesmo login real da tela) → payload p/ localStorage sb-<ref>-auth-token ────────────
// Uma sessão por processo (reaproveitada entre specs/chamadas): login a cada chamada estourava o rate limit do Auth.
let sessaoCache: { payload: string; expiraEm: number } | null = null
export async function obterSessionPayload(): Promise<string> {
  if (sessaoCache && sessaoCache.expiraEm - 120 > Date.now() / 1000) return sessaoCache.payload
  const payload = await entrarComoBot()
  const exp = (JSON.parse(payload) as { expires_at?: number }).expires_at ?? 0
  sessaoCache = { payload, expiraEm: exp }
  return payload
}

async function entrarComoBot(): Promise<string> {
  const authClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
  const { data, error } = await authClient.auth.signInWithPassword({ email: BOT_EMAIL, password: BOT_PASSWORD })
  if (error || !data?.session) throw new Error(`login do bot falhou: ${error?.message || 'sem session'}`)
  const s = data.session
  return JSON.stringify({
    access_token: s.access_token, refresh_token: s.refresh_token, expires_in: s.expires_in,
    expires_at: s.expires_at, token_type: s.token_type, user: s.user,
    provider_token: null, provider_refresh_token: null,
  })
}

// RPC como o robô (JWT real, auth.uid() preenchido) — para funções com guarda de acesso, que recusam service_role.
export async function rpcComoRobo<T = unknown>(fn: string, args: Record<string, unknown>): Promise<{ status: number; corpo: T | null; texto: string }> {
  const token = (JSON.parse(await obterSessionPayload()) as { access_token: string }).access_token
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  })
  const texto = await r.text()
  let corpo: T | null = null
  try { corpo = texto ? (JSON.parse(texto) as T) : null } catch { /* corpo não-JSON: fica só o texto */ }
  return { status: r.status, corpo, texto }
}
