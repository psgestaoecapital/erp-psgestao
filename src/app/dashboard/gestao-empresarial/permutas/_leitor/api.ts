// Chamadas do leitor de contrato (só RPC com guarda + a rota /api/permutas/ler-contrato). Tela nunca grava em tabela.
import { supabase } from '@/lib/supabase'
import type { PayloadAplicar, PermutaLeituraV1, LinhaDiff } from '@/lib/permutas/leituraContrato'

export const BUCKET = 'permutas-contratos'
export const ACEITOS = '.pdf,.jpg,.jpeg,.png,.webp,.gif,.xlsx,.xls,.csv'
export const MAX_ARQUIVO = 30 * 1024 * 1024

/** resposta padrão das RPCs do leitor: ok ou { porque, o_que_fazer } */
export type Resp<T = Record<string, unknown>> = ({ ok: true } & T) | { ok: false; erro?: string; porque?: string; o_que_fazer?: string; mensagem?: string; [k: string]: unknown }
export const msgErro = (r: { porque?: string; o_que_fazer?: string; mensagem?: string; erro?: string } | null | undefined, padrao = 'Não deu certo desta vez. Tente de novo em alguns segundos.') =>
  r?.porque ? `${r.porque} ${r.o_que_fazer ?? ''}`.trim() : r?.mensagem ?? padrao

export async function sha256(f: File): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', await f.arrayBuffer())
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export type Enviado = { ok: true; documentoId: string } | { ok: false; repetido?: { documento_id: string; status: string; permuta_id: string | null; lido_em: string }; mensagem: string }

/** sobe o arquivo para a pasta da empresa e registra (o banco recusa arquivo repetido pelo sha256) */
export async function enviarArquivo(companyId: string, f: File, tipo: string, opts: { permutaId?: string | null; principalId?: string | null } = {}): Promise<Enviado> {
  if (f.size > MAX_ARQUIVO) return { ok: false, mensagem: `O arquivo "${f.name}" passa de 30 MB. Reduza o PDF (ou divida em partes) e envie de novo.` }
  const hash = await sha256(f)
  const ext = (f.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '')
  const path = `${companyId}/${hash.slice(0, 16)}-${Date.now()}.${ext}`
  // registra primeiro (pega repetido antes de subir); depois sobe o arquivo
  const { data, error } = await supabase.rpc('fn_permuta_documento_registrar', {
    p_company_id: companyId, p_storage_path: path, p_nome_arquivo: f.name, p_mime: f.type || null, p_tamanho: f.size, p_sha256: hash,
    p_tipo_doc: tipo, p_permuta_id: opts.permutaId ?? null, p_documento_principal_id: opts.principalId ?? null,
  })
  if (error) return { ok: false, mensagem: 'Não foi possível registrar o arquivo com o seu acesso. Confira se a empresa selecionada é a certa e tente de novo.' }
  const r = data as Resp<{ documento_id: string }>
  if (!r.ok) {
    const rep = r.erro === 'arquivo_repetido' ? { documento_id: String(r.documento_id), status: String(r.status), permuta_id: (r.permuta_id as string | null) ?? null, lido_em: String(r.lido_em) } : undefined
    return { ok: false, repetido: rep, mensagem: msgErro(r) }
  }
  const up = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined, upsert: false })
  if (up.error) {
    await supabase.rpc('fn_permuta_documento_descartar', { p_documento_id: r.documento_id, p_motivo: 'falha no envio do arquivo' })
    return { ok: false, mensagem: `O envio de "${f.name}" caiu no meio. Confira a internet e envie de novo.` }
  }
  return { ok: true, documentoId: r.documento_id }
}

export type Lido = { ok: true; demo: boolean; aviso?: string; leitura: PermutaLeituraV1; modelo: string; custo_usd: number; segundos?: number; partes?: number } | { ok: false; mensagem: string }

