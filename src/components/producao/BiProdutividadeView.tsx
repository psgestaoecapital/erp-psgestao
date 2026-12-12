'use client'

// Produção · BI DE PRODUTIVIDADE E OCIOSIDADE (épico do CEO 07/12, P5). Uma chamada da função base por período
// (fn_bi_produtividade_base); a tela só soma por nível (planta → sala → linha → produto → passo) e desenha:
// indicadores, mapa da sala, mapa de calor produto × passo, ranking de gargalos, cascata de horas, 12 meses,
// diagnóstico por regra fixa e "Interpretar com IA" (só ao clicar, só agregados, registrado no banco).
// PaginaPremium, tokens --ps-*, uma cor (o destaque) em tons para intensidade, sem emoji, "?" em tudo (RD-95).
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronRight, RefreshCw, Sparkles } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import {
  type BaseBi, type Nivel, type PostoBi, COMUNS, agrupar, diagnosticar, filtrar, mesCurto, resumoParaIa, totais,
} from '@/lib/producao/biProdutividade'

const ROTA = '/dashboard/inteligencia/produtividade'
const TXT = 'var(--ps-texto)', SUAVE = 'var(--ps-texto-suave)', LINHA = 'var(--ps-borda)', SUP = 'var(--ps-superficie)'
const DEST = 'var(--ps-destaque)', VERM = 'var(--ps-vermelho)'
const DEST_BG = 'color-mix(in srgb, var(--ps-destaque) 10%, var(--ps-superficie))'
const VERM_BG = 'color-mix(in srgb, var(--ps-vermelho) 10%, var(--ps-superficie))'
const ZEBRA = 'color-mix(in srgb, var(--ps-estrutura) 4%, var(--ps-superficie))'
const FS = { xs: 'var(--ps-fs-xs, 12px)', sm: 'var(--ps-fs-sm, 14px)', base: 'var(--ps-fs-base, 15px)', lg: 'var(--ps-fs-lg, 20px)', xl: 'var(--ps-fs-xl, 28px)' }
const cartao: CSSProperties = { background: SUP, border: `1px solid ${LINHA}`, borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-4, 16px)' }
const campo: CSSProperties = { height: 'var(--ps-campo-altura, 40px)', padding: '0 10px', fontSize: FS.sm, border: `1px solid ${LINHA}`, borderRadius: 'var(--ps-raio-campo, 8px)', background: SUP, color: TXT, width: '100%' }
const btn = (primario = false, on = true): CSSProperties => ({
  height: 'var(--ps-campo-altura, 40px)', padding: '0 14px', fontSize: FS.sm, fontWeight: 600, borderRadius: 'var(--ps-raio-botao, 8px)',
  border: primario ? 'none' : `1px solid ${LINHA}`, background: primario ? (on ? DEST : LINHA) : SUP, color: primario ? 'var(--ps-sobre-destaque, #FFFFFF)' : TXT,
  cursor: on ? 'pointer' : 'not-allowed', display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap',
})
const rotulo: CSSProperties = { display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.xs, color: SUAVE, marginBottom: 4 }
const titulo2: CSSProperties = { fontSize: FS.base, fontWeight: 700, color: TXT, margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: 4 }

function Campo({ rotulo: r, chave, children, largura }: { rotulo: string; chave: string; children: ReactNode; largura?: string }) {
  return (
    <label style={{ display: 'block', minWidth: 0, flex: largura ? `0 0 ${largura}` : '1 1 160px' }}>
      <span style={rotulo}>{r}<AjudaCampo chave={chave} rota={ROTA} /></span>
      {children}
    </label>
  )
}
const Aj = ({ k }: { k: string }) => <AjudaCampo chave={k} rota={ROTA} />

const nf = (v: number | null | undefined, c = 0) => (v == null ? '—' : v.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c }))
const brl0 = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }))
// intensidade numa cor só (o destaque), do claro ao escuro: 0..1 → 8%..90%
const tom = (t: number) => `color-mix(in srgb, var(--ps-destaque) ${Math.round(8 + 82 * Math.max(0, Math.min(1, t)))}%, var(--ps-superficie))`
const textoSobre = (t: number) => (t > 0.55 ? 'var(--ps-sobre-destaque, #FFFFFF)' : TXT)

