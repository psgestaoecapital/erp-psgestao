/**
 * RTC · Nota de débito de PAGAMENTO ANTECIPADO (finNFe=6, tpNFDebito=06) e a ligação automática com a nota de entrega
 * do mesmo pedido (grupo VD). RD-107 · trilha RADAR-8640f2dce6. Decisão do CEO 08/12: "os dois, campo primeiro" — o
 * campo manual está em rtcAntecipacao.ts; este módulo é a BASE para o ERP emitir a nota de adiantamento.
 *
 * Fontes (texto oficial):
 *   - NT 2025.002 v1.60 (docs/fiscal/nt/NT_2025.002_v1.60_RTC_NF-e_IBS_CBS_IS.pdf): B09 obs. 1 (dhEmi = data do
 *     pagamento antecipado), B25/B25.1 (finNFe 6, tpNFDebito 06), regras B25-80 (1001, exceções 2/3/4), B25-120 (1162),
 *     B25.1-10 (1139), B25.1-20 (1009), B25.1-30 (1289), B09-20 (exceção do atraso para tpNFDebito 06), UB14-70 (06 =
 *     "Não limitar" cClassTrib), J01 (veicProd não exigido no tipo 06).
 *   - NT 2026.008 v1.01: grupo NB (ICMSPrevistoPagtoAntecip/vICMSPrevisto, 1-1 por item), regras NB01-10/20 (1280) e
 *     NB01-30 (1281).
 *   - Provedor (referência oficial de campos da NF-e): finalidade_emissao 6, tipo_nota_debito,
 *     icms_valor_previsto_pagamento_antecipado (item).
 *
 * EMISSÃO DESLIGADA (A CONFIRMAR, não aplicado — RD-107 "nunca induzir o cliente a erro"):
 *   1. A nota de débito só leva IBS/CBS (B25-80); o emissor ainda não calcula IBS/CBS de produto (só no veículo).
 *   2. A NT não diz como repartir um adiantamento PARCIAL entre os itens do pedido (quantidade × valor).
 *   3. vICMSPrevisto ("ICMS que incidirá no fornecimento futuro") depende da mesma repartição.
 *   Enquanto houver pendência, pendenciasEmissaoAntecipacao() devolve a lista e a tela mostra o botão desligado.
 *
 * O que JÁ funciona: a nota de entrega do pedido puxa sozinha as chaves das notas de adiantamento AUTORIZADAS desse
 * pedido (chavesAntecipacaoDoPedido), além das que o usuário digitar.
 *
 * Módulo PURO (sem I/O).
 */
import { chavesAntecipacaoUnicas, conferirChaveAntecipacao } from './rtcAntecipacao'

export const NORMA_NOTA_DEBITO_ANTECIPACAO = 'NT 2025.002 v1.60 B25/B25.1/B25-80 + NT 2026.008 NB01 · PL_010i v1.02'
export const TIPO_NOTA_DEBITO_ANTECIPACAO = '06'

export const TIPOS_NOTA_DEBITO: Record<string, string> = {
  '01': 'Transferência de créditos para cooperativas',
  '02': 'Anulação de crédito por saídas imunes/isentas',
  '03': 'Débitos de notas fiscais não processadas na apuração',
  '04': 'Multa e juros',
  '05': 'Transferência de crédito na sucessão',
  '06': 'Pagamento antecipado',
  '07': 'Perda em estoque',
  '08': 'Desenquadramento do Simples Nacional',
  '09': 'Retorno por recusa parcial na entrega',
}

export interface FalhaNotaDebito { regra: string; codigo: number | null; mensagem: string; item?: number }

export interface ItemNotaDebito {
  temIcms?: boolean
  temIssqn?: boolean
  temIi?: boolean
  temIcmsUfDest?: boolean
  temImpostoDevolvido?: boolean
  temPis?: boolean
  temCofins?: boolean
  temIpi?: boolean
  /** vICMSPrevisto (NB02). null/undefined = grupo NB01 não informado. 0 é válido (sem ICMS no fornecimento). */
  icmsPrevisto?: number | null
}

