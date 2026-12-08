// Gate do item 2 da spec da sócia — correção one-shot das baixas das vendas no cartão SICREDI da
// AUTO MECÂNICA GEAN. Confere no ARQUIVO (estático, sem banco/rede) as travas que a prova RD-52 local
// cobriu: função segura (SECURITY DEFINER, sem parâmetros, só service_role, guarda de empresa),
// idempotência da conciliação (vínculos AGREGADOS por (titulo,mov) — nunca sobrescreve/soma em dobro),
// taxa como DESCONTO no título (nunca despesa em erp_pagar), e os itens que a spec mandou NÃO tocar.
// A migration é achada pelo SUFIXO (a fila de merge pode renumerar a versão do arquivo).
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const dir = 'supabase/migrations'
const arq = readdirSync(dir).find((f) => f.endsWith('_gean_sicredi_baixas_oneshot.sql'))
ok(!!arq, 'migration one-shot da Gean/Sicredi existe')
const sql = arq ? readFileSync(`${dir}/${arq}`, 'utf8') : ''

// ---- função segura (padrão fn__corrigir_*) ----
ok(/CREATE OR REPLACE FUNCTION public\.fn__corrigir_gean_sicredi_baixas\(\)/.test(sql),
  'define fn__corrigir_gean_sicredi_baixas() sem parâmetros')
ok(/SECURITY DEFINER/.test(sql), 'SECURITY DEFINER')
ok(/PERFORM public\.fn__guarda_empresa\(c_company\)/.test(sql), 'chama fn__guarda_empresa(c_company) (guarda de empresa)')
ok(/c_company\s+constant uuid := 'a462e13f-0f51-4c54-abe8-4474b591633b'::uuid/.test(sql),
  'empresa fixa = AUTO MECÂNICA GEAN (não parametrizável)')
ok(/REVOKE ALL ON FUNCTION public\.fn__corrigir_gean_sicredi_baixas\(\) FROM PUBLIC/.test(sql)
  && /FROM anon/.test(sql) && /FROM authenticated/.test(sql)
  && /GRANT EXECUTE ON FUNCTION public\.fn__corrigir_gean_sicredi_baixas\(\) TO service_role/.test(sql),
  'ACL: REVOKE PUBLIC/anon/authenticated + GRANT só service_role')
ok(/SELECT public\.fn__corrigir_gean_sicredi_baixas\(\);\s*$/.test(sql.trimEnd() + '\n'),
  'roda a correção uma vez no fim do deploy')

// ---- idempotência da conciliação: vínculos AGREGADOS por (titulo,mov) ----
// bug corrigido na prova local: várias parcelas do MESMO título/comprovante no MESMO depósito
// colidiam no índice único (movimento_id,lancamento_tabela,lancamento_id) e o ON CONFLICT DO UPDATE
// SOBRESCREVIA (perdia liquidez). Agregar por (titulo,mov) torna EXCLUDED a soma completa -> idempotente.
ok(/FROM _sysv GROUP BY titulo, mov/.test(sql),
  'vínculos SYS agregados por (titulo,mov) — soma, não sobrescreve')
ok(/FROM _prev v JOIN _premap p ON p\.comp=v\.comp GROUP BY p\.titulo, v\.mov/.test(sql),
  'vínculos PRÉ-SISTEMA agregados por (titulo,mov) — soma, não sobrescreve')
ok(/ON CONFLICT \(movimento_id, lancamento_tabela, lancamento_id\) DO UPDATE SET valor_vinculado=EXCLUDED\.valor_vinculado/.test(sql),
  'vínculo idempotente: ON CONFLICT DO UPDATE SET = EXCLUDED (chave única da conciliação)')
