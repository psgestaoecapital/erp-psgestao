'use client'
// P&M · Catálogo de Serviços — a espinha dorsal que irriga proposta/produção/tempos/comissão.
// CRUD de serviços (recorrente/pontual/pacote) com tempo, preço, área/equipe e entregáveis. RPCs fn_agency_servico_*.
import { useEffect, useState, useCallback, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { Plus, Pencil, Copy, Trash2, X, GripVertical, ListChecks, Settings, ChevronUp, ChevronDown } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { CampoDecimal } from '@/components/comum/CampoDecimal'
import { moedaParaNumero, numeroParaMoeda } from '@/lib/moeda-mascara'
import { erroAmigavel } from '@/lib/erroAmigavel'
// Kit RD-106 (CEO 28/11) — casco, tabela, KPIs e estados do Padrão de Tela PS (tokens --ps-*).
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela, type AcaoLinha } from '@/components/comum/TabelaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'

// RD-106 (CEO 28/11): paleta do chrome vinda do Padrão de Tela PS no banco (tokens --ps-*, publicados pelo
// ThemeApplier a partir de fn_ui_padrao_vigente). Fundo branco é o padrão; semáforo (vermelho) é FIXO.
const ESPRESSO = 'var(--ps-estrutura)', DOURADO = 'var(--ps-destaque)', BORDA = 'var(--ps-borda)', TEXTM = 'var(--ps-texto-suave)', RED = 'var(--ps-vermelho)'
const brl = (n: number | null | undefined) => n == null ? '—' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const TIPOS = [{ v: 'recorrente', l: 'Recorrente' }, { v: 'pontual', l: 'Pontual' }, { v: 'pacote', l: 'Pacote' }]
const MODELOS = [{ v: 'fixo', l: 'Valor fixo' }, { v: 'hora', l: 'Por hora' }, { v: 'pacote', l: 'Pacote' }, { v: 'fee_mensal', l: 'Fee mensal' }]
const tipoLabel = (t: string) => TIPOS.find(x => x.v === t)?.l ?? t

type Equipe = { id: string; nome: string }
type PacoteItem = { servico_item_id: string; quantidade: number; nome?: string }
type Servico = {
  id: string; nome: string; descricao: string | null; tipo: string; area: string | null; modelo_preco: string;
  valor_base: number | null; unidade: string | null; periodicidade: string | null; horas_estimadas: number | null;
  prazo_dias_padrao: number | null; antecedencia_dias?: number | null; entregaveis: string[]; especificacoes: string | null; responsavel_padrao_id: string | null;
  responsavel_nome?: string | null; ativo: boolean; ordem: number; usos: number; pacote_itens: PacoteItem[]
}

async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw error // preserva code/message p/ erroAmigavel na tela
  return data as T
}

type Opcao = { id: string; valor: string; rotulo: string; ordem: number; ativo: boolean }

