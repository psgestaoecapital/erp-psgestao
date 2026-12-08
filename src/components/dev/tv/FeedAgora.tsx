'use client'
// Central ao vivo (modo TV) — feed "Acontecendo agora" (últimas 24 h, mais novo em cima). Evento crítico sobe para o
// topo (a ordem já vem do banco: crítico primeiro, depois hora) e ganha borda vermelha.
import {
  AlertOctagon, CheckCircle2, CircleDot, Gavel, GitMerge, MessageSquare, MessageSquareReply, Pause, Play, Scale, XCircle,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { COR, horaMin, type EventoFeed } from '@/lib/dev/centralTv'

const ICONE: Record<string, ReactNode> = {
  publicacao: <GitMerge size={18} strokeWidth={1.75} />,
  main_vermelha: <XCircle size={18} strokeWidth={1.75} />,
  main_verde: <CheckCircle2 size={18} strokeWidth={1.75} />,
  chamado_novo: <MessageSquare size={18} strokeWidth={1.75} />,
  chamado_respondido: <MessageSquareReply size={18} strokeWidth={1.75} />,
  radar: <Scale size={18} strokeWidth={1.75} />,
  decisao: <Gavel size={18} strokeWidth={1.75} />,
  decisao_socio: <Gavel size={18} strokeWidth={1.75} />,
  code_parou: <Pause size={18} strokeWidth={1.75} />,
  code_voltou: <Play size={18} strokeWidth={1.75} />,
  robo_falhou: <AlertOctagon size={18} strokeWidth={1.75} />,
}

const MAX = 40

export function FeedAgora({ feed }: { feed: EventoFeed[] }) {
  const itens = feed.slice(0, MAX)
  return (
    <section
      data-testid="tv-feed"
      style={{
        background: COR.superficie,
        border: `1px solid ${COR.borda}`,
        borderRadius: 'var(--ps-raio-cartao)',
        boxShadow: 'var(--ps-sombra)',
        padding: 'var(--ps-space-4)',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-2)' }}>
        <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: COR.suave, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Acontecendo agora</span>
        <AjudaCampo chave="dev.tv.feed" rota="/dashboard/dev" />
        <span style={{ marginLeft: 'auto', fontSize: 'var(--ps-fs-xs)', color: COR.suave }}>{feed.length} eventos · 24 h</span>
      </div>
      {itens.length === 0 ? (
        <div style={{ color: COR.suave, fontSize: 'var(--ps-fs-sm)', padding: 'var(--ps-space-4) 0' }}>Nada registrado nas últimas 24 h.</div>
      ) : (
        <ol className="tv-feed-lista" style={{ listStyle: 'none', margin: 0, padding: 0, overflowY: 'auto' }}>
          {itens.map((e, i) => (
            <li
              key={`${e.tipo}-${e.em}-${i}`}
              data-critico={e.critico ? 'sim' : 'nao'}
              className={e.critico ? 'tv-pulso-leve' : undefined}
              style={{
                display: 'grid',
                gridTemplateColumns: 'auto 1fr auto',
                gap: 'var(--ps-space-2)',
                alignItems: 'start',
                padding: 'var(--ps-space-2)',
                borderLeft: `3px solid ${e.critico ? COR.vermelho : 'transparent'}`,
                borderBottom: `1px solid ${COR.borda}`,
              }}
            >
              <span style={{ color: e.critico ? COR.vermelho : COR.destaque, display: 'inline-flex', marginTop: 2 }}>{ICONE[e.tipo] ?? <CircleDot size={18} strokeWidth={1.75} />}</span>
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontWeight: 700, color: COR.texto, fontSize: 'var(--ps-fs-sm)' }}>{e.titulo}</span>
                {e.detalhe ? (
                  <span style={{ display: 'block', color: COR.suave, fontSize: 'var(--ps-fs-xs)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={e.detalhe}>
                    {e.detalhe}
                  </span>
                ) : null}
              </span>
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: COR.suave, fontVariantNumeric: 'tabular-nums' }}>{horaMin(e.em)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
