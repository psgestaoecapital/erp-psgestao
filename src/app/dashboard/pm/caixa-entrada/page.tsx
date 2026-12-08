'use client'
// CAIXA DE ENTRADA SOCIAL · P&M · tela 123 (Gestão de social media) · req 3707e140 · fatia 2 (TELA).
//
// Liga a tela às RPCs da fatia 1 (banco, migration 20261210150745_pm_inbox_social_banco.sql, já na main):
// fn_pm_inbox_estado (estado honesto), fn_pm_inbox_listar (itens com marcações e filtros), fn_pm_inbox_item_sentimento
// (triar sentimento), fn_pm_inbox_item_status (mudar situação), fn_pm_inbox_item_marcar (ligar/desligar marcação) e o
// CRUD do catálogo de marcações (fn_pm_inbox_marcacao_listar / _salvar / _excluir — RD-98: incluir/editar/excluir).
//
// RD-42 (estado honesto): sem conta de REDES conectada, a caixa fica vazia e a tela mostra "conecte sua conta" com o
// botão que leva às integrações reais — nunca um botão que não funciona, nunca item inventado.
// RD-106: casco do kit premium (PaginaPremium/FaixaKpi/FormularioLateral/EstadosTela/Modal), só tokens --ps-*, sem
// hex/emoji cravado, sem window.alert/confirm. RD-95: "?" (AjudaCampo) em todo filtro, indicador e ação.
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { FormularioLateral, CampoFormulario } from '@/components/comum/FormularioLateral'
import { EstadoVazio, Esqueleto, ErroAmigavel } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import Modal from '@/components/ui/Modal'
import { Inbox, Tag, Plus, Pencil, Trash2, Link2, PlugZap } from 'lucide-react'

type Marcacao = { id: string; nome: string; cor: string | null }
type Item = {
  id: string
  canal: string
  tipo: string
  autor_nome: string | null
  autor_handle: string | null
  conteudo: string
  sentimento: string
  status: string
  permalink: string | null
  recebido_em: string
  marcacoes: Marcacao[]
}
type Estado = { ok: boolean; conta_conectada?: boolean; total?: number; novos?: number }

const CANAIS: { v: string; r: string }[] = [
  { v: 'instagram', r: 'Instagram' }, { v: 'facebook', r: 'Facebook' }, { v: 'linkedin', r: 'LinkedIn' },
  { v: 'tiktok', r: 'TikTok' }, { v: 'youtube', r: 'YouTube' }, { v: 'whatsapp', r: 'WhatsApp' }, { v: 'outro', r: 'Outro' },
]
const SENTIMENTOS: { v: string; r: string }[] = [
  { v: 'positivo', r: 'Positivo' }, { v: 'neutro', r: 'Neutro' }, { v: 'negativo', r: 'Negativo' }, { v: 'nao_avaliado', r: 'Sem avaliação' },
]
const STATUS: { v: string; r: string }[] = [
  { v: 'novo', r: 'Novo' }, { v: 'em_andamento', r: 'Em andamento' }, { v: 'respondido', r: 'Respondido' }, { v: 'arquivado', r: 'Arquivado' },
]
const rotuloDe = (lista: { v: string; r: string }[], v: string) => lista.find((x) => x.v === v)?.r ?? v
const HEX_RE = /^#[0-9a-fA-F]{6}$/

