'use client'
// Anel da PUBLICAÇÃO EM CURSO (CEO 10/12): ao lado do cronômetro "última PR publicada há", um relógio que enche de 0 a
// 100 % mostrando a PR que a fila está publicando AGORA (cabeça da fila), com o nº, o título curto e a etapa atual.
// Sem publicação em curso, o anel some e o card fica como antes. SÓ LEITURA, recarrega a cada 30 s (mesmo ciclo do painel).
// Fonte: erp_esteira_fila_ordem (ordem real da rodada) + erp_esteira_pr_estado (a fila escreve a cada rodada) +
// erp_dev_entrega (título da PR). Lógica em src/lib/dev/esteiraEmCurso (pura/testável).
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { COR } from '@/lib/dev/centralTv'
import { cabecaEmCurso, type EmCurso, type EsteiraEstado, type SemaforoEsteira } from '@/lib/dev/esteiraEmCurso'

const ATUALIZA_MS = 30_000
const REPO_URL = 'https://github.com/psgestaoecapital/erp-psgestao'
const corSem: Record<SemaforoEsteira, string> = { verde: COR.verde, amarelo: COR.amarelo, vermelho: COR.vermelho }

// anel SVG: raio e perímetro fixos; o preenchimento é a fração do perímetro escondida pelo dashoffset
const R = 34, LARGURA = 8, PERIM = 2 * Math.PI * R, LADO = (R + LARGURA) * 2

function Anel({ pct, sem }: { pct: number; sem: SemaforoEsteira }) {
  const frac = Math.max(0, Math.min(100, pct)) / 100
  return (
    <svg width={LADO} height={LADO} viewBox={`0 0 ${LADO} ${LADO}`} role="img" aria-label={`avanço ${pct}%`} style={{ flex: '0 0 auto' }}>
      <circle cx={LADO / 2} cy={LADO / 2} r={R} fill="none" stroke={COR.borda} strokeWidth={LARGURA} />
      <circle
        cx={LADO / 2} cy={LADO / 2} r={R} fill="none" stroke={corSem[sem]} strokeWidth={LARGURA} strokeLinecap="round"
        strokeDasharray={PERIM} strokeDashoffset={PERIM * (1 - frac)}
        transform={`rotate(-90 ${LADO / 2} ${LADO / 2})`}
        style={{ transition: 'stroke-dashoffset .6s ease, stroke .3s ease' }}
      />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle"
        style={{ fontFamily: 'var(--ps-font-title), system-ui, sans-serif', fontSize: 'var(--ps-fs-base)', fontWeight: 800, fill: COR.texto, fontVariantNumeric: 'tabular-nums' }}>
        {pct}%
      </text>
    </svg>
  )
}

export function AnelPublicacaoEmCurso() {
  const [curso, setCurso] = useState<EmCurso>(null)
  const [titulo, setTitulo] = useState<string | null>(null)
  const [pronto, setPronto] = useState(false)

  const carregar = useCallback(async () => {
    const o = await supabase.from('erp_esteira_fila_ordem').select('ordem').eq('id', 1).maybeSingle()
    const ordem = !o.error && Array.isArray((o.data as { ordem?: unknown } | null)?.ordem) ? (o.data as { ordem: number[] }).ordem : null
    const { data, error } = await supabase
      .from('erp_esteira_pr_estado')
      .select('pr_numero,via,estado,motivo,tem_migration,run_url')
      .in('estado', ['esperando', 'fora-da-rodada'])
      .limit(200)
    setPronto(true)
    if (error) { setCurso(null); return }
    const c = cabecaEmCurso((data ?? []) as EsteiraEstado[], ordem)
    setCurso(c)
    if (c) {
      const t = await supabase.from('erp_dev_entrega').select('titulo').eq('pr_numero', c.pr.pr_numero).order('ocorrido_em', { ascending: false }).limit(1).maybeSingle()
      setTitulo(!t.error ? ((t.data as { titulo?: string | null } | null)?.titulo ?? null) : null)
    } else {
      setTitulo(null)
    }
  }, [])

  useEffect(() => {
    void carregar()
    const i = setInterval(() => { if (typeof document === 'undefined' || document.visibilityState === 'visible') void carregar() }, ATUALIZA_MS)
    return () => clearInterval(i)
  }, [carregar])

  // Sem publicação em curso (ou ainda carregando) → o anel some; o card fica como "última publicada há".
  if (!pronto || !curso) return null
  const { pr, progresso, naFila } = curso

  return (
    <div
      data-testid="tv-anel-em-curso"
      data-pct={progresso.pct}
      data-sem={progresso.sem}
      style={{
        background: COR.superficie,
        border: `2px solid ${corSem[progresso.sem]}`,
        borderRadius: 'var(--ps-raio-cartao)',
        boxShadow: 'var(--ps-sombra)',
        padding: 'var(--ps-space-4) var(--ps-space-5)',
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--ps-space-4)',
        minWidth: 0,
      }}
    >
      <Anel pct={progresso.pct} sem={progresso.sem} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--ps-space-2)' }}>
          <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: COR.suave, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            Publicando agora
          </span>
          <AjudaCampo chave="dev.tv.publicacao_em_curso" rota="/dashboard/dev" alinhar="fim" />
        </div>
        <div style={{ fontSize: 'var(--ps-fs-base)', color: COR.texto, marginTop: 'var(--ps-space-1)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          <a href={`${REPO_URL}/pull/${pr.pr_numero}`} target="_blank" rel="noreferrer" style={{ fontWeight: 800, color: COR.texto }}>#{pr.pr_numero}</a>
          {titulo ? <> · {titulo}</> : null}
        </div>
        <div style={{ fontSize: 'var(--ps-fs-sm)', color: corSem[progresso.sem], marginTop: 'var(--ps-space-1)', fontWeight: 600 }}>
          {progresso.etapa}
        </div>
        <div style={{ fontSize: 'var(--ps-fs-xs)', color: COR.suave, marginTop: 'var(--ps-space-1)' }}>
          {naFila > 1 ? `${naFila} PRs na fila nesta rodada` : 'única na fila agora'}
          {pr.run_url ? <> · <a href={pr.run_url} target="_blank" rel="noreferrer" style={{ color: COR.suave }}>run ↗</a></> : null}
        </div>
      </div>
    </div>
  )
}
