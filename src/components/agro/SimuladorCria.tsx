'use client'
// Simulador de compra · modelo CRIA (novilha/matriz) — CEO 07/12 15:57 e 16:01, P0. Code: code-desenvolvedor-3.
// Fluxo de caixa mensal por matriz (cálculo puro em src/lib/agro/simuladorCria.ts, o mesmo do gate e do Excel):
// preço máximo (zera o VPL à taxa mínima), VPL, TIR, payback, bezerros esperados, custo por bezerro, gráfico do
// acumulado, tabela ano a ano, "Como chegamos a este preço", sensibilidade (prenhez × preço do bezerro), Cria × Engorda
// e "Quantos bezerros pagam esta matriz" (comprada × criada em casa). Base da fazenda por fn_agro_simulador_base.
// RD-95: "?" em todo campo, indicador e ação (agro.mercado.cria.*). RD-106: tokens --ps-*, 5 tamanhos, sem emoji.
import { useEffect, useMemo, useState } from 'react'
import { parseNumBR } from '@/lib/num'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { num, txt, S, Selo, Campo, Indicador, PassoConta } from '@/components/agro/simuladorUi'
import { calcular, validar, kgVivoPorArroba, CONVENCOES_ARROBA, RENDIMENTO_PADRAO, type EntradasSimulacao, type ConvencaoArroba, type UnidadePreco } from '@/lib/agro/simuladorCompra'
import {
  calcularCria, validarCria, sensibilidadeCria, fraseCria, bezerrosPagam, fraseBezerros, mesesAte1oPartoPadrao, precoCompraKg,
  SITUACOES_CRIA, FATORES_PRECO_BEZERRO, ehNovilha,
  type EntradasCria, type SituacaoCria, type DestinoFemeas, type ResultadoCria, type CenarioMatriz,
} from '@/lib/agro/simuladorCria'
import { exportarCriaExcel } from '@/lib/agro/simuladorCriaExcel'

type VendaRef = { categoria: string; vendas: number; cabecas: number; preco_kg: number | null; kg_medio: number | null; valor_total: number; kg_total: number; valor_cab?: number | null }
export type BaseCria = {
  moeda: string
  periodo: { inicio: string; fim: string }
  custo: { custo_ua_dia_direto?: number | null; custo_ua_dia_total?: number | null; ua_media?: number }
  vendas: VendaRef[]
  cria?: {
    ua_categorias?: { matriz?: { ua: number; cadastrada: boolean | null }; novilha?: { ua: number; cadastrada: boolean | null }; bezerro?: { ua: number; cadastrada: boolean | null } }
    matrizes_medias?: number
    repro_sanidade_matriz_ano?: number | null
    taxa_prenhez?: number | null; taxa_prenhez_n?: number; taxa_prenhez_motivo?: string | null
    iep_meses?: number | null; iep_n?: number; iep_motivo?: string | null
    taxa_desmame?: number | null; taxa_desmame_motivo?: string | null
  }
}

export type CriaSalvar = { entradas: Record<string, unknown>; resultado: Record<string, unknown>; fornecedor: string; observacao: string }
export type CriaInicial = { entradas: Partial<FormCria> & Record<string, unknown>; fornecedor?: string | null; observacao?: string | null; nonce: number }

type ModoCustoCria = 'direto' | 'total' | 'manual'
type FormCria = {
  situacao: SituacaoCria; idade: string; peso: string; preco: string; unidade: UnidadePreco; arrobaConv: ConvencaoArroba; rendimento: string
  frete: string; comissao: string
  m1: string; m1Editado: boolean; prenhez: string; prenhezEditada: boolean; iep: string; iepEditado: boolean; partos: string; mortMatriz: string; mortBezerro: string
  machos: string; desmama: string; pesoMacho: string; pesoFemea: string; precoMacho: string; precoFemea: string; destino: DestinoFemeas; transferencia: string
  refsEditadas: boolean
  custoModo: ModoCustoCria; custoUa: string; uaMatriz: string; uaNovilha: string; uaBezerro: string; repro: string
  pesoDescarte: string; precoDescarte: string; tma: string
  receitaBezerro: string; receitaBezerra: string; receitaEditada: boolean; idade1oPartoPropria: string
  fornecedor: string; observacao: string
}
const FORM_CRIA: FormCria = {
  situacao: 'novilha_prenha', idade: '26', peso: '380', preco: '', unidade: 'kg', arrobaConv: 'reposicao30', rendimento: String(RENDIMENTO_PADRAO),
  frete: '0', comissao: '0',
  m1: '5', m1Editado: false, prenhez: '75', prenhezEditada: false, iep: '14', iepEditado: false, partos: '6', mortMatriz: '2', mortBezerro: '5',
  machos: '50', desmama: '7', pesoMacho: '197', pesoFemea: '197', precoMacho: '', precoFemea: '', destino: 'vender', transferencia: '0',
  refsEditadas: false,
  custoModo: 'direto', custoUa: '', uaMatriz: '1', uaNovilha: '0,75', uaBezerro: '0,4', repro: '0',
  pesoDescarte: '483', precoDescarte: '', tma: '10',
  receitaBezerro: '', receitaBezerra: '', receitaEditada: false, idade1oPartoPropria: '33',
  fornecedor: '', observacao: '',
}

export const PASSOS_COMO_USAR_CRIA: { titulo: string; texto: string }[] = [
  { titulo: 'Animal oferecido', texto: 'Situação (vazia, prenha, com cria), idade, peso e preço pedido.' },
  { titulo: 'Reprodução', texto: 'Meses até o 1º parto, prenhez, intervalo entre partos, nº de partos e mortalidades.' },
  { titulo: 'Bezerros', texto: '% de machos, idade e peso na desmama, preço por kg e o destino das fêmeas.' },
  { titulo: 'Custos', texto: 'Custo por UA por dia do financeiro (só direto ou com administrativo) e reprodução e sanidade.' },
  { titulo: 'Descarte e taxa', texto: 'Peso e preço da vaca no fim e a taxa mínima de atratividade ao ano.' },
  { titulo: 'Decisão', texto: 'Leia o preço máximo, a TIR, o payback e quantos bezerros pagam a matriz; salve com o fornecedor.' },
]

const N = (s: string) => parseNumBR(s) ?? NaN
const pctTxt = (v: number) => `${(Number.isFinite(v) ? v : 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`

