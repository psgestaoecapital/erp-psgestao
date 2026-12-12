'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useEmpresaSelecionada, usePropriedade } from '@/lib/agro/usePecuaria'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ESP = '#3D2314'
const BG = '#FAF7F2'
const GOLD = '#C8941A'
const LINE = '#E7DECF'
const ESP60 = 'rgba(61,35,20,0.6)'
const GREEN = '#5C8D3F'
const YELLOW = '#C8941A'
const RED = '#C44536'

const ROTA = '/dashboard/agro/reproducao'

type Animal = { id: string; identificacao: string | null; categoria: string; sexo: 'M' | 'F' | null }
type Touro = { id: string; identificacao: string | null }
type Evento = { animal_id: string; estado: string; data: string; previsao_parto: string | null }
type Ultimo = { estado: string; data: string; previsao_parto: string | null }
type TipoEvento = 'estacao_monta' | 'iatf' | 'diagnostico' | 'parida'

const hoje = () => new Date().toISOString().slice(0, 10)

export default function ReproducaoPage() {
  const { companyId } = useEmpresaSelecionada()
  const { propriedade, loading: loadingProp } = usePropriedade(companyId)
  const propriedadeId = propriedade?.id ?? null

  if (!companyId) return (
    <div style={{ background: BG, color: ESP60, minHeight: '100%' }} className="p-6 text-sm">
      Selecione uma empresa específica para abrir a Reprodução.
    </div>
  )
  if (loadingProp) return <div style={{ background: BG }} className="p-6" />
  if (!propriedade) return (
    <div style={{ background: BG, color: ESP60, minHeight: '100%' }} className="p-6 text-sm">
      Esta empresa não tem propriedade cadastrada.
    </div>
  )

  return (
    <div style={{ background: BG, color: ESP, minHeight: '100%' }} className="p-4 sm:p-6">
      <header className="max-w-5xl mx-auto mb-4">
        <div className="text-xs uppercase tracking-widest font-semibold" style={{ color: GOLD }}>Pecuária · {propriedade.nome}</div>
        <h1 className="text-2xl sm:text-3xl mt-1" style={{ fontFamily: 'ui-serif,Georgia,serif', fontWeight: 600 }}>Reprodução &amp; Cria</h1>
        <p className="text-sm mt-1" style={{ color: ESP60 }}>Estação de monta, IATF, diagnóstico de gestação e parição por matriz.</p>
      </header>
      <div className="max-w-5xl mx-auto">
        <Cria companyId={companyId} propriedadeId={propriedadeId!} />
      </div>
    </div>
  )
}

