// Conector do sistema de manutenção — sincronizador (provider técnico `produttivo`) · SPEC Eng. Chefe 30/11.
// SÓ LEITURA: lê a API do sistema de manutenção e grava nas tabelas manut_* (modelo canônico). NUNCA escreve de volta
// na API, nunca baixa arquivos (só metadados de anexo), nunca loga token nem e-mail/telefone (LGPD).
//
// Modos (POST JSON):
//   { origem: 'cron' }                → só conexão de serviço (fn_manut_conector_dispatch, 7,37 * * * *). Sincroniza
//                                       as empresas devidas pela SUA cadência (manut_conector_config.cadencia_min=30).
//   { modo: 'sync', company_id }      → usuário logado com a empresa ("Atualizar agora"; no máx. 1×/min).
//   { modo: 'amostra', company_id }   → só serviço: busca a página 1 de cada recurso e grava em
//                                       manut_conector_config.amostra_campos APENAS os NOMES dos campos (nunca valores),
//                                       para o Eng. Chefe conferir o mapeamento.
//
// Credencial: 3 chaves no Cofre (erp_credencial provider 'produttivo', escopo 'empresa', chaves 'login',
// 'device_token', 'auth_token'; cadastradas pela tela de Conectores). Lidas por fn_credencial_ler (service_role).

import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"
import { corsHeaders } from "../_shared/cors.ts"

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } })

const API_BASE = "https://app.produttivo.com.br"
const RITMO_MS = 600            // no máximo 1 requisição a cada 0,6 s (limite da API: 600 req / 5 min)
const ORCAMENTO_MS = 120_000    // orçamento de tempo por execução; ao estourar, salva o cursor e para
const MAX_TENTATIVAS = 3        // 429/5xx: espera e tenta de novo
const TIMEOUT_MS = 20_000
const SYNC_MANUAL_MIN_MS = 60_000
const CURSOR_FOLGA_MS = 5 * 60_000   // cursor = maior updated_at visto − 5 min (folga)
const PAGINAS_MAX = 2000             // trava de segurança

function respond(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } })
}

// Erro já traduzido para o usuário + sinalização do status a gravar.
class ErroApi extends Error {
  constructor(public status: "erro_auth" | "limite" | "erro", msg: string) { super(msg) }
}

// --- leitores defensivos (campo ausente = null; nunca quebram a rodada) ---
const sText = (v: unknown): string | null => (typeof v === "string" && v.length ? v : (typeof v === "number" ? String(v) : null))
const sNum = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : (Number.isFinite(Number(v)) ? Number(v) : null))
const sInt = (v: unknown): number | null => { const n = sNum(v); return n === null ? null : Math.trunc(n) }
const sBool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : (v === "true" ? true : v === "false" ? false : null))
const sIso = (v: unknown): string | null => { const t = typeof v === "string" || typeof v === "number" ? Date.parse(String(v)) : NaN; return Number.isFinite(t) ? new Date(t).toISOString() : null }
const sArr = (v: unknown): string[] | null => (Array.isArray(v) ? v.map((x) => String(x)) : null)
function pega(o: Record<string, unknown>, ...ks: string[]): unknown { for (const k of ks) if (o[k] !== undefined && o[k] !== null) return o[k]; return null }

