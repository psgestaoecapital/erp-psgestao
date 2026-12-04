'use client'

// Indústria › Inteligência › Financeiro › aba "DRE gerencial" (CEO 02/12, spec CODE_MANUAL_dre_industria_granular · DRE-2).
// DRE GERENCIAL (não contábil) montado a partir do ATAK, linha a linha, meses nas colunas. Reutiliza o MOTOR do DRE
// (fn_psgc_dre_horizontal, o mesmo do DRE Consolidado) lendo psgc_dre source 'atak' — NÃO cria um segundo plano de contas.
// DRE-2 · grade: grade mês × linha + regime competência/caixa + total.
// DRE-2b · drill: clicar no valor de uma CONTA num mês abre o painel lateral "De onde vem este valor"
//   (fn_ind_dre_fato_drill), agrupável por fornecedor/produto/centro de custo/documento, com % e nº de lançamentos.
// DRE-2c · nota/item: agrupado por documento, clicar numa nota desce aos ITENS (fn_ind_dre_nota) — cabeçalho
//   (fornecedor, CNPJ/CPF, tipo/número/série, emissão, entrada, chave, centro de custo) + produto, qtd, unitário, valor.
// DRE-2d · colunas-dia: clicar no CABEÇALHO de um mês abre o painel "Dias de <mês>" com a matriz conta × dia
//   (fn_ind_dre_fato_dia) — uma coluna por dia com movimento, total por conta e total do dia; a soma reproduz o mês.
// A variação de estoque e os indicadores (ponto de equilíbrio) entram em DRE-3/4.
// Restrito à direção (a porta fn_psgc_dre_horizontal decide). Celular e notebook.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { Info } from 'lucide-react'
import { fmtMoedaDre, valorComSinalDre, ehNegativoDre, COR_VALOR_NEGATIVO } from '@/lib/formatoMoedaDre'

const C = { esp: '#3D2314', off: '#FAF7F2', gold: '#C8941A', bd: '#E7DED3', m: '#6B5D4F', ok: '#1a8f63', warn: '#b07a12', creme: '#F2EBDF', bg2: '#F0ECE3' }
const ROTA = '/dashboard/inteligencia/financeiro'
const REGIMES = [{ k: 'competencia', rot: 'Competência' }, { k: 'caixa', rot: 'Caixa' }] as const
// Enquadramento da grade (CEO 03/12): valor em R$ · R$ mil · R$ mi. Padrão R$ mil (números curtos cabem em 1920 px).
// O cabeçalho mostra a unidade; o balão e o detalhe da nota continuam com o valor COMPLETO (fmtMoedaDre).
const UNIDADES = [
  { k: 'real', rot: 'R$', cab: 'R$', div: 1, dec: 2 },
  { k: 'mil', rot: 'R$ mil', cab: 'R$ mil', div: 1000, dec: 0 },
  { k: 'mi', rot: 'R$ mi', cab: 'R$ mi', div: 1_000_000, dec: 1 },
] as const
type UnidadeK = (typeof UNIDADES)[number]['k']
function fmtGrade(n: number, uk: UnidadeK): string {
  if (uk === 'real') return fmtMoedaDre(n)
  const u = UNIDADES.find((x) => x.k === uk)!
  const r = n / u.div
  const neg = Math.round(r * 10 ** u.dec) < 0
  const txt = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: u.dec, maximumFractionDigits: u.dec }).format(Math.abs(r))
  return neg ? `-${txt}` : txt
}

type Coluna = { ym: string; label: string; ano?: number; mes?: number; projecao?: boolean }
type Linha = {
  ordem: number
  kind: 'grupo' | 'conta' | 'resultado' | 'fluxo'
  codigo: string
  nome: string
  grupo_ref?: string
  sinal: '+' | '-' | '±' | '='
  nivel: number
  colapsavel: boolean
  valores_mes?: Record<string, number>
}
type Resp = { ok?: boolean; erro?: string; regime: string; empresas: number; meses: Coluna[]; linhas: Linha[] }

// DRE-2b · drill "De onde vem este valor": clica numa conta de um mês e desce ao fornecedor/produto/centro/documento.
type DrillGrupo = { rotulo: string; valor: number; itens: number }
type DrillResp = { status?: string; conta?: string; agrupar?: string; grupos?: DrillGrupo[] }
type DrillCtx = { conta: string; nome: string; ano: number; mes: number; label: string; total: number }
const AGRUPAR = [
  { k: 'fornecedor', rot: 'Fornecedor' },
  { k: 'produto', rot: 'Produto' },
  { k: 'centro_custo', rot: 'Centro de custo' },
  { k: 'documento', rot: 'Documento' },
] as const
type AgruparK = (typeof AGRUPAR)[number]['k']

// DRE-2c · nota/item: agrupado por Documento, clicar numa nota desce aos itens (fn_ind_dre_nota).
type NotaItem = { produto_cod?: string | null; produto: string; quantidade?: number | null; unidade?: string | null; kg?: number | null; valor_unitario?: number | null; valor: number; centro_custo?: string | null }
type NotaCab = { origem?: string | null; doc_tipo?: string | null; doc_numero?: string | null; doc_serie?: string | null; chave?: string | null; emissao?: string | null; entrada?: string | null; parceiro?: string | null; parceiro_cod?: string | null; parceiro_doc?: string | null; cidade?: string | null; uf?: string | null; centro_custo?: string | null; total: number; itens: number }
type NotaResp = { status?: string; documento?: string; cabecalho?: NotaCab | null; itens?: NotaItem[] }

