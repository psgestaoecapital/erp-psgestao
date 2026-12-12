'use client'

// SPEC PM-1 · Configurações do Sistema (P&M). Abas: Alertas (semáforo), Funil, Listas, Proposta,
// Comissão. RD-58: nada de "em breve" — cada aba tem conteúdo real. RD-26: reusa os RPCs existentes
// (fn_funil_etapa_*, fn_agency_config_*). Comissão é read-only (não há cadastro de régua — decisão CEO 28/08).

import { useCallback, useEffect, useState } from 'react'
import { Gauge, Workflow, List, FileText, Banknote, Timer, X, Route, Tags, SlidersHorizontal, Users } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium' // kit RD-106 — casco estreito (--ps-formulario-max)
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { parseNumBR } from '@/lib/num'

// RD-106 (CEO 28/11): paleta do chrome vinda do Padrão de Tela PS no banco (tokens --ps-*, publicados pelo
// ThemeApplier a partir de fn_ui_padrao_vigente). Fundo branco é o padrão; semáforo (verde/vermelho) é FIXO.
const ESP = 'var(--ps-estrutura)', GOLD = 'var(--ps-destaque)', LINE = 'var(--ps-borda)', MUT = 'var(--ps-texto-suave)'
const VERDE = 'var(--ps-verde)', VERM = 'var(--ps-vermelho)'
const brl = (n: number) => `R$ ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`

type Aba = 'alertas' | 'funil' | 'listas' | 'tipos' | 'campos' | 'grupos' | 'proposta' | 'comissao' | 'medicao' | 'roteamento'
// RD-106: ícones do kit (lucide, traço fino) no lugar dos emoji das abas.
const ABAS: { id: Aba; label: string; icone: React.ReactNode }[] = [
  { id: 'alertas', label: 'Alertas e prazos', icone: <Gauge size={15} strokeWidth={1.75} aria-hidden /> },
  { id: 'funil', label: 'Funil', icone: <Workflow size={15} strokeWidth={1.75} aria-hidden /> },
  { id: 'listas', label: 'Listas', icone: <List size={15} strokeWidth={1.75} aria-hidden /> },
  { id: 'tipos', label: 'Tipos de item', icone: <Tags size={15} strokeWidth={1.75} aria-hidden /> },
  { id: 'campos', label: 'Campos do cliente', icone: <SlidersHorizontal size={15} strokeWidth={1.75} aria-hidden /> },
  { id: 'grupos', label: 'Grupos / segmentação', icone: <Users size={15} strokeWidth={1.75} aria-hidden /> },
  { id: 'proposta', label: 'Proposta', icone: <FileText size={15} strokeWidth={1.75} aria-hidden /> },
  { id: 'comissao', label: 'Comissões', icone: <Banknote size={15} strokeWidth={1.75} aria-hidden /> },
  { id: 'medicao', label: 'Medição por etapa', icone: <Timer size={15} strokeWidth={1.75} aria-hidden /> },
  { id: 'roteamento', label: 'Roteamento', icone: <Route size={15} strokeWidth={1.75} aria-hidden /> },
]

export default function PMConfiguracoesPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [aba, setAba] = useState<Aba>('alertas')

  return (
    <PaginaPremium titulo="Configurações do Sistema" subtitulo="P&M · Configurações" estreito>
      <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', flexWrap: 'wrap', marginBottom: 'var(--ps-space-4, 16px)' }}>
        {ABAS.map((a) => (
          <button key={a.id} type="button" onClick={() => setAba(a.id)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-1, 4px)', fontWeight: 600, padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)', borderRadius: 'var(--ps-raio-botao, 8px)', cursor: 'pointer',
              fontSize: 'var(--ps-fs-sm, 14px)',
              border: `1px solid ${aba === a.id ? GOLD : LINE}`,
              background: aba === a.id ? 'color-mix(in srgb, var(--ps-destaque) 12%, var(--ps-superficie))' : 'var(--ps-superficie)', color: ESP }}>
            {a.icone}{a.label}
          </button>
        ))}
      </div>

      {aba === 'alertas' && <AbaAlertas empresa={empresa} />}
      {aba === 'funil' && <AbaFunil empresa={empresa} />}
      {aba === 'listas' && <AbaListas empresa={empresa} />}
      {aba === 'tipos' && <AbaTiposItem empresa={empresa} />}
      {aba === 'campos' && <AbaCamposCliente empresa={empresa} />}
      {aba === 'grupos' && <AbaGruposCliente empresa={empresa} />}
      {aba === 'proposta' && <AbaProposta empresa={empresa} />}
      {aba === 'comissao' && <AbaComissao empresa={empresa} />}
      {aba === 'medicao' && <AbaMedicao empresa={empresa} />}
      {aba === 'roteamento' && <AbaRoteamento empresa={empresa} />}
    </PaginaPremium>
  )
}

function Card({ children }: { children: React.ReactNode }) {
  return <div style={{ background: 'var(--ps-superficie)', border: `0.5px solid ${LINE}`, borderRadius: 12, padding: 16 }}>{children}</div>
}
function Msg({ m }: { m: string }) {
  if (!m) return null
  const err = m.startsWith('Erro')
  return <div style={{ marginTop: 12, padding: '8px 12px', borderRadius: 8, fontSize: 'var(--ps-fs-xs)', background: err ? 'color-mix(in srgb, var(--ps-vermelho) 12%, transparent)' : 'color-mix(in srgb, var(--ps-verde) 12%, transparent)', color: err ? VERM : VERDE, border: `0.5px solid ${LINE}` }}>{m}</div>
}

// ── Alertas: régua do semáforo do funil de leads ────────────────────────────────
function AbaAlertas({ empresa }: { empresa: string | null }) {
  const [amarelo, setAmarelo] = useState(7)
  const [vermelho, setVermelho] = useState(10)
  const [salvo, setSalvo] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const carregar = useCallback(async () => {
    if (!empresa) return
    setMsg('')
    const { data } = await supabase.from('crm_alerta_config').select('id, dias_amarelo, dias_vermelho')
      .eq('company_id', empresa).eq('funil', 'leads').is('etapa', null).maybeSingle()
    if (data) { setAmarelo(data.dias_amarelo as number); setVermelho(data.dias_vermelho as number); setSalvo(true) }
    else { setAmarelo(7); setVermelho(10); setSalvo(false) }
  }, [empresa])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  async function salvar() {
    if (!empresa) return
    if (vermelho < amarelo) { setMsg('Erro: o vermelho deve ser maior ou igual ao amarelo.'); return }
    if (amarelo < 1 || vermelho < 1) { setMsg('Erro: os prazos precisam ser de pelo menos 1 dia.'); return }
    setBusy(true); setMsg('')
    // RD-98 p4: salvar rastreável — RPC grava audit_log (quem/quando/antes/depois), em vez da escrita direta.
    const { data, error } = await supabase.rpc('fn_pm_config_alertas_salvar', { p_company_id: empresa, p_dias_amarelo: amarelo, p_dias_vermelho: vermelho })
    setBusy(false)
    if (error) { setMsg(erroAmigavel(error)); return }
    const r = data as { ok: boolean; erro?: string } | null
    if (!r?.ok) { setMsg(codigoAmigavel(r?.erro, 'Não foi possível salvar a régua.')); return }
    setMsg('Régua salva. O kanban de leads já reflete (sem recarregar).')
    void carregar()
  }

  return (
    <Card>
      <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, fontWeight: 700, marginBottom: 4 }}>Prazos do funil de leads</div>
      <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginBottom: 14 }}>Dias que um lead pode ficar parado numa etapa antes de virar âmbar (atenção) e vermelho (atrasado). Vale para todas as etapas.</div>
      {!salvo && <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP, background: 'color-mix(in srgb, var(--ps-destaque) 10%, var(--ps-superficie))', border: `0.5px solid ${GOLD}`, borderRadius: 8, padding: '8px 10px', marginBottom: 12 }}>Ainda usando o padrão do sistema (amarelo 3 · vermelho 7). Salve para aplicar a sua régua.</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
        <label><span style={lblS}>Dias para âmbar<AjudaCampo chave="pm.config.alertas_ambar" /></span><input type="number" min={1} value={amarelo} onChange={(e) => setAmarelo(Math.max(1, Number(e.target.value) || 1))} style={inp} /></label>
        <label><span style={lblS}>Dias para vermelho<AjudaCampo chave="pm.config.alertas_vermelho" /></span><input type="number" min={1} value={vermelho} onChange={(e) => setVermelho(Math.max(1, Number(e.target.value) || 1))} style={inp} /></label>
      </div>
      <Msg m={msg} />
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
        <button onClick={() => void salvar()} disabled={busy || !empresa} style={btnPrim(busy || !empresa)}>{busy ? 'Salvando…' : 'Salvar régua'}</button>
      </div>
    </Card>
  )
}

