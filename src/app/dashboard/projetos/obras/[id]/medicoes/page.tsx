'use client'

// Hub · Gestão de Obras · Medições ao cliente (H4 · HBF-5.2/5.5) — aba MEDIÇÕES.
// Esta fatia: criar / listar / aprovar / excluir (rastreável) medições da obra sobre a camada de
// dados publicada (#3818: projetos_obra_medicao + _item, RPCs fn_obra_medicao_criar/_listar/
// _aprovar/_excluir). Chama só RPCs já publicadas e guardadas (fn__guarda_empresa / auth.uid()).
// A PONTE financeira (medição aprovada -> erp_receber na GE) é fechada no NÚCLEO por trigger
// (trg_obra_medicao_gerar_receber, #4397): aprovar a medição gera o título a receber. Esta tela NÃO
// escreve no financeiro — apenas MOSTRA (somente leitura) se a medição aprovada já tem conta a receber
// gerada, com link para o financeiro (critério b: o dado flui para a etapa seguinte).
// RD-95: "?" em todo campo / filtro / indicador / ação. RD-96/RD-100: linguagem e layout próprios.

import { use, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { parseNumBR } from '@/lib/num'
import { MedicaoEtapas } from '@/components/hub/MedicaoEtapas'
import { MedicaoPainelFluxo } from '@/components/hub/MedicaoPainelFluxo'

const ROTA = '/dashboard/projetos/obras/[id]/medicoes'
// RD-106: cores sempre pelos tokens do padrão de tela (--ps-*), nunca hex cravado na tela.
const ESP = 'var(--ps-texto)', BG = 'var(--ps-fundo)', GOLD = 'var(--ps-destaque)', LINE = 'var(--ps-borda)', MUT = 'var(--ps-texto-suave)', VERM = 'var(--ps-vermelho)', VERDE = 'var(--ps-verde)'

// A camada de dados pode chegar à produção depois desta tela; enquanto não chegar, PostgREST
// responde "relation does not exist". RD-98: degrada para aviso de "recurso sendo liberado".
function recursoEmLiberacao(e: unknown): boolean {
  const err = (e && typeof e === 'object' ? e : {}) as { code?: unknown; message?: unknown }
  const code = typeof err.code === 'string' ? err.code : ''
  const msg = typeof err.message === 'string' ? err.message.toLowerCase() : ''
  if (['42P01', 'PGRST202', 'PGRST205'].includes(code)) return true
  // Só o schema cache do PostgREST (relação/função ainda não existe). NUNCA "does not exist"/"not found"
  // genérico: um erro REAL de SQL (ex.: "operator does not exist: record ->> unknown") virava aviso falso
  // de "recurso sendo liberado" e escondia o bug. O erro de verdade tem de aparecer e ser registrado.
  return /schema cache/.test(msg)
}

const brl = (n: number | null | undefined) =>
  (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const fmtData = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'
// Dias corridos desde uma data (para "há quantos dias a medição está parada" — requisito ead5da04).
const diasDesde = (iso: string | null): number =>
  iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000)) : 0

const STATUS_LABEL: Record<string, { l: string; cor: string }> = {
  rascunho: { l: 'Rascunho', cor: MUT },
  aprovada: { l: 'Aprovada', cor: VERDE },
}

type Obra = { id: string; nome: string | null; company_id: string }
type ItemEscopo = {
  id: string; descricao: string | null; unidade: string | null
  quantidade_contratada: number | null; preco_unitario: number | null; valor_contratado: number | null; ordem: number | null
}
type MedicaoItem = {
  obra_item_id: string; descricao: string | null
  percentual: number | null; quantidade: number | null; valor: number | null; valor_contratado: number | null
}
type Medicao = {
  id: string; numero: number; tipo: string; competencia: string | null; status: string
  valor_total: number | null; observacoes: string | null; aprovada_em: string | null; criado_em: string | null
  inss_pct: number | null; iss_pct: number | null; irrf_pct: number | null
  valor_retido: number | null; valor_liquido: number | null
  itens: MedicaoItem[]
}

