'use client'

// Produção · UTILIDADES (épico do CEO 07/12, P4). Energia, água, frio, vapor, ar e gás no custo do produto.
// Recurso → medidor → consumidor (sala ou passos). Leitura no celular, por planilha CSV ou conector. Custo do mês = tarifa ×
// consumo ou a conta lançada no Gestão Empresarial. Toda a conta e o rateio no banco (fn__prod_util_calcular); a tela só
// mostra e grava pelas RPCs. PaginaPremium, tokens --ps-*, "?" em tudo (RD-95).
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Pencil, Plus, RefreshCw, Save, Trash2, Upload, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { mesAno } from '@/lib/producao/montar'
import {
  type Consumidor, type Leitura, type Medidor, type Painel, type Recurso, type TipoRecurso,
  PENDENCIA_UTIL, TIPOS, fmtBrl, fmtNum, fmtRateio, hojeIso, lerCsvLeituras, lerValor,
} from '@/lib/producao/utilidades'

const ROTA = '/dashboard/produtividade/utilidades'
const TXT = 'var(--ps-texto)', SUAVE = 'var(--ps-texto-suave)', LINHA = 'var(--ps-borda)', SUP = 'var(--ps-superficie)'
const DEST = 'var(--ps-destaque)', VERM = 'var(--ps-vermelho)'
const DEST_BG = 'color-mix(in srgb, var(--ps-destaque) 10%, var(--ps-superficie))'
const VERM_BG = 'color-mix(in srgb, var(--ps-vermelho) 10%, var(--ps-superficie))'
const ZEBRA = 'color-mix(in srgb, var(--ps-estrutura) 4%, var(--ps-superficie))'
const FS = { xs: 'var(--ps-fs-xs, 12px)', sm: 'var(--ps-fs-sm, 14px)', base: 'var(--ps-fs-base, 15px)', lg: 'var(--ps-fs-lg, 20px)' }

const cartao: CSSProperties = { background: SUP, border: `1px solid ${LINHA}`, borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-4, 16px)' }
const campo: CSSProperties = { height: 44, padding: '0 10px', fontSize: FS.sm, border: `1px solid ${LINHA}`, borderRadius: 'var(--ps-raio-campo, 8px)', background: SUP, color: TXT, width: '100%' }
const btn = (primario = false, on = true): CSSProperties => ({
  height: 44, padding: '0 14px', fontSize: FS.sm, fontWeight: 600, borderRadius: 'var(--ps-raio-botao, 8px)',
  border: primario ? 'none' : `1px solid ${LINHA}`, background: primario ? (on ? DEST : LINHA) : SUP, color: primario ? 'var(--ps-sobre-destaque, #FFFFFF)' : TXT,
  cursor: on ? 'pointer' : 'not-allowed', display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap',
})
const btnIcone: CSSProperties = { ...btn(), height: 36, padding: '0 8px' }
const rotulo: CSSProperties = { display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.xs, color: SUAVE, marginBottom: 4 }
const h2: CSSProperties = { fontSize: FS.base, fontWeight: 700, color: TXT, margin: 0, display: 'flex', alignItems: 'center', gap: 4 }

function Campo({ rotulo: r, chave, children, largura }: { rotulo: string; chave: string; children: ReactNode; largura?: string }) {
  return (
    <label style={{ display: 'block', minWidth: 0, flex: largura ? `1 1 ${largura}` : '1 1 160px' }}>
      <span style={rotulo}>{r}<AjudaCampo chave={chave} rota={ROTA} /></span>
      {children}
    </label>
  )
}
const Aj = ({ k }: { k: string }) => <AjudaCampo chave={k} rota={ROTA} />

type Plant = { id: string; nome_planta: string }
type Rodar = (fn: string, args: Record<string, unknown>, ok: string, generica: string) => Promise<boolean>
type LerLeituras = (medidorId: string) => Promise<Leitura[]>