type Plant = { id: string; nome_planta: string }
type AcaoIa = { acao: string; ganho: string; premissa: string }

function ultimosMeses(n: number): string[] {
  const d = new Date(); d.setDate(1)
  const out: string[] = []
  for (let i = 1; i <= n; i++) {
    const x = new Date(d.getFullYear(), d.getMonth() - i, 1)
    out.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-01`)
  }
  return out
}
function menosMeses(iso: string, n: number) {
  const [a, m] = iso.split('-').map(Number)
  const x = new Date(a, m - 1 - n, 1)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-01`
}

export function BiProdutividadeView() {
  const { selInfo, sel } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && sel ? sel : null
  const meses = useMemo(() => ultimosMeses(24), [])
  const [plants, setPlants] = useState<Plant[]>([])
  const [plantId, setPlantId] = useState<string | null>(null)
  const [mesFim, setMesFim] = useState(meses[0])
  const [periodo, setPeriodo] = useState(1)
  const [base, setBase] = useState<BaseBi | null>(null)
  const [nivel, setNivel] = useState<Nivel>({})
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [ia, setIa] = useState<{ acoes?: AcaoIa[]; aviso?: string; pedindo?: boolean } | null>(null)

  useEffect(() => {
    let vivo = true
    ;(async () => {
      if (!empresa) return
      const { data } = await supabase.from('industrial_plants').select('id, nome_planta').eq('company_id', empresa).eq('is_active', true).order('nome_planta')
      if (!vivo) return
      const ps = (data as Plant[] | null) ?? []
      setPlants(ps); setPlantId((cur) => (cur && ps.some((p) => p.id === cur) ? cur : ps[0]?.id ?? null))
    })()
    return () => { vivo = false }
  }, [empresa])

  const carregar = useCallback(async () => {
    if (!empresa || !plantId) return
    setCarregando(true)
    const { data, error } = await supabase.rpc('fn_bi_produtividade_base', { p_company_id: empresa, p_plant_id: plantId, p_mes_ini: menosMeses(mesFim, periodo - 1), p_mes_fim: mesFim })
    setCarregando(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível calcular o BI.')); return }
    const r = data as BaseBi
    if (r?.ok === false) { setErro(r.erro ?? 'Não foi possível calcular o BI.'); return }
    setErro(null); setBase(r); setIa(null)
  }, [empresa, plantId, mesFim, periodo])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- recalcula quando planta, mês ou período mudam
  useEffect(() => { void carregar() }, [carregar])

  async function atualizarVolumes() {
    if (!empresa || !plantId) return
    setCarregando(true)
    const { data, error } = await supabase.rpc('fn_prod_volume_atualizar', { p_company_id: empresa, p_plant_id: plantId })
    setCarregando(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível atualizar os volumes.')); return }
    setAviso(`Volumes atualizados do sistema de produção (${nf((data as { linhas?: number } | null)?.linhas ?? 0)} linha(s)).`)
    await carregar()
  }

  async function interpretar() {
    if (!empresa || !plantId || !base) return
    setIa({ pedindo: true })
    const { data: s } = await supabase.auth.getSession()
    const res = await fetch('/api/producao/bi/interpretar', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.session?.access_token ?? ''}` },
      body: JSON.stringify({ companyId: empresa, plantId, mesIni: base.mes_ini, mesFim: base.mes_fim, resumo: resumoParaIa(base) }),
    }).catch(() => null)
    const j = (await res?.json().catch(() => null)) as { ok?: boolean; acoes?: AcaoIa[]; erro?: string; aviso?: string } | null
    if (!j?.ok) { setIa({ aviso: j?.aviso ?? j?.erro ?? 'Não consegui interpretar agora.' }); return }
    setIa({ acoes: j.acoes ?? [] })
  }

  const postosNivel = useMemo(() => (base ? filtrar(base.postos, nivel) : []), [base, nivel])
  const grupos = useMemo(() => (base ? agrupar(base.postos, nivel) : null), [base, nivel])
  const tot = useMemo(() => totais(postosNivel), [postosNivel])
  const diag = useMemo(() => (base ? diagnosticar(base) : null), [base])

  if (!empresa) {
    return <PaginaPremium titulo="BI de Produtividade" ajudaChave="producao.bi.tela"><p style={{ color: SUAVE, fontSize: FS.sm }}>Escolha uma empresa no seletor para ver a produtividade.</p></PaginaPremium>
  }

  const migalhas: { rotulo: string; nivel: Nivel }[] = [{ rotulo: 'Planta', nivel: {} }]
  if (nivel.sala) migalhas.push({ rotulo: nivel.sala, nivel: { sala: nivel.sala } })
  if (nivel.linha && base) { const l = base.linhas.find((x) => x.id === nivel.linha); migalhas.push({ rotulo: l ? `${l.codigo} · ${l.nome}` : 'Linha', nivel: { sala: nivel.sala, linha: nivel.linha } }) }
  if (nivel.produto && base) {
    const p = base.postos.find((x) => x.produto_id === nivel.produto)
    migalhas.push({ rotulo: nivel.produto === COMUNS ? 'Comuns da linha' : p ? `${p.produto_codigo} · ${p.produto_nome}` : 'Produto', nivel })
  }
  const descer = (chave: string) => {
    if (!grupos) return
    if (grupos.nivel === 'sala') setNivel({ sala: chave })
    else if (grupos.nivel === 'linha') setNivel({ ...nivel, linha: chave })
    else if (grupos.nivel === 'produto') setNivel({ ...nivel, produto: chave })
  }

  return (
    <PaginaPremium titulo="BI de Produtividade" subtitulo="Quanto da hora paga virou trabalho, onde a linha trava e quanto custa a folga." ajudaChave="producao.bi.tela">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-3, 12px)', alignItems: 'flex-end', marginBottom: 'var(--ps-space-4, 16px)' }}>
        {plants.length > 1 && (
          <Campo rotulo="Planta" chave="producao.bi.planta" largura="220px">
            <select style={campo} value={plantId ?? ''} onChange={(e) => { setPlantId(e.target.value); setNivel({}) }} data-testid="bi-prod-planta">
              {plants.map((p) => <option key={p.id} value={p.id}>{p.nome_planta}</option>)}
            </select>
          </Campo>
        )}
        <Campo rotulo="Mês" chave="producao.bi.mes" largura="160px">
          <select style={campo} value={mesFim} onChange={(e) => setMesFim(e.target.value)} data-testid="bi-prod-mes">
            {meses.map((m) => <option key={m} value={m}>{mesCurto(m)}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Período" chave="producao.bi.periodo" largura="160px">
          <select style={campo} value={periodo} onChange={(e) => setPeriodo(Number(e.target.value))} data-testid="bi-prod-periodo">
            <option value={1}>1 mês</option><option value={3}>3 meses</option><option value={12}>12 meses</option>
          </select>
        </Campo>
        <span style={{ flex: 1 }} />
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <button type="button" style={btn(false, !carregando)} disabled={carregando} onClick={() => void atualizarVolumes()} data-testid="bi-prod-volumes"><RefreshCw size={16} />Atualizar volumes</button>
          <Aj k="producao.bi.carga" />
        </span>
      </div>

      {erro && <div role="alert" style={{ ...cartao, background: VERM_BG, borderColor: VERM, marginBottom: 12, fontSize: FS.sm }}>{erro}</div>}
      {aviso && !erro && <div role="status" style={{ ...cartao, background: DEST_BG, marginBottom: 12, fontSize: FS.sm }}>{aviso}</div>}
      {carregando && !base && <p style={{ color: SUAVE, fontSize: FS.sm }}>Calculando…</p>}

      {base && base.postos.length === 0 && (
        <div style={{ ...cartao, fontSize: FS.sm, color: SUAVE }}>
          Nenhum produto montado nesta planta. O BI nasce dos passos: monte o primeiro em{' '}
          <a href="/dashboard/produtividade/montar" style={{ color: DEST, fontWeight: 600 }}>Montar produto</a>.
        </div>
      )}

      {base && base.postos.length > 0 && (
        <div style={{ display: 'grid', gap: 'var(--ps-space-4, 16px)' }}>
          {/* caminho do detalhamento */}
          <nav aria-label="Nível" style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 4, fontSize: FS.sm }} data-testid="bi-prod-nivel">
            {migalhas.map((m, i) => (
              <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                {i > 0 && <ChevronRight size={14} color={SUAVE} />}
                {i < migalhas.length - 1
                  ? <button type="button" onClick={() => setNivel(m.nivel)} style={{ background: 'none', border: 'none', color: DEST, fontWeight: 600, cursor: 'pointer', padding: 0, fontSize: FS.sm }}>{m.rotulo}</button>
                  : <strong>{m.rotulo}</strong>}
              </span>
            ))}
            <Aj k="producao.bi.nivel" />
            <span style={{ marginLeft: 'auto', fontSize: FS.xs, color: SUAVE }}>{mesCurto(base.mes_ini)}{base.mes_ini !== base.mes_fim ? ` a ${mesCurto(base.mes_fim)}` : ''} · volume {base.volume_fonte.includes('informado') ? 'informado' : 'do sistema de produção'}</span>
          </nav>

          {/* indicadores do nível */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 'var(--ps-space-3, 12px)' }}>
            <Indicador rotulo="Capacidade" chave="producao.bi.capacidade" valor={`${nf(tot.cap_h)} h`} nota={nivel.sala ? undefined : `${nf(base.kpis.pessoas)} pessoas${base.kpis.horas_estimadas ? ' · horas estimadas' : ''}`} />
            <Indicador rotulo="Carga" chave="producao.bi.carga" valor={`${nf(tot.carga_h)} h`} />
            <Indicador rotulo="Ociosidade" chave="producao.bi.ociosidade" valor={`${nf(tot.ocios_h)} h`} nota={brl0(tot.ocios_rs)} />
            <Indicador rotulo="Utilização" chave="producao.bi.utilizacao" valor={tot.util_pct == null ? '—' : `${nf(tot.util_pct, 1)}%`} />
            <Indicador rotulo="Perda de balanceamento" chave="producao.bi.perda" valor={`${nf(tot.perda_h)} h`} />
          </div>

          {(base.sem_volume || base.kpis.a_medir > 0 || base.kpis.horas_estimadas) && (
            <ul style={{ ...cartao, margin: 0, paddingLeft: 32, fontSize: FS.xs, color: SUAVE }}>
              {base.sem_volume && <li>Sem peças no período: informe ou importe o volume (Atualizar volumes).</li>}
              {base.kpis.a_medir > 0 && <li>{base.kpis.a_medir} passo(s) &ldquo;a medir&rdquo; ficam fora da capacidade e da carga ({base.kpis.pessoas_a_medir} pessoa(s)).</li>}
              {base.kpis.horas_estimadas && <li>Horas pagas estimadas em 220 h por pessoa: ligue os cargos à folha em Custo do produto.</li>}
            </ul>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 'var(--ps-space-4, 16px)' }}>
            {/* próximo nível */}
            {grupos && grupos.nivel !== 'passo' && (
              <section style={cartao} data-testid="bi-prod-grupos">
                <h2 style={titulo2}>{grupos.nivel === 'sala' ? 'Salas' : grupos.nivel === 'linha' ? 'Linhas' : 'Produtos'}<Aj k="producao.bi.nivel" /></h2>
                <div style={{ display: 'grid', gap: 4 }}>
                  {grupos.grupos.map((g) => (
                    <button key={g.chave} type="button" onClick={() => descer(g.chave)} title={`Utilização ${nf(g.util_pct, 1)}% · ociosidade ${nf(g.ocios_h)} h (${brl0(g.ocios_rs)})`}
                      style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 1fr) 70px 110px', alignItems: 'center', gap: 8, padding: '8px 10px', border: `1px solid ${LINHA}`, borderRadius: 8, background: SUP, cursor: 'pointer', textAlign: 'left', fontSize: FS.sm, color: TXT }}>
                      <span style={{ fontWeight: 600 }}>{g.nome}</span>
                      <span style={{ textAlign: 'right' }}>{g.util_pct == null ? '—' : `${nf(g.util_pct, 0)}%`}</span>
                      <span style={{ textAlign: 'right', color: SUAVE }}>{nf(g.ocios_h)} h ociosas</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* cascata de horas */}
            <section style={cartao} data-testid="bi-prod-cascata">
              <h2 style={titulo2}>Cascata de horas<Aj k="producao.bi.cascata" /></h2>
              <Cascata pagas={tot.cap_h} carga={tot.carga_h} perda={tot.perda_h} />
            </section>
          </div>

          {/* mapa da sala */}
          <section style={cartao} data-testid="bi-prod-mapa">
            <h2 style={titulo2}>Mapa da sala<Aj k="producao.bi.mapa_sala" /></h2>
            <MapaSala postos={postosNivel} />
          </section>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 'var(--ps-space-4, 16px)' }}>
            <section style={cartao} data-testid="bi-prod-ranking">
              <h2 style={titulo2}>Ranking de gargalos<Aj k="producao.bi.ranking" /></h2>
              <Ranking postos={postosNivel} />
            </section>
            <section style={cartao} data-testid="bi-prod-serie">
              <h2 style={titulo2}>Ociosidade nos últimos 12 meses<Aj k="producao.bi.serie" /></h2>
              <Serie base={base} />
            </section>
          </div>

          <section style={cartao} data-testid="bi-prod-calor">
            <h2 style={titulo2}>Mapa de calor produto × passo (horas de carga)<Aj k="producao.bi.calor" /></h2>
            <Calor postos={postosNivel} />
          </section>

          {/* diagnóstico + IA */}
          {diag && (
            <section style={cartao} data-testid="bi-prod-diagnostico">
              <h2 style={titulo2}>Diagnóstico<Aj k="producao.bi.diagnostico" /></h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
                {([['Riscos', diag.riscos], ['Oportunidades', diag.oportunidades], ['Ações', diag.acoes]] as const).map(([t, l]) => (
                  <div key={t}>
                    <h3 style={{ fontSize: FS.sm, fontWeight: 700, margin: '0 0 6px', color: TXT }}>{t}</h3>
                    {l.length === 0 ? <p style={{ fontSize: FS.xs, color: SUAVE, margin: 0 }}>Nada pelas regras.</p>
                      : <ul style={{ margin: 0, paddingLeft: 18, fontSize: FS.sm, display: 'grid', gap: 4 }}>{l.map((x, i) => <li key={i}>{x}</li>)}</ul>}
                  </div>
                ))}
              </div>
              <div style={{ borderTop: `1px solid ${LINHA}`, marginTop: 14, paddingTop: 12 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <button type="button" style={btn(true, !ia?.pedindo)} disabled={!!ia?.pedindo} onClick={() => void interpretar()} data-testid="bi-prod-ia"><Sparkles size={16} />{ia?.pedindo ? 'Interpretando…' : 'Interpretar com IA'}</button>
                  <Aj k="producao.bi.ia" />
                </span>
                <p style={{ fontSize: FS.xs, color: SUAVE, margin: '6px 0 0' }}>Envia só os números agregados desta tela, sem nome de pessoa. O pedido fica registrado.</p>
                {ia?.aviso && <p style={{ fontSize: FS.sm, color: TXT, margin: '10px 0 0' }}>{ia.aviso}</p>}
                {ia?.acoes && (
                  <ol style={{ margin: '10px 0 0', paddingLeft: 20, display: 'grid', gap: 8, fontSize: FS.sm }} data-testid="bi-prod-ia-acoes">
                    {ia.acoes.map((a, i) => (
                      <li key={i}><strong>{a.acao}</strong><br /><span>Ganho: {a.ganho}</span><br /><span style={{ color: SUAVE, fontSize: FS.xs }}>Premissa: {a.premissa}</span></li>
                    ))}
                  </ol>
                )}
              </div>
            </section>
          )}

          {/* tabela (também é a leitura sem cor de todos os gráficos) */}
          <section style={cartao} data-testid="bi-prod-tabela">
            <h2 style={titulo2}>Passos<Aj k="producao.bi.tabela" /></h2>
            <TabelaPassos postos={postosNivel} />
          </section>
        </div>
      )}
    </PaginaPremium>
  )
}

function Indicador({ rotulo: r, chave, valor, nota }: { rotulo: string; chave: string; valor: string; nota?: string }) {
  return (
    <div style={cartao}>
      <span style={rotulo}>{r}<Aj k={chave} /></span>
      <strong style={{ fontSize: FS.xl, color: TXT, display: 'block', lineHeight: 1.15 }}>{valor}</strong>
      {nota && <span style={{ fontSize: FS.xs, color: SUAVE }}>{nota}</span>}
    </div>
  )
}

function Cascata({ pagas, carga, perda }: { pagas: number; carga: number; perda: number }) {
  const sobra = Math.max(0, pagas - carga - perda)
  const max = Math.max(pagas, carga + perda, 1)
  const linhas: { r: string; v: number; ini: number; forte: boolean }[] = [
    { r: 'Horas pagas', v: pagas, ini: 0, forte: true },
    { r: 'Carga (trabalho padrão)', v: carga, ini: 0, forte: false },
    { r: 'Perda de balanceamento', v: perda, ini: carga, forte: false },
    { r: 'Ociosidade restante', v: sobra, ini: carga + perda, forte: false },
  ]
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {linhas.map((l) => (
        <div key={l.r} style={{ display: 'grid', gridTemplateColumns: '170px 1fr 80px', alignItems: 'center', gap: 8, fontSize: FS.sm }} title={`${l.r}: ${nf(l.v)} h`}>
          <span>{l.r}</span>
          <span style={{ position: 'relative', height: 14, background: ZEBRA, borderRadius: 4 }}>
            <span style={{ position: 'absolute', left: `${(100 * l.ini) / max}%`, width: `${Math.max(0.5, (100 * l.v) / max)}%`, top: 0, bottom: 0, borderRadius: 4, background: l.forte ? DEST : tom(0.45) }} />
          </span>
          <span style={{ textAlign: 'right' }}>{nf(l.v)} h</span>
        </div>
      ))}
      {carga + perda > pagas && <p style={{ fontSize: FS.xs, color: SUAVE, margin: 0 }}>A carga passa das horas pagas: sobrecarga ou tempo padrão alto.</p>}
    </div>
  )
}

function MapaSala({ postos }: { postos: PostoBi[] }) {
  const linhas = new Map<string, PostoBi[]>()
  for (const p of postos) linhas.set(p.origem_id, [...(linhas.get(p.origem_id) ?? []), p])
  return (
    <div style={{ display: 'grid', gap: 10, overflowX: 'auto' }}>
      {[...linhas.values()].map((ps) => {
        const ord = [...ps].sort((a, b) => Number(b.comum) - Number(a.comum) || (a.produto_codigo ?? '').localeCompare(b.produto_codigo ?? '') || a.ordem - b.ordem)
        return (
          <div key={ps[0].origem_id} style={{ display: 'flex', alignItems: 'stretch', gap: 2 }}>
            <span style={{ flex: '0 0 130px', fontSize: FS.xs, color: SUAVE, alignSelf: 'center' }}>{ps[0].sala}<br /><strong style={{ color: TXT, fontSize: FS.sm }}>{ps[0].origem_codigo} · {ps[0].origem_nome}</strong></span>
            {ord.map((p) => {
              const t = p.util_pct == null ? 0 : p.util_pct / 100
              return (
                <span key={p.id} title={`${p.nome}${p.produto_codigo ? ` · ${p.produto_codigo}` : ' · comum'}: ${p.a_medir ? 'a medir' : p.passagem ? 'passagem' : `${nf(p.util_pct, 0)}% · ${p.pessoas} pessoa(s) · ${nf(p.ciclo, 1)} s`}`}
                  style={{ flex: '0 0 76px', minHeight: 54, padding: 6, borderRadius: 4, fontSize: FS.xs, lineHeight: 1.2,
                    background: p.a_medir || p.passagem ? ZEBRA : tom(t), color: p.a_medir || p.passagem ? SUAVE : textoSobre(t),
                    outline: p.gargalo ? `2px solid ${TXT}` : 'none', outlineOffset: -2 }}>
                  {p.nome}<br /><strong>{p.a_medir ? 'a medir' : p.passagem ? 'passagem' : `${nf(p.util_pct, 0)}%`}</strong>
                </span>
              )
            })}
          </div>
        )
      })}
      <p style={{ fontSize: FS.xs, color: SUAVE, margin: 0 }}>Cor mais escura = mais utilizado. Contorno = gargalo da linha. Passe o mouse para ver o número.</p>
    </div>
  )
}

function Ranking({ postos }: { postos: PostoBi[] }) {
  const r = postos.filter((p) => !p.passagem && p.ciclo != null && p.pessoas > 0).sort((a, b) => (b.ciclo ?? 0) - (a.ciclo ?? 0)).slice(0, 8)
  const max = Math.max(1, ...r.map((p) => p.ciclo ?? 0))
  if (r.length === 0) return <p style={{ fontSize: FS.sm, color: SUAVE, margin: 0 }}>Sem passos medidos neste nível.</p>
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      {r.map((p, i) => (
        <div key={p.id} style={{ display: 'grid', gridTemplateColumns: '24px minmax(120px, 1fr) 1fr 100px', alignItems: 'center', gap: 8, fontSize: FS.sm }} title={`${p.nome}: ${nf(p.ciclo, 1)} s por peça, até ${nf(p.fluxo_max_pc_h, 0)} peças/h`}>
          <span style={{ color: SUAVE }}>{i + 1}º</span>
          <span>{p.nome}<span style={{ color: SUAVE, fontSize: FS.xs }}> · {p.origem_codigo}{p.produto_codigo ? ` · ${p.produto_codigo}` : ''}</span></span>
          <span style={{ height: 10, background: ZEBRA, borderRadius: 4 }}><span style={{ display: 'block', height: '100%', width: `${(100 * (p.ciclo ?? 0)) / max}%`, background: p.gargalo ? DEST : tom(0.45), borderRadius: 4 }} /></span>
          <span style={{ textAlign: 'right' }}>{nf(p.ciclo, 1)} s · {nf(p.fluxo_max_pc_h, 0)}/h</span>
        </div>
      ))}
    </div>
  )
}

function Serie({ base }: { base: BaseBi }) {
  const max = Math.max(1, ...base.serie.map((s) => s.ocios_h))
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 150, borderBottom: `1px solid ${LINHA}` }}>
        {base.serie.map((s) => {
          const noPeriodo = s.mes >= base.mes_ini && s.mes <= base.mes_fim
          return (
            <span key={s.mes} title={`${mesCurto(s.mes)}: ${nf(s.ocios_h)} h ociosas · ${brl0(s.ocios_rs)} · utilização ${nf(s.util_pct, 1)}%`}
              style={{ flex: 1, minWidth: 10, height: `${Math.max(1, (100 * Math.max(0, s.ocios_h)) / max)}%`, background: noPeriodo ? DEST : tom(0.35), borderRadius: '4px 4px 0 0' }} />
          )
        })}
      </div>
      <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
        {base.serie.map((s) => <span key={s.mes} style={{ flex: 1, minWidth: 10, fontSize: 10, color: SUAVE, textAlign: 'center' }}>{mesCurto(s.mes).slice(0, 3)}</span>)}
      </div>
      <p style={{ fontSize: FS.xs, color: SUAVE, margin: '6px 0 0' }}>Horas ociosas por mês; em destaque, o período escolhido.</p>
    </div>
  )
}

function Calor({ postos }: { postos: PostoBi[] }) {
  const prods = [...new Map(postos.map((p) => [p.comum ? COMUNS : p.produto_id ?? '', p.comum ? 'Comuns da linha' : `${p.produto_codigo} · ${p.produto_nome}`])).entries()]
  const passos = [...new Set(postos.filter((p) => !p.passagem).map((p) => p.nome))]
  const val = (prod: string, passo: string) => postos.filter((p) => (p.comum ? COMUNS : p.produto_id) === prod && p.nome === passo).reduce((a, p) => a + p.carga_h, 0)
  const max = Math.max(1, ...prods.flatMap(([k]) => passos.map((s) => val(k, s))))
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ borderCollapse: 'separate', borderSpacing: 2, fontSize: FS.xs }}>
        <thead><tr><th />{passos.map((s) => <th key={s} style={{ padding: '2px 4px', color: SUAVE, fontWeight: 600, textAlign: 'center', maxWidth: 80 }}>{s}</th>)}</tr></thead>
        <tbody>
          {prods.map(([k, nome]) => (
            <tr key={k}>
              <th style={{ textAlign: 'left', padding: '2px 8px 2px 0', whiteSpace: 'nowrap', color: TXT }}>{nome}</th>
              {passos.map((s) => {
                const v = val(k, s), t = v / max
                return <td key={s} title={`${nome} · ${s}: ${nf(v, 1)} h`} style={{ width: 56, height: 30, textAlign: 'center', borderRadius: 4, background: v > 0 ? tom(t) : ZEBRA, color: v > 0 ? textoSobre(t) : SUAVE }}>{v > 0 ? nf(v, 0) : ''}</td>
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function TabelaPassos({ postos }: { postos: PostoBi[] }) {
  const th: CSSProperties = { textAlign: 'right', padding: '6px 8px', color: SUAVE, fontWeight: 600, fontSize: FS.xs, whiteSpace: 'nowrap' }
  const td: CSSProperties = { textAlign: 'right', padding: '6px 8px', fontSize: FS.sm }
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr>
          <th style={{ ...th, textAlign: 'left' }}>Passo</th><th style={{ ...th, textAlign: 'left' }}>Linha · produto</th><th style={th}>Pessoas</th><th style={th}>Ciclo (s)</th>
          <th style={th}>Peças</th><th style={th}>Capacidade (h)</th><th style={th}>Carga (h)</th><th style={th}>Ociosa (h)</th><th style={th}>Ociosa (R$)</th><th style={th}>Utilização</th>
        </tr></thead>
        <tbody>
          {postos.map((p, i) => (
            <tr key={p.id} style={{ background: i % 2 ? ZEBRA : SUP }}>
              <td style={{ ...td, textAlign: 'left' }}>{p.nome}{p.gargalo ? <strong style={{ color: DEST, fontSize: FS.xs }}> · gargalo</strong> : null}</td>
              <td style={{ ...td, textAlign: 'left', color: SUAVE }}>{p.origem_codigo} · {p.comum ? 'comum' : p.produto_codigo}</td>
              <td style={td}>{nf(p.pessoas, 0)}</td>
              <td style={td}>{p.a_medir ? 'a medir' : p.passagem ? 'passagem' : nf(p.ciclo, 1)}</td>
              <td style={td}>{nf(p.pecas)}</td><td style={td}>{nf(p.cap_h, 1)}</td><td style={td}>{nf(p.carga_h, 1)}</td>
              <td style={td}>{nf(p.ocios_h, 1)}</td><td style={td}>{brl0(p.ocios_rs)}</td><td style={td}>{p.util_pct == null ? '—' : `${nf(p.util_pct, 1)}%`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
