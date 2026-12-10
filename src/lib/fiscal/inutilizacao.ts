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
// Consulta das inutilizações: só a da NF-e (GET /v2/nfe/inutilizacoes) está documentada pelo emissor. Para a NFC-e a
// documentação diz apenas "análogo" — sem prova, NÃO se chama endpoint incerto: a tela orienta a conferir no painel do
// emissor (I7 do 2º revisor). Quando houver documentação explícita, troque para true e devolva o caminho.
export const CONSULTA_INUTILIZACOES_NFCE_DOCUMENTADA = false
export function caminhoConsultaInutilizacoes(modelo: ModeloInutilizacao): string | null {
  if (modelo === 65) return CONSULTA_INUTILIZACOES_NFCE_DOCUMENTADA ? '/v2/nfce/inutilizacoes' : null
  return '/v2/nfe/inutilizacoes'
}
// N1 (RD-107): série/ambiente sem nenhuma nota emitida NESTE sistema — o ERP não sabe o que houve fora dele. Mesmo texto
// do bloqueio em fn__fiscal_inutilizacao_bloqueios; a tela mostra ao abrir o painel.
export const MSG_SERIE_SEM_NOTA_NO_SISTEMA = 'Este sistema não tem nota emitida nesta série e ambiente, então não consegue conferir se estes números já foram usados em outro sistema ou se ainda serão. Se foram pulados fora daqui, inutilize pelo painel do emissor ou com o contador.'
export const MSG_CONFERIR_PAINEL_NFCE = 'Na NFC-e, a consulta de inutilizações não está documentada pelo emissor: confira o pedido no painel do emissor antes de qualquer nova tentativa.'

// Resumo de confirmação antes de enviar (B3): o que vai sair, em uma linha, com o aviso de que não se desfaz.
export function resumoConfirmacao(p: { modelo: number; serie: number; numeroInicial: number; numeroFinal: number; ambiente: number }): string {
  const n = p.numeroFinal - p.numeroInicial + 1
  const faixa = n === 1 ? `nº ${p.numeroInicial}` : `${p.numeroInicial} a ${p.numeroFinal}`
  return `${n} ${n === 1 ? 'número' : 'números'}, ${faixa}, série ${p.serie}, modelo ${p.modelo === 65 ? 'NFC-e (65)' : 'NF-e (55)'}, ${p.ambiente === 1 ? 'PRODUÇÃO' : 'HOMOLOGAÇÃO'} — não se desfaz.`
}

// cStat que dizem "a faixa já está inutilizada / já existe pedido com a mesma faixa": o pedido pode ter sido aceito
// antes (resposta perdida) — vai para "conferir no emissor", nunca para "rejeitada" (I2 do 2º revisor).
export const CSTAT_CONFERIR_NO_EMISSOR = new Set(['256', '563'])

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
  if (cstat != null && CSTAT_CONFERIR_NO_EMISSOR.has(cstat)) {
    return {
      status: 'enviada', protocolo: null, codigoStatus,
      motivo: `${msg ?? `A SEFAZ informou o código ${cstat}`} — a faixa pode já estar inutilizada por um envio anterior; confira no emissor o protocolo antes de considerar concluído.`,
      conferirNoEmissor: true,
    }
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

// Procura, na consulta do emissor (lista), o registro da MESMA série e faixa. Se houver mais de um (ex.: um envio
// recusado e outro aceito), PREFERE o que tem protocolo e código 102; só cai para os outros se não houver (I5).
export function acharNaConsulta(raw: unknown, p: { serie: number; numeroInicial: number; numeroFinal: number }): Record<string, unknown> | null {
  const lista = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).inutilizacoes)
    ? ((raw as Record<string, unknown>).inutilizacoes as unknown[]) : []
  const mesmos = lista.filter((it): it is Record<string, unknown> => !!it && typeof it === 'object'
    && Number((it as Record<string, unknown>).serie) === p.serie
    && Number((it as Record<string, unknown>).numero_inicial) === p.numeroInicial
    && Number((it as Record<string, unknown>).numero_final) === p.numeroFinal)
  const homologado = mesmos.find((o) => texto(o.status_sefaz) === CSTAT_INUTILIZACAO_HOMOLOGADA
    && (texto(o.protocolo_sefaz) ?? texto(o.protocolo) ?? texto(o.numero_protocolo)) != null)
  return homologado ?? mesmos[0] ?? null
}

type PreviaMsg = { motivos?: string[]; usados?: Array<{ numero: number; status: string; serie_desconhecida?: boolean }>; faixa_ja_enviada?: boolean } | null

// Erros das funções do banco (fn_fiscal_inutilizacao_*) → linguagem do usuário, com o porquê e o que fazer.
export function mensagemErroInutilizacao(erro: string | null | undefined, previa?: PreviaMsg): string {
  const e = String(erro ?? '').toLowerCase()
  if (previa?.motivos?.length) return previa.motivos.join(' ')
  if (e.includes('gerencia')) return 'Só a gerência da empresa (dono, sócio, diretor ou gerente) pode inutilizar numeração, porque o pedido aceito pela SEFAZ não se desfaz. Peça a essa pessoa.'
  if (e.includes('sem permissao')) return 'Você não tem permissão para inutilizar numeração nesta empresa. Peça a quem administra a empresa.'
  if (e.includes('justificativa')) return `A justificativa precisa ter de ${JUSTIFICATIVA_MIN} a ${JUSTIFICATIVA_MAX} caracteres (regra da SEFAZ).`
  if (e.includes('ano corrente')) return 'O emissor só inutiliza números do ano corrente. Números de ano anterior: trate com o contador.'
  if (e.includes('so rascunho')) return 'Este pedido já foi enviado. Acompanhe a situação na lista de pedidos.'
  if (e.includes('reenvio recente')) return 'Este pedido foi reenviado há menos de 2 minutos e o retorno da SEFAZ pode ainda estar a caminho. Aguarde e use "Conferir no emissor" antes de reenviar de novo.'
  if (e.includes('so pedido enviado')) return 'Só pedidos na situação "enviada" podem ser reenviados ou conferidos.'
  if (e.includes('bloqueada') || e.includes('ja usado') || e.includes('ja existe inutilizacao') || e.includes('ja enviada')) {
    const usados = previa?.usados ?? []
    if (usados.length) {
      const lista = usados.slice(0, 10).map((u) => `nº ${u.numero} (${u.serie_desconhecida ? 'nota sem série registrada' : u.status})`).join(', ')
      return `Não dá para inutilizar: já há nota registrada com ${lista}. Só números sem nota podem ser inutilizados — ajuste a faixa.`
    }
    return 'Esta faixa já tem pedido de inutilização enviado ou concluído. Confira a lista de pedidos.'
  }
  if (e.includes('faixa') || e.includes('serie') || e.includes('modelo') || e.includes('ambiente')) {
    return 'Confira os dados: modelo 55 ou 65, série de 0 a 999, número inicial 1 ou mais e final igual ou maior que o inicial.'
  }
  return erro ? `Não foi possível concluir: ${erro}.` : 'Não foi possível concluir agora. Tente de novo em instantes.'
}
