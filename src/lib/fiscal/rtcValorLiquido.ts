/**
 * RTC · Valor líquido do item e da nota na NF-e/NFC-e (NT 2026.008 v1.01, pacote PL_010i v1.02).
 * RD-107 · trilha RADAR-8640f2dce6 · PR D, fatia 1 (vUnComLiq / vProdLiq / vProdLiqTot).
 *
 * O QUE A NORMA DIZ (texto da NT em docs/fiscal/nt, conferido com o XSD do pacote
 * docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe/leiauteNFe_v4.00.xsd):
 *   - I11b vUnComLiq (TDec_1110v, 0 a 10 casas): "Valor unitário de comercialização do produto ou
 *     serviço, sem a inclusão de tributos".
 *   - I11c vProdLiq (TDec_1302, 2 casas): "Valor líquido do produto ou serviço, sem a inclusão de
 *     tributos". No XSD, vUnComLiq e vProdLiq formam uma SEQUÊNCIA opcional: vêm os dois ou nenhum.
 *   - W01a vProdLiqTot (TDec_1302, 0-1): "Soma dos valores líquidos dos produtos ou serviços".
 *   - Regras de validação:
 *       I11c-10 (vProdLiq não informado)                       → "Implementação futura" (não aplicada);
 *       I11c-20 (finNFe=1: vProdLiq ≠ vUnComLiq × qCom, tolerância ±0,01) → rejeição 1279;
 *       W01a-10 (vProdLiq em algum item e vProdLiqTot ausente) → rejeição 1282;
 *       W01a-20 (vProdLiqTot ≠ Σ vProdLiq dos itens)           → rejeição 1283.
 *
 * A CONFIRMAR (não aplicado — RD-107 item 2):
 *   - QUAIS tributos saem do preço para chegar ao vUnComLiq. A NT diz só "sem a inclusão de
 *     tributos"; não lista quais nem como tratar o ICMS/IPI/PIS/COFINS "por dentro" de 2026.
 *     Por isso este módulo NÃO deriva o vUnComLiq do preço bruto: ele recebe o vUnComLiq já
 *     informado (cadastro/pedido) e só monta e confere o resto. Sem vUnComLiq informado, o item
 *     sai SEM o grupo (é opcional no XSD e a I11c-10 é implementação futura).
 *   - Arredondamento do vProdLiq: a NT não fixa o modo; usamos meia-para-cima em 2 casas, que fica
 *     dentro da tolerância de ±0,01 da I11c-20 para qualquer modo.
 *   - NT 2026.008 v1.02: há versão posterior à v1.01 do repositório; a conferência das regras acima
 *     contra ela está pendente (o catálogo fiscal_nfe_valor_liquido_regra marca conferir_v102).
 *
 * Módulo PURO (sem I/O, sem banco). Aritmética em inteiros (BigInt) sobre strings decimais, para
 * não errar centavo por ponto flutuante. O provedor (providers/focusnfe.ts) já manda os campos quando o
 * item traz NFeProdutoItem.valorLiquidoUnitario; nenhuma origem preenche esse valor ainda (depende do
 * "a confirmar" acima), então nenhuma nota muda hoje.
 */

export const NORMA_VALOR_LIQUIDO = 'NT 2026.008 v1.01 (RTC) · PL_010i v1.02'

/** Casas do vUnComLiq no XSD (TDec_1110v: até 11 inteiros e 10 decimais). */
const CASAS_VUN = 10
/** Casas do qCom no XSD (TDec_1104v: até 4 decimais). */
const CASAS_QCOM = 4

type Decimal = { int: bigint; casas: number }

const RE_DECIMAL = /^-?\d+(\.\d+)?$/

/** Lê um decimal em texto ("12.3456") ou número (vira texto com as casas do campo). */
function lerDecimal(valor: string | number, casasMax: number, campo: string): Decimal {
  const texto = typeof valor === 'number' ? numeroParaTexto(valor, casasMax) : String(valor).trim()
  if (!RE_DECIMAL.test(texto)) throw new Error(`${campo}: valor inválido "${valor}"`)
  if (texto.startsWith('-')) throw new Error(`${campo}: não pode ser negativo`)
  const [inteiro, frac = ''] = texto.split('.')
  if (frac.length > casasMax) {
    throw new Error(`${campo}: mais de ${casasMax} casas decimais ("${texto}")`)
  }
  return { int: BigInt(inteiro + frac), casas: frac.length }
}

