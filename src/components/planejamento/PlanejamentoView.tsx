'use client'

// Planejamento estratégico — tela COMPARTILHADA (PR PE-1b, CEO 02/12). Jornada guiada do diagnóstico ao
// orçamento: a Indústria monta este componente em /dashboard/industrial/planejamento; a rota compartilhada é
// /dashboard/_compartilhado/planejamento. Motor e banco: Fase 1a (fn_pe_*). Ninguém começa em planilha em branco.
//
// Fase 1a (banco já pronto) cobre: criar o ciclo, identidade, FOFA, ambiente externo, mapa estratégico (BSC) e
// metas/KPIs. O diagnóstico AUTOMÁTICO, a FOFA sugerida por IA, o desdobramento mês a mês das metas, a criação
// automática de iniciativas no plano de ação e a edição de participantes/encontros dependem de uma próxima fatia
// do banco — cada ponto diz isso na tela, sem fingir que funciona (RD-98/estado honesto).
// RD-106: casco PaginaPremium + tokens --ps-*, sem hex nem emoji como ícone. RD-95: "?" em todo campo.
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import {
  Target, CheckCircle2, Circle, Clock, Compass, LineChart, ListChecks,
  Map as MapIcon, Sparkles, Users, CalendarDays, FileText, Presentation, X, Plus, Trash2,
  Lock, RefreshCw, TrendingUp, TrendingDown, Minus, ArrowUpRight, ExternalLink, BarChart3,
  BookOpen, ArrowRight, Save, ClipboardList,
} from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { EstadoVazio, ErroAmigavel, Esqueleto } from '@/components/comum/EstadosTela'
import { ConteudoEmBreve } from '@/components/comum/EmBreveTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { ROTEIRO, ENCONTROS, roteiroDa, proximaEtapa, type RoteiroEtapa } from '@/lib/planejamento/metodo'

// A ajuda "?" foi semeada (migration da fundação) na rota compartilhada; aponte sempre para ela, monte onde montar.
const AJUDA_ROTA = '/dashboard/_compartilhado/planejamento'
const ANO_CICLO = 2027

type Quadrante = 'forca' | 'fraqueza' | 'oportunidade' | 'ameaca'
type Perspectiva = 'financeira' | 'clientes' | 'processos' | 'pessoas'

type Ciclo = { id: string; company_id: string; nome: string; ano_base: number; horizonte_ini: number | null; horizonte_fim: number | null; plugin: string | null; status: string; versao: number }
type Etapa = { etapa: number; status: 'nao_iniciada' | 'em_andamento' | 'concluida'; observacao: string | null }
type Participante = { id: string; user_id: string | null; papel: string; etapas: number[] | null; nome: string | null }
type Identidade = { missao: string | null; visao: string | null; visao_prazo: string | null; valores: string[] | null; proposta_valor: unknown }
type Swot = { id: string; quadrante: Quadrante; texto: string; evidencia: unknown; origem: string; status: string; prioridade: number | null; ordem: number | null }
type Ambiente = { id: string; dimensao: string; fator: string; impacto: number | null; probabilidade: number | null; tendencia: string | null; observacao: string | null }
type Objetivo = { id: string; perspectiva: Perspectiva; codigo: string | null; titulo: string; descricao: string | null; ordem: number | null }
type Relacao = { de: string; para: string }
type Kpi = { id: string; objetivo_id: string; indicador_id: string | null; linha_base: number | null; meta_ano: number | null; sentido: string | null; peso: number | null; sazonalidade: string | null }
type Encontro = { id: string; reuniao_id: string | null; etapas: number[] | null }
type CicloLer = {
  ok: boolean; erro?: string
  pode_editar: boolean; pode_aprovar: boolean; pode_financeiro: boolean
  ciclo: Ciclo | null; etapas: Etapa[]; participantes: Participante[]
  identidade: Identidade | null; diagnostico: unknown
  swot: Swot[]; ambiente: Ambiente[]; objetivos: Objetivo[]; relacoes: Relacao[]; kpis: Kpi[]; encontros: Encontro[]
}

// ---- diagnóstico automático (fn_pe_diagnostico_gerar/ler) ----
type SeriePonto = { mes: string; valor: number | null }
type Bloco = {
  chave: string; titulo: string; fonte?: string | null; unidade?: string | null
  serie: SeriePonto[]; total: number | null; media: number | null; variacao: number | null
  dado_ate?: string | null; melhor_mes?: string | null; pior_mes?: string | null
  status: string; leitura: string; restrito?: string | null
  ano_anterior?: { total: number | null; variacao: number | null } | null
}
type DiagResult = { ok?: boolean; erro?: string; periodo_de?: string; periodo_ate?: string; gerado_em?: string; blocos?: Bloco[] }

const JORNADA: { n: number; titulo: string; fase: 1 | 2 | 3; pronta: boolean }[] = [
  { n: 0, titulo: 'Preparar o ciclo', fase: 1, pronta: true },
  { n: 1, titulo: 'Diagnóstico e FOFA', fase: 1, pronta: true },
  { n: 2, titulo: 'Identidade', fase: 1, pronta: true },
  { n: 3, titulo: 'Mapa estratégico', fase: 1, pronta: true },
  { n: 4, titulo: 'Metas e KPIs', fase: 1, pronta: true },
  { n: 5, titulo: 'Premissas e cenários', fase: 2, pronta: false },
  { n: 6, titulo: 'Plano de volumes (S&OP)', fase: 2, pronta: false },
  { n: 7, titulo: 'Capacidade × necessidade', fase: 2, pronta: false },
  { n: 8, titulo: 'Pessoas', fase: 2, pronta: false },
  { n: 9, titulo: 'Investimentos (CAPEX)', fase: 3, pronta: false },
  { n: 10, titulo: 'Orçamento', fase: 3, pronta: false },
  { n: 11, titulo: 'Plano de ação', fase: 1, pronta: true },
  { n: 12, titulo: 'Aprovar e acompanhar', fase: 3, pronta: false },
]
const QUADRANTES: { id: Quadrante; rotulo: string }[] = [
  { id: 'forca', rotulo: 'Forças' }, { id: 'fraqueza', rotulo: 'Fraquezas' },
  { id: 'oportunidade', rotulo: 'Oportunidades' }, { id: 'ameaca', rotulo: 'Ameaças' },
]
const PERSPECTIVAS: { id: Perspectiva; rotulo: string }[] = [
  { id: 'financeira', rotulo: 'Financeira' }, { id: 'clientes', rotulo: 'Clientes' },
  { id: 'processos', rotulo: 'Processos' }, { id: 'pessoas', rotulo: 'Pessoas' },
]
const DIMENSOES = ['politico', 'economico', 'social', 'tecnologico', 'ambiental', 'legal', 'mercado', 'concorrencia', 'fornecedores']
// As três fases da jornada (RD-96): Estratégia (onde estamos / aonde ir), Operação (como produzir) e Finanças (quanto custa / aprovar).
const FASES: { id: 1 | 2 | 3; rotulo: string; descricao: string }[] = [
  { id: 1, rotulo: 'Estratégia', descricao: 'Onde estamos e aonde queremos chegar' },
  { id: 2, rotulo: 'Operação', descricao: 'Como vamos produzir e entregar' },
  { id: 3, rotulo: 'Finanças', descricao: 'Quanto custa, quanto rende e aprovar' },
]
const PAPEL_ROTULO: Record<string, string> = { decide: 'Decide', preenche: 'Preenche', facilita: 'Facilita', consulta: 'Consulta' }

// ---- estilos (tokens --ps-*, sem hex cravado) ----
const cartao: CSSProperties = { background: 'var(--ps-superficie, #fff)', border: '1px solid var(--ps-borda, #ECE7E1)', borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-4, 20px)' }
const titSecao: CSSProperties = { fontFamily: 'var(--ps-font-title), system-ui, sans-serif', fontSize: 'var(--ps-fs-lg, 18px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)', margin: 0 }
const suave: CSSProperties = { fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)' }
const rotuloCampo: CSSProperties = { display: 'flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)', marginBottom: 4 }
const inputBase: CSSProperties = { width: '100%', borderRadius: 'var(--ps-raio-campo, 8px)', border: '1px solid var(--ps-borda, #ECE7E1)', background: 'var(--ps-fundo, #fff)', padding: '8px 10px', fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto, #2A1E16)' }
const botaoPrim: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, borderRadius: 'var(--ps-raio-botao, 10px)', border: 'none', background: 'var(--ps-destaque, #C8941A)', color: '#fff', padding: '8px 14px', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, cursor: 'pointer' }
const botaoSec: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, borderRadius: 'var(--ps-raio-botao, 10px)', border: '1px solid var(--ps-borda, #ECE7E1)', background: 'transparent', color: 'var(--ps-texto, #2A1E16)', padding: '7px 13px', fontSize: 'var(--ps-fs-sm, 14px)', cursor: 'pointer' }

