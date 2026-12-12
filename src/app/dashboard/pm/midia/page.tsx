'use client'
// P&M · Mídia / PI (tela 117) — CADASTRO do pedido de inserção (Z3 fatia a, PRIORIDADE 07/10).
// Consome as RPCs guardadas fn_pm_pi_listar / fn_pm_pi_salvar / fn_pm_pi_excluir (migration #6720).
// SEM dinheiro aqui: a autorização que gera o título na GE é a fatia b (08/10).
// RD-106: casco PaginaPremium + kit (TabelaPremium, FormularioLateral, Modal), tokens --ps-*, 0 hex/font-size solto.
// RD-95: "?" em todo campo (CampoFormulario ajudaChave / coluna ajudaChave). RD-98: exclusão rastreável.
// Até a migration #6720 chegar à produção, a lista vem vazia com estado honesto (a RPC ainda não existe).
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Plus, Pencil, Trash2, Megaphone, Download, ChevronUp, ChevronDown, FileCheck, ExternalLink } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { fmtR } from '@/lib/psgc-tokens'
import { moedaParaNumero, numeroParaMoeda } from '@/lib/moeda-mascara'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { exportarExcel, type Coluna } from '@/lib/export/relatorioLista'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FormularioLateral, CampoFormulario } from '@/components/comum/FormularioLateral'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio, ErroAmigavel, Esqueleto } from '@/components/comum/EstadosTela'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import Modal from '@/components/ui/Modal'

type Pi = {
  id: string; numero: string | null; veiculo: string; praca: string | null; formato: string | null
  periodo_inicio: string | null; periodo_fim: string | null
  valor_bruto: number; valor_desconto: number; valor_comissao: number; valor_liquido: number
  cliente_id: string | null; cliente_nome: string | null
  campanha_id: string | null; campanha_nome: string | null
  job_id: string | null; job_titulo: string | null
  observacao: string | null; criado_em: string
  // fatia b (#6781): a autorização do PI gera o título a pagar na GE. A RPC já devolve a situação do PI e o
  // status do título; a tela mostra numa coluna só de leitura (ação de cancelar vem na próxima fatia).
  situacao?: string | null; autorizado_em?: string | null; pagar_id?: string | null; pagar_status?: string | null
  // req cc482b87: comprovante de veiculação (link do checking/print) + quando foi ao ar.
  comprovante_url?: string | null; veiculado_em?: string | null
}

// Título a pagar (GE) de um PI, em linguagem do usuário. Enquanto o PI é rascunho não há título; ao autorizar,
// o título nasce "A pagar" (aberto/vencido/agendado/parcial da GE) e vira "Pago" quando quitado; cancelar o PI
// cancela o título. Só leitura — reflete o status real do título na GE (erp_pagar), sem recalcular aqui.
function tituloGe(p: Pi): string {
  if (p.pagar_id) {
    switch (p.pagar_status) {
      case 'pago': return 'Pago'
      case 'cancelado': return 'Cancelado'
      case 'parcial': return 'A pagar (parcial)'
      default: return 'A pagar' // aberto, vencido, agendado
    }
  }
  if (p.situacao === 'cancelado') return 'Cancelado'
  if (p.situacao === 'autorizado') return 'A gerar'
  return '—' // rascunho: ainda não autorizado, sem título
}
type Opcao = { id: string; rotulo: string }

const BORDA = 'var(--ps-borda)'
const TEXTO = 'var(--ps-texto)'
const SUPERF = 'var(--ps-superficie)'

const inp: CSSProperties = {
  width: '100%', height: 'var(--ps-campo-altura, 40px)', padding: '0 10px',
  border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao, 8px)',
  background: SUPERF, color: TEXTO, fontSize: 'var(--ps-fs-sm, 14px)',
}
const botaoBase: CSSProperties = {
  height: 'var(--ps-campo-altura, 40px)', padding: '0 16px', borderRadius: 'var(--ps-raio-botao, 8px)',
  fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer',
}
const botaoPrimario: CSSProperties = { ...botaoBase, background: 'var(--ps-destaque)', color: 'var(--ps-destaque-contraste)', border: 'none' }
const botaoSecundario: CSSProperties = { ...botaoBase, background: SUPERF, color: TEXTO, border: `1px solid ${BORDA}` }

