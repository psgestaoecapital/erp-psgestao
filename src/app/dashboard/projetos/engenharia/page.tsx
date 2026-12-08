'use client'
// Engenharia · Take-off MANUAL (Hub Projetos). RD-26: NÃO recria o motor — liga às MESMAS RPCs/views
// do Takeoff por IA (takeoff/page.tsx). A única diferença é a ENTRADA: aqui o ambiente é digitado à mão
// (sem upload de DWG/planta). Fluxo em 3 passos: (1) novo take-off → (2) ambientes+áreas+serviços →
// (3) gerar orçamento e ver o BOM/mão-de-obra sair sozinho. Zero backend novo, zero migration.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Ruler, Plus, Check, Sparkles, AlertTriangle, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { comPrazo } from '@/lib/comPrazo'
import { parseNumBR } from '@/lib/num'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'

// HB0 / RD-98 p2 (auditor F20): esta tela nunca mostra erro cru do Postgres (ex.: "null value in column
// unidade"). Aviso que nós mesmos escrevemos (já em português) passa como está; erro de banco/rede/RPC passa
// por erroAmigavel com uma mensagem de contexto. Mesma doutrina da tela gêmea (Take-off por IA).
class AvisoTela extends Error {}
const falhaTela = (e: unknown, contexto = 'Não foi possível concluir o take-off. Tente de novo.') =>
  (e instanceof AvisoTela ? e.message : erroAmigavel(e, contexto))

function useEmpresaSelecionada(): { companyId: string | null } {
  const [companyId, setCompanyId] = useState<string | null>(null)
  useEffect(() => {
    const read = () => {
      if (typeof window === 'undefined') return null
      const v = localStorage.getItem('ps_empresa_sel')
      if (!v || v === 'consolidado' || v.startsWith('group_')) return null
      return v
    }
    setCompanyId(read())
    const t = setInterval(() => { const v = read(); setCompanyId((p) => (p === v ? p : v)) }, 800)
    return () => clearInterval(t)
  }, [])
  return { companyId }
}

