'use client'
// PR-2 · Tendências de 30 dias (um cartão por medida) + essenciais por vertical rumo a 95%. Dado: fn_dev_tv_graficos.
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { CardGrafico } from '@/components/comum/CardGrafico'
import { corSerie } from '@/theme/grafico-tema'
import { COR, META_ESSENCIAIS, NOME_VERTICAL, numero, rotuloEixo, type Graficos } from '@/lib/dev/centralTv'
import { DICA, EIXO, GRADE, LEGENDA } from './estiloGrafico'

type Serie = { chave: string; nome: string; valores: (number | null)[]; cor: string; tracejada?: boolean; pontos?: boolean }

const ultimo = (v: (number | null)[]) => {
  for (let i = v.length - 1; i >= 0; i--) if (v[i] != null) return v[i]
  return null
}

function Mini({ titulo, unidade, dias, series, ajuda, testid, meta, altura = 150 }: {
  titulo: string; unidade: string; dias: string[]; series: Serie[]; ajuda: string; testid: string; meta?: number; altura?: number
}) {
  const linhas = dias.map((d, i) => {
    const o: Record<string, string | number | null> = { dia: d }
    for (const s of series) o[s.chave] = s.valores[i] ?? null
    return o
  })
  const atual = series.length === 1 ? ultimo(series[0].valores) : null
  const vazio = series.every((s) => s.valores.every((v) => v == null))
  return (
    <div data-testid={testid} style={{ minWidth: 0 }}>
      <CardGrafico
        titulo={titulo}
        subtitulo={atual != null ? `hoje: ${numero(atual, Number.isInteger(atual) ? 0 : 1)} ${unidade}` : unidade}
        ajudaChave={ajuda}
        altura={altura}
        vazio={vazio}
        mensagemVazio="Sem casos nos últimos 30 dias."
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={linhas} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
            <CartesianGrid {...GRADE} vertical={false} />
            <XAxis dataKey="dia" tickFormatter={rotuloEixo} tick={EIXO} tickLine={false} axisLine={{ stroke: COR.borda }} minTickGap={18} />
            <YAxis tick={EIXO} tickLine={false} axisLine={false} width={40} domain={meta ? [0, 100] : ['auto', 'auto']} />
            <Tooltip {...DICA} labelFormatter={(r) => rotuloEixo(String(r))} />
            {series.length > 1 && <Legend {...LEGENDA} />}
            {meta != null && <ReferenceLine y={meta} stroke={COR.verde} strokeDasharray="6 4" label={{ value: `meta ${meta}%`, fill: COR.suave, fontSize: 11, position: 'insideTopLeft' }} />}
            {series.map((s) => (
              <Line key={s.chave} type="monotone" dataKey={s.chave} name={s.nome} stroke={s.cor} strokeWidth={2} strokeDasharray={s.tracejada ? '5 4' : undefined}
                // série esparsa (dia sem caso = sem ponto): marca os pontos e não inventa curva entre eles
                dot={s.pontos ? { r: 3, fill: s.cor, strokeWidth: 0 } : false} connectNulls={!s.pontos} isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </CardGrafico>
    </div>
  )
}

export function LinhasTrinta({ g }: { g: Graficos }) {
  const l = g.linhas
  const ess = Object.keys(NOME_VERTICAL)
    .filter((k) => l.essenciais_pct[k])
    .map((k, i) => ({ chave: k, nome: NOME_VERTICAL[k], valores: l.essenciais_pct[k], cor: corSerie(i) }))
  return (
    <div data-testid="tv-linhas-30d" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4)' }}>
      <div className="tv-linhas-grade" style={{ display: 'grid', gap: 'var(--ps-space-4)' }}>
        <Mini testid="tv-linha-prontas" titulo="PRs prontas esperando" unidade="no fim do dia" ajuda="dev.tv.linhas" dias={g.dias}
          series={[{ chave: 'v', nome: 'prontas esperando', valores: l.prontas_esperando, cor: corSerie(0) }]} />
        <Mini testid="tv-linha-vermelho" titulo="Main vermelha" unidade="min no dia" ajuda="dev.tv.linhas" dias={g.dias}
          series={[{ chave: 'v', nome: 'min vermelha', valores: l.min_vermelho, cor: COR.vermelho }]} />
        <Mini testid="tv-linha-ciclo" titulo="Tempo de ciclo" unidade="h (mediana, aberta → publicada)" ajuda="dev.tv.linhas" dias={g.dias}
          series={[{ chave: 'v', nome: 'ciclo (h)', valores: l.ciclo_h, cor: corSerie(1) }]} />
        <Mini testid="tv-linha-decisao" titulo="Tempo de decisão" unidade="h (mediana por dia)" ajuda="dev.tv.linhas" dias={g.dias}
          series={[
            { chave: 'rev', nome: 'revisor', valores: l.decisao_revisor_h, cor: corSerie(2), pontos: true },
            { chave: 'soc', nome: 'sócios', valores: l.decisao_socios_h, cor: corSerie(3), pontos: true },
            { chave: 'nuc', nome: 'OK de núcleo', valores: l.decisao_nucleo_h, cor: corSerie(4), tracejada: true, pontos: true },
          ]} />
        <Mini testid="tv-linha-retrabalho" titulo="Retrabalho" unidade="% das publicadas com AJUSTE" ajuda="dev.tv.linhas" dias={g.dias}
          series={[{ chave: 'v', nome: '% com ajuste', valores: l.retrabalho_pct, cor: corSerie(5) }]} />
      </div>
      <Mini testid="tv-linha-essenciais" titulo="Essenciais por vertical rumo a 95%" unidade="% de essenciais atendidos" ajuda="dev.tv.essenciais"
        dias={g.dias} series={ess} meta={META_ESSENCIAIS} altura={240} />
    </div>
  )
}
