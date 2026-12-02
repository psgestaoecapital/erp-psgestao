'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

interface Props {
  companyId: string
  companyName: string
  userName: string
}

// RD-106: cores só por token --ps-*. Fundo escuro = --ps-estrutura; tinta clara sobre ele = --ps-superficie;
// acento = --ps-destaque. Mantém a mesma paleta (espresso #3D2314 / dourado #C8941A) via fallback do token.
const COR_ESTRUTURA = 'var(--ps-estrutura, #3D2314)'
const COR_SUPERFICIE = 'var(--ps-superficie, #FFFFFF)'
const COR_DESTAQUE = 'var(--ps-destaque, #C8941A)'
const COR_TEXTO = 'var(--ps-texto, #2A1E16)'

export default function HeaderGE({ companyId, companyName: _companyName, userName }: Props) {
  const router = useRouter()
  const [nba, setNba] = useState<{ titulo?: string; texto?: string; sem_plano?: boolean } | null>(null)

  useEffect(() => {
    let ignore = false
    ;(async () => {
      const { data } = await supabase.rpc('fn_ge_next_best_action', { p_company_id: companyId })
      if (!ignore) setNba(data as typeof nba)
    })()
    return () => { ignore = true }
  }, [companyId])

  const hoje = new Date()
  const diaSemana = hoje.toLocaleDateString('pt-BR', { weekday: 'long' })
  const dataExt = hoje.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' })
  const hora = hoje.getHours()
  const saudacao = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite'

  const semPlano = nba?.sem_plano === true

  return (
    <>
      <div style={{ background: COR_ESTRUTURA, padding: '14px 28px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
          <div style={{ color: COR_DESTAQUE, fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 500, fontFamily: 'Fraunces, Georgia, serif' }}>
            PS Gestão
          </div>
          <div style={{ width: 1, height: 28, background: 'color-mix(in srgb, var(--ps-superficie, #FFFFFF) 20%, transparent)' }} />
          <div>
            <div style={{ color: COR_SUPERFICIE, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 500 }}>
              Gestão Empresarial
            </div>
            <div style={{ color: 'color-mix(in srgb, var(--ps-superficie, #FFFFFF) 65%, transparent)', fontSize: 'var(--ps-fs-xs, 12px)', marginTop: 2 }}>
              {saudacao}, {userName} · {diaSemana}, {dataExt}
            </div>
          </div>
        </div>
      </div>

      {!semPlano && (
        <div style={{ background: COR_SUPERFICIE, borderBottom: '0.5px solid color-mix(in srgb, var(--ps-estrutura, #3D2314) 10%, transparent)', padding: '12px 28px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 240 }}>
            <div style={{ width: 6, height: 6, borderRadius: '50%', background: COR_DESTAQUE, flexShrink: 0 }} />
            <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: COR_TEXTO, fontWeight: 500 }}>
              {nba?.titulo ?? 'Tudo em dia'}
            </span>
            <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)' }}>·</span>
            <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
              {nba?.texto ?? 'Carregando…'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <BotaoAcao label="Despesa" onClick={() => router.push('/dashboard/financeiro/nova-despesa')} />
            <BotaoAcao label="Receita" onClick={() => router.push('/dashboard/financeiro/nova-receita')} />
            <BotaoAcao label="NFSe" onClick={() => router.push('/dashboard/fiscal/nfse')} destaque />
          </div>
        </div>
      )}
    </>
  )
}

function BotaoAcao({ label, onClick, destaque = false }: { label: string; onClick: () => void; destaque?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        background: destaque ? COR_DESTAQUE : 'transparent',
        color: COR_ESTRUTURA,
        border: destaque ? 'none' : '0.5px solid color-mix(in srgb, var(--ps-estrutura, #3D2314) 25%, transparent)',
        padding: '6px 14px',
        borderRadius: 'var(--ps-raio-botao, 8px)',
        fontSize: 'var(--ps-fs-xs, 12px)',
        fontWeight: 500,
        cursor: 'pointer',
      }}
    >
      + {label}
    </button>
  )
}
