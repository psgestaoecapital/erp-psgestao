// Gate · DRE gerencial da indústria (ATAK) — DRE-1 + AJUSTES (CEO/revisor 02/12). Sem rede.
// Confere o ESTADO EFETIVO do DRE-1 somando a migration base (ind_dre_fato) e a de ajustes
// (last-def-wins): a definição que vale é a ÚLTIMA de cada função/policy.
// Invariantes:
//  1) ind_dre_fato existe e ind_fin_classificacao mapeia para o plano (psgc_codigo/psgc_custom_id);
//  2) leitura só da direção: guarda fn__dre_pode_ver na RLS de SELECT e no drill;
//  3) escrita (refresh/para_psgc): só admin, dono da conta (CLIENT_OWNER) ou serviço — usuário comum recusado;
//  4) LGPD: a folha é agregada (por competência/departamento), NUNCA por matrícula/pessoa;
//  5) item_ref de devolução/nota tem nº de ordem (row_number) — recarga do mês não colide;
//  6) fn_ind_dre_para_psgc grava source='atak', escopado, sem o "não classificado";
//  7) toda função nova SECURITY DEFINER revoga de PUBLIC, anon.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const MIG_DIR = join(process.cwd(), 'supabase', 'migrations')
let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

// corpo da ÚLTIMA definição da função (a que vale depois dos ajustes)
function corpoFuncao(sql: string, nome: string): string | null {
  const re = new RegExp(String.raw`CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.` + nome + String.raw`\s*\(`, 'gi')
  let m: RegExpExecArray | null, lastIdx = -1
  while ((m = re.exec(sql)) !== null) lastIdx = m.index
  if (lastIdx < 0) return null
  const abre = sql.indexOf('AS $', lastIdx)
  if (abre < 0) return null
  const tagStart = abre + 3
  const tagEnd = sql.indexOf('$', tagStart + 1) + 1
  if (tagEnd <= tagStart) return null
  const tag = sql.slice(tagStart, tagEnd)
  const bodyEnd = sql.indexOf(tag, tagEnd)
  return bodyEnd < 0 ? sql.slice(tagEnd) : sql.slice(tagEnd, bodyEnd)
}

// última CREATE POLICY de leitura sobre ind_dre_fato
function ultimaPolicy(sql: string): string | null {
  const re = /CREATE\s+POLICY[\s\S]*?ON\s+public\.ind_dre_fato[\s\S]*?USING\s*\(([\s\S]*?)\)\s*;/gi
  let m: RegExpExecArray | null, last: string | null = null
  while ((m = re.exec(sql)) !== null) last = m[1]
  return last
}

function temRevoke(sql: string, assinatura: string): boolean {
  const re = new RegExp(String.raw`REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.` +
    assinatura.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + String.raw`[^;]*FROM[^;]*\banon\b`, 'i')
  return re.test(sql)
}

