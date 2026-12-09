'use client'

// "Notas pendentes" · remessas com RETORNO ESPERADO (Eng. Chefe 08/12) — generaliza o controle "em remessa" de ativo
// imobilizado (#5167 b) para ativo/obra, CONSERTO, comodato e demonstração, numa lista só com filtro por tipo.
// Duas situações por remessa de conserto: PENDENTE DE RETORNO (o que não voltou) e PENDENTE DE FATURAMENTO (voltou e
// falta a cobrança da oficina). Tudo pelas RPCs guardadas fn_fiscal_remessa_* (fail-closed por empresa); o casamento
// do retorno pela chave da remessa é automático (sem chave, a lista sugere e pede confirmação).
// Mobile 390px: tudo empilha, alvos de toque >= 44px, formulários sobem de baixo.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import {
  PackageCheck, PackageOpen, ChevronDown, ChevronRight, Loader2, AlertCircle, Undo2, X, Wrench, Receipt,
  ClipboardList, AlertTriangle, CheckCircle2, Link2, RotateCcw,
} from 'lucide-react'

type Tipo = 'ativo' | 'conserto' | 'comodato' | 'demonstracao'
type Situacao = 'pendentes' | 'pendente_retorno' | 'pendente_faturamento' | 'encerradas'

interface Item {
  idx: number; ferramenta: string | null; descricao_nota: string | null; codigo: string | null
  serie: string | null; defeito: string | null; quantidade: number; retornado: number; pendente: number
}
interface Retorno {
  id: string; seq: number; origem: 'manual' | 'chave' | 'sugestao_confirmada'; retorno_cfop: string
  retorno_numero: string | null; data_retorno: string; motivo: string | null; itens: { idx: number; quantidade: number }[] | null
}
interface Sugestao { nfe_recebida_id: string; numero: string | null; data_emissao: string | null; valor_total: number | null; itens_iguais: number; valor_confere: boolean }
interface SugestaoFat { modo: 'nfe' | 'nfse'; id: string; numero: string | null; data_emissao: string | null; valor_total: number | null }
interface Remessa {
  nfe_id: string; tipo: Tipo; tipo_rotulo: string; chave: string | null; numero: string | null; data_emissao: string | null
  destinatario: string | null; valor_total: number | null; cfop_saida: string | null; cfops_retorno: string[]
  previsao_retorno: string | null; dias_fora: number | null; itens: Item[]; retornos: Retorno[]; retorno_derivado: boolean
  pendente_retorno: boolean; pendente_faturamento: boolean
  faturamento: { controla: boolean; situacao: 'nao_se_aplica' | 'aguardando_retorno' | 'pendente' | 'faturado' | 'sem_cobranca'; motivo: string | null; pagar_ids: string[]; faturado_em: string | null }
  alerta: 'vermelho' | 'ambar' | null
  prazo_icms: { situacao: 'confirmado' | 'a_confirmar'; uf: string | null; dias: number | null; base_legal: string | null; fonte_url: string | null; vence_em: string | null } | null
  sugestoes_retorno: Sugestao[]; sugestoes_faturamento: SugestaoFat[]
}
interface Totais { total: number; pendente_retorno: number; pendente_faturamento: number; encerradas: number; por_tipo: Partial<Record<Tipo, number>> }
type Resp = { ok?: boolean; erro?: string; mensagem?: string; totais?: Totais; remessas?: Remessa[]; tipos?: { codigo: Tipo; rotulo: string }[] }

const fmtBRL = (v: number | null) => v == null ? '—' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)
const fmtData = (iso: string | null) => { if (!iso) return '—'; try { return new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('pt-BR') } catch { return '—' } }
const fmtCfop = (c: string | null | undefined) => (c && c.length === 4 ? `${c[0]}.${c.slice(1)}` : c ?? '—')
const hoje = () => new Date().toISOString().slice(0, 10)
const inputCls = 'w-full px-3 py-2.5 min-h-[44px] text-[13px] border border-[#3D2314]/15 rounded-lg bg-white'
const rotuloCls = 'text-[12px] font-medium text-[#3D2314]/80 flex items-center gap-1.5 mb-1'
const ORIGEM: Record<Retorno['origem'], string> = { manual: 'registrado à mão', chave: 'NF da oficina com a chave', sugestao_confirmada: 'NF sugerida, confirmada' }
const SITUACOES: { v: Situacao; rot: string }[] = [
  { v: 'pendentes', rot: 'Pendentes' },
  { v: 'pendente_retorno', rot: 'Pendente de retorno' },
  { v: 'pendente_faturamento', rot: 'Pendente de faturamento' },
  { v: 'encerradas', rot: 'Encerradas' },
]
const TIPOS: { v: Tipo | null; rot: string }[] = [
  { v: null, rot: 'Todos' }, { v: 'ativo', rot: 'Ativo / obra' }, { v: 'conserto', rot: 'Conserto' },
  { v: 'comodato', rot: 'Comodato' }, { v: 'demonstracao', rot: 'Demonstração' },
]

function erroDe(r: { mensagem?: string; erro?: string } | null | undefined, padrao: string) {
  if (r?.mensagem) return r.mensagem
  if (r?.erro === 'sem_acesso') return 'Você não tem acesso a esta empresa.'
  return padrao
}

function Modal({ titulo, ajuda, onFechar, children }: { titulo: string; ajuda: string; onFechar: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onFechar}>
      <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl p-4 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-[15px] font-medium text-[#3D2314] flex items-center gap-1.5">{titulo} <AjudaCampo chave={ajuda} /></h3>
          <button type="button" onClick={onFechar} aria-label="Fechar" className="p-2 -mr-2 min-h-[44px] min-w-[44px] flex items-center justify-center text-[#3D2314]/50 hover:text-[#3D2314]"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  )
}

