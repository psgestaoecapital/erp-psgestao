'use client'
// Central ao vivo (modo TV) — a main no tempo: barra horizontal com a cor da main (verde / vermelho = teste da main
// quebrado / cinza = sem registro), tique em cada publicação (em cima) e marca em cada rodada vermelha (embaixo, com a
// spec que falhou no hover ou no toque). Ao lado, o selo grande da cor ATUAL, há quanto tempo nela e os minutos
// vermelhos no período.
import { useState } from 'react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import {
  COR, JANELAS, corMain, diaHora, duracaoMin, horaMin, numero, posicao, rotuloMain, type Janela, type Topo, type Vermelho,
} from '@/lib/dev/centralTv'
import { parteDoMotivo, rotuloParte } from '@/lib/dev/mainVerde'

type Props = { dados: Topo; janela: Janela; onJanela: (j: Janela) => void; agora: Date }

export function FaixaMain({ dados, janela, onJanela, agora }: Props) {
  const [sel, setSel] = useState<Vermelho | null>(null)
  const ini = new Date(dados.janela_ini).getTime()
  const fim = new Date(dados.gerado_em).getTime()
  const atual = dados.main.atual
  const desdeMin = atual?.desde ? (agora.getTime() - new Date(atual.desde).getTime()) / 60000 : null
  const fmt = janela === '24h' ? horaMin : diaHora
  const quedas = dados.main.vermelhos.filter((v) => v.queda).length
  // qual das três partes (deploy das migrations, gates, @pos) deixou a main vermelha — Eng. Chefe 08/12
  const parteVermelha = atual?.verde === false ? rotuloParte(parteDoMotivo(atual.spec_falha)) : null

  return (
    <section
      data-testid="tv-faixa-main"
      className={atual?.verde === false ? 'tv-pulso' : undefined}
      style={{
        background: COR.superficie,
        border: `1px solid ${atual?.verde === false ? COR.vermelho : COR.borda}`,
        borderRadius: 'var(--ps-raio-cartao)',
        boxShadow: 'var(--ps-sombra)',
        padding: 'var(--ps-space-4) var(--ps-space-5)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--ps-space-3)', flexWrap: 'wrap', marginBottom: 'var(--ps-space-3)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2)' }}>
          <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: COR.suave, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Main no tempo</span>
          <AjudaCampo chave="dev.tv.faixa_main" rota="/dashboard/dev" />
        </div>
        <div role="group" aria-label="Período da faixa da main" style={{ display: 'inline-flex', border: `1px solid ${COR.borda}`, borderRadius: 'var(--ps-raio-botao)', overflow: 'hidden' }}>
          {JANELAS.map((j) => (
            <button
              key={j.id}
              type="button"
              data-testid={`tv-janela-${j.id}`}
              aria-pressed={janela === j.id}
              onClick={() => onJanela(j.id)}
              style={{
                padding: 'var(--ps-space-1) var(--ps-space-3)',
                fontSize: 'var(--ps-fs-sm)',
                fontWeight: 600,
                border: 'none',
                cursor: 'pointer',
                background: janela === j.id ? COR.estrutura : 'transparent',
                color: janela === j.id ? COR.superficie : COR.texto,
                fontFamily: 'inherit',
              }}
            >
              {j.rotulo}
            </button>
          ))}
        </div>
      </div>

      <div className="tv-main-grade" style={{ display: 'grid', gap: 'var(--ps-space-4)', alignItems: 'center' }}>
        <div style={{ minWidth: 0 }}>
          {/* tiques de publicação */}
          <div style={{ position: 'relative', height: 14 }} aria-label={`${dados.main.publicacoes.length} publicações no período`}>
            {dados.main.publicacoes.map((p) => (
              <span
                key={`${p.pr}-${p.em}`}
                title={`#${p.pr} publicada · ${fmt(p.em)}`}
                style={{ position: 'absolute', left: `${posicao(p.em, ini, fim)}%`, bottom: 0, width: 2, height: 12, background: COR.estrutura, opacity: 0.7, transform: 'translateX(-1px)' }}
              />
            ))}
          </div>
          {/* a barra */}
          <div data-testid="tv-barra-main" style={{ position: 'relative', height: 34, borderRadius: 'var(--ps-raio-campo)', overflow: 'hidden', background: COR.semDado }}>
            {dados.main.segmentos.map((s) => {
              const a = posicao(s.ini, ini, fim)
              const b = posicao(s.fim, ini, fim)
              return (
                <span
                  key={s.ini}
                  title={`${rotuloMain(s.verde)} · ${fmt(s.ini)} → ${fmt(s.fim)}${s.spec_falha ? ` · ${s.spec_falha}` : ''}`}
                  style={{ position: 'absolute', top: 0, bottom: 0, left: `${a}%`, width: `${Math.max(0.15, b - a)}%`, background: corMain(s.verde) }}
                />
              )
            })}
          </div>
          {/* marcas das rodadas vermelhas */}
          <div style={{ position: 'relative', height: 18 }}>
            {dados.main.vermelhos.map((v) => (
              <button
                key={v.em}
                type="button"
                title={`${v.queda ? 'Queda' : 'Ainda vermelha'} · ${fmt(v.em)} · ${v.spec_falha ?? 'spec não informada'}`}
                aria-label={`Rodada vermelha às ${fmt(v.em)}: ${v.spec_falha ?? 'spec não informada'}`}
                onClick={() => setSel(sel?.em === v.em ? null : v)}
                style={{
                  position: 'absolute',
                  left: `${posicao(v.em, ini, fim)}%`,
                  top: 2,
                  width: v.queda ? 12 : 8,
                  height: v.queda ? 12 : 8,
                  transform: 'translateX(-50%) rotate(45deg)',
                  background: COR.vermelho,
                  border: 'none',
                  padding: 0,
                  cursor: 'pointer',
                  opacity: v.queda ? 1 : 0.6,
                }}
              />
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--ps-fs-xs)', color: COR.suave }}>
            <span>{fmt(dados.janela_ini)}</span>
            <span>agora</span>
          </div>
          <div data-testid="tv-faixa-resumo" style={{ fontSize: 'var(--ps-fs-sm)', color: COR.texto, marginTop: 'var(--ps-space-1)', textAlign: 'center' }}>
            <b>{numero(dados.main.publicacoes.length)}</b> publicações · <b>{numero(quedas)}</b> quedas · <b>{numero(dados.main.vermelhos.length)}</b> rodadas vermelhas
          </div>
          {sel ? (
            <div data-testid="tv-spec-selecionada" style={{ marginTop: 'var(--ps-space-2)', fontSize: 'var(--ps-fs-sm)', color: COR.texto, borderLeft: `3px solid ${COR.vermelho}`, paddingLeft: 'var(--ps-space-2)' }}>
              {fmt(sel.em)} · {sel.queda ? 'queda' : 'ainda vermelha'} · <b>{sel.spec_falha ?? 'spec não informada'}</b>
            </div>
          ) : null}
        </div>

        <div
          data-testid="tv-selo-main"
          data-verde={String(atual?.verde ?? 'null')}
          style={{
            borderRadius: 'var(--ps-raio-cartao)',
            border: `2px solid ${corMain(atual?.verde)}`,
            padding: 'var(--ps-space-3) var(--ps-space-4)',
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--ps-space-3)',
          }}
        >
          <span style={{ width: 44, height: 44, borderRadius: 999, background: corMain(atual?.verde), flex: '0 0 auto' }} aria-hidden />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontFamily: 'var(--ps-font-title), system-ui, sans-serif', fontSize: 'var(--ps-fs-xl)', fontWeight: 800, color: COR.texto, lineHeight: 1.1 }}>{rotuloMain(atual?.verde)}</div>
            <div style={{ fontSize: 'var(--ps-fs-sm)', color: COR.suave }}>há {duracaoMin(desdeMin)}{parteVermelha ? <> — <b data-testid="tv-main-parte" style={{ color: COR.vermelho }}>{parteVermelha}</b></> : null}</div>
            <div style={{ fontSize: 'var(--ps-fs-sm)', color: COR.texto, marginTop: 2 }}>
              <b>{numero(dados.main.min_vermelho)}</b> min vermelhos no período
              {dados.main.min_sem_dado > 0 ? <span style={{ color: COR.suave }}> · {numero(dados.main.min_sem_dado)} min sem dado</span> : null}
            </div>
            {atual?.verde === false && atual.spec_falha ? (
              <div style={{ fontSize: 'var(--ps-fs-xs)', color: COR.texto, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={atual.spec_falha}>
                {atual.spec_falha}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  )
}
