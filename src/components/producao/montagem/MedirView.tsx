'use client'

// Indústria › Metal-mecânica · Medir passos (M5).
// Os passos da ficha do modelo viram a rota de medição da produtividade (fn_mm_medicao_preparar: uma etapa por passo).
// Cronômetro iniciar/parar + peças grava pela MESMA função da Ficha de tempos (fn_prod_tarefa_cronometro_salvar).
// Aprovar o padrão (fn_mm_tempo_padrao_aprovar_montagem): média por peça → tempo padrão; a ficha recebe média × (1 + folga),
// folga padrão 12%, e o custo de mão de obra é recalculado. Mobile-first (chão de fábrica), tokens, "?" em tudo (RD-95).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Play, Square } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { type ModeloLista, ROTA_MM, lerNum, num } from '@/lib/producao/montagem'
import { Aviso, Campo, FS, GAP, Selo, SUAVE, TXT, btn, campo, cartao } from './estilo'

const ROTA = `${ROTA_MM}/medir`
const Aj = ({ k }: { k: string }) => <AjudaCampo chave={k} rota={ROTA} />
const CHAVE_CRONO = 'mm-medir-cronometro'

type PassoMedir = {
  id: string; nome: string; tipo: string; conjunto: string | null; setor: string | null; cargo: string | null; pessoas: number
  tempo_min: number | null; tarefa_id: string | null; amostras: number; media_seg_peca: number | null; desvio_seg: number | null
  sugerido_min: number | null; padrao: { min_por_unidade: number; vigencia_inicio: string } | null
}
type Resumo = { ficha: { id: string; codigo: string | null; nome: string; plant_id: string | null; produto_id: string | null }; folga_pct: number; preparada: boolean; passos: PassoMedir[] }
type Crono = { passo: string; inicio: number; fim: number | null }

const relogio = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((v) => String(v).padStart(2, '0')).join(':')
}

