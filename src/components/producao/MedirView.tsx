'use client'

// Produção · MEDIR (épico do CEO 07/12, P2). Feita para o celular, no chão de fábrica: escolhe o produto, toca no passo,
// Iniciar/Parar, diz as peças e salva. Com menos de 5 medições o tempo do passo é PROVISÓRIO (já entra no custo e no BI);
// com 5 ou mais o gestor aprova em 1 toque. Tempo padrão = média aparada × (1 + folga da sala, padrão 12%), calculado no
// banco (fn__prod_passo_padrao). PaginaPremium, tokens --ps-*, "?" em tudo (RD-95).
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Check, Play, RotateCcw, Save, Square, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { type PassoMedir, type Sala, MINIMO_APROVAR, fmtCronometro, fmtSeg, lerNumero, previa, situacaoTexto } from '@/lib/producao/medir'

const ROTA = '/dashboard/produtividade/medir'
const TXT = 'var(--ps-texto)', SUAVE = 'var(--ps-texto-suave)', LINHA = 'var(--ps-borda)', SUP = 'var(--ps-superficie)'
const DEST = 'var(--ps-destaque)', VERM = 'var(--ps-vermelho)', VERDE = 'var(--ps-verde, var(--ps-destaque))', AMAR = 'var(--ps-amarelo, var(--ps-texto-suave))'
const DEST_BG = 'color-mix(in srgb, var(--ps-destaque) 10%, var(--ps-superficie))'
const VERM_BG = 'color-mix(in srgb, var(--ps-vermelho) 10%, var(--ps-superficie))'
const FS = { xs: 'var(--ps-fs-xs, 12px)', sm: 'var(--ps-fs-sm, 14px)', base: 'var(--ps-fs-base, 15px)', lg: 'var(--ps-fs-lg, 20px)', xl: 'var(--ps-fs-xl, 28px)' }

const cartao: CSSProperties = { background: SUP, border: `1px solid ${LINHA}`, borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-4, 16px)' }
const campo: CSSProperties = { height: 48, padding: '0 12px', fontSize: FS.base, border: `1px solid ${LINHA}`, borderRadius: 'var(--ps-raio-campo, 8px)', background: SUP, color: TXT, width: '100%' }
const btn = (tipo: 'primario' | 'secundario' | 'perigo' = 'secundario', on = true, grande = false): CSSProperties => ({
  height: grande ? 64 : 48, padding: '0 16px', fontSize: grande ? FS.lg : FS.sm, fontWeight: 700, borderRadius: 'var(--ps-raio-botao, 8px)',
  border: tipo === 'secundario' ? `1px solid ${LINHA}` : 'none',
  background: !on ? LINHA : tipo === 'primario' ? DEST : tipo === 'perigo' ? VERM : SUP,
  color: tipo === 'secundario' ? TXT : 'var(--ps-sobre-destaque, #FFFFFF)',
  cursor: on ? 'pointer' : 'not-allowed', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, whiteSpace: 'nowrap',
})
const rotulo: CSSProperties = { display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.xs, color: SUAVE, marginBottom: 4 }
const TOM_COR = { neutro: SUAVE, atencao: AMAR, pronto: DEST, ok: VERDE } as const

function Campo({ rotulo: r, chave, children, largura }: { rotulo: string; chave: string; children: ReactNode; largura?: string }) {
  return (
    <label style={{ display: 'block', minWidth: 0, flex: largura ? `1 1 ${largura}` : '1 1 140px' }}>
      <span style={rotulo}>{r}<AjudaCampo chave={chave} rota={ROTA} /></span>
      {children}
    </label>
  )
}
const Aj = ({ k }: { k: string }) => <AjudaCampo chave={k} rota={ROTA} />

type Plant = { id: string; nome_planta: string }
type Produto = { id: string; codigo: string; nome: string }

