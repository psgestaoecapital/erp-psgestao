'use client'
// Agro · Compra e venda › Simulador de compra (CEO 07/12, P0). Era um placeholder.
// Base da empresa por fn_agro_simulador_base (custo/cab/dia do financeiro da GE, rebanho médio, preço de venda de
// referência por categoria, GMD medido e alertas). Cálculo puro em src/lib/agro/simuladorCompra.ts (o mesmo do gate
// check-agro-simulador-compra e do Excel). Simulações salvas por fn_agro_simulacao_salvar/_listar/_excluir (guarda de
// empresa, lista paginada). RD-95: "?" em todo campo, indicador e ação (chaves agro.mercado.*). RD-106: PaginaPremium,
// tokens --ps-*, sem emoji, 5 tamanhos de fonte (xl, lg, md, sm, xs). Code: code-desenvolvedor-3.
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { useEmpresaSelecionada } from '@/lib/empresa/useEmpresaSelecionada'
import { parseNumBR } from '@/lib/num'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import {
  calcular, sensibilidade, validar, fraseVeredito, FATORES_PRECO_VENDA,
  type EntradasSimulacao, type ModoCusto, type UnidadePreco,
} from '@/lib/agro/simuladorCompra'
import { exportarSimulacaoExcel } from '@/lib/agro/simuladorCompraExcel'

// ───────────────────────── tipos da base (fn_agro_simulador_base) ─────────────────────────
type CategoriaFin = { codigo: string; descricao: string; classe: string; total: number; lancamentos: number }
type MesRebanho = { mes: string; fim: string; cabecas: number; estimadas?: number }
type Venda = { categoria: string; vendas: number; cabecas: number; preco_kg: number | null; kg_medio: number | null; valor_total: number; kg_total: number }
type GmdLinha = { categoria: string; animais: number; gmd: number | null; lote?: string; lote_id?: string | null }
type Alerta = { codigo: string; mensagem: string; detalhe?: string; nivel?: string }
type Base = {
  ok: boolean
  moeda: string
  periodo: { inicio: string; fim: string; meses: number; dias: number }
  custo: {
    direto: number; administrativo: number; compra_animais: number; multas: number; investimento: number; distribuicao: number
    alimentacao: number; rebanho_medio: number; rebanho_mensal: MesRebanho[]
    carga_inicial: { data: string; animais: number; estimou_meses_anteriores: boolean } | null
    custo_cab_dia_direto: number | null; custo_cab_dia_total: number | null; categorias: CategoriaFin[]
  }
  vendas: Venda[]
  gmd: { geral: { animais: number; gmd: number } | null; por_categoria: GmdLinha[]; por_lote_categoria: GmdLinha[]; motivo: string | null }
  alertas: Alerta[]
}
type Salva = {
  id: string; categoria: string | null; fornecedor: string | null; observacao: string | null
  entradas: EntradasSimulacao; resultado: { preco_max_kg?: number; preco_max_cabeca?: number; veredito?: string }
  criado_em: string; criado_por_nome: string | null
}

const CATEGORIAS_PADRAO = ['bezerro', 'bezerra', 'garrote', 'novilha', 'boi_magro', 'boi_gordo', 'vaca', 'matriz', 'touro']
const NOME_CAT: Record<string, string> = {
  bezerro: 'Bezerro', bezerra: 'Bezerra', garrote: 'Garrote', novilha: 'Novilha', boi_magro: 'Boi magro',
  boi_gordo: 'Boi gordo', vaca: 'Vaca', matriz: 'Matriz', touro: 'Touro', sem_categoria: 'Sem categoria',
}
const nomeCat = (c: string) => NOME_CAT[c] ?? c.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase())
const CLASSE_ROTULO: Record<string, string> = {
  direto: 'Custo direto', administrativo: 'Administrativo', compra_animais: 'Compra de animais (separado)',
  multas: 'Multas (fora)', investimento: 'Investimento (fora)', distribuicao: 'Distribuição (fora)', fora: 'Fora da conta',
}
const PAGINA = 10

// ───────────────────────── formatação pt-BR ─────────────────────────
const num = (v: number, casas = 2) => (Number.isFinite(v) ? v : 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })
const txt = (v: number | null | undefined, casas = 2) => (v == null || !Number.isFinite(v) ? '' : num(v, casas))
const dataBR = (iso: string | null | undefined) => { const [y, m, d] = (iso || '').slice(0, 10).split('-'); return y && m && d ? `${d}/${m}/${y}` : '' }
const mesBR = (ym: string) => { const [y, m] = ym.split('-'); return `${m}/${y}` }

// ───────────────────────── estilos (só tokens) ─────────────────────────
const S = {
  cartao: { background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-5)' } as CSSProperties,
  titulo: { fontSize: 'var(--ps-fs-md)', fontWeight: 600, color: 'var(--ps-texto)', margin: 0 } as CSSProperties,
  rotulo: { fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: 'var(--ps-texto-suave)', textTransform: 'uppercase', letterSpacing: '0.04em' } as CSSProperties,
  corpo: { fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)' } as CSSProperties,
  suave: { fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' } as CSSProperties,
  campo: {
    height: 'var(--ps-campo-altura)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)',
    padding: '0 var(--ps-space-3)', fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)', background: 'var(--ps-fundo)', width: '100%',
  } as CSSProperties,
  botao: {
    height: 'var(--ps-campo-altura)', borderRadius: 'var(--ps-raio-botao)', padding: '0 var(--ps-space-4)', fontSize: 'var(--ps-fs-sm)',
    fontWeight: 600, border: '1px solid var(--ps-borda)', background: 'var(--ps-superficie)', color: 'var(--ps-texto)', cursor: 'pointer',
  } as CSSProperties,
  botaoPrincipal: {
    height: 'var(--ps-campo-altura)', borderRadius: 'var(--ps-raio-botao)', padding: '0 var(--ps-space-5)', fontSize: 'var(--ps-fs-sm)',
    fontWeight: 600, border: '1px solid var(--ps-destaque)', background: 'var(--ps-destaque)', color: 'var(--ps-destaque-contraste, var(--ps-fundo))', cursor: 'pointer',
  } as CSSProperties,
  th: { fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: 'var(--ps-texto-suave)', textAlign: 'left', padding: 'var(--ps-space-2) var(--ps-space-3)', borderBottom: '1px solid var(--ps-borda)' } as CSSProperties,
  td: { fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)', padding: 'var(--ps-space-2) var(--ps-space-3)', borderBottom: '1px solid var(--ps-borda)' } as CSSProperties,
}

