// Conector do sistema de manutenção — NÚCLEO puro (sem Deno, sem Supabase, sem fetch): mapeamento dos recursos e a
// máquina de estado da leitura incremental com RETOMADA POR PÁGINA. Separado do index.ts para ser testável com um mock.
//
// Problema que isto resolve (Eng. Chefe 30/11, bloqueio da #6814): a primeira carga da FRIOESTE é grande
// (works ~100 páginas, form_fills ~70, attachments ~140) e não cabe no orçamento de 120 s por rodada. Antes, ao
// estourar no meio de um recurso o cursor não avançava e a rodada seguinte recomeçava da página 1 — a carga nunca
// terminava e os recursos seguintes (tickets/work_plans) nunca eram lidos. Agora o progresso fica em `cursor.__pagina`
// e cada rodada CONTINUA de onde parou, sem reler nada.

// ---------- tipos ----------
export type RegistroExterno = Record<string, unknown>
export type Pagina = { results: RegistroExterno[]; total_pages: number } | { inexistente: true }
export type BuscarPagina = (recurso: string, page: number, updatedAfter: string | null) => Promise<Pagina>
export type GravarLinhas = (tabela: string, linhas: RegistroExterno[]) => Promise<void>

// retomada do recurso em andamento (gravada em manut_conector_config.cursor.__pagina — cursor já é jsonb, sem migration)
export type PaginaCursor = { recurso: string; updated_after: string | null; proxima_pagina: number; maior_updated: number }
export type EstadoCursor = Record<string, unknown> & { __pagina?: PaginaCursor }

export type Ctx = { tiposPorForm: Map<string, string> }
export type StatusSync = "ok" | "sem_credencial" | "erro_auth" | "limite" | "erro"
export type ResultadoSync = {
  cursor: EstadoCursor
  contagens: Record<string, number>
  amostra_campos?: Record<string, unknown>
  status: StatusSync
  erro?: string
  carga_completa: boolean
}

export class ErroApi extends Error {
  constructor(public status: "erro_auth" | "limite" | "erro", msg: string) { super(msg) }
}

export const PAGINAS_MAX = 2000             // trava de segurança
export const CURSOR_FOLGA_MS = 5 * 60_000   // cursor = maior updated_at visto − 5 min

// ---------- leitores defensivos (campo ausente = null; nunca quebram a rodada) ----------
export const sText = (v: unknown): string | null => (typeof v === "string" && v.length ? v : (typeof v === "number" ? String(v) : null))
export const sNum = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : (Number.isFinite(Number(v)) ? Number(v) : null))
export const sInt = (v: unknown): number | null => { const n = sNum(v); return n === null ? null : Math.trunc(n) }
export const sBool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : (v === "true" ? true : v === "false" ? false : null))
export const sIso = (v: unknown): string | null => { const t = typeof v === "string" || typeof v === "number" ? Date.parse(String(v)) : NaN; return Number.isFinite(t) ? new Date(t).toISOString() : null }
export const sArr = (v: unknown): string[] | null => (Array.isArray(v) ? v.map((x) => String(x)) : null)
export function pega(o: RegistroExterno, ...ks: string[]): unknown { for (const k of ks) if (o[k] !== undefined && o[k] !== null) return o[k]; return null }

export function tipoManutencao(nome: string | null): "corretiva" | "preventiva" | "outro" | null {
  if (!nome) return null
  if (/corretiv/i.test(nome)) return "corretiva"
  if (/preventiv/i.test(nome)) return "preventiva"
  return "outro"
}
export function statusCanonico(s: string | null): "aberta" | "em_andamento" | "finalizada" | "revisada" | "cancelada" {
  switch ((s ?? "").toLowerCase()) {
    case "finished": return "finalizada"
    case "started": return "em_andamento"
    case "reviewed": return "revisada"
    case "canceled": case "cancelled": return "cancelada"
    default: return "aberta"
  }
}

// ---------- mapeadores (company_id/origem são fixados pelo servidor — aqui só o conteúdo) ----------
type Mapper = (o: RegistroExterno, ctx: Ctx) => RegistroExterno | null

