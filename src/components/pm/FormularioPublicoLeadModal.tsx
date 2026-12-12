'use client'

// P&M · tela 126 (Leads) · req e4923987 · fatia 3 (UI de gestão do token do formulário público de lead).
// Gera/revoga o token por empresa (fn_pm_lead_form_token_gerar/listar/revogar — fatia 1) e mostra o link público
// /p/lead/[token] para copiar. O company_id nunca é escolhido pelo anônimo: a página pública deriva tudo do token.
// RD-106: só tokens de cor (--ps-*), sem hex; sem window.alert/confirm (modal do kit). RD-95: "?" em cada campo.
import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import Modal from '@/components/ui/Modal'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { Link2, Copy, Check, Ban, Plus, Palette, Save } from 'lucide-react'

type Token = {
  id: string
  token: string
  ativo: boolean
  limite_hora: number
  rotulo: string | null
  criado_em: string
  revogado_em: string | null
  titulo?: string | null
  subtitulo?: string | null
  cor_destaque?: string | null
  logo_url?: string | null
  mostrar_telefone?: boolean
  telefone_obrigatorio?: boolean
  mostrar_empresa?: boolean
  empresa_obrigatorio?: boolean
  mostrar_mensagem?: boolean
  mensagem_obrigatorio?: boolean
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/

const BORDA = 'var(--ps-borda)'
const ESPRESSO = 'var(--ps-estrutura)'
const DOURADO = 'var(--ps-destaque)'
const TEXTM = 'var(--ps-texto-suave)'
const SUP = 'var(--ps-superficie)'
const GREEN = 'var(--ps-verde)'
const RED = 'var(--ps-vermelho)'

const inp: CSSProperties = {
  border: `1px solid ${BORDA}`, borderRadius: 8, padding: '8px 10px',
  fontSize: 'var(--ps-fs-sm, 14px)', minHeight: 40, background: SUP, color: ESPRESSO, boxSizing: 'border-box',
}
const btnPri: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 6, border: 'none', background: DOURADO,
  color: 'var(--ps-contraste)', borderRadius: 10, padding: '10px 16px', cursor: 'pointer', fontWeight: 700, minHeight: 42,
}
const chip = (cor: string): CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', gap: 4, border: `1px solid ${cor}`, color: cor, background: SUP,
  borderRadius: 7, padding: '4px 7px', fontSize: 'var(--ps-fs-xs, 12px)', cursor: 'pointer', fontWeight: 600,
})
const label: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, fontWeight: 600,
}

function linkPublico(token: string): string {
  const base = typeof window !== 'undefined' ? window.location.origin : ''
  return `${base}/p/lead/${token}`
}