export function UtilidadesView() {
  const { selInfo, sel } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && sel ? sel : null
  const [plants, setPlants] = useState<Plant[]>([])
  const [plantId, setPlantId] = useState<string | null>(null)
  const [comp, setComp] = useState('')
  const [painel, setPainel] = useState<Painel | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [novoRecurso, setNovoRecurso] = useState(false)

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
    if (!empresa || !plantId) { setPainel(null); return }
    const { data, error } = await supabase.rpc('fn_prod_util_painel', { p_company_id: empresa, p_plant_id: plantId, p_competencia: comp || null })
    if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar as utilidades.')); return }
    setPainel(data as Painel)
  }, [empresa, plantId, comp])
  // eslint-disable-next-line react-hooks/set-state-in-effect -- recarrega quando a planta ou o mês mudam
  useEffect(() => { void carregar() }, [carregar])

  const rodar: Rodar = useCallback(async (fn, args, ok, generica) => {
    if (!empresa || !plantId) return false
    setOcupado(true); setErro(null); setAviso(null)
    const { data, error } = await supabase.rpc(fn, { p_company_id: empresa, p_plant_id: plantId, ...args })
    setOcupado(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || (r && r.ok === false)) { setErro(error ? erroAmigavel(error, generica) : (r?.erro ?? generica)); return false }
    setAviso(ok); await carregar(); return true
  }, [empresa, plantId, carregar])

  const ler: LerLeituras = useCallback(async (medidorId) => {
    if (!empresa || !plantId) return []
    const { data } = await supabase.rpc('fn_prod_util_leituras', { p_company_id: empresa, p_plant_id: plantId, p_medidor_id: medidorId })
    return ((data as { leituras?: Leitura[] } | null)?.leituras) ?? []
  }, [empresa, plantId])

  if (!empresa) {
    return <PaginaPremium titulo="Utilidades" ajudaChave="producao.util.tela"><p style={{ color: SUAVE, fontSize: FS.sm }}>Escolha uma empresa no seletor para ver as utilidades.</p></PaginaPremium>
  }

  const gestor = !!painel?.gestor
  const recursos = painel?.recursos ?? []
  const meses = Array.from(new Set([...(painel?.meses ?? []), painel?.competencia].filter(Boolean) as string[])).sort().reverse()

  return (
    <PaginaPremium titulo="Utilidades" subtitulo="Energia, água e frio no custo do produto: lance as leituras e veja quanto vai para cada kg."
      ajudaChave="producao.util.tela"
      acaoPrincipal={gestor ? <button type="button" style={btn(true)} onClick={() => setNovoRecurso(true)} data-testid="util-novo-recurso"><Plus size={16} />Novo recurso</button> : undefined}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-3, 12px)', alignItems: 'flex-end', marginBottom: 'var(--ps-space-4, 16px)' }}>
        {plants.length > 1 && (
          <Campo rotulo="Planta" chave="producao.util.planta" largura="200px">
            <select style={campo} value={plantId ?? ''} onChange={(e) => setPlantId(e.target.value)} data-testid="util-planta">
              {plants.map((p) => <option key={p.id} value={p.id}>{p.nome_planta}</option>)}
            </select>
          </Campo>
        )}
        <Campo rotulo="Mês" chave="producao.util.competencia" largura="180px">
          <select style={campo} value={comp || painel?.competencia || ''} onChange={(e) => setComp(e.target.value)} data-testid="util-competencia">
            {meses.map((m) => <option key={m} value={m}>{mesAno(m)}</option>)}
          </select>
        </Campo>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <button type="button" style={btn(false, !ocupado && recursos.length > 0)} disabled={ocupado || recursos.length === 0} data-testid="util-recalcular"
            onClick={() => void rodar('fn_prod_util_recalcular', { p_competencia: comp || painel?.competencia || null }, 'Mês recalculado. O custo do produto já usa os números novos.', 'Não foi possível recalcular.')}>
            <RefreshCw size={16} />Recalcular
          </button>
          <Aj k="producao.util.recalcular" />
        </span>
      </div>

      {erro && <div role="alert" style={{ ...cartao, background: VERM_BG, borderColor: VERM, color: TXT, marginBottom: 12, fontSize: FS.sm }}>{erro}</div>}
      {aviso && !erro && <div role="status" style={{ ...cartao, background: DEST_BG, marginBottom: 12, fontSize: FS.sm }}>{aviso}</div>}

      {novoRecurso && <FormRecurso ocupado={ocupado} onFechar={() => setNovoRecurso(false)} rodar={rodar} empresa={empresa} plantId={plantId} />}

      {painel && recursos.length === 0 && !novoRecurso && (
        <div style={{ ...cartao, fontSize: FS.sm, color: SUAVE, display: 'grid', gap: 10 }}>
          <span>Nenhum recurso cadastrado nesta planta. Comece pela energia: cadastre o recurso, o relógio geral e quem consome (a climatização de uma sala, uma esteira).</span>
          {gestor
            ? <span><button type="button" style={btn(true)} onClick={() => setNovoRecurso(true)}><Plus size={16} />Cadastrar o primeiro recurso</button></span>
            : <span>Peça ao gestor de produção para cadastrar os recursos.</span>}
        </div>
      )}

      {recursos.length > 0 && <LeituraRapida recursos={recursos} ocupado={ocupado} rodar={rodar} ler={ler} />}
      {gestor && recursos.length > 0 && <ImportarCsv ocupado={ocupado} rodar={rodar} />}

      <div style={{ display: 'grid', gap: 'var(--ps-space-4, 16px)', marginTop: 'var(--ps-space-4, 16px)' }}>
        {painel && recursos.map((r) => <CartaoRecurso key={r.id} r={r} painel={painel} gestor={gestor} ocupado={ocupado} rodar={rodar} empresa={empresa} plantId={plantId} />)}
      </div>
    </PaginaPremium>
  )
}