const ESP = '#3D2314'; const BG = '#FAF7F2'; const GOLD = '#C8941A'; const LINE = '#E7DECF'; const ESP60 = 'rgba(61,35,20,0.55)'
const money = (n: number) => (n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
// #5660: aceita vírgula decimal e ponto de milhar (fonte única parseNumBR, src/lib/num.ts).
// Garbage (ex.: "abc") vira null em vez de NaN — valor opcional não informado.
const num = (v: string) => parseNumBR(v)

type Orc = { id: string; numero: string | null; cliente_nome: string | null; status: string }
type Servico = { id: string; codigo: string | null; nome: string; unidade: string | null; custo_unitario_total: number | null }
type Planta = { id: string; nome: string; status: string; created_at: string }
type BaseCalc = 'area' | 'perimetro' | 'pe_direito_parede'
type Ambiente = {
  id: string; nome: string; area_m2: number | null; perimetro_ml: number | null; pe_direito_m: number | null
  confirmado: boolean; servico_id: string | null; base_calculo: BaseCalc
}
type ItemGerado = { id: string; produto_nome: string | null; servico_descricao: string | null; unidade: string | null; quantidade: number | null; preco_unitario: number | null; subtotal: number | null }
type BomRow = { servico_id: string; servico_nome: string | null; tipo: string | null; item_nome: string | null; item_categoria: string | null; quantidade: number | null; unidade: string | null; custo_unitario: number | null; custo_total: number | null }

// quantidade "explodida" de um ambiente conforme a base de cálculo — MESMA regra do fn_takeoff_gerar_orcamento.
function qtdAmbiente(a: Ambiente): number {
  if (a.base_calculo === 'perimetro') return a.perimetro_ml ?? 0
  if (a.base_calculo === 'pe_direito_parede') return (a.perimetro_ml ?? 0) * (a.pe_direito_m ?? 0)
  return a.area_m2 ?? 0
}

export default function EngenhariaPage() {
  const { companyId } = useEmpresaSelecionada()
  const [orcamentos, setOrcamentos] = useState<Orc[]>([])
  const [orcId, setOrcId] = useState('')
  const [servicos, setServicos] = useState<Servico[]>([])
  const [plantas, setPlantas] = useState<Planta[]>([])
  const [planta, setPlanta] = useState<Planta | null>(null)
  const [ambientes, setAmbientes] = useState<Ambiente[]>([])
  const [itensGerados, setItensGerados] = useState<ItemGerado[]>([])
  const [bom, setBom] = useState<BomRow[]>([])
  const [addAberto, setAddAberto] = useState(false)
  const [novoAberto, setNovoAberto] = useState(false)
  const [novoNome, setNovoNome] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(true)
  // RD-106: confirmação/entrada sempre em modal do padrão PS (nunca window.confirm/prompt do navegador).
  const [excluirAmb, setExcluirAmb] = useState<Ambiente | null>(null)
  const [confirmTakeoff, setConfirmTakeoff] = useState(false)
  const [motivoTakeoff, setMotivoTakeoff] = useState('')

  // Catálogo (dropdowns) + orçamentos de destino + take-offs existentes p/ retomar.
  const recarregarPlantas = useCallback(async () => {
    if (!companyId) return
    const { data } = await supabase.from('erp_obra_planta')
      .select('id,nome,status,created_at').eq('company_id', companyId).is('deleted_at', null)
      .order('created_at', { ascending: false }).limit(50)
    setPlantas((data as Planta[]) ?? [])
  }, [companyId])

  useEffect(() => {
    if (!companyId) return
    let alive = true
    ;(async () => {
      const { data: o } = await supabase.from('erp_orcamentos').select('id,numero,cliente_nome,status')
        .eq('company_id', companyId).in('status', ['rascunho', 'enviado', 'aprovado']).order('created_at', { ascending: false }).limit(50)
      const { data: s } = await supabase.from('v_projetos_servicos_catalogo').select('id,codigo,nome,unidade,custo_unitario_total')
        .eq('ativo', true).order('nome').limit(500)
      if (!alive) return
      setOrcamentos((o as Orc[]) ?? [])
      setServicos((s as Servico[]) ?? [])
      setCarregando(false)
    })()
    void recarregarPlantas()
    return () => { alive = false }
  }, [companyId, recarregarPlantas])

  const recarregarAmbientes = useCallback(async (plantaId: string) => {
    const { data } = await supabase.from('erp_obra_planta_ambiente')
      .select('id,nome,area_m2,perimetro_ml,pe_direito_m,confirmado,servico_id,base_calculo')
      .eq('planta_id', plantaId).is('deleted_at', null).order('nome')
    setAmbientes((data as Ambiente[]) ?? [])
  }, [])

  const abrirPlanta = async (p: Planta) => {
    setPlanta(p); setItensGerados([]); setBom([]); setErro(null); setMsg(null)
    await recarregarAmbientes(p.id)
  }

  // Sugere o serviço de cada ambiente sem serviço, por palavra-chave da empresa (IA sugere, humano confirma).
  const sugerir = async () => {
    if (!companyId || !planta) return
    setBusy(true); setErro(null); setMsg(null)
    try {
      const { data, error } = await supabase.rpc('fn_takeoff_sugerir_servicos', { p_company_id: companyId, p_planta_id: planta.id })
      if (error) throw error
      const j = data as { ok?: boolean; erro?: string; sugeridos?: number } | null
      if (!j?.ok) { setErro(j?.erro === 'sem_acesso' ? 'Sem acesso a esta empresa.' : (j?.erro ?? 'Falha ao sugerir serviços.')); return }
      await recarregarAmbientes(planta.id)
      setMsg((j.sugeridos ?? 0) > 0
        ? `${j.sugeridos} ambiente(s) receberam serviço sugerido — a base de cálculo foi ajustada pela unidade. Confira e confirme (a IA sugere, você confirma).`
        : 'Nenhuma sugestão encontrada. Cadastre palavras-chave dos serviços no Catálogo (ex.: "sala" → Forro).')
    } catch (e) { setErro(falhaTela(e, 'Não foi possível sugerir serviços. Tente de novo.')) } finally { setBusy(false) }
  }

  // Passo 1 · novo take-off manual (sem DWG). fn_takeoff_planta_salvar aceita arquivo 'manual'.
  const novoTakeoff = async () => {
    if (!companyId) return
    const nome = novoNome.trim()
    if (!nome) return
    setBusy(true); setErro(null); setMsg(null)
    try {
      const { data, error } = await supabase.rpc('fn_takeoff_planta_salvar', {
        p_company_id: companyId, p_nome: nome, p_arquivo_path: 'manual', p_arquivo_tipo: 'manual',
        p_orcamento_id: orcId || null, p_escala: null, p_arquivo_hash: null,
      })
      if (error) throw error
      const id = data as string
      await recarregarPlantas()
      await abrirPlanta({ id, nome, status: 'rascunho', created_at: new Date(0).toISOString() })
      setNovoAberto(false); setNovoNome('')
      setMsg('Take-off criado. Adicione ambientes e vincule serviços.')
    } catch (e) { setErro(falhaTela(e, 'Não foi possível criar o take-off. Tente de novo.')) } finally { setBusy(false) }
  }

  // Passo 2 · atualizar ambiente (serviço, base, confirmar, medidas) — mesma RPC do takeoff IA.
  const atualizarAmb = async (a: Ambiente, patch: Partial<Ambiente>) => {
    const next = { ...a, ...patch }
    setAmbientes((prev) => prev.map((x) => (x.id === a.id ? next : x)))
    if (!companyId) return
    setErro(null)
    try {
      const { error } = await supabase.rpc('fn_takeoff_ambiente_atualizar', {
        p_company_id: companyId, p_id: a.id,
        p_nome: next.nome, p_area_m2: next.area_m2, p_perimetro_ml: next.perimetro_ml, p_pe_direito_m: next.pe_direito_m,
        p_servico_id: next.servico_id, p_base_calculo: next.base_calculo, p_confirmado: next.confirmado,
      })
      if (error) throw error
      // Ao trocar o serviço, o trigger ajusta a base pela unidade — reflete o valor REAL do banco (RD-51).
      if ('servico_id' in patch) {
        const { data } = await supabase.from('erp_obra_planta_ambiente').select('base_calculo').eq('id', a.id).single()
        const base = (data as { base_calculo?: BaseCalc } | null)?.base_calculo
        if (base) setAmbientes((prev) => prev.map((x) => (x.id === a.id ? { ...x, base_calculo: base } : x)))
      }
    } catch (e) {
      // Falhou no servidor: desfaz a mudança otimista e avisa em linguagem de usuário (nunca erro cru).
      setAmbientes((prev) => prev.map((x) => (x.id === a.id ? a : x)))
      setErro(falhaTela(e, 'Não foi possível salvar a alteração do ambiente. Tente de novo.'))
    }
  }

  const adicionarAmbiente = async (form: { nome: string; area_m2: string; largura_m: string; comprimento_m: string; perimetro_ml: string; pe_direito_m: string }) => {
    if (!companyId || !planta) return
    setBusy(true); setErro(null)
    try {
      const { error } = await supabase.rpc('fn_takeoff_ambiente_criar_manual', {
        p_company_id: companyId, p_planta_id: planta.id, p_nome: form.nome.trim() || 'Ambiente',
        p_area_m2: num(form.area_m2), p_largura_m: num(form.largura_m), p_comprimento_m: num(form.comprimento_m),
        p_perimetro_ml: num(form.perimetro_ml), p_pe_direito_m: num(form.pe_direito_m),
      })
      if (error) throw error
      setAddAberto(false)
      await recarregarAmbientes(planta.id)
      setMsg('Ambiente adicionado. Vincule um serviço e confirme.')
    } catch (e) { setErro(falhaTela(e, 'Não foi possível adicionar o ambiente. Tente de novo.')) } finally { setBusy(false) }
  }

  // Passo 2 · excluir ambiente (RD-98 p4: soft-delete rastreável via RPC guardada + audit_log).
  const excluirAmbiente = async () => {
    const a = excluirAmb
    if (!companyId || !planta || !a) return
    setBusy(true); setErro(null); setMsg(null)
    try {
      const { data, error } = await supabase.rpc('fn_takeoff_ambiente_excluir', { p_company_id: companyId, p_id: a.id })
      if (error) throw error
      const j = data as { ok?: boolean; erro?: string } | null
      if (!j?.ok) { setErro(j?.erro === 'nao_encontrado' ? 'Ambiente não encontrado (talvez já excluído).' : (j?.erro ?? 'Falha ao excluir ambiente.')); return }
      setExcluirAmb(null)
      await recarregarAmbientes(planta.id)
      setMsg(`Ambiente "${a.nome}" excluído.`)
    } catch (e) { setErro(falhaTela(e, 'Não foi possível excluir o ambiente. Tente de novo.')) } finally { setBusy(false) }
  }

  // Passo 1 · excluir take-off (soft-delete rastreável com motivo — fn_takeoff_planta_excluir já existente).
  const excluirTakeoff = async () => {
    if (!companyId || !planta) return
    const motivo = motivoTakeoff.trim()
    if (motivo.length < 3) { setErro('Informe um motivo com ao menos 3 caracteres.'); return }
    setBusy(true); setErro(null); setMsg(null)
    try {
      const { data, error } = await supabase.rpc('fn_takeoff_planta_excluir', { p_planta_id: planta.id, p_motivo: motivo })
      if (error) throw error
      const j = data as { ok?: boolean } | null
      if (!j?.ok) { setErro('Falha ao excluir o take-off.'); return }
      setConfirmTakeoff(false); setMotivoTakeoff('')
      setPlanta(null); setAmbientes([]); setItensGerados([]); setBom([])
      await recarregarPlantas()
      setMsg('Take-off excluído.')
    } catch (e) { setErro(falhaTela(e, 'Não foi possível excluir o take-off. Tente de novo.')) } finally { setBusy(false) }
  }

  // Passo 3 · o clímax: explode ambientes × serviços no orçamento, depois mostra o resultado + BOM.
  const gerar = async () => {
    if (!companyId || !planta) return
    if (!orcId) { setErro('Selecione um orçamento de destino no topo.'); return }
    const prontos = ambientes.filter((a) => a.confirmado && a.servico_id)
    if (prontos.length === 0) { setErro('Confirme ao menos 1 ambiente com serviço vinculado.'); return }
    setBusy(true); setErro(null); setMsg(null)
    try {
      const { data, error } = await supabase.rpc('fn_takeoff_gerar_orcamento', {
        p_company_id: companyId, p_planta_id: planta.id, p_orcamento_id: orcId,
      })
      if (error) throw error
      // Resultado real (linhas geradas no orçamento) + BOM/mão-de-obra dos serviços usados.
      const usados = Array.from(new Set(prontos.map((a) => a.servico_id).filter(Boolean))) as string[]
      const [{ data: itens }, { data: bomRows }] = await comPrazo(() => Promise.all([
        supabase.from('erp_orcamentos_itens')
          .select('id,produto_nome,servico_descricao,unidade,quantidade,preco_unitario,subtotal')
          .eq('orcamento_id', orcId).eq('company_id', companyId).order('ordem'),
        supabase.from('v_projetos_bom_completo')
          .select('servico_id,servico_nome,tipo,item_nome,item_categoria,quantidade,unidade,custo_unitario,custo_total')
          .in('servico_id', usados).order('servico_nome'),
      ]), { ms: 8000, tentativas: 1, label: 'projetos_engenharia_bom' })
      setItensGerados((itens as ItemGerado[]) ?? [])
      setBom((bomRows as BomRow[]) ?? [])
      setMsg(`Orçamento gerado: ${data} item(ns) de serviço explodidos.`)
    } catch (e) { setErro(falhaTela(e, 'Não foi possível gerar o orçamento. Revise os ambientes e tente de novo.')) } finally { setBusy(false) }
  }

  // Total explodido por serviço (soma das quantidades dos ambientes confirmados que usam o serviço).
  const qtdPorServico = useMemo(() => {
    const m = new Map<string, number>()
    for (const a of ambientes) {
      if (!a.confirmado || !a.servico_id) continue
      m.set(a.servico_id, (m.get(a.servico_id) ?? 0) + qtdAmbiente(a))
    }
    return m
  }, [ambientes])

  // Quantos ambientes estão prontos para o passo 3 (confirmados E com serviço vinculado) — orienta o usuário.
  const ambientesProntos = useMemo(
    () => ambientes.filter((a) => a.confirmado && a.servico_id).length,
    [ambientes]
  )

  const totalOrcamento = itensGerados.reduce((s, i) => s + (i.subtotal ?? 0), 0)
  // Materiais e mão-de-obra consolidados: BOM por unidade de serviço × quantidade explodida daquele serviço.
  const materiais = bom.filter((b) => b.tipo !== 'mao_obra')
  const maoObra = bom.filter((b) => b.tipo === 'mao_obra')
  const totalMateriais = materiais.reduce((s, b) => s + (b.custo_total ?? 0) * (qtdPorServico.get(b.servico_id) ?? 0), 0)
  const totalHoras = maoObra.reduce((s, b) => s + (b.quantidade ?? 0) * (qtdPorServico.get(b.servico_id) ?? 0), 0)
  const totalMaoObra = maoObra.reduce((s, b) => s + (b.custo_total ?? 0) * (qtdPorServico.get(b.servico_id) ?? 0), 0)

  // Estado-vazio honesto (RD-98): distinguir "carregando" de "sem dado" e orientar o próximo passo (take-off não
  // percorre até o fim quando falta catálogo ou orçamento de destino). Tudo lido do banco desta empresa (RD-38).
  const semCatalogo = !carregando && servicos.length === 0
  const semOrcamentos = !carregando && orcamentos.length === 0
  const passo = itensGerados.length > 0 ? 3 : planta ? 2 : 1

  if (!companyId) return (
    <div className="min-h-screen bg-[#FAF7F2] p-6 text-sm text-[#3D2314]/60">
      Selecione uma empresa específica no topo do menu para abrir a Engenharia / Take-off.
    </div>
  )

  const inp = 'w-full rounded-xl border border-[#E7DECF] bg-white p-2 text-sm text-[#3D2314]'
  return (
    <div className="min-h-screen bg-[#FAF7F2] p-4 space-y-4 max-w-4xl mx-auto">
      <header>
        <div className="text-xs font-semibold tracking-widest uppercase inline-flex items-center gap-1.5" style={{ color: GOLD }}>
          <Ruler size={13} /> Engenharia · Take-off
        </div>
        <h1 className="text-2xl sm:text-3xl mt-1 text-[#3D2314]" style={{ fontFamily: 'ui-serif,Georgia,serif', fontWeight: 600 }}>Take-off por ambiente</h1>
        <p className="text-sm mt-1" style={{ color: ESP60 }}>Defina ambientes, áreas e serviços → o sistema gera a lista de materiais (BOM) e as horas de mão de obra automaticamente.</p>
        <p className="text-xs mt-1" style={{ color: ESP60 }}>Passo 2 do fluxo de obra · vem depois do <a href="/dashboard/projetos/takeoff" className="underline" style={{ color: GOLD }}>Take-off por IA</a> (upload de planta). Mesmo motor, entrada diferente.</p>
      </header>

      {/* Jornada guiada (RD-98 p1): mostra em que passo o usuário está e o que falta para fechar o take-off. */}
      <ol className="flex flex-wrap items-center gap-2 text-xs" aria-label="Etapas do take-off" data-testid="engenharia-passos">
        {([['1', 'Orçamento + take-off'], ['2', 'Ambientes e serviços'], ['3', 'Gerar orçamento (BOM + mão de obra)']] as const).map(([n, l]) => {
          const ativo = Number(n) === passo; const feito = Number(n) < passo
          return (
            <li key={n} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full" style={{ background: ativo ? GOLD : feito ? '#EFE7D6' : '#fff', color: ativo ? '#fff' : ESP, border: `1px solid ${ativo ? GOLD : LINE}` }}>
              <span className="inline-flex items-center justify-center rounded-full font-bold" style={{ width: 16, height: 16, fontSize: 10, background: ativo ? '#fff' : feito ? GOLD : LINE, color: ativo ? GOLD : '#fff' }}>{feito ? '✓' : n}</span>
              {l}
            </li>
          )
        })}
      </ol>

      {carregando && (
        <div className="rounded-xl p-3 text-sm" style={{ background: '#fff', border: `1px solid ${LINE}`, color: ESP60 }} data-testid="engenharia-carregando" role="status">
          Carregando orçamentos, catálogo de serviços e take-offs desta empresa…
        </div>
      )}
      {semCatalogo && (
        <div className="rounded-xl p-3 text-sm flex items-start gap-2" style={{ background: '#FDF7E8', border: '1px solid #EBD9A8', color: '#7A5A0B' }} data-testid="engenharia-sem-catalogo">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>Nenhum serviço no catálogo desta empresa ainda. Sem catálogo, os ambientes não têm o que vincular e o orçamento não explode custo — cadastre em <a href="/dashboard/projetos/catalogo" className="underline font-semibold" style={{ color: '#7A5A0B' }}>Catálogo de Serviços</a> antes de confirmar os ambientes.</span>
        </div>
      )}

      {/* Passo 1 · take-off + orçamento de destino */}
      <section className="rounded-2xl bg-white p-4 border border-[#E7DECF] space-y-3">
        <div className="grid sm:grid-cols-2 gap-3">
          <div data-ajuda="1">
            <label className="block text-xs font-medium mb-1" style={{ color: ESP }}><span className="inline-flex items-center gap-1">Orçamento de destino <AjudaCampo chave="projetos.engenharia.orcamento" rota="/dashboard/projetos/engenharia" /></span></label>
            <select className={inp} value={orcId} onChange={(e) => setOrcId(e.target.value)}>
              <option value="">— selecione (crie em Projetos › Propostas) —</option>
              {orcamentos.map((o) => <option key={o.id} value={o.id}>{o.numero ?? o.id.slice(0, 8)} · {o.cliente_nome ?? 'sem cliente'} · {o.status}</option>)}
            </select>
            {semOrcamentos && <p className="text-[11px] mt-1" style={{ color: ESP60 }} data-testid="engenharia-sem-orcamento">Nenhum orçamento aberto nesta empresa. Crie um em <a href="/dashboard/projetos/propostas" className="underline" style={{ color: GOLD }}>Propostas</a> para o take-off ter onde lançar os itens.</p>}
          </div>
          <div data-ajuda="1">
            <label className="block text-xs font-medium mb-1" style={{ color: ESP }}><span className="inline-flex items-center gap-1">Take-off <AjudaCampo chave="projetos.engenharia.takeoff" rota="/dashboard/projetos/engenharia" /></span></label>
            <div className="flex gap-2">
              <select className={inp} value={planta?.id ?? ''} onChange={(e) => { const p = plantas.find((x) => x.id === e.target.value); if (p) void abrirPlanta(p) }}>
                <option value="">— novo ou selecione um existente —</option>
                {plantas.map((p) => <option key={p.id} value={p.id}>{p.nome} · {p.status}</option>)}
              </select>
              <button onClick={() => setNovoAberto((v) => !v)} disabled={busy} className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm font-semibold text-white" style={{ background: GOLD, opacity: busy ? 0.6 : 1 }}>
                <Plus size={15} /> Novo
              </button>
            </div>
          </div>
        </div>
        {novoAberto && (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void novoTakeoff() }}>
            <div className="flex-1 flex items-center gap-1"><input autoFocus className={inp} value={novoNome} onChange={(e) => setNovoNome(e.target.value)} placeholder="Nome do projeto / take-off" aria-label="Nome do take-off" /><AjudaCampo chave="projetos.engenharia.novo_nome" rota="/dashboard/projetos/engenharia" /></div>
            <button type="submit" disabled={busy || !novoNome.trim()} className="shrink-0 px-4 py-2 rounded-xl text-sm font-semibold text-white" style={{ background: GOLD, opacity: (busy || !novoNome.trim()) ? 0.6 : 1 }}>Criar</button>
          </form>
        )}
      </section>

      {msg && <div className="rounded-xl p-3 text-sm" style={{ background: '#fff', border: `1px solid ${LINE}`, color: ESP }}>{msg}</div>}
      {erro && <div className="rounded-xl p-3 text-sm flex items-start gap-2" style={{ background: '#FEE', border: '1px solid #FBB', color: '#A65A3A' }}><AlertTriangle size={14} className="mt-0.5" /> {erro}</div>}

      {/* Passo 2 · ambientes */}
      {planta && (
        <section className="rounded-2xl bg-white border border-[#E7DECF] overflow-hidden">
          <div className="p-3 flex items-center justify-between gap-2 border-b border-[#E7DECF] flex-wrap">
            <span className="text-sm font-semibold text-[#3D2314]">
              {planta.nome} · Ambientes ({ambientes.length})
              {ambientes.length > 0 && (
                <span className="ml-1 font-normal" style={{ color: ambientesProntos > 0 ? '#16A34A' : ESP60 }}>
                  · {ambientesProntos} pronto{ambientesProntos !== 1 ? 's' : ''} p/ gerar
                </span>
              )}
            </span>
            <div className="flex items-center gap-2">
              <button onClick={sugerir} disabled={busy || ambientes.length === 0} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-white" style={{ background: GOLD, opacity: (busy || ambientes.length === 0) ? 0.5 : 1 }} title="Sugere o serviço de cada ambiente por palavra-chave (você confirma depois)">
                <Sparkles size={13} /> Sugerir serviços
              </button>
              <button onClick={() => setAddAberto(true)} disabled={busy} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border" style={{ borderColor: GOLD, color: GOLD, background: 'transparent', opacity: busy ? 0.6 : 1 }}>
                <Plus size={13} /> Ambiente
              </button>
              <span className="inline-flex items-center">
                <button onClick={() => { setConfirmTakeoff(true); setMotivoTakeoff('') }} disabled={busy} data-testid="engenharia-excluir-takeoff" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border" style={{ borderColor: '#C59', color: '#A63A5A', background: 'transparent', opacity: busy ? 0.6 : 1 }}>
                  <Trash2 size={13} /> Excluir take-off
                </button>
                <AjudaCampo chave="projetos.engenharia.excluir_takeoff" rota="/dashboard/projetos/engenharia" />
              </span>
            </div>
          </div>
          {ambientes.length === 0 ? (
            <div className="p-6 text-center text-sm" style={{ color: ESP60 }}>Nenhum ambiente ainda. Clique em <b>+ Ambiente</b> para começar.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs" style={{ color: ESP60, background: BG }}>
                  <tr>
                    <th className="text-left p-2"><span className="inline-flex items-center gap-1">Nome <AjudaCampo chave="projetos.engenharia.amb_nome" rota="/dashboard/projetos/engenharia" /></span></th><th className="text-right p-2"><span className="inline-flex items-center gap-1">m² <AjudaCampo chave="projetos.engenharia.amb_area" rota="/dashboard/projetos/engenharia" /></span></th><th className="text-right p-2"><span className="inline-flex items-center gap-1">ml <AjudaCampo chave="projetos.engenharia.amb_perimetro" rota="/dashboard/projetos/engenharia" /></span></th><th className="text-right p-2"><span className="inline-flex items-center gap-1">pé-dir. <AjudaCampo chave="projetos.engenharia.amb_pe_direito" rota="/dashboard/projetos/engenharia" /></span></th>
                    <th className="p-2"><span className="inline-flex items-center gap-1">Serviço <AjudaCampo chave="projetos.engenharia.amb_servico" rota="/dashboard/projetos/engenharia" /></span></th><th className="p-2"><span className="inline-flex items-center gap-1">Base <AjudaCampo chave="projetos.engenharia.amb_base" rota="/dashboard/projetos/engenharia" /></span></th><th className="p-2"><span className="inline-flex items-center gap-1">OK <AjudaCampo chave="projetos.engenharia.amb_ok" rota="/dashboard/projetos/engenharia" /></span></th><th className="p-2 text-center"><span className="inline-flex items-center gap-1">Excluir <AjudaCampo chave="projetos.engenharia.amb_excluir" rota="/dashboard/projetos/engenharia" /></span></th>
                  </tr>
                </thead>
                <tbody>
                  {ambientes.map((a) => (
                    <tr key={a.id} style={{ borderTop: `1px solid ${LINE}` }}>
                      <td className="p-2"><input className={inp} value={a.nome} onChange={(e) => atualizarAmb(a, { nome: e.target.value })} /></td>
                      <td className="p-2"><input className={inp + ' text-right'} inputMode="decimal" value={a.area_m2 ?? ''} onChange={(e) => atualizarAmb(a, { area_m2: e.target.value ? num(e.target.value) : null })} /></td>
                      <td className="p-2"><input className={inp + ' text-right'} inputMode="decimal" value={a.perimetro_ml ?? ''} onChange={(e) => atualizarAmb(a, { perimetro_ml: e.target.value ? num(e.target.value) : null })} /></td>
                      <td className="p-2"><input className={inp + ' text-right'} inputMode="decimal" value={a.pe_direito_m ?? ''} onChange={(e) => atualizarAmb(a, { pe_direito_m: e.target.value ? num(e.target.value) : null })} /></td>
                      <td className="p-2">
                        <select className={inp} value={a.servico_id ?? ''} onChange={(e) => atualizarAmb(a, { servico_id: e.target.value || null })}>
                          <option value="">—</option>
                          {servicos.map((s) => <option key={s.id} value={s.id}>{s.nome}{s.unidade ? ` (${s.unidade})` : ''}</option>)}
                        </select>
                      </td>
                      <td className="p-2">
                        <select className={inp} value={a.base_calculo} onChange={(e) => atualizarAmb(a, { base_calculo: e.target.value as BaseCalc })}>
                          <option value="area">Área (m²)</option>
                          <option value="perimetro">Perímetro (ml)</option>
                          <option value="pe_direito_parede">Parede (ml×pé-dir.)</option>
                        </select>
                      </td>
                      <td className="p-2 text-center"><input type="checkbox" checked={a.confirmado} onChange={(e) => atualizarAmb(a, { confirmado: e.target.checked })} /></td>
                      <td className="p-2 text-center">
                        <button onClick={() => setExcluirAmb(a)} disabled={busy} data-testid={`engenharia-excluir-amb-${a.id}`} title={`Excluir ${a.nome}`} aria-label={`Excluir ambiente ${a.nome}`} className="inline-flex items-center justify-center p-1.5 rounded-lg" style={{ color: '#A63A5A', opacity: busy ? 0.5 : 1 }}>
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="p-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#E7DECF]" style={{ background: BG }}>
            <span className="text-xs" style={{ color: ESP60 }}>
              {!orcId
                ? 'Selecione um orçamento de destino no topo para gerar.'
                : ambientesProntos === 0
                  ? 'Confirme ao menos 1 ambiente com serviço vinculado para gerar.'
                  : `${ambientesProntos} ambiente${ambientesProntos !== 1 ? 's' : ''} entrará${ambientesProntos !== 1 ? 'ão' : ''} no cálculo.`}
            </span>
            <button onClick={gerar} disabled={busy || !orcId || ambientesProntos === 0} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold" style={{ background: ESP, color: '#fff', opacity: (busy || !orcId || ambientesProntos === 0) ? 0.6 : 1 }}>
              <Sparkles size={15} /> Gerar orçamento (BOM + mão de obra)
            </button>
          </div>
        </section>
      )}

      {/* Passo 3 · resultado: orçamento gerado + BOM + mão de obra */}
      {itensGerados.length > 0 && (
        <section className="rounded-2xl bg-white border border-[#E7DECF] overflow-hidden">
          <div className="p-3 border-b border-[#E7DECF] flex items-center gap-2">
            <Check size={16} style={{ color: '#16A34A' }} />
            <span className="text-sm font-semibold text-[#3D2314]">Orçamento gerado</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs" style={{ color: ESP60, background: BG }}>
                <tr><th className="text-left p-2">Serviço · ambiente</th><th className="text-right p-2">Qtd</th><th className="p-2">Un.</th><th className="text-right p-2">Preço un.</th><th className="text-right p-2">Subtotal</th></tr>
              </thead>
              <tbody>
                {itensGerados.map((i) => (
                  <tr key={i.id} style={{ borderTop: `1px solid ${LINE}` }}>
                    <td className="p-2 text-[#3D2314]">{i.produto_nome ?? i.servico_descricao ?? '—'}</td>
                    <td className="p-2 text-right tabular-nums">{i.quantidade ?? 0}</td>
                    <td className="p-2 text-center" style={{ color: ESP60 }}>{i.unidade ?? '—'}</td>
                    <td className="p-2 text-right tabular-nums">{money(i.preco_unitario ?? 0)}</td>
                    <td className="p-2 text-right tabular-nums font-medium">{money(i.subtotal ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{ borderTop: `2px solid ${LINE}`, background: BG }}>
                  <td className="p-2 font-semibold text-[#3D2314]" colSpan={4}>Total do orçamento</td>
                  <td className="p-2 text-right font-bold tabular-nums text-[#3D2314]">{money(totalOrcamento)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* BOM / materiais + mão de obra (composição dos serviços usados) */}
          <div className="grid md:grid-cols-2 gap-0 border-t border-[#E7DECF]">
            <div className="p-3 md:border-r border-[#E7DECF]">
              <div className="text-xs font-semibold uppercase tracking-widest mb-2" style={{ color: GOLD }}>BOM · Materiais</div>
              {materiais.length === 0 ? <div className="text-xs" style={{ color: ESP60 }}>Sem materiais no BOM dos serviços usados.</div> : (
                <ul className="text-xs divide-y" style={{ borderColor: LINE }}>
                  {materiais.map((b, k) => (
                    <li key={k} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="truncate text-[#3D2314]">{b.item_nome ?? '—'} <span style={{ color: ESP60 }}>· {b.servico_nome}</span></span>
                      <span className="tabular-nums shrink-0" style={{ color: ESP60 }}>{Number(((b.quantidade ?? 0) * (qtdPorServico.get(b.servico_id) ?? 0)).toFixed(2))} {b.unidade ?? ''}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-2 pt-2 border-t flex justify-between text-sm font-semibold text-[#3D2314]" style={{ borderColor: LINE }}>
                <span>Total materiais</span><span className="tabular-nums">{money(totalMateriais)}</span>
              </div>
            </div>
            <div className="p-3">
              <div className="text-xs font-semibold uppercase tracking-widest mb-2" style={{ color: GOLD }}>Mão de obra</div>
              {maoObra.length === 0 ? <div className="text-xs" style={{ color: ESP60 }}>Sem mão de obra no BOM dos serviços usados.</div> : (
                <ul className="text-xs divide-y" style={{ borderColor: LINE }}>
                  {maoObra.map((b, k) => (
                    <li key={k} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="truncate text-[#3D2314]">{b.item_nome ?? '—'} <span style={{ color: ESP60 }}>· {b.servico_nome}</span></span>
                      <span className="tabular-nums shrink-0" style={{ color: ESP60 }}>{Number(((b.quantidade ?? 0) * (qtdPorServico.get(b.servico_id) ?? 0)).toFixed(2))} h</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-2 pt-2 border-t flex justify-between text-sm font-semibold text-[#3D2314]" style={{ borderColor: LINE }}>
                <span>Total horas</span><span className="tabular-nums">{Number(totalHoras.toFixed(1))} h</span>
              </div>
              <div className="flex justify-between text-xs mt-1" style={{ color: ESP60 }}>
                <span>Custo mão de obra</span><span className="tabular-nums">{money(totalMaoObra)}</span>
              </div>
            </div>
          </div>
        </section>
      )}

      {addAberto && <AmbienteModal onFechar={() => setAddAberto(false)} onSalvar={adicionarAmbiente} busy={busy} />}

      {excluirAmb && (
        <div onClick={() => { if (!busy) setExcluirAmb(null) }} style={{ position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.45)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} data-testid="engenharia-excluir-amb-modal">
          <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" style={{ background: '#fff', borderRadius: 14, width: '100%', maxWidth: 440, padding: 20, border: `1px solid ${LINE}`, boxShadow: '0 20px 60px rgba(61,35,20,0.28)' }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: ESP, marginBottom: 8 }}>Excluir o ambiente &ldquo;{excluirAmb.nome}&rdquo;?</div>
            <div style={{ fontSize: 13.5, color: ESP60, lineHeight: 1.5, marginBottom: 16 }}>Ele sai do cálculo do orçamento. A exclusão fica registrada (rastreável) e é reversível.</div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setExcluirAmb(null)} disabled={busy} style={{ padding: '9px 14px', borderRadius: 8, border: `1px solid ${LINE}`, background: '#fff', color: ESP60, fontSize: 13, fontWeight: 700, cursor: 'pointer' }} data-testid="engenharia-excluir-amb-voltar">Voltar</button>
              <button type="button" onClick={() => void excluirAmbiente()} disabled={busy} style={{ padding: '9px 14px', borderRadius: 8, border: 'none', background: '#A63A5A', color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer' }} data-testid="engenharia-excluir-amb-confirmar">{busy ? 'Excluindo…' : 'Excluir ambiente'}</button>
            </div>
          </div>
        </div>
      )}

      {confirmTakeoff && planta && (
        <div onClick={() => { if (!busy) { setConfirmTakeoff(false); setMotivoTakeoff('') } }} style={{ position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.45)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} data-testid="engenharia-excluir-takeoff-modal">
          <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" style={{ background: '#fff', borderRadius: 14, width: '100%', maxWidth: 440, padding: 20, border: `1px solid ${LINE}`, boxShadow: '0 20px 60px rgba(61,35,20,0.28)' }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: ESP, marginBottom: 8 }}>Excluir o take-off &ldquo;{planta.nome}&rdquo;?</div>
            <div style={{ fontSize: 13.5, color: ESP60, lineHeight: 1.5, marginBottom: 12 }}>O take-off e os ambientes dele saem do orçamento. A exclusão fica registrada (soft-delete rastreável) com o motivo.</div>
            <label style={{ display: 'block', marginBottom: 16 }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: ESP60, fontWeight: 700, marginBottom: 4 }}>Motivo da exclusão * (mín. 3 caracteres) <AjudaCampo chave="projetos.engenharia.motivo_excluir_takeoff" rota="/dashboard/projetos/engenharia" /></span>
              <textarea autoFocus value={motivoTakeoff} onChange={(e) => setMotivoTakeoff(e.target.value)} placeholder="Ex.: planta substituída, cadastrada por engano…" data-testid="engenharia-excluir-takeoff-motivo" style={{ width: '100%', minHeight: 60, padding: '10px 12px', border: `1px solid ${LINE}`, borderRadius: 8, fontSize: 13, color: ESP, background: '#fff', boxSizing: 'border-box', resize: 'vertical' }} />
            </label>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => { setConfirmTakeoff(false); setMotivoTakeoff('') }} disabled={busy} style={{ padding: '9px 14px', borderRadius: 8, border: `1px solid ${LINE}`, background: '#fff', color: ESP60, fontSize: 13, fontWeight: 700, cursor: 'pointer' }} data-testid="engenharia-excluir-takeoff-voltar">Voltar</button>
              <button type="button" onClick={() => void excluirTakeoff()} disabled={busy || motivoTakeoff.trim().length < 3} style={{ padding: '9px 14px', borderRadius: 8, border: 'none', background: '#A63A5A', color: '#fff', fontSize: 13, fontWeight: 700, cursor: (busy || motivoTakeoff.trim().length < 3) ? 'not-allowed' : 'pointer', opacity: (busy || motivoTakeoff.trim().length < 3) ? 0.5 : 1 }} data-testid="engenharia-excluir-takeoff-confirmar">{busy ? 'Excluindo…' : 'Excluir take-off'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function AmbienteModal({ onFechar, onSalvar, busy }: {
  onFechar: () => void
  onSalvar: (f: { nome: string; area_m2: string; largura_m: string; comprimento_m: string; perimetro_ml: string; pe_direito_m: string }) => void
  busy: boolean
}) {
  const [nome, setNome] = useState('')
  const [areaM2, setAreaM2] = useState('')
  const [largura, setLargura] = useState('')
  const [comprimento, setComprimento] = useState('')
  const [perimetro, setPerimetro] = useState('')
  const [peDireito, setPeDireito] = useState('')
  // #5660 — aceita vírgula decimal BR na prévia L×C (parseNumBR, igual ao save)
  const lNum = num(largura); const cNum = num(comprimento)
  const areaCalc = lNum != null && cNum != null ? lNum * cNum : null
  const perimCalc = lNum != null && cNum != null ? 2 * (lNum + cNum) : null
  const inp = 'w-full rounded-xl border border-[#E7DECF] bg-white p-2 text-sm text-[#3D2314]'
  const lbl = 'block text-[11px] font-medium mb-1'
  return (
    <div onClick={onFechar} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div onClick={(e) => e.stopPropagation()} className="bg-[#FAF7F2] rounded-2xl border border-[#E7DECF] w-full max-w-md p-5" style={{ boxShadow: '0 16px 48px rgba(0,0,0,0.25)' }}>
        <h3 className="text-lg font-semibold text-[#3D2314] mb-1">Adicionar ambiente</h3>
        <p className="text-[11px] mb-4" style={{ color: ESP60 }}>Informe a área direto, ou largura × comprimento que a gente calcula.</p>
        <div className="mb-3" data-ajuda="1">
          <label className={lbl} style={{ color: ESP60 }}><span className="inline-flex items-center gap-1">Nome do ambiente * <AjudaCampo chave="projetos.engenharia.m_nome" rota="/dashboard/projetos/engenharia" /></span></label>
          <input autoFocus className={inp} value={nome} onChange={(e) => setNome(e.target.value)} placeholder='ex: "Sala 01", "Banheiro"' />
        </div>
        <div className="grid grid-cols-2 gap-3 mb-3">
          <div data-ajuda="1"><label className={lbl} style={{ color: ESP60 }}><span className="inline-flex items-center gap-1">Área (m²) <AjudaCampo chave="projetos.engenharia.m_area" rota="/dashboard/projetos/engenharia" /></span></label><input className={inp + ' text-right'} inputMode="decimal" value={areaM2} onChange={(e) => setAreaM2(e.target.value)} placeholder={areaCalc != null ? areaCalc.toFixed(2) : '0,00'} /></div>
          <div data-ajuda="1"><label className={lbl} style={{ color: ESP60 }}><span className="inline-flex items-center gap-1">Pé-direito (m) <AjudaCampo chave="projetos.engenharia.m_pe_direito" rota="/dashboard/projetos/engenharia" /></span></label><input className={inp + ' text-right'} inputMode="decimal" value={peDireito} onChange={(e) => setPeDireito(e.target.value)} placeholder="2,80" /></div>
          <div data-ajuda="1"><label className={lbl} style={{ color: ESP60 }}><span className="inline-flex items-center gap-1">Largura (m) <AjudaCampo chave="projetos.engenharia.m_largura" rota="/dashboard/projetos/engenharia" /></span></label><input className={inp + ' text-right'} inputMode="decimal" value={largura} onChange={(e) => setLargura(e.target.value)} /></div>
          <div data-ajuda="1"><label className={lbl} style={{ color: ESP60 }}><span className="inline-flex items-center gap-1">Comprimento (m) <AjudaCampo chave="projetos.engenharia.m_comprimento" rota="/dashboard/projetos/engenharia" /></span></label><input className={inp + ' text-right'} inputMode="decimal" value={comprimento} onChange={(e) => setComprimento(e.target.value)} /></div>
          <div className="col-span-2" data-ajuda="1"><label className={lbl} style={{ color: ESP60 }}><span className="inline-flex items-center gap-1">Perímetro (ml) <AjudaCampo chave="projetos.engenharia.m_perimetro" rota="/dashboard/projetos/engenharia" /></span></label><input className={inp + ' text-right'} inputMode="decimal" value={perimetro} onChange={(e) => setPerimetro(e.target.value)} placeholder={perimCalc != null ? perimCalc.toFixed(2) : '0,00'} /></div>
        </div>
        {areaCalc != null && !areaM2.trim() && (
          <div className="text-[11px] mb-3" style={{ color: '#7A5A0B' }}>Área calculada: <b>{areaCalc.toFixed(2)} m²</b> · Perímetro: <b>{perimCalc?.toFixed(2)} ml</b> (L×C)</div>
        )}
        <div className="flex justify-end gap-2 mt-2">
          <button onClick={onFechar} disabled={busy} className="px-4 py-2 rounded-xl text-sm border border-[#E7DECF] text-[#3D2314]">Cancelar</button>
          <button onClick={() => onSalvar({ nome, area_m2: areaM2, largura_m: largura, comprimento_m: comprimento, perimetro_ml: perimetro, pe_direito_m: peDireito })} disabled={busy || !nome.trim()} className="px-4 py-2 rounded-xl text-sm font-semibold text-white" style={{ background: GOLD, opacity: (busy || !nome.trim()) ? 0.6 : 1 }}>
            {busy ? 'Salvando…' : 'Adicionar'}
          </button>
        </div>
      </div>
    </div>
  )
}
