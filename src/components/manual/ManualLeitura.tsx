'use client'
// Leitor de manual do produto (CEO 03/12 — Manual de Permutas). Lê o .md pela rota /api/manuais/[slug] (mesmo acesso da
// tela dona) e mostra: índice das seções no topo (links), o manual renderizado (títulos, tabelas, listas, checklists só
// de leitura) e as ações Baixar PDF (impressão do navegador, só o manual, A4 11pt), Baixar Word/Markdown (o .md) e Abrir
// em página inteira. Nenhum texto de manual aqui: o conteúdo vem só do .md (src/content/manuais).
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { Download, ExternalLink, Printer } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { MANUAIS, type SlugManual } from '@/lib/manual/catalogo'
import { MarkdownManual, analisarMarkdown, indiceSecoes } from '@/lib/manual/markdown'
import { lerAreaDaAba, lerUltimaAreaEscolhida } from '@/lib/menu/area-ativa'

const C = {
  texto: 'var(--ps-texto, #2A1E16)',
  suave: 'var(--ps-texto-suave, #6B5D50)',
  borda: 'var(--ps-borda, #ECE7E1)',
  superficie: 'var(--ps-superficie, #FFFFFF)',
  destaque: 'var(--ps-destaque, #C8941A)',
  erro: 'var(--ps-erro, #B3261E)',
}

const botaoAcao: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 'var(--ps-campo-altura, 40px)', paddingInline: 'var(--ps-space-3, 12px)',
  borderRadius: 'var(--ps-raio-botao, 8px)', border: `1px solid ${C.borda}`, background: C.superficie, color: C.texto,
  fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, cursor: 'pointer', textDecoration: 'none', whiteSpace: 'nowrap',
}

// Impressão: some tudo do <body> menos o bloco do manual (portal direto no body), A4, 11pt, linha de tabela não parte.
const CSS_IMPRESSAO = `
[data-manual-impressao]{display:none}
@media print{
  @page{size:A4;margin:16mm 14mm}
  body>*:not([data-manual-impressao]){display:none!important}
  [data-manual-impressao]{display:block!important;font-size:11pt}
  [data-manual-impressao] .ps-manual{font-size:11pt!important;line-height:1.45!important}
  [data-manual-impressao] .ps-manual-tabela{overflow:visible!important;break-inside:auto}
  [data-manual-impressao] tr,[data-manual-impressao] li{break-inside:avoid}
  [data-manual-impressao] h2,[data-manual-impressao] h3,[data-manual-impressao] h4{break-after:avoid}
}`

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string } | { tipo: 'ok'; md: string }

async function buscarManual(slug: SlugManual): Promise<Estado> {
  try {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) return { tipo: 'erro', msg: 'Sua sessão expirou. Entre de novo no sistema e abra o manual outra vez.' }
    const q = new URLSearchParams()
    try {
      const area = lerAreaDaAba() ?? lerUltimaAreaEscolhida(); if (area) q.set('area', area) // área DESTA aba
      const emp = localStorage.getItem('ps_empresa_sel'); if (emp) q.set('empresa', emp) // empresa segue global
    } catch { /* sem storage: a rota decide sem área/empresa */ }
    const r = await fetch(`/api/manuais/${slug}?${q.toString()}`, { headers: { Authorization: `Bearer ${token}` } })
    if (!r.ok) {
      const j = await r.json().catch(() => null) as { mensagem?: string; oQueFazer?: string } | null
      return { tipo: 'erro', msg: j?.mensagem ? `${j.mensagem} ${j.oQueFazer ?? ''}`.trim() : 'Não foi possível abrir o manual agora. Verifique a conexão e tente de novo.' }
    }
    return { tipo: 'ok', md: await r.text() }
  } catch {
    return { tipo: 'erro', msg: 'Não foi possível abrir o manual agora. Verifique a conexão e tente de novo.' }
  }
}

