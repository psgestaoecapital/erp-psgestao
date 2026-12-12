'use client'
// RD-106 (CEO 28/11) — Kit premium PS: página honesta "em breve".
// CEO 29/11: link para página inexistente é PROIBIDO. Em vez de deixar a rota dar "Página não encontrada",
// a rota existe e é honesta: diz o que VAI existir aqui e o que JÁ DÁ para fazer hoje (com atalhos para telas
// que existem de verdade). Casco PaginaPremium + EstadoVazio + tokens --ps-* (0 hex solto, 0 font-size solto,
// 0 emoji). Sem migration e sem campo de formulário (nada de input/select/textarea) — é só informação + atalhos.
import { type CSSProperties } from 'react'
import Link from 'next/link'
import { Sparkles, ArrowRight, Clock, type LucideIcon } from 'lucide-react'
import { PaginaPremium } from './PaginaPremium'

/** Um atalho para uma tela que JÁ EXISTE — nunca aponte para rota inexistente. */
export type AtalhoHoje = { rotulo: string; descricao: string; href: string }

export type ConteudoEmBreveProps = {
  /** uma frase honesta: o que esta tela vai fazer e por que ainda não está pronta */
  resumo: string
  /** o que vai existir aqui (bullets curtos, linguagem do usuário) */
  vaiExistir: string[]
  /** o que já dá para fazer hoje, com atalho para telas existentes */
  hoje?: AtalhoHoje[]
  /** quando esta tela deve ficar pronta — honesto, sem prometer data que não há (ex.: "na conclusão do P&M") */
  previsao?: string
  /** ícone de destaque (lucide), opcional */
  icone?: LucideIcon
}

export type EmBreveTelaProps = ConteudoEmBreveProps & {
  titulo: string
  subtitulo?: string
}

const card: CSSProperties = {
  background: 'var(--ps-superficie, #FFFFFF)',
  border: '1px solid var(--ps-moldura, var(--ps-borda, #ECE7E1))',
  borderRadius: 'var(--ps-raio-cartao, 12px)',
  padding: 'var(--ps-space-5, 24px)',
}

const tituloSecao: CSSProperties = {
  fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif',
  fontSize: 'var(--ps-fs-md, 16px)',
  fontWeight: 600,
  color: 'var(--ps-texto, #2A1E16)',
  margin: 0,
}

const textoSuave: CSSProperties = {
  fontSize: 'var(--ps-fs-sm, 14px)',
  color: 'var(--ps-texto-suave, #6B5D50)',
}

/** Só o corpo honesto (sem casco): a tela usa o PaginaPremium direto e passa isto como filho (RD-106). */
export function ConteudoEmBreve({ resumo, vaiExistir, hoje, previsao, icone: Icone = Sparkles }: ConteudoEmBreveProps) {
  return (
    <div className="flex flex-col" style={{ gap: 'var(--ps-space-5, 24px)', maxWidth: 820 }}>
        {/* Cartão de contexto: honesto sobre o estado da tela */}
        <div style={{ ...card, display: 'flex', gap: 'var(--ps-space-4, 16px)', alignItems: 'flex-start' }}>
          <span
            aria-hidden
            style={{
              color: 'var(--ps-icone, #C8941A)',
              background: 'color-mix(in srgb, var(--ps-icone, #C8941A) 12%, var(--ps-superficie, #FFFFFF))',
              borderRadius: 'var(--ps-raio-cartao, 12px)',
              padding: 'var(--ps-space-3, 12px)',
              display: 'inline-flex',
            }}
          >
            <Icone size={24} strokeWidth={1.75} />
          </span>
          <div className="flex flex-col" style={{ gap: 'var(--ps-space-2, 8px)' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                alignSelf: 'flex-start',
                gap: 'var(--ps-space-1, 4px)',
                fontSize: 'var(--ps-fs-xs, 12px)',
                fontWeight: 600,
                color: 'color-mix(in srgb, var(--ps-amarelo, #C8941A), var(--ps-texto, #2A1E16) 45%)',
                background: 'color-mix(in srgb, var(--ps-amarelo, #C8941A) 18%, var(--ps-superficie, #FFFFFF))',
                borderRadius: 'var(--ps-raio-pilula, 999px)',
                padding: '2px 10px',
              }}
            >
              Em breve
            </span>
            <p style={{ ...textoSuave, margin: 0 }}>{resumo}</p>
            {previsao ? (
              <span
                className="flex items-center"
                style={{
                  gap: 'var(--ps-space-1, 4px)',
                  fontSize: 'var(--ps-fs-xs, 12px)',
                  fontWeight: 600,
                  color: 'var(--ps-texto, #2A1E16)',
                }}
              >
                <span aria-hidden style={{ color: 'var(--ps-icone, #C8941A)', display: 'inline-flex', flexShrink: 0 }}>
                  <Clock size={14} strokeWidth={2} />
                </span>
                Previsão: {previsao}
              </span>
            ) : null}
          </div>
        </div>

        {/* O que vai existir aqui */}
        <div style={card}>
          <h2 style={tituloSecao}>O que vai existir aqui</h2>
          <ul className="flex flex-col" style={{ gap: 'var(--ps-space-2, 8px)', marginTop: 'var(--ps-space-3, 12px)', padding: 0, listStyle: 'none' }}>
            {vaiExistir.map((item, i) => (
              <li key={i} className="flex items-start" style={{ gap: 'var(--ps-space-2, 8px)' }}>
                <span aria-hidden style={{ color: 'var(--ps-icone, #C8941A)', marginTop: 2, flexShrink: 0 }}>
                  <ArrowRight size={16} strokeWidth={2} />
                </span>
                <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto, #2A1E16)' }}>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* O que já dá para fazer hoje — só atalhos para telas que existem */}
        {hoje && hoje.length > 0 ? (
          <div style={card}>
            <h2 style={tituloSecao}>O que já dá para fazer hoje</h2>
            <div
              className="grid"
              style={{ gap: 'var(--ps-space-3, 12px)', marginTop: 'var(--ps-space-3, 12px)', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}
            >
              {hoje.map((a) => (
                <Link
                  key={a.href}
                  href={a.href}
                  className="flex items-start"
                  style={{
                    gap: 'var(--ps-space-2, 8px)',
                    border: '1px solid var(--ps-moldura, var(--ps-borda, #ECE7E1))',
                    borderRadius: 'var(--ps-raio-cartao, 12px)',
                    padding: 'var(--ps-space-4, 16px)',
                    textDecoration: 'none',
                  }}
                >
                  <div className="flex flex-col" style={{ gap: 2, minWidth: 0 }}>
                    <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)' }}>{a.rotulo}</span>
                    <span style={textoSuave}>{a.descricao}</span>
                  </div>
                  <span aria-hidden style={{ color: 'var(--ps-icone, #C8941A)', marginLeft: 'auto', flexShrink: 0 }}>
                    <ArrowRight size={16} strokeWidth={2} />
                  </span>
                </Link>
              ))}
            </div>
          </div>
        ) : null}
    </div>
  )
}

/** Conveniência: casco + corpo em um só, para quem quiser a tela honesta inteira. */
export function EmBreveTela({ titulo, subtitulo, ...resto }: EmBreveTelaProps) {
  return (
    <PaginaPremium titulo={titulo} subtitulo={subtitulo}>
      <ConteudoEmBreve {...resto} />
    </PaginaPremium>
  )
}

export default EmBreveTela