// Invólucro de campo: RD-95 — rótulo + "?" + o controle. O "?" fica coberto para o gate (chave no <Campo>).
function Campo({ chave, rotulo, children }: { chave: string; rotulo: string; children: ReactNode }) {
  return (
    <label style={{ display: 'block' }}>
      <span style={rotuloCampo}>{rotulo}<AjudaCampo chave={chave} rota={AJUDA_ROTA} /></span>
      {children}
    </label>
  )
}

// ---- diagnóstico: formatação e microvisuais (espelha fn__pe_fmt do banco; só leitura, sem IA) ----
function fmtNum(v: number | null | undefined, u?: string | null): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '—'
  const n = Number(v)
  const br = (x: number, d = 0) => x.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })
  switch (u) {
    case 'rs': return 'R$ ' + br(Math.round(n))
    case 'pct': return br(n, 1) + '%'
    case 'kg': return br(Math.round(n)) + ' kg'
    case 'cab': return br(Math.round(n)) + ' cab'
    default: return br(Math.round(n))
  }
}
function fmtData(s?: string | null): string {
  if (!s) return '—'
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(String(s))
  if (!m) return String(s)
  return m[3] ? `${m[3]}/${m[2]}/${m[1]}` : `${m[2]}/${m[1]}`
}
// Headline: taxas (%) mostram a média do período; volumes e valores mostram o acumulado de 12 meses.
function headline(b: Bloco): { valor: number | null; legenda: string } {
  if (b.unidade === 'pct') return { valor: b.media, legenda: 'média no período' }
  return { valor: b.total, legenda: '12 meses' }
}
function Sparkline({ serie }: { serie: SeriePonto[] }) {
  const vals = serie.map((p) => Number(p.valor) || 0)
  if (vals.length < 2) return null
  const max = Math.max(...vals), min = Math.min(...vals), rng = max - min || 1
  const W = 132, H = 34, pad = 2
  const pts = vals.map((v, i) => `${pad + (i / (vals.length - 1)) * (W - 2 * pad)},${H - pad - ((v - min) / rng) * (H - 2 * pad)}`).join(' ')
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden style={{ display: 'block' }}>
      <polyline points={pts} fill="none" stroke="var(--ps-destaque, #C8941A)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
// Verde/amarelo/vermelho só pelo semáforo (RD-106); seta neutra quando a variação é ~0.
function Variacao({ v }: { v: number | null }) {
  if (v === null || v === undefined) return null
  const Icone = v > 0.5 ? TrendingUp : v < -0.5 ? TrendingDown : Minus
  const cor = v > 0.5 ? 'var(--ps-semaforo-verde, #2E7D32)' : v < -0.5 ? 'var(--ps-semaforo-vermelho, #C0392B)' : 'var(--ps-texto-suave, #6B5D50)'
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: cor, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600 }}>
      <Icone size={15} />{v > 0 ? '+' : ''}{fmtNum(v, 'pct')}
      <span style={{ ...suave, fontWeight: 400 }}>vs. 6 meses anteriores</span>
    </span>
  )
}
// Para blocos sem dado, um atalho para onde o número nasce (só rotas que já existem).
const LINK_FONTE: Record<string, { rotulo: string; href: string }> = {
  producao: { rotulo: 'Abrir o BI da planta', href: '/dashboard/industrial/bi-planta' },
}