function Cria({ companyId, propriedadeId }: { companyId: string; propriedadeId: string }) {
  const [matrizes, setMatrizes] = useState<Animal[]>([])
  const [touros, setTouros] = useState<Touro[]>([])
  const [ultimo, setUltimo] = useState<Record<string, Ultimo | null>>({})
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState(false)

  const [tipo, setTipo] = useState<TipoEvento>('diagnostico')
  const [data, setData] = useState(hoje())
  const [touroId, setTouroId] = useState('')
  const [dgMetodo, setDgMetodo] = useState<'toque' | 'ecografia' | 'visual'>('toque')
  const [previsao, setPrevisao] = useState('')
  const [observacao, setObservacao] = useState('')
  // por animal: o estado escolhido no diagnóstico (prenha/vazia); IATF e parição valem para todos os marcados
  const [marcado, setMarcado] = useState<Record<string, boolean>>({})
  const [dg, setDg] = useState<Record<string, 'prenha' | 'vazia'>>({})
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)

  const carregar = useCallback(async () => {
    setLoading(true); setErro(false)
    try {
      const [{ data: a, error: e1 }, { data: t }] = await Promise.all([
        supabase.from('erp_pec_animal')
          .select('id, identificacao, categoria, sexo')
          .eq('company_id', companyId).eq('propriedade_id', propriedadeId).eq('status', 'ativo')
          .in('categoria', ['matriz', 'novilha']).order('identificacao').limit(1000),
        supabase.from('erp_pec_animal')
          .select('id, identificacao')
          .eq('company_id', companyId).eq('propriedade_id', propriedadeId).eq('status', 'ativo')
          .eq('sexo', 'M').order('identificacao').limit(500),
      ])
      if (e1) throw e1
      const lst = (a as Animal[]) ?? []
      setMatrizes(lst)
      setTouros((t as Touro[]) ?? [])
      if (lst.length > 0) {
        const { data: ev } = await supabase.from('erp_pec_repro_evento')
          .select('animal_id, estado, data, previsao_parto')
          .eq('company_id', companyId)
          .in('animal_id', lst.map((x) => x.id))
          .order('data', { ascending: false })
        const ult: Record<string, Ultimo | null> = {}
        for (const e of (ev ?? []) as Evento[]) {
          if (!ult[e.animal_id]) ult[e.animal_id] = { estado: e.estado, data: e.data, previsao_parto: e.previsao_parto }
        }
        setUltimo(ult)
      } else {
        setUltimo({})
      }
    } catch {
      setErro(true)
    } finally {
      setLoading(false)
    }
  }, [companyId, propriedadeId])
  useEffect(() => { void carregar() }, [carregar])

  const kpis = useMemo(() => {
    const vals = Object.values(ultimo)
    const prenhas = vals.filter((u) => u?.estado === 'prenha').length
    const vazias = vals.filter((u) => u?.estado === 'vazia').length
    const limite = new Date(); limite.setDate(limite.getDate() + 60)
    const partos = vals.filter((u) => u?.estado === 'prenha' && u.previsao_parto && new Date(u.previsao_parto) <= limite && new Date(u.previsao_parto) >= new Date(hoje())).length
    return { prenhas, vazias, partos }
  }, [ultimo])

  const nMarcados = Object.values(marcado).filter(Boolean).length

  const salvar = async () => {
    setBusy(true); setMsg(null)
    const ids = Object.entries(marcado).filter(([, v]) => v).map(([id]) => id)
    if (ids.length === 0) { setMsg({ tipo: 'erro', texto: 'Marque ao menos 1 fêmea.' }); setBusy(false); return }
    if (tipo === 'diagnostico') {
      const semDg = ids.filter((id) => !dg[id])
      if (semDg.length > 0) { setMsg({ tipo: 'erro', texto: `Marque prenha ou vazia em ${semDg.length} fêmea(s) antes de salvar.` }); setBusy(false); return }
    }
    let criados = 0; const erros: string[] = []
    for (const animalId of ids) {
      const estado = tipo === 'iatf' ? 'iatf' : tipo === 'parida' ? 'parida' : tipo === 'estacao_monta' ? 'estacao_monta' : dg[animalId]
      const { error } = await supabase.rpc('fn_pec_repro_registrar', {
        p_company_id: companyId, p_propriedade_id: propriedadeId, p_animal_id: animalId,
        p_data: data, p_estado: estado,
        p_dg_metodo: tipo === 'diagnostico' ? dgMetodo : null,
        p_touro_id: (tipo === 'iatf' || tipo === 'estacao_monta') && touroId ? touroId : null,
        p_previsao_parto: tipo === 'diagnostico' && estado === 'prenha' && previsao ? previsao : null,
        p_observacao: observacao || null, p_id: null,
      })
      if (error) erros.push(`${animalId.slice(0, 8)}: ${erroAmigavel(error)}`); else criados++
    }
    setBusy(false)
    if (criados > 0) {
      setMsg({ tipo: 'ok', texto: `Registrado em ${criados} fêmea${criados === 1 ? '' : 's'}${erros.length ? ` · ${erros.length} com erro` : ''}` })
      setMarcado({}); setDg({}); void carregar()
    } else {
      setMsg({ tipo: 'erro', texto: erros[0] ?? 'Nenhum evento registrado.' })
    }
  }

  if (loading) return <div className="text-sm" style={{ color: ESP60 }}>Carregando…</div>
  if (erro) return (
    <div className="text-sm" style={{ color: ESP60 }}>
      Não foi possível carregar a reprodução.{' '}
      <button type="button" onClick={() => void carregar()} style={{ color: GOLD, fontWeight: 700, textDecoration: 'underline', cursor: 'pointer' }}>Tentar de novo</button>
    </div>
  )

  const corEstado = (est: string | undefined): string =>
    est === 'prenha' ? GREEN : est === 'vazia' ? YELLOW : est === 'descarte_repro' ? RED : est === 'parida' ? GOLD : est === 'estacao_monta' ? ESP : ESP60
  const rotuloEstado = (est: string | undefined): string =>
    est === 'estacao_monta' ? 'em estação de monta' : est === 'descarte_repro' ? 'descarte reprodutivo' : (est ?? '')
  const inp = 'w-full rounded-xl px-3 py-2 text-sm'
  const inpStyle = { border: `1px solid ${LINE}`, background: '#fff', color: ESP }

  return (
    <div className="space-y-4">
      {/* KPIs */}
      <div className="grid grid-cols-3 gap-3">
        <Kpi label="Prenhas" chave="agro.reproducao.kpi_prenhas" value={kpis.prenhas} color={GREEN} />
        <Kpi label="Vazias" chave="agro.reproducao.kpi_vazias" value={kpis.vazias} color={YELLOW} />
        <Kpi label="Partos previstos (60d)" chave="agro.reproducao.kpi_partos" value={kpis.partos} color={GOLD} />
      </div>

      {/* Formulário do evento */}
      <section className="rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3" style={{ background: '#fff', border: `1px solid ${LINE}` }}>
        <div data-ajuda="agro.reproducao.evento">
          <label className="block text-[11px] uppercase tracking-wider mb-1 font-semibold flex items-center gap-1" style={{ color: ESP60 }}>
            Tipo de evento<AjudaCampo chave="agro.reproducao.evento" rota={ROTA} />
          </label>
          <select className={inp} style={inpStyle} value={tipo} onChange={(e) => setTipo(e.target.value as TipoEvento)}>
            <option value="estacao_monta">Entrada na estação de monta</option>
            <option value="diagnostico">Diagnóstico de gestação</option>
            <option value="iatf">IATF (inseminação)</option>
            <option value="parida">Parição</option>
          </select>
        </div>
        <div data-ajuda="agro.reproducao.data">
          <label className="block text-[11px] uppercase tracking-wider mb-1 font-semibold flex items-center gap-1" style={{ color: ESP60 }}>
            Data<AjudaCampo chave="agro.reproducao.data" rota={ROTA} />
          </label>
          <input type="date" className={inp} style={inpStyle} value={data} onChange={(e) => setData(e.target.value)} />
        </div>
        {(tipo === 'iatf' || tipo === 'estacao_monta') && (
          <div data-ajuda="agro.reproducao.touro">
            <label className="block text-[11px] uppercase tracking-wider mb-1 font-semibold flex items-center gap-1" style={{ color: ESP60 }}>
              Touro / sêmen<AjudaCampo chave="agro.reproducao.touro" rota={ROTA} />
            </label>
            <select className={inp} style={inpStyle} value={touroId} onChange={(e) => setTouroId(e.target.value)}>
              <option value="">— sem registro —</option>
              {touros.map((t) => <option key={t.id} value={t.id}>{t.identificacao || t.id.slice(0, 8)}</option>)}
            </select>
          </div>
        )}
        {tipo === 'diagnostico' && (
          <>
            <div data-ajuda="agro.reproducao.dg_metodo">
              <label className="block text-[11px] uppercase tracking-wider mb-1 font-semibold flex items-center gap-1" style={{ color: ESP60 }}>
                Método do diagnóstico<AjudaCampo chave="agro.reproducao.dg_metodo" rota={ROTA} />
              </label>
              <select className={inp} style={inpStyle} value={dgMetodo} onChange={(e) => setDgMetodo(e.target.value as typeof dgMetodo)}>
                <option value="toque">Toque</option>
                <option value="ecografia">Ecografia</option>
                <option value="visual">Visual</option>
              </select>
            </div>
            <div data-ajuda="agro.reproducao.previsao">
              <label className="block text-[11px] uppercase tracking-wider mb-1 font-semibold flex items-center gap-1" style={{ color: ESP60 }}>
                Previsão de parto<AjudaCampo chave="agro.reproducao.previsao" rota={ROTA} />
              </label>
              <input type="date" className={inp} style={inpStyle} value={previsao} onChange={(e) => setPrevisao(e.target.value)} />
            </div>
          </>
        )}
        <div className="sm:col-span-3" data-ajuda="agro.reproducao.observacao">
          <label className="block text-[11px] uppercase tracking-wider mb-1 font-semibold flex items-center gap-1" style={{ color: ESP60 }}>
            Observação<AjudaCampo chave="agro.reproducao.observacao" rota={ROTA} />
          </label>
          <input type="text" className={inp} style={inpStyle} value={observacao} onChange={(e) => setObservacao(e.target.value)} placeholder="Opcional" />
        </div>
      </section>

      {/* Lista das fêmeas */}
      <section className="rounded-2xl overflow-hidden" data-ajuda="agro.reproducao.animais" style={{ background: '#fff', border: `1px solid ${LINE}` }}>
        <div className="p-3 text-sm border-b flex items-center gap-1" style={{ borderColor: LINE, color: ESP60 }}>
          <span>{matrizes.length} matriz(es)/novilha(s) ativa(s) · {nMarcados} marcada(s)</span>
          <AjudaCampo chave="agro.reproducao.animais" rota={ROTA} />
        </div>
        {matrizes.length === 0 ? (
          <div className="p-6 text-center text-sm" style={{ color: ESP60 }}>
            Sem matrizes ou novilhas ativas nesta propriedade. Cadastre fêmeas no Rebanho para começar a Cria.
          </div>
        ) : matrizes.map((a) => {
          const ult = ultimo[a.id]
          const cor = corEstado(ult?.estado)
          const isMarcado = !!marcado[a.id]
          return (
            <div key={a.id} className="flex items-center gap-2 p-3 text-sm flex-wrap" style={{ borderTop: `1px solid ${LINE}` }}>
              <label className="flex items-center gap-2 flex-1 min-w-[160px] cursor-pointer" data-ajuda="agro.reproducao.animais">
                <input type="checkbox" checked={isMarcado} onChange={(e) => setMarcado((m) => ({ ...m, [a.id]: e.target.checked }))} />
                <span>
                  <span className="font-semibold" style={{ color: ESP }}>{a.identificacao || '(sem brinco)'}</span>
                  <span className="block text-xs capitalize" style={{ color: ESP60 }}>
                    {a.categoria.replace('_', ' ')}
                    {ult && (<> · <span style={{ color: cor, fontWeight: 600 }}>{rotuloEstado(ult.estado)}</span> em {ult.data}{ult.estado === 'prenha' && ult.previsao_parto ? ` · parto ${ult.previsao_parto}` : ''}</>)}
                  </span>
                </span>
              </label>
              {tipo === 'diagnostico' && isMarcado && (
                <div className="flex gap-1">
                  {(['prenha', 'vazia'] as const).map((opt) => (
                    <button key={opt} type="button" onClick={() => setDg((d) => ({ ...d, [a.id]: opt }))}
                      className="text-[11px] px-2 py-1 rounded-lg font-semibold capitalize"
                      style={{
                        background: dg[a.id] === opt ? (opt === 'prenha' ? GREEN : YELLOW) : '#fff',
                        color: dg[a.id] === opt ? '#fff' : ESP,
                        border: `1px solid ${dg[a.id] === opt ? 'transparent' : LINE}`,
                      }}>
                      {opt}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </section>

      {msg && (
        <div className="rounded-xl p-3 text-sm" style={{
          background: msg.tipo === 'ok' ? '#EAF5DC' : '#FCEBEB',
          color: msg.tipo === 'ok' ? GREEN : RED,
          border: `1px solid ${msg.tipo === 'ok' ? GREEN : RED}`,
        }}>
          {msg.texto}
        </div>
      )}

      <div className="flex justify-end">
        <button type="button" onClick={() => void salvar()} disabled={busy || nMarcados === 0}
          className="px-5 py-2.5 rounded-xl text-sm font-semibold"
          style={{ background: busy || nMarcados === 0 ? LINE : GOLD, color: busy || nMarcados === 0 ? ESP60 : '#fff', cursor: busy || nMarcados === 0 ? 'default' : 'pointer' }}>
          {busy ? 'Registrando…' : `Registrar evento em ${nMarcados} fêmea${nMarcados === 1 ? '' : 's'}`}
        </button>
      </div>
    </div>
  )
}

function Kpi({ label, value, color, chave }: { label: string; value: number; color: string; chave: string }) {
  return (
    <div className="rounded-2xl p-4" style={{ background: '#fff', border: `1px solid ${LINE}` }}>
      <div className="text-3xl font-bold" style={{ color }}>{value}</div>
      <div className="text-xs mt-1 flex items-center gap-1" style={{ color: ESP60 }}>{label}<AjudaCampo chave={chave} rota={ROTA} /></div>
    </div>
  )
}
