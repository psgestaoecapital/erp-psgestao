// Gate (#5920 → superseded por #XML-STARVATION 09/12): a rotina de baixar XML de NF-e recebida não pode
// sofrer starvation de empresa sem token (ex.: a DEMO, com Focus ativo porém sem token no vault). O #5920
// filtrava só por Focus ATIVO e montava a fila com .in(comFocus) — mas a DEMO tem config ATIVA e token
// vazio, então suas notas ainda ocupavam o lote. Agora o worker resolve o token POR EMPRESA ANTES de
// montar a fila e só enfileira empresas COM token (comToken), por rodízio — garantia mais forte, não mais
// fraca. A tela mostra "Subir XML" desde a 1ª falha. Estático, sem rede.
// A justiça da fila (round-robin + exclusão de quem não tem token) é provada em check-nfe-xml-fila-justa.ts.
import { readFileSync } from 'node:fs'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// edge worker
const edge = readFileSync('supabase/functions/nfe-baixar-xml-pendentes/index.ts', 'utf8')
const ef = edge.replace(/\s+/g, ' ')
ok(ef.includes("from(\"erp_fiscal_provider_config\")") && ef.includes('.eq("provider", "focusnfe")') && ef.includes('.eq("ativo", true)'), 'edge: lê empresas com Focus ativo')
// SUPERSEDE do #5920: token resolvido ANTES da fila; só empresas COM token entram, por empresa (round-robin).
ok(ef.includes('fn_fiscal_obter_token') && ef.includes('const comToken'), 'edge: resolve token por empresa ANTES de montar a fila')
ok(ef.includes('for (const company_id of comToken)') && ef.includes('.eq("company_id", company_id)'),
  'edge: fila só das empresas COM token, por empresa (sem starvation da DEMO/sem-token)')
ok(ef.includes('montarFilaRoundRobin(buckets, comToken, BATCH_LIMIT)'), 'edge: intercala por rodízio (teto por empresa)')
ok(ef.includes('sem_token: 0') && ef.includes('empresas_sem_token'), 'edge: empresa sem token fora da fila (não consome tentativa)')
ok(ef.includes('nenhuma_empresa_com_focus'), 'edge: curto-circuita quando não há empresa com Focus')
ok(edge.includes('.lt("xml_tentativas", TETO_TENTATIVAS)'), 'edge: respeita o teto de tentativas')

// tela
const tela = readFileSync('src/app/dashboard/compras/documentos-recebidos/page.tsx', 'utf8')
const tf = tela.replace(/\s+/g, ' ')
ok(tf.includes("n.status === 'aguardando_xml' ?"), 'tela: ramo de aguardando XML')
ok(tf.includes('(n.xml_tentativas ?? 0) >= 1 && ( <UploadXmlRecebidaButton'), 'tela: "Subir XML" desde a 1ª falha (xml_tentativas >= 1)')

if (falhas) process.exit(1)
console.log('check-nfe-recebida-fila-xml-5920 OK')
