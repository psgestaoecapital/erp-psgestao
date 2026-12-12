'use client'
// APROVAÇÃO CLIENTE (P&M). Jobs em 'em_aprovacao' → aprovar (→publicado) ou reprovar (→em_producao).
// Escopo por company_id (RD-45).
// RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto, 0 font-size solto), ícones lucide (0 emoji),
// confirmação do lote por modal (nada de window.confirm).
import { useEffect, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import ProofingPeca from '@/components/pm/ProofingPeca'
import { conferirPecaContraBriefing, type BriefingPeca } from '@/lib/pm/conferePeca'
import { StatusBadgePm } from '@/components/pm/StatusBadgePm'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import Link from 'next/link'
import { Check, Undo2, Link2, Search, BellRing, Copy, Mail, MessageCircle, MessageSquarePlus, Sparkles, Plug, Palette, FileText, CheckCircle2, AlertTriangle, SpellCheck, Tag, ShieldCheck, Lock, BadgeCheck, CalendarClock, Image as ImageIcon, History } from 'lucide-react'

const ROTA = '/dashboard/pm/aprovacao'
const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'
const DESTAQUE = 'var(--ps-destaque)'
const VERDE = 'var(--ps-verde)'
const VERMELHO = 'var(--ps-vermelho)'
const AMARELO = 'var(--ps-amarelo)'
const brl = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
// Data "YYYY-MM-DD" → DD/MM/YYYY sem escorregar de dia por fuso (ancora meia-noite local).
const fmtData = (d: string | null | undefined) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('pt-BR') : '')
// Dias até o prazo a partir de HOJE (ancora as duas datas à meia-noite local, mesma técnica do fmtData): negativo =
// atrasado, 0 = hoje. Sem lib de data.
const diasAtePrazo = (prazo: string) => {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0)
  return Math.round((new Date(`${prazo}T00:00:00`).getTime() - hoje.getTime()) / 86400000)
}
// Situação do prazo de aprovação (fatia d · vencimento): transforma a data-limite num rótulo falado + cor de token,
// para o gestor ver num relance quem venceu/vence e cobrar o cliente a tempo (nada de cron, nada de envio automático).
const situacaoPrazo = (prazo: string): { rotulo: string; cor: string; forte: boolean } => {
  const n = diasAtePrazo(prazo)
  if (n < 0) return { rotulo: `atrasado há ${Math.abs(n)} ${Math.abs(n) === 1 ? 'dia' : 'dias'}`, cor: VERMELHO, forte: true }
  if (n === 0) return { rotulo: 'vence hoje', cor: VERMELHO, forte: true }
  if (n === 1) return { rotulo: 'vence amanhã', cor: DESTAQUE, forte: true }
  if (n <= 3) return { rotulo: `vence em ${n} dias (até ${fmtData(prazo)})`, cor: DESTAQUE, forte: false }
  return { rotulo: `aprovar até ${fmtData(prazo)}`, cor: TEXTO, forte: false }
}
const PAGINA = 30 // jobs renderizados por vez (paginação client-side da fila de aprovação)

type Job = { id: string; titulo: string; numero: string | null; valor_job: number | null; cliente_id: string | null; data_prazo: string | null; aprovacao_prazo: string | null; briefing_id: string | null; descricao: string | null; rodada_ajuste?: number | null; contrato_id?: string | null }
// req 2100bc4f · tela 123: cada rodada da aprovação (link enviado, ajustes pedidos, aprovação) do audit log
type Rodada = { acao: string; por: string; texto: string; em: string }
// req e975cb2f + c3e03273 · lembrete automático (backend #8253 · fn_pm_aprovacao_lembrete_gerar): um job na janela do
// prazo de aprovação, com o aviso interno já gerado (notificado) e o texto pronto para o WhatsApp.
type LembreteAuto = { job_id: string; titulo: string | null; cliente_nome: string | null; prazo: string; responsavel_nome: string | null; notificado: boolean; texto_whatsapp: string | null }
// Conferência de prontidão antes do cliente (tela 131 · req 6ba6fc1f, fatia 1): confere só o cadastro do
// job (não a arte) a partir de dados já carregados — sem RPC nova e sem dado novo de cliente.
type ItemConferencia = { rotulo: string; ok: boolean }
const conferirJob = (j: Job): ItemConferencia[] => [
  { rotulo: 'Cliente', ok: !!j.cliente_id },
  { rotulo: 'Briefing', ok: !!j.briefing_id || !!(j.descricao && j.descricao.trim()) },
  { rotulo: 'Valor', ok: Number(j.valor_job ?? 0) > 0 },
  { rotulo: 'Prazo', ok: !!j.data_prazo },
]
// O que a Revisão por IA confere na peça antes de ir ao cliente (tela 131 · req 6ba6fc1f):
// contra o kit da marca e o briefing, para devolver a lista do que corrigir e cortar rodadas de alteração.
const CONFERE_IA: { Icone: typeof Palette; rotulo: string; detalhe: string }[] = [
  { Icone: Palette, rotulo: 'Logo e cores', detalhe: 'usa o logo correto e as cores do kit da marca do cliente' },
  { Icone: FileText, rotulo: 'Tipografia e texto obrigatório', detalhe: 'fontes do kit e os textos que não podem faltar (CNPJ, aviso legal, @ do perfil)' },
  { Icone: SpellCheck, rotulo: 'Ortografia', detalhe: 'erros de digitação e concordância no texto da peça' },
  { Icone: Tag, rotulo: 'Preço e condição', detalhe: 'preço, desconto e condição batem com o que foi aprovado no briefing' },
  { Icone: ImageIcon, rotulo: 'Uso de imagem', detalhe: 'direito de uso da imagem e enquadramento conforme o briefing' },
  { Icone: ShieldCheck, rotulo: 'Dados pessoais (LGPD)', detalhe: 'nenhum dado pessoal indevido aparece na peça' },
]
type Cli = { id: string; nome: string; nome_fantasia: string | null }
// req 2100bc4f · lembrete AUTOMÁTICO no vencimento do prazo (RD-42: aviso NO SISTEMA, sem custo de envio e sem cron).
// Calcula só do data_prazo já carregado se o job está com prazo VENCIDO ou VENCE HOJE, para o gestor priorizar a
// cobrança da aprovação — não dispara nada. Comparação por data local (YYYY-MM-DD), estável sem fuso.
const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const prazoAlerta = (data_prazo: string | null): 'vencido' | 'hoje' | null => {
  if (!data_prazo) return null
  const hoje = hojeISO(); const p = data_prazo.slice(0, 10)
  return p < hoje ? 'vencido' : p === hoje ? 'hoje' : null
}

