'use client'

// Produção · MONTAR O PRODUTO (épico do CEO 07/12, P1). O usuário só vê PRODUTO e PASSOS: escolhe o produto, liga as
// origens (com o rendimento % do histórico, editável) e monta a lista de passos (arrastável). Raia, etapas, postos e a
// estrutura são criados por trás pelas RPCs fn_prod_montar_* (SECURITY DEFINER, guarda de planta). Resultado imediato:
// R$/kg estimado de mão de obra por origem (fn__prod_custo_produto), com o passo mais caro e as pendências.
// Custeio por absorção, fatia 1 (CEO 10/12): cada passo mostra R$/peça e R$/kg da mão de obra e o custo do POSTO (manutenção,
// depreciação e outros indiretos ÷ horas normais × tempo do passo) — fn_prod_montar_custo_posto / _salvar. Utilidades vêm da
// tela Utilidades (medição), por isso não são lançadas aqui. Critério: CPC 16 (R1), a confirmar com o contador.
// Tela cheia (PaginaPremium), só tokens --ps-*, sem emoji, "?" em todo campo, filtro, indicador e ação (RD-95).
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Copy, GripVertical, LayoutTemplate, Pencil, Plus, Search, Trash2, Wrench, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import {
  type Passo, type Origem, type Montagem, type CustoOrigem, type Sugestao, type ModeloPassos, type PassoCusto, type CustoPosto, type PostoPasso,
  fmtTempo, segParaMmss, mmssParaSeg, brl, num, porKg, PENDENCIA_TEXTO,
} from '@/lib/producao/montar'

const ROTA = '/dashboard/produtividade/montar'
const TXT = 'var(--ps-texto)', SUAVE = 'var(--ps-texto-suave)', LINHA = 'var(--ps-borda)', SUP = 'var(--ps-superficie)'
const DEST = 'var(--ps-destaque)', VERM = 'var(--ps-vermelho)'
const DEST_BG = 'color-mix(in srgb, var(--ps-destaque) 10%, var(--ps-superficie))'
const VERM_BG = 'color-mix(in srgb, var(--ps-vermelho) 10%, var(--ps-superficie))'
const VERDE = 'color-mix(in srgb, var(--ps-verde) 60%, var(--ps-estrutura))'
const VERDE_BG = 'color-mix(in srgb, var(--ps-verde) 12%, var(--ps-superficie))'
const ZEBRA = 'color-mix(in srgb, var(--ps-estrutura) 4%, var(--ps-superficie))'
const FS = { xs: 'var(--ps-fs-xs, 12px)', sm: 'var(--ps-fs-sm, 14px)', base: 'var(--ps-fs-base, 15px)', lg: 'var(--ps-fs-lg, 20px)', xl: 'var(--ps-fs-xl, 28px)' }

const cartao: CSSProperties = { background: SUP, border: `1px solid ${LINHA}`, borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-4, 16px)' }
const campo: CSSProperties = { height: 'var(--ps-campo-altura, 40px)', padding: '0 10px', fontSize: FS.sm, border: `1px solid ${LINHA}`, borderRadius: 'var(--ps-raio-campo, 8px)', background: SUP, color: TXT, width: '100%' }
const btn = (primario = false, on = true): CSSProperties => ({
  height: 'var(--ps-campo-altura, 40px)', padding: '0 14px', fontSize: FS.sm, fontWeight: 600, borderRadius: 'var(--ps-raio-botao, 8px)',
  border: primario ? 'none' : `1px solid ${LINHA}`, background: primario ? (on ? DEST : LINHA) : SUP, color: primario ? 'var(--ps-sobre-destaque, #FFFFFF)' : TXT,
  cursor: on ? 'pointer' : 'not-allowed', display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap',
})
const icone: CSSProperties = { ...btn(false), width: 'var(--ps-campo-altura, 40px)', padding: 0, justifyContent: 'center' }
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
type FormPosto = { passo: Passo; manutencao: string; depreciacao: string; outros: string; horas: string }
// "1.250,50" → 1250.5; "176,5" → 176.5; "176.5" → 176.5; vazio ou inválido → null
const numOuNulo = (t: string): number | null => {
  const x = t.trim()
  if (!x) return null
  const v = Number(x.includes(',') ? x.replace(/\./g, '').replace(',', '.') : x)
  return Number.isFinite(v) ? v : null
}
const txtNum = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','))
type Busca = { cadastro: { id: string; codigo: string; nome: string; papel: string; montado: boolean; origens: number }[]; producao: { codigo: string; descricao: string; registros: number }[] }
type FormPasso = { id?: string; nome: string; comum: boolean; cargo_id: string; pessoas: string; modo: 'pecas_em_tempo' | 'seg_por_peca'; pecas: string; mmss: string; seg: string; passagem: boolean; recurso: string }
const FORM_VAZIO: FormPasso = { nome: '', comum: false, cargo_id: '', pessoas: '1', modo: 'seg_por_peca', pecas: '15', mmss: '', seg: '', passagem: false, recurso: '' }

