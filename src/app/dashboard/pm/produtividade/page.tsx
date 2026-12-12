"use client";
// P&M · Onda A (rentabilidade) · tela 121 "Planejamento de recursos e capacidade" · fatia 3 (disponibilidade).
// Heatmap de utilização (faturável x não faturável) por pessoa e semana + DISPONIBILIDADE (horas livres =
// capacidade − horas apontadas) do período e por pessoa — responde "quem tem folga para pegar trabalho novo".
// Só leitura (RLS por empresa; dado individual gated no backend por fn__mao_obra_pode_ver_individual).
// Fonte: fn_pm_utilizacao_heatmap (fatia 1). Mostra horas e % — nunca custo/salário.
// RD-106 (CEO 28/11): casco PaginaPremium + tokens --ps-*; a escala do heatmap sai dos tokens por color-mix (sem hex).
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { erroAmigavel } from "@/lib/erroAmigavel";
import { useCompanyIds } from "@/lib/useCompanyIds";
import AjudaCampo from "@/components/ajuda/AjudaCampo";
import { PaginaPremium } from "@/components/comum/PaginaPremium";

const ROTA = "/dashboard/pm/produtividade";

type Linha = {
  user_id: string;
  pessoa: string | null;
  cargo: string | null;
  setor: string | null;
  semana: string; // date (segunda-feira)
  horas_faturavel: number;
  horas_nao_faturavel: number;
  horas_total: number;
  jornada_horas_dia: number;
  dias_uteis: number;
  capacidade_horas: number;
  utilizacao_pct: number | null;
};

const JANELAS = [
  { s: 8, l: "8 semanas" },
  { s: 12, l: "12 semanas" },
  { s: 26, l: "26 semanas" },
];

const cartao = "rounded-2xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-4";
const num = (n: number) => (n ?? 0).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
// Produtividade ponderada = entregas ponderadas por peso do tipo ÷ horas: número pequeno, 3 casas.
const num3 = (n: number | null | undefined) =>
  n == null ? "—" : n.toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const num1 = (n: number | null | undefined) =>
  n == null ? "—" : n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

// Retorno de fn_pm_produtividade_ponderada (banco #7359): entregas ponderadas ÷ horas, base de 4 semanas e meta 4× (CEO 25/11, alvo 4–5×).
type Ponderada = {
  ok: boolean;
  horas: number;
  entregas: number;
  entregas_ponderadas: number;
  produtividade: number | null;
  base_horas: number;
  base_entregas: number;
  base_produtividade: number | null;
  com_base: boolean;
  meta: number | null;
  atingido_pct: number | null;
  periodo: { de: string; ate: string; dias: number };
  base: { de: string; ate: string };
  alavancas: { retrabalho_pct: number | null; administrativo_pct: number | null; espera_cliente_jobs: number };
  mensagem: string;
};

// Retorno de fn_pm_servico_checklist (banco #7366): o checklist (etapas) de cada serviço ativo da empresa.
type ServicoEtapa = {
  id: string;
  nome: string;
  descricao: string | null;
  ordem: number | null;
  medir_tempo: boolean;
};
type ServicoChecklist = {
  servico_id: string;
  servico: string;
  tipo: string | null;
  area: string | null;
  ordem: number | null;
  etapas: ServicoEtapa[];
  total_etapas: number;
};
type ChecklistResp = { ok: boolean; servicos: ServicoChecklist[] };

// Retorno de fn_pm_cliente_parado (banco #7400): jobs ativos parados aguardando o cliente, agrupados por cliente.
type JobParado = { job_id: string; titulo: string | null; dias: number; motivo: string | null };
type ClienteParado = {
  cliente_id: string | null;
  cliente: string;
  jobs_parados: number;
  dias_max: number;
  dias_min: number;
  jobs: JobParado[];
};
type ClienteParadoResp = {
  gerado_em: string;
  dias_min: number;
  total_clientes: number;
  total_jobs: number;
  clientes: ClienteParado[];
  mensagem: string;
};
const DIAS_PARADO = [3, 5, 7, 14];

