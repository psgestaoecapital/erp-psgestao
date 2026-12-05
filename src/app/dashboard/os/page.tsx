'use client'

// ONDA-OS-MECANICO-MOBILE-v1
// /dashboard/os · ponto de entrada do mecanico no celular.
// Lista OS da empresa ativa + Nova OS avulsa via fn_os_criar.
// Mobile-first · touch 44px+ · linguagem CRIOU/ABRIU.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { orFiltroClienteBusca } from '@/lib/clienteBusca'
import { useCompanyIds } from '@/lib/useCompanyIds'
import OrdemServicoCard from '@/components/comum/OrdemServicoCard'
import { useOficinaModelo } from '@/lib/oficina/modelo'   // #ajuste1 · gating do modal por modelo de atendimento
import ConfirmarExclusaoOS from '@/components/comum/ConfirmarExclusaoOS'
import { useOficinaRamo } from '@/lib/oficina/ramo'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import OSNotaEtiquetas from '@/components/comum/OSNotaEtiquetas'
import { mapaSituacaoNF, passaFiltroNF, etiquetasNF, type SituacaoNFItem, type FiltroNFLista } from '@/lib/oficina/osNotaLista'
import { passaFiltroFin, etiquetasFin, type FiltroFinLista } from '@/lib/oficina/osFinLista'

export const dynamic = 'force-dynamic'

const C = {
  espresso: '#3D2314', espressoM: '#6B5D4F', espressoL: '#9C8E80',
  bg: '#FAF7F2', white: '#FFFFFF', cream: '#F0ECE3', border: '#E0D8CC',
  gold: '#C8941A', goldBg: '#FDF7E8',
  green: '#10B981', greenBg: '#ECFDF5', greenD: '#047857',
  amber: '#C88A1A', amberBg: '#FFF8E1',
  red: '#EF4444', redBg: '#FEE2E2',
  blue: '#3B82F6',
}

const STATUS_CFG: Record<string, { label: string; cor: string; bg: string }> = {
  orcamento:             { label: 'Orçamento',               cor: C.amber,    bg: C.amberBg },  // #2867 · OS criada como orçamento (cliente ainda não aprovou)
  aberta:                { label: 'Aberta',                  cor: C.espresso, bg: C.cream },
  em_execucao:           { label: 'Em execução',             cor: C.gold,     bg: C.goldBg },
  aguardando_peca:       { label: 'Aguardando peça',         cor: C.amber,    bg: C.amberBg },
  aguardando_aprovacao:  { label: 'Aguardando aprovação',    cor: C.amber,    bg: C.amberBg },
  aprovada:              { label: 'Aprovada',                cor: C.greenD,   bg: C.goldBg },   // #134 · cliente aprovou, ainda não entrou em execução
  pronta:                { label: 'Pronta',                  cor: C.green,    bg: C.greenBg },
  entregue:              { label: 'Entregue',                cor: C.greenD,   bg: C.greenBg },
  cancelada:             { label: 'Cancelada',               cor: C.red,      bg: C.redBg },
}
const STATUS_ORDER = ['orcamento','aberta','aguardando_aprovacao','aprovada','em_execucao','aguardando_peca','pronta','entregue','cancelada'] as const

interface OSRow {
  id: string
  company_id: string
  numero: string | null
  cliente_nome: string | null
  equipamento: string | null
  placa: string | null
  modelo: string | null
  status: string
  data_abertura: string | null
  total: number | null            // null quando quem le e OFICINA_MECANICO (trava no banco)
  titulos_gerados?: boolean | null
  lancamento_id?: string | null
  faturada?: boolean | null       // status devolvido pela RPC (nao e valor)
}

interface Cliente {
  id: string
  razao_social: string | null
  nome_fantasia: string | null
  cpf_cnpj: string | null
  company_id: string
}

const fmtBRL = (v: number | null | undefined) =>
  v == null ? '—' : 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtD = (s: string | null | undefined) =>
  s ? new Date(s + (s.length === 10 ? 'T00:00:00' : '')).toLocaleDateString('pt-BR') : '—'

const inp: React.CSSProperties = {
  width: '100%', minHeight: 44, padding: '10px 12px',
  border: `1px solid ${C.border}`, borderRadius: 8,
  fontSize: 14, color: C.espresso, background: C.white, outline: 'none',
}
const lbl: React.CSSProperties = { display: 'block', fontSize: 11, color: C.espressoM, fontWeight: 600, marginBottom: 4 }

function StatusBadge({ status }: { status: string }) {
  const s = STATUS_CFG[status] ?? STATUS_CFG.aberta
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center',
      padding: '3px 9px', borderRadius: 999,
      background: s.bg, color: s.cor,
      fontSize: 10, fontWeight: 700, letterSpacing: 0.2,
      whiteSpace: 'nowrap',
    }}>{s.label}</span>
  )
}

