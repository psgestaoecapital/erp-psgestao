'use client'

import React, { useState, useEffect, useMemo } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { FORMAS_PAGAMENTO, ehPix, normalizarChavePix, validarChavePix } from '@/lib/financeiro/formasPagamento'
import { CamposPix } from './CamposPix'
import { CampoComprovanteReceber } from './ComprovanteReceber'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { supabase } from '@/lib/supabase'
import CategoriaCombobox from './CategoriaCombobox'
import GerarBoletosReceita from './GerarBoletosReceita'
import Modal from '@/components/ui/Modal'
import ClienteForm, { type ClienteFormInitial } from '@/components/clientes/ClienteForm'
import { PSGC_COLORS } from '@/lib/psgc-tokens'
import { parcelasCartao } from '@/lib/financeiro/cartaoParcelas'
import { validarAnoCompetencia } from '@/lib/financeiro/competencia'
// RD-41 · padrão único de "erro de salvamento" (piloto)
import FeedbackSalvar from '@/components/ui/feedback/FeedbackSalvar'
import { Campo } from '@/components/ui/feedback/Campo'
import { useSalvar } from '@/components/ui/feedback/useSalvar'
import { estiloBordaInput, mensagemDeResultado, VERBO_SUCESSO, type ResultadoSalvar } from '@/components/ui/feedback/contratoSalvar'
// #71 · modo edição: a mesma tela da inclusão abre o lançamento existente
import { useEdicaoLancamento, ReplicaParcelasDialog, SituacaoEdicao, type Campos } from './edicaoLancamento'

// RD-95: textos do "?" (erp_ajuda_campo) ficam na rota da tela; o formulário também abre em modal noutras telas.
const ROTA_AJUDA = '/dashboard/financeiro/nova-receita'

type Cliente = {
  id: string
  nome_fantasia: string
  razao_social: string | null
  cpf_cnpj: string | null
  cidade: string | null
  uf: string | null
}

type Categoria = {
  id: string
  codigo: string
  descricao: string
  nivel: number
}

type ContaBancaria = {
  id: string
  nome: string
  banco: string
}

type CentroCusto = { id: string; nome: string }
// Linha de negócio (business_lines) — o Resultado por negócio (fn_ge_resultado_por_negocio_calc) casa a
// receita à linha por NOME (lower(trim(business_lines.name)) = lower(trim(erp_receber.linha_negocio))), por isso
// a coluna guarda o NOME da linha, não o id.
type LinhaNegocio = { id: string; name: string }

interface NovaReceitaFormProps {
  companyId: string
  // #nfse · 2º parâmetro (aditivo) = TODAS as parcelas criadas; o vínculo da NFS-e precisa de todas (soma = líquido).
  // Os chamadores antigos (OS, boleto) ignoram o 2º arg.
  onSucesso?: (receitaId: string, todosIds?: string[]) => void
  onCancelar?: () => void
  // Pré-preenchimento (ex.: "Gerar financeiro" a partir da OS, chamado #20 §2.4). Opcional.
  // #nfse · "Gerar financeiro" a partir da NFS-e (igual à OS): além de cliente/valor/descrição, a nota prefixa o
  // nº do documento, categoria, competência, mostra o quadro bruto/retenções/líquido (cabecalho) e deixa o
  // vencimento VAZIO e obrigatório (cada venda tem seu prazo). Tudo aditivo e livre para editar.
  initial?: {
    clienteId?: string; clienteNome?: string; valor?: string; descricao?: string
    numeroDocumento?: string; categoriaCodigo?: string; dataCompetencia?: string; dataRecebimento?: string
    cabecalho?: React.ReactNode; vencimentoHint?: string
  }
  // #71 · id de erp_receber → a tela abre em modo EDIÇÃO (mesmos campos/listas da inclusão)
  editarId?: string
}

const exibirNomeCliente = (c: Cliente) =>
  c.nome_fantasia || c.razao_social || 'Sem nome'
// #36: busca tolerante — minúsculas + sem acento, para casar "BRF"/"Seara" em qualquer posição do nome.
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const cidadeUf = (c: Cliente) => [c.cidade, c.uf].filter(Boolean).join('/')

