// Simulador de compra de gado (CEO 07/12, P0 · vertical Agro · tela /dashboard/agro/mercado).
// Cálculo PURO (sem rede, sem banco): a tela, a exportação e o gate check-agro-simulador-compra usam a MESMA função,
// então o número da tela, o do Excel e o da prova nunca divergem.
//
// Fórmulas (exatas, CEO 07/12):
//   dias          = (peso_venda − peso_compra) / GMD
//   manutenção    = dias × custo_cab_dia
//   receita       = peso_venda × preço_venda × (1 − mortalidade)
//   compra        = peso_compra × preço_pedido × (1 + comissão) + frete
//   investido     = compra + manutenção ; resultado = receita − investido ; margem = resultado / investido
//   preço_máx_kg  = (receita / (1 + margem_desejada) − manutenção − frete) / (peso_compra × (1 + comissão))
//   equilíbrio_kg = mesmo cálculo com margem 0
// Percentuais entram como número de 0 a 100 (2 = 2%) e são convertidos aqui.
//
// Arroba (CEO 07/12, 2ª entrega): todo preço é convertido para R$/kg VIVO antes da conta.
//   reposição  : 1 @ = 30 kg vivos            → R$/kg = R$/@ ÷ 30          (padrão)
//   vivo 15 kg : 1 @ = 15 kg de peso vivo     → R$/kg = R$/@ ÷ 15
//   carcaça    : 1 @ = 15 kg de carcaça       → R$/kg vivo = R$/@ × rendimento ÷ 15 (rendimento padrão 52%)
// Preço de venda (CEO 07/12, P0): vem da CATEGORIA DE VENDA (animal terminado), nunca da categoria de compra.

export type UnidadePreco = 'kg' | 'cabeca' | 'arroba'
export type ConvencaoArroba = 'reposicao30' | 'vivo15' | 'carcaca'
export type UnidadeVenda = 'kg' | 'arroba_carcaca'
export type ModoCusto = 'direto' | 'total' | 'manual'

export const RENDIMENTO_PADRAO = 52
export const CONVENCOES_ARROBA: { id: ConvencaoArroba; rotulo: string; formula: string; exemplo: string }[] = [
  { id: 'reposicao30', rotulo: 'Reposição: 1 @ = 30 kg vivos', formula: 'R$/kg vivo = R$/@ ÷ 30', exemplo: 'R$ 564,00/@ ÷ 30 = R$ 18,80/kg vivo' },
  { id: 'vivo15', rotulo: '1 @ = 15 kg de peso vivo', formula: 'R$/kg vivo = R$/@ ÷ 15', exemplo: 'R$ 282,00/@ ÷ 15 = R$ 18,80/kg vivo' },
  { id: 'carcaca', rotulo: 'Carcaça: 1 @ = 15 kg de carcaça × rendimento', formula: 'R$/kg vivo = R$/@ × rendimento ÷ 15', exemplo: 'R$ 392,88/@ × 52% ÷ 15 = R$ 13,62/kg vivo' },
]

export type EntradasSimulacao = {
  categoria: string
  peso_compra: number
  preco_pedido: number
  preco_unidade: UnidadePreco
  /** convenção da arroba (compra e leitura do resultado em R$/@); padrão reposição 30 kg */
  arroba_convencao?: ConvencaoArroba
  /** rendimento de carcaça da compra (%), só na convenção carcaça */
  rendimento_pct?: number
  frete: number
  comissao_pct: number
  gmd: number
  gmd_origem: 'medido' | 'estimado'
  custo_dia: number
  custo_modo: ModoCusto
  mortalidade_pct: number
  peso_venda: number
  /** categoria do animal TERMINADO; vazia = sem referência (o preço de venda é obrigatório) */
  categoria_venda?: string
  preco_venda: number
  preco_venda_unidade?: UnidadeVenda
  rendimento_venda_pct?: number
  preco_venda_origem: 'referencia' | 'manual'
  margem_desejada_pct: number
}

export type Veredito = 'atinge' | 'empata' | 'prejuizo'

