// Gate (KGF · OS-2026-0432): o bloqueio de ST retido (CST 60/CSOSN 500) só vale quando a operação NÃO é a
// consumidor final (NT 2018.005 v1.30 · rejeição 938). A consumidor final a nota sai sem os campos (o
// validador não barra; o provedor já omite a tag quando o campo é null). Aviso suave na prévia, com "?".
// Sem rede/banco: testa a função pura e confere o texto do validador, da rota, da tela e da migration.
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { NFeProdutoItem } from '../../src/lib/fiscal/types'
import { ehConsumidorFinalNFe, camposStRetFaltando, itemStRetIncompleto, CST_ST_RETIDO } from '../../src/lib/fiscal/stRetObrigatorio'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

// ── 1) ehConsumidorFinalNFe: usa a flag quando vem; senão deriva como o builder (indIEDest) ──
const dest = (extra: Record<string, unknown> = {}) => ({ razaoSocial: 'X', ...extra })
ok(ehConsumidorFinalNFe({ consumidorFinal: true, destinatario: dest({ indicadorIE: 1 }) }) === true, 'flag true vence o indIEDest=1')
ok(ehConsumidorFinalNFe({ consumidorFinal: false, destinatario: dest({ indicadorIE: 9 }) }) === false, 'flag false vence o indIEDest=9')
ok(ehConsumidorFinalNFe({ destinatario: dest({ indicadorIE: 1 }) }) === false, 'sem flag + contribuinte (indIEDest=1) = NÃO consumidor final')
ok(ehConsumidorFinalNFe({ destinatario: dest({ indicadorIE: 9 }) }) === true, 'sem flag + não contribuinte (9) = consumidor final')
ok(ehConsumidorFinalNFe({ destinatario: dest({ indicadorIE: 2 }) }) === true, 'sem flag + isento (2) = consumidor final')
ok(ehConsumidorFinalNFe({ destinatario: dest({ inscricaoEstadual: '123' }) }) === false, 'sem flag/indicador + com IE = revenda (não consumidor final)')
ok(ehConsumidorFinalNFe({ destinatario: dest() }) === true, 'sem flag/indicador/IE = consumidor final (deriva 9)')

// ── 2) camposStRetFaltando: zero é válido (==null), lista só o que falta ──
const itemCst = (cst: string, s?: Record<string, number>): NFeProdutoItem => ({
  codigo: 'c', descricao: 'd', ncm: '12345678', cfop: '5405', unidade: 'UN', quantidade: 1, valorUnitario: 1, valorTotal: 1,
  icms: { cst, ...(s ? { stRet: s } : {}) },
}) as NFeProdutoItem
ok(camposStRetFaltando(itemCst('500')).length === 4, 'CST 500 sem stRet: 4 campos faltando')
ok(camposStRetFaltando(itemCst('500', { vBcstRet: 10, pst: 17, vIcmsSubstituto: 0, vIcmsStRet: 2 })).length === 0, 'CST 500 completo (vICMSSubstituto=0 é válido): nada falta')
ok(camposStRetFaltando(itemCst('60', { vBcstRet: 10, pst: 17, vIcmsSubstituto: 0 })).length === 1, 'CST 60 só sem vICMSSTRet: 1 campo falta')
ok(camposStRetFaltando(itemCst('102')).length === 0, 'CST 102 não é ST retido: nada falta')
ok(itemStRetIncompleto(itemCst('500')) === true && itemStRetIncompleto(itemCst('500', { vBcstRet: 1, pst: 1, vIcmsSubstituto: 1, vIcmsStRet: 1 })) === false, 'itemStRetIncompleto: vazio=true, completo=false')
ok(CST_ST_RETIDO.has('500') && CST_ST_RETIDO.has('60') && !CST_ST_RETIDO.has('102'), 'CST_ST_RETIDO = {500,60}')

// ── 3) Decisão combinada (bloqueia ⟺ !consumidorFinal && item incompleto) — o caso da KGF e o contraexemplo ──
const bloqueia = (consumidorFinal: boolean, item: NFeProdutoItem) =>
  !ehConsumidorFinalNFe({ consumidorFinal, destinatario: dest() }) && itemStRetIncompleto(item)