// ── Funil: renomear etapas, cor, ativo. A CHAVE não muda (bug que sumiu com leads). ─────────────
type Etapa = { id: string; chave: string; rotulo: string; ordem: number; cor: string | null; tipo_etapa: string; ativo: boolean }
function AbaFunil({ empresa }: { empresa: string | null }) {
  const [etapas, setEtapas] = useState<Etapa[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const carregar = useCallback(async () => {
    if (!empresa) return
    const { data } = await supabase.rpc('fn_funil_etapas_listar', { p_company_id: empresa, p_tipo_funil: 'leads' })
    setEtapas(((data ?? []) as Etapa[]).slice().sort((a, b) => a.ordem - b.ordem))
  }, [empresa])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  async function salvar(e: Etapa) {
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('fn_funil_etapa_salvar', { p_campos: { id: e.id, rotulo: e.rotulo, ordem: e.ordem, cor: e.cor, tipo_etapa: e.tipo_etapa, ativo: e.ativo } })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || (j && j.ok === false)) { setMsg(error ? erroAmigavel(error) : codigoAmigavel(j?.erro)); return }
    setMsg('Etapa salva.'); void carregar()
  }
  const patch = (id: string, p: Partial<Etapa>) => setEtapas((arr) => arr.map((x) => (x.id === id ? { ...x, ...p } : x)))

  return (
    <Card>
      <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, fontWeight: 700, marginBottom: 4 }}>Etapas do funil de leads</div>
      <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginBottom: 6 }}>Renomeie e ajuste cor/ordem. <strong>A chave interna não muda</strong> — é o que garante que nenhum lead se perca ao renomear.</div>
      {etapas.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr 70px auto auto', gap: 8, padding: '0 10px', marginBottom: 2, alignItems: 'center' }}>
          <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, fontFamily: 'monospace' }}>chave</span>
          <span style={lblS}>Nome da etapa<AjudaCampo chave="pm.config.funil_rotulo" /></span>
          <span style={lblS}>Cor<AjudaCampo chave="pm.config.funil_cor" /></span>
          <span style={{ ...lblS, gridColumn: '4 / 6' }}>Situação / salvar<AjudaCampo chave="pm.config.funil_situacao" /></span>
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {etapas.map((e) => (
          <div key={e.id} data-ajuda="pm.config.funil_rotulo pm.config.funil_cor pm.config.funil_situacao" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr 70px auto auto', gap: 8, alignItems: 'center', border: `1px solid ${LINE}`, borderRadius: 8, padding: '8px 10px' }}>
            <span title={`chave: ${e.chave}`} style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, fontFamily: 'monospace', maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.chave}</span>
            <input value={e.rotulo} onChange={(ev) => patch(e.id, { rotulo: ev.target.value })} style={inp} />
            {/* #E7DECF: valor inicial do seletor de cor nativo — <input type="color"> exige hex literal no value, não aceita var(--ps-*). */}
            <input type="color" value={e.cor ?? '#E7DECF'} onChange={(ev) => patch(e.id, { cor: ev.target.value })} style={{ width: 42, height: 32, border: `1px solid ${LINE}`, borderRadius: 6, background: 'var(--ps-superficie)', cursor: 'pointer' }} />
            <button type="button" onClick={() => patch(e.id, { ativo: !e.ativo })} title="Ativa/oculta a etapa" style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, padding: '5px 8px', borderRadius: 6, cursor: 'pointer', border: `1px solid ${LINE}`, background: e.ativo ? 'color-mix(in srgb, var(--ps-verde) 16%, var(--ps-superficie))' : 'var(--ps-fundo)', color: e.ativo ? VERDE : MUT }}>{e.ativo ? 'ativa' : 'oculta'}</button>
            <button type="button" disabled={busy} onClick={() => void salvar(e)} style={btnPrim(busy)}>Salvar</button>
          </div>
        ))}
        {etapas.length === 0 && <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>Nenhuma etapa configurada.</div>}
      </div>
      <Msg m={msg} />
    </Card>
  )
}

