// Simulador de compra · modelo CRIA (novilha/matriz) — CEO 07/12 15:57, P0. Cálculo PURO (sem rede, sem banco):
// a tela, o Excel e o gate check-agro-simulador-cria usam a MESMA função.
//
// Fluxo de caixa MENSAL esperado por matriz comprada (valores esperados, não nominais de um animal só):
//   mês 0          : − (preço × peso × (1 + comissão) + frete)
//   partos         : 1º parto no mês m1; os seguintes a cada IEP meses; n partos na vida útil
//   prenhez        : cada parto programado acontece com a taxa de prenhez; o 1º parto de quem já está PRENHA (ou com
//                    cria ao pé) é confirmado (prenhez já diagnosticada)
//   sobrevivência  : a matriz sobrevive mês a mês com (1 − mortalidade anual)^(1/12); custos, bezerros e descarte
//                    são ponderados pela chance de a matriz estar viva naquele mês
//   bezerros       : desmamados = nascidos × (1 − mortalidade até a desmama); entram na desmama (idade de desmama
//                    meses após o parto): machos × peso × preço; fêmeas × peso × preço (vender) ou × valor de
//                    transferência (reter como reposição)
//   saídas/mês     : manutenção da matriz = UA × custo por UA/dia × dias do mês (novilha usa a UA de novilha até o
//                    1º parto) + bezerro ao pé (UA do bezerro × custo × dias, do parto à desmama, × chance de ter
//                    nascido) + reprodução e sanidade (R$/matriz/ano ÷ 12)
//   fim            : na desmama da última cria a vaca é vendida como descarte (peso × preço × sobrevivência)
// Indicadores: VPL à taxa mínima (mensal equivalente: (1 + TMA)^(1/12) − 1), TIR (a.a.), payback (1º mês com o
// acumulado ≥ 0), bezerros esperados, custo por bezerro desmamado e o PREÇO MÁXIMO = preço que zera o VPL.
// Como o VPL é linear no preço: preço máx/kg = (VP das entradas e saídas depois da compra − frete) / (peso × (1 + com)).

import { kgVivoPorArroba, RENDIMENTO_PADRAO, type ConvencaoArroba, type UnidadePreco } from './simuladorCompra'

export type SituacaoCria = 'novilha_vazia' | 'novilha_prenha' | 'vaca_prenha' | 'vaca_com_cria'
export type DestinoFemeas = 'vender' | 'reter'

export const SITUACOES_CRIA: { id: SituacaoCria; rotulo: string }[] = [
  { id: 'novilha_vazia', rotulo: 'Novilha vazia' },
  { id: 'novilha_prenha', rotulo: 'Novilha prenha' },
  { id: 'vaca_prenha', rotulo: 'Vaca prenha' },
  { id: 'vaca_com_cria', rotulo: 'Vaca com cria ao pé' },
]

export type EntradasCria = {
  situacao: SituacaoCria
  idade_meses: number
  peso_kg: number
  preco: number
  preco_unidade: UnidadePreco
  arroba_convencao?: ConvencaoArroba
  rendimento_pct?: number
  frete: number
  comissao_pct: number
  meses_ate_1o_parto: number
  taxa_prenhez_pct: number
  iep_meses: number
  n_partos: number
  mort_matriz_pct_ano: number
  mort_bezerro_pct: number
  pct_machos: number
  desmama_meses: number
  peso_desmama_macho: number
  peso_desmama_femea: number
  preco_macho_kg: number
  preco_femea_kg: number
  destino_femeas: DestinoFemeas
  valor_transferencia_femea: number
  custo_ua_dia: number
  ua_matriz: number
  ua_novilha: number
  ua_bezerro: number
  repro_sanidade_ano: number
  peso_descarte: number
  preco_descarte_kg: number
  tma_pct_ano: number
}

export type MesCria = {
  mes: number
  sobrevivencia: number
  partos: number
  bezerros: number
  receita_bezerros: number
  descarte: number
  manutencao: number
  bezerro_pe: number
  repro: number
  compra: number
  saldo: number
  acumulado: number
}

export type AnoCria = {
  ano: number
  partos: number
  bezerros: number
  receita_bezerros: number
  descarte: number
  custos: number
  entradas: number
  saidas: number
  saldo: number
  acumulado: number
}

