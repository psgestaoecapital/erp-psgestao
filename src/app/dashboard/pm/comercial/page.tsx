'use client'
// HUB COMERCIAL (P&M) · dashboard de entrada do comercial. Lê agency_leads / agency_propostas /
// agency_comissao + agency_contratos (novos contratos da agência no mês), tudo escopado por company_id
// (Pilar 2). Só leitura + atalhos.
// FONTE: "Novos contratos (mês)" lê agency_contratos (tabela nativa P&M). Antes lia erp_contratos
// (tipo='agencia_pm'), que o fluxo da agência nunca popula → card ficava zerado (falso-zero, RD-98 p1).
// RD-106 (CEO 28/11): casco PaginaPremium + kit + tokens --ps-* (padrão de tela no banco), sem hex/fonte solta e sem
// emoji como ícone. Code: desenvolvedor_4_g.
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { EstadoVazio, ErroAmigavel } from '@/components/comum/EstadosTela'

const TEXTM = 'var(--ps-texto-suave)', DOURADO = 'var(--ps-destaque)', VERDE = 'var(--ps-verde)'
const brl = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// O funil é CONFIGURÁVEL por empresa (funil_etapa) — a mesma fonte do quadro de Leads
// (fn_funil_etapas_listar). A lista fixa antiga ('novo', 'atendimento', 'reuniao_agendada'…)
// não batia com as chaves reais ('novo_atendimento', 'reuniao'…), então o maior estágio do
// funil aparecia zerado. Carregamos as etapas reais; o fallback abaixo usa as chaves canônicas.
const TIPO_FUNIL = 'leads'
type Etapa = { chave: string; rotulo: string; ordem: number; cor: string | null; tipo_etapa: string }
// Sem cor cravada (RD-106): o fundo do estágio sai de fundoEtapa() por tipo_etapa (tokens --ps-*), não de um hex fixo.
const ETAPAS_FALLBACK: Etapa[] = [
  { chave: 'novo_atendimento', rotulo: 'Novo atendimento', ordem: 10, cor: null, tipo_etapa: 'normal' },
  { chave: 'reuniao', rotulo: 'Reunião', ordem: 20, cor: null, tipo_etapa: 'normal' },
  { chave: 'proposta', rotulo: 'Proposta', ordem: 30, cor: null, tipo_etapa: 'normal' },
  { chave: 'negociacao', rotulo: 'Negociação', ordem: 40, cor: null, tipo_etapa: 'normal' },
  { chave: 'ganho', rotulo: 'Ganho', ordem: 50, cor: null, tipo_etapa: 'ganho' },
  { chave: 'perdido', rotulo: 'Perdido', ordem: 60, cor: null, tipo_etapa: 'perda' },
]

// Fundo do estágio do funil pelo SIGNIFICADO (semáforo RD-106), sempre via tokens --ps-* (nunca cor cravada inline):
// ganho = tinta verde, perda = tinta vermelha, demais = tinta neutra do destaque. Antes a tela renderizava a cor hex
// do funil (e.cor) inline, o que contava como "cor cravada" na medição do padrão de tela.
function fundoEtapa(tipo: string): string {
  if (tipo === 'ganho') return 'color-mix(in srgb, var(--ps-verde) 14%, transparent)'
  if (tipo === 'perda' || tipo === 'perdido') return 'color-mix(in srgb, var(--ps-vermelho) 14%, transparent)'
  return 'color-mix(in srgb, var(--ps-destaque) 8%, transparent)'
}

type Lead = { id: string; nome: string | null; empresa: string | null; etapa: string; valor_estimado: number | null; criado_em: string | null }
type Prop = { id: string; numero: string | null; titulo: string | null; status: string; valor_final: number | null; created_at: string | null }
type Com = { status: string; valor_comissao: number | null }
type Ctr = { data_inicio: string | null; tipo: string | null; fee_mensal: number | null; valor_projeto: number | null }

