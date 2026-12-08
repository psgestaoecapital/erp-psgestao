// FEAT-NFSE-FOCUS-v1 · gov-nfse-emitir v3 (Focus NFe gateway)
// Reescrita completa: o Focus NFe cuida de cert A1 + assinatura XAdES + mTLS.
// Removidos: node-forge, PFX parse, montagem/assinatura XML, Deno.createHttpClient,
// chamada direta ao gov.br ADN. Sai ~280 linhas · entra ~180.
//
// Pre-requisitos:
//   - Secret FOCUS_NFE_TOKEN_HOMOLOGACAO (e/ou _PRODUCAO) no projeto Supabase
//   - erp_fiscal_provider_config com gov_nfse_municipio_codigo (KGF: 4216701)
//   - companies.cnpj preenchido

import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "jsr:@supabase/supabase-js@2"

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, { auth: { persistSession: false } })

// FIX-NFSE-EMITIR-CORS-v1 · mesmo padrao do gov-nfse-consultar (PR #248)
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
}

type Ambiente = "homologacao" | "producao"

// Resolve a opcao do Simples (1 nao optante / 2 MEI / 3 ME/EPP) SEM adivinhar: usa a cadastrada;
// se nula, deriva do regime tributario; regime desconhecido/ausente -> null (o chamador BLOQUEIA).
// Espelha src/lib/fiscal/types.ts::resolverOpcaoSimplesNacional (Deno nao importa de src/).
function resolverOpcaoSN(opcao?: number | null, regime?: string | null): number | null {
  if (opcao === 1 || opcao === 2 || opcao === 3) return opcao
  switch ((regime ?? "").toLowerCase().trim()) {
    case "mei": return 2
    case "simples":
    case "simples_nacional":
    case "simples_nacional_excesso": return 3
    case "regime_normal":
    case "lucro_presumido":
    case "lucro_real": return 1
    default: return null
  }
}

interface Payload {
  company_id: string
  teste_homologacao?: boolean
  nfse_emitida_id?: string
  // #32 fase 2 · contexto para a trava do servidor (fn_nfse_validar_emissao). Opcionais: sem
  // servico_id a validacao e pulada (emissao avulsa sem servico de catalogo), comportamento antigo.
  servico_id?: string
  obra_id?: string
  municipio_prestacao_ibge?: string
  data_emissao?: string
  servico: {
    descricao: string
    valor: number
    codigo_tributacao_nacional_iss: string
    codigo_nbs?: string
    aliquota_iss?: number
  }
  tomador?: {
    cpf_cnpj: string
    razao_social?: string
  }
}

function respond(s: number, b: unknown) {
  return new Response(JSON.stringify(b), {
    status: s,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  })
}

function focusBase(amb: Ambiente): string {
  return amb === "producao"
    ? "https://api.focusnfe.com.br"
    : "https://homologacao.focusnfe.com.br"
}

function basicAuth(token: string): string {
  return "Basic " + btoa(token + ":")
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

// ISO 8601 com offset -03:00 fixo (gov.br espera horario local Brasilia).
// E0008 (CEO 30/11): dhEmi da NFS-e Nacional recuado 60 s — a Sefin Nacional recusa dhEmi igual/posterior ao
// processamento (relogio dela ~1 s atras). A competencia (dataAtual) NAO muda. Se o recuo cruzar a meia-noite
// de Brasilia, fixa 00:00:00 do MESMO dia (o da competencia), para nao gerar E0015.
function isoBrasilia(): string {
  const now = new Date()
  const hojeBR = dataAtual()                                     // AAAA-MM-DD do dia em Brasilia (competencia)
  const sp = new Date(now.getTime() - 3 * 60 * 60 * 1000 - 60 * 1000)  // Brasilia, recuado 60 s
  const y = sp.getUTCFullYear()
  const m = String(sp.getUTCMonth() + 1).padStart(2, "0")
  const d = String(sp.getUTCDate()).padStart(2, "0")
  const diaRecuado = `${y}-${m}-${d}`
  if (diaRecuado !== hojeBR) {
    return `${hojeBR}T00:00:00-03:00`                            // cruzou a meia-noite: inicio do dia de hoje
  }
  const hh = String(sp.getUTCHours()).padStart(2, "0")
  const mm = String(sp.getUTCMinutes()).padStart(2, "0")
  const ss = String(sp.getUTCSeconds()).padStart(2, "0")
  return `${diaRecuado}T${hh}:${mm}:${ss}-03:00`
}

// #1944 · competência = dia de BRASÍLIA (o split do ISO em UTC virava o dia seguinte depois das 21h).
// Edge inalcançável desde 23/09 (a emissão vai pela rota /api/fiscal/nfse/emitir), corrigida pelo mesmo critério (RD-71).
function dataAtual(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())
}