export type ResultadoCria = {
  preco_kg: number
  preco_cabeca: number
  compra: number
  horizonte_meses: number
  meses: MesCria[]
  anos: AnoCria[]
  partos_esperados: number
  bezerros_esperados: number
  kg_desmamados: number
  receita_bezerros: number
  receita_descarte: number
  custo_manutencao: number
  custo_bezerro_pe: number
  custo_repro: number
  custo_operacional: number
  receita_total: number
  custo_total: number
  /** (compra + custos operacionais − descarte) ÷ bezerros desmamados */
  custo_por_bezerro: number
  custo_por_kg_desmamado: number
  tma_mensal: number
  vp_bezerros: number
  vp_descarte: number
  vp_custos: number
  /** VP de tudo o que vem depois da compra (entradas − saídas), antes do frete */
  vp_pos_compra: number
  vpl: number
  /** TIR ao ano (fração); null quando o fluxo não tem retorno */
  tir_ano: number | null
  /** 1º mês com o acumulado ≥ 0; null se não se paga no horizonte */
  payback_mes: number | null
  preco_max_cabeca: number
  preco_max_kg: number
  kg_por_arroba: number
  preco_max_arroba: number
}

export type ErroCria = { campo: keyof EntradasCria; mensagem: string }

export const DIAS_MES_CRIA = 365 / 12

export const FATORES_PRENHEZ = [60, 70, 80, 90] as const
export const FATORES_PRECO_BEZERRO = [0.9, 1, 1.1] as const

export const prenhaConfirmada = (s: SituacaoCria) => s !== 'novilha_vazia'
export const ehNovilha = (s: SituacaoCria) => s === 'novilha_vazia' || s === 'novilha_prenha'

/** Meses até o 1º parto (padrão): vazia = até 24 m de idade + 9 m de gestação; prenha = 5; com cria ao pé = 0 (a cria já nasceu). */
export function mesesAte1oPartoPadrao(s: SituacaoCria, idadeMeses: number): number {
  if (s === 'novilha_vazia') return Math.max(0, 24 - (Number.isFinite(idadeMeses) ? idadeMeses : 0)) + 9
  if (s === 'vaca_com_cria') return 0
  return 5
}

export function precoCompraKg(e: Pick<EntradasCria, 'preco' | 'preco_unidade' | 'peso_kg' | 'arroba_convencao' | 'rendimento_pct'>): number {
  if (e.preco_unidade === 'cabeca') return e.peso_kg > 0 ? e.preco / e.peso_kg : 0
  if (e.preco_unidade === 'arroba') return e.preco / kgVivoPorArroba(e.arroba_convencao, e.rendimento_pct ?? RENDIMENTO_PADRAO)
  return e.preco
}

