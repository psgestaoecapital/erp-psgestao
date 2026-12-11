import { NextRequest, NextResponse } from 'next/server'
import { withAuth } from '@/lib/withAuth'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { createFiscalService } from '@/lib/fiscal/service'
import { buildNFeRequest, type NFeBuilderItemInput } from '@/lib/fiscal/nfe-builder'
import { validateNFeRequest } from '@/lib/fiscal/nfe-validator'
import { isFiscalError } from '@/lib/fiscal/errors'
import { notaEspelhoDeNFeReq } from '@/lib/fiscal/espelhoNota'
import { guardaEmpresaFiscal } from '@/lib/auth/assertAcessoEmpresa'
import { combinarObsDevolucao } from '@/lib/fiscal/obsDevolucaoTexto'
import { excedeLimiteInfCpl, mensagemLimiteInfCpl } from '@/lib/fiscal/informacoesComplementares'
import { registrarFalhaEmissaoNFe, registrarTentativaEmissaoNFe, type ContextoEmissaoNFe } from '@/lib/fiscal/nfeRecusa'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

interface DevolucaoBody {
  companyId: string
  // Opcional: quando a nota de entrada não está vinculada a um fornecedor cadastrado, o destinatário é resolvido
  // pelo EMITENTE da nota (fornecedor de mesmo CNPJ, se houver; senão os próprios dados do emitente).
  fornecedorId?: string
  chaveCompra: string
  itens: NFeBuilderItemInput[]
  naturezaOperacao?: string
  // Texto livre do operador p/ as Informações Complementares (infCpl). Preservado + linha automática da origem.
  observacoesUsuario?: string
  ambiente?: 'homologacao' | 'producao'
  // devolucao-icms-espelho: CSOSN da devolucao (editavel na tela, default = config da empresa).
  // Aplicado a cada item que tem ICMS a devolver (base/valor espelhados da entrada).
  csosnIcms?: string
  // Lei Kandir: o FRETE entra na base do ICMS. A devolucao precisa declarar frete/seguro/outras/desconto
  // para o total (vNF) bater com a base do ICMS (ex.: produtos 370 + frete 55 = total 425 = base ICMS).
  frete?: number
  seguro?: number
  outrasDespesas?: number
  desconto?: number
  modalidadeFrete?: number
  // #5722 · grupo de transporte (opcional): transportador, veículo e volumes. Sem preencher = como hoje.
  transporte?: {
    transportador?: { nome?: string; cnpj?: string; cpf?: string; inscricaoEstadual?: string; endereco?: string; municipio?: string; uf?: string }
    veiculo?: { placa?: string; uf?: string; rntc?: string }
    volumes?: Array<{ quantidade?: number; especie?: string; pesoLiquido?: number; pesoBruto?: number; marca?: string; numero?: string }>
  }
  // #9724 (decisão B) · apenasPrevia=true só monta a nota e devolve o resumo p/ o espelho em PDF — não emite, não grava.
  apenasPrevia?: boolean
}

