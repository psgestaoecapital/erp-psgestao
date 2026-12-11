/**
 * Gate (jordana-manual): NF-e de devolução de compra — destinatário pelo EMITENTE da nota + Informações
 * Complementares (infCpl) com a referência à nota de origem.
 *
 * Problema de campo (KGF / Auto Mecânica Gean): o botão "Devolver" dos Documentos Recebidos abria a tela SEM o
 * fornecedor quando a nota de entrada veio da Distribuição DF-e sem fornecedor_id; e a devolução saía sem os dados
 * da nota de origem nas Informações Complementares. Prova RD-38 (produção): a nota 1818330 tem fornecedor_id NULL,
 * mas existe fornecedor ATIVO de mesmo CNPJ do emitente — então o destinatário tem de ser resolvido pelo emitente.
 *
 * Cobre: (A) a função pura combinarObsDevolucao (texto do operador + linha automática, sem duplicar); (B) a migration
 * que estende fn_nfe_devolucao_tributos com o bloco `emitente`/`fornecedor_id_match` (guardas); (C) a rota, que aceita
 * emissão sem fornecedorId (resolve pelo emitente) e recusa infCpl acima do limite; (D) a tela, que casa o fornecedor
 * por CNPJ e oferece o campo de observações com "?".
 */
import { readFileSync } from 'node:fs'
import { combinarObsDevolucao, textoObsDevolucaoCompra } from '../../src/lib/fiscal/obsDevolucaoTexto'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✘ ${m}`) } else console.log(`✓ ${m}`) }

// ── (A) função pura combinarObsDevolucao ──────────────────────────────────────────────────────────
const CH = '35261284586205001081550010018183301234567890' // 44 dígitos
const nota = { numero: '1818330', serie: '0', data_emissao: '2026-12-08' }
const auto = textoObsDevolucaoCompra(CH, nota)

ok(combinarObsDevolucao('', CH, nota) === auto, 'sem texto do operador → sai só a linha automática')
ok(combinarObsDevolucao('   ', CH, nota) === auto, 'texto em branco → sai só a linha automática')
ok(combinarObsDevolucao(undefined, CH, nota) === auto, 'undefined → sai só a linha automática')
ok(combinarObsDevolucao('Mercadoria avariada', CH, nota) === `Mercadoria avariada | ${auto}`,
   'texto do operador é preservado e a linha automática é acrescentada')
ok(combinarObsDevolucao('  Motivo X  ', CH, nota) === `Motivo X | ${auto}`, 'texto do operador é aparado (trim)')
// operador já citou a chave → não duplica a linha automática
const jaCita = `Devolução conforme chave ${CH}`
ok(combinarObsDevolucao(jaCita, CH, nota) === jaCita, 'operador que já citou a chave não ganha a linha repetida')
// a chave com máscara dentro do texto do operador também conta (comparação por dígitos)
const comMascara = `ref ${CH.slice(0, 22)} ${CH.slice(22)}`
ok(combinarObsDevolucao(comMascara, CH, nota) === comMascara, 'chave citada com separadores ainda evita duplicar')
// a linha automática sempre carrega número, série e a chave
ok(auto.includes('1818330') && auto.includes(CH) && /série\s+0/.test(auto), 'linha automática traz número, série e chave da origem')

// ── (B) migration ─────────────────────────────────────────────────────────────────────────────────
const mig = readFileSync('supabase/migrations/20261213093020_nfe_devolucao_emitente.sql', 'utf8')
ok(/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.fn_nfe_devolucao_tributos\(p_company_id uuid, p_chave text\)/.test(mig),
   'migration: recria fn_nfe_devolucao_tributos com a MESMA assinatura (uuid, text) — sem overload')
ok(/get_user_company_ids\(\)/.test(mig) && /is_admin\(\)/.test(mig), 'migration: mantém a guarda de empresa (get_user_company_ids/is_admin)')
ok(/'emitente'\s*,\s*v_emitente/.test(mig), 'migration: acrescenta o bloco emitente ao retorno (aditivo)')
ok(/'fornecedor_id_match'/.test(mig), 'migration: bloco emitente traz fornecedor_id_match (fornecedor de mesmo CNPJ)')
ok(/f\.ativo\s*=\s*true/.test(mig), 'migration: só casa fornecedor ATIVO')
ok(/REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.fn_nfe_devolucao_tributos\(uuid, text\)\s+FROM\s+anon/i.test(mig),
   'migration: REVOKE anon ancorado (check_fn_guards)')
ok(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fn_nfe_devolucao_tributos\(uuid, text\)\s+TO\s+authenticated/i.test(mig),
   'migration: GRANT EXECUTE a authenticated')
ok(/STABLE\s+SECURITY DEFINER/.test(mig) && /SET search_path TO 'public'/.test(mig), 'migration: STABLE SECURITY DEFINER + search_path fixo')
ok(mig.includes("'fiscal.nfe.devolucao.observacoes'") && mig.includes("'fiscal.nfe.devolucao.destinatario_emitente'"),
   'migration: RD-95 — ajuda das 2 chaves novas')
ok(/ON CONFLICT \(chave\) DO NOTHING/.test(mig), 'migration: ajuda idempotente (ON CONFLICT (chave))')

// ── (C) rota ─────────────────────────────────────────────────────────────────────────────────────
const rota = readFileSync('src/app/api/fiscal/nfe/devolucao/route.ts', 'utf8')
ok(/fornecedorId\?:\s*string/.test(rota), 'rota: fornecedorId é OPCIONAL (resolve pelo emitente quando ausente)')
ok(!/mensagem:\s*'fornecedorId obrigatorio'/.test(rota), 'rota: removeu a trava "fornecedorId obrigatorio"')
ok(/emitente_cnpj,\s*emitente_razao,\s*emitente_ie,\s*emitente_uf/.test(rota), 'rota: lê o emitente da nota recebida')
ok(/cnpjEmit\.length\s*===\s*11\s*\|\|\s*cnpjEmit\.length\s*===\s*14/.test(rota), 'rota: casa fornecedor por CNPJ do emitente')
ok(/combinarObsDevolucao\(/.test(rota) && /observacoesUsuario/.test(rota), 'rota: monta infCpl com texto do operador + linha da origem')
ok(/excedeLimiteInfCpl\(nfeReq\.observacoes\)/.test(rota), 'rota: recusa a emissão se o infCpl passa do limite (não corta sozinho)')
ok(/payload_enviado:\s*\{[\s\S]*informacoes_adicionais_contribuinte/.test(rota), 'rota: grava payload_enviado com o infCpl (auditoria)')

// ── (D) tela ─────────────────────────────────────────────────────────────────────────────────────
const tela = readFileSync('src/app/dashboard/fiscal/nfe/devolucao/DevolucaoCompraClient.tsx', 'utf8')
ok(/emit\?\.fornecedor_id_match/.test(tela) && /setFornecedorId\(\(prev\)\s*=>\s*prev\s*\|\|/.test(tela),
   'tela: casa o fornecedor por CNPJ (fornecedor_id_match) sem sobrescrever escolha manual')
ok(/temDestinatario\s*=\s*!!fornecedorId\s*\|\|\s*!!\(emitenteNota\?\.cnpj\)/.test(tela),
   'tela: pode emitir com fornecedor OU com os dados do emitente')
ok(/nfe-devol-destinatario-emitente/.test(tela), 'tela: mostra o destinatário pelo emitente quando não há fornecedor')
ok(/fiscal\.nfe\.devolucao\.observacoes/.test(tela) && /nfe-devol-obs-usuario/.test(tela),
   'tela: campo de observações (infCpl) com "?" (RD-95)')
ok(/combinarObsDevolucao\(obsUsuario/.test(tela), 'tela: prévia final = texto do operador + linha da origem')
ok(/observacoesUsuario:\s*obsUsuario\.trim\(\)\s*\|\|\s*undefined/.test(tela), 'tela: envia observacoesUsuario à rota')

if (falhas) { console.error(`\n[check-nfe-devolucao-emitente] ${falhas} falha(s) — build bloqueado.`); process.exit(1) }
console.log('\n[check-nfe-devolucao-emitente] OK — destinatário pelo emitente + infCpl com a origem.')