export function validarCria(e: EntradasCria): ErroCria[] {
  const erros: ErroCria[] = []
  const pos = (v: number) => Number.isFinite(v) && v > 0
  const nneg = (v: number) => Number.isFinite(v) && v >= 0
  const pct = (v: number) => Number.isFinite(v) && v >= 0 && v < 100
  if (!pos(e.peso_kg)) erros.push({ campo: 'peso_kg', mensagem: 'Informe o peso do animal (kg).' })
  if (!pos(e.preco)) erros.push({ campo: 'preco', mensagem: 'Informe o preço pedido.' })
  if (!nneg(e.idade_meses)) erros.push({ campo: 'idade_meses', mensagem: 'Informe a idade em meses.' })
  if (!nneg(e.frete)) erros.push({ campo: 'frete', mensagem: 'Frete não pode ser negativo.' })
  if (!pct(e.comissao_pct)) erros.push({ campo: 'comissao_pct', mensagem: 'Comissão entre 0 e 100%.' })
  if (!nneg(e.meses_ate_1o_parto) || e.meses_ate_1o_parto > 60) erros.push({ campo: 'meses_ate_1o_parto', mensagem: 'Meses até o 1º parto entre 0 e 60.' })
  if (!Number.isFinite(e.taxa_prenhez_pct) || e.taxa_prenhez_pct <= 0 || e.taxa_prenhez_pct > 100) erros.push({ campo: 'taxa_prenhez_pct', mensagem: 'Taxa de prenhez entre 1 e 100%.' })
  if (!pos(e.iep_meses) || e.iep_meses < 9) erros.push({ campo: 'iep_meses', mensagem: 'Intervalo entre partos de 9 meses ou mais.' })
  if (!Number.isInteger(e.n_partos) || e.n_partos < 1 || e.n_partos > 15) erros.push({ campo: 'n_partos', mensagem: 'Número de partos entre 1 e 15.' })
  if (!pct(e.mort_matriz_pct_ano)) erros.push({ campo: 'mort_matriz_pct_ano', mensagem: 'Mortalidade da matriz entre 0 e 100%.' })
  if (!pct(e.mort_bezerro_pct)) erros.push({ campo: 'mort_bezerro_pct', mensagem: 'Mortalidade dos bezerros entre 0 e 100%.' })
  if (!Number.isFinite(e.pct_machos) || e.pct_machos < 0 || e.pct_machos > 100) erros.push({ campo: 'pct_machos', mensagem: '% de machos entre 0 e 100.' })
  if (!pos(e.desmama_meses) || e.desmama_meses > 12) erros.push({ campo: 'desmama_meses', mensagem: 'Idade de desmama entre 1 e 12 meses.' })
  if (!pos(e.peso_desmama_macho)) erros.push({ campo: 'peso_desmama_macho', mensagem: 'Informe o peso de desmama dos machos.' })
  if (!pos(e.peso_desmama_femea)) erros.push({ campo: 'peso_desmama_femea', mensagem: 'Informe o peso de desmama das fêmeas.' })
  if (!pos(e.preco_macho_kg)) erros.push({ campo: 'preco_macho_kg', mensagem: 'Informe o preço dos machos (R$/kg).' })
  if (e.destino_femeas === 'vender' && !pos(e.preco_femea_kg)) erros.push({ campo: 'preco_femea_kg', mensagem: 'Informe o preço das fêmeas (R$/kg).' })
  if (e.destino_femeas === 'reter' && !nneg(e.valor_transferencia_femea)) erros.push({ campo: 'valor_transferencia_femea', mensagem: 'Informe o valor de transferência da fêmea retida.' })
  if (!nneg(e.custo_ua_dia)) erros.push({ campo: 'custo_ua_dia', mensagem: 'Informe o custo por UA por dia.' })
  if (!pos(e.ua_matriz) || !pos(e.ua_novilha) || !nneg(e.ua_bezerro)) erros.push({ campo: 'ua_matriz', mensagem: 'Informe as UAs da matriz, da novilha e do bezerro.' })
  if (!nneg(e.repro_sanidade_ano)) erros.push({ campo: 'repro_sanidade_ano', mensagem: 'Reprodução e sanidade não podem ser negativas.' })
  if (!pos(e.peso_descarte)) erros.push({ campo: 'peso_descarte', mensagem: 'Informe o peso da vaca no descarte.' })
  if (!pos(e.preco_descarte_kg)) erros.push({ campo: 'preco_descarte_kg', mensagem: 'Informe o preço da vaca de descarte (R$/kg).' })
  if (!Number.isFinite(e.tma_pct_ano) || e.tma_pct_ano < 0 || e.tma_pct_ano > 100) erros.push({ campo: 'tma_pct_ano', mensagem: 'Taxa mínima entre 0 e 100% ao ano.' })
  return erros
}

/** VPL de um fluxo mensal a uma taxa mensal. */
export function vplMensal(fluxo: number[], taxaMensal: number): number {
  let v = 0
  for (let t = 0; t < fluxo.length; t++) v += fluxo[t] / Math.pow(1 + taxaMensal, t)
  return v
}

/** TIR mensal por bisseção (fluxo com saída no mês 0 e entradas depois). null se não houver troca de sinal. */
export function tirMensal(fluxo: number[]): number | null {
  let lo = -0.99
  let hi = 1
  const f = (r: number) => vplMensal(fluxo, r)
  let flo = f(lo)
  let fhi = f(hi)
  if (!Number.isFinite(flo) || !Number.isFinite(fhi) || flo * fhi > 0) return null
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2
    const fm = f(mid)
    if (Math.abs(fm) < 1e-9) return mid
    if (flo * fm < 0) { hi = mid; fhi = fm } else { lo = mid; flo = fm }
  }
  return (lo + hi) / 2
}

