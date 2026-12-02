'use client'

// Produtividade Industrial · Produtos por planta (vertical indústria). Cada linha é um produto do fluxo (código, nome,
// papel, linha, conservação, peso). Edição no lugar; "Colar lista" carrega vários de uma vez (prévia antes de gravar).
// A árvore de desmontagem abre por produto (só leitura — a edição da árvore é na tela de fluxo). CRIOU/ALTEROU/EXCLUIU,
// nunca INSERT/UPDATE/DELETE. Sem semáforo aqui — semáforo é só para desempenho.

import { useCallback, useEffect, useMemo, useState, Suspense } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { CelulaEditavel } from '@/components/produtividade/CelulaEditavel'
import { ClipboardList, PlugZap } from 'lucide-react'
import { parseNumBR } from '@/lib/num'
import Modal from '@/components/ui/Modal'

const ROTA = '/dashboard/produtividade/produtos'
const Aj = ({ k }: { k: string }) => <AjudaCampo chave={k} rota={ROTA} />

// RD-106: sem cor/hex cravado — tudo sai dos tokens do design system (--ps-*, publicados pelo ThemeApplier).
// As superfícies claras (tints) vêm por color-mix sobre a cor do semáforo/destaque — sem hex solto.
const C = {
  esp: 'var(--ps-estrutura)', espM: 'var(--ps-texto-suave)', espL: 'color-mix(in srgb, var(--ps-texto-suave) 65%, var(--ps-superficie))', bg: 'var(--ps-fundo)', white: 'var(--ps-superficie)',
  cream: 'color-mix(in srgb, var(--ps-estrutura) 6%, var(--ps-superficie))', border: 'var(--ps-borda)', gold: 'var(--ps-destaque)', goldD: 'color-mix(in srgb, var(--ps-destaque) 80%, var(--ps-estrutura))', goldBg: 'color-mix(in srgb, var(--ps-destaque) 10%, var(--ps-superficie))',
  green: 'color-mix(in srgb, var(--ps-verde) 55%, var(--ps-estrutura))', greenBg: 'color-mix(in srgb, var(--ps-verde) 14%, var(--ps-superficie))', amber: 'var(--ps-amarelo)', amberBg: 'color-mix(in srgb, var(--ps-amarelo) 20%, var(--ps-superficie))', red: 'var(--ps-vermelho)', redBg: 'color-mix(in srgb, var(--ps-vermelho) 12%, var(--ps-superficie))', blue: 'var(--ps-destaque)',
}
const inp: React.CSSProperties = { padding: '7px 9px', fontSize: 'var(--ps-fs-sm)', border: `1px solid ${C.border}`, borderRadius: 7, background: C.white, color: C.esp, outline: 'none', minWidth: 0, width: '100%' }
const btn = (on = true): React.CSSProperties => ({ padding: '8px 14px', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, borderRadius: 8, border: 'none', cursor: on ? 'pointer' : 'not-allowed', background: on ? C.gold : C.espL, color: C.white })

type Plant = { id: string; nome_planta: string }
type Produto = {
  id: string; codigo: string; nome: string; papel: string | null; linha: string | null;
  secao_origem: string | null; peso_aprox_kg: number | null; conservacao: string | null; ativo: boolean
}

// Papéis = domínio canônico do banco (prod_produto_papel_check = {origem,intermediario,acabado,subproduto};
// ~9 mil produtos reais já usam). NÃO adicionar valores fora deste conjunto sem antes alterar o CHECK da tabela.
const PAPEIS: { value: string; label: string }[] = [
  { value: 'origem', label: 'Origem (entrada do processo — ex.: boi em pé)' },
  { value: 'intermediario', label: 'Intermediário (entra na desossa — ex.: carcaça, quarto, bola)' },
  { value: 'acabado', label: 'Produto final (corte pronto — ex.: coxão mole)' },
  { value: 'subproduto', label: 'Subproduto (ex.: sebo, ossos, aparas)' },
]
const PAPEIS_VALIDOS = new Set(PAPEIS.map((p) => p.value))
// Papel da linha colada (3ª coluna) fora do domínio → erro claro por linha, antes de enviar (não repete o
// problema do import em massa). Linha vazia/cabeçalho e papel em branco (opcional) não acusam.
function papeisInvalidosColados(texto: string): { linha: number; papel: string }[] {
  const out: { linha: number; papel: string }[] = []
  texto.split(/\r?\n/).forEach((ln, i) => {
    const t = ln.trim()
    if (!t) return
    const cols = t.split(';').map((c) => c.trim())
    if (i === 0 && (cols[0] ?? '').toLowerCase() === 'codigo') return // cabeçalho
    const papel = (cols[2] ?? '').toLowerCase()
    if (papel && !PAPEIS_VALIDOS.has(papel)) out.push({ linha: i + 1, papel: cols[2] })
  })
  return out
}
const LINHAS: { value: string; label: string }[] = [
  { value: 'padrao', label: 'Padrão' },
  { value: 'precoce', label: 'Precoce' },
]
const CONSERVACOES: { value: string; label: string }[] = [
  { value: 'RESFRIADO', label: 'Resfriado' },
  { value: 'CONGELADO', label: 'Congelado' },
]
const rotuloDe = (opts: { value: string; label: string }[], v: string | null): string => (v ? (opts.find((o) => o.value === v)?.label ?? v) : '—')
const erroSalvar = (code: string): string => {
  switch (code) {
    case 'codigo_invalido': return 'O código é obrigatório — informe um código para o produto.'
    case 'nome_invalido': return 'O nome é obrigatório — informe o nome do produto.'
    case 'codigo_ja_existe': return 'Já existe um produto com esse código nesta planta — escolha outro código.'
    case 'produto_nao_encontrado': return 'Produto não encontrado — recarregue a lista e tente de novo.'
    default: return 'Não consegui salvar. Tente de novo.'
  }
}

export default function ProdutosPage() {
  return <Suspense fallback={<div style={{ padding: 40, color: C.espM, background: C.bg, minHeight: '100vh' }}>Carregando…</div>}><Inner /></Suspense>
}

function Aviso({ texto }: { texto: string }) {
  return (
    <div style={{ background: C.bg, minHeight: '100vh', padding: '22px 16px 60px', maxWidth: 1120, margin: '0 auto', color: C.esp }}>
      <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 1, color: C.gold, fontWeight: 700 }}>Indústria · Produtividade</div>
      <h1 style={{ fontSize: 'var(--ps-fs-xl)', fontWeight: 700, margin: '2px 0 10px' }}>Produtos</h1>
      <div style={{ background: C.white, border: `1px dashed ${C.border}`, borderRadius: 12, padding: '26px 16px', textAlign: 'center', color: C.espM, fontSize: 'var(--ps-fs-sm)' }}>{texto}</div>
    </div>
  )
}

