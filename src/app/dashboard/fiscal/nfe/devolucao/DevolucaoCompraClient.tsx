'use client'

// fiscal-devolucao-compra-v1
// Tela de emissao de NFe de devolucao de compra.
// Linguagem: EMITIU NF-e de devolução de compra nº X.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { authFetch } from '@/lib/authFetch'
import { combinarObsDevolucao, type NotaOrigem } from '@/lib/fiscal/obsDevolucaoTexto'
import { baixarUrlComNome } from '@/lib/download/baixarArquivo'
import { nomeArquivoNota } from '@/lib/download/nomeArquivo'
import { baixarEspelhoNFePdf, type EspelhoNota } from '@/lib/fiscal/espelhoPdf'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { ArrowLeft, Loader2, AlertCircle, Trash2, Plus, RotateCcw, FileText, FileCode } from 'lucide-react'

interface Fornecedor {
  id: string
  razao_social: string | null
  nome_fantasia: string | null
  cnpj_cpf: string | null
  cpf_cnpj: string | null
}

interface Produto {
  id: string
  codigo: string | null
  nome: string
  preco_venda: number | null
}

interface ItemDevol {
  produtoId: string
  produtoLabel: string
  quantidade: number
  valorUnitarioOverride?: number
  cfopOverride: string
  // devolucao-icms-espelho: ICMS por item, pre-preenchido da nota original e editavel.
  icmsBase?: number       // base de calculo do ICMS
  icmsAliquota?: number   // aliquota do ICMS (%)
}

// Bloco emitente devolvido por fn_nfe_devolucao_tributos: dados da nota de compra para resolver o destinatário.
interface EmitenteNota {
  cnpj?: string | null
  razao?: string | null
  ie?: string | null
  uf?: string | null
  numero?: string | null
  serie?: string | null
  data_emissao?: string | null
  chave?: string | null
  fornecedor_id_nota?: string | null
  fornecedor_id_match?: string | null
}

function resolveCompanyId(): string | null {
  if (typeof window === 'undefined') return null
  const sel = localStorage.getItem('ps_empresa_sel')
  if (!sel || sel === 'consolidado' || sel.startsWith('group_')) return null
  return sel
}

function maskChave(v: string): string {
  return v.replace(/\D/g, '').slice(0, 44)
}

const fmtBRL = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)