export default function FormularioPublicoLeadModal({
  open, onClose, companyId,
}: { open: boolean; onClose: () => void; companyId: string | null }) {
  const [tokens, setTokens] = useState<Token[]>([])
  const [carregando, setCarregando] = useState(false)
  const [gerando, setGerando] = useState(false)
  const [rotulo, setRotulo] = useState('')
  const [limiteHora, setLimiteHora] = useState(20)
  const [erro, setErro] = useState<string | null>(null)
  const [copiado, setCopiado] = useState<string | null>(null)

  // Construtor da landing (req e4923987 · fatia 4) — personaliza o link ATIVO.
  const [cfg, setCfg] = useState({
    titulo: '', subtitulo: '', cor_destaque: '', logo_url: '',
    mostrar_telefone: true, telefone_obrigatorio: false,
    mostrar_empresa: true, empresa_obrigatorio: false,
    mostrar_mensagem: true, mensagem_obrigatorio: false,
  })
  const [salvandoCfg, setSalvandoCfg] = useState(false)
  const [cfgOk, setCfgOk] = useState(false)

  const carregar = useCallback(async () => {
    if (!companyId) return
    setCarregando(true); setErro(null)
    try {
      const { data, error } = await supabase.rpc('fn_pm_lead_form_token_listar', { p_company_id: companyId })
      if (error) throw error
      const r = data as { ok?: boolean; tokens?: Token[]; erro?: string } | null
      if (!r?.ok) throw new Error(r?.erro || 'falha')
      setTokens(r.tokens || [])
    } catch (e) {
      setErro(erroAmigavel(e, 'Não foi possível carregar os links do formulário.'))
    } finally {
      setCarregando(false)
    }
  }, [companyId])

  useEffect(() => { if (open) void carregar() }, [open, carregar])

  const gerar = useCallback(async () => {
    if (!companyId) return
    setGerando(true); setErro(null)
    try {
      const { data, error } = await supabase.rpc('fn_pm_lead_form_token_gerar', {
        p_company_id: companyId,
        p_rotulo: rotulo.trim() || null,
        p_limite_hora: Math.min(Math.max(Number(limiteHora) || 20, 1), 200),
      })
      if (error) throw error
      const r = data as { ok?: boolean; erro?: string } | null
      if (!r?.ok) throw new Error(r?.erro || 'falha')
      setRotulo(''); setLimiteHora(20)
      await carregar()
    } catch (e) {
      setErro(erroAmigavel(e, 'Não foi possível gerar o link. Tente de novo.'))
    } finally {
      setGerando(false)
    }
  }, [companyId, rotulo, limiteHora, carregar])

  const revogar = useCallback(async (id: string) => {
    setErro(null)
    try {
      const { data, error } = await supabase.rpc('fn_pm_lead_form_token_revogar', { p_id: id })
      if (error) throw error
      const r = data as { ok?: boolean; erro?: string } | null
      if (!r?.ok) throw new Error(r?.erro || 'falha')
      await carregar()
    } catch (e) {
      setErro(erroAmigavel(e, 'Não foi possível revogar o link.'))
    }
  }, [carregar])

  const copiar = useCallback(async (token: string) => {
    const url = linkPublico(token)
    try {
      await navigator.clipboard.writeText(url)
      setCopiado(token)
      setTimeout(() => setCopiado((c) => (c === token ? null : c)), 2000)
    } catch {
      setErro('Não foi possível copiar. Selecione o link e copie manualmente.')
    }
  }, [])

  const ativo = tokens.find((t) => t.ativo) || null

  // Carrega a configuração do link ATIVO para o construtor (usa os defaults do banco quando ainda não personalizado).
  useEffect(() => {
    if (!ativo) return
    setCfg({
      titulo: ativo.titulo ?? '',
      subtitulo: ativo.subtitulo ?? '',
      cor_destaque: ativo.cor_destaque ?? '',
      logo_url: ativo.logo_url ?? '',
      mostrar_telefone: ativo.mostrar_telefone ?? true,
      telefone_obrigatorio: ativo.telefone_obrigatorio ?? false,
      mostrar_empresa: ativo.mostrar_empresa ?? true,
      empresa_obrigatorio: ativo.empresa_obrigatorio ?? false,
      mostrar_mensagem: ativo.mostrar_mensagem ?? true,
      mensagem_obrigatorio: ativo.mensagem_obrigatorio ?? false,
    })
    setCfgOk(false)
  }, [ativo])

  const salvarConfig = useCallback(async () => {
    if (!ativo) return
    const cor = cfg.cor_destaque.trim()
    if (cor && !HEX_RE.test(cor)) { setErro('Use uma cor no formato #RRGGBB (ex.: #C8941A).'); return }
    const logo = cfg.logo_url.trim()
    if (logo && !/^https?:\/\//i.test(logo)) { setErro('O endereço da logo precisa começar com http:// ou https://.'); return }
    setSalvandoCfg(true); setErro(null); setCfgOk(false)
    try {
      const { data, error } = await supabase.rpc('fn_pm_lead_form_token_config_salvar', {
        p_id: ativo.id,
        p_titulo: cfg.titulo.trim() || null,
        p_subtitulo: cfg.subtitulo.trim() || null,
        p_cor_destaque: cor || null,
        p_logo_url: logo || null,
        p_mostrar_telefone: cfg.mostrar_telefone,
        p_telefone_obrigatorio: cfg.mostrar_telefone ? cfg.telefone_obrigatorio : false,
        p_mostrar_empresa: cfg.mostrar_empresa,
        p_empresa_obrigatorio: cfg.mostrar_empresa ? cfg.empresa_obrigatorio : false,
        p_mostrar_mensagem: cfg.mostrar_mensagem,
        p_mensagem_obrigatorio: cfg.mostrar_mensagem ? cfg.mensagem_obrigatorio : false,
      })
      if (error) throw error
      const r = data as { ok?: boolean; erro?: string; mensagem?: string } | null
      if (!r?.ok) throw new Error(r?.mensagem || r?.erro || 'falha')
      setCfgOk(true)
      await carregar()
    } catch (e) {
      setErro(erroAmigavel(e, 'Não foi possível salvar a personalização do formulário.'))
    } finally {
      setSalvandoCfg(false)
    }
  }, [ativo, cfg, carregar])

  const corValida = !cfg.cor_destaque.trim() || HEX_RE.test(cfg.cor_destaque.trim())

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Formulário público de leads"
      subtitle="Gere um link para captar leads sem login. Quem abrir o link preenche o contato e cai direto no seu funil."
      maxWidth={560}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {erro && (
          <div role="alert" style={{ border: `1px solid ${RED}`, color: RED, background: 'var(--ps-superficie)', borderRadius: 8, padding: '8px 10px', fontSize: 'var(--ps-fs-sm, 14px)' }}>
            {erro}
          </div>
        )}

        {/* Link ativo */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={label}>
            Link público ativo
            <AjudaCampo chave="pm.leads.form_publico_link" rota="/dashboard/pm/leads" />
          </span>
          {ativo ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <code
                data-testid="form-publico-link-ativo"
                style={{ flex: '1 1 240px', border: `1px solid ${BORDA}`, borderRadius: 8, padding: '8px 10px', background: SUP, color: ESPRESSO, fontSize: 'var(--ps-fs-xs, 12px)', wordBreak: 'break-all' }}
              >
                {linkPublico(ativo.token)}
              </code>
              <button type="button" onClick={() => void copiar(ativo.token)} style={chip(DOURADO)} data-testid="form-publico-copiar">
                {copiado === ativo.token ? <><Check size={13} aria-hidden /> Copiado</> : <><Copy size={13} aria-hidden /> Copiar</>}
              </button>
            </div>
          ) : (
            <p style={{ margin: 0, color: TEXTM, fontSize: 'var(--ps-fs-sm, 14px)' }}>
              Nenhum link ativo. Gere um abaixo para começar a receber leads pelo formulário.
            </p>
          )}
        </section>

        {/* Construtor da landing (req e4923987 · fatia 4) — só do link ativo */}
        {ativo && (
          <section style={{ border: `1px solid ${BORDA}`, borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }} data-testid="form-publico-construtor">
            <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: ESPRESSO, fontSize: 'var(--ps-fs-sm, 14px)' }}>
              <Palette size={15} aria-hidden /> Personalizar a página
            </strong>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={label}>Título da página<AjudaCampo chave="pm.leads.form_publico_titulo" rota="/dashboard/pm/leads" /></span>
              <input value={cfg.titulo} onChange={(e) => setCfg({ ...cfg, titulo: e.target.value })} placeholder="Deixe seu contato" style={inp} maxLength={120} data-testid="form-publico-cfg-titulo" />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={label}>Texto de chamada<AjudaCampo chave="pm.leads.form_publico_subtitulo" rota="/dashboard/pm/leads" /></span>
              <textarea value={cfg.subtitulo} onChange={(e) => setCfg({ ...cfg, subtitulo: e.target.value })} placeholder="Preencha seus dados e retornamos para você. É rápido." rows={2} style={{ ...inp, minHeight: 56, resize: 'vertical', fontFamily: 'inherit' }} maxLength={300} data-testid="form-publico-cfg-subtitulo" />
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={label}>Cor de destaque<AjudaCampo chave="pm.leads.form_publico_cor" rota="/dashboard/pm/leads" /></span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <span aria-hidden style={{ width: 22, height: 22, borderRadius: 6, border: `1px solid ${BORDA}`, flex: '0 0 auto', background: corValida && cfg.cor_destaque.trim() ? cfg.cor_destaque.trim() : DOURADO }} />
                  <input value={cfg.cor_destaque} onChange={(e) => setCfg({ ...cfg, cor_destaque: e.target.value })} placeholder="#C8941A" style={{ ...inp, borderColor: corValida ? BORDA : RED }} maxLength={7} data-testid="form-publico-cfg-cor" />
                </span>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={label}>Logo (endereço da imagem)<AjudaCampo chave="pm.leads.form_publico_logo" rota="/dashboard/pm/leads" /></span>
                <input value={cfg.logo_url} onChange={(e) => setCfg({ ...cfg, logo_url: e.target.value })} placeholder="https://site.com/logo.png" style={inp} maxLength={500} data-testid="form-publico-cfg-logo" />
              </label>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={label}>Campos do formulário<AjudaCampo chave="pm.leads.form_publico_campos" rota="/dashboard/pm/leads" /></span>
              <p style={{ margin: 0, color: TEXTM, fontSize: 'var(--ps-fs-xs, 12px)' }}>Nome e e-mail sempre aparecem (nome é obrigatório). Escolha os demais:</p>
              {([
                { k: 'telefone', rot: 'Telefone / WhatsApp', mo: 'mostrar_telefone', ob: 'telefone_obrigatorio' },
                { k: 'empresa', rot: 'Empresa', mo: 'mostrar_empresa', ob: 'empresa_obrigatorio' },
                { k: 'mensagem', rot: 'Como podemos ajudar?', mo: 'mostrar_mensagem', ob: 'mensagem_obrigatorio' },
              ] as const).map((c) => {
                const mostrar = cfg[c.mo] as boolean
                const obrig = cfg[c.ob] as boolean
                return (
                  <div key={c.k} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, border: `1px solid ${BORDA}`, borderRadius: 8, padding: '7px 10px' }}>
                    <span style={{ flex: '1 1 140px', color: ESPRESSO, fontSize: 'var(--ps-fs-sm, 14px)' }}>{c.rot}</span>
                    {/* RD-95: o "?" de "Campos do formulário" (pm.leads.form_publico_campos, acima) cobre estes toggles; data-ajuda marca o grupo para a régua. */}
                    <label data-ajuda="pm.leads.form_publico_campos" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: TEXTM, fontSize: 'var(--ps-fs-xs, 12px)', cursor: 'pointer' }}>
                      <input type="checkbox" checked={mostrar} onChange={(e) => setCfg({ ...cfg, [c.mo]: e.target.checked })} data-testid={`form-publico-cfg-mostrar-${c.k}`} /> Mostrar
                    </label>
                    <label data-ajuda="pm.leads.form_publico_campos" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: mostrar ? TEXTM : BORDA, fontSize: 'var(--ps-fs-xs, 12px)', cursor: mostrar ? 'pointer' : 'default' }}>
                      <input type="checkbox" checked={obrig} disabled={!mostrar} onChange={(e) => setCfg({ ...cfg, [c.ob]: e.target.checked })} data-testid={`form-publico-cfg-obrig-${c.k}`} /> Obrigatório
                    </label>
                  </div>
                )
              })}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" onClick={() => void salvarConfig()} disabled={salvandoCfg} style={{ ...btnPri, opacity: salvandoCfg ? 0.6 : 1 }} data-testid="form-publico-cfg-salvar">
                <Save size={15} aria-hidden /> {salvandoCfg ? 'Salvando…' : 'Salvar personalização'}
              </button>
              {cfgOk && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: GREEN, fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700 }}><Check size={13} aria-hidden /> Salvo</span>}
            </div>
          </section>
        )}

        {/* Gerar novo */}
        <section style={{ border: `1px solid ${BORDA}`, borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: ESPRESSO, fontSize: 'var(--ps-fs-sm, 14px)' }}>
            <Link2 size={15} aria-hidden /> Gerar um link novo
          </strong>
          <p style={{ margin: 0, color: TEXTM, fontSize: 'var(--ps-fs-xs, 12px)' }}>
            Ao gerar um link novo, o link anterior deixa de funcionar (só um ativo por vez).
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={label}>
                Nome do link (opcional)
                <AjudaCampo chave="pm.leads.form_publico_rotulo" rota="/dashboard/pm/leads" />
              </span>
              <input
                value={rotulo}
                onChange={(e) => setRotulo(e.target.value)}
                placeholder="Ex.: Campanha Instagram"
                style={inp}
                data-testid="form-publico-rotulo"
                maxLength={80}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={label}>
                Limite por hora
                <AjudaCampo chave="pm.leads.form_publico_limite_hora" rota="/dashboard/pm/leads" />
              </span>
              <input
                type="number"
                min={1}
                max={200}
                value={limiteHora}
                onChange={(e) => setLimiteHora(Number(e.target.value))}
                style={inp}
                data-testid="form-publico-limite-hora"
              />
            </label>
          </div>
          <div>
            <button type="button" onClick={() => void gerar()} disabled={gerando || !companyId} style={{ ...btnPri, opacity: gerando ? 0.6 : 1 }} data-testid="form-publico-gerar">
              <Plus size={15} aria-hidden /> {gerando ? 'Gerando…' : 'Gerar link'}
            </button>
          </div>
        </section>

        {/* Histórico */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={label}>
            Links gerados
            <AjudaCampo chave="pm.leads.form_publico_revogar" rota="/dashboard/pm/leads" />
          </span>
          {carregando ? (
            <p style={{ margin: 0, color: TEXTM, fontSize: 'var(--ps-fs-sm, 14px)' }}>Carregando…</p>
          ) : tokens.length === 0 ? (
            <p style={{ margin: 0, color: TEXTM, fontSize: 'var(--ps-fs-sm, 14px)' }}>Você ainda não gerou nenhum link.</p>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="form-publico-lista">
              {tokens.map((t) => (
                <li key={t.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, border: `1px solid ${BORDA}`, borderRadius: 8, padding: '8px 10px' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: t.ativo ? GREEN : TEXTM }}>
                    {t.ativo ? <Check size={13} aria-hidden /> : <Ban size={13} aria-hidden />}
                    {t.ativo ? 'Ativo' : 'Revogado'}
                  </span>
                  <span style={{ flex: '1 1 160px', color: ESPRESSO, fontSize: 'var(--ps-fs-sm, 14px)' }}>
                    {t.rotulo || 'Sem nome'} · até {t.limite_hora}/h
                  </span>
                  {t.ativo && (
                    <button type="button" onClick={() => void revogar(t.id)} style={chip(RED)} data-testid={`form-publico-revogar-${t.id}`}>
                      <Ban size={13} aria-hidden /> Revogar
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Modal>
  )
}
