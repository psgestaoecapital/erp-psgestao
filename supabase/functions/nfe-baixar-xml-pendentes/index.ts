// DF-e Onda 2.1 · Worker nfe-baixar-xml-pendentes
//
// Disparado pelo cron (fn_dfe_baixar_xml_pendentes_dispatch a cada 30min)
// ou manualmente via UI / repique ({company_id}). Seleciona notas em
// status='aguardando_xml' (priorizando as menos tentadas), e para cada
// uma faz:
//   1) GET /v2/nfes_recebidas/{chave}.xml com o token da empresa dona
//   2) Se 200 + XML -> fn_nfe_recebida_aplicar_xml + (se
//      lancar_ao_completar) fn_nfe_recebida_gerar_pagar
//   3) Caso contrario -> xml_tentativas+1, ultima_tentativa_xml=now()
// Throttle de 2s entre chamadas (limite SEFAZ recomendado).
// Service role only.
//
// JUSTICA ENTRE EMPRESAS (#XML-STARVATION, 09/12):
//   - O token de PRODUCAO de cada empresa e resolvido ANTES de montar a fila.
//     Empresa com Focus ativo mas SEM token (ex.: a DEMO "Comercio (GE)", com
//     config ativa porem sem segredo no vault) fica FORA da fila: suas notas
//     nao sao lidas nem tocadas (nenhuma tentativa consumida). Antes disso, as
//     ~3,3 mil notas elegiveis da DEMO ocupavam os 30 lugares do lote TODA
//     rodada (processadas:30 / completadas:0 / sem_token:30) e faziam STARVATION
//     das empresas reais (Gean, Vianz) — provado em net._http_response.
//   - Rodizio (round-robin) com teto por empresa por rodada: nenhuma empresa
//     afoga as outras, mesmo com backlog grande.
//   - Retorno com resumo POR EMPRESA (processadas, completadas, pendentes,
//     e o motivo CRU da Focus — status + body — de cada falha), pra diagnostico.

import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"
import { XMLParser } from "https://esm.sh/fast-xml-parser@4.4.1"
import { montarFilaRoundRobin, type NotaPendente, temTokenValido } from "./fila.ts"

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!

const sbAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
  auth: { persistSession: false },
})

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
}

const FOCUS_BASE = "https://api.focusnfe.com.br"
// Teto global de notas por rodada (segura o tempo de execucao: ~2s/nota).
const BATCH_LIMIT = 30
// Teto por empresa por rodada (rodizio): nenhuma empresa ocupa o lote inteiro.
const PER_COMPANY_LIMIT = 10
const THROTTLE_MS = 2000
// Teto de tentativas: depois disso a nota para de ser reenfileirada (o XML nunca vem
// da SEFAZ — o fornecedor precisa mandar o arquivo). Vira situacao='precisa_xml' na tela,
// com o botao Subir XML (#1314). Precisa bater com o c_teto de fn_nfe_recebidas_listar.
const TETO_TENTATIVAS = 20

function respond(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  })
}

function basicAuth(token: string): string { return "Basic " + btoa(token + ":") }
function digitsOnly(s: string | null | undefined): string { return (s ?? "").replace(/\D/g, "") }
function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)) }

async function focusBaixarXml(
  chave: string,
  token: string,
): Promise<{ xml: string | null; status: number; body_preview: string }> {
  const r = await fetch(`${FOCUS_BASE}/v2/nfes_recebidas/${chave}.xml`, {
    headers: {
      Authorization: basicAuth(token),
      "User-Agent": "PSGestao-ERP/3.0",
      Accept: "application/xml, text/xml, */*",
    },
  })
  if (!r.ok) {
    const txt = await r.text()
    return { xml: null, status: r.status, body_preview: txt.slice(0, 300) }
  }
  const ce = (r.headers.get("Content-Encoding") ?? "").toLowerCase()
  const text = ce === "gzip"
    ? await new Response(r.body!.pipeThrough(new DecompressionStream("gzip"))).text()
    : await r.text()
  const trimmed = text.trimStart()
  const ehXml = trimmed.startsWith("<?xml") || trimmed.startsWith("<nfeProc") || trimmed.startsWith("<NFe")
  if (!ehXml) return { xml: null, status: r.status, body_preview: text.slice(0, 300) }
  return { xml: text, status: r.status, body_preview: text.slice(0, 200) }
}