export default function OSMecanicoPage() {
  const { companyIds, sel, companies } = useCompanyIds()
  const searchParams = useSearchParams()
  const [oss, setOss] = useState<OSRow[]>([])
  const [loading, setLoading] = useState(true)
  const [filtroStatus, setFiltroStatus] = useState<string>('todas')
  // Chamados #3242 / #2167: situação da NF de cada OS (etiquetas + filtro "NF pendente") e data de corte da empresa.
  const [filtroNota, setFiltroNota] = useState<FiltroNFLista>('todas')
  const [filtroFin, setFiltroFin] = useState<FiltroFinLista>('todas')
  const [situacaoNF, setSituacaoNF] = useState<Map<string, SituacaoNFItem>>(new Map())
  const [corteNF, setCorteNF] = useState<string | null>(null)
  const [busca, setBusca] = useState('')
  const [novoAberto, setNovoAberto] = useState(false)
  const [osAberta, setOsAberta] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [okMsg, setOkMsg] = useState<string | null>(null)

  // FIX-VAZAMENTO-JORDANA (07/07): tela operacional — nunca .in(companyIds).
  // Antes: fallback pra companyIds[0] quando consolidado — mostrava dados
  // aleatorios da 1a empresa da lista.
  // Agora: sem empresa unica valida -> tela vazia + prompt.
  const companyIdAtiva = useMemo<string | null>(() => {
    if (!sel || sel === 'consolidado' || sel.startsWith('group_')) return null
    return sel
  }, [sel])

  const [verExcluidas, setVerExcluidas] = useState(false)
  const [restaurandoId, setRestaurandoId] = useState<string | null>(null)
  // #ajuste1 · no centralizado o modal da OS não fecha por clique fora/ESC; só por Fechar (com confirmação) ou Salvar.
  const { modelo: modeloOficina } = useOficinaModelo(companyIdAtiva)

  const carregar = useCallback(async () => {
    if (!companyIdAtiva) { setOss([]); setLoading(false); return }
    setLoading(true)
    // fn_oficina_os_listar espelha a query e aplica a trava de valor NO BANCO:
    // OFICINA_MECANICO recebe total=null (nao ha coluna de valor no payload). Ver migration
    // 20260909270000. (Residuo declarado: a RLS ainda deixa erp_os.total passar por PostgREST
    // direto — endurecimento e a onda A, erp_contexto_projeto 72fcbdcf.)
    const { data, error } = await supabase.rpc('fn_oficina_os_listar', {
      p_company_id: companyIdAtiva,
      p_excluidas: verExcluidas,
      // Chamado #5440: a lista e a busca rodam no cliente, então carrega TODAS as OS da empresa (antes cortava em 200).
      p_limit: 5000,
    })
    const r = data as { ok?: boolean; erro?: string; itens?: OSRow[] } | null
    if (error || r?.ok === false) setErro(r?.erro || 'Não foi possível carregar as OS. Tente novamente.')
    // Runtime guard defense-in-depth: dropa qualquer linha divergente
    const safe = ((r?.itens ?? []) as OSRow[]).filter((o) => o.company_id === companyIdAtiva)
    setOss(safe)
    setLoading(false)
    // Chamados #3242 / #2167: NF-e/NFS-e ligadas, "NF fora da OS" e data de corte — UMA chamada agregada por empresa.
    const nf = await supabase.rpc('fn_os_nf_situacao', { p_company_id: companyIdAtiva })
    const rnf = nf.data as { ok?: boolean; data_corte?: string | null; itens?: SituacaoNFItem[] } | null
    setSituacaoNF(mapaSituacaoNF(rnf?.ok ? rnf.itens : []))
    setCorteNF(rnf?.ok ? (rnf.data_corte ?? null) : null)
  }, [companyIdAtiva, verExcluidas])

  const fecharOS = useCallback(() => {
    if (modeloOficina === 'centralizado' && !window.confirm('Descartar o que foi digitado? Alterações não salvas serão perdidas.')) return
    setOsAberta(null); void carregar()
  }, [modeloOficina, carregar])

  // #2167 · data de corte do controle de NF (OS concluída antes dela = "anterior ao controle", sem alerta)
  const definirCorteNF = useCallback(async (data: string | null) => {
    if (!companyIdAtiva) return
    const { data: r, error } = await supabase.rpc('fn_os_nf_corte_definir', { p_company_id: companyIdAtiva, p_data_corte: data })
    const res = r as { ok?: boolean; erro?: string } | null
    if (error || !res?.ok) { setErro(res?.erro ?? 'Não foi possível mudar a data de corte. Tente novamente.'); return }
    setCorteNF(data)
  }, [companyIdAtiva])

  const restaurarOS = useCallback(async (o: OSRow) => {
    setRestaurandoId(o.id)
    const { data, error } = await supabase.rpc('fn_os_restaurar', { p_os_id: o.id, p_motivo: null })
    setRestaurandoId(null)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || r?.ok === false) { setErro(r?.erro || 'Não foi possível restaurar a OS. Tente novamente.'); return }
    setOkMsg(`OS ${o.numero ?? ''} RESTAURADA`.trim()); window.setTimeout(() => setOkMsg(null), 3500)
    void carregar()
  }, [carregar])

  useEffect(() => { void carregar() }, [carregar])

  // RD-41 · "Abrir OS" (ex.: Veículos Entregues) navega com ?os=<id> → abre AQUELA OS
  // direto no modal existente (OrdemServicoCard, RD-26), sem cair na busca.
  useEffect(() => {
    const osParam = searchParams?.get('os')
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (osParam) setOsAberta(osParam)
  }, [searchParams])

  const filtradas = useMemo(() => {
    let r = oss
    if (filtroStatus !== 'todas') r = r.filter((o) => o.status === filtroStatus)
    if (filtroNota !== 'todas') r = r.filter((o) => passaFiltroNF(filtroNota, o.status, situacaoNF.get(o.id), corteNF))
    if (filtroFin !== 'todas') r = r.filter((o) => passaFiltroFin(filtroFin, o.status, situacaoNF.get(o.id), corteNF))
    if (busca.trim()) {
      const b = busca.toLowerCase()
      const bPlaca = b.replace(/[^a-z0-9]/g, '')
      r = r.filter((o) =>
        (o.numero ?? '').toLowerCase().includes(b) ||
        (o.cliente_nome ?? '').toLowerCase().includes(b) ||
        (o.equipamento ?? '').toLowerCase().includes(b) ||
        (o.modelo ?? '').toLowerCase().includes(b) ||
        (bPlaca.length >= 3 && (o.placa ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').includes(bPlaca))
      )
    }
    return r
  }, [oss, filtroStatus, filtroNota, filtroFin, situacaoNF, corteNF, busca])

  const contagens = useMemo(() => {
    const c: Record<string, number> = {}
    STATUS_ORDER.forEach((s) => { c[s] = 0 })
    oss.forEach((o) => { c[o.status] = (c[o.status] ?? 0) + 1 })
    return c
  }, [oss])

  const [osExcluir, setOsExcluir] = useState<OSRow | null>(null)
  const [excluindo, setExcluindo] = useState(false)
  const [erroExcluir, setErroExcluir] = useState<string | null>(null)

  function abrirFichaOS(id: string) {
    setOsAberta(id)
  }

  const faturadaDe = (o: OSRow) => o.faturada ?? (Boolean(o.titulos_gerados) || o.lancamento_id != null)

  async function excluirOS(motivo: string) {
    if (!osExcluir) return
    setExcluindo(true)
    setErroExcluir(null)
    const { data, error } = await supabase.rpc('fn_os_excluir', {
      p_os_id: osExcluir.id,
      p_motivo: motivo || null,
    })
    setExcluindo(false)
    if (error) { setErroExcluir('Não foi possível excluir a OS. Tente novamente.'); return }
    const r = data as { ok?: boolean; erro?: string; acao?: string; numero?: string } | null
    if (!r?.ok) { setErroExcluir(r?.erro ?? 'Falha ao excluir OS'); return }
    const num = r.numero ?? osExcluir.numero ?? 'OS'
    setOsExcluir(null)
    setOkMsg(r.acao === 'cancelada' ? `OS ${num} CANCELADA` : `OS ${num} EXCLUÍDA`)
    window.setTimeout(() => setOkMsg(null), 3500)
    void carregar()
  }

  return (
    <div style={{ minHeight: '100vh', background: C.bg, padding: 16 }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: C.espresso, display: 'flex', alignItems: 'center', gap: 8 }}>
            Ordens de Serviço
            <span style={{ fontSize: 9, padding: '2px 6px', borderRadius: 4, background: C.goldBg, color: C.gold, fontWeight: 700, letterSpacing: 0.5 }}>os-mec-v1</span>
          </h1>
          <div style={{ fontSize: 11, color: C.espressoL }}>Abra, preencha e assine a OS direto no celular.</div>
        </div>
        <Link
          href="/dashboard/os/relatorio"
          style={{ minHeight: 44, padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.border}`, color: C.espresso, background: C.white, fontSize: 13, fontWeight: 600, display: 'inline-flex', alignItems: 'center', marginRight: 8 }}
          data-testid="os-relatorio"
        >
          Relatório por período
        </Link>
        <button
          onClick={() => { setErro(null); setOkMsg(null); setNovoAberto(true) }}
          style={{
            minHeight: 44, padding: '10px 18px', borderRadius: 8,
            background: C.gold, color: C.white, border: 'none',
            fontSize: 13, fontWeight: 700, cursor: 'pointer',
          }}
          data-testid="os-nova"
        >
          + Nova OS
        </button>
      </div>

      {erro && <div className="no-print" style={{ background: C.redBg, color: C.red, padding: '10px 12px', borderRadius: 8, marginBottom: 10, fontSize: 12, fontWeight: 600 }} onClick={() => setErro(null)}>❌ {erro}</div>}
      {okMsg && <div className="no-print" style={{ background: C.greenBg, color: C.green, padding: '10px 12px', borderRadius: 8, marginBottom: 10, fontSize: 12, fontWeight: 600 }} onClick={() => setOkMsg(null)}>✓ {okMsg}</div>}

      {/* Toggle: ativas × excluídas (restaurar) */}
      <div className="no-print" style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
        <button
          onClick={() => setVerExcluidas((v) => !v)}
          data-testid="os-ver-excluidas"
          style={{ minHeight: 34, padding: '6px 12px', borderRadius: 999, border: `1px solid ${verExcluidas ? C.gold : C.border}`, background: verExcluidas ? C.goldBg : C.white, color: verExcluidas ? C.gold : C.espressoM, fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
        >
          {verExcluidas ? '← Voltar às ativas' : '🗑️ Ver excluídas'}
        </button>
      </div>
      {verExcluidas && <div className="no-print" style={{ fontSize: 12, color: C.espressoM, marginBottom: 8 }}>Estas OS foram excluídas (não somem do banco). Toque em <b>Restaurar</b> para trazer de volta.</div>}

      {/* Filtros */}
      <div className="no-print" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por placa, número, cliente ou veículo…"
          style={inp}
        />
        <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 4 }}>
          <button
            onClick={() => setFiltroStatus('todas')}
            style={{
              minHeight: 36, padding: '6px 12px', borderRadius: 999,
              border: `1px solid ${filtroStatus === 'todas' ? C.gold : C.border}`,
              background: filtroStatus === 'todas' ? C.goldBg : C.white,
              color: filtroStatus === 'todas' ? C.gold : C.espressoM,
              fontSize: 11, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
            }}
          >Todas ({oss.length})</button>
          {STATUS_ORDER.map((s) => (
            <button
              key={s}
              onClick={() => setFiltroStatus(s)}
              style={{
                minHeight: 36, padding: '6px 12px', borderRadius: 999,
                border: `1px solid ${filtroStatus === s ? STATUS_CFG[s].cor : C.border}`,
                background: filtroStatus === s ? STATUS_CFG[s].bg : C.white,
                color: filtroStatus === s ? STATUS_CFG[s].cor : C.espressoM,
                fontSize: 11, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
              }}
            >{STATUS_CFG[s].label} ({contagens[s] ?? 0})</button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }} data-testid="os-filtro-nota">
          <span style={{ fontSize: 11, color: C.espressoM, fontWeight: 600, display: 'inline-flex', alignItems: 'center' }}>
            Nota fiscal<AjudaCampo chave="os.filtro.nota_fiscal" rota="/dashboard/os" />
          </span>
          {([['todas', 'Todas'], ['pendente', 'NF pendente'], ['emitida', 'NF emitida'], ['fora', 'NF fora da OS']] as const).map(([k, rot]) => {
            const base = filtroStatus === 'todas' ? oss : oss.filter((o) => o.status === filtroStatus)
            const n = base.filter((o) => passaFiltroNF(k, o.status, situacaoNF.get(o.id), corteNF)).length
            const ativo = filtroNota === k
            return (
              <button key={k} onClick={() => setFiltroNota(k)} data-testid={`os-filtro-nota-${k}`}
                style={{
                  minHeight: 36, padding: '6px 12px', borderRadius: 999,
                  border: `1px solid ${ativo ? (k === 'pendente' ? C.amber : C.greenD) : C.border}`,
                  background: ativo ? (k === 'pendente' ? C.amberBg : C.greenBg) : C.white,
                  color: ativo ? (k === 'pendente' ? C.amber : C.greenD) : C.espressoM,
                  fontSize: 11, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
                }}
              >{rot} ({n})</button>
            )
          })}
          <AjudaCampo chave="os.filtro.nf_pendente" rota="/dashboard/os" />
          <label style={{ fontSize: 11, color: C.espressoM, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
            Controle de NF desde
            <input type="date" value={corteNF ?? ''} data-testid="os-nf-corte"
              onChange={(e) => void definirCorteNF(e.target.value || null)}
              style={{ minHeight: 36, padding: '4px 8px', border: `1px solid ${C.border}`, borderRadius: 8, fontSize: 12, color: C.espresso, background: C.white }} />
            <AjudaCampo chave="os.nf_corte" rota="/dashboard/os" />
          </label>
        </div>
        {/* #financeiro-por-fora · filtro de Financeiro, no mesmo padrão do de Nota fiscal (combinável) */}
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }} data-testid="os-filtro-financeiro">
          <span style={{ fontSize: 11, color: C.espressoM, fontWeight: 600, display: 'inline-flex', alignItems: 'center' }}>
            Financeiro<AjudaCampo chave="os.filtro.financeiro" rota="/dashboard/os" />
          </span>
          {([['todas', 'Todas'], ['pendente', 'Financeiro pendente'], ['gerado', 'Financeiro gerado'], ['fora', 'Por fora']] as const).map(([k, rot]) => {
            let base = filtroStatus === 'todas' ? oss : oss.filter((o) => o.status === filtroStatus)
            if (filtroNota !== 'todas') base = base.filter((o) => passaFiltroNF(filtroNota, o.status, situacaoNF.get(o.id), corteNF))
            const n = base.filter((o) => passaFiltroFin(k, o.status, situacaoNF.get(o.id), corteNF)).length
            const ativo = filtroFin === k
            return (
              <button key={k} onClick={() => setFiltroFin(k)} data-testid={`os-filtro-fin-${k}`}
                style={{
                  minHeight: 36, padding: '6px 12px', borderRadius: 999,
                  border: `1px solid ${ativo ? (k === 'pendente' ? C.amber : k === 'fora' ? '#1D4ED8' : C.greenD) : C.border}`,
                  background: ativo ? (k === 'pendente' ? C.amberBg : k === 'fora' ? '#EFF6FF' : C.greenBg) : C.white,
                  color: ativo ? (k === 'pendente' ? C.amber : k === 'fora' ? '#1D4ED8' : C.greenD) : C.espressoM,
                  fontSize: 11, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
                }}
              >{rot} ({n})</button>
            )
          })}
        </div>
      </div>

      {/* Lista */}
      {!companyIdAtiva ? (
        <div style={{ textAlign: 'center', padding: 40, color: C.espressoL, fontSize: 13, background: C.white, borderRadius: 10, border: `1px solid ${C.border}` }}>
          Selecione uma empresa específica no menu superior. Ordens de Serviço são operacionais por empresa — não exibe consolidados.
        </div>
      ) : loading ? (
        <div style={{ textAlign: 'center', padding: 40, color: C.espressoL, fontSize: 13 }}>Carregando…</div>
      ) : filtradas.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 40, color: C.espressoL, fontSize: 13, background: C.white, borderRadius: 10, border: `1px solid ${C.border}` }}>
          {oss.length === 0 ? 'Nenhuma OS ainda. Clique em + Nova OS pra começar.' : 'Nenhuma OS com esses filtros.'}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {filtradas.map((o) => {
            const modeloTxt = o.modelo || o.equipamento
            return (
            <div
              key={o.id}
              style={{
                position: 'relative', background: C.white, border: `1px solid ${C.border}`,
                borderRadius: 14, boxShadow: '0 1px 2px rgba(61,35,20,0.04)',
              }}
              data-testid="os-row"
            >
              {/* corpo clicável — abre a ficha (editar). paddingRight reserva o canto das ações */}
              <button
                onClick={() => abrirFichaOS(o.id)}
                style={{
                  width: '100%', textAlign: 'left', background: 'transparent', border: 'none',
                  borderRadius: 14, padding: '16px 88px 16px 16px', cursor: 'pointer',
                  display: 'flex', flexDirection: 'column', gap: 7,
                }}
                data-testid="os-abrir-ficha"
              >
                {/* ESTRELA: a placa manda. mono, grande, primeiro. */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  {o.placa ? (
                    <span style={{
                      fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 20, fontWeight: 800,
                      letterSpacing: 1.5, color: C.espresso, background: C.cream,
                      borderRadius: 7, padding: '4px 11px', lineHeight: 1.1,
                    }}>{o.placa}</span>
                  ) : (
                    <span style={{ fontSize: 16, fontWeight: 700, color: C.espresso }}>
                      {modeloTxt ? `🚗 ${modeloTxt}` : (o.numero ?? '—')}
                    </span>
                  )}
                  {o.placa && modeloTxt && (
                    <span style={{ fontSize: 13, color: C.espressoM, fontWeight: 600 }}>🚗 {modeloTxt}</span>
                  )}
                  <StatusBadge status={o.status} />
                </div>

                {/* cliente — coadjuvante, cinza */}
                <div style={{ fontSize: 12.5, color: C.espressoM }}>{o.cliente_nome ?? 'Sem cliente'}</div>

                {/* metadado discreto: nº OS · data · valor */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 10.5, color: C.espressoL, flexWrap: 'wrap' }}>
                  <span style={{ fontFamily: 'ui-monospace, Menlo, monospace' }}>{o.numero ?? '—'}</span>
                  <span>·</span>
                  <span>{fmtD(o.data_abertura)}</span>
                  {Number(o.total ?? 0) > 0 && <><span>·</span><span style={{ color: C.green, fontWeight: 600 }}>{fmtBRL(Number(o.total))}</span></>}
                </div>
              </button>

              {/* #2167 · situação da NF (verde = abre o PDF; azul = NF fora da OS; amarelo = pendente) */}
              {!verExcluidas && etiquetasNF(o.status, situacaoNF.get(o.id), corteNF).length > 0 && (
                <div style={{ padding: '0 12px 12px 16px', marginTop: -6 }}>
                  <OSNotaEtiquetas etiquetas={etiquetasNF(o.status, situacaoNF.get(o.id), corteNF)} companyId={o.company_id} />
                </div>
              )}

              {/* #financeiro-por-fora · situação do financeiro (verde = gerado; azul = por fora; amarelo = pendente) */}
              {!verExcluidas && etiquetasFin(o.status, situacaoNF.get(o.id), corteNF).length > 0 && (
                <div style={{ padding: '0 12px 12px 16px', marginTop: -6 }}>
                  <OSNotaEtiquetas etiquetas={etiquetasFin(o.status, situacaoNF.get(o.id), corteNF)} companyId={o.company_id} ajudaChave="os.lista.financeiro" testid="os-fin-etiquetas" />
                </div>
              )}

              {/* AÇÕES · canto direito, discretas (nada escondido em menu 3-pontos) */}
              <div style={{ position: 'absolute', top: 12, right: 12, display: 'flex', gap: 6 }}>
                {verExcluidas ? (
                  <button
                    onClick={() => void restaurarOS(o)}
                    disabled={restaurandoId === o.id}
                    style={{ height: 30, padding: '0 11px', borderRadius: 8, border: `1px solid ${C.green}`, background: C.white, color: C.green, fontSize: 11, fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    title="Restaurar OS"
                    data-testid="os-restaurar"
                  >
                    ♻️ <span>{restaurandoId === o.id ? 'Restaurando…' : 'Restaurar'}</span>
                  </button>
                ) : (
                  <>
                    <button
                      onClick={() => abrirFichaOS(o.id)}
                      style={{ height: 30, padding: '0 9px', borderRadius: 8, border: `1px solid ${C.border}`, background: C.white, color: C.espressoM, fontSize: 11, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      title="Editar OS"
                      data-testid="os-editar"
                    >
                      ✏️ <span>Editar</span>
                    </button>
                    <button
                      onClick={() => { setErroExcluir(null); setOsExcluir(o) }}
                      style={{ width: 32, height: 30, borderRadius: 8, border: `1px solid ${C.border}`, background: C.white, color: C.red, fontSize: 13, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                      title={faturadaDe(o) ? 'Cancelar OS (faturada)' : 'Excluir OS'}
                      data-testid="os-excluir"
                    >
                      {faturadaDe(o) ? '🚫' : '🗑️'}
                    </button>
                  </>
                )}
              </div>
            </div>
            )
          })}
        </div>
      )}

      {/* Modal: Nova OS · so abre com empresa unica valida */}
      {novoAberto && companyIdAtiva && (
        <ModalNovaOS
          companyIdAtiva={companyIdAtiva}
          companies={companies}
          onClose={() => setNovoAberto(false)}
          onCriada={(_osId, numero) => {
            // Criar OS = 1 modal, 1 botão, ACABOU (regra de fluxo CEO): fecha o
            // modal, volta pra lista + toast. NÃO abre a ficha completa em
            // sequência (isso dava a sensação de "precisa salvar de novo"). A
            // ficha (orçar/executar/entregar) só abre ao clicar na OS depois.
            setNovoAberto(false)
            setOkMsg(`OS ${numero} criada ✓`)
            window.setTimeout(() => setOkMsg(null), 3500)
            void carregar()
          }}
          onErro={(m) => setErro(m)}
        />
      )}

      {/* Modal: Ficha de OS (reusa OrdemServicoCard) */}
      {osAberta && (
        <div onClick={() => { if (modeloOficina !== 'centralizado') { setOsAberta(null); void carregar() } }} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 200, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 12, overflowY: 'auto' }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: C.white, borderRadius: 12, width: '100%', maxWidth: 720, padding: 16, marginTop: 12, marginBottom: 12, border: `1px solid ${C.border}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: C.espresso }}>Ficha de OS</div>
              <button onClick={fecharOS} data-testid="os-modal-fechar" style={{ background: 'transparent', border: `1px solid ${C.border}`, borderRadius: 8, padding: '6px 10px', cursor: 'pointer', color: C.espressoM, minHeight: 36 }}>Fechar ✕</button>
            </div>
            <OrdemServicoCard
              osId={osAberta}
              podeExcluir
              onSalvoFecha={() => { setOsAberta(null); void carregar() }}
              onExcluida={(acao, numero) => {
                setOsAberta(null)
                setOkMsg(`OS ${numero ?? ''} ${acao === 'cancelada' ? 'CANCELADA' : 'EXCLUÍDA'}`.trim())
                window.setTimeout(() => setOkMsg(null), 3500)
                void carregar()
              }}
            />
          </div>
        </div>
      )}

      {/* Modal: confirmar exclusão / cancelamento (paleta PS, não confirm()) */}
      {osExcluir && (
        <ConfirmarExclusaoOS
          numero={osExcluir.numero}
          faturada={faturadaDe(osExcluir)}
          busy={excluindo}
          erro={erroExcluir}
          onConfirm={(motivo) => void excluirOS(motivo)}
          onClose={() => { if (!excluindo) { setOsExcluir(null); setErroExcluir(null) } }}
        />
      )}
    </div>
  )
}