export type ResultadoSimulacao = {
  preco_pedido_kg: number
  preco_venda_kg: number
  /** peso de venda × preço de venda, antes da mortalidade */
  receita_bruta: number
  /** receita ÷ (1 + margem desejada): o que sobra depois de reservar a margem */
  receita_apos_margem: number
  /** o que sobra para pagar o animal, por cabeça (antes da comissão) */
  sobra_animal: number
  kg_por_arroba: number
  preco_max_arroba: number
  equilibrio_arroba: number
  preco_pedido_arroba: number
  preco_pedido_cabeca: number
  dias: number
  meses: number
  manutencao: number
  receita: number
  compra: number
  investido: number
  resultado: number
  margem: number
  preco_max_kg: number
  preco_max_cabeca: number
  equilibrio_kg: number
  equilibrio_cabeca: number
  veredito: Veredito
}

export type ErroSimulacao = { campo: keyof EntradasSimulacao; mensagem: string }

export const FATORES_GMD = [0.8, 0.9, 1, 1.1, 1.2] as const
export const FATORES_PRECO_VENDA = [0.9, 1, 1.1] as const

const DIAS_MES = 365 / 12

/** kg VIVOS que valem 1 arroba na convenção (carcaça: 15 kg de carcaça ÷ rendimento). */
export function kgVivoPorArroba(conv: ConvencaoArroba = 'reposicao30', rendimentoPct: number = RENDIMENTO_PADRAO): number {
  if (conv === 'vivo15') return 15
  if (conv === 'carcaca') return rendimentoPct > 0 ? 15 / (rendimentoPct / 100) : NaN
  return 30
}
export const arrobaParaKg = (precoArroba: number, conv: ConvencaoArroba = 'reposicao30', rendimentoPct: number = RENDIMENTO_PADRAO) =>
  precoArroba / kgVivoPorArroba(conv, rendimentoPct)
export const kgParaArroba = (precoKg: number, conv: ConvencaoArroba = 'reposicao30', rendimentoPct: number = RENDIMENTO_PADRAO) =>
  precoKg * kgVivoPorArroba(conv, rendimentoPct)

export function precoPedidoKg(e: Pick<EntradasSimulacao, 'preco_pedido' | 'preco_unidade' | 'peso_compra' | 'arroba_convencao' | 'rendimento_pct'>): number {
  if (e.preco_unidade === 'cabeca') return e.peso_compra > 0 ? e.preco_pedido / e.peso_compra : 0
  if (e.preco_unidade === 'arroba') return arrobaParaKg(e.preco_pedido, e.arroba_convencao, e.rendimento_pct ?? RENDIMENTO_PADRAO)
  return e.preco_pedido
}

/** Preço de venda em R$/kg vivo (R$/@ de carcaça × rendimento ÷ 15). */
export function precoVendaKg(e: Pick<EntradasSimulacao, 'preco_venda' | 'preco_venda_unidade' | 'rendimento_venda_pct'>): number {
  if (e.preco_venda_unidade === 'arroba_carcaca') return arrobaParaKg(e.preco_venda, 'carcaca', e.rendimento_venda_pct ?? RENDIMENTO_PADRAO)
  return e.preco_venda
}

/**
 * Referência de preço de venda (R$/kg) SÓ da categoria de VENDA escolhida. Categoria de venda vazia → null
 * (o campo fica vazio e obrigatório). Nunca usa a categoria de compra (CEO 07/12, P0: induzia a erro).
 */
export function referenciaVenda<T extends { categoria: string; preco_kg: number | null }>(vendas: T[] | null | undefined, categoriaVenda: string | null | undefined): T | null {
  if (!categoriaVenda) return null
  return (vendas ?? []).find((v) => v.categoria === categoriaVenda && v.preco_kg != null && Number(v.preco_kg) > 0) ?? null
}

