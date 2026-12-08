// Manuais do sistema (CEO 03/12) — o texto mora num .md do repositório (src/content/manuais/<nome>.md); esta peça o
// transforma em blocos e em React, sem HTML cru (nada de dangerouslySetInnerHTML). Cobre o que os manuais usam:
// títulos, parágrafos, **negrito**, *itálico*, `código`, [links](…), listas (numeradas, com marcador e um nível de
// recuo), caixas de seleção "- [ ]" (só leitura), tabelas e linha horizontal. O índice sai dos títulos "##".
import type { CSSProperties, ReactNode } from 'react'

export type Inline = string
export type ItemLista = { texto: Inline; marcado: boolean | null; filhos: ItemLista[] }
export type Bloco =
  | { tipo: 'titulo'; nivel: number; texto: string; id: string }
  | { tipo: 'paragrafo'; texto: Inline }
  | { tipo: 'lista'; ordenada: boolean; itens: ItemLista[] }
  | { tipo: 'tabela'; cabecalho: Inline[]; linhas: Inline[][] }
  | { tipo: 'citacao'; texto: Inline }
  | { tipo: 'linha' }

/** "Tela 1 · Painel de Permutas" → "tela-1-painel-de-permutas" (âncora estável do índice) */
export function slugTitulo(t: string): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[*`_]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'secao'
}

const RE_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const celulas = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())

export function analisarMarkdown(md: string): Bloco[] {
  const linhas = md.replace(/\r\n?/g, '\n').split('\n')
  const blocos: Bloco[] = []
  const ids = new Map<string, number>()
  let i = 0
  while (i < linhas.length) {
    const l = linhas[i]
    if (!l.trim()) { i++; continue }
    const h = l.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/)
    if (h) {
      const base = slugTitulo(h[2]); const n = ids.get(base) ?? 0; ids.set(base, n + 1)
      blocos.push({ tipo: 'titulo', nivel: h[1].length, texto: h[2], id: n ? `${base}-${n + 1}` : base }); i++; continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { blocos.push({ tipo: 'linha' }); i++; continue }
    if (l.trim().startsWith('|') && i + 1 < linhas.length && /^\s*\|?\s*:?-{3,}/.test(linhas[i + 1])) {
      const cabecalho = celulas(l); const corpo: string[][] = []
      i += 2
      while (i < linhas.length && linhas[i].trim().startsWith('|')) { corpo.push(celulas(linhas[i])); i++ }
      blocos.push({ tipo: 'tabela', cabecalho, linhas: corpo }); continue
    }
    if (l.startsWith('>')) {
      const partes: string[] = []
      while (i < linhas.length && linhas[i].startsWith('>')) { partes.push(linhas[i].replace(/^>\s?/, '')); i++ }
      blocos.push({ tipo: 'citacao', texto: partes.join(' ') }); continue
    }
    const it = l.match(RE_ITEM)
    if (it) {
      const ordenada = /\d/.test(it[2])
      const itens: ItemLista[] = []
      while (i < linhas.length) {
        const m = linhas[i].match(RE_ITEM)
        if (!m) {
          // continuação do texto do item (linha recuada sem marcador)
          if (linhas[i].trim() && /^\s{2,}/.test(linhas[i]) && itens.length) {
            const alvo = itens[itens.length - 1].filhos.at(-1) ?? itens[itens.length - 1]
            alvo.texto += ' ' + linhas[i].trim(); i++; continue
          }
          break
        }
        const recuo = m[1].replace(/\t/g, '    ').length
        if (recuo === 0 && /\d/.test(m[2]) !== ordenada) break
        let texto = m[3], marcado: boolean | null = null
        const cx = texto.match(/^\[([ xX])\]\s+(.*)$/)
        if (cx) { marcado = cx[1] !== ' '; texto = cx[2] }
        const item: ItemLista = { texto, marcado, filhos: [] }
        if (recuo >= 2 && itens.length) itens[itens.length - 1].filhos.push(item)
        else itens.push(item)
        i++
      }
      blocos.push({ tipo: 'lista', ordenada, itens }); continue
    }
    const par: string[] = []
    while (i < linhas.length && linhas[i].trim() && !/^(#{1,6})\s/.test(linhas[i]) && !RE_ITEM.test(linhas[i])
      && !linhas[i].trim().startsWith('|') && !linhas[i].startsWith('>')) { par.push(linhas[i].trim()); i++ }
    blocos.push({ tipo: 'paragrafo', texto: par.join(' ') })
  }
  return blocos
}

/** índice do manual: os títulos "##" (seções), na ordem */
export function indiceSecoes(blocos: Bloco[]): { id: string; texto: string }[] {
  return blocos.filter((b): b is Extract<Bloco, { tipo: 'titulo' }> => b.tipo === 'titulo' && b.nivel === 2).map((b) => ({ id: b.id, texto: limparInline(b.texto) }))
}

export const limparInline = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1').replace(/`(.+?)`/g, '$1').replace(/\[(.+?)\]\((.+?)\)/g, '$1')

/** texto em linha → React: **negrito**, *itálico*, `código`, [link](url) — só http(s), âncora "#" ou caminho do sistema "/" */
export function renderInline(s: string, chave = 'i'): ReactNode[] {
  const out: ReactNode[] = []
  const re = /\*\*(.+?)\*\*|\*(.+?)\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g
  let ult = 0, m: RegExpExecArray | null, n = 0
  while ((m = re.exec(s))) {
    if (m.index > ult) out.push(s.slice(ult, m.index))
    const k = `${chave}-${n++}`
    if (m[1] != null) out.push(<strong key={k}>{renderInline(m[1], k)}</strong>)
    else if (m[2] != null) out.push(<em key={k}>{renderInline(m[2], k)}</em>)
    else if (m[3] != null) out.push(<code key={k} style={EST.codigo}>{m[3]}</code>)
    else {
      const href = m[5]
      const seguro = /^(https?:\/\/|#|\/)/.test(href)
      out.push(seguro ? <a key={k} href={href} style={EST.link} {...(href.startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{renderInline(m[4], k)}</a> : <span key={k}>{m[4]}</span>)
    }
    ult = m.index + m[0].length
  }
  if (ult < s.length) out.push(s.slice(ult))
  return out
}

const EST: Record<string, CSSProperties> = {
  codigo: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.92em', background: 'color-mix(in srgb, var(--ps-texto, #2A1E16) 7%, transparent)', borderRadius: 4, padding: '0 4px' },
  link: { color: 'var(--ps-destaque, #C8941A)', textDecoration: 'underline' },
}

function Lista({ itens, ordenada, k }: { itens: ItemLista[]; ordenada: boolean; k: string }) {
  const Tag = ordenada ? 'ol' : 'ul'
  const temCaixa = itens.some((x) => x.marcado != null)
  return (
    <Tag style={{ margin: '0 0 var(--ps-space-3, 12px)', paddingLeft: temCaixa ? 4 : 22, listStyle: temCaixa ? 'none' : undefined, display: 'grid', gap: 'var(--ps-space-1, 4px)' }}>
      {itens.map((it, j) => (
        <li key={`${k}-${j}`} style={{ lineHeight: 1.55 }}>
          {it.marcado != null ? (
            <span style={{ display: 'inline-flex', gap: 8, alignItems: 'flex-start' }}>
              <input type="checkbox" checked={it.marcado} readOnly disabled aria-label="item da lista de conferência" style={{ marginTop: 4, width: 16, height: 16, flexShrink: 0 }} />
              <span>{renderInline(it.texto, `${k}-${j}`)}</span>
            </span>
          ) : renderInline(it.texto, `${k}-${j}`)}
          {it.filhos.length > 0 && <Lista itens={it.filhos} ordenada={false} k={`${k}-${j}f`} />}
        </li>
      ))}
    </Tag>
  )
}

/** o manual renderizado (o "?" não se aplica: é texto de leitura, sem campos) */
/** semIds: cópia de impressão (não repete os ids das seções, que o índice usa para rolar). */
export function MarkdownManual({ blocos, semIds = false }: { blocos: Bloco[]; semIds?: boolean }) {
  return (
    <div className="ps-manual" style={{ color: 'var(--ps-texto, #2A1E16)', fontSize: 'var(--ps-fs-base, 16px)', lineHeight: 1.6 }}>
      {blocos.map((b, i) => {
        const k = `b${i}`
        if (b.tipo === 'titulo') {
          const tam = b.nivel === 1 ? 'var(--ps-fs-xl, 28px)' : b.nivel === 2 ? 'var(--ps-fs-lg, 20px)' : 'var(--ps-fs-base, 16px)'
          const Tag = (`h${Math.min(6, b.nivel + 1)}`) as 'h2'
          return <Tag key={k} id={semIds ? undefined : b.id} style={{ fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif', fontSize: tam, fontWeight: b.nivel <= 2 ? 700 : 600, margin: `${b.nivel <= 2 ? 'var(--ps-space-5, 24px)' : 'var(--ps-space-4, 16px)'} 0 var(--ps-space-2, 8px)`, scrollMarginTop: 16, breakAfter: 'avoid' }}>{renderInline(b.texto, k)}</Tag>
        }
        if (b.tipo === 'paragrafo') return <p key={k} style={{ margin: '0 0 var(--ps-space-3, 12px)' }}>{renderInline(b.texto, k)}</p>
        if (b.tipo === 'citacao') return <blockquote key={k} style={{ margin: '0 0 var(--ps-space-3, 12px)', paddingLeft: 12, borderLeft: '3px solid var(--ps-destaque, #C8941A)', color: 'var(--ps-texto-suave, #6B5D50)' }}>{renderInline(b.texto, k)}</blockquote>
        if (b.tipo === 'linha') return <hr key={k} style={{ border: 0, borderTop: '1px solid var(--ps-borda, #ECE7E1)', margin: 'var(--ps-space-4, 16px) 0' }} />
        if (b.tipo === 'lista') return <Lista key={k} itens={b.itens} ordenada={b.ordenada} k={k} />
        return (
          <div key={k} className="ps-manual-tabela" style={{ overflowX: 'auto', margin: '0 0 var(--ps-space-4, 16px)', border: '1px solid var(--ps-borda, #ECE7E1)', borderRadius: 'var(--ps-raio-cartao, 12px)' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm, 14px)' }}>
              <thead><tr>{b.cabecalho.map((c, j) => <th key={j} style={{ textAlign: 'left', padding: '8px 12px', background: 'color-mix(in srgb, var(--ps-texto, #2A1E16) 5%, transparent)', borderBottom: '1px solid var(--ps-borda, #ECE7E1)', fontWeight: 600, verticalAlign: 'top' }}>{renderInline(c, `${k}h${j}`)}</th>)}</tr></thead>
              <tbody>{b.linhas.map((r, j) => <tr key={j} style={{ breakInside: 'avoid' }}>{r.map((c, x) => <td key={x} style={{ padding: '8px 12px', borderTop: j ? '1px solid var(--ps-borda, #ECE7E1)' : undefined, verticalAlign: 'top' }}>{renderInline(c, `${k}r${j}c${x}`)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        )
      })}
    </div>
  )
}