// ════════════════════════════════════════════════════════════
// Modal Nova OS · mobile-first
// ════════════════════════════════════════════════════════════

function ModalNovaOS({
  companyIdAtiva, companies, onClose, onCriada, onErro,
}: {
  companyIdAtiva: string
  companies: { id: string; nome_fantasia?: string | null; razao_social?: string | null }[]
  onClose: () => void
  onCriada: (osId: string, numero: string) => void
  onErro: (m: string) => void
}) {
  const [descricao, setDescricao] = useState('')
  const [veiculo, setVeiculo] = useState('')
  const [placa, setPlaca] = useState('')
  const [defeito, setDefeito] = useState('')
  const [tecnicoNome, setTecnicoNome] = useState('')
  const [prioridade, setPrioridade] = useState('normal')
  // #2867 · marcar a OS como orçamento (o veículo pode nem estar no pátio); nasce com status "Orçamento".
  const [orcamento, setOrcamento] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erroLocal, setErroLocal] = useState<string | null>(null)
  // aviso (não bloqueio): já existe OS aberta pra esta placa?
  const [avisoPlaca, setAvisoPlaca] = useState<{ id: string; numero: string; status?: string } | null>(null)
  // RD-41 · ramo dirige labels/campos (automotiva pede placa/veículo; retífica etc. não).
  const { config: ramo } = useOficinaRamo(companyIdAtiva)
  // SPEC3 (163) · OS simplificada: esconde "Defeito relatado" no Nova OS. Por empresa, RLS.
  const [osSimplificada, setOsSimplificada] = useState(false)
  useEffect(() => {
    let vivo = true
    void supabase.from('erp_oficina_parametros').select('os_campos_simplificados').eq('company_id', companyIdAtiva).maybeSingle()
      .then(({ data }) => { if (vivo) setOsSimplificada(!!(data as { os_campos_simplificados?: boolean | null } | null)?.os_campos_simplificados) })
    return () => { vivo = false }
  }, [companyIdAtiva])
  // cliente
  const [busca, setBusca] = useState('')
  const [resultados, setResultados] = useState<Cliente[]>([])
  const [cliente, setCliente] = useState<Cliente | null>(null)
  // #jordana · veículos do cliente (escolher da lista ou informar nova placa) + aviso de placa em outro cliente
  const [veicCliente, setVeicCliente] = useState<Array<{ id: string; placa: string; marca: string | null; modelo: string | null; ano: number | null; km: number | null }>>([])
  const [avisoDono, setAvisoDono] = useState<string | null>(null)
  // cadastro inline (#2260): mesmo fluxo da recepção — fn_cliente_criar_inline
  const [cadAberto, setCadAberto] = useState(false)
  const [cadNome, setCadNome] = useState('')
  const [cadDoc, setCadDoc] = useState('')
  const [cadTel, setCadTel] = useState('')
  const [cadSalvando, setCadSalvando] = useState(false)
  const [cadMsg, setCadMsg] = useState<string | null>(null)

  function abrirCadastroCliente() {
    const t = busca.trim()
    const soDig = t.replace(/\D/g, '')
    if (soDig.length === 11 || soDig.length === 14) { setCadDoc(soDig); setCadNome('') } else { setCadNome(t); setCadDoc('') }
    setCadTel(''); setCadMsg(null); setCadAberto(true)
  }

  async function buscarCnpjCadastro(doc: string) {
    if (doc.length !== 14) return
    try {
      const r = await fetch(`/api/cnpj-lookup?cnpj=${doc}`)
      if (!r.ok) { setCadMsg(r.status === 404 ? 'CNPJ não encontrado — preencha o nome à mão.' : 'Consulta externa indisponível — preencha o nome à mão.'); return }
      const d = await r.json() as { razao_social?: string; nome_fantasia?: string }
      if (d.razao_social && !cadNome.trim()) setCadNome(d.razao_social)
    } catch { setCadMsg('Consulta externa indisponível — preencha o nome à mão.') }
  }

  async function salvarCadastroCliente() {
    if (!companyIdAtiva) return
    if (!cadNome.trim()) { setCadMsg('Informe o nome do cliente.'); return }
    setCadSalvando(true); setCadMsg(null)
    const extra: Record<string, string> = {}
    if (cadTel.trim()) extra.telefone = cadTel.trim()
    const doc = cadDoc.replace(/\D/g, '')
    const { data, error } = await supabase.rpc('fn_cliente_criar_inline', {
      p_company_id: companyIdAtiva, p_nome: cadNome.trim(), p_cpf_cnpj: doc || null,
      p_extra: Object.keys(extra).length ? extra : null,
    })
    setCadSalvando(false)
    if (error) { setCadMsg('❌ Não foi possível salvar o cliente. Confira os dados e tente novamente.'); return }
    setCliente({ id: data as string, razao_social: cadNome.trim(), nome_fantasia: null, cpf_cnpj: doc || null, company_id: companyIdAtiva })
    setResultados([]); setCadAberto(false)
  }

  // Pre-fill tecnicoNome com o email do usuario
  useEffect(() => {
    void (async () => {
      const { data: { user } } = await supabase.auth.getUser()
      const nome = user?.user_metadata?.full_name || user?.email || ''
      setTecnicoNome(nome)
    })()
  }, [])

  // Search clientes (debounced)
  useEffect(() => {
    if (cliente) return
    if (busca.trim().length < 2) { setResultados([]); return }
    if (!companyIdAtiva) return
    const orFiltro = orFiltroClienteBusca(busca)
    if (!orFiltro) { setResultados([]); return }
    const t = window.setTimeout(async () => {
      const { data } = await supabase
        .from('erp_clientes')
        .select('id, razao_social, nome_fantasia, cpf_cnpj, company_id')
        .eq('company_id', companyIdAtiva)
        .eq('ativo', true)
        .or(orFiltro)
        .limit(8)
      setResultados((data ?? []) as Cliente[])
    }, 250)
    return () => window.clearTimeout(t)
  }, [busca, companyIdAtiva, cliente])

  // #jordana · carrega os veículos do cliente escolhido (para a lista no campo de placa)
  useEffect(() => {
    if (!companyIdAtiva || !cliente?.id) { setVeicCliente([]); return }
    let vivo = true
    void supabase.rpc('fn_oficina_veiculos_cliente_listar', { p_company_id: companyIdAtiva, p_cliente_id: cliente.id }).then(({ data }) => {
      if (!vivo) return
      const r = data as { ok?: boolean; veiculos?: Array<{ id: string; placa: string; marca: string | null; modelo: string | null; ano: number | null; km_atual: number | null; ativo: boolean }> } | null
      setVeicCliente(r?.ok ? (r.veiculos ?? []).filter((v) => v.ativo).map((v) => ({ id: v.id, placa: v.placa, marca: v.marca, modelo: v.modelo, ano: v.ano, km: v.km_atual })) : [])
    })
    return () => { vivo = false }
  }, [companyIdAtiva, cliente])

  // #jordana · avisa quando a placa digitada já é de OUTRO cliente (não move sozinha — o usuário decide)
  useEffect(() => {
    setAvisoDono(null)
    if (!companyIdAtiva || !cliente?.id || placa.trim().length < 7) return
    let vivo = true
    const t = window.setTimeout(async () => {
      const { data } = await supabase.rpc('fn_oficina_placa_status', { p_company_id: companyIdAtiva, p_placa: placa, p_cliente_id: cliente.id })
      const r = data as { status?: string; dono_nome?: string } | null
      if (vivo && r?.status === 'outro_cliente') setAvisoDono(r.dono_nome ?? 'outro cliente')
    }, 400)
    return () => { vivo = false; window.clearTimeout(t) }
  }, [placa, companyIdAtiva, cliente])

  async function salvar(forcar = false) {
    setErroLocal(null)
    // #jordana · descrição do serviço é OPCIONAL (o banco usa os nomes dos serviços dos itens quando vazia)
    if (!companyIdAtiva) { setErroLocal('Selecione uma empresa antes de criar a OS.'); return }
    // Aviso (não bloqueio): já existe OS não-finalizada pra esta placa? Genérico: sem placa, pula.
    const placaTrim = placa.trim()
    if (placaTrim && !forcar) {
      setSalvando(true)
      const { data: chk } = await supabase.rpc('fn_os_placa_aberta', { p_company_id: companyIdAtiva, p_placa: placaTrim })
      setSalvando(false)
      const c = chk as { existe?: boolean; id?: string; numero?: string; status?: string } | null
      if (c?.existe && c.id && c.numero) { setAvisoPlaca({ id: c.id, numero: c.numero, status: c.status }); return }
    }
    setSalvando(true)
    const { data: { user } } = await supabase.auth.getUser()
    const { data, error } = await supabase.rpc('fn_os_criar', {
      p_company_id: companyIdAtiva,
      p_descricao_servico: descricao.trim(),
      p_cliente_id: cliente?.id ?? null,
      p_cliente_nome: cliente ? (cliente.nome_fantasia || cliente.razao_social) : null,
      p_cliente_cnpj: cliente?.cpf_cnpj ?? null,
      p_equipamento: veiculo.trim() || null,
      p_defeito_relatado: defeito.trim() || null,
      p_tecnico_id: user?.id ?? null,
      p_tecnico_nome: tecnicoNome.trim() || null,
      p_prioridade: prioridade,
      p_placa: placa.trim() || null,
      p_modelo: veiculo.trim() || null,
      // p_orcamento só é enviado quando marcado: a criação comum segue casando com a assinatura ATUAL do
      // fn_os_criar antes do deploy da migration (o orçamento é novo e só funciona depois do deploy).
      ...(orcamento ? { p_orcamento: true } : {}),
    })
    setSalvando(false)
    if (error) { setErroLocal('Não foi possível salvar a OS. Tente novamente.'); return }
    const r = data as { ok?: boolean; erro?: string; os_id?: string; numero?: string } | null
    if (!r?.ok) {
      const msg = r?.erro ?? 'Falha ao criar OS'
      setErroLocal(msg)
      onErro(msg)
      return
    }
    // placa/modelo já foram gravados atomicamente pelo fn_os_criar (p_placa/p_modelo).
    onCriada(r.os_id as string, r.numero as string)
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 210, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 12, overflowY: 'auto' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.white, borderRadius: 12, width: '100%', maxWidth: 540, padding: 16, marginTop: 12, marginBottom: 12, border: `1px solid ${C.border}` }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: C.espresso }}>Nova OS</div>
          <button onClick={onClose} style={{ background: 'transparent', border: `1px solid ${C.border}`, borderRadius: 8, padding: '6px 10px', cursor: 'pointer', color: C.espressoM, minHeight: 36 }}>Fechar ✕</button>
        </div>

        {companies.length > 1 && companyIdAtiva && (
          <div style={{ background: C.cream, borderRadius: 8, padding: 8, marginBottom: 10, fontSize: 11, color: C.espressoM }}>
            Empresa: <strong style={{ color: C.espresso }}>{companies.find((c) => c.id === companyIdAtiva)?.nome_fantasia || companies.find((c) => c.id === companyIdAtiva)?.razao_social || '—'}</strong>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label style={lbl}>Descrição do serviço (opcional)<AjudaCampo chave="oficina.os.descricao_servico" rota="/dashboard/os" /></label>
            <textarea
              value={descricao}
              onChange={(e) => setDescricao(e.target.value)}
              placeholder="Opcional · ex.: Troca de pastilhas dianteiras"
              style={{ ...inp, minHeight: 70, resize: 'vertical' }}
              data-testid="os-nova-descricao"
            />
          </div>

          <div>
            <label style={lbl}>Cliente (opcional)<AjudaCampo chave="os.nova.cliente" rota="/dashboard/os" /></label>
            {cliente ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: 10, background: C.cream, borderRadius: 8 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: C.espresso }}>{cliente.nome_fantasia || cliente.razao_social}</div>
                  {cliente.cpf_cnpj && <div style={{ fontSize: 10, color: C.espressoL, fontFamily: 'monospace' }}>{cliente.cpf_cnpj}</div>}
                </div>
                <button onClick={() => { setCliente(null); setBusca('') }} style={{ background: 'transparent', border: `1px solid ${C.border}`, borderRadius: 6, padding: '6px 10px', cursor: 'pointer', color: C.espressoM, fontSize: 11, minHeight: 36 }}>Trocar</button>
              </div>
            ) : (
              <>
                <input
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder="Buscar cliente por nome ou CNPJ (ou deixar sem cliente)"
                  style={inp}
                />
                {!cadAberto && resultados.length === 0 && busca.trim().length >= 2 && (
                  <button type="button" onClick={abrirCadastroCliente} data-testid="os-nova-cadastrar-cliente"
                    style={{ marginTop: 6, width: '100%', textAlign: 'left', background: C.cream, border: `1px dashed ${C.border}`, borderRadius: 8, padding: 10, cursor: 'pointer', minHeight: 44, fontSize: 13, color: C.espresso }}>
                    + Cadastrar novo cliente “{busca.trim()}”
                  </button>
                )}
                {cadAberto && (
                  <div style={{ marginTop: 6, padding: 10, background: C.cream, borderRadius: 8, display: 'grid', gap: 8 }} data-testid="os-nova-cliente-inline">
                    <div>
                      <label style={lbl}>Nome / razão social<AjudaCampo chave="os.nova.cliente_novo_nome" rota="/dashboard/os" /></label>
                      <input value={cadNome} onChange={(e) => setCadNome(e.target.value)} style={inp} />
                    </div>
                    <div>
                      <label style={lbl}>CPF / CNPJ<AjudaCampo chave="os.nova.cliente_novo_doc" rota="/dashboard/os" /></label>
                      <input value={cadDoc} onChange={(e) => setCadDoc(e.target.value)} onBlur={() => void buscarCnpjCadastro(cadDoc.replace(/\D/g, ''))} inputMode="numeric" style={inp} />
                    </div>
                    <div>
                      <label style={lbl}>Telefone<AjudaCampo chave="os.nova.cliente_novo_tel" rota="/dashboard/os" /></label>
                      <input value={cadTel} onChange={(e) => setCadTel(e.target.value)} inputMode="tel" style={inp} />
                    </div>
                    {cadMsg && <div style={{ fontSize: 12, color: C.espressoM }}>{cadMsg}</div>}
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button type="button" onClick={() => void salvarCadastroCliente()} disabled={cadSalvando} data-testid="os-nova-cliente-salvar"
                        style={{ flex: 1, minHeight: 44, borderRadius: 8, border: 'none', background: C.espresso, color: C.white, cursor: 'pointer', fontWeight: 600 }}>
                        {cadSalvando ? 'Salvando…' : 'Cadastrar e vincular'}
                      </button>
                      <button type="button" onClick={() => setCadAberto(false)} style={{ minHeight: 44, borderRadius: 8, border: `1px solid ${C.border}`, background: 'transparent', cursor: 'pointer', padding: '0 14px' }}>Cancelar</button>
                    </div>
                  </div>
                )}
                {resultados.length > 0 && (
                  <div style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 8, marginTop: 4, maxHeight: 200, overflowY: 'auto' }}>
                    {resultados.map((c) => (
                      <button
                        key={c.id}
                        onClick={() => { setCliente(c); setResultados([]) }}
                        style={{ width: '100%', textAlign: 'left', background: 'transparent', border: 'none', borderBottom: `1px solid ${C.border}`, padding: 10, cursor: 'pointer', minHeight: 44 }}
                      >
                        <div style={{ fontSize: 13, fontWeight: 500, color: C.espresso }}>{c.nome_fantasia || c.razao_social}</div>
                        {c.cpf_cnpj && <div style={{ fontSize: 10, color: C.espressoL, fontFamily: 'monospace' }}>{c.cpf_cnpj}</div>}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          {ramo.automotivo ? (
            <div style={{ display: 'grid', gridTemplateColumns: '130px 1fr', gap: 8 }}>
              {/* #jordana · veículos do cliente: escolher da lista ou informar nova placa */}
              {cliente && veicCliente.length > 0 && (
                <label style={{ gridColumn: '1 / -1', display: 'block' }}>
                  <span style={lbl}>Veículo do cliente<AjudaCampo chave="oficina.os.veiculo" rota="/dashboard/os" /></span>
                  <select
                    data-testid="os-nova-veiculo-lista"
                    onChange={(e) => {
                      const v = veicCliente.find((x) => x.id === e.target.value)
                      if (!v) { return }
                      setPlaca(v.placa)
                      setVeiculo([v.marca, v.modelo, v.ano].filter(Boolean).join(' '))
                    }}
                    defaultValue=""
                    style={{ ...inp, cursor: 'pointer' }}
                  >
                    <option value="">Informar nova placa</option>
                    {veicCliente.map((v) => (
                      <option key={v.id} value={v.id}>{v.placa} · {[v.marca, v.modelo, v.ano].filter(Boolean).join(' ') || 'veículo'}{v.km != null ? ` · ${v.km} km` : ''}</option>
                    ))}
                  </select>
                </label>
              )}
              <div>
                <label style={lbl}>Placa</label>
                <input
                  value={placa}
                  onChange={(e) => setPlaca(e.target.value.toUpperCase())}
                  placeholder="ABC-1234"
                  maxLength={8}
                  style={{ ...inp, fontFamily: 'ui-monospace, Menlo, monospace', fontWeight: 700, letterSpacing: 1 }}
                  data-testid="os-nova-placa"
                />
                {avisoDono && (
                  <div data-testid="os-nova-placa-aviso" style={{ gridColumn: '1 / -1', fontSize: 11, color: '#92400E', marginTop: 4 }}>
                    ⚠ Esta placa já é do cliente <strong>{avisoDono}</strong>. Não será movida sozinha — confira o cliente antes de salvar.
                  </div>
                )}
              </div>
              <div>
                <label style={lbl}>Modelo / veículo (opcional)</label>
                <input
                  value={veiculo}
                  onChange={(e) => setVeiculo(e.target.value)}
                  placeholder="Ex.: VW Gol 2015"
                  style={inp}
                  data-testid="os-nova-veiculo"
                />
              </div>
            </div>
          ) : (
            // não-automotiva (retífica/usinagem/elétrica): o objeto é a PEÇA/trabalho — sem placa.
            <div>
              <label style={lbl}>{ramo.objetoLabel} (opcional)</label>
              <input
                value={veiculo}
                onChange={(e) => setVeiculo(e.target.value)}
                placeholder={ramo.identPlaceholder}
                style={inp}
                data-testid="os-nova-veiculo"
              />
            </div>
          )}

          {/* SPEC3 · OS simplificada (163): esconde "Defeito relatado" também no Nova OS. */}
          {!osSimplificada && (
          <div>
            <label style={lbl}>Defeito relatado (opcional)</label>
            <textarea
              value={defeito}
              onChange={(e) => setDefeito(e.target.value)}
              placeholder="O que o cliente relatou"
              style={{ ...inp, minHeight: 60, resize: 'vertical' }}
            />
          </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <label style={lbl}>Mecânico</label>
              <input
                value={tecnicoNome}
                onChange={(e) => setTecnicoNome(e.target.value)}
                placeholder="Seu nome"
                style={inp}
              />
            </div>
            <div>
              <label style={lbl}>Prioridade</label>
              <select value={prioridade} onChange={(e) => setPrioridade(e.target.value)} style={{ ...inp, cursor: 'pointer' }}>
                <option value="baixa">Baixa</option>
                <option value="normal">Normal</option>
                <option value="alta">Alta</option>
                <option value="urgente">Urgente</option>
              </select>
            </div>
          </div>

          {/* #2867 · OS como orçamento: nasce com status "Orçamento"; quando o cliente aprovar, muda o status e segue (inclusive agendar). */}
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', padding: '6px 10px', border: `1px solid ${C.border}`, borderRadius: 10, background: orcamento ? C.amberBg : 'transparent' }}>
            <input type="checkbox" checked={orcamento} onChange={(e) => setOrcamento(e.target.checked)} data-testid="os-nova-orcamento" style={{ width: 18, height: 18, cursor: 'pointer' }} />
            <span style={{ fontSize: 13, color: C.espresso, fontWeight: 600, display: 'inline-flex', alignItems: 'center' }}>É orçamento?<AjudaCampo chave="os.nova.orcamento" rota="/dashboard/os" /></span>
          </label>

          {erroLocal && <div style={{ background: C.redBg, color: C.red, padding: '10px 12px', borderRadius: 8, fontSize: 12, fontWeight: 600 }}>❌ {erroLocal}</div>}

          <button
            onClick={() => void salvar()}
            disabled={salvando}
            style={{
              minHeight: 48, padding: '12px 18px', borderRadius: 10,
              background: salvando || !descricao.trim() ? C.cream : C.gold,
              color: salvando || !descricao.trim() ? C.espressoL : C.white,
              border: 'none', fontSize: 14, fontWeight: 700,
              cursor: salvando || !descricao.trim() ? 'not-allowed' : 'pointer',
            }}
            data-testid="os-nova-salvar"
          >
            {salvando ? 'Criando…' : orcamento ? 'Criar orçamento' : 'Criar OS'}
          </button>
        </div>
      </div>

      {/* Aviso (não bloqueio): placa já tem OS aberta → abrir a existente ou criar nova mesmo assim */}
      {avisoPlaca && (
        <div onClick={(e) => e.stopPropagation()} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 220, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div style={{ background: C.white, borderRadius: 12, width: '100%', maxWidth: 420, padding: 18, border: `1px solid ${C.border}` }}>
            <div style={{ fontSize: 15, fontWeight: 800, color: C.espresso, marginBottom: 6 }}>Placa {placa.trim().toUpperCase()} já tem OS aberta</div>
            <div style={{ fontSize: 13, color: C.espressoM, marginBottom: 14 }}>
              Já existe a <b>{avisoPlaca.numero}</b>{avisoPlaca.status ? ` (${avisoPlaca.status})` : ''} pra esta placa. Quer abrir a existente ou criar uma nova mesmo assim (ex.: 2 serviços distintos)?
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button onClick={() => { const a = avisoPlaca; setAvisoPlaca(null); onCriada(a.id, a.numero) }}
                style={{ minHeight: 46, borderRadius: 10, background: C.gold, color: C.white, border: 'none', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}>
                Abrir {avisoPlaca.numero}
              </button>
              <button onClick={() => { setAvisoPlaca(null); void salvar(true) }}
                style={{ minHeight: 46, borderRadius: 10, background: C.white, color: C.espresso, border: `1px solid ${C.border}`, fontSize: 14, fontWeight: 700, cursor: 'pointer' }}>
                Criar nova mesmo assim
              </button>
              <button onClick={() => setAvisoPlaca(null)}
                style={{ minHeight: 40, borderRadius: 10, background: 'transparent', color: C.espressoM, border: 'none', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
