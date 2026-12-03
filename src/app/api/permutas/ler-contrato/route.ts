import { NextRequest, NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import * as XLSX from 'xlsx'
import { aiGuardedCall } from '@/lib/ai/aiGuardedCall'
import { modeloPara, registrarFalhaIA } from '@/lib/aiModel'
import { custoUsd, extrairJson, normalizarLeitura, type PermutaLeituraV1 } from '@/lib/permutas/leituraContrato'
import { ESQUELETO_LEITURA, PROMPT_SISTEMA_LEITURA, montarInstrucaoUsuario } from '@/lib/permutas/promptLeituraContrato'
import { LEITURA_DEMO, SHA256_CONTRATO_DEMO } from '@/lib/permutas/leituraDemo'

// GE · Permutas · LEITOR DE CONTRATO COM IA (PR-B).
// Lê o contrato (PDF/imagem nativos; planilha/CSV como texto) já enviado ao bucket privado `permutas-contratos` e registrado
// em hub_permuta_documento (fn_permuta_documento_registrar), devolve a leitura permuta_leitura_v1 e grava-a no documento
// (status 'lido' | 'erro'). NÃO cria permuta: quem grava é fn_permuta_aplicar_leitura, depois que a pessoa confere.
// Padrão do revenda/crlv-ler: sessão do usuário (RLS por empresa) + signed URL curta → base64 + aiGuardedCall.
// LGPD: nunca loga o prompt nem o texto do contrato; CPF/RG só ficam no JSON da leitura (sob RLS).
// DEMO: empresa DEMO não gasta IA (fn_ia_empresa_pode_gastar → empresa_demo). O contrato SINTÉTICO de demonstração
// (tests/fixtures/permuta-demo-contrato.pdf) tem uma leitura pré-gravada, marcada como "Leitura de demonstração".

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const BUCKET = 'permutas-contratos'
const FEATURE = 'ia_permuta_contrato'
const ENDPOINT = '/api/permutas/ler-contrato'
const MAX_BYTES_TOTAL = 22 * 1024 * 1024        // base64 (×4/3) cabe no limite de 32 MB por pedido
const MAX_ARQUIVOS = 8
const MAX_TOKENS_SAIDA = 16000
const TEMPO_LIMITE_MS = 270_000
const IMAGENS = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
const PLANILHAS = ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'text/csv']

type Doc = { id: string; company_id: string; storage_path: string; nome_arquivo: string; mime: string | null; tamanho: number | null; sha256: string; tipo_doc: string; status: string; documento_principal_id: string | null; permuta_id: string | null }
type Erro = { ok: false; codigo: string; porque: string; o_que_fazer: string }

const erro = (codigo: string, porque: string, o_que_fazer: string, status = 400) =>
  NextResponse.json({ ok: false, codigo, porque, o_que_fazer, erro: `${porque} ${o_que_fazer}` } satisfies Erro & { erro: string }, { status })

function extensao(nome: string) { return (nome.split('.').pop() || '').toLowerCase() }