export const POST = withAuth(async (req: NextRequest, { userId }) => {
  try {
    const body = (await req.json()) as DevolucaoBody

    if (!body.companyId) {
      return NextResponse.json({ ok: false, mensagem: 'companyId obrigatorio' }, { status: 400 })
    }
    if (body.companyId === 'consolidado' || body.companyId.startsWith('group_')) {
      return NextResponse.json(
        { ok: false, mensagem: 'NFe exige selecao de 1 empresa especifica' },
        { status: 400 }
      )
    }

    const chaveCompra = (body.chaveCompra ?? '').replace(/\D/g, '')
    if (chaveCompra.length !== 44) {
      return NextResponse.json(
        { ok: false, mensagem: 'Chave da NFe de compra precisa ter 44 digitos' },
        { status: 400 }
      )
    }
    if (!Array.isArray(body.itens) || body.itens.length === 0) {
      return NextResponse.json(
        { ok: false, mensagem: 'Informe pelo menos 1 item para devolver' },
        { status: 400 }
      )
    }

    const negado = await guardaEmpresaFiscal({ userId, companyId: body.companyId, papelMinimo: 'membro', log: { notaTipo: 'nfe', operacao: 'devolucao', endpoint: 'nfe/devolucao' } })
    if (negado) return negado

    // Nota de compra de origem: emitente (p/ resolver o destinatário quando não há fornecedor cadastrado) e
    // número/série/data (p/ a referência nas Informações Complementares). Lida UMA vez.
    const { data: notaRec } = await supabaseAdmin
      .from('erp_nfe_recebidas')
      .select('emitente_cnpj, emitente_razao, emitente_ie, emitente_uf, numero, serie, data_emissao')
      .eq('company_id', body.companyId)
      .eq('chave_acesso', chaveCompra)
      .maybeSingle()

    // Destinatário da devolução = fornecedor. Fontes, em ordem (o botão "Devolver" dos Documentos Recebidos abre
    // a tela sem fornecedor quando a nota de entrada veio da Distribuição DF-e sem fornecedor_id — prova RD-38,
    // nota real 1818330 da KGF): 1) fornecedorId informado; 2) fornecedor ATIVO de mesmo CNPJ do emitente;
    // 3) sem cadastro: os próprios dados do emitente da nota (CNPJ/razão/IE/UF), sem criar cadastro automático.
    const cnpjEmit = String(notaRec?.emitente_cnpj ?? '').replace(/\D/g, '')
    let fornecedorId = (body.fornecedorId ?? '').trim() || null
    if (!fornecedorId && (cnpjEmit.length === 11 || cnpjEmit.length === 14)) {
      const { data: candidatos } = await supabaseAdmin
        .from('erp_fornecedores')
        .select('id, cnpj_cpf, cpf_cnpj, created_at')
        .eq('company_id', body.companyId)
        .eq('ativo', true)
      const match = (candidatos ?? [])
        .filter((c) => String(c.cnpj_cpf ?? c.cpf_cnpj ?? '').replace(/\D/g, '') === cnpjEmit)
        .sort((a, b) => String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')))[0]
      if (match) fornecedorId = String(match.id)
    }

    let forn: {
      id: string; razao_social: string | null; nome_fantasia: string | null
      cnpj_cpf: string | null; cpf_cnpj: string | null; ie: string | null; contribuinte_icms: string | null
      email: string | null; logradouro: string | null; numero: string | null; complemento: string | null
      bairro: string | null; cidade: string | null; uf: string | null; cep: string | null
    } | null = null
    if (fornecedorId) {
      const { data, error: errForn } = await supabaseAdmin
        .from('erp_fornecedores')
        .select('id, razao_social, nome_fantasia, cnpj_cpf, cpf_cnpj, ie, contribuinte_icms, email, logradouro, numero, complemento, bairro, cidade, uf, cep')
        .eq('id', fornecedorId)
        .eq('company_id', body.companyId)
        .maybeSingle()
      if (errForn || !data) {
        return NextResponse.json(
          { ok: false, mensagem: `Fornecedor nao encontrado: ${errForn?.message ?? 'inexistente'}` },
          { status: 404 }
        )
      }
      forn = data
    }

    // Documento e razão do destinatário: do fornecedor cadastrado, ou (sem cadastro) do emitente da nota.
    const docForn = forn
      ? String(forn.cnpj_cpf ?? forn.cpf_cnpj ?? '').replace(/\D/g, '')
      : cnpjEmit
    const ehCnpj = docForn.length === 14
    const razaoDest = forn
      ? (forn.razao_social ?? forn.nome_fantasia ?? 'Fornecedor')
      : (notaRec?.emitente_razao ?? 'Fornecedor')

    if (docForn.length !== 11 && docForn.length !== 14) {
      return NextResponse.json({
        ok: false,
        erro: 'destinatario_nao_identificado',
        mensagem: 'Não foi possível identificar o destinatário da devolução. Selecione o fornecedor ou confira a '
          + 'nota de origem (o emitente precisa ter CNPJ/CPF).',
      }, { status: 422 })
    }

    // IE do destinatario (contribuinte). SEFAZ rejeita a devolucao sem ela ("IE do destinatario
    // nao informada"). Fonte 1: cadastro do fornecedor. Fonte 2 (fallback, auto-cura): a IE do
    // emitente na propria NF-e de compra referenciada — o XML de entrada guardou emitente_ie.
    let ieDest = String(forn?.ie ?? '').replace(/\D/g, '')
    if (!ieDest) ieDest = String(notaRec?.emitente_ie ?? '').replace(/\D/g, '')

    // indIEDest declarado no cadastro: contribuinte(1)/isento(2)/nao_contribuinte(9). undefined = nao declarado.
    const indMap: Record<string, 1 | 2 | 9> = { contribuinte: 1, isento: 2, nao_contribuinte: 9 }
    const indicadorIE = indMap[String(forn?.contribuinte_icms ?? '')]

    // TRAVA (principio do #32: nao emitir sabendo que vai falhar). Sem IE (nem no cadastro nem na nota de
    // compra) E sem declaracao de isento/nao-contribuinte, a SEFAZ rejeita "IE do destinatario nao
    // informada". Barra ANTES de emitir e manda completar o cadastro — em vez de gastar uma rejeicao.
    if (!ieDest && indicadorIE !== 2 && indicadorIE !== 9) {
      return NextResponse.json({
        ok: false,
        erro: 'destinatario_sem_ie',
        fornecedorId: forn?.id ?? null,
        mensagem: 'Destinatário sem Inscrição Estadual. Se é contribuinte de ICMS, informe a IE no cadastro do '
          + 'fornecedor; se é isento ou não contribuinte, declare isso no campo "Contribuinte ICMS". '
          + 'Sem isso a SEFAZ rejeita a devolução ("IE do destinatário não informada").',
      }, { status: 422 })
    }

    // CSOSN da devolucao: editavel na tela (body.csosnIcms) -> config da empresa -> 900. Injetado em
    // cada item que traz ICMS a devolver (base/valor espelhados da entrada). CSOSN 900 permite informar
    // o ICMS no Simples; hardcoded viraria erro fiscal, entao e configuravel (RD do CEO 09/09).
    const { data: cfgDevol } = await supabaseAdmin
      .from('erp_fiscal_provider_config')
      .select('csosn_devolucao')
      .eq('company_id', body.companyId)
      .eq('provider', 'focusnfe')
      .eq('ativo', true)
      .maybeSingle()
    const csosnDevol = (body.csosnIcms || (cfgDevol as { csosn_devolucao?: string } | null)?.csosn_devolucao || '900').trim()
    const itensComCsosn: NFeBuilderItemInput[] = body.itens.map((it) =>
      it.icmsOverride
        ? { ...it, icmsOverride: { ...it.icmsOverride, csosn: it.icmsOverride.csosn ?? csosnDevol } }
        : it,
    )

    // #94/#142: a NF de compra de origem tem que aparecer nas OBSERVAÇÕES da DANFE (dados adicionais), não
    // só no grupo NFref estrutural — "Referente à NF X emitida em DD/MM/AAAA". Número/série/data vêm da nota
    // recebida; sem ela, número e série saem da própria chave (posições fixas do leiaute da NF-e).
    // O texto livre do operador (observacoesUsuario) é PRESERVADO e vem antes da linha automática (sem duplicar);
    // a frase fiscal obrigatória (Simples) é acrescentada depois, pelo nfe-builder.
    const obsDevolucao = combinarObsDevolucao(
      body.observacoesUsuario,
      chaveCompra,
      notaRec ? { numero: notaRec.numero, serie: notaRec.serie, data_emissao: notaRec.data_emissao } : null,
    )

    // #5722 · grupo de transporte (opcional): valida (CNPJ XOR CPF; nome+doc se houver transportador; placa se
    // houver veículo; UF 2 letras) e sanitiza (só dígitos no doc; placa 7 caracteres). Sem transporte = como hoje.
    let transporteBuilder: DevolucaoBody['transporte'] | undefined
    if (body.transporte) {
      const tr = body.transporte.transportador
      const veic = body.transporte.veiculo
      const docCnpj = (tr?.cnpj ?? '').replace(/\D/g, '')
      const docCpf = (tr?.cpf ?? '').replace(/\D/g, '')
      if (docCnpj && docCpf) {
        return NextResponse.json({ ok: false, mensagem: 'Informe CNPJ OU CPF do transportador, nunca os dois.' }, { status: 400 })
      }
      const docT = docCnpj || docCpf
      const temTransp = !!(tr && (tr.nome?.trim() || docT || tr.inscricaoEstadual?.trim() || tr.endereco?.trim() || tr.municipio?.trim() || tr.uf?.trim()))
      if (temTransp) {
        if (!tr?.nome?.trim()) return NextResponse.json({ ok: false, mensagem: 'Informe o nome/razão social do transportador.' }, { status: 400 })
        if (docT.length !== 11 && docT.length !== 14) return NextResponse.json({ ok: false, mensagem: 'Informe um CNPJ (14 dígitos) ou CPF (11 dígitos) do transportador.' }, { status: 400 })
      }
      const placa = (veic?.placa ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
      const temVeic = !!(veic && (veic.placa?.trim() || veic.uf?.trim() || veic.rntc?.trim()))
      if (temVeic && placa.length !== 7) return NextResponse.json({ ok: false, mensagem: 'Placa do veículo deve ter 7 caracteres (sem hífen).' }, { status: 400 })
      const ufT = (tr?.uf ?? '').trim().toUpperCase()
      if (ufT && ufT.length !== 2) return NextResponse.json({ ok: false, mensagem: 'UF do transportador deve ter 2 letras.' }, { status: 400 })
      const ufV = (veic?.uf ?? '').trim().toUpperCase()
      if (ufV && ufV.length !== 2) return NextResponse.json({ ok: false, mensagem: 'UF da placa deve ter 2 letras.' }, { status: 400 })
      const built: NonNullable<DevolucaoBody['transporte']> = {
        ...(temTransp ? { transportador: {
          nome: tr!.nome!.trim(),
          ...(docT.length === 14 ? { cnpj: docT } : { cpf: docT }),
          inscricaoEstadual: tr!.inscricaoEstadual?.trim() || undefined,
          endereco: tr!.endereco?.trim() || undefined,
          municipio: tr!.municipio?.trim() || undefined,
          uf: ufT || undefined,
        } } : {}),
        ...(temVeic ? { veiculo: { placa, uf: ufV || undefined, rntc: veic!.rntc?.trim() || undefined } } : {}),
        ...(Array.isArray(body.transporte.volumes) && body.transporte.volumes.length ? { volumes: body.transporte.volumes } : {}),
      }
      if (built.transportador || built.veiculo || built.volumes) transporteBuilder = built
    }

    const nfeReq = await buildNFeRequest({
      companyId: body.companyId,
      manual: {
        destinatario: {
          razaoSocial: razaoDest,
          cnpj: ehCnpj ? docForn : undefined,
          cpf: !ehCnpj ? docForn : undefined,
          inscricaoEstadual: ieDest || undefined,
          indicadorIE,
          email: forn?.email ?? undefined,
          // Endereço só do fornecedor cadastrado; sem cadastro (dados do emitente) a nota segue sem endereço
          // estruturado — como já ocorre hoje com fornecedor sem logradouro (não bloqueia; RD: "usar o emitente").
          endereco: forn?.logradouro
            ? {
                logradouro: forn.logradouro,
                numero: String(forn.numero ?? 'S/N'),
                complemento: forn.complemento ?? undefined,
                bairro: forn.bairro ?? '',
                cidade: forn.cidade ?? '',
                uf: forn.uf ?? '',
                cep: String(forn.cep ?? '').replace(/\D/g, ''),
              }
            : undefined,
        },
        itens: itensComCsosn,
        naturezaOperacao: body.naturezaOperacao ?? 'Devolução de compra',
        finalidade: 'devolucao',
        chaveReferenciada: chaveCompra,
        observacoes: obsDevolucao,
        totais: {
          frete: body.frete, seguro: body.seguro, outrasDespesas: body.outrasDespesas,
          desconto: body.desconto, modalidadeFrete: body.modalidadeFrete,
        },
        ...(transporteBuilder ? { transporte: transporteBuilder } : {}),
      },
    })

    // infCpl (leiaute NF-e 4.00): até 5000 caracteres. Nunca corta sozinho — recusa a emissão e manda encurtar,
    // para o que sai na nota ser exatamente o que a pessoa viu (mesma regra da tela de faturamento).
    if (excedeLimiteInfCpl(nfeReq.observacoes)) {
      return NextResponse.json(
        { ok: false, erro: 'infcpl_excede_limite', mensagem: mensagemLimiteInfCpl((nfeReq.observacoes ?? '').length) },
        { status: 422 }
      )
    }

    // #9724 (decisão B) · espelho/prévia: devolve um RESUMO estruturado da nota montada (mesmo formato da
    // /api/fiscal/nfe/remessa) para o operador baixar o PDF "PRÉVIA — SEM VALOR FISCAL". Puramente aditivo —
    // retorna ANTES de validar/emitir: não transmite, não consome numeração/série, não grava nada.
    if (body.apenasPrevia) {
      const nota = await notaEspelhoDeNFeReq(nfeReq, body.companyId)
      return NextResponse.json({ ok: true, previa: { informacoesComplementares: nfeReq.observacoes ?? '', nota } })
    }

    // OS-0179 (RD-71, mesmo caminho da nfe/emitir): toda falha da emissão deixa rastro — tentativa; recusa
    // síncrona da Focus → nota 'rejeitada' com payload_enviado.
    const ctxEmissao: ContextoEmissaoNFe = {
      companyId: body.companyId, userId, notaTipo: 'nfe', operacao: 'devolucao', endpoint: 'nfe/devolucao', nfeReq: nfeReq,
      vinculos: { chave_referenciada: chaveCompra },
    }
    try {
      validateNFeRequest(nfeReq)
    } catch (e) {
      await registrarFalhaEmissaoNFe(ctxEmissao, e)
      throw e
    }

    const svc = await createFiscalService(body.companyId, { ambienteOverride: body.ambiente, tipo: 'nfe' })
    let resposta
    try {
      resposta = await svc.emitirNFe(nfeReq)
    } catch (e) {
      await registrarFalhaEmissaoNFe(ctxEmissao, e, svc.ambiente)
      throw e
    }

    const valorProdutos = nfeReq.itens.reduce((acc, i) => acc + i.valorTotal, 0)
    // total da nota = produtos + frete + seguro + outras − desconto (tem que bater com a base do ICMS)
    const frete = Number(body.frete ?? 0), seguro = Number(body.seguro ?? 0)
    const outras = Number(body.outrasDespesas ?? 0), descontoNota = Number(body.desconto ?? 0)
    const valorTotalNota = Number((valorProdutos + frete + seguro + outras - descontoNota).toFixed(2))
    // ICMS/IPI totais da nota = soma do que cada item traz (espelho da entrada na devolucao). Sem gravar
    // isso, a tela de NF-e emitidas mostrava "ICMS: —" mesmo com base/aliquota digitadas (o item ia com
    // icms.valor, mas o total valor_icms/valor_ipi ficava nulo). fn_registrar_nfe_emitida ja le do p_dados.
    const valorIcms = Number(nfeReq.itens.reduce((acc, i) => acc + Number(i.icms?.valor ?? 0), 0).toFixed(2))
    const valorIpi = Number(nfeReq.itens.reduce((acc, i) => acc + Number(i.ipi?.valor ?? 0), 0).toFixed(2))
    const dadosRegistro = {
      chave: resposta.chave,
      numero: resposta.numero,
      serie: nfeReq.serie,
      protocolo: resposta.protocolo,
      natureza_operacao: nfeReq.naturezaOperacao,
      finalidade: nfeReq.finalidade,
      valor_total: valorTotalNota,
      valor_produtos: valorProdutos,
      valor_icms: valorIcms,
      valor_ipi: valorIpi,
      valor_frete: frete,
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
        p_erp_receber_id: null,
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

    // Vincula chave_referenciada (devolucao) e GRAVA o payload enviado — em especial o texto das Informações
    // Complementares (infCpl) — para a auditoria poder conferir no banco o que foi efetivamente enviado à SEFAZ
    // (antes o payload_enviado da devolução ficava nulo e não dava para provar o infCpl sem abrir o XML).
    if (registroId) {
      await supabaseAdmin
        .from('erp_nfe_emitidas')
        .update({
          chave_referenciada: chaveCompra,
          payload_enviado: {
            informacoes_adicionais_contribuinte: nfeReq.observacoes ?? null,
            finalidade: nfeReq.finalidade,
            chave_referenciada: chaveCompra,
            destinatario: {
              razao_social: nfeReq.destinatario.razaoSocial,
              cnpj: nfeReq.destinatario.cnpj ?? null,
              cpf: nfeReq.destinatario.cpf ?? null,
              inscricao_estadual: nfeReq.destinatario.inscricaoEstadual ?? null,
            },
          },
        })
        .eq('id', registroId)
    }

    // Estorno de estoque: devolução de COMPRA devolve a peça pro fornecedor → estoque SAI.
    // Só se a NF foi autorizada. Idempotente (guarda por ref_id na RPC). Não quebra o retorno da NF.
    let estoqueEstornado = false
    if (registroId && resposta.ok) {
      try {
        const { data: est } = await supabaseAdmin.rpc('fn_nfe_devolucao_estornar_estoque', {
          p_company_id: body.companyId,
          p_nfe_emitida_id: registroId,
          p_itens: body.itens.map((it) => ({ produto_id: it.produtoId, quantidade: it.quantidade, custo: it.valorUnitarioOverride ?? 0 })),
          p_direcao: 'compra',
        })
        estoqueEstornado = (est as { ok?: boolean })?.ok === true
      } catch { estoqueEstornado = false }
    }

    // Mensagem sempre presente — a Focus e ASSINCRONA: no POST costuma voltar 'processando'
    // (ok:false, sem motivo ainda), e a rejeicao/autorizacao real chega depois pelo webhook.
    // Sem isto a tela mostrava so "Falha ao emitir devolucao" e engolia o motivo (o erro existia
    // e ninguem via). Agora o motivo/estado vai explicito; o front consulta o resultado final.
    const mensagem =
      resposta.status === 'processando'
        ? 'NF-e enviada a SEFAZ. Processando a autorizacao — o resultado aparece em instantes.'
        : resposta.status === 'rejeitada' || resposta.status === 'denegada'
          ? (resposta.motivoRejeicao ?? 'Rejeitada pela SEFAZ (sem motivo informado)')
          : resposta.motivoRejeicao ?? undefined

    return NextResponse.json({
      ok: resposta.ok,
      nfeId: registroId,
      estoqueEstornado,
      status: resposta.status,
      mensagem,
      processando: resposta.status === 'processando',
      numero: resposta.numero,
      chave: resposta.chave,
      xmlUrl: resposta.xmlUrl,
      danfeUrl: resposta.danfeUrl,
      motivoRejeicao: resposta.motivoRejeicao,
      providerReference: resposta.providerReference,
      ambiente: svc.ambiente,
      chaveReferenciada: chaveCompra,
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