// ── Listas: opções reutilizáveis (area_equipe, periodicidade, unidade) via fn_agency_config_* ────
type Opcao = { id: string; valor: string; rotulo: string; ordem: number; ativo: boolean }
const LISTAS = [
  { id: 'area_equipe', label: 'Áreas / equipe' },
  { id: 'periodicidade', label: 'Periodicidade' },
  { id: 'unidade', label: 'Unidades' },
  { id: 'rede_social', label: 'Redes sociais' },   // Social (03/10): redes dos posts do planejamento
]
function AbaListas({ empresa }: { empresa: string | null }) {
  const [lista, setLista] = useState('area_equipe')
  const [rows, setRows] = useState<Opcao[]>([])
  const [novoRot, setNovoRot] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  // RD-106: confirmação pelo kit (sem window.confirm cru do navegador)
  const [confExcluir, setConfExcluir] = useState<Opcao | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) return
    const { data } = await supabase.rpc('fn_agency_config_listar', { p_company_id: empresa, p_lista: lista })
    setRows(((data ?? []) as Opcao[]).slice().sort((a, b) => a.ordem - b.ordem))
  }, [empresa, lista])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  async function salvar(campos: Record<string, unknown>) {
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('fn_agency_config_salvar', { p_campos: { lista, ...campos } })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || (j && j.ok === false)) { setMsg(error ? erroAmigavel(error) : codigoAmigavel(j?.erro)); return }
    void carregar()
  }
  function pedirExcluir(o: Opcao) { setMsg(''); setConfExcluir(o) }
  async function confirmarExcluir() {
    const o = confExcluir
    if (!o) return
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('fn_agency_config_excluir', { p_id: o.id })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string; mensagem?: string } | null
    if (error) { setConfExcluir(null); setMsg(erroAmigavel(error)); return }
    if (j && j.ok === false) { setConfExcluir(null); setMsg(j.mensagem ?? (j.erro === 'opcao_em_uso' ? 'Opção em uso — oculte em vez de remover.' : codigoAmigavel(j.erro, 'Não foi possível remover a opção.'))); return }
    setConfExcluir(null); void carregar()
  }
  async function adicionar() {
    const r = novoRot.trim()
    if (!r) return
    await salvar({ valor: r.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''), rotulo: r, ordem: (rows.at(-1)?.ordem ?? 0) + 10, ativo: true })
    setNovoRot('')
  }

  return (
    <Card>
      <span style={{ ...lblS, marginBottom: 6 }}>Tipo de lista<AjudaCampo chave="pm.config.listas_tipo" /></span>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {LISTAS.map((l) => (
          <button key={l.id} type="button" onClick={() => setLista(l.id)} style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 600, padding: '5px 10px', borderRadius: 8, cursor: 'pointer', border: `1px solid ${lista === l.id ? GOLD : LINE}`, background: lista === l.id ? 'color-mix(in srgb, var(--ps-destaque) 10%, var(--ps-superficie))' : 'var(--ps-superficie)', color: ESP }}>{l.label}</button>
        ))}
      </div>
      {rows.length > 0 && <span style={{ ...lblS, marginBottom: 6 }}>Opção (texto · ativa/oculta · remover)<AjudaCampo chave="pm.config.listas_rotulo" /></span>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {rows.map((o) => (
          <div key={o.id} data-ajuda="pm.config.listas_rotulo" style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 8, alignItems: 'center', border: `1px solid ${LINE}`, borderRadius: 8, padding: '7px 10px' }}>
            <input value={o.rotulo} onChange={(e) => setRows((arr) => arr.map((x) => (x.id === o.id ? { ...x, rotulo: e.target.value } : x)))} onBlur={() => void salvar({ id: o.id, valor: o.valor, rotulo: o.rotulo, ordem: o.ordem, ativo: o.ativo })} style={inp} />
            <button type="button" onClick={() => void salvar({ id: o.id, valor: o.valor, rotulo: o.rotulo, ordem: o.ordem, ativo: !o.ativo })} style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, padding: '5px 8px', borderRadius: 6, cursor: 'pointer', border: `1px solid ${LINE}`, background: o.ativo ? 'color-mix(in srgb, var(--ps-verde) 16%, var(--ps-superficie))' : 'var(--ps-fundo)', color: o.ativo ? VERDE : MUT }}>{o.ativo ? 'ativa' : 'oculta'}</button>
            <button type="button" disabled={busy} onClick={() => pedirExcluir(o)} title="Remover" aria-label="Remover opção" style={{ ...btnGhost, color: VERM, borderColor: VERM, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><X size={14} strokeWidth={2} aria-hidden /></button>
          </div>
        ))}
        {rows.length === 0 && <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>Nenhuma opção nesta lista ainda.</div>}
      </div>
      {confExcluir && (
        <div style={{ border: `1px solid ${VERM}`, background: 'color-mix(in srgb, var(--ps-vermelho) 8%, transparent)', borderRadius: 8, padding: '10px 12px', marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)' }}>Remover a opção <strong>{confExcluir.rotulo}</strong>?</span>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" onClick={() => setConfExcluir(null)} style={btnGhost}>Cancelar</button>
            <button type="button" disabled={busy} onClick={() => void confirmarExcluir()} style={{ ...btnGhost, borderColor: VERM, color: 'var(--ps-superficie)', background: VERM }}>Remover</button>
          </div>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center' }}>
        <label style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 6 }}>
          <input value={novoRot} onChange={(e) => setNovoRot(e.target.value)} placeholder="Nova opção…" style={inp} onKeyDown={(e) => { if (e.key === 'Enter') void adicionar() }} />
          <AjudaCampo chave="pm.config.listas_nova" />
        </label>
        <button type="button" disabled={busy || !novoRot.trim()} onClick={() => void adicionar()} style={btnPrim(busy || !novoRot.trim())}>Adicionar</button>
      </div>
      <Msg m={msg} />
    </Card>
  )
}

// ── Tipos de item (tela 10 · req 3fb74697): catálogo de tipos de trabalho/entrega da agência ─────
// CRUD por fn_agency_job_tipo_listar / fn_agency_job_tipo_salvar (RPCs guardadas por empresa). O tipo
// classifica cada job; mais adiante liga-se ao modelo de etapas (tela 5). Desativar preserva o histórico.
type JobTipo = { id: string; codigo: string; nome: string; ordem: number; ativo: boolean; servico_id: string | null; servico_nome?: string | null }
type ServicoOpc = { id: string; nome: string; ativo?: boolean }
function AbaTiposItem({ empresa }: { empresa: string | null }) {
  const [rows, setRows] = useState<JobTipo[]>([])
  const [servicos, setServicos] = useState<ServicoOpc[]>([])
  const [novoNome, setNovoNome] = useState('')
  const [busy, setBusy] = useState(false)
  const [carregou, setCarregou] = useState(false)
  const [msg, setMsg] = useState('')

  const carregar = useCallback(async () => {
    if (!empresa) { setRows([]); setServicos([]); setCarregou(true); return }
    const [tiposRes, servRes] = await Promise.all([
      supabase.rpc('fn_agency_job_tipo_listar', { p_company_id: empresa, p_so_ativos: false }),
      supabase.rpc('fn_agency_servico_listar', { p_company_id: empresa, p_incluir_inativos: false }),
    ])
    if (tiposRes.error) { setMsg(erroAmigavel(tiposRes.error, 'Não foi possível carregar os tipos de item. Tente de novo.')); setCarregou(true); return }
    const j = tiposRes.data as { tipos?: JobTipo[] } | null
    setRows(((j?.tipos ?? []) as JobTipo[]).slice().sort((a, b) => (a.ordem - b.ordem) || a.nome.localeCompare(b.nome)))
    const sj = servRes.data as { servicos?: ServicoOpc[] } | null
    setServicos(((sj?.servicos ?? []) as ServicoOpc[]).slice().sort((a, b) => a.nome.localeCompare(b.nome)))
    setCarregou(true)
  }, [empresa])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  async function salvar(payload: Record<string, unknown>) {
    if (!empresa || busy) return
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('fn_agency_job_tipo_salvar', { p_company_id: empresa, p_payload: payload })
    setBusy(false)
    const j = data as { ok?: boolean } | null
    if (error || !j?.ok) { setMsg(erroAmigavel(error, 'Não foi possível salvar o tipo de item. Tente de novo.')); return }
    await carregar()
  }
  async function adicionar() {
    const nome = novoNome.trim()
    if (!nome) { setMsg('Informe o nome do tipo de item.'); return }
    await salvar({ nome, ordem: (rows.at(-1)?.ordem ?? 0) + 1, ativo: true })
    setNovoNome('')
  }
  const patch = (id: string, p: Partial<JobTipo>) => setRows((arr) => arr.map((x) => (x.id === id ? { ...x, ...p } : x)))

  return (
    <Card>
      <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, fontWeight: 700, marginBottom: 4 }}>Tipos de item</div>
      <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginBottom: 12 }}>Os tipos de trabalho que a agência produz (ex.: post de social media, peça de design, vídeo). Cada job pode ser classificado por um tipo. Para não perder o histórico, <strong>desative</strong> em vez de apagar o que não usa mais.</div>
      {rows.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr minmax(150px, 220px) auto', gap: 8, padding: '0 10px', marginBottom: 2, alignItems: 'center' }}>
          <span style={lblS}>Nome do tipo<AjudaCampo chave="pm.config.job_tipo_nome" /></span>
          <span style={lblS}>Modelo de etapas<AjudaCampo chave="pm.config.job_tipo_modelo" /></span>
          <span style={lblS}>Ativo<AjudaCampo chave="pm.config.job_tipo_ativo" /></span>
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {rows.map((o) => (
          <div key={o.id} data-ajuda="pm.config.job_tipo_nome pm.config.job_tipo_modelo pm.config.job_tipo_ativo" style={{ display: 'grid', gridTemplateColumns: '1fr minmax(150px, 220px) auto', gap: 8, alignItems: 'center', border: `1px solid ${LINE}`, borderRadius: 8, padding: '7px 10px' }}>
            <input value={o.nome} onChange={(e) => patch(o.id, { nome: e.target.value })} onBlur={() => { if (o.nome.trim()) void salvar({ id: o.id, nome: o.nome, ordem: o.ordem, ativo: o.ativo }) }} style={inp} aria-label="Nome do tipo de item" />
            <select value={o.servico_id ?? ''} disabled={busy} onChange={(e) => { const v = e.target.value || null; patch(o.id, { servico_id: v }); void salvar({ id: o.id, nome: o.nome, ordem: o.ordem, ativo: o.ativo, servico_id: v }) }} style={inp} aria-label="Modelo de etapas do tipo de item">
              <option value="">Sem modelo</option>
              {o.servico_id && !servicos.some((s) => s.id === o.servico_id) && <option value={o.servico_id}>{o.servico_nome ?? 'Serviço inativo'}</option>}
              {servicos.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
            </select>
            <button type="button" disabled={busy} onClick={() => void salvar({ id: o.id, nome: o.nome, ordem: o.ordem, ativo: !o.ativo })} title={o.ativo ? 'Clique para desativar' : 'Clique para ativar'} style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, padding: '5px 10px', borderRadius: 6, cursor: busy ? 'default' : 'pointer', border: `1px solid ${o.ativo ? VERDE : LINE}`, background: o.ativo ? 'color-mix(in srgb, var(--ps-verde) 16%, var(--ps-superficie))' : 'var(--ps-fundo)', color: o.ativo ? VERDE : MUT }}>{o.ativo ? 'ativo' : 'inativo'}</button>
          </div>
        ))}
        {carregou && rows.length === 0 && <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>Nenhum tipo de item ainda. Cadastre o primeiro abaixo (ex.: Post de social media).</div>}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center' }}>
        <label style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 6 }}>
          <input value={novoNome} onChange={(e) => setNovoNome(e.target.value)} placeholder="Novo tipo (ex.: Reels)…" style={inp} onKeyDown={(e) => { if (e.key === 'Enter') void adicionar() }} aria-label="Novo tipo de item" />
          <AjudaCampo chave="pm.config.job_tipo_nova" />
        </label>
        <button type="button" disabled={busy || !novoNome.trim() || !empresa} onClick={() => void adicionar()} style={btnPrim(busy || !novoNome.trim() || !empresa)}>Adicionar</button>
      </div>
      <Msg m={msg} />
    </Card>
  )
}

