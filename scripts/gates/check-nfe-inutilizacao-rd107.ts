/**
 * Gate (teste unitário, sem rede) — RD-107 · dossiê NF-e/NFC-e SC-PR, item 1 · INUTILIZAÇÃO de faixa (Ajuste SINIEF
 * 07/2005). Prova a MONTAGEM da requisição ao emissor (fetch simulado que só captura) e as TRAVAS:
 *  - POST {base}/v2/nfe/inutilizacao · /v2/nfce/inutilizacao, Basic Auth, corpo {cnpj, serie, numero_inicial,
 *    numero_final, justificativa}; justificativa 15–255 e faixa válida ANTES de qualquer chamada;
 *  - retorno: 200 com protocolo + cStat 102 → inutilizada; 200 "faixa já utilizada" (recusa) → rejeitada;
 *    200 sem protocolo → enviada + conferir no emissor (nunca sucesso inventado); 400/401/415/422 → rejeitada (não saiu);
 *    5xx/rede → enviada + conferir;
 *  - rota: guarda da empresa DO PEDIDO com papel de gerência; rascunho→enviada no banco ANTES do emissor;
 *  - banco: transições só com service_role; ajuda "?" de todos os campos da tela; item da trilha RD-107.
 *
 *   tsx scripts/gates/check-nfe-inutilizacao-rd107.ts   (ou `npm run gates -- inutilizacao-rd107`)
 */
import { readFileSync, readdirSync } from 'node:fs'
import { FocusNFeProvider } from '../../src/lib/fiscal/providers/focusnfe'
import { FiscalError } from '../../src/lib/fiscal/errors'
import {
  montarCorpoInutilizacao, interpretarRetornoInutilizacao, classificarFalhaInutilizacao, acharNaConsulta,
  mensagemErroInutilizacao,
} from '../../src/lib/fiscal/inutilizacao'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }
const ler = (p: string) => readFileSync(p, 'utf8')

const CNPJ = '00000000000191'   // fictício
const PEDIDO = { serie: 1, numeroInicial: 199, numeroFinal: 200, justificativa: 'Numeros pulados por rejeicao na emissao' }

// ── montagem e validação (antes de qualquer rede) ──
{
  const m = montarCorpoInutilizacao(CNPJ, PEDIDO)
  ok(m.ok && m.corpo.cnpj === CNPJ && m.corpo.serie === '1' && m.corpo.numero_inicial === '199' && m.corpo.numero_final === '200'
    && m.corpo.justificativa === PEDIDO.justificativa, 'corpo: cnpj, serie, numero_inicial, numero_final, justificativa (todos obrigatórios)')
  ok(!montarCorpoInutilizacao(CNPJ, { ...PEDIDO, justificativa: 'curta demais' }).ok, 'justificativa com menos de 15 caracteres é recusada')
  ok(!montarCorpoInutilizacao(CNPJ, { ...PEDIDO, justificativa: 'x'.repeat(256) }).ok, 'justificativa com mais de 255 caracteres é recusada')
  ok(!montarCorpoInutilizacao(CNPJ, { ...PEDIDO, numeroInicial: 10, numeroFinal: 9 }).ok, 'faixa invertida é recusada')
  ok(!montarCorpoInutilizacao(CNPJ, { ...PEDIDO, numeroInicial: 0 }).ok, 'número inicial 0 é recusado')
  ok(!montarCorpoInutilizacao(CNPJ, { ...PEDIDO, serie: 1000 }).ok, 'série acima de 999 é recusada')
  ok(!montarCorpoInutilizacao('123', PEDIDO).ok, 'CNPJ inválido é recusado')
  const m2 = montarCorpoInutilizacao('12.ABC.345/01DE-35', PEDIDO)
  ok(m2.ok && m2.corpo.cnpj === '12ABC34501DE35', 'CNPJ alfanumérico (NT 2026.004) vai só com letras e dígitos')
}

