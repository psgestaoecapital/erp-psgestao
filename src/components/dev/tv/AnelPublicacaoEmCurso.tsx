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
import { cabecaEmCurso, loteEmCurso, medianaPublicacaoMin, previsaoPublicacao, type EmCurso, type EsteiraEstado, type LoteEmCurso, type Previsao, type SemaforoEsteira } from '@/lib/dev/esteiraEmCurso'

const ATUALIZA_MS = 30_000
const REPO_URL = 'https://github.com/psgestaoecapital/erp-psgestao'
const corSem: Record<SemaforoEsteira, string> = { verde: COR.verde, amarelo: COR.amarelo, vermelho: COR.vermelho }

// anel SVG: raio e perímetro parametrizáveis; o preenchimento é a fração do perímetro escondida pelo dashoffset.
// r=34 → anel da CABEÇA (PR em curso); r=22 → anel compacto do LOTE (várias PRs na rodada).
function Anel({ pct, sem, r = 34, largura = 8 }: { pct: number; sem: SemaforoEsteira; r?: number; largura?: number }) {
  const perim = 2 * Math.PI * r
  const lado = (r + largura) * 2
  const frac = Math.max(0, Math.min(100, pct)) / 100
  const fonte = r >= 30 ? 'var(--ps-fs-base)' : 'var(--ps-fs-sm)'
  return (
    <svg width={lado} height={lado} viewBox={`0 0 ${lado} ${lado}`} role="img" aria-label={`avanço ${pct}%`} style={{ flex: '0 0 auto' }}>
      <circle cx={lado / 2} cy={lado / 2} r={r} fill="none" stroke={COR.borda} strokeWidth={largura} />
      <circle
        cx={lado / 2} cy={lado / 2} r={r} fill="none" stroke={corSem[sem]} strokeWidth={largura} strokeLinecap="round"
        strokeDasharray={perim} strokeDashoffset={perim * (1 - frac)}
        transform={`rotate(-90 ${lado / 2} ${lado / 2})`}
        style={{ transition: 'stroke-dashoffset .6s ease, stroke .3s ease' }}
      />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle"
        style={{ fontFamily: 'var(--ps-font-title), system-ui, sans-serif', fontSize: fonte, fontWeight: 800, fill: COR.texto, fontVariantNumeric: 'tabular-nums' }}>
        {pct}%
      </text>
    </svg>
  )
}

// Mediana REAL das últimas 24 h: tempo 'pronta' → 'publicada' por PR publicada no período (erp_dev_entrega).
async function medianaUltimas24h(): Promise<number | null> {
  const desde = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const pub = await supabase.from('erp_dev_entrega').select('pr_numero,ocorrido_em').eq('evento', 'publicada').gte('ocorrido_em', desde).limit(500)
  if (pub.error || !pub.data?.length) return null
  const tPub = new Map<number, number>() // menor 'publicada' por PR
  for (const r of pub.data as { pr_numero: number; ocorrido_em: string }[]) {
    const ms = Date.parse(r.ocorrido_em)
    if (!tPub.has(r.pr_numero) || ms < (tPub.get(r.pr_numero) as number)) tPub.set(r.pr_numero, ms)
  }
  const prs = [...tPub.keys()]
  const pr = await supabase.from('erp_dev_entrega').select('pr_numero,ocorrido_em').eq('evento', 'pronta').in('pr_numero', prs).limit(1000)
  if (pr.error) return null
  const tPronta = new Map<number, number>() // maior 'pronta' por PR (antes da publicação)
  for (const r of (pr.data ?? []) as { pr_numero: number; ocorrido_em: string }[]) {
    const ms = Date.parse(r.ocorrido_em)
    if (ms < (tPub.get(r.pr_numero) as number) && (!tPronta.has(r.pr_numero) || ms > (tPronta.get(r.pr_numero) as number))) tPronta.set(r.pr_numero, ms)
  }
  const dur: number[] = []
  for (const [n, pubMs] of tPub) { const p = tPronta.get(n); if (p != null) dur.push((pubMs - p) / 60000) }
  return medianaPublicacaoMin(dur)
}