const doisDigitos = (v: unknown) => {
  const d = String(v ?? '').replace(/\D/g, '')
  return d ? d.padStart(2, '0') : ''
}

/**
 * Regras da nota de débito e do grupo NB. `finalidade` = 'debito' para finNFe 6. Para uma nota que não é de débito,
 * só confere que não veio tpNFDebito nem NB01 (B25.1-10, NB01-20).
 */
export function conferirNotaDebito(p: {
  modelo: 55 | 65
  finalidade: string
  tipoNotaDebito?: string | null
  tipoOperacao?: 0 | 1
  dataEmissaoISO?: string | null
  itens: ItemNotaDebito[]
}): FalhaNotaDebito[] {
  const f: FalhaNotaDebito[] = []
  const debito = p.finalidade === 'debito'
  const tipo = doisDigitos(p.tipoNotaDebito)
  p.itens.forEach((it, i) => {
    if (it.icmsPrevisto != null && p.modelo === 65) f.push({ regra: 'NB01-10', codigo: 1280, item: i + 1, mensagem: 'O ICMS previsto do adiantamento não vai em cupom (NFC-e).' })
  })
  if (p.modelo === 65) {
    if (debito || tipo) f.push({ regra: 'B25', codigo: null, mensagem: 'Nota de débito só existe na NF-e modelo 55.' })
    return f
  }
  if (!debito) {
    if (tipo) f.push({ regra: 'B25.1-10', codigo: 1139, mensagem: 'Tipo de nota de débito só vai em nota de débito.' })
    p.itens.forEach((it, i) => {
      if (it.icmsPrevisto != null) f.push({ regra: 'NB01-20', codigo: 1280, item: i + 1, mensagem: 'ICMS previsto só vai na nota de adiantamento (débito tipo 06).' })
    })
    return f
  }
  if ((p.tipoOperacao ?? 1) !== 1) f.push({ regra: 'B25-120', codigo: 1162, mensagem: 'Nota de débito é sempre de saída.' })
  if (!tipo) { f.push({ regra: 'B25.1-20', codigo: 1009, mensagem: 'Informe o tipo da nota de débito.' }); return f }
  if (!(tipo in TIPOS_NOTA_DEBITO)) f.push({ regra: 'XSD', codigo: null, mensagem: `Tipo de nota de débito ${tipo} não existe.` })
  if (tipo === '03' || tipo === '08') f.push({ regra: 'B25.1-30', codigo: 1289, mensagem: `O tipo ${tipo} de nota de débito está bloqueado pela SEFAZ.` })
  const antecipado = tipo === '06'
  const ano = String(p.dataEmissaoISO ?? '').slice(0, 4)
  p.itens.forEach((it, i) => {
    const n = i + 1
    // B25-80: débito só leva IBS/CBS. Exceções do tipo 06: PIS/COFINS em 2026 (exc. 2), IPI (exc. 3), NB01 (exc. 4).
    const proibidos: string[] = []
    if (it.temIcms) proibidos.push('ICMS')
    if (it.temIssqn) proibidos.push('ISSQN')
    if (it.temIi) proibidos.push('II')
    if (it.temIcmsUfDest) proibidos.push('ICMS UF destino')
    if (it.temImpostoDevolvido) proibidos.push('imposto devolvido')
    if (it.temIpi && !antecipado) proibidos.push('IPI')
    if ((it.temPis || it.temCofins) && !(antecipado && ano === '2026')) proibidos.push('PIS/COFINS')
    if (proibidos.length) f.push({ regra: 'B25-80', codigo: 1001, item: n, mensagem: `Item ${n}: nota de débito não leva ${proibidos.join(', ')}.` })
    if (antecipado && it.icmsPrevisto == null) f.push({ regra: 'NB01-30', codigo: 1281, item: n, mensagem: `Item ${n}: informe o ICMS previsto na entrega (0 se não houver).` })
    if (!antecipado && it.icmsPrevisto != null) f.push({ regra: 'NB01-20', codigo: 1280, item: n, mensagem: `Item ${n}: ICMS previsto só vai na nota de adiantamento (tipo 06).` })
    if (it.icmsPrevisto != null && (!(it.icmsPrevisto >= 0) || Math.round(it.icmsPrevisto * 100) !== it.icmsPrevisto * 100)) {
      f.push({ regra: 'XSD-NB02', codigo: null, item: n, mensagem: `Item ${n}: ICMS previsto com no máximo 2 casas, sem negativo.` })
    }
  })
  return f
}

