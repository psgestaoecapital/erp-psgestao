'use client'
// Central ao vivo (modo TV) — faixa de ação. SÓ aparece quando há pendência.
//  • "Espera você": MERGE AUTORIZADO pronto para colar, PR para fechar, PR reservada ao CEO e documento mestre para aprovar.
//  • "Espera os sócios": PRs da bandeja + pedidos de OK abertos, com a marca do que o Eng. Chefe já AUTORIZOU ou
//    DEVOLVEU para ajuste (erp_contexto_projeto categoria 'decisao'), para ninguém aprovar duas vezes.
// Nenhuma escrita: copiar o texto da autorização usa só a área de transferência do navegador.
import { useState } from 'react'
import { Check, Copy, FileText, GitMerge, GitPullRequestClosed, Hand, Users } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { COR, diaHora, temAcaoSocios, temAcaoVoce, textoMergeAutorizado, type Acao } from '@/lib/dev/centralTv'

const MAX_LINHAS = 6

function Selo({ marca }: { marca: 'autorizado' | 'ajuste' | 'recusado' | null }) {
  if (!marca) return null
  const cor = marca === 'autorizado' ? COR.verde : marca === 'ajuste' ? COR.amarelo : COR.vermelho
  const txt = marca === 'autorizado' ? 'MERGE AUTORIZADO' : marca === 'ajuste' ? 'DEVOLVIDA P/ AJUSTE' : 'RECUSADA'
  return (
    <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, border: `1px solid ${cor}`, color: COR.texto, borderRadius: 999, padding: '1px var(--ps-space-2)', whiteSpace: 'nowrap' }}>
      <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 999, background: cor, marginRight: 4 }} />
      {txt}
    </span>
  )
}

function Linha({ children }: { children: React.ReactNode }) {
  return (
    <li style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2)', padding: 'var(--ps-space-1) 0', borderTop: `1px dashed ${COR.borda}`, fontSize: 'var(--ps-fs-sm)', color: COR.texto, minWidth: 0 }}>
      {children}
    </li>
  )
}

function Bloco({ icone, titulo, qtd, children }: { icone: React.ReactNode; titulo: string; qtd: number; children: React.ReactNode }) {
  if (qtd === 0) return null
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2)', fontWeight: 700, color: COR.texto, fontSize: 'var(--ps-fs-sm)', marginTop: 'var(--ps-space-2)' }}>
        <span style={{ color: COR.destaque, display: 'inline-flex' }}>{icone}</span>
        {titulo}
        <span style={{ marginLeft: 'auto', fontFamily: 'var(--ps-font-title), system-ui, sans-serif', fontSize: 'var(--ps-fs-lg)' }}>{qtd}</span>
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{children}</ul>
    </div>
  )
}

