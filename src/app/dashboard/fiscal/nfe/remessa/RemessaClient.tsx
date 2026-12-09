'use client'

// fiscal-devolucao-venda-e-remessa-v1 · Parte B → #3861 (piloto FCR): NF-e avulsa com escolha de CFOP.
// Remessas (conserto, comodato, demonstração…) e outras operações: CFOP numa lista pesquisável (erp_fiscal_cfop_saida),
// natureza sugerida e editável, finalidade + chave referenciada, ICMS da operação, CFOP por item, frete e informações
// complementares. A regra 5/6/7 pela UF é a mesma da rota (src/lib/fiscal/nfeAvulsa.ts) e aparece antes de emitir.
// Os 5 tipos de erp_fiscal_remessa_tipos continuam como atalhos. Nesta etapa a nota não gera título nem mexe no estoque.

import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { authFetch } from '@/lib/authFetch'
import { esperaConsulta, AVISO_PROCESSANDO } from '@/lib/fiscal/consultaRetorno'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { traduzirRejeicaoSefaz } from '@/lib/fiscal/rejeicoes-sefaz'
import { baixarEspelhoNFePdf, type EspelhoNota } from '@/lib/fiscal/espelhoPdf'
import {
  validarNFeAvulsa, cfopNoCatalogo, formatarCfop, ufDestino, soDigitos,
  ICMS_OPCOES_SIMPLES, ICMS_OPCOES_NORMAL, type CfopSaida, type FinalidadeNFe,
} from '@/lib/fiscal/nfeAvulsa'
import { termosBuscaProduto, filtroTermoProduto, filtroPrefixoProduto, juntarResultados } from '@/lib/fiscal/buscaProdutoAvulsa'
import { buscarDestinatarios, termoValido, textoOpcao, type OpcaoDestinatario } from '@/lib/fiscal/destinatarioBusca'
import { ArrowLeft, Loader2, AlertCircle, FileText, Plus, Trash2, Info, Save, FolderOpen, Percent } from 'lucide-react'

interface DestPessoa {
  id: string
  razao_social: string | null
  nome_fantasia: string | null
  cnpj_cpf: string | null
  cpf_cnpj: string | null
  uf: string | null
  ie: string | null
  contribuinte_icms: string | null
}

interface Produto {
  id: string
  codigo: string | null
  nome: string
  preco_venda: number | null
}

interface RemessaTipo {
  id: string
  nome: string
  natureza: string
  cfop_dentro: string
  cfop_fora: string
}

interface ItemRem {
  produtoId: string
  produtoLabel: string
  quantidade: number
  valorUnitarioOverride?: number
  cfop?: string
  valorUnitarioTexto?: string // #5660 · buffer de digitação (pt-BR vírgula); não vai ao payload
  // #9929 (Gean) · impostos do ICMS POR ITEM (opcional). Em branco mantém o "ICMS da operação" da nota /
  // o cadastro do produto — comportamento atual, sem regressão. Preenchido, vira o icmsOverride do item na rota.
  icmsCst?: string
  icmsBase?: number
  icmsAliquota?: number
  icmsValor?: number
  icmsBaseTexto?: string // buffers de digitação pt-BR; não vão ao payload
  icmsAliquotaTexto?: string
  icmsValorTexto?: string
  // #9929 · IPI/PIS/COFINS POR ITEM (opcional; regime normal). Em branco = comportamento atual, sem regressão.
  ipiCst?: string; ipiAliquota?: number; ipiValor?: number
  ipiAliquotaTexto?: string; ipiValorTexto?: string
  pisCst?: string; pisAliquota?: number; pisValor?: number
  pisAliquotaTexto?: string; pisValorTexto?: string
  cofinsCst?: string; cofinsAliquota?: number; cofinsValor?: number
  cofinsAliquotaTexto?: string; cofinsValorTexto?: string
}

// #5660 · aceita vírgula pt-BR em campo monetário: texto + replace(',', '.') (padrão do Perfil fiscal da revenda)
const numOrNull = (s: string): number | null => { const n = Number(String(s).replace(',', '.')); return String(s).trim() !== '' && Number.isFinite(n) ? n : null }

function resolveCompanyId(): string | null {
  if (typeof window === 'undefined') return null
  const sel = localStorage.getItem('ps_empresa_sel')
  if (!sel || sel === 'consolidado' || sel.startsWith('group_')) return null
  return sel
}

// #3861 · "Corrigir e reenviar" de nota recusada: /dashboard/fiscal/nfe/remessa?reenviar=<erp_nfe_emitidas.id>
function idReenvio(): string | null {
  if (typeof window === 'undefined') return null
  const id = new URLSearchParams(window.location.search).get('reenviar')
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id : null
}

interface NotaRecusada {
  natureza_operacao: string | null
  finalidade: string | null
  chave_referenciada: string | null
  destinatario_cnpj: string | null
  destinatario_cpf: string | null
  valor_frete: number | string | null
  itens: Array<{ codigo?: string; descricao?: string; quantidade?: number; valorUnitario?: number; cfop?: string; icms?: { cst?: string } }> | null
  payload_enviado: { modalidade_frete?: number; informacoes_adicionais_contribuinte?: string } | null
}

// #6728 · rascunho da NF-e avulsa: só o conteúdo digitado (não emite, não gera título/estoque/numeração).
interface RascunhoMeta {
  id: string
  titulo: string | null
  criado_em: string
  atualizado_em: string
}
// o que entra no payload do rascunho (buffers de digitação pt-BR ficam de fora — recalculam ao abrir)
interface RascunhoPayload {
  destTabela: 'erp_clientes' | 'erp_fornecedores'
  destinatarioId: string
  tipoId: string
  natureza: string
  cfop: string
  finalidade: FinalidadeNFe
  chaveRef: string
  icmsCodigo: string
  modalidadeFrete: number
  valorFrete: number
  observacoes: string
  previsaoEntrega?: string | null
  itens: Array<Pick<ItemRem, 'produtoId' | 'produtoLabel' | 'quantidade' | 'valorUnitarioOverride' | 'cfop'
    | 'icmsCst' | 'icmsBase' | 'icmsAliquota' | 'icmsValor'
    | 'ipiCst' | 'ipiAliquota' | 'ipiValor' | 'pisCst' | 'pisAliquota' | 'pisValor' | 'cofinsCst' | 'cofinsAliquota' | 'cofinsValor'>>
}

const fmtBRL = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)

const fmtDataHora = (iso: string) => {
  try { return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)) }
  catch { return iso }
}

const inputCls = 'w-full px-3 py-2 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]'
const rotuloCls = 'flex items-center gap-1 text-[11px] text-[#3D2314]/70 mb-1'