/**
 * Lê o contrato. Contrato longo (ou que não coube numa leitura só) é lido em DUAS partes, uma chamada para cada,
 * sem a pessoa fazer nada: a rota devolve `proxima` e esta função segue. `aoProgresso` atualiza o texto da tela.
 */
export async function lerContrato(companyId: string, documentoId: string, anexosIds: string[] = [], aoProgresso?: (msg: string) => void): Promise<Lido> {
  const { data: s } = await supabase.auth.getSession()
  const token = s.session?.access_token
  if (!token) return { ok: false, mensagem: 'Sua sessão expirou. Entre de novo no sistema e tente outra vez.' }
  let etapa: 'auto' | 'parte1' | 'parte2' = 'auto'
  let parte1: unknown = null
  let custo = 0, segundos = 0, partes = 1
  for (let volta = 0; volta < 3; volta++) {
    let j: Record<string, unknown> | null
    try {
      const r = await fetch('/api/permutas/ler-contrato', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ companyId, documentoId, anexosIds, etapa, parte1, custoAnterior: custo }),
      })
      j = await r.json().catch(() => null)
    } catch {
      return { ok: false, mensagem: 'A leitura não respondeu (internet ou serviço). Clique em "Ler de novo"; o arquivo ficou guardado.' }
    }
    if (typeof j?.custo_usd === 'number') custo = j.custo_usd
    if (typeof j?.segundos === 'number') segundos += j.segundos
    if (j?.ok) return { ...(j as unknown as Extract<Lido, { ok: true }>), custo_usd: custo, segundos, partes }
    if (j?.proxima === 'parte1') {
      partes = 2; etapa = 'parte1'
      aoProgresso?.('O contrato é longo demais para ler de uma vez. Lendo em duas partes: parte 1 de 2 (valores, prazos e condições)…')
      continue
    }
    if (j?.proxima === 'parte2') {
      partes = 2; etapa = 'parte2'; parte1 = j.parte1
      aoProgresso?.('Parte 1 lida. Lendo a parte 2 de 2 (parcelas e obrigações)…')
      continue
    }
    return { ok: false, mensagem: msgErro(j as Parameters<typeof msgErro>[0], 'A leitura não respondeu. Clique em "Ler de novo" em alguns minutos; o arquivo ficou guardado.') }
  }
  return { ok: false, mensagem: 'A leitura não terminou. Clique em "Ler de novo"; o arquivo ficou guardado.' }
}

/** uma falta de dado da permuta: {codigo, campo (onde preencher), rotulo (texto do aviso)} */
export type Pendencia = { codigo: string; campo: string; rotulo: string }

export async function aplicarLeitura(documentoId: string, payload: PayloadAplicar) {
  const { data, error } = await supabase.rpc('fn_permuta_aplicar_leitura', { p_documento_id: documentoId, p_payload: payload })
  if (error) return { ok: false as const, mensagem: 'Não foi possível gravar com o seu acesso. Confira a empresa selecionada e tente de novo.' }
  const r = data as Resp<{ permuta_id: string; financeiro_pendente: number; criados: Record<string, number>; situacao?: string; pendencias?: Pendencia[] }>
  return r.ok
    ? { ok: true as const, permutaId: r.permuta_id as string, financeiroPendente: Number(r.financeiro_pendente ?? 0), criados: r.criados as Record<string, number>, situacao: (r.situacao as string) ?? 'completa', pendencias: (r.pendencias as Pendencia[]) ?? [] }
    : { ok: false as const, mensagem: msgErro(r), problemas: (r.problemas as unknown[]) ?? [] }
}

/** completar depois: preenche as FALTAS da permuta (número, datas, valor, índice). Guarda por empresa no banco. */
export async function preencherPendencia(permutaId: string, campos: Record<string, string | number | null>) {
  const { data, error } = await supabase.rpc('fn_permuta_pendencia_preencher', { p_permuta_id: permutaId, p_campos: campos })
  if (error) return { ok: false as const, mensagem: 'Não foi possível salvar com o seu acesso. Atualize a ficha e tente de novo.' }
  const r = data as Resp<{ situacao: string; pendencias: Pendencia[] }>
  return r.ok ? { ok: true as const, situacao: r.situacao as string, pendencias: (r.pendencias as Pendencia[]) ?? [] } : { ok: false as const, mensagem: msgErro(r) }
}