/** Fluxo depois da compra (mês 0 sem a compra), mês a mês. */
function fluxoOperacional(e: EntradasCria) {
  const mortM = 1 - Math.pow(1 - e.mort_matriz_pct_ano / 100, 1 / 12)
  const mortB = e.mort_bezerro_pct / 100
  const prenhez = e.taxa_prenhez_pct / 100
  const m1 = Math.round(e.meses_ate_1o_parto)
  const iep = Math.round(e.iep_meses)
  const desm = Math.round(e.desmama_meses)
  const partos = Array.from({ length: e.n_partos }, (_, k) => m1 + k * iep)
  const horizonte = partos[partos.length - 1] + desm
  const machos = e.pct_machos / 100
  const valorBezerro = machos * e.peso_desmama_macho * e.preco_macho_kg
    + (1 - machos) * (e.destino_femeas === 'reter' ? e.valor_transferencia_femea : e.peso_desmama_femea * e.preco_femea_kg)
  const kgBezerro = machos * e.peso_desmama_macho + (1 - machos) * e.peso_desmama_femea
  const reproMes = e.repro_sanidade_ano / 12
  const custoUaMes = e.custo_ua_dia * DIAS_MES_CRIA
  const novilha = ehNovilha(e.situacao)

  const meses: Omit<MesCria, 'compra' | 'saldo' | 'acumulado'>[] = []
  const sob = (t: number) => Math.pow(1 - mortM, t)
  // chance de nascer em cada parto programado
  const pNasc = partos.map((_, k) => (k === 0 && prenhaConfirmada(e.situacao) ? 1 : prenhez))
  let kgDesm = 0
  for (let t = 0; t <= horizonte; t++) {
    const s = sob(t)
    let partosT = 0
    let bezerrosT = 0
    let receitaB = 0
    let bezerroPe = 0
    partos.forEach((p, k) => {
      if (t === p) partosT += pNasc[k] * sob(p)
      // bezerro ao pé: do parto (exclusive) à desmama (inclusive)
      if (t > p && t <= p + desm) bezerroPe += e.ua_bezerro * custoUaMes * pNasc[k] * sob(p) * (1 - mortB * ((t - p) / desm))
      if (t === p + desm) {
        const b = pNasc[k] * sob(p) * (1 - mortB)
        bezerrosT += b
        receitaB += b * valorBezerro
        kgDesm += b * kgBezerro
      }
    })
    const ua = novilha && t < m1 ? e.ua_novilha : e.ua_matriz
    const manut = t === 0 ? 0 : ua * custoUaMes * s
    const repro = t === 0 ? 0 : reproMes * s
    const descarte = t === horizonte ? e.peso_descarte * e.preco_descarte_kg * s : 0
    meses.push({ mes: t, sobrevivencia: s, partos: partosT, bezerros: bezerrosT, receita_bezerros: receitaB, descarte, manutencao: manut, bezerro_pe: bezerroPe, repro })
  }
  return { meses, horizonte, kgDesm }
}