// Retorno de fn_pm_planejamento_mes_seguinte (banco #7458): rascunho do próximo mês a partir do fee recorrente
// ativo e dos jobs do mês atual. Só leitura (projeção) — nada é criado; o título financeiro é da GE.
type PlanejTipo = { tipo: string; qtd: number };
type PlanejCliente = {
  cliente_id: string | null;
  cliente: string;
  fee_mensal: number;
  jobs_mes_base: number;
  tipos: PlanejTipo[];
  jobs_sugeridos: number;
  nota: string | null;
};
type PlanejResp = {
  ok: boolean;
  mes_base: { de: string; ate: string };
  mes_seguinte: { de: string; ate: string };
  totais: { clientes: number; jobs_sugeridos: number; fee_total: number };
  clientes: PlanejCliente[];
  mensagem: string;
};
const brl = (n: number) => (n ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const rotuloMes = (s: string) => {
  const d = new Date(s + "T00:00:00Z");
  return d.toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
};

// Segunda-feira da semana de uma data (igual ao date_trunc('week') do Postgres).
function segundaDaSemana(d: Date): Date {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = (x.getUTCDay() + 6) % 7; // 0 = segunda
  x.setUTCDate(x.getUTCDate() - dow);
  return x;
}
const iso = (d: Date) => d.toISOString().slice(0, 10);

// Escala de utilização (RD-106): pastéis derivados do semáforo do padrão por color-mix — nunca só cor (o número
// aparece na célula). Ocioso = superfície; <40% âmbar; 40–100% verde (mais forte perto de 100%); >100% vermelho.
function tintUtil(pct: number | null, temCapacidade: boolean): { bg: string; fg: string } {
  if (!temCapacidade) return { bg: "var(--ps-superficie)", fg: "var(--ps-texto-suave)" };
  const p = pct ?? 0;
  if (p <= 0) return { bg: "var(--ps-superficie)", fg: "var(--ps-texto-suave)" };
  if (p < 40) return { bg: "color-mix(in srgb, var(--ps-amarelo) 24%, var(--ps-superficie))", fg: "var(--ps-texto)" };
  if (p < 70) return { bg: "color-mix(in srgb, var(--ps-verde) 20%, var(--ps-superficie))", fg: "var(--ps-texto)" };
  if (p <= 100) return { bg: "color-mix(in srgb, var(--ps-verde) 42%, var(--ps-superficie))", fg: "var(--ps-texto)" };
  return { bg: "color-mix(in srgb, var(--ps-vermelho) 32%, var(--ps-superficie))", fg: "var(--ps-texto)" }; // acima de 100% = estouro
}
// Legenda: [rótulo, % representativo, tem capacidade]
const LEGENDA: [string, number, boolean][] = [["ocioso", 0, false], ["<40%", 20, true], ["40–70%", 55, true], ["70–100%", 85, true], [">100%", 110, true]];

const rotuloSemana = (s: string) => {
  const d = new Date(s + "T00:00:00Z");
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "UTC" });
};

