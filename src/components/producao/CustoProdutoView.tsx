'use client'

// Produção · CUSTO DO PRODUTO (épico do CEO 07/12, P3). Cascata por origem: matéria-prima → mão de obra por passo →
// utilidades → R$/kg, com o passo mais caro em destaque. Custo/hora do cargo vem da folha do mês (cargo ligado aos
// setores/funções da folha; retrato só com 3+ pessoas, LGPD), atualizado sozinho todo dia; sem folha, o valor estimado.
// Toda a conta é no banco (fn_prod_custo_produto_cascata); a tela só mostra. PaginaPremium, tokens --ps-*, "?" em tudo (RD-95).
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { RefreshCw, Save } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { type Cascata, type CascataOrigem, type FolhaOpcoes, brl, num, mesAno, PENDENCIA_TEXTO } from '@/lib/producao/montar'

const ROTA = '/dashboard/produtividade/custo-produto'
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

function Campo({ rotulo: r, chave, children, largura }: { rotulo: string; chave: string; children: ReactNode; largura?: string }) {
  return (
    <label style={{ display: 'block', minWidth: 0, flex: largura ? `0 0 ${largura}` : '1 1 160px' }}>
      <span style={rotulo}>{r}<AjudaCampo chave={chave} rota={ROTA} /></span>
      {children}
    </label>
  )
}
const Aj = ({ k }: { k: string }) => <AjudaCampo chave={k} rota={ROTA} />

type Plant = { id: string; nome_planta: string }
type Produto = { id: string; codigo: string; nome: string }

const kg = (v: number | null | undefined) => (v == null ? 'sem dado' : `${brl(v, 4)}/kg`)

