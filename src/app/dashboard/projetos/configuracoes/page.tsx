// src/app/dashboard/projetos/configuracoes/page.tsx
// Configuracoes do modulo Projetos: BDI interativo + margens + defaults operacionais
// Autosave com debounce 800ms; a RPC fn_projetos_config_salvar recalcula e persiste bdi_total_pct (fórmula AEC) — #3362

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Settings,
  Sliders,
  Target,
  FileText,
  Lock,
  Repeat,
  Loader2,
  CheckCircle2,
  DollarSign,
  Gauge,
} from "lucide-react";
import { useCompanyIds } from "@/lib/useCompanyIds";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { CampoDecimal } from "@/components/comum/CampoDecimal";
import { erroAmigavel } from "@/lib/erroAmigavel";
import { supabaseBrowser } from "@/lib/authFetch";
import { comPrazo } from "@/lib/comPrazo";
import { BdiSlider } from "@/components/projetos/BdiSlider";
import PrecificacaoConfigPanel from "@/components/projetos/PrecificacaoConfigPanel";
import ProdutividadePanel from "@/components/projetos/ProdutividadePanel";
import HubPerfilCard from "@/components/projetos/HubPerfilCard";
import {
  BdiPreview,
  type BdiComponentes,
  type ImpactoServico,
} from "@/components/projetos/BdiPreview";

interface Config {
  company_id: string;
  // BDI componentes (em %)
  bdi_admin_central_pct: number;
  bdi_seguros_pct: number;
  bdi_riscos_pct: number;
  bdi_garantias_pct: number;
  bdi_despesas_financeiras_pct: number;
  bdi_lucro_pct: number;
  bdi_impostos_pct: number;
  bdi_total_pct: number;
  // Margens
  margem_alvo_pct: number | null;
  margem_minima_pct: number | null;
  // Defaults operacionais
  validade_proposta_dias: number | null;
  prazo_pagamento_padrao_dias: number | null;
  dias_uteis_mes: number | null;
  prefixo_orcamento: string | null;
  prefixo_obra: string | null;
  prefixo_proposta: string | null;
  // Permissoes
  vendedor_pode_alterar_preco: boolean | null;
  vendedor_pode_aprovar_proposta: boolean | null;
  exige_aprovacao_engenheiro: boolean | null;
  // Integracoes
  sincroniza_omie_estoque: boolean | null;
  sincroniza_omie_pagar: boolean | null;
}

// Recursos planejados (não ativos): ficam numa seção "No roadmap", fora do caminho principal de configuração.
const ROADMAP: Array<{ label: string; ajuda: string; hint: string }> = [
  { label: "Exige aprovação do engenheiro", ajuda: "projetos.config.exige_engenheiro", hint: "O fluxo de aprovação por engenheiro não bloqueia a proposta por enquanto." },
  { label: "Sincronizar estoque com sistema externo", ajuda: "projetos.config.omie_estoque", hint: "A saída de material da obra já movimenta o estoque do PS; o envio a um sistema externo virá com a integração." },
  { label: "Sincronizar contas a pagar com sistema externo", ajuda: "projetos.config.omie_pagar", hint: "Os títulos a pagar da obra ficam no financeiro do PS; o envio a um sistema externo virá com a integração." },
];

const PRESETS: Array<{ id: string; label: string; descricao: string }> = [
  {
    id: "simples_nacional",
    label: "Simples Nacional",
    descricao: "Empresas no Simples (até R$ 4,8M/ano)",
  },
  {
    id: "lucro_presumido",
    label: "Lucro Presumido",
    descricao: "Faixa intermediária de tributação",
  },
  {
    id: "lucro_real",
    label: "Lucro Real",
    descricao: "Empresas com receita acima de R$ 78M/ano",
  },
  { id: "mei", label: "MEI", descricao: "Microempreendedor individual" },
];

function n(v: unknown, fallback = 0): number {
  if (v === null || v === undefined) return fallback;
  const num = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(num) ? num : fallback;
}