// Erro em linguagem do usuário (CEO 01/12: todo aviso diz POR QUE não salvou).
function msgErro(codigo?: string | null, fallback?: unknown): string {
  switch (codigo) {
    case 'company_obrigatorio': return 'Selecione uma empresa para ver a caixa de entrada.'
    case 'sentimento_invalido': return 'Escolha um sentimento válido (positivo, neutro, negativo ou sem avaliação).'
    case 'status_invalido': return 'Escolha uma situação válida (novo, em andamento, respondido ou arquivado).'
    case 'item_nao_encontrado': return 'Esta mensagem não existe mais. Atualize a caixa e tente de novo.'
    case 'item_obrigatorio': return 'Não foi possível identificar a mensagem. Atualize a caixa e tente de novo.'
    case 'nome_obrigatorio': return 'Dê um nome à marcação antes de salvar.'
    case 'cor_invalida': return 'Use uma cor no formato #RRGGBB (seis dígitos).'
    case 'marcacao_duplicada': return 'Já existe uma marcação com esse nome.'
    case 'marcacao_nao_encontrada': return 'Esta marcação não existe mais nesta empresa.'
    case 'parametros_obrigatorios': return 'Não foi possível aplicar a marcação. Atualize a caixa e tente de novo.'
    case 'id_obrigatorio': return 'Não foi possível identificar a marcação. Atualize a lista e tente de novo.'
    default: return erroAmigavel(fallback, 'Não foi possível concluir. Tente de novo.')
  }
}

// Invólucro de campo do kit (RD-95): expõe `chave` e renderiza rótulo + "?" (AjudaCampo) no CampoFormulario.
function Campo({ rotulo, chave, obrigatorio, children }: { rotulo: string; chave: string; obrigatorio?: boolean; children: ReactNode }) {
  return <CampoFormulario rotulo={rotulo} ajudaChave={chave} obrigatorio={obrigatorio}>{children}</CampoFormulario>
}

