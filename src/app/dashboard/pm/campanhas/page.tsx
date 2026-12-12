'use client'
// CAMPANHAS (P&M · tela 118). Agrupa jobs numa campanha e mostra custo/receita/resultado por campanha,
// pelo elo agency_jobs.campanha_id. Escopo por company_id (RLS + guarda nas RPCs). RD-98: CRUD completo
// (incluir/editar) + exclusão rastreável (soft-delete com motivo). RD-95: "?" em todo campo/coluna/ação.
// RD-106: casco PaginaPremium + tokens --ps-*; confirmação/exclusão por modal (sem window.confirm).
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { moedaParaNumero, numeroParaMoeda } from '@/lib/moeda-mascara'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { Plus, Link2 } from 'lucide-react'

const ROTA = '/dashboard/pm/campanhas'
const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'
const FUNDO = 'var(--ps-fundo)'
const DESTAQUE = 'var(--ps-destaque)'
const ESTRUT = 'var(--ps-estrutura)'
const VERDE = 'var(--ps-verde)'
const VERMELHO = 'var(--ps-vermelho)'
const CONTRASTE = 'var(--ps-contraste, var(--ps-fundo))' // texto sobre superfície escura (botão sólido/toast)
const brl = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dataL = (d: string | null) => { if (!d) return '—'; const [y, m, dd] = d.slice(0, 10).split('-'); return `${dd}/${m}/${y}` }

// RD-106: tinta do status pelo mesmo token da cor do texto (color-mix), sem rgba cravado.
const TINTA_NEUTRA = 'color-mix(in srgb, var(--ps-texto) 10%, transparent)'
const STATUS: Record<string, { l: string; fg: string; bg: string }> = {
  planejada: { l: 'Planejada', fg: TEXTM, bg: TINTA_NEUTRA },
  ativa: { l: 'Ativa', fg: VERDE, bg: 'color-mix(in srgb, var(--ps-verde) 12%, transparent)' },
  encerrada: { l: 'Encerrada', fg: DESTAQUE, bg: 'color-mix(in srgb, var(--ps-destaque) 14%, transparent)' },
  cancelada: { l: 'Cancelada', fg: VERMELHO, bg: 'color-mix(in srgb, var(--ps-vermelho) 12%, transparent)' },
}
const stCfg = (v: string) => STATUS[v] ?? { l: v, fg: TEXTM, bg: TINTA_NEUTRA }
const STATUS_OPC = ['planejada', 'ativa', 'encerrada', 'cancelada'] as const

type Campanha = {
  id: string; nome: string; cliente_id: string | null; cliente_nome: string | null
  inicio: string | null; fim: string | null; status: string; objetivo: string | null; orcamento: number
  contato: string | null; responsavel_id: string | null; responsavel_nome: string | null
  n_jobs: number; n_pis: number; n_planejamentos: number; pi_comissao: number; receita: number; custo: number; resultado: number
  // req c454ac85 fatia 2c: fees (contratos recorrentes) ligados à campanha — informativo, não entra no resultado aqui.
  n_contratos: number; fee_mensal_vinculado: number
}
type Cliente = { id: string; nome: string }
type Pessoa = { id: string; nome: string }
// req 4313d344 (tela 126 · fatia 2) · planejamento de campanha por objetivo — só leitura, sem IA paga.
type PlanCampanha = {
  id: string; nome: string; objetivo: string | null; status: string
  inicio: string | null; fim: string | null; orcamento: number
  dias_total: number | null; dias_restantes: number | null; leads_janela: number; custo_por_lead: number | null
}
type Job = { id: string; titulo: string; valor_job: number | null; campanha_id: string | null }
// req c454ac85 fatia 2c: contrato (fee recorrente) para ligar/desligar na campanha, no modal "Ligar".
type Contrato = { id: string; cliente_nome: string | null; tipo: string | null; fee_mensal: number | null; campanha_id: string | null }
type FormState = { id: string | null; nome: string; cliente_id: string; inicio: string; fim: string; status: string; orcamento: string; objetivo: string; contato: string; responsavel_id: string }

const FORM_VAZIO: FormState = { id: null, nome: '', cliente_id: '', inicio: '', fim: '', status: 'ativa', orcamento: '', objetivo: '', contato: '', responsavel_id: '' }

