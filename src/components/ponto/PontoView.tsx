'use client'

// PontoView — tela de ponto eletronico provider-agnostic (DIRETRIZ CEO 07/07,
// cristalizada em erp_contexto_projeto): dados de ponto em tabela UNICA
// (ind_ponto_colaborador / ind_ponto_horas / ind_ponto_provider_config —
// qualquer fornecedor: IO Point, Pontotel, Dominio), expostos em DUAS lentes:
//   - /dashboard/industrial/ponto  (lente='industrial')  · sync + operacao
//   - /dashboard/ehs/ponto  (lente='compliance')  · mesmos dados +
//     botao "Importar pro Compliance" (fn_compliance_projetar_de_ind_ponto)
// Mesma fonte, duas lentes, todo o historico. Gating por plan_modules.

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts'
import { Lock, RefreshCw, CalendarDays, Download, ChevronUp, Pencil, Clock, CalendarRange, Check, AlertTriangle, BarChart3, Users, History } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { hhmmParaDecimal } from '@/lib/ponto/hhmm'
import { erroAmigavel } from '@/lib/erroAmigavel'
import PontoPainelDia from './PontoPainelDia'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { AvisoPontoEC141 } from './AvisoPontoEC141'

// RD-95: componente de ponto compartilhado pelas lentes Industrial e Compliance.
// A ajuda "?" é registrada na rota industrial (erp_ajuda_campo) e lida com rota
// fixa para que os dois modos mostrem o mesmo texto.
const AJUDA_ROTA = '/dashboard/industrial/ponto'
const ajudaLbl: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4 }

const ESP = 'var(--ps-estrutura)'
const BG = 'var(--ps-fundo)'
const GOLD = 'var(--ps-destaque)'
const LINE = 'var(--ps-borda)'
const MUT = 'color-mix(in srgb, var(--ps-estrutura) 55%, transparent)'
const GREEN = 'color-mix(in srgb, var(--ps-verde) 55%, var(--ps-estrutura))'
const GREEN_BG = 'color-mix(in srgb, var(--ps-verde) 14%, var(--ps-superficie))'
const RED = 'var(--ps-vermelho)'
const RED_BG = 'color-mix(in srgb, var(--ps-vermelho) 12%, var(--ps-superficie))'

// Semaforo (mesma semantica de cor do componente SemaforoSaude · GE): verde/
// amarelo/vermelho SO aqui, nunca fora do semaforo (inviolavel de cores).
type Tom = 'verde' | 'amarelo' | 'vermelho'
const SEMAFORO: Record<Tom, { fg: string; bg: string }> = {
  verde:    { fg: 'color-mix(in srgb, var(--ps-verde) 55%, var(--ps-estrutura))', bg: 'color-mix(in srgb, var(--ps-verde) 14%, var(--ps-superficie))' },
  amarelo:  { fg: 'color-mix(in srgb, var(--ps-amarelo) 55%, var(--ps-estrutura))', bg: 'color-mix(in srgb, var(--ps-amarelo) 14%, var(--ps-superficie))' },
  vermelho: { fg: 'var(--ps-vermelho)', bg: 'color-mix(in srgb, var(--ps-vermelho) 12%, var(--ps-superficie))' },
}
const h1 = (n: number) => `${n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}h`

type Lente = 'industrial' | 'compliance'

type ProviderConfig = {
  id: string
  plant_id: string
  provider: string
  base_url: string
  vault_secret_name: string
  ativo: boolean
  nome_planta?: string
}

type Colaborador = {
  id: string
  cpf: string | null
  matricula: string | null
  nome: string | null
  email: string | null
  funcao: string | null
  departamento: string | null
  equipe: string | null
  admissao: string | null
  sincronizado_em: string | null
}

type HoraRow = {
  id: string
  cpf: string | null
  periodo_inicio: string | null
  periodo_fim: string | null
  total_horas: number | null
  funcao: string | null
  departamento: string | null
  sincronizado_em: string | null
  raw?: unknown // { linhas: [{ total_hours: {37 campos HH:MM} }] } — pro drill-down
}

// Retorno de fn_ponto_bi_agregado (Painel de Jornada · BI)
type BiTotais = {
  horas_trabalhadas: number; horas_extras: number; faltas: number; faltas_pct: number
  afastados_qtd: number; afastados_horas: number; folga_dsr: number
  noturno: number; banco: number; headcount: number; headcount_ativo: number
}
type BiDepto = { departamento: string; trabalhadas: number; extras: number; faltas: number; faltas_pct: number; afastados_qtd: number; folga_dsr: number; headcount: number }
type BiColab = { cpf: string | null; nome: string | null; departamento: string; trabalhadas: number; extras: number; faltas: number; folga_dsr: number; noturno: number }
type BiAfastado = { nome: string | null; departamento: string; afast_horas: number }
type BiResult = { totais: BiTotais; afastados_lista: BiAfastado[]; por_departamento: BiDepto[]; por_colaborador: BiColab[] }

const toISO = (d: Date) => d.toISOString().slice(0, 10)
const inicioMes = () => { const d = new Date(); return toISO(new Date(d.getFullYear(), d.getMonth(), 1)) }
const fmtD = (d: string | null) => (d ? new Date(d + (d.length === 10 ? 'T00:00:00' : '')).toLocaleDateString('pt-BR') : '—')
const fmtDT = (d: string | null) => (d ? new Date(d).toLocaleString('pt-BR') : '—')