const tituloCurto = (t: string | null | undefined) => (t ?? 'sem título').replace(/^(MERGE AUTORIZADO|AUTORIZADA)\s*#\d+\s*[—-]\s*/i, '')

export function FaixaAcao({ acao }: { acao: Acao }) {
  const [copiado, setCopiado] = useState<number | null>(null)
  const voce = temAcaoVoce(acao)
  const socios = temAcaoSocios(acao)
  if (!voce && !socios) return null

  async function copiar(pr: number, patch: string | null | undefined) {
    try {
      await navigator.clipboard.writeText(textoMergeAutorizado(pr, patch))
      setCopiado(pr)
      setTimeout(() => setCopiado((c) => (c === pr ? null : c)), 2500)
    } catch {
      setCopiado(null)
    }
  }

  const autorizadas = acao.bandeja_socios.filter((b) => b.marca === 'autorizado').length
  const ajuste = acao.bandeja_socios.filter((b) => b.marca === 'ajuste').length

  return (
    <section
      data-testid="tv-faixa-acao"
      style={{
        background: COR.superficie,
        border: `2px solid ${COR.destaque}`,
        borderRadius: 'var(--ps-raio-cartao)',
        boxShadow: 'var(--ps-sombra)',
        padding: 'var(--ps-space-4) var(--ps-space-5)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-1)' }}>
        <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: COR.suave, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Precisa de alguém agora</span>
        <AjudaCampo chave="dev.tv.acao" rota="/dashboard/dev" />
      </div>
      <div className="tv-acao-grade" style={{ display: 'grid', gap: 'var(--ps-space-5)' }}>
        {voce ? (
          <div data-testid="tv-espera-voce" style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2)', fontFamily: 'var(--ps-font-title), system-ui, sans-serif', fontSize: 'var(--ps-fs-lg)', fontWeight: 800, color: COR.estrutura }}>
              <Hand size={20} strokeWidth={1.75} /> Espera você
            </div>
            <Bloco icone={<GitMerge size={16} strokeWidth={1.75} />} titulo="MERGE AUTORIZADO pronto para colar" qtd={acao.merge_autorizado.length}>
              {acao.merge_autorizado.slice(-MAX_LINHAS).reverse().map((m) => (
                <Linha key={m.pr}>
                  <b style={{ flex: '0 0 auto' }}>#{m.pr}</b>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{tituloCurto(m.titulo)}</span>
                  <button
                    type="button"
                    data-testid={`tv-copiar-${m.pr}`}
                    onClick={() => void copiar(m.pr, m.patch_id)}
                    title={textoMergeAutorizado(m.pr, m.patch_id)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4, border: `1px solid ${COR.borda}`, background: 'transparent', borderRadius: 'var(--ps-raio-botao)', padding: '2px var(--ps-space-2)', cursor: 'pointer', color: COR.texto, fontSize: 'var(--ps-fs-xs)', fontFamily: 'inherit', flex: '0 0 auto' }}
                  >
                    {copiado === m.pr ? <Check size={14} strokeWidth={1.75} /> : <Copy size={14} strokeWidth={1.75} />}
                    {copiado === m.pr ? 'copiado' : 'copiar'}
                  </button>
                </Linha>
              ))}
              {acao.merge_autorizado.length > MAX_LINHAS ? <Linha><span style={{ color: COR.suave }}>+ {acao.merge_autorizado.length - MAX_LINHAS} mais antigas</span></Linha> : null}
            </Bloco>
            <Bloco icone={<GitPullRequestClosed size={16} strokeWidth={1.75} />} titulo="PR para fechar (recusada)" qtd={acao.para_fechar.length}>
              {acao.para_fechar.slice(0, MAX_LINHAS).map((m) => (
                <Linha key={m.pr}><b>#{m.pr}</b><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tituloCurto(m.titulo)}</span></Linha>
              ))}
            </Bloco>
            <Bloco icone={<Hand size={16} strokeWidth={1.75} />} titulo="Bandeja do revisor reservada ao CEO" qtd={acao.aguardando_ceo.length}>
              {acao.aguardando_ceo.slice(0, MAX_LINHAS).map((m) => (
                <Linha key={m.pr}><b>#{m.pr}</b><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.motivo ?? ''}</span></Linha>
              ))}
            </Bloco>
            <Bloco icone={<FileText size={16} strokeWidth={1.75} />} titulo="Documento mestre para aprovar" qtd={acao.docs_aprovar.length}>
              {acao.docs_aprovar.map((d) => (
                <Linha key={d.vertical}><b>{d.vertical}</b><span>versão {d.versao} · desde {diaHora(d.em)}</span></Linha>
              ))}
            </Bloco>
          </div>
        ) : null}
        {socios ? (
          <div data-testid="tv-espera-socios" style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2)', fontFamily: 'var(--ps-font-title), system-ui, sans-serif', fontSize: 'var(--ps-fs-lg)', fontWeight: 800, color: COR.estrutura }}>
              <Users size={20} strokeWidth={1.75} /> Espera os sócios
            </div>
            <div style={{ fontSize: 'var(--ps-fs-xs)', color: COR.suave }}>
              {autorizadas} já autorizada(s) pelo Eng. Chefe · {ajuste} devolvida(s) para ajuste · não aprove duas vezes
            </div>
            <Bloco icone={<GitMerge size={16} strokeWidth={1.75} />} titulo="PRs aguardando OK de sócio" qtd={acao.bandeja_socios.length}>
              {acao.bandeja_socios.slice(0, MAX_LINHAS).map((b) => (
                <Linha key={b.pr}>
                  <b style={{ flex: '0 0 auto' }}>#{b.pr}</b>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{b.titulo ?? ''}</span>
                  <Selo marca={b.marca} />
                </Linha>
              ))}
              {acao.bandeja_socios.length > MAX_LINHAS ? <Linha><span style={{ color: COR.suave }}>+ {acao.bandeja_socios.length - MAX_LINHAS} na aba Codes › Aprovações dos sócios</span></Linha> : null}
            </Bloco>
            <Bloco icone={<Hand size={16} strokeWidth={1.75} />} titulo="Pedidos de OK abertos" qtd={acao.pedidos_ok.length}>
              {acao.pedidos_ok.slice(0, MAX_LINHAS).map((p) => (
                <Linha key={p.id}>
                  <b style={{ flex: '0 0 auto' }}>{p.chamado ? `#${p.chamado}` : p.para}</b>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.assunto ?? ''}</span>
                </Linha>
              ))}
            </Bloco>
          </div>
        ) : null}
      </div>
    </section>
  )
}
