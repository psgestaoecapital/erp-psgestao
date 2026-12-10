// Tokens do kit RD-106 (mesmos fallbacks de src/components/comum) — nenhuma cor nova solta nesta pasta.
import type { CSSProperties } from 'react'

export const T = {
  texto: 'var(--ps-texto, #2A1E16)', suave: 'var(--ps-texto-suave, #6B5D50)', sup: 'var(--ps-superficie, #FFFFFF)',
  fundo: 'var(--ps-fundo, #FFFFFF)', borda: 'var(--ps-borda, #ECE7E1)', destaque: 'var(--ps-destaque, #C8941A)',
  estrutura: 'var(--ps-estrutura, #3D2314)', verde: 'var(--ps-verde, #34D399)', vermelho: 'var(--ps-vermelho, #F87171)',
  amarelo: 'var(--ps-amarelo, #C8941A)',
  xs: 'var(--ps-fs-xs, 12px)', sm: 'var(--ps-fs-sm, 14px)', md: 'var(--ps-fs-md, 16px)', lg: 'var(--ps-fs-lg, 20px)',
  s1: 'var(--ps-space-1, 4px)', s2: 'var(--ps-space-2, 8px)', s3: 'var(--ps-space-3, 12px)', s4: 'var(--ps-space-4, 16px)', s5: 'var(--ps-space-5, 24px)',
  raioCartao: 'var(--ps-raio-cartao, 12px)', raioCampo: 'var(--ps-raio-campo, 8px)', raioBotao: 'var(--ps-raio-botao, 8px)', pilula: 'var(--ps-raio-pilula, 999px)',
  campoAltura: 'var(--ps-campo-altura, 40px)',
}

/** tom translúcido de um token (fundo de selo/alerta), sem criar cor nova */
export const tom = (cor: string, pct = 14) => `color-mix(in srgb, ${cor} ${pct}%, transparent)`

export const cartao: CSSProperties = { background: T.sup, border: `1px solid ${T.borda}`, borderRadius: T.raioCartao, padding: T.s4 }
export const rotulo: CSSProperties = { fontSize: T.xs, color: T.suave, display: 'inline-flex', alignItems: 'center', gap: T.s1, textTransform: 'uppercase', letterSpacing: 0.3 }
export const campo: CSSProperties = { width: '100%', minHeight: T.campoAltura, padding: `0 ${T.s3}`, border: `1px solid ${T.borda}`, borderRadius: T.raioCampo, fontSize: T.sm, color: T.texto, background: T.sup, boxSizing: 'border-box' }
export const btnPrimario: CSSProperties = { minHeight: T.campoAltura, padding: `0 ${T.s4}`, borderRadius: T.raioBotao, border: 'none', background: T.destaque, color: T.sup, fontWeight: 700, fontSize: T.sm, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: T.s1 }
export const btnSecundario: CSSProperties = { ...btnPrimario, background: T.sup, color: T.texto, border: `1px solid ${T.borda}`, fontWeight: 600 }
export const selo = (cor: string): CSSProperties => ({ display: 'inline-flex', alignItems: 'center', gap: T.s1, fontSize: T.xs, fontWeight: 700, color: T.texto, background: tom(cor, 22), border: `1px solid ${tom(cor, 55)}`, borderRadius: T.pilula, padding: `2px ${T.s2}`, whiteSpace: 'nowrap' })
