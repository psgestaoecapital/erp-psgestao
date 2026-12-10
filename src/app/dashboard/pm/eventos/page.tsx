'use client'
// P&M · Eventos & Produções (CEO 31/10). Lista + CRUD completo (incluir/editar/excluir rastreável) sobre
// agency_eventos, por company_id (RD-45). Escrita só pelas RPCs fn_pm_evento_salvar/_excluir (guarda de empresa,
// audit_log_global, soft-delete). Passo 3 (itens/fornecedores + checklist): painel por evento sobre
// agency_evento_item/agency_evento_checklist (escrita só pelas RPCs fn_pm_evento_item_* / fn_pm_evento_checklist_*).
// "?" em todo campo/indicador/ação (RD-95). Previsto × Realizado: o realizado vem do financeiro da GE (erp_pagar)
// pelos custos vinculados ao evento (agency_evento_pagar / fn_pm_evento_resultado). Tema Espresso.
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { moedaParaNumero, numeroParaMoeda } from '@/lib/moeda-mascara'
import { parseNumBR } from '@/lib/num'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'

const ROTA = '/dashboard/pm/eventos'
// RD-106 (CEO 28/11): paleta do chrome vinda do Padrão de Tela PS no banco (tokens --ps-*, publicados pelo
// ThemeApplier a partir de fn_ui_padrao_vigente). Fundo branco é o padrão; semáforo (verde/vermelho) é FIXO.
const ESPRESSO = 'var(--ps-estrutura)'; const OFFWHITE = 'var(--ps-fundo)'; const DOURADO = 'var(--ps-destaque)'
const BORDA = 'var(--ps-borda)'; const TEXTM = 'var(--ps-texto-suave)'; const GREEN = 'var(--ps-verde)'; const RED = 'var(--ps-vermelho)'
const SUPERF = 'var(--ps-superficie)' // RD-106: superfície branca pelo token (de-hex)
const brl = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dataBR = (d: string | null) => (d ? d.split('-').reverse().join('/') : '—')

// Cores dos selos de status (semáforo RD-106): color-mix dos tokens do padrão (--ps-amarelo/destaque/verde/vermelho)
// sobre a superfície — nunca hex solto; a personalização do usuário recolore sozinha. Texto do selo fica no --ps-texto.
const CHIP_PLANEJADO = 'color-mix(in srgb, var(--ps-amarelo) 22%, var(--ps-superficie))'
const CHIP_ANDAMENTO = 'color-mix(in srgb, var(--ps-destaque) 20%, var(--ps-superficie))'
const CHIP_OK = 'color-mix(in srgb, var(--ps-verde) 22%, var(--ps-superficie))'
const CHIP_RUIM = 'color-mix(in srgb, var(--ps-vermelho) 20%, var(--ps-superficie))'
const CHIP_NEUTRO = 'color-mix(in srgb, var(--ps-texto-suave) 16%, var(--ps-superficie))'
const STATUS: { v: string; l: string; cor: string }[] = [
  { v: 'planejado', l: 'Planejado', cor: CHIP_PLANEJADO }, { v: 'confirmado', l: 'Confirmado', cor: CHIP_ANDAMENTO },
  { v: 'realizado', l: 'Realizado', cor: CHIP_OK }, { v: 'cancelado', l: 'Cancelado', cor: CHIP_RUIM },
]
const stCfg = (v: string) => STATUS.find((s) => s.v === v) ?? { v, l: v, cor: OFFWHITE }
const ITEM_STATUS: { v: string; l: string; cor: string }[] = [
  { v: 'a_contratar', l: 'A contratar', cor: CHIP_PLANEJADO }, { v: 'contratado', l: 'Contratado', cor: CHIP_ANDAMENTO },
  { v: 'entregue', l: 'Entregue', cor: CHIP_OK }, { v: 'cancelado', l: 'Cancelado', cor: CHIP_RUIM },
]
const itCfg = (v: string) => ITEM_STATUS.find((s) => s.v === v) ?? { v, l: v, cor: OFFWHITE }

type Evento = { id: string; cliente_id: string | null; contrato_id: string | null; job_id: string | null; nome: string; tipo: string | null; data_inicio: string | null; data_fim: string | null; local: string | null; status: string; orcamento_previsto: number | null; responsavel_id: string | null; observacoes: string | null }
type Cli = { id: string; nome: string }
type Pessoa = { id: string; nome: string }
type Contrato = { id: string; nome: string }
type Job = { id: string; nome: string }
type FormState = { id: string | null; nome: string; cliente_id: string; contrato_id: string; job_id: string; tipo: string; data_inicio: string; data_fim: string; local: string; status: string; orcamento_previsto: string; responsavel_id: string; observacoes: string }
const FORM_VAZIO: FormState = { id: null, nome: '', cliente_id: '', contrato_id: '', job_id: '', tipo: '', data_inicio: '', data_fim: '', local: '', status: 'planejado', orcamento_previsto: '', responsavel_id: '', observacoes: '' }

type Item = { id: string; descricao: string; categoria: string | null; fornecedor: string | null; quantidade: number; valor_unitario: number; valor_total: number; status: string; observacao: string | null; ordem: number }
type ItemForm = { id: string | null; descricao: string; categoria: string; fornecedor: string; quantidade: string; valor_unitario: string; status: string; observacao: string }
const ITEM_VAZIO: ItemForm = { id: null, descricao: '', categoria: '', fornecedor: '', quantidade: '1', valor_unitario: '', status: 'a_contratar', observacao: '' }
type Chk = { id: string; descricao: string; concluido: boolean; prazo: string | null; ordem: number }
type ChkForm = { id: string | null; descricao: string; prazo: string }
const CHK_VAZIO: ChkForm = { id: null, descricao: '', prazo: '' }

type Resultado = { previsto: number; realizado: number; saldo: number; pct: number | null }
type CustoVinc = { vinculo_id: string; lancamento_id: string; descricao: string; fornecedor: string; valor: number; valor_pago: number; status: string; data_vencimento: string | null; data_pagamento: string | null }
type CustoDisp = { lancamento_id: string; descricao: string; fornecedor: string; valor: number; status: string; data_vencimento: string | null }
const PAGAR_ST: Record<string, { l: string; cor: string }> = {
  pago: { l: 'Pago', cor: CHIP_OK }, aberto: { l: 'Em aberto', cor: CHIP_PLANEJADO }, vencido: { l: 'Vencido', cor: CHIP_RUIM },
  parcial: { l: 'Parcial', cor: CHIP_ANDAMENTO }, incluido_remessa: { l: 'Em remessa', cor: CHIP_NEUTRO },
}
const pgCfg = (v: string) => PAGAR_ST[v] ?? { l: v, cor: OFFWHITE }