function tipoManutencao(nome: string | null): "corretiva" | "preventiva" | "outro" | null {
  if (!nome) return null
  if (/corretiv/i.test(nome)) return "corretiva"
  if (/preventiv/i.test(nome)) return "preventiva"
  return "outro"
}
function statusCanonico(s: string | null): "aberta" | "em_andamento" | "finalizada" | "revisada" | "cancelada" {
  switch ((s ?? "").toLowerCase()) {
    case "finished": return "finalizada"
    case "started": return "em_andamento"
    case "reviewed": return "revisada"
    case "canceled": case "cancelled": return "cancelada"
    default: return "aberta"
  }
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

type Pagina = { results: Record<string, unknown>[]; total_pages: number } | { inexistente: true }

// GET /<recurso>?page&updated_after&order_type=asc — retry 3× em 429/5xx; 401/403 → erro_auth; 404 → inexistente.
async function chamarPagina(recurso: string, cred: { login: string; device: string; token: string }, page: number, updatedAfter: string | null): Promise<Pagina> {
  const url = new URL(`${API_BASE}/${recurso}`)
  url.searchParams.set("page", String(page))
  url.searchParams.set("order_type", "asc")
  if (updatedAfter) url.searchParams.set("updated_after", updatedAfter)
  const headers = {
    "Content-Type": "application/json", "Accept": "application/json",
    "X-Auth-Login": cred.login, "X-Auth-Register": cred.device, "X-Auth-Token": cred.token,
  }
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

// --- mapeamento recurso → tabela + linha (defensivo). company_id/origem são fixados pelo servidor. ---
type Mapper = (o: Record<string, unknown>, ctx: Ctx) => Record<string, unknown> | null
type Ctx = { companyId: string; tiposPorForm: Map<string, string> }

function mapResourcePlace(o: Record<string, unknown>, ctx: Ctx) {
  const id = sText(pega(o, "id"))
  if (!id) return null
  return { company_id: ctx.companyId, id_externo: id, pai_id_externo: sText(pega(o, "parent_id", "parent_place_id", "parent")),
    nome: sText(pega(o, "name", "title")), caminho: sText(pega(o, "path", "full_path", "tree_path", "name")),
    endereco: sText(pega(o, "address", "location")), ativo: sBool(pega(o, "active", "enabled")),
    atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
function mapForm(o: Record<string, unknown>, ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  const nome = sText(pega(o, "name", "title")); const tipo = tipoManutencao(nome)
  if (tipo) ctx.tiposPorForm.set(id, tipo)
  return { company_id: ctx.companyId, id_externo: id, nome, tipo, atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
function mapMembro(o: Record<string, unknown>, ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  const t = (sText(pega(o, "type", "role", "kind")) ?? "").toLowerCase()
  const tipo = t.includes("admin") ? "administrador" : (t ? "membro" : null)
  // LGPD: não lê e-mail nem telefone
  return { company_id: ctx.companyId, id_externo: id, nome: sText(pega(o, "name", "full_name")), tipo, ativo: sBool(pega(o, "active", "enabled")),
    atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
function mapServico(o: Record<string, unknown>, ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  return { company_id: ctx.companyId, id_externo: id, codigo: sText(pega(o, "code", "codigo")), nome: sText(pega(o, "name", "title")),
    preco: sNum(pega(o, "price", "value", "preco")), atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
function mapPeca(o: Record<string, unknown>, ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  return { company_id: ctx.companyId, id_externo: id, codigo: sText(pega(o, "code", "codigo")), nome: sText(pega(o, "name", "title")),
    preco: sNum(pega(o, "price", "value", "preco")), atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
function mapWork(o: Record<string, unknown>, ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  const formId = sText(pega(o, "form_id", "formulario_id"))
  const titulo = sText(pega(o, "title", "name"))
  const tipo = (formId && ctx.tiposPorForm.get(formId)) ?? tipoManutencao(titulo)
  return { company_id: ctx.companyId, id_externo: id, numero: sInt(pega(o, "work_number", "number")), titulo,
    formulario_id_externo: formId, tipo, status_origem: sText(pega(o, "status")), status: statusCanonico(sText(pega(o, "status"))),
    ativo_id_externo: sText(pega(o, "resource_place_id", "resource_place")), responsaveis_id_externo: sArr(pega(o, "account_member_ids", "member_ids")),
    planejado_inicio: sIso(pega(o, "start_time")), planejado_fim: sIso(pega(o, "end_time")),
    iniciada_em: sIso(pega(o, "updated_status_to_started_at")), finalizada_em: sIso(pega(o, "updated_status_to_finished_at")),
    revisada_em: sIso(pega(o, "updated_status_to_reviewed_at")), cancelada_em: sIso(pega(o, "updated_status_to_canceled_at")),
    criada_externo_em: sIso(pega(o, "created_at")), recorrente: pega(o, "repeat_periodicity") != null || sBool(pega(o, "recurrent")) === true,
    detalhes: sText(pega(o, "details", "description")), atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
function mapFormFill(o: Record<string, unknown>, ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  const respostas = (pega(o, "answers", "fields", "items") as unknown) ?? o
  return { company_id: ctx.companyId, id_externo: id, ordem_id_externo: sText(pega(o, "work_id")), formulario_id_externo: sText(pega(o, "form_id")),
    numero: sInt(pega(o, "number", "work_number")), titulo: sText(pega(o, "title", "name")), pontuacao: sNum(pega(o, "score", "pontuacao")),
    membro_id_externo: sText(pega(o, "account_member_id", "member_id")), preenchido_em: sIso(pega(o, "filled_at", "finished_at", "created_at")),
    respostas, atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
function mapAnexo(o: Record<string, unknown>, ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  return { company_id: ctx.companyId, id_externo: id, ordem_id_externo: sText(pega(o, "work_id")), execucao_id_externo: sText(pega(o, "form_fill_id")),
    nome: sText(pega(o, "name", "filename", "file_name")), tipo: sText(pega(o, "type", "content_type", "mime_type")),
    url: sText(pega(o, "url", "file_url", "download_url")), atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
function mapTicket(o: Record<string, unknown>, ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  // só o NOME do solicitante (string); nunca telefone
  const solic = pega(o, "requester_name", "requester")
  const solicitante = typeof solic === "string" ? solic : (solic && typeof solic === "object" ? sText((solic as Record<string, unknown>).name) : null)
  return { company_id: ctx.companyId, id_externo: id, numero: sInt(pega(o, "number", "ticket_number")), titulo: sText(pega(o, "title", "subject")),
    descricao: sText(pega(o, "description")), prioridade: sText(pega(o, "priority")), categoria: sText(pega(o, "category")),
    status: sText(pega(o, "status")), ativo_id_externo: sText(pega(o, "resource_place_id")), solicitante_nome: solicitante,
    aberto_em: sIso(pega(o, "created_at", "opened_at")), atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
// Planos (recorrentes) entram em manut_ordem com recorrente=true e id prefixado para não colidir com /works.
function mapWorkPlan(o: Record<string, unknown>, ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  const formId = sText(pega(o, "form_id"))
  const titulo = sText(pega(o, "title", "name"))
  return { company_id: ctx.companyId, id_externo: `plan:${id}`, titulo, formulario_id_externo: formId,
    tipo: (formId && ctx.tiposPorForm.get(formId)) ?? tipoManutencao(titulo), ativo_id_externo: sText(pega(o, "resource_place_id")),
    status: "aberta", recorrente: true, criada_externo_em: sIso(pega(o, "created_at")), atualizado_externo_em: sIso(pega(o, "updated_at")) }
}

// Ordem de leitura (dependências primeiro). `opcional`: recurso que pode não existir (404 → só amostra, segue).
const RECURSOS: { recurso: string; tabela: string; mapear: Mapper; opcional?: boolean }[] = [
  { recurso: "resource_places", tabela: "manut_ativo", mapear: mapResourcePlace },
  { recurso: "forms", tabela: "manut_formulario", mapear: mapForm },
  { recurso: "account_members", tabela: "manut_membro", mapear: mapMembro },
  { recurso: "services", tabela: "manut_servico", mapear: mapServico },
  { recurso: "parts", tabela: "manut_peca", mapear: mapPeca },
  { recurso: "works", tabela: "manut_ordem", mapear: mapWork },
  { recurso: "form_fills", tabela: "manut_execucao", mapear: mapFormFill },
  { recurso: "attachments", tabela: "manut_anexo", mapear: mapAnexo },
  { recurso: "tickets", tabela: "manut_chamado", mapear: mapTicket, opcional: true },
  { recurso: "work_plans", tabela: "manut_ordem", mapear: mapWorkPlan, opcional: true },
]

// nomes de campos até 2 níveis (sem valores) — modo amostra
function nomesCampos(obj: Record<string, unknown>, prof = 2): string[] {
  const out = new Set<string>()
  const andar = (o: Record<string, unknown>, nivel: number, prefixo: string) => {
    for (const k of Object.keys(o)) {
      out.add(prefixo + k)
      const v = o[k]
      if (nivel > 1 && v && typeof v === "object" && !Array.isArray(v)) andar(v as Record<string, unknown>, nivel - 1, `${prefixo}${k}.`)
    }
  }
  andar(obj, prof, "")
  return [...out].sort()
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
  const cursor: Record<string, string> = ((cfg as { cursor?: Record<string, string> } | null)?.cursor) ?? {}
  const ctx: Ctx = { companyId, tiposPorForm: new Map() }
  const t0 = Date.now()

  // --- modo amostra: página 1 de cada recurso, só os NOMES dos campos ---
  if (opts.amostra) {
    const amostra: Record<string, unknown> = {}
    for (const r of RECURSOS) {
      try {
        const pg = await chamarPagina(r.recurso, cred, 1, null)
        if ("inexistente" in pg) { amostra[r.recurso] = "inexistente (404)"; continue }
        amostra[r.recurso] = pg.results.length ? nomesCampos(pg.results[0]) : "sem registros"
      } catch (e) { amostra[r.recurso] = e instanceof ErroApi ? `erro: ${e.status}` : "erro" }
    }
    await gravarStatus(companyId, { amostra_campos: amostra, ultimo_status: "ok", ultimo_erro: null })
    return { company_id: companyId, ok: true, modo: "amostra", recursos: Object.keys(amostra).length }
  }

  // --- sincronização incremental ---
  const novoCursor: Record<string, string> = { ...cursor }
  const contagens: Record<string, number> = {}
  const amostra: Record<string, unknown> = {}
  try {
    for (const r of RECURSOS) {
      if (Date.now() - t0 > ORCAMENTO_MS) break    // orçamento estourou: salva o que já avançou, continua na próxima rodada
      const updatedAfter = cursor[r.recurso] ?? null
      let page = 1, maxUpdated = 0, total = 0, completo = true
      for (; page <= PAGINAS_MAX; page++) {
        if (Date.now() - t0 > ORCAMENTO_MS) { completo = false; break }
        const pg = await chamarPagina(r.recurso, cred, page, updatedAfter)
        if ("inexistente" in pg) { if (r.opcional) { amostra[r.recurso] = "inexistente (404)"; completo = false }; break }
        if (!pg.results.length) break
        const linhas = pg.results.map((o) => r.mapear(o, ctx)).filter((x): x is Record<string, unknown> => x !== null)
        if (linhas.length) {
          const { error } = await admin.from(r.tabela).upsert(linhas, { onConflict: "company_id,origem,id_externo" })
          if (error) throw new ErroApi("erro", `Falha ao gravar ${r.recurso}: ${error.message}`)
          total += linhas.length
          for (const o of pg.results) { const u = sIso(pega(o, "updated_at")); if (u) maxUpdated = Math.max(maxUpdated, Date.parse(u)) }
        }
        if (page >= pg.total_pages) break
      }
      contagens[r.tabela] = (contagens[r.tabela] ?? 0) + total
      // avança o cursor do recurso só quando a leitura foi completa (senão repete na próxima rodada; upsert é idempotente)
      if (completo && maxUpdated > 0) novoCursor[r.recurso] = new Date(maxUpdated - CURSOR_FOLGA_MS).toISOString()
    }

    await gravarStatus(companyId, {
      cursor: novoCursor, contagens, ultimo_status: "ok", ultimo_erro: null,
      ultima_sync_ok_em: new Date().toISOString(), ...(Object.keys(amostra).length ? { amostra_campos: amostra } : {}),
    })
    return { company_id: companyId, ok: true, status: "ok", contagens }
  } catch (e) {
    const status = e instanceof ErroApi ? e.status : "erro"
    const msg = e instanceof ErroApi ? e.message : "Falha inesperada na leitura do sistema de manutenção."
    await gravarStatus(companyId, { cursor: novoCursor, contagens, ultimo_status: status, ultimo_erro: msg })
    console.warn(`manut-conector-sync: empresa ${companyId} status=${status}`)
    return { company_id: companyId, ok: false, status, erro: msg, contagens }
  }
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