// reúso de baixa por movimento (não duplica baixa ao reexecutar) fica a cargo da fn_receber_conciliacao_sync:
ok(/PERFORM public\.fn_receber_conciliacao_sync\(/.test(sql),
  'baixas construídas pela via provada fn_receber_conciliacao_sync (reúso por movimento_banco_id)')

// ---- taxa como DESCONTO no título, nunca despesa (decisão da sócia) ----
ok(/valor_taxa=.*desconto|desconto=.*valor_taxa|valor_taxa=r\.desconto/.test(sql),
  'taxa gravada como valor_taxa/desconto no título')
ok(/valor_liquido=round\(r\.valor-r\.desconto,2\)/.test(sql),
  'valor_liquido = valor - desconto (título fecha no líquido do extrato)')
ok(!/INSERT\s+INTO\s+erp_pagar\b/i.test(sql),
  'NÃO cria despesa/erp_pagar para a taxa (taxa é desconto, não despesa avulsa)')

// ---- itens que a spec mandou NÃO tocar / listar ----
ok(/DELETE FROM conciliacao_vinculo WHERE id='998a5c56-de2e-4219-8eaf-fbd1715e7e26'/.test(sql),
  'remove o vínculo órfão da Jordana 4/5 (Sicredi x mov Cielo, sem baixa)')
// Marssona 1/3 fica de FORA do plano (já conciliada a PIX); seu valor entra como SKIP no ASSERT do lump.
ok(/f8aa8d2e/.test(sql), 'comenta a Marssona 1/3 (f8aa8d2e) como já conciliada (PIX) — fora do plano')
ok(/THEN 278\.12/.test(sql) && !/THEN 968\.19/.test(sql),
  'único skip restante é 278,12 (Marssona 1/3); a10a30d6 NÃO tem mais skip (Fernanda agora conciliada)')

// Fernanda 988 (sócia confirmou): troca a baixa manual de 1200 pela baixa líquida conciliada (968,19)
// no Sicredi + 231,81 como taxa/antecipação (desconto), e corrige o adquirente p/ a maquininha Sicredi.
const FERN = '91b1729c-8fa4-4f49-9f2d-03eb0ae8cda9'
ok(sql.includes(FERN), 'trata o título da Fernanda 988 (91b1729c)')
ok(new RegExp(`UPDATE erp_receber_baixa[\\s\\S]*?deleted_at = now\\(\\)[\\s\\S]*?${FERN}[\\s\\S]*?origem = 'manual' AND movimento_banco_id IS NULL`).test(sql),
  'estorna (soft-delete) só a baixa MANUAL não conciliada da Fernanda')
ok(new RegExp(`${FERN}[\\s\\S]*?1200\\.0,\\s*231\\.81,\\s*'a10a30d6`).test(sql),
  'Fernanda no _sysd: valor 1200, desconto 231,81 (MDR+antecipação), líquido 968,19 em a10a30d6')
ok(/adquirente_id = '35c833aa-4d17-44b9-9999-a2cfe96edfa3'::uuid/.test(sql),
  'corrige o adquirente da Fernanda para a maquininha SICREDI da Gean (estava Cielo por engano)')
// ASSERT de reconciliação por movimento (não deixa depósito sem fechar) — tem de ABORTAR (EXCEPTION)
ok(/RAISE EXCEPTION 'ASSERT vínculos/.test(sql),
  'ASSERT por movimento: soma dos vínculos bate com o depósito (menos o skip dos lumps) e ABORTA se não bater')

// ---- pré-sistema idempotente por ref_externa ----
ok(/ref_externa_sistema='sicredi_presistema'/.test(sql) && /ref_externa_id=r\.comp/.test(sql),
  'títulos pré-sistema deduplicados por (ref_externa_sistema, comprovante)')
ok(/data_competencia=.*DATE '2026-07-01'|DATE '2026-07-01'/.test(sql),
  'competência dos pré-sistema em 07/2026 (decisão da sócia)')

if (falhas) { console.error(`\n${falhas} verificação(ões) falharam — correção one-shot Gean/Sicredi`); process.exit(1) }
console.log('\ncheck-gean-sicredi-baixas-oneshot: ok')
