import type { NFeRequest, NFeProdutoItem } from './types'
import { nomeDestinatarioNFe } from './nomeDestinatarioNFe'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { FiscalError } from './errors'
import { enderecoComMunicipioOficial } from './municipioDestinatario'
import { montarItemVeiculo, montarItemVeiculoEntrada, type DadosVendaVeiculo, type ItemVeiculoMontado, type DadosEntradaVeiculo, type ItemVeiculoEntradaMontado } from './nfe-veiculo'
import { type CondicaoCreditoSN, aliquotaCreditoValida, csosnDoItem, observacoesComSimples, valorCreditoSN } from './creditoIcmsSimples'
import { dataBrasil } from './dataBrasil'
import { chavesAntecipacaoUnicas } from './rtcAntecipacao'   // RD-107 · grupo VD (NT 2025.002 v1.60)
import { kmTexto } from '../oficina/observacoesNfseOS'   // #PR B · "KM: <valor>" nas informações complementares da NF-e da OS
import { crtDoRegime, normalizarRegimeTributario } from './rtc-regime'
import { atividadeSimplesDoItem, deveInformarAtividadeSimples } from './rtcAtividadeSimples'   // RD-107 · NT 2026.005 (cAtivSN)
import { normalizarOpcaoPendenteSimples, tpRegimeIbsCbs } from './rtcTpRegimeIbsCbs'   // RD-107 · NT 2026.005 (tpRegimeIBSCBS)

// UFs válidas (27). Fora desta lista não é UF nacional confiável (exterior, texto sujo) → não deriva CFOP.
const UFS_BR = new Set([
  'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI',
  'RJ','RN','RS','RO','RR','SC','SP','SE','TO',
])

// Emitente estrangeiro: pais preenchido e diferente de Brasil. Estrangeira não emite NF-e modelo 55 (não
// tem UF fiscal nacional) — a guarda de uf_fiscal a isenta, e o CFOP não é derivado.
function emitenteEstrangeiro(pais?: string | null): boolean {
  const p = (pais ?? '').trim()
  return p !== '' && !/^(brasil|brazil|br)$/i.test(p)
}

// Deriva o 1º dígito do CFOP de saída pela relação UF emitente ↔ UF destinatário:
//  mesma UF → 5 (interna) · UFs diferentes (ambas nacionais) → 6 (interestadual). A família (3 últimos
// dígitos: 102, 202, 405…) é preservada; só o escopo geográfico muda. Só toca CFOP de saída 5xxx/6xxx e
// só quando AS DUAS UFs são nacionais confiáveis — senão devolve o CFOP do cadastro sem inventar
// (exterior 7xxx, entradas 1/2/3, ou UF ausente ficam intactos). Corrige o bug estrutural: o CFOP vinha
// fixo do cadastro (cfop_venda/cfopOverride) e venda/devolução p/ fora da UF do emitente rejeitava
// "CFOP de operacao interna e idDest <> 1" (KGF-SC → fornecedor PR, 10/09; ninguém viu pq as vendas eram locais).
function ajustarCfopEscopo(cfop: string, ufEmitente?: string, ufDestino?: string): string {
  const c = (cfop ?? '').replace(/\D/g, '')
  if (c.length !== 4) return cfop
  if (c[0] !== '5' && c[0] !== '6') return cfop
  const ud = (ufDestino ?? '').trim().toUpperCase()
  if (!ufEmitente || !ud || !UFS_BR.has(ud)) return cfop // sem UF confiável / exterior: não deriva
  const alvo = ufEmitente === ud ? '5' : '6'
  return alvo === c[0] ? cfop : alvo + c.slice(1)
}

export interface NFeBuilderItemInput {
  produtoId: string
  quantidade: number
  valorUnitarioOverride?: number
  descontoUnitario?: number
  // fiscal-devolucao-compra-v1: CFOP override por item (devolucao usa 5202/6202)
  cfopOverride?: string
  // devolucao-icms-espelho: ICMS por item espelhando a nota de compra original (devolve o credito).
  // csosn = codigo do Simples (config csosn_devolucao, default 900); base/aliquota/valor da entrada.
  // Quando presente, tem prioridade sobre o default do regime.
  icmsOverride?: { csosn?: string; base?: number; aliquota?: number; valor?: number; modBc?: string }
  // #9929 (NF-e avulsa) · IPI/PIS/COFINS informados POR ITEM (aditivo, opt-in). Ausente = comportamento atual
  // (IPI sem grupo; PIS/COFINS do cadastro do produto / regime). Preenchido, cada campo informado prevalece.
  ipiOverride?: { cst?: string; aliquota?: number; valor?: number }
  pisOverride?: { cst?: string; aliquota?: number; valor?: number }
  cofinsOverride?: { cst?: string; aliquota?: number; valor?: number }
}