export default function CaixaEntradaSocialPage() {
  const { companyIds } = useCompanyIds()
  const empresa = companyIds[0] ?? null

  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [estado, setEstado] = useState<Estado | null>(null)
  const [itens, setItens] = useState<Item[]>([])
  const [marcacoes, setMarcacoes] = useState<Marcacao[]>([])

  // filtros
  const [fStatus, setFStatus] = useState('')
  const [fCanal, setFCanal] = useState('')
  const [fSentimento, setFSentimento] = useState('')

  // gestor de marcações (drawer)
  const [gerirAberto, setGerirAberto] = useState(false)
  const [mEditId, setMEditId] = useState<string | null>(null)
  const [mNome, setMNome] = useState('')
  const [mCor, setMCor] = useState('')
  const [mErro, setMErro] = useState<string | null>(null)
  const [mSalvando, setMSalvando] = useState(false)
  const [mExcluir, setMExcluir] = useState<Marcacao | null>(null)
  const [mExcluindo, setMExcluindo] = useState(false)

  // marcar um item (modal)
  const [marcarDe, setMarcarDe] = useState<Item | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) { setCarregando(false); setErro(msgErro('company_obrigatorio')); return }
    setCarregando(true); setErro(null)
    const est = await supabase.rpc('fn_pm_inbox_estado', { p_company_id: empresa })
    if (est.error) { setErro(erroAmigavel(est.error)); setCarregando(false); return }
    if (est.data && est.data.ok === false) { setErro(msgErro(est.data.erro)); setCarregando(false); return }
    setEstado(est.data as Estado)

    const [lista, marc] = await Promise.all([
      supabase.rpc('fn_pm_inbox_listar', {
        p_company_id: empresa,
        p_status: fStatus || null, p_canal: fCanal || null, p_sentimento: fSentimento || null,
      }),
      supabase.rpc('fn_pm_inbox_marcacao_listar', { p_company_id: empresa }),
    ])
    if (lista.error) { setErro(erroAmigavel(lista.error)); setCarregando(false); return }
    if (lista.data && lista.data.ok === false) { setErro(msgErro(lista.data.erro)); setCarregando(false); return }
    setItens((lista.data?.itens ?? []) as Item[])
    if (!marc.error && marc.data?.ok) setMarcacoes((marc.data.marcacoes ?? []) as Marcacao[])
    setCarregando(false)
  }, [empresa, fStatus, fCanal, fSentimento])

  useEffect(() => { void carregar() }, [carregar])

  const triarSentimento = async (it: Item, sentimento: string) => {
    if (it.sentimento === sentimento) return
    const { data, error } = await supabase.rpc('fn_pm_inbox_item_sentimento', { p_item_id: it.id, p_sentimento: sentimento })
    if (error || (data && data.ok === false)) { setErro(msgErro(data?.erro, error)); return }
    await carregar()
  }
  const mudarStatus = async (it: Item, status: string) => {
    if (it.status === status) return
    const { data, error } = await supabase.rpc('fn_pm_inbox_item_status', { p_item_id: it.id, p_status: status })
    if (error || (data && data.ok === false)) { setErro(msgErro(data?.erro, error)); return }
    await carregar()
  }
  const alternarMarcacao = async (it: Item, marc: Marcacao, ligar: boolean) => {
    const { data, error } = await supabase.rpc('fn_pm_inbox_item_marcar', { p_item_id: it.id, p_marcacao_id: marc.id, p_ligar: ligar })
    if (error || (data && data.ok === false)) { setErro(msgErro(data?.erro, error)); return }
    await carregar()
  }

  const abrirNovaMarcacao = () => { setMEditId(null); setMNome(''); setMCor(''); setMErro(null); setGerirAberto(true) }
  const abrirEditarMarcacao = (m: Marcacao) => { setMEditId(m.id); setMNome(m.nome); setMCor(m.cor ?? ''); setMErro(null); setGerirAberto(true) }
  const salvarMarcacao = async () => {
    if (!empresa) { setMErro(msgErro('company_obrigatorio')); return }
    if (!mNome.trim()) { setMErro(msgErro('nome_obrigatorio')); return }
    const cor = mCor.trim()
    if (cor && !HEX_RE.test(cor)) { setMErro(msgErro('cor_invalida')); return }
    setMSalvando(true); setMErro(null)
    const { data, error } = await supabase.rpc('fn_pm_inbox_marcacao_salvar', {
      p_company_id: empresa, p_nome: mNome.trim(), p_cor: cor || null, p_id: mEditId,
    })
    setMSalvando(false)
    if (error) { setMErro(erroAmigavel(error)); return }
    if (data && data.ok === false) { setMErro(msgErro(data.erro)); return }
    setMEditId(null); setMNome(''); setMCor('')
    await carregar()
  }
  const confirmarExcluirMarcacao = async () => {
    if (!mExcluir) return
    setMExcluindo(true)
    const { data, error } = await supabase.rpc('fn_pm_inbox_marcacao_excluir', { p_id: mExcluir.id })
    setMExcluindo(false)
    if (error || (data && data.ok === false)) { setErro(msgErro(data?.erro, error)); setMExcluir(null); return }
    setMExcluir(null)
    await carregar()
  }

  const itemAtual = useMemo(() => (marcarDe ? itens.find((i) => i.id === marcarDe.id) ?? marcarDe : null), [marcarDe, itens])

  // --- estilos (só tokens --ps-*) --------------------------------------------------------------------------
  const inputStyle: CSSProperties = {
    width: '100%', padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)',
    border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo, 8px)',
    background: 'var(--ps-superficie)', color: 'var(--ps-texto)',
    fontFamily: 'var(--ps-font-body, system-ui), sans-serif', fontSize: 'var(--ps-fs-sm, 14px)',
  }
  const chipStyle: CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-1, 4px)',
    padding: '2px var(--ps-space-2, 8px)', borderRadius: 'var(--ps-raio-campo, 8px)',
    fontSize: 'var(--ps-fs-xs, 12px)', border: '1px solid var(--ps-borda)', color: 'var(--ps-texto-suave)',
  }
  const botaoPri: CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)',
    padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)', borderRadius: 'var(--ps-raio-campo, 8px)',
    background: 'var(--ps-destaque)', color: 'var(--ps-sobre-destaque)',
    fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, border: 'none', cursor: 'pointer',
  }
  const selecao = (ativo: boolean): CSSProperties => ({
    ...chipStyle, cursor: 'pointer',
    background: ativo ? 'color-mix(in srgb, var(--ps-destaque) 12%, var(--ps-superficie))' : 'var(--ps-superficie)',
    color: ativo ? 'var(--ps-destaque)' : 'var(--ps-texto-suave)',
    borderColor: ativo ? 'var(--ps-destaque)' : 'var(--ps-borda)', fontWeight: ativo ? 600 : 400,
  })

  const conectado = estado?.conta_conectada === true

  return (
    <PaginaPremium
      titulo="Caixa de entrada social"
      subtitulo="Comentários e mensagens das redes num lugar só: triar sentimento, mudar a situação e marcar — sem perder nada."
      ajudaChave="pm.inbox.tela"
      acaoPrincipal={
        <button onClick={() => { abrirNovaMarcacao() }} style={botaoPri}><Tag size={16} /> Marcações</button>
      }
    >
      {carregando ? (
        <Esqueleto linhas={5} />
      ) : erro ? (
        <ErroAmigavel descricao={erro} aoTentar={() => void carregar()} />
      ) : !conectado ? (
        // RD-42 — estado honesto: sem conta de redes conectada a caixa fica vazia e levamos às integrações reais.
        <EstadoVazio
          titulo="Conecte uma conta de redes sociais"
          descricao="A caixa de entrada reúne comentários e mensagens das redes da agência. Conecte uma conta na área de Integrações para começar a receber — enquanto não houver conta conectada, não há nada para mostrar aqui."
          icone={<PlugZap size={28} strokeWidth={1.75} />}
          acao={
            <Link href="/dashboard/pm/integracoes" style={{ ...botaoPri, textDecoration: 'none' }}>
              <Link2 size={16} /> Ir para Integrações
            </Link>
          }
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }}>
          <FaixaKpi itens={[
            { rotulo: 'Mensagens na caixa', valor: estado?.total ?? 0, ajudaChave: 'pm.inbox.total' },
            { rotulo: 'Novas (sem triar)', valor: estado?.novos ?? 0, ajudaChave: 'pm.inbox.novos' },
          ]} />

          {/* FILTROS */}
          <div style={{ display: 'grid', gap: 'var(--ps-space-3, 12px)', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
            <Campo rotulo="Situação" chave="pm.inbox.filtro_status">
              <select value={fStatus} onChange={(e) => setFStatus(e.target.value)} style={inputStyle}>
                <option value="">Todas</option>
                {STATUS.map((s) => <option key={s.v} value={s.v}>{s.r}</option>)}
              </select>
            </Campo>
            <Campo rotulo="Canal" chave="pm.inbox.filtro_canal">
              <select value={fCanal} onChange={(e) => setFCanal(e.target.value)} style={inputStyle}>
                <option value="">Todos</option>
                {CANAIS.map((c) => <option key={c.v} value={c.v}>{c.r}</option>)}
              </select>
            </Campo>
            <Campo rotulo="Sentimento" chave="pm.inbox.filtro_sentimento">
              <select value={fSentimento} onChange={(e) => setFSentimento(e.target.value)} style={inputStyle}>
                <option value="">Todos</option>
                {SENTIMENTOS.map((s) => <option key={s.v} value={s.v}>{s.r}</option>)}
              </select>
            </Campo>
          </div>

          {itens.length === 0 ? (
            <EstadoVazio
              titulo="Nenhuma mensagem com esses filtros"
              descricao="Ajuste os filtros acima ou aguarde novas mensagens das redes conectadas — elas aparecem aqui assim que chegam."
              icone={<Inbox size={28} strokeWidth={1.75} />}
            />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-3, 12px)' }}>
              {itens.map((it) => (
                <div key={it.id} style={{
                  background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)',
                  borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-4, 16px)',
                  display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-3, 12px)',
                }}>
                  {/* cabeçalho do item */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-2, 8px)', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)', flexWrap: 'wrap' }}>
                      <span style={chipStyle}>{rotuloDe(CANAIS, it.canal)}</span>
                      <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto)' }}>
                        {it.autor_nome || it.autor_handle || 'Autor não informado'}
                      </span>
                      {it.autor_handle && it.autor_nome ? <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }}>{it.autor_handle}</span> : null}
                    </div>
                    <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }}>
                      {new Date(it.recebido_em).toLocaleString('pt-BR')}
                    </span>
                  </div>

                  <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto)', whiteSpace: 'pre-wrap' }}>{it.conteudo}</div>

                  {/* marcações do item */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-2, 8px)', alignItems: 'center' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }}>
                      Marcações <AjudaCampo chave="pm.inbox.marcacoes" />
                    </span>
                    {it.marcacoes.length === 0 ? <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }}>nenhuma</span> : it.marcacoes.map((m) => (
                      <span key={m.id} style={{ ...chipStyle, borderColor: m.cor || 'var(--ps-borda)', color: m.cor || 'var(--ps-texto-suave)' }}>{m.nome}</span>
                    ))}
                    <button onClick={() => setMarcarDe(it)} style={{ ...chipStyle, cursor: 'pointer', color: 'var(--ps-destaque)' }}><Tag size={13} /> Marcar</button>
                  </div>

                  {/* triagem: sentimento + situação */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-4, 16px)', alignItems: 'flex-end' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }}>
                        Sentimento <AjudaCampo chave="pm.inbox.sentimento" />
                      </span>
                      <div style={{ display: 'flex', gap: 'var(--ps-space-1, 4px)', flexWrap: 'wrap' }}>
                        {SENTIMENTOS.map((s) => (
                          <button key={s.v} onClick={() => void triarSentimento(it, s.v)} style={selecao(it.sentimento === s.v)}>{s.r}</button>
                        ))}
                      </div>
                    </div>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }}>
                        Situação <AjudaCampo chave="pm.inbox.status" />
                      </span>
                      <select value={it.status} onChange={(e) => void mudarStatus(it, e.target.value)} style={{ ...inputStyle, width: 'auto', minWidth: 160 }}>
                        {STATUS.map((s) => <option key={s.v} value={s.v}>{s.r}</option>)}
                      </select>
                    </label>
                    {it.permalink ? (
                      <a href={it.permalink} target="_blank" rel="noopener noreferrer" style={{ ...chipStyle, cursor: 'pointer', color: 'var(--ps-destaque)', textDecoration: 'none' }}>
                        <Link2 size={13} /> Abrir no canal
                      </a>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* DRAWER: gerir marcações (catálogo da empresa) — RD-98 incluir/editar/excluir */}
      <FormularioLateral
        aberto={gerirAberto}
        aoFechar={() => setGerirAberto(false)}
        titulo="Marcações da caixa"
        subtitulo="Crie, edite e exclua as marcações (tags) que você usa para organizar as mensagens."
        ajudaChave="pm.inbox.marcacoes"
        rodape={
          <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', justifyContent: 'flex-end' }}>
            <button onClick={() => setGerirAberto(false)} style={{ ...chipStyle, cursor: 'pointer', padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)' }}>Fechar</button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }}>
          {mErro ? <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-vermelho)' }}>{mErro}</div> : null}
          <Campo rotulo="Nome da marcação" chave="pm.inbox.marcacao_nome" obrigatorio>
            <input value={mNome} onChange={(e) => setMNome(e.target.value)} placeholder="Elogio, Reclamação, Urgente…" style={inputStyle} />
          </Campo>
          <Campo rotulo="Cor" chave="pm.inbox.marcacao_cor">
            <input value={mCor} onChange={(e) => setMCor(e.target.value)} placeholder="#RRGGBB" style={inputStyle} />
          </Campo>
          <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', justifyContent: 'flex-end' }}>
            {mEditId ? <button onClick={abrirNovaMarcacao} style={{ ...chipStyle, cursor: 'pointer', padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)' }}>Cancelar edição</button> : null}
            <button onClick={() => void salvarMarcacao()} disabled={mSalvando} style={{ ...botaoPri, cursor: mSalvando ? 'wait' : 'pointer', opacity: mSalvando ? 0.7 : 1 }}>
              {mEditId ? <><Pencil size={16} /> Salvar alteração</> : <><Plus size={16} /> Adicionar marcação</>}
            </button>
          </div>

          <div style={{ borderTop: '1px solid var(--ps-borda)', paddingTop: 'var(--ps-space-4, 16px)', display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-2, 8px)' }}>
            {marcacoes.length === 0 ? (
              <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)' }}>Nenhuma marcação ainda. Crie a primeira acima.</div>
            ) : marcacoes.map((m) => (
              <div key={m.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--ps-space-2, 8px)', padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo, 8px)' }}>
                <span style={{ ...chipStyle, borderColor: m.cor || 'var(--ps-borda)', color: m.cor || 'var(--ps-texto-suave)' }}>{m.nome}</span>
                <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)' }}>
                  <button aria-label="Editar marcação" onClick={() => abrirEditarMarcacao(m)} style={{ ...chipStyle, cursor: 'pointer' }}><Pencil size={13} /></button>
                  <button aria-label="Excluir marcação" onClick={() => setMExcluir(m)} style={{ ...chipStyle, cursor: 'pointer', color: 'var(--ps-vermelho)' }}><Trash2 size={13} /></button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </FormularioLateral>

      {/* MODAL: marcar/desmarcar um item */}
      <Modal
        open={!!itemAtual}
        onClose={() => setMarcarDe(null)}
        title="Marcar mensagem"
        subtitle="Ligue ou desligue as marcações desta mensagem."
        maxWidth={460}
        footer={
          <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', justifyContent: 'space-between', alignItems: 'center' }}>
            <button onClick={() => { setMarcarDe(null); abrirNovaMarcacao() }} style={{ ...chipStyle, cursor: 'pointer', padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)' }}><Tag size={14} /> Gerir marcações</button>
            <button onClick={() => setMarcarDe(null)} style={{ ...botaoPri, cursor: 'pointer' }}>Concluir</button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-2, 8px)' }}>
          {marcacoes.length === 0 ? (
            <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)' }}>Nenhuma marcação criada. Use “Gerir marcações” para criar a primeira.</div>
          ) : marcacoes.map((m) => {
            const ligada = !!itemAtual?.marcacoes.some((x) => x.id === m.id)
            return (
              <button key={m.id} onClick={() => itemAtual && void alternarMarcacao(itemAtual, m, !ligada)} style={{ ...selecao(ligada), borderColor: ligada ? (m.cor || 'var(--ps-destaque)') : 'var(--ps-borda)' }}>
                {m.nome}
              </button>
            )
          })}
        </div>
      </Modal>

      {/* MODAL: confirmar exclusão de marcação (sem window.confirm) */}
      <Modal
        open={!!mExcluir}
        onClose={() => setMExcluir(null)}
        title="Excluir marcação"
        subtitle={mExcluir ? `“${mExcluir.nome}” será removida de todas as mensagens.` : undefined}
        maxWidth={460}
        footer={
          <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', justifyContent: 'flex-end' }}>
            <button onClick={() => setMExcluir(null)} style={{ ...chipStyle, cursor: 'pointer', padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)' }}>Cancelar</button>
            <button onClick={() => void confirmarExcluirMarcacao()} disabled={mExcluindo} style={{
              padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)', borderRadius: 'var(--ps-raio-campo, 8px)',
              background: 'var(--ps-vermelho)', color: 'var(--ps-sobre-destaque)',
              fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, border: 'none', cursor: mExcluindo ? 'wait' : 'pointer', opacity: mExcluindo ? 0.7 : 1,
            }}>{mExcluindo ? 'Excluindo…' : 'Excluir'}</button>
          </div>
        }
      >
        <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)' }}>
          A marcação sai do catálogo e das mensagens onde estava aplicada. As mensagens em si não são apagadas.
        </div>
      </Modal>
    </PaginaPremium>
  )
}
