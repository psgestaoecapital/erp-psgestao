'use client'
// INTEGRAÇÕES PRODUTIVIDADE (P&M). Sobre agency_integracao. Escopo por company_id (RD-45).
// Central de conexões própria: a empresa registra quais ferramentas de produtividade estão conectadas
// (arquivos, redes, avisos, agenda, quadros), com estado real por empresa — o sistema vira o hub central.
// RD-98: CRUD completo (conectar/reconfigurar/desconectar) + desconexão rastreável (soft-delete + audit_log_global via RPC).
// O handshake OAuth/segredos do provedor é etapa posterior; aqui gerencia-se o cadastro da conexão (não guarda segredo).
// RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto, 0 font-size solto); ícones lucide (0 emoji);
// desconexão por modal (nada de window.prompt). "?" RD-95 em todo campo/filtro/indicador/ação.
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { FolderOpen, Megaphone, Bell, Calendar, LayoutGrid, MessageCircle, Plug, type LucideIcon } from 'lucide-react'

const ROTA = '/dashboard/pm/integracoes'
const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'
const FUNDO = 'var(--ps-fundo)'
const CONTRASTE = 'var(--ps-contraste, var(--ps-fundo))' // texto sobre botão/toast de cor cheia (RD-106): token, nunca 'white'
const DESTAQUE = 'var(--ps-destaque)'
const ESTRUT = 'var(--ps-estrutura)'
const ICONE = 'var(--ps-icone)'
const VERDE = 'var(--ps-verde)'
const VERMELHO = 'var(--ps-vermelho)'

// Catálogo de ferramentas de produtividade que a empresa pode conectar.
// Nomes de PROVEDORES de integração (não sistemas concorrentes) — RD-100 não se aplica. Ícones lucide (RD-106: 0 emoji).
type ProvCat = { slug: string; nome: string; descricao: string; Icone: LucideIcon; exemplo: string }
const CATALOGO: ProvCat[] = [
  { slug: 'whatsapp', nome: 'WhatsApp do cliente', Icone: MessageCircle, descricao: 'Registre o número de WhatsApp do cliente para receber os pedidos dele por lá. A equipe transforma cada pedido em rascunho de job (a criação automática do rascunho entra numa próxima etapa).', exemplo: '+55 (DDD) 9xxxx-xxxx' },
  { slug: 'drive', nome: 'Arquivos na nuvem', Icone: FolderOpen, descricao: 'Os arquivos de cada job acessíveis dentro do sistema.', exemplo: 'arquivos@suaempresa.com' },
  { slug: 'redes', nome: 'Redes sociais', Icone: Megaphone, descricao: 'Publicação e métricas automáticas das redes: em breve. Hoje, registre no job o link da publicação.', exemplo: '@seuperfil' },
  { slug: 'avisos', nome: 'Avisos da equipe', Icone: Bell, descricao: 'Notificações no canal onde a equipe já conversa.', exemplo: 'canal #producao' },
  { slug: 'agenda', nome: 'Agenda', Icone: Calendar, descricao: 'Prazos e gravações sincronizados com a agenda.', exemplo: 'equipe@suaempresa.com' },
  { slug: 'quadros', nome: 'Quadros de tarefas', Icone: LayoutGrid, descricao: 'Migrar quem já organiza o trabalho em quadros de tarefas.', exemplo: 'espaço da agência' },
]
const provCat = (slug: string): ProvCat => CATALOGO.find((p) => p.slug === slug) ?? { slug, nome: slug, descricao: '', Icone: Plug, exemplo: '' }

// Selo de estado: fg = token, fundo = tinta suave rgba (nunca hex solto).
const STATUS_CFG: Record<string, { l: string; fg: string; bg: string }> = {
  conectado: { l: 'Conectado', fg: VERDE, bg: 'color-mix(in srgb, var(--ps-verde) 12%, transparent)' },
  pausado: { l: 'Pausado', fg: DESTAQUE, bg: 'color-mix(in srgb, var(--ps-destaque) 14%, transparent)' },
  disponivel: { l: 'Disponível', fg: TEXTM, bg: 'color-mix(in srgb, var(--ps-texto-suave) 12%, transparent)' },
}

type Conexao = {
  id: string; provedor: string; conta_ref: string | null; status: string;
  observacoes: string | null; conectado_em: string; atualizado_em: string
}
type FormState = { id: string | null; provedor: string; conta_ref: string; status: string; observacoes: string }
const FORM_VAZIO: FormState = { id: null, provedor: '', conta_ref: '', status: 'conectado', observacoes: '' }