// Invólucro de campo com "?" (RD-95): recebe `chave` (reconhecida pelo gate check-ajuda-campo) e delega ao
// CampoFormulario do kit, que renderiza o rótulo + AjudaCampo a partir dela. Um só "?", ao lado do rótulo.
function CampoPI({ rotulo, chave, obrigatorio, children }: { rotulo: string; chave: string; obrigatorio?: boolean; children: ReactNode }) {
  return <CampoFormulario rotulo={rotulo} ajudaChave={chave} obrigatorio={obrigatorio}>{children}</CampoFormulario>
}

function dataBr(iso: string | null): string {
  if (!iso) return '—'
  const [a, m, d] = iso.slice(0, 10).split('-')
  return d && m && a ? `${d}/${m}/${a}` : iso
}
function periodoBr(p: Pi): string {
  if (!p.periodo_inicio && !p.periodo_fim) return '—'
  return `${dataBr(p.periodo_inicio)} – ${dataBr(p.periodo_fim)}`
}

type FormState = {
  id: string | null; veiculo: string; praca: string; formato: string
  periodo_inicio: string; periodo_fim: string
  valor_bruto: string; valor_desconto: string; valor_comissao: string; valor_liquido: string
  cliente_id: string; campanha_id: string; job_id: string; observacao: string
}
const formVazio: FormState = {
  id: null, veiculo: '', praca: '', formato: '', periodo_inicio: '', periodo_fim: '',
  valor_bruto: '', valor_desconto: '', valor_comissao: '', valor_liquido: '',
  cliente_id: '', campanha_id: '', job_id: '', observacao: '',
}

