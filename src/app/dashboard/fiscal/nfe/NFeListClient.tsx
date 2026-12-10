'use client'

// Fiscal · NF-e — lista por DOCUMENTO (print do CEO 21/09). Uma linha por documento de origem
// (fn_fiscal_documentos, fonte única RD-65), não por tentativa. Ao expandir, a LINHA DO TEMPO do
// documento (fn_fiscal_documento_timeline): cada recusa, a autorização, o cancelamento e as tentativas
// fiscais registradas. Documento só com recusas = "Não emitida". Toggle volta à visão antiga.

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { nomeArquivoNota } from '@/lib/download/nomeArquivo'
import { baixarBlob, baixarUrlComNome } from '@/lib/download/baixarArquivo'
import { fantasiaClientePorDoc } from '@/lib/download/fantasiaCliente'
import FiscalStatusBadge from '@/components/fiscal/FiscalStatusBadge'
import {
  ArrowLeft, Search, Loader2, AlertCircle, ChevronDown, ChevronRight,
  FileCode, FileText, ChevronLeft, ChevronRight as ChevR, XCircle, Edit3,
  History, CheckCircle2, Ban, Clock, FileSignature, AlertTriangle,
} from 'lucide-react'
import { authFetch } from '@/lib/authFetch'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { AVISO_PROCESSANDO, resumoConsulta } from '@/lib/fiscal/consultaRetorno'
import { orientacaoRejeicao } from '@/lib/fiscal/rejeicoes-sefaz'
import RemessaRetornoControle from './RemessaRetornoControle'
import InutilizarNumeracao from './InutilizarNumeracao'

interface Documento {
  grupo_chave: string
  status_principal: string
  nao_emitida: boolean
  pode_reenviar: boolean
  numero: string | null
  data: string | null
  contraparte_nome: string | null
  contraparte_doc: string | null
  valor: number | null
  origem_rotulo: string | null
  finalidade: string | null
  chave_referenciada: string | null
  nf_referencia: string | null
  motivo_rejeicao: string | null
  tentativas_recusadas: number
  ultima_recusa: string | null
  qtd_registros: number
  principal_id: string
  doc_ids: string[]
}
interface TimelineEvento {
  quando: string | null
  categoria: 'recusa' | 'autorizacao' | 'cancelamento' | 'processando' | 'tentativa' | string
  status: string
  numero: string | null
  chave: string | null
  xml_url: string | null
  pdf_url: string | null
  xml_storage_path: string | null
  pdf_storage_path: string | null
  detalhe: string | null
  usuario_id: string | null
  nota_id: string | null
  operacao: string | null
  http_status: number | null
  provider_codigo: string | null
}
// registro principal (para ações que precisam de campos crus da nota)
interface NotaPrincipal {
  id: string; numero: string | null; status: string; finalidade: string | null; chave_referenciada: string | null
}

const PAGE_SIZE = 50

function resolveCompanyId(): { kind: 'ok'; id: string } | { kind: 'erro'; mensagem: string } {
  if (typeof window === 'undefined') return { kind: 'erro', mensagem: 'Carregando…' }
  const sel = localStorage.getItem('ps_empresa_sel')
  if (!sel || sel === 'consolidado') return { kind: 'erro', mensagem: 'Selecione uma empresa específica no trocador da TopNav.' }
  if (sel.startsWith('group_')) return { kind: 'erro', mensagem: 'Lista fiscal é por empresa — selecione uma empresa do grupo.' }
  return { kind: 'ok', id: sel }
}

const fmtBRL = (v: number | null) => v == null ? '—' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)
const fmtDoc = (cnpj: string | null, cpf: string | null) => {
  const v = cnpj ?? cpf ?? ''
  if (!v) return '—'
  if (v.length === 14) return v.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5')
  if (v.length === 11) return v.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')
  return v
}
const fmtData = (iso: string | null) => { if (!iso) return '—'; try { return new Date(iso).toLocaleDateString('pt-BR') } catch { return '—' } }
const fmtDataHora = (iso: string | null) => { if (!iso) return '—'; try { return new Date(iso).toLocaleString('pt-BR') } catch { return '—' } }

// criterio-e (RD-98): nunca mostrar o erro cru do banco/rede ao usuário. Traduz os casos comuns e, para
// qualquer coisa técnica (código, SQL, stack), devolve uma frase curta e acionável no lugar do texto bruto.
function mensagemAmigavel(e: unknown, fallback: string): string {
  const raw = e instanceof Error ? e.message : typeof e === 'string' ? e : ''
  if (!raw) return fallback
  const m = raw.toLowerCase()
  if (m.includes('sem_acesso') || m.includes('permission') || m.includes('row-level') || m.includes('rls')) return 'Você não tem acesso às notas desta empresa.'
  if (m.includes('failed to fetch') || m.includes('networkerror') || m.includes('network') || m.includes('timeout') || m.includes('fetch')) return 'Falha de conexão ao falar com o servidor. Verifique a internet e tente de novo.'
  if (m.includes('jwt') || m.includes('expired') || m.includes('token')) return 'Sua sessão expirou. Entre novamente para continuar.'
  // mensagens já amigáveis (curtas, em português, sem termos técnicos) passam direto
  if (raw.length <= 120 && !/[_{}]|error|exception|null|undefined|\bsql\b|pgrst|constraint|violat/i.test(raw)) return raw
  return fallback
}

const FINALIDADE_BADGE: Record<string, string> = { devolucao: 'DEVOLUÇÃO', complementar: 'COMPLEMENTAR', ajuste: 'AJUSTE' }
const RESULTADO_ROTULO: Record<string, { t: string; cor: string }> = {
  ok: { t: 'confirmado', cor: '#166534' }, ja_cancelada: { t: 'já cancelada (sincronizada)', cor: '#166534' },
  processando: { t: 'processando', cor: '#8A4B08' }, rejeitada: { t: 'rejeitada', cor: '#B42318' }, erro: { t: 'erro', cor: '#B42318' },
}