/**
 * O que ainda impede o ERP de emitir a nota de adiantamento. Lista vazia = pode emitir. Hoje NUNCA vem vazia: os três
 * itens dependem de regra que a norma não fixa ou de cálculo que o emissor não faz (ver cabeçalho).
 */
export function pendenciasEmissaoAntecipacao(ctx: {
  ibsCbsProdutoNoEmissor: boolean
  regraRateioAdiantamento: boolean
  regraIcmsPrevisto: boolean
}): string[] {
  const p: string[] = []
  if (!ctx.ibsCbsProdutoNoEmissor) p.push('O emissor ainda não calcula IBS/CBS de produto, e a nota de adiantamento só leva IBS/CBS.')
  if (!ctx.regraRateioAdiantamento) p.push('Falta a regra de como o valor adiantado se reparte nos itens do pedido (a norma não fixa; o contador define).')
  if (!ctx.regraIcmsPrevisto) p.push('Falta a regra do ICMS previsto na entrega de cada item (depende da mesma repartição).')
  return p
}

/** Estado de hoje (08/12/2026): nenhum dos três pré-requisitos existe. Muda só com PR que entregue cada um. */
export const PRE_REQUISITOS_ANTECIPACAO = {
  ibsCbsProdutoNoEmissor: false,
  regraRateioAdiantamento: false,
  regraIcmsPrevisto: false,
} as const

export interface NotaEmitidaResumo {
  chave?: string | null
  status?: string | null
  finalidade?: string | null
  tipo_nota_debito?: string | null
  modelo?: string | null
}

/**
 * Chaves que a nota de entrega do pedido referencia sozinha: notas de débito tipo 06, AUTORIZADAS, modelo 55, deste
 * pedido, com chave válida (VD03-10/20). Cancelada, rejeitada, em processamento ou de outro tipo ficam de fora.
 */
export function chavesAntecipacaoDoPedido(notas: NotaEmitidaResumo[]): string[] {
  const ok = notas.filter((n) =>
    n.status === 'autorizada'
    && n.finalidade === 'debito'
    && doisDigitos(n.tipo_nota_debito) === TIPO_NOTA_DEBITO_ANTECIPACAO
    && (n.modelo == null || String(n.modelo) === '55')
    && !!n.chave
    && conferirChaveAntecipacao(String(n.chave), null).length === 0)
  return chavesAntecipacaoUnicas(ok.map((n) => String(n.chave)))
}

/** Une as chaves automáticas do pedido com as digitadas, sem repetir (VD03-05), automáticas primeiro. */
export function unirChavesAntecipacao(automaticas: string[], digitadas: string[]): string[] {
  return chavesAntecipacaoUnicas([...automaticas, ...digitadas])
}

/** Chaves do provedor na raiz da nota de débito. Fora do débito → {}. */
export function camposNotaDebitoFocus(p: { finalidade: string; tipoNotaDebito?: string | null }): Record<string, string> {
  if (p.finalidade !== 'debito') return {}
  const tipo = doisDigitos(p.tipoNotaDebito)
  return tipo ? { tipo_nota_debito: tipo } : {}
}

/** Chave do provedor no item (grupo NB). Só na nota de débito tipo 06; null/undefined → {}. 0 vai (é valor válido). */
export function campoIcmsPrevistoFocus(p: { tipoNotaDebito?: string | null; icmsPrevisto?: number | null }): Record<string, number> {
  if (doisDigitos(p.tipoNotaDebito) !== TIPO_NOTA_DEBITO_ANTECIPACAO || p.icmsPrevisto == null) return {}
  return { icms_valor_previsto_pagamento_antecipado: Math.round(p.icmsPrevisto * 100) / 100 }
}