interface DadosParseados {
  emitente: { cnpj: string | null; razao: string | null; ie: string | null }
  ide: { numero: string | null; serie: string | null; modelo: string | null; natureza_operacao: string | null }
  totais: { valor_total: number | null; valor_produtos: number | null }
  itens: Array<Record<string, unknown>>
  duplicatas: Array<Record<string, unknown>>
  manifestacao: string
}

interface InfNFe {
  emit?: Record<string, unknown>
  ide?: Record<string, unknown>
  total?: { ICMSTot?: Record<string, unknown> }
  det?: Array<Record<string, unknown>> | Record<string, unknown>
  cobr?: { dup?: Array<Record<string, unknown>> | Record<string, unknown> }
}

function s(v: unknown): string | null {
  if (v === null || v === undefined) return null
  return String(v).trim() || null
}
function n(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const x = Number(v); return Number.isFinite(x) ? x : null
}
function intOf(v: unknown): number | null {
  const x = n(v); return x === null ? null : Math.trunc(x)
}

function parseProcNFe(xml: string, manifestacao: string): DadosParseados | null {
  const parser = new XMLParser({
    removeNSPrefix: true,
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    isArray: (name) => name === "det" || name === "dup",
  })
  const doc = parser.parse(xml) as Record<string, unknown>
  const nfeProc = (doc.nfeProc as Record<string, unknown> | undefined) ?? null
  const NFe = (nfeProc?.NFe ?? doc.NFe) as Record<string, unknown> | undefined
  const infNFe = NFe?.infNFe as InfNFe | undefined
  if (!infNFe) return null

  const emit = infNFe.emit ?? {}
  const ide = infNFe.ide ?? {}
  const tot = infNFe.total?.ICMSTot ?? {}
  const detArr = Array.isArray(infNFe.det) ? infNFe.det : (infNFe.det ? [infNFe.det] : [])
  const dupRaw = infNFe.cobr?.dup
  const dupArr = Array.isArray(dupRaw) ? dupRaw : (dupRaw ? [dupRaw] : [])

  return {
    emitente: { cnpj: digitsOnly(s(emit.CNPJ)) || null, razao: s(emit.xNome), ie: s(emit.IE) },
    ide: {
      numero: s(ide.nNF), serie: s(ide.serie), modelo: s(ide.mod),
      natureza_operacao: s(ide.natOp),
    },
    totais: { valor_total: n(tot.vNF), valor_produtos: n(tot.vProd) },
    itens: detArr.map((det) => {
      const prod = (det.prod ?? {}) as Record<string, unknown>
      return {
        numero_item: intOf(det["@_nItem"]),
        codigo_produto: s(prod.cProd),
        descricao: s(prod.xProd),
        ncm: s(prod.NCM),
        cfop: s(prod.CFOP),
        unidade: s(prod.uCom),
        quantidade: n(prod.qCom),
        valor_unitario: n(prod.vUnCom),
        valor_total: n(prod.vProd),
      }
    }),
    duplicatas: dupArr.map((dup) => ({
      numero_dup: s((dup as Record<string, unknown>).nDup),
      data_vencimento: s((dup as Record<string, unknown>).dVenc),
      valor: n((dup as Record<string, unknown>).vDup),
    })),
    manifestacao,
  }
}

// Resumo por empresa pro retorno (diagnostico).
interface ResumoEmpresa {
  company_id: string
  processadas: number
  completadas: number
  pendentes_restantes: number
  motivos: Array<{ etapa: string; status?: number; body_preview?: string }>
}

