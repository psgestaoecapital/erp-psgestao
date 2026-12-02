// Gate (SPEC3 Jordana) — Mecânica 163: comissão por serviço + OS simplificada, por parâmetro de empresa.
// Checagem estática (sem rede/banco). Prova: (1) parâmetros aditivos default false, ligados só p/ a 163;
// (2) tabela/funções de mecânico por serviço com guarda + REVOKE anon; (3) rateio por serviço com fallback e
// tratamento de centavo, sem mudar o modo antigo; (4) front esconde os 3 campos e mostra o picker por parâmetro.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }
const raiz = join(__dirname, '..', '..')
const read = (p: string) => readFileSync(join(raiz, p), 'utf8')

// ---------- migration ----------
const migDir = join(raiz, 'supabase', 'migrations')
const migNome = readdirSync(migDir).find((f) => f.endsWith('_mecanica_163_mecanico_por_servico.sql'))
ok(!!migNome, 'migration mecanica_163_mecanico_por_servico existe')
const mig = migNome ? readFileSync(join(migDir, migNome), 'utf8') : ''
const C163 = 'cbbdafd2-2a9e-47df-8811-5a9df0235259'

// (1) parâmetros
ok(/ADD COLUMN IF NOT EXISTS mecanico_por_servico\s+boolean NOT NULL DEFAULT false/.test(mig), 'param mecanico_por_servico aditivo default false')
ok(/ADD COLUMN IF NOT EXISTS os_campos_simplificados boolean NOT NULL DEFAULT false/.test(mig), 'param os_campos_simplificados aditivo default false')
ok(new RegExp(`UPDATE public\\.erp_oficina_parametros[\\s\\S]*?mecanico_por_servico = true, os_campos_simplificados = true[\\s\\S]*?WHERE company_id = '${C163}'`).test(mig), 'liga os 2 parâmetros só para a 163')

