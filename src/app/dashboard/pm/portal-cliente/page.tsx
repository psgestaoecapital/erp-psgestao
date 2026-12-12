'use client'
// P&M · Portal e relatório ao cliente (tela 119) — FATIA 1 (CEO 30/11, pedido da Pdois · sugestão 5456:
// "o cliente acompanha as produções"). Antes era "em breve"; agora o portal mostra, SÓ LEITURA, os jobs do
// cliente e as peças já entregues, para ele acompanhar o andamento e o que já saiu. As próximas fatias trazem
// o acesso por link do próprio cliente e o relatório mensal.
// Saldo do fee (fatia 2): KPI do mês com o escopo contratado × produzido dos fees recorrentes, lido da RPC já
// existente da tela de Fees (fn_pm_fee_queima) — leitura pura, uma chamada, RLS por empresa.
// Leitura pura: nenhuma ação altera dado (a aprovação de job continua em /dashboard/pm/aprovacao). RLS por empresa.
// RD-106: casco PaginaPremium + FaixaKpi + TabelaPremium + EstadosTela; só tokens --ps-*; ícones lucide; sem migration.
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { LayoutDashboard, ExternalLink, Hourglass, Clock, ChevronLeft, ChevronRight, CalendarRange, MessageCircle, Users, Maximize2, X, AlertTriangle, Download, Link2, CalendarClock, Copy, Target, Save, ArrowRight } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi, type KpiBloco } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio, Esqueleto, ErroAmigavel } from '@/components/comum/EstadosTela'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'

type Job = {
  id: string
  titulo: string | null
  numero: number | null
  cliente_id: string | null
  status: string
  data_prazo: string | null
}
type Cli = { id: string; nome: string; nome_fantasia: string | null }
type PecaMin = { job_id: string; link_nuvem: string | null }
// Saldo do fee do mês (agregado da empresa): soma do escopo contratado × produzido dos fees recorrentes com limite.
type FeeSaldo = { contratado: number; criados: number; itensLimite: number; estouro: number }
// Relatório mensal (fatia 3): contratado × entregue por cliente no mês (fn_pm_portal_relatorio_mensal), leitura pura.
type RelLinha = { contrato_id: string; cliente_id: string | null; contratado: number; entregue: number; criados: number; pct: number | null; situacao: string }
type RelMensal = { ok: boolean; mes: string; totais: { contratado: number; entregue: number; criados: number; pct: number | null }; linhas: RelLinha[] }
// Meta e orçamento do cliente no mês (tela 122 · req 06d27d3a · fatia final): alvo definido pela agência por cliente/mês.
type ClienteMeta = { cliente_id: string; mes: string; meta_entregas: number | null; orcamento: number | null; observacao: string | null }

const SIT_ROTULO: Record<string, string> = {
  cumprido: 'Cumprido',
  parcial: 'Parcial',
  sem_entrega: 'Sem entrega',
  sem_escopo: 'Avulso (sem escopo)',
}

// Status que fazem sentido PARA O CLIENTE ver (o backlog interno "não iniciada" fica de fora do portal).
const CLIENTE_VISIVEL = ['em_aprovacao', 'em_producao', 'aguardando', 'publicado', 'concluida']
const ENTREGUE = ['publicado', 'concluida']

const STATUS_ROTULO: Record<string, string> = {
  em_aprovacao: 'Aguardando aprovação',
  em_producao: 'Em produção',
  aguardando: 'Aguardando',
  publicado: 'Entregue',
  concluida: 'Entregue',
}
// cor do selo pelos tokens do kit (semáforo FIXO + destaque da marca); nada cravado
function statusCor(status: string): { fundo: string; texto: string } {
  if (ENTREGUE.includes(status)) return { fundo: 'color-mix(in srgb, var(--ps-verde) 18%, var(--ps-superficie))', texto: 'var(--ps-estrutura)' }
  if (status === 'em_aprovacao') return { fundo: 'color-mix(in srgb, var(--ps-amarelo) 22%, var(--ps-superficie))', texto: 'var(--ps-estrutura)' }
  return { fundo: 'color-mix(in srgb, var(--ps-destaque) 12%, var(--ps-superficie))', texto: 'var(--ps-estrutura)' }
}

function dataCurta(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('pt-BR')
}