// DRE-2d · colunas-dia: clica no cabeçalho de um mês e abre a matriz conta × dia do mês (fn_ind_dre_fato_dia).
type CelulaDia = { psgc_codigo: string; dia: number; valor: number; valor_abs: number; itens: number }
type DiaResp = { status?: string; ano?: number; mes?: number; regime?: string; dias?: number[]; celulas?: CelulaDia[] }
type DiaCtx = { ano: number; mes: number; label: string }

const pill = (on: boolean): CSSProperties => ({ font: 'inherit', fontSize: 'var(--ps-fs-sm, 14px)', padding: '7px 12px', borderRadius: 999, cursor: 'pointer', border: `1px solid ${on ? C.esp : C.bd}`, background: on ? C.esp : '#fff', color: on ? '#fff' : C.esp })
const th: CSSProperties = { position: 'sticky', top: 0, background: C.creme, textAlign: 'right', fontWeight: 600, color: C.m, padding: '8px 10px', borderBottom: `1px solid ${C.bd}`, whiteSpace: 'nowrap', fontSize: 'var(--ps-fs-xs, 12px)' }
const td: CSSProperties = { textAlign: 'right', padding: '7px 10px', borderBottom: `1px solid ${C.bg2}`, whiteSpace: 'nowrap', fontSize: 'var(--ps-fs-sm, 14px)', fontVariantNumeric: 'tabular-nums' }

