'use client'
// Página PÚBLICA do PAINEL do cliente (white-label) — req 10bb6cf1 fatia 3 (3c).
// O cliente abre pelo LINK que a agência envia (sem login) e vê o próprio painel: a marca dele no cabeçalho
// e os números que a agência já registrou no período (trabalhos e peças entregues). Fora do /dashboard.
// Só o TOKEN dá acesso; a RPC SECURITY DEFINER (fn_pm_painel_por_token, na lista anon aprovada) devolve APENAS o
// painel do token — nunca outro cliente/empresa. Link revogado ou vencido não abre (mensagem honesta).
// Os canais de marketing pagos (site, redes, anúncios, busca) seguem "conecte sua conta" (RD-42/RD-38: sem número
// inventado). RD-100: nenhum nome de sistema de terceiro. Code: desenvolvedor_5_g
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { useParams } from 'next/navigation'
import { FileQuestion, CalendarX2, Ban, Briefcase, CalendarCheck, type LucideIcon } from 'lucide-react'
import { supabase } from '@/lib/supabase'

const C = {
  esp: '#3D2314', espM: '#6B5D4F', off: '#FAF7F2', cream: '#F0ECE3', gold: '#C8941A',
  border: '#E0D8CC', muted: 'rgba(61,35,20,0.55)', branco: '#FFFFFF',
}

type Marca = { cor?: string | null; logo?: string | null }
type Painel = {
  ok: boolean; motivo?: string
  cliente?: string; agencia?: string | null; dias?: number
  jobs?: number; pecas?: number; ultima_entrega?: string | null
  expira_em?: string | null; marca?: Marca
}

function hexValido(h?: string | null): string | null {
  return h && /^#[0-9a-fA-F]{6}$/.test(h) ? h : null
}
function monograma(nome?: string): string {
  const partes = (nome || '').trim().split(/\s+/).filter(Boolean)
  if (partes.length === 0) return '?'
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase()
  return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase()
}
function dataBr(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

export default function PainelPublicoPage() {
  const params = useParams()
  const token = params?.token as string
  const [p, setP] = useState<Painel | null>(null)
  const [loading, setLoading] = useState(true)

  const carregar = useCallback(async () => {
    if (!token) return
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('fn_pm_painel_por_token', { p_token: token, p_dias: 90 })
      if (error || !data) setP({ ok: false, motivo: 'erro' })
      else setP(data as Painel)
    } catch {
      setP({ ok: false, motivo: 'erro' })
    }
    setLoading(false)
  }, [token])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  const acento = hexValido(p?.marca?.cor) ?? C.gold
  const logo = p?.marca?.logo && /^https?:\/\//.test(p.marca.logo) ? p.marca.logo : null

  return (
    <Shell acento={acento}>
      {loading ? (
        <p style={{ textAlign: 'center', color: C.muted, fontSize: 14 }}>Carregando o painel…</p>
      ) : !p?.ok ? (
        <Estado
          Icon={p?.motivo === 'vencido' ? CalendarX2 : p?.motivo === 'revogado' ? Ban : FileQuestion}
          titulo={
            p?.motivo === 'vencido' ? 'Este link venceu'
              : p?.motivo === 'revogado' ? 'Este link foi revogado'
                : 'Painel não encontrado'
          }
          linha={
            p?.motivo === 'vencido' ? 'O prazo deste link passou. Peça um link novo à agência para continuar acompanhando.'
              : p?.motivo === 'revogado' ? 'Este link não está mais ativo. Fale com a agência para receber um novo.'
                : 'Confira o link com a agência — ele pode ter sido digitado errado ou já não estar disponível.'
          }
        />
      ) : (
        <>
          {/* Cabeçalho white-label: logo ou monograma na cor da marca do cliente */}
          <section style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 18 }}>
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logo} alt={`Logo de ${p.cliente ?? 'cliente'}`} style={{ width: 64, height: 64, objectFit: 'contain', borderRadius: 10 }} />
            ) : (
              <div aria-hidden style={{ width: 64, height: 64, borderRadius: 10, display: 'grid', placeItems: 'center', background: C.cream, color: acento, border: `2px solid ${acento}`, fontSize: 24, fontWeight: 700 }}>
                {monograma(p.cliente)}
              </div>
            )}
            <div style={{ minWidth: 0 }}>
              <h1 style={{ fontFamily: 'Georgia, serif', fontSize: 24, color: C.esp, margin: '0 0 2px' }}>{p.cliente}</h1>
              <p style={{ color: C.espM, fontSize: 14, margin: 0 }}>Seu painel dos últimos {p.dias ?? 90} dias</p>
            </div>
          </section>

          {/* Números do período — só o que a agência registrou (RD-38) */}
          <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 18 }}>
            <Kpi acento={acento} rotulo="Trabalhos no período" valor={(p.jobs ?? 0).toLocaleString('pt-BR')} />
            <Kpi acento={acento} rotulo="Peças entregues" valor={(p.pecas ?? 0).toLocaleString('pt-BR')} />
            <Kpi acento={acento} rotulo="Última entrega" valor={dataBr(p.ultima_entrega)} />
          </section>

          {/* Canais de marketing — estado honesto "conecte sua conta" (RD-42/RD-38) */}
          <section style={card}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: C.esp, marginBottom: 6 }}>
              <Briefcase size={18} strokeWidth={1.75} aria-hidden style={{ color: acento }} />
              <span style={{ fontSize: 15, fontWeight: 700 }}>Canais de marketing</span>
            </div>
            <p style={{ margin: 0, fontSize: 14, color: C.espM, display: 'inline-flex', gap: 6 }}>
              <CalendarCheck size={16} strokeWidth={1.75} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} />
              Os dados de site, redes, anúncios e busca aparecem aqui quando a agência conecta as contas. Até lá, o painel mostra só os trabalhos e as peças já entregues — sem números inventados.
            </p>
          </section>

          {p.expira_em && (
            <p style={{ textAlign: 'center', color: C.muted, fontSize: 13, marginTop: 16 }}>
              Este link fica disponível até {dataBr(p.expira_em)}.
            </p>
          )}
          {p.agencia && (
            <p style={{ textAlign: 'center', color: C.muted, fontSize: 13, marginTop: 4 }}>
              Painel mantido por {p.agencia}.
            </p>
          )}
        </>
      )}
    </Shell>
  )
}

