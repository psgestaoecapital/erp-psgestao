/**
 * Gate (Frioeste A, CEO 02/12) — ficha de mão de obra do RH salva e tem Observação.
 * Estático (sem rede/banco):
 *   1) migration ADITIVA: erp_mao_obra_custo.observacao + CHECK ≤ 2000;
 *   2) fn_mao_obra_funcao_do_ponto_uma: SECURITY DEFINER + fn__guarda_empresa + REVOKE anon (cria 1 função do ponto);
 *   3) salvar/reajustar/listar/historico passam a tratar observacao;
 *   4) a tela tem textarea "Observação do RH", botão "criar função do ponto", rascunho e o ícone 💬 na lista.
 *   npm run gates -- rh-ficha-observacao
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✘ ${m}`) } else console.log(`✓ ${m}`) }
const ler = (p: string) => readFileSync(join(__dirname, '../..', p), 'utf8')

// 1) migration
const dir = join(__dirname, '../..', 'supabase/migrations')
const arq = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().reverse()
  .find((f) => readFileSync(join(dir, f), 'utf8').includes('CREATE OR REPLACE FUNCTION public.fn_mao_obra_funcao_do_ponto_uma'))
ok(!!arq, `migration da ficha/observação encontrada (${arq ?? '—'})`)
const s = arq ? readFileSync(join(dir, arq), 'utf8') : ''
ok(/ADD COLUMN IF NOT EXISTS observacao text/.test(s), 'erp_mao_obra_custo.observacao (aditiva)')
ok(/chk_mao_obra_custo_observacao[\s\S]*length\(observacao\) <= 2000/.test(s), 'CHECK observacao ≤ 2000')
// 2) nova função do ponto: SD + guarda + REVOKE anon
ok(/CREATE OR REPLACE FUNCTION public\.fn_mao_obra_funcao_do_ponto_uma\([\s\S]*?SECURITY DEFINER/.test(s), 'fn_mao_obra_funcao_do_ponto_uma: SECURITY DEFINER')
ok(/REVOKE ALL ON FUNCTION public\.fn_mao_obra_funcao_do_ponto_uma\([^)]*\) FROM PUBLIC, anon/.test(s), 'fn_mao_obra_funcao_do_ponto_uma: REVOKE anon')
ok(/fn_mao_obra_funcao_do_ponto_uma[\s\S]*?PERFORM public\.fn__guarda_empresa\(/.test(s), 'fn_mao_obra_funcao_do_ponto_uma: fn__guarda_empresa')
// 3) salvar/reajustar/listar/historico tratam observacao
for (const fn of ['fn_mao_obra_ficha_salvar', 'fn_mao_obra_ficha_reajustar', 'fn_mao_obra_listar', 'fn_mao_obra_ficha_historico'])
  ok(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`).test(s), `${fn}: CREATE OR REPLACE na migration`)
ok(/INSERT INTO erp_mao_obra_custo[\s\S]*?\bobservacao\b/.test(s), 'salvar: observacao no INSERT')
ok(/p_dados \? 'observacao'[\s\S]*?n\.observacao :=/.test(s), 'reajustar: observacao sobrescrita quando vem no p_dados')
ok(/'observacao', CASE WHEN v_pode THEN k\.observacao END/.test(s), 'listar: observacao exposta (atrás de v_pode/LGPD)')
ok(/'conferido_por_nome', CASE WHEN v_pode AND k\.conferido_por IS NOT NULL/.test(s), 'listar: conferido_por_nome exposto')
ok(/'observacao', k\.observacao/.test(s), 'historico: observacao exposta')
// ajuda "?" (RD-95)
ok(s.includes(`'projetos.mao_obra.ficha.observacao'`) && s.includes(`'projetos.mao_obra.ficha.criar_funcao_ponto'`), 'ajuda semeada (observacao + criar_funcao_ponto)')

// 4) tela
const tela = ler('src/components/maoObra/MaoObraTela.tsx')
ok(/data-testid="ficha-observacao"/.test(tela) && /ajuda="projetos\.mao_obra\.ficha\.observacao"/.test(tela), 'tela: textarea Observação do RH com "?"')
ok(/data-testid="ficha-criar-funcao-ponto"/.test(tela) && /fn_mao_obra_funcao_do_ponto_uma/.test(tela), 'tela: botão criar função do ponto chama a RPC')
ok(/data-testid="ficha-trazer-funcoes-ponto"/.test(tela), 'tela: botão trazer todas as funções do ponto (empresa com 0 funções)')
ok(/data-testid="ficha-rascunho"/.test(tela) && /localStorage/.test(tela), 'tela: rascunho não salvo (localStorage)')
ok(/data-testid="ficha-confirmar-fechar"/.test(tela) && /Continuar editando/.test(tela), 'tela: fechar com alteração → Salvar / Descartar / Continuar editando')
ok(/data-testid="ficha-faltando"/.test(tela) && /Não salvou: falta/.test(tela), 'tela: erro ao lado do botão Salvar dizendo o que falta')
ok(/data-testid="mao-obra-obs-icone"/.test(tela), 'tela: ícone 💬 da observação na lista')
ok(/data-testid="ficha-conferido-por"/.test(tela), 'tela: conferência mostra quem conferiu e quando')

if (falhas > 0) { console.error(`\n[check-rh-ficha-observacao] ${falhas} verificação(ões) falharam`); process.exit(1) }
console.log('\n[check-rh-ficha-observacao] OK')