export default function EventosPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [eventos, setEventos] = useState<Evento[]>([]); const [clientes, setClientes] = useState<Cli[]>([]); const [pessoas, setPessoas] = useState<Pessoa[]>([])
  const [contratos, setContratos] = useState<Contrato[]>([]); const [jobs, setJobs] = useState<Job[]>([])
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [toast, setToast] = useState<string | null>(null)
  const [form, setForm] = useState<FormState | null>(null)
  // RD-106: nada de window.prompt/confirm — o motivo de exclusão/desvinculação é pedido num modal do kit.
  const [motivoModal, setMotivoModal] = useState<{ titulo: string; aviso?: string; rotuloAcao: string; onConfirm: (motivo: string) => void } | null>(null)
  const [motivoTexto, setMotivoTexto] = useState('')
  const [fCliente, setFCliente] = useState(''); const [fStatus, setFStatus] = useState(''); const [fDe, setFDe] = useState(''); const [fAte, setFAte] = useState('')
  // painel de detalhe (itens + checklist) do evento selecionado
  const [detalhe, setDetalhe] = useState<Evento | null>(null)
  const [itens, setItens] = useState<Item[]>([]); const [checklist, setChecklist] = useState<Chk[]>([])
  const [carregandoDet, setCarregandoDet] = useState(false)
  const [itemForm, setItemForm] = useState<ItemForm | null>(null); const [chkForm, setChkForm] = useState<ChkForm | null>(null)
  // resultado previsto × realizado por evento (vem do financeiro da GE)
  const [resultados, setResultados] = useState<Record<string, Resultado>>({})
  const [custos, setCustos] = useState<CustoVinc[]>([])
  const [disponiveis, setDisponiveis] = useState<CustoDisp[]>([]); const [vincularOpen, setVincularOpen] = useState(false)
  const [buscaCusto, setBuscaCusto] = useState(''); const [carregandoDisp, setCarregandoDisp] = useState(false)

  const carregar = async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    const [e, c, u, r, ct, jb] = await Promise.all([
      supabase.from('agency_eventos').select('*').eq('company_id', empresa).is('excluido_em', null).order('data_inicio', { ascending: false, nullsFirst: false }),
      supabase.from('erp_clientes').select('id, nome_fantasia, razao_social').eq('company_id', empresa).eq('ativo', true),
      supabase.rpc('fn_usuarios_da_empresa', { p_company_id: empresa }),
      supabase.rpc('fn_pm_eventos_resultado', { p_company_id: empresa }),
      supabase.from('agency_contratos').select('id, tipo, status, data_inicio').eq('company_id', empresa).order('data_inicio', { ascending: false, nullsFirst: false }),
      supabase.from('agency_jobs').select('id, numero, titulo, status').eq('company_id', empresa).is('excluido_em', null).order('numero', { ascending: false, nullsFirst: false }),
    ])
    setEventos((e.data ?? []) as Evento[])
    setClientes(((c.data ?? []) as { id: string; nome_fantasia: string | null; razao_social: string | null }[]).map((x) => ({ id: x.id, nome: x.nome_fantasia || x.razao_social || 'cliente' })))
    setPessoas(((u.data ?? []) as { id: string; full_name: string | null; email: string }[]).map((x) => ({ id: x.id, nome: x.full_name ?? x.email })))
    setContratos(((ct.data ?? []) as { id: string; tipo: string | null; status: string | null; data_inicio: string | null }[]).map((x) => ({ id: x.id, nome: `${x.tipo || 'Contrato'}${x.data_inicio ? ` · início ${x.data_inicio}` : ''}${x.status ? ` (${x.status})` : ''}` })))
    setJobs(((jb.data ?? []) as { id: string; numero: number | null; titulo: string | null; status: string | null }[]).map((x) => ({ id: x.id, nome: `${x.numero != null ? `#${x.numero} · ` : ''}${x.titulo || 'Job'}${x.status ? ` (${x.status})` : ''}` })))
    const mapa: Record<string, Resultado> = {}
    ;((r.data ?? []) as { evento_id: string; previsto: number; realizado: number; saldo: number; pct: number | null }[]).forEach((x) => {
      mapa[x.evento_id] = { previsto: Number(x.previsto), realizado: Number(x.realizado), saldo: Number(x.saldo), pct: x.pct == null ? null : Number(x.pct) }
    })
    setResultados(mapa)
    setLoading(false)
  }
  useEffect(() => { void carregar() }, [empresa]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t) }, [toast])
  const nomeCli = (id: string | null) => clientes.find((x) => x.id === id)?.nome ?? '—'

  const filtrados = useMemo(() => eventos.filter((e) =>
    (!fCliente || e.cliente_id === fCliente) && (!fStatus || e.status === fStatus) &&
    (!fDe || (e.data_inicio ?? '') >= fDe) && (!fAte || (e.data_inicio ?? '') <= fAte)
  ), [eventos, fCliente, fStatus, fDe, fAte])

  const hoje = new Date().toISOString().slice(0, 10)
  const kpis = useMemo(() => ({
    total: filtrados.length,
    proximos: filtrados.filter((e) => ['planejado', 'confirmado'].includes(e.status) && (e.data_inicio ?? '') >= hoje).length,
    orcamento: filtrados.reduce((s, e) => s + Number(e.orcamento_previsto ?? 0), 0),
    realizado: filtrados.reduce((s, e) => s + (resultados[e.id]?.realizado ?? 0), 0),
  }), [filtrados, hoje, resultados])
  const kpiSaldo = kpis.orcamento - kpis.realizado

  function abrirNovo() { setForm({ ...FORM_VAZIO }) }
  function abrirEditar(e: Evento) {
    setForm({ id: e.id, nome: e.nome, cliente_id: e.cliente_id ?? '', contrato_id: e.contrato_id ?? '', job_id: e.job_id ?? '', tipo: e.tipo ?? '', data_inicio: e.data_inicio ?? '', data_fim: e.data_fim ?? '', local: e.local ?? '', status: e.status, orcamento_previsto: numeroParaMoeda(e.orcamento_previsto), responsavel_id: e.responsavel_id ?? '', observacoes: e.observacoes ?? '' })
  }
  async function salvar() {
    if (!empresa || !form) return
    if (!form.nome.trim()) { setToast('Informe o nome do evento.'); return }
    setBusy(true)
    const dados = {
      nome: form.nome.trim(), cliente_id: form.cliente_id || null, contrato_id: form.contrato_id || null, job_id: form.job_id || null, tipo: form.tipo || null,
      data_inicio: form.data_inicio || null, data_fim: form.data_fim || null, local: form.local || null,
      status: form.status, orcamento_previsto: moedaParaNumero(form.orcamento_previsto),
      responsavel_id: form.responsavel_id || null, observacoes: form.observacoes || null,
    }
    const { data, error } = await supabase.rpc('fn_pm_evento_salvar', { p_company_id: empresa, p_id: form.id, p_dados: dados })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(error ? erroAmigavel(error, 'Não foi possível salvar o evento. Tente de novo.') : codigoAmigavel(j?.erro, 'Não foi possível salvar o evento. Tente de novo.')); return }
    setForm(null); setToast(form.id ? 'Evento atualizado.' : 'Evento criado.'); void carregar()
  }
  function excluir(e: Evento) {
    setMotivoTexto('')
    setMotivoModal({
      titulo: `Excluir o evento "${e.nome}"?`,
      aviso: 'O motivo fica registrado na auditoria.',
      rotuloAcao: 'Excluir evento',
      onConfirm: (motivo) => void excluirConfirmado(e, motivo),
    })
  }
  async function excluirConfirmado(e: Evento, motivo: string) {
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_pm_evento_excluir', { p_id: e.id, p_motivo: motivo || null })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(error ? erroAmigavel(error, 'Não foi possível excluir o evento. Tente de novo.') : codigoAmigavel(j?.erro, 'Não foi possível excluir o evento. Tente de novo.')); return }
    setMotivoModal(null); setToast('Evento excluído (registrado na auditoria).'); void carregar()
  }

  // ---- Painel de detalhe (itens + checklist)
  async function abrirDetalhe(e: Evento) {
    setDetalhe(e); setItemForm(null); setChkForm(null); await carregarDetalhe(e.id)
  }
  async function carregarDetalhe(eventoId: string) {
    setCarregandoDet(true)
    const [i, c, pg] = await Promise.all([
      supabase.from('agency_evento_item').select('id, descricao, categoria, fornecedor, quantidade, valor_unitario, valor_total, status, observacao, ordem').eq('evento_id', eventoId).is('excluido_em', null).order('ordem', { ascending: true }).order('criado_em', { ascending: true }),
      supabase.from('agency_evento_checklist').select('id, descricao, concluido, prazo, ordem').eq('evento_id', eventoId).is('excluido_em', null).order('ordem', { ascending: true }).order('criado_em', { ascending: true }),
      supabase.rpc('fn_pm_evento_pagar_listar', { p_evento_id: eventoId }),
    ])
    setItens(((i.data ?? []) as Item[]).map((x) => ({ ...x, quantidade: Number(x.quantidade), valor_unitario: Number(x.valor_unitario), valor_total: Number(x.valor_total) })))
    setChecklist((c.data ?? []) as Chk[])
    setCustos(((pg.data ?? []) as CustoVinc[]).map((x) => ({ ...x, valor: Number(x.valor), valor_pago: Number(x.valor_pago) })))
    setCarregandoDet(false)
  }
  async function abrirVincular() {
    if (!empresa) return
    setVincularOpen(true); setCarregandoDisp(true); setBuscaCusto('')
    const { data } = await supabase.rpc('fn_pm_evento_pagar_disponiveis', { p_company_id: empresa, p_busca: null })
    setDisponiveis(((data ?? []) as CustoDisp[]).map((x) => ({ ...x, valor: Number(x.valor) })))
    setCarregandoDisp(false)
  }
  async function buscarDisponiveis(termo: string) {
    if (!empresa) return
    setBuscaCusto(termo); setCarregandoDisp(true)
    const { data } = await supabase.rpc('fn_pm_evento_pagar_disponiveis', { p_company_id: empresa, p_busca: termo || null })
    setDisponiveis(((data ?? []) as CustoDisp[]).map((x) => ({ ...x, valor: Number(x.valor) })))
    setCarregandoDisp(false)
  }
  async function vincularCusto(lancamentoId: string) {
    if (!detalhe) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_pm_evento_pagar_vincular', { p_evento_id: detalhe.id, p_lancamento_id: lancamentoId })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(error ? erroAmigavel(error, 'Não foi possível vincular o custo ao evento. Tente de novo.') : codigoAmigavel(j?.erro, 'Não foi possível vincular o custo ao evento. Tente de novo.')); return }
    setToast('Custo vinculado ao evento.'); setVincularOpen(false)
    await carregarDetalhe(detalhe.id); void carregar()
  }
  function desvincularCusto(c: CustoVinc) {
    if (!detalhe) return
    setMotivoTexto('')
    setMotivoModal({
      titulo: `Desvincular "${c.descricao}" deste evento?`,
      aviso: 'O lançamento continua intacto no financeiro. O motivo fica registrado na auditoria.',
      rotuloAcao: 'Desvincular custo',
      onConfirm: (motivo) => void desvincularConfirmado(c, motivo),
    })
  }
  async function desvincularConfirmado(c: CustoVinc, motivo: string) {
    if (!detalhe) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_pm_evento_pagar_desvincular', { p_id: c.vinculo_id, p_motivo: motivo || null })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(error ? erroAmigavel(error, 'Não foi possível desvincular o custo. Tente de novo.') : codigoAmigavel(j?.erro, 'Não foi possível desvincular o custo. Tente de novo.')); return }
    setMotivoModal(null); setToast('Custo desvinculado (registrado na auditoria).')
    await carregarDetalhe(detalhe.id); void carregar()
  }
  async function salvarItem() {
    if (!detalhe || !itemForm) return
    if (!itemForm.descricao.trim()) { setToast('Informe a descrição do item.'); return }
    setBusy(true)
    const dados = {
      descricao: itemForm.descricao.trim(), categoria: itemForm.categoria || null, fornecedor: itemForm.fornecedor || null,
      quantidade: String(parseNumBR(itemForm.quantidade) ?? 1), valor_unitario: moedaParaNumero(itemForm.valor_unitario) ?? 0, // qtd aceita vírgula e milhar BR (#5660)
      status: itemForm.status, observacao: itemForm.observacao || null,
    }
    const { data, error } = await supabase.rpc('fn_pm_evento_item_salvar', { p_evento_id: detalhe.id, p_id: itemForm.id, p_dados: dados })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(error ? erroAmigavel(error, 'Não foi possível salvar o item. Tente de novo.') : codigoAmigavel(j?.erro, 'Não foi possível salvar o item. Tente de novo.')); return }
    setItemForm(null); setToast(itemForm.id ? 'Item atualizado.' : 'Item adicionado.'); await carregarDetalhe(detalhe.id)
  }
  function excluirItem(it: Item) {
    if (!detalhe) return
    setMotivoTexto('')
    setMotivoModal({
      titulo: `Excluir o item "${it.descricao}"?`,
      aviso: 'O motivo fica registrado na auditoria.',
      rotuloAcao: 'Excluir item',
      onConfirm: (motivo) => void excluirItemConfirmado(it, motivo),
    })
  }
  async function excluirItemConfirmado(it: Item, motivo: string) {
    if (!detalhe) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_pm_evento_item_excluir', { p_id: it.id, p_motivo: motivo || null })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(error ? erroAmigavel(error, 'Não foi possível excluir o item. Tente de novo.') : codigoAmigavel(j?.erro, 'Não foi possível excluir o item. Tente de novo.')); return }
    setMotivoModal(null); setToast('Item excluído (registrado na auditoria).'); await carregarDetalhe(detalhe.id)
  }
  async function salvarChk() {
    if (!detalhe || !chkForm) return
    if (!chkForm.descricao.trim()) { setToast('Informe a tarefa.'); return }
    setBusy(true)
    const dados = { descricao: chkForm.descricao.trim(), prazo: chkForm.prazo || null }
    const { data, error } = await supabase.rpc('fn_pm_evento_checklist_salvar', { p_evento_id: detalhe.id, p_id: chkForm.id, p_dados: dados })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(error ? erroAmigavel(error, 'Não foi possível salvar a tarefa. Tente de novo.') : codigoAmigavel(j?.erro, 'Não foi possível salvar a tarefa. Tente de novo.')); return }
    setChkForm(null); setToast(chkForm.id ? 'Tarefa atualizada.' : 'Tarefa adicionada.'); await carregarDetalhe(detalhe.id)
  }
  async function toggleChk(c: Chk) {
    if (!detalhe) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_pm_evento_checklist_toggle', { p_id: c.id, p_concluido: !c.concluido })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(error ? erroAmigavel(error, 'Não foi possível atualizar a tarefa. Tente de novo.') : codigoAmigavel(j?.erro, 'Não foi possível atualizar a tarefa. Tente de novo.')); return }
    await carregarDetalhe(detalhe.id)
  }
  function excluirChk(c: Chk) {
    if (!detalhe) return
    setMotivoTexto('')
    setMotivoModal({
      titulo: `Excluir a tarefa "${c.descricao}"?`,
      aviso: 'O motivo fica registrado na auditoria.',
      rotuloAcao: 'Excluir tarefa',
      onConfirm: (motivo) => void excluirChkConfirmado(c, motivo),
    })
  }
  async function excluirChkConfirmado(c: Chk, motivo: string) {
    if (!detalhe) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_pm_evento_checklist_excluir', { p_id: c.id, p_motivo: motivo || null })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(error ? erroAmigavel(error, 'Não foi possível excluir a tarefa. Tente de novo.') : codigoAmigavel(j?.erro, 'Não foi possível excluir a tarefa. Tente de novo.')); return }
    setMotivoModal(null); setToast('Tarefa excluída (registrada na auditoria).'); await carregarDetalhe(detalhe.id)
  }

  const itensTotal = useMemo(() => itens.reduce((s, i) => s + Number(i.valor_total ?? 0), 0), [itens])
  const chkFeitos = useMemo(() => checklist.filter((c) => c.concluido).length, [checklist])
  const custosRealizado = useMemo(() => custos.reduce((s, c) => s + (c.status !== 'cancelado' ? c.valor : 0), 0), [custos])
  const custosPago = useMemo(() => custos.reduce((s, c) => s + (['pago', 'parcial'].includes(c.status) ? c.valor_pago : 0), 0), [custos])
  const detPrevisto = detalhe ? Number(detalhe.orcamento_previsto ?? 0) : 0
  const detSaldo = detPrevisto - custosRealizado
  const detPct = detPrevisto > 0 ? Math.round((custosRealizado / detPrevisto) * 1000) / 10 : null

  if (!empresa) return <div style={{ padding: 32, color: TEXTM, background: OFFWHITE, minHeight: '100vh' }}>Selecione uma empresa no topo.</div>

  return (
    <>
      <PaginaPremium
        titulo="Eventos & Produções"
        subtitulo="A agenda das produções da agência: datas, local, cliente, status, orçamento, itens e checklist."
        ajudaChave="pm.eventos.tela"
        acaoPrincipal={
          <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={abrirNovo} style={btnPri} data-testid="evento-novo">+ Novo evento</button><AjudaCampo chave="pm.eventos.acao_novo" rota={ROTA} /></span>
        }
      >

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px,1fr))', gap: 10, marginBottom: 12 }}>
          <Kpi l="Eventos" v={String(kpis.total)} chave="pm.eventos.kpi_total" />
          <Kpi l="Próximos" v={String(kpis.proximos)} cor={DOURADO} chave="pm.eventos.kpi_proximos" />
          <Kpi l="Orçamento previsto" v={brl(kpis.orcamento)} chave="pm.eventos.kpi_orcamento" />
          <Kpi l="Realizado" v={brl(kpis.realizado)} chave="pm.eventos.kpi_realizado" />
          <Kpi l="Saldo" v={brl(kpiSaldo)} cor={kpiSaldo < 0 ? RED : GREEN} chave="pm.eventos.kpi_saldo" />
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12, background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 12, padding: 10 }}>
          <Filtro label="Cliente" chave="pm.eventos.filtro_cliente">
            <select value={fCliente} onChange={(e) => setFCliente(e.target.value)} style={inp} data-testid="evento-filtro-cliente">
              <option value="">Todos</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </Filtro>
          <Filtro label="Status" chave="pm.eventos.filtro_status">
            <select value={fStatus} onChange={(e) => setFStatus(e.target.value)} style={inp} data-testid="evento-filtro-status">
              <option value="">Todos</option>{STATUS.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
            </select>
          </Filtro>
          <Filtro label="De" chave="pm.eventos.filtro_de"><input type="date" value={fDe} onChange={(e) => setFDe(e.target.value)} style={inp} data-testid="evento-filtro-de" /></Filtro>
          <Filtro label="Até" chave="pm.eventos.filtro_ate"><input type="date" value={fAte} onChange={(e) => setFAte(e.target.value)} style={inp} data-testid="evento-filtro-ate" /></Filtro>
        </div>

        {loading ? <div style={{ padding: 40, textAlign: 'center', color: TEXTM }}>Carregando…</div>
          : filtrados.length === 0 ? (
            // req 4968ba7f (tela · auditoria 09/12) — estado vazio do kit (RD-106/RD-95 d): diz o que fazer E
            // traz o botão. Separa "filtro esconde tudo" de "nenhum evento ainda" para a ação certa.
            (fCliente || fStatus || fDe || fAte) && eventos.length > 0 ? (
              <EstadoVazio
                titulo="Nenhum evento neste filtro"
                descricao="Há eventos cadastrados, mas nenhum bate com o filtro atual. Limpe os filtros para ver todos ou ajuste os critérios."
                acao={<button onClick={() => { setFCliente(''); setFStatus(''); setFDe(''); setFAte('') }} style={btnPri} data-testid="evento-limpar-filtro">Limpar filtros</button>}
              />
            ) : (
              <EstadoVazio
                titulo="Nenhum evento ainda"
                descricao="Cadastre a primeira produção da agência — data, local, cliente, orçamento, itens e checklist — para acompanhar previsto × realizado."
                acao={<span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={abrirNovo} style={btnPri} data-testid="evento-vazio-novo">+ Novo evento</button><AjudaCampo chave="pm.eventos.acao_novo" rota={ROTA} /></span>}
              />
            )
          )
          : (
            <div style={{ overflowX: 'auto', border: `1px solid ${BORDA}`, borderRadius: 12, background: SUPERF }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm, 14px)', minWidth: 820 }}>
                <thead style={{ background: OFFWHITE }}><tr><Th chave="pm.eventos.campo_nome">Evento</Th><Th chave="pm.eventos.campo_cliente">Cliente</Th><Th chave="pm.eventos.campo_data_inicio">Início</Th><Th chave="pm.eventos.campo_orcamento">Previsto</Th><Th chave="pm.eventos.col_realizado">Realizado</Th><Th chave="pm.eventos.col_saldo">Saldo / %</Th><Th chave="pm.eventos.campo_status">Status</Th><Th chave="pm.eventos.col_acoes">Ações</Th></tr></thead>
                <tbody>
                  {filtrados.map((e) => {
                    const cfg = stCfg(e.status)
                    return (
                      <tr key={e.id} style={{ borderTop: `1px solid ${BORDA}` }} data-testid={`evento-${e.id}`}>
                        <Td><b>{e.nome}</b>{e.tipo && <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs, 12px)' }}> · {e.tipo}</span>}</Td>
                        <Td>{nomeCli(e.cliente_id)}</Td>
                        <Td>{dataBR(e.data_inicio)}{e.data_fim && e.data_fim !== e.data_inicio ? `–${dataBR(e.data_fim)}` : ''}</Td>
                        <Td>{brl(Number(e.orcamento_previsto ?? 0))}</Td>
                        <Td>{(resultados[e.id]?.realizado ?? 0) > 0 ? brl(resultados[e.id].realizado) : <span style={{ color: TEXTM }}>—</span>}</Td>
                        <Td>{resultados[e.id] && resultados[e.id].realizado > 0
                          ? <span style={{ color: resultados[e.id].saldo < 0 ? RED : GREEN, fontWeight: 600 }}>{brl(resultados[e.id].saldo)}{resultados[e.id].pct != null ? ` · ${resultados[e.id].pct}%` : ''}</span>
                          : <span style={{ color: TEXTM }}>—</span>}</Td>
                        <Td><span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, background: cfg.cor, padding: '2px 8px', borderRadius: 999 }}>{cfg.l}</span></Td>
                        <Td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => void abrirDetalhe(e)} style={btnGhost} data-testid={`evento-detalhe-${e.id}`}>Itens e checklist</button><AjudaCampo chave="pm.eventos.acao_detalhe" rota={ROTA} /></span>
                            <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => abrirEditar(e)} style={btnGhost} data-testid={`evento-editar-${e.id}`}>Editar</button><AjudaCampo chave="pm.eventos.acao_editar" rota={ROTA} /></span>
                            <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => excluir(e)} style={btnDel} data-testid={`evento-excluir-${e.id}`}>Excluir</button><AjudaCampo chave="pm.eventos.acao_excluir" rota={ROTA} /></span>
                          </div>
                        </Td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
      </PaginaPremium>

      {/* ---- Modal: novo/editar evento ---- */}
      {form && (
        <div role="dialog" aria-modal="true" style={modalWrap} onClick={() => !busy && setForm(null)}>
          <div style={modalBox} onClick={(ev) => ev.stopPropagation()} data-testid="evento-form">
            <h2 style={{ fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, margin: '0 0 12px' }}>{form.id ? 'Editar evento' : 'Novo evento'}</h2>
            <Campo label="Nome" chave="pm.eventos.campo_nome"><input value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} style={inp} data-testid="evento-f-nome" /></Campo>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <Campo label="Cliente" chave="pm.eventos.campo_cliente" flex>
                <select value={form.cliente_id} onChange={(e) => setForm({ ...form, cliente_id: e.target.value })} style={inp} data-testid="evento-f-cliente">
                  <option value="">— sem cliente —</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                </select>
              </Campo>
              <Campo label="Tipo" chave="pm.eventos.campo_tipo" flex><input value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })} placeholder="gravação, ativação…" style={inp} data-testid="evento-f-tipo" /></Campo>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <Campo label="Contrato" chave="pm.eventos.campo_contrato" flex>
                <select value={form.contrato_id} onChange={(e) => setForm({ ...form, contrato_id: e.target.value })} style={inp} data-testid="evento-f-contrato">
                  <option value="">— sem contrato —</option>{contratos.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                </select>
              </Campo>
              <Campo label="Job" chave="pm.eventos.campo_job" flex>
                <select value={form.job_id} onChange={(e) => setForm({ ...form, job_id: e.target.value })} style={inp} data-testid="evento-f-job">
                  <option value="">— sem job —</option>{jobs.map((j) => <option key={j.id} value={j.id}>{j.nome}</option>)}
                </select>
              </Campo>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <Campo label="Início" chave="pm.eventos.campo_data_inicio" flex><input type="date" value={form.data_inicio} onChange={(e) => setForm({ ...form, data_inicio: e.target.value })} style={inp} data-testid="evento-f-inicio" /></Campo>
              <Campo label="Término" chave="pm.eventos.campo_data_fim" flex><input type="date" value={form.data_fim} onChange={(e) => setForm({ ...form, data_fim: e.target.value })} style={inp} data-testid="evento-f-fim" /></Campo>
            </div>
            <Campo label="Local" chave="pm.eventos.campo_local"><input value={form.local} onChange={(e) => setForm({ ...form, local: e.target.value })} style={inp} data-testid="evento-f-local" /></Campo>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <Campo label="Status" chave="pm.eventos.campo_status" flex>
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} style={inp} data-testid="evento-f-status">
                  {STATUS.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
                </select>
              </Campo>
              <Campo label="Orçamento previsto (R$)" chave="pm.eventos.campo_orcamento" flex><CampoMoeda value={form.orcamento_previsto} onChange={(v) => setForm({ ...form, orcamento_previsto: v })} placeholder="R$ 0,00" style={inp} testId="evento-f-orcamento" /></Campo>
            </div>
            <Campo label="Responsável" chave="pm.eventos.campo_responsavel">
              <select value={form.responsavel_id} onChange={(e) => setForm({ ...form, responsavel_id: e.target.value })} style={inp} data-testid="evento-f-responsavel">
                <option value="">— a definir —</option>{pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
              </select>
            </Campo>
            <Campo label="Observações" chave="pm.eventos.campo_observacoes"><textarea rows={3} value={form.observacoes} onChange={(e) => setForm({ ...form, observacoes: e.target.value })} style={{ ...inp, resize: 'vertical' }} data-testid="evento-f-observacoes" /></Campo>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
              <button disabled={busy} onClick={() => setForm(null)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={salvar} style={btnPri} data-testid="evento-f-salvar">{form.id ? 'Salvar' : 'Criar evento'}</button>
            </div>
          </div>
        </div>
      )}

      {/* ---- Modal: detalhe (itens + checklist) ---- */}
      {detalhe && (
        <div role="dialog" aria-modal="true" style={modalWrap} onClick={() => !busy && setDetalhe(null)}>
          <div style={{ ...modalBox, maxWidth: 720 }} onClick={(ev) => ev.stopPropagation()} data-testid="evento-detalhe">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
              <div>
                <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', textTransform: 'uppercase', letterSpacing: 0.6, color: DOURADO, fontWeight: 700 }}>Evento</div>
                <h2 style={{ fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, margin: '2px 0 0' }}>{detalhe.nome}</h2>
                <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 2 }}>{nomeCli(detalhe.cliente_id)} · {dataBR(detalhe.data_inicio)} · {stCfg(detalhe.status).l}</div>
              </div>
              <button onClick={() => setDetalhe(null)} style={btnGhost} aria-label="Fechar">Fechar</button>
            </div>

            {/* Previsto × Realizado (financeiro da GE) */}
            <section style={{ marginTop: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h3 style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, margin: 0, display: 'inline-flex', alignItems: 'center' }}>Custos realizados (financeiro)<AjudaCampo chave="pm.eventos.custos_titulo" rota={ROTA} /></h3>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => void abrirVincular()} style={btnGhost} data-testid="evento-custo-vincular">+ Vincular custo</button><AjudaCampo chave="pm.eventos.custos_vincular" rota={ROTA} /></span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px,1fr))', gap: 8, margin: '10px 0' }}>
                <MiniKpi l="Previsto" v={brl(detPrevisto)} />
                <MiniKpi l="Realizado" v={brl(custosRealizado)} testid="evento-det-realizado" />
                <MiniKpi l="Saldo" v={brl(detSaldo)} cor={detSaldo < 0 ? RED : GREEN} />
                <MiniKpi l="% do previsto" v={detPct != null ? `${detPct}%` : '—'} cor={detPct != null && detPct > 100 ? RED : ESPRESSO} />
              </div>
              {custos.length > 0 && custosPago > 0 && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, margin: '-2px 0 8px' }}>Pago {brl(custosPago)} · A pagar {brl(custosRealizado - custosPago)}</div>}
              {carregandoDet ? <div style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm, 14px)', padding: 12 }}>Carregando…</div>
                : custos.length === 0 ? <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, background: OFFWHITE, border: `1px dashed ${BORDA}`, borderRadius: 10, padding: 14 }} data-testid="evento-custos-vazio">Nenhum custo lançado ainda. Os custos vêm do financeiro da empresa (Contas a pagar): use “+ Vincular custo” para ligar um lançamento já existente a este evento e acompanhar o realizado.</div>
                : (
                  <div style={{ overflowX: 'auto', border: `1px solid ${BORDA}`, borderRadius: 10 }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-xs, 12px)', minWidth: 520 }}>
                      <thead style={{ background: OFFWHITE }}><tr>
                        <Th>Custo</Th><Th>Fornecedor</Th><Th>Vencimento</Th><Th>Valor</Th><Th>Situação</Th><Th chave="pm.eventos.custos_desvincular">Ações</Th>
                      </tr></thead>
                      <tbody>
                        {custos.map((c) => (
                          <tr key={c.vinculo_id} style={{ borderTop: `1px solid ${BORDA}` }} data-testid={`evento-custo-${c.vinculo_id}`}>
                            <Td><b>{c.descricao}</b></Td>
                            <Td style={{ color: TEXTM }}>{c.fornecedor}</Td>
                            <Td>{dataBR(c.data_vencimento)}</Td>
                            <Td><b>{brl(c.valor)}</b></Td>
                            <Td><span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, background: pgCfg(c.status).cor, padding: '2px 7px', borderRadius: 999 }}>{pgCfg(c.status).l}</span></Td>
                            <Td><button disabled={busy} onClick={() => void desvincularCusto(c)} style={btnDel} data-testid={`evento-custo-desvincular-${c.vinculo_id}`}>Desvincular</button></Td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
            </section>

            {/* Itens e fornecedores */}
            <section style={{ marginTop: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h3 style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, margin: 0, display: 'inline-flex', alignItems: 'center' }}>Itens e fornecedores<AjudaCampo chave="pm.eventos.item_novo" rota={ROTA} /></h3>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => setItemForm({ ...ITEM_VAZIO })} style={btnGhost} data-testid="evento-item-novo">+ Adicionar item</button></span>
              </div>
              <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, margin: '4px 0 8px', display: 'inline-flex', alignItems: 'center' }}>
                Itens somam <b style={{ color: ESPRESSO, margin: '0 4px' }}>{brl(itensTotal)}</b>
                {detalhe.orcamento_previsto != null && Number(detalhe.orcamento_previsto) > 0 && <> de {brl(Number(detalhe.orcamento_previsto))} previstos</>}
                <AjudaCampo chave="pm.eventos.item_total" rota={ROTA} />
              </div>
              {carregandoDet ? <div style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm, 14px)', padding: 12 }}>Carregando…</div>
                : itens.length === 0 ? <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, background: OFFWHITE, border: `1px dashed ${BORDA}`, borderRadius: 10, padding: 14 }}>Nenhum item ainda. Use “+ Adicionar item” para montar o orçamento do evento.</div>
                : (
                  <div style={{ overflowX: 'auto', border: `1px solid ${BORDA}`, borderRadius: 10 }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-xs, 12px)', minWidth: 560 }}>
                      <thead style={{ background: OFFWHITE }}><tr>
                        <Th chave="pm.eventos.item_descricao">Item</Th><Th chave="pm.eventos.item_fornecedor">Fornecedor</Th>
                        <Th chave="pm.eventos.item_quantidade">Qtd.</Th><Th chave="pm.eventos.item_valor_unitario">Valor unit.</Th>
                        <Th chave="pm.eventos.item_valor_total">Total</Th><Th chave="pm.eventos.item_status">Situação</Th><Th chave="pm.eventos.item_acao">Ações</Th>
                      </tr></thead>
                      <tbody>
                        {itens.map((it) => (
                          <tr key={it.id} style={{ borderTop: `1px solid ${BORDA}` }} data-testid={`evento-item-${it.id}`}>
                            <Td><b>{it.descricao}</b>{it.categoria && <span style={{ color: TEXTM }}> · {it.categoria}</span>}</Td>
                            <Td style={{ color: TEXTM }}>{it.fornecedor ?? '—'}</Td>
                            <Td>{Number(it.quantidade).toLocaleString('pt-BR')}</Td>
                            <Td>{brl(it.valor_unitario)}</Td>
                            <Td><b>{brl(it.valor_total)}</b></Td>
                            <Td><span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, background: itCfg(it.status).cor, padding: '2px 7px', borderRadius: 999 }}>{itCfg(it.status).l}</span></Td>
                            <Td>
                              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                                <button disabled={busy} onClick={() => setItemForm({ id: it.id, descricao: it.descricao, categoria: it.categoria ?? '', fornecedor: it.fornecedor ?? '', quantidade: String(it.quantidade), valor_unitario: numeroParaMoeda(it.valor_unitario), status: it.status, observacao: it.observacao ?? '' })} style={btnGhost} data-testid={`evento-item-editar-${it.id}`}>Editar</button>
                                <button disabled={busy} onClick={() => void excluirItem(it)} style={btnDel} data-testid={`evento-item-excluir-${it.id}`}>Excluir</button>
                              </div>
                            </Td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

              {itemForm && (
                <div style={{ border: `1px solid ${BORDA}`, borderRadius: 10, padding: 12, marginTop: 10, background: OFFWHITE }} data-testid="evento-item-form">
                  <Campo label="Descrição" chave="pm.eventos.item_descricao"><input value={itemForm.descricao} onChange={(e) => setItemForm({ ...itemForm, descricao: e.target.value })} style={inp} data-testid="evento-item-f-descricao" /></Campo>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <Campo label="Categoria" chave="pm.eventos.item_categoria" flex><input value={itemForm.categoria} onChange={(e) => setItemForm({ ...itemForm, categoria: e.target.value })} placeholder="locação, equipe…" style={inp} data-testid="evento-item-f-categoria" /></Campo>
                    <Campo label="Fornecedor" chave="pm.eventos.item_fornecedor" flex><input value={itemForm.fornecedor} onChange={(e) => setItemForm({ ...itemForm, fornecedor: e.target.value })} style={inp} data-testid="evento-item-f-fornecedor" /></Campo>
                  </div>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <Campo label="Qtd." chave="pm.eventos.item_quantidade" flex><input type="text" inputMode="decimal" value={itemForm.quantidade} onChange={(e) => setItemForm({ ...itemForm, quantidade: e.target.value })} style={inp} data-testid="evento-item-f-quantidade" /></Campo>
                    <Campo label="Valor unit. (R$)" chave="pm.eventos.item_valor_unitario" flex><CampoMoeda value={itemForm.valor_unitario} onChange={(v) => setItemForm({ ...itemForm, valor_unitario: v })} placeholder="R$ 0,00" style={inp} testId="evento-item-f-valor" /></Campo>
                    <Campo label="Situação" chave="pm.eventos.item_status" flex>
                      <select value={itemForm.status} onChange={(e) => setItemForm({ ...itemForm, status: e.target.value })} style={inp} data-testid="evento-item-f-status">
                        {ITEM_STATUS.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
                      </select>
                    </Campo>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                    <button disabled={busy} onClick={() => setItemForm(null)} style={btnGhost}>Cancelar</button>
                    <button disabled={busy} onClick={salvarItem} style={btnPri} data-testid="evento-item-f-salvar">{itemForm.id ? 'Salvar item' : 'Adicionar'}</button>
                  </div>
                </div>
              )}
            </section>

            {/* Checklist */}
            <section style={{ marginTop: 18 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h3 style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, margin: 0, display: 'inline-flex', alignItems: 'center' }}>Checklist de preparação<AjudaCampo chave="pm.eventos.chk_novo" rota={ROTA} /><span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginLeft: 6 }}>({chkFeitos}/{checklist.length})</span></h3>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => setChkForm({ ...CHK_VAZIO })} style={btnGhost} data-testid="evento-chk-novo">+ Adicionar tarefa</button></span>
              </div>
              {carregandoDet ? <div style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm, 14px)', padding: 12 }}>Carregando…</div>
                : checklist.length === 0 ? <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, background: OFFWHITE, border: `1px dashed ${BORDA}`, borderRadius: 10, padding: 14, marginTop: 6 }}>Nenhuma tarefa no checklist. Use “+ Adicionar tarefa” para montar a preparação.</div>
                : (
                  <div style={{ border: `1px solid ${BORDA}`, borderRadius: 10, marginTop: 6, overflow: 'hidden' }}>
                    {checklist.map((c) => (
                      <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderTop: `1px solid ${BORDA}`, background: c.concluido ? 'color-mix(in srgb, var(--ps-verde) 8%, var(--ps-superficie))' : SUPERF }} data-testid={`evento-chk-${c.id}`}>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                          <input type="checkbox" checked={c.concluido} disabled={busy} onChange={() => void toggleChk(c)} aria-label={`Concluir ${c.descricao}`} data-testid={`evento-chk-toggle-${c.id}`} style={{ width: 18, height: 18, accentColor: GREEN, cursor: 'pointer' }} />
                          <AjudaCampo chave="pm.eventos.chk_concluido" rota={ROTA} />
                        </label>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', textDecoration: c.concluido ? 'line-through' : 'none', color: c.concluido ? TEXTM : ESPRESSO }}>{c.descricao}</div>
                          {c.prazo && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>Prazo: {dataBR(c.prazo)}</div>}
                        </div>
                        <button disabled={busy} onClick={() => setChkForm({ id: c.id, descricao: c.descricao, prazo: c.prazo ?? '' })} style={btnGhost} data-testid={`evento-chk-editar-${c.id}`}>Editar</button>
                        <button disabled={busy} onClick={() => void excluirChk(c)} style={btnDel} data-testid={`evento-chk-excluir-${c.id}`}>Excluir</button>
                      </div>
                    ))}
                  </div>
                )}
              {chkForm && (
                <div style={{ border: `1px solid ${BORDA}`, borderRadius: 10, padding: 12, marginTop: 10, background: OFFWHITE }} data-testid="evento-chk-form">
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <Campo label="Tarefa" chave="pm.eventos.chk_tarefa" flex><input value={chkForm.descricao} onChange={(e) => setChkForm({ ...chkForm, descricao: e.target.value })} style={inp} data-testid="evento-chk-f-descricao" /></Campo>
                    <Campo label="Prazo" chave="pm.eventos.chk_prazo" flex><input type="date" value={chkForm.prazo} onChange={(e) => setChkForm({ ...chkForm, prazo: e.target.value })} style={inp} data-testid="evento-chk-f-prazo" /></Campo>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                    <button disabled={busy} onClick={() => setChkForm(null)} style={btnGhost}>Cancelar</button>
                    <button disabled={busy} onClick={salvarChk} style={btnPri} data-testid="evento-chk-f-salvar">{chkForm.id ? 'Salvar tarefa' : 'Adicionar'}</button>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* ---- Modal: vincular custo (erp_pagar) ---- */}
      {vincularOpen && detalhe && (
        <div role="dialog" aria-modal="true" style={modalWrap} onClick={() => !busy && setVincularOpen(false)}>
          <div style={{ ...modalBox, maxWidth: 620 }} onClick={(ev) => ev.stopPropagation()} data-testid="evento-vincular">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
              <div>
                <h2 style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 700, margin: 0 }}>Vincular custo ao evento</h2>
                <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, margin: '4px 0 0' }}>Lançamentos de Contas a pagar da empresa ainda não vinculados a nenhum evento. Escolha um para somar ao realizado de “{detalhe.nome}”.</p>
              </div>
              <button onClick={() => setVincularOpen(false)} style={btnGhost} aria-label="Fechar">Fechar</button>
            </div>
            <label style={{ display: 'block', marginTop: 12 }}>
              <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: TEXTM, display: 'inline-flex', alignItems: 'center' }}>Buscar custo<AjudaCampo chave="pm.eventos.custos_busca" rota={ROTA} /></span>
              <input value={buscaCusto} onChange={(e) => void buscarDisponiveis(e.target.value)} placeholder="Buscar por descrição ou fornecedor…" style={inp} data-testid="evento-vincular-busca" />
            </label>
            <div style={{ marginTop: 10, maxHeight: '50vh', overflowY: 'auto', border: `1px solid ${BORDA}`, borderRadius: 10 }}>
              {carregandoDisp ? <div style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm, 14px)', padding: 16, textAlign: 'center' }}>Carregando…</div>
                : disponiveis.length === 0 ? <div style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm, 14px)', padding: 16, textAlign: 'center' }} data-testid="evento-vincular-vazio">Nenhum custo disponível. Lance a despesa em Contas a pagar da empresa (financeiro da GE) e volte para vinculá-la aqui.</div>
                : disponiveis.map((d) => (
                  <div key={d.lancamento_id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', borderTop: `1px solid ${BORDA}` }} data-testid={`evento-disp-${d.lancamento_id}`}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600 }}>{d.descricao}</div>
                      <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>{d.fornecedor} · vence {dataBR(d.data_vencimento)} · <span style={{ fontWeight: 700 }}>{pgCfg(d.status).l}</span></div>
                    </div>
                    <div style={{ fontWeight: 700, fontSize: 'var(--ps-fs-sm, 14px)' }}>{brl(d.valor)}</div>
                    <button disabled={busy} onClick={() => void vincularCusto(d.lancamento_id)} style={btnPri} data-testid={`evento-disp-vincular-${d.lancamento_id}`}>Vincular</button>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {motivoModal && (
        <div role="dialog" aria-modal="true" aria-label={motivoModal.titulo} style={modalWrap} onClick={() => !busy && setMotivoModal(null)}>
          <div style={{ ...modalBox, maxWidth: 460 }} onClick={(ev) => ev.stopPropagation()} data-testid="evento-motivo">
            <h2 style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 700, margin: 0, color: ESPRESSO }}>{motivoModal.titulo}</h2>
            {motivoModal.aviso && <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, marginTop: 6 }}>{motivoModal.aviso}</p>}
            <label style={{ display: 'block', marginTop: 12 }}>
              <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: TEXTM }}>Motivo (opcional)<AjudaCampo chave="pm.eventos.motivo" rota={ROTA} /></span>
              <textarea value={motivoTexto} onChange={(e) => setMotivoTexto(e.target.value)} rows={3} style={{ ...inp, resize: 'vertical' }} placeholder="Ex.: cancelado pelo cliente" data-testid="evento-motivo-texto" autoFocus />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button disabled={busy} onClick={() => setMotivoModal(null)} style={btnGhost} data-testid="evento-motivo-cancelar">Cancelar</button>
              <button disabled={busy} onClick={() => motivoModal.onConfirm(motivoTexto.trim())} style={btnDel} data-testid="evento-motivo-confirmar">{motivoModal.rotuloAcao}</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div style={toastStyle}>{toast}</div>}
    </>
  )
}

