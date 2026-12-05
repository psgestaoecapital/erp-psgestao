'use client'
// Central ao vivo (modo TV) — cabeçalho: relógio com segundos, data, selo "ao vivo" e o cronômetro
// "última PR publicada" (verde ≤ 15 min · amarelo 15–45 · vermelho > 45; limiares por parâmetro). Zera com destaque
// quando entra publicação nova (o número da PR muda).
import { useEffect, useRef, useState } from 'react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { COR, corTom, cronometro, dataLonga, relogio, tomCronometro, type Limiares, type Topo } from '@/lib/dev/centralTv'

type Props = {
  agora: Date
  ultima: Topo['ultima_pub']
  limiares: Limiares
  atualizadoEm: Date | null
  erroAtualizar: boolean
}

export function TopoAoVivo({ agora, ultima, limiares, atualizadoEm, erroAtualizar }: Props) {
  const [destaque, setDestaque] = useState(false)
  const anterior = useRef<number | null>(null)
  useEffect(() => {
    const pr = ultima?.pr ?? null
    if (anterior.current != null && pr != null && pr !== anterior.current) {
      setDestaque(true)
      const t = setTimeout(() => setDestaque(false), 8000)
      anterior.current = pr
      return () => clearTimeout(t)
    }
    anterior.current = pr
  }, [ultima?.pr])

  const seg = ultima ? (agora.getTime() - new Date(ultima.em).getTime()) / 1000 : null
  const tom = tomCronometro(seg == null ? null : seg / 60, limiares)
  const desdeAtualizar = atualizadoEm ? Math.max(0, Math.round((agora.getTime() - atualizadoEm.getTime()) / 1000)) : null

  return (
    <div className="tv-topo" style={{ display: 'grid', gap: 'var(--ps-space-4)', alignItems: 'stretch' }}>
      <div
        style={{
          background: COR.superficie,
          border: `1px solid ${COR.borda}`,
          borderRadius: 'var(--ps-raio-cartao)',
          boxShadow: 'var(--ps-sombra)',
          padding: 'var(--ps-space-4) var(--ps-space-5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 'var(--ps-space-4)',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <div data-testid="tv-relogio" style={{ fontFamily: 'var(--ps-font-title), system-ui, sans-serif', fontSize: 'clamp(40px, 5vw, 72px)', fontWeight: 800, color: COR.estrutura, lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>
            {relogio(agora)}
          </div>
          <div style={{ fontSize: 'var(--ps-fs-base)', color: COR.suave, marginTop: 'var(--ps-space-2)', textTransform: 'capitalize' }}>{dataLonga(agora)}</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 'var(--ps-space-2)' }}>
          <span
            data-testid="tv-selo-ao-vivo"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 'var(--ps-space-2)',
              padding: 'var(--ps-space-1) var(--ps-space-3)',
              borderRadius: 999,
              border: `1px solid ${erroAtualizar ? COR.vermelho : COR.verde}`,
              color: COR.texto,
              fontWeight: 700,
              fontSize: 'var(--ps-fs-sm)',
              letterSpacing: '0.08em',
            }}
          >
            <span className={erroAtualizar ? undefined : 'tv-ponto'} style={{ width: 10, height: 10, borderRadius: 999, background: erroAtualizar ? COR.vermelho : COR.verde }} />
            {erroAtualizar ? 'SEM CONEXÃO' : 'AO VIVO'}
          </span>
          <span style={{ fontSize: 'var(--ps-fs-xs)', color: COR.suave }}>
            {desdeAtualizar == null ? 'carregando…' : `atualizado há ${desdeAtualizar} s · a cada 30 s`}
          </span>
        </div>
      </div>

      <div
        data-testid="tv-cronometro"
        data-tom={tom}
        className={destaque ? 'tv-zerou' : undefined}
        style={{
          background: COR.superficie,
          border: `2px solid ${corTom(tom)}`,
          borderRadius: 'var(--ps-raio-cartao)',
          boxShadow: 'var(--ps-sombra)',
          padding: 'var(--ps-space-4) var(--ps-space-5)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          minWidth: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--ps-space-2)' }}>
          <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: COR.suave, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            {destaque ? 'Publicação nova!' : 'Última PR publicada há'}
          </span>
          <AjudaCampo chave="dev.tv.ultima_pub" rota="/dashboard/dev" alinhar="fim" />
        </div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 'var(--ps-space-3)', marginTop: 'var(--ps-space-1)' }}>
          <span style={{ width: 16, height: 16, borderRadius: 999, background: corTom(tom), alignSelf: 'center', flex: '0 0 auto' }} aria-hidden />
          <span style={{ fontFamily: 'var(--ps-font-title), system-ui, sans-serif', fontSize: 'clamp(36px, 4vw, 60px)', fontWeight: 800, color: COR.texto, lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>
            {seg == null ? '—' : cronometro(seg)}
          </span>
        </div>
        <div style={{ fontSize: 'var(--ps-fs-sm)', color: COR.texto, marginTop: 'var(--ps-space-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {ultima ? (
            <>
              <b>#{ultima.pr}</b> · {ultima.titulo ?? 'sem título'}
            </>
          ) : (
            'nenhuma publicação registrada'
          )}
        </div>
        <div style={{ fontSize: 'var(--ps-fs-xs)', color: COR.suave, marginTop: 'var(--ps-space-1)' }}>
          verde até {limiares.verde} min · amarelo até {limiares.amarelo} min · vermelho acima
        </div>
      </div>
    </div>
  )
}
