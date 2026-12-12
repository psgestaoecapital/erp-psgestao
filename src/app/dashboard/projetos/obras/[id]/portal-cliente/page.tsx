'use client'

// Hub · Gestão de Obras · Portal do cliente (H9) — ETAPA (b): a EQUIPE convida/revoga o acesso do cliente.
// Decisão CEO 30/10: o cliente da obra acompanha avanço, fotos, medições e faturas pelo portal (só leitura).
// Aqui a equipe liga o login de um cliente a ESTA obra. A segurança é no banco: as RPCs
// (fn_obra_cliente_acesso_listar/_conceder/_revogar, #PR deste código) são SECURITY DEFINER com guarda de empresa —
// só agem sobre obra de uma empresa do próprio usuário. Um cliente convidado passa a ver só esta obra, nunca outra
// (fn_obra_portal_minhas_obras filtra por auth.uid()). RD-95: "?" em todo campo/ação. RD-96/RD-100: layout e
// linguagem próprios. Celular 390px: coluna única, alvos de toque confortáveis.

import { use, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'

const ROTA = '/dashboard/projetos/obras/[id]/portal-cliente'
const ESP = '#3D2314', BG = '#FAF7F2', GOLD = '#C8941A', LINE = 'rgba(61,35,20,0.18)', MUT = 'rgba(61,35,20,0.55)', VERM = '#A32D2D', VERDE = '#2E7D32'

// A camada de dados pode chegar à produção depois desta tela; enquanto não chegar, PostgREST responde
// "function/relation does not exist". RD-98: degrada para aviso de "recurso sendo liberado".
function recursoEmLiberacao(e: unknown): boolean {
  const err = (e && typeof e === 'object' ? e : {}) as { code?: unknown; message?: unknown }
  const code = typeof err.code === 'string' ? err.code : ''
  const msg = typeof err.message === 'string' ? err.message.toLowerCase() : ''
  // 42883 (operator/function does not exist) SAIU da lista: é o código de um erro REAL de SQL
  // (ex.: "operator does not exist: record ->> unknown") e NÃO de "recurso sendo liberado".
  if (['42P01', 'PGRST202', 'PGRST205'].includes(code)) return true
  // Só o schema cache do PostgREST. NUNCA "does not exist"/"not found" genérico.
  return /schema cache/.test(msg)
}

const fmtData = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'
const fmtBRL = (v: number | null | undefined) =>
  (typeof v === 'number' ? v : 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const pct = (v: number | null | undefined) => `${Math.round(Number(v ?? 0))}%`

type TarefaPrev = { nome: string | null; inicio: string | null; fim: string | null; percentual: number | null }
type Avanco = {
  numero: string | null; nome: string | null; status: string | null
  pct_conclusao: number | null; data_inicio: string | null; data_prevista_fim: string | null
  tarefas: TarefaPrev[]
}
type FotoDia = { data: string | null; clima: string | null; atividades: string | null; fotos: string[] }
type MedicaoPrev = { numero: number | null; competencia: string | null; status: string | null; valor_total: number | null; aprovada_em: string | null }

type Obra = { id: string; nome: string | null; numero: string | null }
type Acesso = {
  id: string; user_id: string; email: string; nome: string; papel: string
  ativo: boolean; criado_em: string; convidado_por_nome: string | null
  revogado_em: string | null; revogado_motivo: string | null
}
type Aprovacao = {
  id: string; tipo: string; titulo: string; descricao: string | null
  valor_referencia: number | null; status: 'pendente' | 'aprovado' | 'recusado'
  criado_por_nome: string | null; criado_em: string
  decidido_por_nome: string | null; decidido_em: string | null; decisao_comentario: string | null
}
const APROV_TIPOS: { v: string; r: string }[] = [
  { v: 'orcamento', r: 'Orçamento' },
  { v: 'alteracao', r: 'Alteração de escopo' },
  { v: 'medicao', r: 'Medição' },
  { v: 'servico_extra', r: 'Serviço extra' },
]
const aprovTipoRotulo = (t: string) => APROV_TIPOS.find((x) => x.v === t)?.r ?? t
// Pastas = os tipos de documento de erp_obra_arquivos. A equipe escolhe quais o cliente vê (padrão OCULTO).
type Pasta = { tipo: string; qtd_docs: number; visivel: boolean }
type DocPortal = { id: string; tipo: string; nome_arquivo: string; mime_type: string | null; tamanho_bytes: number | null; enviado_em: string | null }
const PASTA_LABEL: Record<string, string> = {
  termo_entrega: 'Termo de entrega', art_rrt: 'ART / RRT', as_built: 'As built',
  laudo: 'Laudo', foto: 'Foto', nota: 'Nota / documento', outro: 'Outro',
}
const pastaLabel = (v: string) => PASTA_LABEL[v] ?? v
const fmtBytes = (b: number | null | undefined) => {
  const n = Number(b ?? 0)
  if (!n) return ''
  if (n < 1024) return `${n} B`
  if (n < 1048576) return `${Math.round(n / 1024)} KB`
  return `${(n / 1048576).toFixed(1)} MB`
}

export default function PortalClienteObraPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const [obra, setObra] = useState<Obra | null>(null)
  const [acessos, setAcessos] = useState<Acesso[]>([])
  const [carregando, setCarregando] = useState(true)
  const [emLiberacao, setEmLiberacao] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [email, setEmail] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [avanco, setAvanco] = useState<Avanco | null>(null)
  const [fotos, setFotos] = useState<FotoDia[]>([])
  const [medicoes, setMedicoes] = useState<MedicaoPrev[]>([])
  const [previaCarregando, setPreviaCarregando] = useState(true)
  const [aprovacoes, setAprovacoes] = useState<Aprovacao[]>([])
  const [aprovTipo, setAprovTipo] = useState('medicao')
  const [aprovTitulo, setAprovTitulo] = useState('')
  const [aprovDescricao, setAprovDescricao] = useState('')
  const [aprovValor, setAprovValor] = useState('')
  const [salvandoAprov, setSalvandoAprov] = useState(false)
  const [pastas, setPastas] = useState<Pasta[]>([])
  const [documentos, setDocumentos] = useState<DocPortal[]>([])
  const [salvandoPasta, setSalvandoPasta] = useState<string | null>(null)
  // RD-106: revogação de acesso em modal do padrão PS (nunca window.prompt do navegador).
  const [confirmar, setConfirmar] = useState<Acesso | null>(null)
  const [motivoRevogar, setMotivoRevogar] = useState('')
  // RD-106: exclusão de pedido também em modal do padrão PS (nunca window.confirm do navegador).
  const [confirmarExcluir, setConfirmarExcluir] = useState<Aprovacao | null>(null)
  const [excluindoAprov, setExcluindoAprov] = useState(false)

  const carregar = useCallback(async () => {
    setCarregando(true); setErro('')
    try {
      const { data: od } = await supabase
        .from('projetos_obras').select('id,nome,numero').eq('id', id).maybeSingle()
      if (od) setObra(od as Obra)

      const { data, error } = await supabase.rpc('fn_obra_cliente_acesso_listar', { p_obra_id: id })
      if (error) {
        if (recursoEmLiberacao(error)) { setEmLiberacao(true); return }
        throw error
      }
      setAcessos((data ?? []) as Acesso[])
    } catch (e) {
      setErro(erroAmigavel(e, 'Não foi possível carregar os acessos do portal.'))
    } finally {
      setCarregando(false)
    }
  }, [id])

  useEffect(() => { void carregar() }, [carregar])

  // Prévia do que o cliente vê (só leitura) — mesmas RPCs guardadas (fail-closed) do portal do cliente.
  const carregarPrevia = useCallback(async () => {
    setPreviaCarregando(true)
    try {
      const [av, ft, md] = await Promise.all([
        supabase.rpc('fn_obra_portal_avanco', { p_obra_id: id }),
        supabase.rpc('fn_obra_portal_fotos', { p_obra_id: id }),
        supabase.rpc('fn_obra_portal_medicoes', { p_obra_id: id }),
      ])
      if (!av.error && av.data && Object.keys(av.data as object).length > 0) setAvanco(av.data as Avanco)
      if (!ft.error && Array.isArray(ft.data)) setFotos(ft.data as FotoDia[])
      if (!md.error && Array.isArray(md.data)) setMedicoes(md.data as MedicaoPrev[])
      if (av.error && recursoEmLiberacao(av.error)) setEmLiberacao(true)
    } catch {
      /* prévia é complementar: nunca derruba a tela de gestão de acesso */
    } finally {
      setPreviaCarregando(false)
    }
  }, [id])

  useEffect(() => { void carregarPrevia() }, [carregarPrevia])

  // Pastas visíveis + documentos liberados (recarrega após cada mudança de visibilidade).
  const carregarPastasEDocs = useCallback(async () => {
    try {
      const [ps, dc] = await Promise.all([
        supabase.rpc('fn_obra_portal_pastas_listar', { p_obra_id: id }),
        supabase.rpc('fn_obra_portal_documentos', { p_obra_id: id }),
      ])
      if (!ps.error && Array.isArray(ps.data)) setPastas(ps.data as Pasta[])
      if (!dc.error && Array.isArray(dc.data)) setDocumentos(dc.data as DocPortal[])
    } catch {
      /* complementar: nunca derruba a tela de gestão de acesso */
    }
  }, [id])

  useEffect(() => { void carregarPastasEDocs() }, [carregarPastasEDocs])

  const convidar = useCallback(async () => {
    const alvo = email.trim()
    if (!alvo) { setErro('Informe o e-mail do cliente.'); return }
    setSalvando(true); setErro(''); setAviso('')
    try {
      const { error } = await supabase.rpc('fn_obra_cliente_acesso_conceder', { p_obra_id: id, p_email: alvo })
      if (error) throw error
      setEmail(''); setAviso(`Convite enviado para ${alvo}. O cliente já vê esta obra no portal.`)
      await carregar()
    } catch (e) {
      setErro(erroAmigavel(e, 'Não foi possível convidar o cliente.'))
    } finally {
      setSalvando(false)
    }
  }, [email, id, carregar])

  const revogar = useCallback(async () => {
    const a = confirmar
    if (!a) return
    const motivo = motivoRevogar.trim()
    setErro(''); setAviso('')
    try {
      const { error } = await supabase.rpc('fn_obra_cliente_acesso_revogar', { p_acesso_id: a.id, p_motivo: motivo || null })
      if (error) throw error
      setConfirmar(null); setMotivoRevogar('')
      setAviso(`Acesso de ${a.nome} revogado.`)
      await carregar()
    } catch (e) {
      setErro(erroAmigavel(e, 'Não foi possível revogar o acesso.'))
    }
  }, [carregar, confirmar, motivoRevogar])

  // Aprovações do cliente (SLICE 2) — a equipe registra; o cliente decide no portal, com rastro.
  const carregarAprovacoes = useCallback(async () => {
    try {
      const { data, error } = await supabase.rpc('fn_obra_portal_aprovacoes_listar', { p_obra_id: id })
      if (error) { if (recursoEmLiberacao(error)) setEmLiberacao(true); return }
      setAprovacoes((data ?? []) as Aprovacao[])
    } catch {
      /* complementar: nunca derruba a tela */
    }
  }, [id])

  useEffect(() => { void carregarAprovacoes() }, [carregarAprovacoes])

  const registrarAprov = useCallback(async () => {
    const titulo = aprovTitulo.trim()
    if (!titulo) { setErro('Dê um título para o pedido de aprovação.'); return }
    const valorNum = aprovValor.trim() ? Number(aprovValor.replace(/\./g, '').replace(',', '.')) : null
    if (valorNum != null && !Number.isFinite(valorNum)) { setErro('Valor de referência inválido.'); return }
    setSalvandoAprov(true); setErro(''); setAviso('')
    try {
      const { error } = await supabase.rpc('fn_obra_portal_aprovacao_registrar', {
        p_obra_id: id, p_tipo: aprovTipo, p_titulo: titulo,
        p_descricao: aprovDescricao.trim() || null, p_valor: valorNum,
      })
      if (error) throw error
      setAprovTitulo(''); setAprovDescricao(''); setAprovValor('')
      setAviso('Pedido de aprovação registrado. O cliente já pode responder no portal.')
      await carregarAprovacoes()
    } catch (e) {
      setErro(erroAmigavel(e, 'Não foi possível registrar o pedido de aprovação.'))
    } finally {
      setSalvandoAprov(false)
    }
  }, [aprovTipo, aprovTitulo, aprovDescricao, aprovValor, id, carregarAprovacoes])

  const excluirAprov = useCallback(async () => {
    const a = confirmarExcluir
    if (!a) return
    setErro(''); setAviso(''); setExcluindoAprov(true)
    try {
      const { error } = await supabase.rpc('fn_obra_portal_aprovacao_excluir', { p_aprovacao_id: a.id })
      if (error) throw error
      setConfirmarExcluir(null)
      setAviso('Pedido excluído.')
      await carregarAprovacoes()
    } catch (e) {
      setErro(erroAmigavel(e, 'Não foi possível excluir o pedido.'))
    } finally {
      setExcluindoAprov(false)
    }
  }, [carregarAprovacoes, confirmarExcluir])
  const alternarPasta = useCallback(async (p: Pasta, visivel: boolean) => {
    setSalvandoPasta(p.tipo); setErro(''); setAviso('')
    setPastas((prev) => prev.map((x) => (x.tipo === p.tipo ? { ...x, visivel } : x))) // otimista
    try {
      const { error } = await supabase.rpc('fn_obra_portal_pasta_set', { p_obra_id: id, p_tipo: p.tipo, p_visivel: visivel })
      if (error) throw error
      await carregarPastasEDocs()
    } catch (e) {
      setPastas((prev) => prev.map((x) => (x.tipo === p.tipo ? { ...x, visivel: !visivel } : x))) // reverte
      setErro(erroAmigavel(e, 'Não foi possível salvar a visibilidade da pasta.'))
    } finally {
      setSalvandoPasta(null)
    }
  }, [id, carregarPastasEDocs])

  const ativos = useMemo(() => acessos.filter((a) => a.ativo), [acessos])
  const revogados = useMemo(() => acessos.filter((a) => !a.ativo), [acessos])

  // Resumo do andamento (blueprint 326 · "painel de andamento com as últimas atualizações"):
  // uma linha glanceável no topo da prévia, derivada SÓ do que já foi carregado (sem nova RPC).
  const resumo = useMemo(() => {
    const ultimaMedicao = [...medicoes].sort((a, b) =>
      (b.aprovada_em || b.competencia || '').localeCompare(a.aprovada_em || a.competencia || ''),
    )[0] ?? null
    const ultimoDiario = [...fotos].sort((a, b) =>
      (b.data || '').localeCompare(a.data || ''),
    )[0] ?? null
    const temAlgo = avanco != null || ultimaMedicao != null || ultimoDiario != null
    return { ultimaMedicao, ultimoDiario, temAlgo }
  }, [avanco, medicoes, fotos])

  const card: React.CSSProperties = { background: '#fff', border: `1px solid ${LINE}`, borderRadius: 14, padding: 18 }
  const lbl: React.CSSProperties = { fontSize: 12, fontWeight: 700, color: ESP, display: 'flex', alignItems: 'center', gap: 4 }
  const inp: React.CSSProperties = { border: `1px solid ${LINE}`, borderRadius: 8, padding: '10px 12px', fontSize: 14, color: ESP, background: BG, width: '100%' }
  const btn = (bg: string, fg = '#fff'): React.CSSProperties => ({ background: bg, color: fg, border: 'none', borderRadius: 9, padding: '10px 16px', fontSize: 14, fontWeight: 700, cursor: 'pointer', minHeight: 44 })

  const linhaAcesso = (a: Acesso) => (
    <div key={a.id} style={{ ...card, padding: 14, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }} data-testid={`acesso-${a.email}`}>
      <div style={{ flex: '1 1 240px', minWidth: 0 }}>
        <div style={{ fontWeight: 700, color: ESP, fontSize: 14 }}>{a.nome}</div>
        <div style={{ fontSize: 12, color: MUT, overflowWrap: 'anywhere' }}>{a.email}</div>
        <div style={{ fontSize: 11, color: MUT, marginTop: 2 }}>
          {a.ativo
            ? `Convidado em ${fmtData(a.criado_em)}${a.convidado_por_nome ? ` por ${a.convidado_por_nome}` : ''}`
            : `Revogado em ${fmtData(a.revogado_em)}${a.revogado_motivo ? ` — ${a.revogado_motivo}` : ''}`}
        </div>
      </div>
      <span style={{ fontSize: 11, fontWeight: 700, color: a.ativo ? VERDE : MUT, background: a.ativo ? 'rgba(46,125,50,0.1)' : 'rgba(61,35,20,0.06)', padding: '4px 10px', borderRadius: 20 }}>
        {a.ativo ? 'Com acesso' : 'Revogado'}
      </span>
      {a.ativo && (
        <button onClick={() => { setConfirmar(a); setMotivoRevogar('') }} style={{ ...btn('transparent', VERM), border: `1px solid ${VERM}`, padding: '8px 14px' }} data-testid={`revogar-${a.email}`}>
          Revogar
        </button>
      )}
    </div>
  )

  return (
    <div style={{ minHeight: '100vh', background: BG, padding: '20px 16px 80px' }}>
      <div style={{ maxWidth: 820, margin: '0 auto' }}>
        <Link href={`/dashboard/projetos/obras/${id}/cockpit?area=hub`} style={{ fontSize: 12, color: GOLD, textDecoration: 'none', fontWeight: 600 }}>← Cockpit da obra</Link>

        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
          <h1 style={{ fontSize: 24, fontWeight: 800, color: ESP, margin: 0 }}>Portal do cliente</h1>
          {obra?.nome && <span style={{ fontSize: 14, color: MUT }}>{obra.numero ? `${obra.numero} · ` : ''}{obra.nome}</span>}
        </div>
        <p style={{ fontSize: 13, color: MUT, marginTop: 4, maxWidth: 680 }}>
          Convide o cliente desta obra para acompanhar, só de leitura, o avanço, as fotos do diário, as medições e as faturas — e aprovar revisões. Cada cliente vê apenas esta obra; nunca custo, margem ou obra de outro cliente.
        </p>

        {erro && <div style={{ ...card, borderColor: VERM, color: VERM, marginTop: 14, fontSize: 13 }} data-testid="erro">{erro}</div>}
        {aviso && <div style={{ ...card, borderColor: VERDE, color: VERDE, marginTop: 14, fontSize: 13 }} data-testid="aviso">{aviso}</div>}

        {emLiberacao ? (
          <div style={{ ...card, marginTop: 16, color: MUT, fontSize: 13 }}>Portal do cliente sendo liberado para esta empresa. Atualize em instantes.</div>
        ) : carregando ? (
          <div style={{ ...card, marginTop: 16, color: MUT, fontSize: 13 }}>Carregando…</div>
        ) : (
          <>
            {/* Convidar */}
            <div style={{ ...card, marginTop: 16 }}>
              <div style={{ ...lbl, marginBottom: 8 }}>Convidar cliente <AjudaCampo chave="obra.portal.email_cliente" rota={ROTA} /></div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  type="email" inputMode="email" autoComplete="off" placeholder="e-mail do cliente"
                  value={email} onChange={(e) => setEmail(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void convidar() }}
                  style={{ ...inp, flex: '1 1 260px' }} data-testid="portal-email"
                />
                <button onClick={() => void convidar()} disabled={salvando || !email.trim()} style={{ ...btn(GOLD, ESP), opacity: salvando || !email.trim() ? 0.6 : 1 }} data-testid="portal-convidar">
                  {salvando ? 'Convidando…' : 'Convidar'}
                </button>
                <AjudaCampo chave="obra.portal.convidar_acao" rota={ROTA} />
              </div>
              <div style={{ fontSize: 12, color: MUT, marginTop: 8, display: 'flex', alignItems: 'center', gap: 4 }}>
                Papel: Cliente da obra (leitura + aprovação de revisão) <AjudaCampo chave="obra.portal.papel" rota={ROTA} />
              </div>
              <div style={{ fontSize: 12, color: MUT, marginTop: 4 }}>
                O cliente precisa já ter um login no sistema. Se ainda não tiver, crie o acesso dele antes de convidar.
              </div>
            </div>

            {/* Lista */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 22 }}>
              <h2 style={{ fontSize: 16, fontWeight: 800, color: ESP, margin: 0 }}>Clientes com acesso</h2>
              <AjudaCampo chave="obra.portal.lista_acessos" rota={ROTA} />
              <span style={{ fontSize: 12, color: MUT }}>({ativos.length} ativo{ativos.length === 1 ? '' : 's'})</span>
              <span style={{ flex: 1 }} />
              <AjudaCampo chave="obra.portal.revogar_acao" rota={ROTA} alinhar="fim" />
            </div>

            {ativos.length === 0 && revogados.length === 0 ? (
              <div style={{ ...card, marginTop: 12, color: MUT, fontSize: 13 }}>
                Nenhum cliente tem acesso ao portal desta obra ainda. Convide o cliente pelo e-mail acima para ele começar a acompanhar.
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
                {ativos.map(linhaAcesso)}
                {revogados.length > 0 && (
                  <div style={{ fontSize: 12, fontWeight: 700, color: MUT, marginTop: 8 }}>Acessos revogados (histórico)</div>
                )}
                {revogados.map(linhaAcesso)}
              </div>
            )}

            {/* Aprovações do cliente (SLICE 2) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 28 }}>
              <h2 style={{ fontSize: 16, fontWeight: 800, color: ESP, margin: 0 }}>Aprovações do cliente</h2>
              <AjudaCampo chave="obra.portal.aprovacoes" rota={ROTA} />
              <span style={{ fontSize: 12, color: MUT }}>
                ({aprovacoes.filter((a) => a.status === 'pendente').length} pendente{aprovacoes.filter((a) => a.status === 'pendente').length === 1 ? '' : 's'})
              </span>
            </div>
            <p style={{ fontSize: 12, color: MUT, marginTop: 4, maxWidth: 680 }}>
              Registre o que o cliente precisa aprovar (orçamento, alteração, medição, serviço extra). Ele responde no portal e fica o rastro de quem aprovou e quando.
            </p>

            {/* Registrar pedido */}
            <div style={{ ...card, marginTop: 12 }}>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <label style={{ flex: '1 1 160px' }}>
                  <div style={{ ...lbl, marginBottom: 6 }}>Tipo <AjudaCampo chave="obra.portal.aprovacao_tipo" rota={ROTA} /></div>
                  <select value={aprovTipo} onChange={(e) => setAprovTipo(e.target.value)} style={inp} data-testid="aprov-tipo">
                    {APROV_TIPOS.map((t) => <option key={t.v} value={t.v}>{t.r}</option>)}
                  </select>
                </label>
                <label style={{ flex: '2 1 240px' }}>
                  <div style={{ ...lbl, marginBottom: 6 }}>Título e descrição <AjudaCampo chave="obra.portal.aprovacao_titulo" rota={ROTA} /></div>
                  <input value={aprovTitulo} onChange={(e) => setAprovTitulo(e.target.value)} placeholder="ex.: Medição nº 3" style={inp} data-testid="aprov-titulo" />
                </label>
                <label style={{ flex: '1 1 140px' }}>
                  <div style={{ ...lbl, marginBottom: 6 }}>Valor (opcional) <AjudaCampo chave="obra.portal.aprovacao_titulo" rota={ROTA} /></div>
                  <input value={aprovValor} onChange={(e) => setAprovValor(e.target.value)} inputMode="decimal" placeholder="R$" style={inp} data-testid="aprov-valor" />
                </label>
              </div>
              <label style={{ display: 'block', marginTop: 10 }}>
                <div style={{ ...lbl, marginBottom: 6 }}>Descrição (opcional) <AjudaCampo chave="obra.portal.aprovacao_titulo" rota={ROTA} /></div>
                <textarea value={aprovDescricao} onChange={(e) => setAprovDescricao(e.target.value)} placeholder="Descrição do que o cliente vai aprovar (opcional)" rows={2} style={{ ...inp, resize: 'vertical' }} data-testid="aprov-descricao" />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
                <button onClick={() => void registrarAprov()} disabled={salvandoAprov || !aprovTitulo.trim()} style={{ ...btn(GOLD, ESP), opacity: salvandoAprov || !aprovTitulo.trim() ? 0.6 : 1 }} data-testid="aprov-registrar">
                  {salvandoAprov ? 'Registrando…' : 'Registrar pedido'}
                </button>
              </div>
            </div>

            {/* Lista de pedidos */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 14 }}>
              <span style={{ ...lbl, fontSize: 13 }}>Pedidos</span>
              <AjudaCampo chave="obra.portal.aprovacao_status" rota={ROTA} />
            </div>
            {aprovacoes.length === 0 ? (
              <div style={{ ...card, marginTop: 10, color: MUT, fontSize: 13 }} data-testid="aprov-vazio">
                Nenhum pedido de aprovação ainda. Registre acima o que o cliente precisa aprovar.
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
                {aprovacoes.map((a) => {
                  const cor = a.status === 'aprovado' ? VERDE : a.status === 'recusado' ? VERM : GOLD
                  const rot = a.status === 'aprovado' ? 'Aprovado' : a.status === 'recusado' ? 'Recusado' : 'Pendente'
                  return (
                    <div key={a.id} style={{ ...card, padding: 14 }} data-testid={`aprov-${a.id}`}>
                      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 11, fontWeight: 700, color: GOLD, background: 'rgba(200,148,26,0.1)', padding: '3px 8px', borderRadius: 14 }}>{aprovTipoRotulo(a.tipo)}</span>
                        <div style={{ flex: '1 1 200px', minWidth: 0, fontWeight: 700, color: ESP, fontSize: 14 }}>{a.titulo}</div>
                        {a.valor_referencia != null && <span style={{ fontSize: 13, fontWeight: 700, color: ESP }}>{fmtBRL(a.valor_referencia)}</span>}
                        <span style={{ fontSize: 11, fontWeight: 700, color: cor, background: `${cor}1a`, padding: '4px 10px', borderRadius: 20 }}>{rot}</span>
                      </div>
                      {a.descricao && <div style={{ fontSize: 13, color: ESP, marginTop: 6, whiteSpace: 'pre-wrap' }}>{a.descricao}</div>}
                      <div style={{ fontSize: 11, color: MUT, marginTop: 6 }}>
                        Registrado em {fmtData(a.criado_em)}{a.criado_por_nome ? ` por ${a.criado_por_nome}` : ''}
                        {a.status !== 'pendente' && (
                          <> · {rot} em {fmtData(a.decidido_em)}{a.decidido_por_nome ? ` por ${a.decidido_por_nome}` : ''}{a.decisao_comentario ? ` — “${a.decisao_comentario}”` : ''}</>
                        )}
                      </div>
                      {a.status === 'pendente' && (
                        <div style={{ marginTop: 8 }}>
                          <button onClick={() => setConfirmarExcluir(a)} style={{ ...btn('transparent', VERM), border: `1px solid ${VERM}`, padding: '6px 12px', fontSize: 13 }} data-testid={`aprov-excluir-${a.id}`}>
                            Excluir
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
            {/* Pastas que o cliente vê — visibilidade por pasta, padrão OCULTO */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 28 }}>
              <h2 style={{ fontSize: 16, fontWeight: 800, color: ESP, margin: 0 }}>Pastas que o cliente vê</h2>
              <AjudaCampo chave="obra.portal.pastas" rota={ROTA} />
              <span style={{ flex: 1 }} />
              <AjudaCampo chave="obra.portal.pasta_visivel" rota={ROTA} alinhar="fim" />
            </div>
            <p style={{ fontSize: 12, color: MUT, marginTop: 4, maxWidth: 680 }}>
              Escolha quais pastas de documentos o cliente acessa no portal desta obra. O padrão é <strong>oculto</strong>: nada aparece até você marcar a pasta como visível.
            </p>
            <div style={{ display: 'grid', gap: 10, marginTop: 12 }} data-testid="portal-pastas">
              {pastas.length === 0 ? (
                <div style={{ ...card, color: MUT, fontSize: 13 }}>Carregando as pastas…</div>
              ) : (
                pastas.map((p) => (
                  <div key={p.tipo} style={{ ...card, padding: 14, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }} data-testid={`pasta-${p.tipo}`}>
                    <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                      <div style={{ fontWeight: 700, color: ESP, fontSize: 14 }}>{pastaLabel(p.tipo)}</div>
                      <div style={{ fontSize: 12, color: MUT }}>{p.qtd_docs} documento{p.qtd_docs === 1 ? '' : 's'}</div>
                    </div>
                    <span style={{ fontSize: 11, fontWeight: 700, color: p.visivel ? VERDE : MUT, background: p.visivel ? 'rgba(46,125,50,0.1)' : 'rgba(61,35,20,0.06)', padding: '4px 10px', borderRadius: 20 }}>
                      {p.visivel ? 'Visível' : 'Oculto'}
                    </span>
                    <button
                      onClick={() => void alternarPasta(p, !p.visivel)}
                      disabled={salvandoPasta === p.tipo}
                      style={{ ...btn(p.visivel ? 'transparent' : GOLD, p.visivel ? VERM : ESP), border: p.visivel ? `1px solid ${VERM}` : 'none', padding: '8px 14px', opacity: salvandoPasta === p.tipo ? 0.6 : 1 }}
                      data-testid={`pasta-toggle-${p.tipo}`}
                      aria-pressed={p.visivel}
                    >
                      {salvandoPasta === p.tipo ? 'Salvando…' : p.visivel ? 'Ocultar' : 'Mostrar ao cliente'}
                    </button>
                  </div>
                ))
              )}
            </div>

            {/* Prévia do portal: exatamente o que o cliente convidado enxerga (só leitura) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 28 }}>
              <h2 style={{ fontSize: 16, fontWeight: 800, color: ESP, margin: 0 }}>Prévia do que o cliente vê</h2>
              <AjudaCampo chave="obra.portal.previa" rota={ROTA} />
            </div>
            <p style={{ fontSize: 12, color: MUT, marginTop: 4, maxWidth: 680 }}>
              Visão somente leitura, idêntica à do cliente convidado. Sem custo nem margem — só o acompanhamento da obra.
            </p>

            {previaCarregando ? (
              <div style={{ ...card, marginTop: 12, color: MUT, fontSize: 13 }}>Carregando a prévia…</div>
            ) : (
              <div style={{ display: 'grid', gap: 12, marginTop: 12 }} data-testid="portal-previa">
                {/* Resumo do andamento — as últimas atualizações num relance (blueprint 326) */}
                {resumo.temAlgo && (
                  <div style={{ ...card, display: 'flex', gap: 14, flexWrap: 'wrap' }} data-testid="previa-resumo">
                    <div style={{ flex: '1 1 150px', minWidth: 120 }}>
                      <div style={{ ...lbl, fontSize: 11, color: MUT }}>Avanço <AjudaCampo chave="obra.portal.avanco" rota={ROTA} /></div>
                      <div style={{ fontSize: 22, fontWeight: 800, color: GOLD, marginTop: 2 }}>{avanco ? pct(avanco.pct_conclusao) : '—'}</div>
                    </div>
                    <div style={{ flex: '1 1 150px', minWidth: 120 }}>
                      <div style={{ ...lbl, fontSize: 11, color: MUT }}>Última medição <AjudaCampo chave="obra.portal.medicoes" rota={ROTA} /></div>
                      <div style={{ fontSize: 16, fontWeight: 700, color: ESP, marginTop: 2 }}>{resumo.ultimaMedicao ? fmtBRL(resumo.ultimaMedicao.valor_total) : '—'}</div>
                      <div style={{ fontSize: 11, color: MUT }}>{resumo.ultimaMedicao ? `${resumo.ultimaMedicao.competencia ? fmtData(resumo.ultimaMedicao.competencia) + ' · ' : ''}${resumo.ultimaMedicao.status || 'rascunho'}` : 'sem medição ainda'}</div>
                    </div>
                    <div style={{ flex: '1 1 150px', minWidth: 120 }}>
                      <div style={{ ...lbl, fontSize: 11, color: MUT }}>Último registro no diário <AjudaCampo chave="obra.portal.fotos" rota={ROTA} /></div>
                      <div style={{ fontSize: 16, fontWeight: 700, color: ESP, marginTop: 2 }}>{resumo.ultimoDiario ? fmtData(resumo.ultimoDiario.data) : '—'}</div>
                      <div style={{ fontSize: 11, color: MUT, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{resumo.ultimoDiario?.atividades || (resumo.ultimoDiario ? 'sem descrição' : 'sem diário ainda')}</div>
                    </div>
                  </div>
                )}
                {/* Avanço */}
                <div style={card} data-testid="previa-avanco">
                  <div style={{ ...lbl, marginBottom: 10 }}>Avanço da obra <AjudaCampo chave="obra.portal.avanco" rota={ROTA} /></div>
                  {!avanco ? (
                    <div style={{ fontSize: 13, color: MUT }}>Ainda sem cronograma para mostrar. Lance tarefas e avanços no cronograma da obra.</div>
                  ) : (
                    <>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 30, fontWeight: 800, color: GOLD }}>{pct(avanco.pct_conclusao)}</span>
                        <span style={{ fontSize: 13, color: MUT }}>concluído{avanco.status ? ` · ${avanco.status}` : ''}</span>
                        <span style={{ flex: 1 }} />
                        <span style={{ fontSize: 12, color: MUT }}>{fmtData(avanco.data_inicio)} → {fmtData(avanco.data_prevista_fim)}</span>
                      </div>
                      <div style={{ height: 8, background: 'rgba(61,35,20,0.08)', borderRadius: 6, marginTop: 10, overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${Math.min(100, Math.max(0, Number(avanco.pct_conclusao ?? 0)))}%`, background: GOLD }} />
                      </div>
                      {avanco.tarefas.length > 0 && (
                        <div style={{ display: 'grid', gap: 8, marginTop: 14 }}>
                          {avanco.tarefas.map((t, i) => (
                            <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                              <span style={{ flex: '1 1 180px', fontSize: 13, color: ESP, fontWeight: 600, minWidth: 0 }}>{t.nome || 'Etapa'}</span>
                              <span style={{ fontSize: 11, color: MUT }}>{fmtData(t.inicio)} → {fmtData(t.fim)}</span>
                              <div style={{ width: 90, height: 6, background: 'rgba(61,35,20,0.08)', borderRadius: 4, overflow: 'hidden' }}>
                                <div style={{ height: '100%', width: `${Math.min(100, Math.max(0, Number(t.percentual ?? 0)))}%`, background: VERDE }} />
                              </div>
                              <span style={{ fontSize: 12, color: MUT, width: 42, textAlign: 'right' }}>{pct(t.percentual)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Fotos do diário */}
                <div style={card} data-testid="previa-fotos">
                  <div style={{ ...lbl, marginBottom: 10 }}>Fotos do diário <AjudaCampo chave="obra.portal.fotos" rota={ROTA} /></div>
                  {fotos.length === 0 ? (
                    <div style={{ fontSize: 13, color: MUT }}>Sem fotos no diário ainda. As fotos lançadas no RDO aparecem aqui para o cliente.</div>
                  ) : (
                    <div style={{ display: 'grid', gap: 14 }}>
                      {fotos.map((f, i) => (
                        <div key={i}>
                          <div style={{ fontSize: 12, color: ESP, fontWeight: 700 }}>{fmtData(f.data)}{f.clima ? ` · ${f.clima}` : ''}</div>
                          {f.atividades && <div style={{ fontSize: 12, color: MUT, marginTop: 2 }}>{f.atividades}</div>}
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                            {f.fotos.map((src, j) => (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img key={j} src={src} alt={`Foto do diário de ${fmtData(f.data)}`} loading="lazy"
                                   style={{ width: 120, height: 90, objectFit: 'cover', borderRadius: 10, border: `1px solid ${LINE}` }} />
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Medições */}
                <div style={card} data-testid="previa-medicoes">
                  <div style={{ ...lbl, marginBottom: 10 }}>Medições <AjudaCampo chave="obra.portal.medicoes" rota={ROTA} /></div>
                  {medicoes.length === 0 ? (
                    <div style={{ fontSize: 13, color: MUT }}>Nenhuma medição lançada ainda. As medições da obra aparecem aqui para o cliente acompanhar.</div>
                  ) : (
                    <div style={{ display: 'grid', gap: 8 }}>
                      {medicoes.map((m, i) => (
                        <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', paddingBottom: 8, borderBottom: i < medicoes.length - 1 ? `1px solid ${LINE}` : 'none' }}>
                          <span style={{ fontSize: 13, color: ESP, fontWeight: 700 }}>Medição {m.numero ?? '—'}</span>
                          <span style={{ fontSize: 12, color: MUT }}>{m.competencia ? fmtData(m.competencia) : ''}</span>
                          <span style={{ fontSize: 11, fontWeight: 700, color: m.status === 'aprovada' ? VERDE : MUT, background: m.status === 'aprovada' ? 'rgba(46,125,50,0.1)' : 'rgba(61,35,20,0.06)', padding: '2px 8px', borderRadius: 16 }}>{m.status || 'rascunho'}</span>
                          <span style={{ flex: 1 }} />
                          <span style={{ fontSize: 14, color: ESP, fontWeight: 700 }}>{fmtBRL(m.valor_total)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Documentos — só das pastas marcadas visíveis */}
                <div style={card} data-testid="previa-documentos">
                  <div style={{ ...lbl, marginBottom: 10 }}>Documentos <AjudaCampo chave="obra.portal.documentos" rota={ROTA} /></div>
                  {documentos.length === 0 ? (
                    <div style={{ fontSize: 13, color: MUT }}>Nenhum documento visível para o cliente. Marque uma pasta acima como visível para liberar os arquivos dela.</div>
                  ) : (
                    <div style={{ display: 'grid', gap: 8 }}>
                      {documentos.map((d, i) => (
                        <div key={d.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', paddingBottom: 8, borderBottom: i < documentos.length - 1 ? `1px solid ${LINE}` : 'none' }}>
                          <span style={{ fontSize: 10.5, fontWeight: 700, color: GOLD, textTransform: 'uppercase', letterSpacing: 0.5, minWidth: 92 }}>{pastaLabel(d.tipo)}</span>
                          <span style={{ flex: '1 1 160px', fontSize: 13, color: ESP, fontWeight: 600, minWidth: 0, wordBreak: 'break-word' }}>{d.nome_arquivo}</span>
                          {d.tamanho_bytes ? <span style={{ fontSize: 11, color: MUT }}>{fmtBytes(d.tamanho_bytes)}</span> : null}
                          <span style={{ fontSize: 11, color: MUT }}>{fmtData(d.enviado_em)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {confirmar && (
        <div
          onClick={() => setConfirmar(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.45)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          data-testid="revogar-modal"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            style={{ background: '#fff', borderRadius: 14, width: '100%', maxWidth: 440, padding: 20, border: `1px solid ${LINE}`, boxShadow: '0 20px 60px rgba(61,35,20,0.28)' }}
          >
            <div style={{ fontSize: 16, fontWeight: 700, color: ESP, marginBottom: 8 }}>
              Revogar o acesso de {confirmar.nome}?
            </div>
            <div style={{ fontSize: 13.5, color: MUT, lineHeight: 1.5, marginBottom: 12 }}>
              O cliente deixa de ver esta obra no portal. Você pode convidá-lo de novo depois.
            </div>
            <label style={{ display: 'block', marginBottom: 16 }}>
              <span style={{ display: 'block', fontSize: 11, color: MUT, fontWeight: 700, marginBottom: 4 }}>Motivo (opcional)<AjudaCampo chave="obra.portal.revogar_motivo" rota={ROTA} /></span>
              <textarea
                autoFocus
                value={motivoRevogar}
                onChange={(e) => setMotivoRevogar(e.target.value)}
                placeholder="Ex.: obra entregue, contato trocado…"
                data-testid="revogar-motivo"
                style={{ width: '100%', minHeight: 60, padding: '10px 12px', border: `1px solid ${LINE}`, borderRadius: 8, fontSize: 13, color: ESP, background: '#fff', boxSizing: 'border-box', resize: 'vertical' }}
              />
            </label>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setConfirmar(null)} style={{ ...btn('transparent', MUT), border: `1px solid ${LINE}`, padding: '8px 14px' }} data-testid="revogar-voltar">Voltar</button>
              <button type="button" onClick={() => void revogar()} style={{ ...btn(VERM), padding: '8px 14px' }} data-testid="revogar-confirmar">Revogar acesso</button>
            </div>
          </div>
        </div>
      )}

      {confirmarExcluir && (
        <div
          onClick={() => !excluindoAprov && setConfirmarExcluir(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.45)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          data-testid="aprov-excluir-modal"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            style={{ background: '#fff', borderRadius: 14, width: '100%', maxWidth: 440, padding: 20, border: `1px solid ${LINE}`, boxShadow: '0 20px 60px rgba(61,35,20,0.28)' }}
          >
            <div style={{ fontSize: 16, fontWeight: 700, color: ESP, marginBottom: 8 }}>
              Excluir o pedido “{confirmarExcluir.titulo}”?
            </div>
            <div style={{ fontSize: 13.5, color: MUT, lineHeight: 1.5, marginBottom: 16 }}>
              O pedido de aprovação sai da lista e o cliente deixa de vê-lo no portal. Você pode registrar um novo pedido depois.
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setConfirmarExcluir(null)} disabled={excluindoAprov} style={{ ...btn('transparent', MUT), border: `1px solid ${LINE}`, padding: '8px 14px', opacity: excluindoAprov ? 0.6 : 1 }} data-testid="aprov-excluir-voltar">Voltar</button>
              <button type="button" onClick={() => void excluirAprov()} disabled={excluindoAprov} style={{ ...btn(VERM), padding: '8px 14px', opacity: excluindoAprov ? 0.6 : 1 }} data-testid="aprov-excluir-confirmar">{excluindoAprov ? 'Excluindo…' : 'Excluir pedido'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