// (2) tabela + funções
ok(/CREATE TABLE IF NOT EXISTS public\.erp_os_item_mecanico/.test(mig), 'cria erp_os_item_mecanico')
ok(/item_id\s+uuid NOT NULL REFERENCES public\.erp_os_diagnostico_item\(id\)/.test(mig), 'item_id FK ao serviço')
ok(/ALTER TABLE public\.erp_os_item_mecanico ENABLE ROW LEVEL SECURITY/.test(mig), 'RLS ligada')
ok(/CREATE POLICY os_item_mecanico_sel[\s\S]*?company_id IN \(SELECT get_user_company_ids\(\)\) OR is_admin\(\)/.test(mig), 'policy SELECT por empresa')
ok(/REVOKE ALL ON public\.erp_os_item_mecanico FROM PUBLIC, anon/.test(mig), 'tabela REVOKE anon')
for (const fn of ['fn_os_item_mecanico_listar\\(uuid\\)', 'fn_os_item_mecanico_definir\\(uuid, text\\[\\]\\)']) {
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn} FROM PUBLIC, anon`).test(mig), `${fn} REVOKE anon`)
}
ok(/fn_os_item_mecanico_definir[\s\S]*?v_os\.company_id IN \(SELECT get_user_company_ids\(\)\) OR is_admin\(\)/.test(mig), 'definir: guarda multi-tenant')
ok(/fn_os_item_mecanico_definir[\s\S]*?ILIKE '%@%'[\s\S]*?não e-mail\/login/.test(mig), 'definir: recusa e-mail/login (RD-100)')
ok(/fn_os_item_mecanico_definir[\s\S]*?v_norm = ANY\(v_vistos\)/.test(mig), 'definir: dedup por nome normalizado')

// (3) rateio por serviço (função recriada, com branch e sem mudar o modo antigo)
ok(/CREATE OR REPLACE FUNCTION public\.fn_oficina_servicos_por_mecanico\(p_company_id uuid, p_de date, p_ate date\)/.test(mig), 'recria fn_oficina_servicos_por_mecanico')
ok(/SELECT COALESCE\(mecanico_por_servico, false\) INTO v_por_servico/.test(mig), 'lê o parâmetro por empresa')
ok(/IF v_por_servico THEN[\s\S]*?RATEIO POR SERVIÇO/.test(mig), 'branch por serviço')
ok(/round\(valor\*100\)::bigint AS cents/.test(mig), 'converte valor em centavos (inteiro)')
ok(/\(\(cents \/ n\) \+ CASE WHEN rn <= \(cents % n\) THEN 1 ELSE 0 END\)/.test(mig), 'sobra de centavo vai para o(s) primeiro(s)')
ok(/JOIN os_mec om ON om\.os_id = s\.os_id\s*WHERE NOT EXISTS \(SELECT 1 FROM item_mec/.test(mig), 'fallback: serviço sem mecânico usa os da OS')
ok(/'Sem mecânico indicado'/.test(mig), 'fallback final: Sem mecânico indicado')
ok(/RATEIO IGUAL POR OS \(comportamento original, inalterado\)/.test(mig), 'mantém o modo antigo (por OS)')
ok(/REVOKE ALL ON FUNCTION public\.fn_oficina_servicos_por_mecanico\(uuid, date, date\) FROM PUBLIC, anon/.test(mig), 'rateio REVOKE anon')

// (4) ajuda com a rota certa do painel (tempario) e da OS
ok(/'oficina\.param\.mecanico_por_servico', '\/dashboard\/oficina\/tempario'/.test(mig), 'ajuda mecanico_por_servico na rota do painel')
ok(/'oficina\.param\.os_campos_simplificados', '\/dashboard\/oficina\/tempario'/.test(mig), 'ajuda os_campos_simplificados na rota do painel')
ok(/'oficina\.os\.item_mecanico', '\/dashboard\/os'/.test(mig), 'ajuda item_mecanico na rota da OS')

// ---------- front ----------
const card = read('src/components/comum/OrdemServicoCard.tsx')
ok(/import OSItemMecanicosInline from '@\/components\/comum\/OSItemMecanicosInline'/.test(card), 'OrdemServicoCard importa o picker por serviço')
ok(/const \[mecanicoPorServico, setMecanicoPorServico\] = useState\(false\)/.test(card) && /const \[camposSimplificados, setCamposSimplificados\] = useState\(false\)/.test(card), 'OrdemServicoCard: estado dos 2 parâmetros')
ok(/\.select\('mecanico_por_servico,os_campos_simplificados'\)/.test(card), 'OrdemServicoCard: lê os parâmetros por empresa')
ok(/\{!camposSimplificados && \(\s*<label[\s\S]*?Equipamento \/ Item/.test(card), 'esconde Equipamento/Item quando simplificado')
ok(/\{!camposSimplificados && \(\s*<label[\s\S]*?Problema ou solicitação relatada/.test(card), 'esconde Problema relatado quando simplificado')
ok(/\{!camposSimplificados && \(\s*<label[\s\S]*?Observações ao cliente/.test(card), 'esconde Observações ao cliente quando simplificado')
ok(/mecanicoPorServico && it\.tipo === 'servico' && it\.id && os\.company_id && \(\s*<OSItemMecanicosInline/.test(card), 'picker por serviço só com o parâmetro ligado e item persistido')

const inline = read('src/components/comum/OSItemMecanicosInline.tsx')
ok(/data-ajuda="oficina\.os\.item_mecanico"/.test(inline), 'picker tem data-ajuda no contêiner (RD-95)')
ok(/<AjudaCampo chave="oficina\.os\.item_mecanico"/.test(inline), 'picker mostra o "?" ao usuário')
ok(/fn_os_item_mecanico_listar/.test(inline) && /fn_os_item_mecanico_definir/.test(inline), 'picker usa as RPCs de mecânico por serviço')
ok(/fn_oficina_mecanicos'/.test(inline), 'picker reaproveita a lista de mecânicos cadastrados')

const osList = read('src/app/dashboard/os/page.tsx')
ok(/const \[osSimplificada, setOsSimplificada\] = useState\(false\)/.test(osList), 'Nova OS: estado do parâmetro')
ok(/\{!osSimplificada && \(\s*<div>\s*<label style=\{lbl\}>Defeito relatado \(opcional\)/.test(osList), 'Nova OS esconde Defeito relatado quando simplificado')

const temp = read('src/app/dashboard/oficina/tempario/page.tsx')
ok(/data-testid="param-mecanico-por-servico"/.test(temp), 'painel: toggle comissão por serviço')
ok(/data-testid="param-os-campos-simplificados"/.test(temp), 'painel: toggle OS simplificada')
ok(/<AjudaCampo chave="oficina\.param\.mecanico_por_servico"/.test(temp) && /<AjudaCampo chave="oficina\.param\.os_campos_simplificados"/.test(temp), 'painel: "?" nos 2 toggles (RD-95)')
ok(/mecanico_por_servico: mecPorServico/.test(temp) && /os_campos_simplificados: osSimplificada/.test(temp), 'painel: upsert grava os 2 parâmetros')

if (falhas) { console.error(`\n✗ check-mecanica-163-mecanico-servico: ${falhas} falha(s)`); process.exit(1) }
console.log('\n✓ check-mecanica-163-mecanico-servico — parâmetros por empresa + mecânico por serviço (rateio/centavo/fallback) + 3 campos escondidos.')