export default function HubComercialPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [leads, setLeads] = useState<Lead[]>([])
  const [props, setProps] = useState<Prop[]>([])
  const [coms, setComs] = useState<Com[]>([])
  const [ctrs, setCtrs] = useState<Ctr[]>([])
  const [etapas, setEtapas] = useState<Etapa[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    if (!empresa) { setLoading(false); return }
    let alive = true
    void (async () => {
      setLoading(true); setErro(null)
      const [l, p, c, ct, fe] = await Promise.all([
        // RD-98 pilar 1 (falso-dado): ignora registros soft-deletados. Sem o filtro, KPIs/funil contavam
        // leads/propostas excluídos (ex.: 3270 leads com só 8 vivos, 910 propostas com só 3 vivas na DEMO).
        supabase.from('agency_leads').select('id, nome, empresa, etapa, valor_estimado, criado_em').eq('company_id', empresa).is('deleted_at', null).order('criado_em', { ascending: false }),
        supabase.from('agency_propostas').select('id, numero, titulo, status, valor_final, created_at').eq('company_id', empresa).is('deleted_at', null).order('created_at', { ascending: false }),
        supabase.from('agency_comissao').select('status, valor_comissao').eq('company_id', empresa),
        supabase.from('agency_contratos').select('data_inicio, tipo, fee_mensal, valor_projeto').eq('company_id', empresa).eq('status', 'ativo'),
        supabase.rpc('fn_funil_etapas_listar', { p_company_id: empresa, p_tipo_funil: TIPO_FUNIL }),
      ])
      if (!alive) return
      const err = l.error || p.error || c.error || ct.error
      if (err) { setErro(erroAmigavel(err, 'Não foi possível carregar o painel comercial. Tente de novo.')); setLoading(false); return }
      setLeads((l.data ?? []) as Lead[]); setProps((p.data ?? []) as Prop[])
      setComs((c.data ?? []) as Com[]); setCtrs((ct.data ?? []) as Ctr[])
      // Funil é enriquecimento: se não carregar, o fallback canônico cobre (não derruba a tela).
      setEtapas(((fe.data ?? []) as Etapa[]).slice().sort((a, b) => a.ordem - b.ordem))
      setLoading(false)
    })()
    return () => { alive = false }
  }, [empresa])

  const m = useMemo(() => {
    const et = etapas.length ? etapas : ETAPAS_FALLBACK
    const fechadas = new Set(et.filter((e) => e.tipo_etapa !== 'normal').map((e) => e.chave))
    const emAberto = leads.filter((x) => !fechadas.has(x.etapa))
    const funil = et.map((e) => ({ v: e.chave, l: e.rotulo, cor: fundoEtapa(e.tipo_etapa), n: leads.filter((l) => l.etapa === e.chave).length }))
    const propAbertas = props.filter((x) => ['rascunho', 'enviada'].includes(x.status))
    const propAprov = props.filter((x) => x.status === 'aprovada')
    const propRecusadas = props.filter((x) => x.status === 'recusada')
    // Taxa de conversão = win-rate entre as propostas DECIDIDAS (aprovada + recusada). Antes o denominador era TODAS as
    // propostas (incluindo rascunho/enviada ainda em aberto), o que fazia a taxa cair artificialmente e ficar 0% quando
    // nada ainda tinha sido aprovado (falso-zero, RD-98 p1). Sem nenhuma proposta decidida → null (mostra "—", não 0%).
    const decididas = propAprov.length + propRecusadas.length
    const conversao = decididas > 0 ? Math.round((propAprov.length / decididas) * 100) : null
    // "Novos no mês" = contratos cujo início (data_inicio) cai no mês corrente. Compara por ano-mês
    // (prefixo YYYY-MM) para não sofrer com fuso na virada do dia 1.
    const now = new Date(); const curYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    const valorContrato = (c: Ctr) => Number((c.tipo === 'projeto' ? c.valor_projeto : c.fee_mensal) ?? 0)
    const novosMes = ctrs.filter((x) => (x.data_inicio ?? '').slice(0, 7) === curYM)
    return {
      pipelineN: emAberto.length,
      pipelineR: emAberto.reduce((s, l) => s + Number(l.valor_estimado ?? 0), 0),
      funil,
      propAbertas: propAbertas.length,
      propAprov: propAprov.length,
      emNegociacao: propAbertas.reduce((s, p) => s + Number(p.valor_final ?? 0), 0),
      conversao,
      decididas,
      comPrevista: coms.filter((c) => c.status === 'prevista').reduce((s, c) => s + Number(c.valor_comissao ?? 0), 0),
      comAPagar: coms.filter((c) => c.status === 'a_pagar').reduce((s, c) => s + Number(c.valor_comissao ?? 0), 0),
      novosContratos: novosMes.length,
      novosContratosR: novosMes.reduce((s, c) => s + valorContrato(c), 0),
    }
  }, [leads, props, coms, ctrs, etapas])

  const etapaRotulo = useMemo(() => {
    const et = etapas.length ? etapas : ETAPAS_FALLBACK
    const mapa = new Map(et.map((e) => [e.chave, e.rotulo]))
    return (chave: string) => mapa.get(chave) ?? chave
  }, [etapas])
  const recentLeads = useMemo(() => leads.slice(0, 8), [leads])
  const recentProps = useMemo(() => props.slice(0, 8), [props])

  const acoes = (
    <div className="flex items-center flex-wrap" style={{ gap: 'var(--ps-space-2)' }}>
      {/* "?" (RD-95) fica FORA do <Link> (botão dentro de <a> é aninhamento inválido). */}
      <span className="inline-flex items-center"><Link href="/dashboard/pm/leads" style={btnGhost}>+ Novo lead</Link><AjudaCampo chave="pm.comercial.btn_novo_lead" /></span>
      <span className="inline-flex items-center"><Link href="/dashboard/pm/propostas" style={btnPri}>+ Nova proposta</Link><AjudaCampo chave="pm.comercial.btn_nova_proposta" /></span>
    </div>
  )

  if (!empresa) {
    return (
      <PaginaPremium titulo="Hub Comercial" subtitulo="Pipeline, propostas, comissão e novos contratos — num lugar só.">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para ver o painel comercial." />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium titulo="Hub Comercial" subtitulo="Pipeline, propostas, comissão e novos contratos — num lugar só." acaoPrincipal={acoes}>
      {erro && <div style={{ marginBottom: 'var(--ps-space-3)' }}><ErroAmigavel titulo="Não foi possível carregar o painel comercial" descricao={erro} /></div>}
      {loading ? <div style={{ padding: 'var(--ps-space-6)', textAlign: 'center', color: TEXTM }}>Carregando…</div> : (
        <>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px,1fr))', gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-3)' }}>
            <Card titulo="Pipeline (em aberto)" valor={String(m.pipelineN)} sub={brl(m.pipelineR)} href="/dashboard/pm/leads" ajuda="pm.comercial.kpi_pipeline" />
            <Card titulo="Propostas abertas" valor={String(m.propAbertas)} sub={`${m.propAprov} aprovadas`} href="/dashboard/pm/propostas" ajuda="pm.comercial.kpi_propostas" />
            <Card titulo="Conversão" valor={m.conversao == null ? '—' : `${m.conversao}%`} sub={m.conversao == null ? 'sem propostas decididas' : `${m.propAprov} de ${m.decididas} decididas`} href="/dashboard/pm/propostas" ajuda="pm.comercial.kpi_conversao" />
            <Card titulo="Comissão a pagar" valor={brl(m.comAPagar)} sub={brl(m.comPrevista) + ' prevista'} href="/dashboard/pm/comissao" cor={DOURADO} ajuda="pm.comercial.kpi_comissao" />
            <Card titulo="Novos contratos (mês)" valor={String(m.novosContratos)} sub={brl(m.novosContratosR) + '/mês'} cor={VERDE} ajuda="pm.comercial.kpi_contratos" />
          </div>

          <div style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: 16 }}>
            <div className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, marginBottom: 10 }}>Funil de leads<AjudaCampo chave="pm.comercial.funil" /></div>
            <div className="flex flex-wrap" style={{ gap: 'var(--ps-space-2)' }}>
              {m.funil.map((e) => (
                <div key={e.v} style={{ flex: '1 1 90px', minWidth: 90, background: e.cor, borderRadius: 'var(--ps-raio-campo)', padding: '10px 12px', textAlign: 'center' }}>
                  <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: 'var(--ps-texto)' }}>{e.n}</div>
                  <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', marginTop: 2 }}>{e.l}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Corpo: lista os leads e as propostas recentes, com atalho para editar na tela própria. */}
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(300px,1fr))', gap: 'var(--ps-space-3)', marginTop: 'var(--ps-space-3)' }}>
            <Painel titulo="Leads recentes" ajuda="pm.comercial.kpi_pipeline" verTodos="/dashboard/pm/leads" verLabel="Abrir quadro de leads →">
              {recentLeads.length === 0 ? <EstadoVazio titulo="Nenhum lead ainda" descricao="Comece o pipeline cadastrando o primeiro lead no quadro." acao={<Link href="/dashboard/pm/leads" style={btnGhost} data-testid="comercial-vazio-novo-lead">+ Novo lead</Link>} /> : (
                <table style={tbl}>
                  <thead><tr><Th>Lead</Th><Th>Etapa</Th><Th style={{ textAlign: 'right' }}>Valor estimado</Th><Th /></tr></thead>
                  <tbody>
                    {recentLeads.map((l) => (
                      <tr key={l.id} style={linha} data-testid={`comercial-lead-${l.id}`}>
                        <Td><b>{l.nome || 'Sem nome'}</b>{l.empresa && <span style={{ color: TEXTM }}> · {l.empresa}</span>}</Td>
                        <Td style={{ color: TEXTM }}>{etapaRotulo(l.etapa)}</Td>
                        <Td style={{ textAlign: 'right' }}>{l.valor_estimado != null ? brl(l.valor_estimado) : '—'}</Td>
                        <Td style={{ textAlign: 'right' }}><Link href="/dashboard/pm/leads" style={acao}>Editar</Link></Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Painel>

            <Painel titulo="Propostas recentes" ajuda="pm.comercial.kpi_propostas" verTodos="/dashboard/pm/propostas" verLabel="Abrir propostas →">
              {recentProps.length === 0 ? <EstadoVazio titulo="Nenhuma proposta ainda" descricao="Registre a primeira proposta para começar a acompanhar a conversão." acao={<Link href="/dashboard/pm/propostas" style={btnPri} data-testid="comercial-vazio-nova-proposta">+ Nova proposta</Link>} /> : (
                <table style={tbl}>
                  <thead><tr><Th>Proposta</Th><Th>Status</Th><Th style={{ textAlign: 'right' }}>Valor</Th><Th /></tr></thead>
                  <tbody>
                    {recentProps.map((p) => (
                      <tr key={p.id} style={linha} data-testid={`comercial-proposta-${p.id}`}>
                        <Td><b>{p.titulo || (p.numero ? `Proposta ${p.numero}` : 'Sem título')}</b></Td>
                        <Td><span style={{ ...badge, ...statusCor(p.status) }}>{STATUS_LABEL[p.status] ?? p.status}</span></Td>
                        <Td style={{ textAlign: 'right' }}>{p.valor_final != null ? brl(p.valor_final) : '—'}</Td>
                        <Td style={{ textAlign: 'right' }}><Link href={`/dashboard/pm/propostas?proposta=${p.id}`} style={acao}>Editar</Link></Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Painel>
          </div>
        </>
      )}
    </PaginaPremium>
  )
}

function Card({ titulo, valor, sub, href, cor, ajuda }: { titulo: string; valor: string; sub?: string; href?: string; cor?: string; ajuda?: string }) {
  // O "?" (RD-95) fica FORA do <Link> (botão dentro de <a> é aninhamento inválido); o valor/subtítulo seguem clicáveis.
  const corpoClicavel = (
    <>
      <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: cor ?? 'var(--ps-texto)', marginTop: 4 }}>{valor}</div>
      {sub && <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>{sub}</div>}
    </>
  )
  return (
    <div style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: '14px 16px', height: '100%' }}>
      <div className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700 }}>{titulo}{ajuda && <AjudaCampo chave={ajuda} />}</div>
      {href ? <Link href={href} style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}>{corpoClicavel}</Link> : corpoClicavel}
    </div>
  )
}