export interface NFeBuilderInput {
  companyId: string
  erpReceberId?: string
  // FEAT-NFE-PRODUTO-2-CARD-PEDIDO-v1 · terceiro modo: monta a partir do pedido
  pedidoId?: string
  // NF-e de peças da OS (modo manual): a OS de origem dá as "Observações para o cliente" das Informações Complementares
  osId?: string
  manual?: {
    destinatario: {
      razaoSocial: string
      cnpj?: string
      cpf?: string
      // IE do destinatario (contribuinte ICMS · ex.: fornecedor na devolucao de compra)
      inscricaoEstadual?: string
      // indIEDest declarado: 1=contribuinte · 2=isento · 9=nao contribuinte (ver types.ts)
      indicadorIE?: 1 | 2 | 9
      email?: string
      endereco?: NFeRequest['destinatario']['endereco']
    }
    itens: NFeBuilderItemInput[]
    naturezaOperacao?: string
    finalidade?: 'normal' | 'complementar' | 'ajuste' | 'devolucao'
    // fiscal-devolucao-compra-v1: chave 44 digitos da NFe original
    chaveReferenciada?: string
    // #94: observações/dados adicionais (ex.: "Devolução da NF-e nº X, chave Y") → outras_informacoes na DANFE
    observacoes?: string
    // frete/seguro/outras/desconto + modalidade (compõem o total e a base do ICMS — Lei Kandir)
    totais?: NFeRequest['totais']
    // #5722 · grupo de transporte (transportador/veículo/volumes). Opcional — passa direto ao emissor único.
    transporte?: NFeRequest['transporte']
  }
  overrides?: {
    itens: NFeBuilderItemInput[]
    naturezaOperacao?: string
    finalidade?: 'normal' | 'complementar' | 'ajuste' | 'devolucao'
  }
  // indFinal escolhido NA VENDA (não no cadastro): a mesma empresa compra p/ revenda numa nota e p/
  // consumo em outra. Quando undefined, o builder deriva do indIEDest (contribuinte c/ IE = revenda).
  consumidorFinal?: boolean
  // RD-107 · NT 2025.002 v1.60 grupo VD: chaves das NF-e de antecipação de pagamento que esta nota abate (já conferidas).
  chavesAntecipacao?: string[]
  // #5684 · venda de veículo (Revenda): dados já carregados por carregarVendaVeiculo. Item, CFOP, ICMS/IBS/CBS vêm do
  // perfil fiscal aprovado (não de erp_produtos). Ausente = nenhum caminho existente muda.
  vendaVeiculo?: DadosVendaVeiculo
  /** Preenchido pelo builder quando vendaVeiculo vem: avisos do que não deu para validar (a rota devolve à tela). */
  onVeiculoMontado?: (m: ItemVeiculoMontado) => void
  // #9787 marco 2 · ENTRADA do veículo (compra PF/PJ, troca) — SÓ prévia (a rota força apenasPrevia). Destinatário =
  // remetente (vendedor PF na compra PF); item/CFOP/CST/natureza do perfil fiscal aprovado (não de erp_produtos).
  entradaVeiculo?: DadosEntradaVeiculo
  onEntradaMontada?: (m: ItemVeiculoEntradaMontado) => void
  // #9787 · DEVOLUÇÃO ao consignante (consignacao_retorno) — SAÍDA (tpNF=1), destinatário = consignante. Reusa o
  // montador da entrada (item do perfil), mas a nota é saída. Gated por emite_nfe_autorizada na rota.
  consignacaoRetorno?: DadosEntradaVeiculo
  // FASE 2 · ENTRADA em consignação (consignacao_entrada) — ENTRADA (tpNF=0), destinatário = consignante. Mesmo
  // montador do perfil; a nota é de entrada (remessa de consignação recebida do dono do veículo).
  consignacaoEntrada?: DadosEntradaVeiculo
  // Devolução de VENDA (devolucao_venda) — ENTRADA (tpNF=0), destinatário = cliente da venda, refNFe da venda.
  devolucaoVenda?: DadosEntradaVeiculo
}