// ── Campos do cliente (tela 17 · req 01cb4f46): campos ADICIONAIS do cadastro de cliente da agência ──
// "ref. mercado: Campos adicionais, datas personalizadas e grupos/segmentação no cadastro de pessoa."
// CRUD por fn_agency_cliente_campo_def_listar / _salvar / _excluir (RPCs SECURITY DEFINER guardadas por
// empresa). O backend já existia; esta é a tela para o usuário criar/editar os campos sem ajuda técnica.
// Tipos aceitos pelo banco: texto, numero, data, lista, booleano. Desativar preserva os valores já
// preenchidos; a chave não muda depois de criada (RD-98: incluir, editar, desativar e excluir visíveis).
type CampoDef = { id: string; chave: string; rotulo: string; tipo: string; opcoes: string[]; obrigatorio: boolean; ordem: number; ativo: boolean }
const TIPOS_CAMPO: { v: string; l: string }[] = [
  { v: 'texto', l: 'Texto' }, { v: 'numero', l: 'Número' }, { v: 'data', l: 'Data' },
  { v: 'lista', l: 'Lista de opções' }, { v: 'booleano', l: 'Sim / Não' },
]
const opcoesParaTexto = (o: unknown): string => Array.isArray(o) ? o.map((x) => String(x)).join(', ') : ''
const textoParaOpcoes = (t: string): string[] => {
  const vistos = new Set<string>(); const out: string[] = []
  for (const p of t.split(',').map((x) => x.trim()).filter(Boolean)) { const k = p.toLowerCase(); if (!vistos.has(k)) { vistos.add(k); out.push(p) } }
  return out
}
function AbaCamposCliente({ empresa }: { empresa: string | null }) {
  const [rows, setRows] = useState<CampoDef[]>([])
  const [busy, setBusy] = useState(false)
  const [carregou, setCarregou] = useState(false)
  const [msg, setMsg] = useState('')
  const [confirmaExcluir, setConfirmaExcluir] = useState<string | null>(null)
  const [nRotulo, setNRotulo] = useState('')
  const [nChave, setNChave] = useState('')
  const [nTipo, setNTipo] = useState('texto')
  const [nOpcoes, setNOpcoes] = useState('')
  const [nObrig, setNObrig] = useState(false)

  const carregar = useCallback(async () => {
    if (!empresa) { setRows([]); setCarregou(true); return }
    const { data, error } = await supabase.rpc('fn_agency_cliente_campo_def_listar', { p_company_id: empresa, p_incluir_inativos: true })
    if (error) { setMsg(erroAmigavel(error, 'Não foi possível carregar os campos do cliente. Tente de novo.')); setCarregou(true); return }
    const j = data as { ok?: boolean; itens?: CampoDef[]; erro?: string } | null
    if (!j?.ok) { setMsg(j?.erro ? `Erro: ${j.erro}` : erroAmigavel(error, 'Não foi possível carregar os campos do cliente.')); setCarregou(true); return }
    setRows((j.itens ?? []).map((c) => ({ ...c, opcoes: Array.isArray(c.opcoes) ? c.opcoes : [] })))
    setCarregou(true)
  }, [empresa])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  async function salvar(c: Partial<CampoDef> & { chave: string; rotulo: string; tipo: string }) {
    if (!empresa || busy) return false
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('fn_agency_cliente_campo_def_salvar', {
      p_company_id: empresa, p_id: c.id ?? null, p_chave: c.chave, p_rotulo: c.rotulo, p_tipo: c.tipo,
      p_opcoes: c.tipo === 'lista' ? (c.opcoes ?? []) : [], p_obrigatorio: c.obrigatorio ?? false,
      p_ordem: c.ordem ?? (rows.at(-1)?.ordem ?? 0) + 1, p_ativo: c.ativo ?? true,
    })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setMsg(j?.erro ? `Erro: ${j.erro}` : erroAmigavel(error, 'Não foi possível salvar o campo. Tente de novo.')); return false }
    await carregar(); return true
  }
  async function excluir(id: string) {
    if (!empresa || busy) return
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('fn_agency_cliente_campo_def_excluir', { p_id: id })
    setBusy(false); setConfirmaExcluir(null)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setMsg(j?.erro ? `Erro: ${j.erro}` : erroAmigavel(error, 'Não foi possível excluir o campo. Tente de novo.')); return }
    await carregar()
  }
  async function adicionar() {
    const rotulo = nRotulo.trim(), chave = nChave.trim().toLowerCase()
    if (!rotulo) { setMsg('Informe o rótulo do campo.'); return }
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(chave)) { setMsg('Chave inválida: use letras minúsculas, números e "_", começando por letra.'); return }
    if (nTipo === 'lista' && textoParaOpcoes(nOpcoes).length === 0) { setMsg('Informe ao menos uma opção para o campo do tipo Lista.'); return }
    const ok = await salvar({ chave, rotulo, tipo: nTipo, opcoes: textoParaOpcoes(nOpcoes), obrigatorio: nObrig })
    if (ok) { setNRotulo(''); setNChave(''); setNTipo('texto'); setNOpcoes(''); setNObrig(false) }
  }
  const patch = (id: string, p: Partial<CampoDef>) => setRows((arr) => arr.map((x) => (x.id === id ? { ...x, ...p } : x)))

  return (
    <Card>
      <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, fontWeight: 700, marginBottom: 4 }}>Campos do cliente</div>
      <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginBottom: 12 }}>Campos adicionais que a agência guarda no cadastro de cada cliente — segmento, datas, limites, o que o seu fluxo precisar. Para não perder o que já foi preenchido, <strong>desative</strong> em vez de excluir o que não usa mais. A chave não muda depois de criada.</div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {rows.map((o) => (
          <div key={o.id} data-ajuda="pm.config.campo_rotulo pm.config.campo_chave pm.config.campo_tipo pm.config.campo_opcoes pm.config.campo_obrigatorio pm.config.campo_ativo" style={{ border: `1px solid ${LINE}`, borderRadius: 8, padding: '8px 10px', opacity: o.ativo ? 1 : 0.65 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr auto auto auto', gap: 8, alignItems: 'center' }}>
              <input value={o.rotulo} onChange={(e) => patch(o.id, { rotulo: e.target.value })} onBlur={() => { if (o.rotulo.trim()) void salvar(o) }} style={inp} aria-label="Rótulo do campo" />
              <select value={o.tipo} disabled={busy} onChange={(e) => { const tipo = e.target.value; patch(o.id, { tipo }); void salvar({ ...o, tipo }) }} style={inp} aria-label="Tipo do campo">
                {TIPOS_CAMPO.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
              </select>
              <button type="button" disabled={busy} onClick={() => void salvar({ ...o, obrigatorio: !o.obrigatorio })} title={o.obrigatorio ? 'Obrigatório — clique para tornar opcional' : 'Opcional — clique para tornar obrigatório'} style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, padding: '5px 10px', borderRadius: 6, cursor: busy ? 'default' : 'pointer', border: `1px solid ${o.obrigatorio ? GOLD : LINE}`, background: o.obrigatorio ? 'color-mix(in srgb, var(--ps-destaque) 14%, var(--ps-superficie))' : 'var(--ps-fundo)', color: o.obrigatorio ? ESP : MUT }}>{o.obrigatorio ? 'obrigatório' : 'opcional'}</button>
              <button type="button" disabled={busy} onClick={() => void salvar({ ...o, ativo: !o.ativo })} title={o.ativo ? 'Clique para desativar' : 'Clique para ativar'} style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, padding: '5px 10px', borderRadius: 6, cursor: busy ? 'default' : 'pointer', border: `1px solid ${o.ativo ? VERDE : LINE}`, background: o.ativo ? 'color-mix(in srgb, var(--ps-verde) 16%, var(--ps-superficie))' : 'var(--ps-fundo)', color: o.ativo ? VERDE : MUT }}>{o.ativo ? 'ativo' : 'inativo'}</button>
              {confirmaExcluir === o.id ? (
                <span style={{ display: 'inline-flex', gap: 4 }}>
                  <button type="button" disabled={busy} onClick={() => void excluir(o.id)} style={{ ...btnGhost, borderColor: VERM, color: VERM }}>Confirmar</button>
                  <button type="button" disabled={busy} onClick={() => setConfirmaExcluir(null)} style={btnGhost} aria-label="Cancelar exclusão"><X size={13} strokeWidth={1.75} /></button>
                </span>
              ) : (
                <button type="button" disabled={busy} onClick={() => setConfirmaExcluir(o.id)} style={btnGhost} title="Excluir o campo">Excluir</button>
              )}
            </div>
            {o.tipo === 'lista' && (
              <div style={{ marginTop: 8 }}>
                <span style={lblS}>Opções da lista (separadas por vírgula)</span>
                <input defaultValue={opcoesParaTexto(o.opcoes)} onBlur={(e) => { const op = textoParaOpcoes(e.target.value); void salvar({ ...o, opcoes: op }) }} placeholder="Ex.: Pequeno, Médio, Grande" style={inp} aria-label="Opções da lista" />
              </div>
            )}
            <div style={{ marginTop: 6, fontSize: 'var(--ps-fs-xs)', color: MUT }}>chave: <code>{o.chave}</code></div>
          </div>
        ))}
        {carregou && rows.length === 0 && <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>Nenhum campo adicional ainda. Crie o primeiro abaixo (ex.: Segmento, Data de aniversário).</div>}
        {!carregou && <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>Carregando…</div>}
      </div>

      <div style={{ marginTop: 14, borderTop: `1px solid ${LINE}`, paddingTop: 12 }}>
        <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP, fontWeight: 700, marginBottom: 8 }}>Novo campo do cliente</div>
        <div data-ajuda="pm.config.campo_novo pm.config.campo_rotulo pm.config.campo_chave pm.config.campo_tipo pm.config.campo_obrigatorio" style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr auto auto', gap: 8, alignItems: 'end' }}>
          <label style={{ display: 'block' }}>
            <span style={lblS}>Rótulo<AjudaCampo chave="pm.config.campo_rotulo" /></span>
            <input value={nRotulo} onChange={(e) => setNRotulo(e.target.value)} placeholder="Ex.: Segmento" style={inp} aria-label="Rótulo do novo campo" />
          </label>
          <label style={{ display: 'block' }}>
            <span style={lblS}>Identificador<AjudaCampo chave="pm.config.campo_chave" /></span>
            <input value={nChave} onChange={(e) => setNChave(e.target.value)} placeholder="Ex.: segmento" style={inp} aria-label="Identificador (chave) do novo campo" />
          </label>
          <label style={{ display: 'block' }}>
            <span style={lblS}>Tipo<AjudaCampo chave="pm.config.campo_tipo" /></span>
            <select value={nTipo} onChange={(e) => setNTipo(e.target.value)} style={inp} aria-label="Tipo do novo campo">
              {TIPOS_CAMPO.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
            </select>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, paddingBottom: 8 }}>
            <input type="checkbox" checked={nObrig} onChange={(e) => setNObrig(e.target.checked)} aria-label="Campo obrigatório" />
            <span style={{ fontSize: 'var(--ps-fs-xs)', color: ESP, fontWeight: 600 }}>Obrigatório<AjudaCampo chave="pm.config.campo_obrigatorio" /></span>
          </label>
          <button type="button" disabled={busy || !nRotulo.trim() || !empresa} onClick={() => void adicionar()} style={btnPrim(busy || !nRotulo.trim() || !empresa)}>Adicionar</button>
        </div>
        {nTipo === 'lista' && (
          <label style={{ display: 'block', marginTop: 8 }}>
            <span style={lblS}>Opções da lista (separadas por vírgula)<AjudaCampo chave="pm.config.campo_opcoes" /></span>
            <input value={nOpcoes} onChange={(e) => setNOpcoes(e.target.value)} placeholder="Ex.: B2B, B2C, Governo" style={inp} aria-label="Opções da lista do novo campo" />
          </label>
        )}
      </div>
      <Msg m={msg} />
    </Card>
  )
}

