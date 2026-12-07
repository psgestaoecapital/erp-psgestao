// Conector do sistema de manutenção — sincronizador (provider técnico `produttivo`) · SPEC Eng. Chefe 30/11.
// SÓ LEITURA: lê a API do sistema de manutenção e grava nas tabelas manut_* (modelo canônico). NUNCA escreve de volta
// na API, nunca baixa arquivos (só metadados de anexo), nunca loga token nem e-mail/telefone (LGPD).
//
// Este arquivo cuida só do MUNDO EXTERNO (HTTP, Cofre, banco, rotas). O mapeamento e a máquina de estado da leitura
// incremental RETOMÁVEL POR PÁGINA ficam em nucleo.ts (puro e testado por mock — ver nucleo.test.ts).
//
// Modos (POST JSON):
//   { origem: 'cron' }                → só serviço (fn_manut_conector_dispatch, 7,37 * * * *): empresas devidas.
//   { modo: 'sync', company_id }      → usuário logado com a empresa ("Atualizar agora"; no máx. 1×/min).
//   { modo: 'amostra', company_id }   → só serviço: página 1 de cada recurso, só os NOMES dos campos (nunca valores).
//
// Credencial: 3 chaves no Cofre (erp_credencial provider 'produttivo', escopo 'empresa', chaves 'login',
// 'device_token', 'auth_token'). Lidas por fn_credencial_ler (service_role).

import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"
import { corsHeaders } from "../_shared/cors.ts"
import { sincronizarNucleo, ErroApi, paramsExtrasRecurso, migrarCursor, type Pagina, type EstadoCursor } from "./nucleo.ts"

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } })

const API_BASE = "https://app.produttivo.com.br"
const RITMO_MS = 600            // no máximo 1 requisição a cada 0,6 s (limite da API: 600 req / 5 min)
const MAX_TENTATIVAS = 3        // 429/5xx: espera e tenta de novo
const TIMEOUT_MS = 20_000
const SYNC_MANUAL_MIN_MS = 60_000
// orçamento de tempo por rodada; variável de ambiente SÓ para teste (padrão 120 s). A carga continua na próxima rodada.
const ORCAMENTO_MS = (() => { const v = Number(Deno.env.get("MANUT_ORCAMENTO_MS")); return Number.isFinite(v) && v > 0 ? v : 120_000 })()

function respond(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } })
}

// --- credencial (3 chaves); nenhuma é logada ---
async function lerCredencial(companyId: string): Promise<{ login: string; device: string; token: string } | null> {
  const ler = async (chave: string) => {
    const { data, error } = await admin.rpc("fn_credencial_ler", { p_provider: "produttivo", p_chave: chave, p_escopo: "empresa", p_company_id: companyId })
    return error ? null : ((data as string | null) ?? null)
  }
  const login = (await ler("login"))?.trim()
  const device = (await ler("device_token"))?.trim()
  const token = (await ler("auth_token"))?.trim()
  return login && device && token ? { login, device, token } : null
}

// --- ritmo global (1 req / 0,6 s) ---
let ultimaChamada = 0
async function aguardarRitmo() {
  const espera = RITMO_MS - (Date.now() - ultimaChamada)
  if (espera > 0) await new Promise((r) => setTimeout(r, espera))
  ultimaChamada = Date.now()
}