export function validar(e: EntradasSimulacao): ErroSimulacao[] {
  const erros: ErroSimulacao[] = []
  const pos = (v: number) => Number.isFinite(v) && v > 0
  const nneg = (v: number) => Number.isFinite(v) && v >= 0
  if (!pos(e.peso_compra)) erros.push({ campo: 'peso_compra', mensagem: 'Informe o peso de compra (kg).' })
  if (!pos(e.preco_pedido)) erros.push({ campo: 'preco_pedido', mensagem: 'Informe o preço pedido.' })
  const usaRendCompra = e.preco_unidade === 'arroba' && e.arroba_convencao === 'carcaca'
  if (usaRendCompra && (!pos(e.rendimento_pct ?? NaN) || (e.rendimento_pct ?? 0) > 100)) erros.push({ campo: 'rendimento_pct', mensagem: 'Rendimento de carcaça entre 1 e 100%.' })
  if (!nneg(e.frete)) erros.push({ campo: 'frete', mensagem: 'Frete não pode ser negativo.' })
  if (!nneg(e.comissao_pct) || e.comissao_pct >= 100) erros.push({ campo: 'comissao_pct', mensagem: 'Comissão entre 0 e 100%.' })
  if (!pos(e.gmd)) erros.push({ campo: 'gmd', mensagem: 'Informe o ganho médio diário (kg/dia).' })
  if (!nneg(e.custo_dia)) erros.push({ campo: 'custo_dia', mensagem: 'Informe o custo por cabeça por dia.' })
  if (!nneg(e.mortalidade_pct) || e.mortalidade_pct >= 100) erros.push({ campo: 'mortalidade_pct', mensagem: 'Mortalidade entre 0 e 100%.' })
  if (!pos(e.peso_venda) || e.peso_venda <= e.peso_compra) erros.push({ campo: 'peso_venda', mensagem: 'O peso de venda precisa ser maior que o de compra.' })
  if (!pos(e.preco_venda)) erros.push({ campo: 'preco_venda', mensagem: 'Informe o preço do animal terminado.' })
  if (e.preco_venda_unidade === 'arroba_carcaca' && (!pos(e.rendimento_venda_pct ?? NaN) || (e.rendimento_venda_pct ?? 0) > 100)) erros.push({ campo: 'rendimento_venda_pct', mensagem: 'Rendimento de carcaça entre 1 e 100%.' })
  if (!nneg(e.margem_desejada_pct)) erros.push({ campo: 'margem_desejada_pct', mensagem: 'Margem desejada não pode ser negativa.' })
  return erros
}

/** Preço máximo por kg para uma margem (fração: 0,10 = 10%). Fórmula exata do CEO. */
function precoMaximo(receita: number, manutencao: number, frete: number, pesoCompra: number, comissao: number, margem: number): number {
  return (receita / (1 + margem) - manutencao - frete) / (pesoCompra * (1 + comissao))
}

export function calcular(e: EntradasSimulacao): ResultadoSimulacao {
  const comissao = e.comissao_pct / 100
  const mortalidade = e.mortalidade_pct / 100
  const margemDesejada = e.margem_desejada_pct / 100
  const pedidoKg = precoPedidoKg(e)
  const vendaKg = precoVendaKg(e)
  const kgArroba = kgVivoPorArroba(e.arroba_convencao, e.rendimento_pct ?? RENDIMENTO_PADRAO)

  const dias = (e.peso_venda - e.peso_compra) / e.gmd
  const manutencao = dias * e.custo_dia
  const receitaBruta = e.peso_venda * vendaKg
  const receita = receitaBruta * (1 - mortalidade)
  const compra = e.peso_compra * pedidoKg * (1 + comissao) + e.frete
  const investido = compra + manutencao
  const resultado = receita - investido
  const margem = investido > 0 ? resultado / investido : 0
  const precoMaxKg = precoMaximo(receita, manutencao, e.frete, e.peso_compra, comissao, margemDesejada)
  const equilibrioKg = precoMaximo(receita, manutencao, e.frete, e.peso_compra, comissao, 0)

  const veredito: Veredito = pedidoKg <= precoMaxKg ? 'atinge' : pedidoKg <= equilibrioKg ? 'empata' : 'prejuizo'

  const receitaAposMargem = receita / (1 + margemDesejada)

  return {
    preco_pedido_kg: pedidoKg,
    preco_venda_kg: vendaKg,
    receita_bruta: receitaBruta,
    receita_apos_margem: receitaAposMargem,
    sobra_animal: receitaAposMargem - manutencao - e.frete,
    kg_por_arroba: kgArroba,
    preco_max_arroba: precoMaxKg * kgArroba,
    equilibrio_arroba: equilibrioKg * kgArroba,
    preco_pedido_arroba: pedidoKg * kgArroba,
    preco_pedido_cabeca: pedidoKg * e.peso_compra,
    dias,
    meses: dias / DIAS_MES,
    manutencao,
    receita,
    compra,
    investido,
    resultado,
    margem,
    preco_max_kg: precoMaxKg,
    preco_max_cabeca: precoMaxKg * e.peso_compra,
    equilibrio_kg: equilibrioKg,
    equilibrio_cabeca: equilibrioKg * e.peso_compra,
    veredito,
  }
}