// ── Proposta: só settings REAIS (aplicados no editor de propostas) — RD-58 ───────────────────────
// ── Grupos / segmentação (tela 17 · req 01cb4f46): grupos de clientes da agência ─────────────────
// "ref. mercado: ... grupos/segmentação no cadastro de pessoa." CRUD por fn_agency_cliente_grupo_listar/
// _salvar/_excluir (RPCs SECURITY DEFINER guardadas por empresa). A tabela agency_grupos_clientes já é
// lida nos filtros da Pauta e do Painel de Jobs; faltava a tela para criar/renomear/remover os grupos.
// Remover é soft delete (não apaga clientes). RD-98: incluir, editar e remover visíveis.
type GrupoCliente = { id: string; nome: string; qtd_clientes: number; excluido: boolean }
function AbaGruposCliente({ empresa }: { empresa: string | null }) {
  const [rows, setRows] = useState<GrupoCliente[]>([])
  const [novoNome, setNovoNome] = useState('')
  const [busy, setBusy] = useState(false)
  const [carregou, setCarregou] = useState(false)
  const [msg, setMsg] = useState('')
  const [confirmaRemover, setConfirmaRemover] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) { setRows([]); setCarregou(true); return }
    const { data, error } = await supabase.rpc('fn_agency_cliente_grupo_listar', { p_company_id: empresa, p_incluir_excluidos: false })
    if (error) { setMsg(erroAmigavel(error, 'Não foi possível carregar os grupos. Tente de novo.')); setCarregou(true); return }
    const j = data as { ok?: boolean; itens?: GrupoCliente[]; erro?: string } | null
    if (!j?.ok) { setMsg(j?.erro ? `Erro: ${j.erro}` : erroAmigavel(error, 'Não foi possível carregar os grupos.')); setCarregou(true); return }
    setRows(j.itens ?? [])
    setCarregou(true)
  }, [empresa])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  async function salvar(id: string | null, nome: string): Promise<boolean> {
    if (!empresa || busy) return false
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('fn_agency_cliente_grupo_salvar', { p_company_id: empresa, p_id: id, p_nome: nome })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setMsg(j?.erro ? `Erro: ${j.erro}` : erroAmigavel(error, 'Não foi possível salvar o grupo. Tente de novo.')); return false }
    await carregar(); return true
  }
  async function remover(id: string) {
    if (!empresa || busy) return
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('fn_agency_cliente_grupo_excluir', { p_id: id })
    setBusy(false); setConfirmaRemover(null)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setMsg(j?.erro ? `Erro: ${j.erro}` : erroAmigavel(error, 'Não foi possível remover o grupo. Tente de novo.')); return }
    await carregar()
  }
  async function adicionar() {
    const nome = novoNome.trim()
    if (!nome) { setMsg('Informe o nome do grupo.'); return }
    if (await salvar(null, nome)) setNovoNome('')
  }
  const patch = (id: string, nome: string) => setRows((arr) => arr.map((x) => (x.id === id ? { ...x, nome } : x)))

  return (
    <Card>
      <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, fontWeight: 700, marginBottom: 4 }}>Grupos / segmentação de clientes</div>
      <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginBottom: 12 }}>Organize a carteira em grupos (ex.: VIP, Varejo, Contrato anual). Depois classifique cada cliente num grupo na ficha dele. Os grupos aparecem nos filtros da Pauta e do Painel de Jobs. Remover um grupo não apaga os clientes.</div>
      {rows.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 8, padding: '0 10px', marginBottom: 2, alignItems: 'center' }}>
          <span style={lblS}>Nome do grupo<AjudaCampo chave="pm.config.grupo_nome" /></span>
          <span style={lblS}>Clientes</span>
          <span style={lblS}>Ação</span>
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {rows.map((o) => (
          <div key={o.id} data-ajuda="pm.config.grupo_nome" style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 8, alignItems: 'center', border: `1px solid ${LINE}`, borderRadius: 8, padding: '7px 10px' }}>
            <input value={o.nome} onChange={(e) => patch(o.id, e.target.value)} onBlur={() => { if (o.nome.trim()) void salvar(o.id, o.nome) }} style={inp} aria-label="Nome do grupo" />
            <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, fontWeight: 600, minWidth: 64, textAlign: 'right' }}>{o.qtd_clientes}</span>
            {confirmaRemover === o.id ? (
              <span style={{ display: 'inline-flex', gap: 4 }}>
                <button type="button" disabled={busy} onClick={() => void remover(o.id)} style={{ ...btnGhost, borderColor: VERM, color: VERM }}>Confirmar</button>
                <button type="button" disabled={busy} onClick={() => setConfirmaRemover(null)} style={btnGhost} aria-label="Cancelar remoção"><X size={13} strokeWidth={1.75} /></button>
              </span>
            ) : (
              <button type="button" disabled={busy} onClick={() => setConfirmaRemover(o.id)} style={btnGhost} title="Remover o grupo">Remover</button>
            )}
          </div>
        ))}
        {carregou && rows.length === 0 && <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>Nenhum grupo ainda. Crie o primeiro abaixo (ex.: VIP, Varejo).</div>}
        {!carregou && <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>Carregando…</div>}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center' }}>
        <label style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 6 }}>
          <input value={novoNome} onChange={(e) => setNovoNome(e.target.value)} placeholder="Novo grupo (ex.: Contrato anual)…" style={inp} onKeyDown={(e) => { if (e.key === 'Enter') void adicionar() }} aria-label="Novo grupo de clientes" />
          <AjudaCampo chave="pm.config.grupo_novo" />
        </label>
        <button type="button" disabled={busy || !novoNome.trim() || !empresa} onClick={() => void adicionar()} style={btnPrim(busy || !novoNome.trim() || !empresa)}>Adicionar</button>
      </div>
      <Msg m={msg} />
    </Card>
  )
}

