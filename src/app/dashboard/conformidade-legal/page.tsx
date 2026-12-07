'use client'
// RD-107 (CEO 05/12) · Cumprimento legal primeiro e rastreável.
// Tela de plataforma (só equipe PS): lista de normas acompanhadas + ficha com a
// LINHA DO TEMPO completa (prova para fiscalização). Lê erp_conformidade_legal e
// erp_conformidade_legal_evento (RLS gateia a equipe PS). Kit RD-106 (tokens --ps-*).
import { useEffect, useState, useCallback, useMemo, type CSSProperties, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { ShieldCheck, FileText, Clock, ExternalLink, Printer, GitPullRequest } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela, type AcaoLinha } from '@/components/comum/TabelaPremium'
import { FormularioLateral } from '@/components/comum/FormularioLateral'
import { EstadoVazio, ErroAmigavel } from '@/components/comum/EstadosTela'

const ROTA = '/dashboard/conformidade-legal'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const RED = 'var(--ps-vermelho)'
const AMAR = 'var(--ps-amarelo)'
const VERDE = 'var(--ps-verde)'
const SUP = 'var(--ps-superficie)'

type Norma = {
  id: string
  codigo: string
  titulo: string
  orgao: string | null
  tipo: string
  tema: string
  publicado_em: string | null
  vigencia: string | null
  prazo_erp: string | null
  fonte_url: string | null
  resumo: string | null
  o_que_o_erp_faz: string | null
  verticais: string[] | null
  modulos: string[] | null
  prioridade: string
  situacao: string
  proxima_acao: string | null
  responsavel: string | null
  bloqueio: string | null
}
type Evento = {
  id: string
  conformidade_id: string
  etapa: string
  ocorrido_em: string
  quem: string | null
  descricao: string | null
  pr_numero: number | null
  patch_id: string | null
  evidencia: Record<string, unknown> | null
}

const TEMA: Record<string, string> = {
  fiscal: 'Fiscal', trabalhista: 'Trabalhista', esocial: 'eSocial', nr: 'NR (segurança)',
  lgpd: 'LGPD', financeiro: 'Financeiro', setorial: 'Setorial', outro: 'Outro',
}
const PRIO: Record<string, string> = { critica: 'Crítica', alta: 'Alta', media: 'Média', baixa: 'Baixa' }
const SIT: Record<string, string> = {
  divulgada: 'Divulgada', em_analise: 'Em análise', em_desenvolvimento: 'Em desenvolvimento',
  em_revisao: 'Em revisão', implantada: 'Implantada', auditada: 'Auditada', cumprida: 'Cumprida',
  nao_se_aplica: 'Não se aplica', acompanhar: 'Acompanhar',
}
const ETAPA: Record<string, string> = {
  divulgacao: 'Divulgação', analise: 'Análise', tarefa: 'Tarefa', desenvolvimento: 'Desenvolvimento',
  revisao: 'Revisão', implantacao: 'Implantação', auditoria: 'Auditoria', reauditoria: 'Reauditoria',
  nao_se_aplica: 'Não se aplica', observacao: 'Observação',
}

function hojeISO() { return new Date().toISOString().slice(0, 10) }
function fmtData(d: string | null) {
  if (!d) return '—'
  const s = d.slice(0, 10).split('-')
  return s.length === 3 ? `${s[2]}/${s[1]}/${s[0]}` : d
}
function diasAte(d: string | null): number | null {
  if (!d) return null
  const alvo = new Date(d.slice(0, 10) + 'T00:00:00')
  const hoje = new Date(hojeISO() + 'T00:00:00')
  return Math.round((alvo.getTime() - hoje.getTime()) / 86400000)
}
function corPrazo(d: string | null): string {
  const n = diasAte(d)
  if (n === null) return TEXTM
  if (n < 0) return RED
  if (n <= 15) return AMAR
  return VERDE
}
const ABERTO = new Set(['divulgada', 'em_analise', 'em_desenvolvimento', 'em_revisao', 'acompanhar'])

