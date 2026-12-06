'use client'
// P&M · Tela 127 · Conhecimento › QUADRO BRANCO (req 16ef3723)
//   "ref. mercado: Quadro branco (whiteboard) infinito onde a ideia vira tarefa."
// FRONT · fatia 2: o CANVAS infinito com ARRASTAR. O time joga ideias (notas) no quadro, arrasta cada uma para
// onde quiser (posição x/y persistida), liga a nota a um cliente e/ou job da própria agência e transforma a ideia
// madura em TAREFA do job com um toque. A "Lista" da fatia 1 continua como segunda vista.
// Lê e grava SÓ pelas RPCs com guarda de empresa (SECURITY DEFINER, RLS por company_id) da #7577:
//   fn_agency_whiteboard_listar / fn_agency_whiteboard_salvar / fn_agency_whiteboard_virar_tarefa / fn_agency_whiteboard_excluir
// Correção de regressão da fatia 1: ao editar a nota no formulário, a posição no quadro agora é PRESERVADA
//   (antes a RPC recolocava a nota em 0,0 porque o formulário não enviava pos_x/pos_y).
// RD-106: tokens --ps-* (sem hex/fonte solta e sem emoji como ícone). A cor da nota usa o token semáforo onde existe
//   (amarelo/verde) e a paleta de gráficos da marca para as demais — todas distintas e SEM hex; o nome da cor fica
//   visível na nota para não depender só do tom (tokens de cor dedicados azul/rosa/laranja/cinza virão do padrão).
// RD-95: "?" em todo campo/ação (pm.quadro.*). RD-98: incluir/editar/excluir visíveis; exclusão rastreável.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Plus, Pencil, Trash2, StickyNote, CheckSquare, LayoutGrid, List, Move } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { FormularioLateral, CampoFormulario } from '@/components/comum/FormularioLateral'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio, ErroAmigavel, Esqueleto } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import Modal from '@/components/ui/Modal'

const BORDA = 'var(--ps-borda)'
const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const SUPERF = 'var(--ps-superficie)'

const inp: CSSProperties = {
  width: '100%', height: 'var(--ps-campo-altura, 40px)', padding: '0 10px',
  border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao, 8px)',
  background: SUPERF, color: TEXTO, fontSize: 'var(--ps-fs-sm, 14px)',
}
const botaoBase: CSSProperties = {
  height: 'var(--ps-campo-altura, 40px)', padding: '0 16px', borderRadius: 'var(--ps-raio-botao, 8px)',
  fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer',
}
const botaoPrimario: CSSProperties = { ...botaoBase, background: 'var(--ps-destaque)', color: 'var(--ps-destaque-contraste)', border: 'none' }
const botaoSecundario: CSSProperties = { ...botaoBase, background: SUPERF, color: TEXTO, border: `1px solid ${BORDA}` }

function Campo({ rotulo, chave, obrigatorio, children }: { rotulo: string; chave: string; obrigatorio?: boolean; children: ReactNode }) {
  return <CampoFormulario rotulo={rotulo} ajudaChave={chave} obrigatorio={obrigatorio}>{children}</CampoFormulario>
}

const CORES: { id: string; rotulo: string }[] = [
  { id: 'amarelo', rotulo: 'Amarelo' },
  { id: 'azul', rotulo: 'Azul' },
  { id: 'verde', rotulo: 'Verde' },
  { id: 'rosa', rotulo: 'Rosa' },
  { id: 'laranja', rotulo: 'Laranja' },
  { id: 'cinza', rotulo: 'Cinza' },
]
const corRotulo = (c: string | null): string => CORES.find((x) => x.id === c)?.rotulo ?? '—'

// Cor da nota → token de cor (sem hex, RD-106): semáforo onde existe, paleta de gráficos da marca para as demais.
const CORES_TOKEN: Record<string, string> = {
  amarelo: 'var(--ps-amarelo)',
  verde: 'var(--ps-verde)',
  azul: 'var(--ps-grafico-5)',
  rosa: 'var(--ps-grafico-7)',
  laranja: 'var(--ps-grafico-2)',
  cinza: 'var(--ps-grafico-6)',
}
const corToken = (c: string | null): string => (c && CORES_TOKEN[c]) || 'var(--ps-destaque)'