function AbaProposta({ empresa }: { empresa: string | null }) {
  const [exigir, setExigir] = useState(false)
  const [condicao, setCondicao] = useState('')
  const [descMax, setDescMax] = useState<string>('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const carregar = useCallback(async () => {
    if (!empresa) return
    const { data } = await supabase.from('agency_proposta_config').select('exigir_item_catalogo, condicao_padrao, desconto_max_pct').eq('company_id', empresa).maybeSingle()
    setExigir(!!data?.exigir_item_catalogo)
    setCondicao((data?.condicao_padrao as string | null) ?? '')
    setDescMax(data?.desconto_max_pct != null ? String(data.desconto_max_pct) : '')
  }, [empresa])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  async function salvar() {
    if (!empresa) return
    setBusy(true); setMsg('')
    // RD-98 p4: salvar rastreável — RPC grava audit_log (quem/quando/antes/depois), em vez do upsert direto.
    const { data, error } = await supabase.rpc('fn_pm_config_proposta_salvar', {
      p_company_id: empresa, p_exigir: exigir, p_condicao: condicao.trim() || null,
      p_desconto_max: descMax.trim() === '' ? null : parseNumBR(descMax), // #5620: % aceita vírgula
    })
    setBusy(false)
    if (error) { setMsg(erroAmigavel(error)); return }
    const r = data as { ok: boolean; erro?: string } | null
    if (!r?.ok) { setMsg(codigoAmigavel(r?.erro, 'Não foi possível salvar as regras da proposta.')); return }
    setMsg('Configuração da proposta salva. Vale no editor de propostas.')
  }

  return (
    <Card>
      <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, fontWeight: 700, marginBottom: 10 }}>Regras da proposta</div>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--ps-fs-sm)', color: ESP, marginBottom: 12, cursor: 'pointer' }}>
        <input type="checkbox" checked={exigir} onChange={(e) => setExigir(e.target.checked)} />
        Exigir que todo item venha do catálogo (bloqueia itens avulsos)<AjudaCampo chave="pm.config.proposta_exigir_catalogo" />
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        <label><span style={lblS}>Condição de pagamento padrão<AjudaCampo chave="pm.config.proposta_condicao" /></span><input value={condicao} onChange={(e) => setCondicao(e.target.value)} placeholder="ex.: Mensal" style={inp} /></label>
        <label><span style={lblS}>Desconto máximo (%) — vazio = sem limite<AjudaCampo chave="pm.config.proposta_desconto_max" /></span><input type="text" inputMode="decimal" value={descMax} onChange={(e) => setDescMax(e.target.value)} placeholder="sem limite" style={inp} /></label>
      </div>
      <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginTop: 10 }}>Numeração (prefixo/contador) e validade padrão ficam para um próximo ajuste — dependem de mudança na função de criação da proposta, e não entram aqui como campo que não faz nada.</div>
      <Msg m={msg} />
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
        <button onClick={() => void salvar()} disabled={busy || !empresa} style={btnPrim(busy || !empresa)}>{busy ? 'Salvando…' : 'Salvar regras'}</button>
      </div>
    </Card>
  )
}

