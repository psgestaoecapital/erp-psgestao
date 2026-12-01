'use client'
// IND 02 (CEO 30/11) — Kit BI PS: abas por pergunta de negócio, carregadas SOB DEMANDA.
// Extraído da navegação por abas do BI Comercial, RD-106 (tokens --ps-*, sem hex solto, fonte do kit).
// Só a aba ATIVA é montada → o painel dela (e a busca de dado que vier junto) só roda quando aberta.
// `render(chave)` é chamado apenas para a aba ativa. Controlado pelo pai (guarda a aba escolhida).
// Rola de lado no celular. Aditivo, só apresentação/estrutura.
import { type ReactNode } from 'react'

export type AbaBI = {
  chave: string
  rotulo: string
  /** desabilita a aba (ex.: tema sem BI ainda) */
  desabilitada?: boolean
}

export type AbasBIProps = {
  abas: AbaBI[]
  ativa: string
  onAtiva: (chave: string) => void
  /** chamado só para a aba ativa (carrega sob demanda) */
  render: (chave: string) => ReactNode
}

export function AbasBI({ abas, ativa, onAtiva, render }: AbasBIProps) {
  if (!abas.length) return null
  const atual = abas.some((a) => a.chave === ativa) ? ativa : abas[0].chave
  return (
    <div style={{ minWidth: 0 }}>
      <nav
        aria-label="Abas"
        className="flex"
        style={{
          gap: 'var(--ps-space-1, 4px)',
          overflowX: 'auto',
          borderBottom: '1px solid var(--ps-borda, #ECE7E1)',
          marginBottom: 'var(--ps-space-4, 16px)',
        }}
      >
        {abas.map((a) => {
          const sel = a.chave === atual
          return (
            <button
              key={a.chave}
              type="button"
              onClick={() => !a.desabilitada && onAtiva(a.chave)}
              disabled={a.desabilitada}
              aria-current={sel ? 'page' : undefined}
              style={{
                flex: '0 0 auto',
                padding: '8px 12px',
                minHeight: 36,
                background: 'none',
                border: 'none',
                borderBottom: `2px solid ${sel ? 'var(--ps-destaque, #C8941A)' : 'transparent'}`,
                cursor: a.desabilitada ? 'not-allowed' : 'pointer',
                fontSize: 'var(--ps-fs-sm, 14px)',
                fontWeight: sel ? 700 : 500,
                color: a.desabilitada ? 'var(--ps-texto-suave, #6B5D50)' : sel ? 'var(--ps-texto, #2A1E16)' : 'var(--ps-texto-suave, #6B5D50)',
                opacity: a.desabilitada ? 0.6 : 1,
                whiteSpace: 'nowrap',
              }}
            >
              {a.rotulo}
            </button>
          )
        })}
      </nav>
      <div role="tabpanel" style={{ minWidth: 0 }}>
        {render(atual)}
      </div>
    </div>
  )
}

export default AbasBI