// ── interpretação do retorno 200 (nunca presume sucesso) ──
{
  const r = interpretarRetornoInutilizacao({ status: 'autorizado', status_sefaz: '102', mensagem_sefaz: 'Inutilizacao de numero homologado', protocolo_sefaz: '342260000000001' })
  ok(r.status === 'inutilizada' && r.protocolo === '342260000000001' && r.codigoStatus === 102 && !r.conferirNoEmissor, '200 + cStat 102 + protocolo → inutilizada com protocolo')
  const semProt = interpretarRetornoInutilizacao({ status: 'autorizado', status_sefaz: '102' })
  ok(semProt.status === 'enviada' && semProt.conferirNoEmissor && semProt.protocolo === null, '200 "autorizado" SEM protocolo → enviada + conferir no emissor (nunca inutilizada)')
  const ja = interpretarRetornoInutilizacao({ status: 'erro_autorizacao', status_sefaz: '563', mensagem_sefaz: 'Rejeicao: Ja existe pedido de Inutilizacao com a mesma faixa' })
  ok(ja.status === 'rejeitada' && /mesma faixa/.test(ja.motivo), '200 "faixa já utilizada" com recusa da SEFAZ → rejeitada, motivo mostrado')
  const jaSoTexto = interpretarRetornoInutilizacao({ mensagem: 'Faixa ja utilizada' })
  ok(jaSoTexto.status === 'enviada' && jaSoTexto.conferirNoEmissor && /Faixa ja utilizada/.test(jaSoTexto.motivo), '200 "faixa já utilizada" sem código nem protocolo → conferir no emissor, mostra a mensagem')
  ok(interpretarRetornoInutilizacao(null).status === 'enviada' && interpretarRetornoInutilizacao('texto').conferirNoEmissor, 'resposta vazia/estranha → conferir no emissor')
}

// ── falhas HTTP/rede ──
{
  const r400 = classificarFalhaInutilizacao(new FiscalError('PAYLOAD_INVALIDO', 'campo faltando', { status: 400, body: { mensagem: 'Parametro numero_final nao informado' } }))
  ok(r400.status === 'rejeitada' && /numero_final/.test(r400.motivo) && /não enviado à SEFAZ/.test(r400.motivo), '400 → rejeitada (pedido não saiu), motivo do emissor')
  const r422 = classificarFalhaInutilizacao(new FiscalError('PAYLOAD_INVALIDO', 'x', { status: 422, body: { erros: [{ codigo: 'permissao_negada', mensagem: 'CNPJ nao habilitado' }] } }))
  ok(r422.status === 'rejeitada' && /permissao_negada: CNPJ nao habilitado/.test(r422.motivo), '422 → rejeitada, lista de erros do emissor')
  const r401 = classificarFalhaInutilizacao(new FiscalError('API_KEY_INVALIDA', 'Token invalido', { status: 401 }))
  ok(r401.status === 'rejeitada' && /acesso/.test(r401.motivo), '401/403 → rejeitada explicando que é acesso ao emissor')
  const r415 = classificarFalhaInutilizacao(new FiscalError('PROVIDER_ERRO_INTERNO', 'Unsupported', { status: 415 }))
  ok(r415.status === 'rejeitada' && /formato/.test(r415.motivo), '415 → rejeitada (formato)')
  const r500 = classificarFalhaInutilizacao(new FiscalError('PROVIDER_ERRO_INTERNO', 'HTTP 502', { status: 502 }, true))
  ok(r500.status === 'enviada' && r500.conferirNoEmissor && /Conferir no emissor/.test(r500.motivo), '5xx → enviada + conferir (pode ter chegado à SEFAZ)')
  const rTo = classificarFalhaInutilizacao(new FiscalError('TIMEOUT', 'Timeout', undefined, true))
  ok(rTo.status === 'enviada' && rTo.conferirNoEmissor, 'timeout/rede → enviada + conferir')
}

// ── consulta ──
{
  const item = acharNaConsulta([{ serie: '1', numero_inicial: '199', numero_final: '200', status_sefaz: '102', protocolo_sefaz: '342260000000001' }, { serie: '2', numero_inicial: '199', numero_final: '200' }], { serie: 1, numeroInicial: 199, numeroFinal: 200 })
  ok(item?.protocolo_sefaz === '342260000000001' && interpretarRetornoInutilizacao(item).status === 'inutilizada', 'consulta: acha a MESMA série e faixa e confirma com protocolo')
  ok(acharNaConsulta([{ serie: '1', numero_inicial: '199', numero_final: '201' }], { serie: 1, numeroInicial: 199, numeroFinal: 200 }) === null, 'consulta: faixa diferente não conta')
}