ok(bloqueia(true, itemCst('500')) === false, 'CPF/consumidor final + CST 500 vazio: NÃO bloqueia (caso OS-2026-0432)')
ok(bloqueia(false, itemCst('500')) === true, 'contribuinte/revenda + CST 500 vazio: BLOQUEIA (mantém a trava)')
ok(bloqueia(false, itemCst('500', { vBcstRet: 1, pst: 1, vIcmsSubstituto: 1, vIcmsStRet: 1 })) === false, 'revenda + CST 500 completo: não bloqueia (payload igual ao de hoje)')

// ── 4) Validador gateia o bloco por consumidor final, usando a função pura ──
const validator = readFileSync('src/lib/fiscal/nfe-validator.ts', 'utf8')
ok(/from '\.\/stRetObrigatorio'/.test(validator), 'validador importa de ./stRetObrigatorio')
ok(/const ehConsumidorFinal = ehConsumidorFinalNFe\(req\)/.test(validator), 'validador calcula ehConsumidorFinal da nota')
ok(/if \(!ehConsumidorFinal\)\s*\{[\s\S]*camposStRetFaltando\(item\)/.test(validator), 'bloco ST retido só roda quando NÃO é consumidor final')
ok(/exige os campos de ST retido no cadastro do produto/.test(validator), 'mensagem de bloqueio preservada (mesma trava a quem não é consumidor final)')

// ── 5) Rota de emissão: aviso suave na prévia (não bloqueia) ──
const rota = readFileSync('src/app/api/fiscal/nfe/emitir/route.ts', 'utf8')
ok(/ehConsumidorFinalNFe, itemStRetIncompleto/.test(rota), 'rota importa os preditores puros')
ok(/const avisoStRet = \(ehConsumidorFinalNFe\(nfeReq\) && nfeReq\.itens\.some\(itemStRetIncompleto\)\)/.test(rota), 'avisoStRet só quando consumidor final + item incompleto')
ok(/previa:\s*\{[^}]*avisoStRet/.test(rota), 'avisoStRet vai na resposta da prévia')

// ── 6) Tela da OS: aviso com "?" (RD-95) ──
const front = readFileSync('src/components/comum/EmitirNFeOSButton.tsx', 'utf8')
ok(/avisoStRet\?: string \| null/.test(front), 'estado da prévia carrega avisoStRet')
ok(/data-testid="os-nfe-aviso-st-retido"/.test(front), 'tela renderiza o aviso de ST retido')
ok(/chave="oficina\.os\.nfe_st_retido_consumidor_final"/.test(front), 'aviso tem o "?" (AjudaCampo) — RD-95')

// ── 7) Migration de ajuda (aditiva, idempotente, chave nova) ──
const migDir = 'supabase/migrations'
const mig = readdirSync(migDir).find((f) => f.includes('ajuda_nfe_st_retido_consumidor_final'))
ok(!!mig, 'existe a migration de ajuda da chave nova')
if (mig) {
  const sql = readFileSync(join(migDir, mig), 'utf8')
  ok(/oficina\.os\.nfe_st_retido_consumidor_final/.test(sql), 'migration insere a chave de ajuda')
  ok(/ON CONFLICT \(chave\) DO UPDATE/.test(sql), 'migration é idempotente (ON CONFLICT)')
  ok(/^20261213151020_/.test(mig), 'migration na faixa de segundos :20 (jordana), > última da main')
}

// O validador não deve ter voltado a barrar CST 500/60 sem olhar o consumidor final (anti-regressão textual).
ok(!/if \(item\.icms\?\.cst === '500' \|\| item\.icms\?\.cst === '60'\) \{/.test(validator), 'bloco antigo (sem consumidor final) foi removido')

if (!existsSync('src/lib/fiscal/stRetObrigatorio.ts')) { falhas++; console.error('✗ módulo stRetObrigatorio ausente') }

if (falhas > 0) { console.error(`\ncheck-nfe-st-retido-consumidor-final: ${falhas} falha(s)`); process.exit(1) }
console.log('\n✓ ST retido só é exigido quando NÃO é consumidor final (validador, rota, tela e migration coerentes)')