/** monta o bloco de conteúdo de UM arquivo (ou devolve o motivo de não dar para ler). */
function blocoDoArquivo(doc: Doc, bytes: Buffer, mimeBaixado: string | null): { bloco?: Record<string, unknown>; recusa?: Erro } {
  const ext = extensao(doc.nome_arquivo)
  const mime = (doc.mime || mimeBaixado || '').toLowerCase()
  if (mime === 'application/pdf' || ext === 'pdf') {
    return { bloco: { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: bytes.toString('base64') }, title: doc.nome_arquivo.slice(0, 200) } }
  }
  if (IMAGENS.includes(mime) || ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) {
    const mt = IMAGENS.includes(mime) ? mime : ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg'
    return { bloco: { type: 'image', source: { type: 'base64', media_type: mt, data: bytes.toString('base64') } } }
  }
  if (PLANILHAS.includes(mime) || ['xlsx', 'xls', 'csv'].includes(ext)) {
    const wb = XLSX.read(bytes, { type: 'buffer' })
    const texto = wb.SheetNames.map((n) => `### Aba "${n}"\n${XLSX.utils.sheet_to_csv(wb.Sheets[n], { FS: ';' })}`).join('\n\n').slice(0, 400_000)
    return { bloco: { type: 'document', source: { type: 'text', media_type: 'text/plain', data: texto }, title: doc.nome_arquivo.slice(0, 200) } }
  }
  if (['doc', 'docx', 'odt', 'rtf'].includes(ext)) {
    return { recusa: { ok: false, codigo: 'formato_word', porque: `O arquivo "${doc.nome_arquivo}" é do Word e a leitura automática não abre esse formato com segurança.`, o_que_fazer: 'No Word, use Arquivo › Salvar como › PDF e envie o PDF.' } }
  }
  if (['heic', 'heif'].includes(ext) || mime.includes('heic')) {
    return { recusa: { ok: false, codigo: 'formato_heic', porque: `A foto "${doc.nome_arquivo}" está no formato HEIC do iPhone, que a leitura não abre.`, o_que_fazer: 'Envie como JPG ou PDF (no iPhone: Ajustes › Câmera › Formatos › Mais compatível).' } }
  }
  return { recusa: { ok: false, codigo: 'formato_desconhecido', porque: `Não sabemos ler o formato do arquivo "${doc.nome_arquivo}".`, o_que_fazer: 'Envie o contrato em PDF, foto (JPG/PNG) ou planilha (XLSX/CSV).' } }
}

async function marcar(sb: SupabaseClient, id: string, status: 'lendo' | 'lido' | 'erro', extra: { leitura?: PermutaLeituraV1; modelo?: string; custo?: number; erro?: string } = {}) {
  const { data, error } = await sb.rpc('fn_permuta_documento_marcar', {
    p_documento_id: id, p_status: status, p_leitura: extra.leitura ?? null, p_modelo: extra.modelo ?? null,
    p_custo_usd: extra.custo ?? null, p_erro_msg: extra.erro ?? null,
  })
  const r = data as { ok?: boolean; porque?: string; o_que_fazer?: string } | null
  // a RPC recusa com {ok:false, porque, o_que_fazer}; erro de banco vem em `error`
  return { error: error || (r && r.ok === false) ? { porque: r?.porque, o_que_fazer: r?.o_que_fazer } : null }
}