function numeroParaTexto(n: number, casas: number): string {
  if (!Number.isFinite(n)) throw new Error(`valor não numérico: ${n}`)
  return n.toFixed(casas).replace(/\.?0+$/, '') || '0'
}

const B0 = BigInt(0)
const B1 = BigInt(1)
const B2 = BigInt(2)
const B10 = BigInt(10)
const pot10 = (n: number): bigint => {
  let r = B1
  for (let i = 0; i < n; i++) r *= B10
  return r
}

/** Arredonda (meia-para-cima) um decimal para centavos, devolvendo centavos inteiros. */
function paraCentavos(d: Decimal): bigint {
  if (d.casas <= 2) return d.int * pot10(2 - d.casas)
  const div = pot10(d.casas - 2)
  const q = d.int / div
  const r = d.int % div
  return r * B2 >= div ? q + B1 : q
}

function centavosParaTexto(c: bigint): string {
  const s = c.toString().padStart(3, '0')
  return `${s.slice(0, -2)}.${s.slice(-2)}`
}

/**
 * Formata o vUnComLiq no padrão do XSD (TDec_1110v): sem zeros à direita, até 10 casas.
 * Ex.: "10.5000" → "10.5"; "0" → "0"; "3.00" → "3".
 */
export function formatarVUnComLiq(valor: string | number): string {
  const d = lerDecimal(valor, CASAS_VUN, 'vUnComLiq')
  const s = d.int.toString().padStart(d.casas + 1, '0')
  const inteiro = d.casas ? s.slice(0, -d.casas) : s
  const frac = d.casas ? s.slice(-d.casas).replace(/0+$/, '') : ''
  const intLimpo = inteiro.replace(/^0+(?=\d)/, '')
  if (intLimpo.length > 11) throw new Error(`vUnComLiq: mais de 11 dígitos inteiros ("${valor}")`)
  return frac ? `${intLimpo}.${frac}` : intLimpo
}

/** vProdLiq = vUnComLiq × qCom, arredondado em 2 casas (texto no padrão TDec_1302). */
export function calcularVProdLiq(vUnComLiq: string | number, qCom: string | number): string {
  const v = lerDecimal(vUnComLiq, CASAS_VUN, 'vUnComLiq')
  const q = lerDecimal(qCom, CASAS_QCOM, 'qCom')
  return centavosParaTexto(paraCentavos({ int: v.int * q.int, casas: v.casas + q.casas }))
}

export type ItemValorLiquidoEntrada = {
  /** Quantidade comercial (qCom). */
  qCom: string | number
  /**
   * Valor unitário líquido já informado (cadastro/pedido). Ausente = o item sai sem o grupo
   * vUnComLiq/vProdLiq (opcional no XSD; I11c-10 é implementação futura).
   */
  vUnComLiq?: string | number | null
}

export type ItemValorLiquido = { vUnComLiq: string; vProdLiq: string } | null

/** Monta o par vUnComLiq/vProdLiq do item — os dois juntos ou nenhum (sequência do XSD). */
export function montarValorLiquidoItem(item: ItemValorLiquidoEntrada): ItemValorLiquido {
  if (item.vUnComLiq === null || item.vUnComLiq === undefined || item.vUnComLiq === '') return null
  return {
    vUnComLiq: formatarVUnComLiq(item.vUnComLiq),
    vProdLiq: calcularVProdLiq(item.vUnComLiq, item.qCom),
  }
}

/**
 * vProdLiqTot = Σ vProdLiq dos itens que informam o grupo. null quando nenhum item informa
 * (o total é 0-1 e só é exigido pela W01a-10 se algum item tiver vProdLiq).
 */
export function totalVProdLiqTot(itens: ReadonlyArray<ItemValorLiquido>): string | null {
  let soma = B0
  let algum = false
  for (const it of itens) {
    if (!it) continue
    algum = true
    soma += paraCentavos(lerDecimal(it.vProdLiq, 2, 'vProdLiq'))
  }
  return algum ? centavosParaTexto(soma) : null
}

/** Monta os itens e o total de uma nota a partir das entradas. */
export function montarValorLiquidoNota(itens: ReadonlyArray<ItemValorLiquidoEntrada>): {
  itens: ItemValorLiquido[]
  vProdLiqTot: string | null
} {
  const montados = itens.map(montarValorLiquidoItem)
  return { itens: montados, vProdLiqTot: totalVProdLiqTot(montados) }
}

