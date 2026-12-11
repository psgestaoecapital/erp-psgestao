import { NextRequest, NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import * as XLSX from 'xlsx'
import { PDFDocument } from 'pdf-lib'
import { aiGuardedCall } from '@/lib/ai/aiGuardedCall'
import { modeloPara, registrarFalhaIA } from '@/lib/aiModel'
import { custoUsd, extrairJson, juntarPartes, lerEventosStream, normalizarLeitura, type PermutaLeituraV1 } from '@/lib/permutas/leituraContrato'
import { ESQUELETO_LEITURA, PROMPT_SISTEMA_LEITURA, montarInstrucaoUsuario, type EtapaLeitura } from '@/lib/permutas/promptLeituraContrato'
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
// Hotfix 03/12 (contrato real cortado em 16.000 tokens, ~148 s): saída compacta + streaming + até 24.000 tokens por
// chamada; contrato longo (ou que cortou) é lido em DUAS partes, cada uma numa chamada própria dentro dos 300 s da função.
const MAX_TOKENS_SAIDA = 24000
const TEMPO_LIMITE_MS = 280_000
const PAGINAS_DUAS_PARTES = 15     // acima disto o contrato já começa pela leitura em duas partes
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

  let body: { companyId?: string; documentoId?: string; anexosIds?: string[]; etapa?: EtapaLeitura | 'auto'; parte1?: unknown; custoAnterior?: number }
  try { body = await req.json() } catch { return erro('pedido_invalido', 'O pedido chegou incompleto.', 'Recarregue a página e tente de novo.') }
  const companyId = body?.companyId
  const documentoId = body?.documentoId
  const anexosIds = Array.isArray(body?.anexosIds) ? body.anexosIds.filter((x) => typeof x === 'string').slice(0, MAX_ARQUIVOS - 1) : []
  if (!companyId || !documentoId) return erro('pedido_invalido', 'Faltou dizer qual empresa e qual documento ler.', 'Recarregue a página e envie o contrato de novo.')
  const etapaPedida = body?.etapa === 'unica' || body?.etapa === 'parte1' || body?.etapa === 'parte2' ? body.etapa : 'auto'
  if (etapaPedida === 'parte2' && !body?.parte1) return erro('pedido_invalido', 'A segunda parte da leitura chegou sem a primeira.', 'Clique em "Ler de novo" para recomeçar a leitura.')
  // custo já gasto nas chamadas anteriores desta mesma leitura (só para somar no documento; teto de sanidade)
  const custoAnterior = Math.min(10, Math.max(0, Number(body?.custoAnterior) || 0))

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
  let paginas = 0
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
    if (bloco && (bloco.source as { media_type?: string })?.media_type === 'application/pdf') {
      try { paginas += (await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })).getPageCount() } catch { paginas += Math.ceil(bytes.length / 100_000) }
    }
    if (recusa) {
      await marcar(sb, principal.id, 'erro', { erro: `${recusa.porque} ${recusa.o_que_fazer}` })
      return NextResponse.json({ ...recusa, erro: `${recusa.porque} ${recusa.o_que_fazer}` }, { status: 415 })
    }
    blocos.push(bloco!)
  }

  const { error: eLendo } = await marcar(sb, principal.id, 'lendo')
  if (eLendo) return erro('nao_marcou', eLendo.porque || 'Não foi possível começar a leitura deste documento.', eLendo.o_que_fazer || 'Recarregue a página e tente de novo.', 409)

  const modelo = modeloPara('documento_longo')
  // contrato longo começa direto pela leitura em duas partes (cada parte numa chamada própria, dentro do tempo)
  const etapa: EtapaLeitura = etapaPedida !== 'auto' ? etapaPedida : paginas > PAGINAS_DUAS_PARTES ? 'parte1' : 'unica'
  // estimativa conservadora para o teto de custo: ~1.500 tokens/página (PDF ~100 KB/página) + saída esperada
  const custoEstimado = Math.min(2, custoUsd(modelo, Math.max(20_000, Math.round(total / 70)), 12000))
  const texto = montarInstrucaoUsuario(docs.length, !!principal.documento_principal_id || principal.tipo_doc === 'aditivo', etapa)
  const inicio = Date.now()

  type Saida = { leitura: PermutaLeituraV1 | null; bruto: unknown; custo: number; cortada: boolean }
  let guarded
  try {
    guarded = await aiGuardedCall<Saida>(sb, {
      origem: 'permuta_contrato', custoEstimado, companyId, feature: FEATURE, tetoProprio: true,
      run: async () => {
        const ctrl = new AbortController()
        const t = setTimeout(() => ctrl.abort(), TEMPO_LIMITE_MS)
        const acc = { texto: '', stop: null as string | null, entrada: 0, saida: 0 }
        let tempoEsgotado = false
        try {
          const res = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST', signal: ctrl.signal,
            headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
            body: JSON.stringify({
              model: modelo, max_tokens: MAX_TOKENS_SAIDA, stream: true,
              system: `${PROMPT_SISTEMA_LEITURA}\n${ESQUELETO_LEITURA}`,
              messages: [{ role: 'user', content: [...blocos, { type: 'text', text: texto }] }],
            }),
          })
          if (!res.ok || !res.body) { const e = new Error(`Claude ${res.status}`) as Error & { status?: number }; e.status = res.status; throw e }
          // streaming: a resposta chega aos poucos (sem estourar o tempo de espera de uma resposta única)
          const leitor = res.body.getReader()
          const dec = new TextDecoder()
          let resto = ''
          for (;;) {
            const { done, value } = await leitor.read()
            if (done) break
            resto += dec.decode(value, { stream: true })
            const linhas = resto.split('\n')
            resto = linhas.pop() ?? ''
            lerEventosStream(linhas, acc)
          }
          if (resto) lerEventosStream([resto], acc)
        } catch (e) {
          if ((e as Error).name !== 'AbortError') throw e
          tempoEsgotado = true     // passou do tempo no meio da resposta: trata como "longo demais" (o gasto é registrado)
        } finally { clearTimeout(t) }
        if (acc.stop === 'erro') throw new Error('erro no streaming')
        const custo = custoUsd(modelo, acc.entrada, acc.saida)
        const cortada = tempoEsgotado || acc.stop === 'max_tokens'
        const bruto = cortada ? null : extrairJson(acc.texto)
        const leitura = bruto ? normalizarLeitura(bruto) : null
        // o custo vai sempre para o controle de gasto, mesmo quando a resposta cortou
        return { result: { leitura, bruto, custo, cortada }, custoReal: custo }
      },
    })
  } catch (e) {
    const err = e as Error & { status?: number }
    // só o tipo do erro vai para o alarme — nunca o prompt nem o texto do contrato
    await registrarFalhaIA({ endpoint: ENDPOINT, finalidade: 'documento_longo', modelo, status: err.status ?? null, erro: String(err.message).slice(0, 200), companyId })
    const porque = 'A leitura automática falhou desta vez (o serviço de leitura não respondeu).'
    const fazer = 'Clique em "Ler de novo" em alguns minutos. O arquivo ficou guardado; não precisa enviar de novo.'
    await marcar(sb, principal.id, 'erro', { modelo, custo: custoAnterior || undefined, erro: `${porque} ${fazer}` })
    return erro('falha_leitura', porque, fazer, 502)
  }

  if (guarded.desativado) {
    const demo = guarded.motivo === 'empresa_demo'
    const porque = demo ? 'A empresa DEMO não usa leitura por IA (só o contrato de exemplo da demonstração é lido).' : 'A leitura de contrato por IA está desligada para esta empresa.'
    const fazer = demo ? 'Use o contrato de exemplo da DEMO ou preencha pelo botão "+ Incluir permuta".' : 'Peça ao administrador para ligar "Leitura de contrato de permuta" em IA da empresa, ou preencha pelo "+ Incluir permuta".'
    await marcar(sb, principal.id, 'erro', { erro: `${porque} ${fazer}` })
    return NextResponse.json({ ok: false, ia_desativada: true, codigo: demo ? 'demo_sem_ia' : 'ia_desativada', porque, o_que_fazer: fazer, erro: `${porque} ${fazer}` })
  }
  if (guarded.pausado || !guarded.result) {
    // mensagem conforme QUEM travou (antes toda trava dizia "limite de custo do dia", mesmo quando não era)
    const m = String(guarded.motivo || '')
    const porque = /clínica|empresa/i.test(m)
      ? 'Esta empresa já usou hoje todo o limite diário de leitura de contratos por IA.'
      : /mensal/i.test(m)
        ? 'A leitura por IA atingiu o limite do mês de toda a PS.'
        : guarded.pausado
          ? 'A leitura por IA está pausada agora pelo controle de custo da PS.'
          : 'A leitura automática não devolveu resultado desta vez.'
    const fazer = guarded.pausado
      ? 'O arquivo fica guardado: tente amanhã ou preencha agora pelo "+ Incluir permuta". Se precisar hoje, avise o suporte PS.'
      : 'Clique em "Ler de novo" em alguns minutos. O arquivo ficou guardado; não precisa enviar de novo.'
    await marcar(sb, principal.id, 'erro', { erro: `${porque} ${fazer}` })
    return NextResponse.json({ ok: false, budget_pausado: true, codigo: 'limite_custo', porque, o_que_fazer: fazer, erro: `${porque} ${fazer}` })
  }

  const segundos = Math.round((Date.now() - inicio) / 1000)
  const custoAcum = Math.round((custoAnterior + guarded.result.custo) * 10000) / 10000
  if (guarded.result.cortada || !guarded.result.leitura) {
    if (etapa === 'unica') {
      // não coube numa leitura só: a tela segue sozinha para a leitura em duas partes (o documento continua "lendo")
      return NextResponse.json({ ok: false, codigo: 'longo_demais', proxima: 'parte1', custo_usd: custoAcum, segundos,
        porque: 'O contrato é longo demais para ler de uma vez.', o_que_fazer: 'Vamos ler em duas partes, automaticamente.',
        erro: 'O contrato é longo demais para ler de uma vez. Vamos ler em duas partes, automaticamente.' })
    }
    await registrarFalhaIA({ endpoint: ENDPOINT, finalidade: 'documento_longo', modelo, status: null, erro: `resposta cortada (${etapa})`, companyId })
    const porque = `Mesmo em duas partes, a ${etapa === 'parte1' ? 'primeira' : 'segunda'} parte do contrato passou do tamanho que a leitura consegue devolver.`
    const fazer = 'Envie só o contrato principal (sem anexos) e suba os anexos depois pela ficha, como "aditivo/anexo"; se for um PDF escaneado muito longo, divida-o em dois arquivos.'
    await marcar(sb, principal.id, 'erro', { modelo, custo: custoAcum, erro: `${porque} ${fazer}` })
    return NextResponse.json({ ok: false, codigo: 'longo_demais_partes', custo_usd: custoAcum, segundos, porque, o_que_fazer: fazer, erro: `${porque} ${fazer}` }, { status: 422 })
  }
  if (etapa === 'parte1') {
    // primeira parte pronta: a tela pede a segunda, devolvendo esta para juntar (nada é gravado como "lido" ainda)
    return NextResponse.json({ ok: false, codigo: 'parte1_pronta', proxima: 'parte2', parte1: guarded.result.bruto, custo_usd: custoAcum, segundos,
      porque: 'Primeira parte lida.', o_que_fazer: 'Lendo as parcelas e as obrigações (parte 2 de 2).', erro: 'Primeira parte lida.' })
  }
  const leitura = etapa === 'parte2' ? normalizarLeitura(juntarPartes(body.parte1, guarded.result.bruto)) : guarded.result.leitura
  const custo = custoAcum
  const { error: eLido } = await marcar(sb, principal.id, 'lido', { leitura, modelo, custo })
  if (eLido) return erro('nao_gravou', 'A leitura saiu, mas não conseguimos guardá-la no documento.', 'Tente ler de novo em alguns segundos.', 500)
  // anexos lidos junto ficam com a mesma leitura do principal (a prévia aplica tudo de uma vez)
  for (const d of docs.slice(1)) await marcar(sb, d.id, 'lido', { leitura, modelo, custo: 0 })
  return NextResponse.json({ ok: true, demo: false, documentoId: principal.id, leitura, modelo, custo_usd: custo, segundos, etapa })
}
