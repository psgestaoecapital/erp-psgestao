'use client'
// RD-106 (CEO 28/11) — Kit premium PS: faixa de indicadores (KPIs). Usa SÓ os tokens do padrão de tela (--ps-*,
// publicados pelo ThemeApplier). Dá, de graça:
//  • 4–9 blocos numa grade que respira (responsiva, quebra sozinha no celular);
//  • número grande (--ps-fs-xl), rótulo acima, "?" (AjudaCampo) SÓ no rótulo (RD-95);
//  • variação vs período anterior com seta e cor de semáforo (verde sobe / vermelho cai) — NUNCA cor de marca.
// Semáforo é FIXO (RD-106): não muda com a preferência do usuário. Componente aditivo, sem consumidor ainda
// (o retrofit tela a tela adota). NÃO muda documentos cliente-facing.
import { type ReactNode } from 'react'
import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

export type KpiBloco = {
  /** rótulo curto do indicador (ex.: "MRR", "Jobs ativos") */
  rotulo: string
  /** valor já formatado para exibição (ex.: "R$ 19.843", "67", "82%") */
  valor: ReactNode
  /** variação percentual vs período anterior; positivo sobe (verde), negativo cai (vermelho). undefined = sem variação */
  variacao?: number | null
  /** quando true, uma queda é BOA (ex.: custo, atraso): inverte a cor da variação */
  quedaEhBoa?: boolean
  /** linha fina de contexto abaixo do número (ex.: "12 contratos") */
  apoio?: ReactNode
  /** chave do "?" (RD-95) — precisa existir em erp_ajuda_campo. Fica SÓ no rótulo. */
  ajudaChave?: string
}

export type FaixaKpiProps = {
  itens: KpiBloco[]
  /** carregando → mostra esqueletos no lugar dos números */
  carregando?: boolean
}

function Variacao({ v, quedaEhBoa }: { v: number; quedaEhBoa?: boolean }) {
  const sobe = v > 0
  const neutro = v === 0
  // cor pela direção do negócio (quedaEhBoa inverte); semáforo FIXO
  const bom = quedaEhBoa ? !sobe : sobe
  const cor = neutro ? 'var(--ps-texto-suave, #6B5D50)' : bom ? 'var(--ps-verde, #34D399)' : 'var(--ps-vermelho, #F87171)'
  const Icone = sobe ? ArrowUpRight : ArrowDownRight
  return (
    <span
      className="inline-flex items-center gap-1"
      style={{ color: cor, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600 }}
    >
      {!neutro ? <Icone size={14} strokeWidth={2} aria-hidden /> : null}
      {`${sobe ? '+' : ''}${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`}
    </span>
  )
}

export function FaixaKpi({ itens, carregando }: FaixaKpiProps) {
  if (!itens.length) return null
  return (
    <div
      role="list"
      className="grid gap-3"
      style={{
        gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
        marginBottom: 'var(--ps-space-5, 24px)',
      }}
    >
      {itens.map((k, i) => (
        <div
          key={i}
          role="listitem"
          style={{
            background: 'var(--ps-superficie, #FFFFFF)',
            border: '1px solid var(--ps-moldura, var(--ps-borda, #ECE7E1))',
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
            <span
              className="truncate"
              style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)', fontWeight: 500 }}
            >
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
          {!carregando && (k.variacao != null || k.apoio) ? (
            <div className="flex items-center gap-2" style={{ minWidth: 0 }}>
              {k.variacao != null ? <Variacao v={k.variacao} quedaEhBoa={k.quedaEhBoa} /> : null}
              {k.apoio ? (
                <span
                  className="truncate"
                  style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)' }}
                >
                  {k.apoio}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  )
}

export default FaixaKpi
