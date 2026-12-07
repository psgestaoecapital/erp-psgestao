'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { Check } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

interface Inad {
  cliente_id: string | null
  nome: string
  iniciais: string
  dias_atraso: number
  valor_total: number
  qtd_lancamentos: number
}
interface Data {
  sem_plano?: boolean
  top?: Inad[]
  qtd_total_clientes_atrasados?: number
}

function fmt(n: number | null | undefined): string {
  return Number(n ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export default function ColunaInadimplentes({ companyId }: { companyId: string }) {
  const router = useRouter()
  const [data, setData] = useState<Data | null>(null)

  useEffect(() => {
    let ignore = false
    ;(async () => {
      const { data: result } = await supabase.rpc('fn_ge_top_inadimplentes', { p_company_id: companyId, p_limit: 3 })
      if (!ignore) setData(result as Data)
    })()
    return () => { ignore = true }
  }, [companyId])

  if (!data || data.sem_plano) return null
  const top = data.top ?? []

  return (
    <div style={{ background: 'var(--ps-superficie, #FFFFFF)', border: '0.5px solid color-mix(in srgb, var(--ps-estrutura, #3D2314) 12%, transparent)', borderRadius: 12, padding: '18px 20px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11, color: 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 55%, transparent)', textTransform: 'uppercase', letterSpacing: 1, fontWeight: 600 }}>
          Maiores inadimplentes<AjudaCampo chave="ge.hub.inadimplentes" rota="/dashboard/gestao-empresarial" />
        </span>
        {(data.qtd_total_clientes_atrasados ?? 0) > 0 && (
          <button
            type="button"
            onClick={() => router.push('/dashboard/financeiro/inadimplentes')}
            style={{ background: 'transparent', border: 'none', color: 'var(--ps-destaque, #C8941A)', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
          >
            Ver todos ({data.qtd_total_clientes_atrasados})
          </button>
        )}
      </div>

      {top.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '20px 0', color: 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 50%, transparent)' }}>
          <div style={{ marginBottom: 8, display: 'flex', justifyContent: 'center' }}><Check size={24} strokeWidth={1.75} aria-hidden /></div>
          <div style={{ fontSize: 13 }}>Sem clientes em atraso</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {top.map((c, i) => (
            <button
              key={`${c.cliente_id ?? 'sem-id'}-${i}`}
              type="button"
              onClick={() => router.push('/dashboard/financeiro/inadimplentes')}
              style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 6px', background: 'transparent', border: 'none', cursor: 'pointer', textAlign: 'left', font: 'inherit', borderRadius: 6 }}
            >
              <div style={{ width: 32, height: 32, borderRadius: '50%', background: 'color-mix(in srgb, var(--ps-destaque, #C8941A) 16%, var(--ps-superficie, #FFFFFF))', color: 'var(--ps-estrutura, #3D2314)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, flexShrink: 0 }}>
                {c.iniciais || '?'}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ps-estrutura, #3D2314)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.nome || 'Cliente sem cadastro'}</div>
                <div style={{ fontSize: 11, color: 'var(--ps-vermelho, #A32D2D)' }}>Atrasado {c.dias_atraso} dias · {c.qtd_lancamentos} lanç.</div>
              </div>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ps-vermelho, #A32D2D)', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>R$ {fmt(c.valor_total)}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
