'use client'
// Página PÚBLICA de aprovação do JOB pelo cliente (sem login). O cliente abre pelo link que a agência envia,
// vê o job e Aprova ou Pede ajustes pelo celular. Fora do /dashboard (o middleware só protege /api/dev/*).
// Só o token dá acesso; a RPC SECURITY DEFINER devolve APENAS o job do token (nunca outro job/empresa).
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'

const C = { esp: '#3D2314', espM: '#6B5D4F', off: '#FAF7F2', cream: '#F0ECE3', gold: '#C8941A',
  border: '#E0D8CC', green: '#1F7A3D', greenSoft: '#DCFCE7', red: '#B91C1C', redSoft: '#FEE2E2', muted: 'rgba(61,35,20,0.55)',
  amber: '#92600A', amberSoft: '#FEF3C7' }
const brl = (n: number | null | undefined) => (n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// c3e03273 (tela 11): prazo/vencimento visível para o cliente no link de aprovação.
// Lê SÓ o `prazo` que a RPC já devolve (data_prazo do job) — sem migration, sem RPC nova.
// Mensagem honesta por dias restantes; link vencido NÃO bloqueia a aprovação (a trava do
// vencimento mora no servidor, via #7524 aprovacao_prazo), só avisa e manda falar com a agência.
function prazoAviso(prazo?: string | null): { texto: string; fundo: string; cor: string } | null {
  if (!prazo) return null
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0)
  const d = new Date(prazo + 'T00:00:00'); d.setHours(0, 0, 0, 0)
  if (isNaN(d.getTime())) return null
  const dias = Math.round((d.getTime() - hoje.getTime()) / 86400000)
  const quando = d.toLocaleDateString('pt-BR')
  if (dias < 0) return { texto: `O prazo deste trabalho (${quando}) já passou. Você ainda pode aprovar, mas vale avisar a agência.`, fundo: C.redSoft, cor: '#991B1B' }
  if (dias === 0) return { texto: `O prazo para aprovar é hoje (${quando}).`, fundo: C.amberSoft, cor: C.amber }
  if (dias <= 2) return { texto: `Prazo para aprovar: ${quando} — ${dias === 1 ? 'falta 1 dia' : `faltam ${dias} dias`}.`, fundo: C.amberSoft, cor: C.amber }
  return { texto: `Prazo para aprovar: ${quando} — ${dias} dias.`, fundo: C.cream, cor: C.espM }
}

type Job = {
  ok: boolean; erro?: string
  agencia?: string; cliente?: string; titulo?: string; numero?: string | null; descricao?: string | null
  valor?: number | null; prazo?: string | null; status?: string
  origem?: string | null; aprovado_por?: string | null; aprovado_em?: string | null; ajustes_em?: string | null
  disponivel?: boolean; ja_aprovado?: boolean
  // F4: a peça final que o cliente vê antes de aprovar (arte/arquivo + versão)
  peca?: { versao?: number | null; titulo?: string | null; descricao?: string | null; link_nuvem?: string | null; arquivo_nome?: string | null } | null
}

