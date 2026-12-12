'use client'
// RD-106 (CEO 28/11) — Kit premium PS: cartão de gráfico. O "casco" único em volta de qualquer gráfico (recharts ou
// outro): título + "?" (AjudaCampo, RD-95) no cabeçalho, uma ação secundária opcional, altura consistente, e estados
// de carregamento/vazio prontos. As cores das séries vêm de grafico-tema (corSerie/coresGrafico → --ps-grafico-1..8),
// nunca hex solto — a personalização do usuário recolore os gráficos sozinha. Semáforo (verde/amarelo/vermelho) é só
// para status, nunca paleta de série. Componente aditivo, sem consumidor ainda (o retrofit tela a tela adota).
import { type ReactNode } from 'react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

export type CardGraficoProps = {
  titulo: string
  subtitulo?: string
  /** chave do "?" (RD-95) — precisa existir em erp_ajuda_campo. Fica no cabeçalho do cartão. */
  ajudaChave?: string
  /** canto direito do cabeçalho (ex.: seletor de período/série); mantenha discreto */
  acaoDireita?: ReactNode
  /** altura útil da área do gráfico (px). Padrão 280. */
  altura?: number
  carregando?: boolean
  /** sem dados → mostra a mensagem em vez do gráfico */
  vazio?: boolean
  mensagemVazio?: string
  children: ReactNode
}

export function CardGrafico({
  titulo,
  subtitulo,
  ajudaChave,
  acaoDireita,
  altura = 280,
  carregando,
  vazio,
  mensagemVazio = 'Sem dados no período selecionado.',
  children,
}: CardGraficoProps) {
  return (
    <div
      style={{
        background: 'var(--ps-superficie, #FFFFFF)',
        border: '1px solid var(--ps-moldura, var(--ps-borda, #ECE7E1))',
        borderRadius: 'var(--ps-raio-cartao, 12px)',
        padding: 'var(--ps-space-4, 16px)',
        boxShadow: 'var(--ps-sombra, 0 1px 3px rgba(42,30,22,0.08))',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--ps-space-3, 12px)',
        minWidth: 0,
      }}
    >
      <div className="flex items-start justify-between gap-3" style={{ minWidth: 0 }}>
        <div className="min-w-0">
          <div className="flex items-center gap-1" style={{ minWidth: 0 }}>
            <span
              className="truncate"
              style={{
                fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif',
                fontSize: 'var(--ps-fs-lg, 20px)',
                fontWeight: 600,
                color: 'var(--ps-texto, #2A1E16)',
              }}
            >
              {titulo}
            </span>
            {ajudaChave ? <AjudaCampo chave={ajudaChave} /> : null}
          </div>
          {subtitulo ? (
            <p
              className="truncate"
              style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)', marginTop: 'var(--ps-space-1, 4px)' }}
            >
              {subtitulo}
            </p>
          ) : null}
        </div>
        {acaoDireita ? <div className="shrink-0">{acaoDireita}</div> : null}
      </div>
      <div style={{ height: altura, minWidth: 0 }}>
        {carregando ? (
          <div
            aria-hidden
            style={{
              height: '100%',
              borderRadius: 'var(--ps-raio-campo, 8px)',
              background: 'var(--ps-borda, #ECE7E1)',
              opacity: 0.5,
            }}
          />
        ) : vazio ? (
          <div
            className="flex h-full items-center justify-center text-center"
            style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)' }}
          >
            {mensagemVazio}
          </div>
        ) : (
          children
        )}
      </div>
    </div>
  )
}

export default CardGrafico
