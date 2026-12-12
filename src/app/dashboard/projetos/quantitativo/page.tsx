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
import { FormularioLateral, CampoFormulario } from '@/components/comum/FormularioLateral'
import Link from 'next/link'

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

type Orc = { id: string; numero: string | null; status: string | null; cliente_nome: string | null }
type Quant = { id: string; numero: string; versao: number; tipo: string; status: string; gerado_em: string | null }
type Item = {
  id: string; grupo: string; descricao: string; unidade: string | null
  quantidade_bruta: number; custo_unitario: number; custo_total: number; memoria_calculo: string | null; ordem: number
  produto_id: string | null; unidade_compra: string | null; fator_conversao: number | null
  quantidade_compra: number | null; quantidade_sobra: number | null
}
// Embalagem de compra do produto (erp_produtos.unidade_compra / fator_conversao), editada direto na linha.
type Embalagem = { item: Item; unidade: string; fator: string; erroUn: string | null; erroFator: string | null; salvando: boolean
  /** menor fração da embalagem que sai para a obra (CEO 11/12): '1' inteira, '0.5' meia, '0.25', '0.1' ou 'outra' */
  fracao: string; fracaoOutra: string; erroFracao: string | null }
const FRACOES = [{ v: '1', l: 'Inteira (não abre a embalagem)' }, { v: '0.5', l: 'Meia (1/2)' }, { v: '0.25', l: 'Um quarto (1/4)' }, { v: '0.1', l: 'Um décimo (1/10)' }, { v: 'outra', l: 'Outra fração…' }]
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
  // nº de itens do orçamento ligados a serviço do catálogo (sem eles não há composição para expandir)
  const [itensCatalogo, setItensCatalogo] = useState<Record<string, number>>({})
  const [emb, setEmb] = useState<Embalagem | null>(null)
  // Saldo em estoque de cada produto (erp_produtos.estoque_atual, na unidade do produto) e a base do cálculo
  // (serviços do catálogo do orçamento com a medida: m², m, un…) — CEO 11/12: cruzar obra × catálogo × estoque.
  const [estoque, setEstoque] = useState<Record<string, number>>({})
  const [base, setBase] = useState<{ servico: string; quantidade: number; unidade: string | null }[]>([])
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
  // CEO 11/12 (Tryo): no documento interno os VALORES ficam ocultos por padrão — só quantidades. A caixa "Mostrar
  // valores" liga custo unitário, custo total e a conta aberta. A preferência fica neste navegador.
  const [mostrarValores, setMostrarValores] = useState(false)
  useEffect(() => { try { setMostrarValores(localStorage.getItem('ps_quantitativo_valores') === '1') } catch { /* sem storage */ } }, [])
  const alternarValores = (v: boolean) => { setMostrarValores(v); try { localStorage.setItem('ps_quantitativo_valores', v ? '1' : '0') } catch { /* sem storage */ } }
  const comValores = mostrarValores
  // Na impressão a coluna "Conta aberta" sai (texto longo que desenquadrava o A4); o resto cabe em 1–2 páginas.
  const [imprimindo, setImprimindo] = useState(false)
  useEffect(() => {
    const antes = () => setImprimindo(true)
    const depois = () => setImprimindo(false)
    window.addEventListener('beforeprint', antes)
    window.addEventListener('afterprint', depois)
    return () => { window.removeEventListener('beforeprint', antes); window.removeEventListener('afterprint', depois) }
  }, [])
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
      .select('id, numero, status, cliente_nome')
      .eq('company_id', empresa)
      .is('deleted_at', null)
      .order('numero', { ascending: false })
    // Uma consulta só: itens com serviço do catálogo, contados por orçamento.
    const { data: its } = await supabase
      .from('erp_orcamentos_itens')
      .select('orcamento_id')
      .eq('company_id', empresa)
      .not('servico_id', 'is', null)
      .is('excluido_em', null)
      .range(0, 9999)
    const cont: Record<string, number> = {}
    for (const r of (its ?? []) as { orcamento_id: string }[]) cont[r.orcamento_id] = (cont[r.orcamento_id] ?? 0) + 1
    setItensCatalogo(cont)
    // Primeiro os orçamentos que têm serviços do catálogo (os que geram quantitativo); a ordem por número se mantém.
    const lista = [...((data ?? []) as Orc[])].sort((a, b) => Number((cont[b.id] ?? 0) > 0) - Number((cont[a.id] ?? 0) > 0))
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
      .select('id, grupo, descricao, unidade, quantidade_bruta, custo_unitario, custo_total, memoria_calculo, ordem, produto_id, unidade_compra, fator_conversao, quantidade_compra, quantidade_sobra')
      .eq('quantitativo_id', q.id)
      .order('ordem', { ascending: true })
    const lista = (its ?? []) as Item[]
    setItens(lista)
    const ids = Array.from(new Set(lista.map((i) => i.produto_id).filter((x): x is string => !!x)))
    if (ids.length) {
      const { data: ps } = await supabase.from('erp_produtos').select('id, estoque_atual').eq('company_id', empresa).in('id', ids)
      const m: Record<string, number> = {}
      for (const p of (ps ?? []) as { id: string; estoque_atual: number | null }[]) m[p.id] = Number(p.estoque_atual) || 0
      setEstoque(m)
    } else setEstoque({})
    const { data: bs } = await supabase.from('erp_orcamentos_itens')
      .select('servico_descricao, quantidade, unidade')
      .eq('orcamento_id', orcId).eq('company_id', empresa).not('servico_id', 'is', null).is('excluido_em', null)
    setBase(((bs ?? []) as { servico_descricao: string | null; quantidade: number | null; unidade: string | null }[])
      .map((b) => ({ servico: (b.servico_descricao || 'Serviço').trim(), quantidade: Number(b.quantidade) || 0, unidade: b.unidade })))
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

  // ---- Definir embalagem (grava no cadastro do produto da empresa; vale para os próximos quantitativos) ----
  const abrirEmbalagem = async (item: Item) => {
    if (!empresa || !item.produto_id) return
    const { data } = await supabase
      .from('erp_produtos')
      .select('unidade_compra, fator_conversao, fracao_entrega')
      .eq('id', item.produto_id)
      .eq('company_id', empresa)
      .maybeSingle()
    const p = (data ?? {}) as { unidade_compra?: string | null; fator_conversao?: number | null; fracao_entrega?: number | null }
    const fatorAtual = p.unidade_compra && Number(p.fator_conversao) > 0 ? String(p.fator_conversao).replace('.', ',') : ''
    const fr = Number(p.fracao_entrega)
    const fracao = !(fr > 0 && fr < 1) ? '1' : FRACOES.some((f) => f.v === String(fr)) ? String(fr) : 'outra'
    setEmb({ item, unidade: p.unidade_compra ?? '', fator: fatorAtual, erroUn: null, erroFator: null, salvando: false,
      fracao, fracaoOutra: fracao === 'outra' ? String(fr).replace('.', ',') : '', erroFracao: null })
  }
  const salvarEmbalagem = async () => {
    if (!emb || !empresa || !emb.item.produto_id) return
    const un = emb.unidade.trim().toUpperCase()
    // aceita "2,16" e "2.16"; com vírgula, ponto é separador de milhar ("1.000,5")
    const bruto = emb.fator.trim()
    const fator = Number(bruto.includes(',') ? bruto.replace(/\./g, '').replace(',', '.') : bruto)
    const erroUn = un ? (un.length > 12 ? 'Use um nome curto, até 12 letras (ex.: PLACA, BARRA, CX).' : null) : 'Informe a embalagem (ex.: PLACA, BARRA, CX).'
    const erroFator = Number.isFinite(fator) && fator > 0 ? null : 'Informe quanto vem em uma embalagem: um número maior que zero (ex.: 2,16).'
    const fracao = emb.fracao === 'outra' ? Number(emb.fracaoOutra.trim().replace(',', '.')) : Number(emb.fracao)
    const erroFracao = Number.isFinite(fracao) && fracao > 0 && fracao <= 1 ? null : 'Informe a fração como número entre 0 e 1 (ex.: 0,5 = meia; 0,01 = um centésimo).'
    if (erroUn || erroFator || erroFracao) { setEmb({ ...emb, erroUn, erroFator, erroFracao }); return }
    setEmb({ ...emb, erroUn: null, erroFator: null, erroFracao: null, salvando: true })
    const { data, error } = await supabase
      .from('erp_produtos')
      .update({ unidade_compra: un, fator_conversao: fator, fracao_entrega: fracao >= 1 ? null : fracao })
      .eq('id', emb.item.produto_id)
      .eq('company_id', empresa)
      .select('id')
    if (error || !data || data.length === 0) {
      setEmb({ ...emb, salvando: false, erroFator: error ? erroAmigavel(error, 'Não foi possível salvar a embalagem.') : 'Não foi possível salvar: o produto não foi encontrado nesta empresa.' })
      return
    }
    setEmb(null)
    setToast('Embalagem salva. Recalculando o quantitativo…')
    await gerar()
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
    {
      // CEO 11/12: o que sai para a obra, igual na via interna e na do cliente — para cima só até a próxima fração da
      // embalagem (meia, um quarto…); a sobra do pacote aberto volta ao estoque.
      chave: 'entregar', titulo: 'Entregar', ajudaChave: 'projetos.quantitativo.col_entregar', alinhar: 'fim', larguraMin: 130,
      render: (i) => {
        if (i.grupo !== 'insumo') return '—'
        if (i.quantidade_compra == null || !i.unidade_compra) return `${qtd(i.quantidade_bruta)} ${i.unidade || ''}`
        const sobra = Number(i.quantidade_sobra) || 0
        return (
          <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }} data-testid="quantitativo-entregar">
            <strong style={{ color: TEXTO }}>{qtd(Number(i.quantidade_compra))} {i.unidade_compra}</strong>
            {sobra > 0.0001 ? <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>volta ao estoque {qtd(sobra)} {i.unidade || ''}</span> : null}
          </span>
        )
      },
    },
    {
      chave: 'estoque', titulo: 'Em estoque', ajudaChave: 'projetos.quantitativo.col_estoque', alinhar: 'fim',
      render: (i) => (i.grupo !== 'insumo' || !i.produto_id) ? '—' : `${qtd(estoque[i.produto_id] ?? 0)} ${i.unidade || ''}`,
    },
    {
      chave: 'quantidade_compra', titulo: 'Comprar', ajudaChave: 'projetos.quantitativo.col_compra', alinhar: 'fim', larguraMin: 150,
      render: (i) => {
        if (i.grupo !== 'insumo') return '—'
        const fator = Number(i.fator_conversao)
        const saldo = i.produto_id ? Math.max(0, estoque[i.produto_id] ?? 0) : 0
        const falta = Math.max(0, Number(i.quantidade_bruta) - saldo)
        // com saldo em estoque, compra só o que falta (em embalagens inteiras); sem saldo, é a compra do gerador
        const compraCalc = i.unidade_compra && fator > 0 ? Math.ceil(falta / fator) : null
        if (i.produto_id && saldo > 0 && falta === 0) return <span style={{ color: TEXTM }}>tem em estoque</span>
        const temCompra = compraCalc != null && !!i.unidade_compra
        return (
          <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
            {temCompra ? (
              <>
                <strong style={{ color: TEXTO }}>{qtd(compraCalc)} {i.unidade_compra}</strong>
                {fator > 0 && fator !== 1 ? <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>{qtd(fator)} {i.unidade || ''} cada</span> : null}
                {compraCalc != null && compraCalc * fator - falta > 0.0001 ? <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>sobra {qtd(compraCalc * fator - falta)} {i.unidade || ''}</span> : null}
              </>
            ) : <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>{qtd(falta)} {i.unidade || ''} · sem embalagem</span>}
            {!ehCliente && i.produto_id ? (
              <button type="button" className="no-print" onClick={() => { void abrirEmbalagem(i) }} style={btnLink} data-testid="quantitativo-definir-embalagem">
                {temCompra ? 'Alterar embalagem' : 'Definir embalagem'}
              </button>
            ) : null}
          </span>
        )
      },
    },
  ]
  const colunasCusto: ColunaTabela<Item>[] = [
    { chave: 'custo_unitario', titulo: 'Custo unit.', ajudaChave: 'projetos.quantitativo.col_custo_unitario', alinhar: 'fim', render: (i) => brl(i.custo_unitario) },
    { chave: 'custo_total', titulo: 'Custo total', ajudaChave: 'projetos.quantitativo.col_custo_total', alinhar: 'fim', render: (i) => brl(i.custo_total) },
    { chave: 'memoria_calculo', titulo: 'Conta aberta', ajudaChave: 'projetos.quantitativo.col_memoria', render: (i) => <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>{i.memoria_calculo || '—'}</span>, larguraMin: 280 },
  ]
  const colunas: ColunaTabela<Item>[] = comValores
    ? [...colunasBase, ...colunasCusto.filter((c) => !(imprimindo && c.chave === 'memoria_calculo'))]
    : colunasBase

  const orcAtual = orcamentos.find((o) => o.id === orcSel) ?? null
  const orcLabel = (o: Orc) => `${o.numero || 'Orçamento'} · ${o.cliente_nome?.trim() || 'sem cliente'}${o.status ? ` · ${o.status}` : ''}${(itensCatalogo[o.id] ?? 0) === 0 ? ' · sem itens do catálogo' : ''}`
  // Orçamento escolhido sem serviço do catálogo: não há o que expandir — avisa e bloqueia o Gerar.
  const semItens = !!orcSel && !loading && (itensCatalogo[orcSel] ?? 0) === 0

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
            <button type="button" disabled={busy || !orcSel || semItens} onClick={() => { void gerar() }} style={btnPri} data-testid="quantitativo-gerar">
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
        {semItens ? (
          <div role="status" data-testid="quantitativo-aviso-sem-itens" style={{ marginTop: 8, padding: '10px 14px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, background: 'color-mix(in srgb, var(--ps-destaque) 8%, transparent)', color: TEXTO, fontSize: 'var(--ps-fs-sm)' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}>
              Este orçamento não tem serviços do catálogo
              <AjudaCampo chave="projetos.quantitativo.aviso_sem_itens" rota={ROTA} />
            </span>
            <div style={{ marginTop: 4 }}>
              Abra o orçamento, inclua os serviços (forro, drywall, tabica…) com as medidas e volte para gerar.{' '}
              <Link href={`/dashboard/projetos/orcamentos?id=${orcSel}`} style={{ color: DESTAQUE, fontWeight: 700 }} data-testid="quantitativo-abrir-orcamento">Abrir o orçamento</Link>
            </div>
          </div>
        ) : null}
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
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: TEXTO, cursor: 'pointer', marginLeft: 8 }}>
            <input type="checkbox" checked={mostrarValores} onChange={(e) => alternarValores(e.target.checked)} data-testid="quantitativo-mostrar-valores" style={{ width: 18, height: 18 }} />
            Mostrar valores
            <AjudaCampo chave="projetos.quantitativo.mostrar_valores" rota={ROTA} />
          </label>
      </div>

      <style>{IMPRESSAO_CSS}</style>
      <div data-quantitativo-doc="1">
      {quant && orcAtual ? (
        <div data-testid="quantitativo-cabecalho-orcamento" style={{ marginBottom: 'var(--ps-space-3, 12px)', fontSize: 'var(--ps-fs-md)', color: TEXTO }}>
          <span style={{ fontWeight: 700 }}>{orcAtual.numero || 'Orçamento'}</span>
          <span style={{ color: TEXTM }}> · Cliente: </span>
          <span style={{ fontWeight: 700 }}>{orcAtual.cliente_nome?.trim() || 'sem cliente'}</span>
          <span style={{ color: TEXTM }}> · {quant.numero} v{quant.versao} · gerado em {dataHora(quant.gerado_em)}</span>
          {base.length ? (
            <div data-testid="quantitativo-base" style={{ marginTop: 4, fontSize: 'var(--ps-fs-sm)', color: TEXTM, display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 600, color: TEXTO }}>Base do cálculo:</span>
              {base.map((b) => `${b.servico} ${qtd(b.quantidade)} ${b.unidade || ''}`.trim()).join(' · ')}
              <AjudaCampo chave="projetos.quantitativo.base_calculo" rota={ROTA} />
            </div>
          ) : null}
        </div>
      ) : null}

      {ehCliente && quant ? (
        <div data-testid="quantitativo-cliente-cabecalho" style={{ marginBottom: 'var(--ps-space-4, 16px)', padding: '12px 16px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, background: SUPERF }}>
          <div style={{ fontWeight: 700, color: TEXTO, fontSize: 'var(--ps-fs-md)' }}>{selInfo.nome || 'Lista de materiais'}</div>
          <div style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)', marginTop: 2 }}>
            Lista de materiais e mão de obra · {quant.numero} · v{quant.versao}{comValores ? '' : ' · sem valores'}
          </div>
        </div>
      ) : null}

      {erro ? (
        <div role="alert" style={{ marginBottom: 'var(--ps-space-4, 16px)', padding: '10px 14px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, background: 'color-mix(in srgb, var(--ps-vermelho) 8%, transparent)', color: TEXTO, fontSize: 'var(--ps-fs-sm)' }}>
          {erro}
        </div>
      ) : null}

      <div className="no-print" style={{ marginBottom: 'var(--ps-space-4, 16px)' }}>
        <FaixaKpi itens={[
          { rotulo: 'Versão vigente', valor: quant ? `${quant.numero} · v${quant.versao}` : '—', apoio: quant ? `gerado em ${dataHora(quant.gerado_em)}` : 'ainda não gerado', ajudaChave: 'projetos.quantitativo.kpi_versao' },
          { rotulo: 'Linhas de insumo', valor: String(resumo.nInsumo), ajudaChave: 'projetos.quantitativo.kpi_insumos' },
          { rotulo: 'Linhas de mão de obra', valor: String(resumo.nMo), ajudaChave: 'projetos.quantitativo.kpi_mao_obra' },
          // A via do cliente não mostra custo nem margem (RD: só materiais e quantidades).
          ...(!comValores ? [] : [{ rotulo: 'Custo total', valor: brl(resumo.custoTotal), ajudaChave: 'projetos.quantitativo.kpi_custo_total' }]),
        ]} carregando={loading} />
      </div>

      {loading ? (
        <div style={{ padding: 'var(--ps-space-6, 32px)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
      ) : !quant ? (
        <EstadoVazio
          titulo="Nenhum quantitativo gerado para este orçamento"
          descricao="Escolha o orçamento de origem e clique em “Gerar quantitativo”. O sistema expande a composição dos serviços e consolida os insumos e as funções, com a conta aberta de cada linha."
          acao={<button type="button" disabled={busy || !orcSel || semItens} onClick={() => { void gerar() }} style={btnPri} data-testid="quantitativo-vazio-gerar">{busy ? 'Gerando…' : 'Gerar quantitativo'}</button>}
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

      </div>

      <FormularioLateral
        aberto={!!emb}
        aoFechar={() => setEmb(null)}
        titulo="Definir embalagem"
        subtitulo={emb ? `${emb.item.descricao} · a conta está em ${emb.item.unidade || 'unidade'}` : undefined}
        ajudaChave="projetos.quantitativo.acao_embalagem"
        rodape={
          <span style={{ display: 'inline-flex', gap: 8 }}>
            <button type="button" onClick={() => setEmb(null)} style={btnSec}>Cancelar</button>
            <button type="button" disabled={!!emb?.salvando} onClick={() => { void salvarEmbalagem() }} style={btnPri} data-testid="quantitativo-embalagem-salvar">
              {emb?.salvando ? 'Salvando…' : 'Salvar embalagem'}
            </button>
          </span>
        }
      >
        {emb ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <CampoFormulario rotulo="Embalagem de compra" ajudaChave="projetos.quantitativo.embalagem_unidade" obrigatorio erro={emb.erroUn ?? undefined}>
              <div data-ajuda="projetos.quantitativo.embalagem_unidade"><input value={emb.unidade} onChange={(e) => setEmb({ ...emb, unidade: e.target.value })} placeholder="PLACA, BARRA, CX…" style={inp} data-testid="quantitativo-embalagem-unidade" /></div>
            </CampoFormulario>
            <CampoFormulario rotulo={`Quantos ${emb.item.unidade || 'unidades'} vêm em 1 embalagem`} ajudaChave="projetos.quantitativo.embalagem_fator" obrigatorio erro={emb.erroFator ?? undefined}>
              <div data-ajuda="projetos.quantitativo.embalagem_fator"><input value={emb.fator} onChange={(e) => setEmb({ ...emb, fator: e.target.value })} inputMode="decimal" placeholder="ex.: 2,16" style={inp} data-testid="quantitativo-embalagem-fator" /></div>
            </CampoFormulario>
            <CampoFormulario rotulo="Menor fração que sai para a obra" ajudaChave="projetos.quantitativo.embalagem_fracao" obrigatorio erro={emb.erroFracao ?? undefined}>
              <div data-ajuda="projetos.quantitativo.embalagem_fracao" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <select value={emb.fracao} onChange={(e) => setEmb({ ...emb, fracao: e.target.value })} style={inp} data-testid="quantitativo-embalagem-fracao">
                  {FRACOES.map((f) => <option key={f.v} value={f.v}>{f.l}</option>)}
                </select>
                {emb.fracao === 'outra' ? <input value={emb.fracaoOutra} onChange={(e) => setEmb({ ...emb, fracaoOutra: e.target.value })} inputMode="decimal" placeholder="ex.: 0,01 (1 m de um rolo de 100 m)" style={inp} /> : null}
              </div>
            </CampoFormulario>
            {(() => {
              const bf = emb.fator.trim(); const fator = Number(bf.includes(',') ? bf.replace(/\./g, '').replace(',', '.') : bf)
              const fr = emb.fracao === 'outra' ? Number(emb.fracaoOutra.trim().replace(',', '.')) : Number(emb.fracao)
              return fator > 0 && fr > 0 && fr < 1
                ? <div style={{ color: TEXTO, fontSize: 'var(--ps-fs-sm)' }}>Entrega em passos de <strong>{qtd(fr)} {emb.unidade.trim().toUpperCase() || 'embalagem'}</strong> = {qtd(fr * fator)} {emb.item.unidade || 'unidades'}. Ex.: precisa de 0,45 → entrega 0,5; precisa de 0,72 → entrega 1. A sobra volta ao estoque.</div>
                : null
            })()}
            <div style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>
              Fica salvo no cadastro do produto e vale para os próximos quantitativos. Depois de salvar, toque em “Gerar quantitativo” para recalcular.
            </div>
          </div>
        ) : null}
      </FormularioLateral>

      {toast ? <div className="no-print" style={toastStyle} role="status">{toast}</div> : null}
    </PaginaPremium>
  )
}

// Impressão (A4): margens menores, fonte reduzida e tabela que quebra o texto em vez de vazar a página — cabe em 1–2
// páginas. Botões, "?" e ações saem do papel.
const IMPRESSAO_CSS = `
@media print {
  @page { size: A4 portrait; margin: 8mm; }
  [data-quantitativo-doc] { font-size: 8.5pt !important; line-height: 1.25 !important; }
  [data-quantitativo-doc] * { font-size: inherit !important; box-shadow: none !important; }
  [data-quantitativo-doc] div { overflow: visible !important; }
  [data-quantitativo-doc] table { width: 100% !important; min-width: 0 !important; table-layout: auto !important; }
  [data-quantitativo-doc] th, [data-quantitativo-doc] td { padding: 2px 4px !important; min-width: 0 !important; white-space: normal !important; word-break: break-word; }
  [data-quantitativo-doc] tr { break-inside: avoid; page-break-inside: avoid; }
  [data-quantitativo-doc] button { display: none !important; }
  [data-quantitativo-doc] [data-testid="quantitativo-cabecalho-orcamento"] { font-size: 10.5pt !important; }
}
`
const botaoBase: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 700 }
const btnPri: CSSProperties = { ...botaoBase, border: 'none', background: DESTAQUE, color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', minHeight: 42 }
const btnSec: CSSProperties = { ...botaoBase, border: `1px solid ${BORDA}`, background: SUPERF, color: TEXTO, borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', minHeight: 42 }
const btnLink: CSSProperties = { border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', color: DESTAQUE, fontWeight: 700, fontSize: 'var(--ps-fs-sm)', textDecoration: 'underline' }
const inp: CSSProperties = { width: '100%', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '9px 10px', fontSize: 'var(--ps-fs-sm)', marginTop: 4, boxSizing: 'border-box', minHeight: 40, color: TEXTO, background: SUPERF }
const segBase: CSSProperties = { border: 'none', cursor: 'pointer', padding: '8px 14px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, minHeight: 38 }
const segAtivo: CSSProperties = { ...segBase, background: DESTAQUE, color: 'var(--ps-contraste, var(--ps-fundo))' }
const segInativo: CSSProperties = { ...segBase, background: SUPERF, color: TEXTM }
const toastStyle: CSSProperties = { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: ESTRUT, color: 'var(--ps-contraste, var(--ps-fundo))', padding: '10px 18px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', zIndex: 80 }