export default function RemessaClient() {
  const [companyId, setCompanyId] = useState<string | null>(null)
  const [erroEmpresa, setErroEmpresa] = useState<string | null>(null)
  const [ufEmpresa, setUfEmpresa] = useState<string | undefined>(undefined)
  const [simples, setSimples] = useState(false)

  const [destTabela, setDestTabela] = useState<'erp_clientes' | 'erp_fornecedores'>('erp_clientes')
  // destinatário escolhido (linha completa, lida por id) e resultado da busca feita no servidor (chamado #11084)
  const [destSelecionado, setDestSelecionado] = useState<DestPessoa | null>(null)
  const [destResultado, setDestResultado] = useState<{ chave: string; opcoes: OpcaoDestinatario[]; erro: string | null } | null>(null)
  const [destinatarioId, setDestinatarioId] = useState('')

  const [tipos, setTipos] = useState<RemessaTipo[]>([])
  const [catalogo, setCatalogo] = useState<CfopSaida[]>([])
  const [tipoId, setTipoId] = useState('')
  const [natureza, setNatureza] = useState('')
  const [cfop, setCfop] = useState('')
  const [cfopBusca, setCfopBusca] = useState('')
  const [cfopAberto, setCfopAberto] = useState(false)
  const [finalidade, setFinalidade] = useState<FinalidadeNFe>('normal')
  const [chaveRef, setChaveRef] = useState('')
  const [icmsCodigo, setIcmsCodigo] = useState('')
  const [modalidadeFrete, setModalidadeFrete] = useState(9)
  const [valorFrete, setValorFrete] = useState(0)
  const [valorFreteTexto, setValorFreteTexto] = useState<string | null>(null) // #5660 · buffer de digitação pt-BR
  const [observacoes, setObservacoes] = useState('')
  // RTC · Decreto 13.194/2026 art. 11, §10 · previsão de entrega (opcional) + limite de dias até a emissão.
  // O bloqueio definitivo é no servidor (data de emissão = hora da SEFAZ); aqui é só o aviso ao vivo, usando hoje
  // como referência, para o operador corrigir antes de tentar emitir (RD-107: nunca induzir o cliente a erro).
  const [previsaoEntrega, setPrevisaoEntrega] = useState('')
  const [previsaoErro, setPrevisaoErro] = useState<string | null>(null)

  const [produtosFiltrados, setProdutosFiltrados] = useState<Produto[]>([])
  const [itens, setItens] = useState<ItemRem[]>([])
  // #9929 · índices dos itens com o painel "Impostos (ICMS)" aberto
  const [impostosAbertos, setImpostosAbertos] = useState<Set<number>>(new Set())
  const [produtoBusca, setProdutoBusca] = useState('')
  const buscaProdutoRef = useRef<HTMLInputElement>(null)

  const [enviando, setEnviando] = useState(false)
  // #9724 (decisão B) · espelho em PDF da nota montada (sob demanda, sem transmitir/numerar)
  const [baixandoEspelho, setBaixandoEspelho] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [sucesso, setSucesso] = useState<{ numero: string; chave?: string; danfeUrl?: string } | null>(null)
  // #3861 · 'processando' na Focus NÃO é falha: nota enviada, aguardando a SEFAZ (consulta até a resposta final)
  const [aguardando, setAguardando] = useState<{ nfeId: string; esgotou: boolean } | null>(null)
  const [reenvioDe, setReenvioDe] = useState<string | null>(null)
  const [reenvioInfo, setReenvioInfo] = useState<string | null>(null)
  // destinatário da nota recusada: escolhido depois que a lista da tabela certa carrega
  const [destPendente, setDestPendente] = useState<DestPessoa | null>(null)

  // #6728 · rascunho: salvar o que foi digitado sem emitir, retomar depois pela lista e remover ao emitir.
  const [rascunhos, setRascunhos] = useState<RascunhoMeta[]>([])
  const [rascunhoId, setRascunhoId] = useState<string | null>(null)
  const [salvandoRascunho, setSalvandoRascunho] = useState(false)
  const [rascunhoMsg, setRascunhoMsg] = useState<string | null>(null)

  useEffect(() => {
    const cid = resolveCompanyId()
    if (!cid) { setErroEmpresa('Selecione uma empresa específica no trocador da TopNav.'); return }
    setCompanyId(cid)
    setReenvioDe(idReenvio())
  }, [])

  // #3861 · reenvio: preenche destinatário, itens, CFOP, CSOSN, frete e informações complementares da nota recusada.
  // O cadastro do destinatário é lido de novo (IE/endereço atualizados) — a rota também relê tudo ao emitir.
  useEffect(() => {
    if (!companyId || !reenvioDe) return
    void (async () => {
      const { data } = await supabase
        .from('erp_nfe_emitidas')
        .select('natureza_operacao, finalidade, chave_referenciada, destinatario_cnpj, destinatario_cpf, valor_frete, itens, payload_enviado')
        .eq('id', reenvioDe).eq('company_id', companyId).maybeSingle()
      const nota = data as NotaRecusada | null
      if (!nota) { setReenvioInfo('Não encontrei a nota recusada nesta empresa: preencha a emissão manualmente.'); return }
      const doc = soDigitos(nota.destinatario_cnpj ?? nota.destinatario_cpf)
      const colsDest = 'id, razao_social, nome_fantasia, cnpj_cpf, cpf_cnpj, uf, ie, contribuinte_icms'
      let achado: { tabela: 'erp_clientes' | 'erp_fornecedores'; pessoa: DestPessoa } | null = null
      for (const tabela of ['erp_clientes', 'erp_fornecedores'] as const) {
        if (!doc) break
        const { data: p } = await supabase.from(tabela).select(colsDest)
          .eq('company_id', companyId).eq('cnpj_cpf', doc).eq('ativo', true).limit(1).maybeSingle()
        if (p) { achado = { tabela, pessoa: p as DestPessoa }; break }
      }
      if (achado) { setDestTabela(achado.tabela); setDestPendente(achado.pessoa) }

      const itensNota = nota.itens ?? []
      const codigos = [...new Set(itensNota.map((it) => it.codigo).filter((c): c is string => !!c))]
      const { data: prods } = codigos.length
        ? await supabase.from('erp_produtos').select('id, codigo, nome, preco_venda')
          .eq('company_id', companyId).eq('ativo', true).in('codigo', codigos)
        : { data: [] as Produto[] }
      const porCodigo = new Map(((prods ?? []) as Produto[]).map((p) => [p.codigo ?? '', p]))
      const cfopNota = soDigitos(itensNota[0]?.cfop)
      const faltando: string[] = []
      const novos: ItemRem[] = []
      for (const it of itensNota) {
        const prod = it.codigo ? porCodigo.get(it.codigo) : undefined
        if (!prod) { faltando.push(it.descricao ?? it.codigo ?? '?'); continue }
        const cfopItem = soDigitos(it.cfop)
        novos.push({
          produtoId: prod.id,
          produtoLabel: `${prod.codigo ? `[${prod.codigo}] ` : ''}${prod.nome}`,
          quantidade: Number(it.quantidade ?? 1),
          valorUnitarioOverride: Number(it.valorUnitario ?? prod.preco_venda ?? 0),
          ...(cfopItem && cfopItem !== cfopNota ? { cfop: cfopItem } : {}),
        })
      }
      setItens(novos)
      if (cfopNota) setCfop(cfopNota)
      if (nota.natureza_operacao) setNatureza(nota.natureza_operacao)
      if (nota.finalidade === 'normal' || nota.finalidade === 'complementar' || nota.finalidade === 'ajuste' || nota.finalidade === 'devolucao') {
        setFinalidade(nota.finalidade)
      }
      if (nota.chave_referenciada) setChaveRef(nota.chave_referenciada)
      const csts = new Set(itensNota.map((it) => soDigitos(it.icms?.cst)).filter(Boolean))
      // só os códigos de operação sem destaque (400/900 · 41/50/90); venda (101/102…) segue o ICMS do cadastro do produto
      const opcoesOperacao = [...ICMS_OPCOES_SIMPLES, ...ICMS_OPCOES_NORMAL].map((o) => o.codigo)
      if (csts.size === 1 && opcoesOperacao.includes([...csts][0])) setIcmsCodigo([...csts][0])
      const frete = Number(nota.valor_frete ?? 0)
      const modalidade = nota.payload_enviado?.modalidade_frete
      if (typeof modalidade === 'number') setModalidadeFrete(modalidade)
      if (frete > 0) setValorFrete(frete)
      if (nota.payload_enviado?.informacoes_adicionais_contribuinte) setObservacoes(nota.payload_enviado.informacoes_adicionais_contribuinte)
      const avisos = [
        !achado ? 'destinatário não encontrado no cadastro (escolha abaixo)' : null,
        faltando.length ? `item(ns) sem produto ativo com o mesmo código: ${faltando.join(', ')}` : null,
      ].filter(Boolean)
      setReenvioInfo(`Dados da nota recusada carregados, com o cadastro atual do destinatário. Confira, corrija e emita.${avisos.length ? ` Atenção: ${avisos.join('; ')}.` : ''}`)
    })()
  }, [companyId, reenvioDe])

  useEffect(() => {
    if (!companyId) return
    void (async () => {
      const [t, c, e] = await Promise.all([
        supabase
          .from('erp_fiscal_remessa_tipos')
          .select('id, nome, natureza, cfop_dentro, cfop_fora')
          .eq('ativo', true)
          .or(`company_id.is.null,company_id.eq.${companyId}`)
          .order('nome'),
        supabase
          .from('erp_fiscal_cfop_saida')
          .select('cfop, descricao, natureza_sugerida, exige_referenciada')
          .eq('ativo', true)
          .order('cfop'),
        supabase.from('companies').select('uf_fiscal, regime_tributario').eq('id', companyId).maybeSingle(),
      ])
      setTipos((t.data ?? []) as RemessaTipo[])
      setCatalogo((c.data ?? []) as CfopSaida[])
      const emp = (e.data ?? {}) as { uf_fiscal?: string | null; regime_tributario?: string | null }
      setUfEmpresa(ufDestino(emp.uf_fiscal))
      setSimples(String(emp.regime_tributario ?? '').toLowerCase().includes('simples'))
    })()
  }, [companyId])

  // reenvio: o destinatário da nota recusada já entra escolhido
  useEffect(() => {
    if (!destPendente) return
    setDestSelecionado(destPendente)
    setDestinatarioId(destPendente.id)
  }, [destPendente])

  // escolhido por id (clique na busca, rascunho aberto): lê a linha completa (UF, IE, contribuinte) do cadastro da empresa
  useEffect(() => {
    if (!companyId || !destinatarioId || destSelecionado?.id === destinatarioId) return
    let cancelado = false
    void (async () => {
      const { data } = await supabase
        .from(destTabela)
        .select('id, razao_social, nome_fantasia, cnpj_cpf, cpf_cnpj, uf, ie, contribuinte_icms')
        .eq('id', destinatarioId).eq('company_id', companyId).maybeSingle()
      if (cancelado) return
      if (data) setDestSelecionado(data as DestPessoa)
      else setDestinatarioId('')   // cadastro não é desta empresa/tipo (rascunho antigo): pede para escolher de novo
    })()
    return () => { cancelado = true }
  }, [companyId, destinatarioId, destTabela, destSelecionado?.id])

  const destinatario = destSelecionado && destSelecionado.id === destinatarioId ? destSelecionado : undefined
  const [destBusca, setDestBusca] = useState('')
  const [destAberto, setDestAberto] = useState(false)
  const textoDest = (p: DestPessoa) =>
    `${p.razao_social ?? p.nome_fantasia ?? p.id}${p.cnpj_cpf || p.cpf_cnpj ? ` · ${p.cnpj_cpf ?? p.cpf_cnpj}` : ''}${p.uf ? ` · ${p.uf}` : ''}`

  // busca NO SERVIDOR pela função canônica (fn_cliente_buscar / fn_fornecedor_buscar): nome fantasia OU razão social OU
  // CPF/CNPJ — pessoa física (razão social vazia) aparece igual a pessoa jurídica, em qualquer tamanho de cadastro
  const termoDest = destBusca.trim()
  const chaveBusca = `${destTabela}|${companyId}|${termoDest}`
  useEffect(() => {
    if (!destAberto || !companyId || !termoValido(termoDest)) return
    let vivo = true
    const t = setTimeout(async () => {
      const r = await buscarDestinatarios(async (fn, args) => await supabase.rpc(fn, args), destTabela, companyId, termoDest)
      if (vivo) setDestResultado({ chave: chaveBusca, opcoes: r.opcoes, erro: r.erro })
    }, 250)
    return () => { vivo = false; clearTimeout(t) }
  }, [destAberto, companyId, destTabela, termoDest, chaveBusca])
  const buscaPronta = destResultado?.chave === chaveBusca
  const opcoesDest = buscaPronta ? destResultado.opcoes : []
  const buscandoDest = destAberto && termoValido(termoDest) && !buscaPronta
  const ufDest = ufDestino(destinatario?.uf)

  function escolherCfop(codigo: string) {
    const c = soDigitos(codigo)
    setCfop(c)
    setCfopBusca('')
    setCfopAberto(false)
    const doCatalogo = cfopNoCatalogo(c, catalogo)
    if (doCatalogo) setNatureza(doCatalogo.natureza_sugerida)
  }

  function aplicarTipo(id: string) {
    setTipoId(id)
    const t = tipos.find((x) => x.id === id)
    if (t) {
      setCfop(soDigitos(t.cfop_dentro))
      setNatureza(t.natureza)
    }
  }

  function adicionarItem(prod: Produto) {
    setItens((arr) => [
      ...arr,
      {
        produtoId: prod.id,
        produtoLabel: `${prod.codigo ? `[${prod.codigo}] ` : ''}${prod.nome}`,
        quantidade: 1,
        valorUnitarioOverride: prod.preco_venda ?? 0,
      },
    ])
    setProdutoBusca('')
  }

  function atualizarItem(idx: number, patch: Partial<ItemRem>) {
    setItens((arr) => arr.map((it, i) => (i === idx ? { ...it, ...patch } : it)))
  }

  function removerItem(idx: number) {
    setItens((arr) => arr.filter((_, i) => i !== idx))
    // #9929 · ao remover, acompanha os painéis de imposto abertos (os índices acima descem 1)
    setImpostosAbertos((s) => {
      const n = new Set<number>()
      for (const i of s) { if (i < idx) n.add(i); else if (i > idx) n.add(i - 1) }
      return n
    })
  }

  // #9929 · abre/fecha o painel de impostos (ICMS) do item
  function alternarImpostos(idx: number) {
    setImpostosAbertos((s) => {
      const n = new Set(s)
      if (n.has(idx)) n.delete(idx); else n.add(idx)
      return n
    })
  }

  // #3861: busca no banco (todos os produtos ativos da empresa), não numa lista dos 500 primeiros.
  useEffect(() => {
    const termos = termosBuscaProduto(produtoBusca)
    if (!companyId || termos.length === 0) { setProdutosFiltrados([]); return }
    let cancelado = false
    const h = window.setTimeout(async () => {
      const consulta = () => {
        let q = supabase
          .from('erp_produtos')
          .select('id, codigo, nome, preco_venda')
          .eq('company_id', companyId)
          .eq('ativo', true)
        for (const t of termos) q = q.or(filtroTermoProduto(t))
        return q
      }
      const [comeca, contem] = await Promise.all([
        consulta().or(filtroPrefixoProduto(termos[0])).order('nome').limit(30),
        consulta().order('nome').limit(50),
      ])
      if (!cancelado) {
        setProdutosFiltrados(juntarResultados((comeca.data ?? []) as Produto[], (contem.data ?? []) as Produto[]))
      }
    }, 250)
    return () => { cancelado = true; window.clearTimeout(h) }
  }, [produtoBusca, companyId])

  const cfopsFiltrados = useMemo(() => {
    const q = cfopBusca.trim().toLowerCase()
    const qDig = soDigitos(q)
    const lista = q
      ? catalogo.filter((c) => (qDig && c.cfop.includes(qDig)) || c.descricao.toLowerCase().includes(q))
      : catalogo
    return lista.slice(0, 40)
  }, [catalogo, cfopBusca])

  // mesma regra da rota, ao vivo: troca 5↔6 pela UF, finalidade/chave e ICMS da operação
  const previa = useMemo(() => {
    if (!cfop || !destinatario) return null
    return validarNFeAvulsa({
      cfop,
      itensCfop: itens.map((it) => it.cfop),
      ufEmitente: ufEmpresa,
      ufDestino: ufDest,
      finalidade,
      chaveReferenciada: chaveRef,
      icmsCodigo,
      simples,
      catalogo,
      destinatario: { doc: destinatario.cnpj_cpf ?? destinatario.cpf_cnpj, ie: destinatario.ie, contribuinteIcms: destinatario.contribuinte_icms },
      // #9929 · impostos do ICMS por item (prévia valida a consistência ao vivo)
      itensIcms: itens.map((it) => ({ cst: it.icmsCst, base: it.icmsBase, aliquota: it.icmsAliquota, valor: it.icmsValor })),
    })
  }, [cfop, destinatario, itens, ufEmpresa, ufDest, finalidade, chaveRef, icmsCodigo, simples, catalogo])

  const cfopAtual = cfopNoCatalogo(cfop, catalogo)
  const icmsOpcoes = simples ? ICMS_OPCOES_SIMPLES : ICMS_OPCOES_NORMAL
  const totalItens = itens.reduce((s, it) => s + (it.valorUnitarioOverride ?? 0) * it.quantidade, 0)
  const podeEnviar = !!companyId && !!destinatarioId && !!cfop && !!natureza && itens.length > 0 && !enviando
    && !aguardando && !!previa && previa.erros.length === 0 && !previsaoErro

  async function consultarRetorno(nfeId: string, tentativa: number) {
    const espera = esperaConsulta(tentativa)
    if (espera === null) { setAguardando({ nfeId, esgotou: true }); return }
    await new Promise((r) => setTimeout(r, espera))
    try {
      const r = await authFetch(`/api/fiscal/nfe/consultar/${nfeId}`)
      const json = await r.json()
      if (json?.status === 'autorizada') {
        setAguardando(null)
        setSucesso({ numero: String(json.numero ?? '?'), chave: json.chave, danfeUrl: json.danfeUrl })
        return
      }
      if (json?.status === 'rejeitada' || json?.status === 'denegada') {
        setAguardando(null)
        setErro(`${traduzirRejeicaoSefaz(json.motivoRejeicao, `Nota ${json.status} pela SEFAZ`)} Você pode usar "Corrigir e reenviar" em Notas emitidas.`)
        return
      }
    } catch { /* falha de rede na consulta: tenta de novo no próximo degrau */ }
    void consultarRetorno(nfeId, tentativa + 1)
  }

  function consultarAgora() {
    if (!aguardando) return
    setAguardando({ nfeId: aguardando.nfeId, esgotou: false })
    void consultarRetorno(aguardando.nfeId, 0)
  }

  // Corpo da emissão — reaproveitado na emissão e no espelho (apenasPrevia), para o PDF refletir
  // exatamente o que seria transmitido (sem cálculo paralelo).
  function payloadRemessa(): Record<string, unknown> {
    return {
      companyId,
      destinatarioId,
      destinatarioTabela: destTabela,
      tipoId: tipoId || null,
      cfop: soDigitos(cfop),
      naturezaOperacao: natureza,
      ...(reenvioDe ? { reenvioDe } : {}),
      finalidade,
      chaveReferenciada: soDigitos(chaveRef) || undefined,
      icmsCodigo: icmsCodigo || undefined,
      observacoes: observacoes.trim() || undefined,
      modalidadeFrete,
      valorFrete,
      // RTC §10 · o servidor revalida e bloqueia acima do limite (data de emissão = hora da SEFAZ)
      dtPrevisaoEntrega: previsaoEntrega || null,
      itens: itens.map((it) => ({
        produtoId: it.produtoId,
        quantidade: Number(it.quantidade),
        valorUnitarioOverride: Number(it.valorUnitarioOverride ?? 0),
        ...(it.cfop ? { cfop: soDigitos(it.cfop) } : {}),
        // #9929 · impostos (ICMS) por item — só vão ao payload quando preenchidos
        ...(it.icmsCst ? { icmsCst: soDigitos(it.icmsCst) } : {}),
        ...(it.icmsBase != null ? { icmsBase: Number(it.icmsBase) } : {}),
        ...(it.icmsAliquota != null ? { icmsAliquota: Number(it.icmsAliquota) } : {}),
        ...(it.icmsValor != null ? { icmsValor: Number(it.icmsValor) } : {}),
        // #9929 · IPI/PIS/COFINS por item — só vão ao payload quando preenchidos
        ...(it.ipiCst ? { ipiCst: soDigitos(it.ipiCst) } : {}),
        ...(it.ipiAliquota != null ? { ipiAliquota: Number(it.ipiAliquota) } : {}),
        ...(it.ipiValor != null ? { ipiValor: Number(it.ipiValor) } : {}),
        ...(it.pisCst ? { pisCst: soDigitos(it.pisCst) } : {}),
        ...(it.pisAliquota != null ? { pisAliquota: Number(it.pisAliquota) } : {}),
        ...(it.pisValor != null ? { pisValor: Number(it.pisValor) } : {}),
        ...(it.cofinsCst ? { cofinsCst: soDigitos(it.cofinsCst) } : {}),
        ...(it.cofinsAliquota != null ? { cofinsAliquota: Number(it.cofinsAliquota) } : {}),
        ...(it.cofinsValor != null ? { cofinsValor: Number(it.cofinsValor) } : {}),
      })),
    }
  }

  // #9724 (decisão B) · baixa o PDF da nota MONTADA marcada "PRÉVIA — SEM VALOR FISCAL".
  // apenasPrevia=true: o servidor monta a nota e devolve o resumo sem transmitir nem numerar.
  async function baixarEspelho() {
    if (!podeEnviar || !previa) return
    setBaixandoEspelho(true); setErro(null)
    try {
      const resp = await authFetch('/api/fiscal/nfe/remessa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payloadRemessa(), apenasPrevia: true }),
      })
      const json = await resp.json()
      // espelho é prévia síncrona (nunca 'processando'): falhou quando não há a nota montada (sem tratar ok=false como erro, #3861)
      if (!resp.ok || !json?.previa?.nota) {
        setErro(json?.mensagem ?? json?.motivoRejeicao ?? 'Não foi possível montar o espelho da nota.')
        return
      }
      await baixarEspelhoNFePdf(json.previa.nota as EspelhoNota, {
        empresa: null,
        emitidoEmISO: new Date().toISOString(),
        modelo: 'nfe55',
        informacoesComplementares: json.previa.informacoesComplementares ?? null,
      })
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Falha ao gerar o espelho em PDF')
    } finally {
      setBaixandoEspelho(false)
    }
  }

  async function emitir() {
    if (!podeEnviar || !previa) return
    const resumo = `EMITIR NF-e avulsa · CFOP ${formatarCfop(previa.cfop)} · ${itens.length} item(ns)?`
    const avisos = previa.avisos.length ? `\n\nAvisos:\n- ${previa.avisos.join('\n- ')}` : ''
    if (!confirm(resumo + avisos)) return
    setEnviando(true); setErro(null); setSucesso(null)
    try {
      const resp = await authFetch('/api/fiscal/nfe/remessa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payloadRemessa()),
      })
      const json = await resp.json()
      setEnviando(false)
      // Só HTTP != 2xx é falha da emissão. ok=false com status 'processando' é a Focus esperando a SEFAZ (#3861).
      if (!resp.ok) {
        // já há nota deste destinatário esperando a SEFAZ: acompanha essa, não envia outra
        if (json?.erro === 'nota_em_processamento' && json?.nfeId) {
          setAguardando({ nfeId: json.nfeId, esgotou: false })
          void consultarRetorno(json.nfeId, 0)
          return
        }
        setErro(
          json?.motivoRejeicao
            ? traduzirRejeicaoSefaz(json.motivoRejeicao, 'Não foi possível emitir')
            : (json?.mensagem ?? 'Falha ao emitir'),
        )
        return
      }
      if (json?.status === 'autorizada') {
        setSucesso({ numero: String(json.numero ?? '?'), chave: json.chave, danfeUrl: json.danfeUrl })
      } else if (json?.status === 'rejeitada' || json?.status === 'denegada') {
        setErro(`${traduzirRejeicaoSefaz(json.motivoRejeicao, `Nota ${json.status} pela SEFAZ`)} Você pode usar "Corrigir e reenviar" em Notas emitidas.`)
      } else if (json?.nfeId) {
        setAguardando({ nfeId: json.nfeId, esgotou: false })
        void consultarRetorno(json.nfeId, 0)
      } else {
        setErro(json?.mensagem ?? 'Resposta inesperada do provedor fiscal')
      }
    } catch (e) {
      setErro((e as Error)?.message ?? 'Erro ao emitir')
      setEnviando(false)
    }
  }

  // #6728 · há conteúdo digitado ainda não emitido? (controla o aviso ao sair e o botão "Salvar rascunho")
  const formPreenchido = useMemo(
    () => !!destinatarioId || !!soDigitos(cfop) || !!natureza.trim() || itens.length > 0 || !!observacoes.trim() || !!soDigitos(chaveRef),
    [destinatarioId, cfop, natureza, itens, observacoes, chaveRef],
  )

  async function carregarRascunhos() {
    if (!companyId) return
    const { data } = await supabase.rpc('fn_nfe_avulsa_rascunho_listar', { p_company_id: companyId })
    const r = data as { ok?: boolean; rascunhos?: RascunhoMeta[] } | null
    if (r?.ok) setRascunhos(r.rascunhos ?? [])
  }

  useEffect(() => {
    if (companyId) void carregarRascunhos()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId])

  // RTC §10 · valida a previsão de entrega ao vivo (referência = hoje, pois a emissão é na hora da SEFAZ).
  // Vazio = sem erro (campo opcional). O servidor refaz a validação e é quem de fato bloqueia a emissão.
  useEffect(() => {
    if (!previsaoEntrega) { setPrevisaoErro(null); return }
    let cancelado = false
    void (async () => {
      const hoje = new Date().toISOString().slice(0, 10)
      const { data, error } = await supabase.rpc('fn_fiscal_entrega_previsao_validar', {
        p_dt_emissao: hoje,
        p_dt_previsao: previsaoEntrega,
      })
      if (cancelado) return
      const r = data as { ok?: boolean; mensagem?: string } | null
      if (error) { setPrevisaoErro(null); return } // falha de rede não bloqueia a tela; o servidor valida de novo
      setPrevisaoErro(r && r.ok === false ? (r.mensagem ?? 'Previsão de entrega fora do limite da norma.') : null)
    })()
    return () => { cancelado = true }
  }, [previsaoEntrega])

  function montarPayload(): RascunhoPayload {
    return {
      destTabela, destinatarioId, tipoId, natureza, cfop: soDigitos(cfop), finalidade,
      chaveRef: soDigitos(chaveRef), icmsCodigo, modalidadeFrete, valorFrete, observacoes,
      previsaoEntrega: previsaoEntrega || null,
      itens: itens.map((it) => ({
        produtoId: it.produtoId, produtoLabel: it.produtoLabel, quantidade: it.quantidade,
        valorUnitarioOverride: it.valorUnitarioOverride, ...(it.cfop ? { cfop: it.cfop } : {}),
        // #9929 · guarda os impostos por item no rascunho
        ...(it.icmsCst ? { icmsCst: it.icmsCst } : {}),
        ...(it.icmsBase != null ? { icmsBase: it.icmsBase } : {}),
        ...(it.icmsAliquota != null ? { icmsAliquota: it.icmsAliquota } : {}),
        ...(it.icmsValor != null ? { icmsValor: it.icmsValor } : {}),
        ...(it.ipiCst ? { ipiCst: it.ipiCst } : {}),
        ...(it.ipiAliquota != null ? { ipiAliquota: it.ipiAliquota } : {}),
        ...(it.ipiValor != null ? { ipiValor: it.ipiValor } : {}),
        ...(it.pisCst ? { pisCst: it.pisCst } : {}),
        ...(it.pisAliquota != null ? { pisAliquota: it.pisAliquota } : {}),
        ...(it.pisValor != null ? { pisValor: it.pisValor } : {}),
        ...(it.cofinsCst ? { cofinsCst: it.cofinsCst } : {}),
        ...(it.cofinsAliquota != null ? { cofinsAliquota: it.cofinsAliquota } : {}),
        ...(it.cofinsValor != null ? { cofinsValor: it.cofinsValor } : {}),
      })),
    }
  }

  async function salvarRascunho() {
    if (!companyId || !formPreenchido || salvandoRascunho) return
    setSalvandoRascunho(true); setRascunhoMsg(null); setErro(null)
    try {
      const nomeDest = destinatario ? (destinatario.razao_social ?? destinatario.nome_fantasia ?? '') : ''
      const titulo = [nomeDest, natureza.trim()].filter(Boolean).join(' · ').slice(0, 120) || 'Rascunho de NF-e avulsa'
      const { data, error } = await supabase.rpc('fn_nfe_avulsa_rascunho_salvar', {
        p_company_id: companyId,
        p_payload: montarPayload(),
        p_titulo: titulo,
        p_rascunho_id: rascunhoId,
      })
      const r = data as { ok?: boolean; id?: string; erro?: string } | null
      if (error || !r?.ok) {
        setRascunhoMsg(r?.erro === 'rascunho_vazio' ? 'Preencha algo antes de salvar o rascunho.' : 'Não foi possível salvar o rascunho. Tente de novo.')
        return
      }
      setRascunhoId(r.id ?? null)
      setRascunhoMsg('Rascunho salvo. Você pode sair e voltar depois pela lista "Rascunhos".')
      await carregarRascunhos()
    } catch {
      setRascunhoMsg('Não foi possível salvar o rascunho. Tente de novo.')
    } finally {
      setSalvandoRascunho(false)
    }
  }

  async function abrirRascunho(id: string) {
    if (formPreenchido && id !== rascunhoId && !confirm('Abrir este rascunho substitui o que está na tela agora. Continuar?')) return
    const { data } = await supabase.rpc('fn_nfe_avulsa_rascunho_abrir', { p_rascunho_id: id })
    const r = data as { ok?: boolean; payload?: RascunhoPayload } | null
    if (!r?.ok || !r.payload) { setRascunhoMsg('Não foi possível abrir o rascunho.'); return }
    const p = r.payload
    setDestPendente(null)
    setDestTabela(p.destTabela === 'erp_fornecedores' ? 'erp_fornecedores' : 'erp_clientes')
    setDestinatarioId(p.destinatarioId ?? '')
    setTipoId(p.tipoId ?? '')
    setNatureza(p.natureza ?? '')
    setCfop(soDigitos(p.cfop))
    setFinalidade(p.finalidade ?? 'normal')
    setChaveRef(soDigitos(p.chaveRef))
    setIcmsCodigo(p.icmsCodigo ?? '')
    setModalidadeFrete(typeof p.modalidadeFrete === 'number' ? p.modalidadeFrete : 9)
    setValorFrete(Number(p.valorFrete ?? 0)); setValorFreteTexto(null)
    setObservacoes(p.observacoes ?? '')
    setPrevisaoEntrega(p.previsaoEntrega ?? '')
    setItens((p.itens ?? []).map((it) => ({
      produtoId: it.produtoId, produtoLabel: it.produtoLabel,
      quantidade: Number(it.quantidade ?? 1), valorUnitarioOverride: Number(it.valorUnitarioOverride ?? 0),
      ...(it.cfop ? { cfop: it.cfop } : {}),
      // #9929 · restaura os impostos por item do rascunho
      ...(it.icmsCst ? { icmsCst: it.icmsCst } : {}),
      ...(it.icmsBase != null ? { icmsBase: Number(it.icmsBase) } : {}),
      ...(it.icmsAliquota != null ? { icmsAliquota: Number(it.icmsAliquota) } : {}),
      ...(it.icmsValor != null ? { icmsValor: Number(it.icmsValor) } : {}),
      ...(it.ipiCst ? { ipiCst: it.ipiCst } : {}),
      ...(it.ipiAliquota != null ? { ipiAliquota: Number(it.ipiAliquota) } : {}),
      ...(it.ipiValor != null ? { ipiValor: Number(it.ipiValor) } : {}),
      ...(it.pisCst ? { pisCst: it.pisCst } : {}),
      ...(it.pisAliquota != null ? { pisAliquota: Number(it.pisAliquota) } : {}),
      ...(it.pisValor != null ? { pisValor: Number(it.pisValor) } : {}),
      ...(it.cofinsCst ? { cofinsCst: it.cofinsCst } : {}),
      ...(it.cofinsAliquota != null ? { cofinsAliquota: Number(it.cofinsAliquota) } : {}),
      ...(it.cofinsValor != null ? { cofinsValor: Number(it.cofinsValor) } : {}),
    })))
    setImpostosAbertos(new Set())
    setRascunhoId(id); setErro(null); setSucesso(null)
    setRascunhoMsg('Rascunho carregado. Confira os dados e emita quando quiser.')
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function excluirRascunho(id: string) {
    if (!confirm('Excluir este rascunho? Esta ação não pode ser desfeita.')) return
    const { data } = await supabase.rpc('fn_nfe_avulsa_rascunho_excluir', { p_rascunho_id: id })
    const r = data as { ok?: boolean } | null
    if (r?.ok) {
      if (id === rascunhoId) setRascunhoId(null)
      setRascunhoMsg('Rascunho excluído.')
      await carregarRascunhos()
    } else {
      setRascunhoMsg('Não foi possível excluir o rascunho.')
    }
  }

  // ao emitir com sucesso (em qualquer caminho), remove o rascunho de origem e some da lista.
  useEffect(() => {
    if (!sucesso || !rascunhoId) return
    const id = rascunhoId
    void (async () => {
      await supabase.rpc('fn_nfe_avulsa_rascunho_excluir', { p_rascunho_id: id })
      setRascunhoId(null)
      await carregarRascunhos()
    })()
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [sucesso])

  // aviso do navegador ao fechar/recarregar com nota não emitida (fechar aba, F5, voltar do navegador).
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (formPreenchido && !sucesso && !enviando) { e.preventDefault(); e.returnValue = '' }
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [formPreenchido, sucesso, enviando])

  // sair pela navegação interna (link "Notas emitidas"): pergunta antes de perder a nota não emitida.
  function sairComGuarda(e: { preventDefault: () => void }) {
    if (formPreenchido && !sucesso && !enviando) {
      if (!confirm('Você tem uma nota preenchida e ainda não emitida. Salve como rascunho antes de sair para não perder o que digitou.\n\nSair mesmo assim?')) {
        e.preventDefault()
      }
    }
  }

  if (erroEmpresa) {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <div className="bg-[#FCEBEB] text-[#A32D2D] p-4 rounded-lg flex items-start gap-2">
          <AlertCircle size={16} className="mt-0.5 flex-shrink-0" />
          <div>{erroEmpresa}</div>
        </div>
      </div>
    )
  }

  return (
    <div className="p-4 sm:p-6 max-w-4xl mx-auto">
      <div className="flex items-center gap-3 mb-5">
        <Link href="/dashboard/fiscal/nfe" onClick={sairComGuarda} className="text-[#3D2314]/65 hover:text-[#3D2314] flex items-center gap-1.5 text-[12.5px]">
          <ArrowLeft size={14} /> Notas emitidas
        </Link>
        <span className="text-[#3D2314]/30">/</span>
        <h1 className="text-[18px] font-semibold text-[#3D2314] flex items-center gap-1.5">
          <FileText size={16} /> Emitir NF-e avulsa
        </h1>
      </div>

      <div className="mb-4 p-3 bg-[#FBF3E0] border border-[#C8941A]/40 rounded-lg text-[11.5px] text-[#3D2314]/85 leading-snug flex gap-2">
        <Info size={14} className="flex-shrink-0 mt-0.5 text-[#C8941A]" />
        <span>
          Para remessas e outras operações sem pedido. O CFOP segue a UF do destinatário (5 no estado, 6 em outra UF, 7 exterior)
          e o sistema avisa quando troca. Esta nota <strong>não gera título</strong> no financeiro e <strong>não movimenta o estoque</strong>.
          Teste cada operação nova em homologação e confirme o CFOP e o ICMS com a contabilidade.
        </span>
      </div>

      {rascunhos.length > 0 && (
        <div className="mb-4 bg-white border border-[#3D2314]/10 rounded-xl p-4 sm:p-5" data-testid="nfe-avulsa-rascunhos">
          <h2 className="text-[12.5px] font-semibold text-[#3D2314] mb-3 flex items-center gap-1.5">
            <FolderOpen size={14} className="text-[#C8941A]" /> Rascunhos
            <AjudaCampo chave="fiscal.nfe_avulsa.rascunhos" />
          </h2>
          <ul className="divide-y divide-[#3D2314]/5">
            {rascunhos.map((r) => (
              <li key={r.id} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[12.5px] text-[#3D2314] truncate">{r.titulo || 'Rascunho de NF-e avulsa'}{r.id === rascunhoId && <span className="ml-2 text-[10.5px] text-[#C8941A]">(em edição)</span>}</div>
                  <div className="text-[10.5px] text-[#3D2314]/55">Salvo em {fmtDataHora(r.atualizado_em)}</div>
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <button type="button" onClick={() => abrirRascunho(r.id)}
                    className="px-2.5 py-1 text-[11.5px] font-semibold rounded-lg border border-[#C8941A] text-[#3D2314] hover:bg-[#FBF3E0]"
                    data-testid={`nfe-avulsa-rascunho-abrir-${r.id}`}>
                    Abrir
                  </button>
                  <button type="button" onClick={() => excluirRascunho(r.id)}
                    className="text-[#A32D2D] hover:bg-[#A32D2D]/10 p-1 rounded" aria-label="Excluir rascunho">
                    <Trash2 size={13} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {rascunhoMsg && (
        <div className="mb-4 p-3 bg-[#FBF3E0] border border-[#C8941A]/40 rounded-lg text-[12.5px] text-[#3D2314] flex items-start gap-2" data-testid="nfe-avulsa-rascunho-msg">
          <Info size={14} className="flex-shrink-0 mt-0.5 text-[#C8941A]" />
          <span>{rascunhoMsg}</span>
        </div>
      )}

      {reenvioInfo && (
        <div className="mb-4 p-3 bg-[#FBF3E0] border border-[#C8941A]/40 rounded-lg text-[12.5px] text-[#3D2314] flex items-start gap-2" data-testid="nfe-avulsa-reenvio">
          <Info size={14} className="flex-shrink-0 mt-0.5 text-[#C8941A]" />
          <span>{reenvioInfo}</span>
          <AjudaCampo chave="fiscal.nfe_avulsa.emitir" />
        </div>
      )}

      {aguardando && (
        <div className="mb-4 p-3 bg-[#FBF3E0] border border-[#C8941A]/40 rounded-lg text-[12.5px] text-[#3D2314]" data-testid="nfe-avulsa-aguardando">
          <div className="flex items-center gap-2 font-semibold">
            {!aguardando.esgotou && <Loader2 size={13} className="animate-spin text-[#C8941A]" />}
            Nota enviada, aguardando SEFAZ
            <AjudaCampo chave="fiscal.nfe_avulsa.emitir" />
          </div>
          <div className="mt-1 text-[11.5px] text-[#3D2314]/80">{AVISO_PROCESSANDO}</div>
          {aguardando.esgotou && (
            <div className="mt-2 flex items-center gap-2">
              <button type="button" onClick={consultarAgora} className="px-3 py-1.5 text-[11.5px] font-semibold rounded-lg border border-[#C8941A] text-[#3D2314]" data-testid="nfe-avulsa-consultar">
                Consultar agora
              </button>
              <AjudaCampo chave="fiscal.nfe_avulsa.consultar" />
            </div>
          )}
        </div>
      )}

      {sucesso && (
        <div className="mb-4 p-3 bg-[#E7F4EC] border border-[#1B873F]/40 rounded-lg text-[12.5px] text-[#1B873F]" data-testid="nfe-avulsa-sucesso">
          ✓ NF-e nº <strong>{sucesso.numero}</strong> enviada à SEFAZ.
          {sucesso.danfeUrl && <a href={sucesso.danfeUrl} target="_blank" rel="noreferrer" className="ml-2 underline">Abrir PDF</a>}
          {sucesso.chave && <div className="font-mono text-[10.5px] mt-1 text-[#1B873F]/85 break-all">chave: {sucesso.chave}</div>}
        </div>
      )}

      <div className="bg-white border border-[#3D2314]/10 rounded-xl p-4 sm:p-5 mb-4">
        <h2 className="text-[12.5px] font-semibold text-[#3D2314] mb-3">Destinatário</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <span className={rotuloCls}>Tipo de pessoa <AjudaCampo chave="fiscal.nfe_avulsa.destinatario_tipo" /></span>
            <select
              value={destTabela}
              onChange={(e) => { setDestPendente(null); setDestSelecionado(null); setDestinatarioId(''); setDestTabela(e.target.value as 'erp_clientes' | 'erp_fornecedores') }}
              className={inputCls}
            >
              <option value="erp_clientes">Cliente</option>
              <option value="erp_fornecedores">Fornecedor</option>
            </select>
          </label>
          <label className="block relative">
            <span className={rotuloCls}>{destTabela === 'erp_clientes' ? 'Cliente' : 'Fornecedor'} * <AjudaCampo chave="fiscal.nfe_avulsa.destinatario" /></span>
            <input
              type="text"
              value={destAberto ? destBusca : (destinatario ? textoDest(destinatario) : '')}
              onFocus={() => { setDestAberto(true); setDestBusca('') }}
              onBlur={() => setTimeout(() => setDestAberto(false), 150)}
              onChange={(e) => setDestBusca(e.target.value)}
              placeholder="Digite parte do nome ou o CPF/CNPJ"
              className={inputCls}
              autoComplete="off"
              data-testid="nfe-avulsa-destinatario"
            />
            {destAberto && (
              <div className="absolute z-20 left-0 right-0 mt-1 max-h-72 overflow-y-auto bg-white border border-[#3D2314]/15 rounded-lg shadow-lg">
                {opcoesDest.map((o) => (
                  <button key={o.id} type="button" data-testid="nfe-avulsa-destinatario-opcao"
                    onMouseDown={() => { setDestinatarioId(o.id); setDestAberto(false) }}
                    className="w-full text-left px-3 py-2 hover:bg-[#FAF7F2] border-b border-[#3D2314]/5 last:border-0 text-[12px] text-[#3D2314]">
                    {textoOpcao(o)}
                  </button>
                ))}
                {!termoValido(termoDest) && (
                  <div className="px-3 py-2 text-[12px] text-[#3D2314]/55">Digite ao menos 2 letras do nome ou o CPF/CNPJ.</div>
                )}
                {buscandoDest && <div className="px-3 py-2 text-[12px] text-[#3D2314]/55">Buscando…</div>}
                {buscaPronta && destResultado.erro && <div className="px-3 py-2 text-[12px] text-[#A32D2D]">{destResultado.erro}</div>}
                {buscaPronta && !destResultado.erro && opcoesDest.length === 0 && (
                  <div className="px-3 py-2 text-[12px] text-[#3D2314]/55">Nenhum cadastro encontrado.</div>
                )}
              </div>
            )}
            {destinatario && !ufDest && (
              <span className="block text-[10.5px] text-[#A32D2D] mt-1">Cadastro sem UF: complete o endereço antes de emitir.</span>
            )}
          </label>
        </div>
      </div>

      <div className="bg-white border border-[#3D2314]/10 rounded-xl p-4 sm:p-5 mb-4">
        <h2 className="text-[12.5px] font-semibold text-[#3D2314] mb-3">Operação</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <span className={rotuloCls}>Atalho de remessa <AjudaCampo chave="fiscal.nfe_avulsa.atalho" /></span>
            <select value={tipoId} onChange={(e) => aplicarTipo(e.target.value)} className={inputCls}>
              <option value="">Nenhum (escolher o CFOP)</option>
              {tipos.map((t) => (
                <option key={t.id} value={t.id}>{t.nome} · {formatarCfop(t.cfop_dentro)}</option>
              ))}
            </select>
          </label>

          <div className="relative">
            <label className="block">
              <span className={rotuloCls}>CFOP da nota * <AjudaCampo chave="fiscal.nfe_avulsa.cfop" /></span>
              <input
                type="text"
                value={cfopAberto ? cfopBusca : (cfop ? `${formatarCfop(cfop)}${cfopAtual ? ` · ${cfopAtual.descricao}` : ''}` : '')}
                onFocus={() => { setCfopAberto(true); setCfopBusca('') }}
                onBlur={() => setTimeout(() => setCfopAberto(false), 150)}
                onChange={(e) => setCfopBusca(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && soDigitos(cfopBusca).length === 4) { e.preventDefault(); escolherCfop(cfopBusca) }
                }}
                placeholder="Código ou descrição (ex.: 5949, conserto)"
                className={inputCls}
                data-testid="nfe-avulsa-cfop"
              />
            </label>
            {cfopAberto && (
              <div className="absolute z-20 left-0 right-0 mt-1 max-h-72 overflow-y-auto bg-white border border-[#3D2314]/15 rounded-lg shadow-lg">
                {soDigitos(cfopBusca).length === 4 && !cfopNoCatalogo(cfopBusca, catalogo) && (
                  <button type="button" onMouseDown={() => escolherCfop(cfopBusca)}
                    className="w-full text-left px-3 py-2 hover:bg-[#FAF7F2] text-[12px] text-[#3D2314] border-b border-[#3D2314]/5">
                    Usar <strong className="font-mono">{formatarCfop(cfopBusca)}</strong> (fora do catálogo — confira com a contabilidade)
                  </button>
                )}
                {cfopsFiltrados.map((c) => (
                  <button key={c.cfop} type="button" onMouseDown={() => escolherCfop(c.cfop)}
                    className="w-full text-left px-3 py-2 hover:bg-[#FAF7F2] border-b border-[#3D2314]/5 last:border-0 text-[12px] text-[#3D2314]">
                    <span className="font-mono font-semibold mr-2">{formatarCfop(c.cfop)}</span>{c.descricao}
                  </button>
                ))}
                {cfopsFiltrados.length === 0 && soDigitos(cfopBusca).length !== 4 && (
                  <div className="px-3 py-2 text-[12px] text-[#3D2314]/55">Nada encontrado. Digite os 4 dígitos para usar outro código.</div>
                )}
              </div>
            )}
          </div>

          <label className="block">
            <span className={rotuloCls}>Natureza da operação * <AjudaCampo chave="fiscal.nfe_avulsa.natureza" /></span>
            <input type="text" value={natureza} onChange={(e) => setNatureza(e.target.value)} className={inputCls} maxLength={60} />
          </label>

          <label className="block">
            <span className={rotuloCls}>Finalidade <AjudaCampo chave="fiscal.nfe_avulsa.finalidade" /></span>
            <select value={finalidade} onChange={(e) => setFinalidade(e.target.value as FinalidadeNFe)} className={inputCls}>
              <option value="normal">Normal</option>
              <option value="complementar">Complementar</option>
              <option value="ajuste">Ajuste</option>
              <option value="devolucao">Devolução</option>
            </select>
          </label>

          {/* RTC · Decreto 13.194/2026 art. 11, §10 · previsão de entrega (opcional, bloqueia acima do limite de dias) */}
          <label className="block">
            <span className={rotuloCls}>Previsão de entrega <AjudaCampo chave="fiscal.nfe_avulsa.previsao_entrega" /></span>
            <input
              type="date"
              value={previsaoEntrega}
              onChange={(e) => setPrevisaoEntrega(e.target.value)}
              className={inputCls}
              data-testid="nfe-avulsa-previsao-entrega"
            />
            {previsaoErro && (
              <span data-testid="nfe-avulsa-previsao-erro" className="mt-1 flex items-start gap-1.5 text-[11px] text-[#A32D2D]">
                <AlertCircle size={12} className="flex-shrink-0 mt-0.5" />{previsaoErro}
              </span>
            )}
          </label>

          {(finalidade !== 'normal' || cfopAtual?.exige_referenciada) && (
            <label className="block sm:col-span-2">
              <span className={rotuloCls}>
                Chave da NF-e referenciada {finalidade !== 'normal' ? '*' : '(recomendada)'} <AjudaCampo chave="fiscal.nfe_avulsa.chave_ref" />
              </span>
              <input type="text" inputMode="numeric" value={chaveRef} onChange={(e) => setChaveRef(soDigitos(e.target.value).slice(0, 44))}
                placeholder="44 dígitos" className={`${inputCls} font-mono`} />
            </label>
          )}

          <label className="block">
            <span className={rotuloCls}>ICMS da operação ({simples ? 'CSOSN' : 'CST'}) <AjudaCampo chave="fiscal.nfe_avulsa.icms" /></span>
            <select value={icmsCodigo} onChange={(e) => setIcmsCodigo(e.target.value)} className={inputCls} data-testid="nfe-avulsa-icms">
              <option value="">Do cadastro do produto (venda)</option>
              {icmsOpcoes.map((o) => <option key={o.codigo} value={o.codigo}>{o.rotulo}</option>)}
            </select>
          </label>
        </div>

        {previa && (previa.erros.length > 0 || previa.avisos.length > 0) && (
          <div className="mt-3 space-y-1.5" data-testid="nfe-avulsa-validacao">
            {previa.erros.map((m) => (
              <div key={m} className="p-2 bg-[#FCEBEB] text-[#A32D2D] text-[11.5px] rounded-lg flex items-start gap-1.5">
                <AlertCircle size={13} className="flex-shrink-0 mt-0.5" />{m}
              </div>
            ))}
            {previa.avisos.map((m) => (
              <div key={m} className="p-2 bg-[#FBF3E0] text-[#3D2314] text-[11.5px] rounded-lg flex items-start gap-1.5">
                <Info size={13} className="flex-shrink-0 mt-0.5 text-[#C8941A]" />{m}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="bg-white border border-[#3D2314]/10 rounded-xl p-4 sm:p-5 mb-4">
        <h2 className="text-[12.5px] font-semibold text-[#3D2314] mb-3">Itens</h2>

        <div className="relative mb-3">
          <label className="block">
            <span className={rotuloCls}>Buscar produto <AjudaCampo chave="fiscal.nfe_avulsa.produto_busca" /></span>
            <input
              type="text"
              ref={buscaProdutoRef}
              value={produtoBusca}
              onChange={(e) => setProdutoBusca(e.target.value)}
              placeholder="Nome ou código..."
              className={inputCls}
            />
          </label>
          {produtosFiltrados.length > 0 && (
            <div className="absolute z-10 left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-white border border-[#3D2314]/15 rounded-lg shadow-lg">
              {produtosFiltrados.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => adicionarItem(p)}
                  className="w-full text-left px-3 py-2 hover:bg-[#FAF7F2] flex items-center justify-between gap-2 border-b border-[#3D2314]/5 last:border-0"
                >
                  <span className="text-[12.5px] text-[#3D2314]">
                    {p.codigo && <span className="font-mono text-[10.5px] text-[#3D2314]/55 mr-1.5">[{p.codigo}]</span>}
                    {p.nome}
                  </span>
                  <span className="text-[11px] text-[#3D2314]/65 tabular-nums whitespace-nowrap">{fmtBRL(p.preco_venda ?? 0)}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {itens.length === 0 ? (
          <div className="text-center py-6">
            <p className="text-[12px] text-[#3D2314]/55 mb-2.5">Nenhum item na nota ainda. Busque um produto para adicionar.</p>
            <button
              type="button"
              onClick={() => buscaProdutoRef.current?.focus()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[#C8941A] border border-[#C8941A]/40 rounded-lg hover:bg-[#FBF3E0]"
            >
              <Plus size={13} /> Buscar produto
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-[#FAF7F2]">
                <tr>
                  <th className="px-2 py-1.5 text-left text-[10.5px] text-[#3D2314]/65 uppercase">Produto</th>
                  <th className="px-2 py-1.5 text-right text-[10.5px] text-[#3D2314]/65 uppercase">Qtd <AjudaCampo chave="fiscal.nfe_avulsa.item_quantidade" /></th>
                  <th className="px-2 py-1.5 text-right text-[10.5px] text-[#3D2314]/65 uppercase">Vlr Unit <AjudaCampo chave="fiscal.nfe_avulsa.item_valor" /></th>
                  <th className="px-2 py-1.5 text-left text-[10.5px] text-[#3D2314]/65 uppercase">CFOP <AjudaCampo chave="fiscal.nfe_avulsa.item_cfop" /></th>
                  <th className="px-2 py-1.5 text-right text-[10.5px] text-[#3D2314]/65 uppercase">Subtotal</th>
                  <th className="px-2 py-1.5 text-right"><AjudaCampo chave="fiscal.nfe_avulsa.item_remover" /></th>
                </tr>
              </thead>
              <tbody>
                {itens.map((it, idx) => {
                  const subtotal = (it.valorUnitarioOverride ?? 0) * it.quantidade
                  const impAberto = impostosAbertos.has(idx)
                  const temImposto = !!it.icmsCst || it.icmsBase != null || it.icmsAliquota != null || it.icmsValor != null
                    || !!it.ipiCst || it.ipiAliquota != null || it.ipiValor != null
                    || !!it.pisCst || it.pisAliquota != null || it.pisValor != null
                    || !!it.cofinsCst || it.cofinsAliquota != null || it.cofinsValor != null
                  return (
                    <Fragment key={idx}>
                    <tr className="border-t border-[#3D2314]/5">
                      <td className="px-2 py-1.5 text-[#3D2314]">{it.produtoLabel}</td>
                      <td className="px-2 py-1.5 text-right">
                        <input
                          type="number" min="0.001" step="0.001"
                          value={it.quantidade}
                          onChange={(e) => atualizarItem(idx, { quantidade: Number(e.target.value) })}
                          className="w-20 px-2 py-1 text-right text-[12px] border border-[#3D2314]/15 rounded"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <input
                          type="text" inputMode="decimal"
                          value={it.valorUnitarioTexto ?? (it.valorUnitarioOverride != null ? String(it.valorUnitarioOverride).replace('.', ',') : '')}
                          onChange={(e) => atualizarItem(idx, { valorUnitarioTexto: e.target.value, valorUnitarioOverride: numOrNull(e.target.value) ?? 0 })}
                          onBlur={() => atualizarItem(idx, { valorUnitarioTexto: undefined })}
                          className="w-24 px-2 py-1 text-right text-[12px] border border-[#3D2314]/15 rounded"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="text" inputMode="numeric"
                          value={it.cfop ?? ''}
                          placeholder={cfop ? formatarCfop(cfop) : 'da nota'}
                          onChange={(e) => atualizarItem(idx, { cfop: soDigitos(e.target.value).slice(0, 4) || undefined })}
                          className="w-20 px-2 py-1 text-[12px] font-mono border border-[#3D2314]/15 rounded"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-[#3D2314]">{fmtBRL(subtotal)}</td>
                      <td className="px-2 py-1.5">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => alternarImpostos(idx)}
                            aria-label="Impostos do item"
                            aria-expanded={impAberto}
                            title="Impostos (ICMS) deste item"
                            className={`p-1 rounded ${impAberto || temImposto ? 'text-[#C8941A] bg-[#FBF3E0]' : 'text-[#3D2314]/55 hover:bg-[#3D2314]/5'}`}
                          >
                            <Percent size={13} />
                          </button>
                          <button type="button" onClick={() => removerItem(idx)} className="text-[#A32D2D] hover:bg-[#A32D2D]/10 p-1 rounded" aria-label="Remover item">
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                    {impAberto && (
                      <tr className="bg-[#FBF9F5]">
                        <td colSpan={6} className="px-3 py-3">
                          <div className="flex items-center gap-1.5 mb-2">
                            <Percent size={12} className="text-[#C8941A]" />
                            <span className="text-[10.5px] font-semibold text-[#3D2314]/70 uppercase tracking-wide">Impostos do item — ICMS</span>
                            <AjudaCampo chave="fiscal.nfe_avulsa.item_icms" />
                          </div>
                          <p className="text-[11px] text-[#3D2314]/55 mb-2.5">
                            Em branco, o item segue o “ICMS da operação” da nota (ou o cadastro do produto). Preencha para destacar o ICMS deste item na NF-e.
                          </p>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            <label className="block">
                              <span className="block text-[10.5px] text-[#3D2314]/65 mb-1">{simples ? 'CSOSN' : 'CST'} <AjudaCampo chave="fiscal.nfe_avulsa.item_icms_cst" /></span>
                              <select
                                value={it.icmsCst ?? ''}
                                onChange={(e) => atualizarItem(idx, { icmsCst: e.target.value || undefined })}
                                className="w-full px-2 py-1 text-[12px] border border-[#3D2314]/15 rounded bg-white"
                              >
                                <option value="">Do ICMS da operação</option>
                                {icmsOpcoes.map((o) => <option key={o.codigo} value={o.codigo}>{o.rotulo}</option>)}
                              </select>
                            </label>
                            <label className="block">
                              <span className="block text-[10.5px] text-[#3D2314]/65 mb-1">Base de cálculo (R$) <AjudaCampo chave="fiscal.nfe_avulsa.item_icms_base" /></span>
                              <input
                                type="text" inputMode="decimal"
                                value={it.icmsBaseTexto ?? (it.icmsBase != null ? String(it.icmsBase).replace('.', ',') : '')}
                                onChange={(e) => atualizarItem(idx, { icmsBaseTexto: e.target.value, icmsBase: numOrNull(e.target.value) ?? undefined })}
                                onBlur={() => atualizarItem(idx, { icmsBaseTexto: undefined })}
                                placeholder="0,00"
                                className="w-full px-2 py-1 text-right text-[12px] border border-[#3D2314]/15 rounded"
                              />
                            </label>
                            <label className="block">
                              <span className="block text-[10.5px] text-[#3D2314]/65 mb-1">Alíquota (%) <AjudaCampo chave="fiscal.nfe_avulsa.item_icms_aliquota" /></span>
                              <input
                                type="text" inputMode="decimal"
                                value={it.icmsAliquotaTexto ?? (it.icmsAliquota != null ? String(it.icmsAliquota).replace('.', ',') : '')}
                                onChange={(e) => atualizarItem(idx, { icmsAliquotaTexto: e.target.value, icmsAliquota: numOrNull(e.target.value) ?? undefined })}
                                onBlur={() => atualizarItem(idx, { icmsAliquotaTexto: undefined })}
                                placeholder="0,00"
                                className="w-full px-2 py-1 text-right text-[12px] border border-[#3D2314]/15 rounded"
                              />
                            </label>
                            <label className="block">
                              <span className="block text-[10.5px] text-[#3D2314]/65 mb-1">Valor do ICMS (R$) <AjudaCampo chave="fiscal.nfe_avulsa.item_icms_valor" /></span>
                              <input
                                type="text" inputMode="decimal"
                                value={it.icmsValorTexto ?? (it.icmsValor != null ? String(it.icmsValor).replace('.', ',') : '')}
                                onChange={(e) => atualizarItem(idx, { icmsValorTexto: e.target.value, icmsValor: numOrNull(e.target.value) ?? undefined })}
                                onBlur={() => atualizarItem(idx, { icmsValorTexto: undefined })}
                                placeholder="0,00"
                                className="w-full px-2 py-1 text-right text-[12px] border border-[#3D2314]/15 rounded"
                              />
                            </label>
                          </div>
                          {/* #9929 · IPI/PIS/COFINS por item — só regime normal (no Simples não há destaque). Opcional. */}
                          {!simples && (
                            <div className="mt-3 pt-3 border-t border-[#3D2314]/10">
                              <div className="flex items-center gap-1.5 mb-2">
                                <Percent size={12} className="text-[#C8941A]" />
                                <span className="text-[10.5px] font-semibold text-[#3D2314]/70 uppercase tracking-wide">Impostos do item — IPI, PIS e COFINS</span>
                                <AjudaCampo chave="fiscal.nfe_avulsa.item_impostos_federais" />
                              </div>
                              <p className="text-[11px] text-[#3D2314]/55 mb-2.5">Em branco, o item segue o cadastro do produto (sem regressão). Preencha para destacar estes tributos na NF-e.</p>
                              {([
                                { key: 'ipi', rot: 'IPI', cst: it.ipiCst, aliq: it.ipiAliquota, aliqTxt: it.ipiAliquotaTexto, val: it.ipiValor, valTxt: it.ipiValorTexto,
                                  onCst: (v?: string) => atualizarItem(idx, { ipiCst: v }),
                                  onAliq: (t: string) => atualizarItem(idx, { ipiAliquotaTexto: t, ipiAliquota: numOrNull(t) ?? undefined }), onAliqBlur: () => atualizarItem(idx, { ipiAliquotaTexto: undefined }),
                                  onVal: (t: string) => atualizarItem(idx, { ipiValorTexto: t, ipiValor: numOrNull(t) ?? undefined }), onValBlur: () => atualizarItem(idx, { ipiValorTexto: undefined }) },
                                { key: 'pis', rot: 'PIS', cst: it.pisCst, aliq: it.pisAliquota, aliqTxt: it.pisAliquotaTexto, val: it.pisValor, valTxt: it.pisValorTexto,
                                  onCst: (v?: string) => atualizarItem(idx, { pisCst: v }),
                                  onAliq: (t: string) => atualizarItem(idx, { pisAliquotaTexto: t, pisAliquota: numOrNull(t) ?? undefined }), onAliqBlur: () => atualizarItem(idx, { pisAliquotaTexto: undefined }),
                                  onVal: (t: string) => atualizarItem(idx, { pisValorTexto: t, pisValor: numOrNull(t) ?? undefined }), onValBlur: () => atualizarItem(idx, { pisValorTexto: undefined }) },
                                { key: 'cofins', rot: 'COFINS', cst: it.cofinsCst, aliq: it.cofinsAliquota, aliqTxt: it.cofinsAliquotaTexto, val: it.cofinsValor, valTxt: it.cofinsValorTexto,
                                  onCst: (v?: string) => atualizarItem(idx, { cofinsCst: v }),
                                  onAliq: (t: string) => atualizarItem(idx, { cofinsAliquotaTexto: t, cofinsAliquota: numOrNull(t) ?? undefined }), onAliqBlur: () => atualizarItem(idx, { cofinsAliquotaTexto: undefined }),
                                  onVal: (t: string) => atualizarItem(idx, { cofinsValorTexto: t, cofinsValor: numOrNull(t) ?? undefined }), onValBlur: () => atualizarItem(idx, { cofinsValorTexto: undefined }) },
                              ]).map((row) => (
                                <div key={row.key} className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mb-2 items-end">
                                  <span className="text-[11px] font-medium text-[#3D2314]/75 self-center">{row.rot}</span>
                                  <label className="block">
                                    <span className="block text-[10.5px] text-[#3D2314]/65 mb-1">CST <AjudaCampo chave={`fiscal.nfe_avulsa.item_${row.key}_cst`} /></span>
                                    <input type="text" inputMode="numeric" value={row.cst ?? ''}
                                      onChange={(e) => row.onCst(soDigitos(e.target.value).slice(0, 2) || undefined)}
                                      placeholder="ex.: 50" className="w-full px-2 py-1 text-[12px] font-mono border border-[#3D2314]/15 rounded" />
                                  </label>
                                  <label className="block">
                                    <span className="block text-[10.5px] text-[#3D2314]/65 mb-1">Alíquota (%) <AjudaCampo chave={`fiscal.nfe_avulsa.item_${row.key}_aliquota`} /></span>
                                    <input type="text" inputMode="decimal"
                                      value={row.aliqTxt ?? (row.aliq != null ? String(row.aliq).replace('.', ',') : '')}
                                      onChange={(e) => row.onAliq(e.target.value)} onBlur={row.onAliqBlur}
                                      placeholder="0,00" className="w-full px-2 py-1 text-right text-[12px] border border-[#3D2314]/15 rounded" />
                                  </label>
                                  <label className="block">
                                    <span className="block text-[10.5px] text-[#3D2314]/65 mb-1">Valor (R$) <AjudaCampo chave={`fiscal.nfe_avulsa.item_${row.key}_valor`} /></span>
                                    <input type="text" inputMode="decimal"
                                      value={row.valTxt ?? (row.val != null ? String(row.val).replace('.', ',') : '')}
                                      onChange={(e) => row.onVal(e.target.value)} onBlur={row.onValBlur}
                                      placeholder="0,00" className="w-full px-2 py-1 text-right text-[12px] border border-[#3D2314]/15 rounded" />
                                  </label>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-[#3D2314]/15 bg-[#FAF7F2]">
                  <td colSpan={4} className="px-2 py-2 text-right text-[#3D2314]/65 text-[11.5px] font-medium uppercase">Total dos itens</td>
                  <td className="px-2 py-2 text-right tabular-nums text-[#3D2314] font-semibold">{fmtBRL(totalItens)}</td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      <div className="bg-white border border-[#3D2314]/10 rounded-xl p-4 sm:p-5 mb-4">
        <h2 className="text-[12.5px] font-semibold text-[#3D2314] mb-3">Transporte e informações complementares</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block">
            <span className={rotuloCls}>Frete <AjudaCampo chave="fiscal.nfe_avulsa.modalidade_frete" /></span>
            <select value={modalidadeFrete} onChange={(e) => { const m = Number(e.target.value); setModalidadeFrete(m); if (m === 9) { setValorFrete(0); setValorFreteTexto(null) } }} className={inputCls}>
              <option value={9}>Sem frete</option>
              <option value={0}>Por conta do emitente (CIF)</option>
              <option value={1}>Por conta do destinatário (FOB)</option>
              <option value={2}>Por conta de terceiros</option>
            </select>
          </label>
          <label className="block">
            <span className={rotuloCls}>Valor do frete <AjudaCampo chave="fiscal.nfe_avulsa.valor_frete" /></span>
            <input type="text" inputMode="decimal" disabled={modalidadeFrete === 9}
              value={valorFreteTexto ?? (valorFrete ? String(valorFrete).replace('.', ',') : '')}
              onChange={(e) => { setValorFreteTexto(e.target.value); setValorFrete(Math.max(0, numOrNull(e.target.value) ?? 0)) }}
              onBlur={() => setValorFreteTexto(null)} className={`${inputCls} disabled:bg-[#FAF7F2]`} />
          </label>
          <label className="block sm:col-span-2">
            <span className={rotuloCls}>Informações complementares <AjudaCampo chave="fiscal.nfe_avulsa.observacoes" /></span>
            <textarea value={observacoes} onChange={(e) => setObservacoes(e.target.value)} rows={3} maxLength={2000} className={inputCls} />
          </label>
        </div>
      </div>

      {erro && (
        <div className="mb-4 p-3 bg-[#FCEBEB] text-[#A32D2D] text-[12.5px] rounded-lg flex items-start gap-2">
          <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
          <span>{erro}</span>
        </div>
      )}

      <div className="flex flex-wrap justify-end items-center gap-2">
        <AjudaCampo chave="fiscal.nfe_avulsa.salvar_rascunho" />
        <button
          type="button"
          onClick={salvarRascunho}
          disabled={!formPreenchido || salvandoRascunho || enviando}
          data-testid="nfe-avulsa-salvar-rascunho"
          className="px-4 py-2 text-[12.5px] font-semibold rounded-lg border border-[#C8941A] text-[#3D2314] hover:bg-[#FBF3E0] disabled:opacity-50 flex items-center gap-1.5"
        >
          {salvandoRascunho ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
          {salvandoRascunho ? 'Salvando…' : rascunhoId ? 'Atualizar rascunho' : 'Salvar rascunho'}
        </button>
        <AjudaCampo chave="fiscal.nfe_avulsa.emitir" />
        {/* #9724 (decisão B) · espelho/prévia em PDF — não transmite, não numera */}
        <button
          type="button"
          onClick={() => void baixarEspelho()}
          disabled={!podeEnviar || baixandoEspelho}
          data-testid="nfe-remessa-espelho"
          title="Baixa um PDF da nota montada marcado como PRÉVIA — SEM VALOR FISCAL. Não transmite nem numera."
          className="px-5 py-2 text-[12.5px] font-semibold rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5 disabled:opacity-50"
        >
          {baixandoEspelho ? 'Gerando…' : 'Baixar espelho (PDF)'}
        </button>
        <button
          type="button"
          onClick={emitir}
          disabled={!podeEnviar}
          data-testid="nfe-remessa-emitir"
          className="px-5 py-2 text-[12.5px] font-semibold rounded-lg bg-[#C8941A] text-white hover:bg-[#A77A12] disabled:opacity-50 flex items-center gap-1.5"
        >
          {enviando ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
          {enviando ? 'Emitindo…' : aguardando ? 'Aguardando SEFAZ…' : `Emitir NF-e${previa?.cfop ? ` · ${formatarCfop(previa.cfop)}` : ''}`}
        </button>
      </div>
    </div>
  )
}
