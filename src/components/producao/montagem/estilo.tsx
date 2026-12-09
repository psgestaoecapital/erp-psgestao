'use client'
// Metal-mecânica: estilos e peças comuns das telas de montagem (tokens --ps-*, sem hex solto, sem emoji).
import type { CSSProperties, ReactNode } from 'react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

export const TXT = 'var(--ps-texto)'
export const SUAVE = 'var(--ps-texto-suave)'
export const LINHA = 'var(--ps-borda)'
export const SUP = 'var(--ps-superficie)'
export const DEST = 'var(--ps-destaque)'
export const VERM = 'var(--ps-vermelho)'
export const VERDE = 'var(--ps-verde)'
export const DEST_BG = 'color-mix(in srgb, var(--ps-destaque) 10%, var(--ps-superficie))'
export const VERM_BG = 'color-mix(in srgb, var(--ps-vermelho) 10%, var(--ps-superficie))'
export const ZEBRA = 'color-mix(in srgb, var(--ps-estrutura) 4%, var(--ps-superficie))'
export const FS = { xs: 'var(--ps-fs-xs, 12px)', sm: 'var(--ps-fs-sm, 14px)', base: 'var(--ps-fs-base, 15px)', lg: 'var(--ps-fs-lg, 20px)', xl: 'var(--ps-fs-xl, 28px)' }
export const GAP = 'var(--ps-space-3, 12px)'

export const cartao: CSSProperties = { background: SUP, border: `1px solid ${LINHA}`, borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-4, 16px)' }
export const campo: CSSProperties = { height: 'var(--ps-campo-altura, 40px)', padding: '0 10px', fontSize: FS.sm, border: `1px solid ${LINHA}`, borderRadius: 'var(--ps-raio-campo, 8px)', background: SUP, color: TXT, width: '100%' }
export const btn = (primario = false, on = true): CSSProperties => ({
  height: 'var(--ps-campo-altura, 40px)', padding: '0 14px', fontSize: FS.sm, fontWeight: 600, borderRadius: 'var(--ps-raio-botao, 8px)',
  border: primario ? 'none' : `1px solid ${LINHA}`, background: primario ? (on ? DEST : LINHA) : SUP, color: primario ? 'var(--ps-sobre-destaque, #FFFFFF)' : TXT,
  cursor: on ? 'pointer' : 'not-allowed', display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap',
})
export const rotuloSt: CSSProperties = { display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.xs, color: SUAVE, marginBottom: 4 }
export const th: CSSProperties = { textAlign: 'left', fontSize: FS.xs, color: SUAVE, fontWeight: 600, padding: '8px 8px', borderBottom: `1px solid ${LINHA}`, whiteSpace: 'nowrap' }
export const td: CSSProperties = { fontSize: FS.sm, color: TXT, padding: '8px 8px', borderBottom: `1px solid ${LINHA}`, verticalAlign: 'top' }

export function Campo({ rotulo, chave, rota, children, largura }: { rotulo: string; chave: string; rota: string; children: ReactNode; largura?: string }) {
  return (
    <label style={{ display: 'block', minWidth: 0, flex: largura ? `0 0 ${largura}` : '1 1 160px' }}>
      <span style={rotuloSt}>{rotulo}<AjudaCampo chave={chave} rota={rota} /></span>
      {children}
    </label>
  )
}

export function Selo({ children, tom = 'neutro' }: { children: ReactNode; tom?: 'neutro' | 'alerta' | 'ok' }) {
  const bg = tom === 'alerta' ? VERM_BG : tom === 'ok' ? 'color-mix(in srgb, var(--ps-verde) 12%, var(--ps-superficie))' : DEST_BG
  const cor = tom === 'alerta' ? VERM : tom === 'ok' ? VERDE : TXT
  return <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: FS.xs, fontWeight: 600, background: bg, color: cor, whiteSpace: 'nowrap' }}>{children}</span>
}

export function Indicador({ rotulo, valor, chave, rota, detalhe }: { rotulo: string; valor: ReactNode; chave: string; rota: string; detalhe?: ReactNode }) {
  return (
    <div style={{ ...cartao, flex: '1 1 180px', minWidth: 0 }}>
      <div style={rotuloSt}>{rotulo}<AjudaCampo chave={chave} rota={rota} /></div>
      <div style={{ fontSize: FS.lg, fontWeight: 700, color: TXT }}>{valor}</div>
      {detalhe ? <div style={{ fontSize: FS.xs, color: SUAVE, marginTop: 4 }}>{detalhe}</div> : null}
    </div>
  )
}

export function Aviso({ texto, tom = 'alerta' }: { texto: string; tom?: 'alerta' | 'ok' }) {
  return (
    <div role="status" style={{ ...cartao, background: tom === 'alerta' ? VERM_BG : 'color-mix(in srgb, var(--ps-verde) 10%, var(--ps-superficie))', color: tom === 'alerta' ? VERM : VERDE, fontSize: FS.sm, marginBottom: GAP }}>
      {texto}
    </div>
  )
}