// ── Comissões: read-only (não há cadastro de régua — decisão CEO). Lista o que já foi gerado. ────
type Comissao = { id: string; valor_comissao: number | null; percentual: number | null; base_valor: number | null; status: string | null; competencia: string | null; tipo: string | null }
function AbaComissao({ empresa }: { empresa: string | null }) {
  const [rows, setRows] = useState<Comissao[]>([])
  const [carregou, setCarregou] = useState(false)
  // GO-LIVE agência piloto (CEO 25/11, item 11): % padrão de comissão por papel. Pré-preenche o campo
  // de comissão na aprovação da proposta — sem isso toda comissão prevista nascia com 0%.
  const [cfg, setCfg] = useState<{ comercial: string; gestor: string }>({ comercial: '', gestor: '' })
  const [busyCfg, setBusyCfg] = useState(false)
  const [msgCfg, setMsgCfg] = useState('')

  const carregar = useCallback(async () => {
    if (!empresa) return
    const [c, pad] = await Promise.all([
      supabase.from('agency_comissao').select('id, valor_comissao, percentual, base_valor, status, competencia, tipo').eq('company_id', empresa).order('criado_em', { ascending: false }),
      supabase.rpc('fn_agency_comissao_config_listar', { p_company_id: empresa }),
    ])
    setRows((c.data ?? []) as Comissao[]); setCarregou(true)
    const padMap = Object.fromEntries(((pad.data ?? []) as { papel: string; percentual: number | null }[]).map((p) => [p.papel, p.percentual]))
    setCfg({ comercial: padMap.comercial ? String(padMap.comercial) : '', gestor: padMap.gestor ? String(padMap.gestor) : '' })
  }, [empresa])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  const salvarCfg = async () => {
    if (!empresa) return
    setBusyCfg(true); setMsgCfg('')
    const pares: [string, string][] = [['comercial', cfg.comercial], ['gestor', cfg.gestor]]
    for (const [papel, valor] of pares) {
      const pct = valor ? (parseNumBR(valor) ?? 0) : 0
      const { data, error } = await supabase.rpc('fn_agency_comissao_config_salvar', { p_company_id: empresa, p_papel: papel, p_percentual: pct })
      const j = data as { ok?: boolean } | null
      if (error || !j?.ok) { setMsgCfg(erroAmigavel(error, 'Não foi possível salvar os percentuais padrão.')); setBusyCfg(false); return }
    }
    setMsgCfg('Percentuais padrão salvos.'); setBusyCfg(false)
  }

  return (
    <>
    <Card>
      <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, fontWeight: 700, marginBottom: 4 }}>% padrão de comissão por papel</div>
      <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginBottom: 12 }}>Ao aprovar uma proposta, o campo de comissão já vem preenchido com o percentual do comercial definido aqui — você ainda ajusta antes de confirmar. Sem isso, toda comissão prevista nascia com 0%.</div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <label style={{ flex: '1 1 160px' }}>
          <span style={lblS}>Comercial (%)<AjudaCampo chave="pm.config.comissao_default_comercial" /></span>
          <input style={inp} type="text" inputMode="decimal" value={cfg.comercial} onChange={(e) => setCfg({ ...cfg, comercial: e.target.value })} placeholder="0" data-testid="comissao-cfg-comercial" />
        </label>
        <label style={{ flex: '1 1 160px' }}>
          <span style={lblS}>Gestor do fee (%)<AjudaCampo chave="pm.config.comissao_default_gestor" /></span>
          <input style={inp} type="text" inputMode="decimal" value={cfg.gestor} onChange={(e) => setCfg({ ...cfg, gestor: e.target.value })} placeholder="0" data-testid="comissao-cfg-gestor" />
        </label>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12 }}>
        <button onClick={() => void salvarCfg()} disabled={busyCfg || !empresa} style={btnPrim(busyCfg || !empresa)}>{busyCfg ? 'Salvando…' : 'Salvar padrões'}</button>
        {msgCfg && <span style={{ fontSize: 'var(--ps-fs-xs)', color: msgCfg.startsWith('Percentuais') ? VERDE : VERM }}>{msgCfg}</span>}
      </div>
    </Card>
    <Card>
      <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, fontWeight: 700, marginBottom: 4 }}>Comissões geradas</div>
      <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginBottom: 12 }}>Comissões que já foram lançadas nas propostas aprovadas. O modelo de regra de comissão (sobre valor × margem, por vendedor × serviço) ainda não está definido — quando estiver, vira cadastro aqui.</div>
      {rows.length > 0 && <span style={{ ...lblS, marginBottom: 8 }}>Comissão gerada<AjudaCampo chave="pm.config.comissao_item" /></span>}
      {carregou && rows.length === 0 && <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>Nenhuma comissão gerada ainda.</div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {rows.map((c) => (
          <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, border: `1px solid ${LINE}`, borderRadius: 8, padding: '8px 10px' }}>
            <div style={{ fontSize: 'var(--ps-fs-xs)', color: ESP }}>
              <strong>{brl(Number(c.valor_comissao ?? 0))}</strong>
              <span style={{ color: MUT }}> · {c.percentual != null ? `${c.percentual}%` : '—'} de {brl(Number(c.base_valor ?? 0))}{c.tipo ? ` · ${c.tipo}` : ''}</span>
            </div>
            <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>{c.competencia ?? ''} {c.status ? `· ${c.status}` : ''}</div>
          </div>
        ))}
      </div>
    </Card>
    </>
  )
}

// ── Medição por etapa (Blueprint §3): quais etapas do apontamento contam como custo direto ──────────
// Resolução: regra do cliente > padrão da agência > sistema (sem linha = conta). O cálculo de custo em si
// passa a respeitar isso na PR3; aqui é a configuração (lê fn_agency_etapa_medicao_listar, grava via RPC guardada).
type EtapaMed = { etapa_tipo: string; medir: boolean; origem: 'cliente' | 'agencia' | 'sistema' }
type ClienteOpc = { id: string; nome: string | null; nome_fantasia: string | null }
function AbaMedicao({ empresa }: { empresa: string | null }) {
  const [clientes, setClientes] = useState<ClienteOpc[]>([])
  const [escopo, setEscopo] = useState<string>('agencia') // 'agencia' = padrão; senão cliente_id
  const [rows, setRows] = useState<EtapaMed[]>([])
  const [busy, setBusy] = useState(false)
  const [carregou, setCarregou] = useState(false)
  const [msg, setMsg] = useState('')

  const carregarClientes = useCallback(async () => {
    if (!empresa) return
    const { data } = await supabase.from('agency_clientes').select('id, nome, nome_fantasia').eq('company_id', empresa).is('excluido_em', null).order('nome')
    setClientes((data ?? []) as ClienteOpc[])
  }, [empresa])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregarClientes() }, [carregarClientes])

  const carregar = useCallback(async () => {
    if (!empresa) return
    const { data } = await supabase.rpc('fn_agency_etapa_medicao_listar', { p_company_id: empresa, p_cliente_id: escopo === 'agencia' ? null : escopo })
    setRows((data ?? []) as EtapaMed[]); setCarregou(true)
  }, [empresa, escopo])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  async function alternar(e: EtapaMed) {
    if (!empresa || busy) return
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('fn_agency_etapa_medicao_salvar', {
      p_company_id: empresa, p_etapa_tipo: e.etapa_tipo, p_medir: !e.medir, p_cliente_id: escopo === 'agencia' ? null : escopo,
    })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || (j && j.ok === false)) { setMsg(error ? erroAmigavel(error) : codigoAmigavel(j?.erro)); return }
    void carregar()
  }

  const selCliente = escopo !== 'agencia'
  return (
    <Card>
      <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, fontWeight: 700, marginBottom: 4 }}>Medição de tempo por etapa</div>
      <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginBottom: 12 }}>Escolha quais etapas do apontamento de horas contam como <strong>custo direto</strong> do cliente. A regra de um cliente tem prioridade sobre o padrão da agência.</div>

      <label style={{ display: 'block', marginBottom: 14 }}>
        <span style={lblS}>Escopo da regra<AjudaCampo chave="pm.config.medicao_cliente" /></span>
        <select value={escopo} onChange={(ev) => setEscopo(ev.target.value)} style={inp}>
          <option value="agencia">Padrão da agência (todos os clientes)</option>
          {clientes.map((c) => (
            <option key={c.id} value={c.id}>{c.nome || c.nome_fantasia || 'Cliente sem nome'}</option>
          ))}
        </select>
      </label>

      {rows.length > 0 && <span style={{ ...lblS, marginBottom: 8 }}>Etapa conta como custo?<AjudaCampo chave="pm.config.medicao_etapa" /></span>}
      {carregou && rows.length === 0 && <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>Nenhuma etapa no apontamento de horas ainda. As etapas aparecem aqui conforme a equipe aponta o tempo.</div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {rows.map((e) => (
          <div key={e.etapa_tipo} style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 8, alignItems: 'center', border: `1px solid ${LINE}`, borderRadius: 8, padding: '8px 10px' }}>
            <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, fontWeight: 600 }}>{e.etapa_tipo}</div>
            <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>
              {e.origem === 'cliente' ? 'regra do cliente' : e.origem === 'agencia' ? 'padrão da agência' : selCliente ? 'herda o padrão' : 'padrão do sistema'}
            </span>
            <button type="button" disabled={busy} onClick={() => void alternar(e)}
              title={e.medir ? 'Clique para a etapa NÃO contar como custo' : 'Clique para a etapa CONTAR como custo'}
              style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, padding: '5px 10px', borderRadius: 6, cursor: busy ? 'default' : 'pointer', border: `1px solid ${e.medir ? VERDE : LINE}`, background: e.medir ? 'color-mix(in srgb, var(--ps-verde) 16%, var(--ps-superficie))' : 'var(--ps-fundo)', color: e.medir ? VERDE : MUT }}>
              {e.medir ? 'conta' : 'não conta'}
            </button>
          </div>
        ))}
      </div>
      <Msg m={msg} />
    </Card>
  )
}