export default function AprovacaoPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [jobs, setJobs] = useState<Job[]>([]); const [clientes, setClientes] = useState<Cli[]>([])
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [toast, setToast] = useState<string | null>(null)
  // Busca + paginação (RD-98 usabilidade): fila de aprovação pode encher (ex.: import em lote) e virar parede de linhas
  // iguais; a busca filtra por título/número/cliente e o "mostrar mais" rende a lista de PAGINA em PAGINA.
  const [busca, setBusca] = useState(''); const [mostrar, setMostrar] = useState(PAGINA)
  // Link de aprovação do CLIENTE (por job): guarda o link gerado por id para exibir/copiar inline (fallback se o
  // clipboard do navegador estiver bloqueado). A aprovação interna segue como registro de OK recebido por fora.
  const [links, setLinks] = useState<Record<string, string>>({})
  // Lembrete do cliente (PRIORIDADE 04/06 · fatia c): por job, abre um texto pronto (com o link de aprovação) para
  // copiar no WhatsApp ou abrir no e-mail. SEM cron e SEM envio automático — só monta e o gestor manda quando quiser.
  const [lembretes, setLembretes] = useState<Record<string, boolean>>({})
  // req e975cb2f + c3e03273 (fatia front · backend #8253): lembrete AUTOMÁTICO 1 dia útil antes do aprovacao_prazo.
  // Ao abrir a tela, fn_pm_aprovacao_lembrete_gerar gera (idempotente) o aviso interno ao responsável e devolve a lista
  // dos que estão na janela, com o texto pronto para o WhatsApp. Painel só de leitura/cópia — o envio ao cliente segue
  // pelo canal que a agência conectar (tela 111, RD-42); sem canal, a tela diz isso e o gestor copia e envia à mão.
  const [lembretesAuto, setLembretesAuto] = useState<LembreteAuto[]>([])
  const [canalMsgConectado, setCanalMsgConectado] = useState(false)
  // req 2100bc4f · tela 123: histórico das RODADAS de aprovação do cliente (várias rodadas de ajuste até aprovar),
  // lido de fn_pm_job_aprovacao_historico. Por job: undefined (fechado), 'carregando' ou a lista de rodadas.
  const [hist, setHist] = useState<Record<string, Rodada[] | 'carregando'>>({})
  // Seleção para decidir VÁRIOS jobs de uma vez (RD-99): quem recebe o OK de um lote inteiro do cliente não precisa
  // clicar job a job. A seleção é por id; "selecionar todos" marca só os VISÍVEIS (respeita busca + paginação).
  const [sel, setSel] = useState<Set<string>>(new Set())
  // Confirmação do lote por MODAL (RD-106: sem window.confirm). Guarda a decisão a confirmar.
  const [confirmLote, setConfirmLote] = useState<'aprovar' | 'reprovar' | null>(null)
  // Proofing (tela 11 · req 7d2ff506): abre a revisão da peça do job (anotação no ponto da arte, v1 × v2, trava
  // após aprovar). Front-only sobre as RPCs da #7293; o job desta fila está em_aprovacao (nunca aprovado), por isso
  // entra destravado.
  const [proofing, setProofing] = useState<Job | null>(null)
  // Revisão por IA (tela 131 · req 6ba6fc1f): a IA confere a peça contra o kit da marca e o briefing. Estado honesto
  // (RD-42): sem a credencial da IA do cliente, a revisão automática fica desligada e a tela mostra o caminho de
  // conectar — nunca um botão que não funciona. iaJob guarda o job cujo painel está aberto.
  const [iaJob, setIaJob] = useState<Job | null>(null)
  // Conferência DETERMINÍSTICA do texto da peça (tela 131 · req 6ba6fc1f, fatia 2): roda já, SEM credencial de IA e
  // SEM custo (RD-42), contra o kit da marca do cliente (termos proibidos/obrigatórios, dado pessoal) via a rota
  // /api/pm/conferir-texto. Devolve a LISTA do que corrigir, sem bloquear — é o coração do requisito e independe de a
  // IA de visão/ortografia estar conectada. confTexto: null (ainda não conferiu) ou a lista de apontamentos.
  const [confTexto, setConfTexto] = useState<{ tipo: string; mensagem: string }[] | null>(null)
  const [conferindo, setConferindo] = useState(false)
  const [avisoConf, setAvisoConf] = useState<string | null>(null)
  // Aviso da ORTOGRAFIA (fatia 2b): a revisão de escrita usa IA (custo, RD-42/RD-57) e pode estar pausada/desativada
  // pelo teto de custo da empresa — nesse caso a conferência determinística segue valendo e este aviso explica por quê.
  const [avisoOrto, setAvisoOrto] = useState<string | null>(null)
  // Aviso do BRIEFING (fatia 3): estado honesto quando o job não tem briefing para conferir contra (CEO 01/12 — todo
  // aviso diz POR QUE): a conferência contra o briefing fica de fora, só a do kit da marca vale.
  const [avisoBrief, setAvisoBrief] = useState<string | null>(null)
  // Abre o painel limpando o resultado anterior, para não mostrar a conferência de outra peça.
  const abrirIa = (j: Job) => { setConfTexto(null); setAvisoConf(null); setAvisoOrto(null); setAvisoBrief(null); setIaJob(j) }
  const fecharIa = () => { setIaJob(null); setConfTexto(null); setAvisoConf(null); setAvisoOrto(null); setAvisoBrief(null) }
  // Confere o texto da peça (descrição/legenda do job) contra o kit da marca do cliente. Estados honestos: sem cliente
  // ou sem texto, diz exatamente o que falta (regra do CEO 01/12: todo aviso diz POR QUE não deu).
  const conferirTextoDaPeca = async () => {
    const j = iaJob
    if (!j || conferindo) return
    const texto = (j.descricao ?? '').trim()
    if (!empresa || !j.cliente_id) { setConfTexto(null); setAvisoConf('Defina o cliente do job para conferir contra o kit da marca dele.'); return }
    if (!texto) { setConfTexto(null); setAvisoConf('Este job ainda não tem texto/legenda para conferir — adicione a descrição da peça.'); return }
    setConferindo(true); setAvisoConf(null); setAvisoOrto(null); setAvisoBrief(null); setConfTexto(null)
    try {
      const { data: sess } = await supabase.auth.getSession()
      const token = sess.session?.access_token
      if (!token) { setAvisoConf('Sessão expirada — entre de novo para conferir a peça.'); return }
      const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
      // Determinístico (sem custo) + ortografia (IA, fatia 2b) + briefing (fatia 3, sem custo) em paralelo. A ortografia
      // pode estar pausada/desativada pelo teto de custo — não bloqueia: a lista determinística segue valendo e o aviso
      // explica por quê (CEO 01/12). O briefing é lido direto da tabela (RLS por empresa, RD-45) — sem RPC nova.
      const briefProm = j.briefing_id
        ? supabase.from('agency_briefings').select('titulo, objetivo, publico_alvo, descricao').eq('id', j.briefing_id).maybeSingle()
        : Promise.resolve({ data: null, error: null } as { data: BriefingPeca | null; error: unknown })
      const [detRes, ortRes, briefRes] = await Promise.all([
        fetch('/api/pm/conferir-texto', { method: 'POST', headers, body: JSON.stringify({ companyId: empresa, clienteId: j.cliente_id, texto }) }),
        fetch('/api/pm/conferir-texto/ortografia', { method: 'POST', headers, body: JSON.stringify({ companyId: empresa, texto }) }),
        briefProm,
      ])
      const d = await detRes.json().catch(() => ({ ok: false }))
      if (!d?.ok) { setAvisoConf(d?.erro || 'Não consegui conferir a peça agora. Tente de novo.'); return }
      const lista = [...((d.apontamentos ?? []) as { tipo: string; mensagem: string }[])]
      const o = await ortRes.json().catch(() => ({ ok: false }))
      if (o?.ok) lista.push(...((o.apontamentos ?? []) as { tipo: string; mensagem: string }[]))
      else if (o?.aviso) setAvisoOrto(o.aviso)
      // Fatia 3: conferir a peça contra o briefing do job (determinístico, sem custo). Entra na MESMA lista do que
      // corrigir. Estado honesto quando o job não tem briefing: a conferência contra o briefing fica de fora.
      const brief = (briefRes?.data ?? null) as BriefingPeca | null
      if (!j.briefing_id || !brief) {
        setAvisoBrief('Este job não tem briefing — a conferência da peça contra o briefing fica de fora; vale só a do kit da marca.')
      } else {
        lista.push(...conferirPecaContraBriefing(texto, brief))
      }
      setConfTexto(lista)
    } catch {
      setAvisoConf('Não consegui conferir a peça agora. Tente de novo.')
    } finally {
      setConferindo(false)
    }
  }
  // Rótulo curto do tipo de apontamento, na língua do usuário.
  const rotuloApontamento = (t: string) => t === 'termo_proibido' ? 'termo' : t === 'termo_obrigatorio' ? 'falta' : t === 'dado_pessoal' ? 'dado pessoal' : t === 'preco' ? 'preço' : t === 'condicao' ? 'condição' : t === 'ortografia' ? 'escrita'
    : t === 'briefing_termo' ? 'briefing' : t === 'briefing_publico' ? 'público' : t === 'briefing_cta' ? 'ação' : t === 'briefing_prazo' ? 'período' : t === 'briefing_preco' ? 'preço do briefing' : t
  // F12 (auditoria P&M 02/12): no celular a linha tinha 6 botões e estourava a tela. As duas ações principais
  // (Link do cliente, Aprovar) ficam sempre à vista; as demais (Lembrar, Revisar peça, Revisão por IA, Reprovar)
  // entram atrás de "Mais" só no celular — no desktop (sm+) seguem todas visíveis como antes. maisAberto = ids abertos.
  const [maisAberto, setMaisAberto] = useState<Set<string>>(new Set())
  const toggleMais = (id: string) => setMaisAberto((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const [iaConectado, setIaConectado] = useState(false)
  const [iaConta, setIaConta] = useState<string | null>(null)
  // req 2100bc4f · tela 123 · fatia 2b (front): OK interno da peça ANTES do link do cliente, lendo a marca de #7766
  // (agency_jobs.aprovado_interno_em). aprovInterno guarda, por job, se já teve OK interno e quando. recursoInterno
  // diz se o banco já tem as colunas/RPC (#7766 em produção): se ainda não, a etapa some e o fluxo antigo segue
  // intacto — nunca trava o link por uma coluna que não existe (sem regressão enquanto a #7766 não entra na main).
  const [aprovInterno, setAprovInterno] = useState<Record<string, { em: string | null }>>({})
  const [recursoInterno, setRecursoInterno] = useState(false)
  // req c3e03273 (tela 11) · a rodada conta contra o escopo do fee: limite de rodadas incluídas por contrato de fee
  // (contrato_id → rodadas_incluidas). NULL = sem limite. Carregado de forma defensiva (RD-42): se a coluna/PR do
  // banco ainda não está na main, a etapa fica desligada e o resto da fila carrega normalmente.
  const [feeEscopo, setFeeEscopo] = useState<Record<string, number | null>>({})
  const [recursoFee, setRecursoFee] = useState(false)

  const carregar = async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    // Jobs primeiro; só então os clientes REFERENCIADOS por id. Buscar "todos os clientes da empresa" estourava o
    // limite padrão de 1000 linhas do PostgREST em empresas grandes (p.ex. 1374 clientes), e os jobs cujo cliente
    // ficava fora da página mostravam o nome como "—". Buscando só os ids usados (conjunto pequeno), o nome real
    // sempre aparece. RD-45: a RLS por empresa segue valendo nas duas consultas.
    const j = await supabase.from('agency_jobs')
      // RD-98 p4: não lista job com exclusão rastreável (excluido_em) — só os efetivamente em aprovação.
      .select('id, titulo, numero, valor_job, cliente_id, data_prazo, aprovacao_prazo, briefing_id, descricao')
      .eq('company_id', empresa).eq('status', 'em_aprovacao').is('excluido_em', null).order('data_prazo')
    const jobsData = (j.data ?? []) as Job[]
    const ids = Array.from(new Set(jobsData.map((x) => x.cliente_id).filter((v): v is string => !!v)))
    let clientesData: Cli[] = []
    if (ids.length) {
      const { data: cl } = await supabase.from('agency_clientes').select('id, nome, nome_fantasia').eq('company_id', empresa).in('id', ids)
      clientesData = (cl ?? []) as Cli[]
    }
    // Estado honesto do conector de Revisão por IA (RD-42): leitura pura; se a RPC não responder, fica "não conectado".
    try {
      const wi = await supabase.rpc('fn_agency_integracao_listar', { p_company_id: empresa })
      const linhas = (wi.data ?? []) as Array<{ provedor: string; conta_ref: string | null; status: string }>
      const ia = linhas.find((c) => c.provedor === 'ia_revisao' && c.status !== 'pausado')
      setIaConectado(!!ia); setIaConta(ia?.conta_ref ?? null)
      // Canal de mensagem direto ao cliente (tela 111, RD-42): hoje só por canal conectado da agência. Enquanto não há
      // provedor de mensageria, o estado honesto é "sem canal" e o lembrete é copiado/enviado à mão.
      setCanalMsgConectado(linhas.some((c) => (c.provedor === 'whatsapp' || c.provedor === 'mensageria') && c.status !== 'pausado'))
    } catch { setIaConectado(false); setIaConta(null); setCanalMsgConectado(false) }
    // Lembrete automático 1 dia útil antes do prazo (backend #8253): gera (idempotente) o aviso interno e devolve os da
    // janela. Leitura/escrita guardada pela RPC SECURITY DEFINER (valida empresa e usuário). Defensivo: se a função
    // ainda não estiver na main, o catch deixa o painel vazio e o resto da tela segue intacto (RD-42).
    try {
      const lg = await supabase.rpc('fn_pm_aprovacao_lembrete_gerar', { p_company_id: empresa })
      const lr = lg.data as { ok?: boolean; lembretes?: LembreteAuto[] } | null
      setLembretesAuto(lr?.ok ? ((lr.lembretes ?? []) as LembreteAuto[]) : [])
    } catch { setLembretesAuto([]) }
    // OK interno (fatia 2b): lê as marcas de #7766 numa consulta SEPARADA e defensiva. Se as colunas ainda não
    // existem na main (PR do banco não publicada), o erro cai no catch e a etapa fica desligada — o resto da fila
    // carrega normalmente (RD-42: sem botão que depende de um recurso que não está no ar).
    try {
      const ai = await supabase.from('agency_jobs')
        .select('id, aprovado_interno_em')
        .eq('company_id', empresa).eq('status', 'em_aprovacao').is('excluido_em', null)
      if (ai.error) throw ai.error
      const mapa: Record<string, { em: string | null }> = {}
      for (const r of (ai.data ?? []) as Array<{ id: string; aprovado_interno_em: string | null }>) mapa[r.id] = { em: r.aprovado_interno_em }
      setAprovInterno(mapa); setRecursoInterno(true)
    } catch { setAprovInterno({}); setRecursoInterno(false) }
    // req c3e03273 · rodada contra o escopo do fee: lê a rodada de ajuste + o contrato do job e, dele, o limite de
    // rodadas incluídas (rodadas_incluidas). Consulta SEPARADA e defensiva (RD-42): se a coluna do banco ainda não
    // está na main (PR não publicada), o erro cai no catch e a etapa fica desligada — o resto da fila segue normal.
    try {
      const rj = await supabase.from('agency_jobs')
        .select('id, rodada_ajuste, contrato_id')
        .eq('company_id', empresa).eq('status', 'em_aprovacao').is('excluido_em', null)
      if (rj.error) throw rj.error
      const linhasJob = (rj.data ?? []) as Array<{ id: string; rodada_ajuste: number | null; contrato_id: string | null }>
      const porJob: Record<string, { rodada: number | null; contrato: string | null }> = {}
      for (const r of linhasJob) porJob[r.id] = { rodada: r.rodada_ajuste, contrato: r.contrato_id }
      for (const jb of jobsData) { const m = porJob[jb.id]; if (m) { jb.rodada_ajuste = m.rodada; jb.contrato_id = m.contrato } }
      const contratoIds = Array.from(new Set(linhasJob.map((x) => x.contrato_id).filter((v): v is string => !!v)))
      const escopo: Record<string, number | null> = {}
      if (contratoIds.length) {
        const kc = await supabase.from('agency_contratos')
          .select('id, rodadas_incluidas')
          .eq('company_id', empresa).in('id', contratoIds)
        if (kc.error) throw kc.error
        for (const k of (kc.data ?? []) as Array<{ id: string; rodadas_incluidas: number | null }>) escopo[k.id] = k.rodadas_incluidas
      }
      setFeeEscopo(escopo); setRecursoFee(true)
    } catch { setFeeEscopo({}); setRecursoFee(false) }
    setJobs(jobsData); setClientes(clientesData); setSel(new Set()); setMostrar(PAGINA); setLoading(false)
  }
  useEffect(() => { void carregar() }, [empresa]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3000); return () => clearTimeout(t) }, [toast])
  // Nome do cliente para exibição. Sem vínculo (cliente_id nulo) → rótulo claro; vínculo que não resolve (cliente
  // ausente/removido) → aviso, para o usuário saber que há um dado a corrigir — nunca um "—" cru e ambíguo.
  const nomeCli = (id: string | null) => {
    if (!id) return 'Sem cliente vinculado'
    const c = clientes.find((x) => x.id === id)
    return c ? (c.nome_fantasia ?? c.nome) : 'Cliente não encontrado'
  }

  async function decidir(j: Job, aprovar: boolean) {
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_pm_job_mover_status', { p_job_id: j.id, p_status: aprovar ? 'publicado' : 'em_producao' })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string } | null
    // CEO 01/12: o aviso diz POR QUE não deu — nunca marcar "aprovado" quando o banco recusou.
    if (error || !r?.ok) {
      setToast(error
        ? erroAmigavel(error, 'Não foi possível atualizar o job. Tente de novo.')
        : codigoAmigavel(r?.erro, 'Não foi possível atualizar o job. Tente de novo.'))
      return
    }
    setToast(aprovar ? 'Job APROVADO · publicado.' : 'Job devolvido pra produção.'); void carregar()
  }

  // Gera (ou reaproveita) o link público de aprovação do job. O cliente abre sem login, aprova ou pede ajustes; a
  // aprovação volta aqui como "aprovado pelo cliente" (origem=cliente) e publica o job. Reaproveita o link já em tela.
  async function obterLink(j: Job): Promise<string | null> {
    if (links[j.id]) return links[j.id]
    const { data, error } = await supabase.rpc('fn_pm_job_gerar_link_aprovacao', { p_job_id: j.id })
    const r = data as { ok?: boolean; token?: string; prazo?: string | null; erro?: string } | null
    if (error || !r?.ok || !r.token) return null
    const url = `${window.location.origin}/p/aprovacao/${r.token}`
    setLinks((m) => ({ ...m, [j.id]: url }))
    // Prazo de aprovação definido no envio (fatia a): mostra na hora, sem recarregar a fila.
    if (r.prazo) setJobs((js) => js.map((x) => (x.id === j.id ? { ...x, aprovacao_prazo: r.prazo ?? x.aprovacao_prazo } : x)))
    return url
  }
  async function gerarLink(j: Job) {
    setBusy(true); const url = await obterLink(j); setBusy(false)
    if (!url) { setToast('Não foi possível gerar o link. Tente de novo.'); return }
    try { await navigator.clipboard.writeText(url); setToast('Link copiado! Envie ao cliente.') }
    catch { setToast('Link gerado — copie abaixo e envie ao cliente.') }
  }

  // req 2100bc4f · fatia 2b: dá (ou desfaz) o OK interno da peça via fn_pm_job_aprovar_interno (#7766). É a etapa
  // interna antes do link do cliente; a trava do "Link do cliente" lê a marca gravada aqui.
  async function okInterno(j: Job, aprovar: boolean) {
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_pm_job_aprovar_interno', { p_job_id: j.id, p_aprovar: aprovar })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string } | null
    // CEO 01/12: o aviso diz POR QUE não deu — nunca marcar "aprovado" quando o banco recusou.
    if (error || !r?.ok) {
      setToast(error
        ? erroAmigavel(error, 'Não foi possível registrar o OK interno. Tente de novo.')
        : codigoAmigavel(r?.erro, 'Não foi possível registrar o OK interno. Tente de novo.'))
      return
    }
    setToast(aprovar ? 'OK interno registrado — agora o link do cliente está liberado.' : 'OK interno desfeito — revise a peça antes de liberar de novo.')
    void carregar()
  }

  // Monta e abre o lembrete pronto do cliente (gera o link se ainda não houver). O texto leva o job e o link de
  // aprovação; o gestor copia para o WhatsApp ou abre no e-mail. Não dispara nada — o envio é manual.
  const textoLembrete = (j: Job, url: string) =>
    `Olá! Passando para lembrar da aprovação do job "${j.titulo}". Quando puder, é só abrir o link, conferir e aprovar — ou pedir ajustes: ${url}`
  async function lembrar(j: Job) {
    setBusy(true); const url = await obterLink(j); setBusy(false)
    if (!url) { setToast('Não foi possível preparar o lembrete. Gere o link do cliente e tente de novo.'); return }
    setLembretes((m) => ({ ...m, [j.id]: true }))
  }
  async function copiarLembrete(texto: string) {
    try { await navigator.clipboard.writeText(texto); setToast('Lembrete copiado! Cole no WhatsApp ou no e-mail do cliente.') }
    catch { setToast('Não foi possível copiar — selecione o texto do lembrete e copie manualmente.') }
  }
  // req 2100bc4f · abre/fecha o histórico de rodadas do job (carrega sob demanda, uma vez por abertura)
  async function verHistorico(j: Job) {
    if (hist[j.id]) { setHist((m) => { const n = { ...m }; delete n[j.id]; return n }); return } // já aberto → fecha
    setHist((m) => ({ ...m, [j.id]: 'carregando' }))
    const { data, error } = await supabase.rpc('fn_pm_job_aprovacao_historico', { p_job_id: j.id })
    if (error) { setToast('Não foi possível carregar o histórico. Tente de novo.'); setHist((m) => { const n = { ...m }; delete n[j.id]; return n }); return }
    setHist((m) => ({ ...m, [j.id]: (data ?? []) as Rodada[] }))
  }
  // rótulo amigável de cada rodada
  const rotuloRodada = (acao: string) =>
    acao === 'job_aprovado_cliente' ? 'Aprovado pelo cliente'
    : acao === 'job_ajustes_cliente' ? 'Ajustes pedidos pelo cliente'
    : acao === 'job_link_aprovacao_gerado' ? 'Link enviado ao cliente'
    : acao

  async function decidirLote(aprovar: boolean) {
    const alvo = jobs.filter((j) => sel.has(j.id))
    setConfirmLote(null)
    if (!alvo.length) return
    setBusy(true)
    let ok = 0
    let motivo: string | null = null
    for (const j of alvo) {
      const { data, error } = await supabase.rpc('fn_pm_job_mover_status', { p_job_id: j.id, p_status: aprovar ? 'publicado' : 'em_producao' })
      const r = data as { ok?: boolean; erro?: string } | null
      if (error || !r?.ok) {
        if (!motivo) motivo = error ? erroAmigavel(error, 'um job não pôde ser atualizado') : codigoAmigavel(r?.erro, 'um job não pôde ser atualizado')
      } else ok++
    }
    setBusy(false)
    // CEO 01/12: relata honestamente quantos entraram e o motivo do que falhou — nunca "todos aprovados" quando não foram.
    const feito = aprovar ? 'aprovados · publicados' : 'devolvidos pra produção'
    if (ok === alvo.length) setToast(`${alvo.length} job(s) ${feito}.`)
    else if (ok === 0) setToast(motivo ?? 'Não foi possível atualizar os jobs. Tente de novo.')
    else setToast(`${ok} de ${alvo.length} job(s) ${feito}. O restante não entrou: ${motivo}`)
    void carregar()
  }

  if (!empresa) {
    return (
      <PaginaPremium titulo="Aprovação do cliente" ajudaChave="pm.aprovacao.tela" subtitulo="P&M · Produção">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para ver os jobs aguardando aprovação." />
      </PaginaPremium>
    )
  }

  const termo = busca.trim().toLowerCase()
  const filtradosBase = termo
    ? jobs.filter((j) => `${j.titulo ?? ''} ${j.numero ?? ''} ${nomeCli(j.cliente_id)}`.toLowerCase().includes(termo))
    : jobs
  // Vencimento primeiro (fatia d): quem já tem prazo sobe, ordenado do mais urgente (atrasado/vence antes) ao mais
  // folgado; jobs sem prazo ficam no fim. Ordenação estável — não reordena entre iguais. Não muda a consulta ao banco.
  const chavePrazo = (j: Job) => (j.aprovacao_prazo ? diasAtePrazo(j.aprovacao_prazo) : Number.POSITIVE_INFINITY)
  const filtrados = [...filtradosBase].sort((a, b) => chavePrazo(a) - chavePrazo(b))
  const visiveis = filtrados.slice(0, mostrar)
  const restantes = filtrados.length - visiveis.length
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const todosVisiveisSel = visiveis.length > 0 && visiveis.every((j) => sel.has(j.id))
  const toggleTodos = () => setSel((s) => { const n = new Set(s); if (todosVisiveisSel) visiveis.forEach((j) => n.delete(j.id)); else visiveis.forEach((j) => n.add(j.id)); return n })
  const nLote = jobs.filter((j) => sel.has(j.id)).length
  // req 2100bc4f · lembrete no vencimento: quantos jobs estão com prazo vencido / vencem hoje (aviso no sistema).
  const nVencidos = jobs.filter((j) => prazoAlerta(j.data_prazo) === 'vencido').length
  const nHoje = jobs.filter((j) => prazoAlerta(j.data_prazo) === 'hoje').length

  return (
    <PaginaPremium
      titulo="Aprovação do cliente"
      ajudaChave="pm.aprovacao.tela"
      subtitulo="Jobs aguardando aprovação. Envie o link de aprovação para o cliente aprovar pelo celular — ou registre o OK recebido por fora: Aprovar publica; Reprovar volta pra produção."
    >
      {loading ? <div style={{ padding: 'var(--ps-space-6)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
        : jobs.length === 0 ? <EstadoVazio titulo="Nada aguardando aprovação" descricao="Quando um job for enviado para aprovação, ele aparece aqui para você aprovar (publica) ou reprovar (volta pra produção)." />
        : (
          <>
            {/* req 2100bc4f · lembrete AUTOMÁTICO no vencimento do prazo (RD-42): aviso no sistema, sem envio e sem cron.
                Só aparece quando há job com prazo vencido ou que vence hoje, para o gestor cobrar a aprovação a tempo. */}
            {(nVencidos > 0 || nHoje > 0) && (
              <div data-testid="aprovacao-prazo-aviso" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', background: 'var(--ps-fundo)', border: `1px solid ${nVencidos > 0 ? VERMELHO : AMARELO}`, borderRadius: 'var(--ps-raio-campo)', padding: '10px 12px', marginBottom: 'var(--ps-space-3)' }}>
                <CalendarClock size={16} strokeWidth={2} aria-hidden style={{ color: nVencidos > 0 ? VERMELHO : AMARELO, flexShrink: 0 }} />
                <span style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTO, fontWeight: 600 }}>
                  {nVencidos > 0 && `${nVencidos} job(s) com prazo de aprovação vencido`}
                  {nVencidos > 0 && nHoje > 0 && ' · '}
                  {nHoje > 0 && `${nHoje} vence(m) hoje`}
                  . Cobre a aprovação do cliente a tempo.
                </span>
                <AjudaCampo chave="pm.aprovacao.prazo" rota={ROTA} />
              </div>
            )}
            {/* req e975cb2f + c3e03273 · lembrete AUTOMÁTICO 1 dia útil antes do prazo (backend #8253): o aviso interno ao
                responsável já foi gerado; aqui o gestor vê quem está na janela e copia o texto pronto para o WhatsApp.
                Envio ao cliente só por canal conectado (RD-42); sem canal, a tela diz isso e o gestor envia à mão. */}
            {lembretesAuto.length > 0 && (
              <div data-testid="aprovacao-lembretes-auto" style={{ border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', background: SUPERF, padding: '12px 14px', marginBottom: 'var(--ps-space-3)', display: 'grid', gap: 'var(--ps-space-2)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <BellRing size={16} strokeWidth={2} aria-hidden style={{ color: DESTAQUE, flexShrink: 0 }} />
                  <span style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTO, fontWeight: 700 }}>Lembretes de aprovação ({lembretesAuto.length})</span>
                  <AjudaCampo chave="pm.aprovacao.lembrete" rota={ROTA} />
                </div>
                <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {canalMsgConectado
                    ? <><Plug size={13} strokeWidth={2} aria-hidden /> Canal conectado — você também pode enviar pelo canal da agência.</>
                    : <><Plug size={13} strokeWidth={2} aria-hidden /> Sem canal conectado para envio automático. Copie o texto e envie pelo seu WhatsApp. <Link href="/dashboard/pm/integracoes" style={{ color: DESTAQUE, textDecoration: 'underline' }}>Conectar um canal</Link></>}
                </div>
                {lembretesAuto.map((l) => { const s = situacaoPrazo(l.prazo); return (
                  <div key={l.job_id} data-testid={`aprovacao-lembrete-auto-${l.job_id}`} style={{ border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', background: 'var(--ps-fundo)', padding: '10px 12px', display: 'grid', gap: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTO, fontWeight: 600 }}>{l.titulo || 'Job sem título'}</span>
                      {l.cliente_nome && <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>· {l.cliente_nome}</span>}
                      <span style={{ fontSize: 'var(--ps-fs-xs)', color: s.cor, fontWeight: s.forte ? 700 : 500 }}>{s.rotulo}</span>
                      {l.notificado
                        ? <span style={{ fontSize: 'var(--ps-fs-xs)', color: VERDE, display: 'inline-flex', alignItems: 'center', gap: 4 }}><CheckCircle2 size={13} strokeWidth={2} aria-hidden /> Responsável avisado{l.responsavel_nome ? `: ${l.responsavel_nome}` : ''}</span>
                        : <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>Sem responsável para avisar</span>}
                    </div>
                    {l.texto_whatsapp && (
                      <div style={{ display: 'flex', gap: 'var(--ps-space-2)', flexWrap: 'wrap' }}>
                        <button onClick={() => void copiarLembrete(l.texto_whatsapp || '')} style={btnLink} data-testid={`aprovacao-lembrete-auto-copiar-${l.job_id}`}><Copy size={15} strokeWidth={2} aria-hidden /> Copiar texto do WhatsApp</button>
                        <a href={`https://wa.me/?text=${encodeURIComponent(l.texto_whatsapp)}`} target="_blank" rel="noreferrer" style={btnLink} data-testid={`aprovacao-lembrete-auto-whatsapp-${l.job_id}`}><MessageCircle size={15} strokeWidth={2} aria-hidden /> Abrir no WhatsApp</a>
                      </div>
                    )}
                  </div>
                )})}
              </div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-3)', marginBottom: 'var(--ps-space-3)', flexWrap: 'wrap' }}>
              <div data-ajuda="pm.aprovacao.busca" style={{ display: 'flex', alignItems: 'center', flex: 1, minWidth: 220, gap: 6 }}>
                <span style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
                  <Search size={16} strokeWidth={1.75} aria-hidden style={{ position: 'absolute', left: 10, color: TEXTM }} />
                  <input value={busca} onChange={(e) => { setBusca(e.target.value); setMostrar(PAGINA) }} placeholder="Buscar por título, número ou cliente…" style={{ ...inpBusca, paddingLeft: 32 }} data-testid="aprovacao-busca" />
                </span>
                <AjudaCampo chave="pm.aprovacao.busca" rota={ROTA} />
              </div>
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }} data-testid="aprovacao-contagem">
                {termo ? `${filtrados.length} de ${jobs.length}` : `${jobs.length} aguardando`}
              </span>
            </div>
            {filtrados.length === 0
              ? <div data-testid="aprovacao-sem-resultado"><EstadoVazio titulo={`Nenhum job com “${busca.trim()}”`} descricao="Ajuste a busca por título, número ou cliente." /></div>
              : (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-3)', marginBottom: 'var(--ps-space-2)', flexWrap: 'wrap' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-sm)', color: TEXTM, cursor: 'pointer' }}>
                      <input type="checkbox" checked={todosVisiveisSel} onChange={toggleTodos} style={{ width: 16, height: 16, accentColor: 'var(--ps-estrutura)' }} data-testid="aprovacao-sel-todos" />
                      Selecionar todos os visíveis
                      <AjudaCampo chave="pm.aprovacao.selecionar" rota={ROTA} />
                    </label>
                    {sel.size > 0 && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2)', marginLeft: 'auto', flexWrap: 'wrap' }} data-testid="aprovacao-barra-lote">
                        <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTO, fontWeight: 700 }}>{sel.size} selecionado{sel.size > 1 ? 's' : ''}</span>
                        <button disabled={busy} onClick={() => setConfirmLote('aprovar')} style={btnOk} data-testid="aprovacao-lote-aprovar"><Check size={15} strokeWidth={2} aria-hidden /> Aprovar selecionados</button>
                        <button disabled={busy} onClick={() => setConfirmLote('reprovar')} style={btnNo} data-testid="aprovacao-lote-reprovar"><Undo2 size={15} strokeWidth={2} aria-hidden /> Reprovar selecionados</button>
                        <button onClick={() => setSel(new Set())} style={btnLimpar}>Limpar</button>
                        <AjudaCampo chave="pm.aprovacao.acao_lote" rota={ROTA} />
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'grid', gap: 'var(--ps-space-2)' }}>
                    {visiveis.map((j) => (
                      <div key={j.id} style={{ background: SUPERF, border: `1px solid ${sel.has(j.id) ? DESTAQUE : BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px', display: 'flex', gap: 'var(--ps-space-3)', alignItems: 'center', flexWrap: 'wrap' }}>
                        <div data-ajuda="pm.aprovacao.selecionar" style={{ display: 'flex', alignItems: 'center' }}>
                          <input type="checkbox" checked={sel.has(j.id)} onChange={() => toggle(j.id)} style={{ width: 16, height: 16, accentColor: 'var(--ps-estrutura)' }} aria-label={`Selecionar ${j.titulo}`} data-testid={`aprovacao-sel-${j.id}`} />
                        </div>
                        <div style={{ flex: 1, minWidth: 160 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2)', flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 700, color: TEXTO }}>{j.titulo}</span>
                            {/* req 4b99c6da · vocabulário único: o selo de situação sai do StatusBadgePm (mesma fonte
                                canônica de Jobs, Briefings e Propostas). A fila só traz jobs 'em_aprovacao' (filtro da
                                consulta), que no vocabulário único aparece como "Aguardando aprovação". */}
                            <StatusBadgePm status="em_aprovacao" testId={`aprovacao-status-${j.id}`} />
                          </div>
                          {/* fatia d · vencimento visível: entrega formatada + situação do prazo de aprovação (aprovacao_prazo).
                              req 2100bc4f (da main): lembrete no vencimento do prazo de ENTREGA (data_prazo). Os dois sinais
                              coexistem — selos distintos (data-testid aprovacao-prazo vs aprovacao-prazo-alerta). */}
                          <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span>{nomeCli(j.cliente_id)} · {brl(Number(j.valor_job ?? 0))}{j.data_prazo ? ` · entrega ${fmtData(j.data_prazo)}` : ''}</span>
                            {/* req fatia d · situação falada do prazo de aprovação (atrasado/vence hoje/amanhã), cor de token */}
                            {j.aprovacao_prazo && (() => { const s = situacaoPrazo(j.aprovacao_prazo); return (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: s.cor, fontWeight: s.forte ? 700 : 600 }} data-testid={`aprovacao-prazo-${j.id}`}>
                                · {s.rotulo}<AjudaCampo chave="pm.aprovacao.prazo_aprovacao" rota={ROTA} />
                              </span>
                            ) })()}
                            {/* req c3e03273 · a rodada de aprovação conta contra o escopo do fee. Só aparece quando o
                                recurso do banco está no ar (recursoFee), o job teve ao menos 1 rodada e está ligado a um
                                contrato de fee. Com limite (rodadas_incluidas): "rodada X de Y (escopo do fee)" e, se
                                passou, aviso de que excedeu o escopo (sem cobrar — cobrança é fatia de núcleo). Sem
                                limite definido: só "rodada X (escopo do fee)". */}
                            {recursoFee && typeof j.rodada_ajuste === 'number' && j.rodada_ajuste >= 1 && j.contrato_id && j.contrato_id in feeEscopo && (() => {
                              const cid = j.contrato_id as string
                              const rod = j.rodada_ajuste as number
                              const inc = feeEscopo[cid]
                              const excedeu = typeof inc === 'number' && rod > inc
                              const rotulo = typeof inc === 'number'
                                ? `rodada ${rod} de ${inc} (escopo do fee)`
                                : `rodada ${rod} (escopo do fee)`
                              return (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: excedeu ? VERMELHO : TEXTM, fontWeight: excedeu ? 700 : 600 }} data-testid={`aprovacao-rodada-fee-${j.id}`}>
                                  · {rotulo}{excedeu ? ' — excedeu o escopo do fee' : ''}<AjudaCampo chave="pm.aprovacao.rodada_fee" rota={ROTA} />
                                </span>
                              )
                            })()}
                            {/* req 2100bc4f · lembrete no vencimento: aviso no sistema quando o prazo da aprovação venceu ou vence hoje */}
                            {prazoAlerta(j.data_prazo) && (
                              <span data-ajuda="pm.aprovacao.prazo" data-testid={`aprovacao-prazo-alerta-${j.id}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 700, color: prazoAlerta(j.data_prazo) === 'vencido' ? VERMELHO : AMARELO }}>
                                <CalendarClock size={13} strokeWidth={2} aria-hidden /> {prazoAlerta(j.data_prazo) === 'vencido' ? 'Prazo vencido' : 'Vence hoje'}
                              </span>
                            )}
                          </div>
                        </div>
                        <div style={{ flexBasis: '100%', display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2)', flexWrap: 'wrap' }} data-testid={`aprovacao-conferencia-${j.id}`}>
                          <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, fontWeight: 700, display: 'inline-flex', alignItems: 'center' }}>
                            Conferência antes do cliente
                            <AjudaCampo chave="pm.aprovacao.conferencia" rota={ROTA} />
                          </span>
                          {conferirJob(j).map((it) => (
                            <span key={it.rotulo} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)', color: it.ok ? VERDE : AMARELO, fontWeight: 600 }}>
                              {it.ok ? <CheckCircle2 size={14} strokeWidth={2} aria-hidden /> : <AlertTriangle size={14} strokeWidth={2} aria-hidden />}
                              {it.rotulo}: {it.ok ? 'ok' : 'falta'}
                            </span>
                          ))}
                        </div>
                        {/* req 2100bc4f · fatia 2b: etapa interna antes do cliente. Só aparece quando o banco de #7766
                            está no ar (recursoInterno); enquanto não está, o fluxo antigo segue sem trava. */}
                        {recursoInterno && (
                          aprovInterno[j.id]?.em ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }} data-testid={`aprovacao-ok-interno-feito-${j.id}`}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)', color: VERDE, fontWeight: 700 }}>
                                <BadgeCheck size={15} strokeWidth={2} aria-hidden /> Aprovado internamente
                              </span>
                              <button disabled={busy} onClick={() => void okInterno(j, false)} style={btnLimpar} data-testid={`aprovacao-ok-interno-desfazer-${j.id}`}>Desfazer</button>
                              <AjudaCampo chave="pm.aprovacao.ok_interno" rota={ROTA} />
                            </div>
                          ) : (
                            <div style={{ display: 'flex', alignItems: 'center' }}>
                              <button disabled={busy} onClick={() => void okInterno(j, true)} style={btnOkInterno} data-testid={`aprovacao-ok-interno-${j.id}`}><BadgeCheck size={15} strokeWidth={2} aria-hidden /> OK interno</button>
                              <AjudaCampo chave="pm.aprovacao.ok_interno" rota={ROTA} />
                            </div>
                          )
                        )}
                        {/* F12: ações principais sempre à vista (também no celular). Link do cliente só libera depois do
                            OK interno quando a etapa está ativa (trava da fatia 2b). */}
                        <div style={{ display: 'flex', alignItems: 'center' }}>
                          <button
                            disabled={busy || (recursoInterno && !aprovInterno[j.id]?.em)}
                            onClick={() => gerarLink(j)}
                            style={recursoInterno && !aprovInterno[j.id]?.em ? btnLinkTravado : btnLink}
                            title={recursoInterno && !aprovInterno[j.id]?.em ? 'Dê o OK interno antes de gerar o link do cliente.' : undefined}
                            data-testid={`aprovacao-link-${j.id}`}
                          >
                            {recursoInterno && !aprovInterno[j.id]?.em ? <Lock size={15} strokeWidth={2} aria-hidden /> : <Link2 size={15} strokeWidth={2} aria-hidden />} Link do cliente
                          </button>
                          <AjudaCampo chave="pm.aprovacao.link_cliente" rota={ROTA} />
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center' }}>
                          <button disabled={busy} onClick={() => decidir(j, true)} style={btnOk}><Check size={15} strokeWidth={2} aria-hidden /> Aprovar</button>
                          <AjudaCampo chave="pm.aprovacao.acao_aprovar" rota={ROTA} />
                        </div>
                        {/* F12: "Mais" só no celular revela as demais ações (no desktop seguem todas visíveis) */}
                        <button type="button" onClick={() => toggleMais(j.id)} className="sm:hidden" style={btnLembrar} data-testid={`aprovacao-mais-${j.id}`} aria-expanded={maisAberto.has(j.id)}>
                          {maisAberto.has(j.id) ? 'Menos' : 'Mais'}
                        </button>
                        <div className={`${maisAberto.has(j.id) ? 'flex' : 'hidden'} sm:flex`} style={{ alignItems: 'center', gap: 'var(--ps-space-2)', flexWrap: 'wrap' }} data-testid={`aprovacao-acoes-mais-${j.id}`}>
                          <span style={{ display: 'flex', alignItems: 'center' }}>
                            <button disabled={busy} onClick={() => void lembrar(j)} style={btnLembrar} data-testid={`aprovacao-lembrar-${j.id}`}><BellRing size={15} strokeWidth={2} aria-hidden /> Lembrar cliente</button>
                            <AjudaCampo chave="pm.aprovacao.lembrar" rota={ROTA} />
                          </span>
                          <span style={{ display: 'flex', alignItems: 'center' }}>
                            <button onClick={() => setProofing(j)} style={btnLembrar} data-testid={`aprovacao-proofing-${j.id}`}><MessageSquarePlus size={15} strokeWidth={2} aria-hidden /> Revisar peça</button>
                          </span>
                          <span style={{ display: 'flex', alignItems: 'center' }}>
                            <button onClick={() => abrirIa(j)} style={btnLembrar} data-testid={`aprovacao-ia-${j.id}`}><Sparkles size={15} strokeWidth={2} aria-hidden /> Revisão por IA</button>
                            <AjudaCampo chave="pm.aprovacao.ia_revisao" rota={ROTA} />
                          </span>
                          <span style={{ display: 'flex', alignItems: 'center' }}>
                            <button onClick={() => void verHistorico(j)} style={btnLembrar} data-testid={`aprovacao-historico-${j.id}`} aria-expanded={!!hist[j.id]}><History size={15} strokeWidth={2} aria-hidden /> Histórico</button>
                            <AjudaCampo chave="pm.aprovacao.historico" rota={ROTA} />
                          </span>
                          <span style={{ display: 'flex', alignItems: 'center' }}>
                            <button disabled={busy} onClick={() => decidir(j, false)} style={btnNo}><Undo2 size={15} strokeWidth={2} aria-hidden /> Reprovar</button>
                            <AjudaCampo chave="pm.aprovacao.acao_reprovar" rota={ROTA} />
                          </span>
                        </div>
                        {links[j.id] && (
                          <div style={{ flexBasis: '100%', background: 'var(--ps-fundo)', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px', fontSize: 'var(--ps-fs-xs)', color: TEXTO, wordBreak: 'break-all' }}>
                            Link do cliente: <a href={links[j.id]} target="_blank" rel="noreferrer" style={{ color: DESTAQUE, fontWeight: 600 }}>{links[j.id]}</a>
                          </div>
                        )}
                        {lembretes[j.id] && links[j.id] && (
                          <div style={{ flexBasis: '100%', background: 'var(--ps-fundo)', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '10px 12px', display: 'grid', gap: 'var(--ps-space-2)' }} data-testid={`aprovacao-lembrete-${j.id}`}>
                            <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, fontWeight: 700 }}>Lembrete pronto para o cliente</div>
                            <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTO, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{textoLembrete(j, links[j.id])}</div>
                            <div style={{ display: 'flex', gap: 'var(--ps-space-2)', flexWrap: 'wrap' }}>
                              <button onClick={() => void copiarLembrete(textoLembrete(j, links[j.id]))} style={btnLink} data-testid={`aprovacao-lembrete-copiar-${j.id}`}><Copy size={15} strokeWidth={2} aria-hidden /> Copiar lembrete</button>
                              {/* Abrir no WhatsApp: wa.me text-share oficial (sem número) abre o WhatsApp com o lembrete pronto
                                  e o gestor escolhe o contato do cliente — "copiar ou abrir" sem copiar/colar à mão (fatia c). */}
                              <a href={`https://wa.me/?text=${encodeURIComponent(textoLembrete(j, links[j.id]))}`} target="_blank" rel="noreferrer" style={btnLink} data-testid={`aprovacao-lembrete-whatsapp-${j.id}`}><MessageCircle size={15} strokeWidth={2} aria-hidden /> Abrir no WhatsApp</a>
                              <a href={`mailto:?subject=${encodeURIComponent(`Aprovação do job ${j.titulo}`)}&body=${encodeURIComponent(textoLembrete(j, links[j.id]))}`} style={btnLink} data-testid={`aprovacao-lembrete-email-${j.id}`}><Mail size={15} strokeWidth={2} aria-hidden /> Abrir e-mail</a>
                              <button onClick={() => setLembretes((m) => ({ ...m, [j.id]: false }))} style={btnLimpar}>Fechar</button>
                            </div>
                          </div>
                        )}
                        {hist[j.id] && (
                          <div style={{ flexBasis: '100%', background: 'var(--ps-fundo)', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '10px 12px', display: 'grid', gap: 'var(--ps-space-2)' }} data-testid={`aprovacao-historico-painel-${j.id}`}>
                            <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, fontWeight: 700 }}>Histórico de rodadas</div>
                            {hist[j.id] === 'carregando'
                              ? <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM }}>Carregando…</div>
                              : (hist[j.id] as Rodada[]).length === 0
                                ? <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM }}>Ainda sem rodadas registradas — gere o link e envie ao cliente.</div>
                                : (hist[j.id] as Rodada[]).map((r, i) => (
                                    <div key={i} style={{ display: 'grid', gap: 2, borderLeft: `2px solid ${BORDA}`, paddingLeft: 10 }}>
                                      <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTO, fontWeight: 600 }}>{rotuloRodada(r.acao)}{r.por ? ` · ${r.por}` : ''}</div>
                                      {r.texto && <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTO, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{r.texto}</div>}
                                      <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>{new Date(r.em).toLocaleString('pt-BR')}</div>
                                    </div>
                                  ))}
                            <div><button onClick={() => void verHistorico(j)} style={btnLimpar}>Fechar</button></div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}
            {restantes > 0 && (
              <div style={{ textAlign: 'center', marginTop: 'var(--ps-space-3)' }}>
                <button onClick={() => setMostrar((m) => m + PAGINA)} style={btnMais} data-testid="aprovacao-mais">Mostrar mais ({restantes} restante{restantes > 1 ? 's' : ''})</button>
              </div>
            )}
          </>
        )}

      {confirmLote && (
        <div role="dialog" aria-modal="true" aria-label="Confirmar decisão em lote" style={overlay} onClick={() => setConfirmLote(null)}>
          <div style={modal} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: 0, color: TEXTO }}>{confirmLote === 'aprovar' ? 'Aprovar' : 'Reprovar'} {nLote} job{nLote > 1 ? 's' : ''}?</h3>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '8px 0 0' }}>
              {confirmLote === 'aprovar' ? 'Aprovar publica cada um dos jobs selecionados.' : 'Reprovar devolve cada um dos jobs selecionados pra produção.'}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)', marginTop: 'var(--ps-space-4)' }}>
              <button onClick={() => setConfirmLote(null)} style={btnLimpar}>Cancelar</button>
              <button onClick={() => void decidirLote(confirmLote === 'aprovar')} style={confirmLote === 'aprovar' ? btnOk : btnNo}>
                {confirmLote === 'aprovar' ? <Check size={15} strokeWidth={2} aria-hidden /> : <Undo2 size={15} strokeWidth={2} aria-hidden />} Confirmar
              </button>
            </div>
          </div>
        </div>
      )}
      {proofing && (
        <ProofingPeca
          jobId={proofing.id}
          jobTitulo={proofing.titulo}
          aprovadoCliente={false}
          onClose={() => setProofing(null)}
          onToast={(m) => setToast(m)}
        />
      )}
      {iaJob && (
        <div role="dialog" aria-modal="true" aria-label="Revisão por IA" style={overlay} onClick={fecharIa}>
          <div style={modal} onClick={(e) => e.stopPropagation()} data-testid="aprovacao-ia-painel">
            <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: 0, color: TEXTO }}>
              <Sparkles size={18} strokeWidth={1.75} aria-hidden /> Revisão por IA
            </h3>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '8px 0 0' }}>
              Peça: <strong style={{ color: TEXTO }}>{iaJob.titulo}</strong>
            </p>
            {/* O que a IA confere contra o kit da marca e o briefing: deixa claro o valor antes mesmo de conectar. */}
            <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, textTransform: 'uppercase', letterSpacing: 0.4, fontWeight: 700, margin: 'var(--ps-space-3) 0 0' }}>O que a IA confere na peça</p>
            <ul style={{ margin: 'var(--ps-space-2) 0 0', padding: 0, listStyle: 'none', display: 'grid', gap: 'var(--ps-space-2)' }}>
              {CONFERE_IA.map(({ Icone, rotulo, detalhe }) => (
                <li key={rotulo} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 'var(--ps-fs-sm)', color: TEXTO }}>
                  <Icone size={15} strokeWidth={1.75} aria-hidden style={{ color: DESTAQUE, flexShrink: 0, marginTop: 2 }} />
                  <span><strong>{rotulo}</strong> — {detalhe}.</span>
                </li>
              ))}
            </ul>
            {/* Conferência do texto (tela 131 · req 6ba6fc1f, fatia 2+2b): o determinístico roda já, sem custo e sem a
                credencial do cliente — termos proibidos/obrigatórios da marca, preço/condição e dado pessoal — e a
                ortografia (IA, custo gated por aiGuardedCall) roda em paralelo quando ligada. Devolve a lista do que
                corrigir. Só a revisão por IMAGEM (logo/cores por visão) continua no caminho de conectar a IA do cliente. */}
            <div style={{ marginTop: 'var(--ps-space-4)', paddingTop: 'var(--ps-space-3)', borderTop: `1px solid ${BORDA}` }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button onClick={() => void conferirTextoDaPeca()} disabled={conferindo} style={{ ...btnLink, opacity: conferindo ? 0.6 : 1, cursor: conferindo ? 'wait' : 'pointer' }} data-testid="aprovacao-conferir-texto">
                  <SpellCheck size={15} strokeWidth={2} aria-hidden /> {conferindo ? 'Conferindo…' : 'Conferir o texto agora'}
                </button>
                <AjudaCampo chave="pm.aprovacao.ia_revisao" rota={ROTA} />
                <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>kit da marca e briefing sem custo; ortografia usa a IA (se ligada)</span>
              </div>
              {avisoConf && (
                <p style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 'var(--ps-fs-sm)', color: AMARELO, margin: 'var(--ps-space-2) 0 0' }}>
                  <AlertTriangle size={15} strokeWidth={2} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} /> <span>{avisoConf}</span>
                </p>
              )}
              {avisoOrto && (
                <p style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 'var(--ps-fs-xs)', color: TEXTM, margin: 'var(--ps-space-2) 0 0' }}>
                  <AlertTriangle size={13} strokeWidth={2} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} /> <span>Ortografia (IA): {avisoOrto}</span>
                </p>
              )}
              {avisoBrief && (
                <p style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 'var(--ps-fs-xs)', color: TEXTM, margin: 'var(--ps-space-2) 0 0' }} data-testid="aprovacao-conferir-sem-briefing">
                  <AlertTriangle size={13} strokeWidth={2} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} /> <span>{avisoBrief}</span>
                </p>
              )}
              {confTexto && (confTexto.length === 0 ? (
                <p style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-sm)', color: VERDE, margin: 'var(--ps-space-2) 0 0' }} data-testid="aprovacao-conferir-ok">
                  <CheckCircle2 size={15} strokeWidth={2} aria-hidden /> Nada a corrigir no texto contra o kit da marca{avisoBrief ? '' : ' e o briefing'}.
                </p>
              ) : (
                <ul style={{ margin: 'var(--ps-space-2) 0 0', padding: 0, listStyle: 'none', display: 'grid', gap: 'var(--ps-space-2)' }} data-testid="aprovacao-conferir-lista">
                  {confTexto.map((a, i) => (
                    <li key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 'var(--ps-fs-sm)', color: TEXTO }}>
                      <AlertTriangle size={14} strokeWidth={2} aria-hidden style={{ color: AMARELO, flexShrink: 0, marginTop: 3 }} />
                      <span><strong style={{ textTransform: 'uppercase', fontSize: 'var(--ps-fs-xs)', color: TEXTM, letterSpacing: 0.4 }}>{rotuloApontamento(a.tipo)}</strong> · {a.mensagem}</span>
                    </li>
                  ))}
                </ul>
              ))}
            </div>
            {iaConectado ? (
              <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTO, margin: 'var(--ps-space-3) 0 0' }}>
                IA de revisão conectada{iaConta ? <> (<strong>{iaConta}</strong>)</> : null}. A revisão automática desta peça entra em etapa própria.
              </p>
            ) : (
              <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: 'var(--ps-space-3) 0 0', lineHeight: 1.5 }}>
                A revisão automática por IA ainda não está ligada. Conecte a IA de revisão do cliente nas Integrações
                (a credencial é do próprio cliente, guardada com segurança — RD-42) para que ela confira cada peça antes
                de você mandar para aprovação.
              </p>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)', marginTop: 'var(--ps-space-4)', flexWrap: 'wrap' }}>
              <button onClick={fecharIa} style={btnLimpar}>Fechar</button>
              {!iaConectado && (
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                  <Link href="/dashboard/pm/integracoes" style={btnLink} data-testid="aprovacao-ia-conectar">
                    <Plug size={15} strokeWidth={2} aria-hidden /> Conectar IA de revisão
                  </Link>
                  <AjudaCampo chave="pm.aprovacao.ia_conectar" rota={ROTA} />
                </span>
              )}
            </div>
          </div>
        </div>
      )}
      {toast && <div style={toastStyle}>{toast}</div>}
    </PaginaPremium>
  )
}
const botaoBase: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '8px 14px', fontSize: 'var(--ps-fs-sm)', cursor: 'pointer', fontWeight: 700, minHeight: 42 }
const btnOk: CSSProperties = { ...botaoBase, border: `1px solid ${VERDE}`, color: VERDE }
const btnNo: CSSProperties = { ...botaoBase, border: `1px solid ${VERMELHO}`, color: VERMELHO, fontWeight: 600 }
const btnLink: CSSProperties = { ...botaoBase, border: `1px solid ${DESTAQUE}`, color: DESTAQUE }
// OK interno (fatia 2b): destaque em verde, mas sem preenchimento (não compete com "Aprovar").
const btnOkInterno: CSSProperties = { ...botaoBase, border: `1px solid ${VERDE}`, color: VERDE }
// Link do cliente TRAVADO (sem OK interno): visual apagado + cadeado, deixa claro por que não clica.
const btnLinkTravado: CSSProperties = { ...botaoBase, border: `1px solid ${BORDA}`, color: TEXTM, cursor: 'not-allowed' }
const btnLembrar: CSSProperties = { ...botaoBase, border: `1px solid ${BORDA}`, color: TEXTO, fontWeight: 600 }
const btnLimpar: CSSProperties = { ...botaoBase, border: `1px solid ${BORDA}`, color: TEXTM, fontWeight: 600, fontSize: 'var(--ps-fs-xs)', padding: '8px 12px' }
const btnMais: CSSProperties = { ...botaoBase, border: `1px solid ${BORDA}`, color: TEXTO, fontWeight: 600, padding: '8px 16px' }
const inpBusca: CSSProperties = { flex: 1, minWidth: 0, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '8px 12px', fontSize: 'var(--ps-fs-sm)', color: TEXTO, background: SUPERF, minHeight: 42 }
const overlay: CSSProperties = { position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-estrutura) 45%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--ps-space-4)', zIndex: 70 }
const modal: CSSProperties = { background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-5)', width: '100%', maxWidth: 'var(--ps-formulario-max)', boxShadow: 'var(--ps-sombra)' }
const toastStyle: CSSProperties = { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: 'var(--ps-estrutura)', color: 'var(--ps-contraste, var(--ps-fundo))', padding: '10px 18px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', zIndex: 80 }
