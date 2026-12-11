/**
 * Gate (jordana-manual): Financeiro › Despesas a pagar / Receitas a receber — cards e Total coerentes.
 *
 * Pedido da sócia (KGF AUTOCENTER / Auto Mecânica Gean, conta SICREDI, dez/2026):
 *  1. Card/chip "Pagas" = pago + conciliado (não só "pago E não conciliado"). Gean dez: 57 / R$ 48.161,93.
 *  2. Chip "Conciliado" = subconjunto já batido com o extrato (37 / 36.661,16) + chip novo "Pagas sem conciliar"
 *     (20 / 11.500,77).
 *  3. Card "Total": valor e contagem do MESMO conjunto (todas as linhas do filtro) e = SOMA dos cards
 *     (Vencidas + Vencem hoje + A vencer + Agendadas + Incluído na remessa + Pagas). Gean dez: 117 / 89.047,29.
 *  4. Selecionar um chip de status NÃO muda os cards — só a LISTA filtra (status filtrado no cliente).
 *
 * Cobre: (A) a migration fn_ge_listagem_v2 (buckets agendado/incluido_remessa, Total = soma dos buckets, exposição
 * no json, guarda/REVOKE/GRANT, filtros de status intactos) + as linhas de ajuda RD-95; (B) a tela compartilhada
 * (status client-side, card Pagas = pago+conciliado, chip "Pagas sem conciliar", Total = soma dos cards).
 */
import { readFileSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✘ ${m}`) } else console.log(`✓ ${m}`) }

// ── (A) migration ───────────────────────────────────────────────────────────────────────────────────
const mig = readFileSync('supabase/migrations/20261213190020_ge_listagem_cards_agendado_remessa_total_aditivo.sql', 'utf8')

ok(/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.fn_ge_listagem_v2\(p_company_id uuid, p_tipo text, p_data_inicio date, p_data_fim date, p_status_filtro text[^)]*p_status_filtros text\[\][^)]*\)/.test(mig),
   'migration: recria fn_ge_listagem_v2 com a MESMA assinatura (6 parâmetros) — sem overload')
ok(/SECURITY DEFINER/.test(mig) && /SET search_path TO 'public'/.test(mig),
   'migration: SECURITY DEFINER + search_path public')
ok(/PERFORM\s+public\.fn__guarda_empresa\(p_company_id\)/.test(mig),
   'migration: mantém a guarda de empresa (fn__guarda_empresa) — check_fn_guards')

// novos buckets no ramo pagar
ok(/v_kpi_agendado/.test(mig) && /v_kpi_remessa/.test(mig) && /v_cnt_agendado/.test(mig) && /v_cnt_remessa/.test(mig),
   'migration: declara os buckets agendado e incluido_remessa (valor + contagem)')
ok(/status\s*=\s*'agendado'\s+THEN\s*\(valor\s*-\s*COALESCE\(valor_pago,\s*0\)\)/.test(mig),
   'migration: bucket agendado soma o SALDO (valor − valor_pago)')
ok(/status\s*=\s*'incluido_remessa'\s+THEN\s*\(valor\s*-\s*COALESCE\(valor_pago,\s*0\)\)/.test(mig),
   'migration: bucket incluido_remessa soma o SALDO (valor − valor_pago)')

// Total = SOMA dos cards (nunca mais o Σ(valor) solto nem Σ(saldo) de todas as linhas)
ok(/v_kpi_total\s*:=\s*v_kpi_vencidos\s*\+\s*v_kpi_hoje\s*\+\s*v_kpi_avencer\s*\+\s*COALESCE\(v_kpi_agendado,0\)\s*\+\s*COALESCE\(v_kpi_remessa,0\)\s*\+\s*v_kpi_pagos/.test(mig),
   'migration: Total = soma dos buckets (vencidos+hoje+avencer+agendado+remessa+pagos) — conferência visível')
ok(!/COALESCE\(SUM\(valor\),\s*0\)/.test(mig),
   'migration: não há mais a coluna Σ(valor) solta (o Total vinha dela no legado)')

// contagem do Total = todas as linhas da lista
ok(/SELECT\s+COUNT\(\*\)\s+INTO\s+v_total_rows/.test(mig),
   'migration: contagem do Total (v_total_rows) = COUNT(*) de todas as linhas do conjunto da lista')

// pagos no valor efetivamente pago (pago/recebido)
ok(/status\s*=\s*'pago'\s+THEN\s+COALESCE\(NULLIF\(valor_pago,\s*0\),\s*valor\)/.test(mig),
   "migration (pagar): pagos somam o valor pago (COALESCE(NULLIF(valor_pago,0), valor))")

// exposição no json
ok(/'agendado',\s*jsonb_build_object\('valor',\s*v_kpi_agendado/.test(mig) && /'incluido_remessa',\s*jsonb_build_object\('valor',\s*v_kpi_remessa/.test(mig),
   'migration: expõe os buckets agendado e incluido_remessa no kpis do retorno')

// filtros de status INTACTOS (pagos = pago e não conciliado; conciliado = pago e conciliado)
ok(/'pagos'\s*=\s*ANY\(p_status_filtros\)\s+AND\s+d\.status\s*=\s*'pago'\s+AND\s+NOT\s+COALESCE\(d\.conciliado,false\)/.test(mig),
   "migration: filtro 'pagos' = pago E NÃO conciliado (inalterado)")
ok(/'conciliado'\s*=\s*ANY\(p_status_filtros\)\s+AND\s+d\.status\s*=\s*'pago'\s+AND\s+COALESCE\(d\.conciliado,false\)/.test(mig),
   "migration: filtro 'conciliado' = pago E conciliado (inalterado)")

// segurança da view/função
ok(/REVOKE ALL ON FUNCTION public\.fn_ge_listagem_v2[^;]*FROM anon/.test(mig),
   'migration: REVOKE anon na função')
ok(/GRANT EXECUTE ON FUNCTION public\.fn_ge_listagem_v2[^;]*TO authenticated/.test(mig),
   'migration: GRANT EXECUTE a authenticated')

// RD-95: ajuda dos cards novos + textos atualizados
ok(/'financeiro\.pagar\.kpi_agendado'/.test(mig) && /'financeiro\.pagar\.kpi_remessa'/.test(mig),
   'migration (RD-95): cria a ajuda "?" de kpi_agendado e kpi_remessa')
ok(/UPDATE public\.erp_ajuda_campo[\s\S]*?chave\s+IN\s*\('financeiro\.pagar\.kpi_total','financeiro\.receber\.kpi_total'\)/.test(mig),
   'migration (RD-95): atualiza a ajuda do card Total (soma dos cards) nos dois tipos')
ok(/ON CONFLICT \(chave\) DO UPDATE/.test(mig),
   'migration: inserção de ajuda idempotente (ON CONFLICT (chave) DO UPDATE)')

// ── (B) tela compartilhada ──────────────────────────────────────────────────────────────────────────
const tela = readFileSync('src/components/financeiro/ListagemPagarReceberView.tsx', 'utf8')

ok(/p_status_filtros:\s*null,/.test(tela) && !/p_status_filtros:\s*statusSel/.test(tela),
   'tela: o fetch NÃO manda o status ao servidor (status é filtrado no cliente — item 4)')
ok(/const STATUS_SITUACAO:\s*Record<StatusOpt,\s*Situacao>/.test(tela),
   'tela: mapa StatusOpt → situacao para o filtro de status no cliente')
ok(/const resultadosExibidos = useMemo\(\(\) => \{[\s\S]*?sits\.has\(r\.situacao\)/.test(tela),
   'tela: resultadosExibidos = resultadosFiltrados + chip de status (só a LISTA filtra)')
ok(/const rows = resultadosFiltrados/.test(tela),
   'tela: os CARDS (kpisFiltrados) usam resultadosFiltrados (sem o chip) — não mudam ao clicar um chip')
ok(/ativo=\{statusAtivo\(\['pagos', 'conciliado'\]\)\}[\s\S]*?onClick=\{\(\) => toggleBuckets\(\['pagos', 'conciliado'\]\)\}/.test(tela),
   'tela: card "Pagas" = pago + conciliado (statusAtivo/toggleBuckets de ambos os buckets)')
ok(/\['pago_sem_conciliar',\s*`\$\{labels\.pagosLabel\} sem conciliar`,\s*\['pagos'\]\]/.test(tela),
   'tela: chip novo "Pagas sem conciliar" (só o bucket pagos = situacao pago)')
ok(/\['pago',\s*labels\.pagosLabel,\s*\['pagos', 'conciliado'\]\]/.test(tela) && /\['conciliado',\s*'Conciliado',\s*\['conciliado'\]\]/.test(tela),
   'tela: chips "Pagas" (pago+conciliado) e "Conciliado" (subconjunto) coexistem')
ok(/total:\s*vencidos\.valor\s*\+\s*hoje\.valor\s*\+\s*avencer\.valor\s*\+\s*agendado\.valor\s*\+\s*remessa\.valor\s*\+\s*pagos\.valor/.test(tela),
   'tela: Total (kpisFiltrados) = SOMA dos cards')
ok(/tipo === 'pagar' && cardsKpis\.remessa\.qtd > 0/.test(tela) && /tipo === 'pagar' && cardsKpis\.agendado\.qtd > 0/.test(tela),
   'tela: cards Agendadas e Incluído na remessa só em "pagar" (chaves de ajuda só existem p/ pagar)')
ok(/function valorCardLinha\(/.test(tela),
   'tela: valorCardLinha espelha a regra da RPC (pago→valor pago; demais→saldo) p/ card sem filtro bater com o filtrado')

if (falhas) { console.error(`\ncheck-ge-listagem-cards-total-coerente: ${falhas} falha(s)`); process.exit(1) }
console.log('\ncheck-ge-listagem-cards-total-coerente: OK')
