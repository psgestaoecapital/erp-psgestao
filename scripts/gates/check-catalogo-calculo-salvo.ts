// Gate · Hub Catálogo — o card de cálculo GUARDA o que foi preenchido POR LINHA do BOM + memória (CEO 01/12). Estático.
// Cobre os itens 1–3 da prova (persistência por linha, EPI/coeficiente, memória). A prova de banco (fn_bom_item_calculo_salvar
// + backfill) roda em BEGIN…ROLLBACK no corpo da PR.
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }
const ler = (p: string) => readFileSync(p, 'utf8')

const migArq = readdirSync('supabase/migrations').filter((f) => /_catalogo_bom_calculo_salvo\.sql$/.test(f))
ok(migArq.length === 1, `1 migration *_catalogo_bom_calculo_salvo.sql (achei ${migArq.length})`)
const mig = migArq.length ? ler(`supabase/migrations/${migArq[0]}`) : ''
for (const c of ['calculo_params', 'memoria_calculo', 'calculo_atualizado_em', 'calculo_atualizado_por'])
  ok(new RegExp(`ADD COLUMN IF NOT EXISTS ${c}\\b`).test(mig), `coluna aditiva ${c}`)
ok(/FUNCTION public\.fn_bom_item_calculo_salvar\(p_bom_id uuid, p_quantidade numeric, p_params jsonb, p_memoria text\)/.test(mig), 'RPC fn_bom_item_calculo_salvar com a assinatura certa')
ok(/SECURITY DEFINER/.test(mig) && /PERFORM public\.fn__guarda_empresa\(v_company\)/.test(mig), 'RPC: SD + guarda de empresa')
ok(/REVOKE ALL ON FUNCTION public\.fn_bom_item_calculo_salvar\(uuid,numeric,jsonb,text\) FROM PUBLIC, anon/.test(mig), 'RPC: REVOKE anon (check_fn_guards)')
ok(/fn_projetos_recalcular_custo_servico\(v_servico\)/.test(mig), 'RPC recalcula o custo do serviço (fórmula intocada)')
ok(/USING ERRCODE = 'P0001'/.test(mig), 'RPC: erro de validação claro (P0001)')
// backfill: só mão de obra com o padrão certo; não altera quantidade/custo/observacao
ok(/UPDATE public\.projetos_servicos_bom[\s\S]*tipo = 'mao_obra'[\s\S]*calculo_params IS NULL/.test(mig), 'backfill só mão de obra sem params')
ok(!/UPDATE public\.projetos_servicos_bom[\s\S]*SET[\s\S]*quantidade =/.test(mig.replace(/fn_bom_item_calculo_salvar[\s\S]*?\$fn\$;/, '')), 'backfill NÃO altera quantidade')
ok(/\('projetos\.catalogo\.bom\.memoria_calculo',/.test(mig), 'ajuda memoria_calculo cadastrada')

const bom = ler('src/components/projetos/BomEditor.tsx')
ok((bom.match(/rpc\("fn_bom_item_calculo_salvar"/g) || []).length >= 2, 'BomEditor: salvarProd E salvarCalc salvam pela RPC nova (não mais update direto nos cálculos)')
ok(/(prodLinha|calcLinha)\.calculo_params/.test(bom) && /(prodLinha|calcLinha)\.memoria_calculo/.test(bom), 'BomEditor passa calculo_params/memoria aos modais')
ok(/linha\.memoria_calculo &&/.test(bom), 'BomEditor mostra a memória sob a linha')
ok(/calculo_atualizado_em/.test(bom) && /calculo_atualizado_por_nome/.test(bom), 'BomEditor mostra "atualizado por… em…"')

const prod = ler('src/components/projetos/CalcProdutividadeModal.tsx')
ok(/ajuda="|chave="projetos\.catalogo\.bom\.memoria_calculo"/.test(prod) || /chave="projetos\.catalogo\.bom\.memoria_calculo"/.test(prod), 'modal produtividade: campo Memória com "?"')
ok(/calculo_params:\s*\{[\s\S]*modo:\s*"produtividade"/.test(prod) && /equipe:\s*origem/.test(prod), 'modal produtividade: devolve calculo_params com a origem (própria/terceira)')
ok(/calculoParams/.test(prod), 'modal produtividade: pré-preenche de calculo_params (fallback legado)')

const coef = ler('src/components/projetos/CalcCoeficienteModal.tsx')
ok(/chave="projetos\.catalogo\.bom\.memoria_calculo"/.test(coef), 'modal coeficiente: campo Memória com "?"')
ok(/calculo_params:\s*\{[\s\S]*modo:\s*"coeficiente"/.test(coef), 'modal coeficiente: devolve calculo_params')
ok(/atual\.calculo_params/.test(coef), 'modal coeficiente: pré-preenche de calculo_params')

const page = ler('src/app/dashboard/projetos/catalogo/[id]/page.tsx')
ok(/const \{ error \} = await supabase\.from\("projetos_servicos"\)\.update\([\s\S]*?\}\)\.eq\("id", servico\.id\);[\s\S]*?if \(error\)/.test(page), 'página: espelho legado agora checa erro (não silencioso)')

if (falhas) { console.error(`\n${falhas} falha(s) — catálogo cálculo salvo`); process.exit(1) }
console.log('\nCatálogo cálculo salvo: ok')
