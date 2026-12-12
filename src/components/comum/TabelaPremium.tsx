'use client'
// RD-106 (CEO 28/11) — Kit premium PS: a tabela do padrão. Consome SÓ os tokens --ps-*. Dá, de graça:
//  • cabeçalho fixo (sticky) e "?" (AjudaCampo, RD-95) SÓ no cabeçalho da coluna;
//  • 1–2 ações à vista por linha e o resto no menu "⋯" (nunca botões soltos demais);
//  • seleção em lote (cabeçalho marca/desmarca tudo) e botão exportar;
//  • estados de carregamento e vazio.
// Nunca mostra código sozinho ("1.01"): use a coluna com nome + código juntos ao montar `colunas`.
// Aditivo, sem consumidor ainda (o retrofit tela a tela adota). Não muda semáforo nem documentos cliente-facing.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Download, MoreHorizontal } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

export type ColunaTabela<T> = {
  chave: string
  titulo: string
  /** chave do "?" (RD-95) — precisa existir em erp_ajuda_campo. Fica SÓ no cabeçalho da coluna. */
  ajudaChave?: string
  alinhar?: 'inicio' | 'fim' | 'centro'
  /** conteúdo da célula (já formatado; nunca código cru sozinho) */
  render: (linha: T) => ReactNode
  larguraMin?: number
}

export type AcaoLinha<T> = {
  rotulo: string
  onClick: (linha: T) => void
  icone?: ReactNode
  destrutiva?: boolean
  /** esconde a ação para certas linhas */
  oculta?: (linha: T) => boolean
}

export type TabelaPremiumProps<T> = {
  colunas: ColunaTabela<T>[]
  linhas: T[]
  chaveLinha: (linha: T) => string
  /** até 2 ações à vista por linha */
  acoesPrimarias?: AcaoLinha<T>[]
  /** ações extras no menu "⋯" da linha */
  acoesSecundarias?: AcaoLinha<T>[]
  /** liga a seleção em lote (coluna de checkbox) */
  selecionaveis?: boolean
  selecionadas?: Set<string>
  aoSelecionar?: (sel: Set<string>) => void
  /** mostra o botão Exportar no topo da tabela */
  aoExportar?: () => void
  carregando?: boolean
  vazio?: ReactNode
}

const alinhamento = { inicio: 'left', fim: 'right', centro: 'center' } as const