export default function MidiaPiPage() {
  const { companyIds, selInfo } = useCompanyIds()
  const companyId = companyIds.length === 1 ? companyIds[0] : null
  const key = useMemo(() => companyId ?? '', [companyId])

  const [pis, setPis] = useState<Pi[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const [formAberto, setFormAberto] = useState(false)
  const [form, setForm] = useState<FormState>(formVazio)
  const [salvando, setSalvando] = useState(false)
  const [erroForm, setErroForm] = useState<string | null>(null)

  const [clientes, setClientes] = useState<Opcao[]>([])
  const [campanhas, setCampanhas] = useState<Opcao[]>([])
  const [jobs, setJobs] = useState<Opcao[]>([])

  const [excluir, setExcluir] = useState<Pi | null>(null)
  const [excluindo, setExcluindo] = useState(false)
  // req c8ae0127 · assistente de mídia em linguagem simples (aberto por padrão no PI novo)
  const [assistente, setAssistente] = useState(true)
  // req c8ae0127 + 2a8b05d7 · os campos técnicos do PI ficam recolhidos numa seção "Detalhes técnicos":
  // no PI novo o assistente já cobre o básico, então começa FECHADA (evita a duplicação veículo/praça/
  // formato/período/valor logo abaixo do assistente); ao editar um PI existente começa ABERTA.
  const [detalhesTecnicos, setDetalhesTecnicos] = useState(false)

  // Comprovante de veiculação (req cc482b87): link do checking/print + data em que foi ao ar.
  const [comp, setComp] = useState<Pi | null>(null)
  const [compUrl, setCompUrl] = useState('')
  const [compData, setCompData] = useState('')
  const [compSalvando, setCompSalvando] = useState(false)
  const [compErro, setCompErro] = useState<string | null>(null)

  async function carregar() {
    if (!companyId) { setLoading(false); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_pm_pi_listar', { p_company_id: companyId })
    if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar os pedidos de inserção. Tente de novo.')); setLoading(false); return }
    const d = data as { ok?: boolean; pis?: Pi[] } | null
    setPis((d?.pis ?? []) as Pi[]); setLoading(false)
  }
  useEffect(() => { void carregar() /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [key])

  async function carregarOpcoes() {
    if (!companyId) return
    const [cli, cmp, job] = await Promise.all([
      supabase.from('agency_clientes').select('id,nome').eq('company_id', companyId).is('excluido_em', null).order('nome'),
      supabase.from('agency_campanhas').select('id,nome').eq('company_id', companyId).is('excluido_em', null).order('nome'),
      supabase.from('agency_jobs').select('id,titulo').eq('company_id', companyId).is('excluido_em', null).order('titulo'),
    ])
    setClientes(((cli.data ?? []) as { id: string; nome: string }[]).map((x) => ({ id: x.id, rotulo: x.nome })))
    setCampanhas(((cmp.data ?? []) as { id: string; nome: string }[]).map((x) => ({ id: x.id, rotulo: x.nome })))
    setJobs(((job.data ?? []) as { id: string; titulo: string }[]).map((x) => ({ id: x.id, rotulo: x.titulo })))
  }

  function abrirNovo() {
    setForm(formVazio); setErroForm(null); setAssistente(true); setDetalhesTecnicos(false); setFormAberto(true); void carregarOpcoes()
  }
  function abrirEdicao(p: Pi) {
    setDetalhesTecnicos(true)
    setForm({
      id: p.id, veiculo: p.veiculo, praca: p.praca ?? '', formato: p.formato ?? '',
      periodo_inicio: p.periodo_inicio?.slice(0, 10) ?? '', periodo_fim: p.periodo_fim?.slice(0, 10) ?? '',
      valor_bruto: p.valor_bruto ? numeroParaMoeda(Number(p.valor_bruto)) : '',
      valor_desconto: p.valor_desconto ? numeroParaMoeda(Number(p.valor_desconto)) : '',
      valor_comissao: p.valor_comissao ? numeroParaMoeda(Number(p.valor_comissao)) : '',
      valor_liquido: p.valor_liquido ? numeroParaMoeda(Number(p.valor_liquido)) : '',
      cliente_id: p.cliente_id ?? '', campanha_id: p.campanha_id ?? '', job_id: p.job_id ?? '', observacao: p.observacao ?? '',
    })
    setErroForm(null); setFormAberto(true); void carregarOpcoes()
  }

  async function salvar() {
    if (!companyId) return
    // Se algum campo técnico reprovar na validação, abra a seção "Detalhes técnicos" para o usuário ver o campo.
    if (!form.veiculo.trim()) { setDetalhesTecnicos(true); setErroForm('Informe o veículo.'); return }
    if (form.periodo_inicio && form.periodo_fim && form.periodo_fim < form.periodo_inicio) {
      setDetalhesTecnicos(true); setErroForm('O fim da veiculação não pode ser antes do início.'); return
    }
    setSalvando(true); setErroForm(null)
    const payload = {
      veiculo: form.veiculo.trim(), praca: form.praca.trim(), formato: form.formato.trim(),
      periodo_inicio: form.periodo_inicio || null, periodo_fim: form.periodo_fim || null,
      valor_bruto: moedaParaNumero(form.valor_bruto) ?? 0,
      valor_desconto: moedaParaNumero(form.valor_desconto) ?? 0,
      valor_comissao: moedaParaNumero(form.valor_comissao) ?? 0,
      valor_liquido: moedaParaNumero(form.valor_liquido) ?? 0,
      cliente_id: form.cliente_id || null, campanha_id: form.campanha_id || null, job_id: form.job_id || null,
      observacao: form.observacao.trim(),
    }
    const { data, error } = await supabase.rpc('fn_pm_pi_salvar', { p_company_id: companyId, p_payload: payload, p_id: form.id })
    setSalvando(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErroForm(mensagemErro(error, r?.erro)); return }
    setFormAberto(false); void carregar()
  }

  async function confirmarExclusao() {
    if (!excluir) return
    setExcluindo(true)
    const { data, error } = await supabase.rpc('fn_pm_pi_excluir', { p_id: excluir.id })
    setExcluindo(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(mensagemErro(error, r?.erro)); setExcluir(null); return }
    setExcluir(null); void carregar()
  }

  function abrirComprovante(p: Pi) {
    setComp(p)
    setCompUrl(p.comprovante_url ?? '')
    setCompData(p.veiculado_em ? p.veiculado_em.slice(0, 10) : '')
    setCompErro(null)
  }
  async function salvarComprovante() {
    if (!comp) return
    const url = compUrl.trim()
    if (url && !/^https?:\/\//i.test(url)) { setCompErro('O link precisa começar com http:// ou https://.'); return }
    setCompSalvando(true); setCompErro(null)
    // data informada (meio-dia local para não escorregar de fuso); vazia = agora, tratada no banco.
    const veic = url && compData ? `${compData}T12:00:00` : null
    const { data, error } = await supabase.rpc('fn_pm_pi_comprovante', { p_pi_id: comp.id, p_comprovante_url: url || null, p_veiculado_em: veic })
    setCompSalvando(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) {
      const m = `${r?.erro ?? ''}`.toLowerCase()
      setCompErro(m.includes('url_invalida') ? 'O link precisa começar com http:// ou https://.' : mensagemErro(error, r?.erro))
      return
    }
    setComp(null); void carregar()
  }

  // Exportação no leiaute CENP-Meios (Normas-Padrão de compra de mídia). MARCADA "a homologar": o arquivo sai com os
  // campos do PI que a CENP-Meios pede, mas o layout ainda não passou pela homologação do meio — por isso o aviso no
  // nome da planilha e no "?". É só leitura do que já está na tela (sem recálculo, sem tocar o banco — RD-38).
  function exportarCenp() {
    if (!companyId || pis.length === 0) return
    const cols: Coluna<Pi>[] = [
      { header: 'PI', get: (p) => p.numero ?? '' },
      { header: 'Veículo', get: (p) => p.veiculo },
      { header: 'Praça', get: (p) => p.praca ?? '' },
      { header: 'Formato', get: (p) => p.formato ?? '' },
      { header: 'Cliente', get: (p) => p.cliente_nome ?? '' },
      { header: 'Campanha', get: (p) => p.campanha_nome ?? '' },
      { header: 'Veiculação início', get: (p) => p.periodo_inicio ?? '', tipo: 'data' },
      { header: 'Veiculação fim', get: (p) => p.periodo_fim ?? '', tipo: 'data' },
      { header: 'Valor bruto', get: (p) => Number(p.valor_bruto), tipo: 'moeda', total: true },
      { header: 'Desconto', get: (p) => Number(p.valor_desconto), tipo: 'moeda', total: true },
      { header: 'Comissão de agência', get: (p) => Number(p.valor_comissao), tipo: 'moeda', total: true },
      { header: 'Valor líquido', get: (p) => Number(p.valor_liquido), tipo: 'moeda', total: true },
      { header: 'Título a pagar (GE)', get: (p) => tituloGe(p) },
    ]
    exportarExcel(
      { titulo: 'Mídia CENP-Meios (a homologar)', empresa: selInfo?.nome ?? 'Empresa', filtros: `${pis.length} PI(s)`, emitidoEmISO: new Date().toISOString() },
      cols,
      pis,
    )
  }

  const colunas: ColunaTabela<Pi>[] = [
    { chave: 'numero', titulo: 'PI', render: (p) => p.numero ?? '—' },
    { chave: 'veiculo', titulo: 'Veículo', ajudaChave: 'pm.midia.pi.veiculo', render: (p) => p.veiculo },
    { chave: 'cliente', titulo: 'Cliente', ajudaChave: 'pm.midia.pi.cliente', render: (p) => p.cliente_nome ?? '—' },
    { chave: 'campanha', titulo: 'Campanha', ajudaChave: 'pm.midia.pi.campanha', render: (p) => p.campanha_nome ?? '—' },
    { chave: 'periodo', titulo: 'Período', render: (p) => periodoBr(p) },
    { chave: 'liquido', titulo: 'Líquido', ajudaChave: 'pm.midia.pi.valor_liquido', alinhar: 'fim', render: (p) => fmtR(Number(p.valor_liquido)) },
    { chave: 'titulo_ge', titulo: 'Título a pagar (GE)', ajudaChave: 'pm.midia.pi.titulo_ge', render: (p) => tituloGe(p) },
    {
      chave: 'comprovante', titulo: 'Comprovante', ajudaChave: 'pm.midia.pi.comprovante',
      render: (p) => p.comprovante_url
        ? <a href={p.comprovante_url} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--ps-destaque)', textDecoration: 'none' }}>
            <ExternalLink size={14} strokeWidth={1.75} /> {p.veiculado_em ? dataBr(p.veiculado_em) : 'ver'}
          </a>
        : '—',
    },
  ]

  const acaoPrincipal = (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <button type="button" style={botaoSecundario} onClick={exportarCenp} disabled={!companyId || pis.length === 0}>
          <Download size={16} strokeWidth={2} /> Exportar (CENP-Meios)
        </button>
        <AjudaCampo chave="pm.midia.pi.exportar_cenp" />
      </span>
      <button type="button" style={botaoPrimario} onClick={abrirNovo} disabled={!companyId}>
        <Plus size={16} strokeWidth={2} /> Novo PI
      </button>
    </div>
  )

  return (
    <PaginaPremium titulo="Mídia (PI)" subtitulo="P&M · pedidos de inserção" ajudaChave="pm.midia.pi" acaoPrincipal={acaoPrincipal}>
      {/* tela 102 · req 2a8b05d7 — fronteira P&M × GE na Mídia (mesmo padrão de #8214/#8223/#8233/#8349/#8351):
          o PI é um documento comercial da P&M; o título a pagar (veiculação/comissão) nasce e é quitado na GE.
          A coluna "Título a pagar (GE)" já é leitura do status real do título. Nenhum número muda nem o dinheiro
          se move aqui. RD-106: tinta do token sobre a superfície, sem hex, sem emoji. RD-95: "?" com texto do banco. */}
      <div style={{ margin: "0 0 var(--ps-space-3)", border: "1px solid var(--ps-borda)", borderLeft: "3px solid var(--ps-destaque)", borderRadius: "var(--ps-raio-cartao)", background: "var(--ps-superficie)", padding: "10px 12px" }}>
        <div className="inline-flex items-center" style={{ fontSize: "var(--ps-fs-sm)", fontWeight: 700, color: "var(--ps-texto)", marginBottom: 2 }}>
          O PI é da P&amp;M; o título a pagar é da GE<AjudaCampo chave="pm.midia.fronteira_ge" />
        </div>
        <div style={{ fontSize: "var(--ps-fs-xs)", color: "var(--ps-texto-suave)" }}>
          O <strong>pedido de inserção</strong> (veículo, praça, período e valores) é um documento comercial aqui na <strong>P&amp;M</strong>. Ao autorizar o PI, o <strong>título a pagar</strong> da veiculação nasce no financeiro da <strong>Gestão Empresarial</strong>; a coluna <strong>Título a pagar (GE)</strong> é só a <strong>leitura</strong> do status desse título. Esta tela <strong>não paga nem dá baixa</strong> — pagar e baixar é na GE.
        </div>
      </div>

      {!companyId ? (
        <EstadoVazio
          icone={<Megaphone size={28} strokeWidth={1.5} />}
          titulo="Escolha uma empresa"
          descricao="Selecione uma única empresa (agência) no topo para ver e cadastrar os pedidos de inserção."
        />
      ) : loading ? (
        <Esqueleto linhas={5} />
      ) : erro ? (
        <ErroAmigavel descricao="Não foi possível carregar os PIs agora. Tente de novo em instantes." />
      ) : pis.length === 0 ? (
        <EstadoVazio
          icone={<Megaphone size={28} strokeWidth={1.5} />}
          titulo="Nenhum pedido de inserção ainda"
          descricao="Cadastre o primeiro PI para organizar a compra de mídia por veículo, com valores e período."
          acao={<button type="button" style={botaoPrimario} onClick={abrirNovo}><Plus size={16} strokeWidth={2} /> Novo PI</button>}
        />
      ) : (
        <TabelaPremium
          colunas={colunas}
          linhas={pis}
          chaveLinha={(p) => p.id}
          acoesPrimarias={[
            { rotulo: 'Editar', icone: <Pencil size={15} strokeWidth={1.75} />, onClick: abrirEdicao },
            { rotulo: 'Comprovante', icone: <FileCheck size={15} strokeWidth={1.75} />, onClick: abrirComprovante },
            { rotulo: 'Excluir', icone: <Trash2 size={15} strokeWidth={1.75} />, destrutiva: true, onClick: (p) => setExcluir(p) },
          ]}
        />
      )}

      <FormularioLateral
        aberto={formAberto}
        aoFechar={() => setFormAberto(false)}
        titulo={form.id ? 'Editar PI' : 'Novo PI'}
        subtitulo="Pedido de inserção — campos das Normas-Padrão"
        ajudaChave="pm.midia.pi"
        rodape={
          <>
            <button type="button" style={botaoSecundario} onClick={() => setFormAberto(false)}>Cancelar</button>
            <button type="button" style={botaoPrimario} onClick={() => void salvar()} disabled={salvando}>
              {salvando ? 'Salvando…' : 'Salvar PI'}
            </button>
          </>
        }
      >
        {erroForm ? (
          <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-vermelho)' }}>{erroForm}</div>
        ) : null}

        {/* req c8ae0127 · assistente de mídia em linguagem simples: perguntas curtas que PREENCHEM os campos
            técnicos do PI (veículo, praça, período, valor). Reaproveita os próprios campos do form (ligação de
            mão dupla): o que se responde aqui aparece nos campos técnicos abaixo e vice-versa. Só no PI novo. */}
        {!form.id ? (
          <div style={{ border: `1px solid ${BORDA}`, borderLeft: '3px solid var(--ps-destaque)', borderRadius: 'var(--ps-raio-cartao, 12px)', background: SUPERF, padding: '10px 12px', marginBottom: 'var(--ps-space-3, 12px)' }}>
            <button type="button" onClick={() => setAssistente((v) => !v)} style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: TEXTO, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700 }}>
              {assistente ? <ChevronUp size={16} strokeWidth={2} aria-hidden /> : <ChevronDown size={16} strokeWidth={2} aria-hidden />}
              Assistente de mídia (em linguagem simples)
              <AjudaCampo chave="pm.midia.assistente" />
            </button>
            {assistente ? (
              <div style={{ marginTop: 'var(--ps-space-2, 8px)' }}>
                <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)', marginBottom: 'var(--ps-space-2, 8px)' }}>
                  Responda em linguagem do dia a dia — vamos preencher os campos técnicos do PI para você. Dá para ajustar tudo nos campos abaixo depois.
                </div>
                <CampoPI rotulo="Onde o anúncio vai aparecer?" chave="pm.midia.pi.veiculo">
                  <input style={inp} value={form.veiculo} onChange={(e) => setForm({ ...form, veiculo: e.target.value })} placeholder="Ex.: Instagram do cliente, Rádio da cidade, Portal de notícias" />
                </CampoPI>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--ps-space-3, 12px)' }}>
                  <CampoPI rotulo="Em que cidade ou região?" chave="pm.midia.pi.praca">
                    <input style={inp} value={form.praca} onChange={(e) => setForm({ ...form, praca: e.target.value })} placeholder="Cidade / mercado" />
                  </CampoPI>
                  <CampoPI rotulo="Que tipo de anúncio é?" chave="pm.midia.pi.formato">
                    <input style={inp} value={form.formato} onChange={(e) => setForm({ ...form, formato: e.target.value })} placeholder='Ex.: post patrocinado, spot de 30s, banner' />
                  </CampoPI>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--ps-space-3, 12px)' }}>
                  <CampoPI rotulo="Começa quando?" chave="pm.midia.pi.periodo_inicio">
                    <input type="date" style={inp} value={form.periodo_inicio} onChange={(e) => setForm({ ...form, periodo_inicio: e.target.value })} />
                  </CampoPI>
                  <CampoPI rotulo="Termina quando?" chave="pm.midia.pi.periodo_fim">
                    <input type="date" style={inp} value={form.periodo_fim} onChange={(e) => setForm({ ...form, periodo_fim: e.target.value })} />
                  </CampoPI>
                </div>
                <CampoPI rotulo="Quanto o cliente vai investir (valor cheio)?" chave="pm.midia.pi.valor_bruto">
                  <CampoMoeda value={form.valor_bruto} onChange={(v) => setForm({ ...form, valor_bruto: v })} placeholder="R$ 0,00" style={inp} />
                </CampoPI>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* req c8ae0127 + 2a8b05d7 · "Detalhes técnicos" recolhível: no PI novo o assistente acima cobre o
            básico, então esta seção começa fechada (abre com um toque); ao editar um PI existente já abre
            aberta. Isso tira a duplicação dos campos veículo/praça/formato/período/valor logo abaixo do
            assistente (tela 102 · mídia simplificada, req 2a8b05d7). */}
        <button
          type="button"
          onClick={() => setDetalhesTecnicos((v) => !v)}
          aria-expanded={detalhesTecnicos}
          style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', background: 'none', border: 'none', borderTop: `1px solid ${BORDA}`, padding: 'var(--ps-space-3, 12px) 0 var(--ps-space-2, 8px)', cursor: 'pointer', color: TEXTO, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700 }}
        >
          {detalhesTecnicos ? <ChevronUp size={16} strokeWidth={2} aria-hidden /> : <ChevronDown size={16} strokeWidth={2} aria-hidden />}
          Detalhes técnicos
          <AjudaCampo chave="pm.midia.pi.detalhes_tecnicos" />
        </button>

        {detalhesTecnicos ? (
        <>
        <CampoPI rotulo="Veículo" chave="pm.midia.pi.veiculo" obrigatorio>
          <input style={inp} value={form.veiculo} onChange={(e) => setForm({ ...form, veiculo: e.target.value })} placeholder="Ex.: Portal G1, Rádio local, TV…" />
        </CampoPI>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--ps-space-3, 12px)' }}>
          <CampoPI rotulo="Praça" chave="pm.midia.pi.praca">
            <input style={inp} value={form.praca} onChange={(e) => setForm({ ...form, praca: e.target.value })} placeholder="Cidade / mercado" />
          </CampoPI>
          <CampoPI rotulo="Formato" chave="pm.midia.pi.formato">
            <input style={inp} value={form.formato} onChange={(e) => setForm({ ...form, formato: e.target.value })} placeholder='Ex.: Spot 30", Banner 300x250' />
          </CampoPI>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--ps-space-3, 12px)' }}>
          <CampoPI rotulo="Início" chave="pm.midia.pi.periodo_inicio">
            <input type="date" style={inp} value={form.periodo_inicio} onChange={(e) => setForm({ ...form, periodo_inicio: e.target.value })} />
          </CampoPI>
          <CampoPI rotulo="Fim" chave="pm.midia.pi.periodo_fim">
            <input type="date" style={inp} value={form.periodo_fim} onChange={(e) => setForm({ ...form, periodo_fim: e.target.value })} />
          </CampoPI>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--ps-space-3, 12px)' }}>
          <CampoPI rotulo="Valor bruto" chave="pm.midia.pi.valor_bruto">
            <CampoMoeda value={form.valor_bruto} onChange={(v) => setForm({ ...form, valor_bruto: v })} placeholder="R$ 0,00" style={inp} />
          </CampoPI>
          <CampoPI rotulo="Desconto" chave="pm.midia.pi.valor_desconto">
            <CampoMoeda value={form.valor_desconto} onChange={(v) => setForm({ ...form, valor_desconto: v })} placeholder="R$ 0,00" style={inp} />
          </CampoPI>
          <CampoPI rotulo="Comissão de agência" chave="pm.midia.pi.valor_comissao">
            <CampoMoeda value={form.valor_comissao} onChange={(v) => setForm({ ...form, valor_comissao: v })} placeholder="R$ 0,00" style={inp} />
          </CampoPI>
          <CampoPI rotulo="Valor líquido" chave="pm.midia.pi.valor_liquido">
            <CampoMoeda value={form.valor_liquido} onChange={(v) => setForm({ ...form, valor_liquido: v })} placeholder="R$ 0,00" style={inp} />
          </CampoPI>
        </div>

        <CampoPI rotulo="Cliente" chave="pm.midia.pi.cliente">
          <select style={inp} value={form.cliente_id} onChange={(e) => setForm({ ...form, cliente_id: e.target.value })}>
            <option value="">— sem cliente —</option>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.rotulo}</option>)}
          </select>
        </CampoPI>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--ps-space-3, 12px)' }}>
          <CampoPI rotulo="Campanha" chave="pm.midia.pi.campanha">
            <select style={inp} value={form.campanha_id} onChange={(e) => setForm({ ...form, campanha_id: e.target.value })}>
              <option value="">— sem campanha —</option>
              {campanhas.map((c) => <option key={c.id} value={c.id}>{c.rotulo}</option>)}
            </select>
          </CampoPI>
          <CampoPI rotulo="Job" chave="pm.midia.pi.job">
            <select style={inp} value={form.job_id} onChange={(e) => setForm({ ...form, job_id: e.target.value })}>
              <option value="">— sem job —</option>
              {jobs.map((j) => <option key={j.id} value={j.id}>{j.rotulo}</option>)}
            </select>
          </CampoPI>
        </div>

        <CampoPI rotulo="Observações" chave="pm.midia.pi.observacao">
          <textarea style={{ ...inp, height: 'auto', minHeight: 72, padding: '8px 10px' }} value={form.observacao} onChange={(e) => setForm({ ...form, observacao: e.target.value })} placeholder="Condições da negociação, bônus, lembretes…" />
        </CampoPI>
        </>
        ) : null}
      </FormularioLateral>

      <Modal
        open={!!excluir}
        onClose={() => setExcluir(null)}
        title="Excluir pedido de inserção"
        subtitle={excluir ? `${excluir.numero ?? 'PI'} · ${excluir.veiculo}` : undefined}
        footer={
          <>
            <button type="button" style={botaoSecundario} onClick={() => setExcluir(null)}>Cancelar</button>
            <button type="button" style={{ ...botaoPrimario, background: 'var(--ps-vermelho)' }} onClick={() => void confirmarExclusao()} disabled={excluindo}>
              {excluindo ? 'Excluindo…' : 'Excluir'}
            </button>
          </>
        }
      >
        <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO, margin: 0 }}>
          A exclusão é rastreável: o PI sai da lista, mas o histórico fica guardado. Deseja continuar?
        </p>
      </Modal>

      <Modal
        open={!!comp}
        onClose={() => setComp(null)}
        title="Comprovante de veiculação"
        subtitle={comp ? `${comp.numero ?? 'PI'} · ${comp.veiculo}` : undefined}
        footer={
          <>
            <button type="button" style={botaoSecundario} onClick={() => setComp(null)}>Cancelar</button>
            <button type="button" style={botaoPrimario} onClick={() => void salvarComprovante()} disabled={compSalvando}>
              {compSalvando ? 'Salvando…' : 'Salvar comprovante'}
            </button>
          </>
        }
      >
        {compErro ? <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-vermelho)', marginBottom: 'var(--ps-space-2, 8px)' }}>{compErro}</div> : null}
        <CampoPI rotulo="Link do comprovante" chave="pm.midia.pi.comprovante">
          <input style={inp} value={compUrl} onChange={(e) => setCompUrl(e.target.value)} placeholder="https://… (checking, print da peça, relatório do veículo)" />
        </CampoPI>
        <CampoPI rotulo="Veiculado em" chave="pm.midia.pi.comprovante">
          <input type="date" style={inp} value={compData} onChange={(e) => setCompData(e.target.value)} />
        </CampoPI>
        <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)', margin: 0 }}>
          Guarda a prova de que a inserção foi ao ar. Deixe o link em branco para remover o comprovante.
        </p>
      </Modal>
    </PaginaPremium>
  )
}

