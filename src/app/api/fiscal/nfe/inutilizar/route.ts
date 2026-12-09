import { NextRequest, NextResponse } from 'next/server'
import { withAuth } from '@/lib/withAuth'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { createFiscalService } from '@/lib/fiscal/service'
import { isFiscalError } from '@/lib/fiscal/errors'
import { registrarTentativaFiscal } from '@/lib/fiscal/tentativaLog'
import { guardaEmpresaFiscal } from '@/lib/auth/assertAcessoEmpresa'
import {
  interpretarRetornoInutilizacao, classificarFalhaInutilizacao, acharNaConsulta, mensagemErroInutilizacao,
  type ModeloInutilizacao, type RetornoInutilizacao,
} from '@/lib/fiscal/inutilizacao'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// RD-107 · dossiê NF-e/NFC-e SC-PR, item 1 · INUTILIZAÇÃO de faixa (Ajuste SINIEF 07/2005, cláusula 14ª).
// O pedido nasce como RASCUNHO na tela (fn_fiscal_inutilizacao_registrar, como o usuário — #8176). Esta rota:
//  acao 'enviar'   → guarda (empresa DO PEDIDO + papel de gerência) → ambiente coerente com a configuração →
//                    rascunho→enviada (re-confere no banco que nenhum número foi autorizado) → emissor →
//                    inutilizada (só com protocolo) | rejeitada | enviada + "conferir no emissor".
//  acao 'conferir' → para pedido 'enviada': consulta as inutilizações no emissor e grava o que ele confirmar.
// As transições do banco só rodam com a chave de serviço (o navegador não marca "inutilizada" sozinho). Toda
// tentativa vai para erp_fiscal_tentativa; o JSON completo do emissor fica em erp_fiscal_inutilizacao.resposta_provider.

interface Corpo { id?: string; acao?: 'enviar' | 'conferir' }

type Pedido = {
  id: string; company_id: string; modelo: number; serie: number; ano: number
  numero_inicial: number; numero_final: number; ambiente: number; justificativa: string; status: string
}

const notaTipo = (modelo: number): 'nfe' | 'nfce' => (modelo === 65 ? 'nfce' : 'nfe')

async function gravarRetorno(p: Pedido, r: RetornoInutilizacao, resposta: unknown, userId: string) {
  const { data, error } = await supabaseAdmin.rpc('fn_fiscal_inutilizacao_registrar_retorno', {
    p_id: p.id, p_status: r.status, p_protocolo: r.protocolo, p_codigo_status: r.codigoStatus,
    p_motivo: r.motivo, p_resposta: (resposta ?? {}) as object, p_conferir: r.conferirNoEmissor, p_usuario: userId,
  })
  const res = (data ?? {}) as { ok?: boolean; erro?: string }
  return error ? error.message : res.ok === false ? (res.erro ?? 'falha ao gravar o retorno') : null
}

