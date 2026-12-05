'use client'

// 🚗 PÁTIO — Kanban tátil da oficina (a "tela do tablet do box").
// Simplicidade radical (Estrela-Norte): arrastar/tocar o card = muda o status
// da OS. 2 toques, sem formulário. Lê/escreve o MESMO erp_os do /dashboard/os —
// NÃO duplica a OS. Colunas = os status reais do erp_os (sem inventar status).
// Financeiro NÃO aparece (é fluxo técnico); só mostra o valor da OS como leitura.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { PatioAlertaPecas } from '@/components/oficina/PatioAlertaPecas'
import { useAcesso } from '@/hooks/useAcesso'
import VisaoExecucaoModal from '@/components/oficina/VisaoExecucaoModal'
import AssinaturaModal from '@/components/oficina/AssinaturaModal'
import { useOficinaRamo } from '@/lib/oficina/ramo'
import { useOficinaModelo } from '@/lib/oficina/modelo'   // SPEC4 · no modelo tablet o card abre a OS de execução
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const C = {
  espresso: '#3D2314', espressoM: '#6B5D4F', espressoD: '#9C8E80',
  bg: '#FAF7F2', white: '#FFFFFF', border: '#E7DECF', gold: '#C8941A',
  verde: '#16A34A', amarelo: '#C8941A', vermelho: '#DC2626',
}

// Colunas do Kanban = status reais do erp_os, na ordem do fluxo da oficina.
// (labels amigáveis; "Em diagnóstico" não é status do erp_os hoje — fica em aberta.)
const COLUNAS: { status: string; label: string; icone: string }[] = [
  { status: 'aberta', label: 'Recebido', icone: '🅿️' },
  { status: 'aguardando_aprovacao', label: 'Aguardando aprovação', icone: '⏳' },
  { status: 'aprovada', label: 'Aprovado', icone: '👍' },   // #134 · cliente aprovou; entra em serviço quando a oficina começar
  { status: 'em_execucao', label: 'Em serviço', icone: '🔧' },
  { status: 'aguardando_peca', label: 'Aguardando peça', icone: '📦' },
  { status: 'pronta', label: 'Pronto', icone: '✅' },
  { status: 'entregue', label: 'Entregue', icone: '🚗' },
]

type OS = {
  id: string
  company_id: string
  numero: string | null
  cliente_nome: string | null
  equipamento: string | null
  placa: string | null
  modelo: string | null
  marca: string | null
  ano: number | null
  km: number | null
  tecnico_nome: string | null
  status: string
  prioridade: string | null
  total: number | null
  data_abertura: string | null
  updated_at: string | null
  entregue_em?: string | null
}

const SELECT_OS = 'id, company_id, numero, cliente_nome, equipamento, placa, modelo, marca, ano, km, tecnico_nome, status, prioridade, total, data_abertura, updated_at, entregue_em'

// RD-41 · cor CATEGÓRICA por etapa (accent do card). Ramps que NÃO são o semáforo
// (verde/amarelo/vermelho) — a lei reserva os 3 ao tempo/SLA. Um tom por coluna.
const COL_COR: Record<string, string> = {
  aberta: '#3D6FA8',              // azul
  aguardando_aprovacao: '#7C3AED', // roxo
  aprovada: '#BE185D',             // magenta
  em_execucao: '#0F766E',        // teal
  aguardando_peca: '#0891B2',    // ciano
  pronta: '#4F46E5',             // indigo
  entregue: '#6B7280',           // cinza
}

// Placa formatada (ABC-1234 / ABC1D23). Usa a coluna estruturada; senão tenta
// extrair do texto livre 'equipamento'. Retorna null se não achar.
function placaDe(o: OS): string | null {
  const raw = o.placa || (o.equipamento ? (o.equipamento.toUpperCase().match(/[A-Z]{3}[- ]?[0-9][0-9A-Z][0-9]{2}/)?.[0] ?? null) : null)
  if (!raw) return null
  const p = raw.replace(/[- ]/g, '').toUpperCase()
  return p.length === 7 ? `${p.slice(0, 3)}-${p.slice(3)}` : p
}
// Modelo/descrição do objeto pro card (estruturado > texto livre). fallback por ramo.
function veiculoDe(o: OS, fallback = 'Veículo'): string {
  const partes = [o.marca, o.modelo].filter(Boolean).join(' ')
  return partes || o.equipamento || fallback
}
// Nome do mecânico pro card — quando o campo guarda o e-mail do usuário (dado legado),
// mostra o nome derivado em vez de "fulano@gmail.com".
function tituloCase(s: string): string {
  return s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
}
function mecanicoLabel(nome: string | null): string {
  const t = (nome ?? '').trim()
  if (!t) return 'sem mecânico'
  if (t.includes('@')) {
    const local = t.split('@')[0].replace(/[._]+/g, ' ').trim()
    return local ? tituloCase(local) : 'sem mecânico'
  }
  return tituloCase(t)  // GEAN/gean → "Gean"
}
// chave de identidade p/ dedup/comparação (case/acentos-insensível o bastante p/ o filtro)
const normKey = (s: string | null) => (s ?? '').trim().toLowerCase()