// ---------------------------------------------------------------------------------------------------------------------
function LeituraRapida({ recursos, ocupado, rodar, ler }: { recursos: Recurso[]; ocupado: boolean; rodar: Rodar; ler: LerLeituras }) {
  const todos = useMemo(() => recursos.flatMap((r) => r.medidores.map((m) => ({ ...m, recurso: r }))), [recursos])
  const [medId, setMedId] = useState('')
  const [dia, setDia] = useState(hojeIso())
  const [valor, setValor] = useState('')
  const sel = todos.find((m) => m.id === medId) ?? todos[0]
  const v = lerValor(valor)
  if (!sel) return null
  return (
    <section style={cartao} data-testid="util-leitura">
      <h2 style={{ ...h2, marginBottom: 10 }}>Lançar leitura</h2>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
        <Campo rotulo="Medidor" chave="producao.util.leitura_medidor" largura="240px">
          <select style={campo} value={sel.id} onChange={(e) => setMedId(e.target.value)} data-testid="util-leitura-medidor">
            {recursos.map((r) => (
              <optgroup key={r.id} label={r.nome}>
                {r.medidores.map((m) => <option key={m.id} value={m.id}>{m.nome}{m.geral ? ' (geral)' : ''}</option>)}
              </optgroup>
            ))}
          </select>
        </Campo>
        <Campo rotulo="Data da leitura" chave="producao.util.leitura_data" largura="160px">
          <input type="date" style={campo} value={dia} max={hojeIso()} onChange={(e) => setDia(e.target.value)} data-testid="util-leitura-data" />
        </Campo>
        <Campo rotulo={sel.leitura_tipo === 'acumulado' ? `Leitura (${sel.recurso.unidade})` : `Consumo do período (${sel.recurso.unidade})`} chave="producao.util.leitura_valor" largura="180px">
          <input style={campo} inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder={sel.ultima ? fmtNum(sel.ultima.valor) : ''} data-testid="util-leitura-valor" />
        </Campo>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <button type="button" style={btn(true, v != null && !ocupado)} disabled={v == null || ocupado} data-testid="util-leitura-salvar"
            onClick={async () => {
              const ok = await rodar('fn_prod_util_leitura_registrar', { p_medidor_id: sel.id, p_lido_em: dia, p_valor: v, p_observacao: null }, 'Leitura salva.', 'Não foi possível salvar a leitura.')
              if (ok) setValor('')
            }}><Save size={16} />Salvar leitura</button>
          <Aj k="producao.util.leitura_salvar" />
        </span>
      </div>
      <LeiturasDoMedidor key={sel.id} medidorId={sel.id} unidade={sel.recurso.unidade} ocupado={ocupado} rodar={rodar} ler={ler} />
      <p style={{ fontSize: FS.xs, color: SUAVE, margin: '8px 0 0' }}>
        {sel.ultima ? `Última: ${fmtNum(sel.ultima.valor, 1)} em ${new Date(`${sel.ultima.lido_em}T12:00:00`).toLocaleDateString('pt-BR')} (${sel.ultima.origem === 'manual' ? 'celular' : sel.ultima.origem === 'importado' ? 'planilha' : 'conector'}). ` : 'Nenhuma leitura ainda. '}
        {sel.consumo_mes.consumo != null ? `Consumo no mês: ${fmtNum(sel.consumo_mes.consumo, 1)} ${sel.recurso.unidade}${sel.consumo_mes.parcial ? ' (parcial: falta a leitura do fim do mês anterior)' : ''}.` : ''}
      </p>
    </section>
  )
}