export default function AprovacaoJobPage() {
  const params = useParams()
  const token = params?.token as string
  const [j, setJ] = useState<Job | null>(null)
  const [loading, setLoading] = useState(true)
  const [nome, setNome] = useState('')
  const [consent, setConsent] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [modoAjustes, setModoAjustes] = useState(false)
  const [ajustes, setAjustes] = useState('')
  const [resultado, setResultado] = useState<'aprovado' | 'ajustes' | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : null

  const carregar = useCallback(async () => {
    if (!token) return
    setLoading(true)
    const { data, error } = await supabase.rpc('fn_pm_job_aprovacao_por_token', { p_token: token })
    const r = data as Job | null
    if (error || !r?.ok) setErro(r?.erro || 'não encontrado')
    else { setJ(r); if (r.ja_aprovado) setResultado('aprovado') }
    setLoading(false)
  }, [token])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  // Aceite formal: envia pelo SERVIDOR (route) para registrar quem/quando/IP. O navegador não
  // conhece o próprio IP; o route lê o IP real do cabeçalho e repassa para a RPC (tela 4).
  const aprovar = async () => {
    if (!consent || enviando) return
    setEnviando(true); setErro(null)
    let r: { ok?: boolean; erro?: string } | null = null
    try {
      const resp = await fetch(`/api/pm/aprovacao/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acao: 'aprovar', nome: nome || null, user_agent: ua }),
      })
      r = await resp.json().catch(() => null)
    } catch {
      r = { ok: false, erro: 'Não foi possível registrar a aprovação. Tente novamente.' }
    }
    setEnviando(false)
    if (!r?.ok) { setErro(r?.erro || 'Não foi possível registrar a aprovação. Tente novamente.'); return }
    setResultado('aprovado')
  }
  const pedirAjustes = async () => {
    if (enviando) return
    setErro(null)
    // Valida ANTES de enviar e diz o motivo (CEO 01/12): sem texto, a agência recebe um pedido
    // em branco e não sabe o que mudar. Nome do campo como o cliente o vê ("O que você gostaria de ajustar?").
    if (!ajustes.trim()) { setErro('Conte o que você gostaria de ajustar no campo "O que você gostaria de ajustar?" antes de enviar — assim a agência sabe o que revisar.'); return }
    setEnviando(true)
    let r: { ok?: boolean; erro?: string } | null = null
    try {
      const resp = await fetch(`/api/pm/aprovacao/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acao: 'ajustes', texto: ajustes.trim(), nome: nome || null, user_agent: ua }),
      })
      r = await resp.json().catch(() => null)
    } catch {
      r = { ok: false, erro: 'Não foi possível registrar o seu pedido. Tente novamente.' }
    }
    setEnviando(false)
    if (!r?.ok) { setErro(r?.erro || 'Não foi possível registrar o seu pedido. Tente novamente.'); return }
    setResultado('ajustes')
  }

  return (
    <Shell agencia={j?.agencia}>
      {loading ? (
        <p style={{ textAlign: 'center', color: C.muted, fontSize: 14 }}>Carregando o job…</p>
      ) : erro && !j ? (
        <Estado emoji="🔍" titulo="Job não encontrado" linha="Confira o link com a agência — ele pode ter sido digitado errado ou já não estar disponível." />
      ) : resultado === 'aprovado' ? (
        <Estado emoji="✅" titulo="Job aprovado!" linha={`Obrigado${nome ? `, ${nome}` : ''}! A ${j?.agencia ?? 'agência'} recebeu a sua aprovação e vai dar sequência. Pode fechar esta página.`} cor={C.green} />
      ) : resultado === 'ajustes' ? (
        <Estado emoji="✍️" titulo="Pedido de ajustes enviado" linha={`A ${j?.agencia ?? 'agência'} recebeu o seu pedido e vai revisar o job. Você receberá um novo link quando estiver pronto.`} />
      ) : !j?.disponivel ? (
        // Estado honesto (RD-98): se o cliente já pediu ajustes, diz isso em vez do genérico "não está aguardando".
        j?.ajustes_em ? (
          <Estado emoji="✍️" titulo="Você já pediu ajustes neste trabalho"
            linha={`Recebemos o seu pedido em ${new Date(j.ajustes_em).toLocaleDateString('pt-BR')}. A ${j?.agencia ?? 'agência'} está revisando e vai lhe enviar um novo link quando estiver pronto.`} />
        ) : (
          <Estado emoji="⏳" titulo="Este job não está aguardando aprovação" linha="Pode ser que ele já tenha sido aprovado ou ainda esteja em produção. Fale com a agência se tiver dúvida." />
        )
      ) : (
        <>
          <h2 style={{ fontFamily: 'Georgia, serif', fontSize: 22, color: C.esp, margin: '0 0 4px' }}>Olá{j?.cliente ? `, ${j.cliente}` : ''}!</h2>
          <p style={{ color: C.espM, fontSize: 14, margin: '0 0 18px' }}>A {j?.agencia ?? 'agência'} enviou este trabalho para a sua aprovação. Dê uma olhada e, se estiver tudo certo, é só aprovar. 👇</p>

          {(() => { const av = prazoAviso(j?.prazo); return av ? (
            <div data-testid="aprovacao-publica-prazo" style={{ background: av.fundo, color: av.cor, border: `1px solid ${C.border}`, borderRadius: 10, padding: '10px 14px', fontSize: 13, fontWeight: 600, marginBottom: 14, lineHeight: 1.45 }}>
              {av.texto}
            </div>
          ) : null })()}

          <div style={card}>
            <div style={cardTit}>Trabalho{j?.numero ? ` · nº ${j.numero}` : ''}</div>
            <div style={{ fontSize: 17, fontWeight: 700, color: C.esp, marginBottom: 6 }}>{j?.titulo}</div>
            {j?.descricao && <p style={{ fontSize: 14, color: C.espM, margin: '0 0 8px', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{j.descricao}</p>}
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13, color: C.espM }}>
              {typeof j?.valor === 'number' && j.valor > 0 && <span>Valor: <strong style={{ color: C.gold }}>{brl(j.valor)}</strong></span>}
            </div>
          </div>

          {/* F4: a peça que o cliente aprova — arte/arquivo + versão. Sem peça anexada, estado honesto (RD-98/RD-42). */}
          {j?.peca ? (
            <div style={{ ...card, background: '#fff' }} data-testid="aprovacao-publica-peca">
              <div style={cardTit}>A peça para aprovar{typeof j.peca.versao === 'number' ? ` · versão ${j.peca.versao}` : ''}</div>
              {j.peca.titulo && <div style={{ fontSize: 15, fontWeight: 700, color: C.esp, marginBottom: 4 }}>{j.peca.titulo}</div>}
              {j.peca.descricao && <p style={{ fontSize: 13.5, color: C.espM, margin: '0 0 10px', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{j.peca.descricao}</p>}
              {j.peca.link_nuvem ? (
                <a href={j.peca.link_nuvem} target="_blank" rel="noreferrer" data-testid="aprovacao-publica-peca-link"
                  style={{ display: 'inline-block', background: C.esp, color: '#fff', borderRadius: 10, padding: '11px 16px', fontSize: 14, fontWeight: 700, textDecoration: 'none' }}>
                  Ver a peça{j.peca.arquivo_nome ? ` · ${j.peca.arquivo_nome}` : ''}
                </a>
              ) : (
                <p style={{ fontSize: 13, color: C.muted, margin: 0 }}>A agência ainda não anexou o arquivo desta peça. Fale com ela antes de aprovar.</p>
              )}
            </div>
          ) : (
            <div style={{ ...card, background: '#fff' }} data-testid="aprovacao-publica-sem-peca">
              <p style={{ fontSize: 13.5, color: C.espM, margin: 0 }}>A agência ainda não anexou a peça deste trabalho. Confira com ela qual arte você está aprovando antes de confirmar.</p>
            </div>
          )}

          <label style={{ display: 'block', fontSize: 12.5, color: C.espM, marginBottom: 6 }}>Seu nome (para registrarmos quem aprovou)</label>
          <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Como você se chama?"
            style={{ width: '100%', boxSizing: 'border-box', border: `1px solid ${C.border}`, borderRadius: 10, padding: '12px 14px', fontSize: 15, color: C.esp, background: '#fff', marginBottom: 14 }} />

          {!modoAjustes ? (
            <>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: 12, background: '#fff', border: `1px solid ${C.border}`, borderRadius: 10, marginBottom: 12, cursor: 'pointer' }}>
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ marginTop: 2, width: 18, height: 18, accentColor: C.gold, flexShrink: 0 }} />
                <span style={{ fontSize: 12.5, color: C.esp, lineHeight: 1.5 }}>Confirmo que revisei este trabalho e o aprovo. Concordo com o registro desta aprovação (data, origem e identificação) para fins de comprovação — LGPD.</span>
              </label>

              {erro && <div style={{ background: C.redSoft, color: '#991B1B', padding: '10px 12px', borderRadius: 8, fontSize: 13, marginBottom: 12 }}>{erro}</div>}

              <button onClick={() => void aprovar()} disabled={!consent || enviando}
                style={{ width: '100%', minHeight: 54, borderRadius: 12, border: 'none', background: (consent && !enviando) ? C.green : C.border, color: '#fff', fontSize: 16, fontWeight: 800, cursor: (consent && !enviando) ? 'pointer' : 'not-allowed', marginBottom: 10 }}>
                {enviando ? 'Registrando…' : '✓ Aprovar trabalho'}
              </button>
              <button onClick={() => { setModoAjustes(true); setErro(null) }} disabled={enviando}
                style={{ width: '100%', minHeight: 44, borderRadius: 12, border: `1px solid ${C.border}`, background: '#fff', color: C.espM, fontSize: 13.5, fontWeight: 600, cursor: enviando ? 'not-allowed' : 'pointer' }}>
                Pedir ajustes
              </button>
            </>
          ) : (
            <>
              <label style={{ display: 'block', fontSize: 12.5, color: C.espM, marginBottom: 6 }}>O que você gostaria de ajustar?</label>
              <textarea value={ajustes} onChange={(e) => setAjustes(e.target.value)} rows={4} placeholder="Descreva o que precisa mudar…"
                style={{ width: '100%', boxSizing: 'border-box', border: `1px solid ${C.border}`, borderRadius: 10, padding: '12px 14px', fontSize: 15, color: C.esp, background: '#fff', marginBottom: 12, resize: 'vertical' }} />

              {erro && <div style={{ background: C.redSoft, color: '#991B1B', padding: '10px 12px', borderRadius: 8, fontSize: 13, marginBottom: 12 }}>{erro}</div>}

              <button onClick={() => void pedirAjustes()} disabled={enviando}
                style={{ width: '100%', minHeight: 54, borderRadius: 12, border: 'none', background: enviando ? C.border : C.esp, color: '#fff', fontSize: 16, fontWeight: 800, cursor: enviando ? 'not-allowed' : 'pointer', marginBottom: 10 }}>
                {enviando ? 'Enviando…' : 'Enviar pedido de ajustes'}
              </button>
              <button onClick={() => { setModoAjustes(false); setErro(null) }} disabled={enviando}
                style={{ width: '100%', minHeight: 44, borderRadius: 12, border: `1px solid ${C.border}`, background: '#fff', color: C.espM, fontSize: 13.5, fontWeight: 600, cursor: enviando ? 'not-allowed' : 'pointer' }}>
                Voltar
              </button>
            </>
          )}
        </>
      )}
    </Shell>
  )
}

