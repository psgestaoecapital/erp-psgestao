// RD-107 · dossiê NF-e/NFC-e SC-PR, item 1 · INUTILIZAÇÃO de faixa de numeração (Ajuste SINIEF 07/2005, cl. 14ª).
// Regras PURAS (sem rede/banco) usadas pela rota /api/fiscal/nfe/inutilizar e pelo teste:
//  - montar o corpo do pedido ao emissor (POST /v2/nfe/inutilizacao · /v2/nfce/inutilizacao);
//  - interpretar o retorno do emissor SEM presumir sucesso: "inutilizada" só com protocolo da SEFAZ;
//  - classificar falha de rede/HTTP (recusa do emissor ≠ resposta que não chegou);
//  - traduzir os erros das funções do banco para a linguagem do usuário (porquê + o que fazer).
// A documentação do emissor NÃO publica o esquema da resposta: o JSON completo é guardado
// (erp_fiscal_inutilizacao.resposta_provider) e aqui se leem, de forma defensiva, os mesmos campos que
// src/lib/fiscal/providers/focusnfe.ts já lê em cancelamento/carta de correção.

export type ModeloInutilizacao = 55 | 65

export const JUSTIFICATIVA_MIN = 15   // regra da SEFAZ (mesma da tabela/RPC da #8176)
export const JUSTIFICATIVA_MAX = 255

// cStat da SEFAZ para "Inutilização de número homologado".
export const CSTAT_INUTILIZACAO_HOMOLOGADA = '102'

export interface PedidoInutilizacao {
  serie: number
  numeroInicial: number
  numeroFinal: number
  justificativa: string
}

export interface CorpoInutilizacaoFocus {
  cnpj: string
  serie: string
  numero_inicial: string
  numero_final: string
  justificativa: string
}

export function caminhoInutilizacao(modelo: ModeloInutilizacao): string {
  return modelo === 65 ? '/v2/nfce/inutilizacao' : '/v2/nfe/inutilizacao'
}
export function caminhoConsultaInutilizacoes(modelo: ModeloInutilizacao): string {
  return modelo === 65 ? '/v2/nfce/inutilizacoes' : '/v2/nfe/inutilizacoes'
}