function LeiturasDoMedidor({ medidorId, unidade, ocupado, rodar, ler }: { medidorId: string; unidade: string; ocupado: boolean; rodar: Rodar; ler: LerLeituras }) {
  const [aberto, setAberto] = useState(false)
  const [lista, setLista] = useState<Leitura[] | null>(null)
  async function abrir() { setLista(await ler(medidorId)); setAberto(true) }
  if (!aberto) return <button type="button" style={{ ...btnIcone, marginTop: 8 }} onClick={() => void abrir()} data-testid="util-ver-leituras">Ver leituras</button>
  return (
    <div style={{ marginTop: 10 }} data-testid="util-leituras">
      <span style={rotulo}>Últimas leituras<Aj k="producao.util.leitura_valor" /></span>
      {lista && lista.length === 0 && <span style={{ fontSize: FS.sm, color: SUAVE }}>Nenhuma leitura.</span>}
      {lista?.map((l) => (
        <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: FS.sm, padding: '4px 0', borderBottom: `1px solid ${LINHA}` }}>
          <span style={{ flex: 1 }}>{new Date(`${l.lido_em}T12:00:00`).toLocaleDateString('pt-BR')} · <strong>{fmtNum(l.valor, 1)}</strong> {unidade}
            <span style={{ color: SUAVE }}> · {l.origem === 'manual' ? 'celular' : l.origem === 'importado' ? 'planilha' : 'conector'}</span></span>
          <button type="button" style={btnIcone} aria-label="Tirar leitura" disabled={ocupado}
            onClick={async () => { const ok = await rodar('fn_prod_util_leitura_excluir', { p_leitura_id: l.id }, 'Leitura tirada.', 'Não foi possível tirar a leitura.'); if (ok) setLista((x) => x?.filter((y) => y.id !== l.id) ?? null) }}>
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <button type="button" style={{ ...btnIcone, marginTop: 6 }} onClick={() => setAberto(false)}>Fechar</button>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------------------
function ImportarCsv({ ocupado, rodar }: { ocupado: boolean; rodar: Rodar }) {
  const [texto, setTexto] = useState('')
  const [nomeArq, setNomeArq] = useState('')
  const lido = useMemo(() => (texto ? lerCsvLeituras(texto) : null), [texto])
  return (
    <section style={{ ...cartao, marginTop: 12 }} data-testid="util-importar">
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
        <Campo rotulo="Importar planilha (CSV: medidor; data; valor)" chave="producao.util.importar" largura="280px">
          <input type="file" accept=".csv,text/csv,text/plain" style={{ ...campo, paddingTop: 10 }} data-testid="util-importar-arquivo"
            onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setNomeArq(f.name); setTexto(await f.text()) }} />
        </Campo>
        <button type="button" style={btn(true, !!lido && lido.linhas.length > 0 && !ocupado)} disabled={!lido || lido.linhas.length === 0 || ocupado} data-testid="util-importar-enviar"
          onClick={async () => {
            if (!lido) return
            const ok = await rodar('fn_prod_util_leituras_importar', { p_linhas: lido.linhas, p_origem: 'importado' }, `Planilha ${nomeArq} importada.`, 'Não foi possível importar a planilha.')
            if (ok) { setTexto(''); setNomeArq('') }
          }}><Upload size={16} />Importar {lido ? `${lido.linhas.length} leituras` : ''}</button>
      </div>
      {lido && lido.descartadas > 0 && <p style={{ fontSize: FS.xs, color: SUAVE, margin: '8px 0 0' }}>{lido.descartadas} linha(s) sem as três colunas ficaram de fora.</p>}
      <p style={{ fontSize: FS.xs, color: SUAVE, margin: '8px 0 0' }}>O medidor é o código ou o nome. Leitura feita no celular nunca é trocada pela planilha. Conector de concessionária ou supervisório usa o mesmo código do medidor.</p>
    </section>
  )
}

// ---------------------------------------------------------------------------------------------------------------------
function CartaoRecurso({ r, painel, gestor, ocupado, rodar, empresa, plantId }: {
  r: Recurso; painel: Painel; gestor: boolean; ocupado: boolean; rodar: Rodar; empresa: string; plantId: string | null
}) {
  const [editar, setEditar] = useState(false)
  const [medForm, setMedForm] = useState<Medidor | 'novo' | null>(null)
  const [conForm, setConForm] = useState<Consumidor | 'novo' | null>(null)
  const tipo = TIPOS.find((t) => t.valor === r.tipo)
  const m = r.mes
  const nomeMedidor = (id: string | null) => r.medidores.find((x) => x.id === id)?.nome ?? ''
  const nomeSala = (id: string | null) => painel.salas.find((s) => s.id === id)?.nome ?? 'sala removida'
  return (
    <section style={cartao} data-testid={`util-recurso-${r.nome}`}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <h2 style={h2}>{r.nome}<Aj k="producao.util.recurso" /></h2>
        <span style={{ fontSize: FS.xs, color: SUAVE }}>
          {tipo?.rotulo} · {r.unidade} · {r.custo_fonte === 'tarifa' ? `tarifa ${fmtBrl(r.tarifa, 4)}/${r.unidade}` : `conta de ${r.ge_fornecedor_nome ?? 'fornecedor a escolher'}`}
        </span>
        <span style={{ flex: 1 }} />
        {gestor && (
          <>
            <button type="button" style={btnIcone} aria-label="Editar recurso" onClick={() => setEditar(!editar)}><Pencil size={16} /></button>
            <button type="button" style={btnIcone} aria-label="Tirar recurso" disabled={ocupado}
              onClick={() => void rodar('fn_prod_util_item_excluir', { p_tipo: 'recurso', p_id: r.id }, `Recurso ${r.nome} tirado.`, 'Não foi possível tirar o recurso.')}><Trash2 size={16} /></button>
          </>
        )}
      </div>
      {editar && <FormRecurso r={r} ocupado={ocupado} onFechar={() => setEditar(false)} rodar={rodar} empresa={empresa} plantId={plantId} />}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8, marginBottom: 12 }} data-ajuda="producao.util.resultado">
        <Indicador rotulo="Consumo no mês" valor={m ? `${fmtNum(m.consumo_total, 0)} ${r.unidade}` : 'sem dado'} />
        <Indicador rotulo="Custo no mês" valor={fmtBrl(m?.custo_total)} />
        <Indicador rotulo={`R$ por ${r.unidade}`} valor={fmtBrl(m?.tarifa_efetiva, 4)} />
        <Indicador rotulo="Não rateado" valor={m?.consumo_nao_rateado != null ? `${fmtNum(m.consumo_nao_rateado, 0)} ${r.unidade}` : 'sem dado'} ajuda="producao.util.nao_rateado" />
      </div>
      {m && m.pendencias.length > 0 && (
        <ul style={{ margin: '0 0 12px', paddingLeft: 18, fontSize: FS.xs, color: SUAVE }}>{m.pendencias.map((p) => <li key={p}>{PENDENCIA_UTIL[p] ?? p}</li>)}</ul>
      )}
      {!m && <p style={{ fontSize: FS.xs, color: SUAVE, margin: '0 0 12px' }}>O mês ainda não foi calculado. Toque em Recalcular (a conta também roda sozinha toda madrugada).</p>}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0 6px' }}>
        <h3 style={{ ...h2, fontSize: FS.sm }}>Medidores<Aj k="producao.util.medidor" /></h3>
        <span style={{ flex: 1 }} />
        {gestor && <button type="button" style={btnIcone} onClick={() => setMedForm('novo')} data-testid="util-novo-medidor"><Plus size={16} />Medidor</button>}
      </div>
      {medForm && <FormMedidor recurso={r} m={medForm === 'novo' ? null : medForm} ocupado={ocupado} rodar={rodar} onFechar={() => setMedForm(null)} />}
      {r.medidores.length === 0 && <p style={{ fontSize: FS.sm, color: SUAVE, margin: 0 }}>Nenhum medidor. Cadastre o relógio geral (o da conta) e os das salas.</p>}
      {r.medidores.map((md, i) => (
        <div key={md.id} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '8px 10px', borderRadius: 8, background: i % 2 ? ZEBRA : SUP, fontSize: FS.sm }}>
          <strong style={{ flex: '1 1 160px' }}>{md.nome}{md.geral ? <span style={{ fontWeight: 400, color: SUAVE }}> · geral</span> : null}</strong>
          <span style={{ color: SUAVE, fontSize: FS.xs }}>{md.codigo_externo ?? 'sem código'} · {md.leitura_tipo === 'acumulado' ? 'acumulado' : 'consumo'}{md.fator !== 1 ? ` · ×${fmtNum(md.fator, 2)}` : ''}</span>
          <span style={{ minWidth: 140, textAlign: 'right' }}>{md.consumo_mes.consumo != null ? `${fmtNum(md.consumo_mes.consumo, 1)} ${r.unidade}` : 'sem consumo'}</span>
          {gestor && (
            <span style={{ display: 'inline-flex', gap: 4 }}>
              <button type="button" style={btnIcone} aria-label="Editar medidor" onClick={() => setMedForm(md)}><Pencil size={14} /></button>
              <button type="button" style={btnIcone} aria-label="Tirar medidor" disabled={ocupado}
                onClick={() => void rodar('fn_prod_util_item_excluir', { p_tipo: 'medidor', p_id: md.id }, 'Medidor tirado.', 'Não foi possível tirar o medidor.')}><Trash2 size={14} /></button>
            </span>
          )}
        </div>
      ))}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '14px 0 6px' }}>
        <h3 style={{ ...h2, fontSize: FS.sm }}>Consumidores<Aj k="producao.util.consumidor" /></h3>
        <span style={{ flex: 1 }} />
        {gestor && <button type="button" style={btnIcone} onClick={() => setConForm('novo')} data-testid="util-novo-consumidor"><Plus size={16} />Consumidor</button>}
      </div>
      {conForm && <FormConsumidor recurso={r} painel={painel} k={conForm === 'novo' ? null : conForm} ocupado={ocupado} rodar={rodar} onFechar={() => setConForm(null)} />}
      {r.consumidores.length === 0 && <p style={{ fontSize: FS.sm, color: SUAVE, margin: 0 }}>Nenhum consumidor. Sem consumidor o gasto não chega ao produto.</p>}
      {r.consumidores.map((k, i) => (
        <div key={k.id} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', padding: '8px 10px', borderRadius: 8, background: i % 2 ? ZEBRA : SUP, fontSize: FS.sm }}>
          <span style={{ flex: '1 1 180px' }}>
            <strong>{k.nome}</strong>
            <span style={{ display: 'block', fontSize: FS.xs, color: SUAVE }}>
              {k.medidor_id ? `medidor ${nomeMedidor(k.medidor_id)}` : `${fmtNum(k.pct_fixo, 1)}% do total`} → {k.alocacao === 'sala' ? `sala ${nomeSala(k.setor_id)}` : `${k.passos.length} passo(s)`}
            </span>
          </span>
          <span style={{ minWidth: 160, textAlign: 'right' }}>
            {fmtRateio(k.resultado)}
            <span style={{ display: 'block', fontSize: FS.xs, color: SUAVE }}>
              {k.resultado?.pendencia ? (PENDENCIA_UTIL[k.resultado.pendencia] ?? k.resultado.pendencia) : k.resultado ? `${fmtNum(k.resultado.consumo, 0)} ${r.unidade} · ${fmtBrl(k.resultado.custo)}` : ''}
            </span>
          </span>
          {gestor && (
            <span style={{ display: 'inline-flex', gap: 4 }}>
              <button type="button" style={btnIcone} aria-label="Editar consumidor" onClick={() => setConForm(k)}><Pencil size={14} /></button>
              <button type="button" style={btnIcone} aria-label="Tirar consumidor" disabled={ocupado}
                onClick={() => void rodar('fn_prod_util_item_excluir', { p_tipo: 'consumidor', p_id: k.id }, 'Consumidor tirado.', 'Não foi possível tirar o consumidor.')}><Trash2 size={14} /></button>
            </span>
          )}
        </div>
      ))}
    </section>
  )
}