export default function MedicoesObraPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const [obra, setObra] = useState<Obra | null>(null)
  const [medicoes, setMedicoes] = useState<Medicao[]>([])
  const [itens, setItens] = useState<ItemEscopo[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [emLiberacao, setEmLiberacao] = useState(false)
  const [filtro, setFiltro] = useState<'todas' | 'rascunho' | 'aprovada'>('todas')
  const [expandida, setExpandida] = useState<string | null>(null)
  // Somente leitura: título a receber gerado pela aprovação da medição (trigger do núcleo, #4397).
  // Mapa medicao.id -> { valor, status } do erp_receber (ref_externa_sistema='obra_medicao').
  const [recebiveis, setRecebiveis] = useState<Record<string, { valor: number; status: string }>>({})
  // Medição cujo título a receber está sendo gerado manualmente (desabilita o botão enquanto roda).
  const [gerandoId, setGerandoId] = useState<string | null>(null)
  // Confirmação em modal do padrão PS (RD-106: nunca window.confirm/prompt do navegador). Aprovar, excluir
  // (com motivo) e gerar conta a receber passam por este modal; aoConfirmar recebe o motivo quando pedeMotivo.
  const [confirmacao, setConfirmacao] = useState<{
    titulo: string; mensagem: string; rotuloConfirmar: string; destrutivo?: boolean; pedeMotivo?: boolean
    aoConfirmar: (motivo: string | null) => void | Promise<void>
  } | null>(null)
  const [motivoConfirm, setMotivoConfirm] = useState('')
  const [confirmando, setConfirmando] = useState(false)

  // Formulário de nova medição / edição de rascunho (RD-98 p2). editId != null → editando.
  const [abrirForm, setAbrirForm] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [editNumero, setEditNumero] = useState<number | null>(null)
  const [tipo, setTipo] = useState<'percentual' | 'quantidade'>('percentual')
  const [competencia, setCompetencia] = useState<string>(() => new Date().toISOString().slice(0, 10))
  const [observacoes, setObservacoes] = useState('')
  const [linhas, setLinhas] = useState<Record<string, string>>({})
  const [salvando, setSalvando] = useState(false)

  // Retenção na fonte (INSS/ISS/IRRF) — editável só em rascunho, aplicada no líquido do título.
  const [retId, setRetId] = useState<string | null>(null)
  const [retInss, setRetInss] = useState('')
  const [retIss, setRetIss] = useState('')
  const [retIrrf, setRetIrrf] = useState('')
  const [retSalvando, setRetSalvando] = useState(false)

  function fecharForm() { setAbrirForm(false); setEditId(null); setEditNumero(null); setLinhas({}); setObservacoes('') }
  function novaMedicao() {
    if (abrirForm && !editId) { fecharForm(); return }
    setEditId(null); setEditNumero(null); setLinhas({}); setObservacoes(''); setTipo('percentual')
    setCompetencia(new Date().toISOString().slice(0, 10)); setErro(null); setAbrirForm(true)
  }
  // RD-98 p2 · abre o formulário pré-preenchido com um rascunho (só rascunho pode ser editado).
  function abrirEditar(med: Medicao) {
    setErro(null)
    setEditId(med.id); setEditNumero(med.numero)
    setTipo(med.tipo === 'quantidade' ? 'quantidade' : 'percentual')
    setCompetencia((med.competencia ?? new Date().toISOString()).slice(0, 10))
    setObservacoes(med.observacoes ?? '')
    const pre: Record<string, string> = {}
    for (const it of med.itens) {
      const v = med.tipo === 'percentual' ? it.percentual : it.quantidade
      if (v != null && Number(v) !== 0) pre[it.obra_item_id] = String(v)
    }
    setLinhas(pre); setAbrirForm(true)
  }

  const carregar = useCallback(async () => {
    setCarregando(true); setErro(null); setEmLiberacao(false)
    const { data: o, error: eo } = await supabase
      .from('projetos_obras').select('id, nome, company_id').eq('id', id).maybeSingle()
    if (eo) { setCarregando(false); setErro(erroAmigavel(eo, 'Não foi possível abrir a obra. Tente de novo.')); return }
    if (!o) { setCarregando(false); setObra(null); return }
    setObra(o as Obra)

    const { data: its } = await supabase
      .from('projetos_obra_item')
      .select('id, descricao, unidade, quantidade_contratada, preco_unitario, valor_contratado, ordem')
      .eq('obra_id', id).is('excluido_em', null).order('ordem', { ascending: true, nullsFirst: false })
    setItens((its as ItemEscopo[]) ?? [])

    const { data, error } = await supabase.rpc('fn_obra_medicao_listar', { p_obra_id: id })
    setCarregando(false)
    if (error) {
      if (recursoEmLiberacao(error)) { setEmLiberacao(true); return }
      console.error('fn_obra_medicao_listar falhou', error)
      setErro(erroAmigavel(error, 'Não foi possível carregar as medições. Tente de novo.')); return
    }
    const r = (data ?? {}) as { ok?: boolean; erro?: string; medicoes?: Medicao[] }
    if (r.ok === false) { setErro(r.erro ?? 'Não foi possível carregar as medições.'); return }
    const meds = r.medicoes ?? []
    setMedicoes(meds)

    // Somente leitura: quais medições aprovadas já têm conta a receber gerada (núcleo, #4397).
    // Falha/ausência aqui NÃO quebra a lista — o indicador é opcional e degrada em silêncio (RD-98).
    const aprovadasIds = meds.filter((m) => m.status === 'aprovada').map((m) => m.id)
    if (aprovadasIds.length === 0) { setRecebiveis({}); return }
    try {
      const { data: recs, error: er } = await supabase
        .from('erp_receber')
        .select('valor, status, ref_externa_id')
        .eq('ref_externa_sistema', 'obra_medicao')
        .in('ref_externa_id', aprovadasIds)
      if (er || !recs) { setRecebiveis({}); return }
      const mapa: Record<string, { valor: number; status: string }> = {}
      for (const rec of recs as { valor: number | null; status: string | null; ref_externa_id: string | null }[]) {
        if (rec.ref_externa_id) mapa[rec.ref_externa_id] = { valor: Number(rec.valor) || 0, status: rec.status ?? 'aberto' }
      }
      setRecebiveis(mapa)
    } catch { setRecebiveis({}) }
  }, [id])

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  // Acumulado já APROVADO por item de escopo — usado para mostrar o saldo e evitar passar do contratado.
  const acumPorItem = useMemo(() => {
    const m: Record<string, number> = {}
    for (const med of medicoes) {
      if (med.status !== 'aprovada') continue
      for (const it of med.itens) m[it.obra_item_id] = (m[it.obra_item_id] ?? 0) + (Number(it.valor) || 0)
    }
    return m
  }, [medicoes])

  // Resumo das medições (painel) — só leitura, dos dados já carregados. Requisito blueprint ead5da04.
  // Aprovado = o que já pode virar faturamento; Rascunho = o que está parado esperando aprovação;
  // A receber = títulos na GE já gerados pelas medições aprovadas (ponte com o financeiro).
  const resumo = useMemo(() => {
    let nAprov = 0, vAprov = 0, nRasc = 0, vRasc = 0
    for (const m of medicoes) {
      if (m.status === 'aprovada') { nAprov += 1; vAprov += Number(m.valor_total) || 0 }
      else if (m.status === 'rascunho') { nRasc += 1; vRasc += Number(m.valor_total) || 0 }
    }
    let nReceber = 0, vReceber = 0
    for (const id of Object.keys(recebiveis)) { nReceber += 1; vReceber += recebiveis[id]?.valor || 0 }
    return { nAprov, vAprov, nRasc, vRasc, nReceber, vReceber }
  }, [medicoes, recebiveis])

  const previaValor = useMemo(() => {
    let total = 0
    for (const it of itens) {
      const n = parseNumBR(linhas[it.id]) // aceita vírgula decimal e ponto de milhar BR (#5660)
      if (n == null || n === 0) continue
      const contr = Number(it.valor_contratado) || (Number(it.preco_unitario) || 0) * (Number(it.quantidade_contratada) || 0)
      total += tipo === 'percentual' ? (n / 100) * contr : n * (Number(it.preco_unitario) || 0)
    }
    return total
  }, [linhas, itens, tipo])

  const medicoesFiltradas = medicoes.filter((m) => filtro === 'todas' || m.status === filtro)

  async function salvar() {
    if (!obra) return
    const payload = itens
      .map((it) => {
        const n = parseNumBR(linhas[it.id]) // aceita vírgula decimal e ponto de milhar BR (#5660)
        if (n == null || n === 0) return null
        return tipo === 'percentual'
          ? { obra_item_id: it.id, percentual: n }
          : { obra_item_id: it.id, quantidade: n }
      })
      .filter(Boolean)
    if (payload.length === 0) { setErro('Informe ao menos uma linha de medição (percentual ou quantidade > 0).'); return }
    setSalvando(true); setErro(null)
    const { data, error } = editId
      ? await supabase.rpc('fn_obra_medicao_editar', {
          p_medicao_id: editId, p_tipo: tipo, p_competencia: competencia, p_itens: payload, p_observacoes: observacoes || null,
        })
      : await supabase.rpc('fn_obra_medicao_criar', {
          p_obra_id: id, p_tipo: tipo, p_competencia: competencia, p_itens: payload, p_observacoes: observacoes || null,
        })
    setSalvando(false)
    const acao = editId ? 'salvar a medição' : 'criar a medição'
    if (error) { setErro(erroAmigavel(error, `Não foi possível ${acao}.`)); return }
    const r = (data ?? {}) as { ok?: boolean; erro?: string }
    if (r.ok === false) { setErro(r.erro ?? `Não foi possível ${acao}.`); return }
    fecharForm()
    await carregar()
  }

  function aprovar(med: Medicao) {
    setConfirmacao({
      titulo: `Aprovar medição nº ${med.numero}`,
      mensagem: `Aprovar a medição nº ${med.numero} (${brl(med.valor_total)})? Ela trava o acumulado no contratado e soma a quantidade medida do escopo.`,
      rotuloConfirmar: 'Aprovar medição',
      aoConfirmar: async () => {
        setErro(null)
        const { data, error } = await supabase.rpc('fn_obra_medicao_aprovar', { p_medicao_id: med.id })
        if (error) { setErro(erroAmigavel(error, 'Não foi possível aprovar a medição.')); return }
        const r = (data ?? {}) as { ok?: boolean; erro?: string }
        if (r.ok === false) { setErro(r.erro ?? 'Não foi possível aprovar a medição.'); return }
        await carregar()
      },
    })
  }

  function excluir(med: Medicao) {
    setConfirmacao({
      titulo: `Excluir medição nº ${med.numero}`,
      mensagem: 'Fica registrado quem excluiu e o motivo (a medição não some do histórico). Informe o motivo da exclusão:',
      rotuloConfirmar: 'Excluir medição',
      destrutivo: true,
      pedeMotivo: true,
      aoConfirmar: async (motivo) => {
        setErro(null)
        const { data, error } = await supabase.rpc('fn_obra_medicao_excluir', { p_medicao_id: med.id, p_motivo: motivo || null })
        if (error) { setErro(erroAmigavel(error, 'Não foi possível excluir a medição.')); return }
        const r = (data ?? {}) as { ok?: boolean; erro?: string }
        if (r.ok === false) { setErro(r.erro ?? 'Não foi possível excluir a medição.'); return }
        await carregar()
      },
    })
  }

  // Gera (uma vez, sem duplicar) o título a receber de uma medição APROVADA que ainda não tem.
  // Cobre medições aprovadas antes do elo automático (#4397). Escrita no núcleo via RPC guardada.
  function gerarReceber(med: Medicao) {
    setConfirmacao({
      titulo: `Gerar conta a receber — medição nº ${med.numero}`,
      mensagem: `Gerar a conta a receber da medição nº ${med.numero} (${brl(med.valor_total)})? O cliente passa a ter o título no financeiro. Fazer de novo não duplica.`,
      rotuloConfirmar: 'Gerar conta a receber',
      aoConfirmar: async () => {
        setErro(null); setGerandoId(med.id)
        const { data, error } = await supabase.rpc('fn_obra_medicao_gerar_receber_manual', { p_medicao_id: med.id })
        setGerandoId(null)
        if (error) { setErro(erroAmigavel(error, 'Não foi possível gerar a conta a receber.')); return }
        const r = (data ?? {}) as { ok?: boolean; erro?: string }
        if (r.ok === false) { setErro(r.erro ?? 'Não foi possível gerar a conta a receber.'); return }
        await carregar()
      },
    })
  }

  // Executa a ação confirmada no modal e fecha. Erros aparecem no aviso da própria tela (critério e).
  async function confirmarAcao() {
    if (!confirmacao) return
    setConfirmando(true)
    try { await confirmacao.aoConfirmar(confirmacao.pedeMotivo ? (motivoConfirm.trim() || null) : null) }
    finally { setConfirmando(false); setConfirmacao(null); setMotivoConfirm('') }
  }

  // Abre o editor de retenção (só rascunho), pré-preenchido com os percentuais atuais.
  function abrirRetencao(med: Medicao) {
    if (retId === med.id) { setRetId(null); return }
    setRetId(med.id)
    setRetInss(med.inss_pct && Number(med.inss_pct) !== 0 ? String(med.inss_pct) : '')
    setRetIss(med.iss_pct && Number(med.iss_pct) !== 0 ? String(med.iss_pct) : '')
    setRetIrrf(med.irrf_pct && Number(med.irrf_pct) !== 0 ? String(med.irrf_pct) : '')
  }

  // Salva a retenção da medição em rascunho. O líquido é recalculado no banco (coluna gerada).
  async function salvarRetencao(med: Medicao) {
    const inss = parseNumBR(retInss) ?? 0
    const iss = parseNumBR(retIss) ?? 0
    const irrf = parseNumBR(retIrrf) ?? 0
    if (inss < 0 || iss < 0 || irrf < 0 || inss + iss + irrf > 100) {
      setErro('Retenção inválida: cada percentual de 0 a 100 e a soma até 100%.'); return
    }
    setRetSalvando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_obra_medicao_retencao_salvar', {
      p_medicao_id: med.id, p_inss_pct: inss, p_iss_pct: iss, p_irrf_pct: irrf,
    })
    setRetSalvando(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível salvar a retenção.')); return }
    const r = (data ?? {}) as { ok?: boolean; erro?: string }
    if (r.ok === false) { setErro(r.erro ?? 'Não foi possível salvar a retenção.'); return }
    setRetId(null)
    await carregar()
  }

  const card: React.CSSProperties = { background: 'var(--ps-superficie)', border: `1px solid ${LINE}`, borderRadius: 14, padding: 18 }
  const lbl: React.CSSProperties = { fontSize: 12, fontWeight: 700, color: ESP, display: 'flex', alignItems: 'center', gap: 4 }
  const inp: React.CSSProperties = { border: `1px solid ${LINE}`, borderRadius: 8, padding: '8px 10px', fontSize: 13, color: ESP, background: BG, width: '100%' }
  const btn = (bg: string, fg = 'var(--ps-superficie)'): React.CSSProperties => ({ background: bg, color: fg, border: 'none', borderRadius: 9, padding: '8px 16px', fontSize: 13, fontWeight: 700, cursor: 'pointer' })

  return (
    <div style={{ minHeight: '100vh', background: BG, padding: '20px 16px 80px' }}>
      <div style={{ maxWidth: 1040, margin: '0 auto' }}>
        <Link href={`/dashboard/projetos/obras/${id}/cockpit?area=hub`} style={{ fontSize: 12, color: GOLD, textDecoration: 'none', fontWeight: 600 }}>← Cockpit da obra</Link>

        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
          <h1 style={{ fontSize: 24, fontWeight: 800, color: ESP, margin: 0 }}>Medições</h1>
          {obra?.nome && <span style={{ fontSize: 14, color: MUT }}>{obra.nome}</span>}
        </div>
        <p style={{ fontSize: 13, color: MUT, marginTop: 4, maxWidth: 680 }}>
          Quanto do escopo contratado já foi executado e pode ser faturado. Cada medição soma por item, trava no contratado quando aprovada e fica no histórico (exclusão rastreável).
        </p>

        {erro && <div style={{ ...card, borderColor: VERM, color: VERM, marginTop: 14, fontSize: 13 }}>{erro}</div>}

        {emLiberacao ? (
          <div style={{ ...card, marginTop: 16, color: MUT, fontSize: 13 }}>Recurso de medições sendo liberado para esta empresa. Atualize em instantes.</div>
        ) : carregando ? (
          <div style={{ ...card, marginTop: 16, color: MUT, fontSize: 13 }}>Carregando…</div>
        ) : !obra ? (
          <div style={{ ...card, marginTop: 16, color: MUT, fontSize: 13 }}>Obra não encontrada ou sem acesso.</div>
        ) : (
          <>
            {/* Resumo das medições (painel, só leitura) — requisito ead5da04. Sempre o total da OBRA,
                independente do filtro da lista. Degrada para nada quando ainda não há medição. */}
            {medicoes.length > 0 && (
              <div
                style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, marginTop: 16 }}
                data-testid="med-resumo"
              >
                <div style={{ ...card, padding: 14 }}>
                  <div style={lbl}>Aprovadas <AjudaCampo chave="projetos.medicao.resumo_aprovado" rota={ROTA} /></div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: VERDE, marginTop: 6 }}>{brl(resumo.vAprov)}</div>
                  <div style={{ fontSize: 12, color: MUT, marginTop: 2 }}>{resumo.nAprov} {resumo.nAprov === 1 ? 'medição aprovada' : 'medições aprovadas'}</div>
                </div>
                <div style={{ ...card, padding: 14 }}>
                  <div style={lbl}>Aguardando aprovação <AjudaCampo chave="projetos.medicao.resumo_rascunho" rota={ROTA} /></div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: resumo.nRasc > 0 ? GOLD : MUT, marginTop: 6 }}>{brl(resumo.vRasc)}</div>
                  <div style={{ fontSize: 12, color: MUT, marginTop: 2 }}>{resumo.nRasc} em rascunho</div>
                </div>
                <div style={{ ...card, padding: 14 }}>
                  <div style={lbl}>Conta a receber gerada <AjudaCampo chave="projetos.medicao.resumo_receber" rota={ROTA} /></div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: ESP, marginTop: 6 }}>{brl(resumo.vReceber)}</div>
                  <div style={{ fontSize: 12, color: MUT, marginTop: 2 }}>{resumo.nReceber} título{resumo.nReceber === 1 ? '' : 's'} na Gestão Empresarial</div>
                </div>
              </div>
            )}

            {/* Painel de fluxo: em que etapa cada medição está, há quantos dias, com quem, previsto por
                semana e devolvidas com motivo (requisito ead5da04 — complementa o resumo por status). */}
            <MedicaoPainelFluxo obraId={id} />

            {/* Barra de ações + filtro */}
            <div style={{ display: 'flex', gap: 10, marginTop: 16, alignItems: 'center', flexWrap: 'wrap' }}>
              <button onClick={() => novaMedicao()} style={btn(GOLD, ESP)} data-testid="med-nova">
                {abrirForm && !editId ? 'Fechar' : '+ Nova medição'}
              </button>
              <AjudaCampo chave="projetos.medicao.criar" rota={ROTA} />
              <span style={{ flex: 1 }} />
              <label style={{ ...lbl, fontWeight: 600 }}>
                Mostrar <AjudaCampo chave="projetos.medicao.filtro_status" rota={ROTA} />
              </label>
              <select value={filtro} onChange={(e) => setFiltro(e.target.value as typeof filtro)} style={{ ...inp, width: 'auto' }} data-testid="med-filtro">
                <option value="todas">Todas</option>
                <option value="rascunho">Rascunho</option>
                <option value="aprovada">Aprovada</option>
              </select>
            </div>

            {/* Formulário de nova medição */}
            {abrirForm && (
              <div style={{ ...card, marginTop: 12 }} data-testid="med-form">
                {editId && <div style={{ fontSize: 14, fontWeight: 800, color: ESP, marginBottom: 10 }}>Editar rascunho — Medição nº {editNumero}</div>}
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 180 }} data-ajuda="projetos.medicao.tipo">
                    <div style={lbl}>Medir por <AjudaCampo chave="projetos.medicao.tipo" rota={ROTA} /></div>
                    <select value={tipo} onChange={(e) => { setTipo(e.target.value as typeof tipo); setLinhas({}) }} style={{ ...inp, marginTop: 4 }} data-testid="med-tipo">
                      <option value="percentual">% do contratado</option>
                      <option value="quantidade">Quantidade executada</option>
                    </select>
                  </div>
                  <div style={{ minWidth: 180 }} data-ajuda="projetos.medicao.competencia">
                    <div style={lbl}>Competência <AjudaCampo chave="projetos.medicao.competencia" rota={ROTA} /></div>
                    <input type="date" value={competencia} onChange={(e) => setCompetencia(e.target.value)} style={{ ...inp, marginTop: 4 }} data-testid="med-competencia" />
                  </div>
                </div>

                <div style={{ ...lbl, marginTop: 14 }}>Linhas da medição <AjudaCampo chave="projetos.medicao.linhas" rota={ROTA} /></div>
                {itens.length === 0 ? (
                  <p style={{ fontSize: 13, color: MUT, marginTop: 6 }}>Esta obra ainda não tem itens de escopo contratado. Cadastre o contrato/escopo da obra antes de medir.</p>
                ) : (
                  <div style={{ marginTop: 6, overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }} data-ajuda="projetos.medicao.linhas">
                      <thead>
                        <tr style={{ color: MUT, textAlign: 'left' }}>
                          <th style={{ padding: '6px 8px' }}>Item</th>
                          <th style={{ padding: '6px 8px', textAlign: 'right' }}>Contratado</th>
                          <th style={{ padding: '6px 8px', textAlign: 'right' }}>Já aprovado</th>
                          <th style={{ padding: '6px 8px', textAlign: 'right', width: 150 }}>{tipo === 'percentual' ? '% desta medição' : 'Qtd. desta medição'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {itens.map((it) => {
                          const contr = Number(it.valor_contratado) || (Number(it.preco_unitario) || 0) * (Number(it.quantidade_contratada) || 0)
                          const acum = acumPorItem[it.id] ?? 0
                          return (
                            <tr key={it.id} style={{ borderTop: `1px solid ${LINE}` }}>
                              <td style={{ padding: '6px 8px', color: ESP }}>{it.descricao || '—'}{it.unidade ? <span style={{ color: MUT }}> ({it.unidade})</span> : null}</td>
                              <td style={{ padding: '6px 8px', textAlign: 'right', color: ESP }}>{brl(contr)}</td>
                              <td style={{ padding: '6px 8px', textAlign: 'right', color: MUT }}>{brl(acum)}</td>
                              <td style={{ padding: '6px 8px', textAlign: 'right' }}>
                                <input
                                  inputMode="decimal"
                                  value={linhas[it.id] ?? ''}
                                  onChange={(e) => setLinhas((p) => ({ ...p, [it.id]: e.target.value }))}
                                  placeholder={tipo === 'percentual' ? '0' : '0'}
                                  style={{ ...inp, textAlign: 'right' }}
                                  data-testid={`med-linha-${it.id}`}
                                />
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                <div data-ajuda="projetos.medicao.observacoes">
                  <div style={{ ...lbl, marginTop: 14 }}>Observações <AjudaCampo chave="projetos.medicao.observacoes" rota={ROTA} /></div>
                  <textarea value={observacoes} onChange={(e) => setObservacoes(e.target.value)} rows={2} style={{ ...inp, marginTop: 4, resize: 'vertical' }} placeholder="Opcional — ex.: medição referente à etapa de fundação concluída." data-testid="med-obs" />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, flexWrap: 'wrap' }}>
                  <div style={{ fontSize: 13, color: ESP }}>
                    <span style={{ color: MUT }}>Valor desta medição </span>
                    <AjudaCampo chave="projetos.medicao.valor_total" rota={ROTA} />
                    <strong style={{ marginLeft: 6 }}>{brl(previaValor)}</strong>
                  </div>
                  <span style={{ flex: 1 }} />
                  {editId && (
                    <button onClick={() => fecharForm()} disabled={salvando} style={{ ...btn('transparent', ESP), border: `1px solid ${LINE}` }} data-testid="med-cancelar-edicao">
                      Cancelar
                    </button>
                  )}
                  <button onClick={() => void salvar()} disabled={salvando || itens.length === 0} style={{ ...btn(ESP), opacity: salvando || itens.length === 0 ? 0.6 : 1 }} data-testid="med-salvar">
                    {salvando ? 'Salvando…' : editId ? 'Salvar alterações' : 'Lançar medição'}
                  </button>
                </div>
              </div>
            )}

            {/* Lista de medições */}
            <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {medicoesFiltradas.length === 0 ? (
                <div style={{ ...card, color: MUT, fontSize: 13 }}>
                  {medicoes.length === 0 ? 'Nenhuma medição lançada nesta obra ainda. Use “+ Nova medição” para registrar quanto do escopo já foi executado.' : 'Nenhuma medição no filtro selecionado.'}
                </div>
              ) : medicoesFiltradas.map((med) => {
                const st = STATUS_LABEL[med.status] ?? { l: med.status, cor: MUT }
                const aberta = expandida === med.id
                return (
                  <div key={med.id} style={card} data-testid={`med-row-${med.numero}`}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                      <strong style={{ color: ESP, fontSize: 15 }}>Medição nº {med.numero}</strong>
                      <span style={{ fontSize: 12, fontWeight: 700, color: st.cor, border: `1px solid ${st.cor}`, borderRadius: 999, padding: '2px 10px' }}>{st.l}</span>
                      <span style={{ fontSize: 12, color: MUT }}>Competência {fmtData(med.competencia)}</span>
                      <span style={{ fontSize: 12, color: MUT }}>{med.tipo === 'percentual' ? 'Por %' : 'Por quantidade'}</span>
                      {med.status === 'rascunho' && med.criado_em && (
                        <span style={{ fontSize: 12, color: GOLD, display: 'inline-flex', alignItems: 'center', gap: 4 }} data-testid={`med-dias-${med.numero}`}>
                          Aguardando há {diasDesde(med.criado_em)} dia{diasDesde(med.criado_em) === 1 ? '' : 's'}
                          <AjudaCampo chave="projetos.medicao.dias_parada" rota={ROTA} />
                        </span>
                      )}
                      <span style={{ flex: 1 }} />
                      <strong style={{ color: ESP, fontSize: 15 }}>{brl(med.valor_total)}</strong>
                    </div>
                    {med.observacoes && <p style={{ fontSize: 13, color: MUT, margin: '8px 0 0' }}>{med.observacoes}</p>}

                    {/* Retenção na fonte aplicada: o título a receber nasce pelo líquido (bruto - INSS/ISS/IRRF). */}
                    {Number(med.valor_retido) > 0 && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap', fontSize: 13, color: ESP }} data-testid={`med-retencao-${med.numero}`}>
                        <span style={{ color: MUT }}>
                          Retenção na fonte: INSS {Number(med.inss_pct) || 0}% · ISS {Number(med.iss_pct) || 0}% · IRRF {Number(med.irrf_pct) || 0}% = <strong style={{ color: VERM }}>− {brl(med.valor_retido)}</strong>
                        </span>
                        <span>Líquido a receber <strong>{brl(med.valor_liquido)}</strong></span>
                        <AjudaCampo chave="projetos.medicao.valor_liquido" rota={ROTA} />
                      </div>
                    )}

                    {/* Somente leitura: conta a receber gerada pela aprovação (núcleo, #4397). Critério b. */}
                    {med.status === 'aprovada' && recebiveis[med.id] && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 10, flexWrap: 'wrap', fontSize: 13 }} data-testid={`med-receber-${med.numero}`}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: VERDE, border: `1px solid ${VERDE}`, borderRadius: 999, padding: '2px 10px' }}>Conta a receber gerada</span>
                        <span style={{ color: ESP }}>{brl(recebiveis[med.id].valor)}</span>
                        <span style={{ color: MUT }}>· {recebiveis[med.id].status}</span>
                        <Link href="/dashboard/financeiro/receber" style={{ color: GOLD, textDecoration: 'none', fontWeight: 600 }}>Ver no financeiro →</Link>
                        <AjudaCampo chave="projetos.medicao.receber_gerado" rota={ROTA} />
                      </div>
                    )}

                    {/* Medição aprovada SEM título a receber (ex.: aprovada antes do elo automático #4397):
                        ação para gerar o título uma vez, sem duplicar (RPC guardada do núcleo). Critério b. */}
                    {med.status === 'aprovada' && !recebiveis[med.id] && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 10, flexWrap: 'wrap', fontSize: 13 }} data-testid={`med-gerar-receber-${med.numero}`}>
                        <span style={{ color: MUT }}>Sem conta a receber ainda.</span>
                        <button onClick={() => gerarReceber(med)} disabled={gerandoId === med.id} style={{ ...btn(VERDE), opacity: gerandoId === med.id ? 0.6 : 1, cursor: gerandoId === med.id ? 'default' : 'pointer' }}>
                          {gerandoId === med.id ? 'Gerando…' : 'Gerar conta a receber'}
                        </button>
                        <AjudaCampo chave="projetos.medicao.gerar_receber" rota={ROTA} />
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                      <button onClick={() => setExpandida(aberta ? null : med.id)} style={{ ...btn('transparent', GOLD), padding: '6px 10px', border: `1px solid ${LINE}` }}>
                        {aberta ? 'Ocultar itens' : `Ver itens (${med.itens.length})`}
                      </button>
                      {med.status === 'rascunho' && (
                        <>
                          <button onClick={() => abrirEditar(med)} style={{ ...btn('transparent', ESP), padding: '6px 10px', border: `1px solid ${LINE}` }} data-testid={`med-editar-${med.numero}`}>Editar</button>
                          <AjudaCampo chave="projetos.medicao.editar" rota={ROTA} />
                          <button onClick={() => abrirRetencao(med)} style={{ ...btn('transparent', ESP), padding: '6px 10px', border: `1px solid ${LINE}` }} data-testid={`med-retencao-abrir-${med.numero}`}>
                            {retId === med.id ? 'Fechar retenção' : 'Retenção'}
                          </button>
                          <AjudaCampo chave="projetos.medicao.inss_pct" rota={ROTA} />
                          <button onClick={() => void aprovar(med)} style={btn(VERDE)} data-testid={`med-aprovar-${med.numero}`}>Aprovar</button>
                          <AjudaCampo chave="projetos.medicao.aprovar" rota={ROTA} />
                        </>
                      )}
                      <span style={{ flex: 1 }} />
                      <button onClick={() => void excluir(med)} style={{ ...btn('transparent', VERM), padding: '6px 10px', border: `1px solid ${VERM}` }} data-testid={`med-excluir-${med.numero}`}>Excluir</button>
                      <AjudaCampo chave="projetos.medicao.excluir" rota={ROTA} />
                    </div>

                    {/* Editor de retenção na fonte (só rascunho). O líquido é recalculado no banco. */}
                    {med.status === 'rascunho' && retId === med.id && (
                      <div style={{ marginTop: 12, padding: 14, border: `1px dashed ${LINE}`, borderRadius: 10, background: BG }} data-testid={`med-retencao-form-${med.numero}`}>
                        <div style={{ fontSize: 13, fontWeight: 800, color: ESP, marginBottom: 4 }}>Retenção na fonte (opcional)</div>
                        <p style={{ fontSize: 12, color: MUT, margin: '0 0 10px', maxWidth: 560 }}>
                          Quando o cliente retém impostos na fonte, informe os percentuais. O título a receber nasce pelo líquido (bruto − retenções). Deixe em branco se não há retenção.
                        </p>
                        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                          <div style={{ minWidth: 130 }} data-ajuda="projetos.medicao.inss_pct">
                            <div style={lbl}>INSS retido (%) <AjudaCampo chave="projetos.medicao.inss_pct" rota={ROTA} /></div>
                            <input inputMode="decimal" value={retInss} onChange={(e) => setRetInss(e.target.value)} placeholder="0" style={{ ...inp, marginTop: 4, textAlign: 'right' }} data-testid={`med-ret-inss-${med.numero}`} />
                          </div>
                          <div style={{ minWidth: 130 }} data-ajuda="projetos.medicao.iss_pct">
                            <div style={lbl}>ISS retido (%) <AjudaCampo chave="projetos.medicao.iss_pct" rota={ROTA} /></div>
                            <input inputMode="decimal" value={retIss} onChange={(e) => setRetIss(e.target.value)} placeholder="0" style={{ ...inp, marginTop: 4, textAlign: 'right' }} data-testid={`med-ret-iss-${med.numero}`} />
                          </div>
                          <div style={{ minWidth: 130 }} data-ajuda="projetos.medicao.irrf_pct">
                            <div style={lbl}>IRRF retido (%) <AjudaCampo chave="projetos.medicao.irrf_pct" rota={ROTA} /></div>
                            <input inputMode="decimal" value={retIrrf} onChange={(e) => setRetIrrf(e.target.value)} placeholder="0" style={{ ...inp, marginTop: 4, textAlign: 'right' }} data-testid={`med-ret-irrf-${med.numero}`} />
                          </div>
                          <div style={{ fontSize: 13, color: ESP }} data-ajuda="projetos.medicao.valor_liquido">
                            <div style={{ color: MUT }}>Líquido estimado <AjudaCampo chave="projetos.medicao.valor_liquido" rota={ROTA} /></div>
                            <strong>{brl((Number(med.valor_total) || 0) * (1 - Math.min(100, (parseNumBR(retInss) ?? 0) + (parseNumBR(retIss) ?? 0) + (parseNumBR(retIrrf) ?? 0)) / 100))}</strong>
                          </div>
                          <span style={{ flex: 1 }} />
                          <button onClick={() => void salvarRetencao(med)} disabled={retSalvando} style={{ ...btn(ESP), opacity: retSalvando ? 0.6 : 1 }} data-testid={`med-ret-salvar-${med.numero}`}>
                            {retSalvando ? 'Salvando…' : 'Salvar retenção'}
                          </button>
                        </div>
                      </div>
                    )}

                    {aberta && (
                      <MedicaoEtapas medicaoId={med.id} onMudou={() => void carregar()} />
                    )}

                    {aberta && (
                      <div style={{ marginTop: 12, overflowX: 'auto' }}>
                        <div style={{ ...lbl, marginBottom: 4 }}>Acumulado × contratado <AjudaCampo chave="projetos.medicao.acumulado" rota={ROTA} /></div>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                          <thead>
                            <tr style={{ color: MUT, textAlign: 'left' }}>
                              <th style={{ padding: '6px 8px' }}>Item</th>
                              <th style={{ padding: '6px 8px', textAlign: 'right' }}>{med.tipo === 'percentual' ? '%' : 'Qtd.'}</th>
                              <th style={{ padding: '6px 8px', textAlign: 'right' }}>Valor</th>
                              <th style={{ padding: '6px 8px', textAlign: 'right' }}>Contratado</th>
                            </tr>
                          </thead>
                          <tbody>
                            {med.itens.map((it) => (
                              <tr key={it.obra_item_id} style={{ borderTop: `1px solid ${LINE}` }}>
                                <td style={{ padding: '6px 8px', color: ESP }}>{it.descricao || '—'}</td>
                                <td style={{ padding: '6px 8px', textAlign: 'right', color: ESP }}>{med.tipo === 'percentual' ? `${Number(it.percentual) || 0}%` : (Number(it.quantidade) || 0)}</td>
                                <td style={{ padding: '6px 8px', textAlign: 'right', color: ESP }}>{brl(it.valor)}</td>
                                <td style={{ padding: '6px 8px', textAlign: 'right', color: MUT }}>{brl(it.valor_contratado)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>

      {/* Confirmação no padrão PS (RD-106) — substitui window.confirm/prompt. */}
      {confirmacao && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => { if (!confirmando) { setConfirmacao(null); setMotivoConfirm('') } }}
          style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-estrutura) 45%, transparent)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            data-ajuda="projetos.medicao.confirmar"
            style={{ ...card, width: '100%', maxWidth: 460, boxShadow: 'var(--ps-sombra)' }}
          >
            <div style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 800, color: ESP }}>{confirmacao.titulo}</div>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: MUT, marginTop: 8 }}>{confirmacao.mensagem}</p>
            {confirmacao.pedeMotivo && (
              <textarea
                value={motivoConfirm}
                onChange={(e) => setMotivoConfirm(e.target.value)}
                rows={3}
                placeholder="Motivo da exclusão"
                data-testid="med-motivo-exclusao"
                style={{ ...inp, marginTop: 10, resize: 'vertical' }}
              />
            )}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16, flexWrap: 'wrap' }}>
              <button type="button" onClick={() => { setConfirmacao(null); setMotivoConfirm('') }} disabled={confirmando} style={btn(BG, ESP)} data-testid="med-confirma-voltar">Voltar</button>
              <button type="button" onClick={() => void confirmarAcao()} disabled={confirmando} style={btn(confirmacao.destrutivo ? VERM : GOLD, confirmacao.destrutivo ? 'var(--ps-superficie)' : ESP)} data-testid="med-confirma-ok">{confirmando ? 'Processando…' : confirmacao.rotuloConfirmar}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
