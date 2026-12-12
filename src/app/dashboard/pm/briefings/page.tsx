'use client'
// BRIEFINGS (P&M). agency_briefings por company_id (RD-45). Bloco 1 · Pdois (CEO 02/10):
//  · o modal ganhou o campo "Briefing" (agency_briefings.descricao, que existia e não era usado) com editor de negrito,
//    listas e links; "Objetivo" virou campo grande; prazo desejado; "?" em cada campo;
//  · cliente vem do cadastro da empresa (erp_clientes, busca por nome/razão/CNPJ) — o banco liga ao perfil P&M;
//  · "Virar job" leva o briefing COMPLETO (objetivo, público, prazo, referências + texto) para o job, com prazo e cliente.
//  · (CEO 07/10 · Marciana) o briefing salvo ABRE de novo ("Abrir"): ver o texto formatado e continuar desenvolvendo;
//    o job ligado (agency_jobs.briefing_id) mostra esse briefing formatado.
// RD-106 (CEO 28/11) — fatia 1: cabeçalho, KPIs, abas e estados vazios em tokens --ps-* do padrão de tela no banco.
// A lista (cards + botões de ação coloridos por status) e o modal seguem na fatia de design (Code: desenvolvedor_4_g).
// req 4b99c6da (Code: desenvolvedor_5_g): o selo de STATUS passou a sair do vocabulário ÚNICO da P&M
// (StatusBadgePm → statusPm → fn_pm_status_canonico), no lugar do mapa local — rótulo e cor iguais em toda a P&M.
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Plus, ArrowRight, CheckCircle2, Trash2, AlertTriangle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { ClienteBusca } from '@/components/pm/ClienteBusca'
import { BriefingEditor, briefingParaJob } from '@/components/pm/BriefingEditor'
import { BriefingContexto } from '@/components/pm/BriefingContexto'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
// req 4b99c6da (tela 101): o selo de situação sai do vocabulário ÚNICO da P&M (statusPm), não de um mapa local.
import { StatusBadgePm } from '@/components/pm/StatusBadgePm'

