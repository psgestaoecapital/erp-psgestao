'use client'
// AUTOMAÇÃO DE MARKETING · P&M · tela 126 · reqs 17247ee6 (e-mail marketing com dados do CRM) + ebbdf06b
// (nutrição de leads por comportamento) · fatia 2 (TELA).
//
// Liga a tela às RPCs da fatia 1 (banco): lista/cria/edita/exclui SEQUÊNCIAS e edita os PASSOS (e-mails) de cada
// uma. O corpo e o assunto aceitam campos do CRM ({{nome}}, {{empresa}}). RD-42 (estado honesto): enquanto a conta
// de e-mail do próprio cliente não está conectada (provedor_conectado = false), a tela mostra "conecte sua conta"
// e NADA é disparado — a conexão real do provedor é fatia posterior (sensível).
//
// RD-106: casco do kit premium (PaginaPremium/FormularioLateral/EstadosTela), só tokens --ps-*, sem hex/emoji,
// sem window.alert/confirm. RD-95: "?" (AjudaCampo) em todo campo. RD-98: incluir/editar/excluir visíveis.
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FormularioLateral, CampoFormulario } from '@/components/comum/FormularioLateral'
import { EstadoVazio, Esqueleto, ErroAmigavel } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import Modal from '@/components/ui/Modal'
import { Send, Plus, Pencil, Trash2, Mail, Clock, PauseCircle, PlayCircle, PlugZap } from 'lucide-react'

type Sequencia = {
  id: string
  nome: string
  objetivo: string | null
  gatilho_tipo: 'etapa_lead' | 'origem' | 'manual'
  gatilho_valor: string | null
  provedor: string
  provedor_conectado: boolean
  ativo: boolean
  criado_em: string
  n_passos: number
}
type Passo = { id: string; ordem: number; atraso_dias: number; assunto: string; corpo: string }

// Invólucro de campo do kit (RD-95): expõe `chave` e renderiza o CampoFormulario com rótulo + "?" (AjudaCampo).
// Mesmo padrão das demais telas P&M (ex.: Mídia/CampoPI), reconhecido pelo gate check-ajuda-campo.
function Campo({ rotulo, chave, obrigatorio, children }: { rotulo: string; chave: string; obrigatorio?: boolean; children: ReactNode }) {
  return <CampoFormulario rotulo={rotulo} ajudaChave={chave} obrigatorio={obrigatorio}>{children}</CampoFormulario>
}

const GATILHOS: { v: Sequencia['gatilho_tipo']; l: string }[] = [
  { v: 'manual', l: 'Só quando eu disparar (manual)' },
  { v: 'etapa_lead', l: 'Quando o lead chega numa etapa do funil' },
  { v: 'origem', l: 'Quando o lead vem de uma origem' },
]
const rotuloGatilho = (s: Sequencia) => {
  const base = GATILHOS.find((g) => g.v === s.gatilho_tipo)?.l ?? 'Manual'
  return s.gatilho_tipo === 'manual' || !s.gatilho_valor ? base : `${base}: ${s.gatilho_valor}`
}

// Erro em linguagem do usuário (CEO 01/12: todo aviso diz POR QUE não salvou). Mapeia os códigos das RPCs.
function msgErro(codigo?: string | null, fallback?: unknown): string {
  switch (codigo) {
    case 'company_obrigatorio': return 'Selecione uma empresa para ver e criar sequências.'
    case 'nome_obrigatorio': return 'Dê um nome à sequência antes de salvar.'
    case 'gatilho_invalido': return 'Escolha quando a sequência começa.'
    case 'assunto_obrigatorio': return 'Todo e-mail precisa de um assunto — preencha o campo Assunto.'
    case 'sequencia_nao_encontrada': return 'Esta sequência não existe mais. Atualize a lista e tente de novo.'
    case 'passo_nao_encontrado': return 'Este passo não existe mais. Atualize a sequência e tente de novo.'
    case 'parametros_obrigatorios': return 'Faltou um dado obrigatório. Revise os campos e tente de novo.'
    default: return erroAmigavel(fallback, 'Não foi possível salvar. Tente de novo.')
  }
}