// Valida e monta o corpo. Devolve o motivo (em linguagem do usuário) quando inválido — nunca envia pedido torto.
export function montarCorpoInutilizacao(cnpj: string, p: PedidoInutilizacao): { ok: true; corpo: CorpoInutilizacaoFocus } | { ok: false; motivo: string } {
  const doc = String(cnpj ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase()
  if (doc.length !== 14) return { ok: false, motivo: 'CNPJ da empresa ausente ou inválido no cadastro — corrija em Configurações > Empresa.' }
  const serie = Number(p.serie)
  if (!Number.isInteger(serie) || serie < 0 || serie > 999) return { ok: false, motivo: 'A série precisa ser um número de 0 a 999.' }
  const ini = Number(p.numeroInicial)
  const fim = Number(p.numeroFinal)
  if (!Number.isInteger(ini) || !Number.isInteger(fim) || ini < 1 || fim < ini || fim > 999_999_999) {
    return { ok: false, motivo: 'Faixa inválida: o número inicial precisa ser 1 ou mais e o final igual ou maior que o inicial.' }
  }
  const just = String(p.justificativa ?? '').trim()
  if (just.length < JUSTIFICATIVA_MIN) return { ok: false, motivo: `A justificativa precisa de pelo menos ${JUSTIFICATIVA_MIN} caracteres (regra da SEFAZ).` }
  if (just.length > JUSTIFICATIVA_MAX) return { ok: false, motivo: `A justificativa pode ter no máximo ${JUSTIFICATIVA_MAX} caracteres.` }
  return {
    ok: true,
    corpo: { cnpj: doc, serie: String(serie), numero_inicial: String(ini), numero_final: String(fim), justificativa: just },
  }
}

export type SituacaoRetorno = 'inutilizada' | 'rejeitada' | 'enviada'

export interface RetornoInutilizacao {
  status: SituacaoRetorno
  protocolo: string | null
  codigoStatus: number | null
  motivo: string
  conferirNoEmissor: boolean
}

const texto = (v: unknown): string | null => {
  if (v == null) return null
  const s = String(v).trim()
  return s ? s : null
}

function mensagemDe(obj: Record<string, unknown>): string | null {
  const erros = Array.isArray(obj.erros)
    ? (obj.erros as Array<Record<string, unknown>>).map((e) => [texto(e?.codigo), texto(e?.mensagem)].filter(Boolean).join(': ')).filter(Boolean).join(' | ')
    : ''
  return texto(obj.mensagem_sefaz) ?? texto(obj.mensagem) ?? (erros || null)
}

// Interpreta a resposta 200 do emissor. Sucesso SÓ com protocolo + (cStat 102 ou status "autorizado").
// Recusa explícita (status de erro ou cStat diferente de 102) → rejeitada. Qualquer outra coisa → enviada + conferir.
export function interpretarRetornoInutilizacao(raw: unknown): RetornoInutilizacao {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const status = (texto(obj.status) ?? '').toLowerCase()
  const cstat = texto(obj.status_sefaz)
  const protocolo = texto(obj.protocolo_sefaz) ?? texto(obj.protocolo) ?? texto(obj.numero_protocolo)
  const codigoStatus = cstat && /^\d+$/.test(cstat) ? Number(cstat) : null
  const msg = mensagemDe(obj)

  const homologada = cstat === CSTAT_INUTILIZACAO_HOMOLOGADA || status === 'autorizado'
  if (homologada && protocolo) {
    return { status: 'inutilizada', protocolo, codigoStatus, motivo: msg ?? 'Inutilização de número homologada pela SEFAZ.', conferirNoEmissor: false }
  }
  const recusaExplicita = ['erro_autorizacao', 'erro', 'rejeitado', 'denegado'].includes(status)
    || (cstat != null && cstat !== CSTAT_INUTILIZACAO_HOMOLOGADA)
  if (recusaExplicita) {
    return { status: 'rejeitada', protocolo: null, codigoStatus, motivo: msg ?? `A SEFAZ recusou o pedido${cstat ? ` (código ${cstat})` : ''}.`, conferirNoEmissor: false }
  }
  return {
    status: 'enviada', protocolo: null, codigoStatus,
    motivo: msg
      ? `${msg} — o emissor não devolveu protocolo da SEFAZ; confira no emissor antes de considerar a faixa inutilizada.`
      : 'O emissor respondeu sem protocolo da SEFAZ; confira no emissor antes de considerar a faixa inutilizada.',
    conferirNoEmissor: true,
  }
}

// Falha de chamada ao emissor (FiscalError ou erro de rede). Recusa HTTP 4xx = o pedido NÃO saiu para a SEFAZ →
// rejeitada (o usuário corrige e cria outro). 5xx/timeout/rede = não se sabe se saiu → enviada + conferir no emissor.
export function classificarFalhaInutilizacao(err: { code?: string; message?: string; details?: Record<string, unknown> } | null | undefined): RetornoInutilizacao {
  const status = Number(err?.details?.status ?? NaN)
  const corpo = err?.details?.body
  const doCorpo = corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? mensagemDe(corpo as Record<string, unknown>) : null
  const base = doCorpo ?? texto(err?.message) ?? 'Falha ao falar com o emissor.'
  if (Number.isFinite(status) && status >= 400 && status < 500) {
    const porque = status === 401 || status === 403
      ? 'o emissor recusou o acesso (token ou permissão da empresa no emissor)'
      : status === 415 ? 'o emissor recusou o formato do pedido'
        : 'o emissor recusou os dados do pedido'
    return { status: 'rejeitada', protocolo: null, codigoStatus: null, motivo: `Pedido não enviado à SEFAZ: ${porque} — ${base}`, conferirNoEmissor: false }
  }
  return {
    status: 'enviada', protocolo: null, codigoStatus: null,
    motivo: `Sem resposta confirmada do emissor (${base}). O pedido pode ter chegado à SEFAZ — use "Conferir no emissor" antes de tentar de novo.`,
    conferirNoEmissor: true,
  }
}

// Procura, na consulta do emissor (lista), o registro da MESMA série e faixa.
export function acharNaConsulta(raw: unknown, p: { serie: number; numeroInicial: number; numeroFinal: number }): Record<string, unknown> | null {
  const lista = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).inutilizacoes)
    ? ((raw as Record<string, unknown>).inutilizacoes as unknown[]) : []
  for (const it of lista) {
    if (!it || typeof it !== 'object') continue
    const o = it as Record<string, unknown>
    if (Number(o.serie) === p.serie && Number(o.numero_inicial) === p.numeroInicial && Number(o.numero_final) === p.numeroFinal) return o
  }
  return null
}

// Erros das funções do banco (fn_fiscal_inutilizacao_*) → linguagem do usuário, com o porquê e o que fazer.
export function mensagemErroInutilizacao(erro: string | null | undefined, previa?: { usados?: Array<{ numero: number; status: string; serie_desconhecida?: boolean }>; faixa_ja_enviada?: boolean } | null): string {
  const e = String(erro ?? '').toLowerCase()
  if (e.includes('sem permissao')) return 'Você não tem permissão para inutilizar numeração nesta empresa. Peça a quem administra a empresa.'
  if (e.includes('justificativa')) return `A justificativa precisa ter de ${JUSTIFICATIVA_MIN} a ${JUSTIFICATIVA_MAX} caracteres (regra da SEFAZ).`
  if (e.includes('ano corrente')) return 'O emissor só inutiliza números do ano corrente. Números de ano anterior: trate com o contador.'
  if (e.includes('so rascunho')) return 'Este pedido já foi enviado. Acompanhe a situação na lista de pedidos.'
  if (e.includes('ja usado') || e.includes('ja existe inutilizacao') || e.includes('ja enviada')) {
    const usados = previa?.usados ?? []
    if (usados.length) {
      const lista = usados.slice(0, 10).map((u) => `nº ${u.numero} (${u.serie_desconhecida ? 'nota sem série registrada' : u.status})`).join(', ')
      return `Não dá para inutilizar: ${lista} já tem nota. Só números que NUNCA foram autorizados podem ser inutilizados — ajuste a faixa.`
    }
    return 'Esta faixa já tem pedido de inutilização enviado ou concluído. Confira a lista de pedidos.'
  }
  if (e.includes('faixa') || e.includes('serie') || e.includes('modelo') || e.includes('ambiente')) {
    return 'Confira os dados: modelo 55 ou 65, série de 0 a 999, número inicial 1 ou mais e final igual ou maior que o inicial.'
  }
  return erro ? `Não foi possível concluir: ${erro}.` : 'Não foi possível concluir agora. Tente de novo em instantes.'
}
