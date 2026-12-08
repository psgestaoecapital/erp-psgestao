'use client'

import { useEffect, useState } from 'react'
import { AlertCircle, AlertTriangle, Info, Minus, CheckCircle2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { supabase } from '@/lib/supabase'

interface Alerta {
  id: string
  tipo: string | null
  severidade: 'critica' | 'alta' | 'media' | 'baixa' | string | null
  titulo: string
  mensagem: string | null
  link_acao: string | null
  criado_em?: string | null
}

interface Props {
  companyId: string
}

// RD-106: cores só por token (semáforo fixo / estrutura); ícone lucide, nunca emoji.
const ESTILOS_SEVERIDADE: Record<string, { token: string; neutra: boolean; Icone: LucideIcon }> = {
  critica: { token: 'var(--ps-vermelho, #F87171)', neutra: false, Icone: AlertCircle },
  alta: { token: 'var(--ps-amarelo, #FBBF24)', neutra: false, Icone: AlertTriangle },
  media: { token: 'var(--ps-estrutura, #3D2314)', neutra: true, Icone: Info },
  baixa: { token: 'var(--ps-texto-suave, #6B5D50)', neutra: true, Icone: Minus },
}

export default function FaixaAlertas({ companyId }: Props) {
  const [alertas, setAlertas] = useState<Alerta[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!companyId) return
    let ignore = false
    setLoading(true)
    ;(async () => {
      await supabase.rpc('fn_alertas_gerar_automaticos', { p_company_id: companyId })
      const { data } = await supabase
        .from('v_alertas_ativos')
        .select('id, tipo, severidade, titulo, mensagem, link_acao, criado_em')
        .eq('company_id', companyId)
      if (!ignore) {
        setAlertas((data ?? []) as Alerta[])
        setLoading(false)
      }
    })()
    return () => { ignore = true }
  }, [companyId])

  if (loading) return null

  if (alertas.length === 0) {
    return (
      <div style={{
        background: 'color-mix(in srgb, var(--ps-verde, #34D399) 16%, var(--ps-superficie, #FFFFFF))',
        color: 'var(--ps-texto, #2A1E16)',
        padding: 'var(--ps-space-3, 12px) var(--ps-space-5, 24px)',
        fontSize: 'var(--ps-fs-sm, 14px)',
        fontWeight: 600,
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--ps-space-2, 8px)',
      }}>
        <CheckCircle2 size={18} strokeWidth={1.75} color="var(--ps-verde, #34D399)" aria-hidden />
        <span>Tudo em dia · sem ações urgentes detectadas</span>
      </div>
    )
  }

  return (
    <div style={{
      background: 'var(--ps-superficie, #FFFFFF)',
      borderBottom: '0.5px solid color-mix(in srgb, var(--ps-estrutura, #3D2314) 10%, transparent)',
      padding: 'var(--ps-space-3, 12px) var(--ps-space-4, 16px)',
    }}>
      <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', overflowX: 'auto', paddingBottom: 'var(--ps-space-1, 4px)' }}>
        {alertas.map((a) => {
          const estilo = ESTILOS_SEVERIDADE[a.severidade ?? 'media'] ?? ESTILOS_SEVERIDADE.media
          const { Icone } = estilo
          const borda = estilo.neutra ? 'var(--ps-borda, #ECE7E1)' : estilo.token
          const fundo = estilo.neutra
            ? 'var(--ps-superficie, #FFFFFF)'
            : `color-mix(in srgb, ${estilo.token} 14%, var(--ps-superficie, #FFFFFF))`
          const conteudo = (
            <div style={{
              background: fundo,
              border: `1px solid ${borda}`,
              borderRadius: 'var(--ps-raio-campo, 8px)',
              padding: 'var(--ps-space-3, 12px) var(--ps-space-4, 16px)',
              minWidth: 280,
              maxWidth: 360,
              flexShrink: 0,
              color: 'var(--ps-texto, #2A1E16)',
            }}>
              <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, marginBottom: 'var(--ps-space-1, 4px)', display: 'flex', alignItems: 'center', gap: 'var(--ps-space-1, 4px)' }}>
                <Icone size={18} strokeWidth={1.75} color={estilo.token} aria-hidden />
                <span>{a.titulo}</span>
              </div>
              {a.mensagem && (
                <small style={{ display: 'block', fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)', lineHeight: 1.4 }}>{a.mensagem}</small>
              )}
            </div>
          )
          if (a.link_acao) {
            return (
              <a key={a.id} href={a.link_acao} style={{ textDecoration: 'none', display: 'block' }}>
                {conteudo}
              </a>
            )
          }
          return <div key={a.id}>{conteudo}</div>
        })}
      </div>
    </div>
  )
}