export default function CampanhasPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [campanhas, setCampanhas] = useState<Campanha[]>([])
  const [planejamento, setPlanejamento] = useState<PlanCampanha[]>([])
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [pessoas, setPessoas] = useState<Pessoa[]>([])
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [toast, setToast] = useState<string | null>(null)
  const [form, setForm] = useState<FormState | null>(null)
  const [excluirAlvo, setExcluirAlvo] = useState<Campanha | null>(null); const [motivoExcluir, setMotivoExcluir] = useState('')
  const [ligarAlvo, setLigarAlvo] = useState<Campanha | null>(null); const [jobsCampanha, setJobsCampanha] = useState<Job[]>([]); const [jobsLivres, setJobsLivres] = useState<Job[]>([])
  // req c454ac85 fatia 2c: fees (contratos) ligados à campanha e contratos sem campanha, no mesmo modal "Ligar".
  const [contratosCampanha, setContratosCampanha] = useState<Contrato[]>([]); const [contratosLivres, setContratosLivres] = useState<Contrato[]>([])

  const carregar = async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    const [r, c, pl, eq] = await Promise.all([
      supabase.rpc('fn_agency_campanhas_rollup', { p_company_id: empresa }),
      supabase.from('agency_clientes').select('id, nome').eq('company_id', empresa).order('nome'),
      // req 4313d344 fatia 2 · planejamento por objetivo (orçamento, dias restantes, leads na janela, custo/lead)
      supabase.rpc('fn_pm_campanha_planejamento', { p_company_id: empresa }),
      // req acfa5bf5 · pessoas da agência para o campo "Responsável" (atendimento aparece primeiro)
      supabase.rpc('fn_pm_equipe_atendimento', { p_company_id: empresa }),
    ])
    const j = r.data as { ok?: boolean; campanhas?: Campanha[] } | null
    setCampanhas((j?.campanhas ?? []) as Campanha[])
    const pj = pl.data as { ok?: boolean; campanhas?: PlanCampanha[] } | null
    setPlanejamento((pj?.campanhas ?? []) as PlanCampanha[])
    setClientes((c.data ?? []) as Cliente[])
    setPessoas(((eq.data ?? []) as { id: string; nome: string | null }[]).map((u) => ({ id: u.id, nome: u.nome || 'usuário' })))
    setLoading(false)
  }
  useEffect(() => { void carregar() }, [empresa]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t) }, [toast])

  const kpis = useMemo(() => ({
    ativas: campanhas.filter((c) => c.status === 'ativa').length,
    receita: campanhas.reduce((s, c) => s + Number(c.receita ?? 0), 0),
    resultado: campanhas.reduce((s, c) => s + Number(c.resultado ?? 0), 0),
  }), [campanhas])

  // req 4313d344 fatia 2 · agrupa as campanhas por OBJETIVO para o painel de planejamento (só leitura).
  const gruposObjetivo = useMemo(() => {
    const map = new Map<string, { objetivo: string; itens: PlanCampanha[]; orcamento: number; leads: number }>()
    for (const p of planejamento) {
      const chave = (p.objetivo && p.objetivo.trim()) || '—sem—'
      const g = map.get(chave) ?? { objetivo: chave === '—sem—' ? 'Sem objetivo definido' : chave, itens: [], orcamento: 0, leads: 0 }
      g.itens.push(p); g.orcamento += Number(p.orcamento ?? 0); g.leads += Number(p.leads_janela ?? 0)
      map.set(chave, g)
    }
    return Array.from(map.values()).sort((a, b) => b.orcamento - a.orcamento)
  }, [planejamento])

  function abrirNovo() { setForm({ ...FORM_VAZIO }) }
  function abrirEditar(c: Campanha) {
    setForm({ id: c.id, nome: c.nome, cliente_id: c.cliente_id ?? '', inicio: c.inicio?.slice(0, 10) ?? '', fim: c.fim?.slice(0, 10) ?? '', status: c.status, orcamento: c.orcamento ? numeroParaMoeda(c.orcamento) : '', objetivo: c.objetivo ?? '', contato: c.contato ?? '', responsavel_id: c.responsavel_id ?? '' })
  }
  async function salvar() {
    if (!empresa || !form) return
    if (!form.nome.trim()) { setToast('Dê um nome à campanha.'); return }
    if (form.inicio && form.fim && form.fim < form.inicio) { setToast('O fim não pode ser antes do início.'); return }
    const orc = form.orcamento ? (moedaParaNumero(form.orcamento) ?? 0) : null
    if (orc != null && orc < 0) { setToast('O orçamento não pode ser negativo.'); return }
    setBusy(true)
    const args = { p_nome: form.nome.trim(), p_cliente_id: form.cliente_id || null, p_inicio: form.inicio || null, p_fim: form.fim || null, p_status: form.status, p_objetivo: form.objetivo.trim() || null, p_orcamento: orc, p_contato: form.contato.trim() || null, p_responsavel_id: form.responsavel_id || null }
    const { data, error } = form.id
      ? await supabase.rpc('fn_agency_campanha_editar', { p_id: form.id, ...args })
      : await supabase.rpc('fn_agency_campanha_criar', { p_company_id: empresa, ...args })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(j?.erro ? codigoAmigavel(j.erro, 'Não foi possível salvar a campanha.') : erroAmigavel(error, 'Não foi possível salvar a campanha.')); return }
    setForm(null); setToast(form.id ? 'Campanha atualizada.' : 'Campanha criada.'); void carregar()
  }
  async function confirmarExcluir() {
    if (!excluirAlvo) return
    const alvo = excluirAlvo; const motivo = motivoExcluir.trim()
    setExcluirAlvo(null); setMotivoExcluir('')
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_campanha_excluir', { p_id: alvo.id, p_motivo: motivo || null })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(j?.erro ? codigoAmigavel(j.erro, 'Não foi possível excluir a campanha.') : erroAmigavel(error, 'Não foi possível excluir a campanha.')); return }
    setToast('Campanha excluída (registrada na auditoria).'); void carregar()
  }

  async function abrirLigar(c: Campanha) {
    if (!empresa) return
    setLigarAlvo(c); setJobsCampanha([]); setJobsLivres([]); setContratosCampanha([]); setContratosLivres([])
    const { data } = await supabase.from('agency_jobs').select('id, titulo, valor_job, campanha_id')
      .eq('company_id', empresa).is('excluido_em', null)
      .or(`campanha_id.eq.${c.id},campanha_id.is.null`).order('titulo')
    const todos = (data ?? []) as Job[]
    setJobsCampanha(todos.filter((j) => j.campanha_id === c.id))
    setJobsLivres(todos.filter((j) => j.campanha_id === null))
    await carregarContratosLigar(c)
  }
  // req c454ac85 fatia 2c: carrega os fees (contratos) ligados a esta campanha e os que estão sem campanha.
  async function carregarContratosLigar(c: Campanha) {
    if (!empresa) return
    const { data } = await supabase.from('agency_contratos').select('id, cliente_id, tipo, fee_mensal, campanha_id')
      .eq('company_id', empresa)
      .or(`campanha_id.eq.${c.id},campanha_id.is.null`)
    const nomeDe = new Map(clientes.map((cl) => [cl.id, cl.nome]))
    const todos = ((data ?? []) as Array<{ id: string; cliente_id: string | null; tipo: string | null; fee_mensal: number | null; campanha_id: string | null }>)
      .map((k) => ({ id: k.id, cliente_nome: k.cliente_id ? (nomeDe.get(k.cliente_id) ?? null) : null, tipo: k.tipo, fee_mensal: k.fee_mensal, campanha_id: k.campanha_id })) as Contrato[]
    setContratosCampanha(todos.filter((k) => k.campanha_id === c.id))
    setContratosLivres(todos.filter((k) => k.campanha_id === null))
  }
  async function vincular(jobId: string) {
    if (!ligarAlvo) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_campanha_vincular_job', { p_campanha_id: ligarAlvo.id, p_job_id: jobId })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(j?.erro ? codigoAmigavel(j.erro, 'Não foi possível ligar o job.') : erroAmigavel(error, 'Não foi possível ligar o job.')); return }
    await abrirLigar(ligarAlvo); void carregar()
  }
  async function desvincular(jobId: string) {
    if (!ligarAlvo) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_campanha_desvincular_job', { p_job_id: jobId })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(j?.erro ? codigoAmigavel(j.erro, 'Não foi possível desligar o job.') : erroAmigavel(error, 'Não foi possível desligar o job.')); return }
    await abrirLigar(ligarAlvo); void carregar()
  }
  // req c454ac85 fatia 2c: liga/desliga o fee (contrato) na campanha — mesmo padrão das RPCs de job.
  async function vincularContrato(contratoId: string) {
    if (!ligarAlvo) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_campanha_vincular_contrato', { p_campanha_id: ligarAlvo.id, p_contrato_id: contratoId })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(j?.erro ? codigoAmigavel(j.erro, 'Não foi possível ligar o fee.') : erroAmigavel(error, 'Não foi possível ligar o fee.')); return }
    await abrirLigar(ligarAlvo); void carregar()
  }
  async function desvincularContrato(contratoId: string) {
    if (!ligarAlvo) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_campanha_desvincular_contrato', { p_contrato_id: contratoId })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(j?.erro ? codigoAmigavel(j.erro, 'Não foi possível desligar o fee.') : erroAmigavel(error, 'Não foi possível desligar o fee.')); return }
    await abrirLigar(ligarAlvo); void carregar()
  }

  if (!empresa) {
    return (
      <PaginaPremium titulo="Campanhas" ajudaChave="pm.campanhas.tela" subtitulo="P&M · Comercial">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para ver as campanhas e seus resultados." />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="Campanhas"
      ajudaChave="pm.campanhas.tela"
      subtitulo="Agrupa jobs numa campanha e mostra custo e resultado de cada uma."
      acaoPrincipal={<span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={abrirNovo} style={btnPri} data-testid="campanha-novo"><Plus size={16} strokeWidth={2} aria-hidden /> Nova campanha</button><AjudaCampo chave="pm.campanhas.acao_novo" rota={ROTA} /></span>}
    >
      <div style={{ marginBottom: 'var(--ps-space-4)' }}>
        <FaixaKpi itens={[
          { rotulo: 'Campanhas ativas', valor: String(kpis.ativas), ajudaChave: 'pm.campanhas.kpi_campanhas' },
          { rotulo: 'Receita ligada', valor: brl(kpis.receita), ajudaChave: 'pm.campanhas.kpi_receita' },
          { rotulo: 'Resultado', valor: brl(kpis.resultado), ajudaChave: 'pm.campanhas.kpi_resultado' },
        ]} carregando={loading} />
      </div>

      {/* tela 102 · req 5d2e8128 — fronteira P&M × GE: a tela diz o que é produção (P&M) e o que é
          faturamento/comissão (GE), para não misturar campanha de produção com campanha comercial. */}
      <div style={{ marginBottom: 'var(--ps-space-4)', border: `1px solid ${BORDA}`, borderLeft: `3px solid ${DESTAQUE}`, borderRadius: 'var(--ps-raio-cartao)', background: SUPERF, padding: '10px 12px' }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: TEXTO, marginBottom: 2 }}>
          Produção na P&M, faturamento na GE<AjudaCampo chave="pm.campanhas.fronteira_ge" rota={ROTA} />
        </div>
        <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>
          Estas campanhas agrupam os <strong>jobs</strong> e mostram o <strong>custo e o resultado da agência</strong>. O <strong>faturamento ao cliente</strong> e a <strong>comissão</strong> de cada campanha ficam na GE. A &ldquo;Receita ligada&rdquo; aqui é o valor dos jobs (produção), não o valor faturado.
        </div>
      </div>

      {/* req 4313d344 fatia 2 · Planejamento por objetivo: agrupa as campanhas pelo objetivo e mostra orçamento,
          dias restantes, leads gerados na janela e custo por lead — determinístico, sem IA paga. */}
      {!loading && gruposObjetivo.length > 0 && (
        <div style={{ marginBottom: 'var(--ps-space-4)', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', background: SUPERF, overflow: 'hidden' }}>
          <div style={{ padding: '10px 12px', background: FUNDO, borderBottom: `1px solid ${BORDA}`, display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: TEXTO }}>
            Planejamento por objetivo<AjudaCampo chave="pm.campanhas.planejamento" rota={ROTA} />
          </div>
          <div style={{ padding: 'var(--ps-space-3)', display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-3)' }}>
            {gruposObjetivo.map((g) => (
              <div key={g.objetivo} style={{ border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)' }}>
                <div style={{ padding: '8px 12px', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>
                  <strong style={{ color: TEXTO, fontSize: 'var(--ps-fs-sm)' }}>{g.objetivo}</strong>
                  <span>{g.itens.length} campanha(s) · orçamento {brl(g.orcamento)} · {g.leads} lead(s) · custo/lead {g.leads > 0 ? brl(g.orcamento / g.leads) : '—'}</span>
                </div>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-xs)', minWidth: 640 }}>
                    <thead style={{ background: FUNDO }}><tr>
                      <Th chave="pm.campanhas.plan_col_campanha">Campanha</Th>
                      <Th chave="pm.campanhas.plan_col_dias">Dias restantes</Th>
                      <Th chave="pm.campanhas.plan_col_orcamento">Orçamento</Th>
                      <Th chave="pm.campanhas.plan_col_leads">Leads na janela</Th>
                      <Th chave="pm.campanhas.plan_col_cpl">Custo por lead</Th>
                    </tr></thead>
                    <tbody>
                      {g.itens.map((p) => (
                        <tr key={p.id} style={{ borderTop: `1px solid ${BORDA}` }} data-testid={`plan-${p.id}`}>
                          <Td><strong style={{ color: TEXTO }}>{p.nome}</strong><div style={{ color: TEXTM }}>{dataL(p.inicio)} → {dataL(p.fim)}</div></Td>
                          <Td>{p.dias_restantes == null ? '—' : `${p.dias_restantes} dia(s)`}</Td>
                          <Td>{brl(Number(p.orcamento ?? 0))}</Td>
                          <Td>{p.leads_janela}</Td>
                          <Td>{p.custo_por_lead == null ? '—' : brl(Number(p.custo_por_lead))}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {loading ? <div style={{ padding: 'var(--ps-space-6)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
        : campanhas.length === 0 ? <EstadoVazio titulo="Nenhuma campanha ainda" descricao="Crie a primeira campanha e ligue os jobs dela para ver custo e resultado." acao={<button onClick={abrirNovo} style={btnPri} data-testid="campanha-vazio-novo"><Plus size={16} strokeWidth={2} aria-hidden /> Nova campanha</button>} />
        : (
          <div style={{ overflowX: 'auto', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', background: SUPERF }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm)', minWidth: 820 }}>
              <thead style={{ background: FUNDO }}><tr>
                <Th chave="pm.campanhas.col_nome">Campanha</Th><Th chave="pm.campanhas.col_periodo">Período</Th>
                <Th chave="pm.campanhas.col_jobs">Jobs</Th><Th chave="pm.campanhas.col_receita">Receita</Th>
                <Th chave="pm.campanhas.col_custo">Custo</Th><Th chave="pm.campanhas.col_resultado">Resultado</Th>
                <Th chave="pm.campanhas.col_status">Situação</Th><Th chave="pm.campanhas.col_acoes">Ações</Th>
              </tr></thead>
              <tbody>
                {campanhas.map((c) => {
                  const cfg = stCfg(c.status)
                  return (
                    <tr key={c.id} style={{ borderTop: `1px solid ${BORDA}` }} data-testid={`campanha-${c.id}`}>
                      <Td><strong style={{ color: TEXTO }}>{c.nome}</strong>{c.cliente_nome && <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>{c.cliente_nome}</div>}</Td>
                      <Td>{dataL(c.inicio)} → {dataL(c.fim)}</Td>
                      <Td>
                        {c.n_jobs}
                        {Number(c.n_pis ?? 0) > 0 && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginLeft: 6 }}>
                            · {c.n_pis} PI<AjudaCampo chave="pm.campanhas.col_pis" rota={ROTA} />
                          </span>
                        )}
                        {Number(c.n_planejamentos ?? 0) > 0 && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginLeft: 6 }}>
                            · {c.n_planejamentos} planejamento{Number(c.n_planejamentos) > 1 ? 's' : ''}<AjudaCampo chave="pm.campanhas.col_planejamentos" rota={ROTA} />
                          </span>
                        )}
                        {Number(c.n_contratos ?? 0) > 0 && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginLeft: 6 }} data-testid={`campanha-contratos-${c.id}`}>
                            · {c.n_contratos} contrato{Number(c.n_contratos) > 1 ? 's' : ''}{Number(c.fee_mensal_vinculado ?? 0) > 0 ? ` (${brl(Number(c.fee_mensal_vinculado))}/mês)` : ''}<AjudaCampo chave="pm.campanhas.col_contratos" rota={ROTA} />
                          </span>
                        )}
                      </Td>
                      <Td>{brl(Number(c.receita ?? 0))}</Td>
                      <Td>{brl(Number(c.custo ?? 0))}</Td>
                      <Td style={{ fontWeight: 700, color: Number(c.resultado ?? 0) < 0 ? VERMELHO : TEXTO }}>{brl(Number(c.resultado ?? 0))}</Td>
                      <Td><span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: cfg.fg, background: cfg.bg, padding: '2px 8px', borderRadius: 999 }}>{cfg.l}</span></Td>
                      <Td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => void abrirLigar(c)} style={btnGhost} data-testid={`campanha-ligar-${c.id}`}><Link2 size={13} aria-hidden /> Ligar jobs</button><AjudaCampo chave="pm.campanhas.acao_ligar" rota={ROTA} /></span>
                          <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => abrirEditar(c)} style={btnGhost} data-testid={`campanha-editar-${c.id}`}>Editar</button><AjudaCampo chave="pm.campanhas.acao_editar" rota={ROTA} /></span>
                          <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => { setExcluirAlvo(c); setMotivoExcluir('') }} style={btnDel} data-testid={`campanha-excluir-${c.id}`}>Excluir</button><AjudaCampo chave="pm.campanhas.acao_excluir" rota={ROTA} /></span>
                        </div>
                      </Td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 'var(--ps-space-4)', fontStyle: 'italic' }}>
        Receita e custo saem dos <strong>jobs ligados</strong> à campanha (valor do job e custo real/estimado).
        A receita inclui também a <strong>comissão de agência dos PIs de mídia</strong> ligados à campanha (ligue o PI na tela de Mídia).
        Use <strong>“Ligar jobs”</strong> para incluir ou remover jobs — nenhum job é apagado ao sair da campanha.
      </p>

      {form && (
        <div role="dialog" aria-modal="true" style={modalWrap} onClick={() => !busy && setForm(null)}>
          <div style={modalBox} onClick={(e) => e.stopPropagation()} data-testid="campanha-form">
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: '0 0 12px', color: TEXTO }}>{form.id ? 'Editar campanha' : 'Nova campanha'}</h2>
            <Campo label="Nome da campanha" ajuda="pm.campanhas.campo_nome">
              <input type="text" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} style={inp} data-testid="campanha-f-nome" autoFocus placeholder="Ex.: Campanha de Verão 2026" />
            </Campo>
            <Campo label="Cliente (opcional)" ajuda="pm.campanhas.campo_cliente">
              <select value={form.cliente_id} onChange={(e) => {
                const id = e.target.value
                setForm({ ...form, cliente_id: id })
                // req acfa5bf5 · herda contato E responsável do cadastro do cliente SÓ quando o campo está
                // vazio (nunca sobrescreve o que foi digitado/escolhido, nem o que a campanha já tinha).
                if (id && (!form.contato.trim() || !form.responsavel_id)) void (async () => {
                  const { data } = await supabase.from('agency_clientes').select('contato_principal, responsavel_id').eq('id', id).maybeSingle()
                  const cli = data as { contato_principal: string | null; responsavel_id: string | null } | null
                  const contatoCli = cli?.contato_principal ?? ''
                  const respCli = cli?.responsavel_id ?? ''
                  setForm((f) => {
                    if (!f || f.cliente_id !== id) return f
                    const next = { ...f }
                    if (contatoCli && !f.contato.trim()) next.contato = contatoCli
                    if (respCli && !f.responsavel_id && pessoas.some((p) => p.id === respCli)) next.responsavel_id = respCli
                    return next
                  })
                })()
              }} style={inp} data-testid="campanha-f-cliente">
                <option value="">— Sem cliente —</option>
                {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </Campo>
            {/* req acfa5bf5 · Contato do cliente herdado (editável): pré-preenchido do cadastro do cliente,
                editável só quando muda — evita redigitar o contato em cada campanha. */}
            <Campo label="Contato do cliente" ajuda="pm.campanhas.campo_contato">
              <input type="text" value={form.contato} onChange={(e) => setForm({ ...form, contato: e.target.value })} style={inp} data-testid="campanha-f-contato" placeholder="quem fala pelo cliente (nome, e-mail ou telefone)" />
              {form.contato && form.cliente_id ? (
                <span style={{ marginTop: 4, display: 'block', fontSize: 'var(--ps-fs-xs)', color: TEXTM }} data-testid="campanha-f-contato-herdado">Herdado do cadastro do cliente — você pode trocar.</span>
              ) : null}
            </Campo>
            {/* req acfa5bf5 · Responsável herdado (editável): pré-preenchido do responsável do cadastro do
                cliente quando vazio — nunca troca quem você já escolheu. Lista as pessoas da agência. */}
            <Campo label="Responsável" ajuda="pm.campanhas.campo_responsavel">
              <select value={form.responsavel_id} onChange={(e) => setForm({ ...form, responsavel_id: e.target.value })} style={inp} data-testid="campanha-f-responsavel">
                <option value="">— Sem responsável —</option>
                {pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
              </select>
              {form.responsavel_id && form.cliente_id ? (
                <span style={{ marginTop: 4, display: 'block', fontSize: 'var(--ps-fs-xs)', color: TEXTM }} data-testid="campanha-f-responsavel-herdado">Herdado do cadastro do cliente — você pode trocar.</span>
              ) : null}
            </Campo>
            <div style={{ display: 'flex', gap: 'var(--ps-space-3)', flexWrap: 'wrap' }}>
              <Campo label="Início" ajuda="pm.campanhas.campo_inicio" flex>
                <input type="date" value={form.inicio} onChange={(e) => setForm({ ...form, inicio: e.target.value })} style={inp} data-testid="campanha-f-inicio" />
              </Campo>
              <Campo label="Fim" ajuda="pm.campanhas.campo_fim" flex>
                <input type="date" value={form.fim} onChange={(e) => setForm({ ...form, fim: e.target.value })} style={inp} data-testid="campanha-f-fim" />
              </Campo>
            </div>
            <div style={{ display: 'flex', gap: 'var(--ps-space-3)', flexWrap: 'wrap' }}>
              <Campo label="Situação" ajuda="pm.campanhas.campo_status" flex>
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} style={inp} data-testid="campanha-f-status">
                  {STATUS_OPC.map((s) => <option key={s} value={s}>{STATUS[s].l}</option>)}
                </select>
              </Campo>
              <Campo label="Orçamento (R$)" ajuda="pm.campanhas.campo_orcamento" flex>
                <CampoMoeda value={form.orcamento} onChange={(v) => setForm({ ...form, orcamento: v })} placeholder="R$ 0,00" style={inp} testId="campanha-f-orcamento" />
              </Campo>
            </div>
            <Campo label="Objetivo (opcional)" ajuda="pm.campanhas.campo_objetivo">
              <textarea value={form.objetivo} onChange={(e) => setForm({ ...form, objetivo: e.target.value })} rows={2} style={{ ...inp, resize: 'vertical' }} data-testid="campanha-f-objetivo" placeholder="Ex.: aumentar vendas de verão em 20%." />
            </Campo>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)', marginTop: 'var(--ps-space-2)' }}>
              <button disabled={busy} onClick={() => setForm(null)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={salvar} style={btnPri} data-testid="campanha-f-salvar">{form.id ? 'Salvar' : 'Criar campanha'}</button>
            </div>
          </div>
        </div>
      )}

      {ligarAlvo && (
        <div role="dialog" aria-modal="true" aria-label="Ligar jobs à campanha" style={modalWrap} onClick={() => !busy && setLigarAlvo(null)}>
          <div style={modalBox} onClick={(e) => e.stopPropagation()} data-testid="campanha-ligar-modal">
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: '0 0 4px', color: TEXTO }}>Ligar jobs · {ligarAlvo.nome}</h2>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '0 0 12px' }}>Inclua jobs e fees (contratos) sem campanha, ou remova os que já estão nesta.</p>
            <div style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, textTransform: 'uppercase', marginBottom: 6 }}>Nesta campanha ({jobsCampanha.length})</div>
            {jobsCampanha.length === 0 ? <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, marginBottom: 12 }}>Nenhum job ligado ainda.</div>
              : <div style={{ marginBottom: 12 }}>{jobsCampanha.map((j) => (
                  <div key={j.id} style={linhaJob}><span>{j.titulo} · {brl(Number(j.valor_job ?? 0))}</span><button disabled={busy} onClick={() => void desvincular(j.id)} style={btnDel} data-testid={`campanha-desligar-${j.id}`}>Remover</button></div>
                ))}</div>}
            <div style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, textTransform: 'uppercase', marginBottom: 6 }}>Jobs sem campanha ({jobsLivres.length})</div>
            {jobsLivres.length === 0 ? <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM }}>Não há jobs livres para ligar.</div>
              : <div>{jobsLivres.map((j) => (
                  <div key={j.id} style={linhaJob}><span>{j.titulo} · {brl(Number(j.valor_job ?? 0))}</span><button disabled={busy} onClick={() => void vincular(j.id)} style={btnOk} data-testid={`campanha-vincular-${j.id}`}>Ligar</button></div>
                ))}</div>}

            {/* req c454ac85 fatia 2c: fees (contratos recorrentes) ligados à campanha. O fee mensal é informativo
                aqui — não entra no resultado da campanha nesta fatia (ver o "?" da coluna Fees). */}
            <div style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, textTransform: 'uppercase', margin: '16px 0 6px' }}>Fees (contratos) nesta campanha ({contratosCampanha.length})<AjudaCampo chave="pm.campanhas.col_contratos" rota={ROTA} /></div>
            {contratosCampanha.length === 0 ? <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, marginBottom: 12 }}>Nenhum fee ligado ainda.</div>
              : <div style={{ marginBottom: 12 }}>{contratosCampanha.map((k) => (
                  <div key={k.id} style={linhaJob}><span>{k.cliente_nome || 'Contrato'} · {brl(Number(k.fee_mensal ?? 0))}/mês</span><button disabled={busy} onClick={() => void desvincularContrato(k.id)} style={btnDel} data-testid={`campanha-fee-desligar-${k.id}`}>Remover</button></div>
                ))}</div>}
            <div style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, textTransform: 'uppercase', marginBottom: 6 }}>Fees sem campanha ({contratosLivres.length})</div>
            {contratosLivres.length === 0 ? <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM }}>Não há fees livres para ligar.</div>
              : <div>{contratosLivres.map((k) => (
                  <div key={k.id} style={linhaJob}><span>{k.cliente_nome || 'Contrato'} · {brl(Number(k.fee_mensal ?? 0))}/mês</span><button disabled={busy} onClick={() => void vincularContrato(k.id)} style={btnOk} data-testid={`campanha-fee-vincular-${k.id}`}>Ligar</button></div>
                ))}</div>}

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 'var(--ps-space-4)' }}>
              <button disabled={busy} onClick={() => setLigarAlvo(null)} style={btnGhost} data-testid="campanha-ligar-fechar">Fechar</button>
            </div>
          </div>
        </div>
      )}

      {excluirAlvo && (
        <div role="dialog" aria-modal="true" aria-label="Excluir campanha" style={modalWrap} onClick={() => setExcluirAlvo(null)}>
          <div style={{ ...modalBox, maxWidth: 'var(--ps-formulario-max)' }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: 0, color: TEXTO }}>Excluir campanha</h2>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '8px 0 0' }}>A exclusão é rastreável (soft-delete) e fica registrada na auditoria. Os jobs ligados voltam a ficar sem campanha (nenhum job é apagado).</p>
            <label style={{ display: 'block', marginTop: 'var(--ps-space-4)' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: TEXTO }}>Motivo da exclusão<AjudaCampo chave="pm.campanhas.acao_excluir" rota={ROTA} /></span>
              <textarea value={motivoExcluir} onChange={(e) => setMotivoExcluir(e.target.value)} rows={3} autoFocus placeholder="Ex.: cadastrada em duplicidade…" style={{ ...inp, resize: 'vertical' }} data-testid="campanha-excluir-motivo" />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)', marginTop: 'var(--ps-space-4)' }}>
              <button disabled={busy} onClick={() => setExcluirAlvo(null)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={() => void confirmarExcluir()} style={btnDelSolido} data-testid="campanha-excluir-confirmar">Excluir</button>
            </div>
          </div>
        </div>
      )}
      {toast && <div style={toastStyle}>{toast}</div>}
    </PaginaPremium>
  )
}