export function CustoProdutoView() {
  const { selInfo, sel } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && sel ? sel : null
  const [plants, setPlants] = useState<Plant[]>([])
  const [plantId, setPlantId] = useState<string | null>(null)
  const [produtos, setProdutos] = useState<Produto[]>([])
  const [carregandoProdutos, setCarregandoProdutos] = useState(true)
  const [produtoId, setProdutoId] = useState<string>('')
  const [comp, setComp] = useState<string>('')
  const [dados, setDados] = useState<Cascata | null>(null)
  const [folha, setFolha] = useState<FolhaOpcoes | null>(null)
  const [semFolha, setSemFolha] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [cargoEd, setCargoEd] = useState<{ id: string; setores: string[]; funcoes: string[] } | null>(null)

  useEffect(() => {
    let vivo = true
    ;(async () => {
      if (!empresa) return
      const { data } = await supabase.from('industrial_plants').select('id, nome_planta').eq('company_id', empresa).eq('is_active', true).order('nome_planta')
      if (!vivo) return
      const ps = (data as Plant[] | null) ?? []
      setPlants(ps); setPlantId((cur) => (cur && ps.some((p) => p.id === cur) ? cur : ps[0]?.id ?? null))
      if (ps.length === 0) { setProdutos([]); setCarregandoProdutos(false) } // sem planta: nada a carregar
    })()
    return () => { vivo = false }
  }, [empresa])

  const carregarFolha = useCallback(async () => {
    if (!empresa || !plantId) return
    const { data, error } = await supabase.rpc('fn_prod_custo_hora_folha_opcoes', { p_company_id: empresa, p_plant_id: plantId, p_competencia: comp || null })
    if (error) { setFolha(null); setSemFolha(erroAmigavel(error, 'A folha é visível só ao RH e à diretoria.')); return }
    setSemFolha(null); setFolha(data as FolhaOpcoes)
  }, [empresa, plantId, comp])

  useEffect(() => {
    let vivo = true
    ;(async () => {
      if (!empresa || !plantId) return
      setCarregandoProdutos(true)
      const { data, error } = await supabase.rpc('fn_prod_custo_produtos', { p_company_id: empresa, p_plant_id: plantId })
      if (!vivo) return
      if (error) { setErro(erroAmigavel(error, 'Não foi possível listar os produtos.')); setCarregandoProdutos(false); return }
      const ps = ((data as { produtos?: Produto[] } | null)?.produtos) ?? []
      setProdutos(ps); setProdutoId((cur) => (cur && ps.some((p) => p.id === cur) ? cur : ps[0]?.id ?? ''))
      setCarregandoProdutos(false)
    })()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega a folha quando a planta ou o mês mudam
    void carregarFolha()
    return () => { vivo = false }
  }, [empresa, plantId, carregarFolha])

  const carregar = useCallback(async () => {
    if (!empresa || !plantId || !produtoId) { setDados(null); return }
    const { data, error } = await supabase.rpc('fn_prod_custo_produto_cascata', { p_company_id: empresa, p_plant_id: plantId, p_produto_id: produtoId, p_competencia: comp || null })
    if (error) { setErro(erroAmigavel(error, 'Não foi possível calcular o custo.')); return }
    const r = data as Cascata
    if (r?.ok === false) { setErro(r.erro ?? 'Não foi possível calcular o custo.'); return }
    setErro(null); setDados(r)
  }, [empresa, plantId, produtoId, comp])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- recalcula a cascata quando produto ou mês mudam
  useEffect(() => { void carregar() }, [carregar])

  async function rodar(fn: string, args: Record<string, unknown>, ok: string, generica: string) {
    setOcupado(true); setErro(null)
    const { data, error } = await supabase.rpc(fn, args)
    setOcupado(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || (r && r.ok === false)) { setErro(error ? erroAmigavel(error, generica) : (r?.erro ?? generica)); return false }
    setAviso(ok); await Promise.all([carregar(), carregarFolha()]); return true
  }

  async function salvarMp(origemId: string, valor: string) {
    if (!empresa || !plantId) return
    const t = valor.trim().replace(/\./g, '').replace(',', '.')
    const v = t === '' ? null : Number(t)
    if (v != null && !Number.isFinite(v)) { setErro('Digite só o número do R$/kg.'); return }
    await rodar('fn_prod_origem_custo_mp_salvar', { p_company_id: empresa, p_plant_id: plantId, p_origem_produto_id: origemId, p_valor: v },
      'Custo da matéria-prima salvo.', 'Não foi possível salvar o custo da matéria-prima.')
  }
  async function salvarVinculo() {
    if (!empresa || !plantId || !cargoEd) return
    const ok = await rodar('fn_prod_cargo_folha_vincular', { p_company_id: empresa, p_plant_id: plantId, p_cargo_id: cargoEd.id, p_setores: cargoEd.setores, p_funcoes: cargoEd.funcoes, p_competencia: comp || null },
      'Cargo ligado à folha. O custo/hora passa a vir da folha do mês.', 'Não foi possível ligar o cargo à folha.')
    if (ok) setCargoEd(null)
  }
  async function atualizarFolha() {
    if (!empresa || !plantId) return
    await rodar('fn_prod_custo_hora_folha_atualizar', { p_company_id: empresa, p_plant_id: plantId, p_competencia: comp || null },
      'Custo/hora recalculado pela folha.', 'Não foi possível recalcular pela folha.')
  }

  if (!empresa) {
    return <PaginaPremium titulo="Custo do produto" ajudaChave="producao.custo.tela"><p style={{ color: SUAVE, fontSize: FS.sm }}>Escolha uma empresa no seletor para ver o custo dos produtos.</p></PaginaPremium>
  }

  const competencias = folha?.competencias ?? []
  const nomeCargo = (id: string | null) => dados?.nomes_cargos.find((c) => c.id === id)?.nome ?? 'sem cargo'

  return (
    <PaginaPremium titulo="Custo do produto" subtitulo="Matéria-prima, mão de obra de cada passo e utilidades, em R$ por kg." ajudaChave="producao.custo.tela">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-3, 12px)', marginBottom: 'var(--ps-space-4, 16px)' }}>
        {plants.length > 1 && (
          <Campo rotulo="Planta" chave="producao.custo.planta" largura="240px">
            <select style={campo} value={plantId ?? ''} onChange={(e) => { setPlantId(e.target.value); setDados(null) }} data-testid="custo-planta">
              {plants.map((p) => <option key={p.id} value={p.id}>{p.nome_planta}</option>)}
            </select>
          </Campo>
        )}
        <Campo rotulo="Produto" chave="producao.custo.produto" largura="320px">
          <select style={campo} value={produtoId} onChange={(e) => setProdutoId(e.target.value)} data-testid="custo-produto" disabled={carregandoProdutos}>
            {carregandoProdutos && <option value="">Carregando…</option>}
            {!carregandoProdutos && produtos.length === 0 && <option value="">Nenhum produto montado</option>}
            {produtos.map((p) => <option key={p.id} value={p.id}>{p.codigo} · {p.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Mês" chave="producao.custo.competencia" largura="180px">
          <select style={campo} value={comp} onChange={(e) => setComp(e.target.value)} data-testid="custo-competencia">
            <option value="">Mês atual</option>
            {competencias.map((c) => <option key={c} value={c}>{mesAno(c)}</option>)}
          </select>
        </Campo>
      </div>

      {erro && <div role="alert" style={{ ...cartao, background: VERM_BG, borderColor: VERM, color: TXT, marginBottom: 12, fontSize: FS.sm }}>{erro}</div>}
      {aviso && !erro && <div role="status" style={{ ...cartao, background: DEST_BG, marginBottom: 12, fontSize: FS.sm }}>{aviso}</div>}

      {carregandoProdutos && (
        <div style={{ ...cartao, fontSize: FS.sm, color: SUAVE }} role="status">Carregando os produtos da planta…</div>
      )}

      {!carregandoProdutos && produtos.length === 0 && (
        <div style={{ ...cartao, fontSize: FS.sm, color: SUAVE }}>
          Nenhum produto montado nesta planta. Monte o primeiro em{' '}
          <a href="/dashboard/produtividade/montar" style={{ color: DEST, fontWeight: 600 }}>Montar produto</a>: escolha o produto, ligue as origens e liste os passos.
        </div>
      )}

      {dados && (
        <div style={{ display: 'grid', gap: 'var(--ps-space-4, 16px)' }}>
          <div style={{ fontSize: FS.sm, color: SUAVE }}>
            {dados.produto.codigo} · {dados.produto.nome} · {dados.kg_peca != null ? `${num(dados.kg_peca, 3)} kg por peça (${dados.kg_peca_fonte === 'producao' ? 'média da produção' : dados.kg_peca_fonte === 'cadastro' ? 'peso do cadastro' : 'sem dado'})` : 'sem kg por peça'} · custo/hora de {mesAno(dados.competencia)}
          </div>
          {dados.origens.length === 0 && <div style={{ ...cartao, fontSize: FS.sm, color: SUAVE }}>Este produto não tem origem ligada. Ligue em Montar produto.</div>}
          {dados.origens.map((o) => <CartaoOrigem key={o.origem_produto_id} o={o} nomeCargo={nomeCargo} onMp={(v) => void salvarMp(o.origem_produto_id, v)} ocupado={ocupado} />)}
        </div>
      )}

      <section style={{ ...cartao, marginTop: 'var(--ps-space-5, 24px)' }} data-testid="custo-folha">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
          <h2 style={{ fontSize: FS.base, fontWeight: 700, color: TXT, margin: 0, display: 'flex', alignItems: 'center', gap: 4 }}>Custo/hora pela folha<Aj k="producao.custo.folha" /></h2>
          <span style={{ flex: 1 }} />
          {folha && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <button type="button" style={btn(false, !ocupado)} disabled={ocupado} onClick={() => void atualizarFolha()} data-testid="custo-folha-atualizar"><RefreshCw size={16} />Atualizar pela folha</button>
              <Aj k="producao.custo.folha_atualizar" />
            </span>
          )}
        </div>
        {semFolha && <p style={{ fontSize: FS.sm, color: SUAVE, margin: 0 }}>{semFolha} Quem tem acesso à folha liga os cargos; o custo do produto usa o resultado para todos.</p>}
        {folha && folha.competencia == null && <p style={{ fontSize: FS.sm, color: SUAVE, margin: 0 }}>A empresa ainda não tem folha importada. Enquanto isso, vale o custo/hora estimado informado em Montar produto.</p>}
        {folha && folha.competencia != null && (
          <div style={{ display: 'grid', gap: 6 }}>
            <p style={{ fontSize: FS.xs, color: SUAVE, margin: 0 }}>Folha de {mesAno(folha.competencia)}. Para proteger salários, só vale grupo com 3 pessoas ou mais.</p>
            {folha.cargos.length === 0 && <p style={{ fontSize: FS.sm, color: SUAVE, margin: 0 }}>Nenhum cargo nesta planta. Os cargos aparecem ao escolher o cargo dos passos em Montar produto.</p>}
            {folha.cargos.map((c, i) => (
              <div key={c.id} style={{ padding: '8px 10px', borderRadius: 8, background: i % 2 ? ZEBRA : SUP }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: FS.sm }}>
                  <strong style={{ flex: '1 1 160px' }}>{c.nome}</strong>
                  <span style={{ color: SUAVE }}>{c.setores.concat(c.funcoes).join(', ') || 'não ligado'}</span>
                  <span style={{ minWidth: 150, textAlign: 'right' }}>
                    {c.custo_hora.valor != null ? `${brl(c.custo_hora.valor)}/h` : 'sem custo/hora'}
                    <span style={{ display: 'block', fontSize: FS.xs, color: SUAVE }}>
                      {c.custo_hora.fonte === 'folha' ? `folha ${mesAno(c.custo_hora.competencia)} · ${c.custo_hora.pessoas ?? 0} pessoas${c.custo_hora.estimado ? ' · folha estimada' : ''}` : c.custo_hora.fonte === 'ficha_rh' ? 'ficha do RH' : c.custo_hora.fonte === 'manual' ? 'estimado (informado)' : ''}
                    </span>
                  </span>
                  <button type="button" style={btn(false)} onClick={() => setCargoEd(cargoEd?.id === c.id ? null : { id: c.id, setores: [...c.setores], funcoes: [...c.funcoes] })} data-testid={`custo-folha-ligar-${c.nome}`}>
                    {cargoEd?.id === c.id ? 'Fechar' : 'Ligar à folha'}
                  </button>
                </div>
                {cargoEd?.id === c.id && (
                  <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
                    {(['setor', 'funcao'] as const).map((tipo) => (
                      <fieldset key={tipo} style={{ border: `1px solid ${LINHA}`, borderRadius: 8, padding: 10, margin: 0 }}>
                        <legend style={{ ...rotulo, marginBottom: 0 }}>{tipo === 'setor' ? 'Setores da folha' : 'Funções da folha'}<Aj k={tipo === 'setor' ? 'producao.custo.folha_setores' : 'producao.custo.folha_funcoes'} /></legend>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                          {folha.grupos.filter((g) => g.tipo === tipo).map((g) => {
                            const lista = tipo === 'setor' ? cargoEd.setores : cargoEd.funcoes
                            const marcado = lista.includes(g.valor)
                            return (
                              <label key={g.valor} data-ajuda={tipo === 'setor' ? 'producao.custo.folha_setores' : 'producao.custo.folha_funcoes'} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: FS.sm, padding: '4px 8px', border: `1px solid ${marcado ? DEST : LINHA}`, borderRadius: 8, background: marcado ? DEST_BG : SUP, cursor: 'pointer' }}>
                                <input type="checkbox" checked={marcado} onChange={() => {
                                  const nova = marcado ? lista.filter((x) => x !== g.valor) : [...lista, g.valor]
                                  setCargoEd({ ...cargoEd, [tipo === 'setor' ? 'setores' : 'funcoes']: nova })
                                }} />
                                {g.valor}
                                <span style={{ color: SUAVE, fontSize: FS.xs }}>{g.pessoas} {g.pessoas === 1 ? 'pessoa' : 'pessoas'}{g.custo_hora != null ? ` · ${brl(g.custo_hora)}/h` : ''}</span>
                              </label>
                            )
                          })}
                        </div>
                      </fieldset>
                    ))}
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <button type="button" style={btn(true, !ocupado)} disabled={ocupado} onClick={() => void salvarVinculo()} data-testid="custo-folha-salvar"><Save size={16} />Salvar ligação</button>
                      <Aj k="producao.custo.cargo_ligar" />
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </PaginaPremium>
  )
}

function CartaoOrigem({ o, nomeCargo, onMp, ocupado }: { o: CascataOrigem; nomeCargo: (id: string | null) => string; onMp: (v: string) => void; ocupado: boolean }) {
  const maxKg = Math.max(0, ...o.passos.map((p) => p.rs_kg ?? 0))
  const linha = (titulo: string, chave: string, valor: number | null, extra?: ReactNode) => (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '8px 0', borderTop: `1px solid ${LINHA}` }}>
      <span style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.sm, fontWeight: 600 }}>{titulo}<Aj k={chave} /></span>
      {extra}
      <span style={{ fontSize: FS.base, fontWeight: 700, color: valor == null ? SUAVE : TXT, minWidth: 120, textAlign: 'right' }}>{kg(valor)}</span>
    </div>
  )
  return (
    <article style={cartao} data-testid={`custo-origem-${o.codigo}`}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 8 }}>
        <h2 style={{ fontSize: FS.lg, fontWeight: 700, margin: 0, color: TXT }}>Da origem {o.codigo} · {o.nome}</h2>
        <span style={{ fontSize: FS.xs, color: SUAVE }}>rendimento {o.rendimento_pct != null ? `${num(o.rendimento_pct, 1)}%` : 'sem dado'} · comuns divididos por {o.divisao === 'peso' ? 'peso' : 'peças'}</span>
        <span style={{ flex: 1 }} />
        <span style={{ textAlign: 'right' }}>
          <span style={{ ...rotulo, justifyContent: 'flex-end', marginBottom: 0 }}>Custo por kg<Aj k="producao.custo.total_kg" /></span>
          <strong style={{ fontSize: FS.xl, color: TXT }} data-testid={`custo-total-${o.codigo}`}>{brl(o.total_rs_kg, 4)}</strong>
          {!o.total_completo && <span style={{ display: 'block', fontSize: FS.xs, color: SUAVE }}>parcial: há linha sem dado</span>}
        </span>
      </div>

      {linha('Matéria-prima', 'producao.custo.mp', o.mp_rs_kg, (
        <span style={{ width: 150 }}>
          <Campo rotulo="R$/kg da origem" chave="producao.custo.mp_valor" largura="150px">
            <input style={campo} inputMode="decimal" disabled={ocupado} defaultValue={o.custo_mp_kg_origem != null ? String(o.custo_mp_kg_origem).replace('.', ',') : ''}
              key={`${o.origem_produto_id}${o.custo_mp_kg_origem}`} placeholder="informar"
              onBlur={(e) => { if (e.target.value.trim() !== (o.custo_mp_kg_origem != null ? String(o.custo_mp_kg_origem).replace('.', ',') : '')) onMp(e.target.value) }}
              data-testid={`custo-mp-${o.codigo}`} />
          </Campo>
        </span>
      ))}

      {linha('Mão de obra', 'producao.custo.mo', o.mo_rs_kg)}
      <div style={{ display: 'grid', gap: 4, padding: '0 0 8px 12px' }}>
        {o.passos.map((p) => {
          const caro = o.passo_mais_caro?.id === p.id
          return (
            <div key={p.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(140px, 1.4fr) minmax(80px, 2fr) 110px', alignItems: 'center', gap: 8, fontSize: FS.sm, padding: '4px 6px', borderRadius: 6, background: caro ? DEST_BG : 'transparent' }}>
              <span style={{ minWidth: 0 }}>
                {p.nome}{p.comum ? <span style={{ color: SUAVE, fontSize: FS.xs }}> · comum</span> : null}{caro ? <strong style={{ color: DEST, fontSize: FS.xs }}> · mais caro</strong> : null}
                <span style={{ display: 'block', color: SUAVE, fontSize: FS.xs }}>
                  {p.a_medir ? 'a medir' : p.passagem ? 'passagem (sem gente)' : `${num(p.seg_por_peca, 1)} s · ${p.pessoas} ${p.pessoas === 1 ? 'pessoa' : 'pessoas'} · ${nomeCargo(p.cargo_id)}${p.custo_hora != null ? ` ${brl(p.custo_hora)}/h${p.custo_hora_estimado ? ' (estimado)' : ''}` : ''}`}
                </span>
              </span>
              <span aria-hidden style={{ height: 8, borderRadius: 4, background: ZEBRA, overflow: 'hidden' }}>
                <span style={{ display: 'block', height: '100%', width: `${maxKg > 0 ? Math.round(100 * (p.rs_kg ?? 0) / maxKg) : 0}%`, background: caro ? DEST : SUAVE }} />
              </span>
              <span style={{ textAlign: 'right', color: p.rs_kg == null ? SUAVE : TXT }}>{p.rs_kg == null ? (p.a_medir ? 'a medir' : 'sem dado') : brl(p.rs_kg, 4)}</span>
            </div>
          )
        })}
      </div>
      {o.passo_mais_caro && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.xs, color: SUAVE, paddingBottom: 8 }}>
          Passo mais caro: <strong style={{ color: TXT }}>{o.passo_mais_caro.nome}</strong> ({brl(o.passo_mais_caro.rs_kg, 4)}/kg)<Aj k="producao.custo.mais_caro" />
        </div>
      )}

      {(o.custo_comum_nao_alocado_peca ?? 0) > 0 && (
        <div data-testid={`custo-nao-alocado-${o.codigo}`} style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '8px 0', borderTop: `1px solid ${LINHA}` }}>
          <span style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.sm, color: SUAVE }}>
            Comuns ainda não distribuídos<Aj k="producao.custo.nao_alocado" />
            <span style={{ fontSize: FS.xs }}>· só {num(o.soma_rendimento_pct, 1)}% dos cortes cadastrados · não entra no custo deste corte</span>
          </span>
          <span style={{ fontSize: FS.base, fontWeight: 700, color: SUAVE, minWidth: 120, textAlign: 'right' }}>{brl(o.custo_comum_nao_alocado_peca, 4)}/peça</span>
        </div>
      )}

      {linha('Utilidades', 'producao.custo.utilidades', o.utilidades_rs_kg, o.utilidades_rs_kg == null ? <a href="/dashboard/produtividade/utilidades" style={{ fontSize: FS.xs, color: DEST, fontWeight: 600 }}>cadastre em Utilidades</a> : undefined)}

      {o.pendencias.length > 0 && (
        <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: FS.xs, color: SUAVE }}>
          {o.pendencias.map((k) => <li key={k}>{PENDENCIA_TEXTO[k] ?? k}</li>)}
        </ul>
      )}
    </article>
  )
}