type Nota = {
  id: string; texto: string; cor: string; pos_x: number; pos_y: number
  cliente_id: string | null; cliente_nome: string | null
  job_id: string | null; job_titulo: string | null
  tarefa_id: string | null; virou_tarefa: boolean
  atualizado_em: string | null; atualizado_por: string | null
}
type Opcao = { id: string; rotulo: string }
type FormState = { id: string | null; texto: string; cor: string; cliente_id: string; job_id: string; job_rotulo: string; pos_x: number; pos_y: number }
const formVazio: FormState = { id: null, texto: '', cor: 'amarelo', cliente_id: '', job_id: '', job_rotulo: '', pos_x: 0, pos_y: 0 }

const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

function dataHoraBr(iso: string | null): string {
  if (!iso) return '—'
  const [data, hora] = iso.split('T')
  const [a, m, d] = (data ?? '').split('-')
  const hm = (hora ?? '').slice(0, 5)
  return d && m && a ? `${d}/${m}/${a}${hm ? ` ${hm}` : ''}` : iso
}

// erro cru da RPC (r.erro) → frase na língua do usuário (RD-95 'f'); o resto passa por erroAmigavel.
function mensagemErro(error: unknown, erro?: string): string {
  switch (erro) {
    case 'texto_obrigatorio': return 'Escreva a ideia da nota.'
    case 'texto_muito_longo': return 'A ideia é muito longa (máximo de 2.000 caracteres).'
    case 'cor_invalida': return 'Escolha uma cor da paleta.'
    case 'cliente_invalido': return 'O cliente escolhido não é desta agência.'
    case 'job_invalido': return 'O job escolhido não é desta agência.'
    case 'job_obrigatorio': return 'Ligue a nota a um job antes de virar tarefa (edite a nota e escolha o job).'
    case 'nota_nao_encontrada': return 'Esta nota não foi encontrada (pode já ter sido excluída).'
    case 'sem_acesso': return 'Você não tem acesso a esta empresa.'
    default: return erroAmigavel(error, 'Não foi possível concluir agora. Confira os dados e tente de novo.')
  }
}

type Vista = 'quadro' | 'lista'