// FIX-NFSE-EMITIR-GRAVAR-RETORNO-v1 · extrai motivo de rejeicao da Focus
function montarMotivoRejeicao(json: Record<string, unknown> | null): string | null {
  if (!json) return null
  const erros = json.erros as Array<{ codigo?: string; mensagem?: string }> | undefined
  if (Array.isArray(erros) && erros.length > 0) {
    const e = erros[0]
    const cod = e.codigo ?? ""
    const msg = e.mensagem ?? ""
    return cod && msg ? `${cod}: ${msg}` : (cod || msg || null)
  }
  return (json.mensagem_sefaz as string)
    ?? (json.motivo_status as string)
    ?? (json.mensagem as string)
    ?? null
}

Deno.serve(async (req: Request) => {
  // CORS preflight (FIX-NFSE-EMITIR-CORS-v1)
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS })
  }
  if (req.method !== "POST") return respond(405, { erro: "Method not allowed" })
  let p: Payload
  try { p = await req.json() } catch { return respond(400, { erro: "JSON invalido" }) }

  if (!p.company_id || !p.servico?.descricao || !p.servico?.valor || !p.servico?.codigo_tributacao_nacional_iss) {
    return respond(400, {
      erro: "Obrigatorios: company_id + servico{descricao, valor, codigo_tributacao_nacional_iss}",
    })
  }

  // #32 fase 2 · TRAVA DO SERVIDOR (ultima barreira). A validacao no front e conveniencia; esta e a
  // trava — nao contornavel por chamada direta. So valida quando ha servico_id (servico de catalogo).
  // Alem de barrar, e daqui que sai a aliquota de ISS (do resolver, nunca chutada) e o municipio da
  // prestacao, quando o servico e "ISS no local da prestacao".
  let aliqOverride: number | null = null
  let prestacaoIbge: string | null = null
  let prestacaoNome: string | null = null
  let prestacaoUf: string | null = null
  let issFonte: string | null = null
  try {
    if (p.servico_id) {
      const { data: val } = await sb.rpc("fn_nfse_validar_emissao", {
        p_company_id: p.company_id,
        p_dados: {
          servico_id: p.servico_id,
          obra_id: p.obra_id ?? null,
          municipio_prestacao_ibge: p.municipio_prestacao_ibge ?? null,
          data_emissao: p.data_emissao ?? null,
        },
      })
      const v = val as {
        pode_emitir?: boolean; bloqueios?: unknown[]
        iss?: { ok?: boolean; aliquota?: number | string; fonte?: string }
        municipio_prestacao_ibge?: string | null
      } | null
      if (v && v.pode_emitir === false) {
        return respond(422, { ok: false, erro: "emissao_bloqueada", bloqueios: v.bloqueios ?? [] })
      }
      if (v?.iss?.ok) {
        aliqOverride = typeof v.iss.aliquota === "number" ? v.iss.aliquota : Number(v.iss.aliquota)
        issFonte = v.iss.fonte ?? null
        prestacaoIbge = v.municipio_prestacao_ibge ?? null
      }
    }
    if (prestacaoIbge) {
      const { data: mun } = await sb.from("erp_gov_nfse_municipios")
        .select("nome_municipio, uf").eq("codigo_ibge", prestacaoIbge).maybeSingle()
      prestacaoNome = (mun as { nome_municipio?: string } | null)?.nome_municipio ?? null
      prestacaoUf = (mun as { uf?: string } | null)?.uf ?? null
    }

    // 1. Config gov.br nacional + empresa (inclui nomes de secrets Focus por empresa)
    const ambiente: Ambiente = p.teste_homologacao ? "homologacao" : "producao"
    const { data: cfg } = await sb
      .from("erp_fiscal_provider_config")
      .select("gov_nfse_municipio_codigo, focus_token_secret_homolog, focus_token_secret_prod, opcao_simples_nacional, regime_tributario, percentual_total_tributos_sn, regime_apuracao_sn")
      .eq("company_id", p.company_id)
      .eq("provider", "gov_nfse_nacional")
      .eq("ativo", true)
      .single()
    if (!cfg) {
      return respond(404, { ok: false, erro: "Provider gov_nfse_nacional nao configurado pra esta empresa" })
    }

    // 2. Token Focus · dual-read: Vault (preferencial) -> env var (transitorio)
    //    fiscal-token-vault-self-service-v1 · Pilar 2.
    //    fn_fiscal_obter_token e SECURITY DEFINER + REVOKE de authenticated,
    //    so service_role (esta edge) decifra do Vault.
    let token: string | undefined
    try {
      const { data: tokenVault } = await sb.rpc("fn_fiscal_obter_token", {
        p_company_id: p.company_id,
        p_ambiente: ambiente,
      })
      if (typeof tokenVault === "string" && tokenVault.trim().length > 0) {
        token = tokenVault.trim()
      }
    } catch (_e) {
      // RPC indisponivel · cai no fallback
    }
    let tokenEnvNome = ""
    if (!token) {
      // fallback transitorio · remover em PR futuro quando todos vault_id estiverem preenchidos
      const secretLegacyFallback = ambiente === "producao"
        ? "FOCUS_NFE_TOKEN_PRODUCAO"
        : "FOCUS_NFE_TOKEN_HOMOLOGACAO"
      const secretConfig = ambiente === "producao"
        ? (cfg as { focus_token_secret_prod?: string | null }).focus_token_secret_prod
        : (cfg as { focus_token_secret_homolog?: string | null }).focus_token_secret_homolog
      tokenEnvNome = (secretConfig && secretConfig.trim()) || secretLegacyFallback
      token = Deno.env.get(tokenEnvNome)
    }
    if (!token) {
      return respond(500, {
        ok: false,
        erro:
          "Token Focus nao configurado para esta empresa · cole o token no wizard (Configuracoes > Fiscal) ou peca pro admin definir o secret " +
          tokenEnvNome,
      })
    }

    const muniIbge = String(cfg.gov_nfse_municipio_codigo ?? "").replace(/\D/g, "")
    if (muniIbge.length !== 7) {
      return respond(400, { ok: false, erro: "gov_nfse_municipio_codigo invalido (7 digitos)" })
    }

    // #9726 · a IM do prestador na DPS e POR MUNICIPIO: Guaruja do Sul (4206603) rejeita E0120 quando a IM e
    // informada (sem informacoes complementares no CNC NFS-e do municipio emissor), enquanto outros municipios
    // rejeitam E0116 quando a IM NAO vai. erp_gov_nfse_municipios.informa_im (default TRUE = manda a IM = hoje).
    // Resiliente a ordem de deploy: se a coluna ainda nao existir (erro na select), mantem o comportamento atual.
    const { data: munEmi, error: munEmiErr } = await sb
      .from("erp_gov_nfse_municipios")
      .select("informa_im")
      .eq("codigo_ibge", muniIbge)
      .maybeSingle()
    const informaImPrestador = munEmiErr
      ? true
      : ((munEmi as { informa_im?: boolean } | null)?.informa_im ?? true)

    const { data: emp } = await sb
      .from("companies")
      .select("cnpj, razao_social, inscricao_municipal")
      .eq("id", p.company_id)
      .single()
    if (!emp?.cnpj) return respond(400, { ok: false, erro: "Empresa sem CNPJ" })
    const cnpjPrest = String(emp.cnpj).replace(/\D/g, "")
    if (cnpjPrest.length !== 14) return respond(400, { ok: false, erro: "CNPJ empresa invalido" })

    // 3. ref idempotente curto
    const ref = `${p.company_id.slice(0, 8)}-${Date.now()}`

    // FEAT-NFSE-NUMERACAO-v1 · numero/serie atomicos da DPS pelo RPC.
    //   Sempre consome um numero (mesmo se Focus rejeitar) · nunca repete.
    const { data: numRows, error: numErr } = await sb
      .rpc("fn_proximo_numero_nfse", { p_company_id: p.company_id })
    const numRow = Array.isArray(numRows) ? numRows[0] : numRows
    if (numErr || !numRow || numRow.serie == null || numRow.numero == null) {
      return respond(500, {
        ok: false,
        erro: "Falha obter proximo numero NFS-e (RPC fn_proximo_numero_nfse)",
        detalhe: numErr?.message,
      })
    }
    const nfseSerie: string = String(numRow.serie)
    const nfseNumero: number = Number(numRow.numero)
    console.log("emitir.numero_consumido", { ref, serie: nfseSerie, numero: nfseNumero })

    // 4. Cria erp_nfse_emitidas row (status=processando)
    // #32: Simples Nacional (opcao 2 MEI / 3 ME/EPP) NAO destaca ISS na NFS-e — o imposto vai no DAS;
    // aliquota e valor de ISS sao 0 no documento. Empresa NAO-Simples (Lucro Real/Presumido, ex.: FC
    // Pisos) MANTEM o ISS destacado, com a aliquota do resolver (#1306). O regime decide, nao o operador.
    // Opcao do Simples RESOLVIDA sem adivinhar: usa a cadastrada; se nula, deriva do regime tributario;
    // regime desconhecido -> BLOQUEIA (assumir optante OU nao-optante emite nota errada).
    const opcaoSN = resolverOpcaoSN(
      (cfg as { opcao_simples_nacional?: number | null }).opcao_simples_nacional,
      (cfg as { regime_tributario?: string | null }).regime_tributario,
    )
    if (opcaoSN == null) {
      return respond(400, { ok: false, erro: "Configuracao fiscal incompleta: defina a opcao do Simples Nacional (ou o regime tributario) da empresa antes de emitir. O sistema nao adivinha o regime." })
    }
    const isSimples = opcaoSN === 2 || opcaoSN === 3
    const aliqIss = isSimples ? 0 : (aliqOverride ?? (p.servico.aliquota_iss ?? 5))
    const valorIss = isSimples ? 0 : round2(p.servico.valor * aliqIss / 100)

    let nfseId = p.nfse_emitida_id
    if (!nfseId) {
      const { data: row, error } = await sb.from("erp_nfse_emitidas").insert({
        company_id: p.company_id,
        provider: "focusnfe",
        provider_reference: ref,
        ambiente,
        status: "processando",
        valor_servicos: p.servico.valor,
        // #32: Simples -> 0 (ISS no DAS); nao-Simples -> aliquota do resolver/servico.
        aliquota_iss: aliqIss,
        // #32: onde o servico foi prestado + de onde veio a aliquota (procedencia, RD-51).
        municipio_prestacao_ibge: prestacaoIbge,
        municipio_prestacao_nome: prestacaoNome,
        municipio_prestacao_uf: prestacaoUf,
        iss_fonte_aliquota: issFonte,
        descricao_servico: p.servico.descricao,
        codigo_servico: p.servico.codigo_tributacao_nacional_iss,
        tomador_cnpj: (p.tomador?.cpf_cnpj?.length === 14) ? p.tomador.cpf_cnpj : null,
        tomador_cpf: (p.tomador?.cpf_cnpj?.length === 11) ? p.tomador.cpf_cnpj : null,
        tomador_razao_social: p.tomador?.razao_social,
        prestador_cnpj: cnpjPrest,
        prestador_razao_social: emp.razao_social,
        prestador_im: emp.inscricao_municipal,
        serie: nfseSerie,
        numero: String(nfseNumero),
      }).select("id").single()
      if (error || !row) {
        return respond(500, { ok: false, erro: "Falha criar erp_nfse_emitidas", detalhe: error?.message })
      }
      nfseId = row.id
    }

    // 5. Payload Focus NFe (NFS-e Nacional) — aliqIss/valorIss ja computados acima (0 no Simples).
    const focusPayload: Record<string, unknown> = {
      // FEAT-NFSE-NUMERACAO-v1 · serie/numero atomicos (antes era hardcoded 1/1)
      serie_rps: nfseSerie,
      numero_rps: nfseNumero,
      data_emissao: isoBrasilia(),
      data_competencia: dataAtual(),
      codigo_municipio_emissora: Number(muniIbge),
      cnpj_prestador: cnpjPrest,
      // FIX-NFSE-OPCAO-SIMPLES-v1: 1=Nao optante, 2=Optante MEI, 3=Optante ME/EPP
      // (fonte: erp_fiscal_provider_config.opcao_simples_nacional · KGF=3)
      codigo_opcao_simples_nacional: opcaoSN,
      regime_especial_tributacao: 0,    // 0 = Nenhum
      // #32: o municipio da PRESTACAO (local da execucao) quando houver — nao mais sempre o emissor.
      codigo_municipio_prestacao: Number(prestacaoIbge ?? muniIbge),
      codigo_tributacao_nacional_iss: p.servico.codigo_tributacao_nacional_iss,
      descricao_servico: p.servico.descricao,
      valor_servico: p.servico.valor,
      valor_iss: valorIss,   // Simples => 0 (vISS total; o ISS é apurado no DAS). NAO e pAliq.
      tributacao_iss: 1,
      tipo_retencao_iss: 1,  // nao retido
      // E0625 (validacao NFS-e Nacional): com opSimpNac=3 + regApTribSN=1 + ISS NAO retido (tpRetISSQN=1)
      // + sem beneficio municipal, a DPS NAO pode informar pAliq (percentual_aliquota_relativa_municipio) —
      // a aliquota efetiva do Simples vai no DAS, nao na nota. Este payload gov ja NAO envia pAliq (so o
      // vISS total = 0 acima); se um dia for preciso enviar pAliq aqui, faze-lo SOMENTE quando houver
      // retencao do ISS (tpRetISSQN=2/3), beneficio municipal, ou regApTribSN!=1 — nunca zero explicito.
    }
    if (p.servico.codigo_nbs) focusPayload.codigo_nbs = p.servico.codigo_nbs

    // FIX-NFSE-TRIBUTOS-SIMPLES-v1: totTrib obrigatorio no schema ADN.
    //   Pra Simples Nacional (opcao 2=MEI ou 3=ME/EPP), enviamos
    //   percentual_total_tributos_simples_nacional (=pTotTribSN no XML),
    //   parametrizado em erp_fiscal_provider_config.percentual_total_tributos_sn.
    //   Focus auto-preenche indTotTrib=1 + totTrib quando esse campo vem.
    const pTotTribSN = (cfg as { percentual_total_tributos_sn?: number | string | null }).percentual_total_tributos_sn
    if ((opcaoSN === 2 || opcaoSN === 3) && pTotTribSN != null) {
      focusPayload.percentual_total_tributos_simples_nacional = Number(pTotTribSN)
    }

    // FIX-NFSE-REGIME-APURACAO-SN-v1: regApTribSN obrigatorio pra optante SN ME/EPP (E0166).
    //   Focus JSON regime_tributario_simples_nacional · XML regApTribSN
    //   1 = federais+municipal pelo SN · 2 = federais SN + ISS fora · 3 = ambos fora
    const regApSN = (cfg as { regime_apuracao_sn?: number | null }).regime_apuracao_sn
    if ((opcaoSN === 2 || opcaoSN === 3) && regApSN != null) {
      focusPayload.regime_tributario_simples_nacional = Number(regApSN)
    }

    // inscricao_municipal_prestador · so se cadastrada E se o municipio emissor informa IM (#9726 · por municipio:
    // ausencia evita E0120 onde a IM nao deve ir; presenca evita E0116 onde ela e exigida).
    if (informaImPrestador && emp.inscricao_municipal && String(emp.inscricao_municipal).trim()) {
      focusPayload.inscricao_municipal_prestador = String(emp.inscricao_municipal).trim()
    }

    if (p.tomador?.cpf_cnpj) {
      const doc = p.tomador.cpf_cnpj.replace(/\D/g, "")
      if (doc.length === 14) focusPayload.cnpj_tomador = doc
      else if (doc.length === 11) focusPayload.cpf_tomador = doc
      if (p.tomador.razao_social) focusPayload.razao_social_tomador = p.tomador.razao_social
    }

    // 6. POST /v2/nfsen?ref=...
    const base = focusBase(ambiente)
    const postUrl = `${base}/v2/nfsen?ref=${encodeURIComponent(ref)}`
    let postStatus = 0
    let postBody = ""
    let postErr: string | null = null
    try {
      const r = await fetch(postUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: basicAuth(token),
          "User-Agent": "PSGestao-ERP/3.0",
        },
        body: JSON.stringify(focusPayload),
      })
      postStatus = r.status
      postBody = await r.text()
    } catch (e) {
      postErr = e instanceof Error ? `${e.name}: ${e.message}` : String(e)
    }
    // FIX-NFSE-EMITIR-UPDATE-FINALLY-v1 · log diagnostico (sem token)
    console.log("emitir.focus_post", {
      ref,
      ambiente,
      postStatus,
      postErr,
      bodyPreview: postBody.slice(0, 500),
    })

    // 7. Consulta status (aguarda 2s)
    await new Promise((res) => setTimeout(res, 2000))
    let getStatus = 0
    let getBody = ""
    let getErr: string | null = null
    try {
      const r2 = await fetch(`${base}/v2/nfsen/${encodeURIComponent(ref)}`, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: basicAuth(token),
          "User-Agent": "PSGestao-ERP/3.0",
        },
      })
      getStatus = r2.status
      getBody = await r2.text()
    } catch (e) {
      getErr = e instanceof Error ? `${e.name}: ${e.message}` : String(e)
    }
    console.log("emitir.focus_get", {
      ref,
      getStatus,
      getErr,
      bodyPreview: getBody.slice(0, 500),
    })

    // 8. Parse resposta Focus
    let getJson: Record<string, unknown> | null = null
    try { getJson = getBody ? JSON.parse(getBody) : null } catch { getJson = null }
    let postJson: Record<string, unknown> | null = null
    try { postJson = postBody ? JSON.parse(postBody) : null } catch { postJson = null }

    const statusFocus = (getJson?.status as string) ?? (postJson?.status as string) ?? "desconhecido"
    const codigoVerif = (getJson?.codigo_verificacao as string)
      ?? (postJson?.codigo_verificacao as string)
      ?? null
    const numero = (getJson?.numero as string)
      ?? (getJson?.numero_nfse as string)
      ?? null
    const erros = (getJson?.erros as unknown[]) ?? (postJson?.erros as unknown[]) ?? null
    const mensagem = (getJson?.mensagem_sefaz as string)
      ?? (getJson?.motivo_status as string)
      ?? (postJson?.mensagem as string)
      ?? (erros && erros.length > 0 ? JSON.stringify(erros) : null)

    // 9. Mapeia status Focus -> nosso enum
    // FIX-NFSE-EMITIR-GRAVAR-RETORNO-v1:
    //   - POST nao-2xx (ou erro de rede) -> rejeitada SEMPRE, motivo extraido da Focus.
    //   - POST 2xx -> usa status do GET pra fechar (caso ja deu tempo) ou processando.
    const postFalhou = !!postErr || postStatus === 0 || postStatus >= 400
    let statusLocal: "autorizada" | "rejeitada" | "processando" | "cancelada"
    let motivoFinal: string | null = null

    if (postFalhou) {
      statusLocal = "rejeitada"
      motivoFinal = montarMotivoRejeicao(postJson)
        ?? postErr
        ?? (postBody && postBody.length > 0 ? postBody.slice(0, 500) : `Focus retornou HTTP ${postStatus}`)
    } else {
      statusLocal =
        statusFocus === "autorizado" ? "autorizada" :
        statusFocus === "cancelado" ? "cancelada" :
        (statusFocus === "erro_autorizacao" || statusFocus === "denegado") ? "rejeitada" :
        "processando"
      if (statusLocal === "rejeitada") {
        motivoFinal = montarMotivoRejeicao(getJson) ?? mensagem
      }
    }

    // 10. Update erp_nfse_emitidas
    // FIX-NFSE-EMITIR-UPDATE-FINALLY-v1:
    //   - .select("id") pra confirmar rows_affected
    //   - log erro do update (causa #253 nao funcionou: coluna 'chave_acesso'
    //     nao existe na tabela -> PostgREST 400 silenciado).
    //     Corrigido: usar codigo_verificacao (que existe) e remover chave_acesso.
    const updatePayload: Record<string, unknown> = {
      status: statusLocal,
      numero,
      motivo_rejeicao: statusLocal === "rejeitada" ? motivoFinal : null,
      provider_raw: {
        post: { status: postStatus, body: postBody.slice(0, 4000), erro: postErr },
        get: { status: getStatus, body: getBody.slice(0, 4000), erro: getErr },
      },
    }
    if (codigoVerif) updatePayload.codigo_verificacao = codigoVerif

    const { data: upRows, error: upErr } = await sb
      .from("erp_nfse_emitidas")
      .update(updatePayload)
      .eq("id", nfseId)
      .select("id")
    console.log("emitir.update_result", {
      nfseId,
      statusLocal,
      rows_affected: upRows?.length ?? 0,
      upErr: upErr?.message,
    })
    if (upErr || !upRows || upRows.length === 0) {
      return respond(500, {
        ok: false,
        erro: "Falha persistir resposta Focus em erp_nfse_emitidas",
        detalhe: upErr?.message ?? "Update afetou 0 linhas",
        status_focus: statusFocus,
        status_local: statusLocal,
        mensagem: motivoFinal ?? mensagem,
        resposta_focus: {
          post: { status: postStatus, body: postBody.slice(0, 1500), erro: postErr },
          get: { status: getStatus, body: getBody.slice(0, 1500), erro: getErr },
        },
      })
    }

    // FIX-NFSE-TRIBUTOS-SIMPLES-v1 (bonus UX):
    //   Sempre devolve HTTP 200 com ok:false em rejeicao Focus, em vez
    //   de 502 que faz supabase.functions.invoke() jogar erro generico
    //   "non-2xx" no front · agora o modal le data.mensagem direto.
    //   500 fica reservado pra erro interno real (catch).
    return respond(200, {
      ok: statusLocal === "autorizada" || statusLocal === "processando",
      status_focus: statusFocus,
      status_local: statusLocal,
      ref,
      nfse_emitida_id: nfseId,
      codigo_verificacao: codigoVerif,
      numero,
      mensagem: motivoFinal ?? mensagem,
      ambiente,
      cnpj_prestador: cnpjPrest,
      municipio_ibge: muniIbge,
      resposta_focus: {
        post: { status: postStatus, body: postBody.slice(0, 1500), erro: postErr },
        get: { status: getStatus, body: getBody.slice(0, 1500), erro: getErr },
      },
    })
  } catch (e) {
    return respond(500, {
      ok: false,
      erro: "Erro interno",
      detalhe: e instanceof Error ? `${e.name}: ${e.message}\n${e.stack}` : String(e),
    })
  }
})