export default function ServicosPage() {
  const { sel, selInfo } = useCompanyIds()
  const companyId = selInfo.tipo === 'empresa' ? sel : null
  const [servicos, setServicos] = useState<Servico[]>([])
  const [equipe, setEquipe] = useState<Equipe[]>([])
  const [loading, setLoading] = useState(true)
  const [edit, setEdit] = useState<Partial<Servico> | null>(null)
  const [erro, setErro] = useState('')
  // exclusão com confirmação no padrão de UI (RD-106 — sem confirm/alert cru do navegador). RD-98: a RPC
  // fn_agency_servico_excluir desativa quando em uso (rastro preservado) e remove quando nunca usado.
  const [excluindo, setExcluindo] = useState<Servico | null>(null)
  const [erroExcluir, setErroExcluir] = useState('')
  // campos de lista configuráveis (área/unidade/periodicidade) — fn_agency_config_listar
  const [opcoes, setOpcoes] = useState<Record<string, Opcao[]>>({})
  const [gerenciar, setGerenciar] = useState<string | null>(null)
  // etapas-modelo por serviço (P5.1): o job nascerá com estas etapas (tempo medido sem clique)
  const [etapasDe, setEtapasDe] = useState<Servico | null>(null)

  const carregarOpcoes = useCallback(async () => {
    if (!companyId) return
    const listas = ['area_equipe', 'unidade', 'periodicidade']
    const res = await Promise.all(listas.map((l) => supabase.rpc('fn_agency_config_listar', { p_company_id: companyId, p_lista: l })))
    const next: Record<string, Opcao[]> = {}
    listas.forEach((l, i) => { next[l] = ((res[i].data ?? []) as Opcao[]) })
    setOpcoes(next)
  }, [companyId])

  const carregar = useCallback(async () => {
    if (!companyId) { setLoading(false); return }
    setLoading(true)
    try {
      const [r, eq] = await Promise.all([
        rpc<{ servicos: Servico[] }>('fn_agency_servico_listar', { p_company_id: companyId, p_incluir_inativos: true }),
        supabase.from('agency_equipe').select('id,nome').eq('company_id', companyId).eq('ativo', true).order('nome'),
      ])
      setServicos(r.servicos || []); setEquipe((eq.data as Equipe[]) || [])
    } catch (e) { setErro(erroAmigavel(e, 'Não foi possível carregar os serviços. Tente de novo.')) } finally { setLoading(false) }
  }, [companyId])
  useEffect(() => { void carregar() }, [carregar])
  useEffect(() => { void carregarOpcoes() }, [carregarOpcoes])

  const salvar = async () => {
    if (!edit || !companyId) return
    setErro('')
    try {
      const payload: Record<string, unknown> = {
        id: edit.id ?? null, nome: edit.nome ?? '', descricao: edit.descricao ?? '', tipo: edit.tipo ?? 'pontual',
        area: edit.area ?? '', modelo_preco: edit.modelo_preco ?? 'fixo', valor_base: edit.valor_base ?? null,
        unidade: edit.unidade ?? '', periodicidade: edit.periodicidade ?? '', horas_estimadas: edit.horas_estimadas ?? null,
        prazo_dias_padrao: edit.prazo_dias_padrao ?? null, entregaveis: (edit.entregaveis ?? []).filter(Boolean),
        especificacoes: edit.especificacoes ?? '', responsavel_padrao_id: edit.responsavel_padrao_id ?? null, ativo: edit.ativo ?? true,
      }
      if (edit.tipo === 'pacote') payload.pacote_itens = (edit.pacote_itens ?? []).filter(p => p.servico_item_id)
      const salvo = await rpc<{ id: string; antecedencia_dias?: number | null }>('fn_agency_servico_salvar', { p_company_id: companyId, p_payload: payload })
      // Social (03/10): antecedência da peça para o prazo do job gerado pelo post (coluna própria, gravada à parte)
      const antecedencia = edit.antecedencia_dias ?? 2
      if (salvo?.id && salvo.antecedencia_dias !== antecedencia) {
        const { error } = await supabase.from('agency_servico').update({ antecedencia_dias: antecedencia }).eq('id', salvo.id).eq('company_id', companyId)
        if (error) throw error
      }
      setEdit(null); void carregar()
    } catch (e) { setErro(erroAmigavel(e, 'Não foi possível salvar o serviço. Tente de novo.')) }
  }
  // Duplicar (Luzardo #1): abre uma CÓPIA editável no formulário; ao Salvar cria novo registro
  // via fn_agency_servico_salvar (id nulo = insert), pronto pra ajustar os pequenos pontos.
  // Obs. (RD-51): a RPC fn_projetos_duplicar_servico citada no SPEC atua em projetos_servicos
  // (catálogo de engenharia), tabela diferente deste catálogo de agência (agency_servico).
  const duplicar = (s: Servico) => { setErro(''); setEdit({ ...s, id: undefined, nome: `Cópia de ${s.nome}` }) }
  const confirmarExcluir = async () => {
    if (!excluindo) return
    setErroExcluir('')
    try {
      await rpc('fn_agency_servico_excluir', { p_company_id: companyId, p_id: excluindo.id })
      setExcluindo(null); void carregar()
    } catch (e) { setErroExcluir(erroAmigavel(e, 'Não foi possível excluir o serviço. Tente de novo.')) }
  }

  const ativos = servicos.filter((s) => s.ativo).length

  const colunas: ColunaTabela<Servico>[] = [
    {
      chave: 'nome', titulo: 'Serviço', ajudaChave: 'pm.servico.nome', larguraMin: 220,
      render: (s) => (
        <span style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)', opacity: s.ativo ? 1 : 0.6 }}>
          <span style={{ fontWeight: 600 }}>{s.nome}</span>
          {(s.area || s.entregaveis?.length > 0) ? (
            <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }}>
              {[s.area, s.entregaveis?.length ? `${s.entregaveis.length} entregável(is)` : null].filter(Boolean).join(' · ')}
            </span>
          ) : null}
        </span>
      ),
    },
    { chave: 'tipo', titulo: 'Tipo de entrega', ajudaChave: 'pm.servico.tipo', render: (s) => tipoLabel(s.tipo) },
    {
      chave: 'horas', titulo: 'Horas padrão', ajudaChave: 'pm.servico.horas', alinhar: 'fim',
      render: (s) => (s.horas_estimadas ? `${s.horas_estimadas}h` : '—'),
    },
    {
      chave: 'preco', titulo: 'Preço', ajudaChave: 'pm.servico.valor_base', alinhar: 'fim',
      render: (s) => (
        <span>
          {brl(s.valor_base)}
          {s.unidade ? <span style={{ color: 'var(--ps-texto-suave)' }}>{`/${s.unidade}`}</span> : null}
        </span>
      ),
    },
    {
      chave: 'ativo', titulo: 'Ativo', ajudaChave: 'pm.servico.ativo', alinhar: 'centro',
      render: (s) => (
        <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: s.ativo ? 'var(--ps-verde)' : 'var(--ps-texto-suave)' }}>
          {s.ativo ? 'Ativo' : 'Inativo'}
        </span>
      ),
    },
  ]

  const acoesPrimarias: AcaoLinha<Servico>[] = [
    { rotulo: 'Editar', icone: <Pencil size={15} strokeWidth={1.75} aria-hidden />, onClick: (s) => setEdit({ ...s }) },
  ]
  const acoesSecundarias: AcaoLinha<Servico>[] = [
    { rotulo: 'Etapas do serviço', icone: <ListChecks size={15} strokeWidth={1.75} aria-hidden />, onClick: (s) => setEtapasDe(s) },
    { rotulo: 'Duplicar', icone: <Copy size={15} strokeWidth={1.75} aria-hidden />, onClick: (s) => duplicar(s) },
    { rotulo: 'Excluir', icone: <Trash2 size={15} strokeWidth={1.75} aria-hidden />, destrutiva: true, onClick: (s) => { setErroExcluir(''); setExcluindo(s) } },
  ]

  return (
    <PaginaPremium
      titulo="Catálogo de Serviços"
      subtitulo="Recorrentes · pontuais · pacotes — irriga proposta, produção e comissão"
      ajudaChave="pm.servico.lista"
      acaoPrincipal={companyId ? (
        <Btn onClick={() => setEdit({ tipo: 'pontual', modelo_preco: 'fixo', ativo: true, entregaveis: [], pacote_itens: [] })}><Plus size={15} strokeWidth={1.75} aria-hidden /> Novo serviço</Btn>
      ) : undefined}
    >
      {!companyId ? (
        <EstadoVazio titulo="Selecione uma empresa" descricao="O catálogo de serviços é por empresa. Escolha uma empresa específica no topo." icone={<ListChecks size={28} strokeWidth={1.75} />} />
      ) : (
        <>
          <FaixaKpi
            carregando={loading}
            itens={[
              { rotulo: 'Serviços ativos', valor: ativos, apoio: 'aparecem na proposta', ajudaChave: 'pm.servico.lista' },
              { rotulo: 'Total no catálogo', valor: servicos.length, ajudaChave: 'pm.servico.lista' },
            ]}
          />
          {/* tela 102 · req ae10a2b0 — fronteira P&M × GE no item de serviço: a tela diz o que é
              produção da P&M (tempo, equipe, entregáveis) e o que vira dinheiro na GE (faturamento ao
              cliente, títulos a receber e comissão). Não mexe em como o dinheiro se move. */}
          <div style={{ marginBottom: 'var(--ps-space-4, 16px)', border: `1px solid ${BORDA}`, borderLeft: `3px solid ${DOURADO}`, borderRadius: 'var(--ps-raio-cartao, 12px)', background: 'var(--ps-superficie)', padding: '10px 12px' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: 'var(--ps-texto)', marginBottom: 2 }}>
              Produção na P&M, faturamento na GE<AjudaCampo chave="pm.servico.fronteira_ge" />
            </div>
            <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>
              Este catálogo descreve o <strong>serviço de produção</strong>: tempo, equipe, entregáveis e etapas que o job herda. O <strong>valor base</strong> aqui é a referência de preço para montar a proposta — o <strong>faturamento ao cliente</strong>, os <strong>títulos a receber</strong> e a <strong>comissão</strong> ficam na GE. Editar o serviço não gera nem altera nenhum lançamento financeiro.
            </div>
          </div>
          <TabelaPremium<Servico>
            colunas={colunas}
            linhas={servicos}
            chaveLinha={(s) => s.id}
            acoesPrimarias={acoesPrimarias}
            acoesSecundarias={acoesSecundarias}
            carregando={loading}
            vazio={<EstadoVazio titulo="Nenhum serviço cadastrado" descricao="Cadastre o primeiro serviço (ex.: Social Mensal, Vídeo institucional). O catálogo irriga proposta, produção e comissão — sem redigitar." icone={<ListChecks size={28} strokeWidth={1.75} />} acao={<Btn onClick={() => setEdit({ tipo: 'pontual', modelo_preco: 'fixo', ativo: true, entregaveis: [], pacote_itens: [] })}><Plus size={15} strokeWidth={1.75} aria-hidden /> Novo serviço</Btn>} />}
          />
        </>
      )}

      {edit && <FormServico edit={edit} setEdit={setEdit} equipe={equipe} servicos={servicos} onSalvar={salvar} erro={erro} opcoes={opcoes} onGerenciar={setGerenciar} />}
      {gerenciar && companyId && (
        <ConfigOpcoesModal companyId={companyId} lista={gerenciar} servicos={servicos}
          onClose={() => setGerenciar(null)} onChange={() => void carregarOpcoes()} />
      )}
      {etapasDe && companyId && (
        <EtapasServicoModal companyId={companyId} servico={etapasDe} onClose={() => setEtapasDe(null)} />
      )}
      {excluindo && (
        <Modal titulo="Excluir serviço" onClose={() => setExcluindo(null)}>
          <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto)', marginBottom: 'var(--ps-space-2, 8px)' }}>
            Excluir <strong>{excluindo.nome}</strong>?
            {excluindo.usos > 0 ? ' Como está em uso, o serviço será desativado (fica no histórico), não apagado.' : ''}
          </p>
          {erroExcluir ? <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-vermelho)', marginBottom: 'var(--ps-space-2, 8px)' }}>{erroExcluir}</p> : null}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2, 8px)', marginTop: 'var(--ps-space-3, 12px)' }}>
            <button onClick={() => setExcluindo(null)} style={btnSec}>Cancelar</button>
            <button
              onClick={() => void confirmarExcluir()}
              style={{ border: 'none', background: 'var(--ps-vermelho)', color: 'var(--ps-superficie)', borderRadius: 'var(--ps-raio-botao, 8px)', padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, cursor: 'pointer' }}
            >
              {excluindo.usos > 0 ? 'Desativar' : 'Excluir'}
            </button>
          </div>
        </Modal>
      )}
    </PaginaPremium>
  )
}