export default function NFeListClient() {
  const router = useRouter()
  const [reabrindo, setReabrindo] = useState<string | null>(null)
  const [consultando, setConsultando] = useState<string | null>(null)
  const [companyId, setCompanyId] = useState<string | null>(null)
  const [erroEmpresa, setErroEmpresa] = useState<string | null>(null)
  const [documentos, setDocumentos] = useState<Documento[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [pagina, setPagina] = useState(1)
  const [statusFiltro, setStatusFiltro] = useState<string>(() => {
    if (typeof window === 'undefined') return ''
    return new URLSearchParams(window.location.search).get('status') ?? ''
  })
  const [finalidadeFiltro, setFinalidadeFiltro] = useState<string>('')
  const [mostrarRecusadas, setMostrarRecusadas] = useState<boolean>(false) // visão antiga (1 linha/registro)
  const [dataInicio, setDataInicio] = useState('')
  const [dataFim, setDataFim] = useState('')
  const [busca, setBusca] = useState('')
  const [buscaSubmit, setBuscaSubmit] = useState('')
  const [aberta, setAberta] = useState<Documento | null>(null)
  const [baixando, setBaixando] = useState<string | null>(null)
  const [timeline, setTimeline] = useState<TimelineEvento[] | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  // cancelamento
  const [cancelando, setCancelando] = useState<{ id: string; numero: string | null } | null>(null)
  const [justifCancel, setJustifCancel] = useState('')
  const [enviandoCancel, setEnviandoCancel] = useState(false)
  const [erroCancel, setErroCancel] = useState<string | null>(null)
  // RD-107 · art. 61-A — aviso de "corrigir / substituir" nota autorizada (substituição ainda sem regulamentação)
  const [substituicaoAberta, setSubstituicaoAberta] = useState<{ id: string; numero: string | null } | null>(null)
  // carta de correção
  const [ccAberta, setCcAberta] = useState<{ id: string; numero: string | null } | null>(null)
  const [ccCorrecao, setCcCorrecao] = useState('')
  const [enviandoCC, setEnviandoCC] = useState(false)
  const [erroCC, setErroCC] = useState<string | null>(null)
  type EventoCC = { id: string; sequencia: number; correcao: string | null; status: string; protocolo: string | null; motivo_rejeicao: string | null; criado_em: string }
  const [historicoCC, setHistoricoCC] = useState<EventoCC[]>([])

  // RD-107 · dossiê NF-e/NFC-e SC-PR · painel "Rejeições por motivo" (consome fn_nfe_rejeicoes_resumo, agregado no banco, sem corte de 1.000 linhas)
  type RejeicaoResumo = { codigo_rejeicao: string | null; motivo: string | null; quantidade: number; ultima_em: string | null; exemplo_chave: string | null; exemplo_numero: string | null }
  const [rejAberto, setRejAberto] = useState(false)
  const [rejLista, setRejLista] = useState<RejeicaoResumo[]>([])
  const [rejLoading, setRejLoading] = useState(false)
  const [rejErro, setRejErro] = useState<string | null>(null)
  const [rejCarregado, setRejCarregado] = useState(false)

  const chaveAberta = aberta?.grupo_chave ?? null

  useEffect(() => {
    const sel = resolveCompanyId()
    if (sel.kind === 'erro') setErroEmpresa(sel.mensagem)
    else setCompanyId(sel.id)
  }, [])

  const carregar = useCallback(async () => {
    if (!companyId) return
    setLoading(true); setErro(null)
    try {
      const { data, error } = await supabase.rpc('fn_fiscal_documentos', {
        p_company_id: companyId,
        p_tipo: 'nfe',
        p_status: statusFiltro || null,
        p_data_inicio: dataInicio || null,
        p_data_fim: dataFim || null,
        p_busca: buscaSubmit || null,
        p_finalidade: finalidadeFiltro || null,
        p_agrupar: !mostrarRecusadas,
        p_limit: PAGE_SIZE,
        p_offset: (pagina - 1) * PAGE_SIZE,
      })
      if (error) throw error
      const r = data as { ok?: boolean; erro?: string; total?: number; documentos?: Documento[] } | null
      if (!r?.ok) throw new Error(r?.erro === 'sem_acesso' ? 'Você não tem acesso às notas desta empresa.' : (r?.erro ?? 'Erro ao carregar'))
      setDocumentos(r.documentos ?? [])
      setTotal(r.total ?? 0)
    } catch (e) {
      setErro(mensagemAmigavel(e, 'Não foi possível carregar as notas agora. Tente novamente em instantes.'))
    } finally {
      setLoading(false)
    }
  }, [companyId, statusFiltro, finalidadeFiltro, dataInicio, dataFim, buscaSubmit, mostrarRecusadas, pagina, reloadKey])

  useEffect(() => { carregar() }, [carregar])

  const carregarTimeline = useCallback(async (chave: string): Promise<TimelineEvento[]> => {
    if (!companyId) return []
    const { data } = await supabase.rpc('fn_fiscal_documento_timeline', { p_company_id: companyId, p_tipo: 'nfe', p_grupo_chave: chave })
    const r = data as { ok?: boolean; eventos?: TimelineEvento[] } | null
    const list = r?.ok ? (r.eventos ?? []) : []
    setTimeline(list)
    return list
  }, [companyId])

  const carregarHistoricoCC = useCallback(async (nfeId: string) => {
    const { data } = await supabase
      .from('erp_nfe_eventos')
      .select('id, sequencia, correcao, status, protocolo, motivo_rejeicao, criado_em')
      .eq('nfe_id', nfeId).eq('tipo', 'carta_correcao').order('sequencia', { ascending: true })
    setHistoricoCC((data ?? []) as EventoCC[])
  }, [])

  const carregarRejeicoes = useCallback(async () => {
    if (!companyId) return
    setRejLoading(true); setRejErro(null)
    try {
      const { data, error } = await supabase.rpc('fn_nfe_rejeicoes_resumo', {
        p_company_id: companyId,
        p_dt_ini: dataInicio || null,
        p_dt_fim: dataFim || null,
      })
      if (error) throw error
      setRejLista((data ?? []) as RejeicaoResumo[])
      setRejCarregado(true)
    } catch (e) {
      setRejErro(mensagemAmigavel(e, 'Não foi possível carregar as rejeições agora. Tente novamente em instantes.'))
    } finally {
      setRejLoading(false)
    }
  }, [companyId, dataInicio, dataFim])

  // recarrega o resumo quando o painel está aberto e o período/empresa muda
  useEffect(() => {
    if (rejAberto && companyId) void carregarRejeicoes()
  }, [rejAberto, carregarRejeicoes, companyId])

  useEffect(() => {
    if (!aberta) { setTimeline(null); setHistoricoCC([]); return }
    setTimeline(null); setHistoricoCC([])
    void carregarTimeline(aberta.grupo_chave)
    if (!aberta.nao_emitida) void carregarHistoricoCC(aberta.principal_id)
  }, [aberta, carregarTimeline, carregarHistoricoCC])

  async function emitirCartaCorrecao() {
    if (!ccAberta) return
    const correcao = ccCorrecao.trim()
    if (correcao.length < 15 || correcao.length > 1000) { setErroCC('Correção precisa ter entre 15 e 1000 caracteres.'); return }
    if (!confirm(`EMITIR carta de correção para a NF-e nº ${ccAberta.numero ?? ccAberta.id}?\n\nAtenção: CC-e NÃO pode alterar valores, impostos ou dados do destinatário.`)) return
    setEnviandoCC(true); setErroCC(null)
    try {
      const resp = await authFetch('/api/fiscal/nfe/carta-correcao', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nfeId: ccAberta.id, correcao }),
      })
      const json = await resp.json()
      if (!resp.ok || json?.ok === false) { setErroCC(json?.mensagem ?? json?.motivoRejeicao ?? 'Falha ao emitir CC-e'); setEnviandoCC(false); return }
      alert(`EMITIU carta de correção nº ${json.sequencia} (status: ${json.status}).`)
      void carregarHistoricoCC(ccAberta.id)
      setCcAberta(null); setCcCorrecao(''); setErroCC(null); setEnviandoCC(false)
    } catch (e) {
      setErroCC((e as Error)?.message ?? 'Erro ao emitir CC-e'); setEnviandoCC(false)
    }
  }

  async function cancelarNFe() {
    if (!cancelando) return
    if (justifCancel.trim().length < 15) { setErroCancel('Justificativa precisa de no minimo 15 caracteres (regra SEFAZ).'); return }
    if (!confirm(`Tem certeza? Esta acao eh definitiva.\n\nCANCELAR a NF-e nº ${cancelando.numero ?? cancelando.id} na SEFAZ?`)) return
    setEnviandoCancel(true); setErroCancel(null)
    try {
      const resp = await authFetch('/api/fiscal/nfe/cancelar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nfeId: cancelando.id, justificativa: justifCancel.trim() }),
      })
      const json = await resp.json()
      if (!resp.ok || json?.ok === false) { setErroCancel(json?.mensagem ?? 'Falha ao cancelar'); setEnviandoCancel(false); return }
      setCancelando(null); setJustifCancel(''); setErroCancel(null); setEnviandoCancel(false)
      alert(`CANCELOU a nota nº ${cancelando.numero ?? cancelando.id}.`)
      setReloadKey((k) => k + 1)
      if (chaveAberta) await carregarTimeline(chaveAberta)
    } catch (e) {
      setErroCancel((e as Error)?.message ?? 'Erro ao cancelar'); setEnviandoCancel(false)
    }
  }

  async function baixarNota(notaId: string, tipo: 'xml' | 'pdf', urlDireta: string | null | undefined, doc: Documento) {
    setBaixando(`${notaId}-${tipo}`)
    try {
      // #2957: Cliente_NF<número>_DDMMAAAA.pdf/.xml (fantasia do cadastro; sem ele, a razão social da nota)
      const fantasia = await fantasiaClientePorDoc((() => { const r = resolveCompanyId(); return r.kind === 'ok' ? r.id : null })(), doc.contraparte_doc)
      const nome = nomeArquivoNota({ fantasia, razao: doc.contraparte_nome, numero: doc.numero, emissao: doc.data, ext: tipo })
      // #11234 · DANFE no leiaute oficial do ERP (o mesmo do espelho), desenhado do que ficou gravado na emissão. Se não for
      // possível (nota sem itens gravados, rede), segue o caminho de antes: o PDF do provedor.
      if (tipo === 'pdf' && doc.status_principal === 'autorizada') {
        try {
          const r = await authFetch(`/api/fiscal/nfe/danfe/${notaId}`)
          if (r.ok && (r.headers.get('content-type') ?? '').includes('application/pdf')) { baixarBlob(await r.blob(), nome); return }
        } catch { /* cai no PDF do provedor */ }
      }
      if (urlDireta) { await baixarUrlComNome(urlDireta, nome); return }
      const { data, error } = await supabase.rpc('fn_fiscal_get_storage_url', { p_tabela: 'nfe', p_doc_id: notaId, p_tipo: tipo })
      if (error) throw error
      const payload = (data ?? {}) as { ok?: boolean; erro?: string; storage_path?: string; bucket?: string }
      if (!payload.ok || !payload.storage_path) throw new Error(payload.erro ?? 'Arquivo não disponível')
      const bucket = payload.bucket ?? 'fiscal-xmls'
      // download=<nome>: o storage responde como anexo com esse nome
      const signed = await supabase.storage.from(bucket).createSignedUrl(payload.storage_path, 3600, { download: nome })
      if (signed.error || !signed.data?.signedUrl) throw new Error(signed.error?.message ?? 'Erro ao gerar URL assinada')
      await baixarUrlComNome(signed.data.signedUrl, nome)
    } catch (e) {
      alert(mensagemAmigavel(e, 'Não foi possível baixar o arquivo agora. Tente novamente em instantes.'))
    } finally {
      setBaixando(null)
    }
  }

  function aplicarBusca() { setBuscaSubmit(busca.trim()); setPagina(1) }

  // #2946 · nota presa em "processando": consulta a Focus na hora (mesma rota do modal) em vez de esperar a rotina.
  async function consultarAgora(doc: Documento) {
    setConsultando(doc.principal_id)
    try {
      const r = await authFetch(`/api/fiscal/nfe/consultar/${doc.principal_id}`)
      const json = (await r.json().catch(() => ({}))) as { status?: string; numero?: string | number | null; motivoRejeicao?: string | null; mensagem?: string }
      alert(resumoConsulta(r.ok ? json : { status: 'erro', mensagem: json.mensagem }))
      await carregar()
    } finally {
      setConsultando(null)
    }
  }

  // "Corrigir e reenviar" documento não emitido — devolução (reabre a tela de devolução pré-preenchida
  // pela nota de compra referenciada), nota de OS (#2167: abre a própria OS, onde o botão vira "Reenviar NF-e")
  // ou qualquer outra (#3861: "Emitir NF-e" pré-preenchida pela nota recusada).
  // Busca a finalidade/chave_referenciada/os_id no registro principal.
  async function corrigirEReenviar(doc: Documento) {
    setReabrindo(doc.grupo_chave)
    try {
      const { data } = await supabase
        .from('erp_nfe_emitidas')
        .select('finalidade, chave_referenciada, os_id')
        .eq('id', doc.principal_id).maybeSingle()
      const nota = (data ?? {}) as { finalidade?: string | null; chave_referenciada?: string | null; os_id?: string | null }
      if (nota.finalidade !== 'devolucao' && nota.os_id) {
        router.push(`/dashboard/os?os=${nota.os_id}`)
        return
      }
      if (nota.finalidade !== 'devolucao' || !nota.chave_referenciada) {
        // #3861 · qualquer outra nota recusada (avulsa, venda, pedido): abre "Emitir NF-e" com os dados dela,
        // relendo o cadastro atual do destinatário; a nova nota herda o vínculo com o pedido/título.
        router.push(`/dashboard/fiscal/nfe/remessa?reenviar=${doc.principal_id}`)
        return
      }
      const { data: rec } = await supabase
        .from('erp_nfe_recebidas').select('id')
        .eq('company_id', companyId).eq('chave_acesso', nota.chave_referenciada).maybeSingle()
      const recebidaId = (rec as { id?: string } | null)?.id
      if (!recebidaId) { alert('Não encontrei a nota de compra original para pré-preencher. Abra a devolução pela chave referenciada.'); return }
      router.push(`/dashboard/fiscal/nfe/devolucao?recebida_id=${recebidaId}`)
    } finally {
      setReabrindo(null)
    }
  }

  function resetFiltros() {
    setStatusFiltro(''); setFinalidadeFiltro(''); setDataInicio(''); setDataFim(''); setBusca(''); setBuscaSubmit(''); setPagina(1)
  }

  if (erroEmpresa) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] px-4 py-6">
        <div className="max-w-3xl mx-auto bg-[#FCEBEB] border-l-4 border-[#C94544] rounded-lg p-4 flex items-start gap-3">
          <AlertCircle className="text-[#C94544] flex-shrink-0 mt-0.5" size={18} />
          <div className="text-[13px] text-[#791F1F]">{erroEmpresa}</div>
        </div>
      </div>
    )
  }

  const totalPaginas = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const inicio = (pagina - 1) * PAGE_SIZE + 1
  const fim = Math.min(pagina * PAGE_SIZE, total)

  return (
    <div className="min-h-screen bg-[#FAF7F2]">
      <div className="max-w-6xl mx-auto px-4 py-6 sm:py-8">
        <Link href="/dashboard/fiscal" className="inline-flex items-center gap-1.5 text-[12px] text-[#BA7517] hover:text-[#8B5612] mb-3">
          <ArrowLeft size={13} /> Voltar pro Hub Fiscal
        </Link>
        <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-[24px] sm:text-[28px] font-medium text-[#3D2314] leading-tight">NFes Emitidas</h1>
            <p className="text-[13px] text-[#3D2314]/70 mt-1">
              {mostrarRecusadas ? 'Todas as tentativas' : 'Uma linha por documento'} (modelo 55) · {total} {total === 1 ? (mostrarRecusadas ? 'registro' : 'documento') : (mostrarRecusadas ? 'registros' : 'documentos')}
            </p>
          </div>
          {/* #3861 · NF-e avulsa (remessas e outras operações, CFOP escolhido) */}
          <div className="flex items-center gap-1.5">
            <Link href="/dashboard/fiscal/nfe/remessa" data-testid="nfe-emitir-avulsa"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-[12.5px] font-semibold rounded-lg bg-[#C8941A] text-white hover:bg-[#A77A12]">
              <FileText size={13} /> Emitir NF-e
            </Link>
            <AjudaCampo chave="fiscal.nfe.emitir_avulsa" />
          </div>
          {/* RD-107 · dossiê SC-PR item 1 · inutilização de faixa (NF-e 55 e NFC-e 65) */}
          <InutilizarNumeracao companyId={companyId} />
        </header>

        {/* Notas pendentes: remessas com retorno esperado (ativo/obra, conserto, comodato, demonstração) — #5167 b + Eng. Chefe 08/12 */}
        <RemessaRetornoControle companyId={companyId} />

        <div className="bg-white border border-[#3D2314]/10 rounded-xl p-4 mb-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
            <label className="lg:col-span-2 block">
              <span className="text-[11px] font-medium text-[#3D2314]/70 mb-1 flex items-center gap-1">Buscar destinatário / número / natureza <AjudaCampo chave="fiscal.nfe.busca" /></span>
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#3D2314]/40" />
                <input type="text" value={busca} onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && aplicarBusca()}
                  placeholder="XYZ Eireli, 000001, venda..."
                  className="w-full pl-8 pr-3 py-2 text-[13px] border border-[#3D2314]/15 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#C8941A]/40" />
              </div>
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-[#3D2314]/70 mb-1 flex items-center gap-1">Status (principal) <AjudaCampo chave="fiscal.nfe.status" /></span>
              <select value={statusFiltro} onChange={(e) => { setStatusFiltro(e.target.value); setPagina(1) }}
                className="w-full px-3 py-2 text-[13px] border border-[#3D2314]/15 rounded-lg bg-white">
                <option value="">Todos</option>
                <option value="autorizada">Autorizada</option>
                <option value="processando">Processando</option>
                <option value="rejeitada">Não emitida (só recusas)</option>
                <option value="cancelada">Cancelada</option>
                <option value="denegada">Denegada</option>
              </select>
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-[#3D2314]/70 mb-1 flex items-center gap-1">Finalidade <AjudaCampo chave="fiscal.nfe.finalidade" /></span>
              <select value={finalidadeFiltro} onChange={(e) => { setFinalidadeFiltro(e.target.value); setPagina(1) }}
                className="w-full px-3 py-2 text-[13px] border border-[#3D2314]/15 rounded-lg bg-white">
                <option value="">Todas</option>
                <option value="normal">Venda / normal</option>
                <option value="devolucao">Devolução</option>
                <option value="complementar">Complementar</option>
                <option value="ajuste">Ajuste</option>
              </select>
            </label>
            <label className="block">
              <span className="text-[11px] font-medium text-[#3D2314]/70 mb-1 flex items-center gap-1">De <AjudaCampo chave="fiscal.nfe.data_inicio" /></span>
              <input type="date" value={dataInicio} onChange={(e) => { setDataInicio(e.target.value); setPagina(1) }}
                className="w-full px-3 py-2 text-[13px] border border-[#3D2314]/15 rounded-lg" />
            </label>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 mt-3">
            <label className="block">
              <span className="text-[11px] font-medium text-[#3D2314]/70 mb-1 flex items-center gap-1">Até <AjudaCampo chave="fiscal.nfe.data_fim" /></span>
              <input type="date" value={dataFim} onChange={(e) => { setDataFim(e.target.value); setPagina(1) }}
                className="w-full px-3 py-2 text-[13px] border border-[#3D2314]/15 rounded-lg" />
            </label>
          </div>
          <div className="flex items-center justify-between gap-2 mt-3 flex-wrap">
            <label className="inline-flex items-center gap-2 text-[12px] text-[#3D2314]/80 cursor-pointer select-none">
              <input type="checkbox" checked={mostrarRecusadas} onChange={(e) => { setMostrarRecusadas(e.target.checked); setPagina(1) }}
                data-testid="nfe-mostrar-recusadas" className="accent-[#C8941A]" />
              <span className="flex items-center gap-1">Mostrar tentativas recusadas (visão antiga) <AjudaCampo chave="fiscal.nfe.mostrar_recusadas" /></span>
            </label>
            <div className="flex gap-2">
              <button type="button" onClick={resetFiltros} className="px-3 py-1.5 text-[12px] font-medium rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5">Limpar</button>
              <button type="button" onClick={aplicarBusca} data-testid="nfe-aplicar-filtro"
                className="px-3 py-1.5 text-[12px] font-medium rounded-lg bg-[#C8941A] text-white hover:bg-[#A87810] flex items-center gap-1.5">
                <Search size={12} /> Filtrar
              </button>
            </div>
          </div>
        </div>

        {/* RD-107 · dossiê SC-PR (item 3) · Rejeições por motivo — agregado no banco, respeita o período filtrado acima */}
        <div className="bg-white border border-[#3D2314]/10 rounded-xl mb-4 overflow-hidden">
          <button type="button" data-testid="nfe-rejeicoes-toggle"
            onClick={() => setRejAberto((v) => !v)}
            className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left hover:bg-[#3D2314]/5">
            <span className="flex items-center gap-2 text-[13px] font-semibold text-[#3D2314]">
              <AlertTriangle size={15} className="text-[#C8941A]" />
              Rejeições por motivo
              <AjudaCampo chave="fiscal.nfe.rejeicoes_painel" />
              <span className="text-[11.5px] font-normal text-[#3D2314]/60">(período dos filtros acima)</span>
            </span>
            {rejAberto ? <ChevronDown size={16} className="text-[#3D2314]/50" /> : <ChevronRight size={16} className="text-[#3D2314]/50" />}
          </button>
          {rejAberto && (
            <div className="border-t border-[#3D2314]/10 px-4 py-3">
              {rejErro ? (
                <div className="flex items-start gap-2 text-[12px] text-[#791F1F]">
                  <AlertCircle size={14} className="flex-shrink-0 mt-0.5" /><span>{rejErro}</span>
                </div>
              ) : rejLoading ? (
                <div className="py-6 flex justify-center"><Loader2 className="animate-spin text-[#C8941A]" size={20} /></div>
              ) : rejCarregado && rejLista.length === 0 ? (
                <div className="py-5 text-center text-[12.5px] text-[#3D2314]/60">
                  Nenhuma recusa da Sefaz no período. As NF-e autorizadas não aparecem aqui — só as tentativas rejeitadas.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px]">
                    <thead className="text-[11px] text-[#3D2314]/70 uppercase tracking-[0.5px]">
                      <tr className="border-b border-[#3D2314]/10">
                        <th className="px-2 py-2 text-left font-medium whitespace-nowrap">
                          <span className="inline-flex items-center gap-1">Código <AjudaCampo chave="fiscal.nfe.rejeicoes_codigo" /></span>
                        </th>
                        <th className="px-2 py-2 text-left font-medium">
                          <span className="inline-flex items-center gap-1">Motivo da rejeição <AjudaCampo chave="fiscal.nfe.rejeicoes_motivo" /></span>
                        </th>
                        <th className="px-2 py-2 text-right font-medium whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 justify-end">Ocorrências <AjudaCampo chave="fiscal.nfe.rejeicoes_quantidade" /></span>
                        </th>
                        <th className="px-2 py-2 text-left font-medium whitespace-nowrap">
                          <span className="inline-flex items-center gap-1">Última <AjudaCampo chave="fiscal.nfe.rejeicoes_ultima" /></span>
                        </th>
                        <th className="px-2 py-2 text-left font-medium whitespace-nowrap">
                          <span className="inline-flex items-center gap-1">Exemplo (nº) <AjudaCampo chave="fiscal.nfe.rejeicoes_exemplo" /></span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rejLista.map((r, i) => (
                        <tr key={`${r.codigo_rejeicao ?? 's'}-${i}`} className="border-b border-[#3D2314]/5 last:border-0">
                          <td className="px-2 py-2 font-mono text-[#3D2314]">{r.codigo_rejeicao ?? '—'}</td>
                          <td className="px-2 py-2 text-[#3D2314]/85">
                            {r.motivo ?? '—'}
                            {/* RD-107 SC-PR 2c · o que aconteceu + o que fazer (reconhece o motivo mesmo sem o código) */}
                            {(() => {
                              const o = orientacaoRejeicao(r.motivo, r.codigo_rejeicao)
                              return o ? (
                                <div data-testid="nfe-rejeicao-orientacao" className="mt-1 text-[11.5px] leading-snug" style={{ color: 'var(--ps-texto-suave)' }}>
                                  {o.amigavel} <b>O que fazer:</b> {o.acao}
                                </div>
                              ) : null
                            })()}
                          </td>
                          <td className="px-2 py-2 text-right font-semibold text-[#3D2314] tabular-nums">{r.quantidade}</td>
                          <td className="px-2 py-2 text-[#3D2314]/70 whitespace-nowrap">{fmtDataHora(r.ultima_em)}</td>
                          <td className="px-2 py-2 font-mono text-[#3D2314]/70">{r.exemplo_numero ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {erro && (
          <div className="mb-3 bg-[#FCEBEB] border-l-4 border-[#C94544] rounded-lg p-3 flex items-start gap-2 text-[12px] text-[#791F1F]">
            <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
            <span>{erro}</span>
          </div>
        )}

        <div className="bg-white border border-[#3D2314]/10 rounded-xl overflow-hidden">
          {loading ? (
            <div className="py-12 flex justify-center"><Loader2 className="animate-spin text-[#C8941A]" size={24} /></div>
          ) : documentos.length === 0 ? (
            <div className="py-12 flex flex-col items-center gap-3 text-center px-4">
              <FileText size={28} className="text-[#3D2314]/25" />
              <div className="text-[13px] text-[#3D2314]/70">Nenhuma NF-e emitida ainda.</div>
              <div className="text-[12px] text-[#3D2314]/55 max-w-sm">Emita sua primeira nota (modelo 55) ou ajuste os filtros acima para encontrar o que procura.</div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Link href="/dashboard/fiscal/nfe/remessa" data-testid="nfe-empty-emitir"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-[12.5px] font-semibold rounded-lg bg-[#C8941A] text-white hover:bg-[#A77A12]">
                  <FileText size={13} /> Emitir NF-e
                </Link>
                <button type="button" onClick={resetFiltros}
                  className="px-3 py-2 text-[12.5px] font-medium rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5">
                  Limpar filtros
                </button>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead className="bg-[#3D2314]/5 text-[11px] text-[#3D2314]/70 uppercase tracking-[0.5px]">
                  <tr>
                    <th className="px-3 py-2.5 w-8"></th>
                    <th className="text-left px-3 py-2.5 font-medium">Documento</th>
                    <th className="text-left px-3 py-2.5 font-medium">NF ref.</th>
                    <th className="text-left px-3 py-2.5 font-medium">Data</th>
                    <th className="text-left px-3 py-2.5 font-medium">Destinatário</th>
                    <th className="text-right px-3 py-2.5 font-medium">Valor</th>
                    <th className="text-left px-3 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {documentos.map((doc) => (
                    <DocumentoLinhas
                      key={doc.grupo_chave}
                      doc={doc}
                      aberto={chaveAberta === doc.grupo_chave}
                      onToggle={() => setAberta(chaveAberta === doc.grupo_chave ? null : doc)}
                      timeline={chaveAberta === doc.grupo_chave ? timeline : null}
                      historicoCC={chaveAberta === doc.grupo_chave ? historicoCC : []}
                      reabrindo={reabrindo}
                      baixando={baixando}
                      consultando={consultando}
                      onConsultar={() => consultarAgora(doc)}
                      onReenviar={() => corrigirEReenviar(doc)}
                      onCancelar={() => { setJustifCancel(''); setErroCancel(null); setCancelando({ id: doc.principal_id, numero: doc.numero }) }}
                      onCartaCorrecao={() => { setCcCorrecao(''); setErroCC(null); setCcAberta({ id: doc.principal_id, numero: doc.numero }) }}
                      onSubstituir={() => setSubstituicaoAberta({ id: doc.principal_id, numero: doc.numero })}
                      onBaixar={(notaId, tipo, url) => baixarNota(notaId, tipo, url, doc)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {total > 0 && (
            <div className="px-4 py-3 border-t border-[#3D2314]/10 flex flex-wrap items-center justify-between gap-3 text-[12px] text-[#3D2314]/70">
              <div>Mostrando {inicio}–{fim} de {total}</div>
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={() => setPagina((p) => Math.max(1, p - 1))} disabled={pagina <= 1}
                  className="px-2.5 py-1.5 text-[12px] font-medium rounded-lg border border-[#3D2314]/15 hover:bg-[#3D2314]/5 disabled:opacity-40 flex items-center gap-1">
                  <ChevronLeft size={12} /> Anterior
                </button>
                <span className="px-2 text-[12px]">Página {pagina} de {totalPaginas}</span>
                <button type="button" onClick={() => setPagina((p) => Math.min(totalPaginas, p + 1))} disabled={pagina >= totalPaginas}
                  className="px-2.5 py-1.5 text-[12px] font-medium rounded-lg border border-[#3D2314]/15 hover:bg-[#3D2314]/5 disabled:opacity-40 flex items-center gap-1">
                  Próxima <ChevR size={12} />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modal de CC-e */}
      {ccAberta && (
        <div onClick={() => !enviandoCC && setCcAberta(null)} className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div onClick={(e) => e.stopPropagation()} className="bg-white rounded-xl max-w-lg w-full p-5 border border-[#C8941A]/40">
            <div className="flex items-start gap-3 mb-4">
              <Edit3 size={20} className="text-[#3D2314] flex-shrink-0 mt-0.5" />
              <div>
                <h3 className="text-[15px] font-semibold text-[#3D2314]">Carta de correção · NF-e nº {ccAberta.numero ?? ccAberta.id}</h3>
                <p className="text-[11.5px] text-[#3D2314]/70 mt-1.5 leading-snug">
                  Use para corrigir <strong>informações complementares</strong>. CC-e <strong>NÃO</strong> pode alterar: valores/impostos, dados do destinatário, data de emissão ou regra tributária.
                </p>
                <p className="text-[10.5px] text-[#3D2314]/55 mt-1">Limite legal: 20 CC-e por NF-e (a última válida prevalece).</p>
              </div>
            </div>
            <div className="mb-3">
              <label className="block">
                <span className="block text-[11.5px] font-medium text-[#3D2314] mb-1.5 flex items-center gap-1">Texto da correção (15-1000 caracteres) <span className="text-[#A32D2D]">*</span> <AjudaCampo chave="fiscal.nfe.acao_carta_correcao" /></span>
                <textarea value={ccCorrecao} onChange={(e) => setCcCorrecao(e.target.value)} rows={5} maxLength={1000}
                  placeholder="Ex: Onde se lê 'Av. das Flores 123', leia-se 'Av. das Flores 132'."
                  className="w-full px-3 py-2 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A] resize-none"
                  disabled={enviandoCC} data-testid="nfe-cc-texto" />
              </label>
              <div className="flex justify-between mt-1 text-[10.5px]">
                <span className={ccCorrecao.length < 15 ? 'text-[#A32D2D]' : 'text-[#3D2314]/55'}>{ccCorrecao.length}/15 mínimo</span>
                <span className={ccCorrecao.length > 1000 ? 'text-[#A32D2D]' : 'text-[#3D2314]/55'}>{ccCorrecao.length}/1000</span>
              </div>
            </div>
            {erroCC && <div className="mb-3 p-2 bg-[#FCEBEB] text-[#A32D2D] text-[12px] rounded-lg flex items-start gap-2"><AlertCircle size={14} className="flex-shrink-0 mt-0.5" /><span>{erroCC}</span></div>}
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setCcAberta(null)} disabled={enviandoCC} className="px-4 py-2 text-[12.5px] font-medium rounded-lg border border-[#3D2314]/20 text-[#3D2314] hover:bg-[#3D2314]/5 disabled:opacity-50">Voltar</button>
              <button type="button" onClick={emitirCartaCorrecao} disabled={enviandoCC || ccCorrecao.trim().length < 15 || ccCorrecao.trim().length > 1000}
                data-testid="nfe-cc-confirmar"
                className="px-4 py-2 text-[12.5px] font-medium rounded-lg bg-[#C8941A] text-white hover:bg-[#A77A12] disabled:opacity-50 flex items-center gap-1.5">
                {enviandoCC ? <Loader2 size={12} className="animate-spin" /> : <Edit3 size={12} />}{enviandoCC ? 'Emitindo…' : 'Emitir CC-e'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de cancelamento */}
      {cancelando && (
        <div onClick={() => !enviandoCancel && setCancelando(null)} className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div onClick={(e) => e.stopPropagation()} className="bg-white rounded-xl max-w-md w-full p-5 border border-[#3D2314]/10">
            <div className="flex items-start gap-3 mb-4">
              <Ban size={20} className="text-[#BA7517] flex-shrink-0 mt-0.5" />
              <div>
                <h3 className="text-[15px] font-semibold text-[#3D2314]">Cancelar NF-e nº {cancelando.numero ?? cancelando.id}</h3>
                <p className="text-[12px] text-[#3D2314]/70 mt-1">Prazo legal: 24 horas após a autorização (SEFAZ-SC). Após esse prazo, use carta de correção ou nota de ajuste.</p>
              </div>
            </div>
            <div className="mb-3">
              <label className="block">
                <span className="block text-[11.5px] font-medium text-[#3D2314] mb-1.5 flex items-center gap-1">Justificativa (mínimo 15 caracteres) <span className="text-[#A32D2D]">*</span> <AjudaCampo chave="fiscal.nfe.acao_cancelar" /></span>
                <textarea value={justifCancel} onChange={(e) => setJustifCancel(e.target.value)} rows={3} maxLength={255}
                  placeholder="Ex: Erro no destinatário · Reemissão necessária"
                  className="w-full px-3 py-2 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#A32D2D] resize-none"
                  disabled={enviandoCancel} data-testid="nfe-cancelar-justificativa" />
              </label>
              <div className="flex justify-between mt-1 text-[10.5px]">
                <span className={justifCancel.length < 15 ? 'text-[#A32D2D]' : 'text-[#3D2314]/55'}>{justifCancel.length}/15 mínimo</span>
                <span className="text-[#3D2314]/55">{justifCancel.length}/255</span>
              </div>
            </div>
            {erroCancel && <div className="mb-3 p-2 bg-[#FCEBEB] text-[#A32D2D] text-[12px] rounded-lg flex items-start gap-2"><AlertCircle size={14} className="flex-shrink-0 mt-0.5" /><span>{erroCancel}</span></div>}
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setCancelando(null)} disabled={enviandoCancel} className="px-4 py-2 text-[12.5px] font-medium rounded-lg border border-[#3D2314]/20 text-[#3D2314] hover:bg-[#3D2314]/5 disabled:opacity-50">Voltar</button>
              <button type="button" onClick={cancelarNFe} disabled={enviandoCancel || justifCancel.trim().length < 15}
                data-testid="nfe-cancelar-confirmar"
                className="px-4 py-2 text-[12.5px] font-semibold rounded-lg bg-[#C8941A] text-white hover:bg-[#A87810] disabled:opacity-50 flex items-center gap-1.5">
                {enviandoCancel ? <Loader2 size={12} className="animate-spin" /> : <Ban size={12} />}{enviandoCancel ? 'Cancelando…' : 'Cancelar nota'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal "Corrigir / substituir" — RD-107 art. 61-A: a substituição ainda depende de regulamentação (ato conjunto não publicado) */}
      {substituicaoAberta && (
        <div onClick={() => setSubstituicaoAberta(null)} className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div onClick={(e) => e.stopPropagation()} className="bg-white rounded-xl max-w-md w-full p-5 border border-[#3D2314]/10" data-testid="nfe-substituir-modal">
            <div className="flex items-start gap-3 mb-4">
              <FileSignature size={20} className="text-[#C8941A] flex-shrink-0 mt-0.5" />
              <div>
                <h3 className="text-[15px] font-semibold text-[#3D2314]">Corrigir / substituir NF-e nº {substituicaoAberta.numero ?? substituicaoAberta.id}</h3>
                <p className="text-[12px] text-[#3D2314]/70 mt-1">A substituição de documento fiscal com erro (art. 61-A da reforma) ainda depende de regulamentação — o ato conjunto dos órgãos competentes não foi publicado. Enquanto isso, corrija a nota por um destes caminhos:</p>
              </div>
            </div>
            <div className="mb-4 rounded-lg bg-[#FBF6EC] border border-[#C8941A]/25 p-3 flex items-start gap-2">
              <AlertTriangle size={14} className="text-[#BA7517] flex-shrink-0 mt-0.5" />
              <span className="text-[11.5px] text-[#3D2314]/80">A substituição automática da nota só existirá quando a regulamentação for publicada. Até lá, use o cancelamento (dentro do prazo) ou a nota de crédito/débito.</span>
            </div>
            <div className="flex flex-col gap-2">
              <button type="button" data-testid="nfe-substituir-cancelar"
                onClick={() => { const alvo = substituicaoAberta; setSubstituicaoAberta(null); setJustifCancel(''); setErroCancel(null); setCancelando(alvo) }}
                className="w-full px-4 py-2.5 text-[12.5px] font-semibold rounded-lg border border-[#3D2314]/25 text-[#3D2314] hover:bg-[#3D2314]/5 flex items-center justify-center gap-1.5">
                <Ban size={13} /> Cancelar nota (se ainda no prazo)
              </button>
              <Link href="/dashboard/fiscal/nfe/remessa" data-testid="nfe-substituir-nota-ajuste"
                onClick={() => setSubstituicaoAberta(null)}
                className="w-full px-4 py-2.5 text-[12.5px] font-semibold rounded-lg bg-[#C8941A] text-white hover:bg-[#A87810] flex items-center justify-center gap-1.5">
                <FileText size={13} /> Emitir nota de crédito/débito
              </Link>
            </div>
            <p className="text-[11px] text-[#3D2314]/55 mt-3">A nota de crédito/débito é emitida como NF-e complementar (débito a mais) ou de ajuste, referenciando a nota original.</p>
            <div className="flex justify-end mt-4">
              <button type="button" onClick={() => setSubstituicaoAberta(null)} className="px-4 py-2 text-[12.5px] font-medium rounded-lg border border-[#3D2314]/20 text-[#3D2314] hover:bg-[#3D2314]/5">Fechar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Linha do documento + detalhe ───────────────────────────────────────────────────────────────────
function DocumentoLinhas(props: {
  doc: Documento; aberto: boolean; onToggle: () => void
  timeline: TimelineEvento[] | null
  historicoCC: { id: string; sequencia: number; correcao: string | null; status: string; protocolo: string | null; motivo_rejeicao: string | null; criado_em: string }[]
  reabrindo: string | null; baixando: string | null; consultando: string | null
  onConsultar: () => void
  onReenviar: () => void; onCancelar: () => void; onCartaCorrecao: () => void; onSubstituir: () => void
  onBaixar: (notaId: string, tipo: 'xml' | 'pdf', url?: string | null) => void
}) {
  const { doc, aberto, onToggle, timeline, historicoCC, reabrindo, baixando, consultando, onConsultar, onReenviar, onCancelar, onCartaCorrecao, onSubstituir, onBaixar } = props
  const finBadge = doc.finalidade && doc.finalidade !== 'normal' ? (FINALIDADE_BADGE[doc.finalidade] ?? doc.finalidade.toUpperCase()) : null

  return (
    <>
      <tr data-testid="nfe-list-row" className="border-t border-[#3D2314]/8 hover:bg-[#FAEEDA]/30 cursor-pointer" onClick={onToggle}>
        <td className="px-3 py-2.5">{aberto ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</td>
        <td className="px-3 py-2.5">
          <div className="font-mono text-[12px] text-[#3D2314] flex items-center gap-1.5">
            {doc.numero ?? (doc.nao_emitida ? 'sem número' : '—')}
            {finBadge && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded" style={{ background: '#FBF3E0', color: '#7A5A0B' }}>{finBadge}</span>}
          </div>
          {doc.origem_rotulo && <div className="text-[11.5px] text-[#3D2314]/80 normal-case line-clamp-2" title={doc.origem_rotulo}>{doc.origem_rotulo}</div>}
        </td>
        <td className="px-3 py-2.5 font-mono text-[12px] text-[#3D2314]" data-testid="nfe-list-nf-ref"
          title={doc.chave_referenciada ? `Chave referenciada: ${doc.chave_referenciada}` : undefined}>
          {doc.nf_referencia ?? '—'}
        </td>
        <td className="px-3 py-2.5 text-[12.5px] text-[#3D2314]">{fmtData(doc.data)}</td>
        <td className="px-3 py-2.5">
          <div className="text-[12.5px] text-[#3D2314]">{doc.contraparte_nome ?? '—'}</div>
          <div className="text-[10.5px] text-[#3D2314]/75 font-mono">{fmtDoc(doc.contraparte_doc, null)}</div>
        </td>
        <td className="px-3 py-2.5 text-right tabular-nums font-medium text-[#3D2314]">{fmtBRL(doc.valor)}</td>
        <td className="px-3 py-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            {doc.nao_emitida ? (
              <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold text-[#791F1F] bg-[#FDECEC] border border-[#B42318]/30">
                <XCircle size={11} /> Não emitida
              </span>
            ) : (
              <FiscalStatusBadge status={doc.status_principal} motivo={doc.motivo_rejeicao} />
            )}
            {doc.tentativas_recusadas > 0 && (
              <span title={`${doc.tentativas_recusadas} tentativa(s) recusada(s) neste documento`}
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold text-[#8A4B08] bg-[#FFF6E5] border border-[#BA7517]/40">
                <AlertTriangle size={10} /> {doc.tentativas_recusadas} recusada{doc.tentativas_recusadas > 1 ? 's' : ''}
              </span>
            )}
          </div>
        </td>
      </tr>
      {aberto && (
        <tr className="bg-[#FAF7F2]/60 border-t border-[#3D2314]/8">
          <td colSpan={7} className="px-5 py-4">
            {doc.status_principal === 'processando' && (
              <p className="mb-2 text-[11.5px] text-[#8A4B08]" data-testid="nfe-aviso-processando">{AVISO_PROCESSANDO}</p>
            )}
            <div className="flex gap-2 flex-wrap" onClick={(e) => e.stopPropagation()}>
              {doc.status_principal === 'processando' && (
                <button type="button" onClick={onConsultar} disabled={consultando === doc.principal_id}
                  data-testid="nfe-consultar-agora"
                  className="px-3 py-1.5 text-[11.5px] font-medium rounded-lg bg-[#C8941A] text-white hover:bg-[#A87810] flex items-center gap-1.5 disabled:opacity-50">
                  {consultando === doc.principal_id ? <Loader2 size={12} className="animate-spin" /> : <Clock size={12} />} Consultar agora
                </button>
              )}
              {doc.status_principal === 'processando' && <AjudaCampo chave="fiscal.nfe.acao_consultar" />}
              {doc.pode_reenviar && (
                <button type="button" onClick={onReenviar} disabled={reabrindo === doc.grupo_chave}
                  data-testid="nfe-corrigir-reenviar"
                  className="px-3 py-1.5 text-[11.5px] font-medium rounded-lg bg-[#C8941A] text-white hover:bg-[#A87810] flex items-center gap-1.5 disabled:opacity-50">
                  {reabrindo === doc.grupo_chave ? <Loader2 size={12} className="animate-spin" /> : <Edit3 size={12} />} Corrigir e reenviar
                </button>
              )}
              {!doc.nao_emitida && (
                <>
                  <button type="button" onClick={() => onBaixar(doc.principal_id, 'xml')} disabled={baixando === `${doc.principal_id}-xml`}
                    data-testid="nfe-download-xml"
                    className="px-3 py-1.5 text-[11.5px] font-medium rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5 flex items-center gap-1.5 disabled:opacity-50">
                    {baixando === `${doc.principal_id}-xml` ? <Loader2 size={12} className="animate-spin" /> : <FileCode size={12} />} XML
                  </button>
                  <button type="button" onClick={() => onBaixar(doc.principal_id, 'pdf')} disabled={baixando === `${doc.principal_id}-pdf`}
                    data-testid="nfe-download-danfe"
                    className="px-3 py-1.5 text-[11.5px] font-medium rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5 flex items-center gap-1.5 disabled:opacity-50">
                    {baixando === `${doc.principal_id}-pdf` ? <Loader2 size={12} className="animate-spin" /> : <FileText size={12} />} DANFE
                  </button>
                </>
              )}
              {doc.status_principal === 'autorizada' && (
                <>
                  <button type="button" onClick={onCartaCorrecao} data-testid="nfe-carta-correcao"
                    className="px-3 py-1.5 text-[11.5px] font-medium rounded-lg border border-[#C8941A]/40 text-[#3D2314] hover:bg-[#C8941A]/10 flex items-center gap-1.5">
                    <Edit3 size={12} /> Carta de correção
                  </button>
                  <AjudaCampo chave="fiscal.nfe.acao_carta_correcao" />
                  <button type="button" onClick={onCancelar} data-testid="nfe-cancelar"
                    className="px-3 py-1.5 text-[11.5px] font-medium rounded-lg border border-[#3D2314]/25 text-[#3D2314] hover:bg-[#3D2314]/5 flex items-center gap-1.5">
                    <Ban size={12} /> Cancelar nota
                  </button>
                  <AjudaCampo chave="fiscal.nfe.acao_cancelar" />
                  <button type="button" onClick={onSubstituir} data-testid="nfe-substituir"
                    className="px-3 py-1.5 text-[11.5px] font-medium rounded-lg border border-[#C8941A]/40 text-[#3D2314] hover:bg-[#C8941A]/10 flex items-center gap-1.5">
                    <FileSignature size={12} /> Corrigir / substituir
                  </button>
                  <AjudaCampo chave="fiscal.nfe.acao_substituir" />
                </>
              )}
            </div>

            {/* Linha do tempo do documento */}
            <div className="mt-4">
              <div className="text-[10.5px] text-[#3D2314]/55 uppercase tracking-[0.5px] mb-2 flex items-center gap-1.5">
                <History size={12} /> Linha do tempo do documento
              </div>
              {timeline === null ? (
                <div className="text-[12px] text-[#3D2314]/55 flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Carregando…</div>
              ) : timeline.length === 0 ? (
                <div className="text-[12px] text-[#3D2314]/55">Sem eventos registrados.</div>
              ) : (
                <ol className="relative border-l border-[#3D2314]/15 ml-1.5">
                  {timeline.map((ev, i) => <TimelineItem key={i} ev={ev} onBaixar={onBaixar} baixando={baixando} />)}
                </ol>
              )}
            </div>

            {/* Histórico de cartas de correção */}
            {historicoCC.length > 0 && (
              <div className="mt-4 pt-3 border-t border-[#3D2314]/8">
                <div className="text-[10.5px] text-[#3D2314]/55 uppercase tracking-[0.5px] mb-2">Cartas de correção (CC-e)</div>
                <div className="flex flex-col gap-1.5">
                  {historicoCC.map((ev) => (
                    <div key={ev.id} className="text-[11.5px] text-[#3D2314] bg-[#FAF7F2]/80 rounded px-2 py-1.5">
                      <div className="flex justify-between gap-2 flex-wrap">
                        <span className="font-semibold">CC-e {ev.sequencia}</span>
                        <span className={ev.status === 'registrado' ? 'text-[#3B6D11]' : ev.status === 'rejeitado' ? 'text-[#A32D2D]' : 'text-[#C8941A]'}>
                          {ev.status === 'registrado' ? '✓ registrado' : ev.status === 'rejeitado' ? '✕ rejeitado' : '⏳ processando'}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[#3D2314]/85 break-words">{ev.correcao}</div>
                      {ev.protocolo && <div className="mt-0.5 text-[10.5px] text-[#3D2314]/55 font-mono">prot {ev.protocolo}</div>}
                      {ev.motivo_rejeicao && <div className="mt-0.5 text-[10.5px] text-[#A32D2D]">{ev.motivo_rejeicao}</div>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  )
}

function TimelineItem({ ev, onBaixar, baixando }: {
  ev: TimelineEvento
  onBaixar: (notaId: string, tipo: 'xml' | 'pdf', url?: string | null) => void
  baixando: string | null
}) {
  const meta = ((): { icon: React.ReactNode; titulo: string; cor: string } => {
    switch (ev.categoria) {
      case 'recusa': return { icon: <XCircle size={13} />, titulo: 'Recusada pela SEFAZ', cor: '#B42318' }
      case 'autorizacao': return { icon: <CheckCircle2 size={13} />, titulo: ev.numero ? `Autorizada · nº ${ev.numero}` : 'Autorizada', cor: '#166534' }
      case 'cancelamento': return { icon: <Ban size={13} />, titulo: 'Cancelada', cor: '#8A4B08' }
      case 'processando': return { icon: <Clock size={13} />, titulo: 'Enviada — aguardando retorno', cor: '#8A4B08' }
      case 'tentativa': {
        const rot = RESULTADO_ROTULO[ev.status] ?? { t: ev.status, cor: '#6B5D4F' }
        return { icon: <FileSignature size={13} />, titulo: `Tentativa: ${ev.operacao ?? '—'} · ${rot.t}`, cor: rot.cor }
      }
      default: return { icon: <History size={13} />, titulo: ev.categoria, cor: '#6B5D4F' }
    }
  })()
  const temArquivo = ev.categoria === 'autorizacao' && (ev.xml_url || ev.pdf_url || ev.xml_storage_path || ev.pdf_storage_path)
  return (
    <li className="ml-4 pb-3 last:pb-0">
      <span className="absolute -left-[6.5px] mt-0.5 flex h-3 w-3 items-center justify-center rounded-full" style={{ background: meta.cor }} />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span style={{ color: meta.cor }} className="inline-flex items-center gap-1 text-[12px] font-semibold">{meta.icon} {meta.titulo}</span>
        <span className="text-[10.5px] text-[#3D2314]/70 font-mono">{fmtDataHora(ev.quando)}</span>
        {ev.http_status != null && <span className="text-[10.5px] text-[#3D2314]/65 font-mono">HTTP {ev.http_status}</span>}
        {/* RD-100: código técnico do provedor NÃO é exibido ao usuário (poderia revelar nome de terceiro); fica só no registro interno. */}
      </div>
      {ev.detalhe && <div className="text-[11.5px] text-[#3D2314]/75 mt-0.5">{ev.detalhe}</div>}
      {ev.chave && <div className="text-[10.5px] text-[#3D2314]/70 font-mono mt-0.5 break-all">chave: {ev.chave}</div>}
      {temArquivo && ev.nota_id && (
        <div className="flex gap-2 mt-1">
          <button type="button" onClick={() => onBaixar(ev.nota_id!, 'xml', ev.xml_url)} disabled={baixando === `${ev.nota_id}-xml`}
            className="px-2 py-1 text-[10.5px] font-medium rounded-md border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5 flex items-center gap-1 disabled:opacity-50">
            {baixando === `${ev.nota_id}-xml` ? <Loader2 size={10} className="animate-spin" /> : <FileCode size={10} />} XML
          </button>
          <button type="button" onClick={() => onBaixar(ev.nota_id!, 'pdf', ev.pdf_url)} disabled={baixando === `${ev.nota_id}-pdf`}
            className="px-2 py-1 text-[10.5px] font-medium rounded-md border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5 flex items-center gap-1 disabled:opacity-50">
            {baixando === `${ev.nota_id}-pdf` ? <Loader2 size={10} className="animate-spin" /> : <FileText size={10} />} DANFE
          </button>
        </div>
      )}
    </li>
  )
}
