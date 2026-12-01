'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

interface SaudeData {
  score: number
  classificacao: string
  cor_semaforo: 'verde' | 'amarelo' | 'vermelho'
  frases: string[]
  sem_plano?: boolean
}

// RD-106: cor só por token do semáforo. fg = o token; bg = tinta clara do token sobre a superfície;
// badge = o token escurecido para a estrutura (texto legível sobre a tinta) — mesma convenção já mergeada na P&M.
const COR = {
  verde: {
    fg: 'var(--ps-verde, #3B6D11)',
    bg: 'color-mix(in srgb, var(--ps-verde, #3B6D11) 14%, var(--ps-superficie, #FFFFFF))',
    badge: 'color-mix(in srgb, var(--ps-verde, #3B6D11) 55%, var(--ps-estrutura, #3D2314))',
  },
  amarelo: {
    fg: 'var(--ps-amarelo, #BA7517)',
    bg: 'color-mix(in srgb, var(--ps-amarelo, #BA7517) 16%, var(--ps-superficie, #FFFFFF))',
    badge: 'color-mix(in srgb, var(--ps-amarelo, #BA7517) 55%, var(--ps-estrutura, #3D2314))',
  },
  vermelho: {
    fg: 'var(--ps-vermelho, #A32D2D)',
    bg: 'color-mix(in srgb, var(--ps-vermelho, #A32D2D) 14%, var(--ps-superficie, #FFFFFF))',
    badge: 'color-mix(in srgb, var(--ps-vermelho, #A32D2D) 55%, var(--ps-estrutura, #3D2314))',
  },
}

const estruturaAlfa = (pct: number) => `color-mix(in srgb, var(--ps-estrutura, #3D2314) ${pct}%, transparent)`

export default function SemaforoSaude({ companyId }: { companyId: string }) {
  const router = useRouter()
  const [data, setData] = useState<SaudeData | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let ignore = false
    ;(async () => {
      setLoading(true)
      const { data: result } = await supabase.rpc('fn_ge_saude_financeira', { p_company_id: companyId })
      if (!ignore) {
        setData(result as SaudeData)
        setLoading(false)
      }
    })()
    return () => { ignore = true }
  }, [companyId])

  if (loading) {
    return <div style={{ background: 'var(--ps-superficie, #FFFFFF)', border: `0.5px solid ${estruturaAlfa(12)}`, borderRadius: 12, height: 128, marginBottom: 32 }} />
  }
  if (!data || data.sem_plano) return null

  const tone = COR[data.cor_semaforo] ?? COR.amarelo
  const arc = Math.round((Math.min(100, Math.max(0, data.score)) / 100) * 239)

  return (
    <div style={{ background: 'var(--ps-superficie, #FFFFFF)', border: `0.5px solid ${estruturaAlfa(12)}`, borderRadius: 12, padding: '20px 24px', display: 'flex', alignItems: 'center', gap: 24, marginBottom: 32, flexWrap: 'wrap' }}>
      <div style={{ position: 'relative', width: 88, height: 88, flexShrink: 0 }}>
        {/* var() resolve só em propriedade CSS (style), não em atributo de apresentação do SVG (stroke="…"). */}
        <svg viewBox="0 0 88 88" width="88" height="88" aria-hidden>
          <circle cx="44" cy="44" r="38" fill="none" strokeWidth="8" style={{ stroke: estruturaAlfa(8) }} />
          <circle cx="44" cy="44" r="38" fill="none" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${arc} 239`} transform="rotate(-90 44 44)" style={{ stroke: tone.fg }} />
        </svg>
        <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ fontSize: 22, fontWeight: 600, color: 'var(--ps-estrutura, #3D2314)', fontVariantNumeric: 'tabular-nums' }}>{data.score}</div>
          <div style={{ fontSize: 10, color: estruturaAlfa(55), marginTop: -2 }}>/100</div>
        </div>
      </div>

      <div style={{ flex: 1, minWidth: 240 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6, flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11, color: estruturaAlfa(55), textTransform: 'uppercase', letterSpacing: 1, fontWeight: 600 }}>
            Saúde Financeira<AjudaCampo chave="ge.hub.semaforo_saude" rota="/dashboard/gestao-empresarial" />
          </span>
          <span style={{ background: tone.bg, color: tone.badge, fontSize: 10, fontWeight: 600, padding: '2px 8px', borderRadius: 4, letterSpacing: 0.3 }}>
            {data.classificacao}
          </span>
        </div>
        <div style={{ fontSize: 14, color: estruturaAlfa(85), lineHeight: 1.55 }}>
          {(data.frases ?? []).filter(Boolean).join(' · ')}
        </div>
      </div>

      <button
        type="button"
        onClick={() => router.push('/dashboard/consultor-ia?contexto=saude')}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'transparent', color: 'var(--ps-destaque, #C8941A)', border: '0.5px solid var(--ps-destaque, #C8941A)', padding: '8px 16px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}
      >
        Ver detalhes<ArrowRight size={14} strokeWidth={1.75} aria-hidden />
      </button>
    </div>
  )
}
