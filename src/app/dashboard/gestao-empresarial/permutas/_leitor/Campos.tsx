'use client'
// Campos da prévia: rótulo + "?" (RD-95) + entrada. Confiança baixa pinta o campo de amarelo (conferir).
import type { CSSProperties, ReactNode } from 'react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { T, campo, tom } from './tokens'
import { ROTA } from './PainelContrato'
import { NOMES_DIA_SEMANA, NOMES_MES, codigoRecorrencia, partesRecorrencia, type TipoRecorrencia } from '@/lib/permutas/leituraContrato'

const lbl: CSSProperties = { display: 'flex', flexDirection: 'column', gap: T.s1, fontSize: T.xs, color: T.suave, minWidth: 0 }
const marcaBaixa = (baixa?: boolean): CSSProperties => (baixa ? { background: tom(T.amarelo, 16), borderColor: tom(T.amarelo, 70) } : {})

export function Texto({ rot, chave, valor, onChange, baixa, tipo = 'text', placeholder }: { rot: string; chave: string; valor: string | null; onChange: (v: string | null) => void; baixa?: boolean; tipo?: 'text' | 'date' | 'month'; placeholder?: string }) {
  const v = tipo === 'month' ? (valor ?? '').slice(0, 7) : valor ?? ''
  return (
    <label style={lbl}>
      <span style={{ display: 'inline-flex', alignItems: 'center' }}>{rot}<AjudaCampo chave={chave} rota={ROTA} /></span>
      <input type={tipo} value={v} placeholder={placeholder} onChange={(e) => onChange(e.target.value ? (tipo === 'month' ? `${e.target.value}-01` : e.target.value) : null)} style={{ ...campo, ...marcaBaixa(baixa) }} />
    </label>
  )
}

/** número em formato BR na tela (1.234,56), número JSON por dentro */
export function Numero({ rot, chave, valor, onChange, baixa, sufixo }: { rot: string; chave: string; valor: number | null; onChange: (v: number | null) => void; baixa?: boolean; sufixo?: string }) {
  return (
    <label style={lbl}>
      <span style={{ display: 'inline-flex', alignItems: 'center' }}>{rot}{sufixo ? ` (${sufixo})` : ''}<AjudaCampo chave={chave} rota={ROTA} /></span>
      <input inputMode="decimal" defaultValue={valor == null ? '' : valor.toLocaleString('pt-BR', { maximumFractionDigits: 6 })}
        onBlur={(e) => { const s = e.target.value.trim(); if (!s) return onChange(null); const n = Number(s.replace(/\./g, '').replace(',', '.')); onChange(Number.isFinite(n) ? n : null) }}
        style={{ ...campo, ...marcaBaixa(baixa), textAlign: 'right', fontVariantNumeric: 'tabular-nums' }} />
    </label>
  )
}

export function Escolha({ rot, chave, valor, onChange, opcoes }: { rot: string; chave: string; valor: string | null; onChange: (v: string | null) => void; opcoes: { v: string; l: string }[] }) {
  return (
    <label style={lbl}>
      <span style={{ display: 'inline-flex', alignItems: 'center' }}>{rot}<AjudaCampo chave={chave} rota={ROTA} /></span>
      <select value={valor ?? ''} onChange={(e) => onChange(e.target.value || null)} style={campo}>
        <option value="">—</option>
        {opcoes.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
      </select>
    </label>
  )
}

export function Marca({ rot, chave, valor, onChange }: { rot: string; chave: string; valor: boolean | null; onChange: (v: boolean) => void }) {
  return (
    <label style={{ ...lbl, flexDirection: 'row', alignItems: 'center', color: T.texto, fontSize: T.sm }}>
      <input type="checkbox" checked={!!valor} onChange={(e) => onChange(e.target.checked)} style={{ width: 18, height: 18 }} />
      {rot}<AjudaCampo chave={chave} rota={ROTA} />
    </label>
  )
}

export function Grade({ children, min = 180 }: { children: ReactNode; min?: number }) {
  return <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))`, gap: T.s3 }}>{children}</div>
}

/** "Repete": seletor em português (Uma vez · Todo mês, dia N · Toda semana · Todo ano); guarda o código por dentro */
export function Recorrencia({ chave, valor, onChange }: { chave: string; valor: string | null; onChange: (v: string | null) => void }) {
  const p = partesRecorrencia(valor)
  const mudar = (tipo: TipoRecorrencia, dia: number | null, mes: number | null) => {
    const padraoDia = tipo === 'semanal' ? 1 : tipo === 'uma_vez' ? null : (dia ?? 1)
    onChange(codigoRecorrencia(tipo, tipo === p.tipo ? dia : padraoDia, tipo === 'anual' ? (mes ?? 1) : null))
  }
  const dias = Array.from({ length: 31 }, (_, i) => i + 1)
  return (
    <label style={{ ...lbl, gridColumn: 'span 2' }}>
      <span style={{ display: 'inline-flex', alignItems: 'center' }}>Repete<AjudaCampo chave={chave} rota={ROTA} /></span>
      <span style={{ display: 'flex', gap: T.s1, minWidth: 0 }}>
        <select value={p.tipo} onChange={(e) => mudar(e.target.value as TipoRecorrencia, p.dia, p.mes)} style={{ ...campo, flex: 1, minWidth: 0 }} data-testid="permutas-repete">
          <option value="uma_vez">Uma vez</option>
          <option value="mensal">Todo mês</option>
          <option value="semanal">Toda semana</option>
          <option value="anual">Todo ano</option>
        </select>
        {p.tipo === 'mensal' && (
          <select aria-label="Dia do mês" value={p.dia ?? 1} onChange={(e) => mudar('mensal', Number(e.target.value), null)} style={{ ...campo, flex: 1, minWidth: 0 }}>
            {dias.map((d) => <option key={d} value={d}>dia {d}</option>)}
          </select>
        )}
        {p.tipo === 'semanal' && (
          <select aria-label="Dia da semana" value={p.dia ?? 1} onChange={(e) => mudar('semanal', Number(e.target.value), null)} style={{ ...campo, flex: 1, minWidth: 0 }}>
            {NOMES_DIA_SEMANA.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
          </select>
        )}
        {p.tipo === 'anual' && <>
          <select aria-label="Dia" value={p.dia ?? 1} onChange={(e) => mudar('anual', Number(e.target.value), p.mes)} style={{ ...campo, flex: 1, minWidth: 0 }}>
            {dias.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
          <select aria-label="Mês" value={p.mes ?? 1} onChange={(e) => mudar('anual', p.dia, Number(e.target.value))} style={{ ...campo, flex: 1, minWidth: 0 }}>
            {NOMES_MES.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
          </select>
        </>}
      </span>
    </label>
  )
}