export function MedirView() {
  const { selInfo, sel } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && sel ? sel : null
  const [plants, setPlants] = useState<Plant[]>([])
  const [plantId, setPlantId] = useState<string | null>(null)
  const [produtos, setProdutos] = useState<Produto[]>([])
  const [produtoId, setProdutoId] = useState('')
  const [passos, setPassos] = useState<PassoMedir[]>([])
  const [gestor, setGestor] = useState(false)
  const [salas, setSalas] = useState<Sala[]>([])
  const [aberto, setAberto] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [carregando, setCarregando] = useState(false)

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

  const carregarSalas = useCallback(async () => {
    if (!empresa || !plantId) return
    const { data } = await supabase.rpc('fn_prod_setor_folgas', { p_company_id: empresa, p_plant_id: plantId })
    setSalas(((data as { salas?: Sala[] } | null)?.salas) ?? [])
  }, [empresa, plantId])

  useEffect(() => {
    let vivo = true
    ;(async () => {
      if (!empresa || !plantId) return
      const { data, error } = await supabase.rpc('fn_prod_custo_produtos', { p_company_id: empresa, p_plant_id: plantId })
      if (!vivo) return
      if (error) { setErro(erroAmigavel(error, 'Não foi possível listar os produtos.')); return }
      const ps = ((data as { produtos?: Produto[] } | null)?.produtos) ?? []
      setProdutos(ps); setProdutoId((cur) => (cur && ps.some((p) => p.id === cur) ? cur : ps[0]?.id ?? ''))
    })()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- as salas (folga) dependem só da planta
    void carregarSalas()
    return () => { vivo = false }
  }, [empresa, plantId, carregarSalas])

  const carregar = useCallback(async () => {
    if (!empresa || !plantId || !produtoId) { setPassos([]); return }
    setCarregando(true)
    const { data, error } = await supabase.rpc('fn_prod_medir_passos', { p_company_id: empresa, p_plant_id: plantId, p_produto_id: produtoId })
    setCarregando(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar os passos.')); return }
    const r = data as { passos?: PassoMedir[]; gestor?: boolean } | null
    setPassos(r?.passos ?? []); setGestor(!!r?.gestor)
  }, [empresa, plantId, produtoId])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- recarrega os passos quando o produto muda
  useEffect(() => { void carregar() }, [carregar])

  async function rodar(fn: string, args: Record<string, unknown>, ok: string, generica: string) {
    if (!empresa || !plantId) return false
    setOcupado(true); setErro(null); setAviso(null)
    const { data, error } = await supabase.rpc(fn, { p_company_id: empresa, p_plant_id: plantId, ...args })
    setOcupado(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || (r && r.ok === false)) { setErro(error ? erroAmigavel(error, generica) : (r?.erro ?? generica)); return false }
    setAviso(ok); await carregar(); return true
  }

  if (!empresa) {
    return <PaginaPremium titulo="Medir" ajudaChave="producao.medir.tela" estreito><p style={{ color: SUAVE, fontSize: FS.sm }}>Escolha uma empresa no seletor para medir os passos.</p></PaginaPremium>
  }

  // Passos agrupados pela origem (a mesma origem pode ter passos comuns a vários produtos)
  const grupos: { codigo: string; nome: string; passos: PassoMedir[] }[] = []
  for (const p of passos) {
    const g = grupos.find((x) => x.codigo === p.origem_codigo)
    if (g) g.passos.push(p); else grupos.push({ codigo: p.origem_codigo, nome: p.origem_nome, passos: [p] })
  }

  return (
    <PaginaPremium titulo="Medir" subtitulo="Toque no passo, inicie e pare o cronômetro e diga quantas peças saíram." ajudaChave="producao.medir.tela" estreito>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-3, 12px)', marginBottom: 'var(--ps-space-4, 16px)' }}>
        {plants.length > 1 && (
          <Campo rotulo="Planta" chave="producao.medir.planta" largura="200px">
            <select style={campo} value={plantId ?? ''} onChange={(e) => { setPlantId(e.target.value); setAberto(null) }} data-testid="medir-planta">
              {plants.map((p) => <option key={p.id} value={p.id}>{p.nome_planta}</option>)}
            </select>
          </Campo>
        )}
        <Campo rotulo="Produto" chave="producao.medir.produto" largura="260px">
          <select style={campo} value={produtoId} onChange={(e) => { setProdutoId(e.target.value); setAberto(null) }} data-testid="medir-produto">
            {produtos.length === 0 && <option value="">Nenhum produto montado</option>}
            {produtos.map((p) => <option key={p.id} value={p.id}>{p.codigo} · {p.nome}</option>)}
          </select>
        </Campo>
      </div>

      {erro && <div role="alert" style={{ ...cartao, background: VERM_BG, borderColor: VERM, color: TXT, marginBottom: 12, fontSize: FS.sm }}>{erro}</div>}
      {aviso && !erro && <div role="status" style={{ ...cartao, background: DEST_BG, marginBottom: 12, fontSize: FS.sm }}>{aviso}</div>}

      {produtos.length === 0 && (
        <div style={{ ...cartao, fontSize: FS.sm, color: SUAVE }}>
          Nenhum produto montado nesta planta. Monte o primeiro em{' '}
          <a href="/dashboard/produtividade/montar" style={{ color: DEST, fontWeight: 600 }}>Montar produto</a> e volte aqui para medir os passos.
        </div>
      )}
      {produtos.length > 0 && !carregando && passos.length === 0 && (
        <div style={{ ...cartao, fontSize: FS.sm, color: SUAVE }}>
          Este produto ainda não tem passos. Liste os passos em{' '}
          <a href="/dashboard/produtividade/montar" style={{ color: DEST, fontWeight: 600 }}>Montar produto</a>.
        </div>
      )}

      <div style={{ display: 'grid', gap: 'var(--ps-space-4, 16px)' }}>
        {grupos.map((g) => (
          <section key={g.codigo} style={{ display: 'grid', gap: 8 }}>
            <h2 style={{ fontSize: FS.sm, fontWeight: 700, color: SUAVE, margin: 0, display: 'flex', alignItems: 'center', gap: 4 }}>Origem {g.codigo} · {g.nome}<Aj k="producao.medir.passo" /></h2>
            {g.passos.map((p) => (
              <CartaoPasso key={p.id} p={p} aberto={aberto === p.id} gestor={gestor} ocupado={ocupado}
                onAbrir={() => { setAberto(aberto === p.id ? null : p.id); setAviso(null); setErro(null) }}
                onSalvar={(seg, pecas, pessoas) => rodar('fn_prod_medicao_registrar', { p_passo_id: p.id, p_segundos: seg, p_pecas: pecas, p_pessoas: pessoas, p_origem: 'celular' },
                  'Medição salva.', 'Não foi possível salvar a medição.')}
                onAprovar={() => void rodar('fn_prod_passo_padrao_aprovar', { p_passo_id: p.id }, 'Tempo padrão aprovado. Custo e BI já usam o novo tempo.', 'Não foi possível aprovar o padrão.')}
                onExcluir={(id) => void rodar('fn_prod_medicao_excluir', { p_medicao_id: id }, 'Medição tirada da conta.', 'Não foi possível tirar a medição.')}
              />
            ))}
          </section>
        ))}
      </div>

      {gestor && salas.length > 0 && (
        <section style={{ ...cartao, marginTop: 'var(--ps-space-5, 24px)' }} data-testid="medir-folgas">
          <h2 style={{ fontSize: FS.base, fontWeight: 700, color: TXT, margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 4 }}>Folga da sala<Aj k="producao.medir.folga" /></h2>
          <p style={{ fontSize: FS.xs, color: SUAVE, margin: '0 0 10px' }}>Somada ao tempo médio para fadiga e pequenas paradas. Ao mudar, o tempo provisório dos passos da sala é recalculado; o aprovado só muda numa nova aprovação.</p>
          <div style={{ display: 'grid', gap: 8 }}>
            {salas.map((s) => (
              <FolgaSala key={`${s.id}-${s.folga_pct}`} s={s} ocupado={ocupado}
                onSalvar={async (v) => { const ok = await rodar('fn_prod_setor_folga_salvar', { p_setor_id: s.id, p_folga_pct: v }, `Folga da sala ${s.nome} salva.`, 'Não foi possível salvar a folga.'); if (ok) await carregarSalas() }} />
            ))}
          </div>
        </section>
      )}
    </PaginaPremium>
  )
}