// Semáforo pelo TEMPO na coluna atual (proxy: updated_at). Verde < 1 dia,
// amarelo 1–3 dias, vermelho > 3 dias. Prioridade 'alta'/'urgente' força vermelho.
function semaforo(o: OS): { cor: string; horas: number } {
  const ref = o.updated_at ?? o.data_abertura
  const horas = ref ? Math.max(0, (Date.now() - new Date(ref).getTime()) / 3_600_000) : 0
  if ((o.prioridade ?? '').match(/alta|urgente/i)) return { cor: C.vermelho, horas }
  if (horas > 72) return { cor: C.vermelho, horas }
  if (horas > 24) return { cor: C.amarelo, horas }
  return { cor: C.verde, horas }
}
// tempo curto p/ o card compacto: "agora" · "5h" · "3d"
function tempoCurto(horas: number): string {
  if (horas < 1) return 'agora'
  if (horas < 24) return `${Math.floor(horas)}h`
  return `${Math.floor(horas / 24)}d`
}
function inicialMec(nome: string | null): string {
  const t = mecanicoLabel(nome)
  return t === 'sem mecânico' ? '—' : t.charAt(0).toUpperCase()
}
// "entregue hoje" no fuso de São Paulo
const ehHojeSP = (iso: string | null | undefined): boolean => {
  if (!iso) return false
  const tz = 'America/Sao_Paulo'
  return new Date(iso).toLocaleDateString('pt-BR', { timeZone: tz }) === new Date().toLocaleDateString('pt-BR', { timeZone: tz })
}