function mapForm(o: RegistroExterno, ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  const nome = sText(pega(o, "name", "title")); const tipo = tipoManutencao(nome)
  if (tipo) ctx.tiposPorForm.set(id, tipo)
  return { id_externo: id, nome, tipo, atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
function mapMembro(o: RegistroExterno, _ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  const t = (sText(pega(o, "type", "role", "kind")) ?? "").toLowerCase()
  const tipo = t.includes("admin") ? "administrador" : (t ? "membro" : null)
  // LGPD: não lê e-mail nem telefone
  return { id_externo: id, nome: sText(pega(o, "name", "full_name")), tipo, ativo: sBool(pega(o, "active", "enabled")),
    atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
function mapServico(o: RegistroExterno, _ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  return { id_externo: id, codigo: sText(pega(o, "code", "codigo")), nome: sText(pega(o, "name", "title")),
    preco: sNum(pega(o, "price", "value", "preco")), atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
function mapPeca(o: RegistroExterno, _ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  return { id_externo: id, codigo: sText(pega(o, "code", "codigo")), nome: sText(pega(o, "name", "title")),
    preco: sNum(pega(o, "price", "value", "preco")), atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
function mapWork(o: RegistroExterno, ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  const formId = sText(pega(o, "form_id", "formulario_id"))
  const titulo = sText(pega(o, "title", "name"))
  const tipo = (formId && ctx.tiposPorForm.get(formId)) ?? tipoManutencao(titulo)
  return { id_externo: id, numero: sInt(pega(o, "work_number", "number")), titulo, formulario_id_externo: formId, tipo,
    status_origem: sText(pega(o, "status")), status: statusCanonico(sText(pega(o, "status"))),
    ativo_id_externo: sText(pega(o, "resource_place_id", "resource_place")), responsaveis_id_externo: sArr(pega(o, "account_member_ids", "member_ids")),
    planejado_inicio: sIso(pega(o, "start_time")), planejado_fim: sIso(pega(o, "end_time")),
    iniciada_em: sIso(pega(o, "updated_status_to_started_at")), finalizada_em: sIso(pega(o, "updated_status_to_finished_at")),
    revisada_em: sIso(pega(o, "updated_status_to_reviewed_at")), cancelada_em: sIso(pega(o, "updated_status_to_canceled_at")),
    criada_externo_em: sIso(pega(o, "created_at")), recorrente: pega(o, "repeat_periodicity") != null || sBool(pega(o, "recurrent")) === true,
    detalhes: sText(pega(o, "details", "description")), atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
function mapFormFill(o: RegistroExterno, _ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  const respostas = (pega(o, "answers", "fields", "items") as unknown) ?? o
  return { id_externo: id, ordem_id_externo: sText(pega(o, "work_id")), formulario_id_externo: sText(pega(o, "form_id")),
    numero: sInt(pega(o, "number", "work_number")), titulo: sText(pega(o, "title", "name")), pontuacao: sNum(pega(o, "score", "pontuacao")),
    membro_id_externo: sText(pega(o, "account_member_id", "member_id")), preenchido_em: sIso(pega(o, "filled_at", "finished_at", "created_at")),
    respostas, atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
function mapAnexo(o: RegistroExterno, _ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  return { id_externo: id, ordem_id_externo: sText(pega(o, "work_id")), execucao_id_externo: sText(pega(o, "form_fill_id")),
    nome: sText(pega(o, "name", "filename", "file_name")), tipo: sText(pega(o, "type", "content_type", "mime_type")),
    url: sText(pega(o, "url", "file_url", "download_url")), atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
function mapTicket(o: RegistroExterno, _ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  const solic = pega(o, "requester_name", "requester")
  const solicitante = typeof solic === "string" ? solic : (solic && typeof solic === "object" ? sText((solic as RegistroExterno).name) : null)
  return { id_externo: id, numero: sInt(pega(o, "number", "ticket_number")), titulo: sText(pega(o, "title", "subject")),
    descricao: sText(pega(o, "description")), prioridade: sText(pega(o, "priority")), categoria: sText(pega(o, "category")),
    status: sText(pega(o, "status")), ativo_id_externo: sText(pega(o, "resource_place_id")), solicitante_nome: solicitante,
    aberto_em: sIso(pega(o, "created_at", "opened_at")), atualizado_externo_em: sIso(pega(o, "updated_at")) }
}
// Planos (recorrentes) entram em manut_ordem com recorrente=true e id prefixado para não colidir com /works.
function mapWorkPlan(o: RegistroExterno, ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  const formId = sText(pega(o, "form_id"))
  const titulo = sText(pega(o, "title", "name"))
  return { id_externo: `plan:${id}`, titulo, formulario_id_externo: formId,
    tipo: (formId && ctx.tiposPorForm.get(formId)) ?? tipoManutencao(titulo), ativo_id_externo: sText(pega(o, "resource_place_id")),
    status: "aberta", recorrente: true, criada_externo_em: sIso(pega(o, "created_at")), atualizado_externo_em: sIso(pega(o, "updated_at")) }
}

function mapAtivo(o: RegistroExterno, _ctx: Ctx) {
  const id = sText(pega(o, "id")); if (!id) return null
  return { id_externo: id, pai_id_externo: sText(pega(o, "parent_id", "parent_place_id", "parent")),
    nome: sText(pega(o, "name", "title")), caminho: sText(pega(o, "path", "full_path", "tree_path", "name")),
    endereco: sText(pega(o, "address", "location")), ativo: sBool(pega(o, "active", "enabled")),
    atualizado_externo_em: sIso(pega(o, "updated_at")) }
}

// Ordem de leitura (dependências primeiro). `opcional`: recurso que pode não existir (404 → só amostra, segue).
export const RECURSOS: { recurso: string; tabela: string; mapear: Mapper; opcional?: boolean }[] = [
  { recurso: "resource_places", tabela: "manut_ativo", mapear: mapAtivo },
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

// Recursos que precisam das atividades de TODA a equipe, não só do dono do token (P0 CEO 30/11): a API do sistema
// de manutenção só devolve o time inteiro de `works`/`form_fills` com include_team_works=true. Nos demais, nada muda.
const RECURSOS_EQUIPE = new Set(["works", "form_fills"])
export function paramsExtrasRecurso(recurso: string): Record<string, string> {
  return RECURSOS_EQUIPE.has(recurso) ? { include_team_works: "true" } : {}
}

// Versão do cursor. Ao subir a versão, força UMA recarga dos recursos cujo filtro de leitura mudou
// (works/form_fills ganharam include_team_works): apaga o cursor deles — senão o `updated_after` esconderia as
// atividades antigas da equipe que nunca entraram. Idempotente: a gravação é upsert por id_externo.
export const CURSOR_VERSAO = 2
export function migrarCursor(cursorInicial: EstadoCursor): EstadoCursor {
  const c: EstadoCursor = { ...cursorInicial }
  if ((c.__versao as number | undefined) !== CURSOR_VERSAO) {
    delete c.works
    delete c.form_fills
    if (c.__pagina && RECURSOS_EQUIPE.has(c.__pagina.recurso)) delete c.__pagina
    c.__versao = CURSOR_VERSAO
  }
  return c
}

// nomes de campos até 2 níveis (sem valores) — modo amostra
export function nomesCampos(obj: RegistroExterno, prof = 2): string[] {
  const out = new Set<string>()
  const andar = (o: RegistroExterno, nivel: number, prefixo: string) => {
    for (const k of Object.keys(o)) {
      out.add(prefixo + k)
      const v = o[k]
      if (nivel > 1 && v && typeof v === "object" && !Array.isArray(v)) andar(v as RegistroExterno, nivel - 1, `${prefixo}${k}.`)
    }
  }
  andar(obj, prof, "")
  return [...out].sort()
}

// ---------- máquina de estado: uma RODADA de sincronização (retomável por página) ----------
export async function sincronizarNucleo(p: {
  cursorInicial: EstadoCursor
  buscarPagina: BuscarPagina
  gravarLinhas: GravarLinhas
  agora: () => number
  orcamentoMs: number
  amostra?: boolean
  // mapa form_id → tipo (corretiva/preventiva/outro) carregado de manut_formulario ANTES da rodada, para que
  // works/work_plans tenham o tipo certo mesmo quando `forms` não é lido nesta rodada (retomada / incremental).
  // O que vier de `forms` nesta rodada sobrescreve.
  tiposIniciais?: Record<string, string>
}): Promise<ResultadoSync> {
  const { buscarPagina, gravarLinhas, agora, orcamentoMs } = p
  const ctx: Ctx = { tiposPorForm: new Map(Object.entries(p.tiposIniciais ?? {})) }
  const t0 = agora()

  // modo amostra: página 1 de cada recurso, só os NOMES dos campos (nunca valores)
  if (p.amostra) {
    const amostra_campos: Record<string, unknown> = {}
    for (const r of RECURSOS) {
      try {
        const pg = await buscarPagina(r.recurso, 1, null)
        amostra_campos[r.recurso] = "inexistente" in pg ? "inexistente (404)" : (pg.results.length ? nomesCampos(pg.results[0]) : "sem registros")
      } catch (e) { amostra_campos[r.recurso] = e instanceof ErroApi ? `erro: ${e.status}` : "erro" }
    }
    return { cursor: { ...p.cursorInicial }, contagens: {}, amostra_campos, status: "ok", carga_completa: false }
  }

  const cursor: EstadoCursor = { ...p.cursorInicial }
  const contagens: Record<string, number> = {}
  const amostra_campos: Record<string, unknown> = {}
  const pag = cursor.__pagina
  const idxRetomada = pag ? RECURSOS.findIndex((r) => r.recurso === pag.recurso) : -1
  const startIndex = idxRetomada >= 0 ? idxRetomada : 0

  const fim = (status: StatusSync, erro?: string): ResultadoSync => ({
    cursor, contagens, status, ...(erro ? { erro } : {}),
    ...(Object.keys(amostra_campos).length ? { amostra_campos } : {}), carga_completa: !cursor.__pagina,
  })

  // página atual em leitura (para o catch guardar a retomada se der erro no meio do recurso)
  let retomadaAtual: PaginaCursor | null = null

  try {
    for (let idx = startIndex; idx < RECURSOS.length; idx++) {
      retomadaAtual = null
      const r = RECURSOS[idx]
      const resumindoEste = idxRetomada >= 0 && idx === startIndex
      let page = resumindoEste ? pag!.proxima_pagina : 1
      const updatedAfter = resumindoEste ? pag!.updated_after : ((cursor[r.recurso] as string | undefined) ?? null)
      let maiorUpdated = resumindoEste ? pag!.maior_updated : 0

      // orçamento estourou ENTRE recursos: aponta __pagina para ESTE recurso no começo dele, e para esta rodada
      if (agora() - t0 > orcamentoMs) {
        cursor.__pagina = { recurso: r.recurso, updated_after: updatedAfter, proxima_pagina: page, maior_updated: maiorUpdated }
        return fim("ok")
      }

      let terminou = false
      for (; page <= PAGINAS_MAX; page++) {
        // orçamento estourou NO MEIO do recurso: salva a retomada e para
        if (agora() - t0 > orcamentoMs) {
          cursor.__pagina = { recurso: r.recurso, updated_after: updatedAfter, proxima_pagina: page, maior_updated: maiorUpdated }
          return fim("ok")
        }
        retomadaAtual = { recurso: r.recurso, updated_after: updatedAfter, proxima_pagina: page, maior_updated: maiorUpdated }
        const pgr = await buscarPagina(r.recurso, page, updatedAfter)
        if ("inexistente" in pgr) {
          if (r.opcional) amostra_campos[r.recurso] = "inexistente (404)"
          terminou = true; break   // recurso ausente: alcançado e encerrado, segue para o próximo
        }
        if (!pgr.results.length) { terminou = true; break }
        const linhas = pgr.results.map((o) => r.mapear(o, ctx)).filter((x): x is RegistroExterno => x !== null)
        if (linhas.length) {
          await gravarLinhas(r.tabela, linhas)
          contagens[r.tabela] = (contagens[r.tabela] ?? 0) + linhas.length
        }
        for (const o of pgr.results) { const u = sIso(pega(o, "updated_at")); if (u) maiorUpdated = Math.max(maiorUpdated, Date.parse(u)) }
        if (page >= pgr.total_pages) { terminou = true; break }
      }
      if (!terminou) terminou = true   // PAGINAS_MAX: para de paginar e avança (trava de segurança)

      // recurso TERMINOU: só agora avança o cursor dele e limpa a retomada
      if (maiorUpdated > 0) cursor[r.recurso] = new Date(maiorUpdated - CURSOR_FOLGA_MS).toISOString()
      if (cursor.__pagina && cursor.__pagina.recurso === r.recurso) delete cursor.__pagina
    }

    delete cursor.__pagina   // todos os recursos lidos: carga completa
    return fim("ok")
  } catch (e) {
    // erro no meio do recurso (ex.: 429 depois das 3 tentativas): guarda a página atual para a próxima rodada retomar
    if (retomadaAtual && !cursor.__pagina) cursor.__pagina = retomadaAtual
    const status = e instanceof ErroApi ? e.status : "erro"
    const erro = e instanceof ErroApi ? e.message : "Falha inesperada na leitura do sistema de manutenção."
    return fim(status, erro)
  }
}