function Inner() {
  const { selInfo, sel } = useCompanyIds()
  const companyId = selInfo.tipo === 'empresa' && sel ? sel : null
  const [plants, setPlants] = useState<Plant[]>([])
  const [plantId, setPlantId] = useState<string | null>(null)
  const [produtos, setProdutos] = useState<Produto[]>([])
  const [carregando, setCarregando] = useState(false)
  const [busca, setBusca] = useState('')
  const [filtroPapel, setFiltroPapel] = useState('')
  const [novoAberto, setNovoAberto] = useState(false)
  const [colarAberto, setColarAberto] = useState(false)
  const [importarAberto, setImportarAberto] = useState(false)
  const [expandido, setExpandido] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  // Arquivar produto pelo Modal do kit — nunca window.confirm (RD-106).
  const [arquivarAlvo, setArquivarAlvo] = useState<Produto | null>(null)
  const [arquivando, setArquivando] = useState(false)

  const flash = useCallback((m: string) => { setMsg(m); setErro(null); window.setTimeout(() => setMsg(null), 3500) }, [])
  const flashErr = useCallback((m: string) => { setErro(m); try { window.scrollTo({ top: 0, behavior: 'smooth' }) } catch { /* */ } window.setTimeout(() => setErro(null), 6000) }, [])

  // plantas da empresa
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!companyId) { setPlants([]); setPlantId(null); return }
    void (async () => {
      const { data } = await supabase.from('industrial_plants').select('id, nome_planta').eq('company_id', companyId).eq('is_active', true).order('nome_planta')
      const ps = (data as Plant[]) ?? []
      setPlants(ps); setPlantId((prev) => prev && ps.some((p) => p.id === prev) ? prev : (ps[0]?.id ?? null))
    })()
  }, [companyId])

  const carregar = useCallback(async () => {
    if (!companyId || !plantId) { setProdutos([]); return }
    setCarregando(true)
    const { data, error } = await supabase.from('prod_produto')
      .select('id,codigo,nome,papel,linha,secao_origem,peso_aprox_kg,conservacao,ativo')
      .eq('company_id', companyId).eq('plant_id', plantId).eq('ativo', true).order('codigo')
    setCarregando(false)
    if (error) { flashErr(erroAmigavel(error, 'Não foi possível carregar os produtos. Tente de novo.')); return }
    setProdutos((data as Produto[]) ?? [])
  }, [companyId, plantId, flashErr])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return produtos.filter((p) => {
      if (filtroPapel && p.papel !== filtroPapel) return false
      if (!q) return true
      return p.codigo.toLowerCase().includes(q) || p.nome.toLowerCase().includes(q)
    })
  }, [produtos, busca, filtroPapel])

  async function salvarCampo(prod: Produto, patch: Partial<Produto>, rotulo: string): Promise<string | null> {
    if (!companyId || !plantId) return 'Selecione uma empresa e planta antes.'
    const merge = { ...prod, ...patch }
    const { data, error } = await supabase.rpc('fn_prod_produto_f1_salvar', {
      p_company_id: companyId, p_plant_id: plantId, p_id: prod.id,
      p_codigo: merge.codigo, p_nome: merge.nome, p_papel: merge.papel, p_linha: merge.linha,
      p_secao_origem: merge.secao_origem, p_peso_aprox_kg: merge.peso_aprox_kg, p_conservacao: merge.conservacao,
    })
    if (error) return erroSalvar(error.message)
    const r = data as { ok?: boolean } | null
    if (!r?.ok) return 'Não consegui salvar agora. Tente de novo.'
    flash(`ALTEROU ${rotulo}.`); await carregar(); return null
  }

  function arquivar(prod: Produto) { setArquivarAlvo(prod) }
  async function confirmarArquivar() {
    if (!companyId || !arquivarAlvo) return
    const prod = arquivarAlvo
    setArquivando(true)
    const { error } = await supabase.rpc('fn_prod_produto_arquivar', { p_company_id: companyId, p_id: prod.id, p_ativo: false })
    setArquivando(false)
    if (error) { flashErr(erroAmigavel(error, 'Não foi possível arquivar o produto. Tente de novo.')); return }
    setArquivarAlvo(null)
    flash(`EXCLUIU ${prod.codigo} da lista (arquivado).`); await carregar()
  }

  if (!companyId) return <Aviso texto="Selecione uma empresa específica no topo — o cadastro é por planta." />
  if (plants.length === 0) return <Aviso texto="Esta empresa não tem planta industrial cadastrada." />

  const papelFiltroOpts = [{ value: '', label: 'Todos os papéis' }, ...PAPEIS]

  return (
    <div style={{ background: C.bg, minHeight: '100vh', padding: '22px 16px 60px', maxWidth: 1120, margin: '0 auto', color: C.esp }}>
      <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 1, color: C.gold, fontWeight: 700 }}>Indústria · Produtividade</div>
      <div style={{ display: 'flex', gap: 14, fontSize: 'var(--ps-fs-sm)', margin: '6px 0' }}>
        <Link href="/dashboard/produtividade" style={{ color: C.espM }}>Cadastro</Link>
        <b style={{ borderBottom: `2px solid ${C.gold}` }}>Produtos</b>
      </div>
      <h1 style={{ fontSize: 'var(--ps-fs-xl)', fontWeight: 700, margin: '2px 0 0' }}>Produtos da planta</h1>
      <p style={{ color: C.espM, fontSize: 'var(--ps-fs-sm)', margin: '6px 0 12px' }}>Cada linha é um produto do fluxo. Clique para editar no lugar. Use “Colar lista” para carregar vários códigos de uma vez.</p>

      {msg && <div style={{ background: C.greenBg, color: C.green, padding: '9px 13px', borderRadius: 8, fontSize: 'var(--ps-fs-sm)', marginBottom: 12 }}>{msg}</div>}
      {erro && <div style={{ background: C.redBg, color: C.red, padding: '9px 13px', borderRadius: 8, fontSize: 'var(--ps-fs-sm)', marginBottom: 12 }}>{erro}</div>}

      {/* Seletores + ações */}
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', margin: '14px 0 10px' }}>
        {plants.length > 1 && (
          <label data-ajuda="prod.produto.planta" style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, display: 'inline-flex', alignItems: 'center' }}>Planta<Aj k="prod.produto.planta" />&nbsp;
            <select data-testid="produtos-planta" value={plantId ?? ''} onChange={(e) => setPlantId(e.target.value)} style={{ ...inp, width: 'auto' }}>
              {plants.map((p) => <option key={p.id} value={p.id}>{p.nome_planta}</option>)}
            </select>
          </label>
        )}
        <label data-ajuda="prod.produto.busca" style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, display: 'inline-flex', alignItems: 'center' }}>
          Buscar<Aj k="prod.produto.busca" />&nbsp;
          <input data-testid="produtos-busca" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="código ou nome" style={{ ...inp, width: 200 }} />
        </label>
        <label data-ajuda="prod.produto.filtro_papel" style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, display: 'inline-flex', alignItems: 'center' }}>
          Papel<Aj k="prod.produto.filtro_papel" />&nbsp;
          <select data-testid="produtos-filtro-papel" value={filtroPapel} onChange={(e) => setFiltroPapel(e.target.value)} style={{ ...inp, width: 'auto' }}>
            {papelFiltroOpts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
          <button data-testid="produtos-novo" onClick={() => setNovoAberto(true)} style={{ ...btn(true), padding: '7px 12px', fontSize: 'var(--ps-fs-xs)' }}>+ Novo produto</button>
          <Aj k="prod.produto.novo" />
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
          <button data-testid="produtos-colar" onClick={() => setColarAberto(true)} style={{ ...btn(true), background: 'transparent', color: C.esp, border: `1px solid ${C.border}`, padding: '7px 12px', fontSize: 'var(--ps-fs-xs)', display: 'inline-flex', alignItems: 'center', gap: 5 }}><ClipboardList size={14} strokeWidth={1.5} />Colar lista</button>
          <Aj k="prod.produto.colar_lista" />
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
          <button data-testid="produtos-importar-vinculado" onClick={() => setImportarAberto(true)} style={{ ...btn(true), background: 'transparent', color: C.esp, border: `1px solid ${C.border}`, padding: '7px 12px', fontSize: 'var(--ps-fs-xs)', display: 'inline-flex', alignItems: 'center', gap: 5 }}><PlugZap size={14} strokeWidth={1.5} />Importar do sistema vinculado</button>
          <Aj k="prod.produto.importar_vinculado" />
        </span>
      </div>

      {carregando && produtos.length === 0 ? (
        <div style={{ fontSize: 'var(--ps-fs-sm)', color: C.espM, padding: 20 }}>Carregando os produtos…</div>
      ) : produtos.length === 0 ? (
        <div style={{ background: C.white, border: `1px dashed ${C.border}`, borderRadius: 12, padding: '28px 16px', textAlign: 'center', color: C.espM }}>
          Nenhum produto ainda — use <b>“Colar lista”</b> para carregar os códigos, ou <b>“Novo produto”</b>.
          <div style={{ marginTop: 8, fontSize: 'var(--ps-fs-xs)' }}>Próximo passo: cole a planilha de produtos (código;nome;papel;linha;seção;peso;conservação) e confira a prévia antes de gravar.</div>
        </div>
      ) : (
        <div style={{ overflowX: 'auto', background: C.white, border: `1px solid ${C.border}`, borderRadius: 12 }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 820, fontSize: 'var(--ps-fs-sm)' }}>
            <thead>
              <tr style={{ background: C.cream, color: C.espM, textAlign: 'left' }}>
                <Th>Código<Aj k="prod.produto.codigo" /></Th>
                <Th>Nome<Aj k="prod.produto.nome" /></Th>
                <Th>Papel<Aj k="prod.produto.papel" /></Th>
                <Th>Linha<Aj k="prod.produto.linha" /></Th>
                <Th>Conservação<Aj k="prod.produto.conservacao" /></Th>
                <Th>Peso aprox.<Aj k="prod.produto.peso_aprox" /></Th>
                <Th>Ações</Th>
              </tr>
            </thead>
            <tbody>
              {filtrados.length === 0 ? (
                <tr><td colSpan={7} style={{ padding: 18, color: C.espM, textAlign: 'center' }}>Nenhum produto corresponde à busca/filtro.</td></tr>
              ) : filtrados.map((p) => (
                <LinhaProduto key={p.id} p={p} expandido={expandido === p.id}
                  onExpandir={() => setExpandido((v) => v === p.id ? null : p.id)}
                  onSalvar={salvarCampo} onArquivar={() => void arquivar(p)}
                  companyId={companyId} plantId={plantId!} flashErr={flashErr} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {novoAberto && plantId && (
        <NovoProdutoModal companyId={companyId} plantId={plantId}
          onClose={() => setNovoAberto(false)}
          onSalvo={(cod) => { setNovoAberto(false); flash(`CRIOU o produto ${cod}.`); void carregar() }} />
      )}
      {colarAberto && plantId && (
        <ColarListaModal companyId={companyId} plantId={plantId}
          onClose={() => setColarAberto(false)}
          onGravou={(n, verbo) => { setColarAberto(false); flash(`${n} produto(s) ${verbo}.`); void carregar() }} />
      )}
      {importarAberto && plantId && (
        <ImportarVinculadoModal companyId={companyId} plantId={plantId}
          codigosExistentes={new Set(produtos.map((p) => p.codigo.trim().toLowerCase()))}
          onClose={() => setImportarAberto(false)}
          onGravou={(n) => { setImportarAberto(false); flash(`${n} produto(s) importado(s) do sistema vinculado.`); void carregar() }} />
      )}

      <Modal
        open={!!arquivarAlvo}
        onClose={() => { if (!arquivando) setArquivarAlvo(null) }}
        title="Arquivar produto"
        subtitle={arquivarAlvo ? `${arquivarAlvo.codigo} — ${arquivarAlvo.nome}` : undefined}
        footer={
          <>
            <button type="button" disabled={arquivando} onClick={() => setArquivarAlvo(null)} data-testid="prod-produto-arquivar-voltar"
              style={{ padding: '8px 14px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, borderRadius: 8, border: `1px solid ${C.border}`, background: C.white, color: C.esp, cursor: 'pointer' }}>Voltar</button>
            <button type="button" disabled={arquivando} onClick={() => void confirmarArquivar()} data-testid="prod-produto-arquivar-confirmar"
              style={{ padding: '8px 14px', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, borderRadius: 8, border: 'none', cursor: arquivando ? 'default' : 'pointer', background: C.red, color: 'var(--ps-contraste, var(--ps-fundo))', opacity: arquivando ? 0.6 : 1 }}>
              {arquivando ? 'Arquivando…' : 'Arquivar produto'}
            </button>
          </>
        }
      >
        <p style={{ fontSize: 'var(--ps-fs-sm)', color: C.esp, margin: 0, lineHeight: 1.5 }}>O produto sai da lista, mas o histórico não é apagado. Deseja continuar?</p>
      </Modal>
    </div>
  )
}

function Th({ children }: { children: React.ReactNode }) {
  return <th style={{ padding: '10px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, whiteSpace: 'nowrap', borderBottom: `1px solid ${C.border}` }}>{children}</th>
}

function LinhaProduto({ p, expandido, onExpandir, onSalvar, onArquivar, companyId, plantId, flashErr }: {
  p: Produto; expandido: boolean; onExpandir: () => void
  onSalvar: (prod: Produto, patch: Partial<Produto>, rotulo: string) => Promise<string | null>
  onArquivar: () => void; companyId: string; plantId: string; flashErr: (m: string) => void
}) {
  const td: React.CSSProperties = { padding: '8px 12px', borderBottom: `1px solid ${C.border}`, verticalAlign: 'top' }
  return (
    <>
      <tr data-testid={`produto-linha-${p.codigo}`}>
        <td style={td}>
          <button type="button" data-testid={`produto-expandir-${p.codigo}`} onClick={onExpandir} title="Ver árvore de desmontagem"
            style={{ background: 'none', border: 'none', color: C.espL, cursor: 'pointer', fontSize: 'var(--ps-fs-xs)', marginRight: 4 }}>{expandido ? '▾' : '▸'}</button>
          <span style={{ fontWeight: 700 }}>
            <CelulaEditavel testid={`produto-codigo-${p.codigo}`} valor={p.codigo} obrigatorio onSalvar={(v) => onSalvar(p, { codigo: v }, `o código de ${p.codigo}`)} />
          </span>
        </td>
        <td style={td}>
          <CelulaEditavel testid={`produto-nome-${p.codigo}`} valor={p.nome} obrigatorio onSalvar={(v) => onSalvar(p, { nome: v }, `o nome de ${p.codigo}`)} />
        </td>
        <td style={td}>
          <CelulaEditavel testid={`produto-papel-${p.codigo}`} tipo="lista" valor={p.papel ?? ''} opcoes={PAPEIS} vazio="— escolher"
            rotuloValor={(v) => rotuloDe(PAPEIS, v)} onSalvar={(v) => onSalvar(p, { papel: v || null }, `o papel de ${p.codigo}`)} />
        </td>
        <td style={td}>
          <CelulaEditavel testid={`produto-linha-cell-${p.codigo}`} tipo="lista" valor={p.linha ?? ''} opcoes={LINHAS} vazio="— escolher"
            rotuloValor={(v) => rotuloDe(LINHAS, v)} onSalvar={(v) => onSalvar(p, { linha: v || null }, `a linha de ${p.codigo}`)} />
        </td>
        <td style={td}>
          <CelulaEditavel testid={`produto-conservacao-${p.codigo}`} tipo="lista" valor={p.conservacao ?? ''} opcoes={CONSERVACOES} vazio="— escolher"
            rotuloValor={(v) => rotuloDe(CONSERVACOES, v)} onSalvar={(v) => onSalvar(p, { conservacao: v || null }, `a conservação de ${p.codigo}`)} />
        </td>
        <td style={td}>
          <CelulaEditavel testid={`produto-peso-${p.codigo}`} tipo="numero" valor={p.peso_aprox_kg != null ? String(p.peso_aprox_kg) : ''} vazio="— kg"
            rotuloValor={(v) => `${v} kg`}
            onSalvar={(v) => {
              const t = v.trim()
              const n = parseNumBR(t) // aceita vírgula e milhar BR (#5660)
              if (t && n == null) return Promise.resolve('Peso inválido — informe um número (ex.: 12,5) ou deixe em branco.')
              return onSalvar(p, { peso_aprox_kg: n }, `o peso de ${p.codigo}`)
            }} />
        </td>
        <td style={td}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            <button type="button" data-testid={`produto-arquivar-${p.codigo}`} onClick={onArquivar}
              style={{ background: 'none', border: `1px solid ${C.border}`, color: C.red, borderRadius: 7, padding: '4px 9px', fontSize: 'var(--ps-fs-xs)', cursor: 'pointer', fontWeight: 700 }}>Arquivar</button>
            <Aj k="prod.produto.arquivar" />
          </span>
        </td>
      </tr>
      {expandido && (
        <tr data-testid={`produto-arvore-${p.codigo}`}>
          <td colSpan={7} style={{ padding: '10px 14px 14px', background: C.goldBg, borderBottom: `1px solid ${C.border}` }}>
            <Arvore companyId={companyId} plantId={plantId} produtoId={p.id} produtoNome={p.nome} flashErr={flashErr} />
          </td>
        </tr>
      )}
    </>
  )
}

type ItemArvore = { origem_nome?: string | null; produto_nome?: string | null; rendimento_pct?: number | null; [k: string]: unknown }
type LigPadrao = { codigo: string | null; nome: string | null; padrao_pct: number | null }
type EstruturaProduto = { oriundo_de: LigPadrao[]; gera: LigPadrao[]; soma_gera_pct: number | null; soma_fora: boolean }

const padrao = (n: number | null) => n != null ? `${n.toLocaleString('pt-BR')}%` : 'a definir'

function Arvore({ companyId, plantId, produtoId, produtoNome, flashErr }: { companyId: string; plantId: string; produtoId: string; produtoNome: string; flashErr: (m: string) => void }) {
  const [itens, setItens] = useState<ItemArvore[] | null>(null)
  const [est, setEst] = useState<EstruturaProduto | null>(null)
  useEffect(() => {
    let vivo = true
    void (async () => {
      const [arv, dp] = await Promise.all([
        supabase.rpc('fn_prod_estrutura_listar', { p_company_id: companyId, p_plant_id: plantId, p_produto_id: produtoId, p_incluir_arquivados: false }),
        supabase.rpc('fn_prod_estrutura_do_produto', { p_company_id: companyId, p_plant_id: plantId, p_produto_id: produtoId }),
      ])
      if (!vivo) return
      if (arv.error) { flashErr(erroAmigavel(arv.error, 'Não foi possível carregar a árvore. Tente de novo.')); setItens([]) }
      else { const r = arv.data as { ok?: boolean; itens?: ItemArvore[] } | null; setItens(r?.ok ? (r.itens ?? []) : []) }
      const e = dp.data as ({ ok?: boolean } & EstruturaProduto) | null
      setEst(e?.ok ? e : { oriundo_de: [], gera: [], soma_gera_pct: null, soma_fora: false })
    })()
    return () => { vivo = false }
  }, [companyId, plantId, produtoId, flashErr])

  return (
    <div style={{ fontSize: 'var(--ps-fs-xs)', color: C.esp, display: 'grid', gap: 12 }}>
      <CodigosAtak companyId={companyId} plantId={plantId} produtoId={produtoId} produtoNome={produtoNome} flashErr={flashErr} />
      {/* Corte oriundo de — de quais origens este produto sai, com o padrão de cada uma */}
      <div>
        <div style={{ fontWeight: 700, marginBottom: 6, color: C.espM, textTransform: 'uppercase', fontSize: 'var(--ps-fs-xs)', letterSpacing: 0.4, display: 'inline-flex', alignItems: 'center' }}>Corte oriundo de<Aj k="prod.produto.oriundo_de" /></div>
        {est === null ? <div style={{ color: C.espM }}>Carregando…</div>
          : est.oriundo_de.length === 0 ? <div style={{ color: C.espM }}>Não cadastrado como saída de nenhuma origem.</div>
          : <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 3 }}>
              {est.oriundo_de.map((o, i) => <li key={i}><b>{o.codigo ? `${o.codigo} · ` : ''}{o.nome}</b> <span style={{ color: C.espM }}>· padrão {padrao(o.padrao_pct)}</span></li>)}
            </ul>}
      </div>

      {/* Cortes que saem desta origem + soma */}
      <div>
        <div style={{ fontWeight: 700, marginBottom: 6, color: C.espM, textTransform: 'uppercase', fontSize: 'var(--ps-fs-xs)', letterSpacing: 0.4, display: 'inline-flex', alignItems: 'center' }}>Cortes que saem desta origem<Aj k="prod.produto.gera_cortes" /></div>
        {est === null ? <div style={{ color: C.espM }}>Carregando…</div>
          : est.gera.length === 0 ? <div style={{ color: C.espM }}>Este produto não gera outros cortes no cadastro.</div>
          : <>
              <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 3 }}>
                {est.gera.map((g, i) => <li key={i}>{g.codigo ? `${g.codigo} · ` : ''}{g.nome} <span style={{ color: C.espM }}>· padrão {padrao(g.padrao_pct)}</span></li>)}
              </ul>
              <div style={{ marginTop: 4, fontSize: 'var(--ps-fs-xs)', color: est.soma_fora ? C.amber : C.green }}>Soma dos padrões: {padrao(est.soma_gera_pct)}{est.soma_fora ? ' (fora de 97–103%)' : ''}</div>
            </>}
      </div>

      {/* Árvore completa de desmontagem (como já era) */}
      <div>
        <div style={{ fontWeight: 700, marginBottom: 6, color: C.espM, textTransform: 'uppercase', fontSize: 'var(--ps-fs-xs)', letterSpacing: 0.4 }}>Árvore de desmontagem</div>
        {itens === null ? <div style={{ color: C.espM }}>Carregando…</div>
          : itens.length === 0 ? <div style={{ color: C.espM }}>Sem estrutura de desmontagem para este produto ainda.</div>
          : (
            <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
              {itens.map((it, i) => {
                const origem = it.origem_nome ?? '—'
                const saida = it.produto_nome ?? '—'
                const rend = typeof it.rendimento_pct === 'number' ? `${it.rendimento_pct.toLocaleString('pt-BR')}%` : null
                return <li key={i}><b>{origem}</b> → {saida}{rend ? <span style={{ color: C.espM }}> · rendimento {rend}</span> : null}</li>
              })}
            </ul>
          )}
        <div style={{ marginTop: 8, color: C.espL, fontSize: 'var(--ps-fs-xs)', fontStyle: 'italic' }}>Edição da árvore na tela de fluxo.</div>
      </div>
    </div>
  )
}

// ─────────── Códigos do ATAK que contam como este corte (família) ───────────
type CodFam = { id: string; codigo: string; descricao: string | null }
type AtakItem = { codigo: string; descricao: string; ja_importado?: boolean }
function CodigosAtak({ companyId, plantId, produtoId, produtoNome, flashErr }: { companyId: string; plantId: string; produtoId: string; produtoNome: string; flashErr: (m: string) => void }) {
  const [primario, setPrimario] = useState<string | null>(null)
  const [codigos, setCodigos] = useState<CodFam[]>([])
  const [atak, setAtak] = useState<AtakItem[]>([])
  const [termo, setTermo] = useState('')
  const [sugestao, setSugestao] = useState<{ codigo: string; descricao: string; ja_conta?: boolean }[] | null>(null)
  const [busy, setBusy] = useState(false)
  const carregar = useCallback(async () => {
    const { data } = await supabase.rpc('fn_prod_produto_codigos_listar', { p_company_id: companyId, p_plant_id: plantId, p_produto_id: produtoId })
    const r = data as { ok?: boolean; primario?: string | null; codigos?: CodFam[] } | null
    setPrimario(r?.primario ?? null); setCodigos(r?.codigos ?? [])
  }, [companyId, plantId, produtoId])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])
  useEffect(() => {
    let vivo = true
    void (async () => {
      const { data } = await supabase.rpc('fn_prod_atak_produtos', { p_company_id: companyId, p_plant_id: plantId, p_dominio: 'producao_frigorifico', p_limit: 300 })
      const r = data as { itens?: AtakItem[] } | null
      if (vivo) setAtak(r?.itens ?? [])
    })()
    return () => { vivo = false }
  }, [companyId, plantId])
  async function add(codigo: string, descricao?: string) {
    setBusy(true)
    const { data } = await supabase.rpc('fn_prod_codigo_externo_salvar', { p_company_id: companyId, p_plant_id: plantId, p_produto_id: produtoId, p_codigo: codigo, p_descricao: descricao ?? null })
    const r = data as { ok?: boolean; erro?: string } | null
    setBusy(false)
    if (!r?.ok) { flashErr(r?.erro ?? 'Não foi possível adicionar o código.'); return }
    setTermo(''); void carregar()
  }
  async function remover(id: string) {
    setBusy(true)
    const { data } = await supabase.rpc('fn_prod_codigo_externo_remover', { p_company_id: companyId, p_plant_id: plantId, p_id: id })
    const r = data as { ok?: boolean; erro?: string } | null
    setBusy(false)
    if (!r?.ok) { flashErr(r?.erro ?? 'Não foi possível remover o código.'); return }
    void carregar()
  }
  async function sugerir() {
    setBusy(true)
    const { data } = await supabase.rpc('fn_prod_familias_sugerir', { p_company_id: companyId, p_plant_id: plantId, p_dominio: 'producao_frigorifico' })
    const r = data as { familias?: { nome_familia: string; codigos: { codigo: string; descricao: string; ja_conta?: boolean }[] }[] } | null
    setBusy(false)
    const nome = produtoNome.toUpperCase()
    const fam = (r?.familias ?? []).find((f) => nome.includes(f.nome_familia) || f.nome_familia.includes(nome.split(/[ ·]/)[0] ?? ''))
    setSugestao(fam ? fam.codigos : [])
  }
  const jaTem = new Set(codigos.map((c) => c.codigo))
  const filtrados = termo.trim() ? atak.filter((a) => `${a.codigo} ${a.descricao}`.toUpperCase().includes(termo.toUpperCase()) && !jaTem.has(a.codigo)).slice(0, 8) : []
  return (
    <div data-testid={`produto-codigos-atak-${produtoId}`}>
      <div style={{ fontWeight: 700, marginBottom: 6, color: C.espM, textTransform: 'uppercase', fontSize: 'var(--ps-fs-xs)', letterSpacing: 0.4, display: 'inline-flex', alignItems: 'center' }}>Códigos do ATAK que contam como este corte<Aj k="prod.produto.codigos_atak" /></div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 6 }}>
        {primario && <span style={{ background: C.cream, border: `1px solid ${C.border}`, borderRadius: 999, padding: '3px 9px' }}><b>{primario}</b> · principal</span>}
        {codigos.map((c) => (
          <span key={c.id} style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 999, padding: '3px 6px 3px 9px', display: 'inline-flex', alignItems: 'center', gap: 6 }} data-testid={`produto-cod-${c.codigo}`}>
            <b>{c.codigo}</b>{c.descricao ? ` · ${c.descricao}` : ''}
            <button type="button" disabled={busy} title="Remover" onClick={() => void remover(c.id)} data-testid={`produto-cod-remover-${c.codigo}`}
              style={{ background: 'none', border: 'none', color: C.red, cursor: 'pointer', fontWeight: 700, fontSize: 'var(--ps-fs-sm)', lineHeight: 1 }}>×</button>
          </span>
        ))}
        {codigos.length === 0 && <span style={{ color: C.espM }}>Nenhum código extra ainda — some só o código principal. Adicione o congelado/resfriado que for o mesmo corte.</span>}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <input style={{ ...inp, maxWidth: 260 }} value={termo} onChange={(e) => setTermo(e.target.value)} placeholder="Buscar código do ATAK (nº ou nome)…" data-testid={`produto-cod-busca-${produtoId}`} />
          <AjudaCampo chave="prod.produto.codigos_atak" rota={ROTA} />
        </label>
        <button type="button" disabled={busy} onClick={() => void sugerir()} data-testid={`produto-cod-sugerir-${produtoId}`} style={{ ...btn(!busy), fontSize: 'var(--ps-fs-xs)', padding: '6px 10px' }}>Sugerir famílias pelo nome</button>
        <AjudaCampo chave="prod.produto.sugerir_familias" rota={ROTA} />
      </div>
      {filtrados.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 4, maxHeight: 180, overflowY: 'auto' }} data-testid={`produto-cod-resultados-${produtoId}`}>
          {filtrados.map((a) => (
            <button key={a.codigo} type="button" disabled={busy} onClick={() => void add(a.codigo, a.descricao)} style={{ textAlign: 'left', background: C.white, border: `1px solid ${C.border}`, borderRadius: 7, padding: '5px 8px', cursor: 'pointer', color: C.esp }}>
              <b>{a.codigo}</b> · {a.descricao}{a.ja_importado ? '' : ''}
            </button>
          ))}
        </div>
      )}
      {sugestao !== null && (
        <div style={{ marginTop: 6, border: `1px solid ${C.gold}`, background: C.goldBg, borderRadius: 8, padding: 8 }} data-testid={`produto-cod-sugestao-${produtoId}`}>
          {sugestao.length === 0 ? <span style={{ color: C.espM }}>Nenhuma família sugerida para este corte (não achei outros códigos com o mesmo nome).</span>
            : <>
                <div style={{ marginBottom: 4 }}>Família sugerida para <b>{produtoNome}</b> — confirme os que são o mesmo corte:</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {sugestao.map((s) => {
                    const jaConta = s.ja_conta || jaTem.has(s.codigo) || s.codigo === primario
                    return jaConta ? (
                      <span key={s.codigo} data-testid={`produto-cod-sugerido-jaconta-${s.codigo}`}
                        style={{ background: C.cream, border: `1px solid ${C.border}`, borderRadius: 999, padding: '3px 9px', color: C.espM }}>
                        <b>{s.codigo}</b> · {s.descricao} <span style={{ color: C.green, fontWeight: 700 }}>· já conta</span></span>
                    ) : (
                      <button key={s.codigo} type="button" disabled={busy} onClick={() => void add(s.codigo, s.descricao)} data-testid={`produto-cod-sugerido-${s.codigo}`}
                        style={{ background: C.white, border: `1px solid ${C.border}`, borderRadius: 999, padding: '3px 9px', cursor: 'pointer', color: C.esp }}>+ <b>{s.codigo}</b> · {s.descricao}</button>
                    )
                  })}
                  {sugestao.every((s) => s.ja_conta || jaTem.has(s.codigo) || s.codigo === primario) && <span style={{ color: C.green }}>Todos os códigos da família já contam neste corte.</span>}
                </div>
              </>}
          <button type="button" onClick={() => setSugestao(null)} style={{ marginTop: 6, background: 'none', border: 'none', color: C.espM, cursor: 'pointer', fontSize: 'var(--ps-fs-xs)', textDecoration: 'underline' }}>fechar</button>
        </div>
      )}
    </div>
  )
}