type LinhaCat = ProvCat & { conexao: Conexao | null; estado: 'conectado' | 'pausado' | 'disponivel' }

export default function IntegracoesPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [lista, setLista] = useState<Conexao[]>([])
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [toast, setToast] = useState<string | null>(null)
  const [form, setForm] = useState<FormState | null>(null)
  const [fEstado, setFEstado] = useState('')
  // Desconexão por MODAL com motivo (RD-106: sem window.prompt).
  const [desconectarAlvo, setDesconectarAlvo] = useState<LinhaCat | null>(null); const [motivoDesc, setMotivoDesc] = useState('')
  // Consentimento por PESSOA do conector de Agenda (LGPD): só a própria pessoa autoriza/revoga. Estado = meu consentimento.
  const [uid, setUid] = useState<string | null>(null)
  const [consent, setConsent] = useState<Record<string, boolean>>({})

  const carregar = async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    const r = await supabase.rpc('fn_agency_integracao_listar', { p_company_id: empresa })
    setLista((r.data ?? []) as Conexao[])
    setLoading(false)
  }
  useEffect(() => { void carregar() }, [empresa]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t) }, [toast])
  useEffect(() => { void supabase.auth.getUser().then(({ data }) => setUid(data.user?.id ?? null)) }, [])
  // Lê SÓ o meu consentimento (user_id = auth.uid()) do conector de Agenda, se conectado.
  useEffect(() => {
    const agenda = lista.find((c) => c.provedor === 'agenda')
    if (!uid || !agenda) { setConsent({}); return }
    void supabase.from('agency_integracao_consentimento')
      .select('integracao_id, consentido_em, revogado_em')
      .eq('integracao_id', agenda.id).eq('user_id', uid)
      .then(({ data }) => {
        const m: Record<string, boolean> = {}
        for (const r of (data ?? []) as { integracao_id: string; consentido_em: string | null; revogado_em: string | null }[]) {
          m[r.integracao_id] = !!r.consentido_em && !r.revogado_em
        }
        setConsent(m)
      })
  }, [lista, uid])

  // Consentir/revogar é SEMPRE pela RPC self-scoped (grava só para auth.uid()); ninguém consente pela outra pessoa.
  async function consentir(integracaoId: string, valor: boolean) {
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_integracao_consentir', { p_integracao_id: integracaoId, p_consentir: valor })
    setBusy(false)
    const j = data as { ok?: boolean; consentido?: boolean } | null
    if (error || !j?.ok) { setToast(erroAmigavel(error, 'Não foi possível salvar o seu consentimento. Tente de novo.')); return }
    setConsent((m) => ({ ...m, [integracaoId]: !!j.consentido }))
    setToast(j.consentido ? 'Consentimento registrado — vale só para você.' : 'Consentimento revogado.')
  }

  // Cada ferramenta do catálogo cruzada com a conexão ativa da empresa (se houver)
  const linhas: LinhaCat[] = useMemo(() => CATALOGO.map((p) => {
    const conexao = lista.find((c) => c.provedor === p.slug) ?? null
    const estado = conexao ? (conexao.status === 'pausado' ? 'pausado' : 'conectado') : 'disponivel'
    return { ...p, conexao, estado }
  }), [lista])

  const filtradas = useMemo(() => linhas.filter((l) => !fEstado || l.estado === fEstado), [linhas, fEstado])

  const kpis = useMemo(() => ({
    conectadas: linhas.filter((l) => l.estado === 'conectado').length,
    pausadas: linhas.filter((l) => l.estado === 'pausado').length,
    disponiveis: linhas.filter((l) => l.estado === 'disponivel').length,
  }), [linhas])

  function abrirConectar(l: LinhaCat) { setForm({ ...FORM_VAZIO, provedor: l.slug }) }
  function abrirReconfigurar(l: LinhaCat) {
    if (!l.conexao) return
    setForm({ id: l.conexao.id, provedor: l.slug, conta_ref: l.conexao.conta_ref ?? '', status: l.conexao.status, observacoes: l.conexao.observacoes ?? '' })
  }
  async function salvar() {
    if (!empresa || !form) return
    setBusy(true)
    const payload = { provedor: form.provedor, conta_ref: form.conta_ref, status: form.status, observacoes: form.observacoes }
    const { data, error } = await supabase.rpc('fn_agency_integracao_conectar', { p_company_id: empresa, p_payload: payload })
    setBusy(false)
    const j = data as { id?: string } | null
    if (error || !j?.id) { setToast(erroAmigavel(error, 'Não foi possível salvar a conexão. Tente de novo.')); return }
    setForm(null); setToast(form.id ? 'Conexão atualizada.' : 'Ferramenta conectada.'); void carregar()
  }
  async function confirmarDesconectar() {
    if (!desconectarAlvo?.conexao) return
    const alvo = desconectarAlvo; const motivo = motivoDesc.trim()
    setDesconectarAlvo(null); setMotivoDesc('')
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_integracao_desconectar', { p_id: alvo.conexao!.id, p_motivo: motivo || null })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(erroAmigavel(error, j?.erro ?? 'Não foi possível desconectar. Tente de novo.')); return }
    setToast('Ferramenta desconectada (registrado na auditoria).'); void carregar()
  }

  if (!empresa) {
    return (
      <PaginaPremium titulo="Integrações Produtividade" ajudaChave="pm.integracoes.tela" subtitulo="P&M · Hub de conexões">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para ver e conectar as ferramentas de produtividade." />
      </PaginaPremium>
    )
  }

  const provForm = form ? provCat(form.provedor) : null

  return (
    <PaginaPremium
      titulo="Integrações Produtividade"
      ajudaChave="pm.integracoes.tela"
      subtitulo="Você não troca suas ferramentas — conecta. O sistema vira o maestro do que a equipe já usa, num lugar só."
    >
      <div style={{ marginBottom: 'var(--ps-space-4)' }}>
        <FaixaKpi itens={[
          { rotulo: 'Conexões ativas', valor: String(kpis.conectadas), ajudaChave: 'pm.integracoes.kpi_conectadas' },
          { rotulo: 'Pausadas', valor: String(kpis.pausadas), ajudaChave: 'pm.integracoes.kpi_pausadas' },
          { rotulo: 'Disponíveis', valor: String(kpis.disponiveis), ajudaChave: 'pm.integracoes.kpi_disponiveis' },
        ]} carregando={loading} />
      </div>

      <div style={{ display: 'flex', gap: 'var(--ps-space-3)', flexWrap: 'wrap', marginBottom: 'var(--ps-space-3)' }}>
        <label style={{ ...lbl, flex: '1 1 200px' }}>
          <span style={lblSpan}>Estado<AjudaCampo chave="pm.integracoes.filtro_estado" rota={ROTA} /></span>
          <select value={fEstado} onChange={(e) => setFEstado(e.target.value)} style={inp} data-testid="integ-filtro-estado">
            <option value="">Todas as ferramentas</option>
            <option value="conectado">Conectadas</option>
            <option value="pausado">Pausadas</option>
            <option value="disponivel">Disponíveis para conectar</option>
          </select>
        </label>
      </div>

      {loading ? <div style={{ padding: 'var(--ps-space-6)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
        : filtradas.length === 0 ? <EstadoVazio titulo="Nenhuma ferramenta com esse filtro" descricao="Ajuste o filtro de estado para ver as ferramentas disponíveis ou já conectadas." />
        : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px,1fr))', gap: 'var(--ps-space-3)' }}>
            {filtradas.map((l) => {
              const cfg = STATUS_CFG[l.estado]
              const Icone = l.Icone
              return (
                <div key={l.slug} style={{ background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 16, display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-2)' }} data-testid={`integ-card-${l.slug}`}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--ps-space-2)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-3)' }}>
                      <Icone size={24} strokeWidth={1.75} aria-hidden style={{ color: ICONE }} />
                      <div style={{ fontWeight: 700, fontSize: 'var(--ps-fs-base)' }}>{l.nome}</div>
                    </div>
                    <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, background: cfg.bg, color: cfg.fg, padding: '2px 8px', borderRadius: 999 }}>{cfg.l}</span>
                  </div>
                  <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: 0, minHeight: 34 }}>{l.descricao}</p>
                  {l.conexao?.conta_ref && <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTO }}>Conta: <strong>{l.conexao.conta_ref}</strong></div>}
                  {l.conexao?.observacoes && <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, fontStyle: 'italic' }}>{l.conexao.observacoes}</div>}
                  {l.slug === 'redes' && (
                    <div data-testid="integ-redes-em-breve" style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 'var(--ps-fs-xs)', color: TEXTM, background: FUNDO, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '8px 10px' }}>
                      <span><strong style={{ color: TEXTO }}>Em breve:</strong> publicar a arte aprovada e puxar as métricas automaticamente.<br />
                      <strong style={{ color: TEXTO }}>Hoje:</strong> depois de publicar, cole o link da publicação nos comentários do job — fica no histórico da peça.</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 'auto', paddingTop: 6 }}>
                    {l.estado === 'disponivel' ? (
                      l.slug === 'redes' ? (
                        <span data-testid="integ-redes-em-breve-pill" style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, background: FUNDO, border: `1px solid ${BORDA}`, padding: '4px 10px', borderRadius: 999 }}>Em breve</span>
                      ) : (
                        <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => abrirConectar(l)} style={btnPri} data-testid={`integ-conectar-${l.slug}`}>Conectar</button><AjudaCampo chave="pm.integracoes.conectar" rota={ROTA} /></span>
                      )
                    ) : (
                      <>
                        <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => abrirReconfigurar(l)} style={btnGhost} data-testid={`integ-reconfigurar-${l.slug}`}>Reconfigurar</button><AjudaCampo chave="pm.integracoes.reconfigurar" rota={ROTA} /></span>
                        <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => { setDesconectarAlvo(l); setMotivoDesc('') }} style={btnDel} data-testid={`integ-desconectar-${l.slug}`}>Desconectar</button><AjudaCampo chave="pm.integracoes.desconectar" rota={ROTA} /></span>
                      </>
                    )}
                  </div>
                  {l.slug === 'agenda' && l.conexao && l.estado !== 'disponivel' && (
                    <div data-testid="integ-consentimento-agenda" style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 'var(--ps-fs-xs)', color: TEXTM, background: FUNDO, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '8px 10px', marginTop: 6 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 700, color: TEXTO }}>
                        Meu consentimento<AjudaCampo chave="pm.integracoes.meu_consentimento" rota={ROTA} />
                        <span style={{ marginLeft: 'auto', fontWeight: 700, color: consent[l.conexao.id] ? VERDE : TEXTM }}>{consent[l.conexao.id] ? 'Autorizado' : 'Não autorizado'}</span>
                      </span>
                      <span>{consent[l.conexao.id]
                        ? 'Você autorizou este conector a ler a sua agenda: as suas reuniões com o cliente viram blocos de atendimento no job.'
                        : 'Este conector só lê a sua agenda depois que você autorizar. Ninguém consente pela outra pessoa.'}</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                        {consent[l.conexao.id]
                          ? <button disabled={busy} onClick={() => consentir(l.conexao!.id, false)} style={btnDel} data-testid="integ-revogar-agenda">Revogar meu consentimento</button>
                          : <button disabled={busy} onClick={() => consentir(l.conexao!.id, true)} style={btnPri} data-testid="integ-consentir-agenda">Consentir meu acesso</button>}
                        <AjudaCampo chave="pm.integracoes.consentir" rota={ROTA} />
                      </span>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 'var(--ps-space-4)', fontStyle: 'italic' }}>
        Marque quais ferramentas estão conectadas à sua empresa e acompanhe o estado de cada uma. Desconectar é
        rastreável — fica registrado quem desconectou e quando. O acesso a cada ferramenta é configurado com a conta
        de referência que você informar.
      </p>

      {form && provForm && (
        <div role="dialog" aria-modal="true" style={modalWrap} onClick={() => !busy && setForm(null)}>
          <div style={modalBox} onClick={(e) => e.stopPropagation()} data-testid="integ-form">
            {(() => { const IconeForm = provForm.Icone; return (
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: '0 0 4px', color: TEXTO, display: 'flex', alignItems: 'center', gap: 8 }}><IconeForm size={20} strokeWidth={1.75} aria-hidden style={{ color: ICONE }} />{form.id ? 'Reconfigurar' : 'Conectar'} · {provForm.nome}</h2>
            ) })()}
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '0 0 12px' }}>{provForm.descricao}</p>
            <label style={lbl}>
              <span style={lblSpan}>Ferramenta<AjudaCampo chave="pm.integracoes.provedor" rota={ROTA} /></span>
              <input value={provForm.nome} disabled style={{ ...inp, background: FUNDO }} data-testid="integ-f-provedor" />
            </label>
            <label style={lbl}>
              <span style={lblSpan}>Conta de referência<AjudaCampo chave="pm.integracoes.conta_ref" rota={ROTA} /></span>
              <input value={form.conta_ref} onChange={(e) => setForm({ ...form, conta_ref: e.target.value })} style={inp} data-testid="integ-f-conta" placeholder={`Ex.: ${provForm.exemplo}`} />
            </label>
            <label style={lbl}>
              <span style={lblSpan}>Estado<AjudaCampo chave="pm.integracoes.status" rota={ROTA} /></span>
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} style={inp} data-testid="integ-f-status">
                <option value="conectado">Conectado (em uso)</option>
                <option value="pausado">Pausado (configurado, parado)</option>
              </select>
            </label>
            <label style={lbl}>
              <span style={lblSpan}>Observações<AjudaCampo chave="pm.integracoes.observacoes" rota={ROTA} /></span>
              <textarea value={form.observacoes} onChange={(e) => setForm({ ...form, observacoes: e.target.value })} style={{ ...inp, minHeight: 60, resize: 'vertical' }} data-testid="integ-f-obs" placeholder="Ex.: Responsável: Marketing. Alimenta o calendário de posts." />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)', marginTop: 4 }}>
              <button disabled={busy} onClick={() => setForm(null)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={salvar} style={btnPri} data-testid="integ-f-salvar">{form.id ? 'Salvar' : 'Conectar'}</button>
            </div>
          </div>
        </div>
      )}

      {desconectarAlvo && (
        <div role="dialog" aria-modal="true" aria-label="Desconectar ferramenta" style={modalWrap} onClick={() => setDesconectarAlvo(null)}>
          <div style={{ ...modalBox, maxWidth: 'var(--ps-formulario-max)' }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: 0, color: TEXTO }}>Desconectar “{desconectarAlvo.nome}”?</h2>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '8px 0 0' }}>A desconexão é rastreável — fica registrado quem desconectou, quando e por quê.</p>
            <label style={{ display: 'block', marginTop: 'var(--ps-space-4)' }}>
              <span style={lblSpan}>Motivo<AjudaCampo chave="pm.integracoes.desconectar" rota={ROTA} /></span>
              <textarea value={motivoDesc} onChange={(e) => setMotivoDesc(e.target.value)} rows={3} autoFocus placeholder="Ex.: conta trocada, ferramenta substituída…"
                style={{ ...inp, resize: 'vertical' }} data-testid="integ-desconectar-motivo" />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)', marginTop: 'var(--ps-space-4)' }}>
              <button disabled={busy} onClick={() => setDesconectarAlvo(null)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={() => void confirmarDesconectar()} style={btnDelSolido} data-testid="integ-desconectar-confirmar">Desconectar</button>
            </div>
          </div>
        </div>
      )}
      {toast && <div style={toastStyle}>{toast}</div>}
    </PaginaPremium>
  )
}