function FolgaSala({ s, ocupado, onSalvar }: { s: Sala; ocupado: boolean; onSalvar: (v: number) => void }) {
  const [txt, setTxt] = useState(String(s.folga_pct).replace('.', ','))
  const v = lerNumero(txt)
  const valido = v != null && v >= 0 && v <= 100
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
      <Campo rotulo={`${s.nome}${s.padrao ? ' (padrão)' : ''} · folga %`} chave="producao.medir.folga" largura="160px">
        <input style={campo} inputMode="decimal" value={txt} onChange={(e) => setTxt(e.target.value)} data-testid={`medir-folga-${s.nome}`} />
      </Campo>
      <button type="button" style={btn('secundario', valido && !ocupado)} disabled={!valido || ocupado} onClick={() => v != null && onSalvar(v)}><Save size={16} />Salvar folga</button>
    </div>
  )
}

function CartaoPasso({ p, aberto, gestor, ocupado, onAbrir, onSalvar, onAprovar, onExcluir }: {
  p: PassoMedir; aberto: boolean; gestor: boolean; ocupado: boolean
  onAbrir: () => void; onSalvar: (seg: number, pecas: number, pessoas: number | null) => Promise<boolean>; onAprovar: () => void; onExcluir: (id: string) => void
}) {
  const sit = situacaoTexto(p)
  const c = p.calculo
  const podeAprovar = gestor && c.n >= MINIMO_APROVAR && (p.padrao_status !== 'aprovado' || (c.padrao != null && c.padrao !== p.seg_por_peca))
  return (
    <div style={{ ...cartao, padding: 0, overflow: 'hidden', borderColor: aberto ? DEST : LINHA }} data-testid={`medir-passo-${p.nome}`}>
      <button type="button" onClick={onAbrir} aria-expanded={aberto}
        style={{ width: '100%', minHeight: 64, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, background: 'transparent', border: 'none', cursor: 'pointer', textAlign: 'left', color: TXT }}>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: 'block', fontSize: FS.base, fontWeight: 700 }}>{p.nome}{p.comum ? <span style={{ fontSize: FS.xs, color: SUAVE, fontWeight: 400 }}> · comum da origem</span> : null}</span>
          <span style={{ display: 'block', fontSize: FS.xs, color: TOM_COR[sit.tom], fontWeight: 600 }}>{sit.texto}</span>
        </span>
        <span style={{ textAlign: 'right' }}>
          <span style={{ display: 'block', fontSize: FS.lg, fontWeight: 700 }}>{fmtSeg(p.seg_por_peca)}</span>
          <span style={{ display: 'block', fontSize: FS.xs, color: SUAVE }}>por peça</span>
        </span>
      </button>
      {aberto && (
        <div style={{ borderTop: `1px solid ${LINHA}`, padding: 16, display: 'grid', gap: 16 }}>
          <Cronometro pessoasPadrao={p.pessoas} ocupado={ocupado} onSalvar={onSalvar} />

          <div style={{ display: 'grid', gap: 4 }} data-testid="medir-padrao">
            <span style={rotulo}>Tempo padrão<Aj k="producao.medir.padrao" /> · Situação<Aj k="producao.medir.situacao" /></span>
            {c.n === 0 ? (
              <span style={{ fontSize: FS.sm, color: SUAVE }}>Ainda sem medição. A primeira já vira o tempo provisório do passo.</span>
            ) : (
              <span style={{ fontSize: FS.sm, color: TXT }}>
                Média {c.aparadas_por_ponta ? 'aparada ' : ''}{fmtSeg(c.media_aparada)} × (1 + {String(c.folga_pct).replace('.', ',')}% de folga) = <strong>{fmtSeg(c.padrao)}</strong> por peça
                {c.aparadas_por_ponta ? <span style={{ display: 'block', fontSize: FS.xs, color: SUAVE }}>Sem a{c.aparadas_por_ponta > 1 ? 's' : ''} {c.aparadas_por_ponta} medição{c.aparadas_por_ponta > 1 ? 'ões' : ''} mais rápida{c.aparadas_por_ponta > 1 ? 's' : ''} e mais lenta{c.aparadas_por_ponta > 1 ? 's' : ''} ({c.n} no total).</span> : null}
                {c.n < MINIMO_APROVAR ? <span style={{ display: 'block', fontSize: FS.xs, color: SUAVE }}>Faltam {MINIMO_APROVAR - c.n} para o gestor poder aprovar. Até lá o tempo é provisório e já entra no custo.</span> : null}
              </span>
            )}
            {gestor && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 6 }}>
                <button type="button" style={btn('primario', podeAprovar && !ocupado)} disabled={!podeAprovar || ocupado} onClick={onAprovar} data-testid="medir-aprovar">
                  <Check size={18} />{p.padrao_status === 'aprovado' ? 'Aprovar de novo' : 'Aprovar padrão'}
                </button>
                <Aj k="producao.medir.aprovar" />
              </span>
            )}
          </div>

          <div>
            <span style={rotulo}>Medições<Aj k="producao.medir.medicoes" /></span>
            {p.ultimas.length === 0 && <span style={{ fontSize: FS.sm, color: SUAVE }}>Nenhuma medição ainda.</span>}
            <div style={{ display: 'grid', gap: 4 }}>
              {p.ultimas.map((m) => (
                <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: FS.sm, padding: '6px 0', borderBottom: `1px solid ${LINHA}` }}>
                  <span style={{ flex: 1 }}>
                    <strong>{fmtSeg(m.seg_por_peca)}</strong> por peça
                    <span style={{ color: SUAVE }}> · {fmtCronometro(m.segundos * 1000).replace(/\.\d$/, '')} para {m.pecas.toLocaleString('pt-BR')} {m.pecas === 1 ? 'peça' : 'peças'}{m.pessoas != null ? ` · ${m.pessoas} pess.` : ''} · {new Date(m.medido_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                  </span>
                  {(m.minha || gestor) && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                      <button type="button" aria-label="Tirar medição" style={{ ...btn('secundario', !ocupado), height: 40, padding: '0 10px' }} disabled={ocupado} onClick={() => onExcluir(m.id)} data-testid="medir-excluir"><Trash2 size={16} /></button>
                      <Aj k="producao.medir.excluir" />
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Cronometro({ pessoasPadrao, ocupado, onSalvar }: { pessoasPadrao: number; ocupado: boolean; onSalvar: (seg: number, pecas: number, pessoas: number | null) => Promise<boolean> }) {
  const [inicio, setInicio] = useState<number | null>(null)
  const [acumulado, setAcumulado] = useState(0)
  const [agora, setAgora] = useState(0)
  const [rodando, setRodando] = useState(false)
  const [pecasTxt, setPecasTxt] = useState('1')
  const [pessoasTxt, setPessoasTxt] = useState(String(pessoasPadrao || 1))

  useEffect(() => {
    if (!rodando) return
    const t = setInterval(() => setAgora(Date.now()), 100)
    return () => clearInterval(t)
  }, [rodando])

  const ms = acumulado + (rodando && inicio != null ? Math.max(0, agora - inicio) : 0)
  const pecas = lerNumero(pecasTxt)
  const pessoas = lerNumero(pessoasTxt)
  const pv = previa(ms, pecas)
  const podeSalvar = !rodando && ms > 0 && pecas != null && pecas > 0 && !ocupado

  function iniciar() { const t = Date.now(); setInicio(t); setAgora(t); setRodando(true) }
  function parar() { const t = Date.now(); if (inicio != null) setAcumulado((a) => a + (t - inicio)); setInicio(null); setRodando(false) }
  function zerar() { setInicio(null); setRodando(false); setAcumulado(0); setAgora(0) }
  async function salvar() {
    if (!podeSalvar || pecas == null) return
    const ok = await onSalvar(Math.round(ms / 100) / 10, pecas, pessoas)
    if (ok) zerar()
  }

  return (
    <div style={{ display: 'grid', gap: 12 }} data-testid="medir-cronometro">
      <span style={rotulo}>Cronômetro<Aj k="producao.medir.cronometro" /></span>
      <div aria-live="polite" style={{ fontSize: 'clamp(40px, 12vw, 64px)', fontWeight: 700, textAlign: 'center', fontVariantNumeric: 'tabular-nums', color: rodando ? DEST : TXT }} data-testid="medir-tempo">
        {fmtCronometro(ms)}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8 }}>
        {rodando
          ? <button type="button" style={btn('perigo', true, true)} onClick={parar} data-testid="medir-parar"><Square size={22} />Parar</button>
          : <button type="button" style={btn('primario', true, true)} onClick={iniciar} data-testid="medir-iniciar"><Play size={22} />{ms > 0 ? 'Continuar' : 'Iniciar'}</button>}
        <button type="button" aria-label="Zerar cronômetro" style={btn('secundario', ms > 0, true)} disabled={ms === 0} onClick={zerar}><RotateCcw size={20} /></button>
      </div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Campo rotulo="Peças" chave="producao.medir.pecas" largura="120px">
          <input style={campo} inputMode="decimal" value={pecasTxt} onChange={(e) => setPecasTxt(e.target.value)} data-testid="medir-pecas" />
        </Campo>
        <Campo rotulo="Pessoas" chave="producao.medir.pessoas" largura="120px">
          <input style={campo} inputMode="decimal" value={pessoasTxt} onChange={(e) => setPessoasTxt(e.target.value)} data-testid="medir-pessoas" />
        </Campo>
      </div>
      {pv != null && !rodando && <span style={{ fontSize: FS.sm, color: SUAVE }}>Esta medição: {fmtSeg(pv)} por peça.</span>}
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <button type="button" style={{ ...btn('primario', podeSalvar, true), flex: 1 }} disabled={!podeSalvar} onClick={() => void salvar()} data-testid="medir-salvar"><Save size={20} />Salvar medição</button>
        <Aj k="producao.medir.salvar" />
      </span>
    </div>
  )
}