export function calcularCria(e: EntradasCria): ResultadoCria {
  const comissao = e.comissao_pct / 100
  const precoKg = precoCompraKg(e)
  const compra = e.peso_kg * precoKg * (1 + comissao) + e.frete
  const { meses: base, horizonte, kgDesm } = fluxoOperacional(e)
  const tmaM = Math.pow(1 + e.tma_pct_ano / 100, 1 / 12) - 1
  const desc = (t: number) => Math.pow(1 + tmaM, t)

  let acum = 0
  const meses: MesCria[] = base.map((m) => {
    const c = m.mes === 0 ? compra : 0
    const saldo = m.receita_bezerros + m.descarte - m.manutencao - m.bezerro_pe - m.repro - c
    acum += saldo
    return { ...m, compra: c, saldo, acumulado: acum }
  })

  const soma = (k: keyof MesCria) => meses.reduce((a, m) => a + (m[k] as number), 0)
  const vp = (f: (m: MesCria) => number) => meses.reduce((a, m) => a + f(m) / desc(m.mes), 0)
  const vpBez = vp((m) => m.receita_bezerros)
  const vpDesc = vp((m) => m.descarte)
  const vpCustos = vp((m) => m.manutencao + m.bezerro_pe + m.repro)
  const vpPos = vpBez + vpDesc - vpCustos
  const fluxo = meses.map((m) => m.saldo)
  const vpl = vpPos - compra
  const tirM = tirMensal(fluxo)
  const payback = meses.find((m) => m.mes > 0 && m.acumulado >= 0)?.mes ?? null

  // tabela por ano: ano 0 = mês da compra; ano y = meses 12(y−1)+1 … 12y
  const anos: AnoCria[] = []
  const nAnos = Math.ceil(horizonte / 12)
  let acA = 0
  for (let y = 0; y <= nAnos; y++) {
    const ms = meses.filter((m) => (y === 0 ? m.mes === 0 : m.mes > 12 * (y - 1) && m.mes <= 12 * y))
    const s = (f: (m: MesCria) => number) => ms.reduce((a, m) => a + f(m), 0)
    const entradas = s((m) => m.receita_bezerros + m.descarte)
    const custos = s((m) => m.manutencao + m.bezerro_pe + m.repro)
    const saidas = custos + s((m) => m.compra)
    acA += entradas - saidas
    anos.push({
      ano: y, partos: s((m) => m.partos), bezerros: s((m) => m.bezerros), receita_bezerros: s((m) => m.receita_bezerros),
      descarte: s((m) => m.descarte), custos: saidas, entradas, saidas, saldo: entradas - saidas, acumulado: acA,
    })
  }

  const bezerros = soma('bezerros')
  const custoOper = soma('manutencao') + soma('bezerro_pe') + soma('repro')
  const receitaDesc = soma('descarte')
  const custoPorBezerro = bezerros > 0 ? (compra + custoOper - receitaDesc) / bezerros : NaN
  const kgArroba = kgVivoPorArroba(e.arroba_convencao, e.rendimento_pct ?? RENDIMENTO_PADRAO)
  const precoMaxCab = (vpPos - e.frete) / (1 + comissao)
  const precoMaxKg = precoMaxCab / e.peso_kg

  return {
    preco_kg: precoKg,
    preco_cabeca: precoKg * e.peso_kg,
    compra,
    horizonte_meses: horizonte,
    meses,
    anos,
    partos_esperados: soma('partos'),
    bezerros_esperados: bezerros,
    kg_desmamados: kgDesm,
    receita_bezerros: soma('receita_bezerros'),
    receita_descarte: receitaDesc,
    custo_manutencao: soma('manutencao'),
    custo_bezerro_pe: soma('bezerro_pe'),
    custo_repro: soma('repro'),
    custo_operacional: custoOper,
    receita_total: soma('receita_bezerros') + receitaDesc,
    custo_total: compra + custoOper,
    custo_por_bezerro: custoPorBezerro,
    custo_por_kg_desmamado: kgDesm > 0 ? (custoPorBezerro * bezerros) / kgDesm : NaN,
    tma_mensal: tmaM,
    vp_bezerros: vpBez,
    vp_descarte: vpDesc,
    vp_custos: vpCustos,
    vp_pos_compra: vpPos,
    vpl,
    tir_ano: tirM == null ? null : Math.pow(1 + tirM, 12) - 1,
    payback_mes: payback,
    preco_max_cabeca: precoMaxCab,
    preco_max_kg: precoMaxKg,
    kg_por_arroba: kgArroba,
    preco_max_arroba: precoMaxKg * kgArroba,
  }
}

export type CelulaSensCria = { prenhez: number; fator_preco: number; preco_max_cabeca: number; preco_max_kg: number; atual: boolean }

/** Taxa de prenhez 60/70/80/90% nas linhas × preço do bezerro −10/0/+10% nas colunas. */
export function sensibilidadeCria(e: EntradasCria): CelulaSensCria[][] {
  return FATORES_PRENHEZ.map((p) =>
    FATORES_PRECO_BEZERRO.map((fp) => {
      const r = calcularCria({
        ...e, taxa_prenhez_pct: p, preco_macho_kg: e.preco_macho_kg * fp, preco_femea_kg: e.preco_femea_kg * fp,
        valor_transferencia_femea: e.valor_transferencia_femea * fp,
      })
      return { prenhez: p, fator_preco: fp, preco_max_cabeca: r.preco_max_cabeca, preco_max_kg: r.preco_max_kg, atual: fp === 1 && Math.abs(p - e.taxa_prenhez_pct) < 1e-9 }
    }),
  )
}

