// Gate · DRE gerencial da indústria (ATAK) — DRE-1: fatos + classificação (CEO 02/12). Sem rede.
// Invariantes que seguram o DRE e a produção:
//  1) a camada de fatos ind_dre_fato existe, com RLS ligada e política por empresa;
//  2) ind_fin_classificacao ganha o mapeamento para o plano padrão (psgc_codigo/psgc_custom_id);
//  3) fn_ind_dre_refresh é set-based sobre ind_atak_fato, filtrando company_id + período, com guarda de
//     empresa (fn__guarda_empresa) — nunca uma varredura/por-linha (incidente 03/10);
//  4) fn_ind_dre_para_psgc grava em psgc_dre com source='atak', escopada por empresa+mês+source (não toca
//     outras fontes) e NÃO agrega o "não classificado" (não distorce o DRE);
//  5) toda função nova SECURITY DEFINER revoga de PUBLIC, anon (defesa em profundidade, além do check-fn-guards).
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const MIG_DIR = join(process.cwd(), 'supabase', 'migrations')
let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

function corpoFuncao(sql: string, nome: string): string | null {
  const re = new RegExp(String.raw`CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.` + nome + String.raw`\s*\(`, 'i')
  const m = re.exec(sql)
  if (!m) return null
  const abre = sql.indexOf('AS $', m.index)
  if (abre < 0) return null
  const tagStart = abre + 3
  const tagEnd = sql.indexOf('$', tagStart + 1) + 1
  if (tagEnd <= tagStart) return null
  const tag = sql.slice(tagStart, tagEnd)
  const bodyEnd = sql.indexOf(tag, tagEnd)
  return bodyEnd < 0 ? sql.slice(tagEnd) : sql.slice(tagEnd, bodyEnd)
}

function temRevoke(sql: string, assinatura: string): boolean {
  // REVOKE ... ON FUNCTION public.<assinatura> ... FROM ... anon  (ancorado na assinatura)
  const re = new RegExp(String.raw`REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.` +
    assinatura.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + String.raw`[^;]*FROM[^;]*\banon\b`, 'i')
  return re.test(sql)
}

export function analisar(sql: string): string[] {
  const f: string[] = []

  // 1) camada de fatos + RLS
  if (!/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+public\.ind_dre_fato/i.test(sql))
    f.push('não cria a tabela de fatos ind_dre_fato')
  if (!/ALTER\s+TABLE\s+public\.ind_dre_fato\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(sql))
    f.push('ind_dre_fato sem RLS ligada')
  if (!/CREATE\s+POLICY\s+\w+\s+ON\s+public\.ind_dre_fato/i.test(sql))
    f.push('ind_dre_fato sem política de leitura')

  // 2) classificação mapeia para o plano padrão
  if (!/ALTER\s+TABLE\s+public\.ind_fin_classificacao[\s\S]*psgc_codigo/i.test(sql) ||
      !/ind_fin_classificacao[\s\S]*psgc_custom_id/i.test(sql))
    f.push('ind_fin_classificacao não ganhou psgc_codigo/psgc_custom_id')

  // 3) fn_ind_dre_refresh set-based + guarda + fonte certa
  const refresh = corpoFuncao(sql, 'fn_ind_dre_refresh')
  if (!refresh) f.push('migration não define fn_ind_dre_refresh')
  else {
    if (!/fn__guarda_empresa\s*\(\s*p_company_id\s*\)/i.test(refresh)) f.push('fn_ind_dre_refresh sem fn__guarda_empresa(p_company_id)')
    if (!/ind_atak_fato/i.test(refresh)) f.push('fn_ind_dre_refresh não lê ind_atak_fato (fonte das notas de entrada)')
    if (!/dominio\s*=\s*'compra_gado'/i.test(refresh)) f.push("fn_ind_dre_refresh não filtra dominio='compra_gado'")
    if (!/company_id\s*=\s*p_company_id/i.test(refresh)) f.push('fn_ind_dre_refresh não escopa por company_id = p_company_id')
    // período obrigatório (nunca varredura total): precisa comparar DATA_MOVTO com os limites do mês
    if (!/DATA_MOVTO[\s\S]*v_mes_(ini|fim)|v_mes_(ini|fim)[\s\S]*DATA_MOVTO/i.test(refresh))
      f.push('fn_ind_dre_refresh não limita o período (risco de varredura — incidente 03/10)')
  }

  // 4) fn_ind_dre_para_psgc: source='atak', escopo e sem "não classificado"
  const paraPsgc = corpoFuncao(sql, 'fn_ind_dre_para_psgc')
  if (!paraPsgc) f.push('migration não define fn_ind_dre_para_psgc')
  else {
    if (!/INSERT\s+INTO\s+public\.psgc_dre/i.test(paraPsgc)) f.push('fn_ind_dre_para_psgc não insere em psgc_dre')
    if (!/'atak'/i.test(paraPsgc)) f.push("fn_ind_dre_para_psgc não usa source='atak'")
    if (!/source\s*=\s*'atak'/i.test(paraPsgc)) f.push('fn_ind_dre_para_psgc não escopa o DELETE por source=atak (poderia apagar outra fonte)')
    if (!/NOT\s+f?\.?nao_classificado/i.test(paraPsgc)) f.push('fn_ind_dre_para_psgc agregaria o "não classificado" (distorceria o DRE)')
    if (!/fn__guarda_empresa/i.test(paraPsgc)) f.push('fn_ind_dre_para_psgc sem fn__guarda_empresa')
  }

  // 5) REVOKE anon em cada função nova SECURITY DEFINER
  for (const sig of [
    'fn_ind_dre_refresh(uuid, date, date)',
    'fn_ind_dre_para_psgc(uuid, integer, integer)',
    'fn_ind_dre_fato_drill(uuid, integer, integer, text, text)',
  ]) {
    if (new RegExp('fn_' + sig.split('(')[0].replace('fn_', ''), 'i').test(sql) && !temRevoke(sql, sig))
      f.push('sem REVOKE ... FROM anon ancorado em ' + sig)
  }
  return f
}