export default function DreGerencialIndustria({ companyIds, empresaNome }: { companyIds: string[]; empresaNome: string }) {
  const anoAtual = useMemo(() => new Date().getFullYear(), [])
  const [ano, setAno] = useState<number>(anoAtual)
  const [regime, setRegime] = useState<'competencia' | 'caixa'>('competencia')
  const [d, setD] = useState<Resp | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const seq = useRef(0)
  const carregar = useCallback(async () => {
    if (!companyIds.length) return
    const minha = ++seq.current
    setCarregando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_psgc_dre_horizontal', {
      p_company_ids: companyIds, p_mes_ini: `${ano}-01-01`, p_mes_fim: `${ano}-12-01`, p_regime: regime,
    })
    if (minha !== seq.current) return
    setCarregando(false)
    const r = data as Resp | null
    if (error) { setErro('Não foi possível carregar o DRE gerencial. Tente novamente.'); setD(null); return }
    if (!r || r.ok === false) { setErro(r?.erro ?? 'Sem acesso ao DRE gerencial.'); setD(null); return }
    setD(r)
  }, [companyIds, ano, regime])
  useEffect(() => { void carregar() }, [carregar])

  const [unidade, setUnidade] = useState<UnidadeK>('mil')
  const [mostrarTodas, setMostrarTodas] = useState(false)

  const colunas = useMemo(() => d?.meses ?? [], [d])
  const linhas = useMemo(() => d?.linhas ?? [], [d])
  const totalLinha = useCallback((l: Linha) => colunas.reduce((s, c) => s + (l.valores_mes?.[c.ym] ?? 0), 0), [colunas])
  const vazio = !!d && linhas.length === 0

  // Enquadramento: linhas de resultado que repetem EXATAMENTE a linha anterior (ex.: EBIT = EBITDA quando não há
  // depreciação/IR) ficam recolhidas até "mostrar todas as linhas". Comparação ao centavo em todos os meses + total.
  const r2 = (n: number) => Math.round(n * 100)
  const mesmaLinha = useCallback((a: Linha, b: Linha) =>
    r2(totalLinha(a)) === r2(totalLinha(b)) &&
    colunas.every((c) => r2(a.valores_mes?.[c.ym] ?? 0) === r2(b.valores_mes?.[c.ym] ?? 0)), [colunas, totalLinha])
  const redundantes = useMemo(() => {
    const set = new Set<number>()
    for (let i = 1; i < linhas.length; i++) {
      const cur = linhas[i], prev = linhas[i - 1]
      if (cur.kind === 'resultado' && prev.kind !== 'grupo' && mesmaLinha(cur, prev)) set.add(i)
    }
    return set
  }, [linhas, mesmaLinha])
  const temRedundante = redundantes.size > 0
  const linhasView = useMemo(
    () => linhas.map((l, i) => ({ l, i })).filter(({ i }) => mostrarTodas || !redundantes.has(i)),
    [linhas, mostrarTodas, redundantes])

  // DRE-2b · drill
  const [drill, setDrill] = useState<DrillCtx | null>(null)
  const [agrupar, setAgrupar] = useState<AgruparK>('fornecedor')
  const [drillGrupos, setDrillGrupos] = useState<DrillGrupo[] | null>(null)
  const [drillCarregando, setDrillCarregando] = useState(false)
  const [drillErro, setDrillErro] = useState<string | null>(null)
  const drillSeq = useRef(0)

  const carregarDrill = useCallback(async (ctx: DrillCtx, ag: AgruparK) => {
    if (!companyIds.length) return
    const minha = ++drillSeq.current
    setDrillCarregando(true); setDrillErro(null)
    const resultados = await Promise.all(companyIds.map((cid) =>
      supabase.rpc('fn_ind_dre_fato_drill', { p_company_id: cid, p_ano: ctx.ano, p_mes: ctx.mes, p_conta: ctx.conta, p_agrupar: ag }),
    ))
    if (minha !== drillSeq.current) return
    setDrillCarregando(false)
    if (resultados.some((r) => r.error)) { setDrillErro('Não foi possível detalhar esta conta. Tente novamente.'); setDrillGrupos(null); return }
    // Soma os grupos (mesmo rótulo) entre os CNPJs do grupo, maior valor primeiro.
    const acc = new Map<string, DrillGrupo>()
    for (const r of resultados) {
      for (const g of ((r.data as DrillResp | null)?.grupos ?? [])) {
        const at = acc.get(g.rotulo)
        if (at) { at.valor += g.valor; at.itens += g.itens } else acc.set(g.rotulo, { ...g })
      }
    }
    setDrillGrupos([...acc.values()].sort((a, b) => b.valor - a.valor))
  }, [companyIds])

  const abrirDrill = useCallback((l: Linha, c: Coluna, v: number) => {
    if (l.kind !== 'conta' || c.ano == null || c.mes == null) return
    const ctx: DrillCtx = { conta: l.codigo, nome: l.nome, ano: c.ano, mes: c.mes, label: c.label, total: Math.abs(v) }
    setAgrupar('fornecedor'); setDrill(ctx); setDrillGrupos(null)
    void carregarDrill(ctx, 'fornecedor')
  }, [carregarDrill])

  const trocarAgrupar = useCallback((ag: AgruparK) => {
    setAgrupar(ag); setDrillGrupos(null)
    if (drill) void carregarDrill(drill, ag)
  }, [drill, carregarDrill])

  const somaDrill = useMemo(() => (drillGrupos ?? []).reduce((s, g) => s + g.valor, 0), [drillGrupos])

  // DRE-2c · nota/item: ao agrupar por Documento, clicar na nota desce aos itens.
  const [nota, setNota] = useState<string | null>(null)
  const [notaCab, setNotaCab] = useState<NotaCab | null>(null)
  const [notaItens, setNotaItens] = useState<NotaItem[] | null>(null)
  const [notaCarregando, setNotaCarregando] = useState(false)
  const [notaErro, setNotaErro] = useState<string | null>(null)
  const notaSeq = useRef(0)

  const carregarNota = useCallback(async (ctx: DrillCtx, documento: string) => {
    if (!companyIds.length) return
    const minha = ++notaSeq.current
    setNotaCarregando(true); setNotaErro(null); setNotaCab(null); setNotaItens(null)
    const resultados = await Promise.all(companyIds.map((cid) =>
      supabase.rpc('fn_ind_dre_nota', { p_company_id: cid, p_ano: ctx.ano, p_mes: ctx.mes, p_conta: ctx.conta, p_documento: documento }),
    ))
    if (minha !== notaSeq.current) return
    setNotaCarregando(false)
    if (resultados.some((r) => r.error)) { setNotaErro('Não foi possível abrir esta nota. Tente novamente.'); return }
    // Um documento pertence a um CNPJ; se o mesmo número existir em mais de um, junta os itens e soma o total.
    let cab: NotaCab | null = null
    const itens: NotaItem[] = []
    for (const r of resultados) {
      const n = r.data as NotaResp | null
      if (n?.status === 'ok' && n.cabecalho) {
        if (!cab) cab = { ...n.cabecalho }
        else { cab.total += n.cabecalho.total; cab.itens += n.cabecalho.itens }
        for (const it of (n.itens ?? [])) itens.push(it)
      }
    }
    itens.sort((a, b) => b.valor - a.valor)
    setNotaCab(cab); setNotaItens(itens)
  }, [companyIds])

  const abrirNota = useCallback((documento: string) => {
    if (!drill) return
    setNota(documento)
    void carregarNota(drill, documento)
  }, [drill, carregarNota])

  const fecharNota = useCallback(() => { notaSeq.current++; setNota(null); setNotaCab(null); setNotaItens(null); setNotaErro(null) }, [])

  // Fechar o drill também fecha a nota aberta.
  const fecharDrill = useCallback(() => { setDrill(null); fecharNota() }, [fecharNota])

  const fmtQtd = useCallback((n?: number | null) => (n == null ? '' : n.toLocaleString('pt-BR', { maximumFractionDigits: 3 })), [])

  // DRE-2d · colunas-dia: abre os dias de um mês numa matriz conta × dia.
  const [diaCtx, setDiaCtx] = useState<DiaCtx | null>(null)
  const [diaDias, setDiaDias] = useState<number[]>([])
  const [diaCelulas, setDiaCelulas] = useState<CelulaDia[] | null>(null)
  const [diaCarregando, setDiaCarregando] = useState(false)
  const [diaErro, setDiaErro] = useState<string | null>(null)
  const diaSeq = useRef(0)

  const carregarDias = useCallback(async (ctx: DiaCtx) => {
    if (!companyIds.length) return
    const minha = ++diaSeq.current
    setDiaCarregando(true); setDiaErro(null); setDiaCelulas(null); setDiaDias([])
    const resultados = await Promise.all(companyIds.map((cid) =>
      supabase.rpc('fn_ind_dre_fato_dia', { p_company_id: cid, p_ano: ctx.ano, p_mes: ctx.mes, p_regime: regime }),
    ))
    if (minha !== diaSeq.current) return
    setDiaCarregando(false)
    if (resultados.some((r) => r.error)) { setDiaErro('Não foi possível abrir os dias deste mês. Tente novamente.'); return }
    // Junta os dias e soma as células (mesma conta/dia) entre os CNPJs do grupo.
    const diasSet = new Set<number>()
    const acc = new Map<string, CelulaDia>()
    for (const r of resultados) {
      const n = r.data as DiaResp | null
      for (const dd of (n?.dias ?? [])) diasSet.add(dd)
      for (const c of (n?.celulas ?? [])) {
        const k = `${c.psgc_codigo}|${c.dia}`
        const at = acc.get(k)
        if (at) { at.valor += c.valor; at.valor_abs += c.valor_abs; at.itens += c.itens } else acc.set(k, { ...c })
      }
    }
    setDiaDias([...diasSet].sort((a, b) => a - b))
    setDiaCelulas([...acc.values()])
  }, [companyIds, regime])

  const abrirDias = useCallback((c: Coluna) => {
    if (c.ano == null || c.mes == null || c.projecao) return
    const ctx: DiaCtx = { ano: c.ano, mes: c.mes, label: c.label }
    setDiaCtx(ctx); void carregarDias(ctx)
  }, [carregarDias])

  const fecharDias = useCallback(() => { diaSeq.current++; setDiaCtx(null); setDiaCelulas(null); setDiaErro(null); setDiaDias([]) }, [])

  // Nome/ordem de cada conta da grade, para rotular as linhas da matriz conta × dia pelo código (psgc).
  const contaInfo = useMemo(() => {
    const m = new Map<string, { nome: string; ordem: number }>()
    linhas.forEach((l) => { if (l.kind === 'conta') m.set(l.codigo, { nome: l.nome, ordem: l.ordem }) })
    return m
  }, [linhas])

  const diaCellMap = useMemo(() => {
    const m = new Map<string, CelulaDia>()
    for (const c of (diaCelulas ?? [])) m.set(`${c.psgc_codigo}|${c.dia}`, c)
    return m
  }, [diaCelulas])

  const diaContas = useMemo(() => {
    const tot = new Map<string, number>()
    for (const c of (diaCelulas ?? [])) tot.set(c.psgc_codigo, (tot.get(c.psgc_codigo) ?? 0) + c.valor)
    return [...tot.entries()]
      .map(([codigo, total]) => ({ codigo, total, nome: contaInfo.get(codigo)?.nome ?? codigo }))
      .sort((a, b) => (contaInfo.get(a.codigo)?.ordem ?? 1e9) - (contaInfo.get(b.codigo)?.ordem ?? 1e9) || a.codigo.localeCompare(b.codigo))
  }, [diaCelulas, contaInfo])

  const diaTotPorDia = useMemo(() => {
    const m = new Map<number, number>()
    for (const c of (diaCelulas ?? [])) m.set(c.dia, (m.get(c.dia) ?? 0) + c.valor)
    return m
  }, [diaCelulas])
  const diaTotGeral = useMemo(() => (diaCelulas ?? []).reduce((s, c) => s + c.valor, 0), [diaCelulas])

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div style={{ background: '#fff', border: `1px solid ${C.bd}`, borderRadius: 14, padding: 16, display: 'flex', flexWrap: 'wrap', gap: '10px 22px', alignItems: 'end' }}>
        <div style={{ display: 'grid', gap: 2 }}>
          <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, display: 'flex', alignItems: 'center', gap: 4 }}>Visão<AjudaCampo chave="ind.dre_ger.regime" rota={ROTA} /></span>
          <div role="group" aria-label="Visão" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {REGIMES.map((x) => <button key={x.k} type="button" onClick={() => setRegime(x.k)} aria-pressed={regime === x.k} style={pill(regime === x.k)}>{x.rot}</button>)}
          </div>
        </div>
        <div style={{ display: 'grid', gap: 2 }}>
          <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, display: 'flex', alignItems: 'center', gap: 4 }}>Ano<AjudaCampo chave="ind.dre_ger.periodo" rota={ROTA} /></span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button type="button" onClick={() => setAno((a) => Math.max(2024, a - 1))} aria-label="Ano anterior" style={pill(false)}>◂</button>
            <span style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 600, minWidth: 52, textAlign: 'center' }}>{ano}</span>
            <button type="button" onClick={() => setAno((a) => Math.min(anoAtual, a + 1))} aria-label="Próximo ano" style={pill(false)}>▸</button>
          </div>
        </div>
        <div style={{ display: 'grid', gap: 2 }}>
          <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, display: 'flex', alignItems: 'center', gap: 4 }}>Valores em<AjudaCampo chave="ind.dre_ger.unidade" rota={ROTA} /></span>
          <div role="group" aria-label="Unidade dos valores" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {UNIDADES.map((u) => <button key={u.k} type="button" onClick={() => setUnidade(u.k)} aria-pressed={unidade === u.k} style={pill(unidade === u.k)}>{u.rot}</button>)}
          </div>
        </div>
        <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <Info size={13} strokeWidth={1.5} /> Gerencial, não contábil — montado a partir do ATAK. O oficial é o DRE da Gestão Empresarial.
        </span>
        {carregando && <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m }}>atualizando…</span>}
      </div>

      {erro && <div role="alert" style={{ background: '#fff', border: `1px solid #C0392B`, color: '#C0392B', borderRadius: 14, padding: 16, fontSize: 'var(--ps-fs-sm, 14px)' }}>{erro}</div>}

      {vazio && regime === 'caixa' && (
        <div style={{ background: '#fff', border: `1px solid ${C.bd}`, borderLeft: `5px solid ${C.warn}`, borderRadius: 14, padding: 16, display: 'grid', gap: 8 }}>
          <div style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>A visão Caixa ainda não está montada para esta empresa — use Competência<AjudaCampo chave="ind.dre_ger.regime" rota={ROTA} /></div>
          <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>
            O DRE gerencial por regime de Caixa (o que foi pago e recebido) ainda não foi montado para {empresaNome}. A visão por
            Competência (receita e custos pela data da nota) está pronta e com os números do ano.
          </div>
          <button type="button" onClick={() => setRegime('competencia')} style={{ ...pill(false), justifySelf: 'start' }}>Ver em Competência</button>
        </div>
      )}

      {vazio && regime !== 'caixa' && (
        <div style={{ background: '#fff', border: `1px solid ${C.bd}`, borderLeft: `5px solid ${C.warn}`, borderRadius: 14, padding: 16, display: 'grid', gap: 6 }}>
          <div style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>Ainda sem DRE gerencial para {empresaNome} em {ano}<AjudaCampo chave="ind.dre_ger.grade" rota={ROTA} /></div>
          <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>
            O DRE gerencial é montado a partir das notas e títulos do ATAK (receita, custos, folha). Os números deste ano ainda não foram
            carregados para o painel. Assim que o período for carregado, a grade aparece aqui, mês a mês.
          </div>
        </div>
      )}

      {!vazio && linhas.length > 0 && (
        <div style={{ overflowX: 'auto', border: `1px solid ${C.bd}`, borderRadius: 14, background: '#fff' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 720 }}>
            <thead>
              <tr>
                <th style={{ ...th, textAlign: 'left', left: 0, position: 'sticky', zIndex: 3, width: 220, minWidth: 220, maxWidth: 220 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>Conta <span style={{ fontWeight: 400, color: C.m }}>· {UNIDADES.find((u) => u.k === unidade)?.cab}</span><AjudaCampo chave="ind.dre_ger.grade" rota={ROTA} /></span>
                </th>
                {colunas.map((c) => {
                  const abrivel = c.ano != null && c.mes != null && !c.projecao
                  return (
                    <th
                      key={c.ym}
                      onClick={abrivel ? () => abrirDias(c) : undefined}
                      onKeyDown={abrivel ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrirDias(c) } } : undefined}
                      role={abrivel ? 'button' : undefined}
                      tabIndex={abrivel ? 0 : undefined}
                      title={abrivel ? `Abrir os dias de ${c.label}` : undefined}
                      style={{ ...th, minWidth: 74, cursor: abrivel ? 'pointer' : 'default', textDecoration: abrivel ? 'underline dotted' : undefined, textDecorationColor: abrivel ? C.bd : undefined, textUnderlineOffset: 3, color: abrivel ? C.esp : C.m }}
                    >{c.label}</th>
                  )
                })}
                <th style={{ ...th, right: 0, position: 'sticky', borderLeft: `2px solid ${C.bd}`, zIndex: 3, minWidth: 84 }}>Total</th>
              </tr>
            </thead>
            <tbody>
              {linhasView.map(({ l }) => {
                const bold = l.kind === 'resultado' || l.kind === 'grupo'
                const subconta = l.kind === 'conta' && l.nivel > 0
                const fs = subconta ? 'var(--ps-fs-xs, 12px)' : 'var(--ps-fs-sm, 14px)'
                const tot = totalLinha(l)
                const totDisp = valorComSinalDre(tot, l.sinal)
                const fundo = l.kind === 'resultado' ? '#FBF7EF' : '#fff'
                return (
                  <tr key={`${l.kind}-${l.codigo}-${l.ordem}`} style={{ background: fundo }}>
                    <td title={l.nome} style={{ ...td, textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 220, width: 220, position: 'sticky', left: 0, background: fundo, paddingLeft: 12 + l.nivel * 16, fontWeight: bold ? 700 : 500, fontSize: fs, color: C.esp, zIndex: 1 }}>{l.nome}</td>
                    {colunas.map((c) => {
                      const v = l.valores_mes?.[c.ym]
                      const disp = v != null ? valorComSinalDre(v, l.sinal) : null
                      const drilavel = l.kind === 'conta' && v != null && v !== 0 && c.ano != null && c.mes != null
                      return (
                        <td
                          key={c.ym}
                          onClick={drilavel ? () => abrirDrill(l, c, v as number) : undefined}
                          onKeyDown={drilavel ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrirDrill(l, c, v as number) } } : undefined}
                          role={drilavel ? 'button' : undefined}
                          tabIndex={drilavel ? 0 : undefined}
                          title={drilavel ? `De onde vem: ${l.nome} · ${c.label} · ${fmtMoedaDre(disp as number)}` : undefined}
                          style={{ ...td, fontSize: fs, fontWeight: bold ? 700 : 400, color: disp != null && ehNegativoDre(disp) ? COR_VALOR_NEGATIVO : C.esp, cursor: drilavel ? 'pointer' : 'default', textDecoration: drilavel ? 'underline dotted' : undefined, textDecorationColor: drilavel ? C.bd : undefined, textUnderlineOffset: 3 }}
                        >
                          {disp != null ? fmtGrade(disp, unidade) : ''}
                        </td>
                      )
                    })}
                    <td style={{ ...td, position: 'sticky', right: 0, borderLeft: `2px solid ${C.bd}`, background: C.creme, fontWeight: 700, fontSize: fs, color: ehNegativoDre(totDisp) ? COR_VALOR_NEGATIVO : C.esp, zIndex: 1 }}>{fmtGrade(totDisp, unidade)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {!vazio && linhas.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', alignItems: 'center' }}>
          {temRedundante && (
            <button type="button" onClick={() => setMostrarTodas((v) => !v)} aria-pressed={mostrarTodas} style={{ ...pill(mostrarTodas), fontSize: 'var(--ps-fs-xs, 12px)', padding: '5px 11px' }}>
              {mostrarTodas ? 'Recolher linhas repetidas' : 'Mostrar todas as linhas'}
            </button>
          )}
          <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, margin: 0, fontStyle: 'italic' }}>
            Valores em {UNIDADES.find((u) => u.k === unidade)?.rot}; deduções, custos e despesas já com sinal; resultados negativos em vermelho. Clique no valor de uma conta para ver a origem, ou no cabeçalho de um mês para abrir os dias. {d?.empresas} CNPJ(s) · {regime === 'caixa' ? 'caixa' : 'competência'}.
          </p>
        </div>
      )}

      {drill && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`De onde vem este valor: ${drill.nome}`}
          onClick={fecharDrill}
          style={{ position: 'fixed', inset: 0, background: 'rgba(43,30,20,0.38)', display: 'flex', justifyContent: 'flex-end', zIndex: 60 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ width: 'min(480px, 100%)', height: '100%', background: C.off, borderLeft: `1px solid ${C.bd}`, boxShadow: '-10px 0 30px rgba(43,30,20,0.18)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
          >
            <div style={{ padding: '16px 18px', borderBottom: `1px solid ${C.bd}`, background: '#fff', display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, overflowWrap: 'anywhere' }}>DRE › {drill.nome} › {drill.label}{nota ? ` › ${nota}` : ''}</span>
                <button type="button" onClick={fecharDrill} aria-label="Fechar" style={{ ...pill(false), padding: '4px 10px', lineHeight: 1 }}>✕</button>
              </div>
              {!nota ? (
                <>
                  <div style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 700, color: C.esp, display: 'flex', alignItems: 'center', gap: 4 }}>
                    De onde vem este valor<AjudaCampo chave="ind.dre_ger.drill" rota={ROTA} />
                  </div>
                  <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>Total da conta no mês: <strong style={{ color: C.esp }}>{fmtMoedaDre(drill.total)}</strong></div>
                  <div style={{ display: 'grid', gap: 2 }}>
                    <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, display: 'flex', alignItems: 'center', gap: 4 }}>Agrupar por<AjudaCampo chave="ind.dre_ger.drill_agrupar" rota={ROTA} /></span>
                    <div role="group" aria-label="Agrupar por" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {AGRUPAR.map((a) => <button key={a.k} type="button" onClick={() => trocarAgrupar(a.k)} aria-pressed={agrupar === a.k} style={pill(agrupar === a.k)}>{a.rot}</button>)}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <button type="button" onClick={fecharNota} style={{ ...pill(false), alignSelf: 'start', padding: '5px 11px' }}>‹ Voltar aos documentos</button>
                  <div style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 700, color: C.esp, display: 'flex', alignItems: 'center', gap: 4 }}>
                    Esta nota<AjudaCampo chave="ind.dre_ger.nota" rota={ROTA} />
                  </div>
                </>
              )}
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '12px 18px' }}>
              {!nota && (<>
              {drillCarregando && <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>carregando…</p>}
              {!drillCarregando && drillErro && <div role="alert" style={{ color: '#C0392B', fontSize: 'var(--ps-fs-sm, 14px)' }}>{drillErro}</div>}
              {!drillCarregando && !drillErro && drillGrupos && drillGrupos.length === 0 && (
                <div style={{ display: 'grid', gap: 4, padding: '8px 0' }}>
                  <strong style={{ color: C.esp, fontSize: 'var(--ps-fs-sm, 14px)' }}>Nenhum lançamento classificado nesta conta neste mês.</strong>
                  <span style={{ color: C.m, fontSize: 'var(--ps-fs-sm, 14px)' }}>Quando o DRE gerencial do período for carregado, os lançamentos da conta aparecem aqui por {AGRUPAR.find((a) => a.k === agrupar)?.rot.toLowerCase()}.</span>
                </div>
              )}
              {!drillCarregando && !drillErro && drillGrupos && drillGrupos.length > 0 && (
                <div style={{ display: 'grid', gap: 2 }}>
                  {agrupar === 'documento' && <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, margin: '0 0 2px' }}>Clique numa nota para ver os itens.</p>}
                  {drillGrupos.map((g, i) => {
                    const pct = somaDrill > 0 ? (g.valor / somaDrill) * 100 : 0
                    const abrivel = agrupar === 'documento' && !!g.rotulo.trim()
                    return (
                      <div
                        key={`${g.rotulo}-${i}`}
                        onClick={abrivel ? () => abrirNota(g.rotulo) : undefined}
                        onKeyDown={abrivel ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrirNota(g.rotulo) } } : undefined}
                        role={abrivel ? 'button' : undefined}
                        tabIndex={abrivel ? 0 : undefined}
                        title={abrivel ? `Abrir a nota ${g.rotulo}` : undefined}
                        style={{ display: 'grid', gap: 4, padding: '10px 6px', borderBottom: `1px solid ${C.bg2}`, cursor: abrivel ? 'pointer' : 'default', borderRadius: abrivel ? 8 : 0 }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'baseline' }}>
                          <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.esp, overflowWrap: 'anywhere', textDecoration: abrivel ? 'underline dotted' : undefined, textDecorationColor: abrivel ? C.bd : undefined, textUnderlineOffset: 3 }}>{g.rotulo}{abrivel && <span style={{ color: C.m }}> ›</span>}</span>
                          <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: C.esp, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{fmtMoedaDre(g.valor)}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div style={{ flex: 1, height: 6, background: C.bg2, borderRadius: 999, overflow: 'hidden' }}>
                            <div style={{ width: `${Math.max(2, pct)}%`, height: '100%', background: C.gold }} />
                          </div>
                          <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m, whiteSpace: 'nowrap' }}>{pct.toFixed(1)}% · {g.itens} {g.itens === 1 ? 'lançamento' : 'lançamentos'}</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
              </>)}

              {nota && (<>
                {notaCarregando && <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>carregando…</p>}
                {!notaCarregando && notaErro && <div role="alert" style={{ color: '#C0392B', fontSize: 'var(--ps-fs-sm, 14px)' }}>{notaErro}</div>}
                {!notaCarregando && !notaErro && notaCab == null && (
                  <div style={{ display: 'grid', gap: 4, padding: '8px 0' }}>
                    <strong style={{ color: C.esp, fontSize: 'var(--ps-fs-sm, 14px)' }}>Não encontramos os itens desta nota.</strong>
                    <span style={{ color: C.m, fontSize: 'var(--ps-fs-sm, 14px)' }}>Os itens aparecem quando o DRE gerencial do período está carregado.</span>
                  </div>
                )}
                {!notaCarregando && !notaErro && notaCab && (
                  <div style={{ display: 'grid', gap: 12 }}>
                    <div style={{ background: '#fff', border: `1px solid ${C.bd}`, borderRadius: 12, padding: '12px 14px', display: 'grid', gap: 6 }}>
                      <div style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 700, color: C.esp, overflowWrap: 'anywhere' }}>{notaCab.parceiro || '(fornecedor não informado)'}</div>
                      <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '3px 12px', fontSize: 'var(--ps-fs-sm, 14px)' }}>
                        {notaCab.parceiro_doc && (<><dt style={{ color: C.m }}>CNPJ/CPF</dt><dd style={{ margin: 0, color: C.esp }}>{notaCab.parceiro_doc}</dd></>)}
                        <dt style={{ color: C.m }}>Documento</dt><dd style={{ margin: 0, color: C.esp }}>{[notaCab.doc_tipo, notaCab.doc_numero].filter(Boolean).join(' ') || '—'}{notaCab.doc_serie ? ` · série ${notaCab.doc_serie}` : ''}</dd>
                        {notaCab.emissao && (<><dt style={{ color: C.m }}>Emissão</dt><dd style={{ margin: 0, color: C.esp }}>{new Date(`${notaCab.emissao}T00:00:00`).toLocaleDateString('pt-BR')}</dd></>)}
                        {notaCab.entrada && (<><dt style={{ color: C.m }}>Entrada</dt><dd style={{ margin: 0, color: C.esp }}>{new Date(`${notaCab.entrada}T00:00:00`).toLocaleDateString('pt-BR')}</dd></>)}
                        {notaCab.centro_custo && (<><dt style={{ color: C.m }}>Centro de custo</dt><dd style={{ margin: 0, color: C.esp }}>{notaCab.centro_custo}</dd></>)}
                        {(notaCab.cidade || notaCab.uf) && (<><dt style={{ color: C.m }}>Local</dt><dd style={{ margin: 0, color: C.esp }}>{[notaCab.cidade, notaCab.uf].filter(Boolean).join(' / ')}</dd></>)}
                        {notaCab.chave && (<><dt style={{ color: C.m }}>Chave</dt><dd style={{ margin: 0, color: C.esp, overflowWrap: 'anywhere' }}>{notaCab.chave}</dd></>)}
                      </dl>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, borderTop: `1px solid ${C.bg2}`, paddingTop: 6, fontSize: 'var(--ps-fs-sm, 14px)' }}>
                        <span style={{ color: C.m }}>{notaCab.itens} {notaCab.itens === 1 ? 'item' : 'itens'}</span>
                        <strong style={{ color: C.esp, fontVariantNumeric: 'tabular-nums' }}>{fmtMoedaDre(notaCab.total)}</strong>
                      </div>
                    </div>
                    <div style={{ display: 'grid', gap: 2 }}>
                      {(notaItens ?? []).map((it, i) => (
                        <div key={`${it.produto_cod}-${i}`} style={{ display: 'grid', gap: 2, padding: '8px 0', borderBottom: `1px solid ${C.bg2}` }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'baseline' }}>
                            <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.esp, overflowWrap: 'anywhere' }}>{it.produto_cod ? `${it.produto_cod} · ` : ''}{it.produto}</span>
                            <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: C.esp, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{fmtMoedaDre(it.valor)}</span>
                          </div>
                          <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m }}>
                            {[it.quantidade != null ? `${fmtQtd(it.quantidade)}${it.unidade ? ' ' + it.unidade : ''}` : null,
                              it.valor_unitario != null ? `× ${fmtMoedaDre(it.valor_unitario)}` : null,
                              it.kg ? `${fmtQtd(it.kg)} kg` : null,
                              it.centro_custo].filter(Boolean).join(' · ')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>)}
            </div>
          </div>
        </div>
      )}

      {diaCtx && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Dias de ${diaCtx.label}`}
          onClick={fecharDias}
          style={{ position: 'fixed', inset: 0, background: 'rgba(43,30,20,0.38)', display: 'flex', justifyContent: 'flex-end', zIndex: 60 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ width: 'min(920px, 100%)', height: '100%', background: C.off, borderLeft: `1px solid ${C.bd}`, boxShadow: '-10px 0 30px rgba(43,30,20,0.18)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
          >
            <div style={{ padding: '16px 18px', borderBottom: `1px solid ${C.bd}`, background: '#fff', display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: C.m }}>DRE › Dias de {diaCtx.label}</span>
                <button type="button" onClick={fecharDias} aria-label="Fechar" style={{ ...pill(false), padding: '4px 10px', lineHeight: 1 }}>✕</button>
              </div>
              <div style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 700, color: C.esp, display: 'flex', alignItems: 'center', gap: 4 }}>
                Dias de {diaCtx.label}<AjudaCampo chave="ind.dre_ger.colunas_dia" rota={ROTA} />
              </div>
              <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>
                Cada coluna é um dia com movimento classificado; o total do mês é a soma dos dias.
                {diaCelulas && diaCelulas.length > 0 && <> Resultado do mês: <strong style={{ color: ehNegativoDre(diaTotGeral) ? COR_VALOR_NEGATIVO : C.esp }}>{fmtMoedaDre(diaTotGeral)}</strong>.</>}
              </div>
            </div>

            <div style={{ flex: 1, overflow: 'auto', padding: '12px 18px' }}>
              {diaCarregando && <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: C.m }}>carregando…</p>}
              {!diaCarregando && diaErro && <div role="alert" style={{ color: COR_VALOR_NEGATIVO, fontSize: 'var(--ps-fs-sm, 14px)' }}>{diaErro}</div>}
              {!diaCarregando && !diaErro && diaCelulas && diaCelulas.length === 0 && (
                <div style={{ display: 'grid', gap: 4, padding: '8px 0' }}>
                  <strong style={{ color: C.esp, fontSize: 'var(--ps-fs-sm, 14px)' }}>Nenhum lançamento classificado neste mês.</strong>
                  <span style={{ color: C.m, fontSize: 'var(--ps-fs-sm, 14px)' }}>Os dias aparecem quando o DRE gerencial do período está carregado a partir do ATAK.</span>
                </div>
              )}
              {!diaCarregando && !diaErro && diaCelulas && diaCelulas.length > 0 && (
                <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: Math.max(420, 200 + diaDias.length * 78 + 96) }}>
                  <thead>
                    <tr>
                      <th style={{ ...th, textAlign: 'left', left: 0, position: 'sticky', zIndex: 3, width: 180, minWidth: 180, maxWidth: 180, background: C.creme }}>Conta</th>
                      {diaDias.map((dd) => <th key={dd} style={{ ...th, minWidth: 72 }}>dia {dd}</th>)}
                      <th style={{ ...th, right: 0, position: 'sticky', borderLeft: `2px solid ${C.bd}`, zIndex: 3, minWidth: 92 }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diaContas.map((ct) => (
                      <tr key={ct.codigo}>
                        <td title={ct.nome} style={{ ...td, textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 180, width: 180, position: 'sticky', left: 0, background: '#fff', fontWeight: 500, color: C.esp, fontSize: 'var(--ps-fs-sm, 14px)', zIndex: 1 }}>{ct.nome}</td>
                        {diaDias.map((dd) => {
                          const cel = diaCellMap.get(`${ct.codigo}|${dd}`)
                          return (
                            <td key={dd} title={cel ? `${ct.nome} · dia ${dd} · ${cel.itens} ${cel.itens === 1 ? 'lançamento' : 'lançamentos'}` : undefined} style={{ ...td, fontSize: 'var(--ps-fs-sm, 14px)', color: cel && ehNegativoDre(cel.valor) ? COR_VALOR_NEGATIVO : C.esp }}>
                              {cel ? fmtMoedaDre(cel.valor) : ''}
                            </td>
                          )
                        })}
                        <td style={{ ...td, position: 'sticky', right: 0, borderLeft: `2px solid ${C.bd}`, background: C.creme, fontWeight: 700, fontSize: 'var(--ps-fs-sm, 14px)', color: ehNegativoDre(ct.total) ? COR_VALOR_NEGATIVO : C.esp, zIndex: 1 }}>{fmtMoedaDre(ct.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td style={{ ...td, textAlign: 'left', position: 'sticky', left: 0, background: C.creme, fontWeight: 700, color: C.esp, fontSize: 'var(--ps-fs-sm, 14px)', zIndex: 1 }}>Total do dia</td>
                      {diaDias.map((dd) => {
                        const v = diaTotPorDia.get(dd) ?? 0
                        return <td key={dd} style={{ ...td, fontWeight: 700, background: C.creme, fontSize: 'var(--ps-fs-sm, 14px)', color: ehNegativoDre(v) ? COR_VALOR_NEGATIVO : C.esp }}>{fmtMoedaDre(v)}</td>
                      })}
                      <td style={{ ...td, position: 'sticky', right: 0, borderLeft: `2px solid ${C.bd}`, background: C.creme, fontWeight: 700, fontSize: 'var(--ps-fs-sm, 14px)', color: ehNegativoDre(diaTotGeral) ? COR_VALOR_NEGATIVO : C.esp, zIndex: 1 }}>{fmtMoedaDre(diaTotGeral)}</td>
                    </tr>
                  </tfoot>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
