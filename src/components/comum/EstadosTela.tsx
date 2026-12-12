'use client'
// RD-106 (CEO 28/11) — Kit premium PS: estados de tela (vazio, carregando, erro). Consomem SÓ os tokens --ps-*.
//  • EstadoVazio: nunca uma tela em branco — diz o que fazer e traz o botão para fazer (RD-106 item 6; auditor PDCA d).
//  • Esqueleto: blocos de carregamento no lugar do conteúdo, sem piscar layout.
//  • ErroAmigavel: erro em LINGUAGEM DO USUÁRIO, nunca o erro cru do banco (auditor PDCA e), com "tentar de novo".
// Aditivos, sem consumidor ainda (o retrofit tela a tela adota). Não mudam semáforo nem documentos cliente-facing.
import { type ReactNode } from 'react'
import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react'

function Cartao({ children }: { children: ReactNode }) {
  return (
    <div
      className="flex flex-col items-center justify-center text-center"
      style={{
        background: 'var(--ps-superficie, #FFFFFF)',
        border: '1px dashed var(--ps-borda, #ECE7E1)',
        borderRadius: 'var(--ps-raio-cartao, 12px)',
        padding: 'var(--ps-space-6, 32px)',
        gap: 'var(--ps-space-3, 12px)',
      }}
    >
      {children}
    </div>
  )
}

export type EstadoVazioProps = {
  titulo: string
  /** diga o que fazer, não só "nada aqui" */
  descricao?: string
  icone?: ReactNode
  /** o botão para resolver o vazio (ex.: "Novo lead") */
  acao?: ReactNode
}

export function EstadoVazio({ titulo, descricao, icone, acao }: EstadoVazioProps) {
  return (
    <Cartao>
      <span style={{ color: 'var(--ps-icone, #C8941A)' }} aria-hidden>
        {icone ?? <Inbox size={28} strokeWidth={1.75} />}
      </span>
      <span
        style={{
          fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif',
          fontSize: 'var(--ps-fs-lg, 20px)',
          fontWeight: 600,
          color: 'var(--ps-texto, #2A1E16)',
        }}
      >
        {titulo}
      </span>
      {descricao ? (
        <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)', maxWidth: 420 }}>
          {descricao}
        </p>
      ) : null}
      {acao ? <div style={{ marginTop: 'var(--ps-space-1, 4px)' }}>{acao}</div> : null}
    </Cartao>
  )
}

export type EsqueletoProps = {
  /** quantas barras */
  linhas?: number
  /** altura de cada barra (px) */
  altura?: number
}

export function Esqueleto({ linhas = 3, altura = 16 }: EsqueletoProps) {
  return (
    <div className="flex flex-col" style={{ gap: 'var(--ps-space-2, 8px)' }} aria-hidden>
      {Array.from({ length: Math.max(1, linhas) }).map((_, i) => (
        <span
          key={i}
          style={{
            display: 'block',
            height: altura,
            width: i === linhas - 1 ? '60%' : '100%',
            borderRadius: 'var(--ps-raio-campo, 8px)',
            background: 'var(--ps-borda, #ECE7E1)',
            opacity: 0.55,
          }}
        />
      ))}
    </div>
  )
}

export type ErroAmigavelProps = {
  /** título curto e humano (ex.: "Não consegui carregar os jobs") */
  titulo?: string
  /** explica em linguagem do usuário o que fazer — NUNCA o erro cru do banco */
  descricao?: string
  /** callback de "tentar de novo" */
  aoTentar?: () => void
}

export function ErroAmigavel({
  titulo = 'Algo não carregou agora',
  descricao = 'Tente de novo em instantes. Se continuar, avise o suporte.',
  aoTentar,
}: ErroAmigavelProps) {
  return (
    <Cartao>
      <span style={{ color: 'var(--ps-amarelo, #FBBF24)' }} aria-hidden>
        <AlertTriangle size={28} strokeWidth={1.75} />
      </span>
      <span
        style={{
          fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif',
          fontSize: 'var(--ps-fs-lg, 20px)',
          fontWeight: 600,
          color: 'var(--ps-texto, #2A1E16)',
        }}
      >
        {titulo}
      </span>
      <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)', maxWidth: 420 }}>
        {descricao}
      </p>
      {aoTentar ? (
        <button
          type="button"
          onClick={aoTentar}
          className="inline-flex items-center"
          style={{
            gap: 'var(--ps-space-2, 8px)',
            height: 'var(--ps-campo-altura, 40px)',
            paddingInline: 'var(--ps-space-4, 16px)',
            borderRadius: 'var(--ps-raio-botao, 8px)',
            border: '1px solid var(--ps-moldura, var(--ps-borda, #ECE7E1))',
            background: 'var(--ps-superficie, #FFFFFF)',
            color: 'var(--ps-texto, #2A1E16)',
            fontSize: 'var(--ps-fs-sm, 14px)',
            fontWeight: 600,
            marginTop: 'var(--ps-space-1, 4px)',
          }}
        >
          <RefreshCw size={16} strokeWidth={1.75} aria-hidden />
          Tentar de novo
        </button>
      ) : null}
    </Cartao>
  )
}