function Selo({ children, tom = 'neutro' }: { children: ReactNode; tom?: 'neutro' | 'aviso' | 'ok' }) {
  const cor = tom === 'aviso' ? 'var(--ps-amarelo)' : tom === 'ok' ? 'var(--ps-verde)' : 'var(--ps-texto-suave)'
  return (
    <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: cor, border: `1px solid ${cor}`, borderRadius: 'var(--ps-raio-pilula, 999px)', padding: '0 var(--ps-space-2)', whiteSpace: 'nowrap' }}>
      {children}
    </span>
  )
}

function Campo({ rotulo, chave, children, selo, erro }: { rotulo: string; chave: string; children: ReactNode; selo?: ReactNode; erro?: string }) {
  return (
    <label className="flex flex-col" style={{ gap: 'var(--ps-space-1)' }}>
      <span className="flex items-center flex-wrap" style={{ gap: 'var(--ps-space-2)' }}>
        <span style={S.rotulo}>{rotulo}</span>
        <AjudaCampo chave={chave} />
        {selo}
      </span>
      {children}
      {erro ? <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-vermelho)' }}>{erro}</span> : null}
    </label>
  )
}

function Indicador({ rotulo, chave, valor, apoio, tom }: { rotulo: string; chave: string; valor: ReactNode; apoio?: ReactNode; tom?: string }) {
  return (
    <div style={{ ...S.cartao, padding: 'var(--ps-space-4)' }}>
      <div className="flex items-center" style={{ gap: 'var(--ps-space-2)' }}>
        <span style={S.rotulo}>{rotulo}</span>
        <AjudaCampo chave={chave} />
      </div>
      <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 600, color: tom ?? 'var(--ps-texto)', marginTop: 'var(--ps-space-1)' }}>{valor}</div>
      {apoio ? <div style={S.suave}>{apoio}</div> : null}
    </div>
  )
}

type Form = {
  categoria: string; pesoCompra: string; precoPedido: string; unidade: UnidadePreco; frete: string; comissao: string
  gmd: string; gmdEditado: boolean; custoModo: ModoCusto; custoDia: string; mortalidade: string
  pesoVenda: string; precoVenda: string; precoVendaEditado: boolean; margem: string; fornecedor: string; observacao: string
}
const FORM_INICIAL: Form = {
  categoria: 'bezerro', pesoCompra: '200', precoPedido: '', unidade: 'kg', frete: '0', comissao: '0',
  gmd: '', gmdEditado: false, custoModo: 'direto', custoDia: '', mortalidade: '2',
  pesoVenda: '450', precoVenda: '', precoVendaEditado: false, margem: '10', fornecedor: '', observacao: '',
}

