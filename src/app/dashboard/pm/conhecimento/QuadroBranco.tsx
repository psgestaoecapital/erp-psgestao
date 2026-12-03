'use client'
// P&M · Tela 127 · Conhecimento › QUADRO BRANCO (req 16ef3723)
//   "ref. mercado: Quadro branco (whiteboard) infinito onde a ideia vira tarefa."
// FRONT · fatia 1: o time joga ideias (notas) no quadro, liga cada uma a um cliente e/ou job da própria agência,
// e transforma a ideia madura em TAREFA do job com um toque. Lê e grava SÓ pelas RPCs com guarda de empresa
// (SECURITY DEFINER, RLS por company_id) entregues na #7577:
//   fn_agency_whiteboard_listar / fn_agency_whiteboard_salvar / fn_agency_whiteboard_virar_tarefa / fn_agency_whiteboard_excluir
// O canvas infinito com arrastar (pos_x/pos_y) é a fatia 2; aqui a lista já é honesta e completa.
// RD-106: tokens --ps-* (sem hex/fonte solta e sem emoji como ícone). RD-95: "?" em todo campo/ação (pm.quadro.*).
// RD-98: incluir/editar/excluir visíveis; a exclusão é rastreável (soft-delete).
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Plus, Pencil, Trash2, StickyNote, CheckSquare } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { FormularioLateral, CampoFormulario } from '@/components/comum/FormularioLateral'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio, ErroAmigavel, Esqueleto } from '@/components/comum/EstadosTela'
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

type Nota = {
  id: string; texto: string; cor: string
  cliente_id: string | null; cliente_nome: string | null
  job_id: string | null; job_titulo: string | null
  tarefa_id: string | null; virou_tarefa: boolean
  atualizado_em: string | null; atualizado_por: string | null
}
type Opcao = { id: string; rotulo: string }
type FormState = { id: string | null; texto: string; cor: string; cliente_id: string; job_id: string; job_rotulo: string }
const formVazio: FormState = { id: null, texto: '', cor: 'amarelo', cliente_id: '', job_id: '', job_rotulo: '' }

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

export default function QuadroBranco({ companyId }: { companyId: string | null }) {
  const key = useMemo(() => companyId ?? '', [companyId])

  const [notas, setNotas] = useState<Nota[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)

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

  async function carregar() {
    if (!companyId) { setLoading(false); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_agency_whiteboard_listar', { p_company_id: companyId })
    if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar o quadro branco. Tente de novo.')); setLoading(false); return }
    const d = data as { ok?: boolean; notas?: Nota[] } | null
    setNotas((d?.notas ?? []) as Nota[]); setLoading(false)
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

  function abrirNovo() {
    setForm(formVazio); setJobBusca(''); setErroForm(null); setAviso(null); setFormAberto(true); void carregarClientes()
  }
  function abrirEdicao(n: Nota) {
    setErroForm(null); setAviso(null); setFormAberto(true); void carregarClientes()
    setJobBusca(n.job_titulo ?? '')
    setForm({ id: n.id, texto: n.texto, cor: n.cor, cliente_id: n.cliente_id ?? '', job_id: n.job_id ?? '', job_rotulo: n.job_titulo ?? '' })
  }

  async function salvar() {
    if (!companyId) return
    if (!form.texto.trim()) { setErroForm('Escreva a ideia da nota.'); return }
    setSalvando(true); setErroForm(null)
    const { data, error } = await supabase.rpc('fn_agency_whiteboard_salvar', {
      p_company_id: companyId,
      p_texto: form.texto.trim(),
      p_cor: form.cor,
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

  const colunas: ColunaTabela<Nota>[] = [
    { chave: 'texto', titulo: 'Ideia', ajudaChave: 'pm.quadro.texto', render: (n) => (n.texto.length > 90 ? `${n.texto.slice(0, 90)}…` : n.texto) },
    { chave: 'cor', titulo: 'Cor', ajudaChave: 'pm.quadro.cor', render: (n) => corRotulo(n.cor) },
    { chave: 'cliente', titulo: 'Cliente', ajudaChave: 'pm.quadro.cliente', render: (n) => n.cliente_nome ?? '—' },
    { chave: 'job', titulo: 'Job', ajudaChave: 'pm.quadro.job', render: (n) => n.job_titulo ?? '—' },
    { chave: 'estado', titulo: 'Virou tarefa', ajudaChave: 'pm.quadro.acao_virar_tarefa', render: (n) => (n.virou_tarefa ? 'Sim' : '—') },
    { chave: 'atualizado', titulo: 'Atualizada em', alinhar: 'fim', render: (n) => dataHoraBr(n.atualizado_em) },
  ]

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
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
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
      ) : (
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
