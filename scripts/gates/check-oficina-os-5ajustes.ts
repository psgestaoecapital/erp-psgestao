// Gate — Oficina centralizado · 5 ajustes na OS (PR A: itens 1,2,3,5 + gravação/tela do KM). Estático, sem rede.
import { readFileSync, readdirSync, existsSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }
const rd = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '')

const dir = 'supabase/migrations'
const nome = readdirSync(dir).find((n) => n.endsWith('_oficina_os_5ajustes_a.sql'))
ok(!!nome, 'migration da PR A presente')
const mig = nome ? readFileSync(`${dir}/${nome}`, 'utf8') : ''

// (3) parâmetro
ok(/ADD COLUMN IF NOT EXISTS trabalha_com_aprovacao boolean NOT NULL DEFAULT true/.test(mig), '(3) coluna trabalha_com_aprovacao aditiva (default true)')
ok(/'trabalha_com_aprovacao',/.test(mig) && /CREATE OR REPLACE FUNCTION public\.fn_oficina_modelo_atendimento/.test(mig), '(3) modelo_atendimento devolve trabalha_com_aprovacao')
ok(/v_auto_aprova/.test(mig) && /aprovado\s*=\s*CASE WHEN v_auto_aprova/.test(mig), '(3) salvar aprova itens no modo sem aprovação')
ok(/IF v_auto_aprova THEN PERFORM public\.fn_os_recalcular_total_interno/.test(mig), '(3) recalcula o total no modo sem aprovação')
// (2) custo no obter
ok(/CREATE OR REPLACE FUNCTION public\.fn_oficina_diagnostico_obter/.test(mig) && /'custo_unitario', CASE WHEN \(SELECT mec FROM f\) THEN NULL ELSE i\.custo_unitario END/.test(mig), '(2) obter devolve custo_unitario (nulo p/ mecânico)')
// (5) mecânico + relatório
ok(/CREATE OR REPLACE FUNCTION public\.fn_os_mecanico_adicionar\(p_os_id uuid, p_nome text\)/.test(mig), '(5) fn_os_mecanico_adicionar')
ok(/fn_texto_busca_norm\(m\.mecanico_nome\) = public\.fn_texto_busca_norm\(v_nome\)/.test(mig), '(5) dedup por nome normalizado')
ok(/CREATE OR REPLACE FUNCTION public\.fn_oficina_servicos_por_mecanico\(p_company_id uuid, p_de date, p_ate date\)/.test(mig), '(5) relatório fn_oficina_servicos_por_mecanico')
ok(/tipo = 'servico' AND i\.aprovado IS TRUE/.test(mig), '(5) só serviços aprovados entram (peça não)')
ok(/entregue_em AT TIME ZONE 'America\/Sao_Paulo'\)::date BETWEEN p_de AND p_ate/.test(mig), '(5) recorte por data de entrega')
ok(/ROUND\(COALESCE\(s\.total_servico,0\) \/ NULLIF\(c\.n,0\), 2\) AS rateio/.test(mig), '(5) rateio igual entre mecânicos ativos')
ok(/to_regclass\('public\.erp_os_fin_fora'\)/.test(mig), '(5) financeiro por_fora independe da PR do fin_fora (to_regclass)')
// fn-guards (todas SECURITY DEFINER novas/recriadas fechadas ao anon)
for (const fn of ['fn_oficina_modelo_atendimento', 'fn_oficina_diagnostico_salvar', 'fn_os_mecanico_adicionar', 'fn_oficina_servicos_por_mecanico']) {
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\(`).test(mig), `fn-guards: REVOKE anon em ${fn}`)
}
// menu + ajuda
ok(/module_catalog[\s\S]*oficina_servicos_mecanico/.test(mig) && /system_screens[\s\S]*servicos-mecanico/.test(mig), '(5) tela no menu (module_catalog) e em system_screens')
ok(/'oficina\.param\.trabalha_aprovacao'/.test(mig) && /'os\.km'/.test(mig) && /'os\.item_custo'/.test(mig) && /'os\.mecanico'/.test(mig), 'ajuda RD-95 dos campos novos')

// ── FRONT ──
const card = rd('src/components/comum/OrdemServicoCard.tsx')
ok(/onSalvoFecha\?\.\(\)/.test(card), '(1) Salvar OS pode fechar o modal (onSalvoFecha)')
ok(/data-testid="os-km"/.test(card) && /km: km\.trim\(\) \|\| null/.test(card), '(4) campo KM na tela + no payload do salvar')
ok(/os-item-custo-venda-/.test(card) && /Custo un\.:/.test(card) && /it\.custo_unitario != null \? fmtBRL/.test(card), '(2) peça mostra custo e venda (— quando nulo)')
ok(/OSMecanicosCard/.test(card) && /oficina\.trabalhaAprovacao\)/.test(card), '(5) seletor de mecânico + (3) gating de aprovação')

const page = rd('src/app/dashboard/os/page.tsx')
ok(/modeloOficina !== 'centralizado'/.test(page) && /const fecharOS = useCallback/.test(page), '(1) modal: clique fora não fecha no centralizado; Fechar confirma')
ok(/onSalvoFecha=\{\(\) => \{ setOsAberta\(null\)/.test(page), '(1) Salvar fecha o modal')

const comp = rd('src/components/comum/OSMecanicosCard.tsx')
ok(/fn_os_mecanico_adicionar/.test(comp) && /fn_os_remover_mecanico/.test(comp) && /fn_os_mecanicos_listar/.test(comp), '(5) OSMecanicosCard: incluir/remover/listar')
ok(/AjudaCampo chave="os\.mecanico"/.test(comp), '(5) "?" RD-95 do mecânico')

const rel = rd('src/app/dashboard/oficina/servicos-mecanico/page.tsx')
ok(/fn_oficina_servicos_por_mecanico/.test(rel) && /AjudaCampo chave="oficina\.rel\.servicos_mecanico\.periodo"/.test(rel), '(5) tela do relatório + "?"')

const temp = rd('src/app/dashboard/oficina/tempario/page.tsx')
ok(/param-trabalha-aprovacao/.test(temp) && /trabalha_com_aprovacao: modelo === 'centralizado'/.test(temp), '(3) parâmetro na tela (só centralizado)')

const modelo = rd('src/lib/oficina/modelo.ts')
ok(/trabalhaAprovacao/.test(modelo), '(3) hook useOficinaModelo expõe trabalhaAprovacao')

if (falhas) { console.error(`${falhas} falha(s)`); process.exit(1) }
console.log('check-oficina-os-5ajustes OK')
