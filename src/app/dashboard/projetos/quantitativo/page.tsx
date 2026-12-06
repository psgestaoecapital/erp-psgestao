'use client'
// QUANTITATIVO (Hub de Projetos · tela 336, chamado #13250 / Tryo Gesso). A partir de UM orçamento do fluxo único, o
// botão "Gerar quantitativo" chama fn_quantitativo_gerar: expande a composição (BOM) de cada serviço — a MESMA conta
// do simulador (RD-65) — e CONSOLIDA por insumo e por função numa versão vigente do documento (projetos_quantitativo
// + _item). A tela mostra o resultado com a CONTA ABERTA de cada linha (memoria_calculo, RD-38/RD-98). Esta é a fatia
// 1 das vias: o documento consolidado honesto (quantidade BRUTA na unidade base). A fatia C2a acrescenta a primeira
// das 3 vias — a VIA DO CLIENTE: a MESMA versão vigente vista como lista de materiais/mão de obra (grupo, item,
// unidade, quantidade), SEM custos nem margens e com o nome da empresa, para entregar ao cliente (uma fonte, três
// visões). As vias estoque (conversão de embalagem) e obra, o PDF (A4) e o link do cliente entram nas próximas fatias.
// Escopo por company_id (RLS). RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto, 0 font-size solto); nada de
// window.alert/confirm.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'

const ROTA = '/dashboard/projetos/quantitativo'

const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'
const DESTAQUE = 'var(--ps-destaque)'
const ESTRUT = 'var(--ps-estrutura, var(--ps-texto))'