export default function PatioKanbanPage() {
  const router = useRouter()
  const { companyIds } = useCompanyIds()
  const companyId = companyIds.length === 1 ? companyIds[0] : null
  // A1 · "Programados para hoje" — agendamentos do dia que ainda não viraram OS (só exibição).
  const [programados, setProgramados] = useState<{ id: string; data: string | null; hora_inicio: string | null; cliente_id: string | null; cliente_nome: string | null; responsavel_nome: string | null; dados: { placa?: string; veiculo?: string; modelo?: string } | null }[]>([])
  // #104 · pátio mostra só a SEMANA; atrasados (a chegar de datas passadas) ficam num botão "consultar".
  const [atrasados, setAtrasados] = useState<typeof programados>([])
  const [verAtrasados, setVerAtrasados] = useState(false)
  const { config: ramo } = useOficinaRamo(companyId)   // RD-41 · card/labels coerentes por ramo
  // RD-41 · Auxiliar (OPERATOR) → abre a Visão de Execução (sem R$/gerencial).
  const { isOperator } = useAcesso(companyId)
  // SPEC4 · no modelo tablet, tocar no card abre a OS de execução (não o seletor de status).
  const { modelo: modeloOficina } = useOficinaModelo(companyId)
  const abrePelaExecucao = isOperator || modeloOficina === 'tablet'

  const [oss, setOss] = useState<OS[]>([])
  const [execOs, setExecOs] = useState<OS | null>(null)   // OPERATOR: visão de execução em contexto
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [salvandoId, setSalvandoId] = useState<string | null>(null)
  const [filtroMec, setFiltroMec] = useState<string>('todos')
  const [cardAberto, setCardAberto] = useState<OS | null>(null)   // tablet: tap → picker de status
  const [dragId, setDragId] = useState<string | null>(null)       // desktop: drag
  const [mecLimpos, setMecLimpos] = useState<string[]>([])        // lista LIMPA de mecânicos (RPC)
  type MecOS = { id: string; mecanico_nome: string; papel: string; ativo: boolean }
  const [mecsOS, setMecsOS] = useState<MecOS[]>([])               // mecânicos da OS aberta
  const [novoMec, setNovoMec] = useState('')                      // input p/ novo nome
  const [salvandoMec, setSalvandoMec] = useState(false)
  // designação por id: mecânicos CADASTRADOS (com user id) + o id do que foi escolhido no seletor
  type MecCad = { id: string; nome: string; papel: string }
  const [mecCadastrados, setMecCadastrados] = useState<MecCad[]>([])
  const [mecSelId, setMecSelId] = useState<string | null>(null)   // null = nome livre (sem id, RD-51)
  // RD-41 · assinaturas tipadas (checklist_ciente / entrega) da OS aberta
  const [assinaturasCard, setAssinaturasCard] = useState<string[]>([])
  const [assinarEntregaOs, setAssinarEntregaOs] = useState<OS | null>(null)
  const [entregueTotal, setEntregueTotal] = useState(0)   // total de entregues (p/ "ver histórico (N)")
  // FIX 2 · remover veículo do pátio (soft-delete c/ salvaguarda RD-55)
  const [removerOs, setRemoverOs] = useState<OS | null>(null)
  const [removerBloqueio, setRemoverBloqueio] = useState<string | null>(null) // mensagem quando tem vínculo
  const [removerMotivo, setRemoverMotivo] = useState('')
  const [removendo, setRemovendo] = useState(false)
  const [toastMsg, setToastMsg] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!companyId) { setLoading(false); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase
      .from('erp_os')
      .select(SELECT_OS)
      .eq('company_id', companyId)
      .eq('excluida', false)                             // OS excluída (soft-delete) não fica na tela (mesmo guard da fn_oficina_os_fila)
      .not('status', 'in', '("entregue","cancelada")')  // pátio = carros ativos; entregues recentes entram via coluna própria abaixo
      .order('updated_at', { ascending: true })
      .limit(400)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar o pátio. Tente de novo.')); setLoading(false); return }
    // Entregues recentes (a coluna filtra só as de HOJE; o resto vira "ver histórico").
    const { data: entregues } = await supabase
      .from('erp_os')
      .select(SELECT_OS)
      .eq('company_id', companyId).eq('excluida', false).eq('status', 'entregue')
      .order('entregue_em', { ascending: false, nullsFirst: false }).limit(60)
    setOss([...(data ?? []), ...(entregues ?? [])] as OS[])
    // total de entregues (pro contador do histórico)
    const { count } = await supabase.from('erp_os').select('id', { count: 'exact', head: true })
      .eq('company_id', companyId).eq('excluida', false).eq('status', 'entregue')
    setEntregueTotal(count ?? 0)
    setLoading(false)
  }, [companyId])

  useEffect(() => { void carregar() }, [carregar])
  useEffect(() => { if (!toastMsg) return; const t = setTimeout(() => setToastMsg(null), 3500); return () => clearTimeout(t) }, [toastMsg])
  useEffect(() => {
    if (!companyIds.length) { setProgramados([]); setAtrasados([]); return }
    void supabase.rpc('fn_agenda_patio_hoje', { p_company_ids: companyIds, p_modo: 'semana' }).then(({ data }) => setProgramados((data as typeof programados) ?? []))
    void supabase.rpc('fn_agenda_patio_hoje', { p_company_ids: companyIds, p_modo: 'atrasados' }).then(({ data }) => setAtrasados((data as typeof programados) ?? []))
  }, [companyIds])

  // FIX 2 · remover do pátio. force=false: soft-delete se sem vínculo, ou volta bloqueada c/ mensagem.
  // force=true: cancela a OS (soft, mantém histórico) — exige motivo. Nunca apaga fisicamente (RD-55).
  async function removerDoPatio(force: boolean) {
    if (!removerOs) return
    setRemovendo(true)
    const { data, error } = await supabase.rpc('fn_os_remover_do_patio', {
      p_os_id: removerOs.id, p_motivo: removerMotivo.trim() || null, p_forcar_cancelar: force,
    })
    setRemovendo(false)
    const r = data as { ok?: boolean; acao?: string; bloqueada?: boolean; mensagem?: string; precisa_motivo?: boolean; erro?: string } | null
    if (error) { setToastMsg('❌ ' + erroAmigavel(error, 'Não foi possível remover a OS. Tente de novo.')); return }
    if (r?.bloqueada) { setRemoverBloqueio(r.mensagem ?? 'Esta OS tem vínculo lançado.'); return }
    if (r?.precisa_motivo) { setToastMsg('Informe o motivo do cancelamento.'); return }
    if (!r || r.ok === false) { setToastMsg('❌ ' + (r?.erro ?? 'Falha ao remover')); return }
    setToastMsg(r.acao === 'cancelada' ? `OS ${removerOs.numero ?? ''} cancelada (histórico mantido).` : 'Veículo removido do pátio.')
    setRemoverOs(null); setRemoverBloqueio(null); setRemoverMotivo(''); setCardAberto(null)
    void carregar()
  }

  // lista LIMPA do seletor (dedup identidade + Title Case + sem e-mail/TESTE/staff PS — via RPC)
  const carregarMecanicos = useCallback(async () => {
    if (!companyId) return
    const { data } = await supabase.rpc('fn_oficina_mecanicos', { p_company_id: companyId })
    setMecLimpos((Array.isArray(data) ? data.map((r: { nome: string }) => r.nome) : []))
  }, [companyId])
  useEffect(() => { void carregarMecanicos() }, [carregarMecanicos])

  // mecânicos CADASTRADOS (com id) p/ o seletor de 1 toque — designa por id (a fila do 3.3 lê daí)
  const carregarMecCadastrados = useCallback(async () => {
    if (!companyId) return
    const { data } = await supabase.rpc('fn_oficina_mecanicos_cadastrados', { p_company_id: companyId })
    setMecCadastrados((data as MecCad[]) ?? [])
  }, [companyId])
  useEffect(() => { void carregarMecCadastrados() }, [carregarMecCadastrados])

  // mecânicos da OS aberta (responsável + auxiliares)
  const carregarMecsOS = useCallback(async (osId: string) => {
    const { data } = await supabase.rpc('fn_os_mecanicos_listar', { p_os_id: osId })
    setMecsOS((Array.isArray(data) ? data : []) as MecOS[])
  }, [])
  // RD-41 · quais assinaturas (checklist_ciente/entrega) a OS já tem (helper simples)
  const recarregarAssinaturas = async (osId: string) => {
    if (!companyId) return
    const { data } = await supabase.rpc('fn_os_assinaturas_listar', { p_company_id: companyId, p_os_id: osId })
    setAssinaturasCard(Array.isArray(data) ? data.map((r: { tipo: string }) => r.tipo) : [])
  }
  useEffect(() => {
    if (!cardAberto) { setMecsOS([]); setAssinaturasCard([]); return }
    void carregarMecsOS(cardAberto.id)
    void recarregarAssinaturas(cardAberto.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardAberto, carregarMecsOS, companyId])

  const filtradas = useMemo(
    () => (filtroMec === 'todos' ? oss : oss.filter((o) => normKey(o.tecnico_nome) === normKey(filtroMec))),
    [oss, filtroMec],
  )

  // designar responsável / adicionar auxiliar / remover — via RPC, com trilha no banco
  async function designar(rpc: 'fn_os_designar_responsavel' | 'fn_os_add_auxiliar', nome: string) {
    if (!cardAberto || !nome.trim()) return
    setSalvandoMec(true)
    // passa p_mecanico_id quando veio do seletor (cadastrado); nome livre vai sem id (RD-51)
    const { data, error } = await supabase.rpc(rpc, { p_os_id: cardAberto.id, p_nome: nome.trim(), p_mecanico_id: mecSelId })
    setSalvandoMec(false)
    const res = data as { ok?: boolean; erro?: string } | null
    if (error || !res?.ok) { setErro(error ? erroAmigavel(error, 'Não foi possível designar o mecânico. Tente de novo.') : codigoAmigavel(res?.erro, 'Não foi possível designar o mecânico. Tente de novo.')); return }
    setNovoMec(''); setMecSelId(null)
    await Promise.all([carregarMecsOS(cardAberto.id), carregarMecanicos(), carregar()])
  }
  async function removerMec(id: string) {
    if (!cardAberto) return
    setSalvandoMec(true)
    const { data, error } = await supabase.rpc('fn_os_remover_mecanico', { p_os_mecanico_id: id })
    setSalvandoMec(false)
    const res = data as { ok?: boolean; erro?: string } | null
    if (error || !res?.ok) { setErro(error ? erroAmigavel(error, 'Não foi possível remover o mecânico. Tente de novo.') : codigoAmigavel(res?.erro, 'Não foi possível remover o mecânico. Tente de novo.')); return }
    await Promise.all([carregarMecsOS(cardAberto.id), carregar()])
  }

  // A ação central: muda o status da OS (drag OU tap-picker). RLS escopa por
  // empresa; ainda travo por company_id (defense-in-depth). Otimista + refetch.
  async function mover(os: OS, novoStatus: string) {
    if (novoStatus === os.status) { setCardAberto(null); return }
    setSalvandoId(os.id)
    setOss((prev) => prev.map((o) => (o.id === os.id ? { ...o, status: novoStatus, updated_at: new Date().toISOString() } : o)))
    const { error } = await supabase.from('erp_os')
      .update({ status: novoStatus, updated_at: new Date().toISOString() })
      .eq('id', os.id).eq('company_id', os.company_id)
    setSalvandoId(null); setCardAberto(null)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível mover a OS. Tente de novo.')); void carregar(); return }
  }

  // OFIC-A (#10) · "Apontar chegada": leva pro recebimento (check-in) pré-preenchido com o agendamento.
  // A recepção cria a OS (fn_oficina_recepcao_criar) e, no fim, vincula o agendamento (os_id + status),
  // que então some daqui (fn_agenda_patio_hoje filtra os_id IS NULL). Sem recriar OS (evita duplicar).
  function apontarChegada(p: { id: string; cliente_id: string | null; cliente_nome: string | null; dados: { placa?: string; modelo?: string } | null }) {
    const qs = new URLSearchParams({ ag: p.id })
    if (p.dados?.placa) qs.set('placa', p.dados.placa)
    if (p.cliente_id) qs.set('cliente_id', p.cliente_id)
    if (p.cliente_nome) qs.set('cliente_nome', p.cliente_nome)
    router.push(`/dashboard/oficina/recepcao?${qs.toString()}`)
  }

  if (!companyId) {
    return (
      <div style={{ padding: 24, background: C.bg, minHeight: '100vh', color: C.espressoM }}>
        <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, color: C.gold }}>Oficina</div>
        <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 26, color: C.espresso, margin: '4px 0 8px' }}>🚗 Pátio</h1>
        <div>Selecione uma empresa para ver o pátio.</div>
      </div>
    )
  }

  return (
    <div style={{ background: C.bg, minHeight: '100vh', padding: '16px 12px 40px' }}>
      {/* Cabeçalho */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <div>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, color: C.gold, fontWeight: 700 }}>Oficina</div>
          <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 24, fontWeight: 400, color: C.espresso, margin: '2px 0 0' }}>🚗 Pátio</h1>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <PatioAlertaPecas companyId={companyId} />
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <AjudaCampo chave="oficina.patio.filtro_mecanico" />
            <select value={filtroMec} onChange={(e) => setFiltroMec(e.target.value)}
              style={{ padding: '10px 12px', fontSize: 14, borderRadius: 8, border: `1px solid ${C.border}`, background: C.white, color: C.espresso }}>
              <option value="todos">👥 Todos os mecânicos</option>
              {mecLimpos.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <button onClick={() => void carregar()} title="Atualizar"
            style={{ padding: '10px 14px', fontSize: 14, fontWeight: 600, borderRadius: 8, border: `1px solid ${C.border}`, background: C.white, color: C.espresso, cursor: 'pointer' }}>↻</button>
        </div>
      </div>

      {erro && <div style={{ background: '#FEE2E2', color: C.vermelho, padding: '8px 12px', borderRadius: 8, marginBottom: 10, fontSize: 13 }}>{erro}</div>}

      {/* Bloco C · Agendados a chegar (hoje + atrasados que ainda não viraram OS). Separado do pátio:
          aqui é AGENDA (quem ainda não chegou); o pátio abaixo é quem tem recepção e não saiu. */}
      {(programados.length > 0 || atrasados.length > 0) && (
        <div style={{ background: C.white, border: `1px solid ${C.border}`, borderLeft: `4px solid ${verAtrasados ? '#791F1F' : C.gold}`, borderRadius: 10, padding: '10px 12px', marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
            <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6, color: verAtrasados ? '#791F1F' : C.gold, fontWeight: 700 }}>
              {verAtrasados ? `🕒 Atrasados · ${atrasados.length}` : `🗓️ Agendados a chegar (semana) · ${programados.length}`}
            </div>
            {atrasados.length > 0 && (
              <button onClick={() => setVerAtrasados((v) => !v)}
                style={{ fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 8, cursor: 'pointer', border: `1px solid ${verAtrasados ? C.border : '#791F1F'}`, background: verAtrasados ? '#FFF' : '#FCEBEB', color: verAtrasados ? C.espresso : '#791F1F' }}>
                {verAtrasados ? '← Voltar à semana' : `🕒 Consultar atrasados (${atrasados.length})`}
              </button>
            )}
          </div>
          {verAtrasados && atrasados.length > 0 && (
            <div style={{ fontSize: 11, color: C.espressoM, marginBottom: 6 }}>Agendamentos de datas passadas que não viraram OS nem foram concluídos/cancelados. Aponte a chegada, ou exclua/cancele na Agenda.</div>
          )}
          <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 2 }}>
            {(verAtrasados ? atrasados : programados).map((p) => {
              const veic = [p.dados?.placa, p.dados?.veiculo].filter(Boolean).join(' · ')
              return (
                <div key={p.id} style={{ minWidth: 190, background: C.bg, border: `1px solid ${C.border}`, borderRadius: 8, padding: '7px 10px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'baseline' }}>
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: C.espresso }}>
                      {p.hora_inicio ? p.hora_inicio.slice(0, 5) : '—'}
                      {p.data && p.data < new Date().toISOString().slice(0, 10) && (
                        <span style={{ fontSize: 10, fontWeight: 600, color: C.espressoM, marginLeft: 5 }}>{p.data.slice(8, 10)}/{p.data.slice(5, 7)}</span>
                      )}
                    </span>
                    {p.data && p.data < new Date().toISOString().slice(0, 10) ? (
                      <span style={{ fontSize: 9.5, fontWeight: 700, color: '#791F1F', background: '#FCEBEB', padding: '1px 7px', borderRadius: 999 }}>Atrasado</span>
                    ) : (
                      <span style={{ fontSize: 9.5, fontWeight: 700, color: C.gold, background: '#FBF4E4', padding: '1px 7px', borderRadius: 999 }}>Aguardando chegada</span>
                    )}
                  </div>
                  <div style={{ fontSize: 12.5, color: C.espresso, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.cliente_nome || 'Sem cliente'}</div>
                  {veic && <div style={{ fontSize: 11, color: C.espressoM }}>{veic}</div>}
                  {p.responsavel_nome && <div style={{ fontSize: 10.5, color: C.espressoD }}>👤 {p.responsavel_nome}</div>}
                  <button onClick={() => apontarChegada(p)}
                    style={{ marginTop: 7, width: '100%', minHeight: 38, padding: '8px 10px', fontSize: 12, fontWeight: 700, color: '#fff', background: C.gold, border: 'none', borderRadius: 8, cursor: 'pointer' }}>
                    🚗 Apontar chegada
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {loading ? (
        <div style={{ padding: 40, textAlign: 'center', color: C.espressoM }}>Carregando o pátio…</div>
      ) : (
        // Board compacto: cabe numa tela; cada coluna rola por dentro. Cor categórica por etapa.
        <div style={{ display: 'flex', gap: 8, overflowX: 'auto', height: 'calc(100vh - 150px)', paddingBottom: 4, WebkitOverflowScrolling: 'touch' }}>
          {COLUNAS.map((col) => {
            const cor = COL_COR[col.status] ?? C.espressoD
            const entregueCol = col.status === 'entregue'
            let cards = filtradas.filter((o) => o.status === col.status)
            if (entregueCol) cards = cards.filter((o) => ehHojeSP(o.entregue_em ?? o.updated_at))
            const histN = entregueCol ? Math.max(0, entregueTotal - cards.length) : 0
            return (
              <div key={col.status}
                onDragOver={(e) => { e.preventDefault() }}
                onDrop={() => { const o = oss.find((x) => x.id === dragId); if (o) void mover(o, col.status); setDragId(null) }}
                style={{ flex: '0 0 200px', minWidth: 200, background: '#FFFDF9', border: `1px solid ${C.border}`, borderTop: `3px solid ${cor}`, borderRadius: 10, padding: 6, display: 'flex', flexDirection: 'column', gap: 6, maxHeight: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '2px 4px' }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: C.espresso }}>{entregueCol && !ramo.automotivo ? '📦' : col.icone} {entregueCol ? 'Entregue hoje' : col.label}</span>
                  <span style={{ fontSize: 11, fontWeight: 700, color: cor, background: cor + '18', borderRadius: 20, padding: '1px 8px' }}>{cards.length}</span>
                </div>
                <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minHeight: 0 }}>
                  {cards.length === 0 && <div style={{ padding: '14px 6px', color: C.espressoD, fontSize: 11, textAlign: 'center' }}>vazio</div>}
                  {cards.map((o) => {
                    const sem = semaforo(o)
                    const placa = placaDe(o)
                    const alta = (o.prioridade ?? '').match(/alta|urgente/i)
                    return (
                      <div key={o.id}
                        draggable={!isOperator}
                        onDragStart={() => { if (!isOperator) setDragId(o.id) }}
                        onClick={() => (abrePelaExecucao ? setExecOs(o) : setCardAberto(o))}
                        style={{ background: C.white, border: `1px solid ${C.border}`, borderLeft: `4px solid ${cor}`, borderRadius: 8, padding: '7px 9px', cursor: 'pointer', opacity: salvandoId === o.id ? 0.5 : 1, display: 'flex', flexDirection: 'column', gap: 3 }}>
                        {/* linha 1: placa (destaque) + tempo na coluna (semáforo/SLA) */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: 13.5, fontWeight: 800, letterSpacing: 0.5, color: C.espresso, fontFamily: ramo.automotivo ? 'ui-monospace, Menlo, monospace' : 'inherit' }}>{ramo.automotivo ? (placa ?? 'sem placa') : veiculoDe(o, ramo.objetoLabel)}</span>
                          <span title={`${Math.floor(sem.horas)}h na coluna`} style={{ fontSize: 9.5, fontWeight: 700, color: sem.cor, background: sem.cor + '18', borderRadius: 20, padding: '1px 7px', whiteSpace: 'nowrap' }}>{tempoCurto(sem.horas)}</span>
                        </div>
                        {/* linha 2: veículo · cliente (menor) */}
                        <div style={{ fontSize: 11, color: C.espressoM, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ramo.automotivo ? `${veiculoDe(o)} · ${o.cliente_nome || '—'}` : (o.cliente_nome || '—')}</div>
                        {/* linha 3: OS# + alertas + mecânico (inicial) */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: 9.5, fontFamily: 'ui-monospace, Menlo, monospace', color: C.espressoD, fontWeight: 600 }}>{o.numero || 'sem nº'}</span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            {alta && <span title="Prioridade alta" style={{ fontSize: 10 }}>🔴</span>}
                            {o.status === 'aguardando_aprovacao' && <span title="Aguardando aprovação do cliente" style={{ fontSize: 10 }}>⚠️</span>}
                            <span title={mecanicoLabel(o.tecnico_nome)} style={{ width: 18, height: 18, borderRadius: 999, background: cor + '22', color: cor, fontSize: 10, fontWeight: 800, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{inicialMec(o.tecnico_nome)}</span>
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
                {entregueCol && histN > 0 && (
                  <button onClick={() => router.push('/dashboard/oficina/entregues')}
                    style={{ fontSize: 11, fontWeight: 700, color: cor, background: 'transparent', border: 'none', cursor: 'pointer', padding: '4px 2px', textAlign: 'left' }}>
                    ver histórico ({histN}) →
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Tablet: tap no card → picker de status GRANDE (2 toques, sem formulário) */}
      {cardAberto && (
        <div onClick={() => setCardAberto(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.45)', zIndex: 100, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
          <div onClick={(e) => e.stopPropagation()}
            style={{ background: C.white, borderRadius: '16px 16px 0 0', padding: 16, width: '100%', maxWidth: 520, boxShadow: '0 -4px 24px rgba(61,35,20,0.2)' }}>
            <div style={{ textAlign: 'center', marginBottom: 4 }}>
              <div style={{ fontSize: 17, fontWeight: 800, color: C.espresso }}>{placaDe(cardAberto) ?? `${ramo.automotivo ? '🚗 ' : ''}${veiculoDe(cardAberto, ramo.objetoLabel)}`}</div>
              <div style={{ fontSize: 12, color: C.espressoM }}>{veiculoDe(cardAberto, ramo.objetoLabel)} · {cardAberto.cliente_nome || '—'}</div>
            </div>
            <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, color: C.espressoD, textAlign: 'center', margin: '10px 0 8px' }}>Mover para</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {COLUNAS.map((col) => (
                <button key={col.status} onClick={() => void mover(cardAberto, col.status)}
                  disabled={col.status === cardAberto.status}
                  style={{
                    padding: '14px 10px', fontSize: 14, fontWeight: 700, borderRadius: 10, cursor: col.status === cardAberto.status ? 'default' : 'pointer',
                    border: `1px solid ${col.status === cardAberto.status ? C.gold : C.border}`,
                    background: col.status === cardAberto.status ? C.bg : C.white,
                    color: col.status === cardAberto.status ? C.gold : C.espresso, opacity: col.status === cardAberto.status ? 0.7 : 1,
                  }}>
                  {col.status === 'entregue' && !ramo.automotivo ? '📦' : col.icone} {col.label}{col.status === cardAberto.status ? ' ✓' : ''}
                </button>
              ))}
            </div>

            {/* Designar mecânico — responsável + auxiliares, em qualquer coluna. Trilha no banco. */}
            <div style={{ marginTop: 14, borderTop: `1px solid ${C.border}`, paddingTop: 12 }}>
              <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, color: C.espressoD, marginBottom: 6 }}>Mecânico</div>
              {mecsOS.filter((m) => m.ativo).length === 0 && (
                <div style={{ fontSize: 12, color: C.espressoM, marginBottom: 6 }}>Sem mecânico designado.</div>
              )}
              {mecsOS.filter((m) => m.ativo).map((m) => (
                <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', fontSize: 14 }}>
                  <span style={{ color: C.espresso }}>
                    {m.papel === 'responsavel' ? '🔧 ' : '➕ '}<b>{tituloCase(m.mecanico_nome)}</b>
                    <span style={{ color: C.espressoM, fontSize: 12 }}> · {m.papel === 'responsavel' ? 'Responsável' : 'Auxiliar'}</span>
                  </span>
                  <button onClick={() => void removerMec(m.id)} disabled={salvandoMec}
                    style={{ fontSize: 12, padding: '3px 8px', borderRadius: 6, border: `1px solid ${C.border}`, background: C.bg, color: C.vermelho, cursor: 'pointer' }}>remover</button>
                </div>
              ))}
              {/* seletor de 1 toque: mecânicos cadastrados (com id → designação grava mecanico_id, enche a fila do 3.3) */}
              {mecCadastrados.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                  {mecCadastrados.map((m) => (
                    <button key={m.id} onClick={() => { setNovoMec(m.nome); setMecSelId(m.id) }}
                      style={{ minHeight: 40, padding: '0 12px', borderRadius: 999, cursor: 'pointer', fontSize: 13, fontWeight: 700,
                        border: `1px solid ${mecSelId === m.id ? C.espresso : C.border}`,
                        background: mecSelId === m.id ? C.espresso : C.white, color: mecSelId === m.id ? C.white : C.espresso }}>
                      {tituloCase(m.nome)}{m.papel === 'OFICINA_DONO' ? ' · dono' : ''}
                    </button>
                  ))}
                </div>
              )}
              <AjudaCampo chave="oficina.patio.designar_mecanico" />
              <input list="mec-limpos" value={novoMec}
                onChange={(e) => { setNovoMec(e.target.value); setMecSelId(null) }}
                placeholder="Nome do mecânico" enterKeyHint="done"
                style={{ width: '100%', marginTop: 8, padding: '11px 12px', fontSize: 15, borderRadius: 10, border: `1px solid ${C.border}`, background: C.white, color: C.espresso }} />
              <datalist id="mec-limpos">{mecLimpos.map((m) => <option key={m} value={m} />)}</datalist>
              {novoMec.trim() && !mecSelId && (
                <div style={{ fontSize: 11, color: C.gold, marginTop: 4 }}>⚠️ Nome livre — sem cadastro ligado. Prefira escolher acima pra a fila do mecânico reconhecer.</div>
              )}
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button onClick={() => void designar('fn_os_designar_responsavel', novoMec)} disabled={salvandoMec || !novoMec.trim()}
                  style={{ flex: 1, padding: '12px', fontSize: 14, fontWeight: 700, borderRadius: 10, border: 'none', background: C.gold, color: C.white, cursor: salvandoMec || !novoMec.trim() ? 'default' : 'pointer', opacity: salvandoMec || !novoMec.trim() ? 0.6 : 1 }}>Responsável</button>
                <button onClick={() => void designar('fn_os_add_auxiliar', novoMec)} disabled={salvandoMec || !novoMec.trim()}
                  style={{ flex: 1, padding: '12px', fontSize: 14, fontWeight: 700, borderRadius: 10, border: `1px solid ${C.border}`, background: C.white, color: C.espresso, cursor: salvandoMec || !novoMec.trim() ? 'default' : 'pointer', opacity: salvandoMec || !novoMec.trim() ? 0.6 : 1 }}>+ Auxiliar</button>
              </div>
            </div>

            {/* RD-41 · assinaturas operacionais do cliente (checklist na entrada, entrega na saída) */}
            <div style={{ marginTop: 12, borderTop: `1px solid ${C.border}`, paddingTop: 12 }}>
              <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, color: C.espressoD, marginBottom: 6 }}>Assinaturas do cliente</div>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: assinaturasCard.includes('checklist_ciente') ? C.verde : C.espressoD }}>
                  {assinaturasCard.includes('checklist_ciente') ? '✓' : '○'} Ciente do checklist
                </span>
                <span style={{ fontSize: 12, fontWeight: 700, color: assinaturasCard.includes('entrega') ? C.verde : C.espressoD }}>
                  {assinaturasCard.includes('entrega') ? '✓' : '○'} Entrega
                </span>
              </div>
              <button onClick={() => setAssinarEntregaOs(cardAberto)}
                style={{ width: '100%', padding: '12px', fontSize: 14, fontWeight: 700, borderRadius: 10, border: `1px solid ${C.border}`, background: C.white, color: C.espresso, cursor: 'pointer' }}>
                ✍️ {assinaturasCard.includes('entrega') ? 'Refazer assinatura de entrega' : 'Assinar entrega'}
              </button>
            </div>

            {/* Imprimir OS — reaproveita a MESMA via da ficha (abre /dashboard/commerce/otc/imprimir/<id>,
                que usa fn_os_imprimir_dados; sem fotos por padrão, opção de fotos na própria página; a permissão
                e a mensagem de "não dá para imprimir" são as mesmas da ficha, pela própria rota). */}
            <button onClick={() => window.open(`/dashboard/commerce/otc/imprimir/${cardAberto.id}`, '_blank', 'noopener,noreferrer')}
              data-testid="patio-imprimir-os"
              style={{ width: '100%', marginTop: 10, padding: '12px', fontSize: 13, fontWeight: 600, borderRadius: 10, border: `1px solid ${C.border}`, background: C.white, color: C.espresso, cursor: 'pointer' }}>
              Imprimir OS
            </button>
            <button onClick={() => { router.push(`/dashboard/os?os=${cardAberto.id}`) }}
              style={{ width: '100%', marginTop: 8, padding: '12px', fontSize: 13, fontWeight: 600, borderRadius: 10, border: `1px solid ${C.border}`, background: C.bg, color: C.espresso, cursor: 'pointer' }}>
              📋 Abrir a Ordem de Serviço
            </button>
            {/* FIX 2 · remover veículo do pátio (com salvaguarda) */}
            <button onClick={() => { setRemoverOs(cardAberto); setRemoverBloqueio(null); setRemoverMotivo('') }}
              style={{ width: '100%', marginTop: 8, padding: '11px', fontSize: 13, fontWeight: 600, borderRadius: 10, border: `1px solid ${C.vermelho}`, background: C.white, color: C.vermelho, cursor: 'pointer' }}>
              🗑️ Remover do pátio
            </button>
            <button onClick={() => setCardAberto(null)}
              style={{ width: '100%', marginTop: 8, padding: '10px', fontSize: 13, color: C.espressoM, background: 'transparent', border: 'none', cursor: 'pointer' }}>Fechar</button>
          </div>
        </div>
      )}

      {/* RD-41 · Assinar entrega (saída) — a partir do card no Pátio. */}
      {assinarEntregaOs && companyId && (
        <AssinaturaModal
          osId={assinarEntregaOs.id}
          tipo="entrega"
          titulo="Assinar entrega"
          subtitulo={ramo.automotivo ? 'Recebi o veículo com o serviço finalizado.' : `Recebi a ${ramo.objetoLabelCurto} com o serviço finalizado.`}
          aberto
          onFechar={() => setAssinarEntregaOs(null)}
          onAssinado={() => { if (assinarEntregaOs) void recarregarAssinaturas(assinarEntregaOs.id) }}
        />
      )}

      {/* RD-41 · Visão de Execução (Auxiliar/OPERATOR): abre em contexto pelo clique no card. */}
      {execOs && companyId && (
        <VisaoExecucaoModal
          companyId={companyId}
          osId={execOs.id}
          osResumo={{ numero: execOs.numero, placa: placaDe(execOs), marca: execOs.marca, modelo: execOs.modelo, cliente_nome: execOs.cliente_nome }}
          aberto
          onFechar={() => { setExecOs(null); void carregar() }}
          onAtualizou={() => void carregar()}
        />
      )}

      {/* FIX 2 · confirmar remover do pátio (2 modos: sem vínculo → remove; com vínculo → cancelar OS) */}
      {removerOs && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, zIndex: 400 }}
          onClick={() => { if (!removendo) { setRemoverOs(null); setRemoverBloqueio(null) } }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: C.white, borderRadius: 14, padding: 18, width: '100%', maxWidth: 440 }}>
            <div style={{ fontSize: 15, fontWeight: 800, color: C.espresso, marginBottom: 8 }}>
              {removerBloqueio ? 'Esta OS tem lançamento' : 'Remover do pátio?'}
            </div>
            {removerBloqueio ? (
              <>
                <div style={{ fontSize: 13, color: C.espresso, background: '#FEF3C7', border: '1px solid #C8941A', borderRadius: 8, padding: '10px 12px', marginBottom: 10 }}>
                  {removerBloqueio}
                </div>
                <label style={{ display: 'block' }}>
                  <span style={{ display: 'block', fontSize: 12, color: C.espressoM, marginBottom: 6 }}>Se quiser mesmo tirar do pátio, você pode <b>cancelar a OS</b> (mantém o histórico financeiro). Informe o motivo: <AjudaCampo chave="oficina.patio.remover_motivo" /></span>
                  <textarea value={removerMotivo} onChange={(e) => setRemoverMotivo(e.target.value)} rows={2}
                    placeholder="Ex.: cliente desistiu do serviço" style={{ width: '100%', border: `1px solid ${C.border}`, borderRadius: 8, padding: '8px 10px', fontSize: 13, color: C.espresso, boxSizing: 'border-box', fontFamily: 'inherit', resize: 'vertical' }} />
                </label>
                <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  <button onClick={() => { setRemoverOs(null); setRemoverBloqueio(null) }} disabled={removendo}
                    style={{ padding: '10px 14px', borderRadius: 10, border: `1px solid ${C.border}`, background: C.white, color: C.espresso, cursor: 'pointer', fontWeight: 600 }}>Voltar</button>
                  <button onClick={() => void removerDoPatio(true)} disabled={removendo || !removerMotivo.trim()}
                    style={{ padding: '10px 14px', borderRadius: 10, border: 'none', background: C.vermelho, color: '#fff', cursor: removerMotivo.trim() ? 'pointer' : 'not-allowed', fontWeight: 700, opacity: removerMotivo.trim() ? 1 : 0.5 }}>
                    {removendo ? 'Cancelando…' : 'Cancelar a OS'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div style={{ fontSize: 13, color: C.espresso, marginBottom: 14 }}>
                  Remover <b>{removerOs.placa || removerOs.equipamento || removerOs.numero || 'este item'}</b> do pátio? Se a OS tiver serviço/pedido/peça lançado, avisaremos antes de qualquer coisa (nada é apagado sem rastro).
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  <button onClick={() => setRemoverOs(null)} disabled={removendo}
                    style={{ padding: '10px 14px', borderRadius: 10, border: `1px solid ${C.border}`, background: C.white, color: C.espresso, cursor: 'pointer', fontWeight: 600 }}>Cancelar</button>
                  <button onClick={() => void removerDoPatio(false)} disabled={removendo}
                    style={{ padding: '10px 14px', borderRadius: 10, border: 'none', background: C.vermelho, color: '#fff', cursor: 'pointer', fontWeight: 700 }}>
                    {removendo ? 'Removendo…' : 'Remover do pátio'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {toastMsg && (
        <div style={{ position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: C.espresso, color: '#fff', padding: '10px 18px', borderRadius: 999, fontSize: 13, zIndex: 500, maxWidth: '92%', textAlign: 'center' }}>{toastMsg}</div>
      )}
    </div>
  )
}