// Mês de referência do relatório: sempre o 1º dia, para casar com a régua do banco (date_trunc('month')).
function primeiroDiaDoMes(d: Date): Date { return new Date(d.getFullYear(), d.getMonth(), 1) }
function mesIso(d: Date): string { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01` }
function mesLongo(d: Date): string { return d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) }
// cor do selo de situação do relatório pelos tokens do kit (sem nada cravado)
function situacaoCor(sit: string): { fundo: string; texto: string } {
  if (sit === 'cumprido') return { fundo: 'color-mix(in srgb, var(--ps-verde) 18%, var(--ps-superficie))', texto: 'var(--ps-estrutura)' }
  if (sit === 'parcial') return { fundo: 'color-mix(in srgb, var(--ps-amarelo) 22%, var(--ps-superficie))', texto: 'var(--ps-estrutura)' }
  if (sit === 'sem_entrega') return { fundo: 'color-mix(in srgb, var(--ps-vermelho) 14%, var(--ps-superficie))', texto: 'var(--ps-estrutura)' }
  return { fundo: 'color-mix(in srgb, var(--ps-destaque) 12%, var(--ps-superficie))', texto: 'var(--ps-estrutura)' }
}

// Ritmo esperado do mês (tela 122 · req 06d27d3a · desvio do ritmo do mês): fração 0..1 do escopo que já deveria ter
// sido entregue POR HOJE, se a produção corresse por igual ao longo do mês. Mês encerrado → 1 (cheio); mês futuro → 0;
// mês corrente → dia de hoje ÷ dias do mês. Leitura pura; só muda qual alerta aparece, não grava nada.
function ritmoEsperadoDoMes(mesRef: Date): number {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0)
  const ini = new Date(mesRef.getFullYear(), mesRef.getMonth(), 1)
  const fim = new Date(mesRef.getFullYear(), mesRef.getMonth() + 1, 0) // último dia do mês
  if (hoje > fim) return 1
  if (hoje < ini) return 0
  return hoje.getDate() / fim.getDate()
}

// Alerta de anomalia do relatório mensal (tela 122 · req 06d27d3a): a entrega do mês foge do contratado.
// Regras (leitura pura sobre o que a RPC já devolve): escopo contratado sem nenhuma entrega (produção paga parada);
// entregue acima do contratado (escopo estourado, pode virar cobrança extra); e, no MÊS CORRENTE, entrega bem abaixo
// do RITMO esperado por hoje (desvio do ritmo do mês — pega atraso cedo, antes de virar "sem entrega" no fim do mês).
type Anomalia = { tipo: 'sem_entrega' | 'acima' | 'atrasado_ritmo'; rotulo: string }
function anomaliaLinha(l: RelLinha, ritmoEsperado?: number): Anomalia | null {
  // Só há anomalia quando existe escopo contratado (contratado>0); avulso (sem_escopo) não é anomalia.
  if (l.contratado <= 0) return null
  if (l.entregue === 0) return { tipo: 'sem_entrega', rotulo: 'Sem entrega' }
  if (l.entregue > l.contratado) return { tipo: 'acima', rotulo: 'Acima do contratado' }
  // Desvio do ritmo: só no mês corrente (ritmo entre 0 e 1). Tolerância de 30% abaixo do esperado para não alarmar à
  // toa (a entrega não é perfeitamente linear). Fora isso, está dentro do contratado e no ritmo.
  if (ritmoEsperado != null && ritmoEsperado > 0 && ritmoEsperado < 1) {
    if (l.entregue < l.contratado * ritmoEsperado * 0.7) return { tipo: 'atrasado_ritmo', rotulo: 'Atrás do ritmo' }
  }
  return null
}

// Situação da meta do cliente (tela 122 · req 06d27d3a · fatia final): compara a meta de entregas com o realizado
// (entregue no mês), reaproveitando o MESMO critério de ritmo do alerta de anomalia do relatório. Meta atingida quando
// o realizado alcança a meta; "Atrás do ritmo" quando está bem abaixo do esperado por hoje no mês corrente; senão "No ritmo".
type MetaSituacao = { tipo: 'atingida' | 'atrasado_ritmo' | 'no_ritmo'; rotulo: string }
function metaSituacao(meta: number | null, realizado: number, ritmoEsperado: number): MetaSituacao | null {
  if (meta == null || meta <= 0) return null
  if (realizado >= meta) return { tipo: 'atingida', rotulo: 'Meta atingida' }
  if (ritmoEsperado > 0 && ritmoEsperado < 1 && realizado < meta * ritmoEsperado * 0.7) {
    return { tipo: 'atrasado_ritmo', rotulo: 'Atrás do ritmo' }
  }
  return { tipo: 'no_ritmo', rotulo: 'No ritmo' }
}
// Reais, só leitura (não grava): formata o orçamento do mês. Sem valor → travessão.
function brl(v: number | null): string {
  if (v == null) return '—'
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export default function PortalClientePage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [jobs, setJobs] = useState<Job[]>([])
  const [clientes, setClientes] = useState<Cli[]>([])
  const [pecasPorJob, setPecasPorJob] = useState<Record<string, PecaMin[]>>({})
  const [feeSaldo, setFeeSaldo] = useState<FeeSaldo | null>(null)
  const [rel, setRel] = useState<RelMensal | null>(null)
  // Metas e orçamento do cliente no mês (tela 122 · req 06d27d3a · fatia final).
  const [metas, setMetas] = useState<ClienteMeta[]>([])
  const [metaCliente, setMetaCliente] = useState('')
  const [metaEntregas, setMetaEntregas] = useState('')
  const [metaOrcamento, setMetaOrcamento] = useState('')
  const [metaObs, setMetaObs] = useState('')
  const [metaBusy, setMetaBusy] = useState(false)
  const [metaMsg, setMetaMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  // Canal WhatsApp (tela 119 · req 33831b9d): estado honesto do canal de pedidos do cliente. null = ainda não lido.
  const [waConta, setWaConta] = useState<string | null>(null)
  const [waConectado, setWaConectado] = useState(false)
  // Entrada colada (RD-42, sem credencial do cliente): colar o pedido do WhatsApp e criar um rascunho de job.
  const [cliOpcoes, setCliOpcoes] = useState<Cli[]>([])
  const [waCliente, setWaCliente] = useState('')
  const [waTexto, setWaTexto] = useState('')
  const [waBusy, setWaBusy] = useState(false)
  const [waMsg, setWaMsg] = useState<{ tipo: 'ok' | 'erro' | 'aviso'; texto: string } | null>(null)
  const [mesRef, setMesRef] = useState<Date>(() => {
    // Link que se atualiza (tela 122 · req 8f8f0389): ao reabrir pelo link copiado, o relatório volta no mesmo mês
    // e relê os números atuais do banco (leitura pura). O mês vai no parâmetro ?mes=AAAA-MM-01.
    if (typeof window !== 'undefined') {
      const p = new URLSearchParams(window.location.search).get('mes')
      if (p && /^\d{4}-\d{2}-\d{2}$/.test(p)) {
        const d = new Date(`${p}T00:00:00`)
        if (!Number.isNaN(d.getTime())) return primeiroDiaDoMes(d)
      }
    }
    return primeiroDiaDoMes(new Date())
  })
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState(false)
  // Modo apresentação (tela 122 · req consolidado): mostra o consolidado dos clientes em tela cheia, limpo, para reunião.
  const [apresentacao, setApresentacao] = useState(false)
  // Ações do relatório mensal (tela 122 · req 8f8f0389): baixar em PDF, link que se atualiza e agendar envio.
  const [agendarAberto, setAgendarAberto] = useState(false)
  const [relToast, setRelToast] = useState<string | null>(null)

  const mesAtual = primeiroDiaDoMes(new Date())
  const ehMesCorrente = mesRef.getTime() >= mesAtual.getTime()

  async function carregar() {
    if (!empresa) { setCarregando(false); return }
    setCarregando(true); setErro(false)
    try {
      const j = await supabase.from('agency_jobs')
        // RD-98 p4: não lista job com exclusão rastreável (excluido_em).
        .select('id, titulo, numero, cliente_id, status, data_prazo')
        .eq('company_id', empresa).is('excluido_em', null)
        .in('status', CLIENTE_VISIVEL).order('data_prazo', { nullsFirst: false })
      if (j.error) throw j.error
      const jobsData = (j.data ?? []) as Job[]

      // Relatório mensal (contratado × entregue): leitura pura, uma chamada. Se a RPC não responder, só o relatório
      // não aparece — não derruba o resto do portal.
      let relData: RelMensal | null = null
      const rm = await supabase.rpc('fn_pm_portal_relatorio_mensal', { p_company_id: empresa, p_mes: mesIso(mesRef) })
      if (!rm.error && rm.data && (rm.data as RelMensal).ok) relData = rm.data as RelMensal

      // Metas/orçamentos do mês (leitura pura, uma chamada): se a RPC não responder, a seção só mostra o estado vazio.
      let metasData: ClienteMeta[] = []
      const mt = await supabase.rpc('fn_pm_cliente_meta_listar', { p_company_id: empresa, p_mes: mesIso(mesRef) })
      const mtr = mt.data as { ok?: boolean; itens?: ClienteMeta[] } | null
      if (!mt.error && mtr?.ok && Array.isArray(mtr.itens)) metasData = mtr.itens

      // Nomes só dos clientes REFERENCIADOS por jobs OU pelo relatório (evita estourar 1000 linhas do PostgREST).
      const idsRel = (relData?.linhas ?? []).map((l) => l.cliente_id).filter((v): v is string => !!v)
      const ids = Array.from(new Set([...jobsData.map((x) => x.cliente_id).filter((v): v is string => !!v), ...idsRel]))
      let clientesData: Cli[] = []
      if (ids.length) {
        const { data: cl } = await supabase.from('agency_clientes')
          .select('id, nome, nome_fantasia').eq('company_id', empresa).in('id', ids)
        clientesData = (cl ?? []) as Cli[]
      }

      // Peças entregues (aprovadas) pela RPC já existente da Biblioteca — leitura, RLS por empresa.
      const pmap: Record<string, PecaMin[]> = {}
      const { data: pd } = await supabase.rpc('fn_agency_biblioteca_pecas_listar', { p_company_id: empresa, p_cliente_id: null })
      const pecas = (pd && (pd as { pecas?: PecaMin[] }).pecas) || []
      for (const p of pecas as PecaMin[]) {
        if (!p.job_id) continue
        ;(pmap[p.job_id] ??= []).push(p)
      }

      // Saldo do fee do mês (fn_pm_fee_queima, uma chamada): se a RPC não responder, o KPI só não aparece —
      // não derruba o resto do portal.
      let saldo: FeeSaldo | null = null
      const fq = await supabase.rpc('fn_pm_fee_queima', { p_company_id: empresa })
      const fqr = fq.data as { ok?: boolean; fees?: { contratado: number; criados: number; n_itens_limite: number; n_estouro: number }[] } | null
      if (!fq.error && fqr?.ok && Array.isArray(fqr.fees)) {
        saldo = fqr.fees.reduce<FeeSaldo>((a, f) => ({
          contratado: a.contratado + (Number(f.contratado) || 0),
          criados: a.criados + (Number(f.criados) || 0),
          itensLimite: a.itensLimite + (Number(f.n_itens_limite) || 0),
          estouro: a.estouro + (Number(f.n_estouro) || 0),
        }), { contratado: 0, criados: 0, itensLimite: 0, estouro: 0 })
      }

      // Canal WhatsApp do cliente (leitura pura; se a RPC não responder, o cartão só mostra o estado "não conectado").
      let waOn = false; let waRef: string | null = null
      try {
        const wi = await supabase.rpc('fn_agency_integracao_listar', { p_company_id: empresa })
        const conex = (wi.data ?? []) as { provedor: string; status: string; conta_ref: string | null }[]
        const wa = conex.find((c) => c.provedor === 'whatsapp' && c.status !== 'pausado')
        if (wa) { waOn = true; waRef = wa.conta_ref ?? null }
      } catch { /* mantém o estado honesto "não conectado" */ }

      setJobs(jobsData); setClientes(clientesData); setPecasPorJob(pmap); setFeeSaldo(saldo); setRel(relData)
      setMetas(metasData)
      setWaConectado(waOn); setWaConta(waRef)
    } catch {
      setErro(true); setJobs([]); setClientes([]); setPecasPorJob({}); setFeeSaldo(null); setRel(null)
      setMetas([]); setWaConectado(false); setWaConta(null)
    } finally {
      setCarregando(false)
    }
  }
  useEffect(() => { void carregar() }, [empresa, mesRef]) // eslint-disable-line react-hooks/exhaustive-deps

  // Clientes da empresa para a "entrada colada" do WhatsApp (só depende da empresa; leitura pura, RLS por empresa).
  useEffect(() => {
    if (!empresa) { setCliOpcoes([]); return }
    void supabase.from('agency_clientes').select('id, nome, nome_fantasia')
      .eq('company_id', empresa).order('nome').limit(500)
      .then(({ data }) => setCliOpcoes((data ?? []) as Cli[]))
  }, [empresa])

  // Cria um rascunho de job a partir do pedido colado do WhatsApp. O sistema confere o saldo do fee (prévia do
  // contratado) e avisa se o pedido passa do escopo. Escrita só via insert com RLS por empresa (nunca dado de cliente real).
  async function criarRascunho() {
    if (!empresa) return
    const texto = waTexto.trim()
    if (!waCliente) { setWaMsg({ tipo: 'erro', texto: 'Escolha o cliente do pedido antes de criar o rascunho.' }); return }
    if (!texto) { setWaMsg({ tipo: 'erro', texto: 'Cole o texto do pedido recebido pelo WhatsApp.' }); return }
    setWaBusy(true); setWaMsg(null)
    try {
      // "A IA confere o saldo do fee": prévia do contratado do cliente no período antes de abrir o job.
      let avisoSaldo = ''
      const prev = await supabase.rpc('fn_pm_job_previa_contratado', { p_company_id: empresa, p_cliente_id: waCliente, p_tipo: 'social', p_servico_id: null })
      const pr = prev.data as { estouraria?: boolean; mensagem?: string } | null
      if (pr?.estouraria) avisoSaldo = ' ' + (pr.mensagem ?? 'Atenção: este pedido passa do contratado do fee no período.')

      const titulo = (texto.split('\n')[0] || 'Pedido pelo WhatsApp').slice(0, 120)
      const { error } = await supabase.from('agency_jobs').insert({
        company_id: empresa, cliente_id: waCliente, titulo,
        descricao: texto, tipo: 'social', status: 'nao_iniciada', prioridade: 'normal',
      })
      if (error) { setWaMsg({ tipo: 'erro', texto: erroAmigavel(error, 'Não foi possível criar o rascunho de job.') }); return }
      setWaTexto(''); setWaCliente('')
      setWaMsg({ tipo: avisoSaldo ? 'aviso' : 'ok', texto: 'Rascunho de job criado a partir do pedido.' + avisoSaldo })
      void carregar()
    } catch (e) {
      setWaMsg({ tipo: 'erro', texto: erroAmigavel(e, 'Não foi possível criar o rascunho de job.') })
    } finally {
      setWaBusy(false)
    }
  }

  // Prefill: ao escolher um cliente que já tem meta no mês, traz os valores gravados para edição.
  useEffect(() => {
    const m = metas.find((x) => x.cliente_id === metaCliente)
    setMetaEntregas(m?.meta_entregas != null ? String(m.meta_entregas) : '')
    setMetaOrcamento(m?.orcamento != null ? String(m.orcamento) : '')
    setMetaObs(m?.observacao ?? '')
  }, [metaCliente, metas])

  // Grava a meta e o orçamento do cliente no mês selecionado. Escrita só via RPC com guarda de empresa (SECURITY DEFINER).
  // Tudo em branco → limpa a meta do mês (RD-98: excluir visível). Nunca escreve em dado de cliente existente.
  async function salvarMeta() {
    if (!empresa) return
    if (!metaCliente) { setMetaMsg({ tipo: 'erro', texto: 'Escolha o cliente antes de salvar a meta.' }); return }
    const meta = metaEntregas.trim() === '' ? null : Math.trunc(Number(metaEntregas))
    const orc = metaOrcamento.trim() === '' ? null : Number(metaOrcamento)
    if (meta != null && (!Number.isFinite(meta) || meta < 0)) { setMetaMsg({ tipo: 'erro', texto: 'A meta de entregas precisa ser um número inteiro não negativo.' }); return }
    if (orc != null && (!Number.isFinite(orc) || orc < 0)) { setMetaMsg({ tipo: 'erro', texto: 'O orçamento precisa ser um valor não negativo.' }); return }
    setMetaBusy(true); setMetaMsg(null)
    try {
      const { data, error } = await supabase.rpc('fn_pm_cliente_meta_salvar', {
        p_company_id: empresa, p_cliente_id: metaCliente, p_mes: mesIso(mesRef),
        p_meta_entregas: meta, p_orcamento: orc, p_observacao: metaObs.trim() || null,
      })
      const r = data as { ok?: boolean; erro?: string; limpo?: boolean } | null
      if (error || !r?.ok) { setMetaMsg({ tipo: 'erro', texto: r?.erro ? `Não foi possível salvar: ${r.erro}.` : erroAmigavel(error, 'Não foi possível salvar a meta.') }); return }
      setMetaMsg({ tipo: 'ok', texto: r.limpo ? 'Meta do mês removida.' : 'Meta e orçamento salvos para o mês.' })
      void carregar()
    } catch (e) {
      setMetaMsg({ tipo: 'erro', texto: erroAmigavel(e, 'Não foi possível salvar a meta.') })
    } finally {
      setMetaBusy(false)
    }
  }

  const nomeCli = (id: string | null) => {
    if (!id) return 'Sem cliente vinculado'
    const c = clientes.find((x) => x.id === id)
    return c ? (c.nome_fantasia ?? c.nome) : 'Cliente não encontrado'
  }

  const kpis = useMemo<KpiBloco[]>(() => {
    const aprov = jobs.filter((x) => x.status === 'em_aprovacao').length
    const prod = jobs.filter((x) => x.status === 'em_producao').length
    const entr = jobs.filter((x) => ENTREGUE.includes(x.status)).length
    const itens: KpiBloco[] = [
      { rotulo: 'Aguardando aprovação', valor: String(aprov), apoio: 'peças que esperam seu aval', ajudaChave: 'pm.portal.kpi_aguardando' },
      { rotulo: 'Em produção', valor: String(prod), apoio: 'em andamento na agência', ajudaChave: 'pm.portal.kpi_producao' },
      { rotulo: 'Entregues', valor: String(entr), apoio: 'já publicadas/concluídas', ajudaChave: 'pm.portal.kpi_entregues' },
    ]
    // Saldo do fee do mês: só quando há escopo com limite contratado (fee recorrente). "produzidos de contratados".
    if (feeSaldo && feeSaldo.itensLimite > 0) {
      const restante = feeSaldo.contratado - feeSaldo.criados
      itens.push({
        rotulo: 'Saldo do fee (mês)',
        valor: String(restante),
        apoio: feeSaldo.estouro > 0
          ? `${feeSaldo.criados} de ${feeSaldo.contratado} produções · acima do contrato`
          : `${feeSaldo.criados} de ${feeSaldo.contratado} produções do escopo usadas`,
        ajudaChave: 'pm.contratos.fee_queima',
      })
    }
    return itens
  }, [jobs, feeSaldo])

  // Consolidado (roll-up) de vários clientes (tela 122): uma linha por cliente com o total de produções e a quebra por
  // situação, somando os jobs visíveis já carregados. Leitura pura; ordenado pelo volume para a visão do gestor.
  type ConsolidadoLinha = { clienteId: string; nome: string; total: number; aprov: number; prod: number; entregue: number }
  const consolidado = useMemo<ConsolidadoLinha[]>(() => {
    const porCliente = new Map<string, ConsolidadoLinha>()
    for (const j of jobs) {
      const id = j.cliente_id ?? '__sem__'
      const linha = porCliente.get(id) ?? { clienteId: id, nome: nomeCli(j.cliente_id), total: 0, aprov: 0, prod: 0, entregue: 0 }
      linha.total += 1
      if (j.status === 'em_aprovacao') linha.aprov += 1
      else if (j.status === 'em_producao') linha.prod += 1
      else if (ENTREGUE.includes(j.status)) linha.entregue += 1
      porCliente.set(id, linha)
    }
    return Array.from(porCliente.values()).sort((a, b) => b.total - a.total || a.nome.localeCompare(b.nome, 'pt-BR'))
  }, [jobs, clientes]) // eslint-disable-line react-hooks/exhaustive-deps

  const totalConsol = useMemo(() => consolidado.reduce((a, l) => a + l.total, 0), [consolidado])

  const colunasConsol: ColunaTabela<ConsolidadoLinha>[] = [
    { chave: 'cliente', titulo: 'Cliente', render: (l) => <span style={{ fontWeight: 600, color: 'var(--ps-estrutura)' }}>{l.nome}</span> },
    { chave: 'total', titulo: 'Produções', alinhar: 'centro', render: (l) => String(l.total) },
    { chave: 'aprov', titulo: 'Aguardando aprovação', alinhar: 'centro', render: (l) => (l.aprov > 0 ? String(l.aprov) : '—') },
    { chave: 'prod', titulo: 'Em produção', alinhar: 'centro', render: (l) => (l.prod > 0 ? String(l.prod) : '—') },
    { chave: 'entregue', titulo: 'Entregues', alinhar: 'centro', render: (l) => (l.entregue > 0 ? String(l.entregue) : '—') },
  ]

  const colunas: ColunaTabela<Job>[] = [
    { chave: 'cliente', titulo: 'Cliente', render: (l) => nomeCli(l.cliente_id) },
    {
      chave: 'job', titulo: 'Produção',
      render: (l) => (
        <span style={{ fontWeight: 600, color: 'var(--ps-estrutura)' }}>
          {l.numero != null ? `#${l.numero} · ` : ''}{l.titulo || 'Sem título'}
        </span>
      ),
    },
    {
      chave: 'status', titulo: 'Situação',
      render: (l) => {
        const c = statusCor(l.status)
        return (
          <span style={{ display: 'inline-block', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, padding: '2px 10px', borderRadius: 999, background: c.fundo, color: c.texto, textTransform: 'uppercase', letterSpacing: 0.3 }}>
            {STATUS_ROTULO[l.status] ?? l.status}
          </span>
        )
      },
    },
    { chave: 'prazo', titulo: 'Prazo', alinhar: 'centro', render: (l) => dataCurta(l.data_prazo) },
    {
      chave: 'pecas', titulo: 'Peças entregues', alinhar: 'centro',
      render: (l) => {
        const ps = pecasPorJob[l.id] ?? []
        if (!ps.length) return <span style={{ color: 'var(--ps-texto-suave)' }}>—</span>
        const comLink = ps.find((p) => p.link_nuvem)
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ps-estrutura)' }}>
            {ps.length}
            {comLink?.link_nuvem && (
              <a href={comLink.link_nuvem} target="_blank" rel="noopener noreferrer"
                 style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: 'var(--ps-destaque)', textDecoration: 'none', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600 }}>
                <ExternalLink size={13} aria-hidden /> abrir
              </a>
            )}
          </span>
        )
      },
    },
  ]

  // Relatório mensal: KPIs do total do mês (com "?" RD-95 nas chaves já semeadas) e tabela por cliente.
  // Ritmo esperado do mês visualizado (desvio do ritmo do mês · req 06d27d3a): recalcula quando muda o mês de ref.
  const ritmoEsperado = useMemo(() => ritmoEsperadoDoMes(mesRef), [mesRef])
  const kpisRel = useMemo<KpiBloco[]>(() => {
    if (!rel) return []
    const anomalias = rel.linhas.map((l) => anomaliaLinha(l, ritmoEsperado)).filter((a): a is Anomalia => a !== null)
    const nAnomalias = anomalias.length
    const nRitmo = anomalias.filter((a) => a.tipo === 'atrasado_ritmo').length
    return [
      { rotulo: 'Contratado', valor: String(rel.totais.contratado), apoio: 'escopo recorrente do mês', ajudaChave: 'pm.portal.relatorio_mensal_contratado' },
      { rotulo: 'Entregue', valor: String(rel.totais.entregue), apoio: 'publicados/concluídos no mês', ajudaChave: 'pm.portal.relatorio_mensal_entregue' },
      { rotulo: 'Cumprimento do mês', valor: rel.totais.pct == null ? '—' : `${rel.totais.pct}%`, apoio: 'entregue ÷ contratado', ajudaChave: 'pm.portal.relatorio_mensal_cumprimento' },
      { rotulo: 'Alerta de anomalia', valor: nAnomalias === 0 ? 'Nenhum' : String(nAnomalias), apoio: nAnomalias === 0 ? 'entrega no contratado e no ritmo' : (nRitmo > 0 ? `${nRitmo} atrás do ritmo do mês` : 'escopo sem entrega ou estourado'), ajudaChave: 'pm.portal.relatorio_anomalia' },
    ]
  }, [rel, ritmoEsperado])

  // Realizado por cliente no mês = entregue do relatório, somado por cliente (um cliente pode ter mais de um contrato).
  const realizadoPorCliente = useMemo(() => {
    const m = new Map<string, number>()
    for (const l of rel?.linhas ?? []) {
      if (!l.cliente_id) continue
      m.set(l.cliente_id, (m.get(l.cliente_id) ?? 0) + l.entregue)
    }
    return m
  }, [rel])

  // Linhas da tabela de metas: uma por cliente com meta/orçamento definidos no mês, já com o realizado e o cumprimento.
  type MetaLinha = ClienteMeta & { realizado: number; cumprimento: number | null }
  const metaLinhas = useMemo<MetaLinha[]>(() => {
    return metas
      .map((m) => {
        const realizado = realizadoPorCliente.get(m.cliente_id) ?? 0
        const cumprimento = m.meta_entregas && m.meta_entregas > 0 ? Math.round((realizado / m.meta_entregas) * 100) : null
        return { ...m, realizado, cumprimento }
      })
      .sort((a, b) => nomeCli(a.cliente_id).localeCompare(nomeCli(b.cliente_id), 'pt-BR'))
  }, [metas, realizadoPorCliente]) // eslint-disable-line react-hooks/exhaustive-deps

  const colunasMeta: ColunaTabela<MetaLinha>[] = [
    { chave: 'cliente', titulo: 'Cliente', render: (l) => <span style={{ fontWeight: 600, color: 'var(--ps-estrutura)' }}>{nomeCli(l.cliente_id)}</span> },
    { chave: 'meta', titulo: 'Meta', alinhar: 'centro', render: (l) => (l.meta_entregas != null ? String(l.meta_entregas) : '—') },
    { chave: 'realizado', titulo: 'Realizado', alinhar: 'centro', render: (l) => String(l.realizado) },
    { chave: 'cumprimento', titulo: 'Cumprimento', alinhar: 'centro', render: (l) => (l.cumprimento == null ? '—' : `${l.cumprimento}%`) },
    { chave: 'orcamento', titulo: 'Orçamento', alinhar: 'fim', render: (l) => brl(l.orcamento) },
    {
      chave: 'alerta', titulo: 'Situação', alinhar: 'centro',
      render: (l) => {
        const s = metaSituacao(l.meta_entregas, l.realizado, ritmoEsperado)
        if (!s) return <span style={{ color: 'var(--ps-texto-suave)' }}>—</span>
        const fundo = s.tipo === 'atingida'
          ? 'color-mix(in srgb, var(--ps-verde) 18%, var(--ps-superficie))'
          : s.tipo === 'atrasado_ritmo'
            ? 'color-mix(in srgb, var(--ps-vermelho) 14%, var(--ps-superficie))'
            : 'color-mix(in srgb, var(--ps-destaque) 12%, var(--ps-superficie))'
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, padding: '2px 10px', borderRadius: 999, background: fundo, color: 'var(--ps-estrutura)' }}>
            <Target size={12} strokeWidth={2} aria-hidden /> {s.rotulo}
          </span>
        )
      },
    },
  ]

  const colunasRel: ColunaTabela<RelLinha>[] = [
    { chave: 'cliente', titulo: 'Cliente', render: (l) => nomeCli(l.cliente_id) },
    { chave: 'contratado', titulo: 'Contratado', alinhar: 'centro', render: (l) => (l.contratado > 0 ? String(l.contratado) : '—') },
    { chave: 'entregue', titulo: 'Entregue', alinhar: 'centro', render: (l) => String(l.entregue) },
    { chave: 'pct', titulo: 'Cumprimento', alinhar: 'centro', render: (l) => (l.pct == null ? '—' : `${l.pct}%`) },
    {
      chave: 'anomalia', titulo: 'Alerta', alinhar: 'centro',
      render: (l) => {
        const a = anomaliaLinha(l, ritmoEsperado)
        if (!a) return <span style={{ color: 'var(--ps-texto-suave)' }}>—</span>
        const fundo = a.tipo === 'sem_entrega'
          ? 'color-mix(in srgb, var(--ps-vermelho) 14%, var(--ps-superficie))'
          : a.tipo === 'atrasado_ritmo'
            ? 'color-mix(in srgb, var(--ps-destaque) 14%, var(--ps-superficie))'
            : 'color-mix(in srgb, var(--ps-amarelo) 22%, var(--ps-superficie))'
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, padding: '2px 10px', borderRadius: 999, background: fundo, color: 'var(--ps-estrutura)' }}>
            <AlertTriangle size={12} strokeWidth={2} aria-hidden /> {a.rotulo}
          </span>
        )
      },
    },
    {
      chave: 'situacao', titulo: 'Situação',
      render: (l) => {
        const c = situacaoCor(l.situacao)
        return (
          <span style={{ display: 'inline-block', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, padding: '2px 10px', borderRadius: 999, background: c.fundo, color: c.texto, textTransform: 'uppercase', letterSpacing: 0.3 }}>
            {SIT_ROTULO[l.situacao] ?? l.situacao}
          </span>
        )
      },
    },
  ]

  // Baixar em PDF: usa a impressão do navegador (Salvar como PDF). Sem serviço externo nem custo fixo (RD-42).
  function baixarPdf() {
    if (typeof window !== 'undefined') window.print()
  }
  // Link que se atualiza: copia o endereço deste relatório no mês escolhido. Ao abrir, relê os números atuais do banco.
  async function copiarLinkVivo() {
    try {
      const url = `${window.location.origin}${window.location.pathname}?mes=${mesIso(mesRef)}`
      await navigator.clipboard.writeText(url)
      setRelToast('Link copiado. Ao abrir, o relatório mostra sempre os números atualizados deste mês.')
    } catch {
      setRelToast('Não foi possível copiar o link. Copie da barra de endereço do navegador.')
    }
  }

  const btnAcaoRel: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px',
    borderRadius: 'var(--ps-raio-2, 8px)', border: '1px solid var(--ps-borda)', background: 'var(--ps-superficie)',
    color: 'var(--ps-estrutura)', fontWeight: 600, fontSize: 'var(--ps-fs-sm, 14px)', cursor: 'pointer',
  }

  const btnMes: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32,
    borderRadius: 'var(--ps-raio-2, 8px)', border: '1px solid var(--ps-borda)', background: 'var(--ps-superficie)',
    color: 'var(--ps-estrutura)', cursor: 'pointer',
  }

  // Tabela do consolidado reusada na seção da página e no modo apresentação.
  const tabelaConsol = (
    <TabelaPremium<ConsolidadoLinha>
      colunas={colunasConsol}
      linhas={consolidado}
      chaveLinha={(l) => l.clienteId}
      vazio={
        <EstadoVazio
          titulo="Nenhuma produção para consolidar"
          descricao="Quando houver jobs em andamento ou entregues, o consolidado mostra uma linha por cliente com a quebra por situação. Comece abrindo a Produção."
          icone={<Users size={28} strokeWidth={1.75} />}
          acao={
            <Link
              href="/dashboard/producao"
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 6, height: 'var(--ps-campo-altura, 40px)',
                padding: '0 14px', borderRadius: 'var(--ps-raio-2, 8px)',
                background: 'var(--ps-destaque)', color: 'var(--ps-destaque-contraste)',
                fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, textDecoration: 'none',
              }}
            >
              Abrir a Produção<ArrowRight size={16} strokeWidth={1.75} aria-hidden />
            </Link>
          }
        />
      }
    />
  )

  return (
    <PaginaPremium titulo="Portal do cliente" subtitulo="P&M · o cliente acompanha as produções; registre aqui os pedidos recebidos pelo WhatsApp">
      {!empresa ? (
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para ver as produções do cliente." icone={<LayoutDashboard size={28} strokeWidth={1.75} />} />
      ) : erro ? (
        <ErroAmigavel aoTentar={() => void carregar()} />
      ) : (
        <>
          <FaixaKpi itens={kpis} carregando={carregando} />
          <div style={{ marginTop: 'var(--ps-space-5, 24px)' }}>
            {carregando ? (
              <Esqueleto linhas={6} />
            ) : (
              <TabelaPremium<Job>
                colunas={colunas}
                linhas={jobs}
                chaveLinha={(l) => l.id}
                vazio={
                  <EstadoVazio
                    titulo="Nenhuma produção para mostrar"
                    descricao="Quando houver jobs em produção, em aprovação ou entregues, eles aparecem aqui para o cliente acompanhar. Comece abrindo a Produção."
                    icone={<Hourglass size={28} strokeWidth={1.75} />}
                    acao={
                      <Link
                        href="/dashboard/producao"
                        style={{
                          display: 'inline-flex', alignItems: 'center', gap: 6, height: 'var(--ps-campo-altura, 40px)',
                          padding: '0 14px', borderRadius: 'var(--ps-raio-2, 8px)',
                          background: 'var(--ps-destaque)', color: 'var(--ps-destaque-contraste)',
                          fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, textDecoration: 'none',
                        }}
                      >
                        Abrir a Produção<ArrowRight size={16} strokeWidth={1.75} aria-hidden />
                      </Link>
                    }
                  />
                }
              />
            )}
          </div>

          {/* Consolidado de vários clientes + modo apresentação (tela 122) — roll-up por cliente, leitura pura */}
          <section style={{ marginTop: 'var(--ps-space-6, 32px)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--ps-space-3, 12px)', flexWrap: 'wrap', marginBottom: 'var(--ps-space-4, 16px)' }}>
              <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 8, margin: 0, fontSize: 'var(--ps-fs-lg, 18px)', fontWeight: 700, color: 'var(--ps-estrutura)' }}>
                <Users size={18} strokeWidth={1.75} aria-hidden /> Consolidado dos clientes
                <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto-suave)' }}>
                  {consolidado.length} cliente{consolidado.length === 1 ? '' : 's'} · {totalConsol} produç{totalConsol === 1 ? 'ão' : 'ões'}
                </span>
                <AjudaCampo chave="pm.portal.consolidado" rota="/dashboard/pm/portal-cliente" />
              </h2>
              <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                <button type="button" onClick={() => setApresentacao(true)} disabled={carregando || !consolidado.length}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 'var(--ps-raio-2, 8px)', border: '1px solid var(--ps-borda)', background: 'var(--ps-superficie)', color: 'var(--ps-estrutura)', fontWeight: 600, fontSize: 'var(--ps-fs-sm, 14px)', cursor: (carregando || !consolidado.length) ? 'not-allowed' : 'pointer', opacity: (carregando || !consolidado.length) ? 0.5 : 1 }}>
                  <Maximize2 size={15} aria-hidden /> Modo apresentação
                </button>
                <AjudaCampo chave="pm.portal.modo_apresentacao" rota="/dashboard/pm/portal-cliente" />
              </span>
            </div>
            {carregando ? <Esqueleto linhas={4} /> : tabelaConsol}
          </section>

          {/* Relatório mensal (contratado × entregue) — fatia 3 da tela 119 */}
          <section style={{ marginTop: 'var(--ps-space-6, 32px)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--ps-space-3, 12px)', flexWrap: 'wrap', marginBottom: 'var(--ps-space-4, 16px)' }}>
              <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 8, margin: 0, fontSize: 'var(--ps-fs-lg, 18px)', fontWeight: 700, color: 'var(--ps-estrutura)' }}>
                <CalendarRange size={18} strokeWidth={1.75} aria-hidden /> Relatório mensal
              </h2>
              {/* Ações do relatório (tela 122 · req 8f8f0389): baixar PDF, link que se atualiza e agendar envio */}
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-1, 4px)', flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                  <button type="button" style={btnAcaoRel} onClick={baixarPdf} disabled={carregando}>
                    <Download size={15} strokeWidth={2} aria-hidden /> Baixar em PDF
                  </button>
                  <AjudaCampo chave="pm.portal.relatorio_pdf" rota="/dashboard/pm/portal-cliente" />
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                  <button type="button" style={btnAcaoRel} onClick={() => void copiarLinkVivo()}>
                    <Link2 size={15} strokeWidth={2} aria-hidden /> Link que se atualiza
                  </button>
                  <AjudaCampo chave="pm.portal.relatorio_link_vivo" rota="/dashboard/pm/portal-cliente" />
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                  <button type="button" style={btnAcaoRel} onClick={() => setAgendarAberto(true)}>
                    <CalendarClock size={15} strokeWidth={2} aria-hidden /> Agendar envio
                  </button>
                  <AjudaCampo chave="pm.portal.relatorio_agendar" rota="/dashboard/pm/portal-cliente" />
                </span>
              </div>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)' }}>
                <button type="button" style={btnMes} aria-label="Mês anterior"
                        onClick={() => setMesRef((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))}>
                  <ChevronLeft size={16} aria-hidden />
                </button>
                <span style={{ minWidth: 150, textAlign: 'center', fontWeight: 600, color: 'var(--ps-estrutura)', textTransform: 'capitalize' }}>
                  {mesLongo(mesRef)}
                </span>
                <button type="button" style={{ ...btnMes, opacity: ehMesCorrente ? 0.4 : 1, cursor: ehMesCorrente ? 'not-allowed' : 'pointer' }}
                        aria-label="Próximo mês" disabled={ehMesCorrente}
                        onClick={() => { if (!ehMesCorrente) setMesRef((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1)) }}>
                  <ChevronRight size={16} aria-hidden />
                </button>
              </div>
            </div>
            <FaixaKpi itens={kpisRel} carregando={carregando} />
            <div style={{ marginTop: 'var(--ps-space-4, 16px)' }}>
              {carregando ? (
                <Esqueleto linhas={4} />
              ) : (
                <TabelaPremium<RelLinha>
                  colunas={colunasRel}
                  linhas={rel?.linhas ?? []}
                  chaveLinha={(l) => l.contrato_id}
                  vazio={
                    <EstadoVazio
                      titulo="Sem produções recorrentes neste mês"
                      descricao="O relatório mostra o contratado (escopo do fee) × o entregue de cada cliente. Use as setas para ver outros meses."
                      icone={<CalendarRange size={28} strokeWidth={1.75} />}
                    />
                  }
                />
              )}
            </div>
            {relToast && (
              <p role="status" style={{ margin: 'var(--ps-space-3, 12px) 0 0', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-verde)' }}>
                {relToast}
              </p>
            )}
          </section>

          {/* Metas e orçamento do cliente (tela 122 · req 06d27d3a · fatia final) — alvo por cliente/mês + meta × realizado */}
          <section style={{ marginTop: 'var(--ps-space-6, 32px)' }}>
            <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 8, margin: '0 0 var(--ps-space-2, 8px)', fontSize: 'var(--ps-fs-lg, 18px)', fontWeight: 700, color: 'var(--ps-estrutura)' }}>
              <Target size={18} strokeWidth={1.75} aria-hidden /> Metas e orçamento do cliente
              <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto-suave)', textTransform: 'capitalize' }}>{mesLongo(mesRef)}</span>
            </h2>
            <p style={{ margin: '0 0 var(--ps-space-4, 16px)', fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)' }}>
              Defina a meta de entregas e o orçamento combinado de cada cliente no mês selecionado acima. O acompanhamento
              compara a meta com o realizado (entregue) usando o mesmo alerta de ritmo do relatório.
            </p>

            {/* Formulário: cliente + meta + orçamento + observação (cada campo com "?" RD-95) */}
            <div style={{ display: 'grid', gap: 'var(--ps-space-3, 12px)', maxWidth: 560, marginBottom: 'var(--ps-space-5, 24px)' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-estrutura)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>Cliente da meta<AjudaCampo chave="pm.portal.meta_cliente" rota="/dashboard/pm/portal-cliente" /></span>
                <select value={metaCliente} onChange={(e) => setMetaCliente(e.target.value)} disabled={metaBusy}
                        style={{ padding: '8px 10px', borderRadius: 'var(--ps-raio-2, 8px)', border: '1px solid var(--ps-borda)', background: 'var(--ps-fundo)', color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-sm, 14px)' }}>
                  <option value="">Selecione o cliente…</option>
                  {cliOpcoes.map((c) => <option key={c.id} value={c.id}>{c.nome_fantasia ?? c.nome}</option>)}
                </select>
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--ps-space-3, 12px)' }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-estrutura)' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center' }}>Meta de entregas<AjudaCampo chave="pm.portal.meta_entregas" rota="/dashboard/pm/portal-cliente" /></span>
                  <input type="number" min={0} step={1} value={metaEntregas} onChange={(e) => setMetaEntregas(e.target.value)} disabled={metaBusy}
                         placeholder="ex.: 12"
                         style={{ padding: '8px 10px', borderRadius: 'var(--ps-raio-2, 8px)', border: '1px solid var(--ps-borda)', background: 'var(--ps-fundo)', color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-sm, 14px)' }} />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-estrutura)' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center' }}>Orçamento do mês (R$)<AjudaCampo chave="pm.portal.meta_orcamento" rota="/dashboard/pm/portal-cliente" /></span>
                  <input type="number" min={0} step="0.01" value={metaOrcamento} onChange={(e) => setMetaOrcamento(e.target.value)} disabled={metaBusy}
                         placeholder="ex.: 8000,00"
                         style={{ padding: '8px 10px', borderRadius: 'var(--ps-raio-2, 8px)', border: '1px solid var(--ps-borda)', background: 'var(--ps-fundo)', color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-sm, 14px)' }} />
                </label>
              </div>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-estrutura)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>Observação (opcional)<AjudaCampo chave="pm.portal.meta_observacao" rota="/dashboard/pm/portal-cliente" /></span>
                <input type="text" value={metaObs} onChange={(e) => setMetaObs(e.target.value)} disabled={metaBusy} maxLength={240}
                       placeholder="ex.: mês com campanha de fim de ano"
                       style={{ padding: '8px 10px', borderRadius: 'var(--ps-raio-2, 8px)', border: '1px solid var(--ps-borda)', background: 'var(--ps-fundo)', color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-sm, 14px)' }} />
              </label>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                <button type="button" onClick={() => void salvarMeta()} disabled={metaBusy}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 'var(--ps-raio-2, 8px)', border: 'none', background: 'var(--ps-destaque)', color: 'var(--ps-contraste, var(--ps-fundo))', fontWeight: 600, fontSize: 'var(--ps-fs-sm, 14px)', cursor: metaBusy ? 'wait' : 'pointer', opacity: metaBusy ? 0.6 : 1 }}>
                  <Save size={15} aria-hidden /> {metaBusy ? 'Salvando…' : 'Salvar meta e orçamento'}
                </button>
                <AjudaCampo chave="pm.portal.meta_salvar" rota="/dashboard/pm/portal-cliente" />
              </div>
              {metaMsg && (
                <p role="status" style={{ margin: 0, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: metaMsg.tipo === 'erro' ? 'var(--ps-vermelho)' : 'var(--ps-verde)' }}>
                  {metaMsg.texto}
                </p>
              )}
            </div>

            {/* Acompanhamento meta × realizado (indicadores com "?" nos títulos das colunas) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 'var(--ps-space-2, 8px)', fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)' }}>
              <span>Acompanhamento do mês</span>
              <AjudaCampo chave="pm.portal.meta_realizado" rota="/dashboard/pm/portal-cliente" />
              <AjudaCampo chave="pm.portal.meta_cumprimento" rota="/dashboard/pm/portal-cliente" />
              <AjudaCampo chave="pm.portal.meta_alerta" rota="/dashboard/pm/portal-cliente" />
            </div>
            {carregando ? (
              <Esqueleto linhas={3} />
            ) : (
              <TabelaPremium<MetaLinha>
                colunas={colunasMeta}
                linhas={metaLinhas}
                chaveLinha={(l) => l.cliente_id}
                vazio={
                  <EstadoVazio
                    titulo="Nenhuma meta definida neste mês"
                    descricao="Escolha um cliente acima e informe a meta de entregas e o orçamento do mês. O acompanhamento meta × realizado aparece aqui."
                    icone={<Target size={28} strokeWidth={1.75} />}
                  />
                }
              />
            )}
          </section>

          {/* Pedidos pelo WhatsApp (tela 119 · req 33831b9d) — entrada colada + estado honesto do canal (RD-42) */}
          <section style={{ marginTop: 'var(--ps-space-6, 32px)', padding: 'var(--ps-space-5, 24px)', borderRadius: 'var(--ps-raio-3, 12px)', border: '1px solid var(--ps-borda)', background: 'var(--ps-superficie)' }}>
            <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 8, margin: '0 0 var(--ps-space-2, 8px)', fontSize: 'var(--ps-fs-lg, 18px)', fontWeight: 700, color: 'var(--ps-estrutura)' }}>
              <MessageCircle size={18} strokeWidth={1.75} aria-hidden /> Pedidos pelo WhatsApp
            </h2>
            {/* Estado honesto do canal (RD-42): sem credencial do cliente, a entrada é colada; conectado, fica a informação. */}
            <p style={{ margin: '0 0 var(--ps-space-4, 16px)', fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)' }}>
              {waConectado
                ? <>WhatsApp do cliente conectado{waConta ? <> (<strong style={{ color: 'var(--ps-texto)' }}>{waConta}</strong>)</> : null}. Cole abaixo um pedido recebido para abrir o rascunho de job.</>
                : <>A entrada automática ainda não está ligada. Cole o pedido recebido pelo WhatsApp aqui para criar o rascunho de job — ou <Link href="/dashboard/pm/integracoes" style={{ color: 'var(--ps-destaque)', fontWeight: 600, textDecoration: 'none' }}>conecte o WhatsApp do cliente</Link> nas Integrações.</>}
            </p>

            <div style={{ display: 'grid', gap: 'var(--ps-space-3, 12px)', maxWidth: 560 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-estrutura)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>Cliente do pedido<AjudaCampo chave="pm.portal.whatsapp_cliente" rota="/dashboard/pm/portal-cliente" /></span>
                <select value={waCliente} onChange={(e) => setWaCliente(e.target.value)} disabled={waBusy}
                        style={{ padding: '8px 10px', borderRadius: 'var(--ps-raio-2, 8px)', border: '1px solid var(--ps-borda)', background: 'var(--ps-fundo)', color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-sm, 14px)' }}>
                  <option value="">Selecione o cliente…</option>
                  {cliOpcoes.map((c) => <option key={c.id} value={c.id}>{c.nome_fantasia ?? c.nome}</option>)}
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-estrutura)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>Pedido recebido (colar)<AjudaCampo chave="pm.portal.whatsapp_texto" rota="/dashboard/pm/portal-cliente" /></span>
                <textarea value={waTexto} onChange={(e) => setWaTexto(e.target.value)} disabled={waBusy} rows={4}
                          placeholder="Cole aqui o texto do pedido que o cliente mandou pelo WhatsApp…"
                          style={{ padding: '8px 10px', borderRadius: 'var(--ps-raio-2, 8px)', border: '1px solid var(--ps-borda)', background: 'var(--ps-fundo)', color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-sm, 14px)', fontFamily: 'inherit', resize: 'vertical' }} />
              </label>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                <button type="button" onClick={() => void criarRascunho()} disabled={waBusy}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 'var(--ps-raio-2, 8px)', border: 'none', background: 'var(--ps-destaque)', color: 'var(--ps-contraste, var(--ps-fundo))', fontWeight: 600, fontSize: 'var(--ps-fs-sm, 14px)', cursor: waBusy ? 'wait' : 'pointer', opacity: waBusy ? 0.6 : 1 }}>
                  <MessageCircle size={15} aria-hidden /> {waBusy ? 'Criando…' : 'Criar rascunho de job'}
                </button>
                <AjudaCampo chave="pm.portal.whatsapp_criar" rota="/dashboard/pm/portal-cliente" />
              </div>
              {waMsg && (
                <p role="status" style={{ margin: 0, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600,
                     color: waMsg.tipo === 'erro' ? 'var(--ps-vermelho)' : waMsg.tipo === 'aviso' ? 'var(--ps-destaque)' : 'var(--ps-verde)' }}>
                  {waMsg.texto}
                </p>
              )}
            </div>
          </section>

          <p style={{ marginTop: 'var(--ps-space-4, 16px)', fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Clock size={13} aria-hidden /> Em breve nesta tela: acesso do próprio cliente por link.
          </p>

          {/* Modo apresentação (tela 122): tela cheia, limpa, para mostrar o consolidado numa reunião */}
          {apresentacao && (
            <div role="dialog" aria-modal="true" aria-label="Consolidado dos clientes — modo apresentação"
                 style={{ position: 'fixed', inset: 0, zIndex: 50, background: 'var(--ps-fundo)', display: 'flex', flexDirection: 'column', padding: 'var(--ps-space-6, 32px)', overflow: 'auto' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--ps-space-3, 12px)', flexWrap: 'wrap', marginBottom: 'var(--ps-space-5, 24px)' }}>
                <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 10, margin: 0, fontSize: 'var(--ps-fs-xl, 28px)', fontWeight: 700, color: 'var(--ps-estrutura)' }}>
                  <Users size={24} strokeWidth={1.75} aria-hidden /> Consolidado dos clientes
                  <span style={{ fontSize: 'var(--ps-fs-lg, 18px)', fontWeight: 600, color: 'var(--ps-texto-suave)' }}>
                    {consolidado.length} cliente{consolidado.length === 1 ? '' : 's'} · {totalConsol} produç{totalConsol === 1 ? 'ão' : 'ões'}
                  </span>
                </h2>
                <button type="button" onClick={() => setApresentacao(false)} autoFocus
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 'var(--ps-raio-2, 8px)', border: '1px solid var(--ps-borda)', background: 'var(--ps-superficie)', color: 'var(--ps-estrutura)', fontWeight: 600, fontSize: 'var(--ps-fs-sm, 14px)', cursor: 'pointer' }}>
                  <X size={15} aria-hidden /> Sair da apresentação
                </button>
              </div>
              <div style={{ flex: 1 }}>{tabelaConsol}</div>
            </div>
          )}

          {/* Agendar envio (tela 122 · req 8f8f0389): estado honesto (RD-42). O envio automático recorrente depende de
              configuração do cliente/canal; enquanto não está ligado, a tela oferece o caminho manual que já funciona:
              baixar em PDF agora e copiar o link que se atualiza para mandar ao cliente. Sem cron novo. */}
          {agendarAberto && (
            <div role="dialog" aria-modal="true" aria-label="Agendar envio do relatório"
                 style={{ position: 'fixed', inset: 0, zIndex: 50, background: 'color-mix(in srgb, var(--ps-estrutura) 45%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--ps-space-4, 16px)' }}
                 onClick={() => setAgendarAberto(false)}>
              <div onClick={(e) => e.stopPropagation()}
                   style={{ width: '100%', maxWidth: 460, background: 'var(--ps-superficie)', borderRadius: 'var(--ps-raio-3, 12px)', border: '1px solid var(--ps-borda)', padding: 'var(--ps-space-5, 24px)', display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 'var(--ps-space-3, 12px)' }}>
                  <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 8, margin: 0, fontSize: 'var(--ps-fs-lg, 18px)', fontWeight: 700, color: 'var(--ps-estrutura)' }}>
                    <CalendarClock size={18} strokeWidth={1.75} aria-hidden /> Agendar envio
                  </h2>
                  <button type="button" onClick={() => setAgendarAberto(false)} autoFocus aria-label="Fechar"
                          style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, borderRadius: 'var(--ps-raio-2, 8px)', border: '1px solid var(--ps-borda)', background: 'var(--ps-superficie)', color: 'var(--ps-estrutura)', cursor: 'pointer' }}>
                    <X size={15} aria-hidden />
                  </button>
                </div>
                <p style={{ margin: 0, fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)', lineHeight: 1.5 }}>
                  O envio automático todo mês depende de ligar o e-mail ou o WhatsApp do cliente nas Integrações. Enquanto
                  isso não está configurado, use agora o caminho manual: baixe o relatório em PDF ou copie o link que se
                  atualiza e mande ao cliente.
                </p>
                <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', flexWrap: 'wrap' }}>
                  <button type="button" style={btnAcaoRel} onClick={() => { baixarPdf(); setAgendarAberto(false) }}>
                    <Download size={15} strokeWidth={2} aria-hidden /> Baixar em PDF
                  </button>
                  <button type="button" style={btnAcaoRel} onClick={() => { void copiarLinkVivo(); setAgendarAberto(false) }}>
                    <Copy size={15} strokeWidth={2} aria-hidden /> Copiar link que se atualiza
                  </button>
                  <Link href="/dashboard/pm/integracoes"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 'var(--ps-raio-2, 8px)', border: 'none', background: 'var(--ps-destaque)', color: 'var(--ps-contraste, var(--ps-fundo))', fontWeight: 600, fontSize: 'var(--ps-fs-sm, 14px)', textDecoration: 'none' }}>
                    <ExternalLink size={15} strokeWidth={2} aria-hidden /> Conectar canal
                  </Link>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </PaginaPremium>
  )
}