export default function SimuladorCompraPage() {
  const { companyId } = useEmpresaSelecionada()
  const empresa = companyId && !companyId.startsWith('group_') && companyId !== 'consolidado' ? companyId : null

  const [meses, setMeses] = useState(12)
  const [base, setBase] = useState<Base | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erroBase, setErroBase] = useState<string | null>(null)
  const [f, setF] = useState<Form>(FORM_INICIAL)
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [salvas, setSalvas] = useState<Salva[]>([])
  const [totalSalvas, setTotalSalvas] = useState(0)
  const [confirmarExcluir, setConfirmarExcluir] = useState<string | null>(null)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }))

  const moeda = base?.moeda || 'BRL'
  const dinheiro = useCallback((v: number) => (Number.isFinite(v) ? v : 0).toLocaleString('pt-BR', { style: 'currency', currency: moeda }), [moeda])
  const porKg = useCallback((v: number) => `${dinheiro(v)}/kg`, [dinheiro])

  // ── base da empresa ──
  useEffect(() => {
    if (!empresa) { setBase(null); return }
    let vivo = true
    setCarregando(true); setErroBase(null)
    void (async () => {
      const { data, error } = await supabase.rpc('fn_agro_simulador_base', { p_company_id: empresa, p_meses: meses })
      if (!vivo) return
      if (error) { setErroBase(erroAmigavel(error, 'Não foi possível carregar a base do simulador.')); setBase(null) }
      else setBase(data as Base)
      setCarregando(false)
    })()
    return () => { vivo = false }
  }, [empresa, meses])

  const carregarSalvas = useCallback(async (offset = 0) => {
    if (!empresa) { setSalvas([]); setTotalSalvas(0); return }
    const { data, error } = await supabase.rpc('fn_agro_simulacao_listar', { p_company_id: empresa, p_limite: PAGINA, p_offset: offset })
    if (error) { setMsg({ tipo: 'erro', texto: erroAmigavel(error, 'Não foi possível carregar as simulações salvas.') }); return }
    const d = data as { total: number; itens: Salva[] }
    setTotalSalvas(d.total ?? 0)
    setSalvas((prev) => (offset === 0 ? d.itens ?? [] : [...prev, ...(d.itens ?? [])]))
  }, [empresa])
  useEffect(() => { void carregarSalvas(0) }, [carregarSalvas])

  // ── referências da base para a categoria escolhida ──
  const refVenda = useMemo(() => base?.vendas.find((v) => v.categoria === f.categoria && v.preco_kg != null) ?? null, [base, f.categoria])
  const refGmd = useMemo(() => {
    if (!base?.gmd) return null
    const c = base.gmd.por_categoria.find((g) => g.categoria === f.categoria && g.gmd != null)
    if (c) return { gmd: Number(c.gmd), animais: c.animais, escopo: nomeCat(f.categoria) }
    if (base.gmd.geral) return { gmd: Number(base.gmd.geral.gmd), animais: base.gmd.geral.animais, escopo: 'rebanho todo' }
    return null
  }, [base, f.categoria])
  const custoBase = (m: ModoCusto) => (m === 'direto' ? base?.custo.custo_cab_dia_direto : m === 'total' ? base?.custo.custo_cab_dia_total : null) ?? null

  // padrões vindos da base (sem atropelar o que o usuário digitou)
  useEffect(() => {
    setF((p) => ({
      ...p,
      precoVenda: p.precoVendaEditado ? p.precoVenda : txt(refVenda?.preco_kg),
      gmd: p.gmdEditado ? p.gmd : refGmd ? txt(refGmd.gmd, 3) : p.gmd,
      custoDia: p.custoModo === 'manual' ? p.custoDia : txt(custoBase(p.custoModo)),
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refVenda, refGmd, base])

  const categorias = useMemo(() => {
    const s = new Set(CATEGORIAS_PADRAO)
    for (const v of base?.vendas ?? []) if (v.categoria !== 'sem_categoria') s.add(v.categoria)
    for (const g of base?.gmd.por_categoria ?? []) if (g.categoria) s.add(g.categoria)
    return [...s]
  }, [base])

  // ── entradas numéricas e resultado ──
  const entradas: EntradasSimulacao = useMemo(() => ({
    categoria: f.categoria,
    peso_compra: parseNumBR(f.pesoCompra) ?? NaN,
    preco_pedido: parseNumBR(f.precoPedido) ?? NaN,
    preco_unidade: f.unidade,
    frete: parseNumBR(f.frete) ?? 0,
    comissao_pct: parseNumBR(f.comissao) ?? 0,
    gmd: parseNumBR(f.gmd) ?? NaN,
    gmd_origem: refGmd && !f.gmdEditado ? 'medido' : 'estimado',
    custo_dia: parseNumBR(f.custoDia) ?? NaN,
    custo_modo: f.custoModo,
    mortalidade_pct: parseNumBR(f.mortalidade) ?? 0,
    peso_venda: parseNumBR(f.pesoVenda) ?? NaN,
    preco_venda: parseNumBR(f.precoVenda) ?? NaN,
    preco_venda_origem: refVenda && !f.precoVendaEditado ? 'referencia' : 'manual',
    margem_desejada_pct: parseNumBR(f.margem) ?? 0,
  }), [f, refGmd, refVenda])
  const erros = useMemo(() => validar(entradas), [entradas])
  const erroDe = (c: keyof EntradasSimulacao) => erros.find((e) => e.campo === c)?.mensagem
  const pronto = erros.length === 0
  const r = useMemo(() => (pronto ? calcular(entradas) : null), [pronto, entradas])
  const sens = useMemo(() => (pronto ? sensibilidade(entradas) : null), [pronto, entradas])

  // ── ações ──
  async function salvar() {
    if (!empresa || !r) return
    setSalvando(true); setMsg(null)
    const { error } = await supabase.rpc('fn_agro_simulacao_salvar', {
      p_company_id: empresa, p_entradas: entradas, p_resultado: r, p_fornecedor: f.fornecedor || null, p_observacao: f.observacao || null,
    })
    setSalvando(false)
    if (error) { setMsg({ tipo: 'erro', texto: erroAmigavel(error, 'Não foi possível salvar a simulação.') }); return }
    setMsg({ tipo: 'ok', texto: 'Simulação salva.' })
    void carregarSalvas(0)
  }
  function reabrir(s: Salva) {
    const e = s.entradas
    setF({
      categoria: e.categoria, pesoCompra: txt(e.peso_compra, 1), precoPedido: txt(e.preco_pedido), unidade: e.preco_unidade,
      frete: txt(e.frete), comissao: txt(e.comissao_pct), gmd: txt(e.gmd, 3), gmdEditado: true,
      custoModo: 'manual', custoDia: txt(e.custo_dia), mortalidade: txt(e.mortalidade_pct), pesoVenda: txt(e.peso_venda, 1),
      precoVenda: txt(e.preco_venda), precoVendaEditado: true, margem: txt(e.margem_desejada_pct),
      fornecedor: s.fornecedor ?? '', observacao: s.observacao ?? '',
    })
    setMsg({ tipo: 'ok', texto: 'Simulação reaberta com os números salvos. Salvar de novo cria uma nova simulação.' })
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  async function duplicar(s: Salva) {
    if (!empresa) return
    const { error } = await supabase.rpc('fn_agro_simulacao_salvar', {
      p_company_id: empresa, p_entradas: s.entradas, p_resultado: s.resultado, p_fornecedor: s.fornecedor,
      p_observacao: s.observacao ? `${s.observacao} (cópia)` : 'cópia',
    })
    if (error) { setMsg({ tipo: 'erro', texto: erroAmigavel(error, 'Não foi possível duplicar.') }); return }
    setMsg({ tipo: 'ok', texto: 'Simulação duplicada.' })
    void carregarSalvas(0)
  }
  async function excluir(id: string) {
    if (!empresa) return
    const { error } = await supabase.rpc('fn_agro_simulacao_excluir', { p_company_id: empresa, p_id: id })
    setConfirmarExcluir(null)
    if (error) { setMsg({ tipo: 'erro', texto: erroAmigavel(error, 'Não foi possível excluir.') }); return }
    setMsg({ tipo: 'ok', texto: 'Simulação excluída.' })
    void carregarSalvas(0)
  }
  async function exportar() {
    if (!pronto) return
    await exportarSimulacaoExcel(entradas, { moeda, fornecedor: f.fornecedor, observacao: f.observacao })
  }

  if (!empresa) {
    return (
      <PaginaPremium titulo="Simulador de compra" subtitulo="Compra e venda › Simulador de compra" ajudaChave="agro.mercado.tela">
        <EstadoVazio titulo="Escolha uma empresa" descricao="Selecione a fazenda no seletor de empresas para carregar o custo, as vendas e o rebanho." />
      </PaginaPremium>
    )
  }

  const veredito = r?.veredito
  const tomVeredito = veredito === 'atinge' ? 'var(--ps-verde)' : veredito === 'empata' ? 'var(--ps-amarelo)' : 'var(--ps-vermelho)'
  const escala = r ? Math.max(r.equilibrio_kg, r.preco_pedido_kg, r.preco_max_kg) * 1.1 : 1
  const pct = (v: number) => `${Math.max(0, Math.min(100, (v / escala) * 100))}%`

  return (
    <PaginaPremium
      titulo="Simulador de compra"
      subtitulo={`Compra e venda › Simulador de compra${base ? ` · base de ${dataBR(base.periodo.inicio)} a ${dataBR(base.periodo.fim)}` : ''}`}
      ajudaChave="agro.mercado.tela"
      acaoPrincipal={
        <span className="flex items-center" style={{ gap: 'var(--ps-space-1)' }}>
          <button type="button" style={{ ...S.botaoPrincipal, opacity: pronto && !salvando ? 1 : 0.5 }} disabled={!pronto || salvando} onClick={() => void salvar()} data-testid="simulador-salvar">
            {salvando ? 'Salvando…' : 'Salvar simulação'}
          </button>
          <AjudaCampo chave="agro.mercado.salvar" />
        </span>
      }
    >
      {msg ? (
        <div role="status" style={{ ...S.corpo, marginBottom: 'var(--ps-space-4)', color: msg.tipo === 'ok' ? 'var(--ps-verde)' : 'var(--ps-vermelho)' }}>{msg.texto}</div>
      ) : null}
      {erroBase ? <div style={{ ...S.corpo, color: 'var(--ps-vermelho)', marginBottom: 'var(--ps-space-4)' }}>{erroBase}</div> : null}

      <div className="grid grid-cols-1 xl:grid-cols-12" style={{ gap: 'var(--ps-space-5)' }}>
        {/* ───────────── Entradas ───────────── */}
        <section className="xl:col-span-5 flex flex-col" style={{ ...S.cartao, gap: 'var(--ps-space-4)' }} aria-label="Entradas">
          <div className="flex items-center justify-between flex-wrap" style={{ gap: 'var(--ps-space-3)' }}>
            <h2 style={S.titulo}>O lote oferecido</h2>
            <label className="flex items-center" style={{ gap: 'var(--ps-space-2)' }}>
              <span style={S.suave}>Base</span>
              <select value={meses} onChange={(e) => setMeses(Number(e.target.value))} style={{ ...S.campo, width: 'auto' }} data-testid="simulador-periodo">
                <option value={6}>últimos 6 meses</option>
                <option value={12}>últimos 12 meses</option>
                <option value={24}>últimos 24 meses</option>
              </select>
              <AjudaCampo chave="agro.mercado.periodo" />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: 'var(--ps-space-4)' }}>
            <Campo rotulo="Categoria" chave="agro.mercado.categoria">
              <select value={f.categoria} onChange={(e) => setF((p) => ({ ...p, categoria: e.target.value, precoVendaEditado: false, gmdEditado: false }))} style={S.campo} data-testid="simulador-categoria">
                {categorias.map((c) => <option key={c} value={c}>{nomeCat(c)}</option>)}
              </select>
            </Campo>
            <Campo rotulo="Peso de compra (kg)" chave="agro.mercado.peso_compra" erro={erroDe('peso_compra')}>
              <input inputMode="decimal" value={f.pesoCompra} onChange={(e) => set('pesoCompra', e.target.value)} style={S.campo} data-testid="simulador-peso-compra" />
            </Campo>
            <Campo rotulo={f.unidade === 'kg' ? 'Preço pedido (por kg)' : 'Preço pedido (por cabeça)'} chave="agro.mercado.preco_pedido" erro={f.precoPedido ? erroDe('preco_pedido') : undefined}>
              <input inputMode="decimal" value={f.precoPedido} placeholder={f.unidade === 'kg' ? '18,80' : '3.760,00'} onChange={(e) => set('precoPedido', e.target.value)} style={S.campo} data-testid="simulador-preco-pedido" />
            </Campo>
            <Campo rotulo="Unidade do preço" chave="agro.mercado.preco_unidade">
              <div className="flex" style={{ gap: 'var(--ps-space-2)' }}>
                {(['kg', 'cabeca'] as UnidadePreco[]).map((u) => (
                  <button key={u} type="button" onClick={() => {
                    const pc = parseNumBR(f.pesoCompra) ?? 0
                    const v = parseNumBR(f.precoPedido)
                    const conv = v == null || pc <= 0 || u === f.unidade ? f.precoPedido : txt(u === 'cabeca' ? v * pc : v / pc)
                    setF((p) => ({ ...p, unidade: u, precoPedido: conv }))
                  }} style={{ ...S.botao, flex: 1, ...(f.unidade === u ? { borderColor: 'var(--ps-destaque)', color: 'var(--ps-destaque)' } : {}) }} aria-pressed={f.unidade === u} data-testid={`simulador-unidade-${u}`}>
                    {u === 'kg' ? 'R$/kg' : 'R$/cabeça'}
                  </button>
                ))}
              </div>
            </Campo>
            <Campo rotulo="Frete por cabeça" chave="agro.mercado.frete" erro={erroDe('frete')}>
              <input inputMode="decimal" value={f.frete} onChange={(e) => set('frete', e.target.value)} style={S.campo} data-testid="simulador-frete" />
            </Campo>
            <Campo rotulo="Comissão (%)" chave="agro.mercado.comissao" erro={erroDe('comissao_pct')}>
              <input inputMode="decimal" value={f.comissao} onChange={(e) => set('comissao', e.target.value)} style={S.campo} data-testid="simulador-comissao" />
            </Campo>
          </div>

          <h2 style={{ ...S.titulo, marginTop: 'var(--ps-space-2)' }}>A engorda</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: 'var(--ps-space-4)' }}>
            <Campo rotulo="GMD (kg/dia)" chave="agro.mercado.gmd" erro={erroDe('gmd')}
              selo={refGmd && !f.gmdEditado ? <Selo tom="ok">medido · {refGmd.animais} animais</Selo> : <Selo tom="aviso">estimado</Selo>}>
              <input inputMode="decimal" value={f.gmd} placeholder={refGmd ? '' : 'obrigatório: sem pesagens'} onChange={(e) => setF((p) => ({ ...p, gmd: e.target.value, gmdEditado: true }))} style={S.campo} data-testid="simulador-gmd" />
            </Campo>
            <Campo rotulo="Mortalidade (%)" chave="agro.mercado.mortalidade" erro={erroDe('mortalidade_pct')}>
              <input inputMode="decimal" value={f.mortalidade} onChange={(e) => set('mortalidade', e.target.value)} style={S.campo} data-testid="simulador-mortalidade" />
            </Campo>
            <div className="sm:col-span-2 flex flex-col" style={{ gap: 'var(--ps-space-2)' }}>
              <div className="flex items-center" style={{ gap: 'var(--ps-space-2)' }}>
                <span style={S.rotulo}>Custo por cabeça por dia</span>
                <AjudaCampo chave="agro.mercado.custo_modo" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: 'var(--ps-space-2)' }}>
                {(['direto', 'total'] as ModoCusto[]).map((m) => {
                  const v = custoBase(m)
                  const ativo = f.custoModo === m
                  return (
                    <button key={m} type="button" disabled={v == null}
                      onClick={() => setF((p) => ({ ...p, custoModo: m, custoDia: txt(v) }))}
                      style={{ ...S.botao, height: 'auto', padding: 'var(--ps-space-2) var(--ps-space-3)', textAlign: 'left', opacity: v == null ? 0.5 : 1, ...(ativo ? { borderColor: 'var(--ps-destaque)', color: 'var(--ps-destaque)' } : {}) }}
                      aria-pressed={ativo} data-testid={`simulador-custo-${m}`}>
                      <span style={{ display: 'block', fontSize: 'var(--ps-fs-xs)' }}>{m === 'direto' ? 'Só direto' : 'Direto + administrativo'}</span>
                      <span style={{ display: 'block' }}>{v == null ? 'sem base' : `${dinheiro(v)}/cab/dia`}</span>
                    </button>
                  )
                })}
              </div>
            </div>
            <Campo rotulo="Custo usado (por cabeça/dia)" chave="agro.mercado.custo_dia" erro={erroDe('custo_dia')}
              selo={f.custoModo === 'manual' ? <Selo tom="aviso">editado</Selo> : <Selo tom="ok">do financeiro</Selo>}>
              <input inputMode="decimal" value={f.custoDia} onChange={(e) => setF((p) => ({ ...p, custoDia: e.target.value, custoModo: 'manual' }))} style={S.campo} data-testid="simulador-custo-dia" />
            </Campo>
            <Campo rotulo="Margem desejada (%)" chave="agro.mercado.margem_desejada" erro={erroDe('margem_desejada_pct')}>
              <input inputMode="decimal" value={f.margem} onChange={(e) => set('margem', e.target.value)} style={S.campo} data-testid="simulador-margem" />
            </Campo>
          </div>

          <h2 style={{ ...S.titulo, marginTop: 'var(--ps-space-2)' }}>A venda</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: 'var(--ps-space-4)' }}>
            <Campo rotulo="Peso de venda (kg)" chave="agro.mercado.peso_venda" erro={erroDe('peso_venda')}>
              <input inputMode="decimal" value={f.pesoVenda} onChange={(e) => set('pesoVenda', e.target.value)} style={S.campo} data-testid="simulador-peso-venda" />
            </Campo>
            <Campo rotulo="Preço de venda (por kg)" chave="agro.mercado.preco_venda" erro={f.precoVenda ? erroDe('preco_venda') : undefined}
              selo={refVenda && !f.precoVendaEditado
                ? <Selo tom="ok">referência · {refVenda.vendas} vendas</Selo>
                : <Selo tom="aviso">{refVenda ? 'informado' : 'sem vendas da categoria'}</Selo>}>
              <input inputMode="decimal" value={f.precoVenda} onChange={(e) => setF((p) => ({ ...p, precoVenda: e.target.value, precoVendaEditado: true }))} style={S.campo} data-testid="simulador-preco-venda" />
            </Campo>
            <Campo rotulo="Fornecedor" chave="agro.mercado.fornecedor">
              <input value={f.fornecedor} onChange={(e) => set('fornecedor', e.target.value)} style={S.campo} data-testid="simulador-fornecedor" />
            </Campo>
            <Campo rotulo="Observação" chave="agro.mercado.observacao">
              <input value={f.observacao} onChange={(e) => set('observacao', e.target.value)} style={S.campo} data-testid="simulador-observacao" />
            </Campo>
          </div>
        </section>

        {/* ───────────── Resultado ───────────── */}
        <section className="xl:col-span-7 flex flex-col" style={{ gap: 'var(--ps-space-5)' }} aria-label="Resultado">
          {!r ? (
            <EstadoVazio titulo="Preencha o preço pedido" descricao={erros[0]?.mensagem ?? 'Informe os dados do lote para ver o preço máximo.'} />
          ) : (
            <>
              <div style={{ ...S.cartao, borderColor: tomVeredito }} data-testid="simulador-preco-maximo">
                <div className="flex items-center justify-between flex-wrap" style={{ gap: 'var(--ps-space-3)' }}>
                  <div className="flex items-center" style={{ gap: 'var(--ps-space-2)' }}>
                    <span style={S.rotulo}>Preço máximo de compra</span>
                    <AjudaCampo chave="agro.mercado.preco_maximo" />
                  </div>
                  <span className="flex items-center" style={{ gap: 'var(--ps-space-1)' }}>
                    <button type="button" style={S.botao} onClick={() => void exportar()} data-testid="simulador-exportar">Exportar Excel</button>
                    <AjudaCampo chave="agro.mercado.exportar" />
                  </span>
                </div>
                <div className="flex items-baseline flex-wrap" style={{ gap: 'var(--ps-space-4)', marginTop: 'var(--ps-space-2)' }}>
                  <span style={{ fontSize: 'var(--ps-fs-xl)', fontWeight: 700, color: 'var(--ps-texto)' }} data-testid="simulador-preco-max-kg">{porKg(r.preco_max_kg)}</span>
                  <span style={{ fontSize: 'var(--ps-fs-lg)', color: 'var(--ps-texto-suave)' }} data-testid="simulador-preco-max-cab">{dinheiro(r.preco_max_cabeca)} por cabeça</span>
                </div>
                <p style={{ ...S.suave, marginTop: 'var(--ps-space-1)' }}>para {num(entradas.margem_desejada_pct, 1)}% de margem sobre o investido</p>

                {/* barra: pedido × máximo × equilíbrio */}
                <div style={{ marginTop: 'var(--ps-space-4)' }} aria-label="Preço pedido comparado com o máximo">
                  <div style={{ position: 'relative', height: 'var(--ps-space-3)', background: 'var(--ps-fundo)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-pilula, 999px)' }}>
                    <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: pct(r.preco_max_kg), background: 'var(--ps-verde)', opacity: 0.35, borderRadius: 'var(--ps-raio-pilula, 999px)' }} />
                    <div style={{ position: 'absolute', left: pct(r.preco_max_kg), top: 0, bottom: 0, width: `calc(${pct(r.equilibrio_kg)} - ${pct(r.preco_max_kg)})`, background: 'var(--ps-amarelo)', opacity: 0.35 }} />
                    <div title="preço pedido" style={{ position: 'absolute', left: pct(r.preco_pedido_kg), top: 'calc(-1 * var(--ps-space-1))', bottom: 'calc(-1 * var(--ps-space-1))', width: 3, background: tomVeredito }} />
                  </div>
                  <div className="flex justify-between flex-wrap" style={{ ...S.suave, marginTop: 'var(--ps-space-2)', gap: 'var(--ps-space-2)' }}>
                    <span>Pedido: <strong style={{ color: tomVeredito }}>{porKg(r.preco_pedido_kg)}</strong></span>
                    <span>Máximo: <strong>{porKg(r.preco_max_kg)}</strong></span>
                    <span>Equilíbrio: <strong>{porKg(r.equilibrio_kg)}</strong></span>
                  </div>
                </div>
                <div className="flex items-center" style={{ gap: 'var(--ps-space-2)', marginTop: 'var(--ps-space-3)' }}>
                  <p style={{ ...S.corpo, fontWeight: 600, color: tomVeredito, margin: 0 }} data-testid="simulador-veredito">{fraseVeredito(r, porKg)}</p>
                  <AjudaCampo chave="agro.mercado.veredito" />
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-3" style={{ gap: 'var(--ps-space-3)' }}>
                <Indicador rotulo="Dias" chave="agro.mercado.dias" valor={<span data-testid="simulador-dias">{num(Math.round(r.dias), 0)} dias</span>} apoio={`${num(r.meses, 1)} meses`} />
                <Indicador rotulo="Manutenção" chave="agro.mercado.manutencao" valor={dinheiro(r.manutencao)} apoio="por cabeça" />
                <Indicador rotulo="Investido" chave="agro.mercado.investido" valor={dinheiro(r.investido)} apoio={`compra ${dinheiro(r.compra)}`} />
                <Indicador rotulo="Receita" chave="agro.mercado.receita" valor={dinheiro(r.receita)} apoio="já com a mortalidade" />
                <Indicador rotulo="Resultado" chave="agro.mercado.resultado" valor={dinheiro(r.resultado)} apoio={`${num(r.margem * 100, 1)}% sobre o investido`} tom={r.resultado >= 0 ? 'var(--ps-verde)' : 'var(--ps-vermelho)'} />
                <Indicador rotulo="Equilíbrio" chave="agro.mercado.equilibrio" valor={<span data-testid="simulador-equilibrio">{porKg(r.equilibrio_kg)}</span>} apoio={`${dinheiro(r.equilibrio_cabeca)} por cabeça`} />
              </div>

              {sens ? (
                <div style={S.cartao}>
                  <div className="flex items-center" style={{ gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-3)' }}>
                    <h2 style={S.titulo}>Sensibilidade do preço máximo</h2>
                    <AjudaCampo chave="agro.mercado.sensibilidade" />
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full" style={{ borderCollapse: 'collapse' }} data-testid="simulador-sensibilidade">
                      <thead>
                        <tr>
                          <th style={S.th}>GMD \ preço de venda</th>
                          {FATORES_PRECO_VENDA.map((fp, i) => (
                            <th key={fp} style={{ ...S.th, textAlign: 'right' }}>{num(fp * 100, 0)}% · {porKg(sens[0][i].preco_venda)}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sens.map((linha) => (
                          <tr key={linha[0].fator_gmd}>
                            <td style={S.td}>{num(linha[0].fator_gmd * 100, 0)}% · {num(linha[0].gmd, 3)} kg/dia</td>
                            {linha.map((c) => {
                              const abaixo = r.preco_pedido_kg > c.preco_max_kg
                              return (
                                <td key={c.fator_preco} style={{
                                  ...S.td, textAlign: 'right', fontWeight: c.atual ? 700 : 400,
                                  color: abaixo ? 'var(--ps-vermelho)' : 'var(--ps-texto)',
                                  background: c.atual ? 'var(--ps-fundo)' : undefined,
                                  outline: c.atual ? '2px solid var(--ps-destaque)' : undefined, outlineOffset: -2,
                                }} data-atual={c.atual ? 'sim' : undefined}>
                                  {porKg(c.preco_max_kg)}
                                </td>
                              )
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p style={{ ...S.suave, marginTop: 'var(--ps-space-2)' }}>Em vermelho: cenários em que o preço pedido passa do máximo. Em destaque: o cenário atual.</p>
                </div>
              ) : null}
            </>
          )}
        </section>
      </div>

      {/* ───────────── De onde vêm os números ───────────── */}
      <section style={{ ...S.cartao, marginTop: 'var(--ps-space-5)' }} aria-label="De onde vêm os números" data-testid="simulador-origem">
        <div className="flex items-center" style={{ gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-3)' }}>
          <h2 style={S.titulo}>De onde vêm os números</h2>
          <AjudaCampo chave="agro.mercado.origem" />
        </div>
        {carregando ? <p style={S.suave}>Carregando a base da fazenda…</p> : !base ? null : (
          <div className="grid grid-cols-1 lg:grid-cols-3" style={{ gap: 'var(--ps-space-5)' }}>
            <div className="lg:col-span-2 flex flex-col" style={{ gap: 'var(--ps-space-4)' }}>
              <div className="grid grid-cols-2 md:grid-cols-4" style={{ gap: 'var(--ps-space-3)' }}>
                <Indicador rotulo="Custo direto" chave="agro.mercado.custo_dia" valor={dinheiro(base.custo.direto)} apoio={base.custo.custo_cab_dia_direto != null ? `${dinheiro(base.custo.custo_cab_dia_direto)}/cab/dia` : 'sem rebanho'} />
                <Indicador rotulo="Administrativo" chave="agro.mercado.custo_modo" valor={dinheiro(base.custo.administrativo)} apoio={base.custo.custo_cab_dia_total != null ? `total ${dinheiro(base.custo.custo_cab_dia_total)}/cab/dia` : 'sem rebanho'} />
                <Indicador rotulo="Rebanho médio" chave="agro.mercado.rebanho_medio" valor={`${num(base.custo.rebanho_medio, 1)} cab.`} apoio={`${base.periodo.dias} dias no período`} />
                <Indicador rotulo="Fora da conta" chave="agro.mercado.origem" valor={dinheiro(base.custo.compra_animais + base.custo.multas + base.custo.investimento + base.custo.distribuicao)} apoio="compra de animais, multas, investimento e distribuição" />
              </div>
              {base.custo.carga_inicial?.estimou_meses_anteriores ? (
                <p style={{ ...S.corpo, color: 'var(--ps-amarelo)', margin: 0 }} data-testid="simulador-aviso-carga">
                  Rebanho anterior à carga estimado pela carga de {dataBR(base.custo.carga_inicial.data)}.
                </p>
              ) : null}
              <div className="overflow-x-auto">
                <table className="w-full" style={{ borderCollapse: 'collapse' }}>
                  <thead>
                    <tr>
                      <th style={S.th}>Conta</th><th style={S.th}>Descrição</th><th style={S.th}>Entra como</th>
                      <th style={{ ...S.th, textAlign: 'right' }}>Lançamentos</th><th style={{ ...S.th, textAlign: 'right' }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {base.custo.categorias.length === 0 ? (
                      <tr><td style={S.td} colSpan={5}>Nenhuma despesa no financeiro no período.</td></tr>
                    ) : base.custo.categorias.map((c) => (
                      <tr key={c.codigo + c.classe}>
                        <td style={S.td}>{c.codigo}</td>
                        <td style={S.td}>{c.descricao}</td>
                        <td style={{ ...S.td, color: c.classe === 'direto' || c.classe === 'administrativo' ? 'var(--ps-texto)' : 'var(--ps-texto-suave)' }}>{CLASSE_ROTULO[c.classe] ?? c.classe}</td>
                        <td style={{ ...S.td, textAlign: 'right' }}>{num(c.lancamentos, 0)}</td>
                        <td style={{ ...S.td, textAlign: 'right' }}>{dinheiro(c.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="flex flex-col" style={{ gap: 'var(--ps-space-4)' }}>
              <div>
                <div className="flex items-center" style={{ gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-2)' }}>
                  <span style={S.rotulo}>Alertas</span>
                  <AjudaCampo chave="agro.mercado.alertas" />
                </div>
                {base.alertas.length === 0 ? <p style={S.suave}>Nenhum alerta na base.</p> : (
                  <ul className="flex flex-col" style={{ gap: 'var(--ps-space-2)', margin: 0, padding: 0, listStyle: 'none' }} data-testid="simulador-alertas">
                    {base.alertas.map((a) => (
                      <li key={a.codigo} style={{ ...S.corpo, borderLeft: `3px solid ${a.nivel === 'informativo' ? 'var(--ps-texto-suave)' : 'var(--ps-amarelo)'}`, paddingLeft: 'var(--ps-space-3)' }}>
                        <strong>{a.mensagem.replace(/^./, (x) => x.toUpperCase())}</strong>
                        {a.detalhe ? <span style={{ ...S.suave, display: 'block' }}>{a.detalhe}</span> : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <span style={S.rotulo}>Preço de venda de referência</span>
                {base.vendas.length === 0 ? <p style={S.suave}>Sem vendas no período.</p> : (
                  <table className="w-full" style={{ borderCollapse: 'collapse', marginTop: 'var(--ps-space-2)' }}>
                    <thead><tr><th style={S.th}>Categoria</th><th style={{ ...S.th, textAlign: 'right' }}>Vendas</th><th style={{ ...S.th, textAlign: 'right' }}>kg médio</th><th style={{ ...S.th, textAlign: 'right' }}>Preço/kg</th></tr></thead>
                    <tbody>
                      {base.vendas.map((v) => (
                        <tr key={v.categoria}>
                          <td style={S.td}>{nomeCat(v.categoria)}</td>
                          <td style={{ ...S.td, textAlign: 'right' }}>{num(v.vendas, 0)}</td>
                          <td style={{ ...S.td, textAlign: 'right' }}>{v.kg_medio != null ? num(v.kg_medio, 0) : ''}</td>
                          <td style={{ ...S.td, textAlign: 'right' }}>{v.preco_kg != null ? porKg(v.preco_kg) : 'sem peso'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <div>
                <span style={S.rotulo}>GMD medido</span>
                {base.gmd.por_lote_categoria.length === 0 ? <p style={S.suave}>{base.gmd.motivo === 'sem pesagens' ? 'Sem pesagens: 2 ou mais pesagens do mesmo animal com 21 dias ou mais de intervalo.' : 'Sem medição.'}</p> : (
                  <table className="w-full" style={{ borderCollapse: 'collapse', marginTop: 'var(--ps-space-2)' }}>
                    <thead><tr><th style={S.th}>Lote</th><th style={S.th}>Categoria</th><th style={{ ...S.th, textAlign: 'right' }}>Animais</th><th style={{ ...S.th, textAlign: 'right' }}>kg/dia</th></tr></thead>
                    <tbody>
                      {base.gmd.por_lote_categoria.map((g) => (
                        <tr key={`${g.lote_id ?? '-'}-${g.categoria}`}>
                          <td style={S.td}>{g.lote}</td><td style={S.td}>{nomeCat(g.categoria)}</td>
                          <td style={{ ...S.td, textAlign: 'right' }}>{num(g.animais, 0)}</td>
                          <td style={{ ...S.td, textAlign: 'right' }}>{g.gmd != null ? num(g.gmd, 3) : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <p style={S.suave}>Rebanho no fim de cada mês: {base.custo.rebanho_mensal.map((m) => `${mesBR(m.mes)} ${num(m.cabecas, 0)}`).join(' · ')}</p>
            </div>
          </div>
        )}
      </section>

      {/* ───────────── Simulações salvas ───────────── */}
      <section style={{ ...S.cartao, marginTop: 'var(--ps-space-5)' }} aria-label="Simulações salvas" data-testid="simulador-salvas">
        <div className="flex items-center" style={{ gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-3)' }}>
          <h2 style={S.titulo}>Simulações salvas</h2>
          <AjudaCampo chave="agro.mercado.salvas" />
          <span style={S.suave}>{totalSalvas ? `${num(totalSalvas, 0)} no total` : ''}</span>
        </div>
        {salvas.length === 0 ? (
          <p style={S.suave}>Nenhuma simulação salva ainda. Preencha a oferta e use Salvar simulação.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full" style={{ borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={S.th}>Data</th><th style={S.th}>Categoria</th><th style={S.th}>Fornecedor</th>
                  <th style={{ ...S.th, textAlign: 'right' }}>Pedido</th><th style={{ ...S.th, textAlign: 'right' }}>Máximo</th>
                  <th style={S.th}>Por</th>
                  <th style={S.th}>
                    <span className="flex items-center" style={{ gap: 'var(--ps-space-1)' }}>
                      Ações <AjudaCampo chave="agro.mercado.reabrir" /><AjudaCampo chave="agro.mercado.duplicar" /><AjudaCampo chave="agro.mercado.excluir" />
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {salvas.map((s) => {
                  const pedidoKg = s.entradas?.preco_unidade === 'cabeca' && s.entradas.peso_compra ? s.entradas.preco_pedido / s.entradas.peso_compra : s.entradas?.preco_pedido
                  return (
                    <tr key={s.id}>
                      <td style={S.td}>{dataBR(s.criado_em)}</td>
                      <td style={S.td}>{nomeCat(s.categoria ?? s.entradas?.categoria ?? '')}</td>
                      <td style={S.td}>{s.fornecedor ?? ''}{s.observacao ? <span style={{ ...S.suave, display: 'block' }}>{s.observacao}</span> : null}</td>
                      <td style={{ ...S.td, textAlign: 'right' }}>{pedidoKg != null ? porKg(pedidoKg) : ''}</td>
                      <td style={{ ...S.td, textAlign: 'right' }}>{s.resultado?.preco_max_kg != null ? porKg(s.resultado.preco_max_kg) : ''}</td>
                      <td style={S.td}>{s.criado_por_nome ?? ''}</td>
                      <td style={S.td}>
                        <span className="flex flex-wrap" style={{ gap: 'var(--ps-space-2)' }}>
                          <button type="button" style={S.botao} onClick={() => reabrir(s)}>Reabrir</button>
                          <button type="button" style={S.botao} onClick={() => void duplicar(s)}>Duplicar</button>
                          {confirmarExcluir === s.id ? (
                            <>
                              <button type="button" style={{ ...S.botao, color: 'var(--ps-vermelho)', borderColor: 'var(--ps-vermelho)' }} onClick={() => void excluir(s.id)}>Confirmar exclusão</button>
                              <button type="button" style={S.botao} onClick={() => setConfirmarExcluir(null)}>Cancelar</button>
                            </>
                          ) : (
                            <button type="button" style={S.botao} onClick={() => setConfirmarExcluir(s.id)}>Excluir</button>
                          )}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {salvas.length < totalSalvas ? (
              <button type="button" style={{ ...S.botao, marginTop: 'var(--ps-space-3)' }} onClick={() => void carregarSalvas(salvas.length)}>Ver mais</button>
            ) : null}
          </div>
        )}
      </section>
    </PaginaPremium>
  )
}