export function ManualLeitura({ slug, paginaInteira = false }: { slug: SlugManual; paginaInteira?: boolean }) {
  const info = MANUAIS[slug]
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' })
  const [montado, setMontado] = useState(false)

  const carregar = useCallback(async () => { setEstado({ tipo: 'carregando' }); setEstado(await buscarManual(slug)) }, [slug])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setMontado(true); void carregar() }, [carregar])

  const blocos = useMemo(() => (estado.tipo === 'ok' ? analisarMarkdown(estado.md) : []), [estado])
  const indice = useMemo(() => indiceSecoes(blocos), [blocos])

  const irPara = (id: string) => {
    const el = document.getElementById(id)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
  const baixarMd = () => {
    if (estado.tipo !== 'ok') return
    const url = URL.createObjectURL(new Blob([estado.md], { type: 'text/markdown;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url; a.download = info.nomeDownload
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  if (estado.tipo === 'carregando') return <p style={{ color: C.suave, fontSize: 'var(--ps-fs-sm, 14px)' }}>Abrindo o manual…</p>
  if (estado.tipo === 'erro') return (
    <div role="alert" style={{ border: `1px solid ${C.borda}`, borderLeft: `3px solid ${C.erro}`, borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-4, 16px)', color: C.texto }}>
      <p style={{ margin: '0 0 var(--ps-space-3, 12px)' }}>{estado.msg}</p>
      <button type="button" onClick={() => void carregar()} style={botaoAcao}>Tentar de novo</button>
    </div>
  )

  return (
    <div data-testid="manual-leitura">
      <style>{CSS_IMPRESSAO}</style>
      {/* ações */}
      <div role="group" aria-label="Ações do manual" style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-2, 8px)', marginBottom: 'var(--ps-space-4, 16px)' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button type="button" onClick={() => window.print()} style={botaoAcao} data-testid="manual-pdf"><Printer size={16} aria-hidden />Baixar PDF</button>
          <AjudaCampo chave="ge.permutas.manual.pdf" />
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button type="button" onClick={baixarMd} style={botaoAcao} data-testid="manual-md"><Download size={16} aria-hidden />Baixar Word/Markdown</button>
          <AjudaCampo chave="ge.permutas.manual.baixar_md" />
        </span>
        {!paginaInteira && <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          <Link href={info.rotaPagina} style={botaoAcao} data-testid="manual-pagina"><ExternalLink size={16} aria-hidden />Abrir em página inteira</Link>
          <AjudaCampo chave="ge.permutas.manual.pagina_inteira" />
        </span>}
      </div>

      {/* índice */}
      {indice.length > 0 && (
        <nav aria-label="Índice do manual" style={{ border: `1px solid ${C.borda}`, borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-3, 12px) var(--ps-space-4, 16px)', marginBottom: 'var(--ps-space-4, 16px)' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, color: C.suave, marginBottom: 'var(--ps-space-2, 8px)' }}>
            Nesta página<AjudaCampo chave="ge.permutas.manual.indice" />
          </div>
          <ol style={{ margin: 0, paddingLeft: 20, columns: paginaInteira ? 2 : 1, columnGap: 32, fontSize: 'var(--ps-fs-sm, 14px)', lineHeight: 1.8 }}>
            {indice.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`} onClick={(e) => { e.preventDefault(); irPara(s.id) }} style={{ color: C.texto, textDecoration: 'underline', textDecorationColor: C.destaque, textUnderlineOffset: 3 }}>{s.texto}</a>
              </li>
            ))}
          </ol>
        </nav>
      )}

      <MarkdownManual blocos={blocos} />

      {/* cópia só para a impressão: fica direto no <body>, então o PDF sai só com o manual, sem menu nem painel */}
      {montado && createPortal(<div data-manual-impressao=""><MarkdownManual blocos={blocos} semIds /></div>, document.body)}
    </div>
  )
}