export function MontarProdutoView() {
  const { selInfo, sel } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && sel ? sel : null
  const [plants, setPlants] = useState<Plant[]>([])
  const [plantId, setPlantId] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const [termo, setTermo] = useState('')
  const [busca, setBusca] = useState<Busca | null>(null)
  const [produtoId, setProdutoId] = useState<string | null>(null)
  const [dados, setDados] = useState<Montagem | null>(null)
  const [sugestoes, setSugestoes] = useState<Sugestao[]>([])
  const [modelos, setModelos] = useState<ModeloPassos[]>([])
  const [origemSel, setOrigemSel] = useState<string | null>(null)
  const [form, setForm] = useState<FormPasso | null>(null)
  const [modeloSel, setModeloSel] = useState('')
  const [copiarDe, setCopiarDe] = useState('')
  const [outraOrigem, setOutraOrigem] = useState('')
  const [buscaOrigem, setBuscaOrigem] = useState<Busca | null>(null)
  // RD-98: excluir pede confirmação antes de gravar (nunca apaga direto). Incluir/editar já confirmam pelo "Salvar passo".
  const [confirmar, setConfirmar] = useState<{ titulo: string; descricao: string; rotulo: string; exec: () => Promise<void> } | null>(null)
  const [posto, setPosto] = useState<CustoPosto | null>(null)
  const [formPosto, setFormPosto] = useState<FormPosto | null>(null)

  // plantas da empresa (tabela pequena, uma linha por planta)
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

  useEffect(() => {
    void supabase.rpc('fn_prod_montar_modelos').then(({ data }) => setModelos((data as ModeloPassos[] | null) ?? []))
  }, [])

  // busca do produto (cadastro + sistema de produção), com espera curta
  const tBusca = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (!empresa || !plantId) return
    if (tBusca.current) clearTimeout(tBusca.current)
    tBusca.current = setTimeout(async () => {
      const { data, error } = await supabase.rpc('fn_prod_montar_buscar', { p_company_id: empresa, p_plant_id: plantId, p_termo: termo || null })
      if (error) { setErro(erroAmigavel(error, 'Não foi possível buscar o produto.')); return }
      setBusca(data as Busca)
    }, 250)
    return () => { if (tBusca.current) clearTimeout(tBusca.current) }
  }, [termo, empresa, plantId])

  // busca de outra origem (qualquer produto do cadastro)
  const tOrigem = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- limpa a busca de origem quando o termo fica curto
    if (!empresa || !plantId || outraOrigem.trim().length < 2) { setBuscaOrigem(null); return }
    if (tOrigem.current) clearTimeout(tOrigem.current)
    tOrigem.current = setTimeout(async () => {
      const { data } = await supabase.rpc('fn_prod_montar_buscar', { p_company_id: empresa, p_plant_id: plantId, p_termo: outraOrigem.trim() })
      setBuscaOrigem((data as Busca | null) ?? null)
    }, 250)
    return () => { if (tOrigem.current) clearTimeout(tOrigem.current) }
  }, [outraOrigem, empresa, plantId])

  const carregar = useCallback(async () => {
    if (!empresa || !plantId || !produtoId) { setDados(null); return }
    const [{ data, error }, sug, cp] = await Promise.all([
      supabase.rpc('fn_prod_montar_obter', { p_company_id: empresa, p_plant_id: plantId, p_produto_id: produtoId }),
      supabase.rpc('fn_prod_montar_origens_sugerir', { p_company_id: empresa, p_plant_id: plantId, p_produto_id: produtoId }),
      supabase.rpc('fn_prod_montar_custo_posto', { p_company_id: empresa, p_plant_id: plantId, p_produto_id: produtoId, p_competencia: null }),
    ])
    // custo do posto é complementar: se falhar, a tela segue com a mão de obra e mostra "—" nas colunas do posto
    const cpd = cp.data as CustoPosto | null
    setPosto(!cp.error && cpd?.ok ? cpd : null)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar o produto.')); return }
    const d = data as Montagem
    if (d && d.ok === false) { setErro(d.erro ?? 'Não foi possível carregar o produto.'); return }
    setDados(d)
    setSugestoes(((sug.data as { origens?: Sugestao[] } | null)?.origens ?? []).filter((s) => !s.ja_ligada))
    setOrigemSel((cur) => (cur && d.origens.some((o) => o.origem_produto_id === cur) ? cur : d.origens[0]?.origem_produto_id ?? null))
  }, [empresa, plantId, produtoId])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  async function rodar(fn: string, args: Record<string, unknown>, ok: string, generica: string) {
    setOcupado(true); setErro(null)
    const { data, error } = await supabase.rpc(fn, args)
    setOcupado(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || (r && r.ok === false)) { setErro(error ? erroAmigavel(error, generica) : (r?.erro ?? generica)); return false }
    setAviso(ok); await carregar(); return true
  }

  async function importar(codigo: string, descricao: string) {
    if (!empresa || !plantId) return
    const { data, error } = await supabase.rpc('fn_prod_montar_importar', { p_company_id: empresa, p_plant_id: plantId, p_codigo: codigo, p_descricao: descricao, p_papel: 'acabado' })
    const r = data as { ok?: boolean; id?: string; erro?: string } | null
    if (error || !r?.ok || !r.id) { setErro(erroAmigavel(error, r?.erro ?? 'Não foi possível trazer o produto.')); return }
    setAviso(`Produto ${codigo} trazido para o cadastro.`); setProdutoId(r.id); setTermo('')
  }

  const origem: Origem | null = useMemo(() => dados?.origens.find((o) => o.origem_produto_id === origemSel) ?? null, [dados, origemSel])
  const custo: CustoOrigem | null = useMemo(() => dados?.custo.origens.find((o) => o.origem_produto_id === origemSel) ?? null, [dados, origemSel])
  const custoDoPasso = useMemo(() => {
    const m = new Map<string, PassoCusto>()
    for (const p of custo?.passos ?? []) m.set(p.id, p)
    return m
  }, [custo])
  const postoDoPasso = useMemo(() => {
    const m = new Map<string, PostoPasso>()
    for (const p of posto?.passos ?? []) if (p.comum || !m.has(p.passo_id)) m.set(p.passo_id, p)
    return m
  }, [posto])
  const postoOrigem = useMemo(() => posto?.origens.find((o) => o.origem_produto_id === origemSel) ?? null, [posto, origemSel])
  const maisCaro = useMemo(() => {
    let top: PassoCusto | null = null
    for (const p of custo?.passos ?? []) if ((p.custo_peca ?? 0) > (top?.custo_peca ?? 0)) top = p
    return top
  }, [custo])

  async function ligarOrigem(origemId: string, pct: number | null, fonte: string) {
    if (!empresa || !plantId || !produtoId) return
    const ok = await rodar('fn_prod_montar_origem_salvar', { p_company_id: empresa, p_plant_id: plantId, p_produto_id: produtoId, p_origem_produto_id: origemId,
      p_rendimento_pct: pct, p_setor_id: null, p_fonte: fonte, p_divisao: null, p_kg_peca_origem: null }, 'Origem ligada ao produto.', 'Não foi possível ligar a origem.')
    if (ok) { setOrigemSel(origemId); setOutraOrigem('') }
  }
  async function ajustarOrigem(o: Origem, mud: { pct?: number | null; setor?: string | null; divisao?: string; kg?: number | null }) {
    if (!empresa || !plantId || !produtoId) return
    await rodar('fn_prod_montar_origem_salvar', { p_company_id: empresa, p_plant_id: plantId, p_produto_id: produtoId, p_origem_produto_id: o.origem_produto_id,
      p_rendimento_pct: mud.pct === undefined ? o.rendimento_pct : mud.pct, p_setor_id: mud.setor ?? null, p_fonte: 'manual',
      p_divisao: mud.divisao ?? null, p_kg_peca_origem: mud.kg === undefined ? null : (mud.kg ?? 0) }, 'Origem atualizada.', 'Não foi possível salvar a origem.')
  }
  async function removerOrigem(o: Origem) {
    if (!empresa || !plantId || !produtoId) return
    await rodar('fn_prod_montar_origem_remover', { p_company_id: empresa, p_plant_id: plantId, p_produto_id: produtoId, p_origem_produto_id: o.origem_produto_id },
      `Origem ${o.codigo} tirada deste produto. Os passos comuns continuam na origem.`, 'Não foi possível tirar a origem.')
  }

  function abrirNovo(comum: boolean) {
    setForm({ ...FORM_VAZIO, comum, cargo_id: dados?.cargos[0]?.id ?? '' })
  }
  function abrirEdicao(p: Passo) {
    setForm({
      id: p.id, nome: p.nome, comum: p.comum, cargo_id: p.cargo_id ?? '', pessoas: String(p.pessoas ?? 1), modo: p.modo_tempo,
      pecas: String(p.qtd_pecas ?? 1), mmss: p.tempo_seg != null && p.modo_tempo === 'pecas_em_tempo' ? segParaMmss(p.tempo_seg) : '',
      seg: p.tempo_seg != null && p.modo_tempo === 'seg_por_peca' ? String(p.tempo_seg) : '', passagem: p.passagem, recurso: p.recurso ?? '',
    })
  }
  async function salvarPasso() {
    if (!empresa || !plantId || !produtoId || !origem || !form) return
    let tempo: number | null = null, qtd = 1
    if (form.modo === 'pecas_em_tempo') {
      if (form.mmss.trim()) {
        tempo = mmssParaSeg(form.mmss)
        if (tempo == null) { setErro('Tempo inválido: use minutos:segundos, por exemplo 4:35.'); return }
        qtd = Number(form.pecas.replace(',', '.'))
        if (!(qtd > 0)) { setErro('Informe quantas peças foram feitas nesse tempo.'); return }
      }
    } else if (form.seg.trim()) {
      tempo = Number(form.seg.replace(',', '.'))
      if (!(tempo > 0)) { setErro('O tempo por peça precisa ser maior que zero (ou deixe em branco: "a medir").'); return }
    }
    const pessoas = form.passagem ? 0 : Number(form.pessoas.replace(',', '.'))
    const ok = await rodar('fn_prod_montar_passo_salvar', { p_company_id: empresa, p_plant_id: plantId, p_dados: {
      id: form.id ?? null, origem_produto_id: origem.origem_produto_id, produto_id: form.comum ? null : produtoId, nome: form.nome,
      cargo_id: form.passagem ? null : (form.cargo_id || null), pessoas: Number.isFinite(pessoas) ? pessoas : 1, tempo_seg: tempo, qtd_pecas: qtd,
      modo_tempo: form.modo, passagem: form.passagem, recurso: form.recurso || null,
    } }, form.id ? 'Passo atualizado.' : 'Passo incluído.', 'Não foi possível salvar o passo.')
    if (ok) setForm(null)
  }
  async function excluirPasso(p: Passo) {
    if (!empresa || !plantId) return
    await rodar('fn_prod_montar_passo_excluir', { p_company_id: empresa, p_plant_id: plantId, p_id: p.id }, `Passo "${p.nome}" removido.`, 'Não foi possível remover o passo.')
  }
  async function reordenar(lista: Passo[], de: number, para: number) {
    if (!empresa || !plantId || de === para || para < 0 || para >= lista.length) return
    const nova = [...lista]
    const [x] = nova.splice(de, 1)
    nova.splice(para, 0, x)
    // mostra na hora, grava em seguida
    setDados((d) => d && ({ ...d, origens: d.origens.map((o) => o.origem_produto_id !== origemSel ? o
      : (x.comum ? { ...o, comuns: nova.map((p, i) => ({ ...p, ordem: i + 1 })) } : { ...o, proprios: nova.map((p, i) => ({ ...p, ordem: i + 1 })) })) }))
    await rodar('fn_prod_montar_passos_ordenar', { p_company_id: empresa, p_plant_id: plantId, p_ids: nova.map((p) => p.id) }, 'Ordem dos passos salva.', 'Não foi possível salvar a ordem.')
  }
  async function aplicarModelo() {
    if (!empresa || !plantId || !produtoId || !origem || !modeloSel) return
    const ok = await rodar('fn_prod_montar_modelo_aplicar', { p_company_id: empresa, p_plant_id: plantId, p_produto_id: produtoId, p_origem_produto_id: origem.origem_produto_id,
      p_modelo: modeloSel, p_cargo_id: dados?.cargos[0]?.id ?? null }, 'Modelo aplicado: revise o cargo e os tempos de cada passo.', 'Não foi possível aplicar o modelo.')
    if (ok) setModeloSel('')
  }
  async function copiar() {
    if (!empresa || !plantId || !produtoId || !copiarDe) return
    const ok = await rodar('fn_prod_montar_copiar', { p_company_id: empresa, p_plant_id: plantId, p_de_produto_id: copiarDe, p_para_produto_id: produtoId },
      'Passos copiados. Ajuste o que for diferente neste produto.', 'Não foi possível copiar os passos.')
    if (ok) setCopiarDe('')
  }
  function abrirPosto(p: Passo) {
    const c = postoDoPasso.get(p.id)
    setFormPosto({ passo: p, manutencao: txtNum(c?.manutencao_mes), depreciacao: txtNum(c?.depreciacao_mes), outros: txtNum(c?.outros_mes), horas: txtNum(c?.horas_mes) })
  }
  async function salvarPosto() {
    if (!empresa || !plantId || !formPosto) return
    const m = numOuNulo(formPosto.manutencao), d = numOuNulo(formPosto.depreciacao), o = numOuNulo(formPosto.outros), h = numOuNulo(formPosto.horas)
    const campos: [string, string, number | null][] = [['manutenção', formPosto.manutencao, m], ['depreciação', formPosto.depreciacao, d], ['outros custos', formPosto.outros, o], ['horas normais', formPosto.horas, h]]
    const ruim = campos.find(([, txt, v]) => txt.trim() !== '' && v == null)
    if (ruim) { setErro(`O valor de ${ruim[0]} não é um número. Use só algarismos e vírgula, por exemplo 600 ou 450,50.`); return }
    const ok = await rodar('fn_prod_montar_custo_posto_salvar', { p_company_id: empresa, p_plant_id: plantId, p_passo_id: formPosto.passo.id,
      p_manutencao_mes: m, p_depreciacao_mes: d, p_outros_mes: o, p_horas_mes: h },
      `Custos do posto de "${formPosto.passo.nome}" salvos a partir do 1º dia deste mês.`, 'Não foi possível salvar os custos do posto.')
    if (ok) setFormPosto(null)
  }
  async function salvarCustoHora(cargoId: string, valor: string) {
    if (!empresa || !plantId) return
    const v = Number(valor.replace(',', '.'))
    await rodar('fn_prod_cargo_custo_hora_salvar', { p_company_id: empresa, p_plant_id: plantId, p_cargo_id: cargoId, p_valor: Number.isFinite(v) ? v : null },
      'Custo/hora do cargo salvo (estimado até a folha do mês existir).', 'Não foi possível salvar o custo/hora.')
  }

  if (!empresa) {
    return <PaginaPremium titulo="Montar produto" ajudaChave="producao.montar.tela"><p style={{ color: SUAVE, fontSize: FS.sm }}>Escolha uma empresa no seletor para montar os produtos.</p></PaginaPremium>
  }

  const cargosUsados = (dados?.cargos ?? []).filter((c) => (custo?.passos ?? []).some((p) => p.cargo_id === c.id && !p.passagem))

  return (
    <PaginaPremium titulo="Montar produto" subtitulo="Produto, origens e passos. Raia, postos e estrutura o sistema monta por trás." ajudaChave="producao.montar.tela">
      {plants.length > 1 && (
        <div style={{ maxWidth: 320, marginBottom: 'var(--ps-space-4, 16px)' }}>
          <Campo rotulo="Planta" chave="producao.montar.planta">
            <select style={campo} value={plantId ?? ''} onChange={(e) => { setPlantId(e.target.value); setProdutoId(null); setDados(null) }} data-testid="montar-planta">
              {plants.map((p) => <option key={p.id} value={p.id}>{p.nome_planta}</option>)}
            </select>
          </Campo>
        </div>
      )}
      {erro && <div role="alert" style={{ background: VERM_BG, color: VERM, padding: '10px 12px', borderRadius: 8, fontSize: FS.sm, marginBottom: 12 }} data-testid="montar-erro">{erro}</div>}
      {aviso && !erro && <div style={{ background: VERDE_BG, color: VERDE, padding: '10px 12px', borderRadius: 8, fontSize: FS.sm, marginBottom: 12 }} data-testid="montar-aviso">{aviso}</div>}

      {/* 1 · PRODUTO */}
      <section style={{ ...cartao, marginBottom: 'var(--ps-space-4, 16px)' }} data-testid="montar-produto">
        <h2 style={{ fontSize: FS.base, fontWeight: 700, margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: 6 }}>1 · Produto<Aj k="producao.montar.produto" /></h2>
        {!dados && (
          <>
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
              <Campo rotulo="Buscar no cadastro e no sistema de produção" chave="producao.montar.busca">
                <div style={{ position: 'relative' }}>
                  <Search size={15} style={{ position: 'absolute', left: 10, top: 12, color: SUAVE }} />
                  <input style={{ ...campo, paddingLeft: 32 }} value={termo} onChange={(e) => setTermo(e.target.value)} placeholder="Código ou nome (ex.: 47 ou coxão mole)" data-testid="montar-busca" />
                </div>
              </Campo>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 8, marginTop: 12 }} data-testid="montar-resultados">
              {(busca?.cadastro ?? []).map((p) => (
                <button key={p.id} type="button" style={{ ...btn(false), height: 'auto', padding: '10px 12px', justifyContent: 'flex-start', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}
                  onClick={() => { setProdutoId(p.id); setTermo(''); setAviso(null) }} data-testid={`montar-produto-${p.codigo}`}>
                  <span><b style={{ color: DEST, marginRight: 6 }}>{p.codigo}</b>{p.nome}</span>
                  <span style={{ fontSize: FS.xs, color: SUAVE, fontWeight: 400 }}>{p.montado ? 'Já montado' : 'Sem passos'} · {p.origens} origem(ns)</span>
                </button>
              ))}
              {(busca?.producao ?? []).map((p) => (
                <div key={p.codigo} style={{ border: `1px dashed ${LINHA}`, borderRadius: 8, padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: FS.sm }}><b style={{ marginRight: 6 }}>{p.codigo}</b>{p.descricao}<br /><span style={{ fontSize: FS.xs, color: SUAVE }}>Só no sistema de produção</span></span>
                  <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                    <button type="button" style={btn(true)} onClick={() => void importar(p.codigo, p.descricao)} data-testid={`montar-importar-${p.codigo}`}>Trazer</button>
                    <Aj k="producao.montar.importar" />
                  </span>
                </div>
              ))}
              {busca && busca.cadastro.length === 0 && busca.producao.length === 0 && (
                <p style={{ color: SUAVE, fontSize: FS.sm }}>{termo ? 'Nenhum produto encontrado. Tente o código do sistema de produção.' : 'Digite o código ou o nome do produto final. Os já montados aparecem aqui.'}</p>
              )}
            </div>
          </>
        )}
        {dados && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16, justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: FS.lg, fontWeight: 700 }}><span style={{ color: DEST, marginRight: 8 }}>{dados.produto.codigo}</span>{dados.produto.nome}</div>
              <div style={{ fontSize: FS.sm, color: SUAVE, marginTop: 2, display: 'flex', alignItems: 'center', gap: 4 }}>
                {dados.kg_peca != null ? `${num(dados.kg_peca, 2)} kg por peça` : 'Sem kg por peça'}
                {' · '}{dados.kg_peca_fonte === 'producao' ? 'média do sistema de produção (120 dias)' : dados.kg_peca_fonte === 'cadastro' ? 'peso do cadastro' : 'informe o peso no cadastro'}
                <Aj k="producao.montar.kg_peca" />
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              {dados.outros_montados.length > 0 && (
                <>
                  <Campo rotulo="Copiar de outro produto" chave="producao.montar.copiar" largura="240px">
                    <select style={campo} value={copiarDe} onChange={(e) => setCopiarDe(e.target.value)} data-testid="montar-copiar-de">
                      <option value="">Escolha o produto</option>
                      {dados.outros_montados.map((o) => <option key={o.id} value={o.id}>{o.codigo} · {o.nome}</option>)}
                    </select>
                  </Campo>
                  <button type="button" style={{ ...btn(false, !!copiarDe), alignSelf: 'flex-end' }} disabled={!copiarDe || ocupado} onClick={() => void copiar()} data-testid="montar-copiar"><Copy size={15} />Copiar</button>
                </>
              )}
              <button type="button" style={{ ...btn(false), alignSelf: 'flex-end' }} onClick={() => { setProdutoId(null); setDados(null); setForm(null); setAviso(null) }} data-testid="montar-trocar"><X size={15} />Trocar produto</button>
            </div>
          </div>
        )}
      </section>

      {dados && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(280px, 360px)', gap: 'var(--ps-space-4, 16px)', alignItems: 'start' }} className="ps-montar-grade">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)', minWidth: 0 }}>
            {/* 2 · ORIGENS */}
            <section style={cartao} data-testid="montar-origens">
              <h2 style={{ fontSize: FS.base, fontWeight: 700, margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: 6 }}>2 · Origens<Aj k="producao.montar.origens" /></h2>
              {dados.origens.length === 0 && <p style={{ fontSize: FS.sm, color: SUAVE, margin: '0 0 8px' }}>De onde este produto sai? Ligue ao menos uma origem (ex.: bola sem alcatra).</p>}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {dados.origens.map((o) => (
                  <div key={o.origem_produto_id} style={{ border: `1px solid ${o.origem_produto_id === origemSel ? DEST : LINHA}`, borderRadius: 10, padding: 10, background: o.origem_produto_id === origemSel ? DEST_BG : SUP }}
                    data-testid={`montar-origem-${o.codigo}`}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
                      <button type="button" style={{ ...btn(false), border: 'none', background: 'transparent', padding: 0, flex: '1 1 200px', justifyContent: 'flex-start' }} onClick={() => setOrigemSel(o.origem_produto_id)}>
                        <span style={{ fontWeight: 700, color: DEST }}>{o.codigo}</span> {o.nome}
                        <span style={{ fontSize: FS.xs, color: SUAVE, fontWeight: 400 }}>· {o.comuns.length} comuns · {o.proprios.length} próprios</span>
                      </button>
                      <Campo rotulo="Rendimento %" chave="producao.montar.rendimento" largura="120px">
                        <input style={campo} inputMode="decimal" defaultValue={o.rendimento_pct ?? ''} key={`r${o.estrutura_id}${o.rendimento_pct}`}
                          onBlur={(e) => { const v = e.target.value.trim() ? Number(e.target.value.replace(',', '.')) : null; if (v !== o.rendimento_pct) void ajustarOrigem(o, { pct: v }) }}
                          data-testid={`montar-rend-${o.codigo}`} />
                      </Campo>
                      <Campo rotulo="Sala" chave="producao.montar.sala" largura="160px">
                        {/* Opção neutra: sem ela, quando a origem não tem sala (setor_id null) o value='' não casa
                            com nenhuma option e o navegador exibe a 1ª sala como se estivesse escolhida, mas o estado
                            fica vazio — escolher essa 1ª sala não dispara onChange e a troca "não salva sozinha"
                            (P0 Frioeste 10/12, item C). Com a opção neutra toda escolha de sala salva. */}
                        <select style={campo} value={o.setor_id ?? ''} onChange={(e) => void ajustarOrigem(o, { setor: e.target.value || null })}>
                          <option value="">Sem sala</option>
                          {dados.setores.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
                        </select>
                      </Campo>
                      <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                        <button type="button" style={icone} title="Tirar esta origem do produto" aria-label="Tirar esta origem do produto" onClick={() => setConfirmar({ titulo: `Tirar a origem ${o.codigo} deste produto?`, descricao: 'A origem sai deste produto; os passos comuns continuam na origem. Esta ação não pode ser desfeita.', rotulo: 'Tirar origem', exec: () => removerOrigem(o) })} data-testid={`montar-origem-remover-${o.codigo}`}><Trash2 size={15} /></button>
                        <Aj k="producao.montar.origem_remover" />
                      </span>
                    </div>
                    {o.cortes.length > 1 && (
                      <p style={{ fontSize: FS.xs, color: SUAVE, margin: '6px 0 0' }}>
                        Cortes desta origem: {o.cortes.map((c) => `${c.codigo} ${c.nome}${c.rendimento_pct != null ? ` (${num(c.rendimento_pct, 1)}%)` : ''}`).join(' · ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
              {sugestoes.length > 0 && (
                <div style={{ marginTop: 12 }} data-testid="montar-sugestoes">
                  <div style={rotulo}>Sugeridas pelo histórico de produção<Aj k="producao.montar.sugestoes" /></div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {sugestoes.map((s) => (
                      <button key={s.origem_produto_id} type="button" style={btn(false)} disabled={ocupado} onClick={() => void ligarOrigem(s.origem_produto_id, s.rendimento_pct, s.rendimento_pct != null ? 'historico_kg_peca' : 'manual')}
                        data-testid={`montar-sugestao-${s.codigo}`}>
                        <Plus size={14} /><b>{s.codigo}</b> {s.nome}{s.rendimento_pct != null ? ` · ${num(s.rendimento_pct, 1)}%` : ''}{s.dias_juntos > 0 ? ` · ${s.dias_juntos} dias` : ''}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div style={{ marginTop: 12, maxWidth: 420 }}>
                <Campo rotulo="Ligar outra origem" chave="producao.montar.outra_origem">
                  <input style={campo} value={outraOrigem} onChange={(e) => setOutraOrigem(e.target.value)} placeholder="Código ou nome da origem" data-testid="montar-outra-origem" />
                </Campo>
                {(buscaOrigem?.cadastro ?? []).filter((p) => p.id !== produtoId && !dados.origens.some((o) => o.origem_produto_id === p.id)).slice(0, 6).map((p) => (
                  <button key={p.id} type="button" style={{ ...btn(false), marginTop: 6, marginRight: 6 }} onClick={() => void ligarOrigem(p.id, null, 'manual')}><Plus size={14} />{p.codigo} {p.nome}</button>
                ))}
              </div>
            </section>

            {/* 3 · PASSOS */}
            {origem && (
              <section style={cartao} data-testid="montar-passos">
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-end', gap: 10, marginBottom: 10 }}>
                  <h2 style={{ fontSize: FS.base, fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                    3 · Passos da origem <span style={{ color: DEST }}>{origem.codigo}</span><Aj k="producao.montar.passos" />
                  </h2>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                    <Campo rotulo="Usar modelo" chave="producao.montar.modelo" largura="210px">
                      <select style={campo} value={modeloSel} onChange={(e) => setModeloSel(e.target.value)} data-testid="montar-modelo">
                        <option value="">Escolha o modelo</option>
                        {modelos.map((m) => <option key={m.modelo} value={m.modelo}>{m.nome}</option>)}
                      </select>
                    </Campo>
                    <button type="button" style={btn(false, !!modeloSel)} disabled={!modeloSel || ocupado} onClick={() => void aplicarModelo()} data-testid="montar-modelo-aplicar"><LayoutTemplate size={15} />Aplicar</button>
                  </div>
                </div>
                {modeloSel && <p style={{ fontSize: FS.xs, color: SUAVE, margin: '0 0 10px' }}>{modelos.find((m) => m.modelo === modeloSel)?.descricao} Só entram os grupos que ainda estão vazios (comuns e/ou próprios).</p>}

                <ListaPassos titulo="Comuns à origem" sub="Cadastrados uma vez e reaproveitados por todos os cortes desta origem." chave="producao.montar.comum"
                  passos={origem.comuns} custo={custoDoPasso} posto={postoDoPasso} kgPeca={dados.kg_peca} onPosto={abrirPosto} cargos={dados.cargos} maisCaroId={maisCaro?.id ?? null}
                  onEditar={abrirEdicao} onExcluir={(p) => setConfirmar({ titulo: `Excluir o passo "${p.nome}"?`, descricao: 'O passo sai desta origem; os tempos medidos ligados a ele deixam de contar. Esta ação não pode ser desfeita.', rotulo: 'Excluir passo', exec: () => excluirPasso(p) })} onMover={(de, para) => void reordenar(origem.comuns, de, para)}
                  onNovo={() => abrirNovo(true)} testid="montar-comuns" />
                <div style={{ height: 14 }} />
                <ListaPassos titulo={`Próprios de ${dados.produto.nome}`} sub="Só deste produto, nesta origem." chave="producao.montar.proprio"
                  passos={origem.proprios} custo={custoDoPasso} posto={postoDoPasso} kgPeca={dados.kg_peca} onPosto={abrirPosto} cargos={dados.cargos} maisCaroId={maisCaro?.id ?? null}
                  onEditar={abrirEdicao} onExcluir={(p) => setConfirmar({ titulo: `Excluir o passo "${p.nome}"?`, descricao: 'O passo sai desta origem; os tempos medidos ligados a ele deixam de contar. Esta ação não pode ser desfeita.', rotulo: 'Excluir passo', exec: () => excluirPasso(p) })} onMover={(de, para) => void reordenar(origem.proprios, de, para)}
                  onNovo={() => abrirNovo(false)} testid="montar-proprios" />

                {form && (
                  <div style={{ marginTop: 14, border: `1px solid ${DEST}`, borderRadius: 10, padding: 12, background: DEST_BG }} data-testid="montar-form">
                    <div style={{ fontWeight: 700, fontSize: FS.sm, marginBottom: 8 }}>{form.id ? 'Editar passo' : 'Novo passo'}</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                      <Campo rotulo="Nome do passo" chave="producao.montar.passo_nome">
                        <input style={campo} value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Ex.: Refile" data-testid="montar-form-nome" />
                      </Campo>
                      <Campo rotulo="Comum à origem" chave="producao.montar.comum" largura="150px">
                        <select style={campo} value={form.comum ? 'sim' : 'nao'} disabled={!!form.id} onChange={(e) => setForm({ ...form, comum: e.target.value === 'sim' })} data-testid="montar-form-comum">
                          <option value="nao">Não (só deste produto)</option>
                          <option value="sim">Sim (todos os cortes)</option>
                        </select>
                      </Campo>
                      <Campo rotulo="Tempo de passagem" chave="producao.montar.passagem" largura="170px">
                        <select style={campo} value={form.passagem ? 'sim' : 'nao'} onChange={(e) => setForm({ ...form, passagem: e.target.value === 'sim', pessoas: e.target.value === 'sim' ? '0' : (form.pessoas === '0' ? '1' : form.pessoas) })} data-testid="montar-form-passagem">
                          <option value="nao">Não (tem gente)</option>
                          <option value="sim">Sim (esteira, túnel)</option>
                        </select>
                      </Campo>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
                      <Campo rotulo="Cargo" chave="producao.montar.cargo">
                        <select style={campo} value={form.cargo_id} disabled={form.passagem} onChange={(e) => setForm({ ...form, cargo_id: e.target.value })} data-testid="montar-form-cargo">
                          <option value="">Sem cargo</option>
                          {dados.cargos.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                        </select>
                      </Campo>
                      <Campo rotulo="Pessoas" chave="producao.montar.pessoas" largura="100px">
                        <input style={campo} inputMode="decimal" value={form.pessoas} disabled={form.passagem} onChange={(e) => setForm({ ...form, pessoas: e.target.value })} data-testid="montar-form-pessoas" />
                      </Campo>
                      <Campo rotulo="Como informar o tempo" chave="producao.montar.modo_tempo" largura="200px">
                        <select style={campo} value={form.modo} onChange={(e) => setForm({ ...form, modo: e.target.value as FormPasso['modo'] })} data-testid="montar-form-modo">
                          <option value="seg_por_peca">Segundos por peça</option>
                          <option value="pecas_em_tempo">N peças em mm:ss</option>
                        </select>
                      </Campo>
                      {form.modo === 'seg_por_peca' ? (
                        <Campo rotulo="Segundos por peça" chave="producao.montar.seg_peca" largura="150px">
                          <input style={campo} inputMode="decimal" value={form.seg} onChange={(e) => setForm({ ...form, seg: e.target.value })} placeholder="em branco = a medir" data-testid="montar-form-seg" />
                        </Campo>
                      ) : (
                        <>
                          <Campo rotulo="Peças" chave="producao.montar.pecas" largura="90px">
                            <input style={campo} inputMode="decimal" value={form.pecas} onChange={(e) => setForm({ ...form, pecas: e.target.value })} data-testid="montar-form-pecas" />
                          </Campo>
                          <Campo rotulo="Em (mm:ss)" chave="producao.montar.mmss" largura="110px">
                            <input style={campo} value={form.mmss} onChange={(e) => setForm({ ...form, mmss: e.target.value })} placeholder="4:35" data-testid="montar-form-mmss" />
                          </Campo>
                        </>
                      )}
                      <Campo rotulo="Recurso (opcional)" chave="producao.montar.recurso">
                        <input style={campo} value={form.recurso} onChange={(e) => setForm({ ...form, recurso: e.target.value })} placeholder="Ex.: Seladora, Câmara 2" data-testid="montar-form-recurso" />
                      </Campo>
                    </div>
                    <div style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center' }}>
                      <button type="button" style={btn(true, !!form.nome.trim() && !ocupado)} disabled={!form.nome.trim() || ocupado} onClick={() => void salvarPasso()} data-testid="montar-form-salvar">Salvar passo</button>
                      <Aj k="producao.montar.salvar_passo" />
                      <button type="button" style={btn(false)} onClick={() => setForm(null)}>Cancelar</button>
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>

          {/* RESULTADO */}
          <aside style={{ ...cartao, position: 'sticky', top: 16 }} data-testid="montar-resultado">
            <h2 style={{ fontSize: FS.base, fontWeight: 700, margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: 6 }}>Resultado<Aj k="producao.montar.resultado" /></h2>
            {dados.custo.origens.length === 0 && <p style={{ fontSize: FS.sm, color: SUAVE }}>Ligue uma origem e inclua os passos para ver o R$/kg.</p>}
            {dados.custo.origens.map((c) => (
              <button key={c.origem_produto_id} type="button" onClick={() => setOrigemSel(c.origem_produto_id)}
                style={{ display: 'block', width: '100%', textAlign: 'left', border: `1px solid ${c.origem_produto_id === origemSel ? DEST : LINHA}`, borderRadius: 10, padding: 10, marginBottom: 8, background: SUP, cursor: 'pointer', color: TXT }}
                data-testid={`montar-rskg-${c.codigo}`}>
                <div style={{ fontSize: FS.xs, color: SUAVE }}>Origem {c.codigo} · {c.nome}</div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                  <span style={{ fontSize: FS.xl, fontWeight: 700 }} data-testid={`montar-rskg-valor-${c.codigo}`}>{c.mo_rs_kg != null ? brl(c.mo_rs_kg, 4) : '—'}</span>
                  <span style={{ fontSize: FS.sm, color: SUAVE }}>/kg de mão de obra</span>
                </div>
                <div style={{ fontSize: FS.xs, color: SUAVE }}>{c.custo_mo_peca != null ? `${brl(c.custo_mo_peca, 4)} por peça` : 'Por peça: falta dado'}</div>
              </button>
            ))}
            {custo && (
              <div style={{ borderTop: `1px solid ${LINHA}`, paddingTop: 10, marginTop: 6 }}>
                <Linha r="Passos próprios" v={brl(custo.custo_proprio_peca, 4)} k="producao.montar.r_proprio" sufixo="por peça" testid="montar-r-proprio" />
                <Linha r="Parte dos comuns" v={custo.custo_comum_peca != null ? brl(custo.custo_comum_peca, 4) : '—'} k="producao.montar.r_comum" sufixo={custo.divisao === 'peso' ? 'pelo peso' : 'por peças'} testid="montar-r-comum" />
                {(custo.custo_comum_nao_alocado_peca ?? 0) > 0 && (
                  <div data-testid={`montar-r-nao-alocado-${custo.codigo}`} style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '2px 0 6px' }}>
                    <span style={{ flex: 1, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, fontSize: FS.xs, color: SUAVE }}>
                      Comuns ainda não distribuídos<Aj k="producao.montar.r_nao_alocado" />
                      <span>· só {num(custo.soma_rendimento_pct, 1)}% dos cortes cadastrados · não entra no custo deste corte</span>
                    </span>
                    <span style={{ fontSize: FS.sm, fontWeight: 700, color: SUAVE, minWidth: 110, textAlign: 'right' }}>{brl(custo.custo_comum_nao_alocado_peca, 4)}/peça</span>
                  </div>
                )}
                {postoOrigem && (
                  <div style={{ borderTop: `1px dashed ${LINHA}`, borderBottom: `1px dashed ${LINHA}`, padding: '8px 0', margin: '4px 0 8px' }} data-testid="montar-r-absorcao">
                    <Linha r="Custos do posto" v={postoOrigem.rs_kg != null ? `${brl(postoOrigem.rs_kg, 4)}/kg` : '—'} k="producao.montar.r_posto"
                      sufixo={`${brl(postoOrigem.custo_peca, 4)} por peça${postoOrigem.passos_sem_custo > 0 ? ` · ${postoOrigem.passos_sem_custo} passo(s) sem custo do posto` : ''}`} testid="montar-r-posto" />
                    <Linha r="Custo de transformação" v={postoOrigem.conversao_rs_kg != null ? `${brl(postoOrigem.conversao_rs_kg, 4)}/kg` : '—'} k="producao.montar.r_conversao"
                      sufixo={postoOrigem.conversao_peca != null ? `${brl(postoOrigem.conversao_peca, 4)} por peça · mão de obra + posto` : 'Falta dado da mão de obra'} testid="montar-r-conversao" />
                  </div>
                )}
                <Linha r="Kg de saída da origem" v={custo.kg_saida_origem != null ? `${num(custo.kg_saida_origem, 1)} kg` : '—'} k="producao.montar.r_kg_saida"
                  sufixo={custo.kg_peca_origem != null ? `${num(custo.kg_peca_origem, 1)} kg × ${num(custo.soma_rendimento_pct, 1)}%` : ''} />
                <Campo rotulo="Dividir os comuns" chave="producao.montar.divisao">
                  <select style={campo} value={custo.divisao} onChange={() => { if (origem) void ajustarOrigem(origem, { divisao: custo.divisao === 'peso' ? 'pecas' : 'peso' }) }} data-testid="montar-divisao">
                    <option value="peso">Pelo peso de cada corte</option>
                    <option value="pecas">Por peças (partes iguais)</option>
                  </select>
                </Campo>
                {maisCaro && (maisCaro.custo_peca ?? 0) > 0 && (
                  <div style={{ marginTop: 10, background: DEST_BG, borderRadius: 8, padding: 8, fontSize: FS.sm }} data-testid="montar-mais-caro">
                    <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.xs, color: SUAVE }}>Passo mais caro<Aj k="producao.montar.mais_caro" /></span>
                    <b>{maisCaro.nome}</b> · {brl(maisCaro.custo_peca, 4)} por peça
                  </div>
                )}
                {custo.pendencias.length > 0 && (
                  <div style={{ marginTop: 10 }} data-testid="montar-pendencias">
                    <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.xs, color: SUAVE }}>O que falta<Aj k="producao.montar.pendencias" /></span>
                    <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: FS.sm }}>
                      {custo.pendencias.map((p) => <li key={p}>{PENDENCIA_TEXTO[p] ?? p}</li>)}
                    </ul>
                  </div>
                )}
                {cargosUsados.length > 0 && (
                  <div style={{ marginTop: 12 }} data-testid="montar-custo-hora">
                    <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.xs, color: SUAVE }}>Custo/hora dos cargos<Aj k="producao.montar.custo_hora" /></span>
                    {cargosUsados.map((c) => (
                      <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: FS.sm }}>
                        <span style={{ flex: 1, minWidth: 0 }}>{c.nome}<br /><span style={{ fontSize: FS.xs, color: SUAVE }}>{c.custo_hora.fonte === 'folha' ? 'da folha do mês' : c.custo_hora.fonte === 'ficha_rh' ? 'da ficha do RH' : c.custo_hora.fonte === 'manual' ? 'estimado (informado)' : 'sem custo/hora'}</span></span>
                        <Campo rotulo="R$/h" chave="producao.montar.custo_hora_valor" largura="110px">
                          <input style={campo} inputMode="decimal" defaultValue={c.custo_hora.valor ?? ''} key={`${c.id}${c.custo_hora.valor}`} disabled={c.custo_hora.fonte === 'folha'}
                            onBlur={(e) => { if (e.target.value.trim() !== String(c.custo_hora.valor ?? '')) void salvarCustoHora(c.id, e.target.value) }} data-testid={`montar-custo-hora-${c.nome}`} />
                        </Campo>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </aside>
        </div>
      )}
      {formPosto && (
        <FormCustoPosto f={formPosto} ocupado={ocupado} atual={postoDoPasso.get(formPosto.passo.id) ?? null}
          onMudar={(m) => setFormPosto((x) => x && ({ ...x, ...m }))} onSalvar={() => void salvarPosto()} onFechar={() => setFormPosto(null)} />
      )}
      {confirmar && (
        <ConfirmarExclusao titulo={confirmar.titulo} descricao={confirmar.descricao} rotulo={confirmar.rotulo} ocupado={ocupado}
          onConfirmar={async () => { await confirmar.exec(); setConfirmar(null) }} onFechar={() => setConfirmar(null)} />
      )}
      <style>{`@media (max-width: 900px) { .ps-montar-grade { grid-template-columns: minmax(0, 1fr) !important; } }`}</style>
    </PaginaPremium>
  )
}

// RD-98 · modal de confirmação de exclusão (nunca window.confirm; só tokens --ps-*, ícone lucide, sem emoji nem hex — RD-106).
function ConfirmarExclusao({ titulo, descricao, rotulo, ocupado, onConfirmar, onFechar }: {
  titulo: string; descricao: string; rotulo: string; ocupado: boolean; onConfirmar: () => void; onFechar: () => void
}) {
  return (
    <div onClick={onFechar} role="dialog" aria-modal="true" aria-label={titulo} data-testid="montar-excluir-modal"
      style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-estrutura) 55%, transparent)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
      <div onClick={(e) => e.stopPropagation()}
        style={{ background: SUP, border: `1px solid ${LINHA}`, borderRadius: 'var(--ps-raio-cartao, 12px)', width: '100%', maxWidth: 420, padding: 18, color: TXT }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <span style={{ display: 'inline-flex', width: 34, height: 34, borderRadius: 999, background: VERM_BG, color: VERM, alignItems: 'center', justifyContent: 'center', flex: '0 0 auto' }}><Trash2 size={17} /></span>
          <h2 style={{ fontSize: FS.base, fontWeight: 700, margin: 0 }}>{titulo}</h2>
        </div>
        <p style={{ fontSize: FS.sm, color: SUAVE, lineHeight: 1.5, margin: '0 0 14px' }}>{descricao}</p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" style={btn(false)} disabled={ocupado} onClick={onFechar} data-testid="montar-excluir-voltar">Voltar</button>
          <button type="button" style={{ ...btn(true), background: VERM }} disabled={ocupado} onClick={onConfirmar} data-testid="montar-excluir-confirmar">{ocupado ? 'Excluindo…' : rotulo}</button>
        </div>
      </div>
    </div>
  )
}

// Custos do posto de UM passo (manutenção, depreciação, outros indiretos e horas normais do mês) — custeio por absorção, fatia 1.
function FormCustoPosto({ f, atual, ocupado, onMudar, onSalvar, onFechar }: {
  f: FormPosto; atual: PostoPasso | null; ocupado: boolean; onMudar: (m: Partial<FormPosto>) => void; onSalvar: () => void; onFechar: () => void
}) {
  const v = (t: string) => numOuNulo(t) ?? 0
  const total = v(f.manutencao) + v(f.depreciacao) + v(f.outros)
  const horas = numOuNulo(f.horas)
  const taxa = horas && horas > 0 ? total / horas : null
  return (
    <div onClick={onFechar} role="dialog" aria-modal="true" aria-label="Custos do posto" data-testid="montar-posto-modal"
      style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-estrutura) 55%, transparent)', zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
      <div onClick={(e) => e.stopPropagation()}
        style={{ background: SUP, border: `1px solid ${LINHA}`, borderRadius: 'var(--ps-raio-cartao, 12px)', width: '100%', maxWidth: 480, padding: 18, color: TXT, maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
          <span style={{ display: 'inline-flex', width: 34, height: 34, borderRadius: 999, background: DEST_BG, color: DEST, alignItems: 'center', justifyContent: 'center', flex: '0 0 auto' }}><Wrench size={17} /></span>
          <h2 style={{ fontSize: FS.base, fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>Custos do posto · {f.passo.nome}<Aj k="producao.montar.posto_custos" /></h2>
        </div>
        <p style={{ fontSize: FS.sm, color: SUAVE, lineHeight: 1.5, margin: '0 0 12px' }}>
          Valores do mês. O custo por hora do posto é o total dividido pelas horas normais e entra no passo pelo tempo de cada peça.
          Energia, água e frio entram pela tela Utilidades.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          <Campo rotulo="Manutenção do mês (R$)" chave="producao.montar.posto_manutencao" largura="calc(50% - 5px)">
            <input style={campo} inputMode="decimal" value={f.manutencao} onChange={(e) => onMudar({ manutencao: e.target.value })} placeholder="0,00" data-testid="montar-posto-manutencao" />
          </Campo>
          <Campo rotulo="Depreciação do mês (R$)" chave="producao.montar.posto_depreciacao" largura="calc(50% - 5px)">
            <input style={campo} inputMode="decimal" value={f.depreciacao} onChange={(e) => onMudar({ depreciacao: e.target.value })} placeholder="0,00" data-testid="montar-posto-depreciacao" />
          </Campo>
          <Campo rotulo="Outros indiretos do mês (R$)" chave="producao.montar.posto_outros" largura="calc(50% - 5px)">
            <input style={campo} inputMode="decimal" value={f.outros} onChange={(e) => onMudar({ outros: e.target.value })} placeholder="0,00" data-testid="montar-posto-outros" />
          </Campo>
          <Campo rotulo="Horas normais no mês" chave="producao.montar.posto_horas" largura="calc(50% - 5px)">
            <input style={campo} inputMode="decimal" value={f.horas} onChange={(e) => onMudar({ horas: e.target.value })} placeholder="ex.: 176" data-testid="montar-posto-horas" />
          </Campo>
        </div>
        <div style={{ marginTop: 12, background: ZEBRA, borderRadius: 8, padding: 10, fontSize: FS.sm }} data-testid="montar-posto-previa">
          Total do mês <b>{brl(total, 2)}</b> · {taxa != null ? <>posto a <b>{brl(taxa, 2)}/h</b></> : 'informe as horas normais para ver o custo por hora'}
          {atual?.vigencia_inicio ? <span style={{ display: 'block', fontSize: FS.xs, color: SUAVE, marginTop: 4 }}>Valor atual vale desde {atual.vigencia_inicio.split('-').reverse().join('/')}.</span> : null}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginTop: 14 }}>
          <button type="button" style={btn(false)} disabled={ocupado} onClick={onFechar} data-testid="montar-posto-voltar">Voltar</button>
          <button type="button" style={btn(true, !ocupado)} disabled={ocupado} onClick={onSalvar} data-testid="montar-posto-salvar">{ocupado ? 'Salvando…' : 'Salvar'}</button>
          <Aj k="producao.montar.posto_salvar" />
        </div>
      </div>
    </div>
  )
}

function Linha({ r, v, k, sufixo, testid }: { r: string; v: string; k: string; sufixo?: string; testid?: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, fontSize: FS.sm, marginBottom: 6 }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: SUAVE }}>{r}<Aj k={k} /></span>
      <span style={{ textAlign: 'right' }}><b data-testid={testid}>{v}</b>{sufixo ? <span style={{ display: 'block', fontSize: FS.xs, color: SUAVE }}>{sufixo}</span> : null}</span>
    </div>
  )
}

function ListaPassos({ titulo, sub, chave, passos, custo, posto, kgPeca, onPosto, cargos, maisCaroId, onEditar, onExcluir, onMover, onNovo, testid }: {
  titulo: string; sub: string; chave: string; passos: Passo[]; custo: Map<string, PassoCusto>; posto: Map<string, PostoPasso>; kgPeca: number | null
  onPosto: (p: Passo) => void; cargos: Montagem['cargos']; maisCaroId: string | null
  onEditar: (p: Passo) => void; onExcluir: (p: Passo) => void; onMover: (de: number, para: number) => void; onNovo: () => void; testid: string
}) {
  const arrastando = useRef<number | null>(null)
  const [sobre, setSobre] = useState<number | null>(null)
  return (
    <div data-testid={testid}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: FS.sm, display: 'flex', alignItems: 'center', gap: 4 }}>{titulo}<Aj k={chave} /></div>
          <div style={{ fontSize: FS.xs, color: SUAVE }}>{sub}</div>
        </div>
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button type="button" style={btn(false)} onClick={onNovo} data-testid={`${testid}-novo`}><Plus size={15} />Passo</button>
          <Aj k="producao.montar.novo_passo" />
        </span>
      </div>
      {passos.length === 0 && <p style={{ fontSize: FS.sm, color: SUAVE, margin: '4px 0' }}>Nenhum passo ainda. Inclua o primeiro ou aplique um modelo.</p>}
      <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', minWidth: 760, borderCollapse: 'collapse', fontSize: FS.sm }}>
        <thead>
          <tr style={{ color: SUAVE, fontSize: FS.xs, textAlign: 'left' }}>
            <th style={{ width: 28 }} />
            <th style={{ padding: '4px 6px' }}>Passo<Aj k="producao.montar.passo_nome" /></th>
            <th style={{ padding: '4px 6px' }}>Cargo<Aj k="producao.montar.cargo" /></th>
            <th style={{ padding: '4px 6px', textAlign: 'right' }}>Pessoas<Aj k="producao.montar.pessoas" /></th>
            <th style={{ padding: '4px 6px' }}>Tempo<Aj k="producao.montar.tempo" /></th>
            <th style={{ padding: '4px 6px', textAlign: 'right' }}>Mão de obra R$/peça<Aj k="producao.montar.custo_passo" /></th>
            <th style={{ padding: '4px 6px', textAlign: 'right' }}>Mão de obra R$/kg<Aj k="producao.montar.mo_rs_kg" /></th>
            <th style={{ padding: '4px 6px', textAlign: 'right' }}>Posto R$/kg<Aj k="producao.montar.posto_rs_kg" /></th>
            <th style={{ width: 186 }} />
          </tr>
        </thead>
        <tbody>
          {passos.map((p, i) => {
            const c = custo.get(p.id)
            const caro = p.id === maisCaroId
            const ps = posto.get(p.id)
            return (
              <tr key={p.id} draggable
                onDragStart={() => { arrastando.current = i }} onDragOver={(e) => { e.preventDefault(); setSobre(i) }} onDragLeave={() => setSobre(null)}
                onDrop={() => { const de = arrastando.current; arrastando.current = null; setSobre(null); if (de != null) onMover(de, i) }}
                style={{ borderTop: `1px solid ${LINHA}`, background: sobre === i ? DEST_BG : caro ? 'color-mix(in srgb, var(--ps-destaque) 6%, var(--ps-superficie))' : i % 2 ? ZEBRA : SUP }}
                data-testid={`${testid}-passo-${i + 1}`}>
                <td style={{ padding: '6px 2px', color: SUAVE, cursor: 'grab' }} title="Arraste para mudar a ordem"><GripVertical size={16} /></td>
                <td style={{ padding: '6px' }}>
                  <b>{p.nome}</b>
                  {p.recurso ? <span style={{ display: 'block', fontSize: FS.xs, color: SUAVE }}>{p.recurso}</span> : null}
                  {caro ? <span style={{ display: 'block', fontSize: FS.xs, color: DEST, fontWeight: 700 }}>Mais caro</span> : null}
                </td>
                <td style={{ padding: '6px' }}>{p.passagem ? <span style={{ color: SUAVE }}>Passagem</span> : (cargos.find((x) => x.id === p.cargo_id)?.nome ?? <span style={{ color: VERM }}>Sem cargo</span>)}</td>
                <td style={{ padding: '6px', textAlign: 'right' }}>{num(p.pessoas, 1)}</td>
                <td style={{ padding: '6px' }}>{p.a_medir ? <span style={{ color: VERM, fontWeight: 600 }}>A medir</span> : fmtTempo(p)}</td>
                <td style={{ padding: '6px', textAlign: 'right' }}>{c?.custo_peca != null ? brl(c.custo_peca, 4) : '—'}</td>
                <td style={{ padding: '6px', textAlign: 'right' }} data-testid={`${testid}-mo-kg-${i + 1}`}>{c?.custo_peca != null && porKg(c.custo_peca, kgPeca) != null ? brl(porKg(c.custo_peca, kgPeca), 4) : '—'}</td>
                <td style={{ padding: '6px', textAlign: 'right' }} data-testid={`${testid}-posto-kg-${i + 1}`}>
                  {!ps ? '—' : ps.situacao === 'sem_custo' ? <span style={{ color: SUAVE }}>informar</span>
                    : ps.situacao === 'sem_horas' ? <span style={{ color: VERM }}>sem horas</span>
                    : ps.rs_kg != null ? <span title={`${brl(ps.custo_peca, 4)} por peça · posto a ${brl(ps.taxa_h, 2)}/h`}>{brl(ps.rs_kg, 4)}</span> : '—'}
                </td>
                <td style={{ padding: '6px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <button type="button" style={{ ...icone, width: 32, height: 32 }} aria-label="Subir" disabled={i === 0} onClick={() => onMover(i, i - 1)}><ArrowUp size={14} /></button>{' '}
                  <button type="button" style={{ ...icone, width: 32, height: 32 }} aria-label="Descer" disabled={i === passos.length - 1} onClick={() => onMover(i, i + 1)}><ArrowDown size={14} /></button>{' '}
                  <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                    <button type="button" style={{ ...icone, width: 32, height: 32 }} aria-label="Custos do posto" title="Custos do posto (manutenção, depreciação, outros)" onClick={() => onPosto(p)} data-testid={`${testid}-posto-${i + 1}`}><Wrench size={14} /></button>
                    <Aj k="producao.montar.posto_custos" />
                  </span>{' '}
                  <button type="button" style={{ ...icone, width: 32, height: 32 }} aria-label="Editar passo" onClick={() => onEditar(p)} data-testid={`${testid}-editar-${i + 1}`}><Pencil size={14} /></button>{' '}
                  <button type="button" style={{ ...icone, width: 32, height: 32, color: VERM }} aria-label="Remover passo" onClick={() => onExcluir(p)} data-testid={`${testid}-excluir-${i + 1}`}><Trash2 size={14} /></button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      </div>
    </div>
  )
}

export default MontarProdutoView