function autoteste(): void {
  const bom = `
    ALTER TABLE public.ind_fin_classificacao ADD COLUMN IF NOT EXISTS psgc_codigo text, ADD COLUMN IF NOT EXISTS psgc_custom_id uuid;
    CREATE TABLE IF NOT EXISTS public.ind_dre_fato (id bigint);
    ALTER TABLE public.ind_dre_fato ENABLE ROW LEVEL SECURITY;
    CREATE POLICY ind_dre_fato_read ON public.ind_dre_fato FOR SELECT TO authenticated USING (true);
    CREATE OR REPLACE FUNCTION public.fn_ind_dre_refresh(p_company_id uuid, p_de date, p_ate date) RETURNS jsonb SECURITY DEFINER AS $x$
      DECLARE v_mes_ini date; v_mes_fim date; BEGIN PERFORM public.fn__guarda_empresa(p_company_id);
      INSERT INTO public.ind_dre_fato SELECT 1 FROM public.ind_atak_fato f WHERE f.company_id = p_company_id AND f.dominio='compra_gado'
        AND left(f.raw->>'DATA_MOVTO',10) >= v_mes_ini::text AND left(f.raw->>'DATA_MOVTO',10) <= v_mes_fim::text; END $x$;
    REVOKE ALL ON FUNCTION public.fn_ind_dre_refresh(uuid, date, date) FROM PUBLIC, anon;
    CREATE OR REPLACE FUNCTION public.fn_ind_dre_para_psgc(p_company_id uuid, p_ano integer, p_mes integer) RETURNS jsonb SECURITY DEFINER AS $y$
      BEGIN PERFORM public.fn__guarda_empresa(p_company_id);
      DELETE FROM public.psgc_dre WHERE company_id=p_company_id AND source='atak';
      INSERT INTO public.psgc_dre SELECT 1 FROM public.ind_dre_fato f WHERE NOT f.nao_classificado AND f.company_id='atak'; END $y$;
    REVOKE ALL ON FUNCTION public.fn_ind_dre_para_psgc(uuid, integer, integer) FROM PUBLIC, anon;`
  if (analisar(bom).length) { console.error('✗ autoteste: SQL bom reprovou — ' + analisar(bom).join('; ')); process.exit(1) }
  const ruim = bom.replace("source='atak'", "1=1")
  if (!analisar(ruim).length) { console.error('✗ autoteste: DELETE sem escopo de source passou (deveria reprovar)'); process.exit(1) }
  const ruim2 = bom.replace('NOT f.nao_classificado', 'true')
  if (!analisar(ruim2).some((x) => /não classificado/.test(x))) { console.error('✗ autoteste: agregar não-classificado passou'); process.exit(1) }
}

function main(): void {
  autoteste()
  const arqs = (() => { try { return readdirSync(MIG_DIR).filter((f) => f.endsWith('_ind_dre_fato_dre1.sql')) } catch { return [] } })()
  if (arqs.length === 0) { console.log('✓ check:ind-dre-fato — migration do DRE-1 ainda não no repo (nada a conferir).'); process.exit(0) }
  const sql = arqs.map((f) => readFileSync(join(MIG_DIR, f), 'utf8')).join('\n')
  for (const m of analisar(sql)) ok(false, m)
  if (falhas === 0) console.log('✓ check:ind-dre-fato — fatos + classificação + feed psgc_dre(atak) com escopo e guardas.')
  process.exit(falhas === 0 ? 0 : 1)
}

main()