export type FalhaValorLiquido = {
  regra: 'XSD-sequencia' | 'I11c-20' | 'W01a-10' | 'W01a-20'
  /** Código de rejeição da SEFAZ citado na NT (null para a regra estrutural do XSD). */
  codigo: 1279 | 1282 | 1283 | null
  /** Número do item (1-based), quando a falha é de item. */
  nItem?: number
  mensagem: string
}

export type NotaValorLiquidoConferir = {
  /** Finalidade da NF-e (1 = normal). A I11c-20 só vale para finNFe=1. */
  finNFe: number | string
  itens: ReadonlyArray<{
    qCom: string | number
    vUnComLiq?: string | number | null
    vProdLiq?: string | number | null
  }>
  vProdLiqTot?: string | number | null
}

const informado = (v: unknown): boolean => v !== null && v !== undefined && v !== ''

/**
 * Confere uma nota contra as regras da NT 2026.008 que JÁ estão em produção (I11c-20, W01a-10,
 * W01a-20) e contra a sequência do XSD. Antes de transmitir: lista vazia = passa.
 * A I11c-10 (vProdLiq obrigatório) é "implementação futura" na NT e NÃO é aplicada.
 */
export function conferirValorLiquidoNota(nota: NotaValorLiquidoConferir): FalhaValorLiquido[] {
  const falhas: FalhaValorLiquido[] = []
  const normal = String(nota.finNFe) === '1'
  let somaCentavos = B0
  let algumItem = false

  nota.itens.forEach((it, i) => {
    const nItem = i + 1
    const temUn = informado(it.vUnComLiq)
    const temLiq = informado(it.vProdLiq)
    if (temUn !== temLiq) {
      falhas.push({
        regra: 'XSD-sequencia',
        codigo: null,
        nItem,
        mensagem: `Item ${nItem}: vUnComLiq e vProdLiq vão juntos (sequência do XSD).`,
      })
    }
    if (!temLiq) return
    algumItem = true
    const liq = paraCentavos(lerDecimal(it.vProdLiq as string | number, 2, 'vProdLiq'))
    somaCentavos += liq
    if (normal && temUn) {
      const esperado = paraCentavos(
        (() => {
          const v = lerDecimal(it.vUnComLiq as string | number, CASAS_VUN, 'vUnComLiq')
          const q = lerDecimal(it.qCom, CASAS_QCOM, 'qCom')
          return { int: v.int * q.int, casas: v.casas + q.casas }
        })(),
      )
      const dif = liq > esperado ? liq - esperado : esperado - liq
      if (dif > B1) {
        falhas.push({
          regra: 'I11c-20',
          codigo: 1279,
          nItem,
          mensagem: `Item ${nItem}: valor líquido ${centavosParaTexto(liq)} difere de vUnComLiq × qCom (${centavosParaTexto(esperado)}) em mais de 0,01.`,
        })
      }
    }
  })

  if (algumItem && !informado(nota.vProdLiqTot)) {
    falhas.push({
      regra: 'W01a-10',
      codigo: 1282,
      mensagem: 'Há item com valor líquido e a nota não informa o total líquido (vProdLiqTot).',
    })
  }
  if (informado(nota.vProdLiqTot)) {
    const tot = paraCentavos(lerDecimal(nota.vProdLiqTot as string | number, 2, 'vProdLiqTot'))
    if (tot !== somaCentavos) {
      falhas.push({
        regra: 'W01a-20',
        codigo: 1283,
        mensagem: `Total líquido ${centavosParaTexto(tot)} difere da soma dos itens (${centavosParaTexto(somaCentavos)}).`,
      })
    }
  }
  return falhas
}

/**
 * Campos do item no provedor de emissão (nomes enviados pelo CEO em 08/12, referência oficial de campos
 * NF-e 4.00 do provedor): vUnComLiq → valor_liquido_unitario · vProdLiq → valor_liquido_produto.
 * O total vProdLiqTot (valor_liquido_produtos) NÃO é enviado: o provedor soma sozinho quando algum item
 * manda valor_liquido_produto (W01a-10/W01a-20 ficam coerentes por construção).
 * Sem valor líquido no item → objeto vazio (nada é enviado; nunca zero de enfeite).
 */
export function camposValorLiquidoFocus(item: {
  quantidade: number | string
  valorLiquidoUnitario?: string | null
}): { valor_liquido_unitario?: string; valor_liquido_produto?: string } {
  const liq = montarValorLiquidoItem({ qCom: item.quantidade, vUnComLiq: item.valorLiquidoUnitario })
  if (!liq) return {}
  return { valor_liquido_unitario: liq.vUnComLiq, valor_liquido_produto: liq.vProdLiq }
}
