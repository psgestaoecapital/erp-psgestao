import { NextRequest, NextResponse } from 'next/server'
import { withAuth } from '@/lib/withAuth'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { createFiscalService } from '@/lib/fiscal/service'
import { isFiscalError } from '@/lib/fiscal/errors'
import { registrarTentativaFiscal } from '@/lib/fiscal/tentativaLog'
import { guardaEmpresaFiscal } from '@/lib/auth/assertAcessoEmpresa'
import {
  interpretarRetornoInutilizacao, classificarFalhaInutilizacao, acharNaConsulta, mensagemErroInutilizacao,
  caminhoConsultaInutilizacoes, MSG_CONFERIR_PAINEL_NFCE,
  type ModeloInutilizacao, type RetornoInutilizacao,
} from '@/lib/fiscal/inutilizacao'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// M4: emissor síncrono (timeout de 30 s por chamada) + consulta antes do reenvio → até 2 chamadas por pedido.
export const maxDuration = 60

// RD-107 · dossiê NF-e/NFC-e SC-PR, item 1 · INUTILIZAÇÃO de faixa (Ajuste SINIEF 07/2005, cláusula 14ª).
// O pedido nasce como RASCUNHO na tela (fn_fiscal_inutilizacao_registrar, como o usuário, só gerência). Esta rota:
//  acao 'enviar'   → guarda (empresa DO PEDIDO + papel de gerência) → ambiente coerente com a configuração →
//                    rascunho→enviada (sob trava; re-confere TODOS os bloqueios da faixa no banco) → emissor →
//                    inutilizada (só com protocolo) | rejeitada | enviada + "conferir no emissor".
//  acao 'conferir' → pedido 'enviada': consulta as inutilizações no emissor (só NF-e — a da NFC-e não é documentada)
//                    e grava o que ele confirmar.
//  acao 'reenviar' → pedido 'enviada': SÓ se a consulta ao emissor confirmar que ele não tem registro da faixa
//                    (decisão do Eng. Chefe); re-confere os bloqueios, registra o reenvio na trilha e envia de novo.
// As transições do banco só rodam com a chave de serviço (o navegador não marca "inutilizada" sozinho). Toda
// tentativa vai para erp_fiscal_tentativa; o JSON completo do emissor fica em erp_fiscal_inutilizacao.resposta_provider.

type Acao = 'enviar' | 'conferir' | 'reenviar'
interface Corpo { id?: string; acao?: Acao }