function cargaInicial(): Partial<Config> {
  return {
    bdi_admin_central_pct: 5,
    bdi_seguros_pct: 1,
    bdi_riscos_pct: 1.5,
    bdi_garantias_pct: 1,
    bdi_despesas_financeiras_pct: 2,
    bdi_lucro_pct: 12,
    bdi_impostos_pct: 9.25,
    margem_alvo_pct: 15,
    margem_minima_pct: 8,
    validade_proposta_dias: 30,
    prazo_pagamento_padrao_dias: 30,
    dias_uteis_mes: 22,
    prefixo_orcamento: "ORC",
    prefixo_obra: "OBR",
    prefixo_proposta: "PROP",
    vendedor_pode_alterar_preco: false,
    vendedor_pode_aprovar_proposta: false,
    exige_aprovacao_engenheiro: true,
    sincroniza_omie_estoque: false,
    sincroniza_omie_pagar: true,
  };
}

export default function ConfiguracoesPage() {
  const { sel, companies } = useCompanyIds();
  const companyId =
    sel && !sel.startsWith("group_") && sel !== "consolidado" ? sel : null;
  const empresa = companies.find((c) => c.id === companyId);

  const [aba, setAba] = useState<"projetos" | "precificacao" | "produtividade">("projetos");
  // Abre direto na aba pedida pela URL (?aba=precificacao), ex.: link "Configurar BDI" do Catálogo de Serviços.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const alvo = new URLSearchParams(window.location.search).get("aba");
    if (alvo === "precificacao" || alvo === "produtividade" || alvo === "projetos") {
      setAba(alvo);
    }
  }, []);
  const [config, setConfig] = useState<Config | null>(null);
  const [salvo, setSalvo] = useState(false); // empresa já tem linha de config gravada
  const [impactos, setImpactos] = useState<ImpactoServico[]>([]);
  const [impactosErro, setImpactosErro] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  // Precificação ativa? (tem premissas gravadas) — avisa no topo da aba BDI que o catálogo usa a Precificação.
  const [temPrecificacao, setTemPrecificacao] = useState(false);
  useEffect(() => {
    if (!companyId) { setTemPrecificacao(false); return; }
    let vivo = true;
    void (async () => {
      const supabase = supabaseBrowser();
      const { data } = await supabase.rpc("fn_precificacao_config_obter", { p_company_id: companyId });
      const cfgs = (data as { config?: unknown[] } | null)?.config ?? [];
      if (vivo) setTemPrecificacao(Array.isArray(cfgs) && cfgs.length > 0);
    })();
    return () => { vivo = false; };
  }, [companyId]);

  // Autosave state
  const [savingState, setSavingState] = useState<"idle" | "saving" | "saved" | "error">(
    "idle"
  );
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ignoreNextEffectRef = useRef(false);

  // Preset confirm modal
  const [presetParaAplicar, setPresetParaAplicar] = useState<string | null>(null);
  const [aplicandoPreset, setAplicandoPreset] = useState(false);

  // Carregar config + impactos
  const carregar = useCallback(async () => {
    if (!companyId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErro(null);
    try {
      const supabase = supabaseBrowser();
      const [cfgR, impR] = await comPrazo(() => Promise.all([
        supabase
          .from("projetos_modulo_config")
          .select("*")
          .eq("company_id", companyId)
          .maybeSingle(),
        supabase
          .from("v_projetos_bdi_impacto")
          .select("*")
          .eq("company_id", companyId)
          .order("custo", { ascending: false })
          .limit(10),
      ]), { ms: 8000, tentativas: 1, label: 'projetos_configuracoes' });
      if (cfgR.error && cfgR.error.code !== "PGRST116") throw cfgR.error;
      // Impactos: a view pode nao existir em ambientes antigos (42P01) — nesse caso
      // seguimos sem card. Mas um erro REAL (rede/RLS) nao pode virar um "nenhum
      // servico" silencioso que engana o usuario (RD-97, chamado #3362): sinalizamos.
      let dadosImp: ImpactoServico[] = [];
      if (impR.error && (impR.error as { code?: string }).code !== "42P01") {
        setImpactosErro(erroAmigavel(impR.error, "Não foi possível consultar o impacto nos serviços."));
      } else {
        setImpactosErro(null);
      }
      if (!impR.error && Array.isArray(impR.data)) {
        dadosImp = (impR.data as any[]).map((r) => ({
          servico_id: r.servico_id ?? r.id,
          nome: r.nome ?? r.servico_nome ?? "Serviço",
          custo: r.custo ?? r.custo_unitario_total ?? null,
          preco_venda: r.preco_venda ?? r.preco_unitario_venda ?? null,
          margem_aparente_pct:
            r.margem_aparente_pct ?? r.margem_pct ?? r.margem ?? null,
        }));
      }
      const dados = (cfgR.data as Partial<Config>) || {};
      setSalvo(!!cfgR.data);
      ignoreNextEffectRef.current = true;
      setConfig({
        company_id: companyId,
        bdi_admin_central_pct: n(dados.bdi_admin_central_pct, 5),
        bdi_seguros_pct: n(dados.bdi_seguros_pct, 1),
        bdi_riscos_pct: n(dados.bdi_riscos_pct, 1.5),
        bdi_garantias_pct: n(dados.bdi_garantias_pct, 1),
        bdi_despesas_financeiras_pct: n(dados.bdi_despesas_financeiras_pct, 2),
        bdi_lucro_pct: n(dados.bdi_lucro_pct, 12),
        bdi_impostos_pct: n(dados.bdi_impostos_pct, 9.25),
        bdi_total_pct: n(dados.bdi_total_pct, 0),
        margem_alvo_pct:
          dados.margem_alvo_pct == null ? 15 : n(dados.margem_alvo_pct),
        margem_minima_pct:
          dados.margem_minima_pct == null ? 8 : n(dados.margem_minima_pct),
        validade_proposta_dias:
          dados.validade_proposta_dias == null
            ? 30
            : n(dados.validade_proposta_dias),
        prazo_pagamento_padrao_dias:
          dados.prazo_pagamento_padrao_dias == null
            ? 30
            : n(dados.prazo_pagamento_padrao_dias),
        dias_uteis_mes:
          dados.dias_uteis_mes == null ? 22 : n(dados.dias_uteis_mes),
        prefixo_orcamento: dados.prefixo_orcamento ?? "ORC",
        prefixo_obra: dados.prefixo_obra ?? "OBR",
        prefixo_proposta: dados.prefixo_proposta ?? "PROP",
        vendedor_pode_alterar_preco: !!dados.vendedor_pode_alterar_preco,
        vendedor_pode_aprovar_proposta: !!dados.vendedor_pode_aprovar_proposta,
        exige_aprovacao_engenheiro:
          dados.exige_aprovacao_engenheiro == null
            ? true
            : !!dados.exige_aprovacao_engenheiro,
        sincroniza_omie_estoque: !!dados.sincroniza_omie_estoque,
        sincroniza_omie_pagar:
          dados.sincroniza_omie_pagar == null
            ? true
            : !!dados.sincroniza_omie_pagar,
      });
      setImpactos(dadosImp);
    } catch (e: any) {
      setErro(erroAmigavel(e, "Não foi possível carregar as configurações."));
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  // ----- Autosave debounced -----
  const salvar = useCallback(
    async (atual: Config) => {
      if (!companyId) return;
      setSavingState("saving");
      setErro(null);
      try {
        const supabase = supabaseBrowser();
        const payload = {
          bdi_admin_central_pct: atual.bdi_admin_central_pct,
          bdi_seguros_pct: atual.bdi_seguros_pct,
          bdi_riscos_pct: atual.bdi_riscos_pct,
          bdi_garantias_pct: atual.bdi_garantias_pct,
          bdi_despesas_financeiras_pct: atual.bdi_despesas_financeiras_pct,
          bdi_lucro_pct: atual.bdi_lucro_pct,
          bdi_impostos_pct: atual.bdi_impostos_pct,
          margem_alvo_pct: atual.margem_alvo_pct,
          margem_minima_pct: atual.margem_minima_pct,
          validade_proposta_dias: atual.validade_proposta_dias,
          prazo_pagamento_padrao_dias: atual.prazo_pagamento_padrao_dias,
          dias_uteis_mes: atual.dias_uteis_mes,
          prefixo_orcamento: atual.prefixo_orcamento,
          prefixo_obra: atual.prefixo_obra,
          prefixo_proposta: atual.prefixo_proposta,
          vendedor_pode_alterar_preco: !!atual.vendedor_pode_alterar_preco,
          vendedor_pode_aprovar_proposta: !!atual.vendedor_pode_aprovar_proposta,
        };
        // A tabela só tem policy de leitura: grava pela RPC guardada (empresa do usuário). Integrações Omie e
        // aprovação do engenheiro ainda não têm consumidor e não são gravadas (aparecem como "Em breve").
        const { data, error } = await supabase.rpc("fn_projetos_config_salvar", {
          p_company_id: companyId,
          p_dados: payload,
        });
        if (error) throw error;
        setSavingState("saved");
        setSavedAt(new Date());
        setSalvo(true);
        if (data && Number.isFinite((data as any).bdi_total_pct)) {
          ignoreNextEffectRef.current = true;
          setConfig((prev) =>
            prev
              ? { ...prev, bdi_total_pct: (data as any).bdi_total_pct }
              : prev
          );
        }
      } catch (e: any) {
        setSavingState("error");
        setErro(erroAmigavel(e, "Não foi possível salvar as configurações."));
      }
    },
    [companyId]
  );

  // Dispara autosave a cada mudanca em config (com debounce)
  useEffect(() => {
    if (!config) return;
    if (ignoreNextEffectRef.current) {
      ignoreNextEffectRef.current = false;
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setSavingState("saving");
    debounceRef.current = setTimeout(() => {
      salvar(config);
    }, 800);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    config?.bdi_admin_central_pct,
    config?.bdi_seguros_pct,
    config?.bdi_riscos_pct,
    config?.bdi_garantias_pct,
    config?.bdi_despesas_financeiras_pct,
    config?.bdi_lucro_pct,
    config?.bdi_impostos_pct,
    config?.margem_alvo_pct,
    config?.margem_minima_pct,
    config?.validade_proposta_dias,
    config?.prazo_pagamento_padrao_dias,
    config?.prefixo_orcamento,
    config?.prefixo_obra,
    config?.prefixo_proposta,
    config?.vendedor_pode_alterar_preco,
    config?.vendedor_pode_aprovar_proposta,
  ]);

  function setField<K extends keyof Config>(k: K, v: Config[K]) {
    setConfig((prev) => (prev ? { ...prev, [k]: v } : prev));
  }

  async function aplicarPreset() {
    if (!companyId || !presetParaAplicar) return;
    setAplicandoPreset(true);
    setErro(null);
    try {
      const supabase = supabaseBrowser();
      const { error } = await supabase.rpc("fn_projetos_aplicar_preset_bdi", {
        p_company_id: companyId,
        p_preset: presetParaAplicar,
      });
      if (error) throw error;
      setAviso(
        `Preset "${
          PRESETS.find((p) => p.id === presetParaAplicar)?.label || presetParaAplicar
        }" aplicado`
      );
      setTimeout(() => setAviso(null), 4000);
      setPresetParaAplicar(null);
      await carregar();
    } catch (e: any) {
      setErro(erroAmigavel(e, "Não foi possível aplicar o preset."));
    } finally {
      setAplicandoPreset(false);
    }
  }

  const componentes: BdiComponentes = useMemo(
    () => ({
      ac: n(config?.bdi_admin_central_pct),
      sg: n(config?.bdi_seguros_pct),
      ri: n(config?.bdi_riscos_pct),
      ga: n(config?.bdi_garantias_pct),
      df: n(config?.bdi_despesas_financeiras_pct),
      lu: n(config?.bdi_lucro_pct),
      im: n(config?.bdi_impostos_pct),
    }),
    [config]
  );

  if (!companyId) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-20 text-center">
        <h1
          className="text-2xl font-medium text-[#3D2314]"
          style={{ fontFamily: "var(--ps-font-body)", fontStyle: "normal" }}
        >
          Selecione uma empresa
        </h1>
        <p className="mt-2 text-sm text-[#3D2314]/60">
          Configurações de BDI são por empresa específica.
        </p>
      </main>
    );
  }

  const empresaNome = empresa?.nome_fantasia || empresa?.razao_social || "—";

  const exemploNumero = `${config?.prefixo_orcamento || "ORC"}-${new Date().getFullYear()}-0001`;

  return (
    <main className="mx-auto max-w-7xl px-6 py-6">
      {/* Header */}
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="rounded-2xl bg-[#3D2314]/8 p-2.5">
            <Settings size={20} className="text-[#C8941A]" />
          </div>
          <div>
            <h1
              className="text-2xl font-medium text-[#3D2314]"
              style={{
                fontFamily: "var(--ps-font-body)",
                fontStyle: "normal",
                letterSpacing: "-0.01em",
              }}
            >
              Configurações do módulo Projetos
            </h1>
            <p className="mt-0.5 text-sm text-[#3D2314]/60">{empresaNome}</p>
          </div>
        </div>
        {aba === "projetos" && <SaveIndicator state={savingState} savedAt={savedAt} />}
      </header>

      {/* Abas */}
      <div className="mb-6 flex gap-1 border-b border-[#3D2314]/10">
        <TabBtn active={aba === "projetos"} onClick={() => setAba("projetos")}>Módulo Projetos</TabBtn>
        <TabBtn active={aba === "precificacao"} onClick={() => setAba("precificacao")}>
          <DollarSign size={13} className="mr-1 inline" /> Precificação
        </TabBtn>
        <TabBtn active={aba === "produtividade"} onClick={() => setAba("produtividade")}>
          <Gauge size={13} className="mr-1 inline" /> Produtos &amp; Produtividade
        </TabBtn>
      </div>

      {/* Onda M0: tipo de empresa no Hub (modo + ramo) — no topo do módulo Projetos */}
      {aba === "projetos" && <HubPerfilCard companyId={companyId} />}

      {aba === "precificacao" ? (
        <PrecificacaoConfigPanel companyId={companyId} />
      ) : aba === "produtividade" ? (
        <ProdutividadePanel companyId={companyId} />
      ) : loading || !config ? (
        <div className="rounded-2xl border border-[#3D2314]/8 bg-white p-16 text-center shadow-sm">
          <Loader2 className="mx-auto animate-spin text-[#C8941A]" size={28} />
          <p className="mt-3 text-sm text-[#3D2314]/60">Carregando configurações…</p>
        </div>
      ) : (
        <>
      {temPrecificacao && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#C8941A]/30 bg-[#FBF4E4] p-3 text-sm text-[#3D2314]">
          <span>Seu catálogo usa a <b>Precificação</b> (custo fixo por m² + margens). O BDI abaixo só vale para serviços <b>sem precificação própria</b>.</span>
          <button
            type="button"
            onClick={() => setAba("precificacao")}
            className="inline-flex items-center gap-1 rounded-md border border-[#C8941A]/40 bg-white px-2.5 py-1 text-xs font-medium text-[#9c7214] hover:bg-[#FBF4E4]"
          >
            <DollarSign className="h-3.5 w-3.5" /> Abrir Precificação
          </button>
        </div>
      )}
      {erro && (
        <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{erro}</div>
      )}
      {aviso && (
        <div className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
          ✓ {aviso}
        </div>
      )}

      {/* SECAO 1: BDI Hero */}
      <section className="mb-6 rounded-2xl border border-[#3D2314]/8 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <Sliders size={16} className="text-[#C8941A]" />
          <h2
            className="text-base font-medium text-[#3D2314]"
            style={{ fontFamily: "var(--ps-font-body)", fontStyle: "normal" }}
          >
            BDI — Benefícios e Despesas Indiretas
          </h2>
        </div>

        {/* Presets */}
        <div className="mb-4 flex flex-wrap gap-2">
          <span className="flex items-center gap-1 text-xs uppercase tracking-wider text-[#3D2314]/50">
            Presets:
            <AjudaCampo chave="projetos.bdi.preset" rota="/dashboard/projetos/configuracoes" />
          </span>
          {PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => setPresetParaAplicar(p.id)}
              className="rounded-full border border-[#3D2314]/12 bg-white px-3 py-1 text-xs font-medium text-[#3D2314] transition-colors hover:border-[#C8941A] hover:bg-[#C8941A]/5 hover:text-[#C8941A]"
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Sliders */}
          <div className="space-y-2.5">
            <BdiSlider
              label="Administração Central (AC)"
              ajuda="projetos.bdi.administracao_central"
              valor={config.bdi_admin_central_pct}
              onChange={(v) => setField("bdi_admin_central_pct", v)}
              cor="gray"
            />
            <BdiSlider
              label="Seguros (SG)"
              ajuda="projetos.bdi.seguros"
              valor={config.bdi_seguros_pct}
              onChange={(v) => setField("bdi_seguros_pct", v)}
              cor="gray"
              max={10}
            />
            <BdiSlider
              label="Riscos (RI)"
              ajuda="projetos.bdi.riscos"
              valor={config.bdi_riscos_pct}
              onChange={(v) => setField("bdi_riscos_pct", v)}
              cor="gray"
              max={10}
            />
            <BdiSlider
              label="Garantias (GA)"
              ajuda="projetos.bdi.garantia"
              valor={config.bdi_garantias_pct}
              onChange={(v) => setField("bdi_garantias_pct", v)}
              cor="gray"
              max={10}
            />
            <BdiSlider
              label="Despesas Financeiras (DF)"
              ajuda="projetos.bdi.despesas_financeiras"
              valor={config.bdi_despesas_financeiras_pct}
              onChange={(v) => setField("bdi_despesas_financeiras_pct", v)}
              cor="gray"
              max={10}
            />
            <BdiSlider
              label="Lucro (LU)"
              ajuda="projetos.bdi.lucro"
              valor={config.bdi_lucro_pct}
              onChange={(v) => setField("bdi_lucro_pct", v)}
              cor="gold"
              destaque
            />
            <BdiSlider
              label="Impostos (IM)"
              ajuda="projetos.bdi.impostos"
              valor={config.bdi_impostos_pct}
              onChange={(v) => setField("bdi_impostos_pct", v)}
              cor="brown"
              max={20}
            />
          </div>

          {/* Preview */}
          <BdiPreview
            componentes={componentes}
            bdiTotalPct={config.bdi_total_pct}
            salvo={salvo}
            impactos={impactos}
            margemAlvoPct={config.margem_alvo_pct}
            margemMinimaPct={config.margem_minima_pct}
            impactosErro={impactosErro}
          />
        </div>
      </section>

      {/* SECAO 2: Margens */}
      <section className="mb-6 rounded-2xl border border-[#3D2314]/8 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <Target size={16} className="text-[#C8941A]" />
          <h2
            className="text-base font-medium text-[#3D2314]"
            style={{ fontFamily: "var(--ps-font-body)", fontStyle: "normal" }}
          >
            Margens de referência
          </h2>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <CampoNumero
            label="Margem alvo (%)"
            ajuda="projetos.config.margem_alvo"
            hint="Meta de margem aparente que serviços devem atingir"
            valor={config.margem_alvo_pct}
            onChange={(v) => setField("margem_alvo_pct", v)}
          />
          <CampoNumero
            label="Margem mínima (%)"
            ajuda="projetos.config.margem_minima"
            hint="Abaixo deste valor, o serviço é destacado em vermelho e bloqueia propostas"
            valor={config.margem_minima_pct}
            onChange={(v) => setField("margem_minima_pct", v)}
          />
        </div>
        <p className="mt-3 text-xs text-[#3D2314]/60">
          Serviços com margem aparente abaixo da mínima são destacados em
          vermelho no catálogo e bloqueiam aprovação de propostas.
        </p>
      </section>

      {/* SECAO 3: Defaults operacionais */}
      <section className="mb-6 rounded-2xl border border-[#3D2314]/8 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <FileText size={16} className="text-[#C8941A]" />
          <h2
            className="text-base font-medium text-[#3D2314]"
            style={{ fontFamily: "var(--ps-font-body)", fontStyle: "normal" }}
          >
            Defaults operacionais
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <CampoNumero
            label="Validade da proposta (dias)"
            ajuda="projetos.config.validade_proposta"
            hint="Prazo padrão antes da proposta expirar"
            valor={config.validade_proposta_dias}
            onChange={(v) => setField("validade_proposta_dias", v)}
            inteiro
          />
          <CampoNumero
            label="Prazo de pagamento padrão (dias)"
            ajuda="projetos.config.prazo_pagamento"
            hint="Prazo entre emissão da fatura e vencimento"
            valor={config.prazo_pagamento_padrao_dias}
            onChange={(v) => setField("prazo_pagamento_padrao_dias", v)}
            inteiro
          />
          <CampoNumero
            label="Dias úteis por mês"
            ajuda="projetos.config.dias_uteis_mes"
            hint="Base do cálculo de consumo por período no catálogo (padrão 22)"
            valor={config.dias_uteis_mes}
            onChange={(v) => setField("dias_uteis_mes", v)}
            inteiro
          />
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-3">
          <CampoTexto
            label="Prefixo de orçamento"
            ajuda="projetos.config.prefixo_orcamento"
            valor={config.prefixo_orcamento}
            onChange={(v) => setField("prefixo_orcamento", v)}
            placeholder="ORC"
          />
          <CampoTexto
            label="Prefixo de obra"
            ajuda="projetos.config.prefixo_obra"
            valor={config.prefixo_obra}
            onChange={(v) => setField("prefixo_obra", v)}
            placeholder="OBR"
          />
          <CampoTexto
            label="Prefixo de proposta"
            ajuda="projetos.config.prefixo_proposta"
            valor={config.prefixo_proposta}
            onChange={(v) => setField("prefixo_proposta", v)}
            placeholder="PROP"
          />
        </div>
        <p className="mt-2 text-xs text-[#3D2314]/60">
          Exemplo gerado: <span className="font-mono text-[#3D2314]">{exemploNumero}</span>
        </p>

        {/* Permissoes */}
        <div className="mt-6 border-t border-[#3D2314]/8 pt-5">
          <div className="mb-3 flex items-center gap-2">
            <Lock size={14} className="text-[#3D2314]/60" />
            <h3 className="text-sm font-medium uppercase tracking-wider text-[#3D2314]/60">
              Permissões
            </h3>
          </div>
          <div className="space-y-2">
            <Toggle
              label="Vendedor pode alterar preço final"
            ajuda="projetos.config.vendedor_altera_preco"
              hint="Permite ajustar preço final fora do CPU"
              valor={!!config.vendedor_pode_alterar_preco}
              onChange={(v) => setField("vendedor_pode_alterar_preco", v)}
            />
            <Toggle
              label="Vendedor pode aprovar proposta"
            ajuda="projetos.config.vendedor_aprova_proposta"
              hint="Sem precisar de revisão de supervisor"
              valor={!!config.vendedor_pode_aprovar_proposta}
              onChange={(v) => setField("vendedor_pode_aprovar_proposta", v)}
            />
          </div>
        </div>

        {/* No roadmap — recursos planejados, fora do caminho principal (não são toggles: ainda não fazem nada) */}
        <div className="mt-6 border-t border-[#3D2314]/8 pt-5">
          <div className="mb-1 flex items-center gap-2">
            <Repeat size={14} className="text-[#3D2314]/40" />
            <h3 className="text-sm font-medium uppercase tracking-wider text-[#3D2314]/50">
              No roadmap · em breve
            </h3>
          </div>
          <p className="mb-3 text-xs text-[#3D2314]/50">
            Recursos planejados. Ainda não estão ativos e não mudam nada hoje — ficam aqui só para você saber o que vem.
          </p>
          <ul className="space-y-2" data-testid="config-roadmap">
            {ROADMAP.map((r) => (
              <li
                key={r.ajuda}
                className="flex items-start justify-between gap-3 rounded-xl border border-dashed border-[#3D2314]/12 bg-[#FAF7F2]/50 p-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-sm text-[#3D2314]/70">
                    {r.label}
                    <AjudaCampo chave={r.ajuda} rota="/dashboard/projetos/configuracoes" />
                  </div>
                  <p className="mt-0.5 text-xs text-[#3D2314]/50">{r.hint}</p>
                </div>
                <span className="shrink-0 rounded-full bg-[#3D2314]/8 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider text-[#3D2314]/50">
                  Em breve
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Modal confirmar preset */}
      {presetParaAplicar && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#3D2314]/60 p-4"
          onClick={() => !aplicandoPreset && setPresetParaAplicar(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              className="text-lg font-medium text-[#3D2314]"
              style={{ fontFamily: "var(--ps-font-body)", fontStyle: "normal" }}
            >
              Aplicar preset?
            </h3>
            <p className="mt-2 text-sm text-[#3D2314]/70">
              {PRESETS.find((p) => p.id === presetParaAplicar)?.descricao}
              <br />
              <span className="text-yellow-700">
                Vai sobrescrever os valores atuais de BDI.
              </span>
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setPresetParaAplicar(null)}
                disabled={aplicandoPreset}
                className="rounded-lg border border-[#3D2314]/12 bg-white px-4 py-2 text-sm text-[#3D2314] hover:bg-[#3D2314]/5 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                onClick={aplicarPreset}
                disabled={aplicandoPreset}
                className="inline-flex items-center gap-2 rounded-lg bg-[#3D2314] px-4 py-2 text-sm font-medium text-[#FAF7F2] hover:bg-[#3D2314]/90 disabled:opacity-50"
              >
                {aplicandoPreset && <Loader2 size={14} className="animate-spin" />}
                Aplicar preset
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </main>
  );
}

function TabBtn({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
        active ? "border-[#C8941A] text-[#3D2314]" : "border-transparent text-[#3D2314]/50 hover:text-[#3D2314]/80"
      }`}
    >
      {children}
    </button>
  );
}

function SaveIndicator({
  state,
  savedAt,
}: {
  state: "idle" | "saving" | "saved" | "error";
  savedAt: Date | null;
}) {
  if (state === "saving") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#C8941A]/15 px-3 py-1 text-xs font-medium text-[#C8941A]">
        <Loader2 size={12} className="animate-spin" />
        Salvando…
      </span>
    );
  }
  if (state === "saved" && savedAt) {
    const hh = savedAt.getHours().toString().padStart(2, "0");
    const mm = savedAt.getMinutes().toString().padStart(2, "0");
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
        <CheckCircle2 size={12} />
        Salvo às {hh}:{mm}
      </span>
    );
  }
  if (state === "error") {
    return (
      <span className="rounded-full bg-red-50 px-3 py-1 text-xs font-medium text-red-700">
        Erro ao salvar
      </span>
    );
  }
  return null;
}

function CampoNumero({
  label,
  hint,
  ajuda,
  valor,
  onChange,
  inteiro = false,
}: {
  label: string;
  hint?: string;
  ajuda?: string;
  valor: number | null;
  onChange: (v: number | null) => void;
  inteiro?: boolean;
}) {
  return (
    <label className="block">
      <span className="mb-1 flex items-center gap-1 text-xs uppercase tracking-wider text-[#3D2314]/60">
        {label} {ajuda && <AjudaCampo chave={ajuda} rota="/dashboard/projetos/configuracoes" />}
      </span>
      <CampoDecimal
        testId={ajuda ? `campo-${ajuda}` : undefined}
        step={inteiro ? 1 : 0.01}
        value={valor}
        onChange={onChange}
        className="w-full rounded-lg !border !border-[#3D2314]/12 !bg-white px-4 py-2 text-right font-mono text-sm !text-[#3D2314] placeholder:!text-[#3D2314]/40 focus:!border-[#C8941A] focus:outline-none focus:ring-2 focus:ring-[#C8941A]/20 transition-colors"
      />
      {hint && <p className="mt-1 text-[11px] text-[#3D2314]/50">{hint}</p>}
    </label>
  );
}

function CampoTexto({
  label,
  ajuda,
  valor,
  onChange,
  placeholder,
}: {
  label: string;
  ajuda?: string;
  valor: string | null;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 flex items-center gap-1 text-xs uppercase tracking-wider text-[#3D2314]/60">
        {label} {ajuda && <AjudaCampo chave={ajuda} rota="/dashboard/projetos/configuracoes" />}
      </span>
      <input
        type="text"
        value={valor ?? ""}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        maxLength={10}
        className="w-full rounded-lg !border !border-[#3D2314]/12 !bg-white px-4 py-2 font-mono text-sm uppercase !text-[#3D2314] placeholder:!text-[#3D2314]/40 focus:!border-[#C8941A] focus:outline-none focus:ring-2 focus:ring-[#C8941A]/20 transition-colors"
      />
    </label>
  );
}

function Toggle({
  label,
  ajuda,
  hint,
  valor,
  onChange,
  disabled = false,
  badge,
}: {
  label: string;
  ajuda?: string;
  hint: string;
  valor: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  badge?: string;
}) {
  return (
    <label className={`flex items-start justify-between gap-3 rounded-xl border border-[#3D2314]/8 bg-white p-3 ${disabled ? "cursor-not-allowed opacity-70" : "cursor-pointer hover:bg-[#FAF7F2]"}`}>
      <div className="flex-1">
        <div className="text-sm font-medium text-[#3D2314]">
          {label}
          {ajuda && (
            <span className="ml-1 inline-flex align-middle" onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>
              <AjudaCampo chave={ajuda} rota="/dashboard/projetos/configuracoes" />
            </span>
          )}
          {badge && (
            <span className="ml-2 rounded-full bg-[#3D2314]/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#3D2314]/60">{badge}</span>
          )}
        </div>
        <div className="text-xs text-[#3D2314]/60">{hint}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={valor}
        disabled={disabled}
        onClick={() => { if (!disabled) onChange(!valor); }}
        className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
          disabled ? "bg-[#3D2314]/15 cursor-not-allowed" : valor ? "bg-[#C8941A]" : "bg-[#3D2314]/15"
        }`}
      >
        <span
          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
            valor ? "translate-x-5" : "translate-x-0.5"
          }`}
        />
      </button>
    </label>
  );
}