export default function ProdutividadePage() {
  const { companyIds } = useCompanyIds();
  const empresa = companyIds[0] ?? null;
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [semanasN, setSemanasN] = useState(8);
  const [ordem, setOrdem] = useState<"nome" | "disponivel">("nome");
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  // Painel de produtividade ponderada (tela 115): independente do heatmap, sempre nas últimas 4 semanas.
  const [pond, setPond] = useState<Ponderada | null>(null);
  const [pondErro, setPondErro] = useState<string | null>(null);
  const [pondCarregando, setPondCarregando] = useState(true);
  // Checklist por serviço (tela 115): as etapas padrão de cada serviço ativo — o roteiro que toda entrega segue.
  const [checklist, setChecklist] = useState<ServicoChecklist[]>([]);
  const [checklistErro, setChecklistErro] = useState<string | null>(null);
  const [checklistCarregando, setChecklistCarregando] = useState(true);
  // Cobrança do cliente parado (tela 115): jobs ativos aguardando o cliente há N dias ou mais, por cliente.
  const [parado, setParado] = useState<ClienteParadoResp | null>(null);
  const [paradoErro, setParadoErro] = useState<string | null>(null);
  const [paradoCarregando, setParadoCarregando] = useState(true);
  const [paradoDias, setParadoDias] = useState(3);
  // Planejamento do próximo mês (tela 115): rascunho a partir do fee e dos jobs do mês atual — só leitura.
  const [planej, setPlanej] = useState<PlanejResp | null>(null);
  const [planejErro, setPlanejErro] = useState<string | null>(null);
  const [planejCarregando, setPlanejCarregando] = useState(true);

  useEffect(() => {
    if (!empresa) { setPlanejCarregando(false); return; }
    let vivo = true;
    setPlanejCarregando(true); setPlanejErro(null);
    void (async () => {
      const { data, error } = await supabase.rpc("fn_pm_planejamento_mes_seguinte", { p_company_id: empresa });
      if (!vivo) return;
      if (error) {
        console.error("planejamento do próximo mês: falha ao carregar", error);
        setPlanejErro(erroAmigavel(error, "Não foi possível carregar o planejamento do próximo mês. Tente de novo."));
        setPlanejCarregando(false);
        return;
      }
      setPlanej((data ?? null) as PlanejResp | null);
      setPlanejCarregando(false);
    })();
    return () => { vivo = false; };
  }, [empresa]);

  useEffect(() => {
    if (!empresa) { setPondCarregando(false); return; }
    let vivo = true;
    setPondCarregando(true); setPondErro(null);
    void (async () => {
      const { data, error } = await supabase.rpc("fn_pm_produtividade_ponderada", { p_company_id: empresa });
      if (!vivo) return;
      if (error) {
        console.error("produtividade ponderada: falha ao carregar", error);
        setPondErro(erroAmigavel(error, "Não foi possível carregar a produtividade ponderada. Tente de novo."));
        setPondCarregando(false);
        return;
      }
      setPond((data ?? null) as Ponderada | null);
      setPondCarregando(false);
    })();
    return () => { vivo = false; };
  }, [empresa]);

  useEffect(() => {
    if (!empresa) { setChecklistCarregando(false); return; }
    let vivo = true;
    setChecklistCarregando(true); setChecklistErro(null);
    void (async () => {
      const { data, error } = await supabase.rpc("fn_pm_servico_checklist", { p_company_id: empresa });
      if (!vivo) return;
      if (error) {
        console.error("checklist por serviço: falha ao carregar", error);
        setChecklistErro(erroAmigavel(error, "Não foi possível carregar o checklist por serviço. Tente de novo."));
        setChecklistCarregando(false);
        return;
      }
      const resp = (data ?? null) as ChecklistResp | null;
      setChecklist(resp?.servicos ?? []);
      setChecklistCarregando(false);
    })();
    return () => { vivo = false; };
  }, [empresa]);

  useEffect(() => {
    if (!empresa) { setParadoCarregando(false); return; }
    let vivo = true;
    setParadoCarregando(true); setParadoErro(null);
    void (async () => {
      const { data, error } = await supabase.rpc("fn_pm_cliente_parado", { p_company_id: empresa, p_dias_min: paradoDias });
      if (!vivo) return;
      if (error) {
        console.error("cliente parado: falha ao carregar", error);
        setParadoErro(erroAmigavel(error, "Não foi possível carregar os clientes parados. Tente de novo."));
        setParadoCarregando(false);
        return;
      }
      setParado((data ?? null) as ClienteParadoResp | null);
      setParadoCarregando(false);
    })();
    return () => { vivo = false; };
  }, [empresa, paradoDias]);

  useEffect(() => {
    if (!empresa) { setCarregando(false); return; }
    let vivo = true;
    setCarregando(true); setErro(null);
    const ate = new Date();
    const de = segundaDaSemana(new Date(ate.getTime()));
    de.setUTCDate(de.getUTCDate() - (semanasN - 1) * 7);
    void (async () => {
      const { data, error } = await supabase.rpc("fn_pm_utilizacao_heatmap", {
        p_company_id: empresa,
        p_de: iso(de),
        p_ate: iso(ate),
      });
      if (!vivo) return;
      if (error) {
        console.error("produtividade: falha ao carregar utilização", error);
        setErro(erroAmigavel(error, "Não foi possível carregar a utilização. Tente de novo."));
        setCarregando(false);
        return;
      }
      setLinhas((data ?? []) as Linha[]);
      setCarregando(false);
    })();
    return () => { vivo = false; };
  }, [empresa, semanasN]);

  const semanas = useMemo(
    () => Array.from(new Set(linhas.map((l) => l.semana))).sort(),
    [linhas],
  );

  const pessoas = useMemo(() => {
    const m = new Map<string, { user_id: string; pessoa: string; cargo: string | null }>();
    const livre = new Map<string, number>(); // horas livres por pessoa, para ordenar por disponibilidade
    for (const l of linhas) {
      if (!m.has(l.user_id)) m.set(l.user_id, { user_id: l.user_id, pessoa: l.pessoa ?? "—", cargo: l.cargo });
      const atual = livre.get(l.user_id) ?? 0;
      livre.set(l.user_id, atual + ((Number(l.capacidade_horas) || 0) - (Number(l.horas_total) || 0)));
    }
    const lista = Array.from(m.values());
    if (ordem === "disponivel") {
      // mais disponível primeiro (maior folga = capacidade − apontadas); desempate pelo nome
      return lista.sort((a, b) => (Math.max(0, livre.get(b.user_id) ?? 0) - Math.max(0, livre.get(a.user_id) ?? 0)) || a.pessoa.localeCompare(b.pessoa, "pt-BR"));
    }
    return lista.sort((a, b) => a.pessoa.localeCompare(b.pessoa, "pt-BR"));
  }, [linhas, ordem]);

  const celula = useMemo(() => {
    const m = new Map<string, Linha>();
    for (const l of linhas) m.set(`${l.user_id}|${l.semana}`, l);
    return m;
  }, [linhas]);

  const totais = useMemo(() => {
    let fat = 0, nfat = 0, cap = 0;
    for (const l of linhas) { fat += Number(l.horas_faturavel) || 0; nfat += Number(l.horas_nao_faturavel) || 0; cap += Number(l.capacidade_horas) || 0; }
    const tot = fat + nfat;
    // Disponibilidade = capacidade ainda livre no período (nunca negativa; estouro aparece no heatmap em vermelho).
    const disp = Math.max(0, cap - tot);
    return { fat, nfat, tot, cap, disp, utilMedia: cap > 0 ? Math.round((tot / cap) * 1000) / 10 : 0 };
  }, [linhas]);

  const totalPessoa = (uid: string) => {
    let fat = 0, nfat = 0, cap = 0;
    for (const l of linhas) if (l.user_id === uid) { fat += Number(l.horas_faturavel) || 0; nfat += Number(l.horas_nao_faturavel) || 0; cap += Number(l.capacidade_horas) || 0; }
    const tot = fat + nfat;
    return { tot, livre: Math.max(0, cap - tot), util: cap > 0 ? Math.round((tot / cap) * 1000) / 10 : 0 };
  };

  // Utilização por FUNÇÃO (req 9a3d9e1d, tela 121): a mesma leitura do heatmap, agregada pelo cargo da pessoa no
  // período. Mostra, por função, quanto da capacidade virou hora apontada (utilização) e quanto disso é faturável.
  const porFuncao = useMemo(() => {
    const m = new Map<string, { funcao: string; pessoas: Set<string>; fat: number; nfat: number; cap: number }>();
    for (const l of linhas) {
      const chave = l.cargo && l.cargo.trim() ? l.cargo.trim() : "Sem função definida";
      let g = m.get(chave);
      if (!g) { g = { funcao: chave, pessoas: new Set(), fat: 0, nfat: 0, cap: 0 }; m.set(chave, g); }
      g.pessoas.add(l.user_id);
      g.fat += Number(l.horas_faturavel) || 0;
      g.nfat += Number(l.horas_nao_faturavel) || 0;
      g.cap += Number(l.capacidade_horas) || 0;
    }
    return Array.from(m.values()).map((g) => {
      const tot = g.fat + g.nfat;
      return {
        funcao: g.funcao,
        pessoas: g.pessoas.size,
        fat: g.fat, nfat: g.nfat, tot, cap: g.cap,
        util: g.cap > 0 ? Math.round((tot / g.cap) * 1000) / 10 : 0,
        fatPct: tot > 0 ? Math.round((g.fat / tot) * 1000) / 10 : 0,
        livre: Math.max(0, g.cap - tot),
      };
    }).sort((a, b) => b.util - a.util || a.funcao.localeCompare(b.funcao, "pt-BR"));
  }, [linhas]);

  return (
    <PaginaPremium
      titulo="Utilização da equipe"
      subtitulo="Quanto da capacidade de cada pessoa virou hora apontada, semana a semana — separando horas faturáveis (em job de cliente) das não faturáveis (trabalho interno)."
      ajudaChave="pm.produtividade.tela"
    >
      <div className="flex flex-wrap items-center gap-1 mb-4">
        <span className="mr-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Período:</span>
        {JANELAS.map((w) => (
          <button
            key={w.s}
            type="button"
            onClick={() => setSemanasN(w.s)}
            className={`min-h-[40px] rounded-lg border px-3 text-[length:var(--ps-fs-xs)] ${semanasN === w.s ? "border-[color:var(--ps-estrutura)] bg-[var(--ps-estrutura)] text-[color:var(--ps-contraste,var(--ps-fundo))]" : "border-[color:var(--ps-borda)] text-[color:var(--ps-texto)]"}`}
          >
            {w.l}
          </button>
        ))}
        <AjudaCampo chave="pm.produtividade.filtro_periodo" rota={ROTA} />
        <span className="ml-3 mr-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Ordenar:</span>
        {([["nome", "Nome"], ["disponivel", "Mais disponível"]] as const).map(([k, l]) => (
          <button
            key={k}
            type="button"
            onClick={() => setOrdem(k)}
            className={`min-h-[40px] rounded-lg border px-3 text-[length:var(--ps-fs-xs)] ${ordem === k ? "border-[color:var(--ps-estrutura)] bg-[var(--ps-estrutura)] text-[color:var(--ps-contraste,var(--ps-fundo))]" : "border-[color:var(--ps-borda)] text-[color:var(--ps-texto)]"}`}
          >
            {l}
          </button>
        ))}
        <AjudaCampo chave="pm.produtividade.ordenar" rota={ROTA} />
      </div>

      {empresa && (
        <section className={`${cartao} mb-4`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)]">
              Produtividade ponderada
              <AjudaCampo chave="pm.produtividade.pond_painel" rota={ROTA} />
            </h2>
            {pond && (
              <span className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                {rotuloSemana(pond.periodo.de)}–{rotuloSemana(pond.periodo.ate)}
              </span>
            )}
          </div>

          {pondCarregando ? (
            <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Carregando…</p>
          ) : pondErro ? (
            <p role="alert" className="rounded-lg border border-[color:var(--ps-vermelho)] bg-[var(--ps-superficie)] p-3 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-vermelho)]">{pondErro}</p>
          ) : !pond ? (
            <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">
              Ainda sem horas e entregas no período para medir a produtividade ponderada.
            </p>
          ) : (
            <div className="space-y-4">
              <div>
                <p
                  className="text-lg font-bold"
                  style={{
                    color: !pond.com_base
                      ? "var(--ps-texto)"
                      : pond.meta != null && pond.produtividade != null && pond.produtividade >= pond.meta
                        ? "var(--ps-verde)"
                        : "var(--ps-amarelo)",
                  }}
                >
                  {num3(pond.produtividade)}{" "}
                  <span className="text-[length:var(--ps-fs-xs)] font-normal text-[color:var(--ps-texto-suave)]">entregas ponderadas por hora</span>
                </p>
                <p className="mt-1 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]">{pond.mensagem}</p>
                <p className="mt-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                  {num1(pond.entregas_ponderadas)} entregas ponderadas em {num1(pond.horas)} h ({pond.entregas} entregas no período).
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className={cartao}>
                  <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Entregas no período<AjudaCampo chave="pm.produtividade.pond_entregas" rota={ROTA} /></p>
                  <p className="text-lg font-bold text-[color:var(--ps-texto)]">{pond.entregas}</p>
                </div>
                <div className={cartao}>
                  <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Horas trabalhadas<AjudaCampo chave="pm.produtividade.pond_horas" rota={ROTA} /></p>
                  <p className="text-lg font-bold text-[color:var(--ps-texto)]">{num1(pond.horas)} h</p>
                </div>
                <div className={cartao}>
                  <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Base (4 semanas)<AjudaCampo chave="pm.produtividade.pond_base" rota={ROTA} /></p>
                  <p className="text-lg font-bold text-[color:var(--ps-texto)]">{num3(pond.base_produtividade)}</p>
                  <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{rotuloSemana(pond.base.de)}–{rotuloSemana(pond.base.ate)}</p>
                </div>
                <div className={cartao}>
                  <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Meta 4×<AjudaCampo chave="pm.produtividade.pond_meta" rota={ROTA} /></p>
                  <p className="text-lg font-bold text-[color:var(--ps-texto)]">{num3(pond.meta)}</p>
                  {pond.com_base && pond.atingido_pct != null && (
                    <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{num(pond.atingido_pct)}% da base</p>
                  )}
                </div>
              </div>

              <div>
                <p className="mb-2 text-[length:var(--ps-fs-xs)] font-semibold text-[color:var(--ps-texto-suave)]">Alavancas (o que puxa a produtividade para baixo)</p>
                <div className="grid grid-cols-3 gap-3">
                  <div className={cartao}>
                    <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Retrabalho<AjudaCampo chave="pm.produtividade.alav_retrabalho" rota={ROTA} /></p>
                    <p className="text-lg font-bold text-[color:var(--ps-texto)]">{num1(pond.alavancas.retrabalho_pct)}%</p>
                  </div>
                  <div className={cartao}>
                    <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Administrativo<AjudaCampo chave="pm.produtividade.alav_admin" rota={ROTA} /></p>
                    <p className="text-lg font-bold text-[color:var(--ps-texto)]">{num1(pond.alavancas.administrativo_pct)}%</p>
                  </div>
                  <div className={cartao}>
                    <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Espera do cliente<AjudaCampo chave="pm.produtividade.alav_espera" rota={ROTA} /></p>
                    <p className="text-lg font-bold text-[color:var(--ps-texto)]">{pond.alavancas.espera_cliente_jobs} jobs</p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {empresa && (
        <section className={`${cartao} mb-4`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)]">
              Clientes parados
              <AjudaCampo chave="pm.cliente_parado.painel" rota={ROTA} />
            </h2>
            <div className="flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Parado há:</span>
              {DIAS_PARADO.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setParadoDias(d)}
                  className={`min-h-[40px] rounded-lg border px-3 text-[length:var(--ps-fs-xs)] ${paradoDias === d ? "border-[color:var(--ps-estrutura)] bg-[var(--ps-estrutura)] text-[color:var(--ps-contraste,var(--ps-fundo))]" : "border-[color:var(--ps-borda)] text-[color:var(--ps-texto)]"}`}
                >
                  {d}+ dias
                </button>
              ))}
              <AjudaCampo chave="pm.cliente_parado.dias_min" rota={ROTA} />
            </div>
          </div>

          {paradoCarregando ? (
            <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Carregando…</p>
          ) : paradoErro ? (
            <p role="alert" className="rounded-lg border border-[color:var(--ps-vermelho)] bg-[var(--ps-superficie)] p-3 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-vermelho)]">{paradoErro}</p>
          ) : !parado || parado.total_jobs === 0 ? (
            <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">
              {parado?.mensagem ?? `Nenhum cliente parado há ${paradoDias} dia(s) ou mais.`}
            </p>
          ) : (
            <div className="space-y-3">
              <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]">{parado.mensagem}</p>
              <div className="space-y-3">
                {parado.clientes.map((c) => (
                  <div key={c.cliente_id ?? c.cliente} className={cartao}>
                    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)]">{c.cliente}</span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[length:var(--ps-fs-xs)] font-semibold"
                        style={{
                          background: c.dias_max >= 7
                            ? "color-mix(in srgb, var(--ps-vermelho) 20%, var(--ps-superficie))"
                            : "color-mix(in srgb, var(--ps-amarelo) 24%, var(--ps-superficie))",
                          color: "var(--ps-texto)",
                        }}
                      >
                        {c.dias_max} {c.dias_max === 1 ? "dia" : "dias"} parado
                        <AjudaCampo chave="pm.cliente_parado.dias_max" rota={ROTA} />
                      </span>
                    </div>
                    <p className="mb-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                      {c.jobs_parados} {c.jobs_parados === 1 ? "job parado" : "jobs parados"} aguardando o cliente
                      <AjudaCampo chave="pm.cliente_parado.jobs" rota={ROTA} />
                    </p>
                    <ul className="space-y-1">
                      {c.jobs.map((j) => (
                        <li key={j.job_id} className="flex flex-wrap items-baseline gap-x-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto)]">
                          <span className="font-medium">{j.titulo ?? "Job sem título"}</span>
                          <span className="text-[color:var(--ps-texto-suave)]">· {j.dias} {j.dias === 1 ? "dia" : "dias"}</span>
                          {j.motivo && <span className="text-[color:var(--ps-texto-suave)]">· {j.motivo}</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          )}
          <p className="mt-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
            Job parado no cliente não vira entrega. Acione o cliente para destravar e volte a produzir.
          </p>
        </section>
      )}

      {empresa && (
        <section className={`${cartao} mb-4`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)]">
              Checklist por serviço
              <AjudaCampo chave="pm.servico.etapas" rota={ROTA} />
            </h2>
            {!checklistCarregando && !checklistErro && (
              <span className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                {checklist.length} {checklist.length === 1 ? "serviço ativo" : "serviços ativos"}
              </span>
            )}
          </div>

          {checklistCarregando ? (
            <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Carregando…</p>
          ) : checklistErro ? (
            <p role="alert" className="rounded-lg border border-[color:var(--ps-vermelho)] bg-[var(--ps-superficie)] p-3 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-vermelho)]">{checklistErro}</p>
          ) : checklist.length === 0 ? (
            <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">
              Nenhum serviço ativo com checklist. Cadastre os serviços e suas etapas em{" "}
              <a href="/dashboard/pm/servicos" className="underline">Catálogo de serviços</a> para que cada entrega siga o mesmo roteiro.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {checklist.map((s) => (
                <div key={s.servico_id} className={cartao}>
                  <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)]">{s.servico}</span>
                    <span className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                      {s.total_etapas} {s.total_etapas === 1 ? "etapa" : "etapas"}
                    </span>
                  </div>
                  {s.etapas.length === 0 ? (
                    <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Serviço ainda sem etapas cadastradas.</p>
                  ) : (
                    <ol className="space-y-1">
                      {s.etapas.map((e, i) => (
                        <li key={e.id} className="flex items-start gap-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto)]">
                          <span className="min-w-[1.25rem] text-right font-semibold text-[color:var(--ps-texto-suave)]">{i + 1}.</span>
                          <span className="flex-1">
                            <span className="font-medium">{e.nome}</span>
                            {e.descricao && <span className="block text-[color:var(--ps-texto-suave)]">{e.descricao}</span>}
                            {e.medir_tempo && (
                              <span className="mt-0.5 inline-block rounded border border-[color:var(--ps-borda)] px-1 text-[color:var(--ps-texto-suave)]">mede o tempo</span>
                            )}
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              ))}
            </div>
          )}
          <p className="mt-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
            O checklist é o roteiro padrão de cada serviço: toda entrega segue as mesmas etapas, na mesma ordem. Edite as etapas no{" "}
            <a href="/dashboard/pm/servicos" className="underline">Catálogo de serviços</a>.
          </p>
        </section>
      )}

      {empresa && (
        <section className={`${cartao} mb-4`}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)]">
              Planejamento do próximo mês
              <AjudaCampo chave="pm.produtividade.planej_painel" rota={ROTA} />
            </h2>
            {planej && (
              <span className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                base {rotuloMes(planej.mes_base.de)} → {rotuloMes(planej.mes_seguinte.de)}
              </span>
            )}
          </div>

          {planejCarregando ? (
            <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Carregando…</p>
          ) : planejErro ? (
            <p role="alert" className="rounded-lg border border-[color:var(--ps-vermelho)] bg-[var(--ps-superficie)] p-3 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-vermelho)]">{planejErro}</p>
          ) : !planej || planej.totais.clientes === 0 ? (
            <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">
              {planej?.mensagem ?? "Nenhum cliente com fee recorrente ativo para planejar o próximo mês."}
            </p>
          ) : (
            <div className="space-y-3">
              <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]">{planej.mensagem}</p>
              <div className="grid grid-cols-3 gap-3">
                <div className={cartao}>
                  <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Clientes de fee<AjudaCampo chave="pm.produtividade.planej_cliente" rota={ROTA} /></p>
                  <p className="text-lg font-bold text-[color:var(--ps-texto)]">{planej.totais.clientes}</p>
                </div>
                <div className={cartao}>
                  <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Jobs sugeridos<AjudaCampo chave="pm.produtividade.planej_sugeridos" rota={ROTA} /></p>
                  <p className="text-lg font-bold text-[color:var(--ps-texto)]">{planej.totais.jobs_sugeridos}</p>
                </div>
                <div className={cartao}>
                  <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Fee recorrente<AjudaCampo chave="pm.produtividade.planej_fee" rota={ROTA} /></p>
                  <p className="text-lg font-bold text-[color:var(--ps-texto)]">{brl(planej.totais.fee_total)}</p>
                </div>
              </div>
              <div className="space-y-3">
                {planej.clientes.map((c) => (
                  <div key={c.cliente_id ?? c.cliente} className={cartao}>
                    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)]">{c.cliente}</span>
                      <span className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{brl(c.fee_mensal)}/mês</span>
                    </div>
                    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto)]">
                      <span>
                        Jobs no mês atual: <strong>{c.jobs_mes_base}</strong>
                        <AjudaCampo chave="pm.produtividade.planej_jobs_base" rota={ROTA} />
                      </span>
                      <span>Sugeridos p/ o próximo mês: <strong>{c.jobs_sugeridos}</strong></span>
                    </div>
                    {c.tipos.length > 0 && (
                      <ul className="mt-2 flex flex-wrap gap-2">
                        {c.tipos.map((t) => (
                          <li key={t.tipo} className="rounded border border-[color:var(--ps-borda)] px-2 py-0.5 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto)]">
                            {t.tipo} · {t.qtd}
                          </li>
                        ))}
                      </ul>
                    )}
                    {c.nota && <p className="mt-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{c.nota}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}
          <p className="mt-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
            É um rascunho automático: repete no próximo mês a mesma carga de jobs do mês atual, por cliente de fee. Nada é criado — use como ponto de partida e ajuste o que mudar.
          </p>
        </section>
      )}

      {erro && <p role="alert" className="rounded-lg border border-[color:var(--ps-vermelho)] bg-[var(--ps-superficie)] p-3 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-vermelho)]">{erro}</p>}

      {carregando ? (
        <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Carregando…</p>
      ) : !empresa ? (
        <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Selecione uma empresa para ver a utilização da equipe.</p>
      ) : pessoas.length === 0 ? (
        <section className={cartao}>
          <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">
            Ainda não há horas apontadas no período para montar o heatmap. Registre horas em{" "}
            <a href="/dashboard/pm/apontamento-horas" className="underline">Apontamento de horas</a> para acompanhar a utilização aqui.
          </p>
        </section>
      ) : (
        <div className="space-y-4">
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className={cartao}>
              <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Utilização média<AjudaCampo chave="pm.produtividade.utilizacao" rota={ROTA} /></p>
              <p className="text-lg font-bold text-[color:var(--ps-texto)]">{num(totais.utilMedia)}%</p>
            </div>
            <div className={cartao}>
              <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Disponibilidade<AjudaCampo chave="pm.produtividade.disponibilidade" rota={ROTA} /></p>
              <p className="text-lg font-bold text-[color:var(--ps-verde)]">{num(totais.disp)} h</p>
              <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">livres de {num(totais.cap)} h de capacidade</p>
            </div>
            <div className={cartao}>
              <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Horas faturáveis<AjudaCampo chave="pm.produtividade.faturavel" rota={ROTA} /></p>
              <p className="text-lg font-bold text-[color:var(--ps-verde)]">{num(totais.fat)} h</p>
            </div>
            <div className={cartao}>
              <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Horas não faturáveis<AjudaCampo chave="pm.produtividade.nao_faturavel" rota={ROTA} /></p>
              <p className="text-lg font-bold text-[color:var(--ps-destaque)]">{num(totais.nfat)} h</p>
            </div>
            <div className={cartao}>
              <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Capacidade do período<AjudaCampo chave="pm.produtividade.capacidade" rota={ROTA} /></p>
              <p className="text-lg font-bold text-[color:var(--ps-texto)]">{num(totais.cap)} h</p>
            </div>
          </section>

          <section className={cartao}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)]">
                Heatmap de utilização · pessoa × semana
                <AjudaCampo chave="pm.produtividade.heatmap" rota={ROTA} />
              </h2>
              <ul className="flex flex-wrap items-center gap-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                {LEGENDA.map(([rot, p, cap]) => (
                  <li key={rot} className="flex items-center gap-1"><span className="inline-block h-3 w-3 rounded border border-[color:var(--ps-borda)]" style={{ background: tintUtil(p, cap).bg }} />{rot}</li>
                ))}
              </ul>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-separate border-spacing-1 text-[length:var(--ps-fs-xs)]">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-10 bg-[var(--ps-superficie)] px-2 py-1 text-left font-semibold text-[color:var(--ps-texto)]">Pessoa</th>
                    {semanas.map((s) => (
                      <th key={s} className="px-1 py-1 text-center font-medium text-[color:var(--ps-texto-suave)]" title={`Semana de ${rotuloSemana(s)}`}>{rotuloSemana(s)}</th>
                    ))}
                    <th className="px-2 py-1 text-right font-semibold text-[color:var(--ps-texto)]">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {pessoas.map((p) => {
                    const tp = totalPessoa(p.user_id);
                    return (
                      <tr key={p.user_id}>
                        <th scope="row" className="sticky left-0 z-10 bg-[var(--ps-superficie)] px-2 py-1 text-left font-normal">
                          <span className="block text-[color:var(--ps-texto)]">{p.pessoa}</span>
                          {p.cargo && <span className="block text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{p.cargo}</span>}
                        </th>
                        {semanas.map((s) => {
                          const c = celula.get(`${p.user_id}|${s}`);
                          const temCap = !!c && Number(c.capacidade_horas) > 0;
                          const cor = tintUtil(c?.utilizacao_pct ?? 0, temCap);
                          const pct = c?.utilizacao_pct ?? 0;
                          const titulo = c
                            ? `${p.pessoa} · semana de ${rotuloSemana(s)}: ${num(c.horas_total)} h de ${num(c.capacidade_horas)} h (${num(pct)}%) — faturável ${num(c.horas_faturavel)} h, não faturável ${num(c.horas_nao_faturavel)} h`
                            : "sem dados";
                          return (
                            <td key={s} className="p-0 text-center">
                              <div className="rounded px-1 py-1" style={{ minWidth: 44, background: cor.bg, color: cor.fg }} title={titulo}>
                                {temCap && pct > 0 ? `${num(pct)}%` : "—"}
                              </div>
                            </td>
                          );
                        })}
                        <td className="px-2 py-1 text-right">
                          <span className="block font-semibold text-[color:var(--ps-texto)]">{num(tp.tot)} h</span>
                          <span className="block text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{num(tp.util)}%</span>
                          <span className="block text-[length:var(--ps-fs-xs)] text-[color:var(--ps-verde)]" title={`Horas livres no período (capacidade − apontadas) de ${p.pessoa}`}>{num(tp.livre)} h livres</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
              Utilização = horas apontadas ÷ capacidade (jornada × dias úteis da semana). Disponibilidade = horas livres (capacidade − apontadas). Passe o mouse (ou toque) numa célula para ver o detalhe de horas.
            </p>
          </section>

          <section className={cartao}>
            <h2 className="mb-2 text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)]">
              Utilização por função
              <AjudaCampo chave="pm.produtividade.por_funcao" rota={ROTA} />
            </h2>
            {porFuncao.length === 0 ? (
              <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                Nenhuma hora apontada no período para agrupar por função.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-separate border-spacing-1 text-[length:var(--ps-fs-xs)]" data-testid="produtividade-por-funcao">
                  <thead>
                    <tr>
                      <th className="px-2 py-1 text-left font-semibold text-[color:var(--ps-texto)]">Função</th>
                      <th className="px-2 py-1 text-right font-medium text-[color:var(--ps-texto-suave)]">Pessoas</th>
                      <th className="px-2 py-1 text-right font-medium text-[color:var(--ps-texto-suave)]">Faturáveis</th>
                      <th className="px-2 py-1 text-right font-medium text-[color:var(--ps-texto-suave)]">Não faturáveis</th>
                      <th className="px-2 py-1 text-right font-medium text-[color:var(--ps-texto-suave)]">Capacidade</th>
                      <th className="px-2 py-1 text-right font-semibold text-[color:var(--ps-texto)]">Utilização</th>
                    </tr>
                  </thead>
                  <tbody>
                    {porFuncao.map((g) => (
                      <tr key={g.funcao}>
                        <th scope="row" className="px-2 py-1 text-left font-normal text-[color:var(--ps-texto)]">{g.funcao}</th>
                        <td className="px-2 py-1 text-right text-[color:var(--ps-texto-suave)]">{g.pessoas}</td>
                        <td className="px-2 py-1 text-right text-[color:var(--ps-verde)]">{num(g.fat)} h</td>
                        <td className="px-2 py-1 text-right text-[color:var(--ps-destaque)]">{num(g.nfat)} h</td>
                        <td className="px-2 py-1 text-right text-[color:var(--ps-texto-suave)]">{num(g.cap)} h</td>
                        <td className="px-2 py-1 text-right">
                          <span className="block font-semibold text-[color:var(--ps-texto)]">{num(g.util)}%</span>
                          <span className="block text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]" title="Parte das horas apontadas que foi faturável (em job de cliente)">{num(g.fatPct)}% faturável</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                  Função = cargo da pessoa no cadastro da equipe. Soma as horas de todas as pessoas da função no período. &ldquo;% faturável&rdquo; = horas em job de cliente ÷ horas apontadas da função.
                </p>
              </div>
            )}
          </section>
        </div>
      )}
    </PaginaPremium>
  );
}
