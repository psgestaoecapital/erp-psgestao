'use client'
// Página PÚBLICA do ACEITE FORMAL da proposta (tela 4). O cliente abre pelo link que a agência envia,
// vê a proposta e confirma o aceite pelo celular, sem login. Fica registrado QUEM aceitou, QUANDO e de
// qual IP (lido no servidor), com consentimento LGPD e um hash de integridade — valor legal do "de acordo".
// O aceite NÃO gera contrato nem cobrança: isso continua no fluxo interno da agência (por evento, na GE).
// Toda a conversa com o banco passa pela rota de servidor /api/proposta-aceite/[token] (IP real).
import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { FileQuestion, CheckCircle2, CalendarX2, Clock, Check, type LucideIcon } from 'lucide-react'

const C = { esp: '#3D2314', espM: '#6B5D4F', off: '#FAF7F2', gold: '#C8941A',
  border: '#E0D8CC', green: '#1F7A3D', redSoft: '#FEE2E2', muted: 'rgba(61,35,20,0.55)' }
const brl = (n: number | null | undefined) => (n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

type Proposta = {
  ok: boolean; erro?: string
  agencia?: string; cliente?: string; titulo?: string; numero?: string | null; descricao?: string | null
  valor?: number | null; validade?: string | null; status?: string
  aceite_por?: string | null; aceite_em?: string | null
  disponivel?: boolean; vencida?: boolean; ja_aceito?: boolean
}

export default function AceitePropostaPage() {
  const params = useParams()
  const token = params?.token as string
  const [p, setP] = useState<Proposta | null>(null)
  const [loading, setLoading] = useState(true)
  const [nome, setNome] = useState('')
  const [consent, setConsent] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [aceito, setAceito] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!token) return
    setLoading(true)
    try {
      const res = await fetch(`/api/proposta-aceite/${token}`, { cache: 'no-store' })
      const r = (await res.json()) as Proposta
      if (!r?.ok) setErro(r?.erro || 'não encontrado')
      else { setP(r); if (r.ja_aceito) setAceito(true) }
    } catch {
      setErro('Não foi possível abrir a proposta. Verifique sua conexão e tente de novo.')
    }
    setLoading(false)
  }, [token])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  const aceitar = async () => {
    if (!consent || enviando) return
    setEnviando(true); setErro(null)
    try {
      const res = await fetch(`/api/proposta-aceite/${token}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ nome: nome || null, consent: true }),
      })
      const r = (await res.json()) as { ok?: boolean; erro?: string; aceite_em?: string }
      setEnviando(false)
      if (!r?.ok) { setErro(r?.erro || 'Não foi possível registrar o aceite. Tente novamente.'); return }
      setP((prev) => prev ? { ...prev, aceite_por: nome || 'Cliente (link)', aceite_em: r.aceite_em || new Date().toISOString() } : prev)
      setAceito(true)
    } catch {
      setEnviando(false)
      setErro('Não foi possível registrar o aceite. Verifique sua conexão e tente de novo.')
    }
  }

  return (
    <Shell agencia={p?.agencia}>
      {loading ? (
        <p style={{ textAlign: 'center', color: C.muted, fontSize: 14 }}>Carregando a proposta…</p>
      ) : erro && !p ? (
        <Estado Icon={FileQuestion} titulo="Proposta não encontrada" linha="Confira o link com a agência — ele pode ter sido digitado errado ou já não estar disponível." />
      ) : aceito ? (
        <Estado Icon={CheckCircle2} titulo="Proposta aceita!" cor={C.green}
          linha={`Obrigado${p?.aceite_por ? `, ${p.aceite_por}` : ''}! A ${p?.agencia ?? 'agência'} recebeu o seu aceite${p?.aceite_em ? ` em ${new Date(p.aceite_em).toLocaleString('pt-BR')}` : ''} e vai dar sequência. Pode fechar esta página.`} />
      ) : p?.vencida ? (
        <Estado Icon={CalendarX2} titulo="Esta proposta está vencida" linha="A validade da proposta passou. Fale com a agência para receber uma versão atualizada." />
      ) : !p?.disponivel ? (
        <Estado Icon={Clock} titulo="Esta proposta não está disponível para aceite" linha="Pode ser que ela ainda não tenha sido enviada ou já tenha sido tratada. Fale com a agência se tiver dúvida." />
      ) : (
        <>
          <h2 style={{ fontFamily: 'Georgia, serif', fontSize: 22, color: C.esp, margin: '0 0 4px' }}>Olá{p?.cliente ? `, ${p.cliente}` : ''}!</h2>
          <p style={{ color: C.espM, fontSize: 14, margin: '0 0 18px' }}>A {p?.agencia ?? 'agência'} enviou esta proposta para o seu aceite. Dê uma olhada e, se estiver tudo certo, é só confirmar.</p>

          <div style={card}>
            <div style={cardTit}>Proposta{p?.numero ? ` · nº ${p.numero}` : ''}</div>
            <div style={{ fontSize: 17, fontWeight: 700, color: C.esp, marginBottom: 6 }}>{p?.titulo}</div>
            {p?.descricao && <p style={{ fontSize: 14, color: C.espM, margin: '0 0 8px', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{p.descricao}</p>}
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13, color: C.espM }}>
              {typeof p?.valor === 'number' && p.valor > 0 && <span>Valor: <strong style={{ color: C.gold }}>{brl(p.valor)}</strong></span>}
              {p?.validade && <span>Válida até: {new Date(p.validade + 'T00:00:00').toLocaleDateString('pt-BR')}</span>}
            </div>
          </div>

          <label style={{ display: 'block', fontSize: 12.5, color: C.espM, marginBottom: 6 }}>Seu nome (para registrarmos quem aceitou)</label>
          <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Como você se chama?"
            style={{ width: '100%', boxSizing: 'border-box', border: `1px solid ${C.border}`, borderRadius: 10, padding: '12px 14px', fontSize: 15, color: C.esp, background: '#fff', marginBottom: 14 }} />

          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: 12, background: '#fff', border: `1px solid ${C.border}`, borderRadius: 10, marginBottom: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ marginTop: 2, width: 18, height: 18, accentColor: C.gold, flexShrink: 0 }} />
            <span style={{ fontSize: 12.5, color: C.esp, lineHeight: 1.5 }}>Confirmo que revisei esta proposta e a aceito. Concordo com o registro deste aceite (data, origem, identificação e IP) para fins de comprovação — LGPD.</span>
          </label>

          {erro && <div style={{ background: C.redSoft, color: '#991B1B', padding: '10px 12px', borderRadius: 8, fontSize: 13, marginBottom: 12 }}>{erro}</div>}

          <button onClick={() => void aceitar()} disabled={!consent || enviando}
            style={{ width: '100%', minHeight: 54, borderRadius: 12, border: 'none', background: (consent && !enviando) ? C.green : C.border, color: '#fff', fontSize: 16, fontWeight: 800, cursor: (consent && !enviando) ? 'pointer' : 'not-allowed', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            {enviando ? 'Registrando…' : (<><Check size={18} aria-hidden /> Aceitar proposta</>)}
          </button>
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
          <div style={{ fontSize: 9, color: C.muted, letterSpacing: 2, textTransform: 'uppercase', marginTop: 2 }}>Aceite da proposta</div>
        </header>
        {children}
        <footer style={{ marginTop: 30, paddingTop: 14, borderTop: `1px solid ${C.border}`, fontSize: 10, color: C.muted, textAlign: 'center' }}>
          Aceite digital com registro de integridade · LGPD
        </footer>
      </div>
    </div>
  )
}

function Estado({ Icon, titulo, linha, cor }: { Icon: LucideIcon; titulo: string; linha: string; cor?: string }) {
  return (
    <div style={{ textAlign: 'center', padding: 20 }}>
      <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'center' }}><Icon size={52} strokeWidth={1.5} color={cor || C.gold} aria-hidden /></div>
      <h2 style={{ fontFamily: 'Georgia, serif', fontSize: 24, color: cor || C.esp, margin: '0 0 8px' }}>{titulo}</h2>
      <p style={{ color: C.espM, fontSize: 14, margin: 0, lineHeight: 1.5 }}>{linha}</p>
    </div>
  )
}

const card: React.CSSProperties = { background: '#fff', border: `1px solid ${C.border}`, borderRadius: 12, padding: 14, marginBottom: 14 }
const cardTit: React.CSSProperties = { fontSize: 10, fontWeight: 700, color: C.gold, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 8 }