// GET /<recurso>?page&updated_after&order_type=asc — retry 3× em 429/5xx; 401/403 → erro_auth; 404 → inexistente.
function fazerBuscarPagina(cred: { login: string; device: string; token: string }) {
  const headers = {
    "Content-Type": "application/json", "Accept": "application/json",
    "X-Auth-Login": cred.login, "X-Auth-Register": cred.device, "X-Auth-Token": cred.token,
  }
  return async (recurso: string, page: number, updatedAfter: string | null): Promise<Pagina> => {
    const url = new URL(`${API_BASE}/${recurso}`)
    url.searchParams.set("page", String(page))
    url.searchParams.set("order_type", "asc")
    if (updatedAfter) url.searchParams.set("updated_after", updatedAfter)
    // works/form_fills: inclui as atividades de toda a equipe (não só do dono do token)
    for (const [k, v] of Object.entries(paramsExtrasRecurso(recurso))) url.searchParams.set(k, v)
    for (let tentativa = 1; tentativa <= MAX_TENTATIVAS; tentativa++) {
      await aguardarRitmo()
      let res: Response
      try {
        res = await fetch(url, { method: "GET", headers, signal: AbortSignal.timeout(TIMEOUT_MS) })
      } catch {
        if (tentativa < MAX_TENTATIVAS) { await new Promise((r) => setTimeout(r, 1500 * tentativa)); continue }
        throw new ErroApi("erro", "Não foi possível falar com o sistema de manutenção agora. A próxima leitura tenta de novo.")
      }
      if (res.status === 401 || res.status === 403) throw new ErroApi("erro_auth", "Login/Device Token/Authentication Token do sistema de manutenção não conferem. Revise em Conectores.")
      if (res.status === 404) return { inexistente: true }
      if (res.status === 429 || res.status >= 500) {
        if (tentativa < MAX_TENTATIVAS) { await new Promise((r) => setTimeout(r, 2000 * tentativa)); continue }
        throw new ErroApi("limite", "O sistema de manutenção limitou as consultas agora. A próxima leitura continua de onde parou.")
      }
      if (!res.ok) throw new ErroApi("erro", "O sistema de manutenção recusou a leitura. A próxima leitura tenta de novo.")
      let j: { results?: unknown; meta?: { total_pages?: number } } | null = null
      try { j = await res.json() } catch { /* corpo não-JSON */ }
      const results = Array.isArray(j?.results) ? (j!.results as Record<string, unknown>[]) : []
      const total_pages = Number(j?.meta?.total_pages ?? (results.length ? page : 0))
      return { results, total_pages }
    }
    throw new ErroApi("erro", "O sistema de manutenção não respondeu.")
  }
}

async function gravarStatus(companyId: string, patch: Record<string, unknown>) {
  const agora = new Date().toISOString()
  await admin.from("manut_conector_config").upsert({ company_id: companyId, ultima_sync_em: agora, atualizado_em: agora, ...patch }, { onConflict: "company_id" })
}

async function sincronizarEmpresa(companyId: string, opts: { amostra?: boolean } = {}): Promise<Record<string, unknown>> {
  const cred = await lerCredencial(companyId)
  if (!cred) {
    await gravarStatus(companyId, { ultimo_status: "sem_credencial", ultimo_erro: "Login, Device Token e Authentication Token ainda não cadastrados em Conectores." })
    return { company_id: companyId, ok: false, status: "sem_credencial" }
  }

  const { data: cfg } = await admin.from("manut_conector_config").select("cursor").eq("company_id", companyId).maybeSingle()
  const cursorSalvo: EstadoCursor = ((cfg as { cursor?: EstadoCursor } | null)?.cursor) ?? {}
  // migrarCursor força a recarga única de works/form_fills (include_team_works). Só no sync real — a amostra é
  // leitura pura e não deve mexer no cursor salvo.
  const cursorInicial: EstadoCursor = opts.amostra ? cursorSalvo : migrarCursor(cursorSalvo)
  const buscarPagina = fazerBuscarPagina(cred)

  // tipos (corretiva/preventiva) já conhecidos dos formulários: sem isto, uma rodada que não relê `forms`
  // (retomada ou incremental) deixaria works/work_plans caírem em "outro" e quebraria o BI de manutenção.
  const tiposIniciais: Record<string, string> = {}
  if (!opts.amostra) {
    const { data: formRows } = await admin.from("manut_formulario").select("id_externo, tipo").eq("company_id", companyId).eq("origem", "produttivo")
    for (const f of (formRows ?? []) as { id_externo: string; tipo: string | null }[]) if (f.tipo) tiposIniciais[f.id_externo] = f.tipo
  }

  const r = await sincronizarNucleo({
    cursorInicial, buscarPagina, orcamentoMs: ORCAMENTO_MS, amostra: opts.amostra, agora: () => Date.now(), tiposIniciais,
    gravarLinhas: async (tabela, linhas) => {
      const { error } = await admin.from(tabela).upsert(linhas.map((l) => ({ company_id: companyId, ...l })), { onConflict: "company_id,origem,id_externo" })
      if (error) throw new ErroApi("erro", `Falha ao gravar ${tabela}: ${error.message}`)
    },
  })

  const patch: Record<string, unknown> = { cursor: r.cursor, contagens: r.contagens, ultimo_status: r.status, ultimo_erro: r.erro ?? null }
  if (r.status === "ok") patch.ultima_sync_ok_em = new Date().toISOString()
  if (r.amostra_campos) patch.amostra_campos = r.amostra_campos
  await gravarStatus(companyId, patch)
  return { company_id: companyId, ok: r.status === "ok", status: r.status, contagens: r.contagens, carga_completa: r.carga_completa }
}