function MiniKpi({ l, v, cor, testid }: { l: string; v: string; cor?: string; testid?: string }) {
  return <div style={{ background: OFFWHITE, border: `1px solid ${BORDA}`, borderRadius: 10, padding: '8px 10px' }} data-testid={testid}>
    <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', textTransform: 'uppercase', letterSpacing: 0.4, color: TEXTM, fontWeight: 700 }}>{l}</div>
    <div style={{ fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 700, color: cor ?? ESPRESSO, marginTop: 1 }}>{v}</div>
  </div>
}

function Campo({ label, chave, children, flex }: { label: string; chave: string; children: React.ReactNode; flex?: boolean }) {
  return <label style={{ display: 'block', marginBottom: 10, flex: flex ? '1 1 150px' : undefined }}>
    <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: TEXTM, display: 'inline-flex', alignItems: 'center' }}>{label}<AjudaCampo chave={chave} rota={ROTA} /></span>
    {children}
  </label>
}
function Filtro({ label, chave, children }: { label: string; chave: string; children: React.ReactNode }) {
  return <label style={{ display: 'block', flex: '1 1 140px' }}>
    <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: TEXTM, display: 'inline-flex', alignItems: 'center' }}>{label}<AjudaCampo chave={chave} rota={ROTA} /></span>
    {children}
  </label>
}
function Kpi({ l, v, cor, chave }: { l: string; v: string; cor?: string; chave?: string }) {
  return <div style={{ background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 12, padding: '12px 14px' }}>
    <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700 }}>{l}{chave && <AjudaCampo chave={chave} rota={ROTA} />}</div>
    <div style={{ fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, color: cor ?? ESPRESSO, marginTop: 2 }}>{v}</div>
  </div>
}
function Th({ children, chave }: { children?: React.ReactNode; chave?: string }) { return <th style={{ textAlign: 'left', padding: '8px 12px', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, textTransform: 'uppercase', color: TEXTM }}>{children}{chave && <AjudaCampo chave={chave} rota={ROTA} />}</th> }
function Td({ children, style }: { children?: React.ReactNode; style?: CSSProperties }) { return <td style={{ padding: '8px 12px', color: ESPRESSO, ...style }}>{children}</td> }
const btnPri: CSSProperties = { border: 'none', background: DOURADO, color: SUPERF, borderRadius: 10, padding: '10px 16px', cursor: 'pointer', fontWeight: 700, minHeight: 42 }
const btnGhost: CSSProperties = { border: `1px solid ${BORDA}`, color: ESPRESSO, background: SUPERF, borderRadius: 8, padding: '5px 10px', fontSize: 'var(--ps-fs-xs, 12px)', cursor: 'pointer', fontWeight: 600, minHeight: 36 }
const btnDel: CSSProperties = { border: `1px solid ${RED}`, color: RED, background: SUPERF, borderRadius: 8, padding: '5px 10px', fontSize: 'var(--ps-fs-xs, 12px)', cursor: 'pointer', fontWeight: 600, minHeight: 36 }
const inp: CSSProperties = { width: '100%', border: `1px solid ${BORDA}`, borderRadius: 8, padding: '9px 10px', fontSize: 'var(--ps-fs-sm, 14px)', marginTop: 4, boxSizing: 'border-box', minHeight: 40 }
const toastStyle: CSSProperties = { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: ESPRESSO, color: SUPERF, padding: '10px 18px', borderRadius: 999, fontSize: 'var(--ps-fs-sm, 14px)', zIndex: 60 }
const modalWrap: CSSProperties = { position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-texto) 45%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, zIndex: 70 }
const modalBox: CSSProperties = { background: SUPERF, borderRadius: 16, padding: 20, width: '100%', maxWidth: 520, maxHeight: '90vh', overflowY: 'auto', boxShadow: 'var(--ps-sombra)' }
