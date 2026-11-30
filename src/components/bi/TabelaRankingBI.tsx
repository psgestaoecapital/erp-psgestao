'use client'
// IND 02 (CEO 30/11) — Kit BI PS: tabela de ranking. Extraída das tabelas ordenáveis do BI Comercial, RD-106
// (tokens --ps-*, sem hex solto, ícones lucide). Dá, de graça: ordenação por coluna, participação %,
// top N com "ver todos", exportar CSV e "?" (AjudaCampo) por coluna. Aditivo, só apresentação.
import { useMemo, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ChevronsUpDown, Download } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

export type ColunaRankingBI<T> = {
  chave: string
  rotulo: string
  ajudaChave?: string
  alinhar?: 'inicio' | 'fim'
  /** valor bruto p/ ordenar e CSV. Padrão: linha[chave] */
  valor?: (linha: T) => string | number | null
  /** célula já formatada. Padrão: o valor bruto */
  formatar?: (linha: T) => ReactNode
  /** coluna ordenável (padrão: true) */
  ordenavel?: boolean
  /** mostra participação % desta coluna (sobre o total da coluna em todos os dados) */
  participacao?: boolean
}

export type TabelaRankingBIProps<T> = {
  colunas: ColunaRankingBI<T>[]
  dados: T[]
  chaveLinha: (linha: T) => string
  titulo?: string
  ajudaChave?: string
  ajudaRota?: string
  /** mostra só os N primeiros, com botão "ver todos" */
  topN?: number
  ordenacaoInicial?: { chave: string; dir: 'asc' | 'desc' }
  /** habilita Exportar CSV; usado no nome do arquivo */
  nomeCSV?: string
  vazio?: string
}

function brutoDe<T>(linha: T, col: ColunaRankingBI<T>): string | number | null {
  if (col.valor) return col.valor(linha)
  const v = (linha as Record<string, unknown>)[col.chave]
  return typeof v === 'number' || typeof v === 'string' ? v : v == null ? null : String(v)
}