const lbl: CSSProperties = { display: 'block', marginBottom: 'var(--ps-space-3)' }
const lblSpan: CSSProperties = { fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, display: 'inline-flex', alignItems: 'center' }
const botaoBase: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 700 }
const btnPri: CSSProperties = { ...botaoBase, border: 'none', background: DESTAQUE, color: CONTRASTE, borderRadius: 'var(--ps-raio-botao)', padding: '9px 16px', minHeight: 40 }
const btnGhost: CSSProperties = { ...botaoBase, border: `1px solid ${BORDA}`, color: TEXTO, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '6px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, minHeight: 36 }
const btnDel: CSSProperties = { ...botaoBase, border: `1px solid ${VERMELHO}`, color: VERMELHO, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '6px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, minHeight: 36 }
const btnDelSolido: CSSProperties = { ...botaoBase, border: 'none', background: VERMELHO, color: CONTRASTE, borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', minHeight: 42 }
const inp: CSSProperties = { width: '100%', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '9px 10px', fontSize: 'var(--ps-fs-sm)', marginTop: 4, boxSizing: 'border-box', minHeight: 40, color: TEXTO, background: SUPERF }
const toastStyle: CSSProperties = { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: ESTRUT, color: CONTRASTE, padding: '10px 18px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', zIndex: 80 }
const modalWrap: CSSProperties = { position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-estrutura) 45%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--ps-space-4)', zIndex: 70 }
const modalBox: CSSProperties = { background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-5)', width: '100%', maxWidth: 'var(--ps-formulario-max)', maxHeight: '90vh', overflowY: 'auto', boxShadow: 'var(--ps-sombra)' }
