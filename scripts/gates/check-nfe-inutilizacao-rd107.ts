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
  mensagemErroInutilizacao, resumoConfirmacao, MSG_SERIE_SEM_NOTA_NO_SISTEMA,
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
  // I2 (2º revisor): 256 (já inutilizada) e 563 (pedido com a mesma faixa) podem ser de um envio anterior aceito → conferir
  const r563 = interpretarRetornoInutilizacao({ status: 'erro_autorizacao', status_sefaz: '563', mensagem_sefaz: 'Rejeicao: Ja existe pedido de Inutilizacao com a mesma faixa' })
  ok(r563.status === 'enviada' && r563.conferirNoEmissor && /mesma faixa/.test(r563.motivo), '200 + cStat 563 (mesma faixa) → enviada + conferir no emissor (NÃO rejeitada), motivo mostrado')
  const r256 = interpretarRetornoInutilizacao({ status: 'erro_autorizacao', status_sefaz: '256', mensagem_sefaz: 'Rejeicao: Uma NF-e da faixa ja esta inutilizada na Base de dados da SEFAZ' })
  ok(r256.status === 'enviada' && r256.conferirNoEmissor && r256.codigoStatus === 256, '200 + cStat 256 (já inutilizada) → enviada + conferir no emissor (NÃO rejeitada)')
  const r241 = interpretarRetornoInutilizacao({ status: 'erro_autorizacao', status_sefaz: '241', mensagem_sefaz: 'Rejeicao: Um numero da faixa ja foi utilizado' })
  ok(r241.status === 'rejeitada' && /ja foi utilizado/.test(r241.motivo), '200 + cStat 241 (número da faixa já utilizado) → rejeitada, motivo mostrado')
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
  const dois = acharNaConsulta([
    { serie: '1', numero_inicial: '199', numero_final: '200', status_sefaz: '563', mensagem_sefaz: 'mesma faixa' },
    { serie: '1', numero_inicial: '199', numero_final: '200', status_sefaz: '102', protocolo_sefaz: '342260000000009' },
  ], { serie: 1, numeroInicial: 199, numeroFinal: 200 })
  ok(dois?.protocolo_sefaz === '342260000000009', 'I5: com mais de um registro da faixa, prefere o que tem protocolo e código 102')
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
  ok(interpretarRetornoInutilizacao(r2).status === 'enviada' && interpretarRetornoInutilizacao(r2).conferirNoEmissor, '200 "faixa já inutilizada" (256) → conferir no emissor (tratado pelo conteúdo, não pelo HTTP)')
  proxima = json(200, { status: 'erro_autorizacao', status_sefaz: '241', mensagem_sefaz: 'Rejeicao: Um numero da faixa ja foi utilizado' })
  ok(interpretarRetornoInutilizacao(await prod.inutilizarNumeracao(55, PEDIDO)).status === 'rejeitada', '200 "número da faixa já utilizado" (241) → rejeitada')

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
  const antesNfce = caps.length
  let pegoNfce: unknown = null
  try { await homolog.consultarInutilizacoes(65, { numeroInicial: 1, numeroFinal: 1 }) } catch (e) { pegoNfce = e }
  ok(pegoNfce instanceof FiscalError && caps.length === antesNfce && /painel do emissor/.test((pegoNfce as Error).message),
    'I7: consulta da NFC-e (sem documentação explícita) NÃO chama endpoint incerto — orienta conferir no painel do emissor')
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
  ok(/export const maxDuration = \d+/.test(rota), 'M4: rota com maxDuration')
  {
    const iConsulta = rota.indexOf('svc.consultarInutilizacoes(')
    const iReenvio = rota.indexOf("fn_fiscal_inutilizacao_registrar_reenvio")
    const iSemItem = rota.indexOf('if (item)')
    ok(iConsulta > 0 && iSemItem > iConsulta && iReenvio > iSemItem && iReenvio < rota.indexOf('svc.inutilizarNumeracao('),
      'I4: reenviar só depois da consulta ao emissor SEM registro da faixa (com registro, grava o que ele diz e não reenvia)')
  }
  ok(/!caminhoConsultaInutilizacoes\(modelo\)/.test(rota) && /MSG_CONFERIR_PAINEL_NFCE/.test(rota), 'I7: conferir/reenviar NFC-e → orienta o painel do emissor')

  // ── migration ──
  const arq = readdirSync('supabase/migrations').find((f) => f.endsWith('_fiscal_inutilizacao_envio_tela.sql')) ?? ''
  const mig = arq ? ler(`supabase/migrations/${arq}`) : ''
  // conserto-main 09/12: a fila RENUMERA a migration acima da main (conteúdo idêntico) — a versão não é fixa; o gate confere
  // só que o arquivo existe com versão válida (14 dígitos). Antes exigia a faixa 2026121113xxxx e a main ficou vermelha
  // quando a fila renumerou para 20261211170145 (#8285).
  ok(/^[0-9]{14}_fiscal_inutilizacao_envio_tela\.sql$/.test(arq), `migration de envio/tela presente com versão válida (${arq})`)
  ok(/REVOKE ALL ON FUNCTION public\.fn_fiscal_inutilizacao_marcar_enviada\(uuid, uuid\) FROM PUBLIC, anon, authenticated/.test(mig)
    && /REVOKE ALL ON FUNCTION public\.fn_fiscal_inutilizacao_registrar_retorno\([^)]*\) FROM PUBLIC, anon, authenticated/.test(mig),
    'banco: transições só com service_role (navegador não marca "inutilizada")')
  ok(/p_status = 'inutilizada' AND nullif\(btrim\(coalesce\(p_protocolo, ''\)\), ''\) IS NULL/.test(mig), 'banco: "inutilizada" exige protocolo')
  ok(/'autorizada', 'cancelada', 'denegada', 'processando'/.test(mig), 'banco: prévia bloqueia número de nota autorizada/cancelada/denegada/em processamento')
  ok(/REVOKE INSERT, UPDATE, DELETE, TRUNCATE[^;]*ON public\.erp_fiscal_inutilizacao FROM authenticated, anon/.test(mig)
    && /DROP POLICY IF EXISTS p_erp_fiscal_inutilizacao_tenant/.test(mig) && /FOR SELECT/.test(mig), 'B1: tabela só leitura para o usuário (REVOKE escrita + política FOR SELECT)')
  ok((mig.match(/fn__fiscal_inutilizacao_pode_gerir\(/g) ?? []).length >= 4, 'B1/M2: criar/excluir rascunho e a tela exigem papel de gerência')
  ok(/o emissor ainda vai usar este número; inutilizar agora faz a próxima nota ser rejeitada/.test(mig) && /SELECT 50/.test(mig),
    'B2: número futuro recusado com o porquê + teto de 50 números por pedido')
  ok(/em processamento ainda sem número/.test(mig), 'I1: nota em processamento sem número bloqueia a prévia')
  ok(mig.includes(MSG_SERIE_SEM_NOTA_NO_SISTEMA) && !/Não há nota emitida nesta série e ambiente neste sistema: o emissor ainda vai usar/.test(mig),
    'N1: série sem nota no sistema — o banco diz o limite (não afirma que o emissor vai usar), mesmo texto da tela')
  ok(/reenvio_em'\)::timestamptz > now\(\) - interval '2 minutes'/.test(mig) && /'reenvio recente:/.test(mig)
    && /há menos de 2 minutos/.test(mensagemErroInutilizacao('reenvio recente: este pedido foi reenviado ha menos de 2 minutos')),
    'N2: segundo reenvio em menos de 2 minutos é recusado (sob a trava + FOR UPDATE), com o porquê')
  ok((mig.match(/pg_advisory_xact_lock\(hashtext\('inutilizacao:'/g) ?? []).length >= 2, 'I3: trava por empresa+modelo+série+ambiente antes da prévia (envio e reenvio)')
  ok(/legislacao\/ajustes\/2005\/AJ007_05/.test(mig), 'M5: fonte_url aponta para o ato (Ajuste SINIEF 07/05) no CONFAZ')
  ok(!/= p_usuario[,\s]/.test(mig.replace(/COALESCE\(auth\.uid\(\), p_usuario\)/g, '')) && !/VALUES \(r\.company_id, p_usuario/.test(mig),
    'autoria e auditoria por COALESCE(auth.uid(), p_usuario)')
  ok(/'AJUSTE-SINIEF-07\/2005-INUTILIZACAO'/.test(mig) && /DATE '2026-12-12'/.test(mig) && /WHERE NOT EXISTS/.test(mig), 'trilha RD-107: item do Ajuste SINIEF 07/2005 com prazo_erp 12/12/2026 (idempotente)')

  // ── tela: todo "?" usado existe na migration ──
  const tela = ler('src/app/dashboard/fiscal/nfe/InutilizarNumeracao.tsx')
  const chaves = [...tela.matchAll(/chave="(fiscal\.nfe\.inutilizar_[a-z_]+)"/g)].map((m) => m[1])
  const faltam = [...new Set(chaves)].filter((k) => !mig.includes(`'${k}'`))
  ok(chaves.length >= 12 && faltam.length === 0, `tela: ${new Set(chaves).size} chaves de ajuda, todas semeadas na migration${faltam.length ? ' — faltam ' + faltam.join(', ') : ''}`)
  ok(/fn_fiscal_inutilizacao_previa/.test(tela) && /Nenhuma nota registrada neste sistema usa estes números/.test(tela) && !/nunca foram autorizados/.test(tela),
    'I6: prévia diz "nenhuma nota registrada neste sistema usa estes números" (nunca "nunca foram autorizados")')
  ok(/const podeEnviarNovo = [^\n]*previa\?\.livre === true/.test(tela) && /disabled=\{!podeEnviarNovo\}/.test(tela), 'B3: "Enviar à SEFAZ" só com a prévia exibida e liberada')
  ok(!/window\.confirm/.test(tela) && /inut-confirmacao/.test(tela) && /resumoConfirmacao\(/.test(tela) && /prepararRascunho/.test(tela),
    'B3: resumo de confirmação na própria tela (sem window.confirm), também no "Enviar" dos rascunhos')
  ok(/MSG_SERIE_SEM_NOTA_NO_SISTEMA/.test(tela) && /inut-serie-sem-nota/.test(tela) && /maior_numero_emitido == null/.test(tela),
    'N1: a tela avisa ao abrir quando a série escolhida não tem nota no sistema')
  ok(/fn_fiscal_inutilizacao_permissao/.test(tela) && /!perm\.pode/.test(tela) && /ambiente_nfe/.test(tela), 'M1/M2: botão só para gerência (o membro vê o motivo) e ambiente padrão da configuração')
  ok(/n\u00fameros, 120 a 122, s\u00e9rie 1, modelo NF-e \(55\), PRODU\u00c7\u00c3O \u2014 n\u00e3o se desfaz\./.test(resumoConfirmacao({ modelo: 55, serie: 1, numeroInicial: 120, numeroFinal: 122, ambiente: 1 })),
    'B3: resumo "3 números, 120 a 122, série 1, modelo NF-e (55), PRODUÇÃO — não se desfaz."')
  ok(/<InutilizarNumeracao companyId=\{companyId\} \/>/.test(ler('src/app/dashboard/fiscal/nfe/NFeListClient.tsx')), 'tela: ação na lista de notas emitidas')

  if (falhas) { console.error(`\ncheck-nfe-inutilizacao-rd107: ${falhas} falha(s)`); process.exit(1) }
  console.log('\ncheck-nfe-inutilizacao-rd107: ok')
}).catch((e) => { (globalThis as { fetch: typeof fetch }).fetch = fetchReal; console.error('check-nfe-inutilizacao-rd107: erro', e); process.exit(1) })