export default function PlanejamentoView() {
  const { companyIds, selInfo } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [dados, setDados] = useState<CicloLer | null>(null)
  const [etapaAtiva, setEtapaAtiva] = useState(0)
  const [reuniao, setReuniao] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [diag, setDiag] = useState<DiagResult | null>(null)
  const [diagCarregando, setDiagCarregando] = useState(false)
  const [grafico, setGrafico] = useState<Bloco | null>(null)
  const [fofaDraft, setFofaDraft] = useState<{ quadrante: Quadrante; texto: string; evidencia: unknown } | null>(null)
  const [metodoEtapa, setMetodoEtapa] = useState<number | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) { setCarregando(false); return }
    setCarregando(true); setErro(null)
    // Descobre o ciclo da empresa (RLS por empresa permite SELECT direto; escrita é só por RPC).
    const { data: ciclos, error: e1 } = await supabase
      .from('pe_ciclo').select('id').eq('company_id', empresa).order('ano_base', { ascending: false }).limit(1)
    if (e1) { setErro(e1.message); setCarregando(false); return }
    if (!ciclos || ciclos.length === 0) { setDados(null); setCarregando(false); return }
    const { data, error } = await supabase.rpc('fn_pe_ciclo_ler', { p_ciclo_id: (ciclos[0] as { id: string }).id })
    if (error) { setErro(error.message); setCarregando(false); return }
    const d = data as CicloLer
    if (!d?.ok) { setErro(d?.erro === 'sem_permissao' ? 'Você não participa deste planejamento.' : (d?.erro ?? 'Não foi possível abrir o ciclo.')); setCarregando(false); return }
    setDados(d); setCarregando(false)
  }, [empresa])
  useEffect(() => { void carregar() }, [carregar])

  // Diagnóstico automático: lê o último retrato (gera na hora se o ciclo ainda não tem um).
  const cicloIdAtivo = dados?.ciclo?.id ?? null
  useEffect(() => {
    let vivo = true
    if (!cicloIdAtivo) { setDiag(null); return }
    setDiagCarregando(true)
    void supabase.rpc('fn_pe_diagnostico_ler', { p_ciclo_id: cicloIdAtivo }).then(({ data, error }) => {
      if (!vivo) return
      setDiagCarregando(false)
      if (!error && data) setDiag(data as DiagResult)
    })
    return () => { vivo = false }
  }, [cicloIdAtivo])

  const cicloId = dados?.ciclo?.id ?? null
  const podeEditar = !!dados?.pode_editar
  const statusEtapa = (n: number) => dados?.etapas.find((e) => e.etapa === n)?.status ?? 'nao_iniciada'

  async function rpc(nome: string, args: Record<string, unknown>, okMsg: string) {
    if (!cicloId) return
    setSalvando(true); setErro(null); setMsg(null)
    const { data, error } = await supabase.rpc(nome, args)
    setSalvando(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error) { setErro(error.message); return }
    if (r && r.ok === false) { setErro(r.erro ?? 'Não foi possível salvar.'); return }
    setMsg(okMsg); await carregar()
  }

  // Recalcula os números de 12 meses na hora (reusa os BIs no banco; respeita o papel de quem pede).
  async function atualizarDiagnostico() {
    if (!cicloId) return
    setDiagCarregando(true); setErro(null); setMsg(null)
    const { data, error } = await supabase.rpc('fn_pe_diagnostico_gerar', { p_ciclo_id: cicloId })
    setDiagCarregando(false)
    if (error) { setErro(error.message); return }
    const r = data as DiagResult
    if (r && r.ok === false) { setErro(r.erro === 'sem_permissao' ? 'Você não participa deste planejamento.' : (r.erro ?? 'Não foi possível atualizar os números.')); return }
    setDiag(r); setMsg('Números atualizados.')
  }

  // Transforma um bloco do diagnóstico num ponto da FOFA, com a evidência e o quadrante sugerido (editável).
  function virarFofa(b: Bloco) {
    const h = headline(b)
    const sugestao: Quadrante = (b.variacao ?? 0) >= 0 ? 'forca' : 'fraqueza'
    const parte = b.variacao !== null && b.variacao !== undefined ? ` (${b.variacao > 0 ? '+' : ''}${fmtNum(b.variacao, 'pct')} vs. 6 meses)` : ''
    setFofaDraft({
      quadrante: sugestao,
      texto: `${b.titulo}: ${fmtNum(h.valor, b.unidade)}${parte}`,
      evidencia: { origem: 'diagnostico', bloco: b.chave, total: b.total, media: b.media, variacao: b.variacao, dado_ate: b.dado_ate ?? null, fonte: b.fonte ?? null },
    })
  }
  async function salvarFofa() {
    if (!fofaDraft || !cicloId) return
    if (!fofaDraft.texto.trim()) { setErro('Escreva o ponto da FOFA.'); return }
    await rpc('fn_pe_swot_salvar', { p_ciclo_id: cicloId, p_item: { quadrante: fofaDraft.quadrante, texto: fofaDraft.texto.trim(), evidencia: fofaDraft.evidencia, origem: 'diagnostico', status: 'aceito' } }, 'Ponto da FOFA criado a partir do diagnóstico.')
    setFofaDraft(null)
  }

  // Grava as anotações da reunião na etapa (fn_pe_etapa_anotar → pe_etapa.observacao). rpc() recarrega o ciclo.
  async function anotarEtapa(etapa: number, texto: string) {
    await rpc('fn_pe_etapa_anotar', { p_ciclo_id: cicloId, p_etapa: etapa, p_texto: texto }, 'Anotações da reunião salvas.')
  }

  // Marca a etapa como concluída. O mínimo de cada etapa é conferido no banco (fn_pe_etapa_concluir);
  // o detalhe do que falta volta em pt-BR e aparece como aviso.
  async function concluirEtapa(etapa: number) {
    if (!cicloId) return
    setSalvando(true); setErro(null); setMsg(null)
    const { data, error } = await supabase.rpc('fn_pe_etapa_concluir', { p_ciclo_id: cicloId, p_etapa: etapa })
    setSalvando(false)
    const r = data as { ok?: boolean; erro?: string; detalhe?: string } | null
    if (error) { setErro(error.message); return }
    if (r && r.ok === false) { setErro(r.detalhe ?? (r.erro === 'sem_permissao' ? 'Você não pode concluir etapas deste ciclo.' : (r.erro ?? 'Não foi possível concluir a etapa.'))); return }
    setMsg('Etapa concluída.'); await carregar()
  }

  async function criarCiclo() {
    if (!empresa) return
    setSalvando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_pe_ciclo_criar', { p_company_id: empresa, p_ano: ANO_CICLO })
    setSalvando(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error) { setErro(error.message); return }
    if (r && r.ok === false) { setErro(r.erro ?? 'Não foi possível criar o ciclo.'); return }
    setMsg('Ciclo 2027 criado. Comece pela etapa Preparar.'); setEtapaAtiva(0); await carregar()
  }

  // ---------- estados de borda ----------
  if (!empresa) return <PaginaPremium titulo="Planejamento estratégico"><div style={suave}>Selecione uma empresa para abrir o planejamento.</div></PaginaPremium>
  if (carregando) return <PaginaPremium titulo="Planejamento estratégico" ajudaChave="pe.ciclo.nome"><Esqueleto linhas={6} /></PaginaPremium>
  if (erro && !dados) return <PaginaPremium titulo="Planejamento estratégico"><ErroAmigavel descricao={erro} aoTentar={() => void carregar()} /></PaginaPremium>

  if (!dados || !dados.ciclo) {
    return (
      <PaginaPremium titulo="Planejamento estratégico" subtitulo="Do diagnóstico ao orçamento, com os números reais da empresa já carregados." ajudaChave="pe.ciclo.nome">
        <EstadoVazio
          icone={<Target size={28} />}
          titulo="Comece o planejamento de 2027"
          descricao="Uma jornada guiada: onde estamos, aonde queremos chegar e como vamos chegar. O ciclo nasce com você como responsável (decide); depois você convida a equipe e marca os encontros."
          acao={<button style={botaoPrim} onClick={() => void criarCiclo()} disabled={salvando}><Plus size={16} />Começar o planejamento de 2027</button>}
        />
      </PaginaPremium>
    )
  }

  const c = dados.ciclo
  const jornadaAtual = JORNADA.find((j) => j.n === etapaAtiva)!

  const cabecalho = (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-2, 12px)', alignItems: 'center' }}>
      <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', ...suave }}>
        <b style={{ color: 'var(--ps-texto, #2A1E16)' }}>{c.nome}</b> · {c.status} · v{c.versao}
      </div>
      <button style={botaoSec} onClick={() => setMetodoEtapa(etapaAtiva)}><BookOpen size={16} />Como fazer esta etapa</button>
      <button style={botaoSec} onClick={() => setReuniao(true)}><Presentation size={16} />Apresentar (modo reunião)</button>
      <button style={botaoSec} onClick={cadernoPdf}><FileText size={16} />Caderno do planejamento</button>
    </div>
  )

  return (
    <PaginaPremium titulo="Planejamento estratégico" subtitulo="Onde estamos · Aonde queremos chegar · Como vamos chegar" ajudaChave="pe.ciclo.nome" acaoPrincipal={cabecalho}>
      {erro && <div role="alert" style={{ ...cartao, borderColor: 'var(--ps-semaforo-vermelho, #C0392B)', marginBottom: 12 }}>{erro}</div>}
      {msg && <div style={{ ...cartao, borderColor: 'var(--ps-semaforo-verde, #2E7D32)', marginBottom: 12, ...suave }}>{msg}</div>}

      <CicloResumo />
      <ProximoPasso />

      {/* Jornada em 3 fases (Estratégia · Operação · Finanças) */}
      <nav aria-label="Etapas do planejamento" style={{ display: 'grid', gap: 'var(--ps-space-3, 16px)', marginBottom: 'var(--ps-space-4, 20px)' }}>
        {FASES.map((fase) => (
          <div key={fase.id}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
              <span style={{ fontWeight: 700, color: 'var(--ps-texto, #2A1E16)', fontSize: 'var(--ps-fs-sm, 14px)' }}>{fase.rotulo}</span>
              <span style={{ ...suave, fontSize: 'var(--ps-fs-xs, 13px)' }}>{fase.descricao}</span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {JORNADA.filter((j) => j.fase === fase.id).map((j) => {
                const st = statusEtapa(j.n)
                const ativo = j.n === etapaAtiva
                const Icone = st === 'concluida' ? CheckCircle2 : st === 'em_andamento' ? Clock : Circle
                return (
                  <button key={j.n} type="button" onClick={() => setEtapaAtiva(j.n)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, borderRadius: 'var(--ps-raio-pilula, 999px)', padding: '6px 12px', fontSize: 'var(--ps-fs-xs, 13px)', cursor: 'pointer',
                      border: `1px solid ${ativo ? 'var(--ps-destaque, #C8941A)' : st === 'concluida' ? 'var(--ps-semaforo-verde, #2E7D32)' : 'var(--ps-borda, #ECE7E1)'}`,
                      background: ativo ? 'var(--ps-destaque, #C8941A)' : 'var(--ps-superficie, #fff)',
                      color: ativo ? '#fff' : st === 'concluida' ? 'var(--ps-semaforo-verde, #2E7D32)' : j.pronta ? 'var(--ps-texto, #2A1E16)' : 'var(--ps-texto-suave, #6B5D50)' }}>
                    <Icone size={14} />{j.n}. {j.titulo}{!j.pronta && <span style={{ fontSize: 'var(--ps-fs-xs, 13px)', opacity: 0.8 }}> · roteiro</span>}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </nav>

      <section style={cartao}>
        <Painel n={etapaAtiva} />
        <ConcluirEtapa n={etapaAtiva} />
      </section>

      {reuniao && (
        <div role="dialog" aria-label="Modo reunião" style={{ position: 'fixed', inset: 0, background: 'var(--ps-fundo, #fff)', zIndex: 50, padding: 'var(--ps-space-5, 24px)', overflow: 'auto' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <div style={{ fontSize: 'var(--ps-fs-xl, 24px)', fontWeight: 700, color: 'var(--ps-texto, #2A1E16)' }}>{jornadaAtual.n}. {jornadaAtual.titulo}</div>
            <button style={botaoSec} onClick={() => setReuniao(false)}><X size={16} />Sair</button>
          </div>
          <div style={{ fontSize: 'var(--ps-fs-lg, 18px)' }}><Painel n={etapaAtiva} /></div>
        </div>
      )}

      {grafico && <GraficoBloco b={grafico} aoFechar={() => setGrafico(null)} />}

      <DrawerMetodo />

      {fofaDraft && (
        <div role="dialog" aria-label="Virar ponto da FOFA" style={{ position: 'fixed', inset: 0, background: 'rgba(42,30,22,.45)', zIndex: 60, display: 'grid', placeItems: 'center', padding: 16 }}>
          <div style={{ ...cartao, maxWidth: 520, width: '100%', display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={titSecao}>Virar ponto da FOFA</h2>
              <button style={{ ...botaoSec, border: 'none' }} onClick={() => setFofaDraft(null)}><X size={16} /></button>
            </div>
            <p style={suave}>Sai do diagnóstico com a evidência anexada. Ajuste o quadrante e o texto antes de salvar.</p>
            <Campo chave="pe.swot.quadrante" rotulo="Quadrante">
              <select style={inputBase} value={fofaDraft.quadrante} onChange={(e) => setFofaDraft({ ...fofaDraft, quadrante: e.target.value as Quadrante })}>
                {QUADRANTES.map((qd) => <option key={qd.id} value={qd.id}>{qd.rotulo}</option>)}
              </select>
            </Campo>
            <Campo chave="pe.swot.texto" rotulo="Ponto">
              <textarea style={{ ...inputBase, minHeight: 64 }} value={fofaDraft.texto} onChange={(e) => setFofaDraft({ ...fofaDraft, texto: e.target.value })} />
            </Campo>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button style={botaoSec} onClick={() => setFofaDraft(null)}>Cancelar</button>
              <button style={botaoPrim} onClick={() => void salvarFofa()} disabled={salvando}><Plus size={16} />Salvar na FOFA</button>
            </div>
          </div>
        </div>
      )}
    </PaginaPremium>
  )

  // Gráfico grande de um bloco (modo reunião): barras mês a mês, sem lib extra.
  function GraficoBloco({ b, aoFechar }: { b: Bloco; aoFechar: () => void }) {
    const vals = b.serie.map((p) => Number(p.valor) || 0)
    const max = Math.max(...vals, 0) || 1
    const W = 760, H = 320, padL = 8, padB = 44, padT = 8
    const n = Math.max(vals.length, 1)
    const bw = (W - padL * 2) / n
    return (
      <div role="dialog" aria-label={`Gráfico de ${b.titulo}`} style={{ position: 'fixed', inset: 0, background: 'var(--ps-fundo, #fff)', zIndex: 60, padding: 'var(--ps-space-5, 24px)', overflow: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
          <div>
            <div style={{ fontSize: 'var(--ps-fs-xl, 24px)', fontWeight: 700, color: 'var(--ps-texto, #2A1E16)' }}>{b.titulo}</div>
            <div style={suave}>{headline(b).valor !== null ? `${fmtNum(headline(b).valor, b.unidade)} · ${headline(b).legenda}` : ''}{b.fonte ? ` · fonte: ${b.fonte}` : ''} · dado até {fmtData(b.dado_ate)}</div>
          </div>
          <button style={botaoSec} onClick={aoFechar}><X size={16} />Fechar</button>
        </div>
        <div style={{ ...cartao, overflowX: 'auto' }}>
          <svg width="100%" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Série mensal de ${b.titulo}`} style={{ minWidth: 520, maxWidth: W }}>
            {vals.map((v, i) => {
              const bh = ((H - padB - padT) * v) / max
              const x = padL + i * bw
              const mes = b.serie[i]?.mes ?? ''
              const rot = /^(\d{4})-(\d{2})/.exec(mes)
              return (
                <g key={i}>
                  <rect x={x + bw * 0.12} y={H - padB - bh} width={bw * 0.76} height={Math.max(bh, 0)} rx={3} fill="var(--ps-destaque, #C8941A)" />
                  <text x={x + bw / 2} y={H - padB + 16} textAnchor="middle" fontSize={11} fill="var(--ps-texto-suave, #6B5D50)">{rot ? `${rot[2]}/${rot[1].slice(2)}` : ''}</text>
                </g>
              )
            })}
          </svg>
          <div style={{ ...suave, marginTop: 8 }}><BarChart3 size={14} style={{ verticalAlign: 'text-bottom', marginRight: 4 }} />{b.leitura}</div>
        </div>
      </div>
    )
  }

  // =================== PAINÉIS POR ETAPA ===================
  function Painel({ n }: { n: number }) {
    switch (n) {
      case 0: return <EtapaPreparar />
      case 1: return <EtapaDiagnostico />
      case 2: return <EtapaIdentidade />
      case 3: return <EtapaMapa />
      case 4: return <EtapaMetas />
      case 11: return <EtapaPlanoAcao />
      default: return <RoteiroPainel n={n} />
    }
  }

  function EtapaPreparar() {
    const parts = dados!.participantes
    return (
      <div style={{ display: 'grid', gap: 'var(--ps-space-4, 20px)' }}>
        <div><h2 style={titSecao}><Users size={18} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />Equipe e papéis</h2>
          <p style={suave}>Quem decide, quem preenche, quem facilita e quem consulta. O criador do ciclo já entra como <b>decide</b>.</p>
          <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0', display: 'grid', gap: 6 }}>
            {parts.length === 0 && <li style={suave}>Nenhum participante ainda.</li>}
            {parts.map((p) => (
              <li key={p.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)' }}>
                <span style={{ borderRadius: 'var(--ps-raio-pilula, 999px)', border: '1px solid var(--ps-borda, #ECE7E1)', padding: '2px 10px' }}>{PAPEL_ROTULO[p.papel] ?? p.papel}</span>
                <span>{p.nome ?? 'Usuário'}</span>
              </li>
            ))}
          </ul>
        </div>
        <div><h2 style={titSecao}><CalendarDays size={18} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />Encontros</h2>
          <p style={suave}>Cada encontro vira uma reunião no plano de ação (pauta, ata e ações), ligada às etapas escolhidas.</p>
          <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0', display: 'grid', gap: 6 }}>
            {dados!.encontros.length === 0 && <li style={suave}>Nenhum encontro marcado.</li>}
            {dados!.encontros.map((en) => <li key={en.id} style={{ fontSize: 'var(--ps-fs-sm, 14px)' }}>Encontro · etapas {(en.etapas ?? []).join(', ') || '—'}</li>)}
          </ul>
        </div>
        <ConteudoEmBreve
          icone={Users}
          resumo="Convidar participantes e marcar os encontros direto daqui entra na próxima fatia do banco do planejamento."
          previsao="Fase 1 · parte 2 do banco"
          vaiExistir={['Convidar a equipe e definir papéis e etapas de cada um', 'Marcar o encontro, que cria a reunião no plano de ação com a pauta pré-montada']}
          hoje={[{ rotulo: 'Abrir o plano de ação', descricao: 'Criar a reunião e a pauta manualmente por enquanto', href: '/dashboard/_compartilhado/plano-acao' }]}
        />
      </div>
    )
  }

  function EtapaDiagnostico() {
    return (
      <div style={{ display: 'grid', gap: 'var(--ps-space-5, 24px)' }}>
        <Diagnostico12Meses />
        <EditorSwot />
        <EditorAmbiente />
      </div>
    )
  }

  // "Onde estamos — os últimos 12 meses": os números reais da empresa, prontos para a reunião.
  function Diagnostico12Meses() {
    const blocos = diag?.blocos ?? []
    const temRetrato = diag?.ok !== false && blocos.length > 0
    return (
      <div style={{ display: 'grid', gap: 'var(--ps-space-3, 16px)' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-2, 12px)', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <h2 style={titSecao}>
              <LineChart size={18} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              Onde estamos — os últimos 12 meses
              <AjudaCampo chave="pe.diagnostico.painel" rota={AJUDA_ROTA} />
            </h2>
            <p style={{ ...suave, margin: '4px 0 0' }}>
              {temRetrato
                ? <>Os números reais da empresa, mês a mês. Toque num cartão para ver o gráfico grande.{diag?.periodo_de && diag?.periodo_ate ? ` Período: ${fmtData(diag.periodo_de)} a ${fmtData(diag.periodo_ate)}.` : ''}</>
                : 'Gere o retrato dos últimos 12 meses com os números reais da empresa — sem começar em planilha branca.'}
            </p>
          </div>
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            <button style={botaoSec} onClick={() => void atualizarDiagnostico()} disabled={diagCarregando}>
              <RefreshCw size={15} />{diagCarregando ? 'Atualizando…' : temRetrato ? 'Atualizar números' : 'Gerar os números'}
            </button>
            <AjudaCampo chave="pe.diagnostico.atualizar" rota={AJUDA_ROTA} />
          </span>
        </div>

        {diagCarregando && !temRetrato && <Esqueleto linhas={3} />}
        {!diagCarregando && !temRetrato && (
          <EstadoVazio
            icone={<LineChart size={26} />}
            titulo="Ainda não geramos o retrato de 12 meses"
            descricao="Clique em “Gerar os números” para trazer receita, produção, pessoas e mais, já com a variação e o 'dado até'. Nada é digitado à mão."
          />
        )}

        {temRetrato && (
          <div style={{ display: 'grid', gap: 'var(--ps-space-3, 16px)', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
            {blocos.map((b) => <CartaoBloco key={b.chave} b={b} />)}
          </div>
        )}
        {temRetrato && diag?.gerado_em && (
          <p style={{ ...suave, fontSize: 'var(--ps-fs-xs, 13px)', margin: 0 }}>Retrato gerado em {fmtData(diag.gerado_em)}. Os blocos restritos só aparecem para quem decide (direção).</p>
        )}
      </div>
    )
  }

  function CartaoBloco({ b }: { b: Bloco }) {
    const restrito = b.status === 'restrito'
    const semDado = b.status === 'sem_dado'
    const parcial = b.status === 'parcial'
    const h = headline(b)
    const link = LINK_FONTE[b.chave]
    const clicavel = !restrito && !semDado
    return (
      <div style={{ ...cartao, padding: 'var(--ps-space-3, 16px)', display: 'grid', gap: 8, alignContent: 'start', opacity: restrito || semDado ? 0.92 : 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontWeight: 600, color: 'var(--ps-texto, #2A1E16)', fontSize: 'var(--ps-fs-sm, 14px)' }}>{b.titulo}</span>
          {restrito && <Lock size={14} style={{ color: 'var(--ps-texto-suave, #6B5D50)' }} aria-label="Restrito à direção" />}
        </div>

        {restrito && <div style={{ ...suave }}>Restrito à direção. Peça a quem decide para abrir o planejamento.</div>}

        {semDado && (
          <div style={{ display: 'grid', gap: 6 }}>
            <div style={{ ...suave }}>{b.leitura || 'Sem dado no período para este bloco.'}</div>
            {link && <a href={link.href} style={{ ...botaoSec, textDecoration: 'none', width: 'fit-content' }}><ExternalLink size={14} />{link.rotulo}</a>}
          </div>
        )}

        {clicavel && (
          <button type="button" onClick={() => setGrafico(b)} aria-label={`Ver o gráfico de ${b.titulo}`}
            style={{ display: 'grid', gap: 6, textAlign: 'left', border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontFamily: 'var(--ps-font-title), system-ui, sans-serif', fontSize: 'var(--ps-fs-xl, 24px)', fontWeight: 700, color: 'var(--ps-texto, #2A1E16)' }}>{fmtNum(h.valor, b.unidade)}</span>
              <Sparkline serie={b.serie} />
            </div>
            <div style={{ ...suave, fontSize: 'var(--ps-fs-xs, 13px)' }}>{h.legenda}{b.unidade !== 'pct' && b.media !== null ? ` · média/mês ${fmtNum(b.media, b.unidade)}` : ''}</div>
            <Variacao v={b.variacao} />
          </button>
        )}

        {clicavel && b.leitura && <div style={{ ...suave }}>{b.leitura}</div>}

        <div style={{ ...suave, fontSize: 'var(--ps-fs-xs, 13px)', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          {!restrito && <span>dado até {fmtData(b.dado_ate)}</span>}
          {b.fonte && <span>· fonte: {b.fonte}</span>}
          {parcial && <span style={{ color: 'var(--ps-semaforo-amarelo, #B8860B)' }}>· parcial</span>}
        </div>

        {clicavel && podeEditar && (
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            <button style={{ ...botaoSec, padding: '5px 10px', fontSize: 'var(--ps-fs-xs, 13px)' }} onClick={() => virarFofa(b)}>
              <ArrowUpRight size={14} />Virar ponto da FOFA
            </button>
            <AjudaCampo chave="pe.diagnostico.virar_fofa" rota={AJUDA_ROTA} />
          </span>
        )}
      </div>
    )
  }

  function EditorSwot() {
    const [q, setQ] = useState<Quadrante>('forca')
    const [texto, setTexto] = useState('')
    async function add() {
      if (!texto.trim()) { setErro('Escreva o ponto da FOFA.'); return }
      await rpc('fn_pe_swot_salvar', { p_ciclo_id: cicloId, p_item: { quadrante: q, texto: texto.trim(), origem: 'equipe', status: 'aceito' } }, 'Ponto da FOFA adicionado.')
      setTexto('')
    }
    return (
      <div>
        <h2 style={titSecao}>FOFA — forças, fraquezas, oportunidades e ameaças</h2>
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', marginTop: 8 }}>
          {QUADRANTES.map((qd) => (
            <div key={qd.id} style={{ ...cartao, padding: 'var(--ps-space-3, 16px)' }}>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>{qd.rotulo}</div>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 4 }}>
                {dados!.swot.filter((s) => s.quadrante === qd.id).map((s) => (
                  <li key={s.id} style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: s.status === 'sugerido' ? 'var(--ps-texto-suave, #6B5D50)' : 'var(--ps-texto, #2A1E16)' }}>• {s.texto}</li>
                ))}
                {dados!.swot.filter((s) => s.quadrante === qd.id).length === 0 && <li style={suave}>—</li>}
              </ul>
            </div>
          ))}
        </div>
        {podeEditar && (
          <div style={{ display: 'grid', gap: 10, gridTemplateColumns: '180px 1fr auto', alignItems: 'end', marginTop: 12 }}>
            <Campo chave="pe.swot.quadrante" rotulo="Quadrante">
              <select style={inputBase} value={q} onChange={(e) => setQ(e.target.value as Quadrante)}>
                {QUADRANTES.map((qd) => <option key={qd.id} value={qd.id}>{qd.rotulo}</option>)}
              </select>
            </Campo>
            <Campo chave="pe.swot.texto" rotulo="Ponto">
              <input style={inputBase} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Ex.: Concentração alta nos 10 maiores clientes" />
            </Campo>
            <button style={botaoPrim} onClick={() => void add()} disabled={salvando}><Plus size={16} />Adicionar</button>
          </div>
        )}
      </div>
    )
  }

  function EditorAmbiente() {
    const [f, setF] = useState({ dimensao: 'economico', fator: '', impacto: '0', probabilidade: '2' })
    async function add() {
      if (!f.fator.trim()) { setErro('Descreva o fator do ambiente.'); return }
      await rpc('fn_pe_ambiente_salvar', { p_ciclo_id: cicloId, p_item: { dimensao: f.dimensao, fator: f.fator.trim(), impacto: Number(f.impacto), probabilidade: Number(f.probabilidade) } }, 'Fator do ambiente adicionado.')
      setF({ ...f, fator: '' })
    }
    return (
      <div>
        <h2 style={titSecao}><Compass size={18} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />Ambiente externo</h2>
        <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0', display: 'grid', gap: 4 }}>
          {dados!.ambiente.length === 0 && <li style={suave}>Nenhum fator externo ainda.</li>}
          {dados!.ambiente.map((a) => <li key={a.id} style={{ fontSize: 'var(--ps-fs-sm, 14px)' }}><b>{a.dimensao}</b> · {a.fator} · impacto {a.impacto} · probabilidade {a.probabilidade}</li>)}
        </ul>
        {podeEditar && (
          <div style={{ display: 'grid', gap: 10, gridTemplateColumns: '160px 1fr 120px 120px auto', alignItems: 'end' }}>
            <Campo chave="pe.ambiente.dimensao" rotulo="Dimensão">
              <select style={inputBase} value={f.dimensao} onChange={(e) => setF({ ...f, dimensao: e.target.value })}>{DIMENSOES.map((d) => <option key={d} value={d}>{d}</option>)}</select>
            </Campo>
            <Campo chave="pe.ambiente.fator" rotulo="Fator">
              <input style={inputBase} value={f.fator} onChange={(e) => setF({ ...f, fator: e.target.value })} placeholder="Ex.: Preço da arroba em alta" />
            </Campo>
            <Campo chave="pe.ambiente.impacto" rotulo="Impacto (−2 a +2)">
              <input style={inputBase} type="number" min={-2} max={2} value={f.impacto} onChange={(e) => setF({ ...f, impacto: e.target.value })} />
            </Campo>
            <Campo chave="pe.ambiente.probabilidade" rotulo="Probabilidade (1 a 3)">
              <input style={inputBase} type="number" min={1} max={3} value={f.probabilidade} onChange={(e) => setF({ ...f, probabilidade: e.target.value })} />
            </Campo>
            <button style={botaoPrim} onClick={() => void add()} disabled={salvando}><Plus size={16} />Adicionar</button>
          </div>
        )}
      </div>
    )
  }

  function EtapaIdentidade() {
    const i = dados!.identidade
    const [f, setF] = useState({ missao: i?.missao ?? '', visao: i?.visao ?? '', visao_prazo: i?.visao_prazo ?? '', valores: (i?.valores ?? []).join(', '), proposta: typeof i?.proposta_valor === 'string' ? i.proposta_valor : '' })
    async function salvar() {
      await rpc('fn_pe_identidade_salvar', { p_ciclo_id: cicloId, p_item: {
        missao: f.missao.trim() || null, visao: f.visao.trim() || null, visao_prazo: f.visao_prazo.trim() || null,
        valores: f.valores.split(',').map((v) => v.trim()).filter(Boolean),
        proposta_valor: f.proposta.trim() ? { texto: f.proposta.trim() } : null,
      } }, 'Identidade salva.')
    }
    return (
      <div style={{ display: 'grid', gap: 12, maxWidth: 'var(--ps-formulario-max, 720px)' }}>
        <h2 style={titSecao}>Identidade — missão, visão, valores</h2>
        <Campo chave="pe.identidade.missao" rotulo="Missão"><textarea style={{ ...inputBase, minHeight: 64 }} value={f.missao} onChange={(e) => setF({ ...f, missao: e.target.value })} disabled={!podeEditar} /></Campo>
        <Campo chave="pe.identidade.visao" rotulo="Visão"><textarea style={{ ...inputBase, minHeight: 64 }} value={f.visao} onChange={(e) => setF({ ...f, visao: e.target.value })} disabled={!podeEditar} /></Campo>
        <Campo chave="pe.identidade.visao_prazo" rotulo="Prazo da visão"><input style={inputBase} value={f.visao_prazo} onChange={(e) => setF({ ...f, visao_prazo: e.target.value })} placeholder="Ex.: 2027–2030" disabled={!podeEditar} /></Campo>
        <Campo chave="pe.identidade.valores" rotulo="Valores (separados por vírgula)"><input style={inputBase} value={f.valores} onChange={(e) => setF({ ...f, valores: e.target.value })} placeholder="Segurança, palavra cumprida, respeito ao produtor" disabled={!podeEditar} /></Campo>
        <Campo chave="pe.identidade.proposta_valor" rotulo="Proposta de valor"><textarea style={{ ...inputBase, minHeight: 48 }} value={f.proposta} onChange={(e) => setF({ ...f, proposta: e.target.value })} disabled={!podeEditar} /></Campo>
        {podeEditar && <div><button style={botaoPrim} onClick={() => void salvar()} disabled={salvando}>Salvar identidade</button></div>}
      </div>
    )
  }

  function EtapaMapa() {
    const [f, setF] = useState({ perspectiva: 'financeira' as Perspectiva, codigo: '', titulo: '', descricao: '' })
    const nomeObj = (id: string) => dados!.objetivos.find((o) => o.id === id)
    async function add() {
      if (!f.titulo.trim()) { setErro('Dê um título ao objetivo.'); return }
      await rpc('fn_pe_objetivo_salvar', { p_ciclo_id: cicloId, p_item: { perspectiva: f.perspectiva, codigo: f.codigo.trim() || null, titulo: f.titulo.trim(), descricao: f.descricao.trim() || null } }, 'Objetivo adicionado.')
      setF({ ...f, codigo: '', titulo: '', descricao: '' })
    }
    async function excluir(id: string) { await rpc('fn_pe_objetivo_excluir', { p_id: id }, 'Objetivo removido.') }
    return (
      <div style={{ display: 'grid', gap: 'var(--ps-space-4, 20px)' }}>
        <h2 style={titSecao}><MapIcon size={18} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />Mapa estratégico (BSC)</h2>
        <p style={suave}>As quatro perspectivas, da Financeira (no topo) às Pessoas (na base). Pessoas e processos sustentam clientes e resultado.</p>
        <div style={{ display: 'grid', gap: 10 }}>
          {PERSPECTIVAS.map((p) => (
            <div key={p.id} style={{ ...cartao, padding: 'var(--ps-space-3, 16px)' }}>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>{p.rotulo}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {dados!.objetivos.filter((o) => o.perspectiva === p.id).map((o) => (
                  <span key={o.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: '1px solid var(--ps-borda, #ECE7E1)', borderRadius: 'var(--ps-raio-pilula, 999px)', padding: '4px 12px', fontSize: 'var(--ps-fs-sm, 14px)' }}>
                    {o.codigo ? <b>{o.codigo}</b> : null} {o.titulo}
                    {podeEditar && <button aria-label="Remover objetivo" style={{ ...botaoSec, border: 'none', padding: 0 }} onClick={() => void excluir(o.id)}><Trash2 size={13} /></button>}
                  </span>
                ))}
                {dados!.objetivos.filter((o) => o.perspectiva === p.id).length === 0 && <span style={suave}>Sem objetivos nesta perspectiva.</span>}
              </div>
            </div>
          ))}
        </div>
        {dados!.relacoes.length > 0 && (
          <div style={suave}>Ligações causa → efeito: {dados!.relacoes.map((r, idx) => <span key={idx}>{nomeObj(r.de)?.codigo ?? '?'} → {nomeObj(r.para)?.codigo ?? '?'}{idx < dados!.relacoes.length - 1 ? ' · ' : ''}</span>)}</div>
        )}
        {podeEditar && (
          <div style={{ display: 'grid', gap: 10, gridTemplateColumns: '160px 110px 1fr auto', alignItems: 'end' }}>
            <Campo chave="pe.objetivo.perspectiva" rotulo="Perspectiva">
              <select style={inputBase} value={f.perspectiva} onChange={(e) => setF({ ...f, perspectiva: e.target.value as Perspectiva })}>{PERSPECTIVAS.map((p) => <option key={p.id} value={p.id}>{p.rotulo}</option>)}</select>
            </Campo>
            <Campo chave="pe.objetivo.codigo" rotulo="Código"><input style={inputBase} value={f.codigo} onChange={(e) => setF({ ...f, codigo: e.target.value })} placeholder="F1" /></Campo>
            <Campo chave="pe.objetivo.titulo" rotulo="Objetivo"><input style={inputBase} value={f.titulo} onChange={(e) => setF({ ...f, titulo: e.target.value })} placeholder="Ex.: Aumentar a margem por @" /></Campo>
            <button style={botaoPrim} onClick={() => void add()} disabled={salvando}><Plus size={16} />Adicionar</button>
          </div>
        )}
      </div>
    )
  }

  function EtapaMetas() {
    const [objSel, setObjSel] = useState<string>(dados!.objetivos[0]?.id ?? '')
    const [busca, setBusca] = useState('')
    const [indicadores, setIndicadores] = useState<{ id: string; nome: string; sigla: string | null; unidade_medida: string | null }[]>([])
    const [f, setF] = useState({ indicador_id: '', linha_base: '', meta_ano: '', sentido: 'maior_melhor', sazonalidade: 'historica', peso: '1' })
    useEffect(() => {
      let vivo = true
      if (!empresa) return
      void supabase.from('ind_indicador_catalogo').select('id, nome, sigla, unidade_medida')
        .or(`company_id.eq.${empresa},sugerido_global.eq.true`).eq('ativo', true)
        .ilike('nome', `%${busca}%`).order('nome').limit(20)
        .then(({ data }) => { if (vivo) setIndicadores((data ?? []) as typeof indicadores) })
      return () => { vivo = false }
    }, [busca, empresa])
    async function add() {
      if (!objSel) { setErro('Escolha o objetivo.'); return }
      if (!f.indicador_id) { setErro('Escolha o indicador.'); return }
      await rpc('fn_pe_kpi_salvar', { p_ciclo_id: cicloId, p_objetivo_id: objSel, p_item: {
        indicador_id: f.indicador_id, linha_base: f.linha_base ? Number(f.linha_base.replace(',', '.')) : null,
        meta_ano: f.meta_ano ? Number(f.meta_ano.replace(',', '.')) : null, sentido: f.sentido, sazonalidade: f.sazonalidade, peso: Number(f.peso),
      } }, 'Meta/KPI salvo.')
      setF({ ...f, indicador_id: '', linha_base: '', meta_ano: '' })
    }
    const kpisDoObj = (id: string) => dados!.kpis.filter((k) => k.objetivo_id === id)
    return (
      <div style={{ display: 'grid', gap: 'var(--ps-space-4, 20px)' }}>
        <h2 style={titSecao}><Target size={18} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />Metas e KPIs</h2>
        {dados!.objetivos.length === 0 && <p style={suave}>Crie objetivos no Mapa estratégico (etapa 3) antes de definir as metas.</p>}
        {dados!.objetivos.map((o) => (
          <div key={o.id} style={{ ...cartao, padding: 'var(--ps-space-3, 16px)' }}>
            <div style={{ fontWeight: 600 }}>{o.codigo ? `${o.codigo} · ` : ''}{o.titulo}</div>
            <ul style={{ listStyle: 'none', padding: 0, margin: '6px 0', display: 'grid', gap: 4 }}>
              {kpisDoObj(o.id).map((k) => <li key={k.id} style={{ fontSize: 'var(--ps-fs-sm, 14px)' }}>• {indicadores.find((i) => i.id === k.indicador_id)?.nome ?? k.indicador_id} · base {k.linha_base ?? '—'} → meta {k.meta_ano ?? '—'}</li>)}
              {kpisDoObj(o.id).length === 0 && <li style={suave}>Sem indicador ainda.</li>}
            </ul>
          </div>
        ))}
        <ConteudoEmBreve
          icone={LineChart}
          resumo="O desdobramento da meta anual em metas mês a mês (pela sazonalidade do indicador) e a gravação nas metas que os BIs já leem entram na próxima fatia do banco."
          previsao="Fase 1 · parte 2 do banco"
          vaiExistir={['Linha de base calculada dos últimos 12 meses', 'Prévia mês a mês (gráfico + tabela) antes de confirmar', 'Meta gravada no indicador para o farol do BI acender']}
        />
        {podeEditar && dados!.objetivos.length > 0 && (
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', alignItems: 'end' }}>
              <Campo chave="pe.objetivo.titulo" rotulo="Objetivo">
                <select style={inputBase} value={objSel} onChange={(e) => setObjSel(e.target.value)}>{dados!.objetivos.map((o) => <option key={o.id} value={o.id}>{o.codigo ? `${o.codigo} · ` : ''}{o.titulo}</option>)}</select>
              </Campo>
              <Campo chave="pe.kpi.indicador" rotulo="Indicador">
                <input style={inputBase} value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar indicador do catálogo" />
              </Campo>
              <Campo chave="pe.kpi.indicador" rotulo="Escolher">
                <select style={inputBase} value={f.indicador_id} onChange={(e) => setF({ ...f, indicador_id: e.target.value })}>
                  <option value="">—</option>
                  {indicadores.map((i) => <option key={i.id} value={i.id}>{i.nome}{i.unidade_medida ? ` (${i.unidade_medida})` : ''}</option>)}
                </select>
              </Campo>
            </div>
            <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', alignItems: 'end' }}>
              <Campo chave="pe.kpi.linha_base" rotulo="Linha de base"><input style={inputBase} inputMode="decimal" value={f.linha_base} onChange={(e) => setF({ ...f, linha_base: e.target.value })} /></Campo>
              <Campo chave="pe.kpi.meta_ano" rotulo="Meta do ano"><input style={inputBase} inputMode="decimal" value={f.meta_ano} onChange={(e) => setF({ ...f, meta_ano: e.target.value })} /></Campo>
              <Campo chave="pe.kpi.sentido" rotulo="Sentido">
                <select style={inputBase} value={f.sentido} onChange={(e) => setF({ ...f, sentido: e.target.value })}><option value="maior_melhor">Maior é melhor</option><option value="menor_melhor">Menor é melhor</option></select>
              </Campo>
              <Campo chave="pe.kpi.sazonalidade" rotulo="Sazonalidade">
                <select style={inputBase} value={f.sazonalidade} onChange={(e) => setF({ ...f, sazonalidade: e.target.value })}><option value="historica">Histórica</option><option value="linear">Linear</option><option value="manual">Manual</option></select>
              </Campo>
              <Campo chave="pe.kpi.peso" rotulo="Peso"><input style={inputBase} type="number" min={1} value={f.peso} onChange={(e) => setF({ ...f, peso: e.target.value })} /></Campo>
              <button style={botaoPrim} onClick={() => void add()} disabled={salvando}><Plus size={16} />Salvar meta</button>
            </div>
          </div>
        )}
      </div>
    )
  }

  function EtapaPlanoAcao() {
    return (
      <div style={{ display: 'grid', gap: 'var(--ps-space-4, 20px)' }}>
        <h2 style={titSecao}><ListChecks size={18} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />Plano de ação</h2>
        <p style={suave}>Cada objetivo vira iniciativas e ações 5W2H no motor do plano de ação, com status e atraso.</p>
        <ConteudoEmBreve
          icone={ListChecks}
          resumo="Criar a iniciativa já ligada ao objetivo (origem = planejamento) entra na próxima fatia do banco. Por enquanto, registre as ações no plano de ação, que é o mesmo motor."
          previsao="Fase 1 · parte 2 do banco"
          vaiExistir={['Por objetivo, "Nova iniciativa" 5W2H ligada automaticamente ao objetivo e ao indicador', 'A lista das ações do objetivo, com status e atraso']}
          hoje={[{ rotulo: 'Abrir o plano de ação', descricao: 'Registrar iniciativas e ações 5W2H agora', href: '/dashboard/_compartilhado/plano-acao' }]}
        />
      </div>
    )
  }

  // Cabeçalho do ciclo: progresso, quem decide e o próximo encontro.
  function CicloResumo() {
    const total = JORNADA.length
    const concl = (dados!.etapas ?? []).filter((e) => e.status === 'concluida').length
    const pct = Math.round((concl / total) * 100)
    const decide = dados!.participantes.filter((p) => p.papel === 'decide').map((p) => p.nome ?? 'Decisor').join(', ') || '—'
    const concluidas = (dados!.etapas ?? []).filter((e) => e.status === 'concluida').map((e) => e.etapa)
    const prox = proximaEtapa(concluidas)
    const enc = ENCONTROS.find((e) => e.etapas.includes(prox.n))
    return (
      <div style={{ ...cartao, marginBottom: 12, display: 'grid', gap: 10 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontWeight: 700, color: 'var(--ps-texto, #2A1E16)' }}>{c.nome} <span style={{ fontWeight: 400, ...suave }}>· {c.status} · v{c.versao}</span></div>
          <div style={{ ...suave, fontSize: 'var(--ps-fs-sm, 14px)' }}>{concl} de {total} etapas concluídas · {pct}%</div>
        </div>
        <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} style={{ height: 8, borderRadius: 999, background: 'var(--ps-borda, #ECE7E1)', overflow: 'hidden' }}>
          <div style={{ width: `${pct}%`, height: '100%', background: 'var(--ps-semaforo-verde, #2E7D32)', transition: 'width .3s' }} />
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, ...suave, fontSize: 'var(--ps-fs-sm, 14px)' }}>
          <span><b style={{ color: 'var(--ps-texto, #2A1E16)' }}>Quem decide:</b> {decide}</span>
          {enc && <span><b style={{ color: 'var(--ps-texto, #2A1E16)' }}>Próximo encontro:</b> {enc.codigo} · {enc.titulo}</span>}
        </div>
      </div>
    )
  }

  // Rodapé da etapa: concluir (o mínimo é conferido no banco) ou, se já concluída, atalho para a próxima.
  function ConcluirEtapa({ n }: { n: number }) {
    const st = statusEtapa(n)
    const r = roteiroDa(n)
    const borda = { marginTop: 'var(--ps-space-4, 20px)', paddingTop: 'var(--ps-space-3, 16px)', borderTop: '1px solid var(--ps-borda, #ECE7E1)' }
    if (st === 'concluida') {
      return (
        <div style={{ ...borda, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ps-semaforo-verde, #2E7D32)', fontWeight: 600 }}><CheckCircle2 size={16} />Etapa concluída.</span>
          {n < JORNADA.length - 1 && <button style={{ ...botaoSec, border: 'none', color: 'var(--ps-texto-suave, #6B5D50)' }} onClick={() => setEtapaAtiva(n + 1)}>Ir para a próxima<ArrowRight size={14} /></button>}
        </div>
      )
    }
    if (!podeEditar) return null
    return (
      <div style={{ ...borda, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
        {r && <span style={{ ...suave, fontSize: 'var(--ps-fs-sm, 14px)' }}>Pronto para avançar quando: {r.prontoQuando}</span>}
        <button style={botaoPrim} onClick={() => void concluirEtapa(n)} disabled={salvando}><CheckCircle2 size={16} />Concluir etapa</button>
      </div>
    )
  }

  // Card "Próximo passo": a primeira etapa ainda não concluída, com atalho para o roteiro e para a etapa.
  function ProximoPasso() {
    const concluidas = (dados!.etapas ?? []).filter((e) => e.status === 'concluida').map((e) => e.etapa)
    const prox = proximaEtapa(concluidas)
    return (
      <div style={{ ...cartao, marginBottom: 12, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between', borderColor: 'var(--ps-destaque, #C8941A)' }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <ArrowRight size={18} style={{ color: 'var(--ps-destaque, #C8941A)', marginTop: 2 }} />
          <div>
            <div style={{ ...suave, fontSize: 'var(--ps-fs-xs, 13px)', textTransform: 'uppercase', letterSpacing: .3 }}>Próximo passo</div>
            <div style={{ fontWeight: 600, color: 'var(--ps-texto, #2A1E16)' }}>{prox.n}. {prox.titulo}</div>
            <div style={suave}>{prox.paraQueServe}</div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button style={botaoSec} onClick={() => setMetodoEtapa(prox.n)}><BookOpen size={15} />Como fazer</button>
          <button style={botaoPrim} onClick={() => setEtapaAtiva(prox.n)}>Ir para a etapa</button>
        </div>
      </div>
    )
  }

  // Corpo do roteiro (reaproveitado no painel da etapa e no drawer "Como fazer esta etapa").
  function RoteiroCorpo({ r, compacto }: { r: RoteiroEtapa; compacto: boolean }) {
    const enc = ENCONTROS.find((e) => e.etapas.includes(r.n))
    const Linha = ({ rotulo, children }: { rotulo: string; children: ReactNode }) => (
      <div>
        <div style={{ ...suave, fontSize: 'var(--ps-fs-xs, 13px)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: .3 }}>{rotulo}</div>
        <div style={{ color: 'var(--ps-texto, #2A1E16)', fontSize: 'var(--ps-fs-sm, 14px)' }}>{children}</div>
      </div>
    )
    return (
      <div style={{ display: 'grid', gap: 12 }}>
        {!compacto && <h2 style={titSecao}><BookOpen size={18} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />Como fazer: {r.titulo}</h2>}
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: compacto ? '1fr' : 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          <Linha rotulo="Para que serve">{r.paraQueServe}</Linha>
          <Linha rotulo="Quem participa">{r.quemParticipa}</Linha>
          <Linha rotulo="Tempo">{r.tempo}</Linha>
          {enc && <Linha rotulo="Encontro">{enc.codigo} · {enc.titulo}</Linha>}
        </div>
        <Linha rotulo="O que o sistema traz"><ul style={{ margin: '2px 0', paddingLeft: 18 }}>{r.oQueOSistemaTraz.map((t, i) => <li key={i}>{t}</li>)}</ul></Linha>
        <Linha rotulo="Passo a passo"><ol style={{ margin: '2px 0', paddingLeft: 18, display: 'grid', gap: 2 }}>{r.passoAPasso.map((t, i) => <li key={i}>{t}</li>)}</ol></Linha>
        <Linha rotulo="Perguntas para o grupo"><ul style={{ margin: '2px 0', paddingLeft: 18 }}>{r.perguntas.map((t, i) => <li key={i}>{t}</li>)}</ul></Linha>
        <Linha rotulo="O que sai daqui"><ul style={{ margin: '2px 0', paddingLeft: 18 }}>{r.oQueSai.map((t, i) => <li key={i}>{t}</li>)}</ul></Linha>
        <Linha rotulo="Pronto para avançar quando">{r.prontoQuando}</Linha>
        <Linha rotulo="Exemplo por ramo"><ul style={{ margin: '2px 0', paddingLeft: 18, display: 'grid', gap: 2 }}>{r.exemplos.map((e, i) => <li key={i}><b>{e.ramo}:</b> {e.texto}</li>)}</ul></Linha>
        {r.metodo && <div style={{ ...suave, fontSize: 'var(--ps-fs-xs, 13px)', borderTop: '1px solid var(--ps-borda, #ECE7E1)', paddingTop: 6 }}>Base do método: {r.metodo}</div>}
      </div>
    )
  }

  // Drawer lateral "Como fazer esta etapa" — abre em qualquer etapa, sem sair da tela.
  function DrawerMetodo() {
    if (metodoEtapa === null) return null
    const r = roteiroDa(metodoEtapa)
    return (
      <div role="dialog" aria-label="Como fazer esta etapa" onClick={() => setMetodoEtapa(null)}
        style={{ position: 'fixed', inset: 0, background: 'rgba(42,30,22,.45)', zIndex: 60, display: 'flex', justifyContent: 'flex-end' }}>
        <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(460px, 100%)', height: '100%', background: 'var(--ps-superficie, #fff)', overflow: 'auto', padding: 'var(--ps-space-4, 20px)', boxShadow: '-8px 0 24px rgba(0,0,0,.12)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div style={{ fontWeight: 700, color: 'var(--ps-texto, #2A1E16)' }}>Roteiro da etapa</div>
            <button style={{ ...botaoSec, border: 'none' }} onClick={() => setMetodoEtapa(null)}><X size={16} /></button>
          </div>
          {r ? <RoteiroCorpo r={r} compacto /> : <div style={suave}>Roteiro em preparação para esta etapa.</div>}
        </div>
      </div>
    )
  }

  // Painel das etapas cujo editor rico ainda não chegou: roteiro completo + anotações da reunião.
  function RoteiroPainel({ n }: { n: number }) {
    const r = roteiroDa(n)
    const futuro = textoFuturo(n)
    return (
      <div style={{ display: 'grid', gap: 'var(--ps-space-4, 20px)' }}>
        {r && <RoteiroCorpo r={r} compacto={false} />}
        <EditorAnotacoes etapa={n} />
        <div style={{ ...cartao, padding: 'var(--ps-space-3, 16px)', background: 'var(--ps-fundo, #fff)' }}>
          <div style={{ ...suave, fontWeight: 600, marginBottom: 4 }}>Quando o editor desta etapa chegar</div>
          <ul style={{ margin: 0, paddingLeft: 18, ...suave }}>{futuro.map((t, i) => <li key={i}>{t}</li>)}</ul>
          <p style={{ ...suave, fontSize: 'var(--ps-fs-xs, 13px)', margin: '6px 0 0' }}>Até lá, conduza pelo roteiro acima e registre o combinado nas anotações — nada se perde.</p>
        </div>
      </div>
    )
  }

  // Anotações da reunião desta etapa (fn_pe_etapa_anotar). Salvas no ciclo e levadas ao caderno.
  function EditorAnotacoes({ etapa }: { etapa: number }) {
    const atual = dados!.etapas.find((e) => e.etapa === etapa)?.observacao ?? ''
    const [txt, setTxt] = useState(atual)
    useEffect(() => { setTxt(atual) }, [atual])
    return (
      <div>
        <h3 style={{ ...titSecao, fontSize: 'var(--ps-fs-md, 16px)' }}><ClipboardList size={16} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />Anotações da reunião</h3>
        <p style={suave}>O que o grupo combinou nesta etapa. Fica salvo no ciclo e entra no caderno do planejamento.</p>
        <Campo chave="pe.etapa.anotacao" rotulo="Anotações desta etapa">
          <textarea style={{ ...inputBase, minHeight: 120 }} value={txt} onChange={(e) => setTxt(e.target.value)} disabled={!podeEditar}
            placeholder="Ex.: decidimos focar em reduzir a devolução; responsável: qualidade; revisar no próximo encontro." />
        </Campo>
        {podeEditar && <div style={{ marginTop: 8 }}><button style={botaoPrim} onClick={() => void anotarEtapa(etapa, txt)} disabled={salvando}><Save size={15} />Salvar anotações</button></div>}
      </div>
    )
  }

  // Caderno do planejamento — janela de impressão (sem lib extra). Leva para o encontro e assinar.
  function cadernoPdf() {
    const w = window.open('', '_blank')
    if (!w) { setErro('Libere pop-ups para gerar o caderno.'); return }
    const i = dados!.identidade
    const esc = (s: unknown) => String(s ?? '').replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch] as string))
    const li = (arr: string[]) => arr.map((x) => `<li>${x}</li>`).join('')
    const fofa = QUADRANTES.map((q) => `<h3>${q.rotulo}</h3><ul>${li(dados!.swot.filter((s) => s.quadrante === q.id).map((s) => esc(s.texto)))}</ul>`).join('')
    const mapa = PERSPECTIVAS.map((p) => `<h3>${p.rotulo}</h3><ul>${li(dados!.objetivos.filter((o) => o.perspectiva === p.id).map((o) => `${esc(o.codigo)} ${esc(o.titulo)}`))}</ul>`).join('')
    // Onde estamos — resumo do diagnóstico de 12 meses (blocos visíveis a quem gera o caderno).
    const blocos = (diag?.blocos ?? []).filter((b) => b.status !== 'restrito')
    const diagHtml = blocos.length
      ? `<table style="border-collapse:collapse;width:100%"><tr><th style="text-align:left;border-bottom:1px solid #ccc;padding:4px">Bloco</th><th style="text-align:right;border-bottom:1px solid #ccc;padding:4px">12 meses</th><th style="text-align:right;border-bottom:1px solid #ccc;padding:4px">Variação</th><th style="text-align:left;border-bottom:1px solid #ccc;padding:4px">Leitura</th></tr>${
          blocos.map((b) => { const h = headline(b); return `<tr><td style="padding:4px">${esc(b.titulo)}</td><td style="text-align:right;padding:4px">${esc(b.status === 'sem_dado' ? '—' : fmtNum(h.valor, b.unidade))}</td><td style="text-align:right;padding:4px">${b.variacao != null ? esc((b.variacao > 0 ? '+' : '') + fmtNum(b.variacao, 'pct')) : '—'}</td><td style="padding:4px">${esc(b.leitura)}</td></tr>` }).join('')
        }</table><p style="color:#6B5D50">Período: ${esc(fmtData(diag?.periodo_de))} a ${esc(fmtData(diag?.periodo_ate))}. Blocos restritos à direção não entram no caderno.</p>`
      : '<p style="color:#6B5D50">Diagnóstico ainda não gerado. Use "Atualizar números" na etapa Diagnóstico.</p>'
    // Anotações da reunião por etapa.
    const anot = (dados!.etapas ?? []).filter((e) => (e.observacao ?? '').trim() !== '')
      .sort((a, b) => a.etapa - b.etapa)
      .map((e) => { const j = JORNADA.find((x) => x.n === e.etapa); return `<h3>${esc(e.etapa)}. ${esc(j?.titulo ?? '')}</h3><p>${esc(e.observacao)}</p>` }).join('')
    w.document.write(`<html><head><title>Caderno do planejamento — ${esc(c.nome)}</title>
      <style>body{font:14px system-ui,sans-serif;padding:32px;color:#2A1E16}h1{font-size:22px}h2{margin-top:24px;border-bottom:1px solid #ccc;padding-bottom:4px}h3{margin:12px 0 4px}ul{margin:0 0 8px 18px}td,th{font-size:13px}</style>
      </head><body>
      <h1>${esc(c.nome)}</h1><p>Status: ${esc(c.status)} · versão ${esc(c.versao)}</p>
      <h2>Identidade</h2><p><b>Missão:</b> ${esc(i?.missao)}</p><p><b>Visão:</b> ${esc(i?.visao)} (${esc(i?.visao_prazo)})</p><p><b>Valores:</b> ${esc((i?.valores ?? []).join(', '))}</p>
      <h2>Onde estamos — últimos 12 meses</h2>${diagHtml}
      <h2>FOFA</h2>${fofa}
      <h2>Mapa estratégico</h2>${mapa}
      ${anot ? `<h2>Anotações da reunião</h2>${anot}` : ''}
      <p style="margin-top:48px">Assinaturas: ____________________________</p>
      </body></html>`)
    w.document.close(); w.print()
  }
}

function textoFuturo(n: number): string[] {
  const m: Record<number, string[]> = {
    5: ['Premissas (R$/@, câmbio, dissídio, diesel) por cenário', 'Sensibilidade: "+R$ 10/@ → −R$ X de margem"'],
    6: ['Plano de vendas → produção → compras', 'Equilíbrio de carcaça por família, mês a mês'],
    7: ['Capacidade × necessidade do S&OP', 'Gargalo em vermelho, com as opções'],
    8: ['Quadro por setor a partir do HH necessário', 'Admissões e folha projetada'],
    9: ['CAPEX: payback, VPL, TIR e depreciação'],
    10: ['DRE projetado mensal, fluxo de caixa e ponto de equilíbrio'],
    12: ['Aprovar a baseline', 'Orçado × realizado mensal e forecast'],
  }
  return m[n] ?? ['Em preparação.']
}