export default function PontoView({ lente }: { lente: Lente }) {
  const { selInfo, sel } = useCompanyIds()
  const empresaUnica = selInfo.tipo === 'empresa' && sel ? sel : null

  const [config, setConfig] = useState<ProviderConfig | null>(null)
  const [vaultOk, setVaultOk] = useState(false)
  const [ultimaSync, setUltimaSync] = useState<string | null>(null)
  const [colabs, setColabs] = useState<Colaborador[]>([])
  const [horas, setHoras] = useState<HoraRow[]>([])
  const [aba, setAba] = useState<'painel' | 'colaboradores' | 'horas'>('painel')
  const [busca, setBusca] = useState('')
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)

  const [beginDate, setBeginDate] = useState(inicioMes())
  const [endDate, setEndDate] = useState(toISO(new Date()))
  const [sincronizando, setSincronizando] = useState(false)
  const [sincronizandoDiario, setSincronizandoDiario] = useState(false)
  const [sincDiarioProg, setSincDiarioProg] = useState<string | null>(null)
  const [importando, setImportando] = useState(false)

  // Lançamento MANUAL de horas (fallback sem provider integrado)
  const [manualAberto, setManualAberto] = useState(false)
  // modo 'periodo' = total de horas num intervalo; modo 'dia' = batida do dia (entrada/saída → horas)
  // para a empresa sem relógio registrar a jornada de UM dia sem precisar de integração (auditoria 19/11, critério a).
  const [modoManual, setModoManual] = useState<'periodo' | 'dia'>('periodo')
  const [manual, setManual] = useState({ cpf: '', nome: '', funcao: '', inicio: inicioMes(), fim: toISO(new Date()), horas: '', dia: toISO(new Date()), entrada: '', saida: '', intervalo: '' })
  const [salvandoManual, setSalvandoManual] = useState(false)

  const carregar = useCallback(async () => {
    if (!empresaUnica) { setLoading(false); return }
    setLoading(true)
    setErro(null)
    const [cfgRes, credRes, syncRes, colabRes, horasRes] = await Promise.all([
      supabase
        .from('ind_ponto_provider_config')
        .select('id, plant_id, provider, base_url, vault_secret_name, ativo, industrial_plants:plant_id ( nome_planta )')
        .eq('company_id', empresaUnica)
        .eq('ativo', true)
        .maybeSingle(),
      supabase
        .from('erp_credencial')
        .select('id')
        .eq('escopo', 'empresa')
        .eq('company_id', empresaUnica)
        .eq('provider', 'iopoint')
        .eq('ativo', true)
        .limit(1),
      supabase
        .from('erp_banco_sync_log')
        .select('criado_em, status, qtd, mensagem')
        .eq('company_id', empresaUnica)
        .eq('tipo', 'ponto_sync')
        .order('criado_em', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from('ind_ponto_colaborador')
        .select('id, cpf, matricula, nome, email, funcao, departamento, equipe, admissao, sincronizado_em')
        .eq('company_id', empresaUnica)
        .order('nome')
        .limit(1000),
      supabase
        .from('ind_ponto_horas')
        .select('id, cpf, periodo_inicio, periodo_fim, total_horas, funcao, departamento, sincronizado_em, raw')
        .eq('company_id', empresaUnica)
        .order('periodo_inicio', { ascending: false })
        .limit(500),
    ])
    type CfgRow = ProviderConfig & { industrial_plants: { nome_planta: string | null } | { nome_planta: string | null }[] | null }
    const cfgRaw = cfgRes.data as CfgRow | null
    if (cfgRaw) {
      const ip = Array.isArray(cfgRaw.industrial_plants) ? cfgRaw.industrial_plants[0] : cfgRaw.industrial_plants
      setConfig({ ...cfgRaw, nome_planta: ip?.nome_planta ?? undefined })
    } else {
      setConfig(null)
    }
    setVaultOk(((credRes.data ?? []) as unknown[]).length > 0)
    const s = syncRes.data as { criado_em: string; status: string } | null
    setUltimaSync(s ? `${fmtDT(s.criado_em)} (${s.status})` : null)
    setColabs((colabRes.data ?? []) as Colaborador[])
    setHoras((horasRes.data ?? []) as HoraRow[])
    setLoading(false)
  }, [empresaUnica])

  useEffect(() => { void carregar() }, [carregar])

  async function sincronizar() {
    if (!empresaUnica || !config) return
    setSincronizando(true)
    setErro(null); setOk(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { setErro('Sessão expirada. Faça login de novo.'); return }
      const params = new URLSearchParams({
        company_id: empresaUnica,
        plant_id: config.plant_id,
        begin_date: beginDate,
        end_date: endDate,
      })
      const r = await fetch(`/api/industrial/ponto/sync?${params.toString()}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${session.access_token}` },
      })
      const j = await r.json()
      if (!r.ok || !j.ok) { setErro(j.erro || j.detalhe || `HTTP ${r.status}`); return }
      // FIX-PONTO-SYNC-TIMEOUT: horas pode falhar (endpoint lento) sem derrubar
      // os colaboradores. Mostra sucesso + aviso ambar quando so as horas faltaram.
      if (j.horas_aviso) {
        setOk(`SINCRONIZOU · ${j.colaboradores} colaboradores (${j.provider}). Aviso: ${j.horas_aviso}`)
      } else {
        setOk(`SINCRONIZOU · ${j.colaboradores} colaboradores e ${j.horas_registros ?? 0} registros de horas (${j.provider}).`)
      }
      await carregar()
    } catch (e) {
      setErro(erroAmigavel(e, 'Não foi possível sincronizar agora. Tente de novo.'))
    } finally {
      setSincronizando(false)
    }
  }

  // Sync DIÁRIO (marcação por dia · /point/getFromPeriod) → ind_ponto_dia + ind_ponto_marcacao.
  // É o que dá granularidade por dia pro BI (o filtro de data passa a filtrar).
  // A API do IO Point limita 31 dias por chamada → fatiamos [begin,end] em lotes
  // de CHUNK_DIAS e chamamos em sequência, acumulando dias/batidas. Se um lote
  // falhar (rate limit), reporta quantos vieram (parcial) em vez de zerar tudo.
  async function sincronizarDiario() {
    if (!empresaUnica) return
    setSincronizandoDiario(true)
    setErro(null); setOk(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { setErro('Sessão expirada. Faça login de novo.'); return }

      const CHUNK_DIAS = 15
      const addDias = (iso: string, n: number) => {
        const d = new Date(iso + 'T00:00:00')
        d.setDate(d.getDate() + n)
        return toISO(d)
      }
      // monta os lotes ≤ CHUNK_DIAS
      const lotes: Array<{ b: string; e: string }> = []
      let cursor = beginDate
      while (cursor <= endDate) {
        const fimLote = addDias(cursor, CHUNK_DIAS - 1)
        const e = fimLote > endDate ? endDate : fimLote
        lotes.push({ b: cursor, e })
        cursor = addDias(e, 1)
      }

      let diasAc = 0, batidasAc = 0, cpfsMax = 0
      const falhas: string[] = []
      for (let i = 0; i < lotes.length; i++) {
        setSincDiarioProg(`Sincronizando… ${colabs.length} colaboradores (lote ${i + 1}/${lotes.length})`)
        const { b, e } = lotes[i]
        const params = new URLSearchParams({ company_id: empresaUnica, begin_date: b, end_date: e })
        try {
          const r = await fetch(`/api/industrial/ponto/sync-diario?${params.toString()}`, {
            method: 'POST', credentials: 'include',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${session.access_token}` },
          })
          const j = await r.json().catch(() => ({}))
          if (!r.ok || !j.ok) { falhas.push(`${fmtD(b)}–${fmtD(e)}: ${j.erro || j.detalhe || `HTTP ${r.status}`}`); continue }
          diasAc += Number(j.dias ?? 0)
          batidasAc += Number(j.batidas ?? 0)
          cpfsMax = Math.max(cpfsMax, Number(j.cpfs ?? 0))
        } catch (e2) {
          falhas.push(`${fmtD(b)}–${fmtD(e)}: ${(e2 as Error).message || 'rede'}`)
        }
      }

      if (falhas.length && diasAc === 0) {
        setErro(`Não sincronizou. ${falhas[0]}`)
      } else if (falhas.length) {
        setErro(`Parcial (rate limit da API): ${lotes.length - falhas.length}/${lotes.length} lotes. Repita pra completar o resto.`)
        setOk(`Sincronizado: ${diasAc} dias-colaborador · ${cpfsMax} pessoas · ${batidasAc} batidas.`)
      } else {
        setOk(`Sincronizado: ${diasAc} dias-colaborador · ${cpfsMax} pessoas · ${batidasAc} batidas.`)
      }
      await carregar()
    } catch (e) {
      setErro(erroAmigavel(e, 'Não foi possível sincronizar agora. Tente de novo.'))
    } finally {
      setSincronizandoDiario(false)
      setSincDiarioProg(null)
    }
  }

  async function importarCompliance() {
    if (!empresaUnica) return
    if (!window.confirm('Importar colaboradores do ponto pra ficha do EHS?\n\nCampos já preenchidos à mão (RG, endereço, salário, ASO…) NÃO serão sobrescritos — só completa o que está vazio.')) return
    setImportando(true)
    setErro(null); setOk(null)
    const { data, error } = await supabase.rpc('fn_compliance_projetar_de_ind_ponto', { p_company_id: empresaUnica })
    setImportando(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível importar os colaboradores para o EHS.')); return }
    const j = data as { criados?: number; atualizados?: number; ignorados_sem_cpf?: number; total_processados?: number } | null
    setOk(`IMPORTOU ${j?.total_processados ?? 0} colaboradores pro EHS · ${j?.criados ?? 0} novos · ${j?.atualizados ?? 0} atualizados${j?.ignorados_sem_cpf ? ` · ${j.ignorados_sem_cpf} sem CPF (ignorados)` : ''}`)
  }

  // Converte "HH:MM" em minutos do dia (0..1440); null se inválido.
  function hhmmEmMin(v: string): number | null {
    const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim())
    if (!m) return null
    const h = Number(m[1]); const min = Number(m[2])
    if (h < 0 || h > 23 || min < 0 || min > 59) return null
    return h * 60 + min
  }

  // Lançar horas MANUALMENTE (fallback: empresa sem relógio/integração opera o ponto à mão).
  // Dois modos: 'periodo' (total de horas num intervalo) ou 'dia' (batida: entrada/saída de UM dia → horas).
  async function lancarManual() {
    if (!empresaUnica) return
    if (!manual.cpf.trim()) { setErro('Informe o CPF do colaborador.'); return }
    if (!manual.nome.trim()) { setErro('Informe o nome do colaborador.'); return }

    let periodoInicio: string
    let periodoFim: string
    let horasNum: number

    if (modoManual === 'dia') {
      // Batida do dia: calcula as horas a partir de entrada/saída (menos o intervalo opcional).
      if (!manual.dia) { setErro('Informe a data da batida.'); return }
      const ent = hhmmEmMin(manual.entrada)
      const sai = hhmmEmMin(manual.saida)
      if (ent === null) { setErro('Hora de entrada inválida (use HH:MM, ex.: 08:00).'); return }
      if (sai === null) { setErro('Hora de saída inválida (use HH:MM, ex.: 17:00).'); return }
      if (sai <= ent) { setErro('A saída deve ser depois da entrada (no mesmo dia).'); return }
      const intervaloMin = manual.intervalo.trim() ? Number(String(manual.intervalo).replace(',', '.')) : 0
      if (!Number.isFinite(intervaloMin) || intervaloMin < 0 || intervaloMin > 1440) { setErro('Intervalo inválido (minutos, 0 a 1440).'); return }
      const liquidoMin = sai - ent - intervaloMin
      if (liquidoMin <= 0) { setErro('O intervalo não pode ser maior ou igual à jornada (entrada→saída).'); return }
      horasNum = Math.round((liquidoMin / 60) * 100) / 100
      periodoInicio = manual.dia
      periodoFim = manual.dia
    } else {
      horasNum = Number(String(manual.horas).replace(',', '.'))
      if (!Number.isFinite(horasNum) || horasNum < 0 || horasNum > 1000) { setErro('Total de horas inválido (0 a 1000).'); return }
      if (!manual.inicio || !manual.fim || manual.fim < manual.inicio) { setErro('Período inválido: a data fim não pode ser anterior ao início.'); return }
      periodoInicio = manual.inicio
      periodoFim = manual.fim
    }

    setSalvandoManual(true)
    setErro(null); setOk(null)
    const { data, error } = await supabase.rpc('fn_ponto_horas_manual_lancar', {
      p_company_id: empresaUnica,
      p_cpf: manual.cpf,
      p_nome: manual.nome,
      p_periodo_inicio: periodoInicio,
      p_periodo_fim: periodoFim,
      p_total_horas: horasNum,
      p_funcao: manual.funcao || null,
    })
    setSalvandoManual(false)
    if (error) { setErro(erroAmigavel(error)); return }
    const j = data as { ok?: boolean } | null
    if (!j?.ok) { setErro('Não foi possível lançar as horas.'); return }
    setOk(modoManual === 'dia'
      ? `BATIDA LANÇADA · ${manual.nome} · ${h1(horasNum)} em ${fmtD(manual.dia)}`
      : `HORAS LANÇADAS · ${manual.nome} · ${h1(horasNum)} no período`)
    setManual((m) => ({ ...m, cpf: '', nome: '', funcao: '', horas: '', entrada: '', saida: '', intervalo: '' }))
    await carregar()
  }

  // GATE LGPD (diretriz CEO): o Ponto mostra NOMES (dado pessoal) → só quem opera o ponto.
  // Reusa fn_bi_gente_setores_visiveis: bypass (PS_ADMIN/OWNER) ou quem tem escopo no
  // domínio 'gente'. Sem acesso → tela restrita (não renderiza nomes).
  const [acessoPonto, setAcessoPonto] = useState<boolean | null>(null)
  useEffect(() => {
    if (!empresaUnica) { setAcessoPonto(null); return }
    let alive = true
    void supabase.rpc('fn_bi_gente_setores_visiveis', { p_company_id: empresaUnica }).then(({ data }) => {
      if (!alive) return
      const s = data as { ve_tudo?: boolean; setores?: string[] } | null
      setAcessoPonto(!!(s?.ve_tudo || (s?.setores && s.setores.length > 0)))
    })
    return () => { alive = false }
  }, [empresaUnica])

  const colabsFiltrados = useMemo(() => {
    const q = busca.trim().toLowerCase()
    if (!q) return colabs
    return colabs.filter((c) =>
      (c.nome ?? '').toLowerCase().includes(q) ||
      (c.matricula ?? '').toLowerCase().includes(q) ||
      (c.funcao ?? '').toLowerCase().includes(q) ||
      (c.departamento ?? '').toLowerCase().includes(q) ||
      (c.cpf ?? '').includes(q)
    )
  }, [colabs, busca])

  // cpf -> nome: a aba horas mostra NOME (nunca CPF · P1 LGPD dado RH sensivel)
  const nomePorCpf = useMemo(() => {
    const m = new Map<string, string>()
    for (const c of colabs) if (c.cpf) m.set(c.cpf, c.nome ?? '—')
    return m
  }, [colabs])

  const rotuloArea = lente === 'industrial' ? 'Industrial · RH / Ponto' : 'EHS · SST'

  // ── Gates ──────────────────────────────────────────────────────────
  if (!empresaUnica) {
    return (
      <Casca rotulo={rotuloArea}>
        <EmptyBox titulo="Selecione uma empresa" texto="Ponto eletrônico é operacional por empresa. Escolha uma empresa específica no menu superior (sem modo consolidado/grupo)." />
      </Casca>
    )
  }

  // GATE LGPD: o Ponto expõe NOMES → só renderiza pra quem opera o ponto (acesso confirmado).
  // Enquanto verifica, não mostra nada nominal.
  if (acessoPonto !== true) {
    return (
      <Casca rotulo={rotuloArea}>
        {acessoPonto === null
          ? <EmptyBox titulo="Verificando acesso…" texto="Checando permissão para abrir o Ponto Eletrônico." />
          : <EmptyBox titulo="Acesso restrito" texto="O Ponto Eletrônico mostra dados de jornada por pessoa (nomes) e é restrito a quem opera o ponto. Indicadores agregados (sem nomes) estão em Inteligência → Indicadores de Gente. Fale com o administrador se você precisa operar o ponto." />}
      </Casca>
    )
  }

  return (
    <Casca rotulo={rotuloArea}>
      {/* RD-107 · EC 141/2026 + Portaria MTE 2.041/2026 + Decreto 13.173/2026:
          aviso visível do que o ERP ainda não calcula (nunca induzir a erro em silêncio). */}
      <AvisoPontoEC141 />
      {/* Header provider + sync */}
      <section style={{ background: 'var(--ps-superficie)', border: `0.5px solid ${LINE}`, borderRadius: 10, padding: 18, marginBottom: 14 }}>
        {loading ? (
          <div style={{ fontSize: 'var(--ps-fs-sm)', color: MUT }}>Carregando…</div>
        ) : !config ? (
          // RD-100: nome de sistema de terceiro não aparece em texto visível; o
          // usuário escolhe o fornecedor na Central de Conectores (seleção de integração,
          // onde nomeá-lo é legítimo). Aqui mantemos o termo genérico.
          <EmptyBox
            titulo="Nenhum provider de ponto conectado"
            texto="Conecte o seu fornecedor de ponto eletrônico pra esta empresa na Central de Conectores."
            cta={{ label: 'Ir pra Central de Conectores →', href: '/dashboard/conectores' }}
          />
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
              <span style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 700, color: ESP, textTransform: 'capitalize' }}>{config.provider}</span>
              {config.nome_planta && <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>· {config.nome_planta}</span>}
              {vaultOk && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)', padding: '2px 8px', borderRadius: 4, background: GREEN_BG, color: GREEN, fontWeight: 700, letterSpacing: 0.5 }}>
                  <Lock size={12} /> VAULT OK
                </span>
              )}
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                Última sync: <b style={{ color: ultimaSync ? ESP : RED }}>{ultimaSync ?? 'Nunca'}</b>
                <AjudaCampo chave="ponto.ultima_sync" rota={AJUDA_ROTA} />
              </span>
            </div>

            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <label style={{ display: 'block' }}>
                <span style={{ ...lbl, ...ajudaLbl }}>Início do período <AjudaCampo chave="ponto.filtro_inicio" rota={AJUDA_ROTA} /></span>
                <input type="date" value={beginDate} onChange={(e) => setBeginDate(e.target.value)} style={inp} />
              </label>
              <label style={{ display: 'block' }}>
                <span style={{ ...lbl, ...ajudaLbl }}>Fim do período <AjudaCampo chave="ponto.filtro_fim" rota={AJUDA_ROTA} /></span>
                <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} style={inp} />
              </label>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  onClick={sincronizar}
                  disabled={sincronizando}
                  style={{ ...btnGold, opacity: sincronizando ? 0.6 : 1, cursor: sincronizando ? 'not-allowed' : 'pointer' }}
                >
                  {sincronizando ? 'Sincronizando…' : <><RefreshCw size={15} /> Sincronizar (período)</>}
                </button>
                <AjudaCampo chave="ponto.sincronizar_periodo" rota={AJUDA_ROTA} />
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  onClick={sincronizarDiario}
                  disabled={sincronizandoDiario}
                  title="Puxa a marcação por DIA em lotes de 15 dias (habilita o Painel por dia e o filtro por dia no BI)"
                  style={{ ...btnOutlineGold, opacity: sincronizandoDiario ? 0.6 : 1, cursor: sincronizandoDiario ? 'not-allowed' : 'pointer' }}
                >
                  {sincronizandoDiario ? (sincDiarioProg ?? 'Sincronizando dia a dia…') : <><CalendarDays size={15} /> Sincronizar dia a dia</>}
                </button>
                <AjudaCampo chave="ponto.sincronizar_diario" rota={AJUDA_ROTA} />
              </span>
              {lente === 'compliance' && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    onClick={importarCompliance}
                    disabled={importando || colabs.length === 0}
                    title={colabs.length === 0 ? 'Sincronize primeiro pra ter colaboradores' : 'Projeta em compliance_funcionarios preservando dados manuais'}
                    style={{ ...btnOutlineGold, opacity: importando || colabs.length === 0 ? 0.5 : 1, cursor: importando || colabs.length === 0 ? 'not-allowed' : 'pointer' }}
                  >
                    {importando ? 'Importando…' : <><Download size={15} /> Importar pro EHS ({colabs.length})</>}
                  </button>
                  <AjudaCampo chave="ponto.importar_compliance" rota={AJUDA_ROTA} />
                </span>
              )}
            </div>
            <p style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, margin: '8px 0 0' }}>
              &quot;Sincronizar (período)&quot; puxa o total de horas (máx. 31 dias). &quot;Sincronizar dia a dia&quot; puxa a marcação
              diária — fatiada em lotes de 15 dias, então períodos longos (ex.: 60 dias) funcionam.
            </p>
          </>
        )}
      </section>

      {/* Lançamento MANUAL de horas — fallback pra empresa sem relógio/integração de ponto.
          Fica sempre visível (inclusive sem provider conectado), pra a empresa operar o ponto à mão. */}
      {empresaUnica && (
        <section style={{ background: 'var(--ps-superficie)', border: `0.5px solid ${LINE}`, borderRadius: 10, padding: manualAberto ? 18 : '12px 18px', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setManualAberto((v) => !v)}
              data-testid="ponto-manual-abrir"
              style={{ ...btnOutlineGold, minHeight: 36, padding: '8px 16px' }}
            >
              {manualAberto ? <><ChevronUp size={15} /> Fechar lançamento manual</> : <><Pencil size={15} /> Lançar ponto manualmente</>}
            </button>
            <AjudaCampo chave="ponto.manual.abrir" rota={AJUDA_ROTA} />
            {!config && (
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>
                Sem relógio integrado? Registre a batida do dia ou o total de horas de cada colaborador por aqui.
              </span>
            )}
          </div>

          {manualAberto && (
            <div style={{ marginTop: 14 }}>
              {/* Modo: batida do dia (entrada/saída) OU total de horas num período */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                <span style={{ ...lbl, ...ajudaLbl, marginBottom: 0 }}>Como lançar <AjudaCampo chave="ponto.manual.modo" rota={AJUDA_ROTA} /></span>
                <div role="tablist" style={{ display: 'inline-flex', border: `1px solid ${GOLD}`, borderRadius: 8, overflow: 'hidden' }}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={modoManual === 'dia'}
                    onClick={() => setModoManual('dia')}
                    data-testid="ponto-manual-modo-dia"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '7px 14px', border: 'none', cursor: 'pointer', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, background: modoManual === 'dia' ? GOLD : 'transparent', color: modoManual === 'dia' ? 'var(--ps-superficie)' : GOLD }}
                  >
                    <Clock size={14} /> Batida do dia
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={modoManual === 'periodo'}
                    onClick={() => setModoManual('periodo')}
                    data-testid="ponto-manual-modo-periodo"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '7px 14px', border: 'none', cursor: 'pointer', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, background: modoManual === 'periodo' ? GOLD : 'transparent', color: modoManual === 'periodo' ? 'var(--ps-superficie)' : GOLD }}
                  >
                    <CalendarRange size={14} /> Total por período
                  </button>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, alignItems: 'end' }}>
                <label style={{ display: 'block' }}>
                  <span style={{ ...lbl, ...ajudaLbl }}>CPF <AjudaCampo chave="ponto.manual.cpf" rota={AJUDA_ROTA} /></span>
                  <input value={manual.cpf} onChange={(e) => setManual((m) => ({ ...m, cpf: e.target.value }))} placeholder="Só números ou com pontuação" style={{ ...inp, width: '100%' }} />
                </label>
                <label style={{ display: 'block' }}>
                  <span style={{ ...lbl, ...ajudaLbl }}>Nome <AjudaCampo chave="ponto.manual.nome" rota={AJUDA_ROTA} /></span>
                  <input value={manual.nome} onChange={(e) => setManual((m) => ({ ...m, nome: e.target.value }))} placeholder="Nome completo" style={{ ...inp, width: '100%' }} />
                </label>
                <label style={{ display: 'block' }}>
                  <span style={{ ...lbl, ...ajudaLbl }}>Função <AjudaCampo chave="ponto.manual.funcao" rota={AJUDA_ROTA} /></span>
                  <input value={manual.funcao} onChange={(e) => setManual((m) => ({ ...m, funcao: e.target.value }))} placeholder="Opcional" style={{ ...inp, width: '100%' }} />
                </label>

                {modoManual === 'dia' ? (
                  <>
                    <label style={{ display: 'block' }}>
                      <span style={{ ...lbl, ...ajudaLbl }}>Dia <AjudaCampo chave="ponto.manual.dia" rota={AJUDA_ROTA} /></span>
                      <input type="date" value={manual.dia} onChange={(e) => setManual((m) => ({ ...m, dia: e.target.value }))} style={{ ...inp, width: '100%' }} />
                    </label>
                    <label style={{ display: 'block' }}>
                      <span style={{ ...lbl, ...ajudaLbl }}>Entrada <AjudaCampo chave="ponto.manual.entrada" rota={AJUDA_ROTA} /></span>
                      <input type="time" value={manual.entrada} onChange={(e) => setManual((m) => ({ ...m, entrada: e.target.value }))} data-testid="ponto-manual-entrada" style={{ ...inp, width: '100%' }} />
                    </label>
                    <label style={{ display: 'block' }}>
                      <span style={{ ...lbl, ...ajudaLbl }}>Saída <AjudaCampo chave="ponto.manual.saida" rota={AJUDA_ROTA} /></span>
                      <input type="time" value={manual.saida} onChange={(e) => setManual((m) => ({ ...m, saida: e.target.value }))} data-testid="ponto-manual-saida" style={{ ...inp, width: '100%' }} />
                    </label>
                    <label style={{ display: 'block' }}>
                      <span style={{ ...lbl, ...ajudaLbl }}>Intervalo (min) <AjudaCampo chave="ponto.manual.intervalo" rota={AJUDA_ROTA} /></span>
                      <input inputMode="numeric" value={manual.intervalo} onChange={(e) => setManual((m) => ({ ...m, intervalo: e.target.value }))} placeholder="Ex.: 60" style={{ ...inp, width: '100%' }} />
                    </label>
                  </>
                ) : (
                  <>
                    <label style={{ display: 'block' }}>
                      <span style={{ ...lbl, ...ajudaLbl }}>Início <AjudaCampo chave="ponto.manual.periodo" rota={AJUDA_ROTA} /></span>
                      <input type="date" value={manual.inicio} onChange={(e) => setManual((m) => ({ ...m, inicio: e.target.value }))} style={{ ...inp, width: '100%' }} />
                    </label>
                    <label style={{ display: 'block' }}>
                      <span style={{ ...lbl, ...ajudaLbl }}>Fim <AjudaCampo chave="ponto.manual.periodo" rota={AJUDA_ROTA} /></span>
                      <input type="date" value={manual.fim} onChange={(e) => setManual((m) => ({ ...m, fim: e.target.value }))} style={{ ...inp, width: '100%' }} />
                    </label>
                    <label style={{ display: 'block' }}>
                      <span style={{ ...lbl, ...ajudaLbl }}>Total de horas <AjudaCampo chave="ponto.manual.total_horas" rota={AJUDA_ROTA} /></span>
                      <input inputMode="decimal" value={manual.horas} onChange={(e) => setManual((m) => ({ ...m, horas: e.target.value }))} placeholder="Ex.: 176 ou 176,5" style={{ ...inp, width: '100%' }} />
                    </label>
                  </>
                )}

                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    onClick={lancarManual}
                    disabled={salvandoManual}
                    data-testid="ponto-manual-salvar"
                    style={{ ...btnGold, opacity: salvandoManual ? 0.6 : 1, cursor: salvandoManual ? 'not-allowed' : 'pointer' }}
                  >
                    {salvandoManual ? 'Lançando…' : <><Check size={15} /> {modoManual === 'dia' ? 'Lançar batida' : 'Lançar horas'}</>}
                  </button>
                </span>
              </div>
              {modoManual === 'dia' && (
                <div style={{ marginTop: 8, fontSize: 'var(--ps-fs-xs)', color: MUT }}>
                  As horas do dia são calculadas de entrada → saída, descontando o intervalo informado.
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {erro && <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: RED_BG, color: RED, padding: '10px 14px', borderRadius: 8, marginBottom: 12, fontSize: 'var(--ps-fs-sm)' }}><AlertTriangle size={15} style={{ flexShrink: 0 }} /> {erro}</div>}
      {ok && <div style={{ display: 'flex', alignItems: 'center', gap: 6, background: GREEN_BG, color: GREEN, padding: '10px 14px', borderRadius: 8, marginBottom: 12, fontSize: 'var(--ps-fs-sm)', fontWeight: 600 }}><Check size={15} style={{ flexShrink: 0 }} /> {ok}</div>}

      {/* Painel de Jornada (BI) MIGROU para /dashboard/inteligencia (área Inteligência,
          hierárquico por escopo · RBAC 2D). Ponto Eletrônico = só CAPTURA (buscar/sincronizar). */}

      {/* Abas */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
        <button onClick={() => setAba('painel')} style={aba === 'painel' ? tabOn : tabOff}>
          <BarChart3 size={14} /> Painel por dia
        </button>
        <button onClick={() => setAba('colaboradores')} style={aba === 'colaboradores' ? tabOn : tabOff}>
          <Users size={14} /> Colaboradores ({colabs.length})
        </button>
        <button onClick={() => setAba('horas')} style={aba === 'horas' ? tabOn : tabOff}>
          <History size={14} /> Histórico de horas ({horas.length})
        </button>
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          <AjudaCampo chave="ponto.abas" rota={AJUDA_ROTA} />
        </span>
      </div>

      {aba === 'painel' ? (
        <PontoPainelDia companyId={empresaUnica} />
      ) : aba === 'colaboradores' ? (
        <section style={{ background: 'var(--ps-superficie)', border: `0.5px solid ${LINE}`, borderRadius: 10, overflow: 'hidden' }}>
          <div style={{ padding: 12, borderBottom: `0.5px solid ${LINE}` }}>
            <label style={{ display: 'block' }}>
              <span style={{ ...lbl, ...ajudaLbl }}>Buscar colaborador <AjudaCampo chave="ponto.busca_colaborador" rota={AJUDA_ROTA} /></span>
              <input
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar por nome, matrícula, função, departamento…"
                style={{ ...inp, width: '100%' }}
              />
            </label>
          </div>
          {colabs.length === 0 ? (
            <div style={{ padding: 32, textAlign: 'center', fontSize: 'var(--ps-fs-sm)', color: MUT }}>
              Nenhum colaborador sincronizado ainda. Clique em <b><RefreshCw size={13} style={{ display: 'inline', verticalAlign: '-2px' }} /> Sincronizar</b> acima pra puxar do provider.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm)', minWidth: 760 }}>
                <thead style={{ background: BG }}>
                  <tr>
                    <Th>Nome <AjudaCampo chave="ponto.col_nome" rota={AJUDA_ROTA} /></Th><Th>Matrícula <AjudaCampo chave="ponto.col_matricula" rota={AJUDA_ROTA} /></Th><Th>Função <AjudaCampo chave="ponto.col_funcao" rota={AJUDA_ROTA} /></Th><Th>Departamento <AjudaCampo chave="ponto.col_departamento" rota={AJUDA_ROTA} /></Th><Th>Admissão <AjudaCampo chave="ponto.col_admissao" rota={AJUDA_ROTA} /></Th><Th>Sync <AjudaCampo chave="ponto.col_sync" rota={AJUDA_ROTA} /></Th>
                  </tr>
                </thead>
                <tbody>
                  {colabsFiltrados.map((c) => (
                    <tr key={c.id} style={{ borderTop: `0.5px solid ${LINE}` }}>
                      <Td><b>{c.nome ?? '—'}</b>{c.email && <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>{c.email}</div>}</Td>
                      <Td>{c.matricula ?? '—'}</Td>
                      <Td>{c.funcao ?? '—'}</Td>
                      <Td>{c.departamento ?? '—'}{c.equipe ? ` · ${c.equipe}` : ''}</Td>
                      <Td>{fmtD(c.admissao)}</Td>
                      <Td><span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>{fmtDT(c.sincronizado_em)}</span></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <section style={{ background: 'var(--ps-superficie)', border: `0.5px solid ${LINE}`, borderRadius: 10, overflow: 'hidden' }}>
          {horas.length === 0 ? (
            <div style={{ padding: 32, textAlign: 'center', fontSize: 'var(--ps-fs-sm)', color: MUT }}>
              Nenhum registro de horas ainda. A sincronização traz o histórico do período escolhido.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm)', minWidth: 680 }}>
                <thead style={{ background: BG }}>
                  <tr>
                    <Th>Colaborador <AjudaCampo chave="ponto.col_colaborador" rota={AJUDA_ROTA} /></Th><Th>Período <AjudaCampo chave="ponto.col_periodo" rota={AJUDA_ROTA} /></Th><Th>Total horas <AjudaCampo chave="ponto.col_total_horas" rota={AJUDA_ROTA} /></Th><Th>Função <AjudaCampo chave="ponto.col_funcao" rota={AJUDA_ROTA} /></Th><Th>Departamento <AjudaCampo chave="ponto.col_departamento" rota={AJUDA_ROTA} /></Th><Th>Sync <AjudaCampo chave="ponto.col_sync" rota={AJUDA_ROTA} /></Th>
                  </tr>
                </thead>
                <tbody>
                  {horas.map((h) => (
                    <tr key={h.id} style={{ borderTop: `0.5px solid ${LINE}` }}>
                      <Td><b>{(h.cpf && nomePorCpf.get(h.cpf)) || '—'}</b></Td>
                      <Td>{fmtD(h.periodo_inicio)} → {fmtD(h.periodo_fim)}</Td>
                      <Td><b style={{ color: GOLD }}>{Number(h.total_horas ?? 0).toFixed(2)}h</b></Td>
                      <Td>{h.funcao ?? '—'}</Td>
                      <Td>{h.departamento ?? '—'}</Td>
                      <Td><span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>{fmtDT(h.sincronizado_em)}</span></Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </Casca>
  )
}

// ── Peças visuais ────────────────────────────────────────────────────

function Casca({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div style={{ background: BG, minHeight: '100vh', padding: '24px 16px', fontFamily: 'var(--ps-font-body, "Plus Jakarta Sans"), system-ui, sans-serif' }}>
      <div style={{ maxWidth: 'var(--ps-pagina-max)', margin: '0 auto' }}>
        <p style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: GOLD, margin: 0 }}>{rotulo}</p>
        <h1 style={{ fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif', fontSize: 'var(--ps-fs-xl)', fontWeight: 400, color: ESP, margin: '4px 0 4px' }}>Ponto Eletrônico</h1>
        <p style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, margin: '0 0 18px' }}>
          {/* RD-100: sem nome de terceiro em texto visível — o fornecedor é escolhido na Central de Conectores. */}
          Colaboradores e horas do seu fornecedor de ponto conectado — mesma fonte pra Industrial e EHS.
        </p>
        {children}
      </div>
    </div>
  )
}

function EmptyBox({ titulo, texto, cta }: { titulo: string; texto: string; cta?: { label: string; href: string } }) {
  return (
    <div style={{ padding: '28px 20px', textAlign: 'center' }}>
      <div style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 600, color: ESP, marginBottom: 6 }}>{titulo}</div>
      <div style={{ fontSize: 'var(--ps-fs-sm)', color: MUT, maxWidth: 460, margin: '0 auto' }}>{texto}</div>
      {cta && (
        <Link href={cta.href} style={{ display: 'inline-block', marginTop: 14, padding: '10px 18px', borderRadius: 8, background: GOLD, color: 'var(--ps-superficie)', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, textDecoration: 'none' }}>
          {cta.label}
        </Link>
      )}
    </div>
  )
}

function Th({ children }: { children?: React.ReactNode }) {
  return <th style={{ padding: '10px 14px', textAlign: 'left', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: MUT }}>{children}</th>
}
function Td({ children, style }: { children?: React.ReactNode; style?: React.CSSProperties }) {
  return <td style={{ padding: '10px 14px', verticalAlign: 'middle', color: ESP, ...style }}>{children}</td>
}

const lbl: React.CSSProperties = { display: 'block', fontSize: 'var(--ps-fs-xs)', color: MUT, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 4 }
const inp: React.CSSProperties = { padding: '9px 12px', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura) 25%, transparent)', borderRadius: 6, fontSize: 'var(--ps-fs-sm)', color: ESP, background: 'var(--ps-superficie)', boxSizing: 'border-box' }
const btnGold: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '10px 18px', borderRadius: 8, border: 'none', background: GOLD, color: 'var(--ps-superficie)', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, minHeight: 40 }
const btnOutlineGold: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '10px 18px', borderRadius: 8, border: `1px solid ${GOLD}`, background: 'transparent', color: GOLD, fontSize: 'var(--ps-fs-sm)', fontWeight: 700, minHeight: 40 }
const tabOn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 8, border: `1px solid ${GOLD}`, background: 'color-mix(in srgb, var(--ps-destaque) 10%, transparent)', color: 'color-mix(in srgb, var(--ps-destaque) 70%, var(--ps-estrutura))', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, cursor: 'pointer' }
const tabOff: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 8, border: `1px solid ${LINE}`, background: 'var(--ps-superficie)', color: MUT, fontSize: 'var(--ps-fs-xs)', fontWeight: 600, cursor: 'pointer' }