export default function NovaReceitaForm({ companyId, onSucesso, onCancelar, initial, editarId }: NovaReceitaFormProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const editando = !!editarId
  const ed = useEdicaoLancamento('receber', editarId, companyId)
  const [erroReplica, setErroReplica] = useState<string | null>(null)
  // Conciliacao: quando vem ?origem_conciliacao=<mov_id>, esta receita nasce
  // vinculada a um movimento do extrato. Fluxo atomico via
  // fn_conciliacao_aplicar_match -> trigger trg_baixa_por_conciliacao faz a baixa.
  const origemConciliacao = searchParams?.get('origem_conciliacao') ?? null

  const [clientes, setClientes] = useState<Cliente[]>([])
  const [categorias, setCategorias] = useState<Categoria[]>([])
  const [contas, setContas] = useState<ContaBancaria[]>([])
  const [centros, setCentros] = useState<CentroCusto[]>([])
  const [linhasNegocio, setLinhasNegocio] = useState<LinhaNegocio[]>([])

  const [clienteId, setClienteId] = useState(initial?.clienteId ?? '')
  const [clienteNome, setClienteNome] = useState(initial?.clienteNome ?? '')
  const [clienteBusca, setClienteBusca] = useState('')   // #36: texto digitado na busca de cliente
  const [clienteAberto, setClienteAberto] = useState(false)
  // #36: busca por CNPJ e por QUALQUER posição do nome/cidade (não só início). A lista já vem completa
  // do banco (sem limit), então filtramos client-side. Ex.: "BRF" acha os 22, "Seara" os 14.
  const clientesFiltrados = useMemo(() => {
    const t = norm(clienteBusca.trim())
    const td = clienteBusca.replace(/\D/g, '')
    if (!t) return clientes.slice(0, 50)
    return clientes.filter((c) => {
      const nome = norm(`${c.nome_fantasia || ''} ${c.razao_social || ''} ${cidadeUf(c)}`)
      const doc = (c.cpf_cnpj || '').replace(/\D/g, '')
      return nome.includes(t) || (td.length >= 2 && doc.includes(td))
    }).slice(0, 50)
  }, [clientes, clienteBusca])
  const [descricao, setDescricao] = useState(initial?.descricao ?? '')
  const [valor, setValor] = useState(initial?.valor ?? '')
  // #nfse: a nota manda o vencimento VAZIO (''); sem initial, segue o padrão de hoje. ('' não é nullish → fica vazio.)
  const [dataRecebimento, setDataRecebimento] = useState(
    initial?.dataRecebimento ?? new Date().toISOString().split('T')[0],
  )
  const [dataCompetencia, setDataCompetencia] = useState(initial?.dataCompetencia ?? '')
  const [parcelas, setParcelas] = useState(1)
  const [intervaloDias, setIntervaloDias] = useState(30)
  // Dia fixo de vencimento (1–31) · só faz sentido mensal/bimestral. Vazio = comportamento antigo.
  const [diaFixo, setDiaFixo] = useState('')
  // Prévia editável de parcelas (RD-41 · espelho do #823): valor digitado = TOTAL
  // (total/N, última absorve resto) ou valor de CADA parcela (valor×N). Editável.
  const [modoValor, setModoValor] = useState<'total' | 'parcela'>('total')
  const [parcelasEdit, setParcelasEdit] = useState<{ vencimento: string; valor: number }[]>([])
  const [categoriaCodigo, setCategoriaCodigo] = useState(initial?.categoriaCodigo ?? '')
  const [numeroDocumento, setNumeroDocumento] = useState(initial?.numeroDocumento ?? '')
  // 23/11 · recibo/contrato/nota da receita (bucket privado 'receber-comprovantes' → erp_receber.anexo_path).
  const [anexoPath, setAnexoPath] = useState('')
  const [anexoNome, setAnexoNome] = useState('')
  const [formaRecebimento, setFormaRecebimento] = useState('pix')
  const [tipoChavePix, setTipoChavePix] = useState('cpf_cnpj')
  const [chavePix, setChavePix] = useState('')
  const [contaBancaria, setContaBancaria] = useState('') // agora guarda o ID da conta (erp_banco_contas.id)
  const [centroCustoId, setCentroCustoId] = useState('')
  // Nome da linha de negócio (business_lines.name) — opcional; é o que segmenta a receita no Resultado por negócio.
  const [linhaNegocio, setLinhaNegocio] = useState('')
  const [observacao, setObservacao] = useState('')
  // #71 · só na edição (ajustes do título): juros / multa / desconto
  const [juros, setJuros] = useState('')
  const [multa, setMulta] = useState('')
  const [desconto, setDesconto] = useState('')
  const [jaRecebido, setJaRecebido] = useState(false)
  const [dataPagamento, setDataPagamento] = useState(new Date().toISOString().split('T')[0])
  // TELA 355: dropdown "Salvar / Salvar e lançar nova / Salvar e duplicar" (criar como cópia).
  const [salvarMenu, setSalvarMenu] = useState(false)
  const [dupModo, setDupModo] = useState<'fechar' | 'nova' | 'duplicar'>('fechar')

  // CART-1 · cartão: adquirente + bandeira + modalidade → líquido/data_repasse via fn_cartao_calcular (RD-26).
  const ehCartao = formaRecebimento === 'cartao_credito' || formaRecebimento === 'cartao_debito'
  const [adquirentes, setAdquirentes] = useState<{ id: string; nome: string }[]>([])
  const [adquirenteId, setAdquirenteId] = useState('')
  const [taxasCartao, setTaxasCartao] = useState<{ bandeira: string; modalidade: string }[]>([])
  const [bandeira, setBandeira] = useState('')
  const [modalidadeCartao, setModalidadeCartao] = useState('')
  type CartaoCalc =
    | { ok: true; taxa_percentual: number; valor_taxa: number; valor_liquido: number; prazo_repasse_dias: number; data_repasse: string }
    | { ok: false; erro: string }
  const [cartaoCalc, setCartaoCalc] = useState<CartaoCalc | null>(null)
  // #3740 · venda no cartão (inclusão fora da conciliação): o cliente fica quitado e as parcelas viram títulos da
  // operadora (fn_cartao_registrar_recebimento). Na conciliação o crédito já é o repasse → segue o caminho comum.
  const vendaCartao = ehCartao && !editando && !origemConciliacao

  const [loading, setLoading] = useState(false)
  const [dupWarn, setDupWarn] = useState(false)
  // RD-41 piloto · feedback padrão. Erro → banner fixo + campo vermelho; sucesso → toast.
  const { feedback, erroCampo, limpar: limparFeedback, setFeedback, setErroCampo } = useSalvar()

  // Lote B — cliente inline: o cadastro de cliente abre COMO MODAL por cima da Nova Receita.
  // O form continua montado atrás (React não desmonta) → todo o estado digitado é preservado.
  const [clienteModal, setClienteModal] = useState<
    | null
    | { modo: 'novo' }
    | { modo: 'editar'; initial: ClienteFormInitial }
  >(null)
  const [toast, setToast] = useState<string | null>(null)
  // #72 · após criar uma receita de boleto, mostra o passo de emitir o(s) boleto(s) aqui mesmo
  const [boletos, setBoletos] = useState<{ ids: string[]; primeiroId: string } | null>(null)

  // Recarrega a lista do seletor (mesma query do load inicial) e devolve os clientes atualizados,
  // pra podermos auto-selecionar o recém-criado/editado sem esperar o estado propagar.
  async function recarregarClientes(): Promise<Cliente[]> {
    const { data } = await supabase
      .from('erp_clientes')
      .select('id, nome_fantasia, razao_social, cpf_cnpj, cidade, uf')
      .eq('company_id', companyId)
      .eq('ativo', true)
      .order('nome_fantasia')
    const lista = (data as Cliente[] | null) ?? []
    setClientes(lista)
    return lista
  }

  // Abre o Modal de edição carregando o cadastro COMPLETO do cliente selecionado (RD-52: ClienteForm
  // é a fonte única — edita direto em erp_clientes, RLS por company). Nunca desmonta a Nova Receita.
  async function abrirEditarCliente() {
    if (!clienteId) return
    const { data, error } = await supabase
      .from('erp_clientes')
      .select('*')
      .eq('id', clienteId)
      .single()
    if (error || !data) {
      setToast('Não consegui abrir o cadastro do cliente.')
      return
    }
    setClienteModal({ modo: 'editar', initial: data as ClienteFormInitial })
  }

  // Pós-save (criar OU editar): recarrega o seletor, auto-seleciona o cliente, fecha o Modal
  // e mostra o toast. A Nova Receita reaparece com TODOS os campos intactos (nada foi desmontado).
  async function onClienteSalvo(cli: { id: string; nome: string }) {
    const modoAtual = clienteModal?.modo
    const lista = await recarregarClientes()
    const encontrado = lista.find((c) => c.id === cli.id)
    setClienteId(cli.id)
    setClienteNome(encontrado ? exibirNomeCliente(encontrado) : cli.nome)
    setClienteModal(null)
    setToast(`${modoAtual === 'editar' ? 'ALTEROU' : 'CRIOU'} cliente ${cli.nome || '—'}`)
  }

  // Semeia a prévia quando N ≥ 2. Reseeda ao mudar N/valor/recebimento/intervalo/modo.
  useEffect(() => {
    if (parcelas < 2) { setParcelasEdit([]); return }
    const total = parseFloat(valor) || 0
    // Dia fixo só vale mensal (30) / bimestral (60); nos demais intervalos ignora e usa dias corridos.
    const usaDiaFixo = diaFixo !== '' && (intervaloDias === 30 || intervaloDias === 60 || intervaloDias === 90)
    const passoMeses = intervaloDias === 90 ? 3 : intervaloDias === 60 ? 2 : 1
    const rows: { vencimento: string; valor: number }[] = []
    for (let i = 0; i < parcelas; i++) {
      const venc = usaDiaFixo
        ? vencDiaFixo(dataRecebimento, i, passoMeses, Number(diaFixo))
        : addDaysISO(dataRecebimento, i * intervaloDias)
      const v = modoValor === 'total' ? round2(total / parcelas) : round2(total)
      rows.push({ vencimento: venc, valor: v })
    }
    if (modoValor === 'total' && parcelas > 0) {
      const somaAntes = round2(round2(total / parcelas) * (parcelas - 1))
      rows[parcelas - 1].valor = round2(total - somaAntes)
    }
    setParcelasEdit(rows)
  }, [parcelas, valor, dataRecebimento, intervaloDias, modoValor, diaFixo])

  const editParcela = (idx: number, campo: 'vencimento' | 'valor', valorNovo: string) => {
    setParcelasEdit((prev) => prev.map((p, i) => i === idx
      ? { ...p, [campo]: campo === 'valor' ? (parseFloat(valorNovo) || 0) : valorNovo }
      : p))
  }
  const somaParcelas = parcelasEdit.reduce((s, p) => s + (Number(p.valor) || 0), 0)

  // Prefill via query (?valor=&data=&descricao=) — fluxo Conciliacao "Incluir nova conta".
  useEffect(() => {
    if (!searchParams) return
    const v = searchParams.get('valor')
    const d = searchParams.get('data')
    const desc = searchParams.get('descricao')
    if (v && !valor) setValor(v)
    if (d && d.match(/^\d{4}-\d{2}-\d{2}$/)) setDataRecebimento(d)
    if (desc && !descricao) setDescricao(desc)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])

  useEffect(() => {
    if (!companyId) return
    let alive = true
    ;(async () => {
      const [cli, cats, bcs, ccs, bls] = await Promise.all([
        supabase
          .from('erp_clientes')
          .select('id, nome_fantasia, razao_social, cpf_cnpj, cidade, uf')
          .eq('company_id', companyId)
          .eq('ativo', true)
          .order('nome_fantasia'),
        supabase
          .from('erp_plano_contas')
          .select('id, codigo, descricao, nivel')
          .eq('company_id', companyId)
          .eq('tipo', 'receita')
          .eq('ativo', true)
          .order('codigo'),
        supabase
          .from('erp_banco_contas')
          .select('id, nome, banco')
          .eq('company_id', companyId)
          .eq('ativo', true)
          .order('nome'),
        supabase
          .from('erp_centros_custo')
          .select('id, nome')
          .eq('company_id', companyId)
          .eq('ativo', true)
          .order('nome'),
        supabase
          .from('business_lines')
          .select('id, name')
          .eq('company_id', companyId)
          .eq('is_active', true)
          .order('ln_number'),
      ])
      if (!alive) return
      setClientes((cli.data as Cliente[] | null) ?? [])
      setCategorias((cats.data as Categoria[] | null) ?? [])
      setContas((bcs.data as ContaBancaria[] | null) ?? [])
      setCentros((ccs.data as CentroCusto[] | null) ?? [])
      setLinhasNegocio((bls.data as LinhaNegocio[] | null) ?? [])
    })()
    return () => {
      alive = false
    }
  }, [companyId])

  // Toast some sozinho (UX). setTimeout no browser é OK.
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(t)
  }, [toast])

  // Cartão: carrega adquirentes quando cartão selecionado; auto-seleciona se houver só 1 (KGF tem 1).
  useEffect(() => {
    if (!ehCartao || !companyId) return
    let alive = true
    ;(async () => {
      const { data } = await supabase.rpc('fn_cartao_adquirente_listar', { p_company_id: companyId })
      const r = data as { ok?: boolean; adquirentes?: { id: string; nome: string }[] } | null
      if (!alive) return
      const lista = r?.ok ? (r.adquirentes ?? []) : []
      setAdquirentes(lista)
      if (lista.length === 1) setAdquirenteId(lista[0].id)
    })()
    return () => { alive = false }
  }, [ehCartao, companyId])

  // Cartão: carrega as taxas do adquirente → bandeiras/modalidades com taxa cadastrada.
  useEffect(() => {
    if (!ehCartao || !companyId || !adquirenteId) { setTaxasCartao([]); return }
    let alive = true
    ;(async () => {
      const { data } = await supabase.rpc('fn_cartao_taxa_listar', { p_company_id: companyId, p_adquirente_id: adquirenteId })
      const r = data as { ok?: boolean; taxas?: { bandeira: string; modalidade: string }[] } | null
      if (!alive) return
      setTaxasCartao(r?.ok ? (r.taxas ?? []) : [])
    })()
    return () => { alive = false }
  }, [ehCartao, companyId, adquirenteId])

  // Cartão: recalcula o líquido ao mudar adquirente/bandeira/modalidade/parcelas/valor/data.
  useEffect(() => {
    if (!ehCartao || !companyId || !adquirenteId || !bandeira || !modalidadeCartao || !(parseFloat(valor) > 0)) {
      setCartaoCalc(null); return
    }
    let alive = true
    ;(async () => {
      const { data } = await supabase.rpc('fn_cartao_calcular', {
        p_company_id: companyId, p_adquirente_id: adquirenteId, p_bandeira: bandeira,
        p_modalidade: modalidadeCartao, p_parcelas: parcelas, p_valor: parseFloat(valor), p_data_venda: dataRecebimento,
      })
      if (!alive) return
      setCartaoCalc((data as CartaoCalc) ?? null)
    })()
    return () => { alive = false }
  }, [ehCartao, companyId, adquirenteId, bandeira, modalidadeCartao, parcelas, valor, dataRecebimento])

  // Bandeiras distintas (dedupe case-insensitive) e modalidades da bandeira escolhida.
  const bandeirasDisp = useMemo(() => {
    const seen = new Set<string>(); const out: string[] = []
    for (const t of taxasCartao) { const k = t.bandeira.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(t.bandeira) } }
    return out.sort((a, b) => a.localeCompare(b))
  }, [taxasCartao])
  const modalidadesDisp = useMemo(() => {
    const filt = bandeira ? taxasCartao.filter((t) => t.bandeira.toLowerCase() === bandeira.toLowerCase()) : taxasCartao
    return Array.from(new Set(filt.map((t) => t.modalidade)))
  }, [taxasCartao, bandeira])
  const rotuloModalidade = (m: string) => m === 'credito' ? 'Crédito' : m === 'debito' ? 'Débito' : m

  // #71 · EDIÇÃO: preenche a tela com o título existente (mesmos campos da inclusão).
  const valoresDaLinha = (l: Record<string, unknown>) => ({
    clienteId: String(l.cliente_id ?? ''), clienteNome: String(l.cliente_nome ?? ''),
    descricao: String(l.descricao ?? ''), valor: l.valor == null ? '' : String(l.valor),
    dataRecebimento: String(l.data_vencimento ?? ''), dataCompetencia: String(l.data_competencia ?? ''),
    categoriaCodigo: String(l.categoria ?? ''), numeroDocumento: String(l.numero_documento ?? ''),
    formaRecebimento: String(l.forma_pagamento ?? ''), tipoChavePix: String(l.tipo_chave_pix ?? 'cpf_cnpj'),
    chavePix: String(l.chave_pix ?? ''), contaBancaria: String(l.conta_bancaria_id ?? ''),
    centroCustoId: String(l.centro_custo_id ?? ''), linhaNegocio: String(l.linha_negocio ?? ''), observacao: String(l.observacoes ?? ''),
    juros: l.juros == null ? '' : String(l.juros), multa: l.multa == null ? '' : String(l.multa),
    desconto: l.desconto == null ? '' : String(l.desconto),
  })
  type ValoresReceita = ReturnType<typeof valoresDaLinha>
  // Mesma função monta a BASE (linha carregada) e o ATUAL (tela) → o diff só pega o que a pessoa mudou.
  // Conta: grava o vínculo (conta_bancaria_id) e o nome no texto legado, como a inclusão.
  const camposEdicao = (v: ValoresReceita, nomeConta: string | null): Campos => {
    const pix = ehPix(v.formaRecebimento) && v.chavePix.trim()
    const c: Campos = {
      cliente_id: v.clienteId || null, cliente_nome: v.clienteNome || null,
      descricao: v.descricao, valor: v.valor, data_vencimento: v.dataRecebimento,
      data_competencia: v.dataCompetencia || null, categoria: v.categoriaCodigo || null,
      numero_documento: v.numeroDocumento || null, forma_pagamento: v.formaRecebimento || null,
      tipo_chave_pix: pix ? v.tipoChavePix : null, chave_pix: pix ? normalizarChavePix(v.tipoChavePix, v.chavePix) : null,
      conta_bancaria_id: v.contaBancaria || null, centro_custo_id: v.centroCustoId || null,
      linha_negocio: v.linhaNegocio || null,
      observacoes: v.observacao || null,
      juros: v.juros || null, multa: v.multa || null, desconto: v.desconto || null,
    }
    c.conta_bancaria = v.contaBancaria ? nomeConta : null
    return c
  }
  useEffect(() => {
    if (!ed.linha) return
    const v = valoresDaLinha(ed.linha)
    setClienteId(v.clienteId); setClienteNome(v.clienteNome); setDescricao(v.descricao); setValor(v.valor)
    setDataRecebimento(v.dataRecebimento); setDataCompetencia(v.dataCompetencia); setCategoriaCodigo(v.categoriaCodigo)
    setNumeroDocumento(v.numeroDocumento); setFormaRecebimento(v.formaRecebimento); setTipoChavePix(v.tipoChavePix)
    setChavePix(v.chavePix); setContaBancaria(v.contaBancaria); setCentroCustoId(v.centroCustoId); setLinhaNegocio(v.linhaNegocio); setObservacao(v.observacao)
    setJuros(v.juros); setMulta(v.multa); setDesconto(v.desconto)
    setAnexoPath(String(ed.linha.anexo_path ?? '')); setAnexoNome(String(ed.linha.anexo_nome ?? ''))
  }, [ed.linha])

  // Comprovante: no CRIAR, só guarda em estado (persiste no bloco pós-insert do salvar()).
  // No EDITAR, o título já existe → grava na hora em erp_receber.anexo_path e confere o retorno (RD-98 p3).
  async function aplicarAnexo(path: string, nome: string) {
    setAnexoPath(path); setAnexoNome(nome)
    if (!editando || !editarId) { if (path) setToast('Comprovante anexado'); return }
    const { error } = await supabase.from('erp_receber').update({ anexo_path: path || null, anexo_nome: nome || null }).eq('id', editarId)
    if (error) {
      setAnexoPath(String(ed.linha?.anexo_path ?? '')); setAnexoNome(String(ed.linha?.anexo_nome ?? ''))
      setFeedback({ tipo: 'erro', texto: 'Não foi possível salvar o comprovante. Tente de novo.' })
      return
    }
    setToast(path ? 'Comprovante anexado' : 'Comprovante removido')
  }
  function removerAnexo() { void aplicarAnexo('', '') }

  const [salvandoEdicao, setSalvandoEdicao] = useState(false)
  const [edicaoSalva, setEdicaoSalva] = useState(false)
  async function salvarEdicao() {
    if (!ed.linha || !editarId) return
    setToast(null); limparFeedback()
    if (!valor || parseFloat(valor) <= 0) { setErroCampo('valor'); setFeedback({ tipo: 'erro', texto: 'Faltou preencher: Valor' }); return }
    if (!dataRecebimento) { setErroCampo('dataRecebimento'); setFeedback({ tipo: 'erro', texto: 'Faltou preencher: Quando entra na conta' }); return }
    const eComp = validarAnoCompetencia(dataCompetencia)
    if (eComp) { setErroCampo('dataCompetencia'); setFeedback({ tipo: 'erro', texto: eComp }); return }
    if (ehPix(formaRecebimento) && chavePix.trim()) {
      const eChave = validarChavePix(tipoChavePix, chavePix)
      if (eChave) { setErroCampo('chavePix'); setFeedback({ tipo: 'erro', texto: `Chave PIX: ${eChave}` }); return }
    }
    const compRef = (dataCompetencia || dataRecebimento || '').slice(0, 7)
    const atual: ValoresReceita = {
      clienteId, clienteNome, descricao: descricao.trim() || `${clienteNome || 'Receita'}${compRef ? ' · ' + compRef : ''}`,
      valor, dataRecebimento, dataCompetencia, categoriaCodigo, numeroDocumento, formaRecebimento, tipoChavePix, chavePix,
      contaBancaria, centroCustoId, linhaNegocio, observacao, juros, multa, desconto,
    }
    const base = valoresDaLinha(ed.linha)
    const nomeBase = String(ed.linha.conta_bancaria ?? '') || null
    const nomeAtual = contaBancaria === base.contaBancaria ? nomeBase : (contas.find((c) => c.id === contaBancaria)?.nome ?? null)
    setSalvandoEdicao(true)
    const r = await ed.salvarEdicao(camposEdicao(base, nomeBase), camposEdicao(atual, nomeAtual))
    setSalvandoEdicao(false)
    if (!r.ok) { setFeedback({ tipo: 'erro', texto: r.erro }); return }
    setEdicaoSalva(true)
  }
  // Fecha a edição quando salvou e não há (mais) pergunta de réplica pendente.
  useEffect(() => {
    if (!edicaoSalva || ed.replica) return
    setEdicaoSalva(false)
    if (onSucesso && editarId) { onSucesso(editarId); return }
    setToast('ALTEROU a receita')
    router.push('/dashboard/financeiro/receber?area=gestao_empresarial')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edicaoSalva, ed.replica])

  // Validação client-side no padrão RD-41: banner "Faltou preencher: X" + destaque no campo.
  function validarCampos(): { campo: string; banner: string } | null {
    if (!valor || parseFloat(valor) <= 0) return { campo: 'valor', banner: 'Faltou preencher: Valor' }
    if (!dataRecebimento) return { campo: 'dataRecebimento', banner: 'Faltou preencher: Quando entra na conta' }
    if (parcelas < 1 || parcelas > 60) return { campo: 'parcelas', banner: 'Parcelas devem ficar entre 1 e 60' }
    const eComp = validarAnoCompetencia(dataCompetencia)
    if (eComp) return { campo: 'dataCompetencia', banner: eComp }
    // #3740 · venda no cartão (fora da conciliação) exige maquininha, bandeira e modalidade; débito é sempre 1x.
    if (vendaCartao) {
      if (!adquirenteId || !bandeira || !modalidadeCartao) return { campo: 'cartao', banner: 'Faltou preencher: maquininha, bandeira e modalidade do cartão' }
      if (!cartaoCalc?.ok) return { campo: 'cartao', banner: 'Ainda não há taxa para essa bandeira/modalidade · cadastre em Cartões / Adquirentes' }
      if (modalidadeCartao === 'debito' && parcelas !== 1) return { campo: 'parcelas', banner: 'Cartão de débito é sempre 1 parcela' }
      if (parcelas > 24) return { campo: 'parcelas', banner: 'Cartão de crédito vai até 24 parcelas' }
    }
    return null
  }

  // TELA 355 (CEO 21/11): "criar como cópia" — 'nova' salva e limpa pra lançar outra; 'duplicar' salva e
  // MANTÉM os valores pra lançar uma parecida; 'fechar' = comportamento padrão (navega/onSucesso). Paridade
  // com a Nova Despesa, que já tinha o dropdown.
  async function salvar(modo: 'fechar' | 'nova' | 'duplicar' = 'fechar', forcar = false) {
    setSalvarMenu(false)
    setDupModo(modo)
    setToast(null)
    limparFeedback()
    const faltou = validarCampos()
    if (faltou) { setErroCampo(faltou.campo); setFeedback({ tipo: 'erro', texto: faltou.banner }); return }

    if (ehPix(formaRecebimento) && chavePix.trim()) {
      const eChave = validarChavePix(tipoChavePix, chavePix)
      if (eChave) { setErroCampo('chavePix'); setFeedback({ tipo: 'erro', texto: `Chave PIX: ${eChave}` }); return }
    }

    setLoading(true)
    setDupWarn(false)

    // descrição opcional (1a): fallback = cliente · competência quando vazia.
    const compRef = (dataCompetencia || dataRecebimento || '').slice(0, 7)
    const descricaoFinal = descricao.trim() || `${clienteNome || 'Receita'}${compRef ? ' · ' + compRef : ''}`
    // conta agora é ID; a coluna legada conta_bancaria (texto) recebe o NOME p/ compat/histórico.
    const nomeContaSel = contas.find((c) => c.id === contaBancaria)?.nome ?? null

    const hoje = new Date().toISOString().split('T')[0]
    // N ≥ 2 → v2 com o array editado (datas/valores por parcela). À vista → v1 (com trava de dup).
    // #3740 · venda no cartão: UM título do cliente pelo total (as parcelas são da operadora, geradas abaixo).
    const { data, error } = parcelas >= 2 && !vendaCartao
      ? await supabase.rpc('fn_receber_criar_com_parcelas_v2', {
          p_company_id: companyId,
          p_cliente_id: clienteId || null,
          p_cliente_nome: clienteNome || null,
          p_descricao: descricaoFinal,
          p_data_emissao: hoje,
          p_categoria: categoriaCodigo || null,
          p_numero_documento: numeroDocumento || null,
          p_forma_recebimento: formaRecebimento || null,
          p_observacao: observacao || null,
          p_conta_bancaria: nomeContaSel,
          p_status_inicial: 'pendente',
          p_parcelas: parcelasEdit.map((p, idx) => ({
            n: idx + 1, data_vencimento: p.vencimento, valor: p.valor, data_competencia: null,
          })),
          p_forcar_dup: forcar,
        })
      : await supabase.rpc('fn_receber_criar_com_parcelas', {
          p_company_id: companyId,
          p_cliente_id: clienteId || null,
          p_cliente_nome: clienteNome || null,
          p_descricao: descricaoFinal,
          p_valor_total: parseFloat(valor),
          p_data_emissao: hoje,
          p_data_primeiro_recebimento: dataRecebimento,
          p_total_parcelas: vendaCartao ? 1 : parcelas,
          p_categoria: categoriaCodigo || null,
          p_numero_documento: numeroDocumento || null,
          p_forma_recebimento: formaRecebimento || null,
          p_observacao: observacao || null,
          p_intervalo_dias: intervaloDias,
          p_status_inicial: 'pendente',
          p_conta_bancaria: nomeContaSel,
          p_forcar_dup: forcar,
        })

    if (error) {
      setLoading(false)
      // Trava de título duplicado (nossa): oferece "criar mesmo assim" em vez de erro cru.
      if (/idêntico|identico/i.test(error.message) || error.code === '23505') {
        setDupWarn(true)
      } else {
        setFeedback({ tipo: 'erro', texto: mensagemDeResultado(null) })
      }
      return
    }

    const resultado = data as (ResultadoSalvar & { ids?: string[] }) | null

    // Regra de negócio negou (sem_plano ou sucesso:false) → banner da casa + campo vermelho.
    if (resultado?.sem_plano || resultado?.sucesso === false) {
      setLoading(false)
      setFeedback({ tipo: 'erro', texto: mensagemDeResultado(resultado) })
      if (resultado?.campo) setErroCampo(resultado.campo)
      return
    }

    const ids = resultado?.ids ?? []
    const dataCompFinal = dataCompetencia || dataRecebimento
    if (ids.length > 0) {
      // Persistir competência + FKs novas (conta/centro). Aditivo: a coluna texto legada já foi gravada pela RPC.
      const patch: Record<string, unknown> = {}
      if (dataCompFinal) patch.data_competencia = dataCompFinal
      if (contaBancaria) patch.conta_bancaria_id = contaBancaria
      if (centroCustoId) patch.centro_custo_id = centroCustoId
      // Linha de negócio (opcional): guarda o NOME (o Resultado por negócio casa receita↔linha pelo nome).
      if (linhaNegocio) patch.linha_negocio = linhaNegocio
      // 23/11 · comprovante/recibo em todas as parcelas do grupo (bucket privado → anexo_path).
      if (anexoPath) { patch.anexo_path = anexoPath; patch.anexo_nome = anexoNome || null }
      // PIX: grava tipo+chave (normalizada); outras formas limpam o lixo.
      const pixR = ehPix(formaRecebimento) && chavePix.trim()
      patch.tipo_chave_pix = pixR ? tipoChavePix : null
      patch.chave_pix = pixR ? normalizarChavePix(tipoChavePix, chavePix) : null
      // CART-1: grava os dados do cartão + líquido projetado (a parcela mantém o BRUTO).
      // Venda no cartão (#3740) não passa aqui: fn_cartao_registrar_recebimento grava tudo abaixo.
      if (ehCartao && cartaoCalc?.ok && !vendaCartao) {
        patch.adquirente_id = adquirenteId
        patch.bandeira = bandeira
        patch.modalidade_cartao = modalidadeCartao
        patch.cartao_parcelas = parcelas
        patch.taxa_percentual = cartaoCalc.taxa_percentual
        patch.data_repasse = cartaoCalc.data_repasse
        // valor_taxa/valor_liquido são do TOTAL — só gravo quando é 1 recebível (evita total em cada parcela).
        if (parcelas === 1) { patch.valor_taxa = cartaoCalc.valor_taxa; patch.valor_liquido = cartaoCalc.valor_liquido }
      }
      // RD-98 pilar 3: o que se salva FICA salvo. Confere o retorno e avisa em vez de sucesso falso
      // (competência/conta/centro/PIX/cartão não podem sumir em silêncio por RLS ou erro de write).
      if (Object.keys(patch).length) {
        const { error: ePatch } = await supabase.from('erp_receber').update(patch).in('id', ids)
        if (ePatch) {
          setLoading(false)
          setFeedback({ tipo: 'erro', texto: 'A receita foi criada, mas alguns dados (competência, conta, centro de custo ou PIX) não foram gravados. Abra o título e complete os campos.' })
          return
        }
      }
    }

    // #3740 · venda no cartão: quita o cliente e gera um título da operadora por parcela (bruto, taxa,
    // líquido, repasse) + a taxa em contas a pagar. Sem conta → o dinheiro entra no saldo no dia do repasse.
    if (vendaCartao && ids.length > 0) {
      const { data: rc, error: rcErr } = await supabase.rpc('fn_cartao_registrar_recebimento', {
        p_company_id: companyId, p_receber_id: ids[0], p_adquirente_id: adquirenteId, p_bandeira: bandeira,
        p_modalidade: modalidadeCartao, p_parcelas: parcelas, p_data_venda: dataRecebimento,
      })
      if (rcErr || !(rc as { ok?: boolean } | null)?.ok) {
        setLoading(false)
        setFeedback({ tipo: 'erro', texto: 'Receita CRIOU, mas não registrou o cartão. Abra o título e use "Registrar em cartão".' })
        return
      }
    }

    // Fluxo atomico (RD-38): quando vem da Conciliacao, a baixa e feita pelo
    // trigger trg_baixa_por_conciliacao — NUNCA chamar fn_receber_baixar_pagamento
    // aqui, mesmo com "ja recebido" marcado. Fonte unica da baixa.
    if (!origemConciliacao && !vendaCartao && jaRecebido && ids.length > 0 && contaBancaria) {
      // Baixa apenas a 1a parcela · as demais ficam 'aberto'.
      // ids[0] eh a parcela 1/N (fn_receber_criar_com_parcelas retorna na ordem).
      const primeiroId = ids[0]
      await supabase.rpc('fn_receber_baixar_pagamento', {
        p_receber_id: primeiroId,
        p_data_pagamento: dataPagamento,
        p_conta_bancaria_id: contaBancaria,
        p_forma_pagamento: (formaRecebimento || 'PIX').toUpperCase(),
        p_valor_pago: null,
      })
    }

    // Vincula ao movimento do extrato -> trigger dispara a baixa canonica.
    if (origemConciliacao && ids.length > 0) {
      const primeiroId = ids[0]
      const { data: { user } } = await supabase.auth.getUser()
      const { error: matchErr } = await supabase.rpc('fn_conciliacao_aplicar_match', {
        p_movimento_id: origemConciliacao,
        p_lancamento_tabela: 'erp_receber',
        p_lancamento_id: primeiroId,
        p_operador_id: user?.id ?? null,
        p_origem: 'novo_lancamento',
      })
      if (matchErr) {
        setLoading(false)
        setFeedback({ tipo: 'erro', texto: 'Receita CRIOU, mas não CONCILIOU. Concilie manualmente no inbox de conciliação.' })
        return
      }
    }

    setLoading(false)

    // #72 · receita de boleto → oferece emitir o(s) boleto(s) na PRÓPRIA tela (sem voltar à consulta).
    // Parcelada = gera os N e baixa todos juntos. Só quando não é conciliação nem "já recebido".
    if (formaRecebimento === 'boleto' && !origemConciliacao && !jaRecebido && ids.length > 0) {
      setBoletos({ ids, primeiroId: ids[0] })
      return
    }

    const msg = `${VERBO_SUCESSO.criar}${parcelas >= 2 ? ` ${parcelas} parcelas · ${brl(somaParcelas)}` : ` ${brl(parseFloat(valor) || 0)}`}`
    const primeiroId = ids[0]
    if (origemConciliacao) {
      router.push('/dashboard/financeiro/conciliacao/inbox')
      return
    }
    // "criar como cópia": NÃO navega — fica no form (igual à Nova Despesa).
    if (modo === 'nova') {
      limparReceita()
      setToast(`${msg} · form limpo pra lançar outra`)
      return
    }
    if (modo === 'duplicar') {
      setToast(`${msg} · valores mantidos, ajuste e salve outra`)
      return
    }
    if (primeiroId && onSucesso) {
      onSucesso(primeiroId, ids)
    } else {
      setToast(msg)
      router.push('/dashboard/financeiro/receber?area=gestao_empresarial')
    }
  }

  // "Salvar e lançar nova": limpa os campos do lançamento (mantém listas carregadas). Paridade com a Nova Despesa.
  function limparReceita() {
    setClienteId(''); setClienteNome(''); setClienteBusca(''); setDescricao(''); setValor('')
    setDataRecebimento(new Date().toISOString().split('T')[0]); setDataCompetencia('')
    setParcelas(1); setIntervaloDias(30); setDiaFixo(''); setCategoriaCodigo(''); setNumeroDocumento('')
    setCentroCustoId(''); setLinhaNegocio(''); setObservacao(''); setJaRecebido(false); setContaBancaria(''); setAnexoPath(''); setAnexoNome('')
    setDupWarn(false)
  }

  // #72 · fecha o passo de boleto — segue o mesmo destino do salvar normal.
  function concluirBoleto() {
    const primeiroId = boletos?.primeiroId
    setBoletos(null)
    if (primeiroId && onSucesso) onSucesso(primeiroId)
    else router.push('/dashboard/financeiro/receber?area=gestao_empresarial')
  }

  // #72 · passo pós-criação: emitir o(s) boleto(s) da receita recém-criada, aqui mesmo.
  if (boletos) {
    return (
      <div style={{ background: 'var(--ps-fundo,#FAF7F2)', minHeight: '100vh', padding: '32px 28px' }}>
        <div style={{ maxWidth: 560, margin: '0 auto' }}>
          <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--ps-estrutura,#3D2314)' }}>Receita criada ✓</div>
          <GerarBoletosReceita companyId={companyId} ids={boletos.ids} onConcluir={concluirBoleto} />
        </div>
      </div>
    )
  }

  return (
    <div style={{ background: 'var(--ps-fundo,#FAF7F2)', minHeight: '100vh', padding: '32px 28px' }}>
      <div style={{ marginBottom: 24 }}>
        <div
          style={{
            fontSize: 11,
            color: 'rgba(61,35,20,0.55)',
            textTransform: 'uppercase',
            letterSpacing: 1,
            marginBottom: 6,
          }}
        >
          Financeiro · Receitas a receber
        </div>
        <h1 style={{ fontSize: 24, color: 'var(--ps-estrutura,#3D2314)', margin: 0, fontWeight: 500 }}>{editando ? 'Editar receita' : 'Nova receita'}</h1>
        <div style={{ fontSize: 13, color: 'rgba(61,35,20,0.65)', marginTop: 4 }}>
          {editando ? 'Mesma tela da inclusão · as alterações ficam no histórico do lançamento' : 'Cadastre uma entrada nova · venda · serviço · mensalidade'}
        </div>
      </div>

      {/* #nfse · quadro fixo da nota (bruto/retenções/líquido + "voltar à nota"); outros fluxos não mandam nada. */}
      {initial?.cabecalho ? <div style={{ maxWidth: 720, marginBottom: 18 }}>{initial.cabecalho}</div> : null}

      {editando && (ed.carregando || ed.erroCarga) ? (
        <div style={{ background: '#FFFFFF', border: '0.5px solid rgba(61,35,20,0.12)', borderRadius: 12, padding: '24px 28px', maxWidth: 720, fontSize: 13, color: ed.erroCarga ? PSGC_COLORS.alta : 'rgba(61,35,20,0.65)' }}>
          {ed.erroCarga ?? 'Carregando a receita…'}
        </div>
      ) : (

      <div
        style={{
          background: '#FFFFFF',
          border: '0.5px solid rgba(61,35,20,0.12)',
          borderRadius: 12,
          padding: '24px 28px',
          maxWidth: 720,
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
            gap: 18,
          }}
        >
          <Campo ajuda="financeiro.receita.descricao" ajudaRota={ROTA_AJUDA} label="O que é essa receita? (opcional)" fullWidth>
            <input
              value={descricao}
              onChange={(e) => setDescricao(e.target.value)}
              placeholder='opcional · ex: "Mensalidade cliente X · maio" · "Venda 200 unidades"'
              style={inputStyle}
              maxLength={200}
            />
          </Campo>

          <Campo ajuda="financeiro.receita.valor" ajudaRota={ROTA_AJUDA} label="Quanto vou receber?" obrigatorio erro={erroCampo === 'valor' ? 'Informe o valor' : null}>
            <input
              type="number"
              step="0.01"
              min="0"
              value={valor}
              onChange={(e) => { setValor(e.target.value); if (erroCampo === 'valor') limparFeedback() }}
              placeholder="0,00"
              disabled={editando && ed.baixado}
              style={{ ...inputStyle, ...estiloBordaInput(erroCampo === 'valor' ? 'x' : null), ...(editando && ed.baixado ? travadoStyle : {}) }}
            />
            <small style={helperStyle}>Em reais (R$)</small>
          </Campo>

          <Campo ajuda="financeiro.receita.recebimento" ajudaRota={ROTA_AJUDA} label="Quando entra na conta?" obrigatorio erro={erroCampo === 'dataRecebimento' ? 'Informe quando entra na conta' : null}>
            <input
              type="date"
              value={dataRecebimento}
              onChange={(e) => { setDataRecebimento(e.target.value); if (erroCampo === 'dataRecebimento') limparFeedback() }}
              disabled={editando && ed.baixado}
              style={{ ...inputStyle, ...estiloBordaInput(erroCampo === 'dataRecebimento' ? 'x' : null), ...(editando && ed.baixado ? travadoStyle : {}) }}
            />
            {initial?.vencimentoHint ? <small style={helperStyle}>{initial.vencimentoHint}</small> : null}
          </Campo>

          <Campo ajuda="financeiro.receita.competencia" ajudaRota={ROTA_AJUDA} label="Data de competência (opcional)" erro={erroCampo === 'dataCompetencia' ? 'Confira o ano da competência' : null}>
            <input
              type="date"
              value={dataCompetencia}
              onChange={(e) => { setDataCompetencia(e.target.value); if (erroCampo === 'dataCompetencia') limparFeedback() }}
              placeholder={dataRecebimento}
              style={{ ...inputStyle, ...estiloBordaInput(erroCampo === 'dataCompetencia' ? 'x' : null) }}
            />
            <small style={helperStyle}>
              Mês contábil ao qual essa receita pertence. Default = data de recebimento.
            </small>
          </Campo>

          <Campo ajuda="financeiro.receita.cliente" ajudaRota={ROTA_AJUDA} label="De quem você vai receber?">
            <div style={{ display: 'flex', gap: 8, alignItems: 'stretch', flexWrap: 'wrap' }}>
              {/* #36: busca de cliente por CNPJ e por QUALQUER posição do nome/cidade (combobox), com CNPJ + cidade/UF ao lado. */}
              <div style={{ position: 'relative', flex: '1 1 180px', minWidth: 0 }}>
                <input
                  type="text"
                  value={clienteId ? clienteNome : clienteBusca}
                  onChange={(e) => { setClienteBusca(e.target.value); setClienteId(''); setClienteNome(''); setClienteAberto(true) }}
                  onFocus={() => setClienteAberto(true)}
                  onBlur={() => setTimeout(() => setClienteAberto(false), 150)}
                  placeholder="Buscar por nome, CNPJ ou cidade…"
                  style={{ ...inputStyle, width: '100%' }}
                />
                {clienteAberto && (
                  <div style={{ position: 'absolute', zIndex: 30, top: '100%', left: 0, right: 0, marginTop: 2, maxHeight: 260, overflowY: 'auto', background: '#fff', border: '1px solid #E0D8CC', borderRadius: 8, boxShadow: '0 6px 18px rgba(61,35,20,0.12)' }}>
                    <div onMouseDown={() => { setClienteId(''); setClienteNome(''); setClienteBusca(''); setClienteAberto(false) }}
                      style={{ padding: '8px 10px', fontSize: 12.5, color: '#6B5D4F', cursor: 'pointer' }}>— sem cliente cadastrado —</div>
                    {clientesFiltrados.length === 0 && (
                      <div style={{ padding: '8px 10px', fontSize: 12, color: '#9C8E80' }}>Nenhum cliente encontrado para “{clienteBusca}”.</div>
                    )}
                    {clientesFiltrados.map((c) => (
                      <div key={c.id}
                        onMouseDown={() => { setClienteId(c.id); setClienteNome(exibirNomeCliente(c)); setClienteBusca(''); setClienteAberto(false) }}
                        style={{ padding: '7px 10px', cursor: 'pointer', borderTop: '1px solid #F0ECE3' }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ps-estrutura,#3D2314)' }}>{exibirNomeCliente(c)}</div>
                        <div style={{ fontSize: 11, color: '#6B5D4F' }}>{[c.cpf_cnpj || 'sem CNPJ', cidadeUf(c) || 'sem cidade'].join(' · ')}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setClienteModal({ modo: 'novo' })}
                style={clienteBtnStyle}
                title="Cadastrar um cliente novo sem sair desta receita"
              >
                + Novo cliente
              </button>
              <button
                type="button"
                onClick={abrirEditarCliente}
                disabled={!clienteId}
                style={{ ...clienteBtnStyle, opacity: clienteId ? 1 : 0.45, cursor: clienteId ? 'pointer' : 'not-allowed' }}
                title={clienteId ? 'Editar o cadastro do cliente selecionado' : 'Selecione um cliente para editar'}
              >
                ✎ Editar
              </button>
            </div>
            {clientes.length === 0 && (
              <small style={{ ...helperStyle, color: '#854F0B' }}>
                Você ainda não tem clientes · use “+ Novo cliente” — o form desta receita fica salvo.
              </small>
            )}
          </Campo>

          <Campo ajuda="financeiro.receita.categoria" ajudaRota={ROTA_AJUDA} label="Em qual categoria do DRE?">
            {/* FASE-1 CATEGORIAS (07/07): combobox digitavel + criar inline. */}
            <CategoriaCombobox
              companyId={companyId}
              aplicacao="receber"
              value={categoriaCodigo}
              onChange={setCategoriaCodigo}
            />
          </Campo>

          {!editando && (
          <Campo ajuda="financeiro.receita.parcelas" ajudaRota={ROTA_AJUDA} label="Quantas parcelas?" erro={erroCampo === 'parcelas' ? 'Revise as parcelas' : null}>
            <input
              type="number"
              min="1"
              max="60"
              value={parcelas}
              onChange={(e) => { setParcelas(parseInt(e.target.value) || 1); if (erroCampo === 'parcelas') limparFeedback() }}
              style={{ ...inputStyle, ...estiloBordaInput(erroCampo === 'parcelas' ? 'x' : null) }}
            />
            <small style={helperStyle}>{vendaCartao ? 'Parcelas do cartão · cada uma vira um repasse da operadora' : '1 = recebimento à vista'}</small>
          </Campo>
          )}

          {parcelas > 1 && !vendaCartao && (
            <Campo ajuda="financeiro.receita.intervalo" ajudaRota={ROTA_AJUDA} label="Intervalo entre parcelas">
              <select
                value={intervaloDias}
                onChange={(e) => setIntervaloDias(parseInt(e.target.value))}
                style={inputStyle}
              >
                <option value="7">Semanal (7 dias)</option>
                <option value="15">Quinzenal (15 dias)</option>
                <option value="30">Mensal (30 dias)</option>
                <option value="60">Bimestral (60 dias)</option>
                <option value="90">Trimestral (90 dias)</option>
              </select>
            </Campo>
          )}

          {parcelas > 1 && !vendaCartao && (intervaloDias === 30 || intervaloDias === 60 || intervaloDias === 90) && (
            <Campo ajuda="financeiro.receita.dia_fixo" ajudaRota={ROTA_AJUDA} label="Dia do vencimento (opcional)">
              <input
                type="number" min="1" max="31" inputMode="numeric"
                value={diaFixo}
                onChange={(e) => {
                  const n = e.target.value.replace(/\D/g, '')
                  if (n === '') { setDiaFixo(''); return }
                  const d = Math.min(31, Math.max(1, parseInt(n, 10)))
                  setDiaFixo(String(d))
                }}
                placeholder="ex.: 10"
                style={inputStyle}
              />
              <small style={helperStyle}>
                Fixa o dia (ex.: todo dia 10). Vazio = espaça por {intervaloDias} dias corridos. Mês sem o dia (31 em fev) → último dia do mês.
              </small>
            </Campo>
          )}

          {parcelas >= 2 && !vendaCartao && (
            <div style={{ gridColumn: '1 / -1' }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: 'rgba(61,35,20,0.65)', fontWeight: 500 }}>O valor informado é: <AjudaCampo chave="financeiro.receita.modo_valor" rota={ROTA_AJUDA} /></span>
                <div style={{ display: 'inline-flex', border: '0.5px solid rgba(61,35,20,0.25)', borderRadius: 6, overflow: 'hidden' }}>
                  {([['total', 'Total da conta'], ['parcela', 'Valor de cada parcela']] as const).map(([m, rot]) => (
                    <button key={m} type="button" onClick={() => setModoValor(m)}
                      style={{ padding: '6px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer', border: 'none', fontFamily: 'inherit', background: modoValor === m ? 'var(--ps-estrutura,#3D2314)' : 'transparent', color: modoValor === m ? 'var(--ps-fundo,#FAF7F2)' : 'var(--ps-estrutura,#3D2314)' }}>
                      {rot}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ border: '0.5px solid rgba(61,35,20,0.15)', borderRadius: 8, overflow: 'hidden' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '56px 1fr 1fr', background: '#F3ECE0' }}>
                  <div style={cellHead}>Nº</div>
                  <div style={cellHead}>Vencimento <AjudaCampo chave="financeiro.receita.parcela_vencimento" rota={ROTA_AJUDA} /></div>
                  <div style={cellHead}>Valor (R$) <AjudaCampo chave="financeiro.receita.parcela_valor" rota={ROTA_AJUDA} /></div>
                </div>
                {parcelasEdit.map((p, idx) => (
                  <div key={idx} style={{ display: 'grid', gridTemplateColumns: '56px 1fr 1fr', borderTop: '0.5px solid rgba(61,35,20,0.1)', alignItems: 'center' }}>
                    <div style={{ ...cellBody, fontWeight: 600 }}>{idx + 1}/{parcelas}</div>
                    <div style={cellBody} data-ajuda="financeiro.receita.parcela_vencimento">
                      <input type="date" value={p.vencimento} onChange={(e) => editParcela(idx, 'vencimento', e.target.value)} style={inputMini} />
                    </div>
                    <div style={cellBody} data-ajuda="financeiro.receita.parcela_valor">
                      <input type="number" step="0.01" min="0" value={p.valor} onChange={(e) => editParcela(idx, 'valor', e.target.value)} style={inputMini} />
                    </div>
                  </div>
                ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 12px', borderTop: '0.5px solid rgba(61,35,20,0.15)', background: 'var(--ps-fundo,#FAF7F2)' }}>
                  <span style={{ fontSize: 12, color: 'rgba(61,35,20,0.6)' }}>Soma das parcelas</span>
                  <b style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>{brl(somaParcelas)}</b>
                </div>
              </div>

              {modoValor === 'total' && Math.abs(somaParcelas - (parseFloat(valor) || 0)) > 0.01 && (
                <div style={{ marginTop: 8, background: PSGC_COLORS.amareloSoft, border: `1px solid ${PSGC_COLORS.dourado}`, borderRadius: 8, padding: '8px 12px', fontSize: 12, color: '#854F0B' }}>
                  A soma das parcelas difere do total informado ({brl(parseFloat(valor) || 0)}) — variação permitida.
                </div>
              )}
              {parcelasEdit.some((p) => !(Number(p.valor) > 0)) && (
                <div style={{ marginTop: 8, background: PSGC_COLORS.amareloSoft, border: `1px solid ${PSGC_COLORS.dourado}`, borderRadius: 8, padding: '8px 12px', fontSize: 12, color: '#854F0B' }}>
                  Há parcela com valor vazio ou zerado — confira o valor de cada parcela antes de salvar.
                </div>
              )}
              <small style={helperStyle}>Ajuste vencimento e valor de cada parcela livremente (permite parcelas de valor/data variável).</small>
            </div>
          )}

          <Campo ajuda="financeiro.receita.forma" ajudaRota={ROTA_AJUDA} label="Como você vai receber?">
            <select
              value={formaRecebimento}
              onChange={(e) => setFormaRecebimento(e.target.value)}
              style={inputStyle}
            >
              {editando && formaRecebimento && !FORMAS_PAGAMENTO.some((f) => f.v === formaRecebimento) && (
                <option value={formaRecebimento}>{formaRecebimento} (atual)</option>
              )}
              {FORMAS_PAGAMENTO.map((f) => <option key={f.v} value={f.v}>{f.l}</option>)}
            </select>
          </Campo>

          {ehPix(formaRecebimento) && (
            <CamposPix tipoChave={tipoChavePix} chave={chavePix} setTipoChave={setTipoChavePix} setChave={setChavePix} inputStyle={inputStyle} />
          )}

          {/* CART-1 · cartão: bandeira/modalidade → mostra o líquido que entra e a data do repasse. */}
          {ehCartao && editando && (
            <small style={{ ...helperStyle, gridColumn: '1 / -1' }}>
              Dados da maquininha (adquirente, bandeira, taxa) ficam como foram lançados · para mudar, lance o recebimento de novo.
            </small>
          )}
          {ehCartao && !editando && (
            <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, padding: '14px 16px', background: '#FBF6EC', border: '0.5px solid rgba(200,148,26,0.35)', borderRadius: 10 }}>
              <Campo ajuda="financeiro.receita.adquirente" ajudaRota={ROTA_AJUDA} label="Adquirente (maquininha)">
                <select value={adquirenteId} onChange={(e) => { setAdquirenteId(e.target.value); setBandeira(''); setModalidadeCartao('') }} style={inputStyle}>
                  <option value="">— escolher —</option>
                  {adquirentes.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
                </select>
                {adquirentes.length === 0 && (
                  <small style={{ ...helperStyle, color: '#854F0B' }}>
                    Nenhuma maquininha cadastrada · <a href="/dashboard/financeiro/cartoes-adquirentes" style={{ color: PSGC_COLORS.dourado }}>cadastrar →</a>
                  </small>
                )}
              </Campo>

              <Campo ajuda="financeiro.receita.bandeira" ajudaRota={ROTA_AJUDA} label="Bandeira">
                <select value={bandeira} onChange={(e) => { setBandeira(e.target.value); setModalidadeCartao('') }} disabled={!adquirenteId} style={inputStyle}>
                  <option value="">— escolher —</option>
                  {bandeirasDisp.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </Campo>

              <Campo ajuda="financeiro.receita.modalidade" ajudaRota={ROTA_AJUDA} label="Modalidade">
                <select value={modalidadeCartao} onChange={(e) => setModalidadeCartao(e.target.value)} disabled={!bandeira} style={inputStyle}>
                  <option value="">— escolher —</option>
                  {modalidadesDisp.map((m) => <option key={m} value={m}>{rotuloModalidade(m)}</option>)}
                </select>
              </Campo>

              {cartaoCalc?.ok && (
                <div style={{ gridColumn: '1 / -1', background: PSGC_COLORS.amareloSoft, border: `1px solid ${PSGC_COLORS.dourado}`, borderRadius: 10, padding: '12px 14px' }}>
                  <div style={{ fontSize: 14, color: 'var(--ps-estrutura,#3D2314)', fontWeight: 600 }}>
                    Taxa {Number(cartaoCalc.taxa_percentual).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}% · Você recebe <b>{brl(cartaoCalc.valor_liquido)}</b>
                    {' '}<span style={{ color: 'rgba(61,35,20,0.6)', fontWeight: 400 }}>(bruto {brl(parseFloat(valor) || 0)})</span>
                  </div>
                  <div style={{ fontSize: 12.5, color: 'rgba(61,35,20,0.7)', marginTop: 3 }}>
                    Cai em <b>{cartaoCalc.data_repasse.split('-').reverse().join('/').slice(0, 5)}</b> (D+{cartaoCalc.prazo_repasse_dias})
                    {parcelas > 1 && !vendaCartao ? ` · por parcela: ${brl((cartaoCalc.valor_liquido || 0) / parcelas)} líquido` : ''}
                  </div>
                  {vendaCartao && parcelas > 1 && (
                    <div style={{ marginTop: 8, display: 'grid', gap: 2, fontSize: 12.5, color: 'var(--ps-estrutura,#3D2314)', fontVariantNumeric: 'tabular-nums' }}>
                      {parcelasCartao(parseFloat(valor) || 0, parcelas, Number(cartaoCalc.taxa_percentual), cartaoCalc.prazo_repasse_dias, dataRecebimento).map((pc) => (
                        <div key={pc.i}>
                          {pc.i}/{parcelas} · cai em <b>{pc.repasse.split('-').reverse().join('/')}</b> · bruto {brl(pc.bruto)} − taxa {brl(pc.taxa)} = <b>{brl(pc.liquido)}</b>
                        </div>
                      ))}
                    </div>
                  )}
                  {vendaCartao && (
                    <div style={{ fontSize: 12, color: 'rgba(61,35,20,0.7)', marginTop: 6 }}>
                      Ao salvar, o cliente fica quitado e cada parcela vira um título a receber da operadora; a taxa vai para contas a pagar.
                    </div>
                  )}
                </div>
              )}
              {cartaoCalc && !cartaoCalc.ok && cartaoCalc.erro === 'taxa_nao_cadastrada' && (
                <div style={{ gridColumn: '1 / -1', background: '#FFF4E5', border: '1px solid #E6A23C', borderRadius: 8, padding: '10px 12px', fontSize: 12.5, color: '#854F0B' }}>
                  Ainda não há taxa para essa bandeira/modalidade. <a href="/dashboard/financeiro/cartoes-adquirentes" style={{ color: PSGC_COLORS.dourado, fontWeight: 600 }}>Cadastrar em Cartões / Adquirentes →</a>
                </div>
              )}
            </div>
          )}

          <Campo ajuda="financeiro.receita.conta" ajudaRota={ROTA_AJUDA} label="Em qual conta entra o dinheiro?">
            <select
              value={contaBancaria}
              onChange={(e) => setContaBancaria(e.target.value)}
              data-testid="receita-conta"
              disabled={editando && ed.comExtrato}
              style={{ ...inputStyle, ...(editando && ed.comExtrato ? travadoStyle : {}) }}
            >
              <option value="">— escolher depois —</option>
              {contas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}{c.banco ? ` · ${c.banco}` : ''}
                </option>
              ))}
            </select>
            {contas.length === 0 && (
              <small style={{ ...helperStyle, color: '#854F0B' }}>
                Nenhuma conta bancária cadastrada · pule por agora
              </small>
            )}
          </Campo>

          <Campo ajuda="financeiro.receita.centro_custo" ajudaRota={ROTA_AJUDA} label="Centro de custo (opcional)">
            <select
              value={centroCustoId}
              onChange={(e) => setCentroCustoId(e.target.value)}
              style={inputStyle}
            >
              <option value="">— sem centro de custo —</option>
              {centros.map((c) => (
                <option key={c.id} value={c.id}>{c.nome}</option>
              ))}
            </select>
            {centros.length === 0 && (
              <small style={{ ...helperStyle, color: '#854F0B' }}>
                Nenhum centro de custo · <a href="/dashboard/gestao-empresarial/centros-custo" style={{ color: PSGC_COLORS.dourado }}>cadastrar</a>
              </small>
            )}
          </Campo>

          <Campo ajuda="financeiro.receita.linha_negocio" ajudaRota={ROTA_AJUDA} label="Linha de negócio (opcional)">
            <select
              value={linhaNegocio}
              onChange={(e) => setLinhaNegocio(e.target.value)}
              style={inputStyle}
            >
              <option value="">— sem linha de negócio —</option>
              {linhasNegocio.map((l) => (
                <option key={l.id} value={l.name}>{l.name}</option>
              ))}
            </select>
            {linhasNegocio.length === 0 ? (
              <small style={{ ...helperStyle, color: '#854F0B' }}>
                Nenhuma linha de negócio · <a href="/dashboard/gestao-empresarial/resultado-por-negocio" style={{ color: PSGC_COLORS.dourado }}>cadastrar</a>
              </small>
            ) : (
              <small style={helperStyle}>Separa a receita por negócio no Resultado por negócio e no DRE por linha.</small>
            )}
          </Campo>

          <Campo ajuda="financeiro.receita.documento" ajudaRota={ROTA_AJUDA} label="Número do documento (opcional)">
            <input
              value={numeroDocumento}
              onChange={(e) => setNumeroDocumento(e.target.value)}
              placeholder='ex: "NF 12345" · "Pedido 987"'
              style={inputStyle}
              maxLength={50}
            />
          </Campo>

          {/* 23/11 · recibo/contrato/nota da receita — anexo no bucket privado por empresa (erp_receber.anexo_path). */}
          <Campo ajuda="financeiro.receita.comprovante" ajudaRota={ROTA_AJUDA} label="Anexo (recibo/contrato/nota)">
            <CampoComprovanteReceber
              empresa={companyId}
              anexoPath={anexoPath}
              anexoNome={anexoNome}
              onChange={(p, n) => void aplicarAnexo(p, n)}
              onRemover={removerAnexo}
            />
            <small style={helperStyle}>
              Opcional. Anexe a foto do recibo, contrato, boleto ou nota (JPG, PNG, WEBP, HEIC ou PDF, até 20 MB).
              Fica guardado com segurança e só quem é da empresa consegue abrir.
            </small>
          </Campo>

          <Campo ajuda="financeiro.receita.observacao" ajudaRota={ROTA_AJUDA} label="Observação (opcional)" fullWidth>
            <textarea
              value={observacao}
              onChange={(e) => setObservacao(e.target.value)}
              placeholder="Qualquer detalhe importante..."
              style={{ ...inputStyle, minHeight: 60, resize: 'vertical' }}
              maxLength={500}
            />
          </Campo>

          {editando && (
            <>
              <Campo ajuda="financeiro.receita.juros" ajudaRota={ROTA_AJUDA} label="Juros (R$)">
                <input type="number" step="0.01" min="0" value={juros} onChange={(e) => setJuros(e.target.value)} placeholder="0,00" style={inputStyle} />
              </Campo>
              <Campo ajuda="financeiro.receita.multa" ajudaRota={ROTA_AJUDA} label="Multa (R$)">
                <input type="number" step="0.01" min="0" value={multa} onChange={(e) => setMulta(e.target.value)} placeholder="0,00" style={inputStyle} />
              </Campo>
              <Campo ajuda="financeiro.receita.desconto" ajudaRota={ROTA_AJUDA} label="Desconto (R$)">
                <input type="number" step="0.01" min="0" value={desconto} onChange={(e) => setDesconto(e.target.value)} placeholder="0,00" style={inputStyle} />
              </Campo>
            </>
          )}

          <div style={{ gridColumn: '1 / -1', borderTop: '0.5px solid rgba(61,35,20,0.12)', paddingTop: 12, marginTop: 4 }}>
            {editando && ed.linha ? (
              <>
                <SituacaoEdicao tipo="receber" linha={ed.linha} baixado={ed.baixado} />
                {podeParcelarEdicao(ed.linha) && (
                  <div data-testid="edicao-parcelar" style={{ marginTop: 8, fontSize: 12, color: 'rgba(61,35,20,0.7)' }}>
                    Precisa dividir em parcelas ou mudar a forma (ex.: era PIX à vista e virou 2 boletos)?{' '}
                    <a href={urlParcelarEdicao(ed.linha)} style={{ color: 'var(--ps-destaque,#C8941A)', fontWeight: 700 }}>Parcelar / mudar a forma de recebimento →</a>
                    <div style={{ marginTop: 2 }}>Abre o Acerto já com este título marcado: ele vira as novas parcelas e fica registrado como renegociado (dá para desfazer).</div>
                  </div>
                )}
              </>
            ) : vendaCartao ? (
              <div style={{ background: PSGC_COLORS.amareloSoft, color: 'var(--ps-estrutura,#3D2314)', padding: '10px 12px', borderRadius: 8, fontSize: 12, border: `0.5px solid ${PSGC_COLORS.dourado}` }}>
                Venda no cartão: o cliente já pagou. O dinheiro entra na conta no dia de cada repasse da operadora.
              </div>
            ) : origemConciliacao ? (
              <div style={{ background: '#DCFCE7', color: '#166534', padding: '10px 12px', borderRadius: 8, fontSize: 12, border: '0.5px solid rgba(22,163,74,0.35)' }}>
                🔗 Esta receita CRIOU a partir de um movimento do extrato bancário.
                Ao salvar, ela CONCILIA automaticamente com o movimento — a baixa é feita
                pelo sistema (não precisa marcar &quot;já recebi&quot;).
              </div>
            ) : (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--ps-estrutura,#3D2314)', cursor: 'pointer', fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={jaRecebido}
                  onChange={(e) => setJaRecebido(e.target.checked)}
                />
                {parcelas > 1 ? 'Já recebi a 1ª parcela' : 'Já recebi essa receita'}
                <AjudaCampo chave="financeiro.receita.ja_recebido" rota={ROTA_AJUDA} />
              </label>
            )}
            {jaRecebido && !origemConciliacao && !editando && !vendaCartao && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginTop: 12 }}>
                <Campo ajuda="financeiro.receita.data_recebimento" ajudaRota={ROTA_AJUDA} label="Data do recebimento" obrigatorio>
                  <input
                    type="date"
                    value={dataPagamento}
                    onChange={(e) => setDataPagamento(e.target.value)}
                    style={inputStyle}
                  />
                </Campo>
                {!contaBancaria && (
                  <small style={{ ...helperStyle, color: PSGC_COLORS.alta, gridColumn: '1 / -1' }}>
                    Selecione uma conta bancária acima pra registrar o recebimento.
                  </small>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Padrão RD-41 · erro de salvamento em banner fixo (mesmo ponto em toda tela).
            Sucesso não vem aqui — vira toast. */}
        <div style={{ marginTop: 18 }}>
          <FeedbackSalvar estado={feedback} />
        </div>

        <div
          style={{
            display: 'flex',
            gap: 10,
            marginTop: 24,
            justifyContent: 'flex-end',
            flexWrap: 'wrap',
          }}
        >
          <button
            onClick={onCancelar || (() => router.back())}
            disabled={loading}
            style={{
              background: 'transparent',
              color: 'var(--ps-estrutura,#3D2314)',
              border: '0.5px solid rgba(61,35,20,0.25)',
              padding: '10px 20px',
              borderRadius: 6,
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            Cancelar
          </button>
          {editando ? (
          <button
            data-testid="salvar-edicao"
            onClick={() => void salvarEdicao()}
            disabled={loading || salvandoEdicao || !ed.linha}
            style={{
              background: PSGC_COLORS.dourado,
              color: 'var(--ps-estrutura,#3D2314)',
              border: 'none',
              padding: '10px 28px',
              borderRadius: 6,
              fontSize: 13,
              fontWeight: 500,
              cursor: (loading || salvandoEdicao) ? 'wait' : 'pointer',
              opacity: (loading || salvandoEdicao) ? 0.6 : 1,
            }}
          >
            {(loading || salvandoEdicao) ? 'Salvando...' : 'Salvar alterações'}
          </button>
          ) : (
          /* TELA 355: dropdown Salvar (Salvar / Salvar e lançar nova / Salvar e duplicar) — criar como cópia */
          <div style={{ position: 'relative', display: 'inline-flex' }}>
            <button
              data-testid="salvar-receita"
              onClick={() => void salvar('fechar')}
              disabled={loading}
              style={{
                background: PSGC_COLORS.dourado, color: 'var(--ps-estrutura,#3D2314)', border: 'none',
                padding: '10px 20px', borderRadius: '6px 0 0 6px', fontSize: 13, fontWeight: 500,
                cursor: loading ? 'wait' : 'pointer', opacity: loading ? 0.6 : 1,
              }}
            >
              {loading ? 'Salvando...' : 'Salvar receita'}
            </button>
            <button
              type="button"
              aria-label="Mais opções de salvar"
              data-testid="salvar-receita-opcoes"
              onClick={() => setSalvarMenu((v) => !v)}
              disabled={loading}
              style={{
                background: PSGC_COLORS.dourado, color: 'var(--ps-estrutura,#3D2314)', border: 'none',
                borderLeft: '1px solid rgba(61,35,20,0.25)', padding: '10px 12px',
                borderRadius: '0 6px 6px 0', fontSize: 13, cursor: loading ? 'wait' : 'pointer', opacity: loading ? 0.6 : 1,
              }}
            >
              ▾
            </button>
            <span style={{ display: 'inline-flex', alignItems: 'center', marginLeft: 6 }}>
              <AjudaCampo chave="financeiro.receita.salvar_opcoes" rota={ROTA_AJUDA} />
            </span>
            {salvarMenu && !loading && (
              <div style={{ position: 'absolute', bottom: '100%', right: 0, marginBottom: 6, background: '#FFFFFF', border: '0.5px solid rgba(61,35,20,0.15)', borderRadius: 8, boxShadow: '0 8px 24px rgba(61,35,20,0.15)', zIndex: 20, minWidth: 200, overflow: 'hidden' }}>
                <button type="button" data-testid="salvar-receita-nova" onClick={() => void salvar('nova')} style={menuItemStyleReceita}>Salvar e lançar nova</button>
                <button type="button" data-testid="salvar-receita-duplicar" onClick={() => void salvar('duplicar')} style={{ ...menuItemStyleReceita, borderTop: '0.5px solid rgba(61,35,20,0.1)' }}>Salvar e duplicar (cópia)</button>
              </div>
            )}
          </div>
          )}
        </div>
      </div>
      )}

      {ed.replica && (
        <ReplicaParcelasDialog
          replica={ed.replica}
          replicando={ed.replicando}
          erro={erroReplica}
          onEscolher={async (escopo) => { setErroReplica(await ed.aplicarReplica(escopo)) }}
          onSoEsta={() => { setErroReplica(null); ed.descartarReplica() }}
        />
      )}

      {dupWarn && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: 16 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 12, padding: 20, maxWidth: 440, width: '100%', border: '1px solid #E7DED3' }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--ps-estrutura,#3D2314)', marginBottom: 8 }}>Título parecido já existe</div>
            <div style={{ fontSize: 13, color: '#6b5444', lineHeight: 1.5, marginBottom: 16 }}>
              Já existe um título igual: <strong style={{ color: 'var(--ps-estrutura,#3D2314)' }}>{descricao.trim() || '—'}</strong> · R$ {parseFloat(valor || '0').toLocaleString('pt-BR', { minimumFractionDigits: 2 })} · venc {dataRecebimento ? dataRecebimento.split('-').reverse().join('/') : '—'}. Isso costuma ser duplicidade. Deseja criar mesmo assim?
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => setDupWarn(false)} style={{ padding: '9px 16px', borderRadius: 8, border: '1px solid #E7DED3', background: '#fff', color: 'var(--ps-estrutura,#3D2314)', fontSize: 13, cursor: 'pointer' }}>Cancelar</button>
              <button onClick={() => salvar(dupModo, true)} disabled={loading} style={{ padding: '9px 18px', borderRadius: 8, border: 'none', background: PSGC_COLORS.dourado, color: '#fff', fontWeight: 600, fontSize: 13, cursor: loading ? 'wait' : 'pointer', opacity: loading ? 0.6 : 1 }}>Criar mesmo assim</button>
            </div>
          </div>
        </div>
      )}

      {/* Lote B — Modal de cliente SOBRE a Nova Receita. O form desta tela continua montado atrás,
          então valor/competência/descrição/conta etc. permanecem intactos ao abrir/salvar/cancelar. */}
      <Modal
        open={clienteModal !== null}
        onClose={() => setClienteModal(null)}
        title={clienteModal?.modo === 'editar' ? 'Editar cliente' : 'Novo cliente'}
        subtitle="O que você já preencheu na receita fica guardado."
        maxWidth={880}
      >
        {clienteModal && (
          <ClienteForm
            companyId={companyId}
            hideHeader
            initial={clienteModal.modo === 'editar' ? clienteModal.initial : null}
            onSaved={onClienteSalvo}
            onCancel={() => setClienteModal(null)}
          />
        )}
      </Modal>

      {toast && (
        <div
          role="status"
          onClick={() => setToast(null)}
          style={{
            position: 'fixed', top: 20, left: '50%', transform: 'translateX(-50%)',
            background: 'var(--ps-estrutura,#3D2314)', color: 'var(--ps-fundo,#FAF7F2)', padding: '10px 18px', borderRadius: 8,
            fontSize: 13, fontWeight: 500, zIndex: 1100, boxShadow: '0 8px 24px rgba(0,0,0,0.25)',
            cursor: 'pointer', maxWidth: '90vw',
          }}
        >
          {toast}
        </div>
      )}
    </div>
  )
}

const clienteBtnStyle: React.CSSProperties = {
  background: 'transparent',
  color: 'var(--ps-estrutura,#3D2314)',
  border: '0.5px solid rgba(61,35,20,0.25)',
  borderRadius: 6,
  padding: '0 12px',
  fontSize: 12,
  fontWeight: 500,
  whiteSpace: 'nowrap',
  cursor: 'pointer',
}

// #71 (02/10) · "lancei à vista no PIX e o cliente pediu 2x no boleto": o título aberto (sem acerto) vai para o
// Acerto/Renegociação já marcado — mesmos critérios de fn_renegociacao_titulos_abertos (aberto/vencido, sem acerto).
export function podeParcelarEdicao(linha: Record<string, unknown>): boolean {
  return !linha.deleted_at && (linha.status === 'aberto' || linha.status === 'vencido') && linha.renegociacao_id == null
}
export function urlParcelarEdicao(linha: Record<string, unknown>): string {
  const q = new URLSearchParams({ titulo: String(linha.id) })
  if (linha.cliente_id) q.set('cliente', String(linha.cliente_id))
  return `/dashboard/financeiro/renegociacao?${q.toString()}`
}

// #71 · campo travado na edição de título já baixado (valor/vencimento/conta)
const travadoStyle: React.CSSProperties = { background: '#F3ECE0', color: 'rgba(61,35,20,0.6)', cursor: 'not-allowed' }
const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px 12px',
  border: '0.5px solid rgba(61,35,20,0.25)',
  borderRadius: 6,
  fontSize: 13,
  background: '#FFFFFF',
  color: 'var(--ps-estrutura,#3D2314)',
  fontFamily: 'inherit',
}

const helperStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 11,
  color: 'rgba(61,35,20,0.55)',
  marginTop: 4,
}

// Prévia de parcelas (RD-41 · espelho do #823)
const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100
const brl = (n: number) => (n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
function addDaysISO(iso: string, days: number): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : new Date().toISOString().slice(0, 10)
  const d = new Date(base + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
// Vencimento no DIA FIXO: i-ésima parcela no dia `dia` do mês, a cada `passoMeses` meses a partir do
// mês da data base. 1ª parcela no mês corrente se `dia` >= dia da base; senão rola pro próximo mês.
// RD-51: mês sem o dia (31 em fev/abr…) → ÚLTIMO dia do mês (nunca gera data inválida).
function vencDiaFixo(iso: string, i: number, passoMeses: number, dia: number): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : new Date().toISOString().slice(0, 10)
  const [by, bm, bd] = base.split('-').map(Number)
  let offset = i * passoMeses
  if (dia < bd) offset += 1
  const alvo = new Date(Date.UTC(by, (bm - 1) + offset, 1))          // 1º dia do mês alvo (normaliza ano)
  const ultimoDia = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate()
  const d = Math.min(Math.max(1, dia), ultimoDia)                    // clamp no último dia do mês
  return new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth(), d)).toISOString().slice(0, 10)
}
const cellHead: React.CSSProperties = { padding: '7px 10px', fontSize: 11, fontWeight: 600, color: 'rgba(61,35,20,0.6)' }
const cellBody: React.CSSProperties = { padding: '6px 10px', fontSize: 13, color: 'var(--ps-estrutura,#3D2314)' }
const inputMini: React.CSSProperties = { width: '100%', padding: '6px 8px', border: '0.5px solid rgba(61,35,20,0.2)', borderRadius: 5, fontSize: 13, background: '#FFFFFF', color: 'var(--ps-estrutura,#3D2314)', fontFamily: 'inherit', boxSizing: 'border-box' }
// TELA 355: item do dropdown "Salvar e ..." (criar como cópia).
const menuItemStyleReceita: React.CSSProperties = {
  display: 'block', width: '100%', textAlign: 'left', background: 'transparent', border: 'none',
  padding: '10px 14px', fontSize: 13, color: 'var(--ps-estrutura,#3D2314)', cursor: 'pointer',
}