export default function QuadroBranco({ companyId }: { companyId: string | null }) {
  const key = useMemo(() => companyId ?? '', [companyId])

  const [notas, setNotas] = useState<Nota[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [vista, setVista] = useState<Vista>('quadro')

  const [formAberto, setFormAberto] = useState(false)
  const [form, setForm] = useState<FormState>(formVazio)
  const [salvando, setSalvando] = useState(false)
  const [erroForm, setErroForm] = useState<string | null>(null)

  const [clientes, setClientes] = useState<Opcao[]>([])
  const [jobBusca, setJobBusca] = useState('')
  const [jobOpcoes, setJobOpcoes] = useState<Opcao[]>([])
  const buscaRef = useRef(0)

  const [excluir, setExcluir] = useState<Nota | null>(null)
  const [excluindo, setExcluindo] = useState(false)

  // arrasto do canvas (pos_x/pos_y)
  const [arrastandoId, setArrastandoId] = useState<string | null>(null)
  const dragRef = useRef<{ nota: Nota; offX: number; offY: number; lastX: number; lastY: number; moveu: boolean } | null>(null)

  async function carregar() {
    if (!companyId) { setLoading(false); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_agency_whiteboard_listar', { p_company_id: companyId })
    if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar o quadro branco. Tente de novo.')); setLoading(false); return }
    const d = data as { ok?: boolean; notas?: Nota[] } | null
    const lista = (d?.notas ?? []).map((n) => ({ ...n, pos_x: num(n.pos_x), pos_y: num(n.pos_y) })) as Nota[]
    setNotas(lista); setLoading(false)
  }
  useEffect(() => { void carregar() /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [key])

  async function carregarClientes() {
    if (!companyId) return
    const { data } = await supabase.from('agency_clientes').select('id,nome').eq('company_id', companyId).is('excluido_em', null).order('nome')
    setClientes(((data ?? []) as { id: string; nome: string }[]).map((x) => ({ id: x.id, rotulo: x.nome })))
  }

  useEffect(() => {
    if (!companyId) return
    const termo = jobBusca.trim()
    const req = ++buscaRef.current
    const t = setTimeout(async () => {
      let q = supabase.from('agency_jobs').select('id,titulo').eq('company_id', companyId).order('titulo').limit(20)
      if (termo) q = q.ilike('titulo', `%${termo}%`)
      const { data } = await q
      if (req !== buscaRef.current) return
      setJobOpcoes(((data ?? []) as { id: string; titulo: string }[]).map((x) => ({ id: x.id, rotulo: x.titulo })))
    }, 220)
    return () => clearTimeout(t)
  }, [jobBusca, companyId, formAberto])

  // posição-padrão da nova nota: cascata curta para não empilhar tudo no canto
  function proximaPos(): { x: number; y: number } {
    const i = notas.length % 8
    return { x: 24 + i * 26, y: 24 + i * 26 }
  }

  function abrirNovo() {
    const p = proximaPos()
    setForm({ ...formVazio, pos_x: p.x, pos_y: p.y }); setJobBusca(''); setErroForm(null); setAviso(null); setFormAberto(true); void carregarClientes()
  }
  function abrirEdicao(n: Nota) {
    setErroForm(null); setAviso(null); setFormAberto(true); void carregarClientes()
    setJobBusca(n.job_titulo ?? '')
    setForm({ id: n.id, texto: n.texto, cor: n.cor, cliente_id: n.cliente_id ?? '', job_id: n.job_id ?? '', job_rotulo: n.job_titulo ?? '', pos_x: num(n.pos_x), pos_y: num(n.pos_y) })
  }

  async function salvar() {
    if (!companyId) return
    if (!form.texto.trim()) { setErroForm('Escreva a ideia da nota.'); return }
    setSalvando(true); setErroForm(null)
    const { data, error } = await supabase.rpc('fn_agency_whiteboard_salvar', {
      p_company_id: companyId,
      p_texto: form.texto.trim(),
      p_cor: form.cor,
      p_pos_x: Math.round(form.pos_x),
      p_pos_y: Math.round(form.pos_y),
      p_cliente_id: form.cliente_id || null,
      p_job_id: form.job_id || null,
      p_id: form.id,
    })
    setSalvando(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErroForm(mensagemErro(error, r?.erro)); return }
    setFormAberto(false); void carregar()
  }

  async function virarTarefa(n: Nota) {
    if (n.virou_tarefa) return
    setErro(null); setAviso(null)
    const { data, error } = await supabase.rpc('fn_agency_whiteboard_virar_tarefa', { p_nota_id: n.id, p_job_id: null })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(mensagemErro(error, r?.erro)); return }
    setAviso('Pronto: a ideia virou uma tarefa do job.')
    void carregar()
  }

  async function confirmarExclusao() {
    if (!excluir) return
    setExcluindo(true)
    const { data, error } = await supabase.rpc('fn_agency_whiteboard_excluir', { p_id: excluir.id, p_motivo: null })
    setExcluindo(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(mensagemErro(error, r?.erro)); setExcluir(null); return }
    setExcluir(null); void carregar()
  }

  // ---- arrasto (pointer) ----
  function aoApontarBaixo(e: ReactPointerEvent<HTMLDivElement>, n: Nota) {
    if ((e.target as HTMLElement).closest('[data-noarrasto]')) return // botões não iniciam arrasto
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = { nota: n, offX: e.clientX - num(n.pos_x), offY: e.clientY - num(n.pos_y), lastX: num(n.pos_x), lastY: num(n.pos_y), moveu: false }
    setArrastandoId(n.id)
  }
  function aoApontarMover(e: ReactPointerEvent<HTMLDivElement>) {
    const d = dragRef.current
    if (!d) return
    const x = Math.max(0, e.clientX - d.offX)
    const y = Math.max(0, e.clientY - d.offY)
    d.lastX = x; d.lastY = y; d.moveu = true
    setNotas((prev: Nota[]) => prev.map((x0: Nota) => (x0.id === d.nota.id ? { ...x0, pos_x: x, pos_y: y } : x0)))
  }
  async function aoApontarCima(e: ReactPointerEvent<HTMLDivElement>) {
    const d = dragRef.current
    if (!d) return
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* já liberado */ }
    dragRef.current = null; setArrastandoId(null)
    if (!d.moveu) return
    const { nota, lastX, lastY } = d
    const { data, error } = await supabase.rpc('fn_agency_whiteboard_salvar', {
      p_company_id: companyId,
      p_texto: nota.texto,
      p_cor: nota.cor,
      p_pos_x: Math.round(lastX),
      p_pos_y: Math.round(lastY),
      p_cliente_id: nota.cliente_id,
      p_job_id: nota.job_id,
      p_id: nota.id,
    })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(mensagemErro(error, r?.erro)); void carregar() } // falhou: recarrega a posição salva
  }

  const colunas: ColunaTabela<Nota>[] = [
    { chave: 'texto', titulo: 'Ideia', ajudaChave: 'pm.quadro.texto', render: (n) => (n.texto.length > 90 ? `${n.texto.slice(0, 90)}…` : n.texto) },
    { chave: 'cor', titulo: 'Cor', ajudaChave: 'pm.quadro.cor', render: (n) => corRotulo(n.cor) },
    { chave: 'cliente', titulo: 'Cliente', ajudaChave: 'pm.quadro.cliente', render: (n) => n.cliente_nome ?? '—' },
    { chave: 'job', titulo: 'Job', ajudaChave: 'pm.quadro.job', render: (n) => n.job_titulo ?? '—' },
    { chave: 'estado', titulo: 'Virou tarefa', ajudaChave: 'pm.quadro.acao_virar_tarefa', render: (n) => (n.virou_tarefa ? 'Sim' : '—') },
    { chave: 'atualizado', titulo: 'Atualizada em', alinhar: 'fim', render: (n) => dataHoraBr(n.atualizado_em) },
  ]

  const abaBtn = (v: Vista): CSSProperties => ({
    ...botaoBase, height: 34, padding: '0 12px', fontWeight: 600,
    background: vista === v ? 'var(--ps-destaque)' : SUPERF,
    color: vista === v ? 'var(--ps-destaque-contraste)' : TEXTO,
    border: vista === v ? 'none' : `1px solid ${BORDA}`,
  })

  if (!companyId) {
    return (
      <EstadoVazio
        icone={<StickyNote size={28} strokeWidth={1.5} />}
        titulo="Escolha uma empresa"
        descricao="Selecione uma única agência no topo para ver e usar o quadro branco."
      />
    )
  }

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }} role="tablist" aria-label="Como ver o quadro">
          <button type="button" style={abaBtn('quadro')} aria-pressed={vista === 'quadro'} onClick={() => setVista('quadro')}>
            <LayoutGrid size={15} strokeWidth={1.75} /> Quadro
          </button>
          <button type="button" style={abaBtn('lista')} aria-pressed={vista === 'lista'} onClick={() => setVista('lista')}>
            <List size={15} strokeWidth={1.75} /> Lista
          </button>
          {vista === 'quadro' ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: TEXTM, fontSize: 'var(--ps-fs-sm, 14px)', marginLeft: 4 }}>
              <Move size={14} strokeWidth={1.75} /> arraste para mover
              <AjudaCampo chave="pm.quadro.acao_salvar" rota="/dashboard/pm/conhecimento" testid="quadro-mover" />
            </span>
          ) : null}
        </div>
        <button type="button" style={botaoPrimario} onClick={abrirNovo}>
          <Plus size={16} strokeWidth={2} /> Nova ideia
        </button>
      </div>

      {aviso ? (
        <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-verde)', marginBottom: 10 }}>{aviso}</div>
      ) : null}

      {loading ? (
        <Esqueleto linhas={5} />
      ) : erro ? (
        <ErroAmigavel descricao="Não foi possível carregar o quadro branco agora. Tente de novo em instantes." />
      ) : notas.length === 0 ? (
        <EstadoVazio
          icone={<StickyNote size={28} strokeWidth={1.5} />}
          titulo="O quadro está vazio"
          descricao="Jogue a primeira ideia no quadro. Quando ela amadurecer, vire uma tarefa do job com um toque — sem redigitar."
          acao={<button type="button" style={botaoPrimario} onClick={abrirNovo}><Plus size={16} strokeWidth={2} /> Nova ideia</button>}
        />
      ) : vista === 'lista' ? (
        <TabelaPremium
          colunas={colunas}
          linhas={notas}
          chaveLinha={(n) => n.id}
          acoesPrimarias={[
            { rotulo: 'Virar tarefa', icone: <CheckSquare size={15} strokeWidth={1.75} />, oculta: (n) => n.virou_tarefa, onClick: (n) => void virarTarefa(n) },
            { rotulo: 'Editar', icone: <Pencil size={15} strokeWidth={1.75} />, onClick: (n) => abrirEdicao(n) },
          ]}
          acoesSecundarias={[
            { rotulo: 'Excluir', icone: <Trash2 size={15} strokeWidth={1.75} />, destrutiva: true, onClick: (n) => setExcluir(n) },
          ]}
        />
      ) : (
        <div
          style={{
            position: 'relative', overflow: 'auto', width: '100%', height: '68vh', minHeight: 420,
            border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao, 12px)',
            background: `color-mix(in srgb, var(--ps-estrutura) 3%, var(--ps-fundo))`,
            touchAction: 'none',
          }}
        >
          <div style={{ position: 'relative', width: 2400, height: 1600 }}>
            {notas.map((n) => {
              const tok = corToken(n.cor)
              const arrastando = arrastandoId === n.id
              return (
                <div
                  key={n.id}
                  onPointerDown={(e) => aoApontarBaixo(e, n)}
                  onPointerMove={aoApontarMover}
                  onPointerUp={aoApontarCima}
                  style={{
                    position: 'absolute', left: num(n.pos_x), top: num(n.pos_y), width: 224,
                    background: `color-mix(in srgb, ${tok} 12%, var(--ps-superficie))`,
                    border: `1px solid ${BORDA}`, borderLeft: `4px solid ${tok}`,
                    borderRadius: 'var(--ps-raio-cartao, 12px)',
                    boxShadow: arrastando ? 'var(--ps-sombra)' : 'none',
                    padding: 12, cursor: arrastando ? 'grabbing' : 'grab', userSelect: 'none',
                    zIndex: arrastando ? 5 : 1,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
                      <span style={{ width: 10, height: 10, borderRadius: 999, background: tok, display: 'inline-block' }} aria-hidden />
                      {corRotulo(n.cor)}
                    </span>
                    {n.virou_tarefa ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-verde)' }}>
                        <CheckSquare size={13} strokeWidth={2} /> tarefa
                      </span>
                    ) : null}
                  </div>

                  <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO, lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 120, overflow: 'hidden' }}>
                    {n.texto.length > 180 ? `${n.texto.slice(0, 180)}…` : n.texto}
                  </div>

                  {(n.cliente_nome || n.job_titulo) ? (
                    <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {n.cliente_nome ? <span style={chip}>{n.cliente_nome}</span> : null}
                      {n.job_titulo ? <span style={chip}>{n.job_titulo}</span> : null}
                    </div>
                  ) : null}

                  <div data-noarrasto style={{ marginTop: 10, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {!n.virou_tarefa ? (
                      <button type="button" title="Virar tarefa" style={botaoNota} onClick={() => void virarTarefa(n)}>
                        <CheckSquare size={14} strokeWidth={1.75} /> Virar tarefa
                      </button>
                    ) : null}
                    <button type="button" title="Editar" style={botaoNotaIcone} onClick={() => abrirEdicao(n)} aria-label="Editar nota">
                      <Pencil size={14} strokeWidth={1.75} />
                    </button>
                    <button type="button" title="Excluir" style={{ ...botaoNotaIcone, color: 'var(--ps-vermelho)' }} onClick={() => setExcluir(n)} aria-label="Excluir nota">
                      <Trash2 size={14} strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      <FormularioLateral
        aberto={formAberto}
        aoFechar={() => setFormAberto(false)}
        titulo={form.id ? 'Editar ideia' : 'Nova ideia'}
        subtitulo="Nota do quadro branco, ligada ao cliente e/ou ao job"
        ajudaChave="pm.quadro.texto"
        rodape={
          <>
            <button type="button" style={botaoSecundario} onClick={() => setFormAberto(false)}>Cancelar</button>
            <button type="button" style={botaoPrimario} onClick={() => void salvar()} disabled={salvando}>
              {salvando ? 'Salvando…' : 'Salvar nota'}
            </button>
          </>
        }
      >
        {erroForm ? (
          <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-vermelho)' }}>{erroForm}</div>
        ) : null}

        <Campo rotulo="Texto da ideia" chave="pm.quadro.texto" obrigatorio>
          <textarea
            style={{ ...inp, height: 'auto', minHeight: 120, padding: '10px', lineHeight: 1.5, resize: 'vertical' }}
            value={form.texto}
            onChange={(e) => setForm({ ...form, texto: e.target.value })}
            placeholder="Ex.: Testar carrossel no formato 4x5 para a campanha de verão."
            maxLength={2000}
          />
        </Campo>

        <Campo rotulo="Cor da nota" chave="pm.quadro.cor">
          <select style={inp} value={form.cor} onChange={(e) => setForm({ ...form, cor: e.target.value })}>
            {CORES.map((c) => <option key={c.id} value={c.id}>{c.rotulo}</option>)}
          </select>
        </Campo>

        <Campo rotulo="Cliente" chave="pm.quadro.cliente">
          <select style={inp} value={form.cliente_id} onChange={(e) => setForm({ ...form, cliente_id: e.target.value })}>
            <option value="">— sem cliente —</option>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.rotulo}</option>)}
          </select>
        </Campo>

        <Campo rotulo="Job" chave="pm.quadro.job">
          {form.job_id ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' }}>
              <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO }}>{form.job_rotulo || 'Job selecionado'}</span>
              <button type="button" style={{ ...botaoSecundario, height: 32, padding: '0 10px' }} onClick={() => { setForm({ ...form, job_id: '', job_rotulo: '' }); setJobBusca('') }}>
                Trocar
              </button>
            </div>
          ) : (
            <>
              <input style={inp} value={jobBusca} onChange={(e) => setJobBusca(e.target.value)} placeholder="Busque o job pelo título (opcional)" />
              {jobBusca.trim() ? (
                jobOpcoes.length === 0 ? (
                  <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, padding: '6px 2px' }}>Nenhum job encontrado com esse título.</div>
                ) : (
                  <div style={{ marginTop: 6, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao, 8px)', overflow: 'hidden' }}>
                    {jobOpcoes.map((j) => (
                      <button
                        key={j.id}
                        type="button"
                        onClick={() => { setForm({ ...form, job_id: j.id, job_rotulo: j.rotulo }) }}
                        style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', background: SUPERF, color: TEXTO, border: 'none', borderBottom: `1px solid ${BORDA}`, cursor: 'pointer', fontSize: 'var(--ps-fs-sm, 14px)' }}
                      >
                        {j.rotulo}
                      </button>
                    ))}
                  </div>
                )
              ) : null}
              <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, marginTop: 6 }}>
                Ligue a nota a um job para poder transformá-la em tarefa depois.
              </div>
            </>
          )}
        </Campo>
      </FormularioLateral>

      <Modal
        open={!!excluir}
        onClose={() => setExcluir(null)}
        title="Excluir nota do quadro"
        subtitle={excluir ? (excluir.texto.length > 60 ? `${excluir.texto.slice(0, 60)}…` : excluir.texto) : undefined}
        footer={
          <>
            <button type="button" style={botaoSecundario} onClick={() => setExcluir(null)}>Cancelar</button>
            <button type="button" style={{ ...botaoPrimario, background: 'var(--ps-vermelho)' }} onClick={() => void confirmarExclusao()} disabled={excluindo}>
              {excluindo ? 'Excluindo…' : 'Excluir'}
            </button>
          </>
        }
      >
        <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO, margin: 0 }}>
          A exclusão é rastreável: a nota sai do quadro, mas o histórico fica guardado (quem removeu e quando). Deseja continuar?
        </p>
      </Modal>
    </>
  )
}

const chip: CSSProperties = {
  fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, background: `color-mix(in srgb, var(--ps-estrutura) 6%, var(--ps-superficie))`,
  border: `1px solid ${BORDA}`, borderRadius: 999, padding: '2px 8px', maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
}
const botaoNota: CSSProperties = {
  height: 30, padding: '0 10px', borderRadius: 'var(--ps-raio-botao, 8px)', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600,
  display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer', background: SUPERF, color: TEXTO, border: `1px solid ${BORDA}`,
}
const botaoNotaIcone: CSSProperties = {
  height: 30, width: 30, borderRadius: 'var(--ps-raio-botao, 8px)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  cursor: 'pointer', background: SUPERF, color: TEXTO, border: `1px solid ${BORDA}`,
}