async function marcarTentativa(nota: NotaPendente): Promise<void> {
  await sbAdmin.from("erp_nfe_recebidas")
    .update({
      xml_tentativas: nota.xml_tentativas + 1,
      ultima_tentativa_xml: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", nota.id)
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS })
  if (req.method !== "POST") return respond(405, { ok: false, erro: "metodo_nao_permitido" })

  // Aceita {company_id?} opcional pra repique manual / rodada de uma empresa so.
  let payloadCompanyId: string | undefined
  try {
    const body = await req.json().catch(() => ({}))
    payloadCompanyId = typeof body?.company_id === "string" ? body.company_id : undefined
  } catch { /* ok · sem body */ }

  // 1) Empresas com Focus ATIVO. Sem config ativa a SEFAZ nunca libera o XML por aqui.
  const { data: cfgs, error: cfgErr } = await sbAdmin
    .from("erp_fiscal_provider_config")
    .select("company_id")
    .eq("provider", "focusnfe")
    .eq("ativo", true)
  if (cfgErr) {
    return respond(500, { ok: false, etapa: "select_provider_config", body_preview: cfgErr.message })
  }
  let comFocus = [...new Set((cfgs ?? []).map((c) => (c as { company_id: string }).company_id))]
  if (payloadCompanyId) comFocus = comFocus.filter((id) => id === payloadCompanyId)
  if (comFocus.length === 0) {
    return respond(200, { ok: true, processadas: 0, completadas: 0, ainda_pendentes: 0, motivo: "nenhuma_empresa_com_focus" })
  }

  // 2) Resolve o token de PRODUCAO de cada empresa ANTES de montar a fila.
  //    Empresa sem token sai da fila: nenhuma nota dela e lida nem tocada (0 tentativa
  //    consumida). Isso elimina o STARVATION que a DEMO (config ativa, sem token) causava.
  const tokenPorCompany = new Map<string, string>()
  const comToken: string[] = []
  const empresasSemToken: string[] = []
  for (const company_id of comFocus) {
    const { data } = await sbAdmin.rpc("fn_fiscal_obter_token", {
      p_company_id: company_id, p_ambiente: "producao",
    })
    const tok = typeof data === "string" ? data.trim() : ""
    if (temTokenValido(tok)) {
      tokenPorCompany.set(company_id, tok)
      comToken.push(company_id)
    } else {
      empresasSemToken.push(company_id)
    }
  }
  if (comToken.length === 0) {
    return respond(200, {
      ok: true,
      processadas: 0,
      completadas: 0,
      ainda_pendentes: 0,
      sem_token: 0,
      empresas_consideradas: comFocus.length,
      empresas_com_token: 0,
      empresas_sem_token: empresasSemToken.length,
      empresas_sem_token_ids: empresasSemToken.slice(0, 50),
      motivo: payloadCompanyId ? "empresa_sem_token" : "nenhuma_empresa_com_token",
    })
  }

  // 3) Monta a fila por RODIZIO: ate PER_COMPANY_LIMIT notas por empresa com token,
  //    priorizando as nunca tentadas / mais antigas, e intercala (round-robin) ate BATCH_LIMIT.
  const buckets = new Map<string, NotaPendente[]>()
  for (const company_id of comToken) {
    const { data: pend, error: qErr } = await sbAdmin
      .from("erp_nfe_recebidas")
      .select("id, company_id, chave_acesso, status_manifestacao, lancar_ao_completar, xml_tentativas")
      .eq("status", "aguardando_xml")
      .lt("xml_tentativas", TETO_TENTATIVAS)   // para de reenfileirar as que estouraram o teto
      .eq("company_id", company_id)
      .order("ultima_tentativa_xml", { ascending: true, nullsFirst: true })
      .limit(PER_COMPANY_LIMIT)
    if (qErr) {
      // nao derruba a rodada inteira por causa de uma empresa
      buckets.set(company_id, [])
      continue
    }
    buckets.set(company_id, (pend ?? []) as NotaPendente[])
  }

  const fila = montarFilaRoundRobin(buckets, comToken, BATCH_LIMIT)

  if (fila.length === 0) {
    return respond(200, {
      ok: true,
      processadas: 0,
      completadas: 0,
      ainda_pendentes: 0,
      sem_token: 0,
      empresas_consideradas: comFocus.length,
      empresas_com_token: comToken.length,
      empresas_sem_token: empresasSemToken.length,
    })
  }

  // Resumo por empresa (so das que entraram na fila).
  const resumo = new Map<string, ResumoEmpresa>()
  function rsm(company_id: string): ResumoEmpresa {
    let r = resumo.get(company_id)
    if (!r) {
      r = { company_id, processadas: 0, completadas: 0, pendentes_restantes: 0, motivos: [] }
      resumo.set(company_id, r)
    }
    return r
  }
  function anota(company_id: string, m: { etapa: string; status?: number; body_preview?: string }) {
    const r = rsm(company_id)
    if (r.motivos.length < 5) r.motivos.push(m)   // amostra do motivo cru da Focus
  }

  let completadas = 0
  const erros: Array<{ id: string; company_id: string; etapa: string; status?: number }> = []

  for (let i = 0; i < fila.length; i++) {
    const nota = fila[i]
    rsm(nota.company_id).processadas++
    const chave = digitsOnly(nota.chave_acesso)
    if (!chave || chave.length !== 44) {
      erros.push({ id: nota.id, company_id: nota.company_id, etapa: "chave_invalida" })
      anota(nota.company_id, { etapa: "chave_invalida" })
      continue
    }

    const token = tokenPorCompany.get(nota.company_id)!   // garantido: so entram empresas com token

    const xmlResp = await focusBaixarXml(chave, token)
    if (!xmlResp.xml) {
      // Ainda nao liberado pela SEFAZ / Focus -> incrementa tentativa e guarda o motivo cru.
      await marcarTentativa(nota)
      erros.push({ id: nota.id, company_id: nota.company_id, etapa: "xml_ainda_indisponivel", status: xmlResp.status })
      anota(nota.company_id, { etapa: "xml_ainda_indisponivel", status: xmlResp.status, body_preview: xmlResp.body_preview })
      if (i < fila.length - 1) await sleep(THROTTLE_MS)
      continue
    }

    const dados = parseProcNFe(xmlResp.xml, nota.status_manifestacao || "ciencia")
    if (!dados) {
      await marcarTentativa(nota)
      erros.push({ id: nota.id, company_id: nota.company_id, etapa: "infNFe_nao_encontrado" })
      anota(nota.company_id, { etapa: "infNFe_nao_encontrado" })
      if (i < fila.length - 1) await sleep(THROTTLE_MS)
      continue
    }

    const aplicar = await sbAdmin.rpc("fn_nfe_recebida_aplicar_xml", {
      p_id: nota.id, p_xml: xmlResp.xml, p_dados: dados,
    })
    if (aplicar.error) {
      erros.push({ id: nota.id, company_id: nota.company_id, etapa: "rpc_aplicar_xml" })
      anota(nota.company_id, { etapa: "rpc_aplicar_xml", body_preview: aplicar.error.message?.slice(0, 200) })
      if (i < fila.length - 1) await sleep(THROTTLE_MS)
      continue
    }

    if (nota.lancar_ao_completar) {
      const gp = await sbAdmin.rpc("fn_nfe_recebida_gerar_pagar", { p_nfe_recebida_id: nota.id })
      if (gp.error) {
        erros.push({ id: nota.id, company_id: nota.company_id, etapa: "rpc_gerar_pagar" })
        anota(nota.company_id, { etapa: "rpc_gerar_pagar", body_preview: gp.error.message?.slice(0, 200) })
        if (i < fila.length - 1) await sleep(THROTTLE_MS)
        continue
      }
    }

    completadas++
    rsm(nota.company_id).completadas++
    if (i < fila.length - 1) await sleep(THROTTLE_MS)
  }

  // Pendentes restantes por empresa (das que entraram na fila) + total geral.
  for (const company_id of resumo.keys()) {
    const { count } = await sbAdmin
      .from("erp_nfe_recebidas")
      .select("id", { count: "exact", head: true })
      .eq("status", "aguardando_xml")
      .lt("xml_tentativas", TETO_TENTATIVAS)
      .eq("company_id", company_id)
    rsm(company_id).pendentes_restantes = count ?? 0
  }

  const { count: aindaPendentesCount } = await sbAdmin
    .from("erp_nfe_recebidas")
    .select("id", { count: "exact", head: true })
    .eq("status", "aguardando_xml")

  return respond(200, {
    ok: true,
    processadas: fila.length,
    completadas,
    ainda_pendentes: aindaPendentesCount ?? null,
    sem_token: 0,                                   // empresa sem token nao entra na fila (nao consome tentativa)
    empresas_consideradas: comFocus.length,
    empresas_com_token: comToken.length,
    empresas_sem_token: empresasSemToken.length,
    empresas_sem_token_ids: empresasSemToken.slice(0, 50),
    por_empresa: [...resumo.values()],
    erros: erros.slice(0, 20),
  })
})
