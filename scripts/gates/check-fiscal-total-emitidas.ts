// Gate — Fiscal · "Total de notas emitidas" (período + tipo). Função de leitura + tela. Estático, sem rede.
import { readFileSync, readdirSync, existsSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }
const rd = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '')

const dir = 'supabase/migrations'
const nome = readdirSync(dir).find((n) => n.endsWith('_fiscal_total_notas_emitidas.sql'))
ok(!!nome, 'migration presente')
const mig = nome ? readFileSync(`${dir}/${nome}`, 'utf8') : ''

ok(/CREATE OR REPLACE FUNCTION public\.fn_fiscal_total_emitidas\(\s*p_company_id uuid, p_ini date, p_fim date, p_tipos text\[\]/.test(mig), 'função fn_fiscal_total_emitidas(uuid,date,date,text[])')
ok(/PERFORM public\.fn__guarda_empresa\(p_company_id\)/.test(mig), 'guarda de empresa (fn__guarda_empresa)')
// Seeds de menu/catálogo/ajuda não são escrita em tabela fiscal — module_subgrupos entra na mesma família de module_catalog/system_screens/erp_ajuda_campo.
ok(/SECURITY DEFINER/.test(mig) && /STABLE/.test(mig) && !/INSERT INTO|UPDATE |DELETE FROM/.test(mig.replace(/--[^\n]*/g, '').replace(/INSERT INTO public\.(module_subgrupos|module_catalog|system_screens|erp_ajuda_campo)/g, '')), 'SECURITY DEFINER STABLE só leitura (sem escrita nas tabelas fiscais)')
ok(/REVOKE ALL ON FUNCTION public\.fn_fiscal_total_emitidas\(uuid, date, date, text\[\]\) FROM PUBLIC, anon/.test(mig), 'REVOKE anon (fn-guards)')
// regras de cálculo
ok(/ambiente = 'producao'/.test(mig), 'só ambiente produção')
ok(/AT TIME ZONE 'America\/Sao_Paulo'\)::date BETWEEN p_ini AND p_fim/.test(mig) && /coalesce\(n\.data_emissao, n\.criado_em\)/.test(mig), 'data por fuso Brasília, coalesce(data_emissao,criado_em), período inclusivo')
ok(/finalidade='normal'/.test(mig) && /finalidade='devolucao'/.test(mig) && /liquido_apos_devolucoes/.test(mig), 'NF-e separa normal x devolução + líquido')
ok(/'valor',\s+coalesce\(sum\(bruto\)/.test(mig) && /'valor_liquido'/.test(mig) && /'valor_retencoes'/.test(mig), 'NFS-e: bruto + retenções + líquido')
ok(/status='autorizada' AND cancelado_em IS NULL/.test(mig), 'total só autorizadas não canceladas')
ok(/'nfce', v_nfce_bloco/.test(mig) && /'fonte_disponivel', false/.test(mig), 'NFC-e com fonte_disponivel=false (sem valor inventado)')
ok(/'por_dia', v_por_dia/.test(mig), 'detalhe por dia')
ok(/'total_emitido', v_total/.test(mig), 'total geral das selecionadas')
// menu + ajuda
ok(/module_catalog[\s\S]*fiscal_total_emitidas/.test(mig) && /system_screens[\s\S]*total-emitidas/.test(mig), 'tela no menu (module_catalog) + system_screens')
ok(/'fiscal\.total\.periodo'/.test(mig) && /'fiscal\.total\.tipo'/.test(mig) && /'fiscal\.total\.total_emitido'/.test(mig) && /'fiscal\.total\.nao_autorizadas'/.test(mig), 'ajuda RD-95 (inclui o que entra/não entra no total)')

// front
const pg = rd('src/app/dashboard/fiscal/total-emitidas/page.tsx')
ok(/fn_fiscal_total_emitidas/.test(pg), 'tela chama a RPC')
ok(/Este mês/.test(pg) && /Mês anterior/.test(pg), 'atalhos de período')
ok(/fiscal-tipo-\$\{t\}/.test(pg) && /\['nfe', 'nfse', 'nfce'\] as Tipo\[\]/.test(pg) && /toggleTipo/.test(pg), 'seleção múltipla de tipo (NF-e/NFS-e/NFC-e)')
ok(/ainda não emite NFC-e/.test(pg), 'aviso de NFC-e sem fonte')
ok(/Exportar CSV/.test(pg) && /fiscal-csv/.test(pg), 'exportar CSV do detalhe por dia')
ok(/AjudaCampo chave="fiscal\.total\.total_emitido"/.test(pg) && /AjudaCampo chave="fiscal\.total\.periodo"/.test(pg), '"?" RD-95 na tela')

if (falhas) { console.error(`${falhas} falha(s)`); process.exit(1) }
console.log('check-fiscal-total-emitidas OK')