const brl = (v: number | null | undefined) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const qtd = (v: number | null | undefined) => (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 })
const dataHora = (s: string | null) => (s ? new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—')

type Orc = { id: string; numero: string | null; status: string | null }
type Quant = { id: string; numero: string; versao: number; tipo: string; status: string; gerado_em: string | null }
type Item = {
  id: string; grupo: string; descricao: string; unidade: string | null
  quantidade_bruta: number; custo_unitario: number; custo_total: number; memoria_calculo: string | null; ordem: number
}
type GerarResp = { ok?: boolean; erro?: string; numero?: string; versao?: number; custo_total?: number; linhas_insumo?: number; linhas_mao_obra?: number }

// Por que não gerou → linguagem do usuário (RD-95 'e', nunca erro cru do banco).
const MSG: Record<string, string> = {
  sem_usuario: 'Sua sessão expirou. Entre novamente para gerar o quantitativo.',
  sem_acesso: 'Você não tem acesso a esta empresa.',
  origem_unica_obrigatoria: 'Selecione um orçamento para gerar o quantitativo.',
  orcamento_nao_encontrado: 'Orçamento não encontrado para esta empresa.',
  sem_itens_com_composicao: 'Este orçamento ainda não tem serviços com composição (BOM) cadastrada — cadastre a composição dos serviços no catálogo e gere novamente.',
}

const GRUPO: Record<string, string> = { insumo: 'Insumo', mao_obra: 'Mão de obra' }

export default function QuantitativoPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [orcamentos, setOrcamentos] = useState<Orc[]>([])
  const [orcSel, setOrcSel] = useState('')
  const [quant, setQuant] = useState<Quant | null>(null)
  const [itens, setItens] = useState<Item[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  // Visão do MESMO quantitativo vigente: interno (com custos/conta aberta) × cliente (só materiais, sem valores).
  const [visao, setVisao] = useState<'interno' | 'cliente'>('interno')
  const ehCliente = visao === 'cliente'
  // Preseleção vinda do link do orçamento da obra (?orcamento=...): lida no cliente (sem Suspense) e aplicada
  // quando o orçamento existir na lista da empresa.
  const [orcParam, setOrcParam] = useState('')
  useEffect(() => {
    try { setOrcParam(new URLSearchParams(window.location.search).get('orcamento') || '') } catch { /* sem window */ }
  }, [])

  // Lista de orçamentos da empresa (origem do quantitativo)
  const carregarOrcamentos = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    const { data } = await supabase
      .from('erp_orcamentos')
      .select('id, numero, status')
      .eq('company_id', empresa)
      .is('deleted_at', null)
      .order('numero', { ascending: false })
    const lista = (data ?? []) as Orc[]
    setOrcamentos(lista)
    setOrcSel((atual) => atual || (lista[0]?.id ?? ''))
    setLoading(false)
  }, [empresa])
  useEffect(() => { void carregarOrcamentos() }, [carregarOrcamentos])

  // Versão vigente do quantitativo do orçamento escolhido + suas linhas
  const carregarQuant = useCallback(async (orcId: string) => {
    if (!empresa || !orcId) { setQuant(null); setItens([]); return }
    const { data: qs } = await supabase
      .from('projetos_quantitativo')
      .select('id, numero, versao, tipo, status, gerado_em')
      .eq('company_id', empresa)
      .eq('orcamento_id', orcId)
      .eq('status', 'vigente')
      .order('versao', { ascending: false })
      .limit(1)
    const q = ((qs ?? []) as Quant[])[0] ?? null
    setQuant(q)
    if (!q) { setItens([]); return }
    const { data: its } = await supabase
      .from('projetos_quantitativo_item')
      .select('id, grupo, descricao, unidade, quantidade_bruta, custo_unitario, custo_total, memoria_calculo, ordem')
      .eq('quantitativo_id', q.id)
      .order('ordem', { ascending: true })
    setItens((its ?? []) as Item[])
  }, [empresa])
  useEffect(() => { void carregarQuant(orcSel) }, [orcSel, carregarQuant])
  // aplica a preseleção do link assim que a lista de orçamentos carregar (se o id vier na URL e for da empresa)
  useEffect(() => { if (orcParam && orcamentos.some((o) => o.id === orcParam)) setOrcSel(orcParam) }, [orcParam, orcamentos])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3800); return () => clearTimeout(t) }, [toast])

  const gerar = async () => {
    setErro(null)
    if (!empresa) return
    if (!orcSel) { setErro(MSG.origem_unica_obrigatoria); return }
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_quantitativo_gerar', { p_company_id: empresa, p_orcamento_id: orcSel, p_tipo: 'orcamento' })
    setBusy(false)
    const r = (data ?? {}) as GerarResp
    if (error || !r.ok) {
      setErro(r.erro ? (MSG[r.erro] ?? codigoAmigavel(r.erro, 'Não foi possível gerar o quantitativo.')) : erroAmigavel(error, 'Não foi possível gerar o quantitativo.'))
      return
    }
    setToast(`Quantitativo ${r.numero} v${r.versao} gerado · ${r.linhas_insumo ?? 0} insumos + ${r.linhas_mao_obra ?? 0} funções · ${brl(r.custo_total)}`)
    await carregarQuant(orcSel)
  }

  const resumo = useMemo(() => {
    const ins = itens.filter((i) => i.grupo === 'insumo')
    const mo = itens.filter((i) => i.grupo === 'mao_obra')
    return {
      nInsumo: ins.length,
      nMo: mo.length,
      custoTotal: itens.reduce((s, i) => s + Number(i.custo_total || 0), 0),
    }
  }, [itens])

  // Via do cliente = as mesmas linhas, só grupo/item/unidade/quantidade (sem custo, sem conta aberta, sem margem).
  const colunasBase: ColunaTabela<Item>[] = [
    { chave: 'grupo', titulo: 'Grupo', ajudaChave: 'projetos.quantitativo.col_grupo', render: (i) => GRUPO[i.grupo] ?? i.grupo },
    { chave: 'descricao', titulo: 'Item', ajudaChave: 'projetos.quantitativo.col_descricao', render: (i) => i.descricao, larguraMin: 220 },
    { chave: 'unidade', titulo: 'Un.', ajudaChave: 'projetos.quantitativo.col_unidade', render: (i) => i.unidade || '—' },
    { chave: 'quantidade_bruta', titulo: 'Quantidade', ajudaChave: 'projetos.quantitativo.col_quantidade', alinhar: 'fim', render: (i) => qtd(i.quantidade_bruta) },
  ]
  const colunasCusto: ColunaTabela<Item>[] = [
    { chave: 'custo_unitario', titulo: 'Custo unit.', ajudaChave: 'projetos.quantitativo.col_custo_unitario', alinhar: 'fim', render: (i) => brl(i.custo_unitario) },
    { chave: 'custo_total', titulo: 'Custo total', ajudaChave: 'projetos.quantitativo.col_custo_total', alinhar: 'fim', render: (i) => brl(i.custo_total) },
    { chave: 'memoria_calculo', titulo: 'Conta aberta', ajudaChave: 'projetos.quantitativo.col_memoria', render: (i) => <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>{i.memoria_calculo || '—'}</span>, larguraMin: 280 },
  ]
  const colunas: ColunaTabela<Item>[] = ehCliente ? colunasBase : [...colunasBase, ...colunasCusto]

  const orcLabel = (o: Orc) => `${o.numero || 'Orçamento'}${o.status ? ` · ${o.status}` : ''}`

  if (!empresa) {
    return (
      <PaginaPremium titulo="Quantitativo" ajudaChave="projetos.quantitativo.tela" subtitulo="Hub de Projetos · materiais e mão de obra do orçamento">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para gerar e ver o quantitativo dos orçamentos." />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="Quantitativo"
      ajudaChave="projetos.quantitativo.tela"
      subtitulo="Materiais e mão de obra consolidados a partir do orçamento"
      acaoPrincipal={
        <span className="no-print" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            <button type="button" disabled={busy || !orcSel} onClick={() => { void gerar() }} style={btnPri} data-testid="quantitativo-gerar">
              {busy ? 'Gerando…' : 'Gerar quantitativo'}
            </button>
            <AjudaCampo chave="projetos.quantitativo.acao_gerar" rota={ROTA} />
          </span>
          {/* Imprimir / PDF (A4): imprime a visão vigente na tela (interno ou cliente) usando a impressão limpa do
              dashboard (globals.css @media print → esconde menu/cabeçalho, @page A4). A Via do cliente já esconde
              custo/margem na tela, então a impressão dela sai sem valores (uma fonte, as vias). */}
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            <button type="button" disabled={!quant} onClick={() => window.print()} style={btnSec} data-testid="quantitativo-imprimir">
              Imprimir / PDF
            </button>
            <AjudaCampo chave="projetos.quantitativo.acao_imprimir" rota={ROTA} />
          </span>
        </span>
      }
    >
      <div className="no-print" style={{ marginBottom: 'var(--ps-space-4, 16px)', maxWidth: 520 }}>
        <label style={{ display: 'block' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: TEXTO }}>
            Orçamento de origem
            <AjudaCampo chave="projetos.quantitativo.origem" rota={ROTA} />
          </span>
          <select
            value={orcSel}
            onChange={(e) => setOrcSel(e.target.value)}
            disabled={loading || orcamentos.length === 0}
            style={inp}
            data-testid="quantitativo-origem"
          >
            {orcamentos.length === 0 ? <option value="">Nenhum orçamento nesta empresa</option> : null}
            {orcamentos.map((o) => <option key={o.id} value={o.id}>{orcLabel(o)}</option>)}
          </select>
        </label>
      </div>

      <div className="no-print" style={{ marginBottom: 'var(--ps-space-4, 16px)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: TEXTO }}>
          Visão
          <AjudaCampo chave="projetos.quantitativo.visao" rota={ROTA} />
        </span>
        <div role="group" aria-label="Visão do documento" style={{ display: 'inline-flex', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao)', overflow: 'hidden' }}>
          <button type="button" onClick={() => setVisao('interno')} aria-pressed={!ehCliente} data-testid="quantitativo-visao-interno"
            style={visao === 'interno' ? segAtivo : segInativo}>Documento interno</button>
          <button type="button" onClick={() => setVisao('cliente')} aria-pressed={ehCliente} data-testid="quantitativo-visao-cliente"
            style={visao === 'cliente' ? segAtivo : segInativo}>Via do cliente</button>
        </div>
      </div>

      {ehCliente && quant ? (
        <div data-testid="quantitativo-cliente-cabecalho" style={{ marginBottom: 'var(--ps-space-4, 16px)', padding: '12px 16px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, background: SUPERF }}>
          <div style={{ fontWeight: 700, color: TEXTO, fontSize: 'var(--ps-fs-md)' }}>{selInfo.nome || 'Lista de materiais'}</div>
          <div style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)', marginTop: 2 }}>
            Lista de materiais e mão de obra · {quant.numero} · v{quant.versao} · sem valores
          </div>
        </div>
      ) : null}

      {erro ? (
        <div role="alert" style={{ marginBottom: 'var(--ps-space-4, 16px)', padding: '10px 14px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, background: 'color-mix(in srgb, var(--ps-vermelho) 8%, transparent)', color: TEXTO, fontSize: 'var(--ps-fs-sm)' }}>
          {erro}
        </div>
      ) : null}

      <div style={{ marginBottom: 'var(--ps-space-4, 16px)' }}>
        <FaixaKpi itens={[
          { rotulo: 'Versão vigente', valor: quant ? `${quant.numero} · v${quant.versao}` : '—', apoio: quant ? `gerado em ${dataHora(quant.gerado_em)}` : 'ainda não gerado', ajudaChave: 'projetos.quantitativo.kpi_versao' },
          { rotulo: 'Linhas de insumo', valor: String(resumo.nInsumo), ajudaChave: 'projetos.quantitativo.kpi_insumos' },
          { rotulo: 'Linhas de mão de obra', valor: String(resumo.nMo), ajudaChave: 'projetos.quantitativo.kpi_mao_obra' },
          // A via do cliente não mostra custo nem margem (RD: só materiais e quantidades).
          ...(ehCliente ? [] : [{ rotulo: 'Custo total', valor: brl(resumo.custoTotal), ajudaChave: 'projetos.quantitativo.kpi_custo_total' }]),
        ]} carregando={loading} />
      </div>

      {loading ? (
        <div style={{ padding: 'var(--ps-space-6, 32px)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
      ) : !quant ? (
        <EstadoVazio
          titulo="Nenhum quantitativo gerado para este orçamento"
          descricao="Escolha o orçamento de origem e clique em “Gerar quantitativo”. O sistema expande a composição dos serviços e consolida os insumos e as funções, com a conta aberta de cada linha."
          acao={<button type="button" disabled={busy || !orcSel} onClick={() => { void gerar() }} style={btnPri} data-testid="quantitativo-vazio-gerar">{busy ? 'Gerando…' : 'Gerar quantitativo'}</button>}
        />
      ) : (
        <TabelaPremium<Item>
          colunas={colunas}
          linhas={itens}
          chaveLinha={(i) => i.id}
          carregando={false}
          vazio={<EstadoVazio titulo="Quantitativo sem linhas" descricao="A versão vigente não tem itens consolidados. Gere novamente após cadastrar a composição dos serviços." />}
        />
      )}

      {toast ? <div className="no-print" style={toastStyle} role="status">{toast}</div> : null}
    </PaginaPremium>
  )
}

const botaoBase: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 700 }
const btnPri: CSSProperties = { ...botaoBase, border: 'none', background: DESTAQUE, color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', minHeight: 42 }
const btnSec: CSSProperties = { ...botaoBase, border: `1px solid ${BORDA}`, background: SUPERF, color: TEXTO, borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', minHeight: 42 }
const inp: CSSProperties = { width: '100%', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '9px 10px', fontSize: 'var(--ps-fs-sm)', marginTop: 4, boxSizing: 'border-box', minHeight: 40, color: TEXTO, background: SUPERF }
const segBase: CSSProperties = { border: 'none', cursor: 'pointer', padding: '8px 14px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, minHeight: 38 }
const segAtivo: CSSProperties = { ...segBase, background: DESTAQUE, color: 'var(--ps-contraste, var(--ps-fundo))' }
const segInativo: CSSProperties = { ...segBase, background: SUPERF, color: TEXTM }
const toastStyle: CSSProperties = { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: ESTRUT, color: 'var(--ps-contraste, var(--ps-fundo))', padding: '10px 18px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', zIndex: 80 }