export function analisar(sql: string): string[] {
  const f: string[] = []

  // 1) estrutura
  if (!/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+public\.ind_dre_fato/i.test(sql)) f.push('não cria ind_dre_fato')
  // regras numa tabela dedicada (não sobrecarrega ind_fin_classificacao, de CHECK receber/pagar)
  if (!/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+public\.ind_dre_regra/i.test(sql)) f.push('não cria ind_dre_regra')
  if (!/ind_dre_regra[\s\S]*psgc_codigo/i.test(sql) || !/ind_dre_regra[\s\S]*psgc_custom_id/i.test(sql))
    f.push('ind_dre_regra sem mapeamento psgc_codigo/psgc_custom_id')

  // 2) leitura só da direção
  if (!/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.fn__dre_pode_ver/i.test(sql))
    f.push('falta a guarda fn__dre_pode_ver')
  const pol = ultimaPolicy(sql)
  if (!pol) f.push('ind_dre_fato sem política de leitura')
  else if (!/fn__dre_pode_ver/i.test(pol))
    f.push('RLS de ind_dre_fato não usa fn__dre_pode_ver (vendedor/operador leria custos/CPF)')
  const drill = corpoFuncao(sql, 'fn_ind_dre_fato_drill')
  if (!drill) f.push('falta fn_ind_dre_fato_drill')
  else if (!/fn__dre_pode_ver/i.test(drill)) f.push('fn_ind_dre_fato_drill não checa fn__dre_pode_ver')

  // 3) + 4) + 5) refresh (estado efetivo = última definição)
  const refresh = corpoFuncao(sql, 'fn_ind_dre_refresh')
  if (!refresh) f.push('falta fn_ind_dre_refresh')
  else {
    if (!/fn__guarda_empresa\s*\(\s*p_company_id\s*\)/i.test(refresh)) f.push('refresh sem fn__guarda_empresa')
    if (!/ind_atak_fato/i.test(refresh)) f.push('refresh não lê ind_atak_fato')
    if (!/ind_dre_regra/i.test(refresh)) f.push('refresh não lê as regras de ind_dre_regra')
    if (!/dominio\s*=\s*'compra_gado'/i.test(refresh)) f.push("refresh não filtra dominio='compra_gado'")
    if (!/company_id\s*=\s*p_company_id/i.test(refresh)) f.push('refresh não escopa por company_id')
    if (!/DATA_MOVTO[\s\S]*v_mes_(ini|fim)|v_mes_(ini|fim)[\s\S]*DATA_MOVTO/i.test(refresh))
      f.push('refresh não limita o período (risco de varredura — incidente 03/10)')
    // escrita só admin/dono/serviço
    if (!(/CLIENT_OWNER/.test(refresh) && /dre_acesso_negado/.test(refresh) && /auth\.uid\(\)\s+IS\s+NOT\s+NULL/i.test(refresh)))
      f.push('refresh não barra usuário comum (só admin/dono/serviço)')
    // LGPD: folha agregada, sem matrícula
    if (/'folha:'[^\n]*matricula/i.test(refresh)) f.push('folha ainda usa matrícula no item_ref (LGPD)')
    if (!/FROM\s+public\.folha_competencia[\s\S]{0,500}GROUP\s+BY[\s\S]{0,200}org_unidade_id/i.test(refresh))
      f.push('folha não é agregada por competência/departamento (LGPD)')
    // item_ref com nº de ordem
    if (!/row_number\(\)\s+OVER/i.test(refresh) || !/devol:[\s\S]{0,90}\|\|\s*d\.rn/i.test(refresh))
      f.push('devolução sem nº de ordem no item_ref (colidiria na recarga)')
  }

  // 6) para_psgc
  const paraPsgc = corpoFuncao(sql, 'fn_ind_dre_para_psgc')
  if (!paraPsgc) f.push('falta fn_ind_dre_para_psgc')
  else {
    if (!/INSERT\s+INTO\s+public\.psgc_dre/i.test(paraPsgc)) f.push('para_psgc não insere em psgc_dre')
    if (!/source\s*=\s*'atak'/i.test(paraPsgc)) f.push('para_psgc não escopa por source=atak')
    if (!/NOT\s+f?\.?nao_classificado/i.test(paraPsgc)) f.push('para_psgc agregaria o "não classificado"')
    if (!(/CLIENT_OWNER/.test(paraPsgc) && /dre_acesso_negado/.test(paraPsgc))) f.push('para_psgc não barra usuário comum')
  }

  // 7) REVOKE anon
  for (const sig of [
    'fn__dre_pode_ver(uuid)',
    'fn_ind_dre_refresh(uuid, date, date)',
    'fn_ind_dre_para_psgc(uuid, integer, integer)',
    'fn_ind_dre_fato_drill(uuid, integer, integer, text, text)',
  ]) {
    if (new RegExp(sig.split('(')[0], 'i').test(sql) && !temRevoke(sql, sig))
      f.push('sem REVOKE ... FROM anon ancorado em ' + sig)
  }
  return f
}

