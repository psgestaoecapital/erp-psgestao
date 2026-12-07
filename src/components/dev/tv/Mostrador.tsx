'use client'
// Central ao vivo (modo TV) — mostrador em semicírculo. SVG puro, cores só por token (var(--ps-*)).
// `piscar` liga o pulso visual quando há evento crítico ligado a este mostrador (ver mostradoresPiscando).
import type { ReactNode } from 'react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { COR, corTom, type Tom } from '@/lib/dev/centralTv'

type Props = {
  titulo: string
  ajuda: string
  /** valor mostrado no centro (já formatado) */
  valor: string
  unidade?: string
  /** 0..1 — quanto do arco fica preenchido */
  fracao: number | null
  tom: Tom
  rodape?: ReactNode
  piscar?: boolean
  testid?: string
}

const R = 80
const CX = 100
const CY = 96
const COMPRIMENTO = Math.PI * R

export function Mostrador({ titulo, ajuda, valor, unidade, fracao, tom, rodape, piscar, testid }: Props) {
  const f = fracao == null || !Number.isFinite(fracao) ? 0 : Math.min(1, Math.max(0, fracao))
  const arco = `M ${CX - R} ${CY} A ${R} ${R} 0 0 1 ${CX + R} ${CY}`
  return (
    <div
      data-testid={testid}
      className={piscar ? 'tv-pulso' : undefined}
      style={{
        background: COR.superficie,
        border: `1px solid ${piscar ? COR.vermelho : COR.borda}`,
        borderRadius: 'var(--ps-raio-cartao)',
        boxShadow: 'var(--ps-sombra)',
        padding: 'var(--ps-space-4) var(--ps-space-4) var(--ps-space-3)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        minWidth: 0,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-1)', alignSelf: 'stretch', justifyContent: 'space-between' }}>
        <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: COR.suave, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{titulo}</span>
        <AjudaCampo chave={ajuda} rota="/dashboard/dev" alinhar="fim" />
      </div>
      <svg viewBox="0 0 200 124" role="img" aria-label={`${titulo}: ${valor}${unidade ? ' ' + unidade : ''}`} style={{ width: '100%', maxWidth: 260 }}>
        <path d={arco} fill="none" stroke={COR.borda} strokeWidth={16} strokeLinecap="round" />
        <path
          d={arco}
          fill="none"
          stroke={corTom(tom)}
          strokeWidth={16}
          strokeLinecap="round"
          strokeDasharray={`${COMPRIMENTO * f} ${COMPRIMENTO}`}
          style={{ transition: 'stroke-dasharray 600ms ease' }}
        />
        <text x={CX} y={CY - 6} textAnchor="middle" style={{ fill: COR.texto, fontSize: 38, fontWeight: 800, fontFamily: 'var(--ps-font-title), system-ui, sans-serif' }}>
          {valor}
        </text>
        {unidade ? (
          <text x={CX} y={CY + 22} textAnchor="middle" style={{ fill: COR.suave, fontSize: 13, fontWeight: 600 }}>
            {unidade}
          </text>
        ) : null}
      </svg>
      {rodape ? <div style={{ fontSize: 'var(--ps-fs-sm)', color: COR.suave, textAlign: 'center', marginTop: 'calc(-1 * var(--ps-space-1))' }}>{rodape}</div> : null}
    </div>
  )
}