function papelDoToken(authHeader: string): string | null {
  try {
    const payload = authHeader.replace(/^Bearer\s+/i, "").split(".")[1]
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")))
    return typeof json.role === "string" ? json.role : null
  } catch { return null }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders })
  if (req.method !== "POST") return respond(405, { ok: false, erro: "metodo_nao_permitido" })

  const auth = req.headers.get("Authorization") ?? ""
  let body: Record<string, unknown> = {}
  try { body = await req.json() } catch { /* vazio */ }
  const ehServico = auth === `Bearer ${SERVICE_KEY}` || papelDoToken(auth) === "service_role"

  // ---- agenda (cron): todas as empresas devidas ----
  if (body.origem === "cron") {
    if (!ehServico) return respond(403, { ok: false, erro: "somente_servico" })
    const { data, error } = await admin.rpc("fn_manut_conector_empresas_devidas")
    if (error) return respond(500, { ok: false, erro: "falha_ao_listar_empresas" })
    const resultados: unknown[] = []
    for (const r of (data ?? []) as { company_id: string }[]) resultados.push(await sincronizarEmpresa(r.company_id))
    return respond(200, { ok: true, empresas: resultados.length, resultados })
  }

  // ---- amostra: só serviço ----
  if (body.modo === "amostra") {
    if (!ehServico) return respond(403, { ok: false, erro: "somente_servico" })
    const companyId = String(body.company_id ?? "")
    if (!/^[0-9a-f-]{36}$/i.test(companyId)) return respond(400, { ok: false, erro: "informe company_id" })
    return respond(200, await sincronizarEmpresa(companyId, { amostra: true }))
  }

  // ---- usuário logado: "Atualizar agora" ----
  const companyId = String(body.company_id ?? "")
  if (!/^[0-9a-f-]{36}$/i.test(companyId)) return respond(400, { ok: false, erro: "Escolha uma empresa." })
  // confere o acesso COMO o usuário (a porta fn_manut_conector_status levanta 42501 sem acesso à empresa)
  const user = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false }, global: { headers: { Authorization: auth } } })
  const { data: st, error: stErr } = await user.rpc("fn_manut_conector_status", { p_company_id: companyId })
  if (stErr || !st) return respond(403, { ok: false, erro: "Sem acesso a esta empresa." })

  if (body.modo === "sync") {
    const ultima = (st as { ultima_sync_em?: string | null }).ultima_sync_em
    if (ultima && Date.now() - Date.parse(ultima) < SYNC_MANUAL_MIN_MS) return respond(200, { ok: true, pulado: true })
    return respond(200, await sincronizarEmpresa(companyId))
  }
  return respond(400, { ok: false, erro: "modo_invalido" })
})
