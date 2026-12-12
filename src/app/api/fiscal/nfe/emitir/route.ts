import { aliquotaIbptEmpresa } from '@/lib/fiscal/ibptEmpresa'
import { NextRequest, NextResponse } from 'next/server'
import { withAuth } from '@/lib/withAuth'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { createFiscalService } from '@/lib/fiscal/service'
import { conferirAntecipacaoNota } from '@/lib/fiscal/rtcAntecipacao'   // RD-107 · grupo VD
import { TIPO_NOTA_DEBITO_ANTECIPACAO, chavesAntecipacaoDoPedido, unirChavesAntecipacao, type NotaEmitidaResumo } from '@/lib/fiscal/rtcNotaDebitoAntecipacao'
import { buildNFeRequest, type NFeBuilderItemInput } from '@/lib/fiscal/nfe-builder'
import { validateNFeRequest } from '@/lib/fiscal/nfe-validator'
import { isFiscalError, FiscalError } from '@/lib/fiscal/errors'
import { notaEspelhoDeNFeReq } from '@/lib/fiscal/espelhoNota'
import { guardaEmpresaFiscal } from '@/lib/auth/assertAcessoEmpresa'
import { guardarXmlNota } from '@/lib/fiscal/guardarXmlNota'
import { registrarFalhaEmissaoNFe, registrarTentativaEmissaoNFe, type ContextoEmissaoNFe } from '@/lib/fiscal/nfeRecusa'
import { carregarVendaVeiculo, carregarEntradaVeiculo, carregarConsignacaoRetorno, carregarConsignacaoEntrada, carregarDevolucaoVenda, camposFaltandoRemetenteEntrada, mensagemRemetenteEntradaIncompleto, type ItemVeiculoMontado, type ItemVeiculoEntradaMontado, type OperacaoEntrada } from '@/lib/fiscal/nfe-veiculo'
import { conferirOperacaoFornecimento, normalizarCodigoIndOp, type LocalRetirada, type OperacaoFornecimento } from '@/lib/fiscal/rtcIndOp'
import { LIMITE_INF_CPL, excedeLimiteInfCpl, mensagemLimiteInfCpl, textoInformacoesComplementares } from '@/lib/fiscal/informacoesComplementares'
import { ehConsumidorFinalNFe, itemStRetIncompleto } from '@/lib/fiscal/stRetObrigatorio'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

interface EmitirNFeBody {
  companyId: string
  erpReceberId?: string
  // FEAT-NFE-PRODUTO-2-CARD-PEDIDO-v1 · terceiro modo de emissao (a partir do pedido)
  pedidoId?: string
  // #5684 · NF-e da venda de VEÍCULO (Revenda · Caminho A): liga ao título que a venda já criou e grava veic_venda.nfe_id
  vendaVeiculoId?: string
  // #9787 marco 2 · ENTRADA do veículo (compra PF/PJ, troca) — SÓ prévia (não transmite). operacaoEntrada = a operação do perfil.
  entradaVeiculoId?: string
  operacaoEntrada?: OperacaoEntrada
  // #9787 · DEVOLUÇÃO ao consignante (consignacao_retorno) — SAÍDA (tpNF=1), gated por emite_nfe_autorizada.
  consignacaoRetornoVeiculoId?: string
  // FASE 2 · ENTRADA em consignação (consignacao_entrada) — ENTRADA (tpNF=0). Destinatário = consignante.
  consignacaoEntradaVeiculoId?: string
  // Devolução de VENDA — ENTRADA (tpNF=0), refNFe da venda. Recebe o ID da veic_venda devolvida.
  devolucaoVendaId?: string
  // chamado #20 Fase 3 · NF-e de peça a partir da OS: vincula a nota à OS e guarda a justificativa
  // de divergência de valor NO registro (recuperável depois — §8.1 detalhe #1 do CEO).
  osId?: string
  justificativaDivergencia?: string
  valorEsperadoOs?: number
  // Override de ambiente · SO desce pra homologacao (anti-engano em service.ts)
  ambiente?: 'homologacao' | 'producao'
  manual?: {
    destinatario: {
      razaoSocial: string
      cnpj?: string
      cpf?: string
      email?: string
    }
    itens: NFeBuilderItemInput[]
    naturezaOperacao?: string
    finalidade?: 'normal' | 'complementar' | 'ajuste' | 'devolucao'
  }
  overrides?: {
    itens: NFeBuilderItemInput[]
    naturezaOperacao?: string
    finalidade?: 'normal' | 'complementar' | 'ajuste' | 'devolucao'
  }
  // indFinal escolhido na venda (modal/pedido). undefined → o builder deriva do indIEDest.
  consumidorFinal?: boolean
  // Pedido Jordana 20/10: apenasPrevia=true só monta a nota e devolve o texto final das Informações Complementares
  // (não emite, não grava). informacoesComplementares = texto editado na tela; substitui o composto por inteiro.
  apenasPrevia?: boolean
  informacoesComplementares?: string | null
  // RD-107 · NT 2025.002 v1.60 B25d/F01: escolha MANUAL do código 010104/010105 + local de retirada (NF-e 55).
  // Ausente = nota como antes. Conferido aqui (B25d-20/B25d-30/leiaute) antes de montar a nota.
  operacaoFornecimento?: { codigo?: string | null; retirada?: LocalRetirada | null } | null
  // RD-107 · NT 2025.002 v1.60 grupo VD: chaves das NF-e de antecipação de pagamento que esta nota abate.
  chavesAntecipacao?: string[]
}