// ─────────── MODAL: Novo produto ───────────
function NovoProdutoModal({ companyId, plantId, onClose, onSalvo }: {
  companyId: string; plantId: string; onClose: () => void; onSalvo: (codigo: string) => void
}) {
  const [f, setF] = useState({ codigo: '', nome: '', papel: '', linha: '', secao: '', peso: '', conservacao: '' })
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  async function salvar() {
    const pesoStr = f.peso.trim()
    const pesoNum = parseNumBR(pesoStr) // aceita vírgula e milhar BR (#5660)
    if (pesoStr && pesoNum == null) { setErro('Peso inválido — informe um número (ex.: 12,5) ou deixe em branco.'); return }
    setBusy(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_prod_produto_f1_salvar', {
      p_company_id: companyId, p_plant_id: plantId, p_id: null,
      p_codigo: f.codigo.trim(), p_nome: f.nome.trim(), p_papel: f.papel || null, p_linha: f.linha || null,
      p_secao_origem: f.secao.trim() || null, p_peso_aprox_kg: pesoNum, p_conservacao: f.conservacao || null,
    })
    setBusy(false)
    if (error) { setErro(erroSalvar(error.message)); return }
    const r = data as { ok?: boolean } | null
    if (!r?.ok) { setErro('Não consegui salvar agora. Tente de novo.'); return }
    onSalvo(f.codigo.trim())
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 80, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.white, borderRadius: 12, padding: 18, width: 'min(520px,100%)', maxHeight: '90vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 700 }}>Novo produto</div>
          <button onClick={onClose} style={{ border: 'none', background: 'none', color: C.espM, cursor: 'pointer', fontSize: 'var(--ps-fs-lg)', lineHeight: 1 }}>×</button>
        </div>
        <div style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, margin: '2px 0 12px' }}>Informe ao menos o código e o nome. O resto pode ser ajustado depois, direto na tabela.</div>
        {erro && <div style={{ background: C.redBg, color: C.red, padding: '8px 11px', borderRadius: 7, fontSize: 'var(--ps-fs-xs)', marginBottom: 10 }}>{erro}</div>}
        <div style={{ display: 'grid', gap: 10 }}>
          <Campo rotulo="Código" ajuda="prod.produto.codigo">
            <input data-testid="novo-produto-codigo" value={f.codigo} onChange={(e) => setF({ ...f, codigo: e.target.value })} placeholder="ex.: 1001" style={inp} />
          </Campo>
          <Campo rotulo="Nome" ajuda="prod.produto.nome">
            <input data-testid="novo-produto-nome" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} placeholder="ex.: Dianteiro com osso" style={inp} />
          </Campo>
          <Campo rotulo="Papel" ajuda="prod.produto.papel">
            <select data-testid="novo-produto-papel" value={f.papel} onChange={(e) => setF({ ...f, papel: e.target.value })} style={inp}>
              <option value="">— escolher —</option>
              {PAPEIS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Linha" ajuda="prod.produto.linha">
            <select data-testid="novo-produto-linha" value={f.linha} onChange={(e) => setF({ ...f, linha: e.target.value })} style={inp}>
              <option value="">— escolher —</option>
              {LINHAS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Conservação" ajuda="prod.produto.conservacao">
            <select data-testid="novo-produto-conservacao" value={f.conservacao} onChange={(e) => setF({ ...f, conservacao: e.target.value })} style={inp}>
              <option value="">— escolher —</option>
              {CONSERVACOES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Peso aprox. (kg)" ajuda="prod.produto.peso_aprox">
            <input data-testid="novo-produto-peso" inputMode="decimal" value={f.peso} onChange={(e) => setF({ ...f, peso: e.target.value })} placeholder="ex.: 12,5" style={inp} />
          </Campo>
        </div>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16 }}>
          <button onClick={onClose} style={{ ...btn(true), background: 'transparent', color: C.esp, border: `1px solid ${C.border}` }}>Cancelar</button>
          <button data-testid="produto-salvar" disabled={busy || !f.codigo.trim() || !f.nome.trim()} onClick={() => void salvar()} style={btn(!busy && !!f.codigo.trim() && !!f.nome.trim())}>{busy ? 'Salvando…' : 'Salvar produto'}</button>
        </div>
      </div>
    </div>
  )
}