export default function RemessaRetornoControle({ companyId }: { companyId: string | null }) {
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [aberto, setAberto] = useState(false)
  const [tipo, setTipo] = useState<Tipo | null>(null)
  const [situacao, setSituacao] = useState<Situacao>('pendentes')
  const [totais, setTotais] = useState<Totais | null>(null)
  const [totaisGerais, setTotaisGerais] = useState<Totais | null>(null)
  const [remessas, setRemessas] = useState<Remessa[]>([])
  const [expandida, setExpandida] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  // modais
  const [modalRetorno, setModalRetorno] = useState<{ r: Remessa; sugestao?: Sugestao } | null>(null)
  const [modalItens, setModalItens] = useState<Remessa | null>(null)
  const [modalFat, setModalFat] = useState<Remessa | null>(null)
  const [modalDesfazer, setModalDesfazer] = useState<{ r: Remessa; alvo: 'retorno' | 'faturamento'; retorno?: Retorno } | null>(null)

  const carregar = useCallback(async () => {
    if (!companyId) return
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_fiscal_remessa_retorno_pendentes', {
      p_company_id: companyId, p_tipo: tipo, p_situacao: situacao, p_de: null, p_ate: null,
    })
    const r = (data ?? {}) as Resp
    if (error || !r.ok) { setErro(error ? 'Não foi possível carregar as notas pendentes. Tente de novo em instantes.' : erroDe(r, 'Controle indisponível.')); setLoading(false); return }
    setTotais(r.totais ?? null)
    if (tipo === null) setTotaisGerais(r.totais ?? null)
    setRemessas(r.remessas ?? [])
    setLoading(false)
  }, [companyId, tipo, situacao])

  // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega a lista quando a empresa, o filtro ou o recarregar mudam
  useEffect(() => { carregar() }, [carregar, reloadKey])
  const recarregar = () => setReloadKey((k) => k + 1)

  const geral = totaisGerais ?? totais
  const pendRet = geral?.pendente_retorno ?? 0
  const pendFat = geral?.pendente_faturamento ?? 0
  const alertas = useMemo(() => remessas.filter((r) => r.alerta).length, [remessas])

  // Sem nenhuma remessa com retorno esperado nesta empresa: o controle não é relevante — não ocupa a tela.
  if (!companyId) return null
  if (!loading && !erro && (geral?.total ?? 0) === 0 && tipo === null) return null

  const contagem = (s: Situacao) => s === 'pendente_retorno' ? totais?.pendente_retorno : s === 'pendente_faturamento' ? totais?.pendente_faturamento
    : s === 'encerradas' ? totais?.encerradas : (totais ? totais.total - totais.encerradas : undefined)

  return (
    <div className="bg-white border border-[#3D2314]/10 rounded-xl mb-4 overflow-hidden" data-testid="remessa-retorno-controle">
      <button type="button" onClick={() => setAberto((a) => !a)} aria-expanded={aberto}
        className="w-full flex items-center justify-between gap-2 px-4 py-3 min-h-[44px] hover:bg-[#3D2314]/[0.03] text-left">
        <span className="flex items-center gap-2 text-[14px] font-medium text-[#3D2314]">
          {pendRet + pendFat > 0 ? <PackageOpen size={16} className="text-[#C8941A] shrink-0" /> : <PackageCheck size={16} className="text-[#2F7D46] shrink-0" />}
          Notas pendentes
          <AjudaCampo chave="fiscal.remessa_retorno.painel" />
        </span>
        <span className="flex items-center gap-1.5 flex-wrap justify-end">
          <span className={`text-[11.5px] font-semibold px-2.5 py-1 rounded-full ${pendRet > 0 ? 'bg-[#FBEFD6] text-[#8B5612]' : 'bg-[#E8F3EC] text-[#2F7D46]'}`}>
            {pendRet} a voltar
          </span>
          {pendFat > 0 && <span className="text-[11.5px] font-semibold px-2.5 py-1 rounded-full bg-[#EDE7F6] text-[#4A3A7A]">{pendFat} a faturar</span>}
          {aberto ? <ChevronDown size={16} className="text-[#3D2314]/50" /> : <ChevronRight size={16} className="text-[#3D2314]/50" />}
        </span>
      </button>

      {aberto && (
        <div className="border-t border-[#3D2314]/10 px-3 sm:px-4 py-3">
          <p className="text-[12px] text-[#3D2314]/70 mb-3">
            Remessas que saíram e precisam voltar (ativo/obra, conserto, comodato, demonstração) e, no conserto, a cobrança da oficina que falta lançar.
          </p>

          {/* filtro de tipo */}
          <div className="mb-2">
            <span className="text-[11px] font-medium text-[#3D2314]/60 flex items-center gap-1 mb-1">Tipo <AjudaCampo chave="fiscal.remessa_retorno.filtro_tipo" /></span>
            <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1" role="group" aria-label="Filtro de tipo">
              {TIPOS.map((t) => {
                const n = t.v ? geral?.por_tipo?.[t.v] ?? 0 : (geral ? geral.total - geral.encerradas : 0)
                const ativo = tipo === t.v
                return (
                  <button key={t.rot} type="button" onClick={() => { setTipo(t.v); setExpandida(null) }} data-testid={`remessa-filtro-tipo-${t.v ?? 'todos'}`}
                    className={`shrink-0 px-3 min-h-[40px] text-[12px] font-medium rounded-full border whitespace-nowrap ${ativo ? 'bg-[#3D2314] text-white border-[#3D2314]' : 'bg-white text-[#3D2314]/80 border-[#3D2314]/15 hover:bg-[#3D2314]/5'}`}>
                    {t.rot}{n > 0 ? ` (${n})` : ''}
                  </button>
                )
              })}
            </div>
          </div>

          {/* filtro de situação */}
          <label className="block mb-3 sm:max-w-xs">
            <span className="text-[11px] font-medium text-[#3D2314]/60 flex items-center gap-1 mb-1">Situação <AjudaCampo chave="fiscal.remessa_retorno.filtro_situacao" /></span>
            <select value={situacao} onChange={(e) => { setSituacao(e.target.value as Situacao); setExpandida(null) }} data-testid="remessa-filtro-situacao" className={inputCls}>
              {SITUACOES.map((s) => { const n = contagem(s.v); return <option key={s.v} value={s.v}>{s.rot}{n != null ? ` (${n})` : ''}</option> })}
            </select>
          </label>

          {alertas > 0 && (
            <div className="mb-3 text-[12px] text-[#8B5612] bg-[#FBEFD6] rounded-lg px-3 py-2 flex items-start gap-1.5">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {alertas} remessa(s) com alerta nesta lista — as mais urgentes estão no topo.
              <AjudaCampo chave="fiscal.remessa_retorno.alerta" />
            </div>
          )}

          {loading ? (
            <div className="py-6 flex justify-center"><Loader2 className="animate-spin text-[#C8941A]" size={20} /></div>
          ) : erro ? (
            <div className="text-[12.5px] text-[#791F1F] flex items-center gap-2"><AlertCircle size={14} /> {erro}</div>
          ) : remessas.length === 0 ? (
            <div className="py-6 text-center text-[12.5px] text-[#3D2314]/60">
              {situacao === 'encerradas' ? 'Nenhuma remessa encerrada com este filtro.' : 'Nada pendente com este filtro — tudo que saiu já voltou e foi faturado.'}
              {situacao !== 'encerradas' && (
                <div className="mt-2"><a href="/dashboard/fiscal/nfe/remessa" className="text-[#8B5612] underline">Emitir uma remessa</a></div>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {remessas.map((r) => (
                <LinhaRemessa key={r.nfe_id} r={r} aberta={expandida === r.nfe_id}
                  onAlternar={() => setExpandida((e) => e === r.nfe_id ? null : r.nfe_id)}
                  onRetorno={(sugestao) => setModalRetorno({ r, sugestao })}
                  onItens={() => setModalItens(r)}
                  onFaturamento={() => setModalFat(r)}
                  onDesfazer={(alvo, retorno) => setModalDesfazer({ r, alvo, retorno })} />
              ))}
            </div>
          )}
        </div>
      )}

      {modalRetorno && companyId && (
        <ModalRetorno companyId={companyId} r={modalRetorno.r} sugestao={modalRetorno.sugestao}
          onFechar={() => setModalRetorno(null)} onOk={() => { setModalRetorno(null); recarregar() }} />
      )}
      {modalItens && companyId && (
        <ModalItens companyId={companyId} r={modalItens} onFechar={() => setModalItens(null)} onOk={() => { setModalItens(null); recarregar() }} />
      )}
      {modalFat && companyId && (
        <ModalFaturamento companyId={companyId} r={modalFat} onFechar={() => setModalFat(null)} onOk={() => { setModalFat(null); recarregar() }} />
      )}
      {modalDesfazer && companyId && (
        <ModalDesfazer companyId={companyId} {...modalDesfazer} onFechar={() => setModalDesfazer(null)} onOk={() => { setModalDesfazer(null); recarregar() }} />
      )}
    </div>
  )
}

function LinhaRemessa({ r, aberta, onAlternar, onRetorno, onItens, onFaturamento, onDesfazer }: {
  r: Remessa; aberta: boolean; onAlternar: () => void; onRetorno: (s?: Sugestao) => void; onItens: () => void
  onFaturamento: () => void; onDesfazer: (alvo: 'retorno' | 'faturamento', retorno?: Retorno) => void
}) {
  const borda = r.alerta === 'vermelho' ? 'border-[#C0392B]/50' : r.alerta === 'ambar' ? 'border-[#C8941A]/50' : 'border-[#3D2314]/10'
  const fat = r.faturamento
  return (
    <div className={`border ${borda} rounded-lg`} data-testid="remessa-linha" data-tipo={r.tipo}>
      <button type="button" onClick={onAlternar} aria-expanded={aberta} className="w-full text-left p-3 min-h-[44px] flex items-start gap-2">
        <span className="mt-0.5 shrink-0">{aberta ? <ChevronDown size={15} className="text-[#3D2314]/50" /> : <ChevronRight size={15} className="text-[#3D2314]/50" />}</span>
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[13px] font-medium text-[#3D2314]">NF-e {r.numero ?? '—'}</span>
            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-[#3D2314]/[0.06] text-[#3D2314]/80">
              {r.tipo === 'conserto' ? <Wrench size={11} /> : null}{r.tipo_rotulo} · CFOP {fmtCfop(r.cfop_saida)}
            </span>
            {r.alerta === 'vermelho' && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#FBE3E0] text-[#9B2C1F]">perto do prazo do ICMS</span>}
            {r.alerta === 'ambar' && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#FBEFD6] text-[#8B5612]">mais de 60 dias fora</span>}
          </span>
          <span className="block text-[12px] text-[#3D2314]/70 mt-0.5 truncate">
            {r.destinatario ?? '—'} · saiu em {fmtData(r.data_emissao)} · {fmtBRL(r.valor_total)}
          </span>
          <span className="flex items-center gap-1.5 flex-wrap mt-1.5">
            {r.pendente_retorno ? (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#FBEFD6] text-[#8B5612]" data-testid="remessa-pendente-retorno">
                Pendente de retorno · {r.dias_fora ?? 0} dias fora{r.previsao_retorno ? ` · previsão ${fmtData(r.previsao_retorno)}` : ''}
              </span>
            ) : (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#E8F3EC] text-[#2F7D46]">Retornou</span>
            )}
            {r.pendente_faturamento && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#EDE7F6] text-[#4A3A7A]" data-testid="remessa-pendente-faturamento">Pendente de faturamento</span>}
            {fat.situacao === 'faturado' && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#E8F3EC] text-[#2F7D46]">Faturado</span>}
            {fat.situacao === 'sem_cobranca' && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#E8F3EC] text-[#2F7D46]">Sem cobrança</span>}
          </span>
        </span>
      </button>

      {aberta && (
        <div className="border-t border-[#3D2314]/10 px-3 pb-3 pt-2 space-y-3">
          {/* oficina / destinatário + previsão + dias */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[12px] text-[#3D2314]/80">
            <div><span className="flex items-center gap-1 text-[11px] text-[#3D2314]/55">Destinatário / oficina <AjudaCampo chave="fiscal.remessa_retorno.oficina" /></span>{r.destinatario ?? '—'}</div>
            <div><span className="flex items-center gap-1 text-[11px] text-[#3D2314]/55">Previsão de retorno <AjudaCampo chave="fiscal.remessa_retorno.previsao" /></span>{fmtData(r.previsao_retorno)}</div>
            <div><span className="flex items-center gap-1 text-[11px] text-[#3D2314]/55">Dias fora <AjudaCampo chave="fiscal.remessa_retorno.dias_fora" /></span>{r.pendente_retorno ? `${r.dias_fora ?? 0} dias` : '—'}</div>
          </div>

          {/* prazo legal do ICMS (RD-107: só com base legal citada) */}
          {r.prazo_icms && r.pendente_retorno && (
            <div className={`text-[12px] rounded-lg px-3 py-2 ${r.alerta === 'vermelho' ? 'bg-[#FBE3E0] text-[#9B2C1F]' : 'bg-[#3D2314]/[0.04] text-[#3D2314]/80'}`} data-testid="remessa-prazo-icms">
              <span className="flex items-center gap-1 font-medium">Prazo de suspensão do ICMS <AjudaCampo chave="fiscal.remessa_retorno.prazo_icms" /></span>
              {r.prazo_icms.situacao === 'confirmado' ? (
                <span>
                  {r.prazo_icms.dias} dias · vence em {fmtData(r.prazo_icms.vence_em)} · {r.prazo_icms.base_legal}
                  {r.prazo_icms.fonte_url && <> · <a href={r.prazo_icms.fonte_url} target="_blank" rel="noopener noreferrer" className="underline">fonte oficial</a></>}
                </span>
              ) : (
                <span>A confirmar — o dispositivo do RICMS{r.prazo_icms.uf ? ` de ${r.prazo_icms.uf}` : ' do estado da empresa'} ainda não está cadastrado com a base legal. Nenhum prazo é aplicado até lá.</span>
              )}
            </div>
          )}

          {/* itens */}
          <div>
            <span className="text-[11px] font-medium text-[#3D2314]/60 flex items-center gap-1 mb-1">Itens <AjudaCampo chave="fiscal.remessa_retorno.itens" /></span>
            <div className="space-y-1.5">
              {r.itens.map((it) => (
                <div key={it.idx} className="text-[12px] border border-[#3D2314]/10 rounded-md px-2.5 py-1.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5">
                  <span className="min-w-0">
                    <span className="font-medium text-[#3D2314]">{it.ferramenta ?? it.descricao_nota ?? `Item ${it.idx + 1}`}</span>
                    {it.serie && <span className="text-[#3D2314]/60"> · série {it.serie}</span>}
                    {it.defeito && <span className="block text-[#3D2314]/60">Defeito: {it.defeito}</span>}
                  </span>
                  <span className={`shrink-0 text-[11.5px] ${it.pendente > 0 ? 'text-[#8B5612]' : 'text-[#2F7D46]'}`}>
                    {it.retornado} de {it.quantidade} voltou{it.pendente > 0 ? ` · ${it.pendente} pendente` : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* sugestões de NF de retorno (sem a chave) */}
          {r.pendente_retorno && r.sugestoes_retorno.length > 0 && (
            <div className="bg-[#F4F1FA] rounded-lg p-2.5">
              <span className="text-[11.5px] font-medium text-[#4A3A7A] flex items-center gap-1 mb-1.5">Nota de retorno sugerida <AjudaCampo chave="fiscal.remessa_retorno.sugestao" /></span>
              {r.sugestoes_retorno.map((s) => (
                <div key={s.nfe_recebida_id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-[12px] text-[#3D2314] py-1">
                  <span>NF {s.numero ?? '—'} · {fmtData(s.data_emissao)} · {fmtBRL(s.valor_total)} · {s.itens_iguais} item(ns) igual(is){s.valor_confere ? ' · valor confere' : ''}</span>
                  <button type="button" onClick={() => onRetorno(s)} data-testid="remessa-confirmar-sugestao"
                    className="inline-flex items-center justify-center gap-1 px-3 min-h-[40px] text-[12px] font-semibold rounded-lg border border-[#4A3A7A]/30 text-[#4A3A7A] hover:bg-white">
                    <Link2 size={13} /> É esta, confirmar
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* retornos registrados */}
          {r.retornos.length > 0 && (
            <div>
              <span className="text-[11px] font-medium text-[#3D2314]/60 mb-1 block">Retornos</span>
              {r.retornos.map((x) => (
                <div key={x.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[12px] text-[#3D2314] py-1 border-b border-[#3D2314]/5 last:border-0">
                  <span>
                    {fmtData(x.data_retorno)} · CFOP {fmtCfop(x.retorno_cfop)}{x.retorno_numero ? ` · NF ${x.retorno_numero}` : ''} · {ORIGEM[x.origem]}
                    {x.itens ? ` · ${x.itens.reduce((a, b) => a + Number(b.quantidade), 0)} un.` : ' · total'}
                    {x.motivo && <span className="block text-[#3D2314]/60">Motivo: {x.motivo}</span>}
                  </span>
                  {x.origem !== 'chave' && (
                    <button type="button" onClick={() => onDesfazer('retorno', x)}
                      className="self-start sm:self-auto inline-flex items-center gap-1 px-2.5 min-h-[40px] text-[11.5px] text-[#791F1F] hover:underline">
                      <RotateCcw size={12} /> Desfazer <AjudaCampo chave="fiscal.remessa_retorno.desfazer" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* faturamento do conserto */}
          {fat.controla && (
            <div className="text-[12px]">
              <span className="text-[11px] font-medium text-[#3D2314]/60 flex items-center gap-1 mb-1">Faturamento do conserto <AjudaCampo chave="fiscal.remessa_retorno.faturamento" /></span>
              {fat.situacao === 'aguardando_retorno' && <span className="text-[#3D2314]/70">Aguardando o retorno: a cobrança se liga depois que algo voltar.</span>}
              {fat.situacao === 'pendente' && <span className="text-[#4A3A7A]">Voltou e falta lançar a cobrança da oficina (ou marcar sem cobrança).</span>}
              {(fat.situacao === 'faturado' || fat.situacao === 'sem_cobranca') && (
                <span className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <span className="text-[#2F7D46] flex items-center gap-1">
                    <CheckCircle2 size={13} />
                    {fat.situacao === 'faturado' ? `Cobrança lançada · ${fat.pagar_ids.length} título(s) em Contas a pagar` : `Sem cobrança · ${fat.motivo ?? ''}`}
                  </span>
                  <button type="button" onClick={() => onDesfazer('faturamento')}
                    className="self-start sm:self-auto inline-flex items-center gap-1 px-2.5 min-h-[40px] text-[11.5px] text-[#791F1F] hover:underline">
                    <RotateCcw size={12} /> Desfazer <AjudaCampo chave="fiscal.remessa_retorno.desfazer" />
                  </button>
                </span>
              )}
            </div>
          )}

          {/* ações */}
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            {r.pendente_retorno && (
              <span className="inline-flex items-center gap-1">
                <button type="button" onClick={() => onRetorno()} data-testid="remessa-registrar-retorno"
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 min-h-[44px] text-[12.5px] font-semibold rounded-lg border border-[#C8941A]/40 text-[#8B5612] hover:bg-[#FBEFD6]">
                  <Undo2 size={14} /> Registrar retorno
                </button>
                <AjudaCampo chave="fiscal.remessa_retorno.registrar_retorno" />
              </span>
            )}
            {r.pendente_faturamento && (
              <span className="inline-flex items-center gap-1">
                <button type="button" onClick={onFaturamento} data-testid="remessa-lancar-cobranca"
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 min-h-[44px] text-[12.5px] font-semibold rounded-lg bg-[#4A3A7A] text-white hover:bg-[#3A2D63]">
                  <Receipt size={14} /> Lançar cobrança
                </button>
                <AjudaCampo chave="fiscal.remessa_retorno.faturamento" />
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <button type="button" onClick={onItens} data-testid="remessa-itens-previsao"
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 min-h-[44px] text-[12.5px] font-medium rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5">
                <ClipboardList size={14} /> Itens e previsão
              </button>
              <AjudaCampo chave="fiscal.remessa_retorno.salvar_itens" />
            </span>
          </div>
        </div>
      )}
    </div>
  )
}

function ModalRetorno({ companyId, r, sugestao, onFechar, onOk }: { companyId: string; r: Remessa; sugestao?: Sugestao; onFechar: () => void; onOk: () => void }) {
  const pend = r.itens.filter((i) => i.pendente > 0)
  const [qtd, setQtd] = useState<Record<number, string>>(() => Object.fromEntries(pend.map((i) => [i.idx, String(i.pendente)])))
  const [data, setData] = useState(hoje())
  const [motivo, setMotivo] = useState('')
  const [cfop, setCfop] = useState('')
  const [numero, setNumero] = useState('')
  const [chave, setChave] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erroForm, setErroForm] = useState<string | null>(null)

  async function enviar() {
    setErroForm(null)
    if (!data) { setErroForm('Informe a data em que voltou.'); return }
    const itens = pend.map((i) => ({ idx: i.idx, quantidade: Number(String(qtd[i.idx] ?? '0').replace(',', '.')) })).filter((i) => i.quantidade > 0)
    if (itens.length === 0) { setErroForm('Marque ao menos uma quantidade que voltou.'); return }
    if (!sugestao && motivo.trim().length < 5) { setErroForm('Diga o motivo do registro à mão (mínimo 5 letras).'); return }
    setSalvando(true)
    const { data: d, error } = await supabase.rpc('fn_fiscal_remessa_retorno_registrar', {
      p_company_id: companyId, p_remessa_nfe_id: r.nfe_id, p_data_retorno: data, p_itens: itens,
      p_motivo: motivo.trim() || null, p_retorno_cfop: cfop || null, p_retorno_chave: chave.trim() || null,
      p_retorno_numero: numero.trim() || null, p_observacao: null, p_nfe_recebida_id: sugestao?.nfe_recebida_id ?? null,
    })
    setSalvando(false)
    const res = (d ?? {}) as { ok?: boolean; mensagem?: string; erro?: string }
    if (error || !res.ok) { setErroForm(error ? 'Não foi possível registrar agora (falha de conexão). Tente de novo.' : erroDe(res, 'Não foi possível registrar o retorno.')); return }
    onOk()
  }

  return (
    <Modal titulo="Registrar retorno" ajuda="fiscal.remessa_retorno.registrar_retorno" onFechar={onFechar}>
      <p className="text-[12px] text-[#3D2314]/70 mb-3">NF-e {r.numero ?? '—'} · {r.destinatario ?? '—'}{sugestao ? ` · NF de retorno ${sugestao.numero ?? ''}` : ''}</p>
      <div className="mb-3 space-y-2">
        {pend.map((i) => (
          <label key={i.idx} className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] text-[#3D2314] flex-1 min-w-0 flex items-center gap-1">
              <span className="truncate">{i.ferramenta ?? i.descricao_nota}</span> <span className="text-[#3D2314]/55 shrink-0">(pendente {i.pendente})</span>
              <AjudaCampo chave="fiscal.remessa_retorno.quantidade_retorno" testid={`ajuda-qtd-${i.idx}`} />
            </span>
            <input type="number" inputMode="decimal" min={0} max={i.pendente} step="any" value={qtd[i.idx] ?? ''} data-testid={`remessa-retorno-qtd-${i.idx}`}
              onChange={(e) => setQtd((q) => ({ ...q, [i.idx]: e.target.value }))} style={{ width: 84, flex: '0 0 84px' }} className="px-2 py-2 min-h-[44px] text-[13px] border border-[#3D2314]/15 rounded-lg text-right" />
          </label>
        ))}
      </div>
      <label className="block mb-3">
        <span className={rotuloCls}>Voltou em <AjudaCampo chave="fiscal.remessa_ativo.data_retorno" /></span>
        <input type="date" value={data} max={hoje()} onChange={(e) => setData(e.target.value)} className={inputCls} />
      </label>
      {!sugestao && (
        <label className="block mb-3">
          <span className={rotuloCls}>Motivo do registro à mão <AjudaCampo chave="fiscal.remessa_retorno.motivo" /></span>
          <input type="text" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: a oficina devolveu sem nota" data-testid="remessa-retorno-motivo" className={inputCls} />
        </label>
      )}
      <label className="block mb-3">
        <span className={rotuloCls}>CFOP do retorno <AjudaCampo chave="fiscal.remessa_ativo.retorno_cfop" /></span>
        <select value={cfop} onChange={(e) => setCfop(e.target.value)} className={inputCls}>
          <option value="">Automático pela origem</option>
          {r.cfops_retorno[0] && <option value={r.cfops_retorno[0]}>{fmtCfop(r.cfops_retorno[0])} — de dentro do estado</option>}
          {r.cfops_retorno[1] && <option value={r.cfops_retorno[1]}>{fmtCfop(r.cfops_retorno[1])} — de fora do estado</option>}
        </select>
      </label>
      {!sugestao && (
        <>
          <label className="block mb-3">
            <span className={rotuloCls}>Nº da nota de retorno (opcional) <AjudaCampo chave="fiscal.remessa_ativo.nota_entrada" /></span>
            <input type="text" value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="000123" className={inputCls} />
          </label>
          <label className="block mb-3">
            <span className={rotuloCls}>Chave da nota de retorno (opcional) <AjudaCampo chave="fiscal.remessa_ativo.nota_entrada" testid="ajuda-chave-retorno" /></span>
            <input type="text" value={chave} onChange={(e) => setChave(e.target.value)} placeholder="44 dígitos" className={inputCls} />
          </label>
        </>
      )}
      {erroForm && <div className="text-[12px] text-[#791F1F] flex items-start gap-1.5 mb-3"><AlertCircle size={13} className="mt-0.5 shrink-0" /> {erroForm}</div>}
      <div className="flex gap-2">
        <button type="button" onClick={onFechar} className="flex-1 px-3 min-h-[44px] text-[13px] font-medium rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5">Cancelar</button>
        <button type="button" onClick={enviar} disabled={salvando} data-testid="remessa-retorno-confirmar"
          className="flex-1 px-3 min-h-[44px] text-[13px] font-semibold rounded-lg bg-[#C8941A] text-white hover:bg-[#A77A12] disabled:opacity-60 flex items-center justify-center gap-1.5">
          {salvando ? <Loader2 size={14} className="animate-spin" /> : <Undo2 size={14} />} Registrar retorno
        </button>
      </div>
    </Modal>
  )
}

function ModalItens({ companyId, r, onFechar, onOk }: { companyId: string; r: Remessa; onFechar: () => void; onOk: () => void }) {
  const [itens, setItens] = useState(() => r.itens.map((i) => ({ idx: i.idx, ferramenta: i.ferramenta ?? '', serie: i.serie ?? '', defeito: i.defeito ?? '', nota: i.descricao_nota })))
  const [previsao, setPrevisao] = useState(r.previsao_retorno ?? '')
  const [salvando, setSalvando] = useState(false)
  const [erroForm, setErroForm] = useState<string | null>(null)
  const muda = (idx: number, campo: 'ferramenta' | 'serie' | 'defeito', v: string) => setItens((l) => l.map((i) => i.idx === idx ? { ...i, [campo]: v } : i))

  async function salvar() {
    setErroForm(null); setSalvando(true)
    const { data, error } = await supabase.rpc('fn_fiscal_remessa_controle_salvar', {
      p_company_id: companyId, p_remessa_nfe_id: r.nfe_id, p_previsao_retorno: previsao || null,
      p_itens: itens.map(({ idx, ferramenta, serie, defeito }) => ({ idx, ferramenta, serie, defeito })),
    })
    setSalvando(false)
    const res = (data ?? {}) as { ok?: boolean; mensagem?: string; erro?: string }
    if (error || !res.ok) { setErroForm(error ? 'Não foi possível salvar agora (falha de conexão). Tente de novo.' : erroDe(res, 'Não foi possível salvar.')); return }
    onOk()
  }

  return (
    <Modal titulo="Itens e previsão" ajuda="fiscal.remessa_retorno.salvar_itens" onFechar={onFechar}>
      <label className="block mb-3">
        <span className={rotuloCls}>Previsão de retorno <AjudaCampo chave="fiscal.remessa_retorno.previsao" /></span>
        <input type="date" value={previsao} onChange={(e) => setPrevisao(e.target.value)} data-testid="remessa-previsao" className={inputCls} />
      </label>
      <div className="space-y-3 mb-3">
        {itens.map((i) => (
          <fieldset key={i.idx} className="border border-[#3D2314]/10 rounded-lg p-2.5">
            <legend className="px-1 text-[11px] text-[#3D2314]/55">Item {i.idx + 1} da nota · {i.nota ?? '—'}</legend>
            <label className="block mb-2">
              <span className={rotuloCls}>Ferramenta <AjudaCampo chave="fiscal.remessa_retorno.itens" testid={`ajuda-ferr-${i.idx}`} /></span>
              <input type="text" value={i.ferramenta} onChange={(e) => muda(i.idx, 'ferramenta', e.target.value)} placeholder={i.nota ?? ''} className={inputCls} />
            </label>
            <label className="block mb-2">
              <span className={rotuloCls}>Nº de série / patrimônio (opcional) <AjudaCampo chave="fiscal.remessa_retorno.serie" testid={`ajuda-serie-${i.idx}`} /></span>
              <input type="text" value={i.serie} onChange={(e) => muda(i.idx, 'serie', e.target.value)} placeholder="PX-2231" data-testid={`remessa-serie-${i.idx}`} className={inputCls} />
            </label>
            <label className="block">
              <span className={rotuloCls}>Defeito relatado <AjudaCampo chave="fiscal.remessa_retorno.defeito" testid={`ajuda-defeito-${i.idx}`} /></span>
              <input type="text" value={i.defeito} onChange={(e) => muda(i.idx, 'defeito', e.target.value)} placeholder="Ex.: não liga" data-testid={`remessa-defeito-${i.idx}`} className={inputCls} />
            </label>
          </fieldset>
        ))}
      </div>
      {erroForm && <div className="text-[12px] text-[#791F1F] flex items-start gap-1.5 mb-3"><AlertCircle size={13} className="mt-0.5 shrink-0" /> {erroForm}</div>}
      <div className="flex gap-2">
        <button type="button" onClick={onFechar} className="flex-1 px-3 min-h-[44px] text-[13px] font-medium rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5">Cancelar</button>
        <button type="button" onClick={salvar} disabled={salvando} data-testid="remessa-itens-salvar"
          className="flex-1 px-3 min-h-[44px] text-[13px] font-semibold rounded-lg bg-[#3D2314] text-white hover:bg-[#2A180E] disabled:opacity-60 flex items-center justify-center gap-1.5">
          {salvando ? <Loader2 size={14} className="animate-spin" /> : <ClipboardList size={14} />} Salvar
        </button>
      </div>
    </Modal>
  )
}

function ModalFaturamento({ companyId, r, onFechar, onOk }: { companyId: string; r: Remessa; onFechar: () => void; onOk: () => void }) {
  const sugNfe = r.sugestoes_faturamento.filter((s) => s.modo === 'nfe')
  const sugNfse = r.sugestoes_faturamento.filter((s) => s.modo === 'nfse')
  const [modo, setModo] = useState<'nfe' | 'nfse' | 'sem_cobranca'>(sugNfe.length ? 'nfe' : 'nfse')
  const [nfeId, setNfeId] = useState(sugNfe[0]?.id ?? '')
  const [nfseId, setNfseId] = useState('')
  const [numero, setNumero] = useState('')
  const [emissao, setEmissao] = useState(hoje())
  const [valor, setValor] = useState('')
  const [venc, setVenc] = useState('')
  const [motivo, setMotivo] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erroForm, setErroForm] = useState<string | null>(null)

  async function enviar() {
    setErroForm(null)
    let p_nfse: Record<string, unknown> | null = null
    if (modo === 'nfe' && !nfeId) { setErroForm('Escolha a NF-e da oficina. Se ela ainda não está em NF-e Recebidas, importe-a lá primeiro, ou use a NFS-e.'); return }
    if (modo === 'nfse') {
      if (nfseId) p_nfse = { nfse_recebida_id: nfseId, vencimento: venc || null }
      else {
        if (!numero.trim()) { setErroForm('Informe o número da NFS-e.'); return }
        const v = Number(valor.replace(/\./g, '').replace(',', '.'))
        if (!v || v <= 0) { setErroForm('Informe o valor da NFS-e (maior que zero).'); return }
        p_nfse = { numero: numero.trim(), data_emissao: emissao, valor: v, vencimento: venc || null }
      }
    }
    if (modo === 'sem_cobranca' && motivo.trim().length < 5) { setErroForm('Diga por que não há cobrança (mínimo 5 letras).'); return }
    setSalvando(true)
    const { data, error } = await supabase.rpc('fn_fiscal_remessa_faturamento_registrar', {
      p_company_id: companyId, p_remessa_nfe_id: r.nfe_id, p_modo: modo,
      p_nfe_recebida_id: modo === 'nfe' ? nfeId : null, p_nfse, p_motivo: modo === 'sem_cobranca' ? motivo.trim() : null,
    })
    setSalvando(false)
    const res = (data ?? {}) as { ok?: boolean; mensagem?: string; erro?: string }
    if (error || !res.ok) { setErroForm(error ? 'Não foi possível lançar agora (falha de conexão). Tente de novo.' : erroDe(res, 'Não foi possível lançar a cobrança.')); return }
    onOk()
  }

  const aba = (m: typeof modo, rot: string, chave: string) => (
    <span className="inline-flex items-center gap-0.5">
      <button type="button" onClick={() => setModo(m)} data-testid={`remessa-fat-${m}`}
        className={`px-3 min-h-[40px] text-[12px] font-medium rounded-full border ${modo === m ? 'bg-[#4A3A7A] text-white border-[#4A3A7A]' : 'bg-white text-[#3D2314]/80 border-[#3D2314]/15'}`}>{rot}</button>
      <AjudaCampo chave={chave} testid={`ajuda-aba-${m}`} />
    </span>
  )

  return (
    <Modal titulo="Lançar cobrança do conserto" ajuda="fiscal.remessa_retorno.faturamento" onFechar={onFechar}>
      <p className="text-[12px] text-[#3D2314]/70 mb-3">NF-e {r.numero ?? '—'} · oficina {r.destinatario ?? '—'}</p>
      <div className="flex flex-wrap gap-1.5 mb-3" role="group" aria-label="Como fechar">
        {aba('nfe', 'NF-e da oficina', 'fiscal.remessa_retorno.ligar_nfe')}
        {aba('nfse', 'NFS-e da oficina', 'fiscal.remessa_retorno.lancar_nfse')}
        {aba('sem_cobranca', 'Garantia / sem cobrança', 'fiscal.remessa_retorno.sem_cobranca')}
      </div>

      {modo === 'nfe' && (
        <label className="block mb-3">
          <span className={rotuloCls}>NF-e da oficina em NF-e Recebidas <AjudaCampo chave="fiscal.remessa_retorno.ligar_nfe" testid="ajuda-nfe-sel" /></span>
          <select value={nfeId} onChange={(e) => setNfeId(e.target.value)} className={inputCls} data-testid="remessa-fat-nfe-sel">
            <option value="">{sugNfe.length ? 'Escolha a nota' : 'Nenhuma NF-e desta oficina ainda em NF-e Recebidas'}</option>
            {sugNfe.map((s) => <option key={s.id} value={s.id}>NF {s.numero ?? '—'} · {fmtData(s.data_emissao)} · {fmtBRL(s.valor_total)}</option>)}
          </select>
          <span className="block text-[11.5px] text-[#3D2314]/60 mt-1">O título a pagar sai pelo caminho normal de NF-e Recebidas (sem duplicar, se já foi lançado).</span>
        </label>
      )}

      {modo === 'nfse' && (
        <>
          {sugNfse.length > 0 && (
            <label className="block mb-3">
              <span className={rotuloCls}>NFS-e já registrada (opcional) <AjudaCampo chave="fiscal.remessa_retorno.lancar_nfse" testid="ajuda-nfse-sel" /></span>
              <select value={nfseId} onChange={(e) => setNfseId(e.target.value)} className={inputCls}>
                <option value="">Lançar uma NFS-e nova</option>
                {sugNfse.map((s) => <option key={s.id} value={s.id}>NFS-e {s.numero ?? '—'} · {fmtData(s.data_emissao)} · {fmtBRL(s.valor_total)}</option>)}
              </select>
            </label>
          )}
          {!nfseId && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3">
              <label className="block mb-3">
                <span className={rotuloCls}>Nº da NFS-e <AjudaCampo chave="fiscal.remessa_retorno.lancar_nfse" testid="ajuda-nfse-num" /></span>
                <input type="text" value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="1207" data-testid="remessa-nfse-numero" className={inputCls} />
              </label>
              <label className="block mb-3">
                <span className={rotuloCls}>Emitida em <AjudaCampo chave="fiscal.remessa_retorno.lancar_nfse" testid="ajuda-nfse-data" /></span>
                <input type="date" value={emissao} max={hoje()} onChange={(e) => setEmissao(e.target.value)} className={inputCls} />
              </label>
              <label className="block mb-3">
                <span className={rotuloCls}>Valor (R$) <AjudaCampo chave="fiscal.remessa_retorno.lancar_nfse" testid="ajuda-nfse-valor" /></span>
                <input type="text" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="380,00" data-testid="remessa-nfse-valor" className={inputCls} />
              </label>
            </div>
          )}
          <label className="block mb-3">
            <span className={rotuloCls}>Vencimento <AjudaCampo chave="fiscal.remessa_retorno.lancar_nfse" testid="ajuda-nfse-venc" /></span>
            <input type="date" value={venc} onChange={(e) => setVenc(e.target.value)} className={inputCls} />
          </label>
        </>
      )}

      {modo === 'sem_cobranca' && (
        <label className="block mb-3">
          <span className={rotuloCls}>Motivo <AjudaCampo chave="fiscal.remessa_retorno.sem_cobranca" testid="ajuda-sem-cobranca-motivo" /></span>
          <input type="text" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: conserto em garantia até 03/2027" data-testid="remessa-sem-cobranca-motivo" className={inputCls} />
        </label>
      )}

      {erroForm && <div className="text-[12px] text-[#791F1F] flex items-start gap-1.5 mb-3"><AlertCircle size={13} className="mt-0.5 shrink-0" /> {erroForm}</div>}
      <div className="flex gap-2">
        <button type="button" onClick={onFechar} className="flex-1 px-3 min-h-[44px] text-[13px] font-medium rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5">Cancelar</button>
        <button type="button" onClick={enviar} disabled={salvando} data-testid="remessa-fat-confirmar"
          className="flex-1 px-3 min-h-[44px] text-[13px] font-semibold rounded-lg bg-[#4A3A7A] text-white hover:bg-[#3A2D63] disabled:opacity-60 flex items-center justify-center gap-1.5">
          {salvando ? <Loader2 size={14} className="animate-spin" /> : <Receipt size={14} />} {modo === 'sem_cobranca' ? 'Fechar sem cobrança' : 'Lançar e gerar o título'}
        </button>
      </div>
    </Modal>
  )
}

function ModalDesfazer({ companyId, r, alvo, retorno, onFechar, onOk }: {
  companyId: string; r: Remessa; alvo: 'retorno' | 'faturamento'; retorno?: Retorno; onFechar: () => void; onOk: () => void
}) {
  const [motivo, setMotivo] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erroForm, setErroForm] = useState<string | null>(null)
  async function enviar() {
    setErroForm(null)
    if (motivo.trim().length < 5) { setErroForm('Diga por que está desfazendo (mínimo 5 letras).'); return }
    setSalvando(true)
    const { data, error } = await supabase.rpc('fn_fiscal_remessa_desfazer', {
      p_company_id: companyId, p_remessa_nfe_id: r.nfe_id, p_alvo: alvo, p_motivo: motivo.trim(), p_retorno_id: retorno?.id ?? null,
    })
    setSalvando(false)
    const res = (data ?? {}) as { ok?: boolean; mensagem?: string; erro?: string }
    if (error || !res.ok) { setErroForm(error ? 'Não foi possível desfazer agora (falha de conexão). Tente de novo.' : erroDe(res, 'Não foi possível desfazer.')); return }
    onOk()
  }
  return (
    <Modal titulo={alvo === 'retorno' ? 'Desfazer retorno' : 'Desfazer faturamento'} ajuda="fiscal.remessa_retorno.desfazer" onFechar={onFechar}>
      <p className="text-[12px] text-[#3D2314]/70 mb-3">
        NF-e {r.numero ?? '—'} · {alvo === 'retorno' ? `retorno de ${fmtData(retorno?.data_retorno ?? null)} volta a ficar pendente.` : 'a cobrança volta a ficar pendente. O título a pagar continua em Contas a pagar — cancele lá se a cobrança não existe.'}
      </p>
      <label className="block mb-3">
        <span className={rotuloCls}>Motivo <AjudaCampo chave="fiscal.remessa_retorno.motivo" testid="ajuda-desfazer-motivo" /></span>
        <input type="text" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: liguei a nota errada" className={inputCls} />
      </label>
      {erroForm && <div className="text-[12px] text-[#791F1F] flex items-start gap-1.5 mb-3"><AlertCircle size={13} className="mt-0.5 shrink-0" /> {erroForm}</div>}
      <div className="flex gap-2">
        <button type="button" onClick={onFechar} className="flex-1 px-3 min-h-[44px] text-[13px] font-medium rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5">Cancelar</button>
        <button type="button" onClick={enviar} disabled={salvando}
          className="flex-1 px-3 min-h-[44px] text-[13px] font-semibold rounded-lg bg-[#791F1F] text-white hover:bg-[#5E1717] disabled:opacity-60 flex items-center justify-center gap-1.5">
          {salvando ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />} Desfazer
        </button>
      </div>
    </Modal>
  )
}