export const POST = withAuth(async (req: NextRequest, { userId }) => {
  try {
    const body = (await req.json()) as EmitirNFeBody

    if (!body.companyId) {
      return NextResponse.json({ ok: false, mensagem: 'companyId obrigatorio' }, { status: 400 })
    }
    if (body.companyId === 'consolidado' || body.companyId.startsWith('group_')) {
      return NextResponse.json(
        { ok: false, mensagem: 'NFe exige selecao de 1 empresa especifica' },
        { status: 400 }
      )
    }

    const negado = await guardaEmpresaFiscal({ userId, companyId: body.companyId, papelMinimo: 'membro', log: { notaTipo: 'nfe', operacao: 'emissao', endpoint: 'nfe/emitir' } })
    if (negado) return negado

    // RD-107 · cIndOp (B25d) + retirada (F01): só a escolha manual dos códigos 010104/010105 na NF-e 55 (decisão do CEO
    // 08/12). Falhou a conferência → 400 com o motivo, a nota não é montada nem transmitida.
    const codigoIndOp = String(body.operacaoFornecimento?.codigo ?? '').trim()
    let operacaoFornecimento: OperacaoFornecimento | undefined
    if (codigoIndOp) {
      const falhasIndOp = conferirOperacaoFornecimento({ modelo: 55, codigo: codigoIndOp, retirada: body.operacaoFornecimento?.retirada })
      if (falhasIndOp.length) {
        return NextResponse.json({ ok: false, mensagem: falhasIndOp.map((x) => x.mensagem).join(' '), falhas: falhasIndOp }, { status: 400 })
      }
      operacaoFornecimento = { codigo: normalizarCodigoIndOp(codigoIndOp)!, retirada: body.operacaoFornecimento?.retirada ?? {} }
    }

    // #9726 · NF-e de peças da OS em empresa que baixa estoque pela OS (modo 'baixar_estoque'): item de
    // faturamento tipo_item_sped '99 - Outras' (frio) NÃO pode ser faturado. Validação do SERVIDOR (não só
    // do front): rejeita a emissão real quando algum produto enviado é '99' — o operador troca o item de
    // faturamento na tela. Só vale para esse modo; as demais empresas seguem como hoje. A prévia/espelho não
    // é barrada aqui (a tela já marca a linha e exige a troca antes de emitir).
    if (body.osId && !body.apenasPrevia && body.manual?.itens?.length) {
      const { data: paramBaixa } = await supabaseAdmin
        .from('erp_oficina_parametros').select('modo_baixa_estoque').eq('company_id', body.companyId).maybeSingle()
      if ((paramBaixa?.modo_baixa_estoque ?? 'faturamento') === 'baixar_estoque') {
        const idsFat = [...new Set((body.manual.itens.map((i) => i.produtoId).filter(Boolean)) as string[])]
        if (idsFat.length) {
          const { data: prodsFat } = await supabaseAdmin
            .from('erp_produtos').select('id, tipo_item_sped, descricao, nome').eq('company_id', body.companyId).in('id', idsFat)
          const bloq99 = (prodsFat ?? []).filter((p) => (p.tipo_item_sped ?? '') === '99')
          if (bloq99.length) {
            const nomes = bloq99.map((p) => p.descricao || p.nome || p.id).join(', ')
            return NextResponse.json(
              { ok: false, mensagem: `Item 99 - Outras não pode ser faturado; troque o item de faturamento: ${nomes}` },
              { status: 400 })
          }
        }
      }
    }

    // #5684 · venda de veículo: carrega venda/perfil/título (recusa nota autorizada/em processamento — sem duplicar).
    let vendaVeic: Awaited<ReturnType<typeof carregarVendaVeiculo>> | undefined
    let veicMontado: ItemVeiculoMontado | undefined
    if (body.vendaVeiculoId) {
      vendaVeic = await carregarVendaVeiculo(body.companyId, body.vendaVeiculoId)
      if (vendaVeic.nfeStatusAtual === 'autorizada' || vendaVeic.nfeStatusAtual === 'processando') {
        return NextResponse.json({ ok: false, mensagem: `Esta venda já tem NF-e ${vendaVeic.nfeStatusAtual} — não emita de novo.` }, { status: 409 })
      }
      // #9787 (ajuste) · TODAS as operações do perfil (venda, consignacao_venda, etc.) emitem pelo fluxo normal —
      // o gate emite_nfe_autorizada foi removido: a única revenda (Alliance) está em homologação; o controle de
      // "vale fiscal ou não" é o ambiente_nfe (homologação × produção). A operação/CFOP sai pela origem do veículo.
      // Nota ligada ao título da venda (sem criar título novo): vai no registro como erp_receber_id.
      body.erpReceberId = vendaVeic.receberId ?? undefined
    }

    // #9787 marco 2 · ENTRADA (compra PF/PJ, troca) em PRÉVIA: carrega veículo + perfil + remetente. SÓ prévia.
    let entradaVeic: Awaited<ReturnType<typeof carregarEntradaVeiculo>> | undefined
    let entradaMontado: ItemVeiculoEntradaMontado | undefined
    if (body.entradaVeiculoId) {
      if (!body.operacaoEntrada) {
        return NextResponse.json({ ok: false, mensagem: 'operacaoEntrada obrigatória (compra_pf | compra_pj | troca_entrada)' }, { status: 400 })
      }
      entradaVeic = await carregarEntradaVeiculo(body.companyId, body.entradaVeiculoId, body.operacaoEntrada)
      // #9787 (ajuste) · entrada (tpNF=0) emite pelo fluxo normal: apenasPrevia=true → espelho; false → transmite.
      // Gate emite_nfe_autorizada removido (Alliance em homologação; ambiente_nfe controla produção × homologação).
    }

    // #9787 (ajuste) · DEVOLUÇÃO ao consignante (consignacao_retorno) — SAÍDA (tpNF=1), emite pelo fluxo normal.
    // Gate emite_nfe_autorizada removido (Alliance em homologação; ambiente_nfe controla produção × homologação).
    let retornoVeic: Awaited<ReturnType<typeof carregarConsignacaoRetorno>> | undefined
    if (body.consignacaoRetornoVeiculoId) {
      retornoVeic = await carregarConsignacaoRetorno(body.companyId, body.consignacaoRetornoVeiculoId)
    }

    // FASE 2 · ENTRADA em consignação (consignacao_entrada) — ENTRADA (tpNF=0), destinatário = consignante.
    let entradaConsigVeic: Awaited<ReturnType<typeof carregarConsignacaoEntrada>> | undefined
    if (body.consignacaoEntradaVeiculoId) {
      entradaConsigVeic = await carregarConsignacaoEntrada(body.companyId, body.consignacaoEntradaVeiculoId)
    }

    // Devolução de VENDA — ENTRADA (tpNF=0), destinatário = cliente da venda, refNFe da venda.
    let devolucaoVendaVeic: Awaited<ReturnType<typeof carregarDevolucaoVenda>> | undefined
    if (body.devolucaoVendaId) {
      devolucaoVendaVeic = await carregarDevolucaoVenda(body.companyId, body.devolucaoVendaId)
    }

    // RD-107 · grupo VD (decisão do CEO 08/12 "os dois, campo primeiro"): a nota de entrega do pedido cita SOZINHA as
    // notas de adiantamento (débito tipo 06) AUTORIZADAS desse pedido, além das chaves digitadas. Leitura tolerante:
    // sem a coluna tipo_nota_debito (migration ainda não aplicada) fica só o que veio digitado, como antes.
    let chavesAntecipacao = body.chavesAntecipacao ?? []
    if (body.pedidoId) {
      const { data: notasDebito, error: erroDebito } = await supabaseAdmin
        .from('erp_nfe_emitidas')
        .select('chave,status,finalidade,tipo_nota_debito,modelo')
        .eq('company_id', body.companyId).eq('pedido_id', body.pedidoId)
        .eq('finalidade', 'debito').eq('tipo_nota_debito', TIPO_NOTA_DEBITO_ANTECIPACAO).eq('status', 'autorizada')
      if (!erroDebito) chavesAntecipacao = unirChavesAntecipacao(chavesAntecipacaoDoPedido((notasDebito ?? []) as NotaEmitidaResumo[]), chavesAntecipacao)
    }
    // RD-107 · grupo VD: confere as chaves de antecipação ANTES de montar (VD01-10/VD03-05/10/20 da NT 2025.002 v1.60).
    if (chavesAntecipacao.length) {
      const falhasAnt = conferirAntecipacaoNota({ modelo: 55, chaves: chavesAntecipacao })
      if (falhasAnt.length) {
        return NextResponse.json({ ok: false, mensagem: falhasAnt.map((f) => f.mensagem).join(' '), regras: falhasAnt }, { status: 400 })
      }
    }

    const nfeReq = await buildNFeRequest({
      companyId: body.companyId,
      chavesAntecipacao,
      vendaVeiculo: vendaVeic,
      onVeiculoMontado: (m) => { veicMontado = m },
      entradaVeiculo: entradaVeic,
      onEntradaMontada: (m) => { entradaMontado = m },
      consignacaoRetorno: retornoVeic,
      consignacaoEntrada: entradaConsigVeic,
      devolucaoVenda: devolucaoVendaVeic,
      erpReceberId: vendaVeic ? undefined : body.erpReceberId,
      pedidoId: body.pedidoId,
      osId: body.osId,
      manual: body.manual,
      overrides: body.overrides,
      consumidorFinal: body.consumidorFinal,
    })

    // #9787 · ENTRADA em PRÉVIA: devolve só o ESPELHO para conferência (sem transmitir, sem gravar). Quando a
    // operação está liberada (emite_nfe_autorizada) e apenasPrevia=false, NÃO retorna aqui — cai no caminho de
    // validação + transmissão abaixo (o mesmo motor da venda), agora com tpNF=0 e PIS/COFINS do perfil.
    if ((entradaVeic || devolucaoVendaVeic) && body.apenasPrevia) {
      // Espelho da ENTRADA/DEVOLUÇÃO pelo MESMO montador da venda (notaEspelhoDeNFeReq): devolve `destinatario`
      // (contraparte), consumidorFinal, ibsCbs por item, totais.ibsCbs e o `danfe` completo. Fix da DEVOLUÇÃO de venda
      // (#7588): o card de conferência de /dashboard/revenda/vendas e o espelho em PDF (espelhoPdf) leem
      // `nota.destinatario` — a versão anterior só trazia `remetente`, então o card derrubava a página (error boundary:
      // "This page couldn't load") e a emissão real nunca era confirmada. A ficha do veículo (/revenda/veiculo, modal
      // previaEnt) lê `nota.remetente`: mantido como ALIAS da contraparte para não regredir as entradas de compra/
      // consignação. Nada é removido; o DANFE do espelho continua como ENTRADA (tpNF=0).
      const espelho = await notaEspelhoDeNFeReq(nfeReq, body.companyId)
      const nota = {
        ...espelho,
        tipoOperacao: 'entrada' as const,
        operacao: (entradaVeic ?? devolucaoVendaVeic)!.operacao,
        remetente: {
          razaoSocial: espelho.destinatario.razaoSocial,
          documento: espelho.destinatario.documento,
          tipoDocumento: espelho.destinatario.tipoDocumento,
          endereco: espelho.destinatario.endereco,
        },
        danfe: { ...espelho.danfe, tipoOperacao: 0 as const },
      }
      return NextResponse.json({
        ok: true,
        previa: {
          informacoesComplementares: nfeReq.observacoes ?? '',
          tamanho: (nfeReq.observacoes ?? '').length,
          limite: LIMITE_INF_CPL,
          avisoIbpt: null,
          nota,
          ...(entradaMontado?.avisos.length ? { avisosVeiculo: entradaMontado.avisos } : {}),
        },
      })
    }

    // OS-0179: toda falha da emissão deixa rastro (tentativa; recusa da Focus → nota 'rejeitada' + payload).
    // Vínculos da origem vão também na nota rejeitada, para ela aparecer na OS/pedido/título certo.
    const ctxEmissao: ContextoEmissaoNFe = {
      companyId: body.companyId, userId, notaTipo: 'nfe', operacao: 'emissao', endpoint: 'nfe/emitir', nfeReq,
      vinculos: {
        ...(body.erpReceberId ? { erp_receber_id: body.erpReceberId } : {}),
        ...(body.pedidoId ? { pedido_id: body.pedidoId } : {}),
        ...(body.osId ? {
          os_id: body.osId,
          justificativa_divergencia: body.justificativaDivergencia?.trim() || null,
          valor_esperado_os: body.valorEsperadoOs ?? null,
        } : {}),
      },
    }
    try {
      // #9787 (ajuste) · ENTRADA/DEVOLUÇÃO: a contraparte (vendedor PF / fornecedor) tem de estar completa. Diz QUAL
      // campo falta (nome, documento, endereço com município/UF), em vez da mensagem genérica do validador. A prévia
      // não chega aqui (retorna antes); vale para a emissão real (apenasPrevia=false).
      const contraparte = entradaVeic ?? retornoVeic ?? devolucaoVendaVeic
      if (contraparte) {
        const faltam = camposFaltandoRemetenteEntrada(contraparte.remetente)
        if (faltam.length) {
          throw new FiscalError('PAYLOAD_INVALIDO', mensagemRemetenteEntradaIncompleto(contraparte.operacao, contraparte.remetente.tipo, faltam))
        }
      }
      validateNFeRequest(nfeReq)
    } catch (e) {
      if (!body.apenasPrevia) await registrarFalhaEmissaoNFe(ctxEmissao, e)
      throw e
    }

    const valorProdutos = nfeReq.itens.reduce((acc, i) => acc + i.valorTotal, 0)

    // Lei 12.741/2012 (Transparência Fiscal) · #70 — "valor aproximado dos tributos" nas Informações
    // Complementares (tag infCpl → campo Focus informacoes_adicionais_contribuinte, mapeado no emitirNFe).
    // FONTE LEGAL: Lei 12.741/2012 art. 1º caput — exigido nos documentos "emitidos por ocasião da VENDA
    // AO CONSUMIDOR" (regul. Decreto 8.264/2014). Operação entre contribuintes para REVENDA (B2B) NÃO é
    // venda ao consumidor → o bloco não entra. REGRA NO CÓDIGO (não no acaso): só compõe quando o
    // destinatário é consumidor final. Sinal disponível: indicador de IE do destinatário — contribuinte
    // com IE (indIEDest=1, ex.: CIDIMAR/revenda) não é consumidor final; não-contribuinte/isento (9/2) e
    // NFC-e são. (Refinamento futuro: indFinal explícito; hoje o indIEDest já exclui a revenda B2B.)
    // SIMPLES: percentual único (percentual_total_tributos_sn) × valor da nota. REGIME NORMAL: tabela
    // IBPT por item (NCM, EX, UF do destinatário, origem — a Focus NÃO calcula, provado no dado). Só
    // quando lei12741_ativo=true, consumidor_final e empresa NÃO estrangeira. CONCATENA (não sobrescreve).
    // Ordem (pedido Jordana 20/10): observação da origem (pedido) primeiro, depois os textos legais (Simples, 12.741).
    // UF/NCM sem linha na versão vigente → a nota SAI sem o valor daquele item + AVISO (nunca trava, nunca
    // inventa). FONTES: Lei 12.741/2012 art.1º; Decreto 8.264/2014; Ajuste SINIEF 20/2012 (origem).
    let avisoIbpt: string | null = null
    const fontesIbpt = new Set<'ibpt_empresa' | 'tabela_generica'>()
    {
      const { data: cfg12741 } = await supabaseAdmin
        .from('erp_fiscal_provider_config')
        .select('lei12741_ativo, percentual_total_tributos_sn, lei12741_observacao_template, regime_tributario, opcao_simples_nacional')
        .eq('company_id', body.companyId).eq('provider', 'focusnfe').eq('ativo', true).maybeSingle()
      const { data: emp12741 } = await supabaseAdmin
        .from('companies').select('pais').eq('id', body.companyId).maybeSingle()
      const ehEstrangeira = !!(emp12741?.pais && !/^\s*(brasil|brazil|br)\s*$/i.test(String(emp12741.pais)))
      const ehConsumidorFinal = nfeReq.consumidorFinal === true
      const pctTrib = Number(cfg12741?.percentual_total_tributos_sn ?? 0)
      const ehSimples = /simples/i.test(String(cfg12741?.regime_tributario ?? '')) || cfg12741?.opcao_simples_nacional != null
      const fmt = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

      if (cfg12741?.lei12741_ativo === true && ehConsumidorFinal && valorProdutos > 0 && !ehEstrangeira) {
        if (ehSimples && Number.isFinite(pctTrib) && pctTrib > 0) {
          // Simples: percentual único do regime (não usa a tabela IBPT).
          const valorAprox = Math.round((pctTrib / 100) * valorProdutos * 100) / 100
          const template = (typeof cfg12741?.lei12741_observacao_template === 'string' && cfg12741.lei12741_observacao_template.trim())
            ? cfg12741.lei12741_observacao_template.trim()
            : 'Valor aproximado dos tributos: R$ {valor} ({percentual}%) — Fonte: Simples Nacional, Lei 12.741/2012'
          const bloco = template.replace(/\{valor\}/g, fmt(valorAprox)).replace(/\{percentual\}/g, fmt(pctTrib))
          nfeReq.observacoes = [nfeReq.observacoes, bloco].map((s) => (s ?? '').trim()).filter(Boolean).join(' | ')
        } else if (!ehSimples) {
          // Regime normal: soma por item da tabela IBPT vigente (federal por origem + estadual + municipal).
          const ufDest = (nfeReq.destinatario?.endereco?.uf ?? '').trim()
          let vFed = 0, vEst = 0, vMun = 0, versaoIbpt = ''
          const semLinha: string[] = []
          // IBPT por empresa (CEO 28/09): com o uso liberado, 1º a consulta da PRÓPRIA empresa (cache → API); sem
          // token/erro/IBPT fora do ar → tabela genérica. Federal = Nacional (origem 0) ou Importado (demais origens).
          const { data: cfgIbptNfe } = await supabaseAdmin.from('erp_fiscal_provider_config').select('ibpt_empresa_nas_notas')
            .eq('company_id', body.companyId).eq('ativo', true).limit(1).maybeSingle()
          const usarIbptEmpresa = !!(cfgIbptNfe as { ibpt_empresa_nas_notas?: boolean } | null)?.ibpt_empresa_nas_notas
          const { data: empCnpj } = usarIbptEmpresa ? await supabaseAdmin.from('companies').select('cnpj').eq('id', body.companyId).maybeSingle() : { data: null }
          for (const it of nfeReq.itens) {
            let row: Record<string, unknown> | null | undefined = null
            const ncmIt = (it.ncm ?? '').replace(/\D/g, '')
            if (usarIbptEmpresa && ncmIt.length === 8 && ufDest.length === 2) {
              const emp = await aliquotaIbptEmpresa(body.companyId, String((empCnpj as { cnpj?: string | null } | null)?.cnpj ?? ''), {
                tipo: 'produto', codigo: ncmIt, uf: ufDest, ex: Number(it.exTipi || 0) || 0, descricao: it.descricao || 'produto',
                unidadeMedida: it.unidade || 'UN', valor: Number(it.valorUnitario) || 1, gtin: null,
              })
              const origemNac = String(it.origem ?? '0') === '0'
              const fed = origemNac ? emp?.nacional : emp?.importado
              if (emp && fed != null) {
                row = { federal: fed, estadual: emp.estadual ?? 0, municipal: emp.municipal ?? 0, total: fed + (emp.estadual ?? 0) + (emp.municipal ?? 0), versao: emp.versao }
                fontesIbpt.add('ibpt_empresa')
              }
            }
            if (!row) {
              const { data: al } = await supabaseAdmin.rpc('fn_ibpt_aliquota_vigente', {
                p_ncm: it.ncm, p_ex: it.exTipi ?? '0', p_uf: ufDest || null, p_origem: it.origem ?? null,
              })
              row = Array.isArray(al) ? (al[0] as Record<string, unknown> | undefined) : (al as Record<string, unknown> | null)
              if (row && row.total != null) fontesIbpt.add('tabela_generica')
            }
            if (!row || row.total == null) {
              const n = (it.ncm ?? '').replace(/\D/g, '')
              if (n && !semLinha.includes(n)) semLinha.push(n)
              continue
            }
            vFed += it.valorTotal * Number(row.federal ?? 0) / 100
            vEst += it.valorTotal * Number(row.estadual ?? 0) / 100
            vMun += it.valorTotal * Number(row.municipal ?? 0) / 100
            if (!versaoIbpt && row.versao) versaoIbpt = String(row.versao)
          }
          const round2 = (n: number) => Math.round(n * 100) / 100
          vFed = round2(vFed); vEst = round2(vEst); vMun = round2(vMun)
          if (vFed + vEst + vMun > 0) {
            const pct = (v: number) => fmt(round2(v / valorProdutos * 100))
            const bloco = `Valor aprox. dos tributos: R$ ${fmt(vFed)} Federal (${pct(vFed)}%), R$ ${fmt(vEst)} Estadual (${pct(vEst)}%) e R$ ${fmt(vMun)} Municipal (${pct(vMun)}%). Fonte: IBPT${versaoIbpt ? ' ' + versaoIbpt : ''}`
            nfeReq.observacoes = [nfeReq.observacoes, bloco].map((s) => (s ?? '').trim()).filter(Boolean).join(' | ')
          }
          if (semLinha.length) {
            avisoIbpt = `Lei 12.741: ${semLinha.length} NCM(s) sem alíquota IBPT na UF ${ufDest || '?'} / versão vigente (${semLinha.slice(0, 10).join(', ')}${semLinha.length > 10 ? '…' : ''}). A nota SAIU, sem esses itens no valor de tributos — atualize a tabela IBPT ou confira o NCM.`
          }
        }
      }
    }

    // Prévia / edição das Informações Complementares (pedido Jordana 20/10). O texto composto acima (observação do
    // pedido + Simples/crédito + Lei 12.741) é o que a tela mostra; o editado substitui por inteiro. Acima do limite do
    // campo a nota NÃO sai (o provedor cortaria calado) — a tela avisa antes.
    nfeReq.observacoes = textoInformacoesComplementares(nfeReq.observacoes, body.informacoesComplementares)
    if (operacaoFornecimento) nfeReq.operacaoFornecimento = operacaoFornecimento
    const tamanhoInfCpl = (nfeReq.observacoes ?? '').length
    // ST retido a consumidor final (NT 2018.005 v1.30): quando a operação é a consumidor final e há item CST
    // 60/500 sem os campos de ST retido, a nota SAI sem esses campos (o validador não barra — a SEFAZ não os
    // exige nesse caso). AVISO, não bloqueio: se a UF rejeitar, o operador preenche no cadastro do produto.
    const avisoStRet = (ehConsumidorFinalNFe(nfeReq) && nfeReq.itens.some(itemStRetIncompleto))
      ? 'Para consumidor final, o ICMS ST retido não é obrigatório; se a SEFAZ rejeitar, preencha no cadastro do produto (bloco Fiscal).'
      : null
    if (body.apenasPrevia) {
      // #7641 etapa 2 · card de conferência: além do texto das Informações Complementares, devolve um
      // RESUMO estruturado da nota montada (sem emitir, sem gravar) para o operador conferir antes de enviar.
      // Puramente aditivo — não altera a emissão nem a regra de cálculo.
      const nota = await notaEspelhoDeNFeReq(nfeReq, body.companyId)
      return NextResponse.json({
        ok: true,
        // #11424 · avisoCreditoSN (soft-gate): a nota sai sem o crédito de ICMS do mês porque a competência não foi
        // lançada — o operador vê antes de enviar. NÃO bloqueia a emissão (decisão alerta×bloqueio é do Eng. Chefe).
        previa: { informacoesComplementares: nfeReq.observacoes ?? '', tamanho: tamanhoInfCpl, limite: LIMITE_INF_CPL, avisoIbpt, avisoCreditoSN: nfeReq.avisoCreditoSN ?? null, avisoStRet, nota },
      })
    }
    if (excedeLimiteInfCpl(nfeReq.observacoes)) {
      return NextResponse.json({ ok: false, mensagem: mensagemLimiteInfCpl(tamanhoInfCpl) }, { status: 400 })
    }

    // #11424 (revisão) · opção (b): se a empresa pediu BLOQUEIO (credito_sn_bloqueia_sem_mes) e o crédito do MÊS não
    // foi lançado, NÃO transmite — devolve o alerta como erro para o operador lançar o mês. Default (coluna false) =
    // opção (a): emite com o último valor conhecido e o avisoCreditoSN é só informativo (surfado na resposta e na tela).
    if (nfeReq.creditoMesFaltante) {
      const { data: cfgBloq } = await supabaseAdmin
        .from('erp_fiscal_provider_config')
        .select('credito_sn_bloqueia_sem_mes')
        .eq('company_id', body.companyId).eq('provider', 'focusnfe').eq('ativo', true).maybeSingle()
      if ((cfgBloq as { credito_sn_bloqueia_sem_mes?: boolean } | null)?.credito_sn_bloqueia_sem_mes === true) {
        return NextResponse.json({ ok: false, mensagem: nfeReq.avisoCreditoSN ?? 'Crédito de ICMS do Simples do mês não lançado — lance a competência antes de emitir.', avisoCreditoSN: nfeReq.avisoCreditoSN ?? null }, { status: 400 })
      }
    }

    // RD-107 · Ajuste SINIEF 29/2026 (vigência 14/12/2026, rej. 679): NF-e de saída (mod. 55) não pode referenciar
    // NFC-e (mod. 65) na NFref — exceto NF-e complementar/devolução. A regra (data configurável, exceções, modelo 65
    // pela chave) vive no banco em fn_fiscal_nfe_valida_ref_nfce (#8229); aqui só a consultamos no PRÉ-ENVIO e, se ela
    // vetar, bloqueamos a transmissão citando o motivo legal. Só chamamos quando há documento referenciado (sem
    // referência, nada a validar), evitando round-trip no caminho comum.
    if (nfeReq.chaveReferenciada) {
      const tpNf = nfeReq.tipoOperacao === 0 ? 0 : 1
      const finNfe =
        nfeReq.finalidade === 'complementar' ? 2 : nfeReq.finalidade === 'ajuste' ? 3 : nfeReq.finalidade === 'devolucao' ? 4 : 1
      const { data: vereditoRefNfce, error: erroRefNfce } = await supabaseAdmin.rpc('fn_fiscal_nfe_valida_ref_nfce', {
        p_tp_nf: tpNf,
        p_fin_nfe: finNfe,
        p_chaves_ref: [nfeReq.chaveReferenciada],
      })
      if (erroRefNfce) {
        // Falha ao consultar a regra NÃO libera emissão ilegal: a SEFAZ ainda rejeita com 679. Só registramos e
        // seguimos (defesa em profundidade), para não travar toda emissão por um erro transitório do banco.
        console.error('[nfe/emitir] fn_fiscal_nfe_valida_ref_nfce falhou', erroRefNfce.message)
      } else if (vereditoRefNfce && (vereditoRefNfce as { ok?: boolean }).ok === false) {
        const v = vereditoRefNfce as { codigo?: string; mensagem?: string; chave_vedada?: string }
        return NextResponse.json(
          {
            ok: false,
            codigo: v.codigo ?? '679',
            mensagem:
              v.mensagem ??
              'NF-e de saída não pode referenciar NFC-e (rejeição 679 — Ajuste SINIEF 32/2025 com redação do Ajuste SINIEF 29/2026). Exceção: NF-e complementar.',
            chaveVedada: v.chave_vedada ?? null,
          },
          { status: 400 },
        )
      }
    }

    const svc = await createFiscalService(body.companyId, { ambienteOverride: body.ambiente, tipo: 'nfe' })
    let resposta
    try {
      resposta = await svc.emitirNFe(nfeReq)
    } catch (e) {
      await registrarFalhaEmissaoNFe(ctxEmissao, e, svc.ambiente)
      throw e
    }
    // ICMS/IPI totais = soma do que cada item traz. Sem isso, a tela de NF-e emitidas mostrava
    // "ICMS: —" nas notas NORMAIS (mesma lacuna que o #1361 fechou só na devolução). A RPC
    // fn_registrar_nfe_emitida já lê valor_icms/valor_ipi do p_dados.
    const valorIcms = Number(nfeReq.itens.reduce((acc, i) => acc + Number(i.icms?.valor ?? 0), 0).toFixed(2))
    const valorIpi = Number(nfeReq.itens.reduce((acc, i) => acc + Number(i.ipi?.valor ?? 0), 0).toFixed(2))

    const dadosRegistro = {
      chave: resposta.chave,
      numero: resposta.numero,
      serie: nfeReq.serie,
      protocolo: resposta.protocolo,
      natureza_operacao: nfeReq.naturezaOperacao,
      finalidade: nfeReq.finalidade,
      valor_total: valorProdutos,
      valor_produtos: valorProdutos,
      valor_icms: valorIcms,
      valor_ipi: valorIpi,
      emitente_cnpj: nfeReq.emitente.cnpj,
      emitente_razao_social: nfeReq.emitente.razaoSocial,
      emitente_inscricao_estadual: nfeReq.emitente.inscricaoEstadual,
      destinatario_cnpj: nfeReq.destinatario.cnpj,
      destinatario_cpf: nfeReq.destinatario.cpf,
      destinatario_razao_social: nfeReq.destinatario.razaoSocial,
      destinatario_email: nfeReq.destinatario.email,
      destinatario_endereco: nfeReq.destinatario.endereco,
      status: resposta.status,
      motivo_rejeicao: resposta.motivoRejeicao,
      xml_url: resposta.xmlUrl,
      danfe_url: resposta.danfeUrl,
    }

    const { data: registroId, error: rpcErr } = await supabaseAdmin.rpc(
      'fn_registrar_nfe_emitida',
      {
        p_company_id: body.companyId,
        p_erp_receber_id: body.erpReceberId ?? null,
        p_provider_reference: resposta.providerReference,
        p_ambiente: svc.ambiente,
        p_dados: dadosRegistro,
        p_itens: nfeReq.itens,
        p_provider_raw: resposta.providerRaw ?? null,
      }
    )

    await registrarTentativaEmissaoNFe(ctxEmissao, resposta, (registroId as string | null) ?? null)

    if (rpcErr) {
      return NextResponse.json(
        {
          ok: false,
          mensagem: `NFe emitida mas erro registrar: ${rpcErr.message}`,
          providerReference: resposta.providerReference,
        },
        { status: 500 }
      )
    }

    // Persiste o payload EXATO enviado à Focus (sem cert/token — vão no header) para depurar
    // rejeições sem reconstruir no escuro (espelho do que a NFS-e já faz). fn_registrar_nfe_emitida
    // não tem param p_payload_enviado → grava via UPDATE separado. Vale também para nota REJEITADA
    // (a rota registra a nota mesmo rejeitada), que é justamente o caso a depurar (ex.: 938 do ST).
    if (registroId && resposta.payloadEnviado != null) {
      await supabaseAdmin
        .from('erp_nfe_emitidas')
        .update({ payload_enviado: resposta.payloadEnviado })
        .eq('id', registroId)
    }

    // IBPT por empresa · grava a(s) fonte(s) dos tributos aproximados usadas na nota
    if (registroId && fontesIbpt.size > 0) {
      await supabaseAdmin.from('erp_nfe_emitidas').update({ ibpt_fonte: Array.from(fontesIbpt).sort().join('+') }).eq('id', registroId)
    }

    // Guarda o XML autorizado (o RESULTADO) — só quando já autorizada; se 'processando', o XML sai depois
    // (backfill/consulta). Best-effort: guardarXmlNota nunca lança. Também grava o vTotTrib (Lei 12.741).
    if (registroId && resposta.status === 'autorizada') {
      await guardarXmlNota(registroId)
    }

    // FIX-NFE-ICMS-ORIGEM-v1 · vinculo pedido_id (anti-duplicata)
    // fn_registrar_nfe_emitida nao tem param p_pedido_id · grava via UPDATE
    // separado pra que o NFeCard consiga achar a nota (.eq('pedido_id', ...))
    if (registroId && body.pedidoId) {
      await supabaseAdmin
        .from('erp_nfe_emitidas')
        .update({ pedido_id: body.pedidoId })
        .eq('id', registroId)
    }

    // #5684 · liga a nota à venda do veículo (veic_venda.nfe_id) — também quando rejeitada, para a tela mostrar o motivo e
    // permitir reenviar. A entrega continua exigindo status 'autorizada' (fn_veic_venda_entregar).
    if (registroId && vendaVeic) {
      await supabaseAdmin.from('veic_venda').update({ nfe_id: registroId }).eq('id', vendaVeic.vendaId).eq('company_id', body.companyId)
    }

    // #nfe-entrada-veiculo · liga a nota de ENTRADA (compra PF/PJ/troca) e a DEVOLUÇÃO ao consignante ao VEÍCULO pelo
    // vínculo genérico origem_tipo/origem_id (a venda liga por veic_venda.nfe_id acima) — para a ficha do veículo
    // listar a nota com status/ambiente/CFOP/natureza/DANFE/XML. Update leve pós-registro; nunca derruba a emissão.
    if (registroId && body.entradaVeiculoId) {
      const { error: oErr } = await supabaseAdmin.from('erp_nfe_emitidas')
        .update({ origem_tipo: 'veic_entrada', origem_id: body.entradaVeiculoId })
        .eq('id', registroId).eq('company_id', body.companyId)
      if (oErr) console.error('[nfe/emitir] origem da entrada não vinculada', registroId, oErr.message)
    }
    if (registroId && body.consignacaoRetornoVeiculoId) {
      const { error: oErr } = await supabaseAdmin.from('erp_nfe_emitidas')
        .update({ origem_tipo: 'veic_consignacao_retorno', origem_id: body.consignacaoRetornoVeiculoId })
        .eq('id', registroId).eq('company_id', body.companyId)
      if (oErr) console.error('[nfe/emitir] origem da devolução não vinculada', registroId, oErr.message)
    }
    // FASE 2 · origem da ENTRADA em consignação (para a ficha do veículo listar a nota).
    if (registroId && body.consignacaoEntradaVeiculoId) {
      const { error: oErr } = await supabaseAdmin.from('erp_nfe_emitidas')
        .update({ origem_tipo: 'veic_consignacao_entrada', origem_id: body.consignacaoEntradaVeiculoId })
        .eq('id', registroId).eq('company_id', body.companyId)
      if (oErr) console.error('[nfe/emitir] origem da entrada em consignação não vinculada', registroId, oErr.message)
    }
    // Revenda · DEVOLUÇÃO DE VENDA · nota de ENTRADA (revenda recebe o veículo de volta). Liga a nota ao veículo
    // (origem_tipo/origem_id) e grava o vínculo na própria venda (veic_venda.devolucao_nfe_id) — trava a reemissão.
    // Best-effort pós-registro; nunca derruba a emissão.
    if (registroId && body.devolucaoVendaId && devolucaoVendaVeic) {
      const { error: oErr } = await supabaseAdmin.from('erp_nfe_emitidas')
        .update({ origem_tipo: 'veic_devolucao', origem_id: devolucaoVendaVeic.veiculo.id })
        .eq('id', registroId).eq('company_id', body.companyId)
      if (oErr) console.error('[nfe/emitir] origem da devolução de venda não vinculada', registroId, oErr.message)
      const { error: vErr } = await supabaseAdmin.from('veic_venda')
        .update({ devolucao_nfe_id: registroId })
        .eq('id', body.devolucaoVendaId).eq('company_id', body.companyId)
      if (vErr) console.error('[nfe/emitir] devolucao_nfe_id da venda não gravado', registroId, vErr.message)
    }

    // Revenda · FASE 1 (fundação) · a nota passa a pertencer a uma NEGOCIAÇÃO (o "negócio"). Best-effort,
    // pós-registro, espelhando o vínculo de origem acima — NÃO toca o payload/retorno da SEFAZ. Compra
    // (entrada) → tipo 'compra'; venda → tipo 'venda'. A RPC reutiliza o negócio aberto do veículo
    // (idempotente em reemissão). Os tipos troca/consignacao/devolucao entram na FASE 2.
    if (registroId && body.vendaVeiculoId) {
      // FASE 2b · venda de CONSIGNADO vincula ao MESMO negócio da consignação (lado saída), chaveado pelo ID do
      // VEÍCULO (igual à entrada/retorno). Venda normal segue como negócio 'venda' à parte (id da venda, Fase 1).
      const ehConsignada = vendaVeic?.operacaoNome === 'consignacao_venda'
      const { error: nErr } = await supabaseAdmin.rpc('fn_revenda_negociacao_vincular_nota', {
        p_company_id: body.companyId, p_nota_id: registroId,
        p_tipo: ehConsignada ? 'consignacao_venda' : 'venda',
        p_veiculo_id: ehConsignada ? vendaVeic?.veiculo.id : body.vendaVeiculoId,
      })
      if (nErr) console.error('[nfe/emitir] negociação da venda não vinculada', registroId, nErr.message)
    }
    if (registroId && body.entradaVeiculoId) {
      const { error: nErr } = await supabaseAdmin.rpc('fn_revenda_negociacao_vincular_nota', {
        p_company_id: body.companyId, p_nota_id: registroId, p_tipo: 'compra', p_veiculo_id: body.entradaVeiculoId,
      })
      if (nErr) console.error('[nfe/emitir] negociação da compra não vinculada', registroId, nErr.message)
    }
    // FASE 2 · consignação: entrada e retorno pertencem à MESMA negociação tipo 'consignacao' (a RPC decide o lado
    // e reutiliza o negócio aberto do veículo). Best-effort — NÃO toca o payload/retorno da SEFAZ.
    if (registroId && body.consignacaoEntradaVeiculoId) {
      const { error: nErr } = await supabaseAdmin.rpc('fn_revenda_negociacao_vincular_nota', {
        p_company_id: body.companyId, p_nota_id: registroId, p_tipo: 'consignacao_entrada', p_veiculo_id: body.consignacaoEntradaVeiculoId,
      })
      if (nErr) console.error('[nfe/emitir] negociação da consignação (entrada) não vinculada', registroId, nErr.message)
    }
    if (registroId && body.consignacaoRetornoVeiculoId) {
      const { error: nErr } = await supabaseAdmin.rpc('fn_revenda_negociacao_vincular_nota', {
        p_company_id: body.companyId, p_nota_id: registroId, p_tipo: 'consignacao_retorno', p_veiculo_id: body.consignacaoRetornoVeiculoId,
      })
      if (nErr) console.error('[nfe/emitir] negociação da consignação (retorno) não vinculada', registroId, nErr.message)
    }

    // chamado #20 Fase 3 · vincula a nota à OS e persiste a justificativa da divergência de valor
    // (§8.1) no registro — recuperável meses depois ("por que a NF saiu menor que a OS?").
    if (registroId && body.osId) {
      await supabaseAdmin
        .from('erp_nfe_emitidas')
        .update({
          os_id: body.osId,
          justificativa_divergencia: body.justificativaDivergencia?.trim() || null,
          valor_esperado_os: body.valorEsperadoOs ?? null,
        })
        .eq('id', registroId)
    }

    return NextResponse.json({
      ok: resposta.ok,
      nfeId: registroId,
      status: resposta.status,
      numero: resposta.numero,
      chave: resposta.chave,
      xmlUrl: resposta.xmlUrl,
      danfeUrl: resposta.danfeUrl,
      motivoRejeicao: resposta.motivoRejeicao,
      providerReference: resposta.providerReference,
      // #11424 (revisão) · alerta VISÍVEL: emitida com o último valor conhecido do crédito (mês não lançado). A tela mostra.
      avisoCreditoSN: nfeReq.avisoCreditoSN ?? null,
      ambiente: svc.ambiente,
      ...(avisoIbpt ? { avisoIbpt } : {}),
      ...(veicMontado?.avisos.length ? { avisosVeiculo: veicMontado.avisos } : {}),
    })
  } catch (err) {
    if (isFiscalError(err)) {
      return NextResponse.json(err.toJSON(), { status: 502 })
    }
    return NextResponse.json(
      { ok: false, mensagem: (err as Error)?.message ?? 'Erro interno' },
      { status: 500 }
    )
  }
})