function Painel({ titulo, ajuda, verTodos, verLabel, children }: { titulo: string; ajuda: string; verTodos: string; verLabel: string; children: ReactNode }) {
  return (
    <div style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: 16 }}>
      <div className="flex justify-between items-center flex-wrap" style={{ gap: 'var(--ps-space-2)', marginBottom: 10 }}>
        <div className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM }}>{titulo}<AjudaCampo chave={ajuda} /></div>
        <Link href={verTodos} style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: 'var(--ps-texto)', textDecoration: 'underline' }}>{verLabel}</Link>
      </div>
      <div style={{ overflowX: 'auto' }}>{children}</div>
    </div>
  )
}
function Th({ children, style }: { children?: ReactNode; style?: CSSProperties }) { return <th style={{ textAlign: 'left', padding: '6px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', color: TEXTM, ...style }}>{children}</th> }
function Td({ children, style }: { children?: ReactNode; style?: CSSProperties }) { return <td style={{ padding: '7px 10px', color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-sm)', ...style }}>{children}</td> }

const STATUS_LABEL: Record<string, string> = { rascunho: 'Rascunho', enviada: 'Enviada', aprovada: 'Aprovada', recusada: 'Recusada', cancelada: 'Cancelada' }
function statusCor(s: string): CSSProperties {
  if (s === 'aprovada') return { background: 'color-mix(in srgb, var(--ps-verde) 12%, transparent)', color: 'var(--ps-verde)' }
  if (s === 'recusada' || s === 'cancelada') return { background: 'color-mix(in srgb, var(--ps-vermelho) 12%, transparent)', color: 'var(--ps-vermelho)' }
  if (s === 'enviada') return { background: 'color-mix(in srgb, var(--ps-amarelo) 14%, transparent)', color: 'var(--ps-amarelo)' }
  return { background: 'var(--ps-fundo)', color: TEXTM }
}
const tbl: CSSProperties = { width: '100%', borderCollapse: 'collapse', minWidth: 300 }
const linha: CSSProperties = { borderTop: '1px solid var(--ps-borda)' }
const acao: CSSProperties = { fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: 'var(--ps-texto)', textDecoration: 'underline' }
const badge: CSSProperties = { display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 'var(--ps-fs-xs)', fontWeight: 700 }

const btnPri: CSSProperties = { border: 'none', background: 'var(--ps-destaque)', color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-campo)', padding: '10px 16px', cursor: 'pointer', fontWeight: 700, minHeight: 42, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }
const btnGhost: CSSProperties = { border: '1px solid var(--ps-borda)', background: 'var(--ps-superficie)', color: 'var(--ps-texto)', borderRadius: 'var(--ps-raio-campo)', padding: '10px 16px', cursor: 'pointer', minHeight: 42, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }
