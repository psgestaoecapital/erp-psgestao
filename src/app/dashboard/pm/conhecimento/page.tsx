'use client'
// P&M · Tela 127 · Conhecimento e brainstorming (req d4e7f691)
//   "ref. mercado: Documentos e wiki colaborativos ligados ao cliente/job."
// FRONT da fundação do banco entregue na #7475: a agência escreve páginas de conhecimento (doc/wiki) e pode
// amarrar cada página a um cliente e/ou a um job da própria agência. A colaboração vem pelo rastro de quem
// editou por último (atualizado_por). Lê e grava SÓ pelas RPCs com guarda de empresa:
//   fn_agency_wiki_listar / fn_agency_wiki_salvar / fn_agency_wiki_excluir (SECURITY DEFINER, RLS por company_id).
// RD-106: casco PaginaPremium + kit + tokens --ps-* (sem hex/fonte solta e sem emoji como ícone).
// RD-95: "?" em todo campo/ação (chaves pm.conhecimento.* semeadas na #7475).
// RD-98: incluir/editar/excluir visíveis; a exclusão é rastreável (soft-delete).
// CEO 01/12: o aviso de erro diz POR QUE não salvou (campo que falta / limite / regra), via erroAmigavel.
// Escopo por company_id (RD-45): precisa de UMA agência escolhida no topo. Code: auditor_pdca_2.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Plus, Pencil, Trash2, BookOpen } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FormularioLateral, CampoFormulario } from '@/components/comum/FormularioLateral'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio, ErroAmigavel, Esqueleto } from '@/components/comum/EstadosTela'
import Modal from '@/components/ui/Modal'
import QuadroBranco from './QuadroBranco'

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

// Invólucro de campo com "?" (RD-95): delega ao CampoFormulario do kit, que renderiza rótulo + AjudaCampo pela chave.
function Campo({ rotulo, chave, obrigatorio, children }: { rotulo: string; chave: string; obrigatorio?: boolean; children: ReactNode }) {
  return <CampoFormulario rotulo={rotulo} ajudaChave={chave} obrigatorio={obrigatorio}>{children}</CampoFormulario>
}

type Pagina = {
  id: string; titulo: string
  cliente_id: string | null; cliente_nome: string | null
  job_id: string | null; job_titulo: string | null
  atualizado_em: string | null; atualizado_por: string | null
}
type Opcao = { id: string; rotulo: string }
type FormState = {
  id: string | null; titulo: string; conteudo: string
  cliente_id: string; job_id: string; job_rotulo: string
}
const formVazio: FormState = { id: null, titulo: '', conteudo: '', cliente_id: '', job_id: '', job_rotulo: '' }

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
    case 'titulo_obrigatorio': return 'Informe o título da página.'
    case 'titulo_muito_longo': return 'O título é muito longo (máximo de 160 caracteres).'
    case 'conteudo_muito_longo': return 'O conteúdo passou do limite (máximo de 200.000 caracteres).'
    case 'cliente_invalido': return 'O cliente escolhido não é desta agência.'
    case 'job_invalido': return 'O job escolhido não é desta agência.'
    case 'pagina_nao_encontrada': return 'Esta página não foi encontrada (pode já ter sido excluída).'
    case 'sem_acesso': return 'Você não tem acesso a esta empresa.'
    default: return erroAmigavel(error, 'Não foi possível salvar agora. Confira os dados e tente de novo.')
  }
}

