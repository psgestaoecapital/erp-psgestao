import { NextRequest, NextResponse } from 'next/server'
import { withAuth } from '@/lib/withAuth'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { createFiscalService } from '@/lib/fiscal/service'
import { buildNFeRequest, type NFeBuilderItemInput } from '@/lib/fiscal/nfe-builder'
import { validateNFeRequest } from '@/lib/fiscal/nfe-validator'
import { isFiscalError } from '@/lib/fiscal/errors'
import { guardaEmpresaFiscal } from '@/lib/auth/assertAcessoEmpresa'
import { registrarFalhaEmissaoNFe, registrarTentativaEmissaoNFe, type ContextoEmissaoNFe } from '@/lib/fiscal/nfeRecusa'
import { escolherModeloDfe } from '@/lib/fiscal/modeloDfe'

// NFC-e (modelo 65 · consumidor final / balcão). Opção A: sai de um PEDIDO (reusa a
// fn_faturar que baixa estoque + gera financeiro). Régua fiscal: NASCE EM HOMOLOGAÇÃO
// (só sobe pra produção após 1 teste autorizar). Não toca o fluxo NF-e(55)/NFSe existente.
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

interface EmitirNFCeBody {
  companyId: string
  pedidoId?: string
  cpfConsumidor?: string            // opcional (consumidor "sem identificação")
  formaPagamento?: string           // dinheiro | credito | debito | pix (default dinheiro)
  ambiente?: 'homologacao' | 'producao'
  manual?: {
    itens: NFeBuilderItemInput[]
    naturezaOperacao?: string
  }
}