export function TabelaRankingBI<T>({
  colunas, dados, chaveLinha, titulo, ajudaChave, ajudaRota, topN, ordenacaoInicial, nomeCSV, vazio = 'Sem dados no período.',
}: TabelaRankingBIProps<T>) {
  const [ord, setOrd] = useState<{ chave: string; dir: 'asc' | 'desc' } | null>(ordenacaoInicial ?? null)
  const [verTodos, setVerTodos] = useState(false)

  // total por coluna (para participação %), sobre TODOS os dados
  const totais = useMemo(() => {
    const t: Record<string, number> = {}
    for (const col of colunas) {
      if (!col.participacao) continue
      t[col.chave] = dados.reduce((s, l) => { const v = brutoDe(l, col); return s + (typeof v === 'number' ? v : 0) }, 0)
    }
    return t
  }, [colunas, dados])

  const ordenados = useMemo(() => {
    if (!ord) return dados
    const col = colunas.find((c) => c.chave === ord.chave)
    if (!col) return dados
    const fator = ord.dir === 'asc' ? 1 : -1
    return [...dados].sort((a, b) => {
      const va = brutoDe(a, col); const vb = brutoDe(b, col)
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * fator
      return String(va ?? '').localeCompare(String(vb ?? ''), 'pt-BR') * fator
    })
  }, [dados, ord, colunas])

  const visiveis = topN && !verTodos ? ordenados.slice(0, topN) : ordenados
  const temMais = !!topN && ordenados.length > topN

  const clicarCabecalho = (col: ColunaRankingBI<T>) => {
    if (col.ordenavel === false) return
    setOrd((o) => o?.chave === col.chave ? { chave: col.chave, dir: o.dir === 'desc' ? 'asc' : 'desc' } : { chave: col.chave, dir: 'desc' })
  }

  const exportarCSV = () => {
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`
    const cab = colunas.map((c) => esc(c.rotulo)).join(';')
    const linhas = ordenados.map((l) => colunas.map((c) => { const v = brutoDe(l, c); return esc(v == null ? '' : String(v)) }).join(';'))
    const csv = '﻿' + [cab, ...linhas].join('\r\n')
    try {
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = `${nomeCSV || 'ranking'}.csv`
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch { /* sem download disponível */ }
  }

  const cabCor = 'var(--ps-texto-suave, #6B5D50)'
  const alinhar = (a?: 'inicio' | 'fim'): 'left' | 'right' => (a === 'fim' ? 'right' : 'left')

  return (
    <div
      style={{
        background: 'var(--ps-superficie, #FFFFFF)',
        border: '1px solid var(--ps-borda, #ECE7E1)',
        borderRadius: 'var(--ps-raio-cartao, 12px)',
        padding: 'var(--ps-space-4, 16px)',
        boxShadow: 'var(--ps-sombra, 0 1px 3px rgba(42,30,22,0.08))',
        minWidth: 0,
      }}
    >
      {(titulo || nomeCSV) ? (
        <div className="flex items-center justify-between" style={{ gap: 'var(--ps-space-2, 8px)', marginBottom: 'var(--ps-space-3, 12px)' }}>
          <div className="flex items-center gap-1" style={{ minWidth: 0 }}>
            {titulo ? (
              <span style={{ fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif', fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)' }}>{titulo}</span>
            ) : null}
            {ajudaChave ? <AjudaCampo chave={ajudaChave} rota={ajudaRota} /> : null}
          </div>
          {nomeCSV ? (
            <button
              type="button" onClick={exportarCSV} aria-label="Exportar CSV" className="inline-flex items-center"
              style={{ gap: 'var(--ps-space-1, 4px)', padding: '5px 10px', minHeight: 32, borderRadius: 'var(--ps-raio-campo, 8px)', border: '1px solid var(--ps-borda, #ECE7E1)', background: 'var(--ps-superficie, #FFFFFF)', color: 'var(--ps-texto, #2A1E16)', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}
            >
              <Download size={14} strokeWidth={2} aria-hidden /> CSV
            </button>
          ) : null}
        </div>
      ) : null}

      {visiveis.length === 0 ? (
        <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: cabCor, margin: 0 }}>{vazio}</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm, 14px)' }}>
            <thead>
              <tr>
                {colunas.map((col) => {
                  const ativo = ord?.chave === col.chave
                  const Icone = !ativo ? ChevronsUpDown : ord?.dir === 'asc' ? ArrowUp : ArrowDown
                  const podeOrdenar = col.ordenavel !== false
                  return (
                    <th key={col.chave} style={{ textAlign: alinhar(col.alinhar), padding: '8px 10px', borderBottom: '1px solid var(--ps-borda, #ECE7E1)', color: cabCor, fontWeight: 600, whiteSpace: 'nowrap' }}>
                      <span className="inline-flex items-center gap-1" style={{ justifyContent: col.alinhar === 'fim' ? 'flex-end' : 'flex-start' }}>
                        {podeOrdenar ? (
                          <button type="button" onClick={() => clicarCabecalho(col)} className="inline-flex items-center gap-1" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', font: 'inherit', padding: 0 }} aria-label={`Ordenar por ${col.rotulo}`}>
                            {col.rotulo}
                            <Icone size={13} strokeWidth={2} aria-hidden style={{ opacity: ativo ? 1 : 0.5 }} />
                          </button>
                        ) : col.rotulo}
                        {col.ajudaChave ? <AjudaCampo chave={col.ajudaChave} rota={ajudaRota} /> : null}
                      </span>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {visiveis.map((linha) => (
                <tr key={chaveLinha(linha)}>
                  {colunas.map((col) => {
                    const bruto = brutoDe(linha, col)
                    const total = col.participacao ? totais[col.chave] : 0
                    const part = col.participacao && total && typeof bruto === 'number' ? (100 * bruto / total) : null
                    return (
                      <td key={col.chave} style={{ textAlign: alinhar(col.alinhar), padding: '8px 10px', borderBottom: '1px solid var(--ps-borda, #ECE7E1)', color: 'var(--ps-texto, #2A1E16)', whiteSpace: 'nowrap' }}>
                        {col.formatar ? col.formatar(linha) : (bruto ?? '—')}
                        {part != null ? <span style={{ color: cabCor, fontSize: 'var(--ps-fs-xs, 12px)', marginLeft: 6 }}>{part.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</span> : null}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {temMais ? (
        <button
          type="button" onClick={() => setVerTodos((v) => !v)}
          style={{ marginTop: 'var(--ps-space-2, 8px)', padding: '5px 10px', minHeight: 32, borderRadius: 'var(--ps-raio-campo, 8px)', border: '1px solid var(--ps-borda, #ECE7E1)', background: 'var(--ps-superficie, #FFFFFF)', color: 'var(--ps-texto, #2A1E16)', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, cursor: 'pointer' }}
        >
          {verTodos ? 'Ver menos' : `Ver todos (${ordenados.length})`}
        </button>
      ) : null}
    </div>
  )
}

export default TabelaRankingBI
