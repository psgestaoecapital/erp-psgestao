"use client";

// Aba "Precificação" das Configurações do módulo Projetos (Hub de Projetos · S0/S1).
// Lê/salva erp_precificacao_config por empresa/linha via fn_precificacao_config_obter /
// fn_precificacao_config_salvar. Tudo editável (princípio CEO: a conferência vem depois).
// custo_fixo R$/m² é DERIVADO do rateio (GE) — read-only aqui (RD-52, uma fonte de verdade).
import { useCallback, useEffect, useState } from "react";
import { DollarSign, Loader2, CheckCircle2, AlertTriangle } from "lucide-react";
import { supabaseBrowser } from "@/lib/authFetch";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { erroAmigavel, codigoAmigavel } from "@/lib/erroAmigavel";
import { parseNumBR } from "@/lib/num";

type Linha = { id: string; nome: string };
type Cfg = Record<string, number | string | null> & { business_line_id: string | null };
type Obter = { ok: boolean; erro?: string; linhas?: Linha[]; config?: Cfg[] };

const CAMPO_KEYS = [
  "creditos_pct", "icms_pct", "pis_cofins_pct", "margem_material_pct",
  "custo_folha_hora", "tempo_m2_min", "imposto_mo_pct", "margem_mo_pct",
  "comissao_pct", "meta_producao_m2", "custo_fixo_m2", "custo_fixo_mensal", "despesas_financeiras_mensais", "realizado_producao_m2",
] as const;

// RD-95: cada premissa tem o "?" (a = chave em erp_ajuda_campo)
const GRUPOS: { grupo: string; campos: { k: string; l: string; suf: string; a: string }[] }[] = [
  { grupo: "Tributário", campos: [
    { k: "creditos_pct", l: "Créditos", suf: "%", a: "projetos.precificacao.creditos_pct" },
    { k: "icms_pct", l: "ICMS", suf: "%", a: "projetos.precificacao.icms_pct" },
    { k: "pis_cofins_pct", l: "PIS/COFINS", suf: "%", a: "projetos.precificacao.pis_cofins_pct" },
  ] },
  { grupo: "Material", campos: [
    { k: "margem_material_pct", l: "Margem Material", suf: "%", a: "projetos.precificacao.margem_material_pct" },
  ] },
  { grupo: "Mão de obra", campos: [
    { k: "custo_folha_hora", l: "Custo Folha/Hora", suf: "R$", a: "projetos.precificacao.custo_folha_hora" },
    { k: "tempo_m2_min", l: "Tempo por m²", suf: "min", a: "projetos.precificacao.tempo_m2_min" },
    { k: "imposto_mo_pct", l: "Imposto MO", suf: "%", a: "projetos.precificacao.imposto_mo_pct" },
    { k: "margem_mo_pct", l: "Margem MO", suf: "%", a: "projetos.precificacao.margem_mo_pct" },
  ] },
  { grupo: "Comercial", campos: [
    { k: "comissao_pct", l: "Comissão", suf: "%", a: "projetos.precificacao.comissao_pct" },
    { k: "meta_producao_m2", l: "Meta Produção", suf: "m²/mês", a: "projetos.precificacao.meta_producao_m2" },
  ] },
  { grupo: "Custo fixo", campos: [
    { k: "custo_fixo_m2", l: "Custo Fixo (R$/m²) — digitado", suf: "R$/m²", a: "projetos.precificacao.custo_fixo_m2" },
    { k: "custo_fixo_mensal", l: "Custo fixo mensal — dividido pela meta de produção", suf: "R$", a: "projetos.precificacao.custo_fixo_mensal" },
    { k: "despesas_financeiras_mensais", l: "Despesas financeiras mensais", suf: "R$", a: "projetos.precificacao.despesas_financeiras_mensais" },
    { k: "realizado_producao_m2", l: "Produção realizada", suf: "m²/mês", a: "projetos.precificacao.realizado_producao_m2" },
  ] },
];

const EMPRESA_TODA = "__empresa__";