/** define a data de uma parcela que estava "aguardando data" → o título nasce normalmente. */
export async function definirVencimentoParcela(parcelaId: string, vencimento: string, valor?: number | null) {
  const { data, error } = await supabase.rpc('fn_permuta_parcela_definir_vencimento', { p_id: parcelaId, p_vencimento: vencimento, p_valor: valor ?? null })
  if (error) return { ok: false as const, mensagem: 'Não foi possível salvar a data com o seu acesso. Atualize a ficha e tente de novo.' }
  const r = data as Resp
  return r.ok ? { ok: true as const } : { ok: false as const, mensagem: msgErro(r) }
}

export async function aplicarAditivo(documentoId: string, permutaId: string, linhas: LinhaDiff[], leitura: PermutaLeituraV1) {
  const payload = {
    descricao: leitura.documento.titulo.valor ?? 'Aditivo lido do contrato', tipo: 'aditivo',
    alteracoes: linhas.map((l) => ({ alvo: l.alvo, unidade_id: l.unidade_id ?? null, campo: l.campo, depois: l.depois, aceitar: l.aceitar, clausula: l.clausula })),
    alertas: leitura.alertas,
  }
  const { data, error } = await supabase.rpc('fn_permuta_aditivo_aplicar', { p_documento_id: documentoId, p_permuta_id: permutaId, p_payload: payload })
  if (error) return { ok: false as const, mensagem: 'Não foi possível aplicar o aditivo com o seu acesso. Atualize a ficha e tente de novo.' }
  const r = data as Resp
  return r.ok ? { ok: true as const } : { ok: false as const, mensagem: msgErro(r) }
}

export type Obrigacao = { id: string; permuta_id: string; lado: 'nossa' | 'deles'; tipo: string; descricao: string; clausula_ref: string | null; data_limite: string | null; recorrencia: string | null; proxima: string | null; status: string; situacao: 'atrasada' | 'vencendo' | 'em_dia' | 'cumprida' | 'dispensada'; evidencia_obs: string | null }
export type SeloPermuta = Record<string, { atrasadas: number; vencendo: number }>

export async function listarObrigacoes(companyIds: string[], permutaId?: string | null) {
  const { data, error } = await supabase.rpc('fn_permuta_obrigacoes', { p_company_ids: companyIds, p_permuta_id: permutaId ?? null })
  const r = data as { ok?: boolean; itens?: Obrigacao[]; por_permuta?: SeloPermuta } | null
  if (error || !r?.ok) return { itens: [] as Obrigacao[], porPermuta: {} as SeloPermuta, falhou: true }
  return { itens: r.itens ?? [], porPermuta: r.por_permuta ?? {}, falhou: false }
}

export async function marcarObrigacao(id: string, status: 'cumprida' | 'dispensada' | 'aberta', evidencia?: string | null) {
  const { data, error } = await supabase.rpc('fn_permuta_obrigacao_marcar', { p_id: id, p_status: status, p_evidencia: evidencia ?? null })
  if (error) return 'Não foi possível marcar com o seu acesso. Atualize a ficha e tente de novo.'
  const r = data as Resp
  return r.ok ? null : msgErro(r)
}

export async function resolverAlerta(id: string, nota?: string | null) {
  const { data, error } = await supabase.rpc('fn_permuta_alerta_resolver', { p_id: id, p_nota: nota ?? null })
  if (error) return 'Não foi possível resolver o alerta com o seu acesso. Atualize a ficha e tente de novo.'
  const r = data as Resp
  return r.ok ? null : msgErro(r)
}