export async function POST(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const auth = req.headers.get('authorization') || ''
  if (!url || !anon || !auth.startsWith('Bearer ')) return erro('nao_autenticado', 'Sua sessão não foi reconhecida.', 'Entre de novo no sistema e tente outra vez.', 401)

  let body: { companyId?: string; documentoId?: string; anexosIds?: string[] }
  try { body = await req.json() } catch { return erro('pedido_invalido', 'O pedido chegou incompleto.', 'Recarregue a página e tente de novo.') }
  const companyId = body?.companyId
  const documentoId = body?.documentoId
  const anexosIds = Array.isArray(body?.anexosIds) ? body.anexosIds.filter((x) => typeof x === 'string').slice(0, MAX_ARQUIVOS - 1) : []
  if (!companyId || !documentoId) return erro('pedido_invalido', 'Faltou dizer qual empresa e qual documento ler.', 'Recarregue a página e envie o contrato de novo.')

  // sessão do usuário → RLS por empresa: só enxerga documento da própria empresa
  const sb = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  const ids = [documentoId, ...anexosIds.filter((x) => x !== documentoId)]
  const { data: docsRaw, error: eDocs } = await sb.from('hub_permuta_documento')
    .select('id, company_id, storage_path, nome_arquivo, mime, tamanho, sha256, tipo_doc, status, documento_principal_id, permuta_id')
    .in('id', ids).eq('company_id', companyId).is('deleted_at', null)
  if (eDocs) return erro('sem_acesso', 'Não foi possível abrir o documento com o seu acesso.', 'Confira se a empresa selecionada é a dona do contrato.', 403)
  const docs = ids.map((id) => (docsRaw as Doc[] | null)?.find((d) => d.id === id)).filter(Boolean) as Doc[]
  const principal = docs[0]
  if (!principal || principal.id !== documentoId) return erro('documento_nao_encontrado', 'Este documento não está na lista da empresa (pode ter sido descartado).', 'Envie o contrato de novo.', 404)
  if (principal.status === 'aplicado') return erro('ja_aplicado', 'Este contrato já foi lido e virou permuta.', 'Abra a permuta na lista; para mudanças, suba um aditivo na ficha.', 409)
  const total = docs.reduce((s, d) => s + (d.tamanho ?? 0), 0)
  if (total > MAX_BYTES_TOTAL) return erro('arquivos_grandes', `Os arquivos somam ${(total / 1048576).toFixed(1)} MB e a leitura aceita até ${MAX_BYTES_TOTAL / 1048576} MB de uma vez.`, 'Leia o contrato primeiro e suba os anexos grandes depois, como aditivo/anexo; ou reduza o PDF.', 413)

  // DEMO: o contrato sintético de demonstração tem leitura pré-gravada (sem gastar IA; a DEMO não usa IA)
  if (docs.length === 1 && principal.sha256 === SHA256_CONTRATO_DEMO) {
    const leitura = normalizarLeitura(LEITURA_DEMO)
    const { error: eM } = await marcar(sb, principal.id, 'lido', { leitura, modelo: 'demonstracao', custo: 0 })
    if (eM) return erro('nao_gravou', 'A leitura saiu, mas não conseguimos guardá-la no documento.', 'Tente ler de novo em alguns segundos.', 500)
    return NextResponse.json({ ok: true, demo: true, aviso: 'Leitura de demonstração: este é o contrato de exemplo da DEMO, lido de antemão.', documentoId: principal.id, leitura, modelo: 'demonstracao', custo_usd: 0 })
  }

  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) return erro('ia_sem_chave', 'A leitura por IA não está configurada neste ambiente.', 'Preencha a permuta pelo botão "+ Incluir permuta" e avise o suporte PS.', 503)

  // baixa cada arquivo (signed URL curta) → bloco; nunca passa URL ao modelo
  const blocos: Record<string, unknown>[] = []
  for (const d of docs) {
    const { data: signed } = await sb.storage.from(BUCKET).createSignedUrl(d.storage_path, 120)
    if (!signed?.signedUrl) return erro('arquivo_sumiu', `Não encontramos o arquivo "${d.nome_arquivo}" no armazenamento.`, 'Envie o arquivo de novo.', 404)
    let bytes: Buffer, mimeBaixado: string | null
    try {
      const r = await fetch(signed.signedUrl)
      if (!r.ok) throw new Error(String(r.status))
      mimeBaixado = r.headers.get('content-type')
      bytes = Buffer.from(await r.arrayBuffer())
    } catch {
      return erro('download_falhou', `Não conseguimos abrir o arquivo "${d.nome_arquivo}".`, 'Tente de novo em alguns segundos; se repetir, envie o arquivo outra vez.', 502)
    }
    const { bloco, recusa } = blocoDoArquivo(d, bytes, mimeBaixado)
    if (recusa) {
      await marcar(sb, principal.id, 'erro', { erro: `${recusa.porque} ${recusa.o_que_fazer}` })
      return NextResponse.json({ ...recusa, erro: `${recusa.porque} ${recusa.o_que_fazer}` }, { status: 415 })
    }
    blocos.push(bloco!)
  }

  const { error: eLendo } = await marcar(sb, principal.id, 'lendo')
  if (eLendo) return erro('nao_marcou', eLendo.porque || 'Não foi possível começar a leitura deste documento.', eLendo.o_que_fazer || 'Recarregue a página e tente de novo.', 409)

  const modelo = modeloPara('documento_longo')
  // estimativa conservadora para o teto de custo: ~1.500 tokens/página (PDF ~100 KB/página) + saída máxima
  const custoEstimado = Math.min(2, custoUsd(modelo, Math.max(20_000, Math.round(total / 70)), 8000))
  const texto = `${montarInstrucaoUsuario(docs.length, !!principal.documento_principal_id || principal.tipo_doc === 'aditivo')}`

  let guarded
  try {
    guarded = await aiGuardedCall<{ leitura: PermutaLeituraV1; custo: number }>(sb, {
      origem: 'permuta_contrato', custoEstimado, companyId, feature: FEATURE,
      run: async () => {
        const ctrl = new AbortController()
        const t = setTimeout(() => ctrl.abort(), TEMPO_LIMITE_MS)
        let res: Response
        try {
          res = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST', signal: ctrl.signal,
            headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
            body: JSON.stringify({
              model: modelo, max_tokens: MAX_TOKENS_SAIDA,
              system: `${PROMPT_SISTEMA_LEITURA}\n${ESQUELETO_LEITURA}`,
              messages: [{ role: 'user', content: [...blocos, { type: 'text', text: texto }] }],
            }),
          })
        } finally { clearTimeout(t) }
        if (!res.ok) { const e = new Error(`Claude ${res.status}`) as Error & { status?: number }; e.status = res.status; throw e }
        const data = await res.json()
        if (data?.stop_reason === 'max_tokens') throw new Error('resposta cortada (max_tokens)')
        const saida: string = (data?.content ?? []).filter((c: { type: string }) => c.type === 'text').map((c: { text: string }) => c.text).join('')
        const u = data?.usage ?? {}
        const custo = custoUsd(modelo, (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), u.output_tokens ?? 0)
        const leitura = normalizarLeitura(extrairJson(saida))
        return { result: { leitura, custo }, custoReal: custo }
      },
    })
  } catch (e) {
    const err = e as Error & { status?: number }
    const tempo = err.name === 'AbortError'
    // só o tipo do erro vai para o alarme — nunca o prompt nem o texto do contrato
    await registrarFalhaIA({ endpoint: ENDPOINT, finalidade: 'documento_longo', modelo, status: err.status ?? null, erro: tempo ? 'timeout' : String(err.message).slice(0, 200), companyId })
    const porque = tempo ? 'A leitura demorou mais que o limite (contrato muito longo ou serviço lento).' : 'A leitura automática falhou desta vez.'
    const fazer = tempo ? 'Tente de novo; se repetir, envie só o contrato (sem anexos) e suba os anexos depois.' : 'Tente de novo em alguns minutos. O arquivo ficou guardado; não precisa enviar de novo.'
    await marcar(sb, principal.id, 'erro', { modelo, erro: `${porque} ${fazer}` })
    return erro(tempo ? 'tempo_esgotado' : 'falha_leitura', porque, fazer, 502)
  }

  if (guarded.desativado) {
    const demo = guarded.motivo === 'empresa_demo'
    const porque = demo ? 'A empresa DEMO não usa leitura por IA (só o contrato de exemplo da demonstração é lido).' : 'A leitura de contrato por IA está desligada para esta empresa.'
    const fazer = demo ? 'Use o contrato de exemplo da DEMO ou preencha pelo botão "+ Incluir permuta".' : 'Peça ao administrador para ligar "Leitura de contrato de permuta" em IA da empresa, ou preencha pelo "+ Incluir permuta".'
    await marcar(sb, principal.id, 'erro', { erro: `${porque} ${fazer}` })
    return NextResponse.json({ ok: false, ia_desativada: true, codigo: demo ? 'demo_sem_ia' : 'ia_desativada', porque, o_que_fazer: fazer, erro: `${porque} ${fazer}` })
  }
  if (guarded.pausado || !guarded.result) {
    const porque = 'A leitura por IA está pausada hoje porque o limite de custo do dia foi atingido.'
    const fazer = 'Tente amanhã (o arquivo fica guardado) ou preencha agora pelo "+ Incluir permuta".'
    await marcar(sb, principal.id, 'erro', { erro: `${porque} ${fazer}` })
    return NextResponse.json({ ok: false, budget_pausado: true, codigo: 'limite_custo', porque, o_que_fazer: fazer, erro: `${porque} ${fazer}` })
  }

  const { leitura, custo } = guarded.result
  const { error: eLido } = await marcar(sb, principal.id, 'lido', { leitura, modelo, custo })
  if (eLido) return erro('nao_gravou', 'A leitura saiu, mas não conseguimos guardá-la no documento.', 'Tente ler de novo em alguns segundos.', 500)
  // anexos lidos junto ficam com a mesma leitura do principal (a prévia aplica tudo de uma vez)
  for (const d of docs.slice(1)) await marcar(sb, d.id, 'lido', { leitura, modelo, custo: 0 })
  return NextResponse.json({ ok: true, demo: false, documentoId: principal.id, leitura, modelo, custo_usd: custo })
}