// ── Roteamento (tela 9 · req 8c772726): por tipo de serviço, qual atendimento fica com o briefing novo ──
// A regra (fn_pm_roteamento_servico/_salvar) já preenche o Atendimento do briefing automaticamente. Os tipos
// são os mesmos do intake do briefing; o responsável é da própria agência (fn_pm_equipe_atendimento).
const TIPOS_SERVICO_ROT: { v: string; l: string }[] = [
  { v: 'social_media', l: 'Social media' },
  { v: 'design', l: 'Design / peça gráfica' },
  { v: 'video', l: 'Vídeo' },
  { v: 'trafego', l: 'Tráfego / anúncios' },
  { v: 'campanha', l: 'Campanha' },
  { v: 'site', l: 'Site / landing page' },
  { v: 'outro', l: 'Outro' },
]
function AbaRoteamento({ empresa }: { empresa: string | null }) {
  const [equipe, setEquipe] = useState<Array<{ id: string; nome: string }>>([])
  const [regras, setRegras] = useState<Record<string, string>>({}) // tipo_servico → responsavel_id
  const [busy, setBusy] = useState(false)
  const [carregou, setCarregou] = useState(false)
  const [msg, setMsg] = useState('')

  const carregar = useCallback(async () => {
    if (!empresa) { setEquipe([]); setRegras({}); setCarregou(true); return }
    const [eq, rt] = await Promise.all([
      supabase.rpc('fn_pm_equipe_atendimento', { p_company_id: empresa }),
      supabase.rpc('fn_pm_roteamento_servico', { p_company_id: empresa }),
    ])
    setEquipe(((eq.data ?? []) as { id: string; nome: string | null }[]).map((u) => ({ id: u.id, nome: u.nome || 'usuário' })))
    const mapa: Record<string, string> = {}
    for (const r of (rt.data ?? []) as { tipo_servico: string; responsavel_id: string }[]) mapa[r.tipo_servico] = r.responsavel_id
    setRegras(mapa); setCarregou(true)
  }, [empresa])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  async function salvar(tipo: string, responsavelId: string | null) {
    if (!empresa || busy) return
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('fn_pm_roteamento_servico_salvar', {
      p_company_id: empresa, p_tipo_servico: tipo, p_responsavel_id: responsavelId,
    })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || (j && j.ok === false)) { setMsg(error ? erroAmigavel(error) : codigoAmigavel(j?.erro, 'Não foi possível salvar o roteamento.')); return }
    setRegras((m) => { const n = { ...m }; if (responsavelId) n[tipo] = responsavelId; else delete n[tipo]; return n })
  }

  if (carregou && equipe.length === 0) {
    return (
      <Card>
        <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, fontWeight: 700, marginBottom: 4 }}>Roteamento automático do briefing</div>
        <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginBottom: 14 }}>
          Para rotear os briefings é preciso ter alguém na equipe da agência. Cadastre a equipe primeiro e volte aqui para ligar cada tipo de serviço a um responsável.
        </div>
        <a href="/dashboard/pm/equipe" style={{ ...btnPrim(false), display: 'inline-block', textDecoration: 'none' }}>Cadastrar a equipe</a>
      </Card>
    )
  }

  return (
    <Card>
      <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, fontWeight: 700, marginBottom: 4 }}>Roteamento automático do briefing</div>
      <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginBottom: 14 }}>Por tipo de serviço, escolha quem recebe o briefing. O briefing novo já nasce com esse Atendimento preenchido — a equipe ainda pode trocar na mão.</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 8 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: 8 }}>
          <span style={lblS}>Tipo de serviço<AjudaCampo chave="pm.config.roteamento_servico" /></span>
          <span style={lblS}>Responsável automático<AjudaCampo chave="pm.config.roteamento_responsavel" /></span>
        </div>
        {TIPOS_SERVICO_ROT.map((t) => (
          <div key={t.v} data-ajuda="pm.config.roteamento_responsavel" style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: 8, alignItems: 'center', border: `1px solid ${LINE}`, borderRadius: 8, padding: '7px 10px' }}>
            <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, fontWeight: 600 }}>{t.l}</div>
            <select value={regras[t.v] ?? ''} disabled={busy} onChange={(e) => void salvar(t.v, e.target.value || null)} style={inp} aria-label={`Responsável por ${t.l}`}>
              <option value="">—</option>
              {equipe.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
            </select>
          </div>
        ))}
      </div>
      <Msg m={msg} />
    </Card>
  )
}

const inp: React.CSSProperties = { width: '100%', fontSize: 'var(--ps-fs-sm)', padding: '8px 10px', border: `1px solid ${LINE}`, borderRadius: 8, background: 'var(--ps-superficie)', color: ESP, boxSizing: 'border-box', fontFamily: 'inherit' }
const lblS: React.CSSProperties = { fontSize: 'var(--ps-fs-xs)', color: MUT, fontWeight: 600, display: 'block', marginBottom: 4 }
const btnGhost: React.CSSProperties = { fontSize: 'var(--ps-fs-xs)', fontWeight: 700, padding: '5px 8px', borderRadius: 6, cursor: 'pointer', border: `1px solid ${LINE}`, background: 'var(--ps-superficie)', color: ESP }
function btnPrim(disabled: boolean): React.CSSProperties {
  return { fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: ESP, background: GOLD, border: 'none', borderRadius: 8, padding: '7px 14px', opacity: disabled ? 0.6 : 1, cursor: disabled ? 'default' : 'pointer' }
}