export function TabelaPremium<T>({
  colunas,
  linhas,
  chaveLinha,
  acoesPrimarias = [],
  acoesSecundarias = [],
  selecionaveis,
  selecionadas,
  aoSelecionar,
  aoExportar,
  carregando,
  vazio,
}: TabelaPremiumProps<T>) {
  const sel = selecionadas ?? new Set<string>()
  const temAcoes = acoesPrimarias.length > 0 || acoesSecundarias.length > 0
  const visiveis = acoesPrimarias.slice(0, 2)

  const chavesPagina = linhas.map(chaveLinha)
  const todasMarcadas = chavesPagina.length > 0 && chavesPagina.every((k) => sel.has(k))
  const algumaMarcada = chavesPagina.some((k) => sel.has(k))

  function alternarTodas() {
    if (!aoSelecionar) return
    const nova = new Set(sel)
    if (todasMarcadas) chavesPagina.forEach((k) => nova.delete(k))
    else chavesPagina.forEach((k) => nova.add(k))
    aoSelecionar(nova)
  }
  function alternarUma(k: string) {
    if (!aoSelecionar) return
    const nova = new Set(sel)
    if (nova.has(k)) nova.delete(k)
    else nova.add(k)
    aoSelecionar(nova)
  }

  const bordaCelula = '1px solid var(--ps-borda, #ECE7E1)'
  const textoCabecalho = {
    fontSize: 'var(--ps-fs-xs, 12px)',
    fontWeight: 600,
    textTransform: 'uppercase' as const,
    letterSpacing: '0.04em',
    color: 'var(--ps-texto-suave, #6B5D50)',
  }

  return (
    <div
      style={{
        background: 'var(--ps-superficie, #FFFFFF)',
        border: bordaCelula,
        borderRadius: 'var(--ps-raio-cartao, 12px)',
        overflow: 'hidden',
      }}
    >
      {(aoExportar || (selecionaveis && algumaMarcada)) ? (
        <div
          className="flex items-center justify-between gap-3"
          style={{ padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)', borderBottom: bordaCelula }}
        >
          <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)' }}>
            {selecionaveis && algumaMarcada ? `${chavesPagina.filter((k) => sel.has(k)).length} selecionado(s)` : ''}
          </span>
          {aoExportar ? (
            <button
              type="button"
              onClick={aoExportar}
              className="inline-flex items-center"
              style={{
                gap: 'var(--ps-space-2, 8px)',
                height: 'var(--ps-campo-altura, 40px)',
                paddingInline: 'var(--ps-space-3, 12px)',
                borderRadius: 'var(--ps-raio-botao, 8px)',
                border: bordaCelula,
                background: 'var(--ps-superficie, #FFFFFF)',
                color: 'var(--ps-texto, #2A1E16)',
                fontSize: 'var(--ps-fs-sm, 14px)',
                fontWeight: 600,
              }}
            >
              <Download size={16} strokeWidth={1.75} aria-hidden />
              Exportar
            </button>
          ) : null}
        </div>
      ) : null}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 0 }}>
          <thead>
            <tr>
              {selecionaveis ? (
                <th style={{ position: 'sticky', top: 0, background: 'var(--ps-superficie, #FFFFFF)', padding: 'var(--ps-space-3, 12px)', borderBottom: bordaCelula, width: 44 }}>
                  <input
                    type="checkbox"
                    aria-label="Selecionar todas"
                    checked={todasMarcadas}
                    ref={(el) => { if (el) el.indeterminate = algumaMarcada && !todasMarcadas }}
                    onChange={alternarTodas}
                  />
                </th>
              ) : null}
              {colunas.map((c) => (
                <th
                  key={c.chave}
                  style={{
                    position: 'sticky',
                    top: 0,
                    background: 'var(--ps-superficie, #FFFFFF)',
                    textAlign: alinhamento[c.alinhar ?? 'inicio'],
                    padding: 'var(--ps-space-3, 12px)',
                    borderBottom: bordaCelula,
                    minWidth: c.larguraMin,
                    whiteSpace: 'nowrap',
                    ...textoCabecalho,
                  }}
                >
                  <span className="inline-flex items-center gap-1" style={{ justifyContent: c.alinhar === 'fim' ? 'flex-end' : undefined }}>
                    {c.titulo}
                    {c.ajudaChave ? <AjudaCampo chave={c.ajudaChave} /> : null}
                  </span>
                </th>
              ))}
              {temAcoes ? (
                <th style={{ position: 'sticky', top: 0, background: 'var(--ps-superficie, #FFFFFF)', padding: 'var(--ps-space-3, 12px)', borderBottom: bordaCelula, width: 1 }} aria-label="Ações" />
              ) : null}
            </tr>
          </thead>
          <tbody>
            {carregando ? (
              <tr>
                <td colSpan={colunas.length + (selecionaveis ? 1 : 0) + (temAcoes ? 1 : 0)} style={{ padding: 'var(--ps-space-5, 24px)' }}>
                  <span aria-hidden style={{ display: 'block', height: 'var(--ps-fs-base, 16px)', borderRadius: 'var(--ps-raio-campo, 8px)', background: 'var(--ps-borda, #ECE7E1)', opacity: 0.5 }} />
                </td>
              </tr>
            ) : linhas.length === 0 ? (
              <tr>
                <td
                  colSpan={colunas.length + (selecionaveis ? 1 : 0) + (temAcoes ? 1 : 0)}
                  style={{ padding: 'var(--ps-space-6, 32px)', textAlign: 'center', fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)' }}
                >
                  {vazio ?? 'Nada para mostrar.'}
                </td>
              </tr>
            ) : (
              linhas.map((linha) => {
                const k = chaveLinha(linha)
                return (
                  <tr key={k} style={{ borderBottom: bordaCelula }}>
                    {selecionaveis ? (
                      <td style={{ padding: 'var(--ps-space-3, 12px)' }}>
                        <input type="checkbox" aria-label="Selecionar linha" checked={sel.has(k)} onChange={() => alternarUma(k)} />
                      </td>
                    ) : null}
                    {colunas.map((c) => (
                      <td
                        key={c.chave}
                        style={{
                          textAlign: alinhamento[c.alinhar ?? 'inicio'],
                          padding: 'var(--ps-space-3, 12px)',
                          fontSize: 'var(--ps-fs-sm, 14px)',
                          color: 'var(--ps-texto, #2A1E16)',
                          minWidth: c.larguraMin,
                        }}
                      >
                        {c.render(linha)}
                      </td>
                    ))}
                    {temAcoes ? (
                      <td style={{ padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)', whiteSpace: 'nowrap', textAlign: 'right' }}>
                        <LinhaAcoes linha={linha} visiveis={visiveis} secundarias={acoesSecundarias} />
                      </td>
                    ) : null}
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function LinhaAcoes<T>({ linha, visiveis, secundarias }: { linha: T; visiveis: AcaoLinha<T>[]; secundarias: AcaoLinha<T>[] }) {
  const prim = visiveis.filter((a) => !a.oculta?.(linha))
  const sec = secundarias.filter((a) => !a.oculta?.(linha))
  return (
    <span className="inline-flex items-center justify-end" style={{ gap: 'var(--ps-space-1, 4px)' }}>
      {prim.map((a, i) => (
        <button
          key={i}
          type="button"
          onClick={() => a.onClick(linha)}
          className="inline-flex items-center"
          style={{
            gap: 'var(--ps-space-1, 4px)',
            height: 'var(--ps-campo-altura, 40px)',
            paddingInline: 'var(--ps-space-2, 8px)',
            borderRadius: 'var(--ps-raio-botao, 8px)',
            border: '1px solid var(--ps-moldura, var(--ps-borda, #ECE7E1))',
            background: 'var(--ps-superficie, #FFFFFF)',
            color: a.destrutiva ? 'var(--ps-vermelho, #F87171)' : 'var(--ps-texto, #2A1E16)',
            fontSize: 'var(--ps-fs-sm, 14px)',
          }}
        >
          {a.icone}
          {a.rotulo}
        </button>
      ))}
      {sec.length > 0 ? <MenuLinha linha={linha} acoes={sec} /> : null}
    </span>
  )
}

function MenuLinha<T>({ linha, acoes }: { linha: T; acoes: AcaoLinha<T>[] }) {
  const [aberto, setAberto] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!aberto) return
    const fora = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false)
    }
    document.addEventListener('mousedown', fora)
    return () => document.removeEventListener('mousedown', fora)
  }, [aberto])
  return (
    <div ref={ref} className="relative inline-flex">
      <button
        type="button"
        aria-label="Mais ações"
        aria-haspopup="menu"
        aria-expanded={aberto}
        onClick={() => setAberto((v) => !v)}
        style={{
          height: 'var(--ps-campo-altura, 40px)',
          width: 'var(--ps-campo-altura, 40px)',
          borderRadius: 'var(--ps-raio-botao, 8px)',
          border: '1px solid var(--ps-moldura, var(--ps-borda, #ECE7E1))',
          background: 'var(--ps-superficie, #FFFFFF)',
          color: 'var(--ps-texto, #2A1E16)',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <MoreHorizontal size={18} strokeWidth={1.75} />
      </button>
      {aberto ? (
        <div
          role="menu"
          style={{
            position: 'absolute',
            right: 0,
            top: 'calc(var(--ps-campo-altura, 40px) + var(--ps-space-1, 4px))',
            minWidth: 200,
            background: 'var(--ps-superficie, #FFFFFF)',
            border: '1px solid var(--ps-moldura, var(--ps-borda, #ECE7E1))',
            borderRadius: 'var(--ps-raio-cartao, 12px)',
            boxShadow: 'var(--ps-sombra, 0 1px 3px rgba(42,30,22,0.08))',
            padding: 'var(--ps-space-1, 4px)',
            zIndex: 50,
          }}
        >
          {acoes.map((a, i) => (
            <button
              key={i}
              type="button"
              role="menuitem"
              onClick={() => { setAberto(false); a.onClick(linha) }}
              style={{
                width: '100%',
                textAlign: 'left',
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--ps-space-2, 8px)',
                padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)',
                borderRadius: 'var(--ps-raio-campo, 8px)',
                fontSize: 'var(--ps-fs-sm, 14px)',
                color: a.destrutiva ? 'var(--ps-vermelho, #F87171)' : 'var(--ps-texto, #2A1E16)',
                background: 'transparent',
              }}
            >
              {a.icone}
              {a.rotulo}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export default TabelaPremium