export type CelulaSensibilidade = { fator_gmd: number; fator_preco: number; gmd: number; preco_venda: number; preco_max_kg: number; atual: boolean }

/** GMD × 0,8…1,2 nas linhas, preço de venda × 0,9…1,1 nas colunas; célula = preço máximo R$/kg. */
export function sensibilidade(e: EntradasSimulacao): CelulaSensibilidade[][] {
  const vendaKg = precoVendaKg(e)
  return FATORES_GMD.map((fg) =>
    FATORES_PRECO_VENDA.map((fp) => {
      const r = calcular({ ...e, gmd: e.gmd * fg, preco_venda: e.preco_venda * fp })
      return { fator_gmd: fg, fator_preco: fp, gmd: e.gmd * fg, preco_venda: vendaKg * fp, preco_max_kg: r.preco_max_kg, atual: fg === 1 && fp === 1 }
    }),
  )
}

export function fraseVeredito(r: ResultadoSimulacao, fmtKg: (v: number) => string): string {
  if (r.veredito === 'atinge') return `Pode comprar: o preço pedido atinge a margem desejada (máximo ${fmtKg(r.preco_max_kg)}).`
  if (r.veredito === 'empata') return `Se paga, mas não chega à margem: negocie até ${fmtKg(r.preco_max_kg)}.`
  return `Dá prejuízo: negocie até ${fmtKg(r.preco_max_kg)} para atingir a margem (equilíbrio em ${fmtKg(r.equilibrio_kg)}).`
}

/** Frase-resumo (CEO 07/12): sempre com os números do momento. */
export function fraseResumo(e: EntradasSimulacao, r: ResultadoSimulacao, fmtDinheiro: (v: number) => string, fmtPct: (v: number) => string): string {
  const kg = (v: number) => `${fmtDinheiro(v)}/kg`
  const sobra = r.resultado >= 0
    ? `sobra ${fmtDinheiro(r.resultado)} por cabeça (${fmtPct(r.margem * 100)})`
    : `falta ${fmtDinheiro(-r.resultado)} por cabeça (${fmtPct(r.margem * 100)})`
  return `Para ganhar ${fmtPct(e.margem_desejada_pct)}, você pode pagar até ${kg(r.preco_max_kg)} (${fmtDinheiro(r.preco_max_cabeca)} por cabeça). `
    + `Pagando ${kg(r.preco_pedido_kg)}, ${sobra}. Acima de ${kg(r.equilibrio_kg)} a compra dá prejuízo.`
}

/** "O que mais mexe no preço justo": +0,05 kg/dia de GMD, +R$ 1,00/kg na venda e o outro custo (se houver). */
export function alavancas(e: EntradasSimulacao, custoAlternativo: number | null): { gmd: number; venda: number; custo: number | null } {
  const gmd = calcular({ ...e, gmd: e.gmd + 0.05 }).preco_max_kg
  const venda = calcular({ ...e, preco_venda_unidade: 'kg', preco_venda: precoVendaKg(e) + 1 }).preco_max_kg
  const custo = custoAlternativo != null && Number.isFinite(custoAlternativo) ? calcular({ ...e, custo_dia: custoAlternativo }).preco_max_kg : null
  return { gmd, venda, custo }
}

/** Cenário de aceitação do CEO (07/12, custo fixado em R$ 1,31 = custo direto real da Umuarama) — usado pelo gate. */
export const CENARIO_ACEITACAO: EntradasSimulacao = {
  categoria: 'bezerro',
  peso_compra: 200,
  preco_pedido: 18.8,
  preco_unidade: 'kg',
  arroba_convencao: 'reposicao30',
  rendimento_pct: RENDIMENTO_PADRAO,
  frete: 0,
  comissao_pct: 0,
  gmd: 0.45,
  gmd_origem: 'estimado',
  custo_dia: 1.31,
  custo_modo: 'manual',
  mortalidade_pct: 2,
  peso_venda: 450,
  categoria_venda: '',
  preco_venda: 13.62,
  preco_venda_unidade: 'kg',
  rendimento_venda_pct: RENDIMENTO_PADRAO,
  preco_venda_origem: 'manual',
  margem_desejada_pct: 10,
}
