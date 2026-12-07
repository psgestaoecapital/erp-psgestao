'use client'
// Peças de tela compartilhadas pelos modelos do Simulador de compra (Engorda e Cria) — CEO 07/12.
// RD-95: "?" em todo campo/indicador; RD-106: só tokens --ps-*, 5 tamanhos de fonte (xl, lg, md, sm, xs), sem emoji.
import type { CSSProperties, ReactNode } from 'react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

// ───────────────────────── formatação pt-BR ─────────────────────────
export const num = (v: number, casas = 2) => (Number.isFinite(v) ? v : 0).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })
export const txt = (v: number | null | undefined, casas = 2) => (v == null || !Number.isFinite(v) ? '' : num(v, casas))
export const dataBR = (iso: string | null | undefined) => { const [y, m, d] = (iso || '').slice(0, 10).split('-'); return y && m && d ? `${d}/${m}/${y}` : '' }
export const mesBR = (ym: string) => { const [y, m] = ym.split('-'); return `${m}/${y}` }

// ───────────────────────── estilos (só tokens) ─────────────────────────
export const S = {
  cartao: { background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-5)' } as CSSProperties,
  titulo: { fontSize: 'var(--ps-fs-md)', fontWeight: 600, color: 'var(--ps-texto)', margin: 0 } as CSSProperties,
  rotulo: { fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: 'var(--ps-texto-suave)', textTransform: 'uppercase', letterSpacing: '0.04em' } as CSSProperties,
  corpo: { fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)' } as CSSProperties,
  suave: { fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' } as CSSProperties,
  campo: {
    height: 'var(--ps-campo-altura)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)',
    padding: '0 var(--ps-space-3)', fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)', background: 'var(--ps-fundo)', width: '100%',
  } as CSSProperties,
  botao: {
    height: 'var(--ps-campo-altura)', borderRadius: 'var(--ps-raio-botao)', padding: '0 var(--ps-space-4)', fontSize: 'var(--ps-fs-sm)',
    fontWeight: 600, border: '1px solid var(--ps-borda)', background: 'var(--ps-superficie)', color: 'var(--ps-texto)', cursor: 'pointer',
  } as CSSProperties,
  botaoPrincipal: {
    height: 'var(--ps-campo-altura)', borderRadius: 'var(--ps-raio-botao)', padding: '0 var(--ps-space-5)', fontSize: 'var(--ps-fs-sm)',
    fontWeight: 600, border: '1px solid var(--ps-destaque)', background: 'var(--ps-destaque)', color: 'var(--ps-destaque-contraste, var(--ps-fundo))', cursor: 'pointer',
  } as CSSProperties,
  th: { fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: 'var(--ps-texto-suave)', textAlign: 'left', padding: 'var(--ps-space-2) var(--ps-space-3)', borderBottom: '1px solid var(--ps-borda)' } as CSSProperties,
  td: { fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)', padding: 'var(--ps-space-2) var(--ps-space-3)', borderBottom: '1px solid var(--ps-borda)' } as CSSProperties,
}

export function Selo({ children, tom = 'neutro' }: { children: ReactNode; tom?: 'neutro' | 'aviso' | 'ok' }) {
  const cor = tom === 'aviso' ? 'var(--ps-amarelo)' : tom === 'ok' ? 'var(--ps-verde)' : 'var(--ps-texto-suave)'
  return (
    <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: cor, border: `1px solid ${cor}`, borderRadius: 'var(--ps-raio-pilula, 999px)', padding: '0 var(--ps-space-2)', whiteSpace: 'nowrap' }}>
      {children}
    </span>
  )
}

export function Campo({ rotulo, chave, children, selo, erro, dica }: { rotulo: string; chave: string; children: ReactNode; selo?: ReactNode; erro?: string; dica?: ReactNode }) {
  return (
    <label className="flex flex-col" style={{ gap: 'var(--ps-space-1)' }}>
      <span className="flex items-center flex-wrap" style={{ gap: 'var(--ps-space-2)' }}>
        <span style={S.rotulo}>{rotulo}</span>
        <AjudaCampo chave={chave} />
        {selo}
      </span>
      {children}
      {dica ? <span style={S.suave} data-testid="simulador-dica">{dica}</span> : null}
      {erro ? <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-vermelho)' }}>{erro}</span> : null}
    </label>
  )
}

export function Indicador({ rotulo, chave, valor, apoio, tom }: { rotulo: string; chave: string; valor: ReactNode; apoio?: ReactNode; tom?: string }) {
  return (
    <div style={{ ...S.cartao, padding: 'var(--ps-space-4)' }}>
      <div className="flex items-center" style={{ gap: 'var(--ps-space-2)' }}>
        <span style={S.rotulo}>{rotulo}</span>
        <AjudaCampo chave={chave} />
      </div>
      <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 600, color: tom ?? 'var(--ps-texto)', marginTop: 'var(--ps-space-1)' }}>{valor}</div>
      {apoio ? <div style={S.suave}>{apoio}</div> : null}
    </div>
  )
}

export function PassoConta({ n, titulo, chave, children }: { n: number; titulo: string; chave: string; children: ReactNode }) {
  return (
    <li className="flex" style={{ gap: 'var(--ps-space-3)', alignItems: 'flex-start' }}>
      <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: 'var(--ps-destaque)', border: '1px solid var(--ps-destaque)', borderRadius: 'var(--ps-raio-pilula, 999px)', minWidth: 'var(--ps-space-6, 1.75rem)', textAlign: 'center' }}>{n}</span>
      <div className="flex flex-col" style={{ gap: 'var(--ps-space-1)', minWidth: 0 }}>
        <span className="flex items-center" style={{ gap: 'var(--ps-space-2)', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)' }}>
          {titulo}<AjudaCampo chave={chave} />
        </span>
        <div className="flex flex-col" style={{ gap: 'var(--ps-space-1)', fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto-suave)', fontVariantNumeric: 'tabular-nums' }}>{children}</div>
      </div>
    </li>
  )
}

/** Cascata horizontal: da receita esperada ao preço máximo por cabeça (R$ por cabeça em cada barra). */