export function AnelPublicacaoEmCurso() {
  const [curso, setCurso] = useState<EmCurso>(null)
  const [lote, setLote] = useState<LoteEmCurso>(null)
  const [titulo, setTitulo] = useState<string | null>(null)
  const [previsao, setPrevisao] = useState<Previsao | null>(null)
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
    if (error) { setCurso(null); setLote(null); return }
    const c = cabecaEmCurso((data ?? []) as EsteiraEstado[], ordem)
    setCurso(c)
    setLote(loteEmCurso((data ?? []) as EsteiraEstado[], ordem))
    if (c) {
      const t = await supabase.from('erp_dev_entrega').select('titulo').eq('pr_numero', c.pr.pr_numero).order('ocorrido_em', { ascending: false }).limit(1).maybeSingle()
      setTitulo(!t.error ? ((t.data as { titulo?: string | null } | null)?.titulo ?? null) : null)
      // previsão: mediana real das últimas 24 h × tempo decorrido desde que a PR em curso ficou pronta
      const prontaC = await supabase.from('erp_dev_entrega').select('ocorrido_em').eq('pr_numero', c.pr.pr_numero).eq('evento', 'pronta').order('ocorrido_em', { ascending: false }).limit(1).maybeSingle()
      const tPronta = !prontaC.error ? Date.parse((prontaC.data as { ocorrido_em?: string } | null)?.ocorrido_em ?? '') : NaN
      const decorridoMin = Number.isFinite(tPronta) ? (Date.now() - tPronta) / 60000 : NaN
      setPrevisao(previsaoPublicacao(decorridoMin, await medianaUltimas24h()))
    } else {
      setTitulo(null)
      setPrevisao(null)
    }
  }, [])

  useEffect(() => {
    void carregar()
    const i = setInterval(() => { if (typeof document === 'undefined' || document.visibilityState === 'visible') void carregar() }, ATUALIZA_MS)
    return () => clearInterval(i)
  }, [carregar])

  // Sem publicação em curso (ou ainda carregando) → o anel some; o card fica como "última publicada há".
  if (!pronto || !curso) return null
  const { pr, progresso } = curso
  // Acima de 2× a mediana das últimas 24 h, o anel vira âmbar ("demorando mais que o normal") — sem baixar de vermelho.
  const sem: SemaforoEsteira = previsao?.demorando && progresso.sem === 'verde' ? 'amarelo' : progresso.sem

  return (
    <div
      data-testid="tv-anel-em-curso"
      data-pct={progresso.pct}
      data-sem={sem}
      data-restante-min={previsao ? previsao.restanteMin : ''}
      data-demorando={previsao?.demorando ? '1' : '0'}
      data-lote-qtd={lote ? lote.qtd : ''}
      data-lote-pct={lote ? lote.pctMedio : ''}
      style={{
        background: COR.superficie,
        border: `2px solid ${corSem[sem]}`,
        borderRadius: 'var(--ps-raio-cartao)',
        boxShadow: 'var(--ps-sombra)',
        padding: 'var(--ps-space-4) var(--ps-space-5)',
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--ps-space-4)',
        minWidth: 0,
      }}
    >
      <Anel pct={progresso.pct} sem={sem} />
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
        <div style={{ fontSize: 'var(--ps-fs-sm)', color: corSem[sem], marginTop: 'var(--ps-space-1)', fontWeight: 600 }}>
          {progresso.etapa}
        </div>
        {previsao ? (
          <div style={{ fontSize: 'var(--ps-fs-sm)', color: previsao.demorando ? COR.amarelo : COR.texto, marginTop: 'var(--ps-space-1)', fontWeight: 600 }}>
            {previsao.demorando
              ? `demorando mais que o normal (mediana ~${previsao.medianaMin} min)`
              : previsao.restanteMin > 0
                ? `faltam ~${previsao.restanteMin} min`
                : 'concluindo…'}
          </div>
        ) : null}
        {lote ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2)', marginTop: 'var(--ps-space-2)' }}>
            <Anel pct={lote.pctMedio} sem={lote.sem} r={22} largura={6} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: COR.texto }}>
                {lote.qtd} {lote.qtd === 1 ? 'PR' : 'PRs'} no lote desta rodada
                {lote.total > lote.qtd ? <span style={{ fontWeight: 400, color: COR.suave }}> · de {lote.total} na fila</span> : null}
              </div>
              <div style={{ fontSize: 'var(--ps-fs-xs)', color: COR.suave, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {lote.prs.slice(0, 5).map((n) => `#${n}`).join(' · ')}{lote.prs.length > 5 ? ` +${lote.prs.length - 5}` : ''}
                {pr.run_url ? <> · <a href={pr.run_url} target="_blank" rel="noreferrer" style={{ color: COR.suave }}>run ↗</a></> : null}
              </div>
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 'var(--ps-fs-xs)', color: COR.suave, marginTop: 'var(--ps-space-1)' }}>
            única na fila agora
            {pr.run_url ? <> · <a href={pr.run_url} target="_blank" rel="noreferrer" style={{ color: COR.suave }}>run ↗</a></> : null}
          </div>
        )}
      </div>
    </div>
  )
}