type Pedido = {
  id: string; company_id: string; modelo: number; serie: number; ano: number
  numero_inicial: number; numero_final: number; ambiente: number; justificativa: string; status: string
}
type PreviaBanco = { motivos?: string[]; usados?: Array<{ numero: number; status: string; serie_desconhecida?: boolean }>; faixa_ja_enviada?: boolean }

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
  const acao: Acao = corpo.acao ?? 'enviar'
  if (!corpo.id || !['enviar', 'conferir', 'reenviar'].includes(acao)) {
    return NextResponse.json({ ok: false, mensagem: 'Pedido de inutilização não informado. Abra a lista de pedidos e tente de novo.' }, { status: 400 })
  }

  const { data: linha } = await supabaseAdmin
    .from('erp_fiscal_inutilizacao')
    .select('id, company_id, modelo, serie, ano, numero_inicial, numero_final, ambiente, justificativa, status')
    .eq('id', corpo.id)
    .maybeSingle()
  const p = linha as Pedido | null
  if (!p) return NextResponse.json({ ok: false, mensagem: 'Pedido de inutilização não encontrado. Atualize a lista.' }, { status: 404 })

  // Guarda: a empresa é a DO PEDIDO (nunca o corpo); inutilização é definitiva → papel de gerência. Vem ANTES de
  // qualquer chamada ao emissor ou às funções de transição do banco.
  const negado = await guardaEmpresaFiscal({
    userId, companyId: p.company_id, papelMinimo: 'gerente',
    log: { notaTipo: notaTipo(p.modelo), notaId: null, operacao: 'inutilizacao', endpoint: 'nfe/inutilizar' },
  })
  if (negado) {
    return NextResponse.json({ ok: false, mensagem: 'Só a gerência da empresa (dono, sócio, diretor ou gerente) pode inutilizar numeração, porque o pedido aceito pela SEFAZ não se desfaz. Peça a essa pessoa.' }, { status: 403 })
  }

  const modelo = (p.modelo === 65 ? 65 : 55) as ModeloInutilizacao
  const faixa = { serie: p.serie, numeroInicial: Number(p.numero_inicial), numeroFinal: Number(p.numero_final) }
  const tentativa = (resultado: 'ok' | 'erro' | 'rejeitada' | 'processando', msg: string | null, http?: number | null, codigo?: string | null) =>
    registrarTentativaFiscal({
      companyId: p.company_id, notaTipo: notaTipo(p.modelo), notaId: null, operacao: `inutilizacao_${acao}`,
      provider: 'focusnfe', endpoint: acao === 'conferir' ? 'consultarInutilizacoes' : 'inutilizarNumeracao',
      referencia: `inut:${p.id}`, httpStatus: http ?? null, providerCodigo: codigo ?? null, providerMensagem: msg, resultado, usuarioId: userId,
    })

  if ((acao === 'conferir' || acao === 'reenviar') && p.status !== 'enviada') {
    return NextResponse.json({ ok: false, mensagem: 'Só pedidos na situação "enviada" podem ser conferidos ou reenviados.' }, { status: 409 })
  }
  // I7: consulta da NFC-e sem documentação explícita do emissor → nada de endpoint incerto; reenvio depende da consulta.
  if ((acao === 'conferir' || acao === 'reenviar') && !caminhoConsultaInutilizacoes(modelo)) {
    return NextResponse.json({ ok: false, status: 'enviada', conferir: true, mensagem: MSG_CONFERIR_PAINEL_NFCE }, { status: 409 })
  }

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

  // conferir / reenviar começam pela consulta ao emissor
  if (acao === 'conferir' || acao === 'reenviar') {
    let consulta: unknown
    try {
      consulta = await svc.consultarInutilizacoes(modelo, { numeroInicial: faixa.numeroInicial, numeroFinal: faixa.numeroFinal })
    } catch (err) {
      const fe = isFiscalError(err) ? err : null
      await tentativa('erro', fe?.message ?? (err as Error)?.message ?? null, (fe?.details?.status as number | undefined) ?? null, fe?.code ?? null)
      return NextResponse.json({ ok: false, mensagem: `Não foi possível consultar o emissor agora (${fe?.message ?? 'sem resposta'}). Nada foi reenviado — tente de novo em instantes.` }, { status: 502 })
    }
    const item = acharNaConsulta(consulta, faixa)
    if (item) {
      // o emissor TEM registro: grava o que ele diz (nunca reenvia por cima)
      const r = interpretarRetornoInutilizacao(item)
      const erroGrav = await gravarRetorno(p, r, { consulta: item }, userId)
      await tentativa(r.status === 'inutilizada' ? 'ok' : r.status === 'rejeitada' ? 'rejeitada' : 'processando', r.motivo, 200, r.codigoStatus != null ? String(r.codigoStatus) : null)
      if (erroGrav) return NextResponse.json({ ok: false, mensagem: `O emissor respondeu, mas o retorno não foi gravado (${erroGrav}). Tente conferir de novo.` }, { status: 500 })
      return NextResponse.json({ ok: r.status === 'inutilizada', status: r.status, protocolo: r.protocolo, conferir: r.conferirNoEmissor, mensagem: r.motivo })
    }
    if (acao === 'conferir') {
      await tentativa('processando', 'faixa nao encontrada na consulta do emissor')
      return NextResponse.json({ ok: true, status: 'enviada', conferir: true, semRegistro: true, mensagem: 'O emissor não tem registro desta faixa: o pedido não chegou a ele. Você pode usar "Reenviar" (o sistema consulta de novo antes e registra o reenvio no histórico).' })
    }
    // reenviar: emissor confirmou que NÃO tem registro → registra o reenvio (re-confere bloqueios sob trava)
    const { data: re, error: reErr } = await supabaseAdmin.rpc('fn_fiscal_inutilizacao_registrar_reenvio', { p_id: p.id, p_usuario: userId, p_consulta: (consulta ?? []) as object })
    const rr = (re ?? {}) as { ok?: boolean; erro?: string; previa?: PreviaBanco }
    if (reErr || rr.ok === false) {
      await tentativa('erro', reErr?.message ?? rr.erro ?? null, null, 'BLOQUEIO_BANCO')
      return NextResponse.json({ ok: false, mensagem: mensagemErroInutilizacao(reErr?.message ?? rr.erro, rr.previa), previa: rr.previa ?? null }, { status: 409 })
    }
  } else {
    // enviar: rascunho → enviada (trava + re-confere TODOS os bloqueios da faixa)
    const { data: marc, error: marcErr } = await supabaseAdmin.rpc('fn_fiscal_inutilizacao_marcar_enviada', { p_id: p.id, p_usuario: userId })
    const m = (marc ?? {}) as { ok?: boolean; erro?: string; previa?: PreviaBanco }
    if (marcErr || m.ok === false) {
      await tentativa('erro', marcErr?.message ?? m.erro ?? null, null, 'BLOQUEIO_BANCO')
      return NextResponse.json({ ok: false, mensagem: mensagemErroInutilizacao(marcErr?.message ?? m.erro, m.previa), previa: m.previa ?? null }, { status: 409 })
    }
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