export default function PrecificacaoConfigPanel({ companyId }: { companyId: string }) {
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [configs, setConfigs] = useState<Cfg[]>([]);
  const [escopo, setEscopo] = useState<string>(EMPRESA_TODA); // EMPRESA_TODA ou business_line_id
  const [form, setForm] = useState<Record<string, string>>({});
  const [base, setBase] = useState<"meta" | "realizado">("meta");
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const escopoBlId = escopo === EMPRESA_TODA ? null : escopo;
  const cfgAtual = configs.find((c) => (c.business_line_id ?? null) === escopoBlId) ?? null;

  const preencher = useCallback((cfg: Cfg | null) => {
    const f: Record<string, string> = {};
    for (const k of CAMPO_KEYS) f[k] = cfg && cfg[k] != null ? String(cfg[k]) : "";
    setForm(f);
    setBase((cfg?.base_custo_fixo as "meta" | "realizado") ?? "meta");
  }, []);

  const carregar = useCallback(async () => {
    setLoading(true); setErro(null);
    const supabase = supabaseBrowser();
    const { data, error } = await supabase.rpc("fn_precificacao_config_obter", { p_company_id: companyId });
    setLoading(false);
    if (error) { setErro(erroAmigavel(error, "Falha ao carregar premissas")); return; }
    const j = data as Obter;
    if (!j?.ok) { setErro(codigoAmigavel(j?.erro, "Falha ao carregar premissas")); return; }
    setLinhas(j.linhas ?? []);
    setConfigs(j.config ?? []);
  }, [companyId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar(); }, [carregar]);
  // Ao trocar de escopo (ou recarregar configs), popula o form com a config daquele escopo (ou vazio).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    preencher(configs.find((c) => (c.business_line_id ?? null) === escopoBlId) ?? null);
  }, [escopo, configs, escopoBlId, preencher]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t); }, [toast]);

  const setCampo = (k: string, v: string) => setForm((p) => ({ ...p, [k]: v.replace(/[^\d.,-]/g, "") }));
  const numOrNull = (s: string): number | null => parseNumBR(s); // parseNumBR: aceita vírgula decimal e ponto de milhar (pt-BR)

  // Custo fixo por m² EM USO — mesma conta do motor (helper fn_precificacao_custo_fixo_calc no banco):
  //   rateio = (mensal + financeiras) ÷ produção · manual+R$/m² = digitado · manual = (mensal + financeiras) ÷ meta
  const origem = (cfgAtual?.custo_fixo_origem as string) ?? "manual";
  const cfMensal = numOrNull(form.custo_fixo_mensal ?? "");
  const despFin = numOrNull(form.despesas_financeiras_mensais ?? "");
  const numeradorCf = (cfMensal ?? 0) + (despFin ?? 0);
  const meta = numOrNull(form.meta_producao_m2 ?? "");
  const realizado = numOrNull(form.realizado_producao_m2 ?? "");
  const divisorRateio = base === "realizado" ? realizado : meta;
  const cfManual = numOrNull(form.custo_fixo_m2 ?? "");
  let metodoEmUso: "rateio" | "digitado" | "mensal_div_meta";
  let divisorEmUso: number | null;
  let custoEmUso: number | null;
  if (origem === "rateio") {
    metodoEmUso = "rateio"; divisorEmUso = divisorRateio;
    custoEmUso = divisorRateio ? numeradorCf / divisorRateio : null;
  } else if (cfManual != null) {
    metodoEmUso = "digitado"; divisorEmUso = null; custoEmUso = cfManual;
  } else {
    metodoEmUso = "mensal_div_meta"; divisorEmUso = meta;
    custoEmUso = meta ? numeradorCf / meta : null;
  }
  const fmtBRL = (n: number | null) => (n != null ? n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—");
  const fmtNum = (n: number | null) => (n != null ? n.toLocaleString("pt-BR", { maximumFractionDigits: 2 }) : "—");

  async function salvar() {
    setSalvando(true); setErro(null);
    const premissas: Record<string, unknown> = { base_custo_fixo: base };
    for (const k of CAMPO_KEYS) premissas[k] = numOrNull(form[k] ?? "");
    // digitar o custo fixo por m² marca origem='manual' (o rateio do S0.2 marca 'rateio' automático).
    const loadedM2 = cfgAtual?.custo_fixo_m2 != null ? String(cfgAtual.custo_fixo_m2) : "";
    if ((form.custo_fixo_m2 ?? "") !== loadedM2) premissas.custo_fixo_origem = "manual";
    const supabase = supabaseBrowser();
    const { data, error } = await supabase.rpc("fn_precificacao_config_salvar", {
      p_company_id: companyId, p_business_line_id: escopoBlId, p_premissas: premissas,
    });
    setSalvando(false);
    if (error) { setErro(erroAmigavel(error, "Falha ao salvar")); return; }
    const j = data as { ok?: boolean; erro?: string } | null;
    if (!j?.ok) { setErro(codigoAmigavel(j?.erro, "Falha ao salvar")); return; }
    setToast("Premissas ALTERADAS");
    await carregar();
  }

  if (loading) {
    return (
      <div className="rounded-2xl border border-[#3D2314]/8 bg-white p-10 text-center shadow-sm">
        <Loader2 className="mx-auto animate-spin text-[#C8941A]" size={24} />
        <p className="mt-3 text-sm text-[#3D2314]/60">Carregando premissas…</p>
      </div>
    );
  }
  if (erro) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800 shadow-sm">
        <AlertTriangle className="mb-1 inline" size={16} /> {erro}
        <button onClick={() => void carregar()} className="ml-3 rounded border border-red-300 px-2 py-0.5 text-xs">tentar de novo</button>
      </div>
    );
  }

  const temConfig = !!cfgAtual;
  const escopoNome = escopo === EMPRESA_TODA ? "Empresa toda" : (linhas.find((l) => l.id === escopo)?.nome ?? "linha");

  return (
    <section className="rounded-2xl border border-[#3D2314]/8 bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center gap-2">
        <DollarSign size={16} className="text-[#C8941A]" />
        <h2 className="text-base font-medium text-[#3D2314]" style={{ fontFamily: "var(--ps-font-body)" }}>
          Premissas de precificação
        </h2>
      </div>

      {/* Seletor de escopo */}
      <label className="mb-4 block max-w-sm">
        <span className="mb-1 flex items-center gap-1 text-xs uppercase tracking-wider text-[#3D2314]/60">Escopo <AjudaCampo chave="projetos.precificacao.escopo" /></span>
        <select
          value={escopo}
          onChange={(e) => setEscopo(e.target.value)}
          className="w-full rounded-lg border border-[#3D2314]/12 bg-white px-3 py-2 text-sm text-[#3D2314] focus:border-[#C8941A] focus:outline-none"
        >
          <option value={EMPRESA_TODA}>Empresa toda</option>
          {linhas.map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
        </select>
      </label>

      {!temConfig && (
        <div className="mb-4 rounded-lg border border-[#C8941A]/30 bg-[#FBF4E4] p-3 text-sm text-[#3D2314]">
          <b>{escopoNome}</b> ainda não tem premissas próprias. Preencha os campos e salve para <b>definir as premissas desta linha</b>.
        </div>
      )}

      <div className="space-y-5">
        {GRUPOS.map((g) => (
          <div key={g.grupo}>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#3D2314]/60">{g.grupo}</h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {g.campos.map((c) => (
                <label key={c.k} className="block">
                  <span className="mb-1 flex items-center gap-1 text-[12px] uppercase tracking-wider text-[#3D2314]/55">
                    <span>{c.l} <span className="text-[#3D2314]/35">({c.suf})</span></span>
                    <AjudaCampo chave={c.a} />
                  </span>
                  <input
                    inputMode="decimal"
                    aria-label={c.l}
                    value={form[c.k] ?? ""}
                    onChange={(e) => setCampo(c.k, e.target.value)}
                    placeholder="—"
                    className="w-full rounded-lg border border-[#3D2314]/12 bg-white px-3 py-2 text-right font-mono text-sm text-[#3D2314] placeholder:text-[#3D2314]/30 focus:border-[#C8941A] focus:outline-none focus:ring-2 focus:ring-[#C8941A]/20"
                  />
                </label>
              ))}
              {g.grupo === "Comercial" && (
                <label className="block">
                  <span className="mb-1 flex items-center gap-1 text-[12px] uppercase tracking-wider text-[#3D2314]/55">Base do custo fixo <AjudaCampo chave="projetos.precificacao.base_custo_fixo" /></span>
                  <select
                    value={base}
                    onChange={(e) => setBase(e.target.value as "meta" | "realizado")}
                    className="w-full rounded-lg border border-[#3D2314]/12 bg-white px-3 py-2 text-sm text-[#3D2314] focus:border-[#C8941A] focus:outline-none"
                  >
                    <option value="meta">Meta</option>
                    <option value="realizado">Realizado</option>
                  </select>
                </label>
              )}
            </div>
          </div>
        ))}

        {/* Custo fixo por m² EM USO (manual = digitado acima · rateio = mensal ÷ produção) */}
        <div>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#3D2314]/60">Custo fixo por m² em uso</h3>
          <div className="max-w-md rounded-lg border border-dashed border-[#3D2314]/20 bg-[#FAF7F2] px-3 py-2">
            <span className="mb-0.5 flex items-center gap-2 text-[12px] uppercase tracking-wider text-[#3D2314]/55">
              Custo Fixo (R$/m²)
              <span className={`rounded-full px-2 py-0.5 text-[12px] font-semibold ${metodoEmUso === "digitado" ? "bg-[#3D2314]/10 text-[#3D2314]/60" : "bg-emerald-100 text-emerald-700"}`}>
                {metodoEmUso === "digitado" ? "R$/m² digitado" : metodoEmUso === "rateio" ? `mensal ÷ ${base === "realizado" ? "realizado" : "meta"}` : "mensal ÷ meta"}
              </span>
            </span>
            <span className="block font-mono text-base font-semibold text-[#3D2314]">{fmtBRL(custoEmUso)}</span>
            <span className="mt-0.5 block text-[12px] text-[#3D2314]/55">
              {metodoEmUso === "digitado"
                ? "Valor digitado em Custo Fixo (R$/m²) acima."
                : `R$ ${fmtNum(numeradorCf)} ÷ ${fmtNum(divisorEmUso)} m² = ${fmtBRL(custoEmUso)}/m²${despFin ? " (inclui despesas financeiras)" : ""}`}
            </span>
          </div>
        </div>
      </div>

      <div className="mt-6 flex items-center gap-3">
        <button
          onClick={() => void salvar()}
          disabled={salvando}
          className="inline-flex items-center gap-2 rounded-lg bg-[#C8941A] px-5 py-2 text-sm font-semibold text-[#3D2314] hover:bg-[#b3831640] disabled:opacity-50"
          style={{ background: salvando ? "rgba(200,148,26,0.5)" : "#C8941A" }}
        >
          {salvando ? <Loader2 size={14} className="animate-spin" /> : null}
          {salvando ? "Salvando…" : "Salvar"}
        </button>
        {toast && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
            <CheckCircle2 size={12} /> {toast}
          </span>
        )}
      </div>
    </section>
  );
}