const card: CSSProperties = {
  background: C.branco, border: `1px solid ${C.border}`, borderRadius: 14, padding: 16,
}

function Kpi({ rotulo, valor, acento }: { rotulo: string; valor: string; acento: string }) {
  return (
    <div style={{ ...card, borderTop: `3px solid ${acento}` }}>
      <div style={{ fontSize: 13, color: C.espM, marginBottom: 4 }}>{rotulo}</div>
      <div style={{ fontSize: 22, fontWeight: 700, color: C.esp }}>{valor}</div>
    </div>
  )
}

function Estado({ Icon, titulo, linha }: { Icon: LucideIcon; titulo: string; linha: string }) {
  return (
    <div style={{ textAlign: 'center', padding: '28px 8px' }}>
      <Icon size={40} strokeWidth={1.5} aria-hidden style={{ color: C.gold, marginBottom: 10 }} />
      <h2 style={{ fontFamily: 'Georgia, serif', fontSize: 20, color: C.esp, margin: '0 0 6px' }}>{titulo}</h2>
      <p style={{ color: C.espM, fontSize: 14, margin: '0 auto', maxWidth: 420, lineHeight: 1.5 }}>{linha}</p>
    </div>
  )
}

function Shell({ acento, children }: { acento: string; children: ReactNode }) {
  return (
    <div style={{ minHeight: '100vh', background: C.off, padding: '24px 16px' }}>
      <div style={{ maxWidth: 640, margin: '0 auto' }}>
        <div aria-hidden style={{ height: 4, borderRadius: 999, background: acento, marginBottom: 20 }} />
        <main style={{ background: C.branco, border: `1px solid ${C.border}`, borderRadius: 16, padding: 'clamp(18px, 4vw, 28px)' }}>
          {children}
        </main>
      </div>
    </div>
  )
}