/** Frase do CEO: "Pagando R$ X, a novilha devolve Y% a.a. e se paga em Z meses; o máximo para render a taxa mínima de W% é R$ M por cabeça." */
export function fraseCria(e: EntradasCria, r: ResultadoCria, dinheiro: (v: number) => string, pctTxt: (v: number) => string): string {
  const animal = ehNovilha(e.situacao) ? 'a novilha' : 'a vaca'
  const ret = r.tir_ano == null ? 'não tem retorno positivo' : `devolve ${pctTxt(r.tir_ano * 100)} a.a.`
  const paga = r.payback_mes == null ? 'não se paga na vida útil' : `se paga em ${r.payback_mes} meses`
  return `Pagando ${dinheiro(r.preco_cabeca)}, ${animal} ${ret} e ${paga}; o máximo para render a taxa mínima de ${pctTxt(e.tma_pct_ano)} é ${dinheiro(r.preco_max_cabeca)} por cabeça.`
}

/** Cenário de aceitação do CEO (07/12 15:57) — travado no gate check-agro-simulador-cria. */
export const CENARIO_CRIA: EntradasCria = {
  situacao: 'novilha_prenha',
  idade_meses: 26,
  peso_kg: 380,
  preco: 15,
  preco_unidade: 'kg',
  arroba_convencao: 'reposicao30',
  rendimento_pct: RENDIMENTO_PADRAO,
  frete: 0,
  comissao_pct: 0,
  meses_ate_1o_parto: 5,
  taxa_prenhez_pct: 75,
  iep_meses: 14,
  n_partos: 6,
  mort_matriz_pct_ano: 2,
  mort_bezerro_pct: 5,
  pct_machos: 50,
  desmama_meses: 7,
  peso_desmama_macho: 197,
  peso_desmama_femea: 197,
  preco_macho_kg: 18.8,
  preco_femea_kg: 18.8,
  destino_femeas: 'vender',
  valor_transferencia_femea: 0,
  custo_ua_dia: 1.49,
  ua_matriz: 1,
  ua_novilha: 0.75,
  ua_bezerro: 0.4,
  repro_sanidade_ano: 0,
  peso_descarte: 483,
  preco_descarte_kg: 13.62,
  tma_pct_ano: 10,
}

// ───────────── Quantos bezerros pagam esta matriz (CEO 07/12 16:01) ─────────────
// Sem taxa (fórmulas do CEO):
//   custo ao pé        = UA do bezerro × custo/UA/dia × dias até a desmama (meses × 30)
//   margem por bezerro = receita média por bezerro desmamado − custo ao pé
//   custo anual        = UA da matriz × custo/UA/dia × 365 + reprodução/sanidade por matriz
//   bezerros/ano       = custo anual ÷ margem
//   necessários        = (entrada + custo anual × vida em anos − descarte × sobrevivência) ÷ margem
// Com a taxa mínima: nº de bezerros (na ordem dos partos, frações na última) cujo VP das margens cobre o VP do
// investimento (entrada + manutenção mês a mês − descarte), tudo descontado à taxa mínima mensal.
// Matriz própria: entrada = custo da novilha própria no 1º parto = receita da bezerra na desmama (que a fazenda deixou
// de vender) + recria (idade ao 1º parto − idade de desmama) × UA da novilha × custo/UA/dia × dias do mês; a vida
// começa no 1º parto.

export type CenarioMatriz = {
  entrada: number
  vida_meses: number
  manut_vida: number
  descarte: number
  investimento_liquido: number
  necessarios: number
  necessarios_com_taxa: number | null
  esperados: number
  folga: number
  /** nº do parto (1, 2, …) em cuja desmama os bezerros esperados acumulados cobrem os necessários */
  parto_paga: number | null
  mes_paga: number | null
  custo_por_bezerro: number
  /** bezerros esperados acumulados por parto (para a barra) */
  por_parto: { parto: number; mes_desmama: number; acumulado: number }[]
}

export type BezerrosPagam = {
  receita_bezerro: number
  receita_bezerra: number
  dias_ate_desmama: number
  custo_pe: number
  margem: number
  custo_anual: number
  bezerros_ano_manutencao: number
  recria_meses: number
  custo_novilha_propria: number
  comprada: CenarioMatriz
  propria: CenarioMatriz
  mais_barata: 'comprada' | 'propria'
  diferenca_por_bezerro: number
}

