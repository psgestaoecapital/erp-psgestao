'use client'
// Rendimento por ORIGEM e por CORTE, calculado pelo MIX de entrada (decisão do CEO 25/11 · tela 60). O rendimento
// padrão é PRÓPRIO de cada par origem→corte (ex.: bola 283 → coxão mole X%, bola 284 → coxão mole Y%). O esperado de
// cada corte é a soma ponderada das origens que de fato entraram (fn_prod_rendimento_mix); o real é UM número só (nunca
// o corte em dobro). Mostra a matriz Origem × corte (padrão % editável no lugar), o comparativo esperado × real por
// corte com a fonte do dado, a eficiência por dia e a sugestão de padrão pelo histórico (regressão). Genérico para
// qualquer indústria/planta. RD-95 "?" em todo campo/coluna/ação; RD-100 "sistema vinculado", nunca o fornecedor.
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { LineChart, Line, XAxis, YAxis, Tooltip, ReferenceLine, ResponsiveContainer, CartesianGrid } from 'recharts'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { CelulaEditavel } from '@/components/produtividade/CelulaEditavel'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { parseNumBR } from '@/lib/num'

const ROTA = '/dashboard/produtividade/rendimento'
// RD-106: paleta por token do design system PS (fallback só para ambiente sem o token carregado).
const ESP = 'var(--ps-estrutura, #3D2314)', BG = 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 4%, var(--ps-superficie))', GOLD = 'var(--ps-destaque, #C8941A)', LINE = 'var(--ps-borda, #E7DECF)', MUT = 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 55%, transparent)'
const GREEN = 'var(--ps-verde, #166534)', RED = 'var(--ps-vermelho, #B42318)', REDBG = 'color-mix(in srgb, var(--ps-vermelho, #B42318) 10%, var(--ps-superficie))', AMBER = 'var(--ps-amarelo, #92400E)', AMBERBG = 'color-mix(in srgb, var(--ps-amarelo, #92400E) 10%, var(--ps-superficie))'
const WHITE = 'var(--ps-superficie, #FFFFFF)', CREAM = 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 5%, var(--ps-superficie))', REDLINE = 'color-mix(in srgb, var(--ps-vermelho, #B42318) 25%, var(--ps-superficie))', GREENBG = 'color-mix(in srgb, var(--ps-verde, #166534) 8%, var(--ps-superficie))'
const Aj = ({ k }: { k: string }) => <AjudaCampo chave={k} rota={ROTA} />

const brl = (n: number | null | undefined) => n == null ? '—' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const kg = (n: number | null | undefined) => n == null ? '—' : `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} kg`
const pct = (n: number | null | undefined) => n == null ? '—' : `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`
const primeiroDiaMes = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01` }
const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const rotuloFonte = (f: string | null) => f === 'sistema_vinculado' ? 'sistema vinculado' : f === 'apontamento' ? 'apontamento' : '—'

type Plant = { id: string; nome_planta: string }
type Fluxo = { id: string; nome: string }
type OrigemCell = { origem_produto_id: string; origem_codigo: string | null; origem_nome: string | null; estrutura_id: string; kg_entrada: number | null; padrao_pct: number | null; esperado_kg: number | null; fonte_entrada: string | null }
type Corte = { corte_produto_id: string; codigo: string | null; nome: string | null; preco_ref: number | null; esperado_kg: number | null; real_kg: number | null; fonte: string | null; eficiencia_pct: number | null; dif_kg: number | null; dif_rs: number | null; status: string; origens: OrigemCell[] }
type OrigemAgg = { origem_produto_id: string; codigo: string | null; nome: string | null; kg_entrada: number | null; fonte: string | null; soma_padrao_pct: number | null; soma_fora: boolean; real_total_saida: number | null }
type SeriePt = { dia: string; esperado_kg: number | null; real_kg: number | null; eficiencia_pct: number | null }
type MixResp = { ok?: boolean; erro?: string; cortes?: Corte[]; origens?: OrigemAgg[]; serie?: SeriePt[] | null }

type SugOrigem = { origem_produto_id: string; origem_codigo: string | null; origem_nome: string | null; corte_codigo: string | null; corte_nome: string | null; dias: number; pct_atual: number | null; resultado: string; pct_sugerido: number | null; r2: number | null }
type SugCorte = { corte_produto_id: string; corte_codigo: string | null; corte_nome: string | null; n_origens: number; status: string; origens: SugOrigem[] }

const card: React.CSSProperties = { background: WHITE, border: `0.5px solid ${LINE}`, borderRadius: 12, padding: 16 }
const inp: React.CSSProperties = { padding: '7px 9px', fontSize: 13, border: `1px solid ${LINE}`, borderRadius: 7, background: WHITE, color: ESP }
const lab: React.CSSProperties = { fontSize: 12, color: MUT, display: 'block', marginBottom: 3 }
const th: React.CSSProperties = { textAlign: 'right', fontSize: 11.5, color: MUT, fontWeight: 600, padding: '7px 9px', whiteSpace: 'nowrap' }
const td: React.CSSProperties = { textAlign: 'right', fontSize: 13, color: ESP, padding: '8px 9px', borderTop: `0.5px solid ${LINE}`, whiteSpace: 'nowrap' }

export default function RendimentoPage() {
  const { selInfo, sel } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && sel ? sel : null

  const [loading, setLoading] = useState(true)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [plants, setPlants] = useState<Plant[]>([])
  const [plantId, setPlantId] = useState<string | null>(null)
  const [fluxos, setFluxos] = useState<Fluxo[]>([])
  const [fluxoId, setFluxoId] = useState<string>('')
  const [ini, setIni] = useState<string>(primeiroDiaMes())
  const [fim, setFim] = useState<string>(hoje())
  const [data, setData] = useState<MixResp | null>(null)
  const [sugAberto, setSugAberto] = useState(false)

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!empresa) { setLoading(false); return }
    void (async () => {
      setLoading(true); setErro(null)
      const { data: ps, error } = await supabase.from('industrial_plants').select('id, nome_planta').eq('company_id', empresa).eq('is_active', true).order('nome_planta')
      if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar as plantas.')); setLoading(false); return }
      const lst = (ps ?? []) as Plant[]
      setPlants(lst); setPlantId((p) => p ?? lst[0]?.id ?? null); setLoading(false)
    })()
  }, [empresa])

  // raias (fluxos) da planta
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!empresa || !plantId) { setFluxos([]); return }
    void (async () => {
      const { data: fs } = await supabase.from('prod_fluxo').select('id, nome').eq('company_id', empresa).eq('plant_id', plantId).eq('ativo', true).is('deleted_at', null).order('ordem')
      setFluxos((fs ?? []) as Fluxo[])
    })()
  }, [empresa, plantId])

  const carregar = useCallback(async () => {
    if (!empresa || !plantId) { setData(null); return }
    setCarregando(true); setErro(null)
    const { data: r, error } = await supabase.rpc('fn_prod_rendimento_mix', {
      p_company_id: empresa, p_plant_id: plantId, p_data_ini: ini, p_data_fim: fim, p_fluxo_id: fluxoId || null, p_por_dia: true,
    })
    setCarregando(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar o rendimento. Tente de novo.')); setData(null); return }
    const resp = (r ?? {}) as MixResp
    if (!resp.ok) {
      setErro(resp.erro === 'periodo_maximo' ? 'O período não pode passar de 120 dias.' : resp.erro === 'periodo_invalido' ? 'Período inválido: a data final não pode ser anterior à inicial.' : 'Não foi possível carregar o rendimento.')
      setData(null); return
    }
    setData(resp)
  }, [empresa, plantId, ini, fim, fluxoId])

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  async function salvarCelula(estruturaId: string, texto: string): Promise<string | null> {
    if (!empresa || !plantId) return 'Selecione empresa e planta.'
    const t = texto.trim()
    const n = t === '' ? null : parseNumBR(t)
    if (t !== '' && (n == null || n <= 0 || n > 100)) return 'Informe um percentual entre 0 e 100 (ex.: 28,5) ou deixe em branco.'
    const { data: r, error } = await supabase.rpc('fn_prod_estrutura_pct', { p_company_id: empresa, p_plant_id: plantId, p_id: estruturaId, p_rendimento_pct: n, p_fonte_padrao: null })
    if (error) return erroAmigavel(error, 'Não consegui salvar o padrão. Tente de novo.')
    if (!(r as { ok?: boolean })?.ok) return 'Não consegui salvar o padrão. Tente de novo.'
    await carregar(); return null
  }

  const cortes = data?.cortes ?? []
  const origens = data?.origens ?? []
  const serie = (data?.serie ?? []).map((s) => ({ ...s, dlabel: s.dia.slice(8, 10) + '/' + s.dia.slice(5, 7) }))
  const temAlgumReal = cortes.some((c) => c.real_kg != null)

  const totalRs = useMemo(() => {
    let achou = false, soma = 0
    for (const c of (data?.cortes ?? [])) if (c.dif_rs != null) { achou = true; soma += c.dif_rs }
    return achou ? soma : null
  }, [data])

  // célula (origem × corte) → { estrutura_id, padrao_pct }
  const celula = useCallback((origemId: string, corte: Corte): OrigemCell | undefined => corte.origens.find((o) => o.origem_produto_id === origemId), [])

  if (!empresa) return <div style={{ padding: 40, color: MUT, background: BG, minHeight: '100vh' }}>Selecione uma empresa para ver o rendimento.</div>
  if (loading) return <div style={{ padding: 40, color: MUT, background: BG, minHeight: '100vh' }}>Carregando…</div>

  return (
    <div style={{ background: BG, minHeight: '100vh', padding: '20px 16px 60px' }}>
      <div style={{ maxWidth: 1180, margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, color: GOLD, fontWeight: 700 }}>Indústria · Produtividade</div>
            <h1 style={{ fontSize: 22, fontWeight: 800, color: ESP, margin: '2px 0 0' }}>Rendimento por origem e por corte</h1>
            <div style={{ fontSize: 13, color: MUT, marginTop: 2 }}>O esperado de cada corte sai do mix de entrada que de fato aconteceu; o real é um número só.</div>
          </div>
          <Link href="/dashboard/produtividade/mapa" style={{ fontSize: 12.5, color: ESP, textDecoration: 'none', border: `1px solid ${LINE}`, borderRadius: 8, padding: '7px 12px', background: WHITE }}>Adicionar origens/cortes no Mapa →</Link>
        </div>

        {/* Filtros */}
        <div style={{ ...card, marginTop: 14, display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label data-ajuda="prod.rendimento.planta" style={{ minWidth: 190 }}><span style={lab}>Planta <Aj k="prod.rendimento.planta" /></span>
            <select value={plantId ?? ''} onChange={(e) => setPlantId(e.target.value || null)} style={{ ...inp, width: '100%' }} data-testid="rend-planta">
              {plants.length === 0 && <option value="">Nenhuma planta</option>}
              {plants.map((p) => <option key={p.id} value={p.id}>{p.nome_planta}</option>)}
            </select>
          </label>
          <label data-ajuda="prod.rendimento.raia" style={{ minWidth: 170 }}><span style={lab}>Raia (fluxo) <Aj k="prod.rendimento.raia" /></span>
            <select value={fluxoId} onChange={(e) => setFluxoId(e.target.value)} style={{ ...inp, width: '100%' }} data-testid="rend-raia">
              <option value="">Todas as raias</option>
              {fluxos.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
          </label>
          <label data-ajuda="prod.rendimento.periodo"><span style={lab}>De <Aj k="prod.rendimento.periodo" /></span>
            <input type="date" value={ini} max={fim} onChange={(e) => setIni(e.target.value)} style={inp} data-testid="rend-de" />
          </label>
          <label data-ajuda="prod.rendimento.periodo"><span style={lab}>Até</span>
            <input type="date" value={fim} min={ini} onChange={(e) => setFim(e.target.value)} style={inp} data-testid="rend-ate" />
          </label>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <button type="button" onClick={() => setSugAberto(true)} data-testid="rend-sugerir" style={{ background: GOLD, color: WHITE, fontWeight: 700, fontSize: 12.5, padding: '8px 13px', borderRadius: 8, border: 'none', cursor: 'pointer' }}>Sugerir pelo histórico</button>
            <Aj k="prod.rendimento.sugerir" />
          </span>
          {totalRs != null && (
            <div style={{ marginLeft: 'auto', textAlign: 'right' }}>
              <div style={{ fontSize: 12, color: MUT }}>Impacto total no período <Aj k="prod.rendimento.diff_rs" /></div>
              <div style={{ fontSize: 18, fontWeight: 800, color: totalRs >= 0 ? GREEN : RED }}>{totalRs >= 0 ? '+' : ''}{brl(totalRs)}</div>
            </div>
          )}
        </div>

        {erro && <div style={{ ...card, marginTop: 14, background: REDBG, borderColor: REDLINE, color: RED }}>{erro}</div>}
        {carregando && <div style={{ color: MUT, marginTop: 16, fontSize: 13 }}>Carregando rendimento…</div>}

        {!carregando && empresa && plantId && (
          <MontarArvore companyId={empresa} plantId={plantId} ini={ini} fim={fim} fluxoId={fluxoId} cortes={cortes} onReload={carregar} />
        )}
        {!carregando && empresa && plantId && (
          <ConciliacaoExtra companyId={empresa} plantId={plantId} ini={ini} fim={fim} />
        )}
        {!carregando && empresa && plantId && (
          <RendimentoPorLote companyId={empresa} plantId={plantId} ini={ini} fim={fim} />
        )}

        {!carregando && data && cortes.length === 0 && origens.length === 0 && (
          <div style={{ ...card, marginTop: 14, textAlign: 'center', padding: '34px 16px' }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: ESP }}>Nenhuma origem e corte cadastrados nesta planta</div>
            <div style={{ fontSize: 13, color: MUT, margin: '8px auto 16px', maxWidth: 480 }}>Monte as ligações origem→corte na raia do Mapa do fluxo, ou use “Sugerir pelo histórico” para partir do que o sistema vinculado já registrou.</div>
            <Link href="/dashboard/produtividade/mapa" style={{ display: 'inline-block', background: GOLD, color: WHITE, fontWeight: 700, fontSize: 13, padding: '9px 16px', borderRadius: 8, textDecoration: 'none' }}>Abrir o Mapa do fluxo</Link>
          </div>
        )}

        {!carregando && data && (cortes.length > 0 || origens.length > 0) && (
          <>
            {/* Matriz Origem × corte (padrão % editável) */}
            <div style={{ ...card, marginTop: 14, padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: `0.5px solid ${LINE}`, display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 15, fontWeight: 800, color: ESP }}>Origem × corte — padrão (%)</span><Aj k="prod.rendimento.matriz" />
                <span style={{ fontSize: 12, color: MUT, marginLeft: 8 }}>clique numa célula para ajustar o padrão</span>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ borderCollapse: 'collapse', minWidth: 640 }}>
                  <thead>
                    <tr style={{ background: CREAM }}>
                      <th style={{ ...th, textAlign: 'left', position: 'sticky', left: 0, background: CREAM }}>Origem \ Corte <Aj k="prod.rendimento.matriz_celula" /></th>
                      {cortes.map((c) => <th key={c.corte_produto_id} style={th}>{c.codigo ? `${c.codigo}` : ''}<div style={{ fontWeight: 400, color: MUT, maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.nome}</div></th>)}
                      <th style={th}>Soma <Aj k="prod.rendimento.soma" /></th>
                    </tr>
                  </thead>
                  <tbody>
                    {origens.map((o) => (
                      <tr key={o.origem_produto_id}>
                        <td style={{ ...td, textAlign: 'left', position: 'sticky', left: 0, background: WHITE, fontWeight: 600 }}>
                          {o.codigo ? `${o.codigo} · ` : ''}{o.nome ?? 'Origem'}
                          <div style={{ fontWeight: 400, fontSize: 11.5, color: MUT }}>entrada {kg(o.kg_entrada)}{o.fonte ? ` · ${rotuloFonte(o.fonte)}` : ''}</div>
                        </td>
                        {cortes.map((c) => {
                          const cel = celula(o.origem_produto_id, c)
                          return (
                            <td key={c.corte_produto_id} style={{ ...td, textAlign: 'center' }} data-ajuda="prod.rendimento.matriz_celula">
                              {cel ? (
                                <CelulaEditavel testid={`rend-cel-${o.codigo}-${c.codigo}`} tipo="numero" valor={cel.padrao_pct != null ? String(cel.padrao_pct) : ''} vazio="— definir"
                                  rotuloValor={(v) => `${v}%`} onSalvar={(v) => salvarCelula(cel.estrutura_id, v)} largura={70} />
                              ) : <span style={{ color: MUT }}>—</span>}
                            </td>
                          )
                        })}
                        <td style={{ ...td, fontWeight: 700, color: o.soma_fora ? AMBER : GREEN }}>{pct(o.soma_padrao_pct)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {origens.filter((o) => o.soma_padrao_pct != null && (o.soma_padrao_pct < 97 || o.soma_padrao_pct > 102)).map((o) => (
                <div key={o.origem_produto_id} data-testid={`rend-fechamento-${o.codigo}`} style={{ background: REDBG, color: RED, fontSize: 12.5, padding: '8px 16px', borderTop: `0.5px solid ${LINE}` }}>
                  As saídas da bola {o.codigo ? `${o.codigo} · ` : ''}{o.nome} somam {pct(o.soma_padrao_pct)}: {(o.soma_padrao_pct ?? 0) < 97 ? 'falta cadastrar algum corte, osso ou quebra.' : 'há corte a mais ou rendimento acima do real — revise os padrões.'}
                </div>
              ))}
            </div>

            {/* Esperado × real por corte */}
            <div style={{ ...card, marginTop: 14, padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '12px 16px', borderBottom: `0.5px solid ${LINE}`, display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 15, fontWeight: 800, color: ESP }}>Esperado × real por corte</span><Aj k="prod.rendimento.esperado_kg" />
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720 }}>
                  <thead>
                    <tr style={{ background: CREAM }}>
                      <th style={{ ...th, textAlign: 'left' }}>Corte</th>
                      <th style={th}>Esperado <Aj k="prod.rendimento.esperado_kg" /></th>
                      <th style={th}>Real <Aj k="prod.rendimento.real_kg" /></th>
                      <th style={th}>Eficiência <Aj k="prod.rendimento.eficiencia" /></th>
                      <th style={th}>Dif. kg <Aj k="prod.rendimento.diff_kg" /></th>
                      <th style={th}>Dif. R$ <Aj k="prod.rendimento.diff_rs" /></th>
                      <th style={th}>Fonte <Aj k="prod.rendimento.fonte" /></th>
                    </tr>
                  </thead>
                  <tbody>
                    {cortes.map((c) => {
                      const neg = c.dif_kg != null && c.dif_kg < 0, pos = c.dif_kg != null && c.dif_kg > 0
                      return (
                        <tr key={c.corte_produto_id}>
                          <td style={{ ...td, textAlign: 'left' }}>
                            {c.codigo ? `${c.codigo} · ` : ''}{c.nome ?? 'Corte'}
                            {c.status === 'sem_padrao' && <span style={{ marginLeft: 6, fontSize: 11, color: AMBER, background: AMBERBG, padding: '1px 6px', borderRadius: 10 }}>sem padrão</span>}
                          </td>
                          <td style={td}>{kg(c.esperado_kg)}</td>
                          <td style={td}>{kg(c.real_kg)}</td>
                          <td style={{ ...td, fontWeight: 600, color: c.eficiencia_pct == null ? MUT : c.eficiencia_pct >= 100 ? GREEN : RED }}>{pct(c.eficiencia_pct)}</td>
                          <td style={{ ...td, color: c.dif_kg == null ? MUT : neg ? RED : pos ? GREEN : ESP }}>{c.dif_kg != null ? `${c.dif_kg > 0 ? '+' : ''}${kg(c.dif_kg)}` : '—'}</td>
                          <td style={{ ...td, fontWeight: 600, color: c.dif_rs == null ? MUT : neg ? RED : pos ? GREEN : ESP }}>{c.dif_rs != null ? `${c.dif_rs > 0 ? '+' : ''}${brl(c.dif_rs)}` : (c.preco_ref == null ? 'sem preço' : '—')}</td>
                          <td style={{ ...td, color: MUT, fontSize: 12 }}>{rotuloFonte(c.fonte)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              {!temAlgumReal && (
                <div style={{ fontSize: 12.5, color: MUT, padding: '10px 16px', borderTop: `0.5px solid ${LINE}` }}>
                  Sem produção no período — a comparação com o real aparece quando houver dado do sistema vinculado ou apontamento. Os padrões acima continuam valendo como referência.
                </div>
              )}
            </div>

            {/* Eficiência por dia */}
            {serie.length > 0 && (
              <div style={{ ...card, marginTop: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                  <span style={{ fontSize: 15, fontWeight: 800, color: ESP }}>Eficiência por dia</span><Aj k="prod.rendimento.grafico_dia" />
                </div>
                <div style={{ width: '100%', height: 240 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={serie} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke={LINE} strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="dlabel" tick={{ fontSize: 11, fill: MUT }} />
                      <YAxis tick={{ fontSize: 11, fill: MUT }} unit="%" width={48} />
                      <Tooltip formatter={(value) => pct(Number(value))} labelStyle={{ color: ESP }} />
                      <ReferenceLine y={100} stroke={GREEN} strokeDasharray="4 4" />
                      <Line type="monotone" dataKey="eficiencia_pct" name="Eficiência" stroke={GOLD} strokeWidth={2} dot={{ r: 2 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {sugAberto && empresa && plantId && (
        <SugerirModal companyId={empresa} plantId={plantId} cortes={cortes} onFechar={() => setSugAberto(false)} onAplicou={() => { void carregar() }} />
      )}
    </div>
  )
}

// ─────────── Sugerir pelo histórico ───────────
function SugerirModal({ companyId, plantId, cortes, onFechar, onAplicou }: {
  companyId: string; plantId: string; cortes: Corte[]; onFechar: () => void; onAplicou: () => void
}) {
  const [dias, setDias] = useState(60)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [cs, setCs] = useState<SugCorte[]>([])
  const [aplicando, setAplicando] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  // (origem,corte) → estrutura_id, pela matriz já carregada
  const estruturaDe = useCallback((origemId: string, corteId: string): string | undefined => {
    const c = cortes.find((x) => x.corte_produto_id === corteId)
    return c?.origens.find((o) => o.origem_produto_id === origemId)?.estrutura_id
  }, [cortes])

  const carregar = useCallback(async () => {
    setCarregando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_prod_rendimento_sugerir', { p_company_id: companyId, p_plant_id: plantId, p_dias: dias })
    setCarregando(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível calcular as sugestões.')); return }
    const r = (data ?? {}) as { ok?: boolean; cortes?: SugCorte[] }
    if (!r.ok) { setErro('Não foi possível calcular as sugestões.'); return }
    setCs(r.cortes ?? [])
  }, [companyId, plantId, dias])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  async function aprovar(s: SugOrigem, corteId: string, valorTexto: string) {
    const estruturaId = estruturaDe(s.origem_produto_id, corteId)
    if (!estruturaId) { setErro('Essa ligação ainda não existe no cadastro — crie origem→corte no Mapa antes de aprovar.'); return }
    const n = parseNumBR(valorTexto.trim())
    if (n == null || n <= 0 || n > 100) { setErro('Informe um percentual entre 0 e 100.'); return }
    setAplicando(estruturaId); setErro(null); setMsg(null)
    const { data, error } = await supabase.rpc('fn_prod_estrutura_pct', { p_company_id: companyId, p_plant_id: plantId, p_id: estruturaId, p_rendimento_pct: n, p_fonte_padrao: 'historico_aprovado' })
    setAplicando(null)
    if (error) { setErro(erroAmigavel(error, 'Não consegui aprovar. Tente de novo.')); return }
    if (!(data as { ok?: boolean })?.ok) { setErro('Não consegui aprovar. Tente de novo.'); return }
    setMsg(`Padrão de ${s.origem_codigo} → ${s.corte_codigo} atualizado para ${n.toLocaleString('pt-BR')}%.`)
    onAplicou()
  }

  return (
    <div onClick={onFechar} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 80, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '28px 16px', overflowY: 'auto' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: WHITE, borderRadius: 12, padding: 18, width: 'min(760px,100%)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: ESP, display: 'inline-flex', alignItems: 'center', gap: 5 }}>Sugerir padrão pelo histórico<Aj k="prod.rendimento.sugerir" /></div>
          <button onClick={onFechar} style={{ border: 'none', background: 'none', color: MUT, cursor: 'pointer', fontSize: 22, lineHeight: 1 }}>×</button>
        </div>
        <div style={{ fontSize: 12.5, color: MUT, margin: '2px 0 12px' }}>A partir do que o sistema vinculado registrou, o sistema estima o rendimento de cada origem (regressão). Reveja a confiança (R²) e aprove ou ajuste.</div>
        <label data-ajuda="prod.rendimento.sugerir" style={{ fontSize: 12, color: MUT, display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
          Dias de histórico<Aj k="prod.rendimento.sugerir" />
          <select value={dias} onChange={(e) => setDias(Number(e.target.value))} style={{ ...inp, width: 'auto' }} data-testid="sug-dias">
            {[30, 45, 60, 90, 120].map((d) => <option key={d} value={d}>{d} dias</option>)}
          </select>
        </label>
        {msg && <div style={{ background: GREENBG, color: GREEN, padding: '8px 11px', borderRadius: 7, fontSize: 12.5, marginBottom: 10 }}>{msg}</div>}
        {erro && <div style={{ background: REDBG, color: RED, padding: '8px 11px', borderRadius: 7, fontSize: 12.5, marginBottom: 10 }}>{erro}</div>}
        {carregando ? <div style={{ color: MUT, fontSize: 13, padding: 10 }}>Calculando sugestões…</div>
          : cs.length === 0 ? <div style={{ color: MUT, fontSize: 13, padding: 10 }}>Nenhum corte com ligação cadastrada. Crie origem→corte no Mapa primeiro.</div>
          : cs.map((c) => (
            <div key={c.corte_produto_id} style={{ border: `0.5px solid ${LINE}`, borderRadius: 10, marginBottom: 10, overflow: 'hidden' }}>
              <div style={{ background: CREAM, padding: '8px 12px', fontWeight: 700, fontSize: 13.5, color: ESP }}>
                {c.corte_codigo ? `${c.corte_codigo} · ` : ''}{c.corte_nome}
                {c.status === 'muitas_origens' && <span style={{ marginLeft: 8, fontSize: 11.5, color: MUT, fontWeight: 400 }}>3+ origens — sem sugestão automática (ajuste no Mapa)</span>}
              </div>
              {c.origens.length > 0 && (
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr style={{ color: MUT }}>
                    <th style={{ ...th, textAlign: 'left' }}>Origem</th><th style={th}>Atual</th><th style={th}>Sugerido</th>
                    <th style={th}>R² <Aj k="prod.rendimento.sugerir_r2" /></th><th style={th}>Dias</th><th style={{ ...th, textAlign: 'center' }}>Aprovar <Aj k="prod.rendimento.aprovar" /></th>
                  </tr></thead>
                  <tbody>
                    {c.origens.map((s) => <LinhaSug key={s.origem_produto_id} s={s} corteId={c.corte_produto_id} aplicando={aplicando} onAprovar={aprovar} />)}
                  </tbody>
                </table>
              )}
            </div>
          ))}
      </div>
    </div>
  )
}

function LinhaSug({ s, corteId, aplicando, onAprovar }: { s: SugOrigem; corteId: string; aplicando: string | null; onAprovar: (s: SugOrigem, corteId: string, v: string) => void }) {
  const confiavel = s.resultado === 'ok' && s.pct_sugerido != null
  const [valor, setValor] = useState(s.pct_sugerido != null ? String(s.pct_sugerido).replace('.', ',') : '')
  const motivo = s.resultado === 'colinear' ? 'origens muito parecidas — dado insuficiente'
    : s.resultado === 'nao_confiavel' ? 'resultado fora do esperado — reveja no Mapa'
    : s.resultado === 'sem_dados' ? 'poucos dias com entrada e saída' : null
  return (
    <tr>
      <td style={{ ...td, textAlign: 'left' }}>{s.origem_codigo ? `${s.origem_codigo} · ` : ''}{s.origem_nome}</td>
      <td style={td}>{s.pct_atual != null ? pct(s.pct_atual) : '—'}</td>
      <td style={td}>{confiavel ? pct(s.pct_sugerido) : <span style={{ color: MUT, fontSize: 12 }}>{motivo}</span>}</td>
      <td style={{ ...td, color: s.r2 != null && s.r2 >= 0.7 ? GREEN : AMBER }}>{s.r2 != null ? s.r2.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : '—'}</td>
      <td style={td}>{s.dias}</td>
      <td style={{ ...td, textAlign: 'center' }}>
        {confiavel ? (
          <span style={{ display: 'inline-flex', gap: 5, alignItems: 'center' }} data-ajuda="prod.rendimento.aprovar">
            <input value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal" style={{ ...inp, width: 64, padding: '4px 6px', textAlign: 'right' }} data-testid={`sug-valor-${s.origem_codigo}`} />
            <button type="button" disabled={!!aplicando} onClick={() => onAprovar(s, corteId, valor)} data-testid={`sug-aprovar-${s.origem_codigo}`}
              style={{ background: GOLD, color: WHITE, border: 'none', borderRadius: 7, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: aplicando ? 'default' : 'pointer' }}>Aprovar</button>
          </span>
        ) : <span style={{ color: MUT, fontSize: 12 }}>—</span>}
      </td>
    </tr>
  )
}

// ─────────── Montar a árvore da bola em lote (Frioeste PR2) ───────────
type OrigemBusca = { id: string; codigo: string | null; nome: string }
type SugCorteArvore = { produto_id: string; codigo: string | null; nome: string; kg: number; ja_ligado: boolean }
function MontarArvore({ companyId, plantId, ini, fim, fluxoId, cortes, onReload }: {
  companyId: string; plantId: string; ini: string; fim: string; fluxoId: string; cortes: Corte[]; onReload: () => Promise<void>
}) {
  const [aberto, setAberto] = useState(false)
  const [termo, setTermo] = useState('')
  const [origens, setOrigens] = useState<OrigemBusca[]>([])
  const [origemSel, setOrigemSel] = useState<OrigemBusca | null>(null)
  const [sug, setSug] = useState<{ dias: number; produtos: SugCorteArvore[]; nao_mapeados: { codigo: string; descricao: string; kg: number }[] } | null>(null)
  const [marcados, setMarcados] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [testeLig, setTesteLig] = useState(''); const [kgE, setKgE] = useState(''); const [kgS, setKgS] = useState('')
  useEffect(() => {
    let v = true
    void (async () => {
      if (!termo.trim() || origemSel) { setOrigens([]); return }
      const { data } = await supabase.from('prod_produto').select('id, codigo, nome').eq('company_id', companyId).eq('plant_id', plantId).in('papel', ['origem', 'intermediario']).or(`codigo.ilike.%${termo}%,nome.ilike.%${termo}%`).limit(12)
      if (v) setOrigens((data ?? []) as OrigemBusca[])
    })()
    return () => { v = false }
  }, [termo, origemSel, companyId, plantId])
  async function buscarCortes() {
    if (!origemSel) return
    setBusy(true); setMsg(null)
    const { data } = await supabase.rpc('fn_prod_arvore_sugerir_cortes', { p_company_id: companyId, p_plant_id: plantId, p_origem_produto_id: origemSel.id, p_data_ini: ini, p_data_fim: fim })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string; dias?: number; produtos?: SugCorteArvore[]; nao_mapeados?: { codigo: string; descricao: string; kg: number }[] } | null
    if (!r?.ok) { setMsg(r?.erro ?? 'Não foi possível buscar os cortes.'); return }
    setSug({ dias: r.dias ?? 0, produtos: r.produtos ?? [], nao_mapeados: r.nao_mapeados ?? [] })
    const pre: Record<string, string> = {}
    ;(r.produtos ?? []).forEach((p) => { if (p.ja_ligado) pre[p.produto_id] = 'coproduto' })
    setMarcados(pre)
  }
  function toggle(id: string, tipo?: string) { setMarcados((m) => { const n = { ...m }; if (tipo === undefined) { if (n[id]) delete n[id]; else n[id] = 'coproduto' } else n[id] = tipo; return n }) }
  async function gravarLote() {
    if (!origemSel) return
    const itens = Object.entries(marcados).map(([produto_id, tipo_saida]) => ({ produto_id, tipo_saida }))
    if (!itens.length) { setMsg('Marque pelo menos um corte que sai desta bola.'); return }
    setBusy(true)
    const { data } = await supabase.rpc('fn_prod_arvore_salvar_lote', { p_company_id: companyId, p_plant_id: plantId, p_origem_produto_id: origemSel.id, p_fluxo_id: fluxoId || null, p_itens: itens })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string; criadas?: number; existentes?: number } | null
    if (!r?.ok) { setMsg(r?.erro ?? 'Não foi possível gravar as ligações.'); return }
    setMsg(`${r.criadas ?? 0} ligação(ões) criada(s)${r.existentes ? `; ${r.existentes} já existiam` : ''}. Agora defina o rendimento de cada corte na matriz acima.`)
    setSug(null); setOrigemSel(null); setTermo(''); void onReload()
  }
  async function gravarTeste() {
    if (!testeLig) { setMsg('Escolha a ligação (bola → corte) do teste.'); return }
    setBusy(true)
    const { data } = await supabase.rpc('fn_prod_rendimento_teste_salvar', { p_company_id: companyId, p_plant_id: plantId, p_estrutura_id: testeLig, p_kg_entrada: parseNumBR(kgE), p_kg_saida: parseNumBR(kgS), p_obs: null })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string; pct?: number } | null
    if (!r?.ok) { setMsg(r?.erro ?? 'Não foi possível salvar o teste.'); return }
    setMsg(`Teste salvo: rendimento ${r.pct}% (fonte "teste").`); setKgE(''); setKgS(''); setTesteLig(''); void onReload()
  }
  const ligacoes = cortes.flatMap((c) => c.origens.map((o) => ({ id: o.estrutura_id, label: `${o.origem_codigo ? `${o.origem_codigo} · ` : ''}${o.origem_nome ?? ''} → ${c.codigo ? `${c.codigo} · ` : ''}${c.nome ?? ''}` })))
  const TIPOS = [['principal', 'Principal'], ['coproduto', 'Coproduto'], ['subproduto', 'Subproduto (osso, sebo, aparas, quebra)']] as const
  return (
    <div style={{ ...card, marginTop: 14 }} data-testid="rend-montar-arvore">
      <button type="button" onClick={() => setAberto((a) => !a)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: ESP, fontSize: 15, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 6, padding: 0 }}>
        {aberto ? '▾' : '▸'} Montar a árvore da bola em lote<Aj k="prod.rend.montar_arvore" />
      </button>
      {aberto && (
        <div style={{ marginTop: 10, display: 'grid', gap: 10 }}>
          {msg && <div style={{ background: GREENBG, color: GREEN, fontSize: 12.5, padding: '7px 10px', borderRadius: 7 }}>{msg}</div>}
          {!origemSel ? (
            <div data-ajuda="prod.rend.montar_arvore">
              <span style={lab}>Bola (origem)<Aj k="prod.rend.montar_arvore" /></span>
              <input value={termo} onChange={(e) => setTermo(e.target.value)} placeholder="Buscar a bola por código ou nome (ex.: 283)…" style={{ ...inp, width: '100%', maxWidth: 360 }} data-testid="rend-arvore-busca" />
              {origens.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 4, maxWidth: 360 }}>
                  {origens.map((o) => <button key={o.id} type="button" onClick={() => { setOrigemSel(o); setTermo('') }} style={{ textAlign: 'left', background: WHITE, border: `1px solid ${LINE}`, borderRadius: 7, padding: '5px 8px', cursor: 'pointer', color: ESP, fontSize: 12.5 }}><b style={{ color: GOLD }}>{o.codigo}</b> · {o.nome}</button>)}
                </div>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13 }}>Bola: <b style={{ color: GOLD }}>{origemSel.codigo}</b> · {origemSel.nome}</span>
              <button type="button" onClick={() => { setOrigemSel(null); setSug(null) }} style={{ ...inp, cursor: 'pointer' }}>trocar</button>
              <button type="button" disabled={busy} onClick={() => void buscarCortes()} data-testid="rend-arvore-buscar-cortes" style={{ background: GOLD, color: WHITE, border: 'none', borderRadius: 8, padding: '7px 12px', fontWeight: 700, cursor: 'pointer' }}>Buscar cortes do período</button>
            </div>
          )}
          {sug && (
            <div style={{ display: 'grid', gap: 8 }}>
              <div style={{ fontSize: 12.5, color: MUT }}>Cortes que saíram nos {sug.dias} dia(s) em que a bola entrou. Marque os que saem desta bola (inclusive osso, sebo, aparas e quebra):</div>
              <div style={{ display: 'grid', gap: 4, maxHeight: 280, overflowY: 'auto' }} data-testid="rend-arvore-cortes">
                {sug.produtos.map((p) => (
                  <div key={p.produto_id} data-ajuda="prod.rend.montar_arvore" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '4px 6px', borderRadius: 6, background: marcados[p.produto_id] ? GREENBG : WHITE, border: `1px solid ${LINE}` }}>
                    <label data-ajuda="prod.rend.montar_arvore" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: 1, cursor: 'pointer' }}>
                      <input type="checkbox" checked={!!marcados[p.produto_id]} onChange={() => toggle(p.produto_id)} data-testid={`rend-arvore-marca-${p.codigo}`} />
                      <span><b style={{ color: GOLD }}>{p.codigo}</b> · {p.nome} <span style={{ color: MUT }}>· {kg(p.kg)}</span>{p.ja_ligado ? <span style={{ color: GREEN }}> · já ligado</span> : ''}</span>
                    </label>
                    {marcados[p.produto_id] && (
                      <select value={marcados[p.produto_id]} onChange={(e) => toggle(p.produto_id, e.target.value)} style={{ ...inp, fontSize: 12 }}>
                        {TIPOS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    )}
                  </div>
                ))}
                {sug.produtos.length === 0 && <div style={{ color: MUT, fontSize: 12.5 }}>Nenhum corte com código cadastrado saiu nesses dias. Cadastre os códigos do ATAK na tela Produtos primeiro.</div>}
              </div>
              {sug.nao_mapeados.length > 0 && (
                <div style={{ background: AMBERBG, color: AMBER, fontSize: 12, padding: '7px 10px', borderRadius: 7 }} data-testid="rend-arvore-nao-mapeados">
                  {sug.nao_mapeados.length} código(s) saíram sem produto cadastrado (não aparecem acima). Cadastre-os na tela Produtos para entrarem na árvore — ex.: {sug.nao_mapeados.slice(0, 3).map((n) => `${n.codigo} ${n.descricao}`).join('; ')}…
                </div>
              )}
              <div><button type="button" disabled={busy} onClick={() => void gravarLote()} data-testid="rend-arvore-gravar" style={{ background: GOLD, color: WHITE, border: 'none', borderRadius: 8, padding: '8px 16px', fontWeight: 700, cursor: 'pointer' }}>Gravar as ligações marcadas</button></div>
            </div>
          )}
          {ligacoes.length > 0 && (
            <div style={{ borderTop: `0.5px solid ${LINE}`, paddingTop: 8, display: 'grid', gap: 6 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: ESP, display: 'inline-flex', alignItems: 'center' }}>Teste de rendimento (pesagem)<Aj k="prod.rend.teste" /></span>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <label data-ajuda="prod.rend.teste"><span style={lab}>Ligação (bola → corte)</span><select value={testeLig} onChange={(e) => setTesteLig(e.target.value)} style={{ ...inp, maxWidth: 320 }} data-testid="rend-teste-ligacao"><option value="">— escolher —</option>{ligacoes.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</select></label>
                <label data-ajuda="prod.rend.teste"><span style={lab}>kg da bola (entrada)</span><input value={kgE} onChange={(e) => setKgE(e.target.value)} inputMode="decimal" style={{ ...inp, width: 120 }} data-testid="rend-teste-entrada" /></label>
                <label data-ajuda="prod.rend.teste"><span style={lab}>kg do corte (saída)</span><input value={kgS} onChange={(e) => setKgS(e.target.value)} inputMode="decimal" style={{ ...inp, width: 120 }} data-testid="rend-teste-saida" /></label>
                <button type="button" disabled={busy} onClick={() => void gravarTeste()} data-testid="rend-teste-gravar" style={{ ...inp, cursor: 'pointer', fontWeight: 700 }}>Salvar teste</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ─────────── Conciliação: saídas fora da árvore + tolerância (Frioeste PR2) ───────────
function ConciliacaoExtra({ companyId, plantId, ini, fim }: { companyId: string; plantId: string; ini: string; fim: string }) {
  const [fora, setFora] = useState<{ codigo: string; descricao: string; kg: number }[] | null>(null)
  const [tol, setTol] = useState('3')
  useEffect(() => {
    let v = true
    void (async () => {
      const { data } = await supabase.rpc('fn_prod_saidas_fora_arvore', { p_company_id: companyId, p_plant_id: plantId, p_data_ini: ini, p_data_fim: fim })
      const r = data as { ok?: boolean; fora?: { codigo: string; descricao: string; kg: number }[] } | null
      if (v) setFora(r?.ok ? (r.fora ?? []) : [])
    })()
    return () => { v = false }
  }, [companyId, plantId, ini, fim])
  return (
    <div style={{ ...card, marginTop: 14 }} data-testid="rend-conciliacao-extra">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <span style={{ fontSize: 15, fontWeight: 800, color: ESP, display: 'inline-flex', alignItems: 'center' }}>Saídas do ATAK fora da árvore<Aj k="prod.rend.fora_arvore" /></span>
        <label data-ajuda="prod.rend.tolerancia" style={{ fontSize: 12, color: MUT, display: 'inline-flex', alignItems: 'center', gap: 6 }}>Tolerância ± p.p.<Aj k="prod.rend.tolerancia" /><input value={tol} onChange={(e) => setTol(e.target.value)} inputMode="decimal" style={{ ...inp, width: 60 }} data-testid="rend-tolerancia" /></label>
      </div>
      <div style={{ fontSize: 12, color: MUT, margin: '4px 0 8px' }}>Semáforo de desempenho usa ±{tol} p.p. entre esperado e real (não bloqueia).</div>
      {fora === null ? <div style={{ color: MUT, fontSize: 12.5 }}>Carregando…</div>
        : fora.length === 0 ? <div style={{ background: GREENBG, color: GREEN, fontSize: 12.5, padding: '8px 10px', borderRadius: 7 }} data-testid="rend-fora-vazio">✓ Nenhuma saída fora da árvore no período — nada some em silêncio.</div>
        : <div style={{ display: 'grid', gap: 3, maxHeight: 240, overflowY: 'auto' }} data-testid="rend-fora-lista">
            <div style={{ fontSize: 12, color: RED }}>{fora.length} código(s) saíram da desossa e não estão em nenhuma família/estrutura. Cadastre a família (tela Produtos) ou a ligação (acima) para entrarem na conciliação:</div>
            {fora.map((x) => <div key={x.codigo} style={{ fontSize: 12.5, color: ESP, padding: '4px 6px', border: `1px solid ${LINE}`, borderRadius: 6 }}><b style={{ color: GOLD }}>{x.codigo}</b> · {x.descricao} <span style={{ color: MUT }}>· {kg(x.kg)}</span></div>)}
          </div>}
    </div>
  )
}

// ─────────── Rendimento por LOTE de desossa (tela 60 · req 9e85b2c0) ───────────
// Rastro de cada lote de carcaça/matéria-prima que entrou: real × padrão por corte, desvio kg/% e R$.
// Genérico para qualquer indústria/planta; RD-100 "sistema vinculado", nunca o fornecedor.
type SaidaLote = { produto_id: string; codigo: string | null; nome: string | null; tipo_saida: string | null; padrao_pct: number | null; esperado_kg: number | null; real_kg: number | null; real_pct: number | null; diff_kg: number | null; diff_pct: number | null; preco_ref: number | null; diff_rs: number | null }
type OrigemLote = { origem_produto_id: string; origem_codigo: string | null; origem_nome: string | null; origem_kg: number | null; tem_real: boolean; soma_padrao_pct: number | null; soma_fora_100: boolean; saidas: SaidaLote[] }
type Lote = { lote: string; data: string | null; origens: OrigemLote[] }
type LoteResp = { ok?: boolean; erro?: string; lotes?: Lote[] }
// Alerta de desvio por lote (req f8857818): corte cujo real ficou fora da faixa do padrão (tolerância por planta).
type Alerta = { lote: string; data: string | null; origem_codigo: string | null; origem_nome: string | null; corte_codigo: string | null; corte_nome: string | null; padrao_pct: number | null; real_pct: number | null; diff_pct: number | null; diff_kg: number | null; diff_rs: number | null; direcao: string }
type AlertaResp = { ok?: boolean; total?: number; tolerancia_pct?: number; alertas?: Alerta[] }

function RendimentoPorLote({ companyId, plantId, ini, fim }: { companyId: string; plantId: string; ini: string; fim: string }) {
  const [aberto, setAberto] = useState(false)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [lotes, setLotes] = useState<Lote[] | null>(null)
  const [alertas, setAlertas] = useState<Alerta[] | null>(null)
  const [tolAlerta, setTolAlerta] = useState<number | null>(null)

  const carregar = useCallback(async () => {
    setCarregando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_prod_rendimento_por_lote', { p_company_id: companyId, p_plant_id: plantId, p_data_ini: ini, p_data_fim: fim })
    if (error) { setCarregando(false); setErro(erroAmigavel(error, 'Não foi possível carregar o rendimento por lote. Tente de novo.')); setLotes(null); setAlertas(null); return }
    const resp = (data ?? {}) as LoteResp
    if (!resp.ok) { setCarregando(false); setErro(resp.erro === 'periodo_invalido' ? 'Período inválido: a data final não pode ser anterior à inicial.' : 'Não foi possível carregar o rendimento por lote.'); setLotes(null); setAlertas(null); return }
    setLotes(resp.lotes ?? [])
    // Alertas de desvio fora da tolerância (mesmo período/planta). Não derruba o rastro se falhar.
    const { data: ad } = await supabase.rpc('fn_prod_rendimento_lote_alertas', { p_company_id: companyId, p_plant_id: plantId, p_data_ini: ini, p_data_fim: fim })
    const ar = (ad ?? {}) as AlertaResp
    if (ar.ok) { setAlertas(ar.alertas ?? []); setTolAlerta(ar.tolerancia_pct ?? null) } else { setAlertas(null); setTolAlerta(null) }
    setCarregando(false)
  }, [companyId, plantId, ini, fim])

  // recarrega quando já aberto e o período/planta muda
  useEffect(() => { if (aberto) void carregar() }, [aberto, carregar])

  return (
    <div style={{ ...card, marginTop: 14, padding: 0, overflow: 'hidden' }}>
      <button type="button" data-testid="rend-lote-toggle" onClick={() => setAberto((a) => !a)}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 6, padding: '12px 16px', background: CREAM, border: 'none', borderBottom: aberto ? `0.5px solid ${LINE}` : 'none', cursor: 'pointer', textAlign: 'left' }}>
        <span style={{ fontSize: 15, fontWeight: 800, color: ESP }}>{aberto ? 'Rendimento por lote (rastro)' : 'Ver rendimento por lote (rastro)'}</span>
        <Aj k="prod.rendimento.por_lote" />
        <span style={{ marginLeft: 'auto', fontSize: 12.5, color: MUT }}>{aberto ? 'ocultar ▲' : 'cada lote de desossa separado ▼'}</span>
      </button>

      {aberto && (
        <div style={{ padding: '4px 0 2px' }}>
          {erro && <div style={{ background: REDBG, color: RED, fontSize: 12.5, padding: '10px 16px' }}>{erro}</div>}
          {carregando && <div style={{ color: MUT, fontSize: 13, padding: '14px 16px' }}>Carregando rendimento por lote…</div>}
          {!carregando && alertas && alertas.length > 0 && (
            <div data-testid="rend-lote-alertas" style={{ background: REDBG, borderBottom: `0.5px solid ${LINE}`, padding: '10px 16px 12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <span style={{ fontSize: 13.5, fontWeight: 800, color: RED }}>{alertas.length} desvio{alertas.length > 1 ? 's' : ''} fora da tolerância{tolAlerta != null ? ` (± ${pct(tolAlerta)})` : ''}</span>
                <Aj k="prod.rendimento.alerta_desvio" />
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 560 }}>
                  <thead>
                    <tr style={{ background: WHITE }}>
                      <th style={{ ...th, textAlign: 'left' }}>Lote</th>
                      <th style={{ ...th, textAlign: 'left' }}>Corte</th>
                      <th style={th}>Padrão</th>
                      <th style={th}>Real %</th>
                      <th style={th}>Dif. p.p.</th>
                      <th style={th}>Dif. kg</th>
                      <th style={th}>Dif. R$</th>
                    </tr>
                  </thead>
                  <tbody>
                    {alertas.map((a, i) => {
                      const abaixo = a.direcao === 'abaixo'
                      return (
                        <tr key={`${a.lote}-${a.corte_codigo ?? ''}-${i}`} data-testid={`rend-lote-alerta-${a.lote}`}>
                          <td style={{ ...td, textAlign: 'left' }}>{a.lote}{a.data ? ` · ${new Date(`${a.data}T00:00:00`).toLocaleDateString('pt-BR')}` : ''}</td>
                          <td style={{ ...td, textAlign: 'left' }}>{a.corte_codigo ? `${a.corte_codigo} · ` : ''}{a.corte_nome ?? 'Corte'}</td>
                          <td style={td}>{pct(a.padrao_pct)}</td>
                          <td style={td}>{pct(a.real_pct)}</td>
                          <td style={{ ...td, fontWeight: 600, color: abaixo ? RED : GREEN }}>{a.diff_pct != null ? `${a.diff_pct > 0 ? '+' : ''}${pct(a.diff_pct)}` : '—'}</td>
                          <td style={{ ...td, color: abaixo ? RED : GREEN }}>{a.diff_kg != null ? `${a.diff_kg > 0 ? '+' : ''}${kg(a.diff_kg)}` : '—'}</td>
                          <td style={{ ...td, fontWeight: 600, color: abaixo ? RED : GREEN }}>{a.diff_rs != null ? `${a.diff_rs > 0 ? '+' : ''}${brl(a.diff_rs)}` : '—'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {!carregando && alertas && alertas.length === 0 && lotes && lotes.length > 0 && (
            <div data-testid="rend-lote-alertas-vazio" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: GREEN, padding: '10px 16px', borderBottom: `0.5px solid ${LINE}` }}>
              Nenhum corte fora da tolerância{tolAlerta != null ? ` de ± ${pct(tolAlerta)}` : ''} nos lotes do período.<Aj k="prod.rendimento.alerta_desvio" />
            </div>
          )}
          {!carregando && lotes && lotes.length === 0 && (
            <div style={{ fontSize: 12.5, color: MUT, padding: '14px 16px' }}>
              Nenhum lote de desossa com produção no período. O rastro por lote aparece quando há entrada de origem e saída de cortes registradas no sistema vinculado nessas datas.
            </div>
          )}
          {!carregando && lotes && lotes.map((l) => (
            <div key={l.lote} data-testid={`rend-lote-${l.lote}`} style={{ borderBottom: `0.5px solid ${LINE}`, padding: '10px 16px 14px' }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                <span style={{ fontSize: 13.5, fontWeight: 800, color: ESP }}>Lote {l.lote} <Aj k="prod.rendimento.lote" /></span>
                {l.data && <span style={{ fontSize: 12, color: MUT }}>{new Date(`${l.data}T00:00:00`).toLocaleDateString('pt-BR')}</span>}
              </div>
              {l.origens.map((o) => (
                <div key={o.origem_produto_id} style={{ marginTop: 6 }}>
                  <div style={{ fontSize: 12.5, color: ESP, fontWeight: 600 }}>
                    {o.origem_codigo ? `${o.origem_codigo} · ` : ''}{o.origem_nome ?? 'Origem'}
                    <span style={{ fontWeight: 400, color: MUT }}> · entrada {kg(o.origem_kg)}</span>
                    <span style={{ fontWeight: 600, marginLeft: 8, color: o.soma_fora_100 ? AMBER : GREEN }}>soma padrão {pct(o.soma_padrao_pct)} <Aj k="prod.rendimento.soma" /></span>
                  </div>
                  <div style={{ overflowX: 'auto', marginTop: 4 }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
                      <thead>
                        <tr style={{ background: WHITE }}>
                          <th style={{ ...th, textAlign: 'left' }}>Corte</th>
                          <th style={th}>Padrão <Aj k="prod.rendimento.padrao_pct" /></th>
                          <th style={th}>Esperado <Aj k="prod.rendimento.esperado_kg" /></th>
                          <th style={th}>Real <Aj k="prod.rendimento.real_kg" /></th>
                          <th style={th}>Real % <Aj k="prod.rendimento.real_pct" /></th>
                          <th style={th}>Dif. p.p. <Aj k="prod.rendimento.diff_pct" /></th>
                          <th style={th}>Dif. kg <Aj k="prod.rendimento.diff_kg" /></th>
                          <th style={th}>Dif. R$ <Aj k="prod.rendimento.diff_rs" /></th>
                        </tr>
                      </thead>
                      <tbody>
                        {o.saidas.map((s) => {
                          const neg = s.diff_kg != null && s.diff_kg < 0, pos = s.diff_kg != null && s.diff_kg > 0
                          return (
                            <tr key={s.produto_id}>
                              <td style={{ ...td, textAlign: 'left' }}>{s.codigo ? `${s.codigo} · ` : ''}{s.nome ?? 'Corte'}</td>
                              <td style={td}>{pct(s.padrao_pct)}</td>
                              <td style={td}>{kg(s.esperado_kg)}</td>
                              <td style={td}>{s.real_kg == null ? '—' : kg(s.real_kg)}</td>
                              <td style={td}>{pct(s.real_pct)}</td>
                              <td style={{ ...td, color: s.diff_pct == null ? MUT : s.diff_pct < 0 ? RED : s.diff_pct > 0 ? GREEN : ESP }}>{s.diff_pct != null ? `${s.diff_pct > 0 ? '+' : ''}${pct(s.diff_pct)}` : '—'}</td>
                              <td style={{ ...td, color: s.diff_kg == null ? MUT : neg ? RED : pos ? GREEN : ESP }}>{s.diff_kg != null ? `${s.diff_kg > 0 ? '+' : ''}${kg(s.diff_kg)}` : '—'}</td>
                              <td style={{ ...td, fontWeight: 600, color: s.diff_rs == null ? MUT : neg ? RED : pos ? GREEN : ESP }}>{s.diff_rs != null ? `${s.diff_rs > 0 ? '+' : ''}${brl(s.diff_rs)}` : (s.preco_ref == null ? 'sem preço' : '—')}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  {!o.tem_real && <div style={{ fontSize: 12, color: MUT, marginTop: 3 }}>Sem kg real de entrada deste lote — só o padrão vale como referência.</div>}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