function FormServico({ edit, setEdit, equipe, servicos, onSalvar, erro, opcoes, onGerenciar }: {
  edit: Partial<Servico>; setEdit: (s: Partial<Servico> | null) => void; equipe: Equipe[]; servicos: Servico[]; onSalvar: () => void; erro: string
  opcoes: Record<string, Opcao[]>; onGerenciar: (lista: string) => void
}) {
  const [novoEntreg, setNovoEntreg] = useState('')
  const entregaveis = edit.entregaveis ?? []
  const pacoteItens = edit.pacote_itens ?? []
  const addEntreg = () => { if (!novoEntreg.trim()) return; setEdit({ ...edit, entregaveis: [...entregaveis, novoEntreg.trim()] }); setNovoEntreg('') }
  const rmEntreg = (i: number) => setEdit({ ...edit, entregaveis: entregaveis.filter((_, x) => x !== i) })
  const addPacoteItem = () => setEdit({ ...edit, pacote_itens: [...pacoteItens, { servico_item_id: '', quantidade: 1 }] })
  const setPacoteItem = (i: number, patch: Partial<PacoteItem>) => setEdit({ ...edit, pacote_itens: pacoteItens.map((p, x) => x === i ? { ...p, ...patch } : p) })
  const rmPacoteItem = (i: number) => setEdit({ ...edit, pacote_itens: pacoteItens.filter((_, x) => x !== i) })

  return (
    <Modal titulo={edit.id ? 'Editar serviço' : 'Novo serviço'} onClose={() => setEdit(null)}>
      <Campo label="Nome *" ajuda="pm.servico.nome"><input style={inp} value={edit.nome ?? ''} onChange={e => setEdit({ ...edit, nome: e.target.value })} placeholder="Ex.: Social Mensal" /></Campo>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Campo label="Tipo" ajuda="pm.servico.tipo"><select style={inp} value={edit.tipo ?? 'pontual'} onChange={e => setEdit({ ...edit, tipo: e.target.value })}>{TIPOS.map(t => <option key={t.v} value={t.v}>{t.l}</option>)}</select></Campo>
        <Campo label="Área / equipe" ajuda="pm.servico.area"><SelectConfig lista="area_equipe" opcoes={opcoes} value={edit.area ?? ''} onChange={v => setEdit({ ...edit, area: v || null })} onGerenciar={onGerenciar} /></Campo>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Campo label="Modelo de preço" ajuda="pm.servico.modelo_preco"><select style={inp} value={edit.modelo_preco ?? 'fixo'} onChange={e => setEdit({ ...edit, modelo_preco: e.target.value })}>{MODELOS.map(m => <option key={m.v} value={m.v}>{m.l}</option>)}</select></Campo>
        <Campo label="Valor base (R$)" ajuda="pm.servico.valor_base"><CampoMoeda style={inp} value={numeroParaMoeda(edit.valor_base)} onChange={v => setEdit({ ...edit, valor_base: moedaParaNumero(v) })} placeholder="0,00" /></Campo>
        <Campo label="Unidade" ajuda="pm.servico.unidade"><SelectConfig lista="unidade" opcoes={opcoes} value={edit.unidade ?? ''} onChange={v => setEdit({ ...edit, unidade: v || null })} onGerenciar={onGerenciar} /></Campo>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {edit.tipo === 'recorrente' && <Campo label="Periodicidade" ajuda="pm.servico.periodicidade"><SelectConfig lista="periodicidade" opcoes={opcoes} value={edit.periodicidade ?? ''} onChange={v => setEdit({ ...edit, periodicidade: v || null })} onGerenciar={onGerenciar} /></Campo>}
        <Campo label="Horas estimadas" ajuda="pm.servico.horas"><CampoDecimal style={inp} step={0.5} value={edit.horas_estimadas} onChange={n => setEdit({ ...edit, horas_estimadas: n })} /></Campo>
        <Campo label="Prazo padrão (dias)" ajuda="pm.servico.prazo"><input type="number" style={inp} value={edit.prazo_dias_padrao ?? ''} onChange={e => setEdit({ ...edit, prazo_dias_padrao: e.target.value === '' ? null : Number(e.target.value) })} /></Campo>
        <div data-ajuda="pm.servico.antecedencia" style={{ marginBottom: 10, flex: 1, minWidth: 130 }}>
          <label style={{ display: 'flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginBottom: 4 }}>Antecedência da publicação (dias)<AjudaCampo chave="pm.servico.antecedencia" /></label>
          <input type="number" min={0} max={60} style={inp} value={edit.antecedencia_dias ?? 2} onChange={e => setEdit({ ...edit, antecedencia_dias: e.target.value === '' ? 2 : Math.max(0, Math.min(60, Number(e.target.value))) })} data-testid="servico-antecedencia" />
        </div>
      </div>
      <Campo label="Responsável / equipe padrão" ajuda="pm.servico.responsavel">
        <select style={inp} value={edit.responsavel_padrao_id ?? ''} onChange={e => setEdit({ ...edit, responsavel_padrao_id: e.target.value || null })}>
          <option value="">—</option>{equipe.map(x => <option key={x.id} value={x.id}>{x.nome}</option>)}
        </select>
      </Campo>

      <Campo label="Entregáveis" ajuda="pm.servico.entregaveis">
        <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
          <input style={{ ...inp, flex: 1 }} value={novoEntreg} onChange={e => setNovoEntreg(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addEntreg() } }} placeholder="Ex.: 12 posts feed/mês" />
          <button onClick={addEntreg} style={{ ...btnSec }}>Adicionar</button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {entregaveis.map((e, i) => (
            <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: ESPRESSO }}>
              <GripVertical size={13} style={{ color: TEXTM }} /> <span style={{ flex: 1 }}>{e}</span>
              <button onClick={() => rmEntreg(i)} style={{ border: 'none', background: 'transparent', color: RED, cursor: 'pointer' }}><X size={14} /></button>
            </div>
          ))}
        </div>
      </Campo>

      <Campo label="Especificações (formato, dimensões, requisitos)" ajuda="pm.servico.especificacoes"><textarea style={{ ...inp, minHeight: 54 }} value={edit.especificacoes ?? ''} onChange={e => setEdit({ ...edit, especificacoes: e.target.value })} /></Campo>

      {edit.tipo === 'pacote' && (
        <Campo label="Itens do pacote" ajuda="pm.servico.pacote_itens">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {pacoteItens.map((p, i) => (
              <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <select style={{ ...inp, flex: 1 }} value={p.servico_item_id} onChange={e => setPacoteItem(i, { servico_item_id: e.target.value })}>
                  <option value="">Selecione um serviço…</option>
                  {servicos.filter(s => s.id !== edit.id && s.tipo !== 'pacote').map(s => <option key={s.id} value={s.id}>{s.nome}</option>)}
                </select>
                <input type="number" min={1} style={{ ...inp, width: 70 }} value={p.quantidade} onChange={e => setPacoteItem(i, { quantidade: Number(e.target.value) || 1 })} />
                <button onClick={() => rmPacoteItem(i)} style={{ border: 'none', background: 'transparent', color: RED, cursor: 'pointer' }}><X size={15} /></button>
              </div>
            ))}
            <button onClick={addPacoteItem} style={{ ...btnSec, alignSelf: 'flex-start' }}>+ Adicionar item</button>
          </div>
        </Campo>
      )}

      <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)', color: ESPRESSO, cursor: 'pointer', marginTop: 4 }}>
        <input type="checkbox" checked={edit.ativo ?? true} onChange={e => setEdit({ ...edit, ativo: e.target.checked })} /> Ativo (aparece na proposta)<AjudaCampo chave="pm.servico.ativo" />
      </label>
      {erro && <div style={{ background: 'color-mix(in srgb, var(--ps-vermelho) 12%, transparent)', color: RED, borderRadius: 8, padding: '8px 10px', fontSize: 'var(--ps-fs-xs, 12px)', marginTop: 10 }}>{erro}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
        <button onClick={() => setEdit(null)} style={btnSec}>Cancelar</button>
        <Btn onClick={onSalvar}>Salvar</Btn>
      </div>
    </Modal>
  )
}

