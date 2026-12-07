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

export type UnidadePreco = 'kg' | 'cabeca'
export type ModoCusto = 'direto' | 'total' | 'manual'

export type EntradasSimulacao = {
  categoria: string
  peso_compra: number
  preco_pedido: number
  preco_unidade: UnidadePreco
  frete: number
  comissao_pct: number
  gmd: number
  gmd_origem: 'medido' | 'estimado'
  custo_dia: number
  custo_modo: ModoCusto
  mortalidade_pct: number
  peso_venda: number
  preco_venda: number
  preco_venda_origem: 'referencia' | 'manual'
  margem_desejada_pct: number
}

export type Veredito = 'atinge' | 'empata' | 'prejuizo'

export type ResultadoSimulacao = {
  preco_pedido_kg: number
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

export function precoPedidoKg(e: Pick<EntradasSimulacao, 'preco_pedido' | 'preco_unidade' | 'peso_compra'>): number {
  if (e.preco_unidade === 'cabeca') return e.peso_compra > 0 ? e.preco_pedido / e.peso_compra : 0
  return e.preco_pedido
}

export function validar(e: EntradasSimulacao): ErroSimulacao[] {
  const erros: ErroSimulacao[] = []
  const pos = (v: number) => Number.isFinite(v) && v > 0
  const nneg = (v: number) => Number.isFinite(v) && v >= 0
  if (!pos(e.peso_compra)) erros.push({ campo: 'peso_compra', mensagem: 'Informe o peso de compra (kg).' })
  if (!pos(e.preco_pedido)) erros.push({ campo: 'preco_pedido', mensagem: 'Informe o preço pedido.' })
  if (!nneg(e.frete)) erros.push({ campo: 'frete', mensagem: 'Frete não pode ser negativo.' })
  if (!nneg(e.comissao_pct) || e.comissao_pct >= 100) erros.push({ campo: 'comissao_pct', mensagem: 'Comissão entre 0 e 100%.' })
  if (!pos(e.gmd)) erros.push({ campo: 'gmd', mensagem: 'Informe o ganho médio diário (kg/dia).' })
  if (!nneg(e.custo_dia)) erros.push({ campo: 'custo_dia', mensagem: 'Informe o custo por cabeça por dia.' })
  if (!nneg(e.mortalidade_pct) || e.mortalidade_pct >= 100) erros.push({ campo: 'mortalidade_pct', mensagem: 'Mortalidade entre 0 e 100%.' })
  if (!pos(e.peso_venda) || e.peso_venda <= e.peso_compra) erros.push({ campo: 'peso_venda', mensagem: 'O peso de venda precisa ser maior que o de compra.' })
  if (!pos(e.preco_venda)) erros.push({ campo: 'preco_venda', mensagem: 'Informe o preço de venda (R$/kg).' })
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

  const dias = (e.peso_venda - e.peso_compra) / e.gmd
  const manutencao = dias * e.custo_dia
  const receita = e.peso_venda * e.preco_venda * (1 - mortalidade)
  const compra = e.peso_compra * pedidoKg * (1 + comissao) + e.frete
  const investido = compra + manutencao
  const resultado = receita - investido
  const margem = investido > 0 ? resultado / investido : 0
  const precoMaxKg = precoMaximo(receita, manutencao, e.frete, e.peso_compra, comissao, margemDesejada)
  const equilibrioKg = precoMaximo(receita, manutencao, e.frete, e.peso_compra, comissao, 0)

  const veredito: Veredito = pedidoKg <= precoMaxKg ? 'atinge' : pedidoKg <= equilibrioKg ? 'empata' : 'prejuizo'

  return {
    preco_pedido_kg: pedidoKg,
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
  return FATORES_GMD.map((fg) =>
    FATORES_PRECO_VENDA.map((fp) => {
      const r = calcular({ ...e, gmd: e.gmd * fg, preco_venda: e.preco_venda * fp })
      return { fator_gmd: fg, fator_preco: fp, gmd: e.gmd * fg, preco_venda: e.preco_venda * fp, preco_max_kg: r.preco_max_kg, atual: fg === 1 && fp === 1 }
    }),
  )
}

export function fraseVeredito(r: ResultadoSimulacao, fmtKg: (v: number) => string): string {
  if (r.veredito === 'atinge') return `Pode comprar: o preço pedido atinge a margem desejada (máximo ${fmtKg(r.preco_max_kg)}).`
  if (r.veredito === 'empata') return `Só se paga, sem a margem desejada: negocie até ${fmtKg(r.preco_max_kg)}.`
  return `Dá prejuízo: negocie até ${fmtKg(r.preco_max_kg)} para atingir a margem (equilíbrio em ${fmtKg(r.equilibrio_kg)}).`
}

/** Cenário de aceitação do CEO (07/12, custo fixado em R$ 1,31 = custo direto real da Umuarama) — usado pelo gate. */
export const CENARIO_ACEITACAO: EntradasSimulacao = {
  categoria: 'bezerro',
  peso_compra: 200,
  preco_pedido: 18.8,
  preco_unidade: 'kg',
  frete: 0,
  comissao_pct: 0,
  gmd: 0.45,
  gmd_origem: 'estimado',
  custo_dia: 1.31,
  custo_modo: 'manual',
  mortalidade_pct: 2,
  peso_venda: 450,
  preco_venda: 13.62,
  preco_venda_origem: 'manual',
  margem_desejada_pct: 10,
}