export function SimuladorCria({ base, engorda, inicial, salvando, onSalvar }: {
  base: BaseCria | null
  /** entradas do modelo Engorda (para a comparação Cria × Engorda com os mesmos dados de compra) */
  engorda: EntradasSimulacao
  inicial: CriaInicial | null
  salvando: boolean
  onSalvar: (s: CriaSalvar) => void
}) {
  const [f, setF] = useState<FormCria>(FORM_CRIA)
  const [memoriaAberta, setMemoriaAberta] = useState(true)
  const set = <K extends keyof FormCria>(k: K, v: FormCria[K]) => setF((p) => ({ ...p, [k]: v }))
  const moeda = base?.moeda || 'BRL'
  const dinheiro = (v: number) => (Number.isFinite(v) ? v : 0).toLocaleString('pt-BR', { style: 'currency', currency: moeda })
  const porKg = (v: number) => `${dinheiro(v)}/kg`

  // reabrir uma simulação salva
  useEffect(() => {
    if (!inicial) return
    const e = inicial.entradas as Record<string, unknown>
    const s = (k: string, casas = 2) => (typeof e[k] === 'number' ? txt(e[k] as number, casas) : '')
    setF({
      ...FORM_CRIA,
      situacao: (e.situacao as SituacaoCria) ?? 'novilha_prenha', idade: s('idade_meses', 0), peso: s('peso_kg', 1), preco: s('preco'),
      unidade: (e.preco_unidade as UnidadePreco) ?? 'kg', arrobaConv: (e.arroba_convencao as ConvencaoArroba) ?? 'reposicao30', rendimento: s('rendimento_pct', 1),
      frete: s('frete'), comissao: s('comissao_pct'), m1: s('meses_ate_1o_parto', 0), m1Editado: true, prenhez: s('taxa_prenhez_pct', 1), prenhezEditada: true,
      iep: s('iep_meses', 1), iepEditado: true, partos: s('n_partos', 0), mortMatriz: s('mort_matriz_pct_ano', 1), mortBezerro: s('mort_bezerro_pct', 1),
      machos: s('pct_machos', 0), desmama: s('desmama_meses', 0), pesoMacho: s('peso_desmama_macho', 1), pesoFemea: s('peso_desmama_femea', 1),
      precoMacho: s('preco_macho_kg'), precoFemea: s('preco_femea_kg'), destino: (e.destino_femeas as DestinoFemeas) ?? 'vender', transferencia: s('valor_transferencia_femea'),
      refsEditadas: true, custoModo: 'manual', custoUa: s('custo_ua_dia'), uaMatriz: s('ua_matriz'), uaNovilha: s('ua_novilha'), uaBezerro: s('ua_bezerro'),
      repro: s('repro_sanidade_ano'), pesoDescarte: s('peso_descarte', 1), precoDescarte: s('preco_descarte_kg'), tma: s('tma_pct_ano', 1),
      receitaBezerro: s('receita_bezerro'), receitaBezerra: s('receita_bezerra'), receitaEditada: true, idade1oPartoPropria: s('idade_1o_parto_propria', 0) || '33',
      fornecedor: inicial.fornecedor ?? '', observacao: inicial.observacao ?? '',
    })
  }, [inicial])

  // ── referências da fazenda (fn_agro_simulador_base) ──
  const venda = (cats: string[]) => base?.vendas.find((v) => cats.includes(v.categoria) && v.preco_kg != null && Number(v.preco_kg) > 0) ?? null
  const vMacho = venda(['bezerro'])
  const vFemea = venda(['bezerra'])
  const vDescarte = venda(['matriz', 'vaca'])
  const valorCab = (v: VendaRef | null) => (v == null ? null : v.valor_cab ?? (v.kg_medio != null && v.preco_kg != null ? Number(v.kg_medio) * Number(v.preco_kg) : null))
  // receita média por bezerro desmamado = média ponderada (por cabeça) das vendas de bezerro e bezerra
  const receitaMedia = useMemo(() => {
    const vs = [vMacho, vFemea].filter((v): v is VendaRef => v != null && valorCab(v) != null)
    if (!vs.length) return null
    const cab = vs.reduce((a, v) => a + (v.cabecas || v.vendas || 1), 0)
    return { valor: vs.reduce((a, v) => a + (valorCab(v) as number) * (v.cabecas || v.vendas || 1), 0) / cab, vendas: vs.reduce((a, v) => a + v.vendas, 0) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base])
  const custoUaBase = (m: ModoCustoCria) => (m === 'direto' ? base?.custo.custo_ua_dia_direto : m === 'total' ? base?.custo.custo_ua_dia_total : null) ?? null
  const cria = base?.cria
  const prenhezMedida = cria?.taxa_prenhez ?? null
  const iepMedido = cria?.iep_meses ?? null

  // padrões da base, sem atropelar o que foi digitado
  useEffect(() => {
    if (!base) return
    setF((p) => ({
      ...p,
      custoUa: p.custoModo === 'manual' ? p.custoUa : txt(custoUaBase(p.custoModo)),
      prenhez: p.prenhezEditada ? p.prenhez : prenhezMedida != null ? txt(prenhezMedida, 1) : p.prenhez,
      iep: p.iepEditado ? p.iep : iepMedido != null ? txt(iepMedido, 1) : p.iep,
      ...(p.refsEditadas ? {} : {
        pesoMacho: vMacho?.kg_medio != null ? txt(Number(vMacho.kg_medio), 0) : p.pesoMacho,
        pesoFemea: vFemea?.kg_medio != null ? txt(Number(vFemea.kg_medio), 0) : vMacho?.kg_medio != null ? txt(Number(vMacho.kg_medio), 0) : p.pesoFemea,
        precoMacho: vMacho ? txt(Number(vMacho.preco_kg)) : p.precoMacho,
        precoFemea: vFemea ? txt(Number(vFemea.preco_kg)) : vMacho ? txt(Number(vMacho.preco_kg)) : p.precoFemea,
        pesoDescarte: vDescarte?.kg_medio != null ? txt(Number(vDescarte.kg_medio), 0) : p.pesoDescarte,
        precoDescarte: vDescarte ? txt(Number(vDescarte.preco_kg)) : p.precoDescarte,
        uaMatriz: txt(cria?.ua_categorias?.matriz?.ua ?? 1),
        uaNovilha: txt(cria?.ua_categorias?.novilha?.ua ?? 0.75),
        uaBezerro: txt(cria?.ua_categorias?.bezerro?.ua ?? 0.4),
        repro: cria?.repro_sanidade_matriz_ano != null ? txt(cria.repro_sanidade_matriz_ano) : p.repro,
      }),
      ...(p.receitaEditada ? {} : {
        receitaBezerro: receitaMedia ? txt(receitaMedia.valor) : '',
        receitaBezerra: valorCab(vFemea) != null ? txt(valorCab(vFemea) as number) : receitaMedia ? txt(receitaMedia.valor) : '',
      }),
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, receitaMedia])

  // meses até o 1º parto segue a situação e a idade até ser editado
  useEffect(() => {
    if (f.m1Editado) return
    setF((p) => ({ ...p, m1: String(mesesAte1oPartoPadrao(p.situacao, N(p.idade))) }))
  }, [f.situacao, f.idade, f.m1Editado])

  const e: EntradasCria = useMemo(() => ({
    situacao: f.situacao, idade_meses: N(f.idade), peso_kg: N(f.peso), preco: N(f.preco), preco_unidade: f.unidade,
    arroba_convencao: f.arrobaConv, rendimento_pct: N(f.rendimento), frete: parseNumBR(f.frete) ?? 0, comissao_pct: parseNumBR(f.comissao) ?? 0,
    meses_ate_1o_parto: N(f.m1), taxa_prenhez_pct: N(f.prenhez), iep_meses: N(f.iep), n_partos: N(f.partos),
    mort_matriz_pct_ano: parseNumBR(f.mortMatriz) ?? 0, mort_bezerro_pct: parseNumBR(f.mortBezerro) ?? 0,
    pct_machos: N(f.machos), desmama_meses: N(f.desmama), peso_desmama_macho: N(f.pesoMacho), peso_desmama_femea: N(f.pesoFemea),
    preco_macho_kg: N(f.precoMacho), preco_femea_kg: N(f.precoFemea), destino_femeas: f.destino, valor_transferencia_femea: parseNumBR(f.transferencia) ?? 0,
    custo_ua_dia: N(f.custoUa), ua_matriz: N(f.uaMatriz), ua_novilha: N(f.uaNovilha), ua_bezerro: N(f.uaBezerro), repro_sanidade_ano: parseNumBR(f.repro) ?? 0,
    peso_descarte: N(f.pesoDescarte), preco_descarte_kg: N(f.precoDescarte), tma_pct_ano: N(f.tma),
  }), [f])
  const erros = useMemo(() => validarCria(e), [e])
  const receitaBez = N(f.receitaBezerro)
  const erroReceita = !(receitaBez > 0) ? 'Informe a receita por bezerro desmamado.' : undefined
  const erroDe = (c: keyof EntradasCria) => erros.find((x) => x.campo === c)?.mensagem
  const pronto = erros.length === 0
  const r = useMemo(() => (pronto ? calcularCria(e) : null), [pronto, e])
  const sens = useMemo(() => (pronto ? sensibilidadeCria(e) : null), [pronto, e])
  const bez = useMemo(() => (r && receitaBez > 0 ? bezerrosPagam(e, r, { receita_bezerro: receitaBez, receita_bezerra: N(f.receitaBezerra) > 0 ? N(f.receitaBezerra) : undefined, idade_1o_parto_propria: N(f.idade1oPartoPropria) || 33 }) : null), [r, e, receitaBez, f.receitaBezerra, f.idade1oPartoPropria])
  // Cria × Engorda: o modelo Engorda com os mesmos dados de compra
  const engComp = useMemo(() => {
    if (!r) return null
    const eg: EntradasSimulacao = { ...engorda, categoria: ehNovilha(e.situacao) ? 'novilha' : 'vaca', peso_compra: e.peso_kg, preco_pedido: r.preco_kg, preco_unidade: 'kg', frete: e.frete, comissao_pct: e.comissao_pct }
    const errs = validar(eg)
    return errs.length ? { erro: errs[0].mensagem } : { r: calcular(eg) }
  }, [r, engorda, e])

  const kgArroba = kgVivoPorArroba(f.arrobaConv, N(f.rendimento) || RENDIMENTO_PADRAO)
  const nomeConv = f.arrobaConv === 'reposicao30' ? 'reposição' : f.arrobaConv === 'vivo15' ? '15 kg vivos' : 'carcaça'
  const precoNum = N(f.preco)
  const conversao = precoNum > 0 && f.unidade !== 'kg' && N(f.peso) > 0
    ? `${f.unidade === 'arroba' ? `${dinheiro(precoNum)}/@ ${nomeConv}` : `${dinheiro(precoNum)} por cabeça`} = ${dinheiro(precoCompraKg(e))}/kg vivo`
    : null

  function salvar() {
    if (!r) return
    onSalvar({
      entradas: { ...e, objetivo: 'cria', receita_bezerro: receitaBez > 0 ? receitaBez : null, receita_bezerra: N(f.receitaBezerra) > 0 ? N(f.receitaBezerra) : null, idade_1o_parto_propria: N(f.idade1oPartoPropria) || 33 },
      resultado: {
        objetivo: 'cria', preco_kg: r.preco_kg, preco_max_kg: r.preco_max_kg, preco_max_cabeca: r.preco_max_cabeca, preco_max_arroba: r.preco_max_arroba,
        vpl: r.vpl, tir_ano: r.tir_ano, payback_mes: r.payback_mes, bezerros_esperados: r.bezerros_esperados, custo_por_bezerro: r.custo_por_bezerro,
        veredito: r.vpl >= 0 ? 'atinge' : 'prejuizo',
      },
      fornecedor: f.fornecedor, observacao: f.observacao,
    })
  }

  const linha = (gap = 'var(--ps-space-4)') => ({ gap })
  const grade = 'grid grid-cols-1 sm:grid-cols-2'
  const btnSel = (ativo: boolean) => ({ ...S.botao, flex: 1, padding: '0 var(--ps-space-2)', ...(ativo ? { borderColor: 'var(--ps-destaque)', color: 'var(--ps-destaque)' } : {}) })

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12" style={{ gap: 'var(--ps-space-5)' }} data-testid="simulador-cria">
      {/* ───────────── Entradas do modelo Cria ───────────── */}
      <section className="xl:col-span-5 flex flex-col" style={{ ...S.cartao, gap: 'var(--ps-space-4)' }} aria-label="Entradas do modelo Cria">
        <h2 style={S.titulo}>O animal oferecido</h2>
        <div className={grade} style={linha()}>
          <Campo rotulo="Situação" chave="agro.mercado.cria.situacao" dica="como o animal está na hora da compra">
            <select value={f.situacao} onChange={(ev) => setF((p) => ({ ...p, situacao: ev.target.value as SituacaoCria, m1Editado: false }))} style={S.campo} data-testid="cria-situacao">
              {SITUACOES_CRIA.map((s) => <option key={s.id} value={s.id}>{s.rotulo}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Idade (meses)" chave="agro.mercado.cria.idade" erro={erroDe('idade_meses')} dica="idade de hoje, em meses">
            <input inputMode="decimal" value={f.idade} onChange={(ev) => set('idade', ev.target.value)} style={S.campo} data-testid="cria-idade" />
          </Campo>
          <Campo rotulo="Peso (kg)" chave="agro.mercado.cria.peso" erro={erroDe('peso_kg')} dica="peso vivo na balança">
            <input inputMode="decimal" value={f.peso} onChange={(ev) => set('peso', ev.target.value)} style={S.campo} data-testid="cria-peso" />
          </Campo>
          <Campo rotulo={f.unidade === 'kg' ? 'Preço pedido (R$/kg vivo)' : f.unidade === 'cabeca' ? 'Preço pedido (R$/cabeça)' : `Preço pedido (R$/@ ${nomeConv})`} chave="agro.mercado.cria.preco"
            erro={f.preco ? erroDe('preco') : undefined} dica={conversao ?? 'valor da proposta do vendedor'}>
            <input inputMode="decimal" value={f.preco} placeholder="15,00" onChange={(ev) => set('preco', ev.target.value)} style={S.campo} data-testid="cria-preco" />
          </Campo>
          <Campo rotulo="Unidade do preço" chave="agro.mercado.preco_unidade" dica="como o vendedor deu o preço">
            <div className="flex" style={{ gap: 'var(--ps-space-2)' }}>
              {(['kg', 'cabeca', 'arroba'] as UnidadePreco[]).map((u) => (
                <button key={u} type="button" aria-pressed={f.unidade === u} style={btnSel(f.unidade === u)} data-testid={`cria-unidade-${u}`} onClick={() => {
                  const pc = N(f.peso)
                  const v = parseNumBR(f.preco)
                  let conv = f.preco
                  if (v != null && u !== f.unidade) {
                    const kg = f.unidade === 'cabeca' ? (pc > 0 ? v / pc : NaN) : f.unidade === 'arroba' ? v / kgArroba : v
                    const novo = u === 'cabeca' ? kg * pc : u === 'arroba' ? kg * kgArroba : kg
                    conv = Number.isFinite(novo) && novo > 0 ? txt(novo) : f.preco
                  }
                  setF((p) => ({ ...p, unidade: u, preco: conv }))
                }}>{u === 'kg' ? 'R$/kg' : u === 'cabeca' ? 'R$/cabeça' : 'R$/@'}</button>
              ))}
            </div>
          </Campo>
          <Campo rotulo="Convenção da arroba" chave="agro.mercado.arroba_convencao" dica="vale para o preço em R$/@ e o máximo em R$/@">
            <select value={f.arrobaConv} onChange={(ev) => set('arrobaConv', ev.target.value as ConvencaoArroba)} style={S.campo} data-testid="cria-arroba-convencao">
              {CONVENCOES_ARROBA.map((c) => <option key={c.id} value={c.id}>{c.rotulo}</option>)}
            </select>
          </Campo>
          {f.arrobaConv === 'carcaca' ? (
            <Campo rotulo="Rendimento de carcaça (%)" chave="agro.mercado.rendimento" erro={erroDe('rendimento_pct')} dica="padrão 52%">
              <input inputMode="decimal" value={f.rendimento} onChange={(ev) => set('rendimento', ev.target.value)} style={S.campo} />
            </Campo>
          ) : null}
          <Campo rotulo="Frete por cabeça" chave="agro.mercado.frete" erro={erroDe('frete')} dica="frete total ÷ cabeças">
            <input inputMode="decimal" value={f.frete} onChange={(ev) => set('frete', ev.target.value)} style={S.campo} />
          </Campo>
          <Campo rotulo="Comissão (%)" chave="agro.mercado.comissao" erro={erroDe('comissao_pct')} dica="do corretor ou leiloeiro; 0 se não houver">
            <input inputMode="decimal" value={f.comissao} onChange={(ev) => set('comissao', ev.target.value)} style={S.campo} />
          </Campo>
        </div>

        <h2 style={{ ...S.titulo, marginTop: 'var(--ps-space-2)' }}>A reprodução</h2>
        <div className={grade} style={linha()}>
          <Campo rotulo="Meses até o 1º parto" chave="agro.mercado.cria.m1" erro={erroDe('meses_ate_1o_parto')}
            dica={f.situacao === 'novilha_vazia' ? 'vazia: até 24 m de idade + 9 m de gestação' : f.situacao === 'vaca_com_cria' ? 'com cria ao pé: a cria já nasceu (0)' : 'prenha: meses que faltam para parir'}
            selo={f.m1Editado ? <Selo tom="aviso">informado</Selo> : <Selo>padrão</Selo>}>
            <input inputMode="decimal" value={f.m1} onChange={(ev) => setF((p) => ({ ...p, m1: ev.target.value, m1Editado: true }))} style={S.campo} data-testid="cria-m1" />
          </Campo>
          <Campo rotulo="Taxa de prenhez (% ao ano)" chave="agro.mercado.cria.prenhez" erro={erroDe('taxa_prenhez_pct')}
            dica={prenhezMedida != null ? `medida em ${cria?.taxa_prenhez_n ?? 0} diagnósticos` : 'sem diagnósticos suficientes no sistema; padrão 75'}
            selo={prenhezMedida != null && !f.prenhezEditada ? <Selo tom="ok">medida</Selo> : <Selo tom="aviso">estimado</Selo>}>
            <input inputMode="decimal" value={f.prenhez} onChange={(ev) => setF((p) => ({ ...p, prenhez: ev.target.value, prenhezEditada: true }))} style={S.campo} data-testid="cria-prenhez" />
          </Campo>
          <Campo rotulo="Intervalo entre partos (meses)" chave="agro.mercado.cria.iep" erro={erroDe('iep_meses')} dica={iepMedido != null ? `medido em ${cria?.iep_n ?? 0} partos seguidos` : 'padrão 14 meses'}
            selo={iepMedido != null && !f.iepEditado ? <Selo tom="ok">medido</Selo> : <Selo tom="aviso">estimado</Selo>}>
            <input inputMode="decimal" value={f.iep} onChange={(ev) => setF((p) => ({ ...p, iep: ev.target.value, iepEditado: true }))} style={S.campo} data-testid="cria-iep" />
          </Campo>
          <Campo rotulo="Partos na vida útil" chave="agro.mercado.cria.partos" erro={erroDe('n_partos')} dica="quantas crias até o descarte; padrão 6">
            <input inputMode="numeric" value={f.partos} onChange={(ev) => set('partos', ev.target.value)} style={S.campo} data-testid="cria-partos" />
          </Campo>
          <Campo rotulo="Mortalidade da matriz (% ao ano)" chave="agro.mercado.cria.mort_matriz" erro={erroDe('mort_matriz_pct_ano')} dica="perda anual de matrizes; padrão 2">
            <input inputMode="decimal" value={f.mortMatriz} onChange={(ev) => set('mortMatriz', ev.target.value)} style={S.campo} />
          </Campo>
          <Campo rotulo="Mortalidade dos bezerros (%)" chave="agro.mercado.cria.mort_bezerro" erro={erroDe('mort_bezerro_pct')} dica="do nascimento à desmama; padrão 5">
            <input inputMode="decimal" value={f.mortBezerro} onChange={(ev) => set('mortBezerro', ev.target.value)} style={S.campo} />
          </Campo>
        </div>

        <h2 style={{ ...S.titulo, marginTop: 'var(--ps-space-2)' }}>Os bezerros</h2>
        <div className={grade} style={linha()}>
          <Campo rotulo="Machos (%)" chave="agro.mercado.cria.machos" erro={erroDe('pct_machos')} dica="parte das crias que nasce macho; padrão 50">
            <input inputMode="decimal" value={f.machos} onChange={(ev) => set('machos', ev.target.value)} style={S.campo} />
          </Campo>
          <Campo rotulo="Idade na desmama (meses)" chave="agro.mercado.cria.desmama" erro={erroDe('desmama_meses')} dica="padrão 7 meses">
            <input inputMode="decimal" value={f.desmama} onChange={(ev) => set('desmama', ev.target.value)} style={S.campo} data-testid="cria-desmama" />
          </Campo>
          <Campo rotulo="Peso na desmama: machos (kg)" chave="agro.mercado.cria.peso_macho" erro={erroDe('peso_desmama_macho')} dica={vMacho ? `média das vendas de bezerro: ${num(Number(vMacho.kg_medio), 0)} kg` : 'padrão 197 kg'}>
            <input inputMode="decimal" value={f.pesoMacho} onChange={(ev) => setF((p) => ({ ...p, pesoMacho: ev.target.value, refsEditadas: true }))} style={S.campo} />
          </Campo>
          <Campo rotulo="Peso na desmama: fêmeas (kg)" chave="agro.mercado.cria.peso_femea" erro={erroDe('peso_desmama_femea')} dica={vFemea ? `média das vendas de bezerra: ${num(Number(vFemea.kg_medio), 0)} kg` : 'sem vendas de bezerra: igual aos machos'}>
            <input inputMode="decimal" value={f.pesoFemea} onChange={(ev) => setF((p) => ({ ...p, pesoFemea: ev.target.value, refsEditadas: true }))} style={S.campo} />
          </Campo>
          <Campo rotulo="Preço dos machos (R$/kg)" chave="agro.mercado.cria.preco_macho" erro={f.precoMacho ? erroDe('preco_macho_kg') : undefined}
            dica={vMacho ? `vendas de bezerro da fazenda (${vMacho.vendas})` : 'informe o preço do bezerro desmamado'}
            selo={vMacho && !f.refsEditadas ? <Selo tom="ok">das vendas</Selo> : <Selo tom="aviso">estimado</Selo>}>
            <input inputMode="decimal" value={f.precoMacho} placeholder="obrigatório" onChange={(ev) => setF((p) => ({ ...p, precoMacho: ev.target.value, refsEditadas: true }))} style={S.campo} data-testid="cria-preco-macho" />
          </Campo>
          <Campo rotulo="Destino das fêmeas" chave="agro.mercado.cria.destino" dica="vender na desmama ou ficar como reposição">
            <div className="flex" style={{ gap: 'var(--ps-space-2)' }}>
              {(['vender', 'reter'] as DestinoFemeas[]).map((d) => (
                <button key={d} type="button" aria-pressed={f.destino === d} style={btnSel(f.destino === d)} onClick={() => set('destino', d)} data-testid={`cria-destino-${d}`}>
                  {d === 'vender' ? 'Vender na desmama' : 'Reter (reposição)'}
                </button>
              ))}
            </div>
          </Campo>
          {f.destino === 'vender' ? (
            <Campo rotulo="Preço das fêmeas (R$/kg)" chave="agro.mercado.cria.preco_femea" erro={f.precoFemea ? erroDe('preco_femea_kg') : undefined}
              dica={vFemea ? `vendas de bezerra da fazenda (${vFemea.vendas})` : 'sem vendas de bezerra: igual aos machos'}>
              <input inputMode="decimal" value={f.precoFemea} onChange={(ev) => setF((p) => ({ ...p, precoFemea: ev.target.value, refsEditadas: true }))} style={S.campo} />
            </Campo>
          ) : (
            <Campo rotulo="Valor de transferência da fêmea (R$/cab)" chave="agro.mercado.cria.transferencia" erro={erroDe('valor_transferencia_femea')} dica="quanto vale a bezerra que fica na fazenda">
              <input inputMode="decimal" value={f.transferencia} onChange={(ev) => set('transferencia', ev.target.value)} style={S.campo} />
            </Campo>
          )}
        </div>

        <h2 style={{ ...S.titulo, marginTop: 'var(--ps-space-2)' }}>Os custos</h2>
        <div className="flex flex-col" style={{ gap: 'var(--ps-space-2)' }}>
          <div className="flex items-center" style={{ gap: 'var(--ps-space-2)' }}>
            <span style={S.rotulo}>Custo por UA por dia</span>
            <AjudaCampo chave="agro.mercado.cria.custo_ua_modo" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: 'var(--ps-space-2)' }}>
            {(['direto', 'total'] as ModoCustoCria[]).map((m) => {
              const v = custoUaBase(m)
              const ativo = f.custoModo === m
              return (
                <button key={m} type="button" disabled={v == null} aria-pressed={ativo} data-testid={`cria-custo-${m}`}
                  onClick={() => setF((p) => ({ ...p, custoModo: m, custoUa: txt(v) }))}
                  style={{ ...S.botao, height: 'auto', padding: 'var(--ps-space-2) var(--ps-space-3)', textAlign: 'left', opacity: v == null ? 0.5 : 1, ...(ativo ? { borderColor: 'var(--ps-destaque)', color: 'var(--ps-destaque)' } : {}) }}>
                  <span style={{ display: 'block', fontSize: 'var(--ps-fs-xs)' }}>{m === 'direto' ? 'Só direto' : 'Direto + administrativo'}</span>
                  <span style={{ display: 'block' }}>{v == null ? 'sem base' : `${dinheiro(v)}/UA/dia`}</span>
                </button>
              )
            })}
          </div>
        </div>
        <div className={grade} style={linha()}>
          <Campo rotulo="Custo usado (R$/UA/dia)" chave="agro.mercado.cria.custo_ua" erro={erroDe('custo_ua_dia')} dica={base?.custo.ua_media ? `custo do financeiro ÷ ${num(base.custo.ua_media, 1)} UA médias` : 'lido do financeiro do GE'}
            selo={f.custoModo === 'manual' ? <Selo tom="aviso">editado</Selo> : <Selo tom="ok">do financeiro</Selo>}>
            <input inputMode="decimal" value={f.custoUa} onChange={(ev) => setF((p) => ({ ...p, custoUa: ev.target.value, custoModo: 'manual' }))} style={S.campo} data-testid="cria-custo-ua" />
          </Campo>
          <Campo rotulo="Reprodução e sanidade (R$/matriz/ano)" chave="agro.mercado.cria.repro" erro={erroDe('repro_sanidade_ano')} dica={cria?.repro_sanidade_matriz_ano != null ? `contas 2.02 + 2.03 ÷ ${num(cria.matrizes_medias ?? 0, 0)} matrizes` : 'sem matrizes no período: informe'}>
            <input inputMode="decimal" value={f.repro} onChange={(ev) => setF((p) => ({ ...p, repro: ev.target.value, refsEditadas: true }))} style={S.campo} />
          </Campo>
          <Campo rotulo="UA da matriz" chave="agro.mercado.cria.ua_matriz" erro={erroDe('ua_matriz')} dica={cria?.ua_categorias?.matriz?.cadastrada ? 'cadastrada na fazenda' : 'referência 1,0'}>
            <input inputMode="decimal" value={f.uaMatriz} onChange={(ev) => setF((p) => ({ ...p, uaMatriz: ev.target.value, refsEditadas: true }))} style={S.campo} />
          </Campo>
          <Campo rotulo="UA da novilha" chave="agro.mercado.cria.ua_novilha" dica={cria?.ua_categorias?.novilha?.cadastrada ? 'cadastrada na fazenda; até o 1º parto' : 'referência 0,75; até o 1º parto'}>
            <input inputMode="decimal" value={f.uaNovilha} onChange={(ev) => setF((p) => ({ ...p, uaNovilha: ev.target.value, refsEditadas: true }))} style={S.campo} />
          </Campo>
          <Campo rotulo="UA do bezerro ao pé" chave="agro.mercado.cria.ua_bezerro" dica="até a desmama; referência 0,4">
            <input inputMode="decimal" value={f.uaBezerro} onChange={(ev) => setF((p) => ({ ...p, uaBezerro: ev.target.value, refsEditadas: true }))} style={S.campo} />
          </Campo>
        </div>

        <h2 style={{ ...S.titulo, marginTop: 'var(--ps-space-2)' }}>O descarte e a taxa</h2>
        <div className={grade} style={linha()}>
          <Campo rotulo="Peso da vaca no descarte (kg)" chave="agro.mercado.cria.peso_descarte" erro={erroDe('peso_descarte')} dica={vDescarte ? `média das vendas de ${vDescarte.categoria}: ${num(Number(vDescarte.kg_medio), 0)} kg` : 'padrão 483 kg'}>
            <input inputMode="decimal" value={f.pesoDescarte} onChange={(ev) => setF((p) => ({ ...p, pesoDescarte: ev.target.value, refsEditadas: true }))} style={S.campo} />
          </Campo>
          <Campo rotulo="Preço da vaca de descarte (R$/kg)" chave="agro.mercado.cria.preco_descarte" erro={f.precoDescarte ? erroDe('preco_descarte_kg') : undefined}
            dica={vDescarte ? `vendas de ${vDescarte.categoria} da fazenda (${vDescarte.vendas})` : 'informe o preço da vaca gorda'}
            selo={vDescarte && !f.refsEditadas ? <Selo tom="ok">das vendas</Selo> : <Selo tom="aviso">estimado</Selo>}>
            <input inputMode="decimal" value={f.precoDescarte} placeholder="obrigatório" onChange={(ev) => setF((p) => ({ ...p, precoDescarte: ev.target.value, refsEditadas: true }))} style={S.campo} data-testid="cria-preco-descarte" />
          </Campo>
          <Campo rotulo="Taxa mínima de atratividade (% a.a.)" chave="agro.mercado.cria.tma" erro={erroDe('tma_pct_ano')} dica="quanto o dinheiro precisa render ao ano; padrão 10">
            <input inputMode="decimal" value={f.tma} onChange={(ev) => set('tma', ev.target.value)} style={S.campo} data-testid="cria-tma" />
          </Campo>
        </div>

        <h2 style={{ ...S.titulo, marginTop: 'var(--ps-space-2)' }}>Para a conta dos bezerros</h2>
        <div className={grade} style={linha()}>
          <Campo rotulo="Receita por bezerro (R$/cab)" chave="agro.mercado.cria.receita_bezerro" erro={f.receitaBezerro ? undefined : erroReceita}
            dica={receitaMedia ? `média das ${receitaMedia.vendas} vendas de bezerros no período` : 'sem vendas de bezerro no período: informe'}
            selo={receitaMedia && !f.receitaEditada ? <Selo tom="ok">das vendas</Selo> : <Selo tom="aviso">estimado</Selo>}>
            <input inputMode="decimal" value={f.receitaBezerro} placeholder="obrigatório" onChange={(ev) => setF((p) => ({ ...p, receitaBezerro: ev.target.value, receitaEditada: true }))} style={S.campo} data-testid="cria-receita-bezerro" />
          </Campo>
          <Campo rotulo="Receita da bezerra (R$/cab)" chave="agro.mercado.cria.receita_bezerra" dica={valorCab(vFemea) != null ? 'média das vendas de bezerra' : 'sem vendas de bezerra: a média dos bezerros'}>
            <input inputMode="decimal" value={f.receitaBezerra} onChange={(ev) => setF((p) => ({ ...p, receitaBezerra: ev.target.value, receitaEditada: true }))} style={S.campo} />
          </Campo>
          <Campo rotulo="Idade ao 1º parto da novilha própria (meses)" chave="agro.mercado.cria.idade_1o_parto" dica="para a matriz criada em casa; padrão 33">
            <input inputMode="decimal" value={f.idade1oPartoPropria} onChange={(ev) => set('idade1oPartoPropria', ev.target.value)} style={S.campo} />
          </Campo>
        </div>

        <div className={grade} style={linha()}>
          <Campo rotulo="Fornecedor" chave="agro.mercado.fornecedor" dica="quem ofereceu o lote">
            <input value={f.fornecedor} onChange={(ev) => set('fornecedor', ev.target.value)} style={S.campo} data-testid="cria-fornecedor" />
          </Campo>
          <Campo rotulo="Observação" chave="agro.mercado.observacao" dica="detalhes do lote e da proposta">
            <input value={f.observacao} onChange={(ev) => set('observacao', ev.target.value)} style={S.campo} />
          </Campo>
        </div>
        <span className="flex items-center" style={{ gap: 'var(--ps-space-1)' }}>
          <button type="button" style={{ ...S.botaoPrincipal, opacity: r && !salvando ? 1 : 0.5 }} disabled={!r || salvando} onClick={salvar} data-testid="cria-salvar">
            {salvando ? 'Salvando…' : 'Salvar simulação de cria'}
          </button>
          <AjudaCampo chave="agro.mercado.salvar" />
        </span>
      </section>

      {/* ───────────── Resultado do modelo Cria ───────────── */}
      <section className="xl:col-span-7 flex flex-col" style={{ gap: 'var(--ps-space-5)' }} aria-label="Resultado do modelo Cria">
        {!r ? (
          <EstadoVazio titulo="Complete os dados do animal" descricao={erros[0]?.mensagem ?? 'Informe o animal oferecido para ver o preço máximo.'} />
        ) : (
          <>
            <div style={{ ...S.cartao, borderColor: r.vpl >= 0 ? 'var(--ps-verde)' : 'var(--ps-vermelho)' }} data-testid="cria-preco-maximo">
              <div className="flex items-center justify-between flex-wrap" style={{ gap: 'var(--ps-space-3)' }}>
                <div className="flex items-center" style={{ gap: 'var(--ps-space-2)' }}>
                  <span style={S.rotulo}>Preço máximo de compra</span>
                  <AjudaCampo chave="agro.mercado.cria.preco_maximo" />
                </div>
                <span className="flex items-center" style={{ gap: 'var(--ps-space-1)' }}>
                  <button type="button" style={S.botao} data-testid="cria-exportar" onClick={() => void exportarCriaExcel(e, r, { moeda, fornecedor: f.fornecedor, observacao: f.observacao, bezerros: bez })}>Exportar Excel</button>
                  <AjudaCampo chave="agro.mercado.exportar" />
                </span>
              </div>
              <div className="flex items-baseline flex-wrap" style={{ gap: 'var(--ps-space-4)', marginTop: 'var(--ps-space-2)' }}>
                <span style={{ fontSize: 'var(--ps-fs-xl)', fontWeight: 700, color: 'var(--ps-texto)' }} data-testid="cria-preco-max-cab">{dinheiro(r.preco_max_cabeca)} por cabeça</span>
                <span style={{ fontSize: 'var(--ps-fs-lg)', color: 'var(--ps-texto-suave)' }} data-testid="cria-preco-max-kg">{porKg(r.preco_max_kg)}</span>
                <span style={{ fontSize: 'var(--ps-fs-lg)', color: 'var(--ps-texto-suave)' }}>{dinheiro(r.preco_max_arroba)}/@ {nomeConv}</span>
              </div>
              <p style={{ ...S.suave, marginTop: 'var(--ps-space-1)' }}>preço que zera o VPL à taxa mínima de {pctTxt(e.tma_pct_ano)} ao ano</p>
              <div className="flex items-center" style={{ gap: 'var(--ps-space-2)', marginTop: 'var(--ps-space-3)' }}>
                <p style={{ ...S.corpo, fontWeight: 600, margin: 0, color: r.vpl >= 0 ? 'var(--ps-verde)' : 'var(--ps-vermelho)' }} data-testid="cria-frase">{fraseCria(e, r, dinheiro, pctTxt)}</p>
                <AjudaCampo chave="agro.mercado.cria.frase" />
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-3" style={{ gap: 'var(--ps-space-3)' }}>
              <Indicador rotulo="VPL" chave="agro.mercado.cria.vpl" valor={<span data-testid="cria-vpl">{dinheiro(r.vpl)}</span>} apoio={`a ${pctTxt(e.tma_pct_ano)} a.a., pagando ${dinheiro(r.preco_cabeca)}`} tom={r.vpl >= 0 ? 'var(--ps-verde)' : 'var(--ps-vermelho)'} />
              <Indicador rotulo="TIR" chave="agro.mercado.cria.tir" valor={<span data-testid="cria-tir">{r.tir_ano == null ? 'sem retorno' : `${pctTxt(r.tir_ano * 100)} a.a.`}</span>} apoio="retorno do dinheiro ao ano" />
              <Indicador rotulo="Payback" chave="agro.mercado.cria.payback" valor={<span data-testid="cria-payback">{r.payback_mes == null ? 'não se paga' : `${r.payback_mes} meses`}</span>} apoio={r.payback_mes == null ? 'na vida útil' : `ano ${Math.ceil(r.payback_mes / 12)}`} />
              <Indicador rotulo="Bezerros esperados" chave="agro.mercado.cria.bezerros" valor={<span data-testid="cria-bezerros">{num(r.bezerros_esperados, 1)}</span>} apoio={`${num(r.partos_esperados, 1)} partos em ${r.horizonte_meses} meses`} />
              <Indicador rotulo="Custo por bezerro" chave="agro.mercado.cria.custo_bezerro" valor={dinheiro(r.custo_por_bezerro)} apoio={`${porKg(r.custo_por_kg_desmamado)} desmamado`} />
              <Indicador rotulo="Receita e custo totais" chave="agro.mercado.cria.totais" valor={dinheiro(r.receita_total)} apoio={`custo total ${dinheiro(r.custo_total)}`} />
            </div>

            <GraficoFluxo r={r} dinheiro={dinheiro} />

            {/* Como chegamos a este preço */}
            <div style={S.cartao} data-testid="cria-memoria">
              <div className="flex items-center justify-between flex-wrap" style={{ gap: 'var(--ps-space-3)' }}>
                <div className="flex items-center" style={{ gap: 'var(--ps-space-2)' }}>
                  <h2 style={S.titulo}>Como chegamos a este preço</h2>
                  <AjudaCampo chave="agro.mercado.cria.como_chegamos" />
                </div>
                <button type="button" style={S.botao} onClick={() => setMemoriaAberta((a) => !a)} aria-expanded={memoriaAberta}>{memoriaAberta ? 'Recolher' : 'Ver a conta'}</button>
              </div>
              {memoriaAberta ? (
                <ol className="flex flex-col" style={{ gap: 'var(--ps-space-4)', margin: 'var(--ps-space-4) 0 0', padding: 0, listStyle: 'none' }}>
                  <PassoConta n={1} titulo="Quanto os bezerros vão render" chave="agro.mercado.cria.calc_bezerros">
                    <span>{num(r.partos_esperados, 2)} partos esperados × (1 − {pctTxt(e.mort_bezerro_pct)}) = {num(r.bezerros_esperados, 2)} bezerros desmamados</span>
                    <span>receita {dinheiro(r.receita_bezerros)}; em valor de hoje a {pctTxt(e.tma_pct_ano)} a.a. = <strong>{dinheiro(r.vp_bezerros)}</strong></span>
                  </PassoConta>
                  <PassoConta n={2} titulo="Quanto vale a vaca no descarte" chave="agro.mercado.cria.calc_descarte">
                    <span>{num(e.peso_descarte, 0)} kg × {porKg(e.preco_descarte_kg)} × chance de estar viva no mês {r.horizonte_meses} = {dinheiro(r.receita_descarte)}</span>
                    <span>em valor de hoje = <strong>{dinheiro(r.vp_descarte)}</strong></span>
                  </PassoConta>
                  <PassoConta n={3} titulo="Quanto custa manter a matriz e as crias" chave="agro.mercado.cria.calc_custos">
                    <span>manutenção {dinheiro(r.custo_manutencao)} + bezerro ao pé {dinheiro(r.custo_bezerro_pe)} + reprodução e sanidade {dinheiro(r.custo_repro)}</span>
                    <span>em valor de hoje = <strong>{dinheiro(r.vp_custos)}</strong></span>
                  </PassoConta>
                  <PassoConta n={4} titulo="O que sobra para pagar o animal" chave="agro.mercado.cria.calc_sobra">
                    <span>{dinheiro(r.vp_bezerros)} + {dinheiro(r.vp_descarte)} − {dinheiro(r.vp_custos)} − frete {dinheiro(e.frete)} = <strong>{dinheiro(r.vp_pos_compra - e.frete)}</strong></span>
                  </PassoConta>
                  <PassoConta n={5} titulo="Em R$ por cabeça, por kg e por @" chave="agro.mercado.cria.calc_preco">
                    <span>÷ (1 + comissão {pctTxt(e.comissao_pct)}) = <strong>{dinheiro(r.preco_max_cabeca)}</strong> por cabeça → preço justo máximo</span>
                    <span>÷ {num(e.peso_kg, 0)} kg = {porKg(r.preco_max_kg)}; × {num(r.kg_por_arroba, 2)} kg por @ = {dinheiro(r.preco_max_arroba)}/@</span>
                  </PassoConta>
                </ol>
              ) : null}
            </div>

            {/* Quantos bezerros pagam esta matriz */}
            <div style={S.cartao} data-testid="cria-bezerros-pagam">
              <div className="flex items-center" style={{ gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-3)' }}>
                <h2 style={S.titulo}>Quantos bezerros pagam esta matriz</h2>
                <AjudaCampo chave="agro.mercado.cria.bezerros_pagam" />
              </div>
              {!bez ? <p style={S.suave}>Informe a receita por bezerro desmamado para ver a conta.</p> : (
                <>
                  <div className="grid grid-cols-2 lg:grid-cols-3" style={{ gap: 'var(--ps-space-3)' }}>
                    <Indicador rotulo="Receita por bezerro" chave="agro.mercado.cria.receita_bezerro" valor={dinheiro(bez.receita_bezerro)} apoio={receitaMedia ? `${receitaMedia.vendas} vendas no período` : 'informada'} />
                    <Indicador rotulo="Custo ao pé" chave="agro.mercado.cria.custo_pe" valor={<span data-testid="cria-custo-pe">{dinheiro(bez.custo_pe)}</span>} apoio={`${num(e.ua_bezerro, 2)} UA × ${dinheiro(e.custo_ua_dia)} × ${bez.dias_ate_desmama} dias`} />
                    <Indicador rotulo="Margem por bezerro" chave="agro.mercado.cria.margem_bezerro" valor={<span data-testid="cria-margem-bezerro">{dinheiro(bez.margem)}</span>} apoio="receita − custo ao pé" />
                    <Indicador rotulo="Custo anual da matriz" chave="agro.mercado.cria.custo_anual" valor={dinheiro(bez.custo_anual)} apoio={`${num(e.ua_matriz, 2)} UA × 365 dias + reprodução e sanidade`} />
                    <Indicador rotulo="Bezerros por ano" chave="agro.mercado.cria.bezerros_ano" valor={<span data-testid="cria-bezerros-ano">{num(bez.bezerros_ano_manutencao, 2)}</span>} apoio="para cobrir a manutenção" />
                    <Indicador rotulo="Novilha própria no 1º parto" chave="agro.mercado.cria.custo_novilha_propria" valor={dinheiro(bez.custo_novilha_propria)} apoio={`bezerra ${dinheiro(bez.receita_bezerra)} + ${num(bez.recria_meses, 0)} meses de recria`} />
                  </div>
                  <div className="grid grid-cols-1 lg:grid-cols-2" style={{ gap: 'var(--ps-space-4)', marginTop: 'var(--ps-space-4)' }}>
                    <CartaoMatriz titulo="Matriz comprada" c={bez.comprada} dinheiro={dinheiro} teste="cria-matriz-comprada" />
                    <CartaoMatriz titulo="Matriz criada em casa" c={bez.propria} dinheiro={dinheiro} teste="cria-matriz-propria" />
                  </div>
                  <p style={{ ...S.corpo, fontWeight: 600, marginTop: 'var(--ps-space-3)' }} data-testid="cria-comprar-criar">
                    {bez.mais_barata === 'propria' ? 'Criar em casa' : 'Comprar'} sai mais barato por bezerro desmamado: {dinheiro(Math.min(bez.comprada.custo_por_bezerro, bez.propria.custo_por_bezerro))} contra {dinheiro(Math.max(bez.comprada.custo_por_bezerro, bez.propria.custo_por_bezerro))}, diferença de {dinheiro(bez.diferenca_por_bezerro)} por bezerro.
                  </p>
                </>
              )}
            </div>

            {/* Tabela ano a ano */}
            <div style={S.cartao}>
              <div className="flex items-center" style={{ gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-3)' }}>
                <h2 style={S.titulo}>Fluxo de caixa ano a ano, por matriz</h2>
                <AjudaCampo chave="agro.mercado.cria.tabela" />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full" style={{ borderCollapse: 'collapse' }} data-testid="cria-tabela-anos">
                  <thead>
                    <tr>
                      {['Ano', 'Partos', 'Bezerros', 'Receita de bezerros', 'Descarte', 'Custos', 'Saldo', 'Acumulado'].map((h, i) => (
                        <th key={h} style={{ ...S.th, textAlign: i === 0 ? 'left' : 'right' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {r.anos.map((a) => (
                      <tr key={a.ano}>
                        <td style={S.td}>{a.ano === 0 ? 'Compra' : a.ano}</td>
                        <td style={{ ...S.td, textAlign: 'right' }}>{num(a.partos, 2)}</td>
                        <td style={{ ...S.td, textAlign: 'right' }}>{num(a.bezerros, 2)}</td>
                        <td style={{ ...S.td, textAlign: 'right' }}>{dinheiro(a.receita_bezerros)}</td>
                        <td style={{ ...S.td, textAlign: 'right' }}>{dinheiro(a.descarte)}</td>
                        <td style={{ ...S.td, textAlign: 'right' }}>{dinheiro(a.custos)}</td>
                        <td style={{ ...S.td, textAlign: 'right', color: a.saldo >= 0 ? 'var(--ps-verde)' : 'var(--ps-vermelho)' }}>{dinheiro(a.saldo)}</td>
                        <td style={{ ...S.td, textAlign: 'right', fontWeight: 600 }}>{dinheiro(a.acumulado)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Sensibilidade */}
            {sens ? (
              <div style={S.cartao}>
                <div className="flex items-center" style={{ gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-3)' }}>
                  <h2 style={S.titulo}>Sensibilidade do preço máximo</h2>
                  <AjudaCampo chave="agro.mercado.cria.sensibilidade" />
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full" style={{ borderCollapse: 'collapse' }} data-testid="cria-sensibilidade">
                    <thead>
                      <tr>
                        <th style={S.th}>Prenhez \ preço do bezerro</th>
                        {FATORES_PRECO_BEZERRO.map((fp) => <th key={fp} style={{ ...S.th, textAlign: 'right' }}>{fp === 1 ? 'atual' : `${fp < 1 ? '−' : '+'}${num(Math.abs(fp - 1) * 100, 0)}%`}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {sens.map((l) => (
                        <tr key={l[0].prenhez}>
                          <td style={S.td}>{l[0].prenhez}%</td>
                          {l.map((c) => (
                            <td key={c.fator_preco} style={{ ...S.td, textAlign: 'right', color: r.preco_cabeca > c.preco_max_cabeca ? 'var(--ps-vermelho)' : 'var(--ps-texto)', fontWeight: c.fator_preco === 1 ? 600 : 400 }}>
                              {dinheiro(c.preco_max_cabeca)}
                              <span style={{ ...S.suave, display: 'block' }}>{porKg(c.preco_max_kg)}</span>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p style={{ ...S.suave, marginTop: 'var(--ps-space-2)' }}>Em vermelho: cenários em que o preço pedido passa do máximo.</p>
              </div>
            ) : null}

            {/* Cria × Engorda */}
            <div style={S.cartao} data-testid="cria-x-engorda">
              <div className="flex items-center" style={{ gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-3)' }}>
                <h2 style={S.titulo}>Esta novilha para cria ou para engorda</h2>
                <AjudaCampo chave="agro.mercado.cria.comparar" />
              </div>
              {!engComp || 'erro' in engComp ? (
                <p style={S.suave}>Para comparar, preencha no modelo Engorda o GMD, o custo, o peso e o preço de venda. {engComp && 'erro' in engComp ? engComp.erro : ''}</p>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: 'var(--ps-space-3)' }}>
                    <Indicador rotulo="Para cria" chave="agro.mercado.cria.preco_maximo" valor={dinheiro(r.preco_max_cabeca)} apoio={`${porKg(r.preco_max_kg)} · rende a taxa mínima de ${pctTxt(e.tma_pct_ano)}`} />
                    <Indicador rotulo="Para engorda" chave="agro.mercado.preco_maximo" valor={dinheiro(engComp.r.preco_max_cabeca)} apoio={`${porKg(engComp.r.preco_max_kg)} · ${pctTxt(engorda.margem_desejada_pct)} de margem, venda com ${num(engorda.peso_venda, 0)} kg`} />
                  </div>
                  <p style={{ ...S.corpo, fontWeight: 600, marginTop: 'var(--ps-space-3)' }}>
                    {r.preco_max_cabeca >= engComp.r.preco_max_cabeca ? 'Para cria' : 'Para engorda'} ela paga mais: {dinheiro(Math.abs(r.preco_max_cabeca - engComp.r.preco_max_cabeca))} a mais por cabeça.
                  </p>
                </>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  )
}

function CartaoMatriz({ titulo, c, dinheiro, teste }: { titulo: string; c: CenarioMatriz; dinheiro: (v: number) => string; teste: string }) {
  const topo = Math.max(c.esperados, Number.isFinite(c.necessarios) ? c.necessarios : 0, 1) * 1.1
  const pos = (v: number) => `${Math.max(0, Math.min(100, (v / topo) * 100))}%`
  return (
    <div style={{ ...S.cartao, padding: 'var(--ps-space-4)' }} data-testid={teste}>
      <span style={S.rotulo}>{titulo}</span>
      <div className="flex flex-col" style={{ gap: 'var(--ps-space-1)', marginTop: 'var(--ps-space-2)', ...S.corpo }}>
        <span>Entrada {dinheiro(c.entrada)} + manutenção na vida {dinheiro(c.manut_vida)} − descarte {dinheiro(c.descarte)} = {dinheiro(c.investimento_liquido)}</span>
        <span>Necessários: <strong data-testid={`${teste}-necessarios`}>{num(c.necessarios, 2)}</strong> bezerros · com a taxa mínima: {c.necessarios_com_taxa == null ? 'não se paga' : num(c.necessarios_com_taxa, 2)}</span>
        <span>Esperados: <strong>{num(c.esperados, 2)}</strong> · folga {num(c.folga, 2)} · custo por bezerro {dinheiro(c.custo_por_bezerro)}</span>
      </div>
      {/* barra: necessários × esperados, marcando o parto em que se paga */}
      <div style={{ position: 'relative', height: 'var(--ps-space-4)', background: 'var(--ps-fundo)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', marginTop: 'var(--ps-space-3)' }} aria-label="Bezerros necessários comparados com os esperados">
        <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: pos(c.esperados), background: 'var(--ps-verde)', opacity: 0.35, borderRadius: 'var(--ps-raio-campo)' }} />
        <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: pos(c.necessarios), background: 'var(--ps-amarelo)', opacity: 0.6, borderRadius: 'var(--ps-raio-campo)' }} />
        {c.por_parto.map((p) => (
          <div key={p.parto} title={`${p.parto}º parto`} style={{ position: 'absolute', left: pos(p.acumulado), top: 0, bottom: 0, width: p.parto === c.parto_paga ? 3 : 1, background: p.parto === c.parto_paga ? 'var(--ps-texto)' : 'var(--ps-borda)' }} />
        ))}
      </div>
      <div className="flex justify-between flex-wrap" style={{ ...S.suave, marginTop: 'var(--ps-space-1)', gap: 'var(--ps-space-2)' }}>
        <span>necessários {num(c.necessarios, 1)}</span><span>esperados {num(c.esperados, 1)}</span>
      </div>
      <p style={{ ...S.corpo, fontWeight: 600, margin: 'var(--ps-space-2) 0 0' }} data-testid={`${teste}-frase`}>{fraseBezerros(c, num)}</p>
    </div>
  )
}

/** Fluxo acumulado (linha, mês a mês) com barras anuais de entradas e saídas; o mês do payback marcado. */
function GraficoFluxo({ r, dinheiro }: { r: ResultadoCria; dinheiro: (v: number) => string }) {
  const W = 720
  const H = 260
  const pad = { l: 64, r: 12, t: 12, b: 28 }
  const anos = r.anos
  const maxV = Math.max(1, ...anos.map((a) => a.entradas), ...r.meses.map((m) => m.acumulado))
  const minV = Math.min(0, ...anos.map((a) => -a.saidas), ...r.meses.map((m) => m.acumulado))
  const x = (mes: number) => pad.l + (mes / Math.max(1, r.horizonte_meses)) * (W - pad.l - pad.r)
  const y = (v: number) => pad.t + ((maxV - v) / (maxV - minV)) * (H - pad.t - pad.b)
  const larg = Math.max(4, ((W - pad.l - pad.r) / Math.max(1, r.horizonte_meses)) * 12 * 0.35)
  const linha = r.meses.map((m, i) => `${i ? 'L' : 'M'}${x(m.mes).toFixed(1)},${y(m.acumulado).toFixed(1)}`).join(' ')
  const centroAno = (ano: number) => (ano === 0 ? 0 : Math.min(r.horizonte_meses, 12 * ano - 6))
  const ticks = [maxV, 0, minV].filter((v, i, a) => a.indexOf(v) === i)
  return (
    <div style={S.cartao} data-testid="cria-grafico">
      <div className="flex items-center" style={{ gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-2)' }}>
        <h2 style={S.titulo}>Fluxo de caixa acumulado</h2>
        <AjudaCampo chave="agro.mercado.cria.grafico" />
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Fluxo de caixa acumulado por matriz, com entradas e saídas por ano" style={{ display: 'block' }}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="var(--ps-borda)" strokeDasharray={v === 0 ? undefined : '3 3'} />
            <text x={pad.l - 6} y={y(v) + 4} textAnchor="end" style={{ fontSize: 'var(--ps-fs-xs)', fill: 'var(--ps-texto-suave)' }}>{dinheiro(v).replace(/,\d{2}$/, '')}</text>
          </g>
        ))}
        {anos.map((a) => (
          <g key={a.ano}>
            {a.entradas > 0 ? <rect x={x(centroAno(a.ano)) - larg} y={y(a.entradas)} width={larg} height={Math.max(0, y(0) - y(a.entradas))} fill="var(--ps-verde)" opacity={0.45} /> : null}
            {a.saidas > 0 ? <rect x={x(centroAno(a.ano))} y={y(0)} width={larg} height={Math.max(0, y(-a.saidas) - y(0))} fill="var(--ps-vermelho)" opacity={0.4} /> : null}
            <text x={x(centroAno(a.ano))} y={H - 8} textAnchor="middle" style={{ fontSize: 'var(--ps-fs-xs)', fill: 'var(--ps-texto-suave)' }}>{a.ano === 0 ? 'compra' : `ano ${a.ano}`}</text>
          </g>
        ))}
        <path d={linha} fill="none" stroke="var(--ps-destaque)" strokeWidth={2} />
        {r.payback_mes != null ? (
          <g>
            <line x1={x(r.payback_mes)} x2={x(r.payback_mes)} y1={pad.t} y2={H - pad.b} stroke="var(--ps-texto)" strokeDasharray="4 3" />
            <text x={x(r.payback_mes) + 4} y={pad.t + 12} style={{ fontSize: 'var(--ps-fs-xs)', fill: 'var(--ps-texto)' }}>payback: mês {r.payback_mes}</text>
          </g>
        ) : null}
      </svg>
      <p style={{ ...S.suave, marginTop: 'var(--ps-space-1)' }}>Linha: saldo acumulado por matriz. Barras: entradas (verde) e saídas (vermelho) de cada ano.</p>
    </div>
  )
}