type Briefing = {
  id: string; company_id: string; cliente_id: string | null; titulo: string
  descricao: string | null; objetivo: string | null; publico_alvo: string | null
  referencias: string | null; tipo_servico: string | null; prioridade: string | null
  prazo_desejado: string | null; status: string; created_at: string; fee_id?: string | null; atendimento_id?: string | null; contato?: string | null
}
type Form = { cliente_id: string; cliente_nome: string; titulo: string; objetivo: string; descricao: string; publico_alvo: string; referencias: string; tipo_servico: string; prazo_desejado: string; fee_id: string; proposta_origem_id: string; atendimento_id: string; contato: string }
const VAZIO: Form = { cliente_id: '', cliente_nome: '', titulo: '', objetivo: '', descricao: '', publico_alvo: '', referencias: '', tipo_servico: '', prazo_desejado: '', fee_id: '', proposta_origem_id: '', atendimento_id: '', contato: '' }
// #5461 · item "Disponível para briefing": serviço vendido de um contrato recorrente ativo (fn_pm_briefing_disponiveis).
type Disponivel = {
  proposta_id: string; proposta_numero: string | null; contrato_id: string | null; contrato_numero: string | null
  cliente_id: string | null; cliente_nome: string | null; item_id: string | null; servico: string | null
  unidade: string | null; periodicidade: string | null; quantidade: number | null; valor_unitario: number | null
  valor_total: number | null; data_inicio: string | null; data_fim: string | null; objeto: string | null
  escopo: string | null; condicoes: string | null; briefings_feitos: number | null
}
const brl = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const inp = 'w-full rounded-xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)] focus:border-[color:var(--ps-destaque)] focus:outline-none'
const rot = 'mb-1 flex items-center text-[length:var(--ps-fs-xs)] font-semibold text-[color:var(--ps-texto)]'
const resumo = (t: string | null) => (t ?? '').replace(/[*_#>`[\]()]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160)

// req 8c772726 (Code: desenvolvedor_5_g) — intake dinâmico (lógica condicional): ao escolher o tipo de serviço,
// o formulário revela as perguntas específicas daquele tipo. As respostas entram no briefing e seguem para o job.
const TIPOS_SERVICO: { v: string; l: string }[] = [
  { v: 'social_media', l: 'Social media' },
  { v: 'design', l: 'Design / peça gráfica' },
  { v: 'video', l: 'Vídeo' },
  { v: 'trafego', l: 'Tráfego / anúncios' },
  { v: 'campanha', l: 'Campanha' },
  { v: 'site', l: 'Site / landing page' },
  { v: 'outro', l: 'Outro' },
]
type IntakeCampo = { campo: string; rotulo: string; chave: string; opcoes?: string[]; placeholder?: string }
const INTAKE_CAMPOS: Record<string, IntakeCampo[]> = {
  social_media: [
    { campo: 'redes', rotulo: 'Redes', chave: 'pm.briefing.intake_redes', placeholder: 'Instagram, Facebook, LinkedIn…' },
    { campo: 'formato_social', rotulo: 'Formato', chave: 'pm.briefing.intake_formato_social', opcoes: ['Feed', 'Stories', 'Reels', 'Carrossel'] },
  ],
  design: [
    { campo: 'formato_peca', rotulo: 'Formato / medidas', chave: 'pm.briefing.intake_formato_peca', placeholder: '1080x1080, A4…' },
    { campo: 'uso', rotulo: 'Onde será usado', chave: 'pm.briefing.intake_uso', opcoes: ['Digital', 'Impresso', 'Ambos'] },
  ],
  video: [
    { campo: 'duracao', rotulo: 'Duração', chave: 'pm.briefing.intake_duracao', placeholder: '15s, 30s, 1min…' },
    { campo: 'orientacao', rotulo: 'Orientação', chave: 'pm.briefing.intake_orientacao', opcoes: ['Vertical', 'Horizontal', 'Quadrado'] },
  ],
  trafego: [
    { campo: 'objetivo_ads', rotulo: 'Objetivo', chave: 'pm.briefing.intake_objetivo_ads', opcoes: ['Alcance', 'Engajamento', 'Conversão', 'Leads'] },
    { campo: 'plataformas_ads', rotulo: 'Plataformas', chave: 'pm.briefing.intake_plataformas_ads', placeholder: 'Meta, Google, TikTok…' },
  ],
  campanha: [
    { campo: 'periodo_campanha', rotulo: 'Período', chave: 'pm.briefing.intake_periodo_campanha', placeholder: 'ex.: 01/12 a 24/12' },
    { campo: 'canais_campanha', rotulo: 'Canais', chave: 'pm.briefing.intake_canais_campanha', placeholder: 'social, e-mail, loja…' },
  ],
  site: [
    { campo: 'paginas_site', rotulo: 'Número de páginas', chave: 'pm.briefing.intake_paginas_site', placeholder: 'ex.: 1 (landing), 5…' },
    { campo: 'dominio_site', rotulo: 'Domínio', chave: 'pm.briefing.intake_dominio_site', placeholder: 'cliente.com.br' },
  ],
}
function especificacoesTexto(tipo: string, intake: Record<string, string>): string {
  const campos = INTAKE_CAMPOS[tipo]
  if (!campos) return ''
  const linhas = campos.map((c) => { const v = (intake[c.campo] ?? '').trim(); return v ? `- ${c.rotulo}: ${v}` : '' }).filter(Boolean)
  if (!linhas.length) return ''
  const rotuloTipo = TIPOS_SERVICO.find((t) => t.v === tipo)?.l ?? tipo
  return `Especificações do pedido (${rotuloTipo}):\n${linhas.join('\n')}`
}

export default function BriefingsPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [briefings, setBriefings] = useState<Briefing[]>([])
  const [disponiveis, setDisponiveis] = useState<Disponivel[]>([])
  const [aba, setAba] = useState<'disponivel' | 'realizado'>('realizado')
  const [nomes, setNomes] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [novo, setNovo] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [form, setForm] = useState<Form>(VAZIO)
  const [editStatus, setEditStatus] = useState<string | null>(null)
  // req 8c772726 · respostas do intake dinâmico (não persistidas em coluna própria nesta fatia: entram no texto do briefing).
  const [intake, setIntake] = useState<Record<string, string>>({})
  // #12648: equipe para o seletor de Atendimento (atendimento primeiro — fn_pm_equipe_atendimento)
  const [atendOpts, setAtendOpts] = useState<Array<{ id: string; nome: string }>>([])
  // req 8c772726 · roteamento automático: por tipo de serviço, qual atendimento fica com o briefing (regra da agência,
  // fn_pm_roteamento_servico). Ao escolher o tipo num briefing novo, o Atendimento já nasce preenchido.
  const [roteamento, setRoteamento] = useState<Record<string, { id: string; nome: string }>>({})
  const [roteado, setRoteado] = useState(false) // mostra o aviso "roteado automaticamente" quando o automático preencheu
  const autoAtendRef = useRef<string>('')         // último atendimento que o automático pôs (para não sobrescrever a escolha manual)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ texto: string; jobId?: string; aviso?: string } | null>(null)
  // #03/07 · Montar a partir da conversa (IA): a pessoa cola o texto; a IA preenche e lista o que falta perguntar.
  const [conversaAberta, setConversaAberta] = useState(false)
  const [conversa, setConversa] = useState('')
  const [montando, setMontando] = useState(false)
  const [faltando, setFaltando] = useState<string[]>([])
  // #a615b1d2 · a IA também sugere o planejamento (etapas na ordem, do briefing à entrega).
  const [planejamento, setPlanejamento] = useState<string[]>([])

  async function montarDaConversa() {
    if (!empresa || conversa.trim().length < 10) { setToast({ texto: 'Cole a conversa com o cliente (algumas linhas).' }); return }
    setMontando(true); setFaltando([]); setPlanejamento([])
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const r = await fetch('/api/pm/briefing/da-conversa', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token ?? ''}` },
        body: JSON.stringify({ companyId: empresa, texto: conversa, clienteNome: form.cliente_nome || undefined }),
      })
      const j = await r.json()
      if (!j.ok) { setToast({ texto: j.aviso || j.erro || 'Não consegui montar o briefing.' }); setMontando(false); return }
      const b = j.briefing as { titulo_sugerido: string; objetivo: string; publico_alvo: string; pecas: string[]; prazo_desejado: string; referencias: string }
      const plano = Array.isArray(j.planejamento) ? (j.planejamento as string[]) : []
      const pecasTxt = (b.pecas || []).length ? `Peças:\n${(b.pecas || []).map((p) => `- ${p}`).join('\n')}` : ''
      const planoTxt = plano.length ? `Planejamento sugerido:\n${plano.map((p, i) => `${i + 1}. ${p}`).join('\n')}` : ''
      const anexo = [pecasTxt, planoTxt].filter(Boolean).join('\n\n')
      setForm((f) => ({
        ...f,
        titulo: f.titulo.trim() ? f.titulo : (b.titulo_sugerido || f.titulo),
        objetivo: b.objetivo || f.objetivo,
        publico_alvo: b.publico_alvo || f.publico_alvo,
        prazo_desejado: b.prazo_desejado || f.prazo_desejado,
        referencias: b.referencias || f.referencias,
        descricao: anexo ? (f.descricao ? `${f.descricao}\n\n${anexo}` : anexo) : f.descricao,
      }))
      setPlanejamento(plano)
      setFaltando(Array.isArray(j.faltando) ? j.faltando : [])
      setConversaAberta(false); setConversa('')
      setToast({ texto: 'Briefing montado — confira e edite antes de salvar.' })
    } catch {
      setToast({ texto: 'Não consegui montar o briefing agora.' })
    }
    setMontando(false)
  }

  const carregar = async () => {
    if (!empresa) { setBriefings([]); setLoading(false); return }
    setLoading(true)
    // Só briefings não excluídos (RD-98 p4: exclusão rastreável via soft-delete, filtra excluido_em IS NULL).
    const { data } = await supabase.from('agency_briefings').select('*').eq('company_id', empresa).is('excluido_em', null).order('created_at', { ascending: false })
    const lista = (data ?? []) as Briefing[]
    setBriefings(lista)
    const ids = [...new Set(lista.map((b) => b.cliente_id).filter(Boolean))] as string[]
    if (ids.length) {
      const { data: cl } = await supabase.from('agency_clientes').select('id, nome, nome_fantasia').in('id', ids)
      setNomes(Object.fromEntries(((cl ?? []) as { id: string; nome: string; nome_fantasia: string | null }[]).map((c) => [c.id, c.nome_fantasia || c.nome])))
    }
    // #5461 · serviços vendidos de contratos recorrentes ativos, disponíveis para briefing (sem dados financeiros).
    const { data: disp } = await supabase.rpc('fn_pm_briefing_disponiveis', { p_company_id: empresa })
    setDisponiveis((disp ?? []) as Disponivel[])
    setLoading(false)
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega os briefings quando a empresa muda
  useEffect(() => { void carregar() }, [empresa]) // eslint-disable-line react-hooks/exhaustive-deps
  // #12648: equipe para o seletor de Atendimento (atendimento primeiro)
  useEffect(() => {
    if (!empresa) { setAtendOpts([]); return }
    void (async () => {
      const { data } = await supabase.rpc('fn_pm_equipe_atendimento', { p_company_id: empresa })
      setAtendOpts(((data ?? []) as { id: string; nome: string | null }[]).map((u) => ({ id: u.id, nome: u.nome || 'usuário' })))
    })()
  }, [empresa])
  // req 8c772726 · carrega a regra de roteamento da agência (tipo de serviço → responsável) para o preenchimento automático
  useEffect(() => {
    if (!empresa) { setRoteamento({}); return }
    void (async () => {
      const { data } = await supabase.rpc('fn_pm_roteamento_servico', { p_company_id: empresa })
      const mapa: Record<string, { id: string; nome: string }> = {}
      for (const r of (data ?? []) as { tipo_servico: string; responsavel_id: string; responsavel_nome: string | null }[]) {
        mapa[r.tipo_servico] = { id: r.responsavel_id, nome: r.responsavel_nome || 'responsável' }
      }
      setRoteamento(mapa)
    })()
  }, [empresa])
  // Vindo de P&M › Fees › "Fazer briefing" (?fee=): abre o briefing já ligado ao fee e ao cliente,
  // nascido pré-preenchido com o escopo do fee (Z1 · req e65d58a6; CEO 28/10, V30 §00-F).
  useEffect(() => {
    if (!empresa) return
    let feeId: string | null = null
    try { feeId = new URLSearchParams(window.location.search).get('fee') } catch { return }
    if (!feeId) return
    void (async () => {
      const { data: f } = await supabase.from('agency_contratos').select('id, cliente_id, proposta_id, responsavel_id').eq('id', feeId).eq('company_id', empresa).maybeSingle()
      if (!f) return
      const fee = f as { id: string; cliente_id: string | null; proposta_id: string | null; responsavel_id: string | null }
      let nome = ''; let contatoCli = ''
      if (fee.cliente_id) {
        const { data: cl } = await supabase.from('agency_clientes').select('nome, nome_fantasia, contato_principal').eq('id', fee.cliente_id).maybeSingle()
        const c = cl as { nome: string; nome_fantasia: string | null; contato_principal: string | null } | null
        nome = c ? (c.nome_fantasia || c.nome) : ''
        contatoCli = c?.contato_principal ?? ''
      }
      // Escopo herdado do fee: vem do contrato da proposta, pela mesma fonte do botão "Iniciar briefing"
      // (fn_pm_briefing_disponiveis, SECURITY DEFINER com guarda de empresa). Sem escopo → campos vazios.
      let objetivo = ''; let descricao = ''
      if (fee.proposta_id) {
        const { data: disp } = await supabase.rpc('fn_pm_briefing_disponiveis', { p_company_id: empresa })
        const match = ((disp ?? []) as Disponivel[]).find((d) => d.proposta_id === fee.proposta_id)
        if (match) {
          objetivo = (match.objeto || match.escopo || '').slice(0, 2000)
          descricao = match.condicoes ? `Escopo do fee: ${match.condicoes}`.slice(0, 2000) : ''
        }
      }
      const mes = new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
      // #12648: briefing do fee já sugere o atendimento = responsável do fee/contrato (o usuário pode trocar).
      // Z1 · e65d58a6: nasce pré-preenchido com o escopo do fee (objetivo/descrição herdados da proposta).
      // req acfa5bf5 · contato herdado do cliente (editável): evita redigitar o contato em todo documento.
      setForm({ ...VAZIO, fee_id: fee.id, cliente_id: fee.cliente_id ?? '', cliente_nome: nome, atendimento_id: fee.responsavel_id ?? '', contato: contatoCli, objetivo, descricao, titulo: `Briefing do fee${nome ? ` — ${nome}` : ''} · ${mes}` })
      setEditId(null); setEditStatus(null); setNovo(true)
    })()
  }, [empresa])

  // req 8c772726 · escolher o tipo de serviço: num briefing NOVO, roteia o Atendimento pela regra da agência.
  // Só preenche quando o Atendimento está vazio ou ainda tem o valor que o automático pôs (nunca sobrescreve escolha manual).
  function escolherTipo(tipo: string) {
    const alvo = !editId ? roteamento[tipo]?.id : undefined
    if (alvo && (!form.atendimento_id || form.atendimento_id === autoAtendRef.current)) {
      autoAtendRef.current = alvo
      setRoteado(true)
      setForm({ ...form, tipo_servico: tipo, atendimento_id: alvo })
    } else {
      if (form.atendimento_id !== autoAtendRef.current) setRoteado(false)
      setForm({ ...form, tipo_servico: tipo })
    }
  }

  async function planejarMes(b: Briefing) {
    if (!b.fee_id) return
    setBusy(true)
    const hoje = new Date(); const mes = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-01`
    const { data, error } = await supabase.rpc('fn_pm_planejamento_do_fee', { p_fee_id: b.fee_id, p_mes: mes })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string; planejamento_id?: string } | null
    if (error || !r?.ok || !r.planejamento_id) { setToast({ texto: error ? erroAmigavel(error, 'Não deu para planejar o briefing.') : codigoAmigavel(r?.erro, 'Não deu para planejar o briefing.') }); return }
    window.location.href = `/dashboard/pm/planejamento?p=${r.planejamento_id}`
  }
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t) }, [toast])

  const kpis = useMemo(() => ({
    // Abertos = ainda em andamento (novo ou em análise), antes de aprovar ou virar job.
    abertos: briefings.filter((b) => ['novo', 'em_analise'].includes(b.status)).length,
    aprovados: briefings.filter((b) => b.status === 'aprovado').length,
    viraramJob: briefings.filter((b) => b.status === 'virou_job').length,
  }), [briefings])

  function abrir(b: Briefing) {
    setForm({
      cliente_id: b.cliente_id ?? '', cliente_nome: b.cliente_id ? (nomes[b.cliente_id] ?? '') : '', titulo: b.titulo,
      objetivo: b.objetivo ?? '', descricao: b.descricao ?? '', publico_alvo: b.publico_alvo ?? '', referencias: b.referencias ?? '',
      tipo_servico: b.tipo_servico ?? '', prazo_desejado: b.prazo_desejado?.slice(0, 10) ?? '', fee_id: b.fee_id ?? '', proposta_origem_id: '',
      atendimento_id: b.atendimento_id ?? '', contato: b.contato ?? '',
    })
    setEditId(b.id); setEditStatus(b.status); setNovo(true)
  }
  // #5461 · "Iniciar briefing" a partir de um serviço vendido: abre o modal já preenchido com os dados do contrato.
  function iniciarBriefing(d: Disponivel) {
    const cliente = d.cliente_nome ?? ''
    const contrato = d.contrato_numero ? ` · ${d.contrato_numero}` : ''
    setForm({
      ...VAZIO,
      cliente_id: d.cliente_id ?? '', cliente_nome: cliente,
      titulo: `Briefing — ${d.servico ?? 'serviço'}${cliente ? ` · ${cliente}` : ''}`.slice(0, 140),
      objetivo: (d.objeto || d.escopo || '').slice(0, 2000),
      tipo_servico: d.servico ?? '',
      descricao: d.condicoes ? `Condições do contrato${contrato}: ${d.condicoes}` : '',
      proposta_origem_id: d.proposta_id,
    })
    setEditId(null); setEditStatus(null); setNovo(true)
  }
  function fechar() { setNovo(false); setEditId(null); setEditStatus(null); setForm(VAZIO); setIntake({}); setConversaAberta(false); setConversa(''); setFaltando([]); setRoteado(false); autoAtendRef.current = '' }

  async function criar() {
    if (!empresa) return
    if (!form.titulo.trim()) { setToast({ texto: 'Informe o título do briefing.' }); return }
    setBusy(true)
    // req 8c772726 · intake dinâmico: num briefing NOVO, as respostas específicas do tipo entram no texto do briefing
    // (e seguem para o job em "Virar job"). Na edição/lançamento do fee não reanexa (evita duplicar).
    const espec = !editId ? especificacoesTexto(form.tipo_servico, intake) : ''
    const descricaoBase = form.descricao.trim()
    const descricaoFinal = espec ? (descricaoBase ? `${descricaoBase}\n\n${espec}` : espec) : descricaoBase
    const campos = {
      cliente_id: form.cliente_id || null, titulo: form.titulo.trim(),
      objetivo: form.objetivo.trim() || null, descricao: descricaoFinal || null,
      publico_alvo: form.publico_alvo.trim() || null, referencias: form.referencias.trim() || null,
      tipo_servico: form.tipo_servico.trim() || null, prazo_desejado: form.prazo_desejado || null,
      atendimento_id: form.atendimento_id || null,  // #12648
      contato: form.contato.trim() || null,  // req acfa5bf5 · contato herdado do cliente (editável)
      ...(form.fee_id ? { fee_id: form.fee_id } : {}),
    }
    if (editId && editStatus === 'novo') {
      // Briefing pendente (nasceu do fee): lançar pela RPC, que move novo → em_analise e tem a guarda de empresa.
      const { data, error } = await supabase.rpc('fn_agency_briefing_lancar', { p_id: editId, p_dados: campos })
      setBusy(false)
      const r = data as { ok?: boolean; erro?: string } | null
      if (error || !r?.ok) { setToast({ texto: error ? erroAmigavel(error, 'Não deu para lançar o briefing.') : codigoAmigavel(r?.erro, 'Não deu para lançar o briefing.') }); return }
      fechar()
      setToast({ texto: 'Briefing lançado. Pronto para o planejamento.' }); void carregar()
      return
    }
    const { error } = editId
      ? await supabase.from('agency_briefings').update({ ...campos, updated_at: new Date().toISOString() }).eq('id', editId).eq('company_id', empresa)
      : await supabase.from('agency_briefings').insert({ ...campos, company_id: empresa, status: 'novo', ...(form.proposta_origem_id ? { proposta_origem_id: form.proposta_origem_id } : {}) })
    setBusy(false)
    if (error) { setToast({ texto: erroAmigavel(error, 'Não foi possível salvar o briefing.') }); return }
    const eraEdicao = !!editId
    fechar()
    setToast({ texto: eraEdicao ? 'Briefing salvo.' : 'Briefing criado.' }); void carregar()
  }

  async function virarJob(b: Briefing) {
    if (!empresa) return
    if (!confirm(`Transformar "${b.titulo}" em job de produção? O briefing inteiro vai junto.`)) return
    setBusy(true)
    // Alerta amarelo "contratado ultrapassado" (blueprint tela 103; nunca bloqueia): avisa se este job passa do
    // contratado do item no período. Mesma RPC da Pauta/Workspace e da tela Contratado × realizado (RD-38).
    let aviso: string | undefined
    if (b.cliente_id) {
      const { data: prev } = await supabase.rpc('fn_pm_job_previa_contratado', { p_company_id: empresa, p_cliente_id: b.cliente_id, p_tipo: b.tipo_servico ?? 'social', p_servico_id: null })
      const pr = prev as { estouraria?: boolean; mensagem?: string } | null
      if (pr?.estouraria) aviso = (pr.mensagem ?? 'Este job ultrapassa o contratado do item no período.') + ' O job foi criado mesmo assim.'
    }
    const { data: job, error } = await supabase.from('agency_jobs').insert({
      company_id: empresa, cliente_id: b.cliente_id, briefing_id: b.id,
      titulo: b.titulo, descricao: briefingParaJob(b) || null, tipo: b.tipo_servico ?? 'social',
      data_prazo: b.prazo_desejado, status: 'nao_iniciada', prioridade: 'normal',
      atendimento_id: b.atendimento_id ?? null,  // #12648: o atendimento do briefing vai para o job
    }).select('id').single()
    if (!error) await supabase.from('agency_briefings').update({ status: 'virou_job', updated_at: new Date().toISOString() }).eq('id', b.id)
    setBusy(false)
    setToast(error ? { texto: erroAmigavel(error, 'Não foi possível criar o job a partir do briefing.') } : { texto: 'Job criado com o briefing completo.', jobId: (job as { id: string } | null)?.id, aviso: error ? undefined : aviso })
    void carregar()
  }

  async function excluir(b: Briefing) {
    if (!empresa) return
    if (!confirm(`Excluir o briefing "${b.titulo}"? Fica registrado quem excluiu e quando (reversível pela auditoria).`)) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_briefing_excluir', { p_id: b.id })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setToast({ texto: error ? erroAmigavel(error, 'Não deu para excluir o briefing.') : codigoAmigavel(r?.erro, 'Não deu para excluir o briefing.') }); return }
    setToast({ texto: 'Briefing excluído.' }); void carregar()
  }

  if (!empresa) return (
    <PaginaPremium titulo="Briefings">
      <div className="p-8 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Selecione uma empresa no topo.</div>
    </PaginaPremium>
  )

  return (
    <>
    <PaginaPremium
      titulo="Briefings"
      subtitulo="O pedido do cliente, registrado do jeito certo — e transformado em job com um toque."
      acaoPrincipal={
        <span className="inline-flex items-center"><button onClick={() => setNovo(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--ps-estrutura)] px-4 py-2.5 text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-contraste,var(--ps-fundo))] shadow-sm hover:opacity-90" data-testid="briefing-novo"><Plus size={15} /> Novo briefing</button><AjudaCampo chave="pm.briefing.novo" /></span>
      }
    >
      <div className="pb-20" data-testid="briefings-page">

        <FaixaKpi
          carregando={loading}
          itens={[
            { rotulo: 'Abertos', valor: String(kpis.abertos), ajudaChave: 'pm.briefing.kpi_abertos' },
            { rotulo: 'Aprovados', valor: String(kpis.aprovados), ajudaChave: 'pm.briefing.kpi_aprovados' },
            { rotulo: 'Viraram job', valor: String(kpis.viraramJob), ajudaChave: 'pm.briefing.kpi_viraram_job' },
          ]}
        />

        {/* #5461 · abas: o que foi vendido (Disponível) × o que já virou briefing (Realizado). */}
        <div className="mb-3 flex items-center gap-1 border-b border-[color:var(--ps-borda)]">
          {([['disponivel', 'Disponível para briefing', disponiveis.length, 'pm.briefing.aba_disponivel'], ['realizado', 'Briefing realizado', briefings.length, 'pm.briefing.aba_realizado']] as [typeof aba, string, number, string][]).map(([k, l, n, chave]) => (
            <span key={k} className="inline-flex items-center">
              <button onClick={() => setAba(k)} data-testid={`aba-${k}`}
                className={`-mb-px rounded-t-lg px-3.5 py-2 text-[length:var(--ps-fs-sm)] font-medium ${aba === k ? 'border-b-2 border-[color:var(--ps-destaque)] text-[color:var(--ps-texto)]' : 'text-[color:var(--ps-texto-suave)] hover:text-[color:var(--ps-texto)]'}`}>
                {l} <span className={`ml-1 rounded-full px-1.5 py-0.5 text-[length:var(--ps-fs-xs)] ${aba === k ? 'bg-[color-mix(in_srgb,var(--ps-destaque)_18%,var(--ps-superficie))] text-[color-mix(in_srgb,var(--ps-destaque)_60%,var(--ps-texto))]' : 'bg-[color-mix(in_srgb,var(--ps-texto)_8%,transparent)] text-[color:var(--ps-texto-suave)]'}`}>{n}</span>
              </button>
              <AjudaCampo chave={chave} />
            </span>
          ))}
        </div>

        {loading ? <div className="p-10 text-center text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Carregando…</div>
          : aba === 'disponivel' ? (
            disponiveis.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-10 text-center">
                <div className="text-[length:var(--ps-fs-base)] font-medium">Nada disponível para briefing</div>
                <p className="mt-1 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Quando um contrato recorrente é ativado no financeiro, os serviços vendidos aparecem aqui para iniciar o briefing.</p>
              </div>
            ) : (
              <div className="grid gap-2" data-testid="disponiveis-lista">
                {disponiveis.map((d, i) => (
                  <div key={`${d.proposta_id}-${d.item_id ?? i}`} className="flex flex-wrap items-center gap-3 rounded-2xl border border-[color-mix(in_srgb,var(--ps-texto)_10%,transparent)] bg-[var(--ps-superficie)] px-4 py-3" data-testid="disponivel-item">
                    <div className="min-w-[220px] flex-1">
                      <div className="font-medium">{d.servico || 'Serviço'}<span className="font-normal text-[color:var(--ps-texto-suave)]"> · {d.cliente_nome || 'cliente'}</span></div>
                      <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                        {d.contrato_numero && <span>contrato {d.contrato_numero}</span>}
                        {(d.quantidade ?? 0) > 0 && <span>{Number(d.quantidade)}{d.unidade ? ` ${d.unidade}` : ''}{d.periodicidade ? ` · ${d.periodicidade}` : ''}</span>}
                        {d.valor_total != null && <span>{brl(Number(d.valor_total))}</span>}
                        {d.data_inicio && <span>início {d.data_inicio.split('-').reverse().join('/')}</span>}
                      </div>
                    </div>
                    {(d.briefings_feitos ?? 0) > 0 && <span className="rounded-full bg-[color-mix(in_srgb,var(--ps-verde)_22%,var(--ps-superficie))] px-2.5 py-0.5 text-[length:var(--ps-fs-xs)] font-semibold text-[color-mix(in_srgb,var(--ps-verde)_55%,var(--ps-texto))]">{d.briefings_feitos} briefing{(d.briefings_feitos ?? 0) > 1 ? 's' : ''} feito{(d.briefings_feitos ?? 0) > 1 ? 's' : ''}</span>}
                    <span className="inline-flex items-center">
                      <button onClick={() => iniciarBriefing(d)} className="inline-flex items-center gap-1.5 rounded-xl bg-[color:var(--ps-texto)] px-3.5 py-1.5 text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-contraste,var(--ps-fundo))] hover:bg-[color-mix(in_srgb,var(--ps-texto)_90%,transparent)]" data-testid="disponivel-iniciar"><Plus size={14} /> Iniciar briefing</button>
                      <AjudaCampo chave="pm.briefing.iniciar_do_contrato" />
                    </span>
                  </div>
                ))}
              </div>
            )
          )
          : briefings.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-10 text-center">
              <div className="text-[length:var(--ps-fs-base)] font-medium">Nenhum briefing ainda</div>
              <p className="mt-1 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Registre o briefing da reunião com o cliente: objetivo, mensagem, entregáveis, prazos e o que evitar.</p>
              <button onClick={() => setNovo(true)} className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[var(--ps-destaque)] px-4 py-2 text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-contraste,var(--ps-fundo))]"><Plus size={14} /> Novo briefing</button>
            </div>
          ) : (
            <div className="grid gap-2">
              {briefings.map((b) => {
                return (
                  <div key={b.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-[color-mix(in_srgb,var(--ps-texto)_10%,transparent)] bg-[var(--ps-superficie)] px-4 py-3" data-testid="briefing-item">
                    <div className="min-w-[200px] flex-1">
                      <div className="font-medium">{b.titulo}<span className="font-normal text-[color:var(--ps-texto-suave)]"> · {b.cliente_id ? (nomes[b.cliente_id] ?? 'cliente') : 'sem cliente'}</span></div>
                      {(b.objetivo || b.descricao) && <div className="mt-0.5 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{resumo(b.objetivo || b.descricao)}</div>}
                      {b.prazo_desejado && <div className="mt-0.5 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">prazo desejado {b.prazo_desejado.split('-').reverse().join('/')}</div>}
                    </div>
                    <StatusBadgePm status={b.status} testId="briefing-status" />
                    <span className="inline-flex items-center"><button onClick={() => abrir(b)} className="rounded-xl border border-[color-mix(in_srgb,var(--ps-texto)_15%,transparent)] px-3 py-1.5 text-[length:var(--ps-fs-xs)] font-medium" data-testid="briefing-abrir">{b.status === 'novo' ? 'Lançar briefing' : 'Abrir'}</button><AjudaCampo chave="pm.briefing.abrir" /></span>
                    {b.fee_id && b.status === 'novo'
                      ? <span className="text-[length:var(--ps-fs-xs)] text-[color-mix(in_srgb,var(--ps-destaque)_55%,var(--ps-texto))]" data-testid="briefing-aguarda-lancamento">Lance o briefing para planejar</span>
                      : b.fee_id
                      ? <span className="inline-flex items-center"><button disabled={busy} onClick={() => void planejarMes(b)} className="inline-flex items-center gap-1 rounded-xl border border-[color:var(--ps-destaque)] px-3 py-1.5 text-[length:var(--ps-fs-xs)] font-medium text-[color-mix(in_srgb,var(--ps-destaque)_60%,var(--ps-texto))] disabled:opacity-40" data-testid="briefing-planejar">Planejar o mês <ArrowRight size={14} /></button><AjudaCampo chave="pm.fee.planejar" /></span>
                      : b.status !== 'virou_job'
                      ? <span className="inline-flex items-center"><button disabled={busy} onClick={() => void virarJob(b)} className="inline-flex items-center gap-1 rounded-xl border border-[color-mix(in_srgb,var(--ps-verde)_55%,var(--ps-texto))] px-3 py-1.5 text-[length:var(--ps-fs-xs)] font-medium text-[color-mix(in_srgb,var(--ps-verde)_55%,var(--ps-texto))] disabled:opacity-40" data-testid="briefing-virar-job">Virar job <ArrowRight size={14} /></button><AjudaCampo chave="pm.briefing.virar_job" /></span>
                      : <span className="inline-flex items-center gap-1 text-[length:var(--ps-fs-xs)] font-medium text-[color-mix(in_srgb,var(--ps-verde)_55%,var(--ps-texto))]"><CheckCircle2 size={14} /> em produção</span>}
                    <span className="inline-flex items-center">
                      <button disabled={busy} onClick={() => void excluir(b)} title="Excluir briefing" aria-label="Excluir briefing" className="inline-flex items-center gap-1 rounded-xl border border-[color-mix(in_srgb,var(--ps-vermelho)_25%,transparent)] px-3 py-1.5 text-[length:var(--ps-fs-xs)] font-medium text-[color-mix(in_srgb,var(--ps-vermelho)_80%,transparent)] disabled:opacity-40" data-testid="briefing-excluir"><Trash2 size={14} /> Excluir</button>
                      <AjudaCampo chave="pm.briefing.excluir" />
                    </span>
                  </div>
                )
              })}
            </div>
          )}
      </div>
    </PaginaPremium>

      {novo && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[color-mix(in_srgb,var(--ps-estrutura)_40%,transparent)] p-0 sm:p-4" onClick={fechar}>
          <div className="min-h-full w-full bg-[var(--ps-superficie)] p-5 sm:mt-8 sm:min-h-0 sm:max-w-5xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()} data-testid="briefing-modal">
            <h2 className="mb-3 text-[length:var(--ps-fs-lg)] font-medium">{editId ? 'Briefing' : 'Novo briefing'}</h2>
            <div className="flex flex-col gap-4 lg:flex-row">
            <div className="space-y-3 lg:min-w-0 lg:flex-1">
              {!editId && (
                <div className="rounded-xl border border-[color-mix(in_srgb,var(--ps-destaque)_40%,transparent)] bg-[color-mix(in_srgb,var(--ps-destaque)_8%,var(--ps-superficie))] p-3" data-ajuda="pm.briefing.da_conversa">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[length:var(--ps-fs-xs)] font-medium text-[color-mix(in_srgb,var(--ps-destaque)_60%,var(--ps-texto))]">
                      Montar a partir da conversa<AjudaCampo chave="pm.briefing.da_conversa" />
                    </span>
                    {!conversaAberta && (
                      <button type="button" onClick={() => setConversaAberta(true)} data-testid="briefing-conversa-abrir"
                        className="rounded-lg border border-[color-mix(in_srgb,var(--ps-destaque)_50%,transparent)] bg-[var(--ps-superficie)] px-3 py-1.5 text-[length:var(--ps-fs-xs)] font-medium text-[color-mix(in_srgb,var(--ps-destaque)_60%,var(--ps-texto))]">Colar conversa</button>
                    )}
                  </div>
                  <p className="mt-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Cole o WhatsApp, e-mail ou transcrição. A IA preenche o briefing e lista o que falta perguntar — confira e edite antes de salvar. O texto colado não é guardado.</p>
                  {conversaAberta && (
                    <div className="mt-2 space-y-2">
                      <textarea rows={6} className={`${inp} resize-y`} value={conversa} onChange={(e) => setConversa(e.target.value)}
                        placeholder="Cole aqui a conversa com o cliente…" data-testid="briefing-conversa-texto" />
                      <div className="flex justify-end gap-2">
                        <button type="button" onClick={() => { setConversaAberta(false); setConversa('') }} className="rounded-lg border border-[color-mix(in_srgb,var(--ps-texto)_15%,transparent)] px-3 py-1.5 text-[length:var(--ps-fs-xs)]">Cancelar</button>
                        <button type="button" disabled={montando} onClick={() => void montarDaConversa()} data-testid="briefing-conversa-montar"
                          className="rounded-lg bg-[color:var(--ps-texto)] px-3 py-1.5 text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-contraste,var(--ps-fundo))] disabled:opacity-40">{montando ? 'Montando…' : 'Montar briefing'}</button>
                      </div>
                    </div>
                  )}
                  {planejamento.length > 0 && (
                    <div className="mt-2 rounded-lg bg-[color-mix(in_srgb,var(--ps-destaque)_12%,var(--ps-superficie))] p-2" data-testid="briefing-planejamento">
                      <div className="inline-flex items-center gap-1 text-[length:var(--ps-fs-xs)] font-semibold text-[color-mix(in_srgb,var(--ps-destaque)_60%,var(--ps-texto))]">
                        Planejamento sugerido<AjudaCampo chave="pm.briefing.planejamento_sugerido" rota="/dashboard/pm/briefings" />
                      </div>
                      <ol className="mt-1 list-decimal pl-4 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                        {planejamento.map((p, i) => <li key={i}>{p}</li>)}
                      </ol>
                      <p className="mt-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Já entrou no texto do briefing — confira e edite antes de salvar.</p>
                    </div>
                  )}
                  {faltando.length > 0 && (
                    <div className="mt-2 rounded-lg bg-[color-mix(in_srgb,var(--ps-destaque)_12%,var(--ps-superficie))] p-2" data-testid="briefing-faltando">
                      <div className="text-[length:var(--ps-fs-xs)] font-semibold text-[color-mix(in_srgb,var(--ps-destaque)_60%,var(--ps-texto))]">O que falta perguntar ao cliente:</div>
                      <ul className="mt-1 list-disc pl-4 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                        {faltando.map((q, i) => <li key={i}>{q}</li>)}
                      </ul>
                    </div>
                  )}
                </div>
              )}
              {form.fee_id && (
                <div className="flex items-center rounded-xl border border-[color-mix(in_srgb,var(--ps-destaque)_40%,transparent)] bg-[color-mix(in_srgb,var(--ps-destaque)_12%,var(--ps-superficie))] px-3 py-2 text-[length:var(--ps-fs-xs)] text-[color-mix(in_srgb,var(--ps-destaque)_60%,var(--ps-texto))]" data-testid="briefing-do-fee">
                  Briefing do fee deste cliente — o planejamento do mês usa este briefing.<AjudaCampo chave="pm.briefing.fee" />
                </div>
              )}
              <ClienteBusca empresa={empresa} valorNome={form.cliente_nome} testId="briefing-cliente"
                onEscolher={(id, nome) => {
                  setForm({ ...form, cliente_id: id, cliente_nome: nome })
                  // req acfa5bf5 · herda o contato do cliente só quando o campo está vazio (nunca sobrescreve o que foi digitado).
                  if (!form.contato.trim()) void (async () => {
                    const { data: cl } = await supabase.from('agency_clientes').select('contato_principal').eq('id', id).maybeSingle()
                    const contatoCli = (cl as { contato_principal: string | null } | null)?.contato_principal ?? ''
                    if (contatoCli) setForm((f) => (f.cliente_id === id && !f.contato.trim() ? { ...f, contato: contatoCli } : f))
                  })()
                }} onLimpar={() => setForm({ ...form, cliente_id: '', cliente_nome: '' })} />
              <label className="block"><span className={rot}>Título *<AjudaCampo chave="pm.briefing.titulo" /></span>
                <input className={inp} value={form.titulo} onChange={(e) => setForm({ ...form, titulo: e.target.value })} placeholder="Ex.: Campanha Dia das Crianças — carrossel + stories" data-testid="briefing-titulo" /></label>
              <label className="block"><span className={rot}>Objetivo<AjudaCampo chave="pm.briefing.objetivo" /></span>
                <textarea rows={4} className={`${inp} resize-y`} value={form.objetivo} onChange={(e) => setForm({ ...form, objetivo: e.target.value })} placeholder="Qual resultado o cliente quer com isso?" data-testid="briefing-objetivo" /></label>
              <BriefingEditor value={form.descricao} onChange={(v) => setForm({ ...form, descricao: v })} ajuda="pm.briefing.texto" testid="briefing-texto" linhas={10} />
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block"><span className={rot}>Público-alvo<AjudaCampo chave="pm.briefing.publico" /></span>
                  <input className={inp} value={form.publico_alvo} onChange={(e) => setForm({ ...form, publico_alvo: e.target.value })} data-testid="briefing-publico" /></label>
                {/* req 8c772726 · tipo de serviço canônico: a escolha revela as perguntas específicas (intake dinâmico). */}
                <label className="block"><span className={rot}>Tipo de serviço<AjudaCampo chave="pm.briefing.tipo" /></span>
                  <select className={inp} value={form.tipo_servico} onChange={(e) => escolherTipo(e.target.value)} data-testid="briefing-tipo">
                    <option value="">—</option>
                    {TIPOS_SERVICO.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
                    {form.tipo_servico && !TIPOS_SERVICO.some((t) => t.v === form.tipo_servico) && <option value={form.tipo_servico}>{form.tipo_servico}</option>}
                  </select></label>
                <label className="block"><span className={rot}>Prazo desejado<AjudaCampo chave="pm.briefing.prazo" /></span>
                  <input type="date" className={inp} value={form.prazo_desejado} onChange={(e) => setForm({ ...form, prazo_desejado: e.target.value })} data-testid="briefing-prazo" /></label>
                <label className="block"><span className={rot}>Referências<AjudaCampo chave="pm.briefing.referencias" /></span>
                  <input className={inp} value={form.referencias} onChange={(e) => setForm({ ...form, referencias: e.target.value })} placeholder="links, exemplos" data-testid="briefing-referencias" /></label>
                {/* #12648: atendimento do briefing — ao virar job, vai sugerido para o job */}
                {/* req 8c772726: o "?" explica o roteamento automático pelo tipo de serviço */}
                <label className="block"><span className={rot}>Atendimento<AjudaCampo chave="pm.briefing.atendimento" /><AjudaCampo chave="pm.briefing.roteamento" /></span>
                  <select className={inp} value={form.atendimento_id} onChange={(e) => { setRoteado(false); autoAtendRef.current = ''; setForm({ ...form, atendimento_id: e.target.value }) }} data-testid="briefing-atendimento">
                    <option value="">—</option>{atendOpts.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
                  </select>
                  {roteado && form.atendimento_id && form.atendimento_id === autoAtendRef.current && (
                    <span className="mt-1 block text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]" data-testid="briefing-roteado">Roteado automaticamente pelo tipo de serviço — você pode trocar.</span>
                  )}</label>
                {/* req acfa5bf5 · Contato do cliente herdado (editável): pré-preenchido do cadastro do cliente/fee,
                    editável só quando muda — evita redigitar o contato em todo documento. */}
                <label className="block"><span className={rot}>Contato do cliente<AjudaCampo chave="pm.briefing.contato" /></span>
                  <input className={inp} value={form.contato} onChange={(e) => setForm({ ...form, contato: e.target.value })} placeholder="quem fala pelo cliente (nome, e-mail ou telefone)" data-testid="briefing-contato" />
                  {form.contato && form.cliente_id && (
                    <span className="mt-1 block text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]" data-testid="briefing-contato-herdado">Herdado do cadastro do cliente — você pode trocar.</span>
                  )}</label>
              </div>
              {/* req 8c772726 · intake dinâmico: perguntas que aparecem conforme o tipo de serviço escolhido (só no briefing novo). */}
              {!editId && INTAKE_CAMPOS[form.tipo_servico] && (
                <div className="rounded-xl border border-[color-mix(in_srgb,var(--ps-destaque)_30%,transparent)] bg-[color-mix(in_srgb,var(--ps-destaque)_6%,var(--ps-superficie))] p-3" data-testid="briefing-intake">
                  <div className="mb-2 text-[length:var(--ps-fs-xs)] font-semibold text-[color-mix(in_srgb,var(--ps-destaque)_60%,var(--ps-texto))]">Perguntas específicas — {TIPOS_SERVICO.find((t) => t.v === form.tipo_servico)?.l}</div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {INTAKE_CAMPOS[form.tipo_servico].map((c) => (
                      <label key={c.campo} className="block"><span className={rot}>{c.rotulo}<AjudaCampo chave={c.chave} /></span>
                        {c.opcoes
                          ? <select className={inp} value={intake[c.campo] ?? ''} onChange={(e) => setIntake({ ...intake, [c.campo]: e.target.value })} data-testid={`intake-${c.campo}`}><option value="">—</option>{c.opcoes.map((o) => <option key={o} value={o}>{o}</option>)}</select>
                          : <input className={inp} value={intake[c.campo] ?? ''} placeholder={c.placeholder} onChange={(e) => setIntake({ ...intake, [c.campo]: e.target.value })} data-testid={`intake-${c.campo}`} />}
                      </label>
                    ))}
                  </div>
                  <p className="mt-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">As respostas entram no texto do briefing e seguem para o job em “Virar job”.</p>
                </div>
              )}
            </div>
            <aside className="lg:w-80 lg:flex-none">
              <BriefingContexto clienteId={form.cliente_id || null} clienteNome={form.cliente_nome} empresa={empresa} />
            </aside>
            </div>
            <div className="sticky bottom-0 mt-4 flex justify-end gap-2 bg-[var(--ps-superficie)] pt-2">
              <button onClick={fechar} className="rounded-xl border border-[color-mix(in_srgb,var(--ps-texto)_15%,transparent)] px-4 py-2 text-[length:var(--ps-fs-sm)]">Cancelar</button>
              <button disabled={busy} onClick={() => void criar()} className="rounded-xl bg-[color:var(--ps-texto)] px-4 py-2 text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-contraste,var(--ps-fundo))] disabled:opacity-40" data-testid="briefing-salvar">{busy ? 'Salvando…' : editId ? 'Salvar briefing' : 'Criar briefing'}</button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-5 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-3 rounded-full bg-[color:var(--ps-texto)] px-4 py-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-contraste,var(--ps-fundo))] shadow-lg" data-testid="briefing-toast">
          {toast.texto}
          {toast.jobId && <Link href={`/dashboard/pm/pauta?job=${toast.jobId}`} className="font-semibold text-[color:var(--ps-destaque)] underline">abrir o job</Link>}
        </div>
      )}
      {toast?.aviso && (
        <div
          role="alert"
          data-testid="briefing-alerta-contratado"
          style={{ position: 'fixed', bottom: 72, left: '50%', transform: 'translateX(-50%)', zIndex: 60, display: 'flex', alignItems: 'flex-start', gap: 8, maxWidth: 'min(92vw, 520px)', background: 'color-mix(in srgb, var(--ps-amarelo) 16%, var(--ps-superficie))', border: '1px solid var(--ps-amarelo)', borderRadius: 'var(--ps-raio-cartao)', padding: '10px 12px', color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-xs)', boxShadow: 'var(--ps-sombra)' }}>
          <AlertTriangle size={16} strokeWidth={1.75} color="var(--ps-amarelo)" aria-hidden style={{ flexShrink: 0, marginTop: 1 }} />
          <span style={{ flex: 1 }}>{toast.aviso}</span>
          <AjudaCampo chave="pm.briefing.alerta_contratado" />
        </div>
      )}
    </>
  )
}