// CEO 01/12: o aviso de erro diz POR QUE não salvou. Primeiro traduz os códigos de negócio da nossa
// RPC (r.erro) para a frase própria da tela; qualquer outro erro do banco passa por erroAmigavel, que
// nomeia o campo obrigatório / o limite de tamanho / a regra violada (nunca a mensagem crua do Postgres).
function mensagemErro(error?: unknown, rpcErro?: string | null): string {
  const cru = (error && typeof error === 'object' && 'message' in error) ? String((error as { message?: unknown }).message ?? '') : ''
  const m = `${rpcErro ?? ''} ${cru}`.toLowerCase()
  if (m.includes('veiculo_obrigatorio')) return 'Informe o veículo.'
  if (m.includes('cliente_invalido')) return 'O cliente escolhido não é desta empresa.'
  if (m.includes('campanha_invalida')) return 'A campanha escolhida não é desta empresa.'
  if (m.includes('job_invalido')) return 'O job escolhido não é desta empresa.'
  if (m.includes('sem_acesso')) return 'Você não tem acesso a esta empresa.'
  if (m.includes('nao_encontrado')) return 'Este PI não foi encontrado (pode ter sido removido).'
  return erroAmigavel(error, 'Não foi possível salvar agora. Confira os dados e tente de novo.')
}