export default function ConhecimentoPage() {
  const { companyIds } = useCompanyIds()
  const companyId = companyIds.length === 1 ? companyIds[0] : null
  const key = useMemo(() => companyId ?? '', [companyId])

  const [paginas, setPaginas] = useState<Pagina[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const [formAberto, setFormAberto] = useState(false)
  const [form, setForm] = useState<FormState>(formVazio)
  const [salvando, setSalvando] = useState(false)
  const [erroForm, setErroForm] = useState<string | null>(null)

  const [clientes, setClientes] = useState<Opcao[]>([])
  // jobs são muitos (20k+): busca por digitação em vez de carregar tudo.
  const [jobBusca, setJobBusca] = useState('')
  const [jobOpcoes, setJobOpcoes] = useState<Opcao[]>([])
  const buscaRef = useRef(0)

  const [excluir, setExcluir] = useState<Pagina | null>(null)
  const [excluindo, setExcluindo] = useState(false)

  // Tela 127 reúne dois blocos do requisito do blueprint: a wiki (d4e7f691) e o quadro branco (16ef3723).
  const [aba, setAba] = useState<'wiki' | 'quadro'>('wiki')

  async function carregar() {
    if (!companyId) { setLoading(false); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_agency_wiki_listar', { p_company_id: companyId })
    if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar as páginas de conhecimento. Tente de novo.')); setLoading(false); return }
    const d = data as { ok?: boolean; paginas?: Pagina[] } | null
    setPaginas((d?.paginas ?? []) as Pagina[]); setLoading(false)
  }
  useEffect(() => { void carregar() /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [key])

  async function carregarClientes() {
    if (!companyId) return
    const { data } = await supabase.from('agency_clientes').select('id,nome').eq('company_id', companyId).is('excluido_em', null).order('nome')
    setClientes(((data ?? []) as { id: string; nome: string }[]).map((x) => ({ id: x.id, rotulo: x.nome })))
  }

  // busca de job por título (ilike, limitada) — vínculo opcional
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
    setForm(formVazio); setJobBusca(''); setErroForm(null); setFormAberto(true); void carregarClientes()
  }
  async function abrirEdicao(p: Pagina) {
    setErroForm(null); setFormAberto(true); void carregarClientes()
    setJobBusca(p.job_titulo ?? '')
    // a listagem não traz o conteúdo (campo grande); busca a página completa para editar.
    const { data } = await supabase.from('agency_wiki_pagina').select('conteudo').eq('id', p.id).maybeSingle()
    const conteudo = (data as { conteudo?: string } | null)?.conteudo ?? ''
    setForm({ id: p.id, titulo: p.titulo, conteudo, cliente_id: p.cliente_id ?? '', job_id: p.job_id ?? '', job_rotulo: p.job_titulo ?? '' })
  }

  async function salvar() {
    if (!companyId) return
    if (!form.titulo.trim()) { setErroForm('Informe o título da página.'); return }
    setSalvando(true); setErroForm(null)
    const { data, error } = await supabase.rpc('fn_agency_wiki_salvar', {
      p_company_id: companyId,
      p_titulo: form.titulo.trim(),
      p_conteudo: form.conteudo,
      p_cliente_id: form.cliente_id || null,
      p_job_id: form.job_id || null,
      p_id: form.id,
    })
    setSalvando(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErroForm(mensagemErro(error, r?.erro)); return }
    setFormAberto(false); void carregar()
  }

  async function confirmarExclusao() {
    if (!excluir) return
    setExcluindo(true)
    const { data, error } = await supabase.rpc('fn_agency_wiki_excluir', { p_id: excluir.id, p_motivo: null })
    setExcluindo(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(mensagemErro(error, r?.erro)); setExcluir(null); return }
    setExcluir(null); void carregar()
  }

  const colunas: ColunaTabela<Pagina>[] = [
    { chave: 'titulo', titulo: 'Página', ajudaChave: 'pm.conhecimento.titulo', render: (p) => p.titulo },
    { chave: 'cliente', titulo: 'Cliente', ajudaChave: 'pm.conhecimento.cliente', render: (p) => p.cliente_nome ?? '—' },
    { chave: 'job', titulo: 'Job', ajudaChave: 'pm.conhecimento.job', render: (p) => p.job_titulo ?? '—' },
    { chave: 'atualizado', titulo: 'Atualizada em', ajudaChave: 'pm.conhecimento.atualizado', alinhar: 'fim', render: (p) => dataHoraBr(p.atualizado_em) },
  ]

  const acaoPrincipal = aba === 'wiki' ? (
    <button type="button" style={botaoPrimario} onClick={abrirNovo} disabled={!companyId}>
      <Plus size={16} strokeWidth={2} /> Nova página
    </button>
  ) : undefined

  const abaBotao = (id: 'wiki' | 'quadro'): CSSProperties => ({
    ...botaoBase,
    background: aba === id ? 'var(--ps-destaque)' : SUPERF,
    color: aba === id ? 'var(--ps-destaque-contraste)' : TEXTO,
    border: aba === id ? 'none' : `1px solid ${BORDA}`,
  })

  return (
    <PaginaPremium
      titulo="Conhecimento"
      subtitulo="P&M · documentos e wiki ligados ao cliente/job"
      ajudaChave="pm.conhecimento.titulo"
      acaoPrincipal={acaoPrincipal}
    >
      <div role="tablist" aria-label="Seções do Conhecimento" style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <button type="button" role="tab" aria-selected={aba === 'wiki'} style={abaBotao('wiki')} onClick={() => setAba('wiki')}>
          Wiki e documentos
        </button>
        <button type="button" role="tab" aria-selected={aba === 'quadro'} style={abaBotao('quadro')} onClick={() => setAba('quadro')}>
          Quadro branco
        </button>
      </div>

      {aba === 'quadro' ? (
        <QuadroBranco companyId={companyId} />
      ) : !companyId ? (
        <EstadoVazio
          icone={<BookOpen size={28} strokeWidth={1.5} />}
          titulo="Escolha uma empresa"
          descricao="Selecione uma única agência no topo para ver e escrever as páginas de conhecimento."
        />
      ) : loading ? (
        <Esqueleto linhas={5} />
      ) : erro ? (
        <ErroAmigavel descricao="Não foi possível carregar as páginas agora. Tente de novo em instantes." />
      ) : paginas.length === 0 ? (
        <EstadoVazio
          icone={<BookOpen size={28} strokeWidth={1.5} />}
          titulo="Nenhuma página de conhecimento ainda"
          descricao="Crie a primeira página para guardar guias, padrões da marca e decisões num lugar só, ligados ao cliente ou ao job."
          acao={<button type="button" style={botaoPrimario} onClick={abrirNovo}><Plus size={16} strokeWidth={2} /> Nova página</button>}
        />
      ) : (
        <TabelaPremium
          colunas={colunas}
          linhas={paginas}
          chaveLinha={(p) => p.id}
          acoesPrimarias={[
            { rotulo: 'Editar', icone: <Pencil size={15} strokeWidth={1.75} />, onClick: (p) => void abrirEdicao(p) },
            { rotulo: 'Excluir', icone: <Trash2 size={15} strokeWidth={1.75} />, destrutiva: true, onClick: (p) => setExcluir(p) },
          ]}
        />
      )}

      <FormularioLateral
        aberto={formAberto}
        aoFechar={() => setFormAberto(false)}
        titulo={form.id ? 'Editar página' : 'Nova página'}
        subtitulo="Documento/wiki da agência, ligado ao cliente e/ou ao job"
        ajudaChave="pm.conhecimento.titulo"
        rodape={
          <>
            <button type="button" style={botaoSecundario} onClick={() => setFormAberto(false)}>Cancelar</button>
            <button type="button" style={botaoPrimario} onClick={() => void salvar()} disabled={salvando}>
              {salvando ? 'Salvando…' : 'Salvar página'}
            </button>
          </>
        }
      >
        {erroForm ? (
          <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-vermelho)' }}>{erroForm}</div>
        ) : null}

        <Campo rotulo="Título da página" chave="pm.conhecimento.titulo" obrigatorio>
          <input style={inp} value={form.titulo} onChange={(e) => setForm({ ...form, titulo: e.target.value })} placeholder="Ex.: Guia de tom de voz da Marca X" maxLength={160} />
        </Campo>

        <Campo rotulo="Conteúdo" chave="pm.conhecimento.conteudo">
          <textarea
            style={{ ...inp, height: 'auto', minHeight: 220, padding: '10px', lineHeight: 1.5, resize: 'vertical' }}
            value={form.conteudo}
            onChange={(e) => setForm({ ...form, conteudo: e.target.value })}
            placeholder="Anotações, decisões, padrões, links e tudo que o time precisa saber."
          />
        </Campo>

        <Campo rotulo="Cliente" chave="pm.conhecimento.cliente">
          <select style={inp} value={form.cliente_id} onChange={(e) => setForm({ ...form, cliente_id: e.target.value })}>
            <option value="">— sem cliente —</option>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.rotulo}</option>)}
          </select>
        </Campo>

        <Campo rotulo="Job" chave="pm.conhecimento.job">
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
            </>
          )}
        </Campo>
      </FormularioLateral>

      <Modal
        open={!!excluir}
        onClose={() => setExcluir(null)}
        title="Excluir página de conhecimento"
        subtitle={excluir ? excluir.titulo : undefined}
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
          A exclusão é rastreável: a página sai da lista, mas o histórico fica guardado (quem removeu e quando). Deseja continuar?
        </p>
      </Modal>
    </PaginaPremium>
  )
}