function Campo({ label, ajuda, children, flex }: { label: string; ajuda: string; children: ReactNode; flex?: boolean }) {
  return <label data-ajuda={ajuda} style={{ display: 'block', marginBottom: 'var(--ps-space-3)', flex: flex ? '1 1 140px' : undefined }}>
    <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, display: 'inline-flex', alignItems: 'center' }}>{label}<AjudaCampo chave={ajuda} rota={ROTA} /></span>
    {children}
  </label>
}
function Th({ children, chave }: { children?: ReactNode; chave?: string }) { return <th style={{ textAlign: 'left', padding: '8px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', color: TEXTM }}>{children}{chave && <AjudaCampo chave={chave} rota={ROTA} />}</th> }
function Td({ children, style }: { children?: ReactNode; style?: CSSProperties }) { return <td style={{ padding: '8px 12px', color: TEXTO, ...style }}>{children}</td> }
const botaoBase: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 700 }
const btnPri: CSSProperties = { ...botaoBase, border: 'none', background: DESTAQUE, color: CONTRASTE, borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', minHeight: 42 }
const btnOk: CSSProperties = { ...botaoBase, border: `1px solid ${VERDE}`, color: VERDE, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '5px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, minHeight: 36 }
const btnGhost: CSSProperties = { ...botaoBase, border: `1px solid ${BORDA}`, color: TEXTO, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '5px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, minHeight: 36 }
const btnDel: CSSProperties = { ...botaoBase, border: `1px solid ${VERMELHO}`, color: VERMELHO, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '5px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, minHeight: 36 }
const btnDelSolido: CSSProperties = { ...botaoBase, border: 'none', background: VERMELHO, color: CONTRASTE, borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', minHeight: 42 }
const inp: CSSProperties = { width: '100%', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '9px 10px', fontSize: 'var(--ps-fs-sm)', marginTop: 4, boxSizing: 'border-box', minHeight: 40, color: TEXTO, background: SUPERF }
const linhaJob: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 'var(--ps-fs-sm)', color: TEXTO, padding: '6px 0', borderTop: `1px solid ${BORDA}` }
const toastStyle: CSSProperties = { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: ESTRUT, color: CONTRASTE, padding: '10px 18px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', zIndex: 80 }
const modalWrap: CSSProperties = { position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-estrutura) 45%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--ps-space-4)', zIndex: 70 }
const modalBox: CSSProperties = { background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-5)', width: '100%', maxWidth: 480, maxHeight: '90vh', overflowY: 'auto', boxShadow: 'var(--ps-sombra)' }