function cenarioMatriz(e: EntradasCria, r: ResultadoCria, entrada: number, margem: number, custoAnual: number): CenarioMatriz {
  const vida = r.horizonte_meses
  const sob = Math.pow(1 - e.mort_matriz_pct_ano / 100, vida / 12)
  const descarte = e.peso_descarte * e.preco_descarte_kg * sob
  const manut = custoAnual * (vida / 12)
  const liquido = entrada + manut - descarte
  const necessarios = margem > 0 ? liquido / margem : Infinity
  const esperados = r.bezerros_esperados

  // bezerros esperados acumulados por parto (na desmama de cada cria)
  const porParto: CenarioMatriz['por_parto'] = []
  let acc = 0
  for (const m of r.meses) {
    if (m.bezerros > 0) { acc += m.bezerros; porParto.push({ parto: porParto.length + 1, mes_desmama: m.mes, acumulado: acc }) }
  }
  const quando = porParto.find((p) => p.acumulado >= necessarios - 1e-9) ?? null

  // com a taxa mínima
  const i = r.tma_mensal
  let vpInvest = entrada - descarte / Math.pow(1 + i, vida)
  for (let t = 1; t <= vida; t++) vpInvest += (custoAnual / 12) / Math.pow(1 + i, t)
  let vpAcum = 0
  let comTaxa: number | null = null
  for (let k = 0; k < porParto.length; k++) {
    const vpBez = margem / Math.pow(1 + i, porParto[k].mes_desmama)
    if (vpBez <= 0) break
    if (vpAcum + vpBez >= vpInvest) { comTaxa = k + Math.max(0, (vpInvest - vpAcum) / vpBez); break }
    vpAcum += vpBez
  }
  if (vpInvest <= 0) comTaxa = 0

  return {
    entrada, vida_meses: vida, manut_vida: manut, descarte, investimento_liquido: liquido,
    necessarios, necessarios_com_taxa: comTaxa, esperados, folga: esperados - necessarios,
    parto_paga: quando?.parto ?? null, mes_paga: quando?.mes_desmama ?? null,
    custo_por_bezerro: esperados > 0 ? liquido / esperados : NaN, por_parto: porParto,
  }
}

export function bezerrosPagam(
  e: EntradasCria, r: ResultadoCria,
  opts: { receita_bezerro: number; receita_bezerra?: number; idade_1o_parto_propria: number },
): BezerrosPagam {
  const dias = Math.round(e.desmama_meses * 30)
  const custoPe = e.ua_bezerro * e.custo_ua_dia * dias
  const margem = opts.receita_bezerro - custoPe
  const custoAnual = e.ua_matriz * e.custo_ua_dia * 365 + e.repro_sanidade_ano
  const receitaBezerra = opts.receita_bezerra ?? opts.receita_bezerro
  const recria = Math.max(0, opts.idade_1o_parto_propria - e.desmama_meses)
  const custoNovilha = receitaBezerra + recria * DIAS_MES_CRIA * e.ua_novilha * e.custo_ua_dia

  const comprada = cenarioMatriz(e, r, r.compra, margem, custoAnual)
  // própria: a vida começa no 1º parto (prenhez do 1º parto já confirmada), sem compra
  const ePropria: EntradasCria = { ...e, situacao: 'novilha_prenha', meses_ate_1o_parto: 0, preco: 0, preco_unidade: 'kg', frete: 0, comissao_pct: 0 }
  const propria = cenarioMatriz(ePropria, calcularCria(ePropria), custoNovilha, margem, custoAnual)

  const maisBarata = comprada.custo_por_bezerro <= propria.custo_por_bezerro ? 'comprada' : 'propria'
  return {
    receita_bezerro: opts.receita_bezerro, receita_bezerra: receitaBezerra, dias_ate_desmama: dias, custo_pe: custoPe, margem,
    custo_anual: custoAnual, bezerros_ano_manutencao: margem > 0 ? custoAnual / margem : Infinity,
    recria_meses: recria, custo_novilha_propria: custoNovilha, comprada, propria,
    mais_barata: maisBarata, diferenca_por_bezerro: Math.abs(comprada.custo_por_bezerro - propria.custo_por_bezerro),
  }
}

/** "Esta matriz precisa de X bezerros para se pagar e deve gerar Y; ela se paga no Nº parto (ano Z)." */
export function fraseBezerros(c: CenarioMatriz, num: (v: number, casas?: number) => string): string {
  const base = `Esta matriz precisa de ${num(c.necessarios, 1)} bezerros para se pagar e deve gerar ${num(c.esperados, 1)}`
  if (c.parto_paga == null || c.mes_paga == null) return `${base}; com os partos da vida útil ela não se paga.`
  return `${base}; ela se paga no ${c.parto_paga}º parto (ano ${Math.max(1, Math.ceil(c.mes_paga / 12))}).`
}