export default function DevolucaoCompraClient() {
  const searchParams = useSearchParams()
  const recebidaId = searchParams?.get('recebida_id') ?? null
  const [companyId, setCompanyId] = useState<string | null>(null)
  const [erroEmpresa, setErroEmpresa] = useState<string | null>(null)
  const [prefillMsg, setPrefillMsg] = useState<string | null>(null)
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([])
  const [produtos, setProdutos] = useState<Produto[]>([])
  const [fornecedorId, setFornecedorId] = useState('')
  const [chaveCompra, setChaveCompra] = useState('')
  const [natureza, setNatureza] = useState('Devolução de compra')
  // Texto livre do operador p/ as Informações Complementares (vai na DANFE, junto com a referência à nota de origem).
  const [obsUsuario, setObsUsuario] = useState('')
  // Emitente da nota de compra (resolve o destinatário quando a nota de entrada não tem fornecedor cadastrado).
  const [emitenteNota, setEmitenteNota] = useState<EmitenteNota | null>(null)
  const [itens, setItens] = useState<ItemDevol[]>([])
  const [produtoBusca, setProdutoBusca] = useState('')
  // devolucao-icms-espelho: CSOSN da devolucao (default da config da empresa, editavel) e o mapa de
  // tributos da nota de compra original por produto (pre-preenchimento espelhado).
  const [csosnDevol, setCsosnDevol] = useState('900')
  const [tributosMap, setTributosMap] = useState<Record<string, { base?: number; aliquota?: number }>>({})
  // Lei Kandir: o FRETE entra na base do ICMS. A devolução precisa declarar frete/seguro/outras/desconto
  // (pré-preenchidos da nota de compra, editáveis) para o TOTAL bater com a base do ICMS.
  const [frete, setFrete] = useState(0)
  const [seguro, setSeguro] = useState(0)
  const [outras, setOutras] = useState(0)
  const [descontoNota, setDescontoNota] = useState(0)
  const [modalidadeFrete, setModalidadeFrete] = useState<number>(9)
  // #5722 · grupo de transporte (opcional). Em branco = nota sai sem transportador/veículo (como hoje).
  const [transpNome, setTranspNome] = useState('')
  const [transpDoc, setTranspDoc] = useState('')   // CNPJ ou CPF (só dígitos no envio)
  const [transpIe, setTranspIe] = useState('')
  const [transpEndereco, setTranspEndereco] = useState('')
  const [transpMunicipio, setTranspMunicipio] = useState('')
  const [transpUf, setTranspUf] = useState('')
  const [veicPlaca, setVeicPlaca] = useState('')
  const [veicUf, setVeicUf] = useState('')
  const [veicRntc, setVeicRntc] = useState('')
  const [volQtd, setVolQtd] = useState('')
  const [volEspecie, setVolEspecie] = useState('')
  const [volPesoBruto, setVolPesoBruto] = useState('')
  const [volPesoLiquido, setVolPesoLiquido] = useState('')
  const [enviando, setEnviando] = useState(false)
  const [baixandoEspelho, setBaixandoEspelho] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [sucesso, setSucesso] = useState<{ numero: string; chave?: string; nfeId?: string } | null>(null)
  const [baixando, setBaixando] = useState<'pdf' | 'xml' | null>(null)
  const [processandoMsg, setProcessandoMsg] = useState<string | null>(null)

  useEffect(() => {
    const cid = resolveCompanyId()
    if (!cid) {
      setErroEmpresa('Selecione uma empresa específica no trocador da TopNav.')
      return
    }
    setCompanyId(cid)
  }, [])

  // devolucao-icms-espelho: CSOSN default da empresa (editavel na tela antes de emitir).
  useEffect(() => {
    if (!companyId) return
    let alive = true
    void supabase.from('erp_fiscal_provider_config').select('csosn_devolucao')
      .eq('company_id', companyId).eq('provider', 'focusnfe').eq('ativo', true).maybeSingle()
      .then(({ data }) => { if (alive && (data as { csosn_devolucao?: string } | null)?.csosn_devolucao) setCsosnDevol((data as { csosn_devolucao: string }).csosn_devolucao) })
    return () => { alive = false }
  }, [companyId])

  // #94/#142: prévia da observação que vai na nota ("Devolução referente à NF-e nº X … emitida em …").
  // Número/série/data vêm da nota recebida (mesma regra da rota que emite); sem ela, saem da própria chave.
  const [notaOrigem, setNotaOrigem] = useState<NotaOrigem | null>(null)
  const chaveObs = chaveCompra.replace(/\D/g, '')
  useEffect(() => {
    if (!companyId || chaveObs.length !== 44) { setNotaOrigem(null); return }
    let vivo = true
    void supabase.from('erp_nfe_recebidas').select('numero, serie, data_emissao')
      .eq('company_id', companyId).eq('chave_acesso', chaveObs).maybeSingle()
      .then(({ data }) => { if (vivo) setNotaOrigem((data as NotaOrigem | null) ?? null) })
    return () => { vivo = false }
  }, [companyId, chaveObs])

  // devolucao-icms-espelho: ao ter a chave (44 digitos), busca os tributos da nota de compra original
  // e monta o mapa por produto (base/aliquota do ICMS) para pre-preencher os itens.
  const chaveDig = chaveCompra.replace(/\D/g, '')
  useEffect(() => {
    if (!companyId || chaveDig.length !== 44) { setTributosMap({}); setEmitenteNota(null); return }
    let alive = true
    void supabase.rpc('fn_nfe_devolucao_tributos', { p_company_id: companyId, p_chave: chaveDig })
      .then(({ data }) => {
        if (!alive) return
        const r = data as { ok?: boolean; emitente?: EmitenteNota | null; itens?: Array<{ produto_id: string | null; codigo_produto: string | null; icms?: { base?: number; aliquota?: number } | null }> } | null
        if (!r?.ok) { setTributosMap({}); setEmitenteNota(null); return }
        const m: Record<string, { base?: number; aliquota?: number }> = {}
        for (const it of r.itens ?? []) {
          const icms = it.icms ?? undefined
          if (it.produto_id) m[it.produto_id] = { base: icms?.base ?? undefined, aliquota: icms?.aliquota ?? undefined }
        }
        setTributosMap(m)
        // Destinatário pelo emitente da nota: quando a nota de entrada não trouxe fornecedor_id, e existe um
        // fornecedor cadastrado de mesmo CNPJ, vincula a ele (sem sobrescrever uma escolha já feita na tela).
        const emit = r.emitente ?? null
        setEmitenteNota(emit)
        if (emit?.fornecedor_id_match) setFornecedorId((prev) => prev || String(emit.fornecedor_id_match))
      })
    return () => { alive = false }
  }, [companyId, chaveDig])

  // Pre-preenche o ICMS dos itens que ainda nao tem, quando o mapa de tributos chega (nao sobrescreve
  // o que o operador ja editou).
  useEffect(() => {
    if (Object.keys(tributosMap).length === 0) return
    setItens((arr) => arr.map((it) => {
      if (it.icmsBase != null || it.icmsAliquota != null) return it
      const t = tributosMap[it.produtoId]
      return t ? { ...it, icmsBase: t.base, icmsAliquota: t.aliquota } : it
    }))
  }, [tributosMap])

  useEffect(() => {
    if (!companyId) return
    void (async () => {
      const [f, p] = await Promise.all([
        supabase
          .from('erp_fornecedores')
          .select('id, razao_social, nome_fantasia, cnpj_cpf, cpf_cnpj')
          .eq('company_id', companyId)
          .eq('ativo', true)
          .order('razao_social')
          .limit(500),
        supabase
          .from('erp_produtos')
          .select('id, codigo, nome, preco_venda')
          .eq('company_id', companyId)
          .eq('ativo', true)
          .order('nome')
          .limit(500),
      ])
      setFornecedores((f.data ?? []) as Fornecedor[])
      setProdutos((p.data ?? []) as Produto[])
    })()
  }, [companyId])

  // Pré-preenche a partir de uma NF-e recebida (?recebida_id=): fornecedor + chave de origem + itens.
  // Só itens com produto vinculado entram (emissão precisa de produtoId). Itens sem produto ou nota
  // ainda sem XML (resumo) são avisados — o operador completa manualmente pelo buscador de produtos.
  useEffect(() => {
    if (!companyId || !recebidaId) return
    void (async () => {
      const { data: rec } = await supabase
        .from('erp_nfe_recebidas')
        .select('id, chave_acesso, fornecedor_id, valor_frete, valor_seguro, valor_outras, valor_desconto, frete_modalidade, transportadora, peso_bruto, volumes_qtd')
        .eq('id', recebidaId)
        .eq('company_id', companyId)
        .maybeSingle()
      if (!rec) { setPrefillMsg('Nota recebida não encontrada para pré-preencher.'); return }
      // #5722 · pré-preenche transportador/volumes da nota de compra quando existirem (editável antes de emitir)
      if ((rec as { transportadora?: string | null }).transportadora) setTranspNome(String((rec as { transportadora?: string | null }).transportadora))
      if ((rec as { peso_bruto?: number | null }).peso_bruto != null) setVolPesoBruto(String((rec as { peso_bruto?: number | null }).peso_bruto))
      if ((rec as { volumes_qtd?: number | null }).volumes_qtd != null) setVolQtd(String((rec as { volumes_qtd?: number | null }).volumes_qtd))
      if (rec.chave_acesso) setChaveCompra(maskChave(String(rec.chave_acesso)))
      if (rec.fornecedor_id) setFornecedorId(String(rec.fornecedor_id))
      // pré-preenche os valores que compõem o total (o operador confere/edita antes de emitir)
      setFrete(Number(rec.valor_frete ?? 0))
      setSeguro(Number(rec.valor_seguro ?? 0))
      setOutras(Number(rec.valor_outras ?? 0))
      setDescontoNota(Number(rec.valor_desconto ?? 0))
      // modalidade da nota (0 CIF · 1 FOB · …); se a nota veio sem, mas há frete, assume CIF (0) — senão sem frete (9)
      setModalidadeFrete(rec.frete_modalidade != null ? Number(rec.frete_modalidade) : (Number(rec.valor_frete ?? 0) > 0 ? 0 : 9))

      const { data: its } = await supabase
        .from('erp_nfe_recebidas_itens')
        .select('produto_id, codigo_produto, descricao, quantidade, valor_unitario')
        .eq('nfe_recebida_id', recebidaId)
        .order('numero_item')
      const linhas = its ?? []
      const mapeados = linhas
        .filter((i) => i.produto_id)
        .map((i) => ({
          produtoId: i.produto_id as string,
          produtoLabel: `${i.codigo_produto ? `[${i.codigo_produto}] ` : ''}${i.descricao ?? 'Item'}`,
          quantidade: Number(i.quantidade ?? 1),
          valorUnitarioOverride: Number(i.valor_unitario ?? 0),
          cfopOverride: '5202',
        }))
      if (mapeados.length > 0) setItens(mapeados)

      const semProduto = linhas.length - mapeados.length
      if (linhas.length === 0) {
        setPrefillMsg('Esta nota ainda não tem itens detalhados (XML não aplicado). Busque o XML em Documentos Recebidos, ou adicione os produtos manualmente abaixo. Fornecedor e chave já foram preenchidos.')
      } else if (semProduto > 0) {
        setPrefillMsg(`${semProduto} item(ns) da nota sem produto vinculado ficaram de fora — adicione manualmente se precisar devolvê-los.`)
      } else {
        setPrefillMsg(null)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, recebidaId])

  function adicionarItem(prod: Produto) {
    const t = tributosMap[prod.id]   // ICMS espelhado da nota original, se houver
    setItens((arr) => [
      ...arr,
      {
        produtoId: prod.id,
        produtoLabel: `${prod.codigo ? `[${prod.codigo}] ` : ''}${prod.nome}`,
        quantidade: 1,
        valorUnitarioOverride: prod.preco_venda ?? 0,
        cfopOverride: '5202',
        icmsBase: t?.base,
        icmsAliquota: t?.aliquota,
      },
    ])
    setProdutoBusca('')
  }

  function atualizarItem(idx: number, patch: Partial<ItemDevol>) {
    setItens((arr) => arr.map((it, i) => (i === idx ? { ...it, ...patch } : it)))
  }

  function removerItem(idx: number) {
    setItens((arr) => arr.filter((_, i) => i !== idx))
  }

  const produtosFiltrados = produtoBusca.trim().length > 0
    ? produtos.filter((p) =>
        p.nome.toLowerCase().includes(produtoBusca.toLowerCase()) ||
        (p.codigo ?? '').toLowerCase().includes(produtoBusca.toLowerCase())
      ).slice(0, 20)
    : []

  const totalItens = itens.reduce((s, it) => s + (it.valorUnitarioOverride ?? 0) * it.quantidade, 0)
  // total da nota = produtos + frete + seguro + outras − desconto (tem que bater com a base do ICMS)
  const totalNota = Number((totalItens + frete + seguro + outras - descontoNota).toFixed(2))
  // base total do ICMS informada nos itens (para o operador ver se BATE com o total)
  const baseIcmsTotal = Number(itens.reduce((s, it) => s + (it.icmsBase != null ? Number(it.icmsBase) : 0), 0).toFixed(2))
  const chaveLimpa = chaveCompra.replace(/\D/g, '')
  // Destinatário: um fornecedor escolhido OU os dados do emitente da nota (quando não há fornecedor cadastrado).
  const temDestinatario = !!fornecedorId || !!(emitenteNota?.cnpj)
  const podeEnviar = !!companyId && temDestinatario && chaveLimpa.length === 44 && itens.length > 0 && !enviando
  // Prévia FINAL do que vai nas Informações Complementares (texto do operador + referência à nota de origem).
  const obsPreview = chaveLimpa.length === 44 ? combinarObsDevolucao(obsUsuario, chaveLimpa, notaOrigem) : ''

  // Corpo compartilhado entre EMITIR e a PRÉVIA/ESPELHO: os dois montam a MESMA nota; o espelho só
  // acrescenta apenasPrevia=true (o servidor monta e devolve o resumo sem transmitir nem numerar).
  function corpoDevolucao() {
    return {
      companyId,
      // Opcional: sem fornecedor, o servidor resolve o destinatário pelo emitente da nota (CNPJ/razão/IE/UF).
      fornecedorId: fornecedorId || undefined,
      // Texto livre do operador p/ as Informações Complementares (o servidor acrescenta a referência à origem).
      observacoesUsuario: obsUsuario.trim() || undefined,
      chaveCompra: chaveLimpa,
      naturezaOperacao: natureza,
      csosnIcms: csosnDevol.trim() || '900',
      // Lei Kandir: frete/seguro/outras/desconto compõem o total e a base do ICMS.
      frete, seguro, outrasDespesas: outras, desconto: descontoNota, modalidadeFrete,
      itens: itens.map((it) => {
        const base = it.icmsBase != null ? Number(it.icmsBase) : undefined
        const aliq = it.icmsAliquota != null ? Number(it.icmsAliquota) : undefined
        // valor = base × aliq/100 (espelho); so manda o grupo ICMS quando ha base a devolver.
        const valor = base != null && aliq != null ? Math.round(base * aliq) / 100 : undefined
        return {
          produtoId: it.produtoId,
          quantidade: Number(it.quantidade),
          valorUnitarioOverride: Number(it.valorUnitarioOverride ?? 0),
          cfopOverride: it.cfopOverride.trim() || '5202',
          ...(base != null ? { icmsOverride: { base, aliquota: aliq, valor } } : {}),
        }
      }),
      // #5722 · grupo de transporte — só vai quando algo foi preenchido (a rota revalida CNPJ/CPF/placa/UF).
      ...(() => {
        const docDig = transpDoc.replace(/\D/g, '')
        const temTransp = !!(transpNome.trim() || docDig || transpIe.trim() || transpEndereco.trim() || transpMunicipio.trim() || transpUf.trim())
        const placa = veicPlaca.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
        const temVeic = !!(placa || veicUf.trim() || veicRntc.trim())
        const vol: Record<string, unknown> = {
          ...(volQtd.trim() ? { quantidade: Number(volQtd) } : {}),
          ...(volEspecie.trim() ? { especie: volEspecie.trim() } : {}),
          ...(volPesoBruto.trim() ? { pesoBruto: Number(volPesoBruto.replace(',', '.')) } : {}),
          ...(volPesoLiquido.trim() ? { pesoLiquido: Number(volPesoLiquido.replace(',', '.')) } : {}),
        }
        const t: Record<string, unknown> = {}
        if (temTransp) t.transportador = {
          nome: transpNome.trim() || undefined,
          ...(docDig.length === 14 ? { cnpj: docDig } : docDig.length === 11 ? { cpf: docDig } : {}),
          inscricaoEstadual: transpIe.trim() || undefined,
          endereco: transpEndereco.trim() || undefined,
          municipio: transpMunicipio.trim() || undefined,
          uf: transpUf.trim().toUpperCase() || undefined,
        }
        if (temVeic) t.veiculo = { placa, uf: veicUf.trim().toUpperCase() || undefined, rntc: veicRntc.trim() || undefined }
        if (Object.keys(vol).length) t.volumes = [vol]
        return Object.keys(t).length ? { transporte: t } : {}
      })(),
    }
  }

  // #9724 (decisão B) · baixa o PDF da nota MONTADA marcada "PRÉVIA — SEM VALOR FISCAL".
  // apenasPrevia=true: o servidor monta a nota e devolve o resumo sem transmitir nem numerar.
  async function baixarEspelho() {
    if (!podeEnviar) return
    setBaixandoEspelho(true); setErro(null)
    try {
      const resp = await authFetch('/api/fiscal/nfe/devolucao', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...corpoDevolucao(), apenasPrevia: true }),
      })
      const json = await resp.json()
      if (!resp.ok || json?.ok === false || !json?.previa?.nota) {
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
    if (!podeEnviar) return
    if (!confirm(`EMITIR NF-e de devolução para ${itens.length} item(ns)?\n\nCFOP / CST devem espelhar a entrada (validar com contador antes de produção).`)) return
    setEnviando(true); setErro(null); setSucesso(null); setProcessandoMsg(null)
    try {
      const resp = await authFetch('/api/fiscal/nfe/devolucao', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(corpoDevolucao()),
      })
      const json = await resp.json()

      // A Focus é ASSÍNCRONA: no envio ela costuma devolver 'processando' (a SEFAZ ainda não
      // autorizou/rejeitou). Isso NÃO é falha — consultamos o resultado final e mostramos o
      // motivo real. Antes, 'processando' virava "Falha ao emitir devolução" e o motivo (que
      // chega segundos depois pelo webhook) nunca aparecia na tela.
      if (resp.ok && json?.processando && json?.nfeId) {
        setProcessandoMsg(json?.mensagem ?? 'NF-e enviada — processando na SEFAZ…')
        await aguardarResultado(String(json.nfeId))
        setEnviando(false)
        return
      }
      if (!resp.ok || json?.ok === false) {
        // Sempre com motivo — nunca um "Falha" seco. Mostra o que a SEFAZ/Focus devolveu.
        setErro(
          json?.mensagem
            ?? json?.motivoRejeicao
            ?? (json?.status ? `Devolução ${json.status} (SEFAZ não informou o motivo)` : 'Falha ao emitir devolução')
        )
        setEnviando(false)
        return
      }
      setSucesso({ numero: String(json.numero ?? '?'), chave: json.chave, nfeId: json.nfeId ? String(json.nfeId) : undefined })
      setEnviando(false)
      alert(`EMITIU NF-e de devolução de compra nº ${json.numero}.`)
    } catch (e) {
      setErro((e as Error)?.message ?? 'Erro ao emitir')
      setEnviando(false)
    }
  }

  // Consulta o resultado final de uma NF-e que voltou 'processando'. A Focus autoriza/rejeita de
  // forma assíncrona; o webhook grava status + motivo em erp_nfe_emitidas segundos depois. Aqui
  // fazemos poll do próprio registro (RLS por empresa) e surfamos autorização OU o motivo da SEFAZ.
  async function aguardarResultado(nfeId: string) {
    for (let tentativa = 0; tentativa < 12; tentativa++) {
      await new Promise((r) => setTimeout(r, 2500))
      const { data } = await supabase
        .from('erp_nfe_emitidas')
        .select('status, motivo_rejeicao, numero, chave')
        .eq('id', nfeId)
        .maybeSingle()
      const st = (data?.status as string | undefined) ?? undefined
      if (st === 'autorizada') {
        setProcessandoMsg(null)
        setSucesso({ numero: String(data?.numero ?? '?'), chave: (data?.chave as string | null) ?? undefined, nfeId })
        alert(`EMITIU NF-e de devolução de compra nº ${data?.numero ?? '?'}.`)
        return
      }
      if (st === 'rejeitada' || st === 'denegada') {
        setProcessandoMsg(null)
        setErro((data?.motivo_rejeicao as string | null) ?? `Devolução ${st} pela SEFAZ (sem motivo informado)`)
        return
      }
    }
    // Ainda processando após ~30s: deixa claro que NÃO falhou, só está demorando.
    setProcessandoMsg('A SEFAZ ainda está processando. Atualize a página em instantes para ver a autorização ou o motivo da rejeição (a nota fica na lista de NF-e emitidas).')
  }

  // #4050 (Gean): baixar o DANFE/XML da devolução recém-emitida na própria tela (antes era preciso ir em NF-e emitidas).
  // Mesmo caminho da lista: arquivo guardado no storage; se ainda não foi guardado (a cópia chega minutos depois da
  // autorização), usa o link do provedor gravado na nota.
  async function baixarEmitida(tipo: 'pdf' | 'xml') {
    if (!sucesso?.nfeId) return
    setBaixando(tipo)
    try {
      const { data: nota } = await supabase
        .from('erp_nfe_emitidas')
        .select('numero, data_emissao, destinatario_razao_social, danfe_url, xml_url')
        .eq('id', sucesso.nfeId)
        .maybeSingle()
      const nome = nomeArquivoNota({
        razao: (nota?.destinatario_razao_social as string | null) ?? null,
        numero: (nota?.numero as string | null) ?? sucesso.numero,
        emissao: (nota?.data_emissao as string | null) ?? new Date(),
        ext: tipo,
      })
      const { data } = await supabase.rpc('fn_fiscal_get_storage_url', { p_tabela: 'nfe', p_doc_id: sucesso.nfeId, p_tipo: tipo })
      const arq = (data ?? {}) as { ok?: boolean; storage_path?: string; bucket?: string }
      if (arq.ok && arq.storage_path) {
        const signed = await supabase.storage.from(arq.bucket ?? 'fiscal-xmls').createSignedUrl(arq.storage_path, 3600, { download: nome })
        if (signed.data?.signedUrl) { await baixarUrlComNome(signed.data.signedUrl, nome); return }
      }
      const direta = (tipo === 'pdf' ? nota?.danfe_url : nota?.xml_url) as string | null | undefined
      if (direta) { await baixarUrlComNome(direta, nome); return }
      alert(`O ${tipo === 'pdf' ? 'DANFE' : 'XML'} ainda está sendo gerado pela SEFAZ. Tente de novo em instantes (a nota também fica em NF-e emitidas).`)
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Erro ao baixar')
    } finally {
      setBaixando(null)
    }
  }

  function resetar() {
    setFornecedorId(''); setChaveCompra(''); setNatureza('Devolução de compra')
    setItens([]); setProdutoBusca(''); setErro(null); setSucesso(null); setPrefillMsg(null)
    setObsUsuario(''); setEmitenteNota(null)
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
        <Link href="/dashboard/fiscal/nfe" className="text-[#3D2314]/65 hover:text-[#3D2314] flex items-center gap-1.5 text-[12.5px]">
          <ArrowLeft size={14} /> NF-e
        </Link>
        <span className="text-[#3D2314]/30">/</span>
        <h1 className="text-[18px] font-semibold text-[#3D2314] flex items-center gap-1.5">
          <RotateCcw size={16} /> Devolução de compra
        </h1>
      </div>

      <div className="mb-4 p-3 bg-[#FBF3E0] border border-[#C8941A]/40 rounded-lg text-[11.5px] text-[#3D2314]/85 leading-snug">
        <strong>Atenção (Pilar 1):</strong> a devolução espelha a NF-e de compra. Ao colar a chave, <strong>base e alíquota do ICMS são pré-preenchidas por item</strong> a partir da nota original (editáveis abaixo) — é o que devolve o crédito ao fornecedor. CFOP sugerido: <strong>5202</strong> (dentro do estado) / <strong>6202</strong> (fora); ICMS-ST use <strong>5411/6411</strong>. O <strong>CSOSN</strong> vem do cadastro da empresa (900 = informa o ICMS). Confira os valores com o contador antes de emitir.
      </div>

      {prefillMsg && (
        <div className="mb-4 p-3 bg-[#EAF1FB] border border-[#2C5AA0]/30 rounded-lg text-[12px] text-[#2C5AA0] flex items-start gap-2">
          <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
          <span>{prefillMsg}</span>
        </div>
      )}

      {sucesso && (
        <div className="mb-4 p-3 bg-[#E7F4EC] border border-[#1B873F]/40 rounded-lg text-[12.5px] text-[#1B873F]">
          ✓ EMITIU NF-e de devolução de compra nº <strong>{sucesso.numero}</strong>
          {sucesso.chave && <div className="font-mono text-[10.5px] mt-1 text-[#1B873F]/85 break-all">chave: {sucesso.chave}</div>}
          {sucesso.nfeId && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void baixarEmitida('pdf')} disabled={baixando !== null} data-testid="nfe-devol-baixar-pdf"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1B873F] text-white text-[12px] font-medium hover:bg-[#166F33] disabled:opacity-60">
                {baixando === 'pdf' ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />} Baixar DANFE (PDF)
              </button>
              <button type="button" onClick={() => void baixarEmitida('xml')} disabled={baixando !== null} data-testid="nfe-devol-baixar-xml"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#1B873F]/50 bg-white text-[#1B873F] text-[12px] font-medium hover:bg-[#F3FAF5] disabled:opacity-60">
                {baixando === 'xml' ? <Loader2 size={13} className="animate-spin" /> : <FileCode size={13} />} Baixar XML
              </button>
              <AjudaCampo chave="fiscal.nfe.devolucao.baixar" />
            </div>
          )}
        </div>
      )}

      {processandoMsg && (
        <div className="mb-4 p-3 bg-[#FBF3E0] border border-[#C8941A]/50 rounded-lg text-[12.5px] text-[#7A5A0B] flex items-start gap-2">
          <Loader2 size={14} className="animate-spin flex-shrink-0 mt-0.5" />
          <span>{processandoMsg}</span>
        </div>
      )}

      <div className="bg-white border border-[#3D2314]/10 rounded-xl p-4 sm:p-5 mb-4">
        <h2 className="text-[12.5px] font-semibold text-[#3D2314] mb-3">Dados da devolução</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] text-[#3D2314]/70 mb-1">Fornecedor (destinatário) *</label>
            <select
              value={fornecedorId}
              data-testid="nfe-devol-fornecedor"
              onChange={(e) => setFornecedorId(e.target.value)}
              className="w-full px-3 py-2 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]"
            >
              <option value="">Selecione...</option>
              {fornecedores.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.razao_social ?? f.nome_fantasia ?? f.id} {f.cnpj_cpf || f.cpf_cnpj ? `· ${f.cnpj_cpf ?? f.cpf_cnpj}` : ''}
                </option>
              ))}
            </select>
            {/* Destinatário pelo emitente da nota: quando a nota de entrada não está vinculada a um fornecedor
                cadastrado, a devolução usa os dados do emitente da própria nota. Se já há fornecedor (escolhido ou
                casado por CNPJ), este aviso não aparece. */}
            {!fornecedorId && emitenteNota?.cnpj && (
              <div className="mt-2 text-[11px] text-[#2C5AA0] bg-[#EAF1FB] border border-[#2C5AA0]/30 rounded-lg px-3 py-2 flex items-start gap-1.5">
                <AlertCircle size={13} className="flex-shrink-0 mt-0.5" />
                <span data-testid="nfe-devol-destinatario-emitente">
                  Sem fornecedor cadastrado para esta nota. A devolução vai para o <strong>emitente da nota</strong>:{' '}
                  <strong>{emitenteNota.razao ?? '—'}</strong>
                  {emitenteNota.cnpj ? ` · CNPJ ${emitenteNota.cnpj}` : ''}
                  {emitenteNota.ie ? ` · IE ${emitenteNota.ie}` : ''}
                  {emitenteNota.uf ? ` · ${emitenteNota.uf}` : ''}. Nenhum cadastro é criado automaticamente — você
                  pode escolher um fornecedor acima se preferir.
                </span>
                <AjudaCampo chave="fiscal.nfe.devolucao.destinatario_emitente" />
              </div>
            )}
          </div>

          <div>
            <label className="block text-[11px] text-[#3D2314]/70 mb-1">Natureza da operação</label>
            <input
              type="text"
              value={natureza}
              onChange={(e) => setNatureza(e.target.value)}
              className="w-full px-3 py-2 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]"
            />
          </div>

          <div>
            <label className="block text-[11px] text-[#3D2314]/70 mb-1">CSOSN da devolução (ICMS)</label>
            <input
              type="text"
              value={csosnDevol}
              onChange={(e) => setCsosnDevol(e.target.value.replace(/\D/g, '').slice(0, 3))}
              className="w-full px-3 py-2 text-[13px] font-mono border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]"
            />
            <div className="text-[10.5px] mt-1 text-[#3D2314]/55">Padrão da empresa. <strong>900</strong> = informa o ICMS a devolver (Simples). Confirme com o contador.</div>
          </div>

          {/* Lei Kandir: o frete entra na base do ICMS → a devolução precisa declarar estes valores para o
              total bater com a base. Pré-preenchidos da nota de compra, editáveis. */}
          <div className="sm:col-span-2 rounded-lg border border-[#C8941A]/30 bg-[#FBF4E4] p-3">
            <div className="text-[11px] font-semibold text-[#3D2314] mb-2">Valores que compõem o total <span className="font-normal text-[#3D2314]/60">(o frete entra na base do ICMS — Lei Kandir)</span></div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              <label className="block text-[10.5px] text-[#3D2314]/70">Frete
                <input type="number" step="0.01" min="0" value={frete} onChange={(e) => setFrete(Number(e.target.value) || 0)} className="w-full mt-1 px-2 py-1.5 text-[13px] text-right tabular-nums border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70">Seguro
                <input type="number" step="0.01" min="0" value={seguro} onChange={(e) => setSeguro(Number(e.target.value) || 0)} className="w-full mt-1 px-2 py-1.5 text-[13px] text-right tabular-nums border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70">Outras desp.
                <input type="number" step="0.01" min="0" value={outras} onChange={(e) => setOutras(Number(e.target.value) || 0)} className="w-full mt-1 px-2 py-1.5 text-[13px] text-right tabular-nums border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70">Desconto
                <input type="number" step="0.01" min="0" value={descontoNota} onChange={(e) => setDescontoNota(Number(e.target.value) || 0)} className="w-full mt-1 px-2 py-1.5 text-[13px] text-right tabular-nums border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70">Modalidade frete
                <select value={modalidadeFrete} onChange={(e) => setModalidadeFrete(Number(e.target.value))} className="w-full mt-1 px-2 py-1.5 text-[12px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]">
                  <option value={0}>0 · CIF (emitente)</option>
                  <option value={1}>1 · FOB (destinatário)</option>
                  <option value={2}>2 · terceiros</option>
                  <option value={3}>3 · próprio (remetente)</option>
                  <option value={4}>4 · próprio (destinatário)</option>
                  <option value={9}>9 · sem frete</option>
                </select>
              </label>
            </div>
            <div className="text-[11px] mt-2 text-[#3D2314]/75">
              Total da devolução: <strong className="tabular-nums">{fmtBRL(totalNota)}</strong> = produtos {fmtBRL(totalItens)} + frete {fmtBRL(frete)} + seguro {fmtBRL(seguro)} + outras {fmtBRL(outras)} − desconto {fmtBRL(descontoNota)}.
              {baseIcmsTotal > 0 && (
                <span className={Math.abs(baseIcmsTotal - totalNota) <= 0.01 ? 'text-[#166534] font-semibold' : 'text-[#B42318] font-semibold'}>
                  {' '}· Base ICMS informada: {fmtBRL(baseIcmsTotal)} — {Math.abs(baseIcmsTotal - totalNota) <= 0.01 ? 'bate ✓' : 'NÃO bate com o total ✗'}
                </span>
              )}
            </div>
          </div>

          {/* #5722 · grupo de transporte (opcional). Pré-preenchido da nota de compra quando houver; em branco a
              nota sai sem transportador/veículo (como hoje). A modalidade do frete está no bloco acima. */}
          <div className="sm:col-span-2 rounded-lg border border-[#3D2314]/15 bg-[#FAF7F2] p-3">
            <div className="text-[11px] font-semibold text-[#3D2314] mb-1 flex items-center gap-1.5">
              Transportador e veículo (opcional) <AjudaCampo chave="fiscal.nfe.devolucao.transporte" />
            </div>
            <p className="text-[10.5px] text-[#3D2314]/55 mb-2">Preencha só se a devolução tem transporte. CNPJ OU CPF (nunca os dois); placa sem hífen (7 caracteres); UF com 2 letras.</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <label className="block text-[10.5px] text-[#3D2314]/70 sm:col-span-2">Nome / razão social <AjudaCampo chave="fiscal.nfe.devolucao.transp_nome" />
                <input type="text" value={transpNome} maxLength={60} onChange={(e) => setTranspNome(e.target.value)} className="w-full mt-1 px-2 py-1.5 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70">CNPJ ou CPF <AjudaCampo chave="fiscal.nfe.devolucao.transp_doc" />
                <input type="text" inputMode="numeric" value={transpDoc} onChange={(e) => setTranspDoc(e.target.value.replace(/\D/g, '').slice(0, 14))} placeholder="só números" className="w-full mt-1 px-2 py-1.5 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70">Inscrição estadual <AjudaCampo chave="fiscal.nfe.devolucao.transp_ie" />
                <input type="text" value={transpIe} maxLength={14} onChange={(e) => setTranspIe(e.target.value)} className="w-full mt-1 px-2 py-1.5 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70 sm:col-span-2">Endereço <AjudaCampo chave="fiscal.nfe.devolucao.transp_endereco" />
                <input type="text" value={transpEndereco} maxLength={60} onChange={(e) => setTranspEndereco(e.target.value)} className="w-full mt-1 px-2 py-1.5 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70">Município <AjudaCampo chave="fiscal.nfe.devolucao.transp_municipio" />
                <input type="text" value={transpMunicipio} maxLength={60} onChange={(e) => setTranspMunicipio(e.target.value)} className="w-full mt-1 px-2 py-1.5 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70">UF transportador <AjudaCampo chave="fiscal.nfe.devolucao.transp_uf" />
                <input type="text" value={transpUf} maxLength={2} onChange={(e) => setTranspUf(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} className="w-full mt-1 px-2 py-1.5 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70">Placa do veículo <AjudaCampo chave="fiscal.nfe.devolucao.veic_placa" />
                <input type="text" value={veicPlaca} maxLength={8} onChange={(e) => setVeicPlaca(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="sem hífen" className="w-full mt-1 px-2 py-1.5 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70">UF da placa <AjudaCampo chave="fiscal.nfe.devolucao.veic_uf" />
                <input type="text" value={veicUf} maxLength={2} onChange={(e) => setVeicUf(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} className="w-full mt-1 px-2 py-1.5 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70">RNTC <AjudaCampo chave="fiscal.nfe.devolucao.veic_rntc" />
                <input type="text" value={veicRntc} maxLength={20} onChange={(e) => setVeicRntc(e.target.value)} className="w-full mt-1 px-2 py-1.5 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70">Volumes (qtd) <AjudaCampo chave="fiscal.nfe.devolucao.vol_qtd" />
                <input type="text" inputMode="numeric" value={volQtd} onChange={(e) => setVolQtd(e.target.value.replace(/\D/g, ''))} className="w-full mt-1 px-2 py-1.5 text-[13px] text-right tabular-nums border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70">Espécie <AjudaCampo chave="fiscal.nfe.devolucao.vol_especie" />
                <input type="text" value={volEspecie} maxLength={60} onChange={(e) => setVolEspecie(e.target.value)} placeholder="ex.: caixa" className="w-full mt-1 px-2 py-1.5 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70">Peso bruto (kg) <AjudaCampo chave="fiscal.nfe.devolucao.vol_peso_bruto" />
                <input type="text" inputMode="decimal" value={volPesoBruto} onChange={(e) => setVolPesoBruto(e.target.value)} placeholder="0,000" className="w-full mt-1 px-2 py-1.5 text-[13px] text-right tabular-nums border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
              <label className="block text-[10.5px] text-[#3D2314]/70">Peso líquido (kg) <AjudaCampo chave="fiscal.nfe.devolucao.vol_peso_liquido" />
                <input type="text" inputMode="decimal" value={volPesoLiquido} onChange={(e) => setVolPesoLiquido(e.target.value)} placeholder="0,000" className="w-full mt-1 px-2 py-1.5 text-[13px] text-right tabular-nums border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]" />
              </label>
            </div>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-[11px] text-[#3D2314]/70 mb-1">
              Chave da NF-e de compra (44 dígitos) *
            </label>
            <input
              type="text"
              value={chaveCompra}
              onChange={(e) => setChaveCompra(maskChave(e.target.value))}
              data-testid="nfe-devol-chave"
              placeholder="00000000000000000000000000000000000000000000"
              className="w-full px-3 py-2 text-[13px] font-mono border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]"
            />
            <div className="text-[10.5px] mt-1 text-right">
              <span className={chaveLimpa.length === 44 ? 'text-[#1B873F]' : 'text-[#A32D2D]'}>
                {chaveLimpa.length}/44
              </span>
            </div>
          </div>

          {/* Informações complementares: texto livre do operador. O que você escreve é preservado; a referência à
              nota de origem (número/série/data/chave) é acrescentada automaticamente, sem repetir. */}
          <div className="sm:col-span-2">
            <label className="block text-[11px] text-[#3D2314]/70">
              <span className="mb-1 flex items-center gap-1.5">
                Informações complementares (observações)
                <AjudaCampo chave="fiscal.nfe.devolucao.observacoes" />
              </span>
              <textarea
                value={obsUsuario}
                onChange={(e) => setObsUsuario(e.target.value)}
                data-testid="nfe-devol-obs-usuario"
                rows={2}
                maxLength={5000}
                placeholder="Opcional. Ex.: motivo da devolução. A referência à nota de origem é adicionada sozinha."
                className="w-full mt-1 px-3 py-2 text-[13px] text-[#3D2314] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A] resize-y"
              />
            </label>
            {chaveLimpa.length === 44 && (
              <div className="mt-2 text-[11.5px] text-[#3D2314]/80 bg-[#FAF7F2] border border-[#3D2314]/10 rounded-lg px-3 py-2">
                <span className="font-semibold text-[#3D2314]">Vai nas observações da nota: </span>
                <span data-testid="nfe-devol-obs">{obsPreview}</span>
                <span className="block text-[10px] text-[#3D2314]/50 mt-1">Os avisos fiscais obrigatórios (ex.: Simples Nacional) são acrescentados automaticamente ao emitir.</span>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="bg-white border border-[#3D2314]/10 rounded-xl p-4 sm:p-5 mb-4">
        <h2 className="text-[12.5px] font-semibold text-[#3D2314] mb-3">Itens a devolver</h2>

        <div className="relative mb-3">
          <input
            type="text"
            value={produtoBusca}
            onChange={(e) => setProdutoBusca(e.target.value)}
            placeholder="Buscar produto por nome ou código..."
            className="w-full px-3 py-2 text-[13px] border border-[#3D2314]/20 rounded-lg focus:outline-none focus:border-[#C8941A]"
          />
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
          <div className="text-center py-6 text-[12px] text-[#3D2314]/55">
            Busque um produto acima para adicionar.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-[#FAF7F2]">
                <tr>
                  <th className="px-2 py-1.5 text-left text-[10.5px] text-[#3D2314]/65 uppercase tracking-wide">Produto</th>
                  <th className="px-2 py-1.5 text-right text-[10.5px] text-[#3D2314]/65 uppercase tracking-wide">Qtd</th>
                  <th className="px-2 py-1.5 text-right text-[10.5px] text-[#3D2314]/65 uppercase tracking-wide">Vlr Unit (R$)</th>
                  <th className="px-2 py-1.5 text-left text-[10.5px] text-[#3D2314]/65 uppercase tracking-wide">CFOP</th>
                  <th className="px-2 py-1.5 text-right text-[10.5px] text-[#3D2314]/65 uppercase tracking-wide" title="Base de cálculo do ICMS (espelho da entrada)">Base ICMS</th>
                  <th className="px-2 py-1.5 text-right text-[10.5px] text-[#3D2314]/65 uppercase tracking-wide" title="Alíquota do ICMS (%)">ICMS %</th>
                  <th className="px-2 py-1.5 text-right text-[10.5px] text-[#3D2314]/65 uppercase tracking-wide">Subtotal</th>
                  <th className="px-2 py-1.5"></th>
                </tr>
              </thead>
              <tbody>
                {itens.map((it, idx) => {
                  const subtotal = (it.valorUnitarioOverride ?? 0) * it.quantidade
                  return (
                    <tr key={idx} className="border-t border-[#3D2314]/5">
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
                          type="number" min="0" step="0.01"
                          value={it.valorUnitarioOverride ?? 0}
                          onChange={(e) => atualizarItem(idx, { valorUnitarioOverride: Number(e.target.value) })}
                          className="w-24 px-2 py-1 text-right text-[12px] border border-[#3D2314]/15 rounded"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="text"
                          value={it.cfopOverride}
                          onChange={(e) => atualizarItem(idx, { cfopOverride: e.target.value.replace(/\D/g, '').slice(0, 4) })}
                          className="w-16 px-2 py-1 text-[12px] font-mono border border-[#3D2314]/15 rounded"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <input
                          type="number" min="0" step="0.01"
                          value={it.icmsBase ?? ''}
                          placeholder="—"
                          onChange={(e) => atualizarItem(idx, { icmsBase: e.target.value === '' ? undefined : Number(e.target.value) })}
                          className="w-24 px-2 py-1 text-right text-[12px] border border-[#3D2314]/15 rounded"
                          title="Base de cálculo do ICMS a devolver (espelho da nota de compra)"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <input
                          type="number" min="0" step="0.01"
                          value={it.icmsAliquota ?? ''}
                          placeholder="—"
                          onChange={(e) => atualizarItem(idx, { icmsAliquota: e.target.value === '' ? undefined : Number(e.target.value) })}
                          className="w-16 px-2 py-1 text-right text-[12px] border border-[#3D2314]/15 rounded"
                          title="Alíquota do ICMS (%)"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-[#3D2314]">{fmtBRL(subtotal)}</td>
                      <td className="px-2 py-1.5">
                        <button
                          type="button"
                          onClick={() => removerItem(idx)}
                          className="text-[#A32D2D] hover:bg-[#A32D2D]/10 p-1 rounded"
                          aria-label="Remover"
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-[#3D2314]/15 bg-[#FAF7F2]">
                  <td colSpan={6} className="px-2 py-2 text-right text-[#3D2314]/65 text-[11.5px] font-medium uppercase">Subtotal produtos</td>
                  <td className="px-2 py-2 text-right tabular-nums text-[#3D2314] font-semibold">{fmtBRL(totalItens)}</td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {erro && (
        <div className="mb-4 p-3 bg-[#FCEBEB] text-[#A32D2D] text-[12.5px] rounded-lg flex items-start gap-2">
          <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
          <span>{erro}</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2 justify-end">
        <button
          type="button"
          onClick={resetar}
          disabled={enviando}
          className="px-4 py-2 text-[12.5px] font-medium rounded-lg border border-[#3D2314]/20 text-[#3D2314] hover:bg-[#3D2314]/5 disabled:opacity-50"
        >
          Limpar
        </button>
        {/* #9724 (decisão B) · espelho/prévia em PDF — não transmite, não numera, não consome série */}
        <button
          type="button"
          onClick={() => void baixarEspelho()}
          disabled={!podeEnviar || baixandoEspelho}
          data-testid="nfe-devol-espelho"
          title="Baixa um PDF da devolução montada marcado como PRÉVIA — SEM VALOR FISCAL. Não transmite nem numera."
          className="px-5 py-2 text-[12.5px] font-semibold rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5 disabled:opacity-50 flex items-center gap-1.5"
        >
          {baixandoEspelho ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />}
          {baixandoEspelho ? 'Gerando…' : 'Baixar espelho (PDF)'}
        </button>
        <button
          type="button"
          onClick={emitir}
          disabled={!podeEnviar}
          data-testid="nfe-devol-emitir"
          className="px-5 py-2 text-[12.5px] font-semibold rounded-lg bg-[#C8941A] text-white hover:bg-[#A77A12] disabled:opacity-50 flex items-center gap-1.5"
        >
          {enviando ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
          {enviando ? 'Emitindo…' : 'Emitir devolução'}
        </button>
      </div>
    </div>
  )
}
