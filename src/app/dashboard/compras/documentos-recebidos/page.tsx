'use client'

// nfe-recebidas · Documentos Recebidos (Compras)
// Mostra NFes recebidas (modelo 55) destinadas ao CNPJ da empresa.
// "Buscar agora" chama a edge nfe-distribuicao (Focus DF-e).
// #8254 (ajuste) · o financeiro (Contas a Pagar) NÃO é mais lançado pela lista:
// só pela conclusão da nota ("Concluir nota", dentro de "Itens"). Não há mais
// botão de lançar solto no card nem "Processar pendentes" em lote no cabeçalho.

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Inbox, Loader2, RefreshCw, Search, FileText, AlertCircle, PowerOff, Power, ChevronDown, ChevronUp, RotateCcw, Eye, Check, Ban } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { ItensNfeRecebida } from './_components/ItensNfeRecebida'
import { UploadXmlRecebidaButton } from '@/components/fiscal/UploadXmlRecebidaButton'
import { UploadXmlLoteRecebidas } from '@/components/fiscal/UploadXmlLoteRecebidas'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

// A ajuda ("?") desta tela está gravada em erp_ajuda_campo sob esta rota.
// A tela também é montada pelo alias fiscal /dashboard/fiscal/nfe-recebidas; sem
// fixar a rota, AjudaCampo cairia no usePathname() do alias e as 16 chaves ficariam
// mudas ("A ajuda deste campo ainda não foi escrita"). Fonte única, sem duplicar conteúdo.
const AJUDA_ROTA = '/dashboard/compras/documentos-recebidos'

interface Linha {
  id: string
  chave_acesso: string
  numero: string | null
  serie: string | null
  fornecedor: string | null
  cnpj: string | null
  data_emissao: string | null
  valor_total: number | null
  status: string
  manifestacao: string
  lancado_pagar: boolean
  qtd_itens: number
  qtd_duplicatas: number
  situacao?: string
  xml_tentativas?: number
  concluida_em?: string | null
}

interface ListaResp {
  ok: boolean
  total: number
  itens: Linha[]
  erro?: string
}

interface BuscaResp {
  ok: boolean
  erro?: string
  ambiente?: string
  recebidas?: number
  novas?: number
  atualizadas?: number
  body_preview?: string
}

function fmtData(s: string | null): string {
  if (!s) return '—'
  const d = s.split('T')[0]
  const [y, m, dd] = d.split('-')
  return `${dd}/${m}/${y}`
}

