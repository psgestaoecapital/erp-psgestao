/**
 * Gate (Produção · P5, CEO 07/12) — BI de Produtividade e Ociosidade.
 * Prova as regras puras da tela (src/lib/producao/biProdutividade.ts): detalhamento por nível, diagnóstico por regra fixa
 * e o resumo que vai para a IA (só agregados). Confere também, no texto da migration e da rota de IA, as travas:
 * função base com guarda de planta e REVOKE anon; a IA só pelo aiGuardedCall e com o pedido registrado no banco.
 *   npm run gates -- bi-produtividade
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { agrupar, diagnosticar, filtrar, resumoParaIa, totais, COMUNS, type BaseBi, type PostoBi } from '../../src/lib/producao/biProdutividade'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✘ ${m}`) } else console.log(`✓ ${m}`) }

const posto = (o: Partial<PostoBi>): PostoBi => ({
  id: 'x', nome: 'Passo', ordem: 1, sala: 'Desossa', setor_id: null, origem_id: 'L1', origem_codigo: '284', origem_nome: 'Bola',
  produto_id: null, produto_codigo: null, produto_nome: null, comum: true, pessoas: 1, ciclo: 10, passagem: false, a_medir: false,
  pecas: 1000, cap_h: 220, carga_h: 100, ocios_h: 120, ocios_rs: 3000, perda_h: 10, util_pct: 45.5, fluxo_max_pc_h: 360,
  gargalo: false, sem_custo_hora: false, horas_estimadas: false, ...o,
})
const postos: PostoBi[] = [
  posto({ id: 'a', nome: 'Pistão', ciclo: 45, carga_h: 200, ocios_h: 20, ocios_rs: 500, util_pct: 90.9, gargalo: true }),
  posto({ id: 'b', nome: 'Aranha', ciclo: 6, carga_h: 27, ocios_h: 193, ocios_rs: 5000, util_pct: 12.3, perda_h: 173 }),
  posto({ id: 'c', nome: 'Refile', comum: false, produto_id: 'P47', produto_codigo: '47', produto_nome: 'Coxão mole', ciclo: 10, carga_h: 44, ocios_h: 176, util_pct: 20 }),
  posto({ id: 'd', nome: 'Câmara', origem_id: 'L2', origem_codigo: '283', sala: 'Câmara fria', carga_h: 300, ocios_h: -80, util_pct: 136.4 }),
]
const base: BaseBi = {
  ok: true, mes_ini: '2026-11-01', mes_fim: '2026-11-01', volume_fonte: ['informado'], sem_volume: false,
  kpis: { cap_h: 880, carga_h: 571, ocios_h: 309, ocios_rs: 8500, perda_h: 183, util_pct: 64.9, pessoas: 4, pessoas_a_medir: 1, passos: 4, a_medir: 1, horas_estimadas: true, sem_custo_hora: false },
  postos, linhas: [{ id: 'L1', codigo: '284', nome: 'Bola', sala: 'Desossa', pecas_entrada: 16000, cap_h: 660, carga_h: 271, perda_h: 183, util_pct: 41, ciclo_gargalo: 45, fluxo_max_pc_h: 80, gargalo: 'Pistão' }],
  serie: [{ mes: '2026-11-01', cap_h: 880, carga_h: 571, ocios_h: 309, ocios_rs: 8500, perda_h: 183, util_pct: 64.9 }],
}

// níveis
ok(agrupar(postos, {}).nivel === 'sala' && agrupar(postos, {}).grupos.length === 2, 'planta → agrupa por sala')
ok(agrupar(postos, { sala: 'Desossa' }).nivel === 'linha' && agrupar(postos, { sala: 'Desossa' }).grupos.length === 1, 'sala → agrupa por linha')
const prod = agrupar(postos, { sala: 'Desossa', linha: 'L1' })
ok(prod.nivel === 'produto' && prod.grupos.some((g) => g.chave === COMUNS) && prod.grupos.some((g) => g.chave === 'P47'), 'linha → comuns da linha + produtos')
ok(filtrar(postos, { sala: 'Desossa', linha: 'L1', produto: COMUNS }).length === 2, 'comuns da linha filtrados')
ok(agrupar(postos, { sala: 'Desossa', linha: 'L1', produto: 'P47' }).nivel === 'passo', 'produto → passos')
const t = totais(filtrar(postos, { sala: 'Desossa' }))
ok(t.cap_h === 660 && t.carga_h === 271 && t.ocios_h === 389 && t.util_pct === 41.1, 'totais do nível: capacidade, carga, ociosidade e utilização')

// diagnóstico
const d = diagnosticar(base)
ok(d.riscos.some((r) => r.includes('Câmara') && r.includes('136.4')), 'risco: passo acima da capacidade')
ok(d.riscos.some((r) => r.includes('Pistão') && r.includes('perto do limite')), 'risco: passo perto do limite (90%+)')
ok(d.riscos.some((r) => r.includes('estimadas')), 'risco: horas estimadas')
ok(d.riscos.some((r) => r.includes('a medir')), 'risco: passos a medir')
ok(d.oportunidades.some((o) => o.includes('gargalo é Pistão') && o.includes('80 peças/h')), 'oportunidade: gargalo e fluxo máximo da linha')
ok(d.oportunidades.some((o) => o.includes('balanceamento')), 'oportunidade: perda de balanceamento acima de 15%')
ok(d.acoes.some((a) => a.includes('Aranha')), 'ação: rever a alocação nas maiores folgas em R$')
const dv = diagnosticar({ ...base, sem_volume: true })
ok(dv.riscos.length === 1 && dv.acoes[0].includes('Atualizar volumes'), 'sem volume: um risco só e a ação de trazer o volume')

// resumo para a IA: só agregados
const r = resumoParaIa(base)
const txt = JSON.stringify(r)
ok(r.kpis.capacidade_h === 880 && r.linhas[0].gargalo === 'Pistão', 'resumo leva KPIs e linhas')
ok(r.mais_ociosos.length <= 8 && r.mais_carregados.length <= 8, 'resumo limitado a 8 passos por lista')
ok(!/"(nome_pessoa|funcionario|matricula|cpf|email)"/i.test(txt), 'resumo sem campo de pessoa')
ok(txt.length < 12000, 'resumo cabe no limite da rota (12 KB)')

// travas no banco e na rota
const dir = join(__dirname, '../../supabase/migrations')
const arq = readdirSync(dir).filter((f) => f.endsWith('_prod_bi_produtividade.sql')).sort().pop()
ok(!!arq, `migration do BI encontrada (${arq ?? '—'})`)
if (arq) {
  const s = readFileSync(join(dir, arq), 'utf8')
  ok(/fn_bi_produtividade_base[\s\S]*?PERFORM public\.fn_prod_assert_planta\(p_company_id, p_plant_id\)/.test(s), 'função base com guarda de planta')
  ok(/REVOKE ALL ON FUNCTION public\.fn_bi_produtividade_base\(uuid, uuid, date, date\) FROM PUBLIC, anon;/.test(s), 'função base: REVOKE anon')
  ok(/REVOKE ALL ON FUNCTION public\.fn__prod_volumes_atak\(uuid, uuid, date, date\) FROM PUBLIC, anon, authenticated;/.test(s), 'leitura do sistema de produção sem EXECUTE para usuário')
  ok(/INSERT INTO prod_bi_ia_pedido[\s\S]*?auth\.uid\(\)/.test(s), 'pedido de IA registra quem pediu (auth.uid())')
  ok(/WHERE prod_volume_mes\.fonte <> 'manual'/.test(s), 'importação nunca sobrescreve volume informado à mão')
}
const rota = readFileSync(join(__dirname, '../../src/app/api/producao/bi/interpretar/route.ts'), 'utf8')
ok(/aiGuardedCall(<[^(]*>)?\(/.test(rota) && rota.includes("feature: 'ia_producao_bi'"), 'IA pelo aiGuardedCall (teto de custo)')
ok(rota.includes("sb.rpc('fn_prod_bi_ia_registrar'"), 'rota registra o pedido no banco')
ok(rota.includes("sb.rpc('fn_bi_produtividade_base'"), 'rota confere o acesso à planta antes de chamar a IA')

if (falhas > 0) { console.error(`\n[check-bi-produtividade] ${falhas} verificação(ões) falharam`); process.exit(1) }
console.log('\n[check-bi-produtividade] OK')