function Indicador({ rotulo: r, valor, ajuda }: { rotulo: string; valor: string; ajuda?: string }) {
  return (
    <div style={{ border: `1px solid ${LINHA}`, borderRadius: 8, padding: '8px 10px' }}>
      <span style={{ ...rotulo, marginBottom: 2 }}>{r}{ajuda ? <Aj k={ajuda} /> : null}</span>
      <span style={{ fontSize: FS.base, fontWeight: 700, color: TXT }}>{valor}</span>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------------------
function Rodape({ onSalvar, onFechar, ocupado, pode }: { onSalvar: () => void; onFechar: () => void; ocupado: boolean; pode: boolean }) {
  return (
    <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
      <button type="button" style={btn(true, pode && !ocupado)} disabled={!pode || ocupado} onClick={onSalvar}><Save size={16} />Salvar</button>
      <button type="button" style={btn()} onClick={onFechar}><X size={16} />Cancelar</button>
    </div>
  )
}
const caixaForm: CSSProperties = { border: `1px solid ${DEST}`, borderRadius: 10, padding: 12, margin: '8px 0 12px', background: SUP }

function FormRecurso({ r, ocupado, onFechar, rodar, empresa, plantId }: { r?: Recurso; ocupado: boolean; onFechar: () => void; rodar: Rodar; empresa: string; plantId: string | null }) {
  const [nome, setNome] = useState(r?.nome ?? 'Energia elétrica')
  const [tipo, setTipo] = useState<TipoRecurso>(r?.tipo ?? 'energia')
  const [unidade, setUnidade] = useState(r?.unidade ?? 'kWh')
  const [fonte, setFonte] = useState<'tarifa' | 'conta_ge'>(r?.custo_fonte ?? 'tarifa')
  const [tarifa, setTarifa] = useState(r?.tarifa != null ? String(r.tarifa).replace('.', ',') : '')
  const [forn, setForn] = useState(r?.ge_fornecedor_id ?? '')
  const [forns, setForns] = useState<{ id: string; nome: string; contas_12m: number }[]>([])
  useEffect(() => {
    let vivo = true
    ;(async () => {
      if (fonte !== 'conta_ge' || !plantId) return
      const { data } = await supabase.rpc('fn_prod_util_fornecedores_ge', { p_company_id: empresa, p_plant_id: plantId, p_termo: null })
      if (vivo) setForns(((data as { fornecedores?: typeof forns } | null)?.fornecedores) ?? [])
    })()
    return () => { vivo = false }
  }, [fonte, empresa, plantId])
  return (
    <div style={caixaForm} data-testid="util-form-recurso">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <Campo rotulo="Recurso" chave="producao.util.recurso" largura="200px"><input style={campo} value={nome} onChange={(e) => setNome(e.target.value)} /></Campo>
        <Campo rotulo="Tipo" chave="producao.util.tipo" largura="160px">
          <select style={campo} value={tipo} onChange={(e) => { const t = e.target.value as TipoRecurso; setTipo(t); if (!r) setUnidade(TIPOS.find((x) => x.valor === t)?.unidade ?? unidade) }}>
            {TIPOS.map((t) => <option key={t.valor} value={t.valor}>{t.rotulo}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Unidade" chave="producao.util.unidade" largura="100px"><input style={campo} value={unidade} onChange={(e) => setUnidade(e.target.value)} /></Campo>
        <Campo rotulo="Custo vem de" chave="producao.util.custo_fonte" largura="200px">
          <select style={campo} value={fonte} onChange={(e) => setFonte(e.target.value as 'tarifa' | 'conta_ge')}>
            <option value="tarifa">Tarifa informada</option>
            <option value="conta_ge">Conta lançada no Gestão Empresarial</option>
          </select>
        </Campo>
        {fonte === 'tarifa'
          ? <Campo rotulo={`Tarifa (R$ por ${unidade})`} chave="producao.util.tarifa" largura="160px"><input style={campo} inputMode="decimal" value={tarifa} onChange={(e) => setTarifa(e.target.value)} /></Campo>
          : (
            <Campo rotulo="Fornecedor da conta" chave="producao.util.fornecedor" largura="240px">
              <select style={campo} value={forn} onChange={(e) => setForn(e.target.value)}>
                <option value="">Escolha o fornecedor</option>
                {forns.map((f) => <option key={f.id} value={f.id}>{f.nome} ({f.contas_12m} contas em 12 meses)</option>)}
              </select>
            </Campo>
          )}
      </div>
      <Rodape ocupado={ocupado} pode={nome.trim().length >= 2} onFechar={onFechar} onSalvar={async () => {
        const ok = await rodar('fn_prod_util_recurso_salvar', { p_dados: { id: r?.id ?? null, nome, tipo, unidade, custo_fonte: fonte, tarifa: fonte === 'tarifa' ? lerValor(tarifa) : null, ge_fornecedor_id: fonte === 'conta_ge' ? forn || null : null } },
          r ? 'Recurso salvo.' : 'Recurso cadastrado. Agora cadastre o medidor geral.', 'Não foi possível salvar o recurso.')
        if (ok) onFechar()
      }} />
    </div>
  )
}

function FormMedidor({ recurso, m, ocupado, rodar, onFechar }: { recurso: Recurso; m: Medidor | null; ocupado: boolean; rodar: Rodar; onFechar: () => void }) {
  const [nome, setNome] = useState(m?.nome ?? (recurso.medidores.length === 0 ? 'Relógio geral' : ''))
  const [codigo, setCodigo] = useState(m?.codigo_externo ?? '')
  const [tipo, setTipo] = useState<'acumulado' | 'consumo'>(m?.leitura_tipo ?? 'acumulado')
  const [geral, setGeral] = useState(m?.geral ?? recurso.medidores.length === 0)
  const [fator, setFator] = useState(String(m?.fator ?? 1).replace('.', ','))
  return (
    <div style={caixaForm} data-testid="util-form-medidor">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
        <Campo rotulo="Medidor" chave="producao.util.medidor" largura="200px"><input style={campo} value={nome} onChange={(e) => setNome(e.target.value)} /></Campo>
        <Campo rotulo="Código (planilha/conector)" chave="producao.util.codigo" largura="160px"><input style={campo} value={codigo} onChange={(e) => setCodigo(e.target.value)} /></Campo>
        <Campo rotulo="Tipo de leitura" chave="producao.util.leitura_tipo" largura="180px">
          <select style={campo} value={tipo} onChange={(e) => setTipo(e.target.value as 'acumulado' | 'consumo')}>
            <option value="acumulado">Acumulado (número só cresce)</option>
            <option value="consumo">Consumo do período</option>
          </select>
        </Campo>
        <Campo rotulo="Fator" chave="producao.util.fator" largura="90px"><input style={campo} inputMode="decimal" value={fator} onChange={(e) => setFator(e.target.value)} /></Campo>
        <label data-ajuda="producao.util.geral" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: FS.sm, height: 44 }}>
          <input type="checkbox" checked={geral} onChange={(e) => setGeral(e.target.checked)} />Medidor geral<Aj k="producao.util.geral" />
        </label>
      </div>
      <Rodape ocupado={ocupado} pode={nome.trim().length >= 2 && (lerValor(fator) ?? 0) > 0} onFechar={onFechar} onSalvar={async () => {
        const ok = await rodar('fn_prod_util_medidor_salvar', { p_dados: { id: m?.id ?? null, recurso_id: recurso.id, nome, codigo_externo: codigo, leitura_tipo: tipo, geral, fator: lerValor(fator) } },
          'Medidor salvo.', 'Não foi possível salvar o medidor.')
        if (ok) onFechar()
      }} />
    </div>
  )
}

function FormConsumidor({ recurso, painel, k, ocupado, rodar, onFechar }: { recurso: Recurso; painel: Painel; k: Consumidor | null; ocupado: boolean; rodar: Rodar; onFechar: () => void }) {
  const [nome, setNome] = useState(k?.nome ?? '')
  const [por, setPor] = useState<'medidor' | 'pct'>(k ? (k.medidor_id ? 'medidor' : 'pct') : (recurso.medidores.some((m) => !m.geral) ? 'medidor' : 'pct'))
  const [medidor, setMedidor] = useState(k?.medidor_id ?? recurso.medidores.find((m) => !m.geral)?.id ?? '')
  const [pct, setPct] = useState(k?.pct_fixo != null ? String(k.pct_fixo).replace('.', ',') : '')
  const [aloc, setAloc] = useState<'sala' | 'passos'>(k?.alocacao ?? 'sala')
  const [sala, setSala] = useState(k?.setor_id ?? painel.salas[0]?.id ?? '')
  const [passos, setPassos] = useState<string[]>(k?.passos ?? [])
  const pode = nome.trim().length >= 2 && (por === 'medidor' ? !!medidor : (lerValor(pct) ?? 0) > 0) && (aloc === 'sala' ? !!sala : passos.length > 0)
  return (
    <div style={caixaForm} data-testid="util-form-consumidor">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
        <Campo rotulo="Consumidor" chave="producao.util.consumidor" largura="220px"><input style={campo} value={nome} placeholder="Climatização da Desossa" onChange={(e) => setNome(e.target.value)} /></Campo>
        <Campo rotulo="Consumo por" chave="producao.util.consumo_por" largura="180px">
          <select style={campo} value={por} onChange={(e) => setPor(e.target.value as 'medidor' | 'pct')}>
            <option value="medidor">Medidor próprio</option>
            <option value="pct">% do total do recurso</option>
          </select>
        </Campo>
        {por === 'medidor'
          ? (
            <Campo rotulo="Medidor do consumidor" chave="producao.util.medidor" largura="200px">
              <select style={campo} value={medidor} onChange={(e) => setMedidor(e.target.value)}>
                <option value="">Escolha</option>
                {recurso.medidores.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
              </select>
            </Campo>
          )
          : <Campo rotulo="% do total" chave="producao.util.consumo_por" largura="110px"><input style={campo} inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} /></Campo>}
        <Campo rotulo="Vai para" chave="producao.util.alocacao" largura="200px">
          <select style={campo} value={aloc} onChange={(e) => setAloc(e.target.value as 'sala' | 'passos')}>
            <option value="sala">A sala inteira (por kg)</option>
            <option value="passos">Passos que usam o equipamento</option>
          </select>
        </Campo>
        {aloc === 'sala' && (
          <Campo rotulo="Sala" chave="producao.util.sala" largura="180px">
            <select style={campo} value={sala} onChange={(e) => setSala(e.target.value)}>
              <option value="">Escolha</option>
              {painel.salas.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
            </select>
          </Campo>
        )}
      </div>
      {aloc === 'passos' && (
        <fieldset style={{ border: `1px solid ${LINHA}`, borderRadius: 8, padding: 10, margin: '12px 0 0' }}>
          <legend style={{ ...rotulo, marginBottom: 0 }}>Passos<Aj k="producao.util.passos" /></legend>
          {painel.passos.length === 0 && <span style={{ fontSize: FS.sm, color: SUAVE }}>Nenhum passo montado. Monte os produtos em Montar produto.</span>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, maxHeight: 260, overflowY: 'auto' }}>
            {painel.passos.map((p) => {
              const marcado = passos.includes(p.id)
              return (
                <label key={p.id} data-ajuda="producao.util.passos" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: FS.sm, padding: '6px 8px', border: `1px solid ${marcado ? DEST : LINHA}`, borderRadius: 8, background: marcado ? DEST_BG : SUP, cursor: 'pointer' }}>
                  <input type="checkbox" checked={marcado} onChange={() => setPassos(marcado ? passos.filter((x) => x !== p.id) : [...passos, p.id])} />
                  {p.nome}<span style={{ color: SUAVE, fontSize: FS.xs }}>{p.origem_codigo}{p.produto ? ` · ${p.produto}` : ' · comum'}</span>
                </label>
              )
            })}
          </div>
        </fieldset>
      )}
      <Rodape ocupado={ocupado} pode={pode} onFechar={onFechar} onSalvar={async () => {
        const ok = await rodar('fn_prod_util_consumidor_salvar', { p_dados: {
          id: k?.id ?? null, recurso_id: recurso.id, nome, medidor_id: por === 'medidor' ? medidor : null, pct_fixo: por === 'pct' ? lerValor(pct) : null,
          alocacao: aloc, setor_id: aloc === 'sala' ? sala : null, passos: aloc === 'passos' ? passos : [] } },
          'Consumidor salvo. Toque em Recalcular para ver o efeito no mês.', 'Não foi possível salvar o consumidor.')
        if (ok) onFechar()
      }} />
    </div>
  )
}