function fmtBRL(v: number | null): string {
  return 'R$ ' + Number(v ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function fmtCNPJ(s: string | null): string {
  if (!s) return '—'
  const c = s.replace(/\D/g, '')
  if (c.length !== 14) return s
  return c.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5')
}

function chipManifestacao(m: string): { cor: string; bg: string; texto: string } {
  if (m === 'confirmada') return { cor: '#3F7012', bg: '#E8F4DC', texto: 'Confirmada' }
  if (m === 'ciencia') return { cor: '#BA7517', bg: '#FAEEDA', texto: 'Ciência' }
  if (m === 'desconhecida') return { cor: '#A32D2D', bg: '#FCEBEB', texto: 'Desconhecida' }
  if (m === 'nao_realizada') return { cor: '#A32D2D', bg: '#FCEBEB', texto: 'Não realizada' }
  // NFE-F3 · §1 · status desconhecido enquanto o outro sistema manifesta (cinza, informativo, NÃO bloqueia)
  // `gerida_omie` é o código técnico de status devolvido pela RPC (identificador não visível, RD-100 §exceção)
  if (m === 'gerida_omie') return { cor: 'rgba(61,35,20,0.55)', bg: 'rgba(61,35,20,0.06)', texto: 'Gerida em outro sistema' }
  return { cor: 'rgba(61,35,20,0.65)', bg: 'rgba(61,35,20,0.08)', texto: 'Pendente' }
}

function chipStatus(s: string): { cor: string; bg: string; texto: string } {
  if (s === 'completa') return { cor: '#3F7012', bg: '#E8F4DC', texto: 'Pronta' }
  if (s === 'lancada') return { cor: '#3F7012', bg: '#E8F4DC', texto: 'Lançada' }
  if (s === 'aguardando_xml') return { cor: '#BA7517', bg: '#FAEEDA', texto: 'Aguardando SEFAZ (~2h)' }
  if (s === 'ignorada') return { cor: 'rgba(61,35,20,0.55)', bg: 'rgba(61,35,20,0.06)', texto: 'Ignorada' }
  return { cor: 'rgba(61,35,20,0.65)', bg: 'rgba(61,35,20,0.08)', texto: 'Resumo' }
}

// PART A · o DANFE em PDF só existe quando o XML completo já foi baixado (itens disponíveis): status
// 'completa'/'lancada' (ou já lançada). Antes disso ('resumo'/'aguardando_xml') cai no fallback (consulta SEFAZ).
function temDanfe(n: Linha): boolean {
  return n.status === 'completa' || n.status === 'lancada' || n.lancado_pagar === true
}

export default function DocumentosRecebidosPage() {
  const { companyIds, selInfo } = useCompanyIds()
  const empresaUnica = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : null

  const [lista, setLista] = useState<Linha[]>([])
  const [loading, setLoading] = useState(true)
  const [buscando, setBuscando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [filtroStatus, setFiltroStatus] = useState<string>('todos')
  // #1692 · abas: a tela abre na fila de trabalho; nota concluída sai dela e vai para "Concluídas"
  const [aba, setAba] = useState<'a_concluir' | 'concluidas' | 'todas'>('a_concluir')
  const [busca, setBusca] = useState('')
  // #5579 · busca e período rodam no servidor (a lista não é mais cortada nas N mais recentes)
  const [buscaAplicada, setBuscaAplicada] = useState('')
  const [dataIni, setDataIni] = useState('')
  const [dataFim, setDataFim] = useState('')
  const [totalServidor, setTotalServidor] = useState(0)
  const [carregandoMais, setCarregandoMais] = useState(false)
  // Habilitacao DF-e por empresa · RPC valida cert A1 + token no vault + admin
  const [habilitado, setHabilitado] = useState<boolean | null>(null)
  const [habilitando, setHabilitando] = useState(false)
  // Onda 2.2 · sincronizacao automatica
  const [ultimoCiclo, setUltimoCiclo] = useState<string | null>(null)
  const [autoCiencia, setAutoCiencia] = useState<boolean>(true)
  // Onda 3 · expansao por card pra ver/vincular itens
  const [expandido, setExpandido] = useState<Record<string, boolean>>({})
  // #11a · manifestacao individual (ciencia/confirmar/recusar) por card
  const [manifestando, setManifestando] = useState<Record<string, boolean>>({})
  const [puxando, setPuxando] = useState<Record<string, boolean>>({})   // NFE-4 · "Puxar XML" por nota
  const [abrindoDanfe, setAbrindoDanfe] = useState<Record<string, boolean>>({})   // PART A · DANFE autenticado abrindo
  // NFE-F0 · E1 · conclusão da nota (selo + filtro "a concluir")
  const [concluidas, setConcluidas] = useState<Record<string, string | null>>({})
  // PART B · buscar nota pela CHAVE DE ACESSO (44 dígitos) — cria a nota e dispara ciência (reusa nfe-manifestar)
  const [chaveBusca, setChaveBusca] = useState('')
  const [puxandoChave, setPuxandoChave] = useState(false)

  // #1692 · silencioso = recarga depois de uma ação na nota: NÃO troca a lista pelo "Carregando…"
  // (isso desmontava a nota aberta e a tela pulava para o meio a cada clique)
  const PAGINA = 100
  async function carregar(silencioso = false, anexar = false) {
    if (!empresaUnica) return
    if (anexar) setCarregandoMais(true)
    else if (!silencioso) setLoading(true)
    setErro(null)
    // silencioso (recarga após ação) mantém o que já está na tela: pede de novo tudo o que estava carregado
    const offset = anexar ? lista.length : 0
    const limite = anexar ? PAGINA : Math.max(PAGINA, silencioso ? lista.length : 0)
    const { data, error } = await supabase.rpc('fn_nfe_recebidas_listar', {
      p_company_id: empresaUnica,
      p_status: filtroStatus === 'todos' ? null : filtroStatus,
      // #1692/#5579 · a aba vai ao servidor: "a concluir" e "Concluídas" não ficam presas às mais recentes
      p_situacao: aba === 'concluidas' ? 'concluida' : aba === 'a_concluir' ? 'a_concluir' : null,
      p_busca: buscaAplicada.trim() || null,
      p_data_ini: dataIni || null,
      p_data_fim: dataFim || null,
      p_limit: limite,
      p_offset: offset,
    })
    if (anexar) setCarregandoMais(false)
    else if (!silencioso) setLoading(false)
    if (error) { setErro('Não foi possível carregar os documentos recebidos agora. Tente novamente em instantes.'); return }
    const r = data as ListaResp
    if (!r.ok) { setErro(r.erro ?? 'Erro ao carregar'); return }
    const itens = r.itens ?? []
    setTotalServidor(r.total ?? itens.length)
    setLista((ant) => (anexar ? [...ant, ...itens.filter((x) => !ant.some((a) => a.id === x.id))] : itens))
    setConcluidas((ant) => {
      const m: Record<string, string | null> = anexar ? { ...ant } : {}
      for (const x of itens) m[x.id] = x.concluida_em ?? null
      return m
    })
  }

  // NFE-F0 · E2 · baixar o XML da nota (nome {chave}.xml)
  async function verXml(n: Linha) {
    const { data } = await supabase.from('erp_nfe_recebidas').select('xml_raw').eq('id', n.id).maybeSingle()
    const xml = (data as { xml_raw?: string | null } | null)?.xml_raw
    if (!xml) { setErro('Esta nota ainda não tem o XML completo.'); return }
    const url = URL.createObjectURL(new Blob([xml], { type: 'application/xml' }))
    const a = document.createElement('a')
    a.href = url; a.download = `${n.chave_acesso || 'nfe'}.xml`
    document.body.appendChild(a); a.click(); a.remove()
    URL.revokeObjectURL(url)
  }

  // PART A · fallback do DANFE quando a nota ainda NÃO tem o XML (sem itens): consulta pública da SEFAZ
  // pela chave (copia a chave; a consulta exige captcha). Com XML, o botão abre o DANFE em PDF direto (anchor).
  function verDanfeSefaz(n: Linha) {
    try { void navigator.clipboard?.writeText(n.chave_acesso) } catch { /* sem clipboard */ }
    window.open('https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx', '_blank', 'noopener')
    setToast('O XML ainda não chegou — chave copiada. Cole na consulta da SEFAZ para ver a DANFE.')
    setTimeout(() => setToast(null), 5000)
  }

  // PART A · abrir o DANFE em PDF — a rota /api/fiscal/nfe-recebida/danfe/[id] é protegida por withAuth (exige
  // Authorization: Bearer <access_token>). Uma navegação de <a target="_blank"> NÃO envia esse header → voltava 401
  // com o JSON de erro na aba. Buscamos o PDF com o token da sessão (mesmo padrão autenticado do puxarPorChave) e
  // abrimos o blob numa aba aberta de forma SÍNCRONA no clique (sem bloqueio de popup).
  async function verDanfe(n: Linha) {
    const w = window.open('', '_blank')
    setAbrindoDanfe((s) => ({ ...s, [n.id]: true }))
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch(`/api/fiscal/nfe-recebida/danfe/${n.id}`, {
        headers: { Authorization: `Bearer ${session?.access_token ?? ''}` },
      })
      if (!res.ok) {
        // withAuth devolve { error }; a rota devolve { mensagem }. Mostra a mensagem real quando houver, senão o aviso amigável.
        let msg = 'Não consegui abrir a DANFE agora. Tente de novo ou baixe o XML.'
        try {
          const j = (await res.json()) as { mensagem?: string; error?: string }
          const s = j?.mensagem ?? j?.error
          if (s) msg = s
        } catch { /* corpo não-JSON (ex.: PDF/vazio): mantém o aviso amigável */ }
        if (w) w.close()
        setErro(msg)
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      if (w) w.location.href = url
      else window.open(url, '_blank', 'noopener') // popup foi bloqueado: tenta abrir já com o blob pronto
    } catch {
      if (w) w.close()
      setErro('Não consegui abrir a DANFE agora. Tente de novo ou baixe o XML.')
    } finally {
      setAbrindoDanfe((s) => ({ ...s, [n.id]: false }))
    }
  }

  // PART B · puxar a nota pela CHAVE: cria (idempotente) a linha-resumo via RPC e, em cima dela, dispara a
  // ciência pela MESMA edge nfe-manifestar que já existe (destrava o XML pela Distribuição DF-e). Sem caminho paralelo.
  async function puxarPorChave() {
    if (!empresaUnica) return
    const chave = chaveBusca.replace(/\D/g, '')
    if (chave.length !== 44) {
      setErro('A chave de acesso precisa ter 44 dígitos.')
      return
    }
    setPuxandoChave(true); setErro(null); setToast(null)
    try {
      const { data, error } = await supabase.rpc('fn_nfe_recebida_upsert_por_chave', { p_company_id: empresaUnica, p_chave: chave })
      const r = data as { ok?: boolean; id?: string; ja_existia?: boolean; numero?: string; erro?: string } | null
      if (error || !r?.ok || !r.id) {
        setErro(r?.erro === 'chave_invalida' ? 'A chave de acesso precisa ter 44 dígitos.'
          : 'Não foi possível registrar a nota por esta chave agora. Confira a chave e tente de novo.')
        return
      }
      // Dispara a ciência na SEFAZ pela edge existente — é o que libera o XML (itens/duplicatas).
      const { data: { session } } = await supabase.auth.getSession()
      const baseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, '')
      const resp = await fetch(`${baseUrl}/functions/v1/nfe-manifestar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` },
        body: JSON.stringify({ company_id: empresaUnica, nfe_recebida_id: r.id, tipo: 'ciencia' }),
      })
      const jm = (await resp.json().catch(() => ({}))) as { ok?: boolean; etapa?: string }
      setChaveBusca('')
      await carregar()
      if (resp.ok && jm.ok) {
        setToast(`✅ Nota ${r.numero ?? ''} registrada e ciência enviada à SEFAZ — o XML (itens) chega no próximo ciclo (até 30 min).`)
      } else if (r.ja_existia) {
        setToast('Esta nota já estava na lista. A SEFAZ não aceitou a ciência agora (veja a nota na lista).')
      } else {
        // A nota foi criada (resumo), mas a SEFAZ não aceitou a ciência: nota não encontrada / sem permissão.
        setToast('Nota registrada, mas a SEFAZ não a reconheceu para esta empresa (não encontrada ou sem permissão). Confira a chave.')
      }
      setTimeout(() => setToast(null), 7000)
    } catch {
      setErro('Não foi possível concluir a ação agora. Verifique sua conexão e tente de novo.')
    } finally {
      setPuxandoChave(false)
    }
  }

  // NFE-4 (#4) · promove uma nota 'resumo' → 'aguardando_xml' (o cron de 30min baixa XML+itens+duplicatas).
  // Baixar o XML pela distribuição DF-e NÃO depende de manifestação fiscal (isso continua ação separada).
  async function solicitarXml(nfeId: string) {
    if (!empresaUnica) return
    setPuxando((p) => ({ ...p, [nfeId]: true })); setErro(null)
    const { data, error } = await supabase.rpc('fn_nfe_recebida_solicitar_xml', { p_nfe_id: nfeId })
    setPuxando((p) => ({ ...p, [nfeId]: false }))
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro('Não foi possível solicitar o XML desta nota agora. Tente novamente em instantes.'); return }
    setToast('Na fila da SEFAZ — o XML (itens) chega no próximo ciclo (até 30 min).')
    setTimeout(() => setToast(null), 6000)
    void carregar(true)
  }

  // Teto de tentativas estourado, mas o XML pode ter sido liberado desde então (fornecedor emitiu, ou
  // ciência dada): zera o contador para o worker voltar a buscar no próximo ciclo. (Dar ciência já zera
  // sozinho via trigger; este botão é o reforço manual ao lado do "Precisa de ação".)
  async function retentarXml(nfeId: string) {
    if (!empresaUnica) return
    setPuxando((p) => ({ ...p, [nfeId]: true })); setErro(null)
    const { data, error } = await supabase.rpc('fn_nfe_recebida_retentar_xml', { p_nfe_id: nfeId })
    setPuxando((p) => ({ ...p, [nfeId]: false }))
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro('Não foi possível reiniciar a busca do XML agora. Tente novamente em instantes.'); return }
    setToast('Busca reiniciada — o XML (itens) chega no próximo ciclo da SEFAZ (até 30 min).')
    setTimeout(() => setToast(null), 6000)
    void carregar(true)
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void carregar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empresaUnica, filtroStatus, aba, buscaAplicada, dataIni, dataFim])

  // busca no servidor com atraso curto (não dispara a cada tecla)
  useEffect(() => {
    const t = setTimeout(() => setBuscaAplicada(busca), 350)
    return () => clearTimeout(t)
  }, [busca])

  async function toggleAutoCiencia(novo: boolean) {
    if (!empresaUnica) return
    const anterior = autoCiencia
    // sem otimismo · so reflete na UI quando o servidor confirmar.
    // (UPDATE direto era silenciosamente bloqueado pelo RLS · agora vai
    //  via RPC SECURITY DEFINER com check de get_user_company_ids/is_admin.)
    const { data, error } = await supabase.rpc('fn_nfe_distribuicao_set_auto_ciencia', {
      p_company_id: empresaUnica,
      p_auto: novo,
    })
    if (error) {
      setErro('Não foi possível alterar a ciência automática agora. Tente novamente em instantes.')
      setAutoCiencia(anterior)
      return
    }
    const r = data as { ok: boolean; auto_ciencia?: boolean; erro?: string } | null
    if (!r?.ok) {
      setErro('Não foi possível alterar a ciência automática. Verifique se você tem acesso a esta empresa e tente de novo.')
      setAutoCiencia(anterior)
      return
    }
    setAutoCiencia(r.auto_ciencia === true)
    setToast(r.auto_ciencia ? 'Ciência automática LIGADA' : 'Ciência automática DESLIGADA')
    setTimeout(() => setToast(null), 3000)
  }

  async function loadHabilitacao() {
    if (!empresaUnica) { setHabilitado(null); setUltimoCiclo(null); return }
    const { data } = await supabase
      .from('erp_nfe_distribuicao_controle')
      .select('habilitado, ultimo_ciclo_em, auto_ciencia')
      .eq('company_id', empresaUnica)
      .maybeSingle()
    setHabilitado(!!data?.habilitado)
    setUltimoCiclo((data?.ultimo_ciclo_em as string | undefined) ?? null)
    setAutoCiencia(data?.auto_ciencia !== false)
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadHabilitacao()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empresaUnica])

  async function habilitarDfe(novo: boolean) {
    if (!empresaUnica) return
    setHabilitando(true); setErro(null); setToast(null)
    const { data, error } = await supabase.rpc('fn_nfe_distribuicao_habilitar', {
      p_company_id: empresaUnica,
      p_habilitar: novo,
    })
    setHabilitando(false)
    if (error) { setErro('Não foi possível habilitar o recebimento agora. Tente novamente em instantes.'); return }
    const r = data as { ok: boolean; habilitado: boolean; motivo?: string } | null
    if (!r || !r.ok) {
      const motivo = r?.motivo === 'cert_a1_ausente_ou_expirado'
        ? 'Certificado A1 ausente ou expirado.'
        : r?.motivo === 'token_focus_ausente_no_cofre'
        ? 'Token Focus ausente no cofre.'
        : (r?.motivo ?? 'motivo desconhecido')
      setErro('Nao foi possivel habilitar: ' + motivo)
      return
    }
    setHabilitado(novo)
    setToast(novo ? 'DF-e habilitado para esta empresa.' : 'DF-e desabilitado.')
    setTimeout(() => setToast(null), 4000)
  }

  // NFE-F3 · §1 · sincroniza a manifestação do resumo DF-e (SÓ LEITURA — nada é enviado à SEFAZ).
  // As notas sem evento (o outro sistema ainda manifesta lá) passam a "Gerida em outro sistema" e param de fingir "pendente".
  async function sincronizarManifestacao() {
    if (!empresaUnica) return
    setErro(null); setToast(null)
    const { data, error } = await supabase.rpc('fn_dfe_sincronizar_manifestacao', { p_company_id: empresaUnica })
    const r = data as { ok?: boolean; com_evento?: number; gerida_omie?: number; erro?: string } | null
    if (error || !r?.ok) { setErro('Não foi possível sincronizar a manifestação agora. Tente novamente em instantes.'); return }
    setToast(`Manifestação sincronizada (só leitura) · ${r.com_evento ?? 0} com evento real · ${r.gerida_omie ?? 0} geridas em outro sistema. Nada enviado à SEFAZ.`)
    await carregar()
    setTimeout(() => setToast(null), 6000)
  }

  async function buscarAgora() {
    if (!empresaUnica) return
    setBuscando(true)
    setErro(null)
    setToast(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const baseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, '')
      const r = await fetch(`${baseUrl}/functions/v1/nfe-distribuicao`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token ?? ''}`,
        },
        body: JSON.stringify({ company_id: empresaUnica }),
      })
      const json = (await r.json()) as BuscaResp
      if (!r.ok || !json.ok) {
        setErro(json.erro ?? 'Não foi possível buscar as notas na SEFAZ agora. Tente novamente em instantes.')
        return
      }
      setToast(
        `✅ BUSCOU na Focus · ${json.recebidas ?? 0} resumos · ${json.novas ?? 0} novas · ${json.atualizadas ?? 0} atualizadas`
      )
      await carregar()
      setTimeout(() => setToast(null), 4000)
    } catch (e) {
      setErro('Não foi possível concluir a ação agora. Verifique sua conexão e tente de novo.')
    } finally {
      setBuscando(false)
    }
  }

  // #8254 (ajuste) · o lançamento em Contas a Pagar saiu da lista: financeiro só pela
  // conclusão da nota (botão "Concluir nota" dentro de "Itens"). A RPC fn_nfe_recebida_lancar
  // continua existindo e é o Concluir que a usa — aqui não há mais caminho de lançar sem concluir.

  // #11a · manifestação individual (evento oficial no SEFAZ via Focus, edge nfe-manifestar).
  // tipo = nome do evento Focus; o status só muda se o Focus aceitar (RD-58).
  async function manifestar(nfeId: string, tipo: 'ciencia' | 'confirmacao' | 'desconhecimento') {
    if (!empresaUnica) return
    const rotulo = tipo === 'ciencia' ? 'ciência' : tipo === 'confirmacao' ? 'confirmação' : 'recusa'
    if (tipo === 'desconhecimento') {
      if (!confirm('Recusar (desconhecer) esta nota? Envia o evento de Desconhecimento à SEFAZ — use quando a nota NÃO é da sua empresa. Ela sai do fluxo de lançamento.')) return
    }
    setManifestando((p) => ({ ...p, [nfeId]: true }))
    setErro(null)
    setToast(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const baseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, '')
      const r = await fetch(`${baseUrl}/functions/v1/nfe-manifestar`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session?.access_token ?? ''}`,
        },
        body: JSON.stringify({ company_id: empresaUnica, nfe_recebida_id: nfeId, tipo }),
      })
      const json = (await r.json()) as { ok: boolean; etapa?: string; body_preview?: string }
      if (!r.ok || !json.ok) {
        // Provedor recusou / offline → status NÃO muda (não mente)
        const detalhe = json.etapa === 'focus_manifestacao'
          ? 'a SEFAZ recusou o evento. Tente de novo em instantes.'
          : 'não foi possível concluir agora. Tente novamente em instantes.'
        setErro(`Não foi possível registrar a ${rotulo}: ${detalhe}`)
        return
      }
      setToast(
        tipo === 'desconhecimento'
          ? '🚫 Nota recusada (Desconhecimento enviado à SEFAZ) — saiu do fluxo de lançamento.'
          : `✅ ${tipo === 'confirmacao' ? 'Confirmação' : 'Ciência'} registrada na SEFAZ.`
      )
      await carregar(true)
      setTimeout(() => setToast(null), 4000)
    } catch (e) {
      setErro('Não foi possível concluir a ação agora. Verifique sua conexão e tente de novo.')
    } finally {
      setManifestando((p) => ({ ...p, [nfeId]: false }))
    }
  }

  // #5579 · o servidor já filtra aba, busca e período; aqui só some a nota que acabou de mudar de aba (recarga silenciosa pendente)
  const filtrada = useMemo(() => {
    if (aba === 'a_concluir') return lista.filter((n) => !concluidas[n.id] && n.status !== 'ignorada')
    if (aba === 'concluidas') return lista.filter((n) => !!concluidas[n.id])
    return lista
  }, [lista, aba, concluidas])

  if (!empresaUnica) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] p-6">
        <div className="max-w-3xl mx-auto bg-white border border-[#3D2314]/10 rounded-xl p-6 text-center text-[#3D2314]">
          Selecione uma empresa específica no trocador da TopNav.
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#FAF7F2]">
      <div className="max-w-5xl mx-auto px-4 py-6 sm:py-8">
        {/* AJUSTE tela 437 · cabeçalho premium: título + subtítulo à esquerda, "Buscar agora" (ação principal)
            no canto superior direito; os demais botões descem p/ a linha de ações logo abaixo. */}
        <header className="mb-4 flex items-start justify-between flex-wrap gap-4">
          <div className="min-w-0">
            <div className="text-[11px] text-[#3D2314]/60 tracking-[1px] uppercase font-medium mb-1">
              Compras · Documentos Recebidos
            </div>
            <h1 className="text-[24px] sm:text-[28px] font-medium text-[#3D2314] leading-tight flex items-center gap-2">
              <Inbox size={22} className="text-[#C8941A]" /> Documentos Recebidos (NFe)
            </h1>
            {/* PART 1 · subtítulo reenquadrado: largura equilibrada + line-height confortável +
                text-wrap:pretty p/ não deixar palavra órfã na quebra. */}
            <p className="text-[13px] text-[#3D2314]/70 mt-1.5 max-w-lg leading-relaxed [text-wrap:pretty]">
              Notas emitidas contra o CNPJ desta empresa · puxa direto da Distribuição DF-e.
              Os itens e duplicatas chegam quando a manifestação for feita (F2).
            </p>
            {habilitado === true && (
              <div className="mt-3 flex items-center gap-3 flex-wrap text-[11.5px] text-[#3D2314]/70">
                <span
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#E8F4DC] text-[#3F7012] font-medium"
                  title="O cron de 1h busca notas novas e dá ciência automática. O cron de 30min baixa o XML quando a SEFAZ liberar."
                >
                  ● Sincronização automática ativa
                  {ultimoCiclo && (
                    <span className="text-[#3F7012]/70 font-normal">
                      · última {new Date(ultimoCiclo).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                    </span>
                  )}
                </span>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCiencia}
                    onChange={(e) => void toggleAutoCiencia(e.target.checked)}
                    className="cursor-pointer"
                  />
                  Dar ciência automática
                  <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.auto_ciencia" />
                </label>
              </div>
            )}
          </div>
          {/* PART 2 · "Buscar agora" é a AÇÃO PRINCIPAL — fica no canto superior direito do cabeçalho,
              alinhado ao título e em destaque (shadow leve). */}
          <span className="inline-flex items-center gap-1 flex-shrink-0">
            <button
              type="button"
              onClick={() => void buscarAgora()}
              disabled={buscando || habilitado === false}
              title={habilitado === false ? 'Habilite o recebimento DF-e primeiro' : undefined}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#C8941A] text-white text-[13px] font-medium hover:bg-[#A87810] disabled:opacity-50 min-h-[44px] shadow-sm"
            >
              {buscando ? <Loader2 className="animate-spin" size={15} /> : <RefreshCw size={15} />}
              {buscando ? 'Buscando…' : 'Buscar agora'}
            </button>
            <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.acao_buscar_agora" />
          </span>
        </header>

        {/* AJUSTE tela 437 · linha de AÇÕES à direita, logo abaixo do cabeçalho (o "Buscar agora" subiu p/ o topo).
            PART 3 · o buscador de nota por chave permanece AQUI, na linha das ações, à direita. */}
        <div className="mb-6 flex items-center justify-end gap-2 flex-wrap">
            {habilitado === false && (
              <span className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void habilitarDfe(true)}
                  disabled={habilitando}
                  title="Cria/ativa o controle de Distribuicao DF-e para esta empresa (valida cert A1 + token)"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#3F7012] text-white text-[13px] font-medium hover:bg-[#2F5510] disabled:opacity-50 min-h-[44px]"
                >
                  {habilitando ? <Loader2 className="animate-spin" size={15} /> : <Power size={15} />}
                  {habilitando ? 'Habilitando…' : 'Habilitar recebimento'}
                </button>
                <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.acao_habilitar" />
              </span>
            )}
            {habilitado === true && (
              <span className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => { if (confirm('Desabilitar recebimento DF-e desta empresa?')) void habilitarDfe(false) }}
                  disabled={habilitando}
                  title="Pausa o recebimento automatico para esta empresa (controle nao e apagado)"
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-[#3D2314]/15 text-[12px] font-medium text-[#3D2314]/65 hover:bg-[#3D2314]/5 disabled:opacity-50 min-h-[44px]"
                >
                  <PowerOff size={14} />
                  Desabilitar
                </button>
                <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.acao_desabilitar" />
              </span>
            )}
            {/* PART C · cada ação leva o "?" colado a ela (inline-flex gap-1), alinhado — não solto na linha. */}
            {/* NFE-F3 · mutirão (fila + casamento exato em lote) */}
            <span className="inline-flex items-center gap-1">
              <Link href="/dashboard/compras/mutirao"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#3D2314]/15 text-[#3D2314] text-[13px] font-medium hover:bg-[#3D2314]/5 min-h-[44px]">
                🗂️ Mutirão de notas
              </Link>
              <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.acao_mutirao" />
            </span>
            {/* NFE-F3 · §1 · sincronizar manifestação (só leitura, nada à SEFAZ).
                AJUSTE tela 437 · só aparece quando a ciência é MANUAL (auto_ciencia=false). Com ciência
                automática o "Buscar agora" (Distribuição DF-e) já dá ciência sozinho, então o botão é
                redundante e fica escondido. Render condicional (não visibility) p/ os demais reflow sem buraco. */}
            {!autoCiencia && (
              <span className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void sincronizarManifestacao()}
                  title="Lê o resumo DF-e e atualiza o status de manifestação. Não envia nada à SEFAZ (o outro sistema faz a manifestação)."
                  className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-[#3D2314]/15 text-[12px] font-medium text-[#3D2314]/70 hover:bg-[#3D2314]/5 min-h-[44px]"
                >
                  <RefreshCw size={14} /> Sincronizar manifestação
                </button>
                <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.acao_sincronizar" />
              </span>
            )}
            {/* PART 4 (AJUSTE tela 437) · cada upload com o SEU "?": o envio de 1 XML leva o acao_upload_xml;
                o "em lote" já traz o próprio balão interno (xml_lote), então aqui NÃO repetimos — era isso que
                deixava DOIS "?" colados depois de "Subir XMLs em lote". */}
            {/* nfe-recebida-upload-xml · sobe o XML do fornecedor sem esperar a SEFAZ (cria a nota se preciso) */}
            <span className="inline-flex items-center gap-1">
              <UploadXmlRecebidaButton companyId={empresaUnica} onDone={() => void carregar()} />
              <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.acao_upload_xml" />
            </span>
            {/* GF4 · vários XMLs (ou .zip) de uma vez, pela mesma função do envio de um arquivo (já traz o próprio "?") */}
            <span className="inline-flex items-center gap-1">
              <UploadXmlLoteRecebidas companyId={empresaUnica} onDone={() => void carregar()} />
            </span>
            {/* PART B · buscar a nota pela CHAVE DE ACESSO (44 dígitos) — bloco coeso "buscar por chave":
                ícone-lupa de abertura + campo + divisor sutil + ação "Buscar nota", na mesma altura (44px) das
                demais ações do topo. Lê como um grupo único, não encaixado à força (AJUSTE tela 437). */}
            <span className="inline-flex items-center gap-1">
              <div className="inline-flex items-center gap-1.5 h-[44px] pl-2.5 pr-1.5 rounded-lg border border-[#3D2314]/15 bg-white">
                <Search size={14} className="text-[#3D2314]/40 flex-shrink-0" />
                <input
                  type="text"
                  inputMode="numeric"
                  value={chaveBusca}
                  onChange={(e) => setChaveBusca(e.target.value.replace(/\D/g, '').slice(0, 44))}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !puxandoChave) void puxarPorChave() }}
                  placeholder="Chave de acesso (44 dígitos)"
                  aria-label="Buscar nota pela chave de acesso"
                  data-testid="nfe-buscar-chave"
                  className="w-[200px] max-w-[46vw] text-[12px] outline-none bg-transparent text-[#3D2314] tabular-nums"
                />
                <span className="w-px h-5 bg-[#3D2314]/10 flex-shrink-0" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => void puxarPorChave()}
                  disabled={puxandoChave || chaveBusca.replace(/\D/g, '').length !== 44}
                  title="Registra a nota por esta chave e dá ciência na SEFAZ para destravar o XML (itens/duplicatas)."
                  data-testid="nfe-buscar-chave-acao"
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[#A77A12] hover:text-[#8A5A00] disabled:opacity-40 whitespace-nowrap"
                >
                  {puxandoChave && <Loader2 className="animate-spin" size={13} />}
                  {puxandoChave ? 'Buscando…' : 'Buscar nota'}
                </button>
                <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.buscar_por_chave" />
              </div>
            </span>
          </div>

        <div className="bg-white border border-[#3D2314]/10 rounded-xl overflow-hidden">
          {/* #1692 · abas: concluída sai da fila de trabalho e fica só em "Concluídas" */}
          <div className="px-4 pt-3 flex items-center gap-1 flex-wrap border-b border-[#3D2314]/10" role="tablist" aria-label="Situação das notas">
            {([['a_concluir', 'A concluir'], ['concluidas', 'Concluídas'], ['todas', 'Todas']] as const).map(([k, rotulo]) => (
              <button key={k} type="button" role="tab" aria-selected={aba === k} data-testid={`nfe-aba-${k}`}
                onClick={() => setAba(k)}
                className={'text-[12.5px] px-3 py-2 -mb-px border-b-2 font-medium min-h-[40px] ' +
                  (aba === k ? 'border-[#C8941A] text-[#3D2314]' : 'border-transparent text-[#3D2314]/55 hover:text-[#3D2314]')}>
                {rotulo}
              </button>
            ))}
          </div>
          {/* #8254 (ajuste) · barra de filtros compacta: busca (não estica) + período + status na mesma linha,
              mesma altura (h-9), enxuta e premium; empilha no celular (flex-wrap + busca full-width no mobile). */}
          <div className="px-4 py-2.5 border-b border-[#3D2314]/10 flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 h-9 px-2.5 rounded-lg border border-[#3D2314]/15 bg-white w-full sm:w-auto sm:flex-1 sm:max-w-[300px]">
              <Search size={14} className="text-[#3D2314]/45 flex-shrink-0" />
              <input
                type="text"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar por número, fornecedor, CNPJ ou chave..." data-testid="nfe-busca"
                className="flex-1 min-w-0 text-[13px] outline-none bg-transparent text-[#3D2314]"
              />
              <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.busca" />
            </div>
            <div className="flex items-center gap-1.5 h-9 px-2.5 rounded-lg border border-[#3D2314]/15 bg-white">
              <input type="date" value={dataIni} onChange={(e) => setDataIni(e.target.value)} aria-label="Emitidas desde"
                className="text-[12px] bg-transparent text-[#3D2314] outline-none" />
              <span className="text-[11px] text-[#3D2314]/45">até</span>
              <input type="date" value={dataFim} onChange={(e) => setDataFim(e.target.value)} aria-label="Emitidas até"
                className="text-[12px] bg-transparent text-[#3D2314] outline-none" />
              <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.periodo" />
            </div>
            <div className="flex items-center gap-1.5">
              <select
                value={filtroStatus}
                onChange={(e) => setFiltroStatus(e.target.value)}
                aria-label="Filtrar por status"
                /* AJUSTE tela 437 · o texto ("Todos os status") saía aparado: faltava espaço p/ a seta nativa
                   (px-2.5 dos dois lados) e line-height. pl-2.5 pr-8 + leading-normal + min-w cabem o rótulo
                   inteiro, na mesma altura (h-9) dos demais filtros. */
                className="h-9 text-[12px] leading-normal bg-white border border-[#3D2314]/15 rounded-lg pl-2.5 pr-8 min-w-[150px] text-[#3D2314] outline-none cursor-pointer"
              >
                <option value="todos">Todos os status</option>
                <option value="resumo">Resumo</option>
                <option value="aguardando_xml">Aguardando SEFAZ</option>
                <option value="completa">Pronta</option>
                <option value="lancada">Lançada</option>
                <option value="ignorada">Ignorada</option>
              </select>
              <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.filtro_status" />
            </div>
          </div>

          {erro && (
            <div className="bg-[#FCEBEB] border-l-4 border-[#C94544] px-4 py-3 text-[12px] text-[#791F1F] flex items-start gap-2">
              <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
              <span>{erro}</span>
            </div>
          )}
          {toast && (
            <div className="bg-[#E8F4DC] border-l-4 border-[#3F7012] px-4 py-3 text-[12px] text-[#1B3608]">
              {toast}
            </div>
          )}

          {loading ? (
            <div className="px-4 py-12 text-center text-[#3D2314]/55 flex items-center justify-center gap-2 text-[13px]">
              <Loader2 className="animate-spin" size={15} /> Carregando…
            </div>
          ) : filtrada.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <FileText size={36} className="mx-auto mb-3 text-[#3D2314]/30" />
              <div className="text-[14px] text-[#3D2314] font-medium mb-1">
                {lista.length === 0 && !buscaAplicada.trim() && !dataIni && !dataFim && aba === 'todas' ? 'Nenhuma nota recebida ainda'
                  : aba === 'a_concluir' && !buscaAplicada.trim() && !dataIni && !dataFim ? 'Nenhuma nota a concluir — as concluídas estão na aba "Concluídas"'
                  : 'Nenhuma nota para o filtro atual'}
              </div>
              {lista.length === 0 && !buscaAplicada.trim() && !dataIni && !dataFim && aba === 'todas' && (
                <div className="text-[12px] text-[#3D2314]/65 max-w-md mx-auto">
                  Confirme a habilitação fiscal (certificado + token + Recebimento de NFes na Focus).{' '}
                  <a href="/dashboard/configuracoes/fiscal" className="underline text-[#BA7517] font-medium">
                    Ir para Configurações › Fiscal
                  </a>
                </div>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[#3D2314]/8">
              {filtrada.map((n) => {
                const cm = chipManifestacao(n.manifestacao)
                const cs = chipStatus(n.status)
                const podeExpandir = n.status !== 'ignorada'
                const isExpandido = !!expandido[n.id]
                return (
                  <div key={n.id} data-testid={`nfe-card-${n.id}`}
                    className={'px-4 py-3 sm:px-5 sm:py-4 ' + (isExpandido ? 'bg-[#EFE4D3] border-l-4 border-[#C8941A]' : '')}>
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="flex-1 min-w-[220px]">
                        <div className="text-[13.5px] font-medium text-[#3D2314]">
                          {n.fornecedor ?? '(sem fornecedor)'}
                        </div>
                        <div className="text-[11px] text-[#3D2314]/60 mt-0.5">
                          {fmtCNPJ(n.cnpj)} · NFe {n.numero ?? '—'}/{n.serie ?? '—'} · {fmtData(n.data_emissao)}
                        </div>
                        <div className="text-[10.5px] text-[#3D2314]/45 mt-0.5 font-mono break-all">
                          {n.chave_acesso}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span style={{ background: cm.bg, color: cm.cor }} className="px-2 py-0.5 rounded-full text-[10.5px] font-medium">
                          {cm.texto}
                        </span>
                        <span style={{ background: cs.bg, color: cs.cor }} className="px-2 py-0.5 rounded-full text-[10.5px] font-medium">
                          {cs.texto}
                        </span>
                        {/* NFE-F0 · E1 · selo de nota concluída */}
                        {concluidas[n.id] && (
                          <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-[#E8F4DC] text-[#3F7012]" title="Estoque e financeiro já lançados">
                            ✅ Concluída {fmtData(concluidas[n.id])}
                          </span>
                        )}
                        <div className="text-[14px] font-semibold text-[#C8941A] tabular-nums min-w-[100px] text-right">
                          {fmtBRL(n.valor_total)}
                        </div>
                        {podeExpandir && (
                          <button
                            type="button"
                            onClick={() => setExpandido((p) => ({ ...p, [n.id]: !p[n.id] }))}
                            title={isExpandido ? 'Ocultar itens' : 'Ver itens da nota'}
                            className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md border border-[#3D2314]/15 text-[#3D2314]/70 hover:bg-[#3D2314]/5"
                          >
                            {isExpandido ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                            {isExpandido ? 'Ocultar' : 'Itens'}
                          </button>
                        )}
                        {/* #11a · manifestação individual (ciência/confirmar/recusar) — só enquanto pendente */}
                        {n.manifestacao === 'pendente' && n.status !== 'ignorada' && (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void manifestar(n.id, 'ciencia')}
                              disabled={!!manifestando[n.id]}
                              title="Ciência da Operação (210210): registra que você sabe da nota, sem validar ainda."
                              className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md border border-[#BA7517]/40 text-[#A77A12] font-medium hover:bg-[#FBF3E0] disabled:opacity-50"
                            >
                              {manifestando[n.id] ? <Loader2 className="animate-spin" size={11} /> : <Eye size={11} />}
                              Ciência
                            </button>
                            <button
                              type="button"
                              onClick={() => void manifestar(n.id, 'confirmacao')}
                              disabled={!!manifestando[n.id]}
                              title="Confirmação da Operação (210200): confirma que a operação da nota ocorreu."
                              className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md border border-[#3F7012]/40 text-[#3F7012] font-medium hover:bg-[#E8F4DC] disabled:opacity-50"
                            >
                              <Check size={11} />
                              Confirmar
                            </button>
                            <button
                              type="button"
                              onClick={() => void manifestar(n.id, 'desconhecimento')}
                              disabled={!!manifestando[n.id]}
                              title="Desconhecimento da Operação (210220): a nota NÃO é da sua empresa. Recusa e tira do fluxo."
                              className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md border border-[#C94544]/40 text-[#A32D2D] font-medium hover:bg-[#FCEBEB] disabled:opacity-50"
                            >
                              <Ban size={11} />
                              Recusar
                            </button>
                            <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.acao_manifestar" />
                          </div>
                        )}
                        {/* NFE-4 · nota só-resumo: puxar o XML completo (itens/duplicatas) via DF-e. */}
                        {n.status === 'resumo' && (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void solicitarXml(n.id)}
                              disabled={!!puxando[n.id]}
                              title="Puxa o XML completo (itens + duplicatas) pela distribuição DF-e. Não depende de manifestação; o XML chega no próximo ciclo (até 30 min)."
                              className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md border border-[#BA7517]/40 text-[#A77A12] font-medium hover:bg-[#FBF3E0] disabled:opacity-50"
                            >
                              {puxando[n.id] ? <Loader2 className="animate-spin" size={11} /> : <RotateCcw size={11} />}
                              Puxar XML
                            </button>
                            <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.acao_puxar_xml" />
                          </span>
                        )}
                        {n.lancado_pagar || n.status === 'lancada' ? (
                          <span className="text-[11px] px-2.5 py-1 rounded-md bg-[#E8F4DC] text-[#3F7012] font-medium">
                            ✓ Lançada
                          </span>
                        ) : n.status === 'ignorada' ? (
                          <span className="text-[11px] px-2.5 py-1 rounded-md bg-[#3D2314]/8 text-[#3D2314]/60 font-medium">
                            Recusada
                          </span>
                        ) : n.status === 'aguardando_xml' && n.situacao === 'precisa_xml' ? (
                          // Teto de tentativas estourado: a SEFAZ não liberou o XML. Peça ao fornecedor e suba (#1314).
                          <>
                            <span
                              className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-md border border-[#C94544]/40 text-[#A32D2D] font-medium bg-[#FCEBEB]"
                              title="A SEFAZ não liberou o XML depois de muitas tentativas. Peça o arquivo ao fornecedor e suba aqui — a nota completa na hora."
                            >
                              <AlertCircle size={11} />
                              Precisa de ação
                            </span>
                            <button
                              type="button"
                              onClick={() => void retentarXml(n.id)}
                              disabled={!!puxando[n.id]}
                              title="Reinicia a busca automática do XML na SEFAZ (zera as tentativas). Use quando o fornecedor já emitiu o XML ou após dar ciência — o XML chega no próximo ciclo (até 30 min)."
                              className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md border border-[#BA7517]/40 text-[#A77A12] font-medium hover:bg-[#FBF3E0] disabled:opacity-50"
                            >
                              {puxando[n.id] ? <Loader2 className="animate-spin" size={11} /> : <RotateCcw size={11} />}
                              Tentar novamente
                            </button>
                            <UploadXmlRecebidaButton companyId={empresaUnica} onDone={() => void carregar(true)} />
                          </>
                        ) : n.status === 'aguardando_xml' ? (
                          // #5920 · "Subir XML" aparece desde a PRIMEIRA tentativa que falhar (não só no teto):
                          // o XML ainda não chegou da SEFAZ, mas o usuário já pode subir o arquivo do fornecedor.
                          <span className="inline-flex items-center gap-1.5 flex-wrap">
                            <span
                              className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-md border border-[#BA7517]/30 text-[#BA7517] font-medium bg-[#FAEEDA]"
                              title={(n.xml_tentativas ?? 0) >= 1
                                ? 'O XML ainda não chegou da SEFAZ (ela libera em até 2h após a manifestação). A conta é criada sozinha quando chegar — ou suba o arquivo do fornecedor para completar agora.'
                                : 'A SEFAZ libera o XML completo em até 2h após a manifestação. A conta é criada sozinha assim que chegar.'}
                            >
                              <Loader2 className="animate-pulse" size={11} />
                              Aguardando SEFAZ
                            </span>
                            {(n.xml_tentativas ?? 0) >= 1 && (
                              <UploadXmlRecebidaButton companyId={empresaUnica} onDone={() => void carregar(true)} />
                            )}
                          </span>
                        ) : null}
                        {/* NFE-F0 · E2 · ver o XML e a DANFE (conferência) */}
                        <button
                          type="button"
                          onClick={() => void verXml(n)}
                          title="Baixar o XML desta nota"
                          className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md border border-[#3D2314]/15 text-[#3D2314]/70 hover:bg-[#3D2314]/5"
                        >
                          <FileText size={11} /> XML
                        </button>
                        {/* PART A · com XML baixado, o DANFE abre DIRETO em PDF (nova aba); sem XML, cai na consulta da SEFAZ. */}
                        <span className="inline-flex items-center gap-1">
                          {temDanfe(n) ? (
                            <button
                              type="button"
                              onClick={() => void verDanfe(n)}
                              disabled={!!abrindoDanfe[n.id]}
                              title="Abrir o DANFE desta nota em PDF (nova aba)"
                              className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md border border-[#3D2314]/15 text-[#3D2314]/70 hover:bg-[#3D2314]/5 disabled:opacity-60"
                            >
                              {abrindoDanfe[n.id] ? <Loader2 className="animate-spin" size={11} /> : <FileText size={11} />}
                              {abrindoDanfe[n.id] ? 'Abrindo…' : 'DANFE'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => verDanfeSefaz(n)}
                              title="O XML ainda não chegou. Consulta a DANFE na SEFAZ pela chave (a chave é copiada)."
                              className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-md border border-[#3D2314]/15 text-[#3D2314]/55 hover:bg-[#3D2314]/5"
                            >
                              <Eye size={11} /> DANFE (SEFAZ)
                            </button>
                          )}
                          <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.acao_danfe" />
                        </span>
                        {/* Devolver ao fornecedor: abre a NF-e de devolução pré-preenchida por esta nota (chave/fornecedor/itens). */}
                        <Link
                          href={`/dashboard/fiscal/nfe/devolucao?recebida_id=${n.id}`}
                          title="Emitir NF-e de devolução ao fornecedor (pré-preenchida por esta nota)"
                          className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-md border border-[#C8941A]/40 text-[#A77A12] font-medium hover:bg-[#FBF3E0]"
                        >
                          <RotateCcw size={11} /> Devolver
                        </Link>
                        <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.acao_devolver" />
                      </div>
                    </div>
                    {isExpandido && empresaUnica && (
                      <ItensNfeRecebida
                        nfeId={n.id}
                        companyId={empresaUnica}
                        onChange={() => void carregar(true)}
                        onConcluida={() => {
                          setExpandido((p) => ({ ...p, [n.id]: false }))
                          setToast(`✅ Nota ${n.numero ?? ''} de ${n.fornecedor ?? 'fornecedor'} concluída — agora está na aba "Concluídas".`)
                          setTimeout(() => setToast(null), 6000)
                        }}
                      />
                    )}
                  </div>
                )
              })}
              <div className="px-4 py-3 flex items-center justify-center gap-3 text-[12px] text-[#3D2314]/65">
                <span data-testid="nfe-contagem">Mostrando {lista.length} de {totalServidor}</span>
                {lista.length < totalServidor && (
                  <button type="button" onClick={() => void carregar(false, true)} disabled={carregandoMais}
                    data-testid="nfe-carregar-mais"
                    className="px-3 py-1.5 rounded-md border border-[#3D2314]/20 text-[#3D2314] hover:bg-[#3D2314]/5 disabled:opacity-60">
                    {carregandoMais ? 'Carregando…' : 'Carregar mais'}
                  </button>
                )}
                <AjudaCampo rota={AJUDA_ROTA} chave="compras.docs_recebidos.carregar_mais" />
              </div>
            </div>
          )}
        </div>

        <p className="text-[11px] text-[#3D2314]/55 mt-4">
          F1: traz só o cabeçalho/resumo da nota. F2 puxa o XML completo após a manifestação.
          O financeiro (Contas a Pagar) e o estoque são lançados ao concluir a nota — abra "Itens" e use "Concluir nota".
        </p>
      </div>
    </div>
  )
}
