'use client'
// IND 02 (CEO 30/11) — Kit BI PS: faixa de indicadores do painel. Extraído dos 8 cards KPI do BI Comercial,
// mas RD-106: só tokens --ps-*, sem hex solto, sem emoji, fonte do kit, no máximo 5 tamanhos de fonte.
// Dá, de graça:
//  • até 10 indicadores numa grade que respira (responsiva, quebra sozinha no celular);
//  • número grande (--ps-fs-xl), rótulo acima com "?" (AjudaCampo, RD-95) SÓ no rótulo;
//  • comparativo vs período anterior: seta + % (verde sobe / vermelho cai, semáforo FIXO), ou
//    "sem base" quando o período anterior está incompleto — nunca um % falso;
//  • linha de apoio opcional.
// Difere do comum/FaixaKpi por tratar "sem base" (período anterior incompleto), exigência do kit BI.
// Componente aditivo e só de apresentação. NÃO muda documentos cliente-facing.
import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { type KpiBI } from './tipos'

export type FaixaKpiBIProps = {
  itens: KpiBI[]
  /** carregando → esqueletos no lugar dos números */
  carregando?: boolean
}

function Comparativo({ variacao, semBase, quedaEhBoa }: { variacao: number | null; semBase?: boolean; quedaEhBoa?: boolean }) {
  if (semBase) {
    return (
      <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)', fontWeight: 500 }}>
        sem base
      </span>
    )
  }
  if (variacao == null) return null
  const sobe = variacao > 0
  const neutro = variacao === 0
  // cor pela direção do negócio (quedaEhBoa inverte); semáforo FIXO (RD-106)
  const bom = quedaEhBoa ? !sobe : sobe
  const cor = neutro
    ? 'var(--ps-texto-suave, #6B5D50)'
    : bom
    ? 'var(--ps-verde, #34D399)'
    : 'var(--ps-vermelho, #F87171)'
  const Icone = sobe ? ArrowUpRight : ArrowDownRight
  return (
    <span className="inline-flex items-center gap-1" style={{ color: cor, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600 }}>
      {!neutro ? <Icone size={14} strokeWidth={2} aria-hidden /> : null}
      {`${sobe ? '+' : ''}${variacao.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`}
    </span>
  )
}

export function FaixaKpiBI({ itens, carregando }: FaixaKpiBIProps) {
  if (!itens.length) return null
  const lista = itens.slice(0, 10)
  return (
    <div
      role="list"
      className="grid"
      style={{
        gap: 'var(--ps-space-3, 12px)',
        gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
        marginBottom: 'var(--ps-space-4, 16px)',
      }}
    >
      {lista.map((k, i) => {
        const temComparativo = !!k.comparativo && (k.comparativo.semBase || k.comparativo.variacao != null)
        return (
          <div
            key={i}
            role="listitem"
            style={{
              background: 'var(--ps-superficie, #FFFFFF)',
              border: '1px solid var(--ps-borda, #ECE7E1)',
              borderRadius: 'var(--ps-raio-cartao, 12px)',
              padding: 'var(--ps-space-4, 16px)',
              boxShadow: 'var(--ps-sombra, 0 1px 3px rgba(42,30,22,0.08))',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--ps-space-2, 8px)',
              minWidth: 0,
            }}
          >
            <div className="flex items-center gap-1" style={{ minWidth: 0 }}>
              <span className="truncate" style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)', fontWeight: 500 }}>
                {k.rotulo}
              </span>
              {k.ajudaChave ? <AjudaCampo chave={k.ajudaChave} /> : null}
            </div>
            {carregando ? (
              <span
                aria-hidden
                style={{
                  display: 'block',
                  height: 'var(--ps-fs-xl, 28px)',
                  width: '60%',
                  borderRadius: 'var(--ps-raio-campo, 8px)',
                  background: 'var(--ps-borda, #ECE7E1)',
                  opacity: 0.6,
                }}
              />
            ) : (
              <span
                style={{
                  fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif',
                  fontSize: 'var(--ps-fs-xl, 28px)',
                  fontWeight: 600,
                  color: 'var(--ps-texto, #2A1E16)',
                  lineHeight: 1.1,
                }}
              >
                {k.valor}
              </span>
            )}
            {!carregando && (temComparativo || k.apoio) ? (
              <div className="flex items-center gap-2" style={{ minWidth: 0 }}>
                {temComparativo ? (
                  <Comparativo variacao={k.comparativo!.variacao} semBase={k.comparativo!.semBase} quedaEhBoa={k.quedaEhBoa} />
                ) : null}
                {k.apoio ? (
                  <span className="truncate" style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)' }}>
                    {k.apoio}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

export default FaixaKpiBI