export default function MarketingAutomacaoPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [seqs, setSeqs] = useState<Sequencia[]>([])

  // editor de sequência (drawer)
  const [editarAberto, setEditarAberto] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [fNome, setFNome] = useState('')
  const [fObjetivo, setFObjetivo] = useState('')
  const [fGatilho, setFGatilho] = useState<Sequencia['gatilho_tipo']>('manual')
  const [fGatilhoValor, setFGatilhoValor] = useState('')
  const [fAtivo, setFAtivo] = useState(true)
  const [erroForm, setErroForm] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)

  // passos do item aberto
  const [passosDe, setPassosDe] = useState<Sequencia | null>(null)
  const [passos, setPassos] = useState<Passo[]>([])
  const [passosCarregando, setPassosCarregando] = useState(false)

  // editor de passo (modal)
  const [passoAberto, setPassoAberto] = useState(false)
  const [passoId, setPassoId] = useState<string | null>(null)
  const [pAtraso, setPAtraso] = useState('0')
  const [pAssunto, setPAssunto] = useState('')
  const [pCorpo, setPCorpo] = useState('')
  const [erroPasso, setErroPasso] = useState<string | null>(null)
  const [salvandoPasso, setSalvandoPasso] = useState(false)

  // exclusão (confirmação pelo modal do kit — sem window.confirm)
  const [excluirSeq, setExcluirSeq] = useState<Sequencia | null>(null)
  const [excluirMotivo, setExcluirMotivo] = useState('')
  const [excluindo, setExcluindo] = useState(false)

  const carregar = useCallback(async () => {
    if (!empresa) { setCarregando(false); setErro(msgErro('company_obrigatorio')); return }
    setCarregando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_pm_marketing_sequencias', { p_company_id: empresa })
    if (error) { setErro(erroAmigavel(error)); setCarregando(false); return }
    if (data && data.ok === false) { setErro(msgErro(data.erro)); setCarregando(false); return }
    setSeqs((data?.sequencias ?? []) as Sequencia[])
    setCarregando(false)
  }, [empresa])

  useEffect(() => { void carregar() }, [carregar])

  const abrirNova = () => {
    setEditId(null); setFNome(''); setFObjetivo(''); setFGatilho('manual'); setFGatilhoValor('')
    setFAtivo(true); setErroForm(null); setEditarAberto(true)
  }
  const abrirEditar = (s: Sequencia) => {
    setEditId(s.id); setFNome(s.nome); setFObjetivo(s.objetivo ?? ''); setFGatilho(s.gatilho_tipo)
    setFGatilhoValor(s.gatilho_valor ?? ''); setFAtivo(s.ativo); setErroForm(null); setEditarAberto(true)
  }

  const salvarSeq = async () => {
    if (!empresa) { setErroForm(msgErro('company_obrigatorio')); return }
    if (!fNome.trim()) { setErroForm(msgErro('nome_obrigatorio')); return }
    setSalvando(true); setErroForm(null)
    const { data, error } = await supabase.rpc('fn_pm_marketing_sequencia_salvar', {
      p_company_id: empresa, p_id: editId, p_nome: fNome.trim(),
      p_objetivo: fObjetivo.trim() || null, p_gatilho_tipo: fGatilho,
      p_gatilho_valor: fGatilho === 'manual' ? null : (fGatilhoValor.trim() || null), p_ativo: fAtivo,
    })
    setSalvando(false)
    if (error) { setErroForm(erroAmigavel(error)); return }
    if (data && data.ok === false) { setErroForm(msgErro(data.erro)); return }
    setEditarAberto(false)
    await carregar()
  }

  const abrirPassos = async (s: Sequencia) => {
    setPassosDe(s); setPassos([]); setPassosCarregando(true)
    const { data, error } = await supabase.rpc('fn_pm_marketing_sequencia_detalhe', { p_company_id: empresa, p_id: s.id })
    setPassosCarregando(false)
    if (error || (data && data.ok === false)) { setPassosDe(null); setErro(msgErro(data?.erro, error)); return }
    setPassos((data?.passos ?? []) as Passo[])
  }
  const recarregarPassos = async () => {
    if (!passosDe) return
    const { data } = await supabase.rpc('fn_pm_marketing_sequencia_detalhe', { p_company_id: empresa, p_id: passosDe.id })
    if (data?.ok) setPassos((data.passos ?? []) as Passo[])
  }

  const abrirNovoPasso = () => {
    setPassoId(null); setPAtraso(String(passos.length === 0 ? 0 : 3)); setPAssunto(''); setPCorpo('')
    setErroPasso(null); setPassoAberto(true)
  }
  const abrirEditarPasso = (p: Passo) => {
    setPassoId(p.id); setPAtraso(String(p.atraso_dias)); setPAssunto(p.assunto); setPCorpo(p.corpo)
    setErroPasso(null); setPassoAberto(true)
  }
  const salvarPasso = async () => {
    if (!passosDe || !empresa) return
    if (!pAssunto.trim()) { setErroPasso(msgErro('assunto_obrigatorio')); return }
    setSalvandoPasso(true); setErroPasso(null)
    const ordem = passoId ? passos.find((p) => p.id === passoId)?.ordem ?? passos.length + 1 : passos.length + 1
    const { data, error } = await supabase.rpc('fn_pm_marketing_passo_salvar', {
      p_company_id: empresa, p_sequencia_id: passosDe.id, p_id: passoId,
      p_ordem: ordem, p_atraso_dias: Number(pAtraso) || 0, p_assunto: pAssunto.trim(), p_corpo: pCorpo,
    })
    setSalvandoPasso(false)
    if (error) { setErroPasso(erroAmigavel(error)); return }
    if (data && data.ok === false) { setErroPasso(msgErro(data.erro)); return }
    setPassoAberto(false)
    await recarregarPassos()
    await carregar()
  }
  const removerPasso = async (p: Passo) => {
    if (!empresa) return
    const { data, error } = await supabase.rpc('fn_pm_marketing_passo_remover', { p_company_id: empresa, p_id: p.id })
    if (error || (data && data.ok === false)) { setErro(msgErro(data?.erro, error)); return }
    await recarregarPassos()
    await carregar()
  }

  const confirmarExcluir = async () => {
    if (!excluirSeq || !empresa) return
    setExcluindo(true)
    const { data, error } = await supabase.rpc('fn_pm_marketing_sequencia_excluir', {
      p_company_id: empresa, p_id: excluirSeq.id, p_motivo: excluirMotivo.trim() || null,
    })
    setExcluindo(false)
    if (error || (data && data.ok === false)) { setErro(msgErro(data?.erro, error)); return }
    setExcluirSeq(null); setExcluirMotivo('')
    if (passosDe?.id === excluirSeq.id) setPassosDe(null)
    await carregar()
  }

  const inputStyle: CSSProperties = {
    width: '100%', padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)',
    border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo, 8px)',
    background: 'var(--ps-superficie)', color: 'var(--ps-texto)',
    fontFamily: 'var(--ps-font-body, system-ui), sans-serif', fontSize: 'var(--ps-fs-sm, 14px)',
  }
  const chipStyle: CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-1, 4px)',
    padding: '2px var(--ps-space-2, 8px)', borderRadius: 'var(--ps-raio-campo, 8px)',
    fontSize: 'var(--ps-fs-xs, 12px)', border: '1px solid var(--ps-borda)',
    color: 'var(--ps-texto-suave)',
  }

  return (
    <PaginaPremium
      titulo="Automação de marketing"
      subtitulo="Sequências de e-mail que nutrem os leads da agência conforme o comportamento deles."
      ajudaChave="pm.marketing.tela"
      acaoPrincipal={
        <button onClick={abrirNova} style={{
          display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)',
          padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)', borderRadius: 'var(--ps-raio-campo, 8px)',
          background: 'var(--ps-destaque)', color: 'var(--ps-sobre-destaque)',
          fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, border: 'none', cursor: 'pointer',
        }}>
          <Plus size={16} /> Nova sequência
        </button>
      }
    >
      {carregando ? (
        <Esqueleto linhas={4} />
      ) : erro ? (
        <ErroAmigavel descricao={erro} aoTentar={() => void carregar()} />
      ) : seqs.length === 0 ? (
        <EstadoVazio
          titulo="Nenhuma sequência ainda"
          descricao="Crie uma sequência de e-mails para nutrir os leads que chegam no seu funil — com atraso entre os e-mails e os dados do CRM já preenchidos."
          icone={<Send size={28} strokeWidth={1.75} />}
          acao={
            <button onClick={abrirNova} style={{
              display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)',
              padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)', borderRadius: 'var(--ps-raio-campo, 8px)',
              background: 'var(--ps-destaque)', color: 'var(--ps-sobre-destaque)',
              fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, border: 'none', cursor: 'pointer',
            }}>
              <Plus size={16} /> Criar primeira sequência
            </button>
          }
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-3, 12px)' }}>
          {seqs.map((s) => {
            const aberto = passosDe?.id === s.id
            return (
              <div key={s.id} style={{
                background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)',
                borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-4, 16px)',
              }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--ps-space-3, 12px)', justifyContent: 'space-between' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)' }}>
                      <span style={{ fontFamily: 'var(--ps-font-title, system-ui), sans-serif', fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 700, color: 'var(--ps-texto)' }}>{s.nome}</span>
                      <span style={chipStyle}>
                        {s.ativo ? <PlayCircle size={14} color="var(--ps-verde)" /> : <PauseCircle size={14} color="var(--ps-texto-suave)" />}
                        {s.ativo ? 'Ativa' : 'Pausada'}
                      </span>
                    </div>
                    {s.objetivo ? <div style={{ marginTop: 4, fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)' }}>{s.objetivo}</div> : null}
                    <div style={{ marginTop: 'var(--ps-space-2, 8px)', display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-2, 8px)' }}>
                      <span style={chipStyle}><Clock size={14} /> {rotuloGatilho(s)}</span>
                      <span style={chipStyle}><Mail size={14} /> {s.n_passos} {s.n_passos === 1 ? 'e-mail' : 'e-mails'}</span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)' }}>
                    <button onClick={() => (aberto ? setPassosDe(null) : void abrirPassos(s))} style={{ ...chipStyle, cursor: 'pointer', background: aberto ? 'color-mix(in srgb, var(--ps-destaque) 10%, var(--ps-superficie))' : 'var(--ps-superficie)' }}>
                      {aberto ? 'Fechar e-mails' : 'Ver e-mails'}
                    </button>
                    <button aria-label="Editar sequência" onClick={() => abrirEditar(s)} style={{ ...chipStyle, cursor: 'pointer' }}><Pencil size={14} /> Editar</button>
                    <button aria-label="Excluir sequência" onClick={() => { setExcluirSeq(s); setExcluirMotivo('') }} style={{ ...chipStyle, cursor: 'pointer', color: 'var(--ps-vermelho)' }}><Trash2 size={14} /> Excluir</button>
                  </div>
                </div>

                {aberto ? (
                  <div style={{ marginTop: 'var(--ps-space-4, 16px)', borderTop: '1px solid var(--ps-borda)', paddingTop: 'var(--ps-space-4, 16px)' }}>
                    {/* RD-42: estado honesto do provedor de e-mail */}
                    {!s.provedor_conectado ? (
                      <div style={{
                        display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)',
                        padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)', marginBottom: 'var(--ps-space-3, 12px)',
                        borderRadius: 'var(--ps-raio-campo, 8px)', border: '1px solid var(--ps-borda)',
                        background: 'color-mix(in srgb, var(--ps-destaque) 8%, var(--ps-superficie))',
                        fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto)',
                      }}>
                        <PlugZap size={16} color="var(--ps-destaque)" />
                        <span>Conecte a conta de e-mail do cliente (em Integrações) para esta sequência começar a disparar. Até lá ela fica pronta, mas nada é enviado.</span>
                        <AjudaCampo chave="pm.marketing.provedor" />
                      </div>
                    ) : null}

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'var(--ps-space-2, 8px)' }}>
                      <span style={{ display: 'flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto)' }}>
                        E-mails da sequência <AjudaCampo chave="pm.marketing.passo_assunto" />
                      </span>
                      <button onClick={abrirNovoPasso} style={{ ...chipStyle, cursor: 'pointer', color: 'var(--ps-destaque)' }}><Plus size={14} /> Novo e-mail</button>
                    </div>

                    {passosCarregando ? (
                      <Esqueleto linhas={2} />
                    ) : passos.length === 0 ? (
                      <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)' }}>
                        Nenhum e-mail ainda. Use “Novo e-mail” para montar o primeiro passo da sequência.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-2, 8px)' }}>
                        {passos.map((p) => (
                          <div key={p.id} style={{
                            display: 'flex', alignItems: 'center', gap: 'var(--ps-space-3, 12px)', justifyContent: 'space-between',
                            padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)', borderRadius: 'var(--ps-raio-campo, 8px)',
                            border: '1px solid var(--ps-borda)',
                          }}>
                            <div style={{ minWidth: 0 }}>
                              <span style={chipStyle}><Clock size={14} /> {p.atraso_dias === 0 ? 'Na entrada' : `+${p.atraso_dias} ${p.atraso_dias === 1 ? 'dia' : 'dias'}`}</span>
                              <div style={{ marginTop: 4, fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.assunto}</div>
                            </div>
                            <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)' }}>
                              <button aria-label="Editar e-mail" onClick={() => abrirEditarPasso(p)} style={{ ...chipStyle, cursor: 'pointer' }}><Pencil size={14} /></button>
                              <button aria-label="Remover e-mail" onClick={() => void removerPasso(p)} style={{ ...chipStyle, cursor: 'pointer', color: 'var(--ps-vermelho)' }}><Trash2 size={14} /></button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      )}

      {/* DRAWER: criar/editar sequência */}
      <FormularioLateral
        aberto={editarAberto}
        aoFechar={() => setEditarAberto(false)}
        titulo={editId ? 'Editar sequência' : 'Nova sequência'}
        subtitulo="Dê um nome, defina quando ela começa e salve. Os e-mails você monta depois, na própria sequência."
        ajudaChave="pm.marketing.tela"
        rodape={
          <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', justifyContent: 'flex-end' }}>
            <button onClick={() => setEditarAberto(false)} style={{ ...chipStyle, cursor: 'pointer', padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)' }}>Cancelar</button>
            <button onClick={() => void salvarSeq()} disabled={salvando} style={{
              padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)', borderRadius: 'var(--ps-raio-campo, 8px)',
              background: 'var(--ps-destaque)', color: 'var(--ps-sobre-destaque)',
              fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, border: 'none', cursor: salvando ? 'wait' : 'pointer', opacity: salvando ? 0.7 : 1,
            }}>{salvando ? 'Salvando…' : 'Salvar'}</button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }}>
          {erroForm ? <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-vermelho)' }}>{erroForm}</div> : null}
          <Campo rotulo="Nome da sequência" chave="pm.marketing.nome" obrigatorio>
            <input value={fNome} onChange={(e) => setFNome(e.target.value)} placeholder="Boas-vindas ao lead novo" style={inputStyle} />
          </Campo>
          <Campo rotulo="Objetivo" chave="pm.marketing.objetivo">
            <input value={fObjetivo} onChange={(e) => setFObjetivo(e.target.value)} placeholder="Apresentar a agência e marcar a primeira reunião" style={inputStyle} />
          </Campo>
          <Campo rotulo="Quando começa" chave="pm.marketing.gatilho" obrigatorio>
            <select value={fGatilho} onChange={(e) => setFGatilho(e.target.value as Sequencia['gatilho_tipo'])} style={inputStyle}>
              {GATILHOS.map((g) => <option key={g.v} value={g.v}>{g.l}</option>)}
            </select>
          </Campo>
          {fGatilho !== 'manual' ? (
            <Campo rotulo={fGatilho === 'etapa_lead' ? 'Etapa do funil' : 'Origem do lead'} chave="pm.marketing.gatilho_valor">
              <input value={fGatilhoValor} onChange={(e) => setFGatilhoValor(e.target.value)} placeholder={fGatilho === 'etapa_lead' ? 'Qualificado' : 'Site'} style={inputStyle} />
            </Campo>
          ) : null}
          <Campo rotulo="Ativa" chave="pm.marketing.ativo">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)', fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto)', cursor: 'pointer' }}>
              <input type="checkbox" checked={fAtivo} onChange={(e) => setFAtivo(e.target.checked)} />
              {fAtivo ? 'A sequência está valendo e recebe leads.' : 'Pausada: guarda os passos, mas não dispara.'}
            </span>
          </Campo>
        </div>
      </FormularioLateral>

      {/* MODAL: criar/editar passo (e-mail) */}
      <Modal
        open={passoAberto}
        onClose={() => setPassoAberto(false)}
        title={passoId ? 'Editar e-mail' : 'Novo e-mail'}
        subtitle="Use {{nome}} e {{empresa}} para personalizar com os dados do lead no CRM."
        maxWidth={560}
        footer={
          <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', justifyContent: 'flex-end' }}>
            <button onClick={() => setPassoAberto(false)} style={{ ...chipStyle, cursor: 'pointer', padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)' }}>Cancelar</button>
            <button onClick={() => void salvarPasso()} disabled={salvandoPasso} style={{
              padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)', borderRadius: 'var(--ps-raio-campo, 8px)',
              background: 'var(--ps-destaque)', color: 'var(--ps-sobre-destaque)',
              fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, border: 'none', cursor: salvandoPasso ? 'wait' : 'pointer', opacity: salvandoPasso ? 0.7 : 1,
            }}>{salvandoPasso ? 'Salvando…' : 'Salvar e-mail'}</button>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }}>
          {erroPasso ? <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-vermelho)' }}>{erroPasso}</div> : null}
          <Campo rotulo="Atraso (dias)" chave="pm.marketing.passo_atraso">
            <input type="number" min={0} max={365} value={pAtraso} onChange={(e) => setPAtraso(e.target.value)} style={inputStyle} />
          </Campo>
          <Campo rotulo="Assunto do e-mail" chave="pm.marketing.passo_assunto" obrigatorio>
            <input value={pAssunto} onChange={(e) => setPAssunto(e.target.value)} placeholder="Olá {{nome}}, uma ideia para a {{empresa}}" style={inputStyle} />
          </Campo>
          <Campo rotulo="Corpo do e-mail" chave="pm.marketing.passo_corpo">
            <textarea value={pCorpo} onChange={(e) => setPCorpo(e.target.value)} rows={6} placeholder="Oi {{nome}}, vi que a {{empresa}} está crescendo..." style={{ ...inputStyle, resize: 'vertical', fontFamily: 'var(--ps-font-body, system-ui), sans-serif' }} />
          </Campo>
        </div>
      </Modal>

      {/* MODAL: confirmar exclusão (sem window.confirm) */}
      <Modal
        open={!!excluirSeq}
        onClose={() => setExcluirSeq(null)}
        title="Excluir sequência"
        subtitle={excluirSeq ? `“${excluirSeq.nome}” sai da lista. Diga por quê (fica no histórico).` : undefined}
        maxWidth={460}
        footer={
          <div style={{ display: 'flex', gap: 'var(--ps-space-2, 8px)', justifyContent: 'flex-end' }}>
            <button onClick={() => setExcluirSeq(null)} style={{ ...chipStyle, cursor: 'pointer', padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)' }}>Cancelar</button>
            <button onClick={() => void confirmarExcluir()} disabled={excluindo} style={{
              padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)', borderRadius: 'var(--ps-raio-campo, 8px)',
              background: 'var(--ps-vermelho)', color: 'var(--ps-sobre-destaque)',
              fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, border: 'none', cursor: excluindo ? 'wait' : 'pointer', opacity: excluindo ? 0.7 : 1,
            }}>{excluindo ? 'Excluindo…' : 'Excluir'}</button>
          </div>
        }
      >
        <Campo rotulo="Motivo" chave="pm.marketing.tela">
          <input value={excluirMotivo} onChange={(e) => setExcluirMotivo(e.target.value)} placeholder="Campanha encerrada" style={inputStyle} />
        </Campo>
      </Modal>
    </PaginaPremium>
  )
}
