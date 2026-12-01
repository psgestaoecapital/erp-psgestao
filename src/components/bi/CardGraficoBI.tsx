'use client'
// IND 02 (CEO 30/11) — Kit BI PS: gráfico pronto (barras, linha, pizza, dispersão) sobre o casco comum/CardGrafico.
// RD-106: cores SÓ por token (corSerie → --ps-grafico-1..8), nunca hex solto; legenda e "?" (AjudaCampo) no casco.
// O BI só declara tipo + dados + séries; o kit desenha. Aditivo, só apresentação.
import { type ReactNode } from 'react'
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart,
  ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from 'recharts'
import { CardGrafico } from '@/components/comum/CardGrafico'
import { corSerie } from '@/theme/grafico-tema'

export type TipoGraficoBI = 'barra' | 'linha' | 'pizza' | 'dispersao'

export type SerieBI = {
  /** chave do valor no objeto de dados */
  chave: string
  /** rótulo na legenda */
  rotulo: string
}

export type CardGraficoBIProps = {
  titulo: string
  subtitulo?: string
  ajudaChave?: string
  tipo: TipoGraficoBI
  dados: Record<string, string | number | null>[]
  /** chave do eixo X / nome das fatias (pizza) */
  chaveX: string
  /** séries numéricas; na pizza e dispersão usa a primeira */
  series: SerieBI[]
  /** dispersão: chave do tamanho da bolha (opcional) */
  chaveZ?: string
  altura?: number
  acaoDireita?: ReactNode
  carregando?: boolean
  legenda?: boolean
}

const eixoEstilo = { fontSize: 12, fill: 'var(--ps-texto-suave, #6B5D50)' }

export function CardGraficoBI({
  titulo, subtitulo, ajudaChave, tipo, dados, chaveX, series, chaveZ,
  altura = 280, acaoDireita, carregando, legenda = true,
}: CardGraficoBIProps) {
  const vazio = !carregando && (!dados || dados.length === 0 || series.length === 0)

  const grid = <CartesianGrid strokeDasharray="3 3" stroke="var(--ps-borda, #ECE7E1)" />
  const eixoX = <XAxis dataKey={chaveX} tick={eixoEstilo} tickLine={false} axisLine={{ stroke: 'var(--ps-borda, #ECE7E1)' }} />
  const eixoY = <YAxis tick={eixoEstilo} tickLine={false} axisLine={{ stroke: 'var(--ps-borda, #ECE7E1)' }} width={64} />
  const tooltip = <Tooltip contentStyle={{ fontSize: 13, borderRadius: 8, border: '1px solid var(--ps-borda, #ECE7E1)' }} />
  const leg = legenda ? <Legend wrapperStyle={{ fontSize: 12 }} /> : null

  return (
    <CardGrafico titulo={titulo} subtitulo={subtitulo} ajudaChave={ajudaChave} altura={altura} acaoDireita={acaoDireita} carregando={carregando} vazio={vazio}>
      <ResponsiveContainer width="100%" height="100%">
        {tipo === 'barra' ? (
          <BarChart data={dados} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            {grid}{eixoX}{eixoY}{tooltip}{leg}
            {series.map((s, i) => <Bar key={s.chave} dataKey={s.chave} name={s.rotulo} fill={corSerie(i)} radius={[4, 4, 0, 0]} />)}
          </BarChart>
        ) : tipo === 'linha' ? (
          <LineChart data={dados} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            {grid}{eixoX}{eixoY}{tooltip}{leg}
            {series.map((s, i) => <Line key={s.chave} type="monotone" dataKey={s.chave} name={s.rotulo} stroke={corSerie(i)} strokeWidth={2} dot={false} />)}
          </LineChart>
        ) : tipo === 'pizza' ? (
          <PieChart>
            {tooltip}{leg}
            <Pie data={dados} dataKey={series[0]?.chave} nameKey={chaveX} cx="50%" cy="50%" outerRadius="80%" innerRadius="55%">
              {dados.map((_, i) => <Cell key={i} fill={corSerie(i)} />)}
            </Pie>
          </PieChart>
        ) : (
          <ScatterChart margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            {grid}
            <XAxis type="number" dataKey={chaveX} tick={eixoEstilo} tickLine={false} axisLine={{ stroke: 'var(--ps-borda, #ECE7E1)' }} />
            <YAxis type="number" dataKey={series[0]?.chave} tick={eixoEstilo} tickLine={false} axisLine={{ stroke: 'var(--ps-borda, #ECE7E1)' }} width={64} />
            {tooltip}{leg}
            <Scatter name={series[0]?.rotulo ?? ''} data={dados} fill={corSerie(0)} {...(chaveZ ? { dataKey: chaveZ } : {})} />
          </ScatterChart>
        )}
      </ResponsiveContainer>
    </CardGrafico>
  )
}

export default CardGraficoBI