// select de uma lista configurável + botão ⚙️ pra gerenciar as opções
function SelectConfig({ lista, opcoes, value, onChange, onGerenciar }: {
  lista: string; opcoes: Record<string, Opcao[]>; value: string; onChange: (v: string) => void; onGerenciar: (lista: string) => void
}) {
  const lst = opcoes[lista] ?? []
  return (
    <div data-ajuda="pm.servico.area pm.servico.unidade pm.servico.periodicidade" style={{ display: 'flex', gap: 4 }}>
      <select style={{ ...inp, flex: 1 }} value={value} onChange={e => onChange(e.target.value)}>
        <option value="">—</option>
        {value && !lst.some(o => o.valor === value) && <option value={value}>{value}</option>}
        {lst.map(o => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
      </select>
      <button type="button" onClick={() => onGerenciar(lista)} title="Gerenciar opções" aria-label="Gerenciar opções" style={{ ...btnSec, padding: '0 10px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><Settings size={14} strokeWidth={1.75} aria-hidden /></button>
    </div>
  )
}

const LISTA_ROTULO: Record<string, string> = { area_equipe: 'Área / equipe', unidade: 'Unidade', periodicidade: 'Periodicidade' }
const CAMPO_DE_LISTA: Record<string, keyof Servico> = { area_equipe: 'area', unidade: 'unidade', periodicidade: 'periodicidade' }
// mini-CRUD das opções de uma lista (add / renomear / ativar / excluir), reusável por lista
function ConfigOpcoesModal({ companyId, lista, servicos, onClose, onChange }: {
  companyId: string; lista: string; servicos: Servico[]; onClose: () => void; onChange: () => void
}) {
  const [rows, setRows] = useState<Opcao[]>([])
  const [novo, setNovo] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  // RD-106: confirmação pelo kit (sem window.confirm cru do navegador)
  const [confExcluir, setConfExcluir] = useState<Opcao | null>(null)
  const recarregar = useCallback(async () => {
    const { data } = await supabase.from('agency_config_opcao').select('id, valor, rotulo, ordem, ativo').eq('company_id', companyId).eq('lista', lista).order('ordem')
    setRows((data ?? []) as Opcao[])
  }, [companyId, lista])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void recarregar() }, [recarregar])
  const usoDe = (valor: string) => { const campo = CAMPO_DE_LISTA[lista]; return campo ? servicos.filter(s => s[campo] === valor).length : 0 }
  async function salvar(o: Opcao) {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('fn_agency_config_salvar', { p_campos: { id: o.id, rotulo: o.rotulo, ordem: o.ordem, ativo: o.ativo } })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setMsg(erroAmigavel(error, j?.erro ?? 'Não foi possível salvar a opção. Tente de novo.')); return }
    await recarregar(); onChange()
  }
  async function adicionar() {
    if (!novo.trim()) { setMsg('Informe o nome da opção.'); return }
    setBusy(true); setMsg(null)
    const maxOrdem = rows.reduce((m, r) => Math.max(m, r.ordem), 0)
    const { data, error } = await supabase.rpc('fn_agency_config_salvar', { p_campos: { company_id: companyId, lista, rotulo: novo.trim(), ordem: maxOrdem + 10 } })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setMsg(erroAmigavel(error, j?.erro ?? 'Não foi possível adicionar a opção. Tente de novo.')); return }
    setNovo(''); await recarregar(); onChange()
  }
  function pedirExcluir(o: Opcao) {
    const n = usoDe(o.valor)
    if (n > 0) { setMsg(`${n} serviço(s) usam "${o.rotulo}". Desative em vez de excluir.`); return }
    setMsg(null); setConfExcluir(o)
  }
  async function confirmarExcluir() {
    const o = confExcluir
    if (!o) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_config_excluir', { p_id: o.id })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string; qtd?: number } | null
    if (error || !j?.ok) { setConfExcluir(null); setMsg(j?.erro === 'opcao_em_uso' ? `${j.qtd} serviço(s) usam esta opção. Desative.` : erroAmigavel(error, 'Não foi possível excluir a opção. Tente de novo.')); return }
    setConfExcluir(null); await recarregar(); onChange()
  }
  function patch(id: string, p: Partial<Opcao>) { setRows(arr => arr.map(r => r.id === id ? { ...r, ...p } : r)) }
  return (
    <Modal titulo={`Opções · ${LISTA_ROTULO[lista] ?? lista}`} onClose={onClose}>
      <div style={{ display: 'flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginBottom: 8 }}>
        Adicione, renomeie, ative ou exclua as opções desta lista.<AjudaCampo chave="pm.servico.opcoes" />
      </div>
      {msg && <div style={{ background: 'color-mix(in srgb, var(--ps-vermelho) 10%, transparent)', color: RED, padding: '7px 10px', borderRadius: 6, fontSize: 'var(--ps-fs-xs, 12px)', marginBottom: 8 }}>{msg}</div>}
      {confExcluir && (
        <div style={{ border: `1px solid ${RED}`, background: 'color-mix(in srgb, var(--ps-vermelho) 8%, transparent)', borderRadius: 8, padding: '10px 12px', marginBottom: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto)' }}>Excluir a opção <strong>{confExcluir.rotulo}</strong>?</span>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button onClick={() => setConfExcluir(null)} style={btnSec}>Cancelar</button>
            <button disabled={busy} onClick={() => void confirmarExcluir()} style={{ ...btnSec, borderColor: RED, color: 'var(--ps-superficie)', background: RED }}>Excluir</button>
          </div>
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
        {rows.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto auto', gap: 8, alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, fontWeight: 700 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>Nome<AjudaCampo chave="pm.servico.opcao_nome" /></span>
            <span style={{ minWidth: 54, textAlign: 'right' }}>Uso</span>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>Status<AjudaCampo chave="pm.servico.opcao_ativa" /></span>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>Excluir<AjudaCampo chave="pm.servico.opcao_excluir" /></span>
          </div>
        )}
        {rows.map(o => {
          const n = usoDe(o.valor)
          return (
            <div key={o.id} data-ajuda="pm.servico.opcao_nome" style={{ display: 'grid', gridTemplateColumns: '1fr auto auto auto', gap: 8, alignItems: 'center' }}>
              <input value={o.rotulo} onChange={e => patch(o.id, { rotulo: e.target.value })} onBlur={() => void salvar(o)} style={inp} />
              <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, minWidth: 54, textAlign: 'right' }}>{n} uso{n === 1 ? '' : 's'}</span>
              <button disabled={busy} onClick={() => void salvar({ ...o, ativo: !o.ativo })} style={{ ...btnSec, color: o.ativo ? 'var(--ps-verde)' : TEXTM }}>{o.ativo ? 'Ativa' : 'Inativa'}</button>
              <button disabled={busy} onClick={() => pedirExcluir(o)} title={n > 0 ? `${n} em uso` : 'Excluir'} aria-label="Excluir" style={{ ...btnSec, borderColor: RED, color: RED, opacity: n > 0 ? 0.5 : 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><X size={14} strokeWidth={2} aria-hidden /></button>
            </div>
          )
        })}
        {rows.length === 0 && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>Sem opções — adicione a primeira.</div>}
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <input value={novo} onChange={e => setNovo(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void adicionar() }} placeholder="Nova opção (ex.: carrossel)" style={{ ...inp, flex: 1 }} />
        <button disabled={busy} onClick={() => void adicionar()} style={{ ...btnSec, background: DOURADO, color: 'var(--ps-superficie)', borderColor: DOURADO }}>+ Add</button>
        <AjudaCampo chave="pm.servico.opcao_nova" />
      </div>
    </Modal>
  )
}

// ── Etapas-modelo do serviço (P5.1) ──────────────────────────────────────────
// Cada serviço do catálogo tem seu modelo de etapas (briefing, criação, revisão,
// aprovação do cliente, publicação). O job nascerá com estas etapas e, quando
// "medir_tempo" está ligado, o tempo de calendário da etapa é registrado sozinho
// (base do "tempo medido sem clique", CEO 25/11). Backend: fn_agency_servico_etapa_*.
type Etapa = { id: string; servico_id: string; nome: string; descricao: string | null; ordem: number; medir_tempo: boolean }
function EtapasServicoModal({ companyId, servico, onClose }: { companyId: string; servico: Servico; onClose: () => void }) {
  const [rows, setRows] = useState<Etapa[]>([])
  const [novo, setNovo] = useState('')
  const [novoMedir, setNovoMedir] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(true)
  // RD-106: confirmação pelo kit (sem window.confirm cru do navegador)
  const [confExcluir, setConfExcluir] = useState<Etapa | null>(null)
  const recarregar = useCallback(async () => {
    setCarregando(true)
    const { data, error } = await supabase.rpc('fn_agency_servico_etapa_listar', { p_company_id: companyId, p_servico_id: servico.id })
    setCarregando(false)
    if (error) { setMsg(erroAmigavel(error, 'Não foi possível carregar as etapas. Tente de novo.')); return }
    const j = data as { etapas?: Etapa[] } | null
    // ordena pela sequência do template (ordem), nome como desempate — o job herda nesta ordem
    setRows(((j?.etapas ?? []) as Etapa[]).slice().sort((a, b) => (a.ordem - b.ordem) || a.nome.localeCompare(b.nome)))
  }, [companyId, servico.id])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void recarregar() }, [recarregar])
  async function salvar(e: Partial<Etapa>) {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('fn_agency_servico_etapa_salvar', { p_company_id: companyId, p_payload: { ...e, servico_id: servico.id } })
    setBusy(false)
    const j = data as { id?: string } | null
    if (error || !j?.id) { setMsg(erroAmigavel(error, 'Não foi possível salvar a etapa. Tente de novo.')); return }
    await recarregar()
  }
  async function adicionar() {
    if (!novo.trim()) { setMsg('Informe o nome da etapa.'); return }
    const maxOrdem = rows.reduce((m, r) => Math.max(m, r.ordem), 0)
    await salvar({ nome: novo.trim(), ordem: maxOrdem + 1, medir_tempo: novoMedir })
    setNovo(''); setNovoMedir(true)
  }
  function pedirExcluir(e: Etapa) { setMsg(null); setConfExcluir(e) }
  async function confirmarExcluir() {
    const e = confExcluir
    if (!e) return
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('fn_agency_servico_etapa_excluir', { p_company_id: companyId, p_id: e.id })
    setBusy(false)
    const j = data as { ok?: boolean } | null
    if (error || !j?.ok) { setConfExcluir(null); setMsg(erroAmigavel(error, 'Não foi possível excluir a etapa. Tente de novo.')); return }
    setConfExcluir(null); await recarregar()
  }
  function patch(id: string, p: Partial<Etapa>) { setRows(arr => arr.map(r => r.id === id ? { ...r, ...p } : r)) }
  // reordena a etapa na sequência do template; normaliza a ordem (1..n) corrigindo empates antigos (ordem=0)
  async function mover(idx: number, dir: -1 | 1) {
    const alvo = idx + dir
    if (alvo < 0 || alvo >= rows.length) return
    const arr = rows.slice()
    const [it] = arr.splice(idx, 1)
    arr.splice(alvo, 0, it)
    setBusy(true); setMsg(null)
    for (let i = 0; i < arr.length; i++) {
      if (arr[i].ordem !== i + 1) {
        const { error } = await supabase.rpc('fn_agency_servico_etapa_salvar', { p_company_id: companyId, p_payload: { ...arr[i], ordem: i + 1, servico_id: servico.id } })
        if (error) { setBusy(false); setMsg(erroAmigavel(error, 'Não foi possível reordenar as etapas. Tente de novo.')); return }
      }
    }
    setBusy(false)
    await recarregar()
  }
  return (
    <Modal titulo={`Etapas · ${servico.nome}`} onClose={onClose}>
      <div style={{ display: 'flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginBottom: 8 }}>
        As etapas-modelo que todo job deste serviço herda (ex.: briefing, criação, aprovação do cliente). Marque quais têm o tempo medido sozinho.<AjudaCampo chave="pm.servico.etapas" />
      </div>
      {msg && <div style={{ background: 'color-mix(in srgb, var(--ps-vermelho) 10%, transparent)', color: RED, padding: '7px 10px', borderRadius: 6, fontSize: 'var(--ps-fs-xs, 12px)', marginBottom: 8 }}>{msg}</div>}
      {confExcluir && (
        <div style={{ border: `1px solid ${RED}`, background: 'color-mix(in srgb, var(--ps-vermelho) 8%, transparent)', borderRadius: 8, padding: '10px 12px', marginBottom: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto)' }}>Excluir a etapa <strong>{confExcluir.nome}</strong>?</span>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button onClick={() => setConfExcluir(null)} style={btnSec}>Cancelar</button>
            <button disabled={busy} onClick={() => void confirmarExcluir()} style={{ ...btnSec, borderColor: RED, color: 'var(--ps-superficie)', background: RED }}>Excluir</button>
          </div>
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
        {rows.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 8, alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, fontWeight: 700 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>Etapa<AjudaCampo chave="pm.servico.etapa_nome" /></span>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>Medir tempo<AjudaCampo chave="pm.servico.etapa_medir" /></span>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>Excluir<AjudaCampo chave="pm.servico.etapa_excluir" /></span>
          </div>
        )}
        {rows.map((e, i) => (
          <div key={e.id} style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 8, alignItems: 'center' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
              <span style={{ display: 'inline-flex', flexDirection: 'column', marginRight: 2 }}>
                <button type="button" disabled={busy || i === 0} onClick={() => void mover(i, -1)} title="Subir etapa" aria-label="Subir etapa" style={btnOrd(busy || i === 0)}><ChevronUp size={12} strokeWidth={2} aria-hidden /></button>
                <button type="button" disabled={busy || i === rows.length - 1} onClick={() => void mover(i, 1)} title="Descer etapa" aria-label="Descer etapa" style={btnOrd(busy || i === rows.length - 1)}><ChevronDown size={12} strokeWidth={2} aria-hidden /></button>
              </span>
              <input value={e.nome} onChange={ev => patch(e.id, { nome: ev.target.value })} onBlur={() => { if (e.nome.trim()) void salvar(e) }} style={inp} /><AjudaCampo chave="pm.servico.etapa_nome" />
            </span>
            <button disabled={busy} onClick={() => void salvar({ ...e, medir_tempo: !e.medir_tempo })} style={{ ...btnSec, color: e.medir_tempo ? 'var(--ps-verde)' : TEXTM }}>{e.medir_tempo ? 'Sim' : 'Não'}</button>
            <button disabled={busy} onClick={() => pedirExcluir(e)} title="Excluir" aria-label="Excluir" style={{ ...btnSec, borderColor: RED, color: RED, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><X size={14} strokeWidth={2} aria-hidden /></button>
          </div>
        ))}
        {!carregando && rows.length === 0 && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>Sem etapas — adicione a primeira (ex.: Briefing).</div>}
        {carregando && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM }}>Carregando…</div>}
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <input value={novo} onChange={e => setNovo(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void adicionar() }} placeholder="Nova etapa (ex.: Criação)" style={{ ...inp, flex: 1, minWidth: 160 }} />
        <AjudaCampo chave="pm.servico.etapa_nova" />
        <label style={{ display: 'inline-flex', gap: 5, alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: ESPRESSO, cursor: 'pointer' }}>
          <input type="checkbox" checked={novoMedir} onChange={e => setNovoMedir(e.target.checked)} /> Medir tempo<AjudaCampo chave="pm.servico.etapa_medir" />
        </label>
        <button disabled={busy} onClick={() => void adicionar()} style={{ ...btnSec, background: DOURADO, color: 'var(--ps-superficie)', borderColor: DOURADO }}>+ Add</button>
      </div>
    </Modal>
  )
}

function Campo({ label, ajuda, children }: { label: string; ajuda?: string; children: React.ReactNode }) { return <div style={{ marginBottom: 10, flex: 1, minWidth: 130 }}><label style={{ display: 'flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginBottom: 4 }}>{label}{ajuda ? <AjudaCampo chave={ajuda} /> : null}</label>{children}</div> }
function Btn({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) { return <button onClick={onClick} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: DOURADO, color: 'var(--ps-superficie)', border: 'none', borderRadius: 8, padding: '8px 14px', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, cursor: 'pointer' }}>{children}</button> }
function Modal({ titulo, children, onClose }: { titulo: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-texto) 40%, transparent)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '5vh 16px', zIndex: 50, overflowY: 'auto' }}>
      <div onClick={e => e.stopPropagation()} style={{ background: 'var(--ps-superficie)', borderRadius: 14, padding: 20, width: '100%', maxWidth: 560 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h3 style={{ margin: 0, fontSize: 'var(--ps-fs-base, 16px)', fontWeight: 700, color: ESPRESSO }}>{titulo}</h3>
          <button onClick={onClose} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: TEXTM }}><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}
const inp: CSSProperties = { width: '100%', border: `1px solid ${BORDA}`, borderRadius: 8, padding: '8px 10px', fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto)', background: 'var(--ps-superficie)', boxSizing: 'border-box' }
const btnSec: CSSProperties = { border: `1px solid ${BORDA}`, background: 'var(--ps-superficie)', color: ESPRESSO, borderRadius: 8, padding: '8px 12px', fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600, cursor: 'pointer' }
const btnOrd = (off: boolean): CSSProperties => ({ border: `1px solid ${BORDA}`, background: 'var(--ps-superficie)', color: TEXTM, borderRadius: 4, padding: '0 3px', lineHeight: 1, cursor: off ? 'default' : 'pointer', opacity: off ? 0.4 : 1, display: 'inline-flex', alignItems: 'center' })