function Campo({ rotulo, ajuda, children }: { rotulo: string; ajuda: string; children: React.ReactNode }) {
  return (
    <label style={{ display: 'grid', gap: 3, fontSize: 'var(--ps-fs-xs)', color: C.espM }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', fontWeight: 700 }}>{rotulo}<Aj k={ajuda} /></span>
      {children}
    </label>
  )
}

// ─────────── MODAL: Colar lista ───────────
type NaoCasou = { linha: number; texto: string; motivo: string }
type PreviaColar = { ok?: boolean; gravado?: boolean; validas?: number; gravadas?: number; nao_casaram?: NaoCasou[] }

function ColarListaModal({ companyId, plantId, onClose, onGravou }: {
  companyId: string; plantId: string; onClose: () => void; onGravou: (n: number, verbo: string) => void
}) {
  const [texto, setTexto] = useState('')
  const [busy, setBusy] = useState(false)
  const [previa, setPrevia] = useState<PreviaColar | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  async function chamar(gravar: boolean): Promise<PreviaColar | null> {
    // Parte C (defensivo, cliente): papel fora do domínio canônico → erro claro por linha, sem enviar ao banco.
    const inval = papeisInvalidosColados(texto)
    if (inval.length) {
      setErro(`Papel inválido na(s) linha(s) ${inval.map((x) => `${x.linha} ("${x.papel}")`).join(', ')}. Use: origem, intermediario, acabado ou subproduto.`)
      setPrevia(null)
      return null
    }
    setBusy(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_prod_produto_colar', { p_company_id: companyId, p_plant_id: plantId, p_linhas: texto, p_gravar: gravar })
    setBusy(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível processar a lista. Tente de novo.')); return null }
    return (data as PreviaColar) ?? null
  }

  async function previsualizar() { const r = await chamar(false); if (r) setPrevia(r) }
  async function gravar() {
    const r = await chamar(true)
    if (!r) return
    if (r.ok) { onGravou(r.gravadas ?? 0, 'CRIADO(S)/ATUALIZADO(S)'); return }
    setPrevia(r); setErro('Algumas linhas não casaram — veja abaixo e corrija antes de gravar o restante.')
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 80, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '30px 16px', overflowY: 'auto' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: C.white, borderRadius: 12, padding: 18, width: 'min(640px,100%)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 700 }}>Colar lista de produtos</div>
          <button onClick={onClose} style={{ border: 'none', background: 'none', color: C.espM, cursor: 'pointer', fontSize: 'var(--ps-fs-lg)', lineHeight: 1 }}>×</button>
        </div>
        <div style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, margin: '2px 0 4px', display: 'inline-flex', alignItems: 'center' }}>
          Uma linha por produto, colunas separadas por <code style={{ margin: '0 3px' }}>;</code> na ordem: código;nome;papel;linha;seção;peso;conservação.<Aj k="prod.produto.colar_lista" />
        </div>
        <div style={{ fontSize: 'var(--ps-fs-xs)', color: C.espL, marginBottom: 8 }}>A primeira linha pode ser o cabeçalho (começando por “codigo”).</div>
        {erro && <div style={{ background: C.redBg, color: C.red, padding: '8px 11px', borderRadius: 7, fontSize: 'var(--ps-fs-xs)', marginBottom: 10 }}>{erro}</div>}
        <div data-ajuda="prod.produto.colar_lista">
          <textarea data-testid="colar-texto" value={texto} onChange={(e) => { setTexto(e.target.value); setPrevia(null) }} rows={8}
            placeholder={'codigo;nome;papel;linha;secao;peso;conservacao\n1001;Dianteiro com osso;acabado;padrao;cortes;12,5;RESFRIADO\n(papel: origem, intermediario, acabado ou subproduto)'}
            style={{ ...inp, fontFamily: 'ui-monospace, monospace', fontSize: 'var(--ps-fs-xs)', resize: 'vertical' }} />
        </div>

        {previa && (
          <div style={{ marginTop: 12, fontSize: 'var(--ps-fs-xs)' }}>
            <div style={{ color: C.green, fontWeight: 700 }}>{previa.validas ?? 0} linha(s) válida(s){previa.gravado ? ` · ${previa.gravadas ?? 0} gravada(s)` : ''}.</div>
            {(previa.nao_casaram ?? []).length > 0 && (
              <div style={{ marginTop: 6 }}>
                <div style={{ color: C.red, fontWeight: 700, marginBottom: 4 }}>{(previa.nao_casaram ?? []).length} linha(s) não casaram:</div>
                <div style={{ maxHeight: 180, overflowY: 'auto', border: `1px solid ${C.border}`, borderRadius: 8 }}>
                  {(previa.nao_casaram ?? []).map((n, i) => (
                    <div key={i} style={{ padding: '6px 10px', borderBottom: i < (previa.nao_casaram ?? []).length - 1 ? `1px solid ${C.border}` : 'none', color: C.esp }}>
                      <b>Linha {n.linha}:</b> <span style={{ color: C.espM }}>{n.texto}</span><div style={{ color: C.red, fontSize: 'var(--ps-fs-xs)' }}>{n.motivo}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16 }}>
          <button data-testid="colar-previa" disabled={busy || !texto.trim()} onClick={() => void previsualizar()} style={{ ...btn(!busy && !!texto.trim()), background: 'transparent', color: C.esp, border: `1px solid ${C.border}` }}>Prévia</button>
          <button data-testid="colar-gravar" disabled={busy || !texto.trim()} onClick={() => void gravar()} style={btn(!busy && !!texto.trim())}>{busy ? 'Processando…' : 'Gravar'}</button>
        </div>
      </div>
    </div>
  )
}

// ─────────── MODAL: Importar do sistema vinculado (3ª via de cadastro) ───────────
// Reusa o backend existente (RD-26): fn_prod_atak_produtos lista as fontes e os produtos do conector;
// a gravação reusa fn_prod_produto_colar (upsert por código — não duplica). RD-100: rótulos sempre
// "sistema vinculado"/"fonte vinculada", nunca o nome do fornecedor do conector.
type FonteVinc = { dominio: string; produtos: number | null }
type ItemVinc = { codigo: string | null; descricao: string; ocorrencias: number; ja_importado: boolean }
// nomes próprios das fontes de produção (RD-96) — sem jargão do domínio bruto
const ROTULO_FONTE: Record<string, string> = {
  producao_frigorifico: 'Produção (frigorífico)', desossa_rendimento: 'Desossa (rendimento)', miudos_5quarto: 'Miúdos (5º quarto)',
}
const rotuloFonte = (d: string) => ROTULO_FONTE[d] ?? d
// papel sugerido pelo começo do nome: cortes que entram na desossa são intermediários; o resto, produto final
const papelSugerido = (desc: string) => (/^\s*(BOLA|TRASEIRO|DIANTEIRO|CARCA[CÇ]A)/i.test(desc ?? '') ? 'intermediario' : 'acabado')

function ImportarVinculadoModal({ companyId, plantId, codigosExistentes, onClose, onGravou }: {
  companyId: string; plantId: string; codigosExistentes: Set<string>
  onClose: () => void; onGravou: (n: number) => void
}) {
  const [fontes, setFontes] = useState<FonteVinc[]>([])
  const [fonte, setFonte] = useState('')
  const [itens, setItens] = useState<ItemVinc[]>([])
  const [sel, setSel] = useState<Set<string>>(new Set())   // chave de seleção = código
  const [papeis, setPapeis] = useState<Record<string, string>>({})   // código → papel (editável; default sugerido)
  const [busca, setBusca] = useState('')
  const [carregandoFontes, setCarregandoFontes] = useState(true)
  const [carregandoItens, setCarregandoItens] = useState(false)
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    let vivo = true
    void (async () => {
      setCarregandoFontes(true); setErro(null)
      const { data, error } = await supabase.rpc('fn_prod_atak_produtos', { p_company_id: companyId, p_plant_id: plantId, p_dominio: null, p_limit: null })
      if (!vivo) return
      setCarregandoFontes(false)
      if (error) { setErro('Não consegui falar com o sistema vinculado agora.'); return }
      const r = data as { ok?: boolean; erro?: string; dominios?: FonteVinc[] } | null
      if (!r?.ok) { setErro(r?.erro === 'sem_acesso' ? 'Você não tem acesso a esta empresa.' : 'Nenhum sistema vinculado disponível.'); return }
      const ds = r.dominios ?? []
      setFontes(ds)
      if (ds.length === 1) setFonte(ds[0].dominio)
    })()
    return () => { vivo = false }
  }, [companyId, plantId])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!fonte) { setItens([]); setSel(new Set()); return }
    let vivo = true
    void (async () => {
      setCarregandoItens(true); setErro(null); setSel(new Set())
      const { data, error } = await supabase.rpc('fn_prod_atak_produtos', { p_company_id: companyId, p_plant_id: plantId, p_dominio: fonte, p_limit: 500 })
      if (!vivo) return
      setCarregandoItens(false)
      if (error) { setErro('Não consegui carregar os produtos do sistema vinculado.'); return }
      const r = data as { ok?: boolean; itens?: ItemVinc[] } | null
      setItens(r?.itens ?? [])
    })()
    return () => { vivo = false }
  }, [companyId, plantId, fonte])

  const chaveDe = (i: ItemVinc) => (i.codigo ?? '').trim()
  const papelDe = (i: ItemVinc) => papeis[chaveDe(i)] ?? papelSugerido(i.descricao)
  const jaImportado = useCallback((i: ItemVinc) => i.ja_importado || codigosExistentes.has(chaveDe(i).toLowerCase()), [codigosExistentes])
  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return itens.filter((i) => i.descricao && (!q || i.descricao.toLowerCase().includes(q) || (i.codigo ?? '').toLowerCase().includes(q)))
  }, [itens, busca])
  const selecionaveis = useMemo(() => filtrados.filter((i) => chaveDe(i) && !jaImportado(i)), [filtrados, jaImportado])
  const todosSel = selecionaveis.length > 0 && selecionaveis.every((i) => sel.has(chaveDe(i)))

  const toggle = (c: string) => setSel((s) => { const n = new Set(s); if (n.has(c)) n.delete(c); else n.add(c); return n })
  const toggleTodos = () => setSel((s) => {
    const n = new Set(s)
    if (todosSel) selecionaveis.forEach((i) => n.delete(chaveDe(i)))
    else selecionaveis.forEach((i) => n.add(chaveDe(i)))
    return n
  })

  async function importar() {
    if (sel.size === 0) return
    setBusy(true); setErro(null)
    // uma linha por produto: código;descrição;papel (fn_prod_produto_colar grava chave_externa = código)
    const porCodigo = new Map(itens.map((i) => [chaveDe(i), i]))
    const linhas = [...sel].map((c) => porCodigo.get(c)).filter((i): i is ItemVinc => !!i)
      .map((i) => `${chaveDe(i)};${(i.descricao ?? '').replace(/;/g, ',').trim()};${papelDe(i)}`).join('\n')
    const { data, error } = await supabase.rpc('fn_prod_produto_colar', { p_company_id: companyId, p_plant_id: plantId, p_linhas: linhas, p_gravar: true })
    setBusy(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível importar. Tente de novo.')); return }
    const r = data as { ok?: boolean; gravadas?: number } | null
    if (!r?.ok) { setErro('Não consegui importar agora. Tente de novo.'); return }
    onGravou(r.gravadas ?? sel.size)
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', zIndex: 80, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '30px 16px', overflowY: 'auto' }}>
      <div onClick={(e) => e.stopPropagation()} data-ajuda="prod.produto.importar_vinculado" style={{ background: C.white, borderRadius: 12, padding: 18, width: 'min(680px,100%)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}>Importar do sistema vinculado<Aj k="prod.produto.importar_vinculado" /></div>
          <button onClick={onClose} style={{ border: 'none', background: 'none', color: C.espM, cursor: 'pointer', fontSize: 'var(--ps-fs-lg)', lineHeight: 1 }}>×</button>
        </div>
        <div style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, margin: '2px 0 10px' }}>Traga os produtos direto da fonte vinculada. O que já está na sua lista aparece como “já importado” e não é duplicado.</div>

        {erro && <div style={{ background: C.redBg, color: C.red, padding: '8px 11px', borderRadius: 7, fontSize: 'var(--ps-fs-xs)', marginBottom: 10 }}>{erro}</div>}

        {carregandoFontes ? (
          <div style={{ fontSize: 'var(--ps-fs-sm)', color: C.espM, padding: 10 }}>Procurando fontes vinculadas…</div>
        ) : fontes.length === 0 ? (
          <div style={{ background: C.bg, border: `1px dashed ${C.border}`, borderRadius: 8, padding: '18px 14px', textAlign: 'center', color: C.espM, fontSize: 'var(--ps-fs-sm)' }}>
            Nenhum sistema vinculado conectado a esta empresa ainda. Use “Novo produto” ou “Colar lista”.
          </div>
        ) : (
          <>
            {fontes.length > 1 && (
              <label data-ajuda="prod.produto.importar_fonte" style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                Fonte vinculada<Aj k="prod.produto.importar_fonte" />
                <select data-testid="importar-fonte" value={fonte} onChange={(e) => setFonte(e.target.value)} style={{ ...inp, width: 'auto', flex: 1 }}>
                  <option value="">Escolha a fonte…</option>
                  {fontes.map((f) => <option key={f.dominio} value={f.dominio}>{rotuloFonte(f.dominio)}{f.produtos != null ? ` (${f.produtos})` : ''}</option>)}
                </select>
              </label>
            )}

            {fonte && (
              <>
                <label data-ajuda="prod.produto.importar_busca" style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                  Buscar<Aj k="prod.produto.importar_busca" />
                  <input data-testid="importar-busca" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="nome do produto" style={{ ...inp, flex: 1 }} />
                </label>

                {carregandoItens ? (
                  <div style={{ fontSize: 'var(--ps-fs-sm)', color: C.espM, padding: 10 }}>Carregando os produtos do sistema vinculado…</div>
                ) : (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 'var(--ps-fs-xs)', color: C.espM, marginBottom: 6 }}>
                      <label data-ajuda="prod.produto.importar_selecao" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: selecionaveis.length ? 'pointer' : 'default' }}>
                        <input data-testid="importar-todos" type="checkbox" checked={todosSel} disabled={!selecionaveis.length} onChange={toggleTodos} />
                        Selecionar todos ({selecionaveis.length})<Aj k="prod.produto.importar_selecao" />
                      </label>
                      <span>{sel.size} selecionado(s)</span>
                    </div>
                    <div style={{ maxHeight: 320, overflowY: 'auto', border: `1px solid ${C.border}`, borderRadius: 8 }}>
                      {filtrados.length === 0 && <div style={{ padding: '14px', fontSize: 'var(--ps-fs-xs)', color: C.espM, textAlign: 'center' }}>Nenhum produto nesta fonte.</div>}
                      {filtrados.map((i, idx) => {
                        const ja = jaImportado(i)
                        const c = chaveDe(i)
                        const semCodigo = !c
                        return (
                          <div key={(i.codigo ?? i.descricao) + idx} data-ajuda="prod.produto.importar_selecao" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderBottom: idx < filtrados.length - 1 ? `1px solid ${C.cream}` : 'none', opacity: ja || semCodigo ? 0.6 : 1 }}>
                            <input type="checkbox" data-testid="importar-item" checked={!semCodigo && (ja || sel.has(c))} disabled={ja || semCodigo} onChange={() => toggle(c)} />
                            <span style={{ flex: 1, fontSize: 'var(--ps-fs-sm)', color: C.esp }}>{i.codigo && <b style={{ fontFamily: 'ui-monospace, monospace', color: C.espM, marginRight: 6 }}>{i.codigo}</b>}{i.descricao}</span>
                            {!ja && !semCodigo && (
                              <label data-ajuda="prod.produto.importar_papel" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                <select data-testid="importar-papel" value={papelDe(i)} onChange={(e) => setPapeis((p) => ({ ...p, [c]: e.target.value }))} style={{ ...inp, width: 'auto', padding: '3px 6px', fontSize: 'var(--ps-fs-xs)' }}>
                                  {PAPEIS.map((p) => <option key={p.value} value={p.value}>{p.value === 'intermediario' ? 'Intermediário' : p.value === 'acabado' ? 'Produto final' : p.label.split(' (')[0]}</option>)}
                                </select><Aj k="prod.produto.importar_papel" />
                              </label>
                            )}
                            {ja && <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: C.green, background: C.greenBg, padding: '2px 7px', borderRadius: 20 }}>já importado</span>}
                            {semCodigo && <span style={{ fontSize: 'var(--ps-fs-xs)', color: C.espM }} title="Sem código no sistema vinculado — use “Colar lista” ou “Novo produto”.">sem código</span>}
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}
              </>
            )}

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16 }}>
              <button onClick={onClose} style={{ ...btn(true), background: 'transparent', color: C.esp, border: `1px solid ${C.border}` }}>Cancelar</button>
              <button data-testid="importar-confirmar" disabled={busy || sel.size === 0} onClick={() => void importar()} style={btn(!busy && sel.size > 0)}>{busy ? 'Importando…' : `Importar selecionados (${sel.size})`}</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
