'use client'
// PR-2 · Publicações: barras empilhadas por VERTICAL (CEO 06/12) + linha abertas × publicadas, 24 h · 7 d · 30 d · 90 d (padrão 30 d).
// Dado: fn_dev_tv_publicacoes (só leitura; classifica cada PR por fn_dev_vertical_da_pr). Cores das séries: --ps-grafico-N (corSerie), nunca hex.
import { useMemo } from 'react'
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { CardGrafico } from '@/components/comum/CardGrafico'
import { corSerie } from '@/theme/grafico-tema'
import { COR, JANELAS_PUB, empilharVertical, numero, rotuloEixo, type JanelaPub, type Publicacoes } from '@/lib/dev/centralTv'
import { DICA, EIXO, GRADE, LEGENDA } from './estiloGrafico'

export function GraficoPublicacoes({
  dados, janela, onJanela, carregando,
}: { dados: Publicacoes | null; janela: JanelaPub; onJanela: (j: JanelaPub) => void; carregando: boolean }) {
  const emp = useMemo(() => (dados ? empilharVertical(dados) : null), [dados])
  const seletor = (
    <div role="group" aria-label="Período das publicações" style={{ display: 'flex', gap: 4 }}>
      {JANELAS_PUB.map((j) => (
        <button
          key={j.id}
          type="button"
          data-testid={`tv-pub-janela-${j.id}`}
          aria-pressed={janela === j.id}
          onClick={() => onJanela(j.id)}
          style={{
            padding: '4px 10px', borderRadius: 'var(--ps-raio-campo)', fontSize: 'var(--ps-fs-sm)', cursor: 'pointer',
            border: `1px solid ${janela === j.id ? COR.destaque : COR.borda}`,
            background: janela === j.id ? COR.destaque : 'transparent',
            color: janela === j.id ? COR.superficie : COR.texto, fontWeight: janela === j.id ? 700 : 500,
          }}
        >
          {j.rotulo}
        </button>
      ))}
    </div>
  )
  const sub = dados
    ? `${numero(dados.total_publicadas)} publicadas · ${numero(dados.total_abertas)} abertas · ${dados.por_hora ? 'por hora' : 'por dia'}`
    : undefined
  return (
    <div data-testid="tv-grafico-publicacoes">
      <CardGrafico
        titulo="Publicações por vertical"
        subtitulo={sub}
        ajudaChave="dev.tv.publicacoes"
        acaoDireita={seletor}
        altura={300}
        carregando={carregando && !dados}
        vazio={!!dados && dados.serie.every((s) => !s.publicadas && !s.abertas)}
      >
        {emp && (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={emp.linhas} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid {...GRADE} vertical={false} />
              <XAxis dataKey="rotulo" tickFormatter={rotuloEixo} tick={EIXO} tickLine={false} axisLine={{ stroke: COR.borda }} minTickGap={12} />
              <YAxis tick={EIXO} tickLine={false} axisLine={false} allowDecimals={false} width={40} />
              <Tooltip {...DICA} labelFormatter={(r) => rotuloEixo(String(r))} />
              <Legend {...LEGENDA} />
              {emp.series.map((s, i) => (
                <Bar key={s.chave} dataKey={s.chave} name={s.nome} stackId="pub" fill={s.chave === '__outros' ? COR.suave : corSerie(i)} isAnimationActive={false} />
              ))}
              <Line type="monotone" dataKey="abertas" name="abertas" stroke={COR.texto} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="publicadas" name="publicadas (total)" stroke={COR.destaque} strokeWidth={2} dot={false} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </CardGrafico>
    </div>
  )
}