export default function ConformidadeLegalPage() {
  const [pode, setPode] = useState<boolean | null>(null)
  const [normas, setNormas] = useState<Norma[]>([])
  const [etapasAgg, setEtapasAgg] = useState<Record<string, { impl?: string; aud?: string }>>({})
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState('')
  const [fVert, setFVert] = useState('')
  const [fTema, setFTema] = useState('')
  const [fSit, setFSit] = useState('')
  const [fPrazo, setFPrazo] = useState('')
  const [sel, setSel] = useState<Norma | null>(null)
  const [eventos, setEventos] = useState<Evento[]>([])
  const [carregandoTrilha, setCarregandoTrilha] = useState(false)

  const carregar = useCallback(async () => {
    setLoading(true)
    setErro('')
    try {
      const { data: podeVer, error: ePode } = await supabase.rpc('fn_dev_painel_pode_ver')
      if (ePode) throw ePode
      if (podeVer !== true) { setPode(false); setLoading(false); return }
      setPode(true)
      const { data, error } = await supabase
        .from('erp_conformidade_legal')
        .select('*')
        .order('prazo_erp', { ascending: true, nullsFirst: false })
      if (error) throw error
      setNormas((data as Norma[]) || [])
      // RD-107 (b): data da última implantação e da última auditoria por norma —
      // para marcar em vermelho "implantada sem auditoria há > 3 dias".
      const { data: evs } = await supabase
        .from('erp_conformidade_legal_evento')
        .select('conformidade_id,etapa,ocorrido_em')
        .in('etapa', ['implantacao', 'auditoria', 'reauditoria'])
      const agg: Record<string, { impl?: string; aud?: string }> = {}
      ;((evs as Pick<Evento, 'conformidade_id' | 'etapa' | 'ocorrido_em'>[]) || []).forEach((e) => {
        const a = (agg[e.conformidade_id] ||= {})
        if (e.etapa === 'implantacao') { if (!a.impl || e.ocorrido_em > a.impl) a.impl = e.ocorrido_em }
        else if (!a.aud || e.ocorrido_em > a.aud) a.aud = e.ocorrido_em
      })
      setEtapasAgg(agg)
    } catch (e) {
      setErro(erroAmigavel(e, 'Não foi possível carregar as normas. Tente de novo.'))
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { void carregar() }, [carregar])

  const abrirFicha = useCallback(async (n: Norma) => {
    setSel(n)
    setCarregandoTrilha(true)
    try {
      const { data, error } = await supabase
        .from('erp_conformidade_legal_evento')
        .select('*')
        .eq('conformidade_id', n.id)
        .order('ocorrido_em', { ascending: true })
      if (error) throw error
      setEventos((data as Evento[]) || [])
    } catch {
      setEventos([])
    } finally {
      setCarregandoTrilha(false)
    }
  }, [])

  const verticaisDisp = useMemo(() => {
    const s = new Set<string>()
    normas.forEach((n) => (n.verticais || []).forEach((v) => s.add(v)))
    return Array.from(s).sort()
  }, [normas])

  const filtradas = useMemo(() => {
    const h = hojeISO()
    return normas.filter((n) => {
      if (fVert && !(n.verticais || []).includes(fVert)) return false
      if (fTema && n.tema !== fTema) return false
      if (fSit && n.situacao !== fSit) return false
      if (fPrazo === 'vencidas' && !(n.prazo_erp && n.prazo_erp < h && ABERTO.has(n.situacao))) return false
      if (fPrazo === 'proximas') {
        const d = diasAte(n.prazo_erp)
        if (!(d !== null && d >= 0 && d <= 15)) return false
      }
      return true
    })
  }, [normas, fVert, fTema, fSit, fPrazo])

  const kpis = useMemo(() => {
    const h = hojeISO()
    const total = normas.length
    const criticas = normas.filter((n) => n.prioridade === 'critica' && ABERTO.has(n.situacao)).length
    const vencidas = normas.filter((n) => n.prazo_erp && n.prazo_erp < h && ABERTO.has(n.situacao)).length
    const semAud = normas.filter((n) => n.situacao === 'implantada').length
    const cumpridas = normas.filter((n) => n.situacao === 'cumprida').length
    const limite = new Date(Date.now() - 3 * 86400000).toISOString()
    const semAudVencida = normas.filter((n) => {
      if (n.situacao !== 'implantada') return false
      const a = etapasAgg[n.id]
      if (!a?.impl) return false
      if (a.impl >= limite) return false // implantada há 3 dias ou menos
      return !a.aud || a.aud < a.impl // sem auditoria posterior à implantação
    }).length
    return { total, criticas, vencidas, semAud, cumpridas, semAudVencida }
  }, [normas, etapasAgg])

  const colunas: ColunaTabela<Norma>[] = [
    {
      chave: 'norma', titulo: 'Norma', ajudaChave: 'conformidade.col.norma', larguraMin: 280,
      render: (n) => (
        <div>
          <div style={{ fontWeight: 600 }}>{n.titulo}</div>
          <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>{n.codigo}{n.orgao ? ` · ${n.orgao}` : ''}</div>
        </div>
      ),
    },
    { chave: 'tema', titulo: 'Tema', ajudaChave: 'conformidade.col.tema', render: (n) => TEMA[n.tema] || n.tema },
    {
      chave: 'prioridade', titulo: 'Prioridade', ajudaChave: 'conformidade.col.prioridade',
      render: (n) => <span style={{ color: n.prioridade === 'critica' ? RED : 'inherit', fontWeight: n.prioridade === 'critica' ? 600 : 400 }}>{PRIO[n.prioridade] || n.prioridade}</span>,
    },
    {
      chave: 'prazo', titulo: 'Prazo ERP', ajudaChave: 'conformidade.col.prazo', alinhar: 'fim',
      render: (n) => <span style={{ color: corPrazo(n.prazo_erp), fontWeight: 600 }}>{fmtData(n.prazo_erp)}</span>,
    },
    {
      chave: 'situacao', titulo: 'Situação', ajudaChave: 'conformidade.col.situacao',
      render: (n) => <Selo texto={SIT[n.situacao] || n.situacao} tom={n.situacao === 'cumprida' || n.situacao === 'auditada' ? 'verde' : 'neutro'} />,
    },
  ]
  const acoes: AcaoLinha<Norma>[] = [{ rotulo: 'Abrir ficha', icone: <FileText size={15} />, onClick: (n) => void abrirFicha(n) }]

  if (pode === false) return <div style={{ padding: 40, color: TEXTM }}>Área restrita à equipe PS.</div>

  return (
    <PaginaPremium
      titulo="Cumprimento legal"
      subtitulo="RD-107 · legislação acompanhada de ponta a ponta, com trilha para provar em fiscalização"
      ajudaChave="conformidade.pagina"
    >
      {erro ? (
        <ErroAmigavel descricao={erro} aoTentar={() => void carregar()} />
      ) : (
        <>
          <FaixaKpi
            carregando={loading}
            itens={[
              { rotulo: 'Total de normas', valor: kpis.total, ajudaChave: 'conformidade.kpi.total' },
              { rotulo: 'Críticas abertas', valor: kpis.criticas, apoio: 'crítica sem conclusão', ajudaChave: 'conformidade.kpi.criticas' },
              { rotulo: 'Vencidas', valor: kpis.vencidas, apoio: 'prazo ERP passou', ajudaChave: 'conformidade.kpi.vencidas' },
              { rotulo: 'Implantadas s/ auditoria', ajudaChave: 'conformidade.kpi.implantada_sem_auditoria',
                valor: <span style={{ color: kpis.semAudVencida > 0 ? RED : 'inherit' }}>{kpis.semAud}</span>,
                apoio: kpis.semAudVencida > 0 ? `${kpis.semAudVencida} há mais de 3 dias` : 'aguardam prova' },
              { rotulo: 'Cumpridas', valor: kpis.cumpridas, apoio: 'com prova gravada', ajudaChave: 'conformidade.kpi.cumpridas' },
            ]}
          />

          <div style={filtroWrap}>
            <Filtro chave="conformidade.filtro.vertical" rotulo="Vertical" valor={fVert} onChange={setFVert}
              opcoes={[['', 'Todas'], ...verticaisDisp.map((v) => [v, v] as [string, string])]} />
            <Filtro chave="conformidade.filtro.tema" rotulo="Tema" valor={fTema} onChange={setFTema}
              opcoes={[['', 'Todos'], ...Object.entries(TEMA)]} />
            <Filtro chave="conformidade.filtro.situacao" rotulo="Situação" valor={fSit} onChange={setFSit}
              opcoes={[['', 'Todas'], ...Object.entries(SIT)]} />
            <Filtro chave="conformidade.filtro.prazo" rotulo="Prazo" valor={fPrazo} onChange={setFPrazo}
              opcoes={[['', 'Todos'], ['vencidas', 'Vencidas'], ['proximas', 'Vencem em 15 dias']]} />
          </div>

          <TabelaPremium<Norma>
            colunas={colunas}
            linhas={filtradas}
            chaveLinha={(n) => n.id}
            acoesPrimarias={acoes}
            carregando={loading}
            vazio={<EstadoVazio titulo="Nenhuma norma encontrada" descricao="Ajuste os filtros ou aguarde o radar legislativo registrar novas normas." icone={<ShieldCheck />} />}
          />
        </>
      )}

      {sel && (
        <FormularioLateral
          aberto={!!sel}
          aoFechar={() => { setSel(null); setEventos([]) }}
          titulo={sel.titulo}
          subtitulo={`${sel.codigo}${sel.orgao ? ` · ${sel.orgao}` : ''} · ${TEMA[sel.tema] || sel.tema}`}
          ajudaChave="conformidade.ficha"
          rodape={
            <button type="button" style={botaoExportar} onClick={() => window.print()}>
              <Printer size={15} /> Exportar dossiê (PDF)
              <AjudaCampo chave="conformidade.acao.exportar" />
            </button>
          }
        >
          <div id="dossie-conformidade" style={{ display: 'grid', gap: 'var(--ps-space-4)' }}>
            {(sel.proxima_acao || sel.responsavel || sel.bloqueio) && (
              <section style={{ background: SUP, border: `1px solid ${sel.responsavel === 'CEO' ? RED : BORDA}`, borderLeft: `4px solid ${sel.responsavel === 'CEO' ? RED : 'var(--ps-destaque)'}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-3)', display: 'grid', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <strong style={{ fontSize: 'var(--ps-fs-md)' }}>Para resolver</strong>
                  {sel.responsavel === 'CEO' && (
                    <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: RED, border: `1px solid ${RED}`, borderRadius: 'var(--ps-raio-campo)', padding: '1px 8px' }}>AÇÃO SUA</span>
                  )}
                  <AjudaCampo chave="conformidade.ficha.para_resolver" rota={ROTA} />
                </div>
                {sel.proxima_acao && (
                  <div style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)', whiteSpace: 'pre-wrap' }}>
                    <span style={{ color: TEXTM }}>Próxima ação: </span>{sel.proxima_acao}
                    {sel.responsavel && <span style={{ color: TEXTM }}> · com {sel.responsavel}</span>}
                  </div>
                )}
                {!sel.proxima_acao && sel.responsavel && (
                  <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM }}>Responsável: {sel.responsavel}</div>
                )}
                {sel.bloqueio && (
                  <div style={{ fontSize: 'var(--ps-fs-sm)', color: RED, whiteSpace: 'pre-wrap' }}>
                    <span style={{ fontWeight: 600 }}>Bloqueio: </span>{sel.bloqueio}
                  </div>
                )}
              </section>
            )}
            <section style={{ display: 'grid', gap: 6 }}>
              <Linha rot="Situação" val={SIT[sel.situacao] || sel.situacao} />
              <Linha rot="Prioridade" val={PRIO[sel.prioridade] || sel.prioridade} />
              <Linha rot="Publicado em" val={fmtData(sel.publicado_em)} />
              <Linha rot="Vigência" val={fmtData(sel.vigencia)} />
              <Linha rot="Prazo no ERP" val={fmtData(sel.prazo_erp)} cor={corPrazo(sel.prazo_erp)} />
              {sel.verticais && sel.verticais.length > 0 && <Linha rot="Verticais" val={sel.verticais.join(', ')} />}
              {sel.modulos && sel.modulos.length > 0 && <Linha rot="Módulos" val={sel.modulos.join(', ')} />}
              {sel.fonte_url && (
                <a href={sel.fonte_url} target="_blank" rel="noreferrer" style={link}>
                  <ExternalLink size={14} /> Fonte oficial
                </a>
              )}
            </section>

            {sel.resumo && <Bloco titulo="O que muda">{sel.resumo}</Bloco>}
            {sel.o_que_o_erp_faz && <Bloco titulo="O que o ERP faz">{sel.o_que_o_erp_faz}</Bloco>}

            <section>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 'var(--ps-space-2)' }}>
                <Clock size={15} />
                <strong>Linha do tempo</strong>
                <AjudaCampo chave="conformidade.ficha.linha_do_tempo" />
              </div>
              {carregandoTrilha ? (
                <div style={{ color: TEXTM }}>Carregando trilha…</div>
              ) : eventos.length === 0 ? (
                <div style={{ color: TEXTM }}>Sem eventos registrados.</div>
              ) : (
                <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 'var(--ps-space-3)' }}>
                  {eventos.map((ev) => (
                    <li key={ev.id} style={eventoItem}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <strong>{ETAPA[ev.etapa] || ev.etapa}</strong>
                        <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)' }}>{fmtData(ev.ocorrido_em)}</span>
                      </div>
                      {ev.descricao && <div style={{ fontSize: 'var(--ps-fs-sm)' }}>{ev.descricao}</div>}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>
                        {ev.quem && <span>por {ev.quem}</span>}
                        {ev.pr_numero && (
                          <a href={`https://github.com/psgestaoecapital/erp-psgestao/pull/${ev.pr_numero}`} target="_blank" rel="noreferrer" style={link}>
                            <GitPullRequest size={13} /> PR #{ev.pr_numero}
                          </a>
                        )}
                        {ev.evidencia && typeof ev.evidencia['fonte_url'] === 'string' && (
                          <a href={ev.evidencia['fonte_url'] as string} target="_blank" rel="noreferrer" style={link}>
                            <ExternalLink size={13} /> evidência
                          </a>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        </FormularioLateral>
      )}
    </PaginaPremium>
  )
}

function Filtro({ chave, rotulo, valor, onChange, opcoes }: { chave: string; rotulo: string; valor: string; onChange: (v: string) => void; opcoes: [string, string][] }) {
  return (
    <label style={{ display: 'grid', gap: 4, fontSize: 'var(--ps-fs-sm)' }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: TEXTM }}>
        {rotulo}
        <AjudaCampo chave={chave} />
      </span>
      <select value={valor} onChange={(e) => onChange(e.target.value)} style={selectEst}>
        {opcoes.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </label>
  )
}
function Selo({ texto, tom }: { texto: string; tom: 'verde' | 'neutro' }) {
  const bg = tom === 'verde' ? 'color-mix(in srgb, var(--ps-verde) 14%, var(--ps-superficie))' : SUP
  return <span style={{ background: bg, border: `1px solid ${BORDA}`, borderRadius: 999, padding: '2px 10px', fontSize: 'var(--ps-fs-xs)' }}>{texto}</span>
}
function Linha({ rot, val, cor }: { rot: string; val: string; cor?: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 'var(--ps-fs-sm)' }}>
      <span style={{ color: TEXTM }}>{rot}</span>
      <span style={{ fontWeight: 600, color: cor || 'inherit', textAlign: 'right' }}>{val}</span>
    </div>
  )
}
function Bloco({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <section style={{ background: SUP, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-3)' }}>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>{titulo}</div>
      <div style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)', whiteSpace: 'pre-wrap' }}>{children}</div>
    </section>
  )
}

const filtroWrap: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-3)', margin: 'var(--ps-space-3) 0' }
const selectEst: CSSProperties = { height: 'var(--ps-campo-altura, 38px)', borderRadius: 'var(--ps-raio-campo)', border: `1px solid ${BORDA}`, background: 'var(--ps-fundo)', color: 'var(--ps-texto)', padding: '0 10px', minWidth: 160 }
const link: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, color: 'var(--ps-destaque)', textDecoration: 'none' }
const eventoItem: CSSProperties = { borderLeft: `2px solid ${BORDA}`, paddingLeft: 'var(--ps-space-3)', display: 'grid', gap: 4 }
const botaoExportar: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, height: 'var(--ps-campo-altura, 38px)', padding: '0 14px', borderRadius: 'var(--ps-raio-botao)', border: `1px solid ${BORDA}`, background: SUP, color: 'var(--ps-texto)', cursor: 'pointer' }