// ── mensagens do banco → usuário ──
ok(/nº 198 \(autorizada\)/.test(mensagemErroInutilizacao('faixa com numero ja usado ou ja enviada', { usados: [{ numero: 198, status: 'autorizada' }] })), 'bloqueio: diz QUAL número já tem nota e o que fazer')
ok(/ano corrente/.test(mensagemErroInutilizacao('o emissor inutiliza numeros do ano corrente (2026); este rascunho e de 2025')), 'bloqueio de ano explicado')
ok(/permissão/.test(mensagemErroInutilizacao('sem permissao')), 'sem permissão explicado')

// ── provider: requisição capturada (fetch simulado) ──
type Cap = { url: string; metodo: string; auth: string; corpo: unknown }
const caps: Cap[] = []
const fetchReal = globalThis.fetch
let proxima: () => Response = () => new Response('{}', { status: 200 })
;(globalThis as { fetch: typeof fetch }).fetch = (async (url: string, init?: RequestInit) => {
  const h = (init?.headers ?? {}) as Record<string, string>
  caps.push({ url: String(url), metodo: String(init?.method), auth: h.Authorization ?? '', corpo: init?.body ? JSON.parse(String(init.body)) : null })
  return proxima()
}) as unknown as typeof fetch

async function provar() {
  const homolog = new FocusNFeProvider({ apiKey: 'token-teste', ambiente: 'homologacao', cnpjEmpresa: CNPJ })
  const prod = new FocusNFeProvider({ apiKey: 'token-teste', ambiente: 'producao', cnpjEmpresa: CNPJ })
  const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status })

  proxima = json(200, { status: 'autorizado', status_sefaz: '102', mensagem_sefaz: 'Inutilizacao de numero homologado', protocolo_sefaz: '342260000000001' })
  const r1 = await homolog.inutilizarNumeracao(55, PEDIDO)
  const c1 = caps[caps.length - 1]
  ok(c1.url === 'https://homologacao.focusnfe.com.br/v2/nfe/inutilizacao' && c1.metodo === 'POST', 'NF-e 55: POST {homologação}/v2/nfe/inutilizacao (mesma base da emissão)')
  ok(c1.auth === 'Basic ' + Buffer.from('token-teste:').toString('base64'), 'Basic Auth com o mesmo token da emissão')
  ok(JSON.stringify(c1.corpo) === JSON.stringify({ cnpj: CNPJ, serie: '1', numero_inicial: '199', numero_final: '200', justificativa: PEDIDO.justificativa }), 'corpo enviado exatamente com os 5 campos')
  ok(interpretarRetornoInutilizacao(r1).status === 'inutilizada', '200 sucesso → inutilizada')

  proxima = json(200, { status: 'erro_autorizacao', status_sefaz: '256', mensagem_sefaz: 'Rejeicao: Uma NF-e da faixa ja esta inutilizada na Base de dados da SEFAZ' })
  const r2 = await prod.inutilizarNumeracao(65, PEDIDO)
  const c2 = caps[caps.length - 1]
  ok(c2.url === 'https://api.focusnfe.com.br/v2/nfce/inutilizacao', 'NFC-e 65: POST {produção}/v2/nfce/inutilizacao')
  ok(interpretarRetornoInutilizacao(r2).status === 'rejeitada', '200 "faixa já utilizada" → rejeitada (tratado pelo conteúdo, não pelo HTTP)')

  for (const [st, esperado] of [[400, 'rejeitada'], [422, 'rejeitada'], [500, 'enviada']] as const) {
    proxima = json(st, { mensagem: `erro ${st}` })
    let pego: unknown = null
    try { await homolog.inutilizarNumeracao(55, PEDIDO) } catch (e) { pego = e }
    const r = classificarFalhaInutilizacao(pego as FiscalError)
    ok(pego instanceof FiscalError && r.status === esperado && r.motivo.includes(`erro ${st}`), `HTTP ${st} → ${esperado}, motivo do emissor preservado`)
  }

  const antes = caps.length
  let pegoJust: unknown = null
  try { await homolog.inutilizarNumeracao(55, { ...PEDIDO, justificativa: 'curta' }) } catch (e) { pegoJust = e }
  ok(pegoJust instanceof FiscalError && caps.length === antes, 'justificativa curta: recusa SEM chamar o emissor')

  proxima = json(200, [])
  await homolog.consultarInutilizacoes(55, { numeroInicial: 199, numeroFinal: 200 })
  const c3 = caps[caps.length - 1]
  ok(c3.metodo === 'GET' && c3.url === `https://homologacao.focusnfe.com.br/v2/nfe/inutilizacoes?cnpj=${CNPJ}&numero_inicial=199&numero_final=200`, 'consulta: GET /v2/nfe/inutilizacoes?cnpj=…&numero_inicial=…&numero_final=…')
}