export const POST = withAuth(async (req: NextRequest, { userId }) => {
  let corpo: Corpo
  try { corpo = (await req.json()) as Corpo } catch { corpo = {} }
  const acao = corpo.acao ?? 'enviar'
  if (!corpo.id || (acao !== 'enviar' && acao !== 'conferir')) {
    return NextResponse.json({ ok: false, mensagem: 'Pedido de inutilização não informado. Abra a lista de pedidos e tente de novo.' }, { status: 400 })
  }

  const { data: linha } = await supabaseAdmin
    .from('erp_fiscal_inutilizacao')
    .select('id, company_id, modelo, serie, ano, numero_inicial, numero_final, ambiente, justificativa, status')
    .eq('id', corpo.id)
    .maybeSingle()
  const p = linha as Pedido | null
  if (!p) return NextResponse.json({ ok: false, mensagem: 'Pedido de inutilização não encontrado. Atualize a lista.' }, { status: 404 })

  // Guarda: a empresa é a DO PEDIDO (nunca o corpo); inutilização é definitiva → papel de gerência.
  const negado = await guardaEmpresaFiscal({
    userId, companyId: p.company_id, papelMinimo: 'gerente',
    log: { notaTipo: notaTipo(p.modelo), notaId: null, operacao: 'inutilizacao', endpoint: 'nfe/inutilizar' },
  })
  if (negado) {
    return NextResponse.json({ ok: false, mensagem: 'Só quem administra a empresa (dono, sócio, diretor ou gerente) pode inutilizar numeração. Peça a essa pessoa.' }, { status: 403 })
  }

  const modelo = (p.modelo === 65 ? 65 : 55) as ModeloInutilizacao
  const faixa = { serie: p.serie, numeroInicial: Number(p.numero_inicial), numeroFinal: Number(p.numero_final) }
  const tentativa = (resultado: 'ok' | 'erro' | 'rejeitada' | 'processando', msg: string | null, http?: number | null, codigo?: string | null) =>
    registrarTentativaFiscal({
      companyId: p.company_id, notaTipo: notaTipo(p.modelo), notaId: null, operacao: acao === 'enviar' ? 'inutilizacao' : 'inutilizacao_conferir',
      provider: 'focusnfe', endpoint: acao === 'enviar' ? 'inutilizarNumeracao' : 'consultarInutilizacoes',
      referencia: `inut:${p.id}`, httpStatus: http ?? null, providerCodigo: codigo ?? null, providerMensagem: msg, resultado, usuarioId: userId,
    })

  // Emissor no ambiente do pedido: homologação pode "descer" da config; produção NUNCA sobe a partir do pedido.
  let svc
  try {
    svc = await createFiscalService(p.company_id, { ambienteOverride: p.ambiente === 2 ? 'homologacao' : undefined, tipo: notaTipo(p.modelo) })
  } catch (err) {
    const msg = isFiscalError(err) ? err.message : (err as Error)?.message ?? 'configuração fiscal indisponível'
    await tentativa('erro', msg, null, isFiscalError(err) ? err.code : 'CONFIG')
    return NextResponse.json({ ok: false, mensagem: `A configuração do emissor desta empresa não está pronta (${msg}). Ajuste em Configurações > Fiscal e tente de novo — nada foi enviado.` }, { status: 422 })
  }
  if (p.ambiente === 1 && svc.ambiente !== 'producao') {
    await tentativa('erro', 'pedido em producao com empresa configurada em homologacao', null, 'AMBIENTE')
    return NextResponse.json({ ok: false, mensagem: 'A empresa está configurada para HOMOLOGAÇÃO no emissor: o pedido em PRODUÇÃO não foi enviado. Crie o pedido em homologação ou ajuste a configuração fiscal.' }, { status: 422 })
  }

  if (acao === 'conferir') {
    if (p.status !== 'enviada') {
      return NextResponse.json({ ok: false, mensagem: 'Só pedidos na situação "enviada" precisam ser conferidos no emissor.' }, { status: 409 })
    }
    let consulta: unknown
    try {
      consulta = await svc.consultarInutilizacoes(modelo, { numeroInicial: faixa.numeroInicial, numeroFinal: faixa.numeroFinal })
    } catch (err) {
      const fe = isFiscalError(err) ? err : null
      await tentativa('erro', fe?.message ?? (err as Error)?.message ?? null, (fe?.details?.status as number | undefined) ?? null, fe?.code ?? null)
      return NextResponse.json({ ok: false, mensagem: `Não foi possível consultar o emissor agora (${fe?.message ?? 'sem resposta'}). Tente de novo em instantes.` }, { status: 502 })
    }
    const item = acharNaConsulta(consulta, faixa)
    if (!item) {
      await tentativa('processando', 'faixa nao encontrada na consulta do emissor')
      return NextResponse.json({ ok: true, status: 'enviada', conferir: true, mensagem: 'O emissor ainda não tem registro desta faixa. Se o envio não chegou, aguarde alguns minutos e confira de novo; persistindo, abra um chamado (não crie outro pedido para a mesma faixa).' })
    }
    const r = interpretarRetornoInutilizacao(item)
    const erroGrav = await gravarRetorno(p, r, { consulta: item }, userId)
    await tentativa(r.status === 'inutilizada' ? 'ok' : r.status === 'rejeitada' ? 'rejeitada' : 'processando', r.motivo, 200, r.codigoStatus != null ? String(r.codigoStatus) : null)
    if (erroGrav) return NextResponse.json({ ok: false, mensagem: `O emissor respondeu, mas o retorno não foi gravado (${erroGrav}). Tente conferir de novo.` }, { status: 500 })
    return NextResponse.json({ ok: r.status === 'inutilizada', status: r.status, protocolo: r.protocolo, conferir: r.conferirNoEmissor, mensagem: r.motivo })
  }

  // acao 'enviar': rascunho → enviada (re-confere no banco que nenhum número da faixa tem nota)
  const { data: marc, error: marcErr } = await supabaseAdmin.rpc('fn_fiscal_inutilizacao_marcar_enviada', { p_id: p.id, p_usuario: userId })
  const m = (marc ?? {}) as { ok?: boolean; erro?: string; previa?: { usados?: Array<{ numero: number; status: string; serie_desconhecida?: boolean }>; faixa_ja_enviada?: boolean } }
  if (marcErr || m.ok === false) {
    const msg = mensagemErroInutilizacao(marcErr?.message ?? m.erro, m.previa)
    await tentativa('erro', marcErr?.message ?? m.erro ?? null, null, 'BLOQUEIO_BANCO')
    return NextResponse.json({ ok: false, mensagem: msg, previa: m.previa ?? null }, { status: 409 })
  }

  let resposta: unknown
  let r: RetornoInutilizacao
  let http: number | null = 200
  try {
    resposta = await svc.inutilizarNumeracao(modelo, { ...faixa, justificativa: p.justificativa })
    r = interpretarRetornoInutilizacao(resposta)
  } catch (err) {
    const fe = isFiscalError(err) ? err : null
    http = (fe?.details?.status as number | undefined) ?? null
    resposta = { erro: fe?.code ?? 'ERRO_REDE', mensagem: fe?.message ?? (err as Error)?.message ?? null, http, corpo: fe?.details?.body ?? null }
    r = classificarFalhaInutilizacao(fe ?? { message: (err as Error)?.message })
  }

  const erroGrav = await gravarRetorno(p, r, resposta, userId)
  await tentativa(r.status === 'inutilizada' ? 'ok' : r.status === 'rejeitada' ? 'rejeitada' : 'processando', r.motivo, http, r.codigoStatus != null ? String(r.codigoStatus) : null)
  if (erroGrav) {
    return NextResponse.json({ ok: false, status: r.status, mensagem: `O emissor respondeu (${r.motivo}), mas o retorno não foi gravado (${erroGrav}). Use "Conferir no emissor".` }, { status: 500 })
  }
  return NextResponse.json({
    ok: r.status === 'inutilizada', status: r.status, protocolo: r.protocolo, conferir: r.conferirNoEmissor, mensagem: r.motivo,
  }, { status: r.status === 'rejeitada' ? 422 : 200 })
})