export const POST = withAuth(async (req: NextRequest, { userId }) => {
  try {
    const body = (await req.json()) as EmitirNFCeBody

    if (!body.companyId) {
      return NextResponse.json({ ok: false, mensagem: 'companyId obrigatorio' }, { status: 400 })
    }
    if (body.companyId === 'consolidado' || body.companyId.startsWith('group_')) {
      return NextResponse.json({ ok: false, mensagem: 'NFC-e exige selecao de 1 empresa especifica' }, { status: 400 })
    }
    if (!body.pedidoId && !body.manual) {
      return NextResponse.json({ ok: false, mensagem: 'Informe pedidoId ou itens (manual)' }, { status: 400 })
    }

    const negado = await guardaEmpresaFiscal({ userId, companyId: body.companyId, papelMinimo: 'membro', log: { notaTipo: 'nfce', operacao: 'emissao', endpoint: 'nfce/emitir' } })
    if (negado) return negado

    // #3753 · NFC-e tem série própria (nunca a da NF-e). Sem série configurada → recusa antes da Focus.
    const { data: cfgNfce } = await supabaseAdmin
      .from('erp_fiscal_provider_config')
      .select('serie_nfce')
      .eq('company_id', body.companyId)
      .eq('provider', 'focusnfe')
      .eq('ativo', true)
      .maybeSingle()
    const serieNfce = (cfgNfce as { serie_nfce?: string | null } | null)?.serie_nfce ?? null
    if (!serieNfce) {
      return NextResponse.json(
        { ok: false, codigo: 'NFCE_SEM_SERIE', mensagem: 'Configure a série da NFC-e em Configuração Fiscal antes de emitir o cupom fiscal.' },
        { status: 400 }
      )
    }

    const nfceReq = await buildNFeRequest({
      companyId: body.companyId,
      pedidoId: body.pedidoId,
      manual: body.manual
        ? {
            // consumidor final: sem CNPJ/IE/endereço; CPF opcional
            destinatario: { razaoSocial: 'Consumidor final', cpf: body.cpfConsumidor },
            itens: body.manual.itens,
            naturezaOperacao: body.manual.naturezaOperacao ?? 'Venda ao consumidor',
            finalidade: 'normal',
          }
        : undefined,
    })

    nfceReq.serie = serieNfce

    // consumidor + forma de pagamento (NFC-e exige)
    if (body.cpfConsumidor) nfceReq.destinatario.cpf = body.cpfConsumidor.replace(/\D/g, '')

    // PAF-NFC-e SC · F1 (Ato DIAT 54/2026, Req IV): o SISTEMA escolhe o modelo — o usuário não troca. Destinatário
    // PJ (CNPJ) ou produtor primário (CPF com IE) exige NF-e (55); a NFC-e (65) é recusada aqui (emite pelo fluxo da NF-e).
    if (escolherModeloDfe({ cpf: nfceReq.destinatario.cpf, cnpj: nfceReq.destinatario.cnpj, inscricaoEstadual: nfceReq.destinatario.inscricaoEstadual }) === '55') {
      return NextResponse.json(
        { ok: false, codigo: 'NFCE_DESTINATARIO_EXIGE_55', mensagem: 'Este destinatário (CNPJ ou produtor com Inscrição Estadual) exige NF-e (modelo 55). Emita pela NF-e, não pelo cupom fiscal.' },
        { status: 422 }
      )
    }
    const totalNota = nfceReq.itens.reduce((acc, i) => acc + i.valorTotal, 0)
    nfceReq.pagamento = { formaPagamento: body.formaPagamento ?? 'dinheiro', valor: totalNota }

    // OS-0179 (RD-71, mesmo caminho da nfe/emitir): toda falha da emissão deixa rastro — tentativa; recusa
    // síncrona da Focus → nota 'rejeitada' com payload_enviado.
    const ctxEmissao: ContextoEmissaoNFe = {
      companyId: body.companyId, userId, notaTipo: 'nfce', operacao: 'emissao', endpoint: 'nfce/emitir', nfeReq: nfceReq,
      vinculos: { modelo: '65' },
    }
    try {
      validateNFeRequest(nfceReq)
    } catch (e) {
      await registrarFalhaEmissaoNFe(ctxEmissao, e)
      throw e
    }

    // Régua: NFC-e nasce em homologação (só produção se explicitamente pedido)
    const svc = await createFiscalService(body.companyId, { ambienteOverride: body.ambiente ?? 'homologacao' })

    // PAF-NFC-e SC · F0 (Ato DIAT 54/2026): em empresa de SC a NFC-e em PRODUÇÃO só sai com o sistema credenciado
    // na SEF/SC (paf_desenvolvedora.numero_credenciamento) e a empresa vinculada no SAT (config.sc_vinculada_sat).
    // Fora disso, só homologação. Não afeta NF-e(55)/NFS-e nem empresas fora de SC.
    if (svc.ambiente === 'producao') {
      const { data: bloqueada } = await supabaseAdmin.rpc('fn_paf_nfce_producao_bloqueada', { p_company_id: body.companyId })
      if (bloqueada === true) {
        return NextResponse.json(
          { ok: false, codigo: 'PAF_NFCE_NAO_CREDENCIADO', mensagem: 'Cupom fiscal (NFC-e) em produção será liberado após o credenciamento do sistema na Fazenda de SC.' },
          { status: 403 }
        )
      }
    }

    let resposta
    try {
      resposta = await svc.emitirNFCe(nfceReq)
    } catch (e) {
      await registrarFalhaEmissaoNFe(ctxEmissao, e, svc.ambiente)
      throw e
    }

    const dadosRegistro = {
      chave: resposta.chave,
      numero: resposta.numero,
      serie: nfceReq.serie,
      protocolo: resposta.protocolo,
      natureza_operacao: nfceReq.naturezaOperacao,
      finalidade: nfceReq.finalidade,
      valor_total: totalNota,
      valor_produtos: totalNota,
      emitente_cnpj: nfceReq.emitente.cnpj,
      emitente_razao_social: nfceReq.emitente.razaoSocial,
      emitente_inscricao_estadual: nfceReq.emitente.inscricaoEstadual,
      destinatario_cpf: nfceReq.destinatario.cpf,
      destinatario_razao_social: nfceReq.destinatario.razaoSocial,
      status: resposta.status,
      motivo_rejeicao: resposta.motivoRejeicao,
      xml_url: resposta.xmlUrl,
      danfe_url: resposta.danfeUrl,
    }

    const { data: registroId, error: rpcErr } = await supabaseAdmin.rpc('fn_registrar_nfe_emitida', {
      p_company_id: body.companyId,
      p_erp_receber_id: null,
      p_provider_reference: resposta.providerReference,
      p_ambiente: svc.ambiente,
      p_dados: dadosRegistro,
      p_itens: nfceReq.itens,
      p_provider_raw: resposta.providerRaw ?? null,
    })

    await registrarTentativaEmissaoNFe(ctxEmissao, resposta, (registroId as string | null) ?? null)

    if (rpcErr) {
      return NextResponse.json(
        { ok: false, mensagem: `NFC-e emitida mas erro registrar: ${rpcErr.message}`, providerReference: resposta.providerReference },
        { status: 500 }
      )
    }

    // marca o registro como NFC-e (modelo 65) — distingue da NF-e(55); persiste também o payload
    // ENVIADO (sem cert/token, que vão no header) para depurar rejeição sem reconstruir no escuro.
    if (registroId) {
      await supabaseAdmin
        .from('erp_nfe_emitidas')
        .update({ modelo: '65', ...(resposta.payloadEnviado != null ? { payload_enviado: resposta.payloadEnviado } : {}) })
        .eq('id', registroId)
    }

    return NextResponse.json({
      ok: resposta.ok,
      nfceId: registroId,
      modelo: '65',
      status: resposta.status,
      numero: resposta.numero,
      chave: resposta.chave,
      xmlUrl: resposta.xmlUrl,
      danfeUrl: resposta.danfeUrl,
      motivoRejeicao: resposta.motivoRejeicao,
      providerReference: resposta.providerReference,
      ambiente: svc.ambiente,
    })
  } catch (err) {
    if (isFiscalError(err)) {
      return NextResponse.json(err.toJSON(), { status: 502 })
    }
    return NextResponse.json(
      { ok: false, mensagem: err instanceof Error ? err.message : 'Erro ao emitir NFC-e' },
      { status: 500 }
    )
  }
})