provar().then(() => {
  ;(globalThis as { fetch: typeof fetch }).fetch = fetchReal

  // ── rota ──
  const rota = ler('src/app/api/fiscal/nfe/inutilizar/route.ts')
  ok(/companyId: p\.company_id, papelMinimo: 'gerente'/.test(rota), 'rota: guarda pela empresa DO PEDIDO (nunca do corpo) com papel de gerência')
  ok(rota.indexOf("fn_fiscal_inutilizacao_marcar_enviada") > 0 && rota.indexOf("fn_fiscal_inutilizacao_marcar_enviada") < rota.indexOf('svc.inutilizarNumeracao('),
    'rota: rascunho→enviada (re-confere no banco) ANTES de chamar o emissor')
  ok(/p\.ambiente === 1 && svc\.ambiente !== 'producao'/.test(rota), 'rota: pedido em produção nunca sai com empresa em homologação')
  ok(/registrarTentativaFiscal/.test(rota) && /fn_fiscal_inutilizacao_registrar_retorno/.test(rota), 'rota: toda tentativa registrada + retorno completo gravado')

  // ── migration ──
  const arq = readdirSync('supabase/migrations').find((f) => f.endsWith('_fiscal_inutilizacao_envio_tela.sql')) ?? ''
  const mig = arq ? ler(`supabase/migrations/${arq}`) : ''
  ok(/^202612111300[0-9]{2}_/.test(arq) || /^2026121113[0-9]{4}_/.test(arq), `migration na faixa do agente (${arq})`)
  ok(/REVOKE ALL ON FUNCTION public\.fn_fiscal_inutilizacao_marcar_enviada\(uuid, uuid\) FROM PUBLIC, anon, authenticated/.test(mig)
    && /REVOKE ALL ON FUNCTION public\.fn_fiscal_inutilizacao_registrar_retorno\([^)]*\) FROM PUBLIC, anon, authenticated/.test(mig),
    'banco: transições só com service_role (navegador não marca "inutilizada")')
  ok(/p_status = 'inutilizada' AND nullif\(btrim\(coalesce\(p_protocolo, ''\)\), ''\) IS NULL/.test(mig), 'banco: "inutilizada" exige protocolo')
  ok(/'autorizada', 'cancelada', 'denegada', 'processando'/.test(mig), 'banco: prévia bloqueia número de nota autorizada/cancelada/denegada/em processamento')
  ok(/'AJUSTE-SINIEF-07\/2005-INUTILIZACAO'/.test(mig) && /DATE '2026-12-12'/.test(mig) && /WHERE NOT EXISTS/.test(mig), 'trilha RD-107: item do Ajuste SINIEF 07/2005 com prazo_erp 12/12/2026 (idempotente)')

  // ── tela: todo "?" usado existe na migration ──
  const tela = ler('src/app/dashboard/fiscal/nfe/InutilizarNumeracao.tsx')
  const chaves = [...tela.matchAll(/chave="(fiscal\.nfe\.inutilizar_[a-z_]+)"/g)].map((m) => m[1])
  const faltam = [...new Set(chaves)].filter((k) => !mig.includes(`'${k}'`))
  ok(chaves.length >= 12 && faltam.length === 0, `tela: ${new Set(chaves).size} chaves de ajuda, todas semeadas na migration${faltam.length ? ' — faltam ' + faltam.join(', ') : ''}`)
  ok(/fn_fiscal_inutilizacao_previa/.test(tela) && /Estes números nunca foram autorizados/.test(tela), 'tela: prévia "estes números nunca foram autorizados" pela checagem no banco')
  ok(/<InutilizarNumeracao companyId=\{companyId\} \/>/.test(ler('src/app/dashboard/fiscal/nfe/NFeListClient.tsx')), 'tela: ação na lista de notas emitidas')

  if (falhas) { console.error(`\ncheck-nfe-inutilizacao-rd107: ${falhas} falha(s)`); process.exit(1) }
  console.log('\ncheck-nfe-inutilizacao-rd107: ok')
}).catch((e) => { (globalThis as { fetch: typeof fetch }).fetch = fetchReal; console.error('check-nfe-inutilizacao-rd107: erro', e); process.exit(1) })