export function MedirView() {
  const { selInfo, sel } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && sel ? sel : null
  const params = useSearchParams()
  const router = useRouter()
  const fichaId = params.get('id') ?? ''
  const [lista, setLista] = useState<ModeloLista[]>([])
  const [folga, setFolga] = useState('12')
  const [r, setR] = useState<Resumo | null>(null)
  const [crono, setCrono] = useState<Crono | null>(null)
  const [agora, setAgora] = useState(Date.now())
  const [pecas, setPecas] = useState('1')
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const folgaNum = useMemo(() => lerNum(folga), [folga])

  useEffect(() => {
    try { const s = localStorage.getItem(CHAVE_CRONO); if (s) setCrono(JSON.parse(s) as Crono) } catch { /* sem armazenamento local */ }
  }, [])
  useEffect(() => {
    try { if (crono) localStorage.setItem(CHAVE_CRONO, JSON.stringify(crono)); else localStorage.removeItem(CHAVE_CRONO) } catch { /* idem */ }
  }, [crono])
  useEffect(() => {
    if (!crono || crono.fim) return
    const t = setInterval(() => setAgora(Date.now()), 1000)
    return () => clearInterval(t)
  }, [crono])

  useEffect(() => {
    if (!empresa) return
    void supabase.rpc('fn_mm_modelos', { p_company_id: empresa }).then(({ data, error }) => {
      if (error) { setErro(erroAmigavel(error)); return }
      const ms = (data as ModeloLista[] | null) ?? []
      setLista(ms)
      if (!fichaId && ms.length) router.replace(`${ROTA}?id=${ms[0].id}`)
    })
  }, [empresa, fichaId, router])

  const carregar = useCallback(async () => {
    if (!empresa || !fichaId || folgaNum == null || folgaNum < 0 || folgaNum >= 100) return
    const { data, error } = await supabase.rpc('fn_mm_medicao_resumo', { p_company_id: empresa, p_ficha_id: fichaId, p_folga_pct: folgaNum })
    if (error) { setErro(erroAmigavel(error)); setR(null); return }
    setR(data as Resumo)
  }, [empresa, fichaId, folgaNum])
  useEffect(() => { void carregar() }, [carregar])

  const preparar = async () => {
    if (!empresa || !fichaId) return
    setOcupado(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_mm_medicao_preparar', { p_company_id: empresa, p_ficha_id: fichaId })
    setOcupado(false)
    if (error) { setErro(erroAmigavel(error)); return }
    const d = data as { passos: number; novos: number }
    setAviso(d.novos ? `${d.novos} passo(s) prontos para medir.` : 'Rota de medição atualizada com a ficha.')
    void carregar()
  }

  const salvarMedicao = async (p: PassoMedir) => {
    if (!empresa || !r || !crono || !crono.fim || !p.tarefa_id || !r.ficha.plant_id) return
    const n = lerNum(pecas)
    if (n == null || n <= 0) { setErro('Informe quantas peças o passo completou.'); return }
    setOcupado(true); setErro(null)
    const { error } = await supabase.rpc('fn_prod_tarefa_cronometro_salvar', {
      p_company_id: empresa, p_plant_id: r.ficha.plant_id, p_tarefa_id: p.tarefa_id, p_tempo_seg: Math.round((crono.fim - crono.inicio) / 1000),
      p_qtd_pecas: n, p_observacao: null, p_peso_kg: null, p_origem_produto_id: null, p_produto_id: r.ficha.produto_id,
    })
    setOcupado(false)
    if (error) { setErro(erroAmigavel(error)); return }
    setCrono(null); setPecas('1'); setAviso(`Medição de "${p.nome}" salva.`)
    void carregar()
  }

  const aprovar = async (p: PassoMedir) => {
    if (!empresa || folgaNum == null) return
    setOcupado(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_mm_tempo_padrao_aprovar_montagem', { p_company_id: empresa, p_passo_id: p.id, p_folga_pct: folgaNum })
    setOcupado(false)
    if (error) { setErro(erroAmigavel(error)); return }
    const d = data as { tempo_min: number; amostras: number; poucas_amostras: boolean }
    setAviso(`Tempo padrão aprovado: "${p.nome}" agora usa ${num(d.tempo_min, 1)} min na ficha${d.poucas_amostras ? ' (menos de 3 medições: meça de novo para confirmar)' : ''}.`)
    void carregar()
  }

  if (!empresa) return <PaginaPremium titulo="Medir passos" ajudaChave="mm.medir.tela"><p style={{ color: SUAVE, fontSize: FS.sm }}>Escolha uma empresa no seletor.</p></PaginaPremium>

  return (
    <PaginaPremium
      titulo="Medir passos"
      subtitulo="Cronometre os passos da ficha e aprove o tempo padrão com folga."
      ajudaChave="mm.medir.tela"
      acaoPrincipal={<button type="button" style={btn(true, !ocupado && !!fichaId)} disabled={ocupado || !fichaId} onClick={() => void preparar()}>Preparar medição<Aj k="mm.medir.preparar" /></button>}
    >
      {erro ? <Aviso texto={erro} /> : null}
      {aviso ? <Aviso texto={aviso} tom="ok" /> : null}

      <div style={{ ...cartao, display: 'flex', flexWrap: 'wrap', gap: GAP, marginBottom: GAP }}>
        <Campo rotulo="Modelo" chave="mm.medir.modelo" rota={ROTA}>
          <select style={campo} value={fichaId} onChange={(e) => router.replace(`${ROTA}?id=${e.target.value}`)}>
            {lista.length === 0 ? <option value="">Nenhum modelo cadastrado</option> : null}
            {lista.map((m) => <option key={m.id} value={m.id}>{m.codigo ? `${m.codigo} · ` : ''}{m.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Folga %" chave="mm.medir.folga" rota={ROTA} largura="120px">
          <input inputMode="decimal" style={campo} value={folga} onChange={(e) => setFolga(e.target.value)} />
        </Campo>
      </div>

      {r && !r.preparada ? <Aviso texto="Há passos da ficha ainda fora da rota de medição. Toque em Preparar medição." /> : null}
      {r && r.passos.length === 0 ? (
        <div style={{ ...cartao, textAlign: 'center', padding: 32 }}>
          <p style={{ fontSize: FS.base, color: TXT, marginBottom: 12 }}>Este modelo ainda não tem passos. Inclua os passos na ficha.</p>
          <Link href={`${ROTA_MM}/ficha?id=${fichaId}`} style={{ ...btn(true), textDecoration: 'none' }}>Abrir ficha</Link>
        </div>
      ) : null}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))', gap: GAP }}>
        {r?.passos.map((p) => {
          const meu = crono?.passo === p.id
          const outro = !!crono && !meu
          const decorrido = meu && crono ? (crono.fim ?? agora) - crono.inicio : 0
          return (
            <div key={p.id} style={{ ...cartao, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div>
                <div style={{ fontSize: FS.base, fontWeight: 700, color: TXT }}>{p.nome}</div>
                <div style={{ fontSize: FS.xs, color: SUAVE }}>{[p.conjunto, p.setor, p.cargo, `${num(p.pessoas, 0)} pessoa(s)`].filter(Boolean).join(' · ')}</div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, fontSize: FS.sm, color: TXT }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Na ficha<Aj k="mm.medir.ficha" /></span>
                <strong>{p.tempo_min == null ? <Selo tom="alerta">a medir</Selo> : `${num(p.tempo_min, 1)} min`}</strong>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Medições<Aj k="mm.medir.amostras" /></span>
                <strong>{p.amostras}</strong>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Média por peça<Aj k="mm.medir.media" /></span>
                <strong>{p.media_seg_peca == null ? 'sem medição' : `${num(p.media_seg_peca / 60, 1)} min`}</strong>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Sugerido com folga<Aj k="mm.medir.sugerido" /></span>
                <strong>{p.sugerido_min == null ? 'sem medição' : `${num(p.sugerido_min, 1)} min`}</strong>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Padrão vigente<Aj k="mm.medir.padrao" /></span>
                <strong>{p.padrao ? `${num(p.padrao.min_por_unidade, 1)} min` : 'sem padrão'}</strong>
              </div>
              {!p.tarefa_id ? <Selo tom="alerta">prepare a medição</Selo> : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
                  {meu ? <div style={{ fontSize: FS.lg, fontWeight: 700, color: TXT, fontVariantNumeric: 'tabular-nums', minWidth: 110 }}>{relogio(decorrido)}</div> : null}
                  {!meu ? (
                    <button type="button" style={btn(true, !outro && !ocupado)} disabled={outro || ocupado} onClick={() => setCrono({ passo: p.id, inicio: Date.now(), fim: null })}>
                      <Play size={16} aria-hidden />Iniciar<Aj k="mm.medir.cronometro" />
                    </button>
                  ) : !crono?.fim ? (
                    <button type="button" style={btn(true)} onClick={() => setCrono({ ...crono!, fim: Date.now() })}><Square size={16} aria-hidden />Parar</button>
                  ) : (
                    <>
                      <Campo rotulo="Peças" chave="mm.medir.pecas" rota={ROTA} largura="90px">
                        <input inputMode="decimal" style={campo} value={pecas} onChange={(e) => setPecas(e.target.value)} />
                      </Campo>
                      <button type="button" style={btn(true, !ocupado)} disabled={ocupado} onClick={() => void salvarMedicao(p)}>Salvar medição<Aj k="mm.medir.salvar" /></button>
                      <button type="button" style={btn()} onClick={() => setCrono(null)}>Descartar</button>
                    </>
                  )}
                  {!meu && p.amostras > 0 ? (
                    <button type="button" style={btn(false, !ocupado)} disabled={ocupado} onClick={() => void aprovar(p)}>Aprovar padrão<Aj k="mm.medir.aprovar" /></button>
                  ) : null}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </PaginaPremium>
  )
}