export async function buildNFeRequest(input: NFeBuilderInput): Promise<NFeRequest & { avisoCreditoSN?: string | null; creditoMesFaltante?: boolean }> {
  const { data: emp, error: empErr } = await supabaseAdmin
    .from('companies')
    .select('cnpj, razao_social, inscricao_estadual, ie_isento, inscricao_municipal, regime_tributario, uf_fiscal, pais')
    .eq('id', input.companyId)
    .maybeSingle()
  if (empErr || !emp) {
    throw new FiscalError('PAYLOAD_INVALIDO', 'Empresa emitente nao encontrada')
  }
  // ehSimples: emitente do Simples Nacional usa CSOSN no ICMS (nao CST). Quando o produto nao
  // tem os campos fiscais preenchidos, caimos no default do REGIME (nao no do produto ou da nota
  // original — a nota original e do fornecedor, regime normal/CST, que um emitente Simples NAO
  // pode usar). Sem isto o grupo <imposto> nao sai e a SEFAZ rejeita com 620 "Expected is (imposto)".
  const ehSimples = String((emp as { regime_tributario?: string }).regime_tributario ?? '')
    .toLowerCase().includes('simples')
  // UF do emitente (p/ derivar o escopo do CFOP interna×interestadual) = companies.uf_fiscal, FONTE DE
  // VERDADE (não mais o texto livre cidade_estado — que quebrava em silêncio e o que quebra é o CFOP da
  // nota, #1768). O parser de texto saiu da decisão fiscal.
  const ufEmitBruta = String((emp as { uf_fiscal?: string }).uf_fiscal ?? '').trim().toUpperCase()
  const ufEmitente = UFS_BR.has(ufEmitBruta) ? ufEmitBruta : undefined
  const ehEstrangeira = emitenteEstrangeiro((emp as { pais?: string }).pais)
  // Guarda fail-closed: empresa brasileira sem uf_fiscal cadastrada NÃO emite NF-e — bloqueia antes da
  // Sefaz (no padrão do 232/938). Sem a UF, o CFOP interna×interestadual não tem como sair correto.
  if (!ehEstrangeira && !ufEmitente) {
    throw new FiscalError(
      'PAYLOAD_INVALIDO',
      'UF fiscal do emitente não cadastrada · defina a UF da empresa (companies.uf_fiscal) antes de emitir NF-e'
    )
  }
  if (!emp.inscricao_estadual) {
    // empresa declarada isenta (companies.ie_isento, chamado #776): NF-e de produto exige IE do emitente — o aviso diz isso
    throw new FiscalError(
      'PAYLOAD_INVALIDO',
      (emp as { ie_isento?: boolean }).ie_isento
        ? 'Empresa isenta de Inscricao Estadual nao emite NFe de produto · emita NFS-e ou desmarque a isencao em Configuracoes da empresa'
        : 'Inscricao Estadual obrigatoria pra NFe · cadastre em Configuracoes da empresa'
    )
  }

  let destinatario: NFeRequest['destinatario']
  let itensInput: NFeBuilderItemInput[] = []
  let naturezaOp = 'Venda de mercadoria'
  let finalidade: 'normal' | 'complementar' | 'ajuste' | 'devolucao' = 'normal'
  // Informações Complementares (infCpl) que vêm da origem da nota. Pedido: o campo "Observações" do pedido (o
  // que veio do orçamento, ex.: nº da ordem de compra do cliente) — nunca as observações internas.
  let observacoesOrigem: string | undefined
  let veiculoMontado: ItemVeiculoMontado | undefined
  let entradaMontadoItem: NFeProdutoItem | undefined   // #9787 · item do veículo (entrada OU devolução ao consignante)
  let entradaIbsCbsTotais: ItemVeiculoEntradaMontado['ibsCbsTotais']   // #6890 · totais IBS/CBS da entrada/devolução
  let tpNFEntrada0 = false                              // #9787 · true só na ENTRADA real (tpNF=0); devolução é saída (tpNF=1)

  if (input.pedidoId) {
    // FEAT-NFE-PRODUTO-2-CARD-PEDIDO-v1
    // fn_pedido_nfe_dados consolida destinatario + itens · builder mantem
    // erp_produtos como single source of truth pra fiscal (NCM/CSOSN/CFOP/...)
    const { data: dados, error: rpcErr } = await supabaseAdmin.rpc('fn_pedido_nfe_dados', {
      p_pedido_id: input.pedidoId,
    })
    if (rpcErr) throw new FiscalError('PAYLOAD_INVALIDO', `Falha ao montar NF-e do pedido: ${rpcErr.message}`)
    const d = (dados ?? {}) as {
      erro?: string
      tem_produto?: boolean
      destinatario?: {
        tipo?: string; documento?: string; nome?: string; email?: string
        // #125: IE + indicador do destinatário (fn_pedido_nfe_dados agora os fornece).
        inscricao_estadual?: string | null; indicador_ie?: 1 | 2 | 9 | null
        logradouro?: string; numero?: string; bairro?: string
        municipio?: string; uf?: string; cep?: string
      }
      itens?: Array<{ produto_id: string; quantidade: number; valor_unitario: number }>
    }
    if (d.erro) throw new FiscalError('PAYLOAD_INVALIDO', d.erro)
    if (!d.tem_produto) throw new FiscalError('PAYLOAD_INVALIDO', 'Pedido sem itens de produto para NF-e')
    const dest = d.destinatario ?? {}
    destinatario = {
      razaoSocial: dest.nome ?? '',
      ...(dest.tipo === 'cnpj' ? { cnpj: dest.documento } : { cpf: dest.documento }),
      // #125: sem estes campos a Sefaz rejeita 232 "IE do destinatário não informada".
      // indicadorIE undefined → o provider deriva de ter IE (contribuinte com IE → 1).
      inscricaoEstadual: dest.inscricao_estadual || undefined,
      indicadorIE: (dest.indicador_ie ?? undefined) as 1 | 2 | 9 | undefined,
      email: dest.email,
      endereco: {
        logradouro: dest.logradouro ?? '',
        numero: dest.numero,
        bairro: dest.bairro ?? '',
        cidade: dest.municipio ?? '',
        uf: dest.uf ?? '',
        cep: dest.cep ?? '',
      },
    }
    itensInput = (d.itens ?? []).map((it) => ({
      produtoId: it.produto_id,
      quantidade: Number(it.quantidade),
      valorUnitarioOverride: Number(it.valor_unitario),
    }))
    naturezaOp = 'Venda de mercadoria'
    finalidade = 'normal'
    const { data: ped } = await supabaseAdmin
      .from('erp_pedidos')
      .select('observacoes')
      .eq('id', input.pedidoId)
      .eq('company_id', input.companyId)
      .maybeSingle()
    observacoesOrigem = (ped?.observacoes ?? '').trim() || undefined
  } else if (input.erpReceberId) {
    const { data: rec } = await supabaseAdmin
      .from('erp_receber')
      .select('id, cliente_id, cliente_nome, descricao, valor')
      .eq('id', input.erpReceberId)
      .eq('company_id', input.companyId)
      .maybeSingle()
    if (!rec) throw new FiscalError('PAYLOAD_INVALIDO', 'Lancamento nao encontrado')
    if (!rec.cliente_id) {
      throw new FiscalError(
        'PAYLOAD_INVALIDO',
        'A Receber sem cliente vinculado · NFe exige cliente cadastrado'
      )
    }
    const { data: cli } = await supabaseAdmin
      .from('erp_clientes')
      // #131 (KGF): o caminho do FINANCEIRO precisa ler ie + contribuinte_icms igual ao do PEDIDO
      // (#125/#1739). Sem isso o destinatário saía sem IE/indicador → provider derivava "9"/NULL →
      // Sefaz 232 mesmo com o cadastro correto (contribuinte com IE).
      .select('razao_social, cnpj_cpf, cpf_cnpj, email, logradouro, numero, bairro, cidade, uf, cep, ie, contribuinte_icms')
      .eq('id', rec.cliente_id)
      .maybeSingle()
    if (!cli) throw new FiscalError('PAYLOAD_INVALIDO', 'Cliente nao encontrado')

    const docLimpo = (cli.cnpj_cpf ?? cli.cpf_cnpj ?? '').replace(/\D/g, '')
    // Mesmo mapeamento de fn_pedido_nfe_dados: contribuinte→1, isento→2, nao_contribuinte→9, senão indefinido.
    const ieLimpa = (cli.ie ?? '').replace(/\D/g, '')
    const indIE = ((): 1 | 2 | 9 | undefined => {
      switch ((cli.contribuinte_icms ?? '').toLowerCase()) {
        case 'contribuinte': return 1
        case 'isento': return 2
        case 'nao_contribuinte': return 9
        default: return undefined
      }
    })()
    destinatario = {
      cnpj: docLimpo.length === 14 ? docLimpo : undefined,
      cpf: docLimpo.length === 11 ? docLimpo : undefined,
      razaoSocial: cli.razao_social,
      // #131: sem estes campos a Sefaz rejeita 232 "IE do destinatário não informada".
      inscricaoEstadual: ieLimpa || undefined,
      indicadorIE: indIE,
      email: cli.email ?? undefined,
      endereco: cli.logradouro
        ? {
            logradouro: cli.logradouro,
            numero: cli.numero ?? undefined,
            bairro: cli.bairro ?? '',
            cidade: cli.cidade ?? '',
            uf: cli.uf ?? '',
            cep: (cli.cep ?? '').replace(/\D/g, ''),
          }
        : undefined,
    }
    itensInput = input.overrides?.itens ?? []
    if (itensInput.length === 0) {
      throw new FiscalError(
        'PAYLOAD_INVALIDO',
        'NFe exige selecao de produtos · use o modal pra escolher itens do catalogo'
      )
    }
    naturezaOp = input.overrides?.naturezaOperacao ?? 'Venda de mercadoria'
    finalidade = input.overrides?.finalidade ?? 'normal'
  } else if (input.vendaVeiculo) {
    // #5684 · destinatário = cliente do cadastro do GE (erp_clientes) ligado à venda; mesmo mapeamento do ramo do financeiro.
    const { data: cli } = await supabaseAdmin
      .from('erp_clientes')
      .select('razao_social, nome_fantasia, cnpj_cpf, cpf_cnpj, email, logradouro, numero, bairro, cidade, uf, cep, ie, contribuinte_icms')
      .eq('id', input.vendaVeiculo.clienteId).eq('company_id', input.companyId).maybeSingle()
    if (!cli) throw new FiscalError('PAYLOAD_INVALIDO', 'Cliente da venda não encontrado no cadastro de clientes')
    const docLimpo = (cli.cnpj_cpf ?? cli.cpf_cnpj ?? '').replace(/\D/g, '')
    if (docLimpo.length !== 11 && docLimpo.length !== 14) throw new FiscalError('PAYLOAD_INVALIDO', 'Cliente da venda sem CPF/CNPJ válido no cadastro')
    const ieLimpa = (cli.ie ?? '').replace(/\D/g, '')
    const indIE = ((): 1 | 2 | 9 | undefined => {
      switch ((cli.contribuinte_icms ?? '').toLowerCase()) {
        case 'contribuinte': return 1
        case 'isento': return 2
        case 'nao_contribuinte': return 9
        default: return undefined
      }
    })()
    destinatario = {
      cnpj: docLimpo.length === 14 ? docLimpo : undefined,
      cpf: docLimpo.length === 11 ? docLimpo : undefined,
      razaoSocial: nomeDestinatarioNFe(cli.razao_social, cli.nome_fantasia, docLimpo),
      inscricaoEstadual: ieLimpa || undefined,
      indicadorIE: indIE,
      email: cli.email ?? undefined,
      endereco: cli.logradouro
        ? { logradouro: cli.logradouro, numero: cli.numero ?? undefined, bairro: cli.bairro ?? '', cidade: cli.cidade ?? '', uf: cli.uf ?? '', cep: (cli.cep ?? '').replace(/\D/g, '') }
        : undefined,
    }
    veiculoMontado = montarItemVeiculo(input.vendaVeiculo, ufEmitente, destinatario.endereco?.uf, ehSimples)
    input.onVeiculoMontado?.(veiculoMontado)
    naturezaOp = veiculoMontado.naturezaOperacao
    observacoesOrigem = veiculoMontado.observacoes
  } else if (input.entradaVeiculo) {
    // #9787 marco 2 · ENTRADA (prévia). Destinatário = remetente/contraparte (vendedor PF na compra PF; fornecedor na PJ/troca).
    const ev = input.entradaVeiculo
    const r = ev.remetente
    const doc = (r.documento ?? '').replace(/\D/g, '')
    destinatario = {
      cnpj: doc.length === 14 ? doc : undefined,
      cpf: doc.length === 11 ? doc : undefined,
      razaoSocial: r.nome ?? '',
      indicadorIE: r.tipo === 'pf' ? 9 : undefined,   // PF = não contribuinte
      endereco: r.endereco && r.endereco.logradouro
        ? { logradouro: r.endereco.logradouro, numero: r.endereco.numero ?? undefined, bairro: r.endereco.bairro ?? '', cidade: r.endereco.cidade ?? '', uf: r.endereco.uf ?? '', cep: (r.endereco.cep ?? '').replace(/\D/g, '') }
        : undefined,
    }
    const montado = montarItemVeiculoEntrada(ev, ufEmitente, destinatario.endereco?.uf)
    input.onEntradaMontada?.(montado)
    entradaMontadoItem = montado.item; entradaIbsCbsTotais = montado.ibsCbsTotais
    naturezaOp = montado.naturezaOperacao
    observacoesOrigem = montado.observacoes
    finalidade = 'normal'
    tpNFEntrada0 = true   // entrada real → tpNF=0
  } else if (input.consignacaoRetorno) {
    // #9787 · DEVOLUÇÃO ao consignante — SAÍDA (tpNF=1). Destinatário = consignante; item/CFOP/CST/natureza do perfil
    // (operação 'consignacao_retorno'). Reusa o montador da entrada (item do perfil); NÃO marca tpNF=0 (é saída).
    const cr = input.consignacaoRetorno
    const r = cr.remetente
    const doc = (r.documento ?? '').replace(/\D/g, '')
    destinatario = {
      cnpj: doc.length === 14 ? doc : undefined,
      cpf: doc.length === 11 ? doc : undefined,
      razaoSocial: r.nome ?? '',
      indicadorIE: r.tipo === 'pf' ? 9 : undefined,
      endereco: r.endereco && r.endereco.logradouro
        ? { logradouro: r.endereco.logradouro, numero: r.endereco.numero ?? undefined, bairro: r.endereco.bairro ?? '', cidade: r.endereco.cidade ?? '', uf: r.endereco.uf ?? '', cep: (r.endereco.cep ?? '').replace(/\D/g, '') }
        : undefined,
    }
    const montado = montarItemVeiculoEntrada(cr, ufEmitente, destinatario.endereco?.uf)
    input.onEntradaMontada?.(montado)
    entradaMontadoItem = montado.item; entradaIbsCbsTotais = montado.ibsCbsTotais
    naturezaOp = montado.naturezaOperacao
    observacoesOrigem = montado.observacoes
    finalidade = 'normal'
  } else if (input.consignacaoEntrada) {
    // FASE 2 · ENTRADA em consignação — ENTRADA (tpNF=0). Destinatário = consignante (dono do veículo); item/CFOP/
    // CST/natureza do perfil (operação 'consignacao_entrada'). Mesmo montador da entrada; marca tpNF=0 (é entrada).
    const ce = input.consignacaoEntrada
    const r = ce.remetente
    const doc = (r.documento ?? '').replace(/\D/g, '')
    destinatario = {
      cnpj: doc.length === 14 ? doc : undefined,
      cpf: doc.length === 11 ? doc : undefined,
      razaoSocial: r.nome ?? '',
      indicadorIE: r.tipo === 'pf' ? 9 : undefined,
      endereco: r.endereco && r.endereco.logradouro
        ? { logradouro: r.endereco.logradouro, numero: r.endereco.numero ?? undefined, bairro: r.endereco.bairro ?? '', cidade: r.endereco.cidade ?? '', uf: r.endereco.uf ?? '', cep: (r.endereco.cep ?? '').replace(/\D/g, '') }
        : undefined,
    }
    const montado = montarItemVeiculoEntrada(ce, ufEmitente, destinatario.endereco?.uf)
    input.onEntradaMontada?.(montado)
    entradaMontadoItem = montado.item; entradaIbsCbsTotais = montado.ibsCbsTotais
    naturezaOp = montado.naturezaOperacao
    observacoesOrigem = montado.observacoes
    finalidade = 'normal'
    tpNFEntrada0 = true   // entrada em consignação → tpNF=0
  } else if (input.devolucaoVenda) {
    // Devolução de VENDA — ENTRADA (tpNF=0). Destinatário = cliente da venda; item/CFOP/CST/natureza do perfil
    // (operação 'devolucao_venda'). Refere a NF-e de venda (refNFe) via chaveReferenciada do dado carregado.
    const dv = input.devolucaoVenda
    const r = dv.remetente
    const doc = (r.documento ?? '').replace(/\D/g, '')
    destinatario = {
      cnpj: doc.length === 14 ? doc : undefined,
      cpf: doc.length === 11 ? doc : undefined,
      razaoSocial: r.nome ?? '',
      indicadorIE: r.tipo === 'pf' ? 9 : undefined,
      endereco: r.endereco && r.endereco.logradouro
        ? { logradouro: r.endereco.logradouro, numero: r.endereco.numero ?? undefined, bairro: r.endereco.bairro ?? '', cidade: r.endereco.cidade ?? '', uf: r.endereco.uf ?? '', cep: (r.endereco.cep ?? '').replace(/\D/g, '') }
        : undefined,
    }
    const montado = montarItemVeiculoEntrada(dv, ufEmitente, destinatario.endereco?.uf)
    input.onEntradaMontada?.(montado)
    entradaMontadoItem = montado.item; entradaIbsCbsTotais = montado.ibsCbsTotais
    naturezaOp = montado.naturezaOperacao
    observacoesOrigem = montado.observacoes
    finalidade = 'devolucao'   // finalidade_emissao 4 (devolução)
    tpNFEntrada0 = true        // devolução recebida → ENTRADA (tpNF=0)
  } else if (input.manual) {
    destinatario = input.manual.destinatario
    // #131 (KGF) · 3º caminho: o modo manual (botão da OS, NFeCard, devolução, devolução-venda, remessa)
    // chegava só com nome + CNPJ/CPF. Sem IE/indicador o builder derivava indIEDest = 9 e a Sefaz rejeitava
    // "IE do destinatário não informada" mesmo com o cadastro certo. #1739 (pedido) e #1800 (financeiro)
    // não cobriam este ramo. Enriquece pelo cadastro do cliente da EMPRESA, com o mesmo mapeamento do
    // ramo financeiro / fn_pedido_nfe_dados (contribuinte→1, isento→2, nao_contribuinte→9).
    if (!destinatario.inscricaoEstadual && destinatario.indicadorIE == null) {
      const doc = (destinatario.cnpj ?? destinatario.cpf ?? '').replace(/\D/g, '')
      if (doc.length === 11 || doc.length === 14) {
        const { data: cli } = await supabaseAdmin
          .from('erp_clientes')
          .select('ie, contribuinte_icms')
          .eq('company_id', input.companyId)
          .eq('cnpj_cpf', doc)          // cnpj_cpf é a coluna em dígitos; cpf_cnpj é a formatada
          .limit(1)
          .maybeSingle()
        if (cli) {
          const ieLimpa = (cli.ie ?? '').replace(/\D/g, '')
          const indIE = ((): 1 | 2 | 9 | undefined => {
            switch ((cli.contribuinte_icms ?? '').toLowerCase()) {
              case 'contribuinte': return 1
              case 'isento': return 2
              case 'nao_contribuinte': return 9
              default: return undefined
            }
          })()
          destinatario = { ...destinatario, inscricaoEstadual: ieLimpa || undefined, indicadorIE: indIE }
        }
      }
    }
    itensInput = input.manual.itens
    naturezaOp = input.manual.naturezaOperacao ?? 'Venda de mercadoria'
    finalidade = input.manual.finalidade ?? 'normal'
  } else {
    throw new FiscalError(
      'PAYLOAD_INVALIDO',
      'Forneca pedidoId OU erpReceberId+overrides.itens OU manual.itens OU vendaVeiculoId'
    )
  }

  // #1679: município do destinatário pelo nome OFICIAL do IBGE (vale para os 3 caminhos — pedido, financeiro, manual).
  destinatario = {
    ...destinatario,
    endereco: await enderecoComMunicipioOficial(destinatario.endereco, async (nome, uf) => {
      const { data } = await supabaseAdmin.rpc('fn_municipio_por_nome_uf', { p_nome: nome, p_uf: uf })
      return (Array.isArray(data) ? data[0] : data) ?? null
    }),
  }

  // RD-107 · dossiê NF-e/NFC-e SC-PR (onda 0) — BLOQUEIO ANTES DO ENVIO: recusar com mensagem clara o que a
  // Sefaz rejeitaria, em vez de mandar e tomar rejeição (232 IE / município inválido foram as 2 maiores causas).
  // (a) destinatário contribuinte (indIEDest=1) PRECISA de Inscrição Estadual.
  if (destinatario.indicadorIE === 1 && !((destinatario.inscricaoEstadual ?? '').replace(/\D/g, ''))) {
    throw new FiscalError(
      'PAYLOAD_INVALIDO',
      'Destinatário marcado como contribuinte de ICMS, mas sem Inscrição Estadual. Informe a IE no cadastro do cliente ou ajuste o indicador para isento / não contribuinte antes de emitir.'
    )
  }
  // (b) município validado pelo CÓDIGO IBGE (não pelo nome): se o nome foi informado mas não casou com a tabela
  // oficial do IBGE na UF, o endereço fica sem código → a Sefaz rejeita "município inválido". Recusa aqui.
  {
    const cidadeInformada = String(destinatario.endereco?.cidade ?? '').trim()
    const ufInformada = String(destinatario.endereco?.uf ?? '').trim()
    const codIbge = String(destinatario.endereco?.codigoMunicipio ?? '').replace(/\D/g, '')
    if (cidadeInformada && ufInformada.length === 2 && codIbge.length !== 7) {
      throw new FiscalError(
        'PAYLOAD_INVALIDO',
        `Município do destinatário ("${cidadeInformada}/${ufInformada}") não foi encontrado na tabela oficial do IBGE. Confira o nome e a UF no cadastro do cliente antes de emitir.`
      )
    }
  }

  // #jordana 26/09 · OS-2026-0179: o mesmo produto pode aparecer em 2+ itens (2 linhas de OLEO 80). A busca por id
  // devolve distintos; comparar com a lista COM repetição recusava a nota ("encontrei 10 · esperado 11").
  const produtoIds = Array.from(new Set(itensInput.map((i) => i.produtoId)))
  const { data: produtos } = veiculoMontado ? { data: [] as never[] } : await supabaseAdmin
    .from('erp_produtos')
    .select(
      'id, codigo, nome, descricao, ncm, ex_ipi, cfop_venda, cfop_venda_interestadual, cest, origem, cst_icms, cst_pis, cst_cofins, aliquota_icms, aliquota_ipi, aliquota_pis, aliquota_cofins, unidade, preco_venda, vbcst_ret, pst, vicms_substituto, vicms_st_ret, combustivel_codigo_anp, combustivel_descricao_anp'
    )
    .in('id', produtoIds)
    .eq('company_id', input.companyId)

  if (!produtos || produtos.length !== produtoIds.length) {
    throw new FiscalError(
      'PAYLOAD_INVALIDO',
      `Encontrei ${produtos?.length ?? 0} produtos · esperado ${produtoIds.length}`
    )
  }

  const { data: cfg } = await supabaseAdmin
    .from('erp_fiscal_provider_config')
    .select('serie_nfe_padrao, aliquota_credito_icms_sn, opcao_simples_nacional')
    .eq('company_id', input.companyId)
    .eq('provider', 'focusnfe')
    .eq('ativo', true)
    .maybeSingle()

  // indFinal (consumidor final) — escolhido na venda; default derivado do indIEDest do destinatário
  // (contribuinte com IE = revenda B2B → false; não-contribuinte/isento → true). O operador pode
  // sobrescrever via input.consumidorFinal (pedido/OTC/modal de emissão).
  const indDestFinal = destinatario.indicadorIE ?? (destinatario.inscricaoEstadual ? 1 : 9)
  const consumidorFinal = input.consumidorFinal ?? (indDestFinal !== 1)

  // #2876/#11424 · crédito de ICMS do Simples (CSOSN 101). OPT-IN = aliquota_credito_icms_sn > 0 do provider_config;
  // o VALOR vem do crédito da COMPETÊNCIA (mês da emissão) em erp_fiscal_credito_sn.
  // AJUSTE DA REVISÃO (#6169): a empresa que OPTOU nunca cai pra 102 em silêncio — sem o mês lançado, usa o ÚLTIMO
  // valor conhecido (competência ≤ mês), ou o valor configurado (flat), e dispara o alerta VISÍVEL de desatualização
  // (creditoMesFaltante, surfado pela rota/tela). A rota pode BLOQUEAR (opção b) se o perfil pedir.
  const flatCreditoSN = cfg?.aliquota_credito_icms_sn != null ? Number(cfg.aliquota_credito_icms_sn) : null
  const optouCreditoSN = flatCreditoSN != null && flatCreditoSN > 0
  const compCreditoIso = `${dataBrasil().slice(0, 7)}-01` // competência = mês de Brasília (data de emissão) · #1944
  const { data: credMes } = await supabaseAdmin
    .from('erp_fiscal_credito_sn')
    .select('credito')
    .eq('company_id', input.companyId)
    .eq('competencia', compCreditoIso)
    .maybeSingle()
  const creditoDoMes = credMes?.credito != null ? Number(credMes.credito) : null
  let aliqCreditoSN = creditoDoMes
  let creditoFallbackDe: string | null = null // competência (YYYY-MM) do valor usado quando o mês corrente não está lançado
  if (creditoDoMes == null && optouCreditoSN) {
    const { data: ult } = await supabaseAdmin
      .from('erp_fiscal_credito_sn')
      .select('credito, competencia')
      .eq('company_id', input.companyId)
      .lte('competencia', compCreditoIso)
      .order('competencia', { ascending: false })
      .limit(1)
      .maybeSingle()
    const ultValor = ult?.credito != null ? Number(ult.credito) : null
    aliqCreditoSN = ultValor ?? flatCreditoSN // último conhecido, senão o valor configurado — nunca 102 silencioso
    creditoFallbackDe = ult?.competencia ? String(ult.competencia).slice(0, 7) : (flatCreditoSN != null ? 'config' : null)
  }
  const condCreditoSN: CondicaoCreditoSN = { ehSimples, aliquota: aliqCreditoSN, optouCredito: optouCreditoSN, indIEDest: indDestFinal, consumidorFinal, finalidade }
  // #11424 · a empresa optou, a nota CARREGARIA crédito (contribuinte, não consumidor final, normal) e o MÊS corrente
  // não foi lançado → alerta VISÍVEL (a rota surfa; não cai pra 102 em silêncio — usou o fallback acima).
  const cobraCreditoSN = ehSimples && optouCreditoSN && indDestFinal === 1 && consumidorFinal === false && finalidade === 'normal'
  const creditoMesFaltante = cobraCreditoSN && creditoDoMes == null
  const mesCreditoBR = `${compCreditoIso.slice(5, 7)}/${compCreditoIso.slice(0, 4)}`
  const fmtComp = (c: string) => `${c.slice(5, 7)}/${c.slice(0, 4)}`
  const avisoCreditoSN = creditoMesFaltante
    ? (aliqCreditoSN != null
        ? `Crédito de ICMS do Simples: a competência ${mesCreditoBR} ainda NÃO foi lançada na Configuração Fiscal. A nota está usando o último valor conhecido (${String(aliqCreditoSN).replace('.', ',')}%${creditoFallbackDe && creditoFallbackDe !== 'config' ? `, de ${fmtComp(creditoFallbackDe)}` : ' configurado'}). Lance a alíquota do mês para manter o crédito correto.`
        : `Crédito de ICMS do Simples: a competência ${mesCreditoBR} não tem crédito lançado e não há valor anterior — a nota sairá SEM crédito (CSOSN 102). Lance a alíquota do mês.`)
    : null

  // RD-107 · NT 2026.005 (I17d cAtivSN): emitente do Simples (CRT 1 ou 2) informa o código de atividade em cada
  // item, vindo do CADASTRO do produto (o ERP não deduz). Consulta separada e tolerante: se a coluna ainda não
  // existir no banco (código publicado antes da migration), o item segue sem o campo — nunca quebra a emissão.
  // CRT pelo regime da empresa; MEI (CRT 4) pela opção do Simples da Configuração fiscal (2 = MEI).
  const crtEmitente = crtDoRegime(normalizarRegimeTributario((emp as { regime_tributario?: string }).regime_tributario), {
    mei: (cfg as { opcao_simples_nacional?: number | null } | null)?.opcao_simples_nacional === 2,
  })
  // RD-107 · NT 2026.005 (C21a tpRegimeIBSCBS): declarado pela empresa em erp_fiscal_regime_ibscbs (Configuração
  // fiscal). Consulta tolerante: sem a tabela/linha, a tag não vai (a NT manda não informar fora das situações dela).
  const { data: regIbsCbs, error: regIbsCbsErr } = await supabaseAdmin
    .from('erp_fiscal_regime_ibscbs')
    .select('regime_regular_ibs_cbs, opcao_pendente_simples')
    .eq('company_id', input.companyId)
    .maybeSingle()
  const regimeApuracaoIbsCbs = tpRegimeIbsCbs({
    crt: crtEmitente,
    regimeRegularIbsCbs: regIbsCbsErr ? null : (regIbsCbs as { regime_regular_ibs_cbs?: boolean | null } | null)?.regime_regular_ibs_cbs,
    opcaoPendenteSimples: regIbsCbsErr ? null : normalizarOpcaoPendenteSimples((regIbsCbs as { opcao_pendente_simples?: unknown } | null)?.opcao_pendente_simples),
  })
  const deveInformarAtivSN = deveInformarAtividadeSimples({ crt: crtEmitente, tpRegimeIBSCBS: regimeApuracaoIbsCbs })
  const atividadeSimplesPorProduto = new Map<string, unknown>()
  if (deveInformarAtivSN && produtoIds.length) {
    const { data: ativ, error: ativErr } = await supabaseAdmin
      .from('erp_produtos')
      .select('id, codigo_atividade_simples')
      .in('id', produtoIds)
      .eq('company_id', input.companyId)
    if (!ativErr) for (const r of (ativ ?? []) as Array<{ id: string; codigo_atividade_simples?: unknown }>) {
      atividadeSimplesPorProduto.set(r.id, r.codigo_atividade_simples)
    }
  }

  const itensNFe: NFeProdutoItem[] = itensInput.map((it) => {
    const prod = produtos.find((p) => p.id === it.produtoId)
    if (!prod) throw new FiscalError('PAYLOAD_INVALIDO', `Produto ${it.produtoId} nao encontrado`)

    // CFOP (CEO 30/09 · parte B): sem "5102 automático". Venda dentro do estado usa o CFOP de venda do cadastro; fora
    // do estado, o CFOP de venda interestadual do cadastro (não deriva mais 5→6: 5405 virava 6405, que não existe — o
    // certo é 6404). Sem o CFOP do escopo da nota, o item sai vazio e o nfe-validator trava dizendo o produto e o campo.
    // Operações especiais (devolução, remessa) mandam cfopOverride e seguem derivando o escopo pela UF.
    const ufDestItem = (destinatario.endereco?.uf ?? '').trim().toUpperCase()
    const interestadual = !!ufEmitente && UFS_BR.has(ufDestItem) && ufDestItem !== ufEmitente
    let cfopItem: string
    let cfopFaltando: 'dentro' | 'fora' | undefined
    if (it.cfopOverride) {
      cfopItem = ajustarCfopEscopo(it.cfopOverride, ufEmitente, destinatario.endereco?.uf)
    } else {
      const doCadastro = String((interestadual ? prod.cfop_venda_interestadual : prod.cfop_venda) ?? '').trim()
      cfopItem = doCadastro
      if (!doCadastro) cfopFaltando = interestadual ? 'fora' : 'dentro'
    }

    const valorUnit = it.valorUnitarioOverride ?? Number(prod.preco_venda ?? 0)
    const desconto = it.descontoUnitario ?? 0
    const valorTotal = (valorUnit - desconto) * it.quantidade

    // CST 60 / 500 (ICMS cobrado anteriormente por ST): o item precisa do grupo ST retido, senão
    // a SEFAZ rejeita (938). Os campos do produto são POR UNIDADE; os VALORES escalam pela quantidade,
    // a alíquota (pst) NÃO (é percentual). Só monta quando o produto tem os valores — sem eles, o
    // nfe-validator barra antes da SEFAZ com mensagem clara (guarda no padrão do 232).
    // CEO 29/09 (FCR · 436 produtos sem tributação): NADA de "102 automático". Sem CSOSN/CST no cadastro o item
    // sai vazio e o nfe-validator trava dizendo qual produto e qual campo falta (lib/produtos/fiscalMassa).
    const cstIcmsProd = prod.cst_icms?.trim() || undefined
    const ehStRetido = cstIcmsProd === '500' || cstIcmsProd === '60'
    const stRet = ehStRetido
      ? {
          vBcstRet: prod.vbcst_ret != null ? Number(prod.vbcst_ret) * it.quantidade : undefined,
          pst: prod.pst != null ? Number(prod.pst) : undefined,
          vIcmsSubstituto: prod.vicms_substituto != null ? Number(prod.vicms_substituto) * it.quantidade : undefined,
          vIcmsStRet: prod.vicms_st_ret != null ? Number(prod.vicms_st_ret) * it.quantidade : undefined,
        }
      : undefined

    // Grupo comb (NT 2016/002 · #1755): só monta quando o produto tem código ANP (cProdANP) no cadastro —
    // o NCM 2710 sozinho não obriga (aditivo/lubrificante fora da tabela SIMP sai sem o grupo, como a NF
    // 394.102 da Black Prime autorizada pela SEFAZ). Com código: cProdANP + descANP (cadastro) e UFCons (UF
    // do destinatário na emissão); o nfe-validator barra antes se faltar a descANP.
    const comb = prod.combustivel_codigo_anp != null
      ? {
          cProdANP: Number(prod.combustivel_codigo_anp),
          descANP: prod.combustivel_descricao_anp || undefined,
          // UFCons = UF do consumo (destinatário). "EX" quando exterior (sem UF nacional).
          ufCons: destinatario.endereco?.uf ? destinatario.endereco.uf.toUpperCase() : undefined,
        }
      : undefined

    const codigoAtividadeSimples = atividadeSimplesDoItem({
      deveInformar: deveInformarAtivSN,
      codigoCadastro: atividadeSimplesPorProduto.get(prod.id),
    })

    return {
      codigo: prod.codigo ?? prod.id,
      descricao: prod.descricao || prod.nome,
      ...(codigoAtividadeSimples ? { codigoAtividadeSimples } : {}),
      ncm: prod.ncm ?? '',
      cfop: cfopItem,
      ...(cfopFaltando ? { cfopFaltando } : {}),
      unidade: prod.unidade ?? 'UN',
      quantidade: it.quantidade,
      valorUnitario: valorUnit,
      valorTotal,
      cest: prod.cest ?? undefined,
      origem: prod.origem ?? '0',
      // EX da TIPI (IBPT Lei 12.741): entra na chave da tabela IBPT (NCM,EX,UF,versão). Vazio → '0'.
      exTipi: (String(prod.ex_ipi ?? '').trim() || '0'),
      // Grupo <imposto> SEMPRE presente (SEFAZ 620), com a tributação DO CADASTRO do produto. Até 29/09 o
      // produto sem campo fiscal caía no default do regime (Simples: CSOSN 102 + PIS/COFINS 04) — o CEO
      // proibiu: produto sem CSOSN/CST não emite (nfe-validator trava com produto + campo).
      // devolucao-icms-espelho: se veio ICMS espelhado da nota original (it.icmsOverride), ele MANDA
      // (CSOSN escolhido na devolução + base/aliquota/valor da entrada -> devolve o credito).
      icms: it.icmsOverride
        ? {
            cst: it.icmsOverride.csosn ?? prod.cst_icms ?? (ehSimples ? '900' : undefined),
            aliquota: it.icmsOverride.aliquota ?? prod.aliquota_icms ?? undefined,
            base: it.icmsOverride.base,
            valor: it.icmsOverride.valor,
            modBc: it.icmsOverride.modBc ?? '1',
          }
        : (() => {
            const cst = csosnDoItem(cstIcmsProd, condCreditoSN)
            return {
              cst,
              aliquota: prod.aliquota_icms ?? undefined,
              ...(stRet ? { stRet } : {}),
              ...(cst === '101' && aliquotaCreditoValida(aliqCreditoSN)
                ? { creditoSN: { aliquota: aliqCreditoSN, valor: valorCreditoSN(valorTotal, aliqCreditoSN) } }
                : {}),
            }
          })(),
      // #9929 · IPI só quando informado por item (NF-e avulsa); senão sem grupo IPI (comportamento atual).
      ipi: it.ipiOverride
        ? {
            cst: it.ipiOverride.cst?.trim() || undefined,
            aliquota: it.ipiOverride.aliquota ?? undefined,
            ...(it.ipiOverride.valor != null ? { valor: it.ipiOverride.valor } : {}),
          }
        : undefined,
      // #9929 · PIS/COFINS: override por item prevalece campo a campo; sem override = cadastro/regime (sem regressão).
      pis: it.pisOverride
        ? {
            cst: it.pisOverride.cst?.trim() || prod.cst_pis?.trim() || undefined,
            aliquota: it.pisOverride.aliquota ?? prod.aliquota_pis ?? (ehSimples ? 0 : undefined),
            ...(it.pisOverride.valor != null ? { valor: it.pisOverride.valor } : {}),
          }
        : {
            cst: prod.cst_pis?.trim() || undefined,
            aliquota: prod.aliquota_pis ?? (ehSimples ? 0 : undefined),
          },
      cofins: it.cofinsOverride
        ? {
            cst: it.cofinsOverride.cst?.trim() || prod.cst_cofins?.trim() || undefined,
            aliquota: it.cofinsOverride.aliquota ?? prod.aliquota_cofins ?? (ehSimples ? 0 : undefined),
            ...(it.cofinsOverride.valor != null ? { valor: it.cofinsOverride.valor } : {}),
          }
        : {
            cst: prod.cst_cofins?.trim() || undefined,
            aliquota: prod.aliquota_cofins ?? (ehSimples ? 0 : undefined),
          },
      ...(comb ? { comb } : {}),
    }
  })

  // NF-e de peças da OS (pedido Jordana 20/10, item 5): as "Observações para o cliente" da OS vão para as Informações
  // Complementares, como as Observações do pedido — nunca as observações internas.
  if (input.osId) {
    const { data: os } = await supabaseAdmin
      .from('erp_os')
      .select('observacoes_cliente, km')
      .eq('id', input.osId)
      .eq('company_id', input.companyId)
      .maybeSingle()
    if (observacoesOrigem === undefined) observacoesOrigem = (os?.observacoes_cliente ?? '').trim() || undefined
    // #PR B · KM do veículo nas informações complementares da NF-e, só quando preenchido (vazio = exatamente como hoje).
    const km = kmTexto(os?.km as number | null | undefined)
    if (km) observacoesOrigem = [observacoesOrigem, km].map((s) => (s ?? '').trim()).filter(Boolean).join(' | ')
  }

  return {
    // #11424 · advisory (NÃO vai no XML/SEFAZ): a rota de emissão o devolve na prévia (soft-gate). Os provedores
    // mapeiam campos explícitos, então este campo extra é inerte no payload.
    ...(avisoCreditoSN ? { avisoCreditoSN } : {}),
    ...(creditoMesFaltante ? { creditoMesFaltante: true as const } : {}),
    serie: cfg?.serie_nfe_padrao ?? '1',
    naturezaOperacao: naturezaOp,
    finalidade,
    // #9787 · nota própria de ENTRADA (compra PF/PJ, troca) é tpNF=0; venda, devolução ao consignante e demais saídas seguem 1.
    ...(tpNFEntrada0 ? { tipoOperacao: 0 as const } : {}),
    // RD-107 · NT 2025.002 v1.60 grupo VD: só na nota normal de saída (entrega); devolução e entrada não abatem antecipação.
    ...(finalidade === 'normal' && !tpNFEntrada0 && input.chavesAntecipacao?.length
      ? { chavesAntecipacao: chavesAntecipacaoUnicas(input.chavesAntecipacao) } : {}),
    consumidorFinal,
    emitente: {
      cnpj: String(emp.cnpj ?? '').replace(/\D/g, ''),
      razaoSocial: emp.razao_social,
      inscricaoEstadual: emp.inscricao_estadual,
      simplesNacional: ehSimples,
    },
    // RD-107 · NT 2026.005 (C21a): só quando a empresa declarou uma das situações da NT; senão não vai.
    ...(regimeApuracaoIbsCbs ? { regimeApuracaoIbsCbs } : {}),
    destinatario,
    itens: veiculoMontado ? [veiculoMontado.item] : (entradaMontadoItem ? [entradaMontadoItem] : itensNFe),
    ...(veiculoMontado && veiculoMontado.item.ibsCbs ? { ibsCbsTotais: veiculoMontado.ibsCbsTotais }
      : (entradaMontadoItem?.ibsCbs && entradaIbsCbsTotais ? { ibsCbsTotais: entradaIbsCbsTotais } : {})),
    chaveReferenciada: input.manual?.chaveReferenciada ?? input.devolucaoVenda?.chaveReferenciada ?? undefined,
    // #2876 (ajuste Jordana 20/10): a frase do Simples ("DOCUMENTO EMITIDO POR ME OU EPP…") sai em TODA nota de
    // emitente do Simples, com ou sem alíquota de crédito cadastrada (a NF-e nº 2 da FCR saiu sem nenhum texto e as
    // da Gean também). A frase do crédito (art. 23) só entra quando algum item saiu 101 com vCredICMSSN.
    observacoes: ehSimples
      ? observacoesComSimples(
          input.manual?.observacoes ?? observacoesOrigem,
          itensNFe.reduce((a, i) => a + (i.icms?.creditoSN?.valor ?? 0), 0) || null,
          aliqCreditoSN ?? 0,
        )
      : (input.manual?.observacoes ?? observacoesOrigem),
    totais: input.manual?.totais,
    // #5722 · grupo de transporte (só quando a origem manual informa). Caminhos existentes não mudam.
    ...(input.manual?.transporte ? { transporte: input.manual.transporte } : {}),
  }
}