function autoteste(): void {
  const guarda = `IF auth.uid() IS NOT NULL AND NOT public.is_admin()
      AND coalesce(public.fn_acesso_efetivo(auth.uid(), p_company_id) ->> 'papel_gestao','') <> 'CLIENT_OWNER'
      THEN RAISE EXCEPTION 'dre_acesso_negado'; END IF;`
  // base (com os problemas) + ajustes (corrige) — o gate deve passar pelo ESTADO EFETIVO.
  const base = `
    CREATE TABLE IF NOT EXISTS public.ind_dre_regra (id uuid, psgc_codigo text, psgc_custom_id uuid);
    CREATE TABLE IF NOT EXISTS public.ind_dre_fato (id bigint);
    CREATE POLICY ind_dre_fato_read ON public.ind_dre_fato FOR SELECT TO authenticated USING ((company_id IN (SELECT get_user_company_ids())) OR is_admin());
    CREATE OR REPLACE FUNCTION public.fn_ind_dre_refresh(p_company_id uuid, p_de date, p_ate date) RETURNS jsonb SECURITY DEFINER AS $x$
      DECLARE v_mes_ini date; v_mes_fim date; BEGIN PERFORM public.fn__guarda_empresa(p_company_id);
      INSERT INTO public.ind_dre_fato SELECT 1 FROM public.ind_atak_fato f WHERE f.company_id=p_company_id AND f.dominio='compra_gado'
        AND left(f.raw->>'DATA_MOVTO',10) >= v_mes_ini::text AND left(f.raw->>'DATA_MOVTO',10) <= v_mes_fim::text;
      INSERT INTO public.ind_dre_fato SELECT 'folha:'||fc.matricula FROM public.folha_competencia fc; END $x$;
    REVOKE ALL ON FUNCTION public.fn_ind_dre_refresh(uuid, date, date) FROM PUBLIC, anon;
    CREATE OR REPLACE FUNCTION public.fn_ind_dre_para_psgc(p_company_id uuid, p_ano integer, p_mes integer) RETURNS jsonb SECURITY DEFINER AS $y$
      BEGIN PERFORM public.fn__guarda_empresa(p_company_id);
      DELETE FROM public.psgc_dre WHERE company_id=p_company_id AND source='atak';
      INSERT INTO public.psgc_dre SELECT 1 FROM public.ind_dre_fato f WHERE NOT f.nao_classificado; END $y$;
    REVOKE ALL ON FUNCTION public.fn_ind_dre_para_psgc(uuid, integer, integer) FROM PUBLIC, anon;
    CREATE OR REPLACE FUNCTION public.fn_ind_dre_fato_drill(p_company_id uuid, p_ano integer, p_mes integer, p_conta text, p_agrupar text) RETURNS jsonb SECURITY DEFINER AS $z$
      BEGIN PERFORM public.fn__guarda_empresa(p_company_id); RETURN '{}'::jsonb; END $z$;
    REVOKE ALL ON FUNCTION public.fn_ind_dre_fato_drill(uuid, integer, integer, text, text) FROM PUBLIC, anon;`
  const ajustes = `
    CREATE OR REPLACE FUNCTION public.fn__dre_pode_ver(p_company_id uuid) RETURNS boolean SECURITY DEFINER AS $g$
      SELECT public.is_admin() OR coalesce(public.fn_acesso_efetivo(auth.uid(), p_company_id)->>'papel_gestao','') IN ('CLIENT_OWNER','CLIENT_MANAGER'); $g$;
    REVOKE ALL ON FUNCTION public.fn__dre_pode_ver(uuid) FROM PUBLIC, anon;
    DROP POLICY IF EXISTS ind_dre_fato_read ON public.ind_dre_fato;
    CREATE POLICY ind_dre_fato_read ON public.ind_dre_fato FOR SELECT TO authenticated USING (public.fn__dre_pode_ver(company_id));
    CREATE OR REPLACE FUNCTION public.fn_ind_dre_refresh(p_company_id uuid, p_de date, p_ate date) RETURNS jsonb SECURITY DEFINER AS $x$
      DECLARE v_mes_ini date; v_mes_fim date; BEGIN PERFORM public.fn__guarda_empresa(p_company_id); ${guarda}
      INSERT INTO public.ind_dre_fato SELECT 1 FROM public.ind_atak_fato f WHERE f.company_id=p_company_id AND f.dominio='compra_gado'
        AND left(f.raw->>'DATA_MOVTO',10) >= v_mes_ini::text AND left(f.raw->>'DATA_MOVTO',10) <= v_mes_fim::text;
      INSERT INTO public.ind_dre_fato SELECT 2 FROM ( SELECT dd.*, row_number() OVER (PARTITION BY dd.company_id) rn FROM public.bi_comercial_devolucao_mv dd ) d
        LEFT JOIN LATERAL (SELECT psgc_codigo FROM public.ind_dre_regra r WHERE r.company_id=p_company_id LIMIT 1) rr ON true WHERE 'devol:'||d.produto_cod||':'||d.rn <> '';
      INSERT INTO public.ind_dre_fato (origem) SELECT 'folha' FROM public.folha_competencia fc WHERE fc.company_id=p_company_id
        GROUP BY date_trunc('month', fc.competencia)::date, fc.org_unidade_id; END $x$;
    REVOKE ALL ON FUNCTION public.fn_ind_dre_refresh(uuid, date, date) FROM PUBLIC, anon;
    CREATE OR REPLACE FUNCTION public.fn_ind_dre_para_psgc(p_company_id uuid, p_ano integer, p_mes integer) RETURNS jsonb SECURITY DEFINER AS $y$
      BEGIN PERFORM public.fn__guarda_empresa(p_company_id); ${guarda}
      DELETE FROM public.psgc_dre WHERE company_id=p_company_id AND source='atak';
      INSERT INTO public.psgc_dre SELECT 1 FROM public.ind_dre_fato f WHERE NOT f.nao_classificado; END $y$;
    REVOKE ALL ON FUNCTION public.fn_ind_dre_para_psgc(uuid, integer, integer) FROM PUBLIC, anon;
    CREATE OR REPLACE FUNCTION public.fn_ind_dre_fato_drill(p_company_id uuid, p_ano integer, p_mes integer, p_conta text, p_agrupar text) RETURNS jsonb SECURITY DEFINER AS $z$
      BEGIN IF NOT public.fn__dre_pode_ver(p_company_id) THEN RAISE EXCEPTION 'dre_acesso_negado'; END IF; RETURN '{}'::jsonb; END $z$;
    REVOKE ALL ON FUNCTION public.fn_ind_dre_fato_drill(uuid, integer, integer, text, text) FROM PUBLIC, anon;`
  const efetivo = base + '\n' + ajustes
  if (analisar(efetivo).length) { console.error('✗ autoteste: estado efetivo reprovou — ' + analisar(efetivo).join('; ')); process.exit(1) }
  // só a base (sem ajustes) tem de reprovar (LGPD/acesso)
  if (analisar(base).length === 0) { console.error('✗ autoteste: base sozinha passou (deveria reprovar LGPD/acesso)'); process.exit(1) }
}

function main(): void {
  autoteste()
  const arqs = (() => { try {
    return readdirSync(MIG_DIR).filter((f) => /_ind_dre_fato_dre1(_ajustes)?\.sql$/.test(f)).sort()
  } catch { return [] } })()
  if (arqs.length === 0) { console.log('✓ check:ind-dre-fato — migration do DRE-1 ainda não no repo (nada a conferir).'); process.exit(0) }
  const sql = arqs.map((f) => readFileSync(join(MIG_DIR, f), 'utf8')).join('\n')
  for (const m of analisar(sql)) ok(false, m)
  if (falhas === 0) console.log('✓ check:ind-dre-fato — DRE-1 efetivo: LGPD na folha, leitura/escrita só da direção, item_ref sem colisão.')
  process.exit(falhas === 0 ? 0 : 1)
}

main()
