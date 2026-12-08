'use client'
// Página PÚBLICA do formulário de lead (sem login). P&M · tela 126 · req e4923987 · fatia 3.
// Quem abre o link com o token ATIVO de uma empresa preenche o contato e vira 1 lead no funil daquela empresa.
// Fora do /dashboard (o middleware só protege /api/dev/*). Só o token dá acesso; a RPC SECURITY DEFINER
// (fn_pm_lead_form_submeter) deriva o company_id SEMPRE do token, trava origem='formulario' e limita por hora.
// Nada é devolvido ao anônimo além de ok/erro. LGPD: o dado é do PRÓPRIO titular (ele se cadastra) — consentimento é dele.
import { useCallback, useState } from 'react'
import { useParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'

const C = {
  esp: '#3D2314', espM: '#6B5D4F', off: '#FAF7F2', cream: '#F0ECE3', gold: '#C8941A',
  border: '#E0D8CC', green: '#1F7A3D', greenSoft: '#DCFCE7', red: '#B91C1C', redSoft: '#FEE2E2',
  muted: 'rgba(61,35,20,0.55)', white: '#FFFFFF',
}

type Resp = { ok?: boolean; erro?: string; mensagem?: string }

export default function FormularioPublicoLeadPage() {
  const params = useParams()
  const token = (params?.token as string) || ''
  const [nome, setNome] = useState('')
  const [email, setEmail] = useState('')
  const [telefone, setTelefone] = useState('')
  const [empresa, setEmpresa] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [consent, setConsent] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [sucesso, setSucesso] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  const enviar = useCallback(async () => {
    setErro(null)
    if (!nome.trim()) { setErro('Informe seu nome para enviarmos seu contato.'); return }
    if (!consent) { setErro('Marque o aceite para enviarmos seu contato.'); return }
    setEnviando(true)
    try {
      const { data, error } = await supabase.rpc('fn_pm_lead_form_submeter', {
        p_token: token,
        p_nome: nome.trim(),
        p_email: email.trim() || null,
        p_telefone: telefone.trim() || null,
        p_empresa: empresa.trim() || null,
        p_mensagem: mensagem.trim() || null,
      })
      if (error) throw error
      const r = data as Resp | null
      if (!r?.ok) {
        setErro(r?.mensagem || 'Não foi possível enviar seu contato. Tente de novo em instantes.')
        return
      }
      setSucesso(r.mensagem || 'Recebemos seu contato. Em breve falaremos com você.')
    } catch {
      setErro('Não foi possível enviar seu contato agora. Tente de novo em instantes.')
    } finally {
      setEnviando(false)
    }
  }, [token, nome, email, telefone, empresa, mensagem, consent])

  const campo: React.CSSProperties = {
    width: '100%', border: `1px solid ${C.border}`, borderRadius: 10, padding: '12px 14px',
    fontSize: 16, background: C.white, color: C.esp, boxSizing: 'border-box',
  }
  const lab: React.CSSProperties = { display: 'block', fontSize: 13, fontWeight: 600, color: C.espM, marginBottom: 6 }

  return (
    <div style={{ minHeight: '100vh', background: C.off, color: C.esp, padding: '32px 18px',
      fontFamily: 'ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif', display: 'flex', justifyContent: 'center' }}>
      <div style={{ width: '100%', maxWidth: 480 }}>
        <div style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: 1, color: C.gold, fontWeight: 700 }}>Fale com a gente</div>
        <h1 style={{ fontSize: 26, fontWeight: 700, margin: '4px 0 6px' }}>Deixe seu contato</h1>
        <p style={{ fontSize: 15, color: C.espM, margin: '0 0 20px' }}>Preencha seus dados e retornamos para você. É rápido.</p>

        {sucesso ? (
          <div data-testid="lead-form-sucesso" style={{ border: `1px solid ${C.green}`, background: C.greenSoft, color: '#145C2C', borderRadius: 12, padding: '20px 18px' }}>
            <div style={{ fontWeight: 700, fontSize: 18, marginBottom: 4 }}>Enviado!</div>
            <div style={{ fontSize: 15 }}>{sucesso}</div>
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void enviar() }} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {erro && (
              <div role="alert" data-testid="lead-form-erro" style={{ border: `1px solid ${C.red}`, background: C.redSoft, color: '#991B1B', borderRadius: 10, padding: '10px 12px', fontSize: 14 }}>
                {erro}
              </div>
            )}
            <div>
              <label style={lab} htmlFor="lf-nome">Nome *</label>
              <input id="lf-nome" value={nome} onChange={(e) => setNome(e.target.value)} style={campo} maxLength={120} autoFocus data-testid="lead-form-nome" />
            </div>
            <div>
              <label style={lab} htmlFor="lf-email">E-mail</label>
              <input id="lf-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} style={campo} maxLength={160} data-testid="lead-form-email" />
            </div>
            <div>
              <label style={lab} htmlFor="lf-tel">Telefone / WhatsApp</label>
              <input id="lf-tel" type="tel" value={telefone} onChange={(e) => setTelefone(e.target.value)} style={campo} maxLength={40} data-testid="lead-form-telefone" />
            </div>
            <div>
              <label style={lab} htmlFor="lf-empresa">Empresa</label>
              <input id="lf-empresa" value={empresa} onChange={(e) => setEmpresa(e.target.value)} style={campo} maxLength={120} data-testid="lead-form-empresa" />
            </div>
            <div>
              <label style={lab} htmlFor="lf-msg">Como podemos ajudar?</label>
              <textarea id="lf-msg" value={mensagem} onChange={(e) => setMensagem(e.target.value)} rows={4} style={{ ...campo, resize: 'vertical', minHeight: 96 }} maxLength={1000} data-testid="lead-form-mensagem" />
            </div>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13, color: C.espM, cursor: 'pointer' }}>
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} style={{ marginTop: 3, width: 18, height: 18 }} data-testid="lead-form-consent" />
              <span>Autorizo o contato por e-mail, telefone ou WhatsApp sobre meu interesse, conforme a LGPD.</span>
            </label>
            <button type="submit" disabled={enviando} data-testid="lead-form-enviar" style={{
              border: 'none', background: C.gold, color: C.white, borderRadius: 12, padding: '14px 18px',
              fontSize: 16, fontWeight: 700, cursor: enviando ? 'default' : 'pointer', opacity: enviando ? 0.6 : 1, minHeight: 50,
            }}>
              {enviando ? 'Enviando…' : 'Enviar meu contato'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