function Shell({ children, agencia }: { children: React.ReactNode; agencia?: string }) {
  return (
    <div style={{ minHeight: '100vh', background: C.off, padding: 'clamp(12px,4vw,24px)', fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif' }}>
      <div style={{ maxWidth: 480, margin: '0 auto' }}>
        <header style={{ textAlign: 'center', marginBottom: 22, paddingTop: 10 }}>
          <div style={{ fontFamily: 'Georgia, serif', fontSize: 20, fontWeight: 700, color: C.esp }}>{agencia || 'Sua agência'}</div>
          <div style={{ fontSize: 9, color: C.muted, letterSpacing: 2, textTransform: 'uppercase', marginTop: 2 }}>Aprovação do trabalho</div>
        </header>
        {children}
        <footer style={{ marginTop: 30, paddingTop: 14, borderTop: `1px solid ${C.border}`, fontSize: 10, color: C.muted, textAlign: 'center' }}>
          Aprovação digital com registro de integridade · LGPD
        </footer>
      </div>
    </div>
  )
}

function Estado({ emoji, titulo, linha, cor }: { emoji: string; titulo: string; linha: string; cor?: string }) {
  return (
    <div style={{ textAlign: 'center', padding: 20 }}>
      <div style={{ fontSize: 56, marginBottom: 12 }}>{emoji}</div>
      <h2 style={{ fontFamily: 'Georgia, serif', fontSize: 24, color: cor || C.esp, margin: '0 0 8px' }}>{titulo}</h2>
      <p style={{ color: C.espM, fontSize: 14, margin: 0, lineHeight: 1.5 }}>{linha}</p>
    </div>
  )
}

const card: React.CSSProperties = { background: '#fff', border: `1px solid ${C.border}`, borderRadius: 12, padding: 14, marginBottom: 14 }
const cardTit: React.CSSProperties = { fontSize: 10, fontWeight: 700, color: C.gold, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 8 }
