"use client";
// P&M · Painel de Jobs (PM-K, blueprint v8 tela 15): 6 indicadores, 8 gráficos, filtro de 13 campos, opções salvas
// por usuário, PDF/Excel e Insights com IA. Só leitura de jobs/rodadas/horas (RLS por empresa); nada é lançado.
// Job parado há mais de 180 dias e não concluído = "Encerrado (legado)", fora dos números (decisão CEO 05/10).

import { useCallback, useEffect, useMemo, useState } from "react";
import { Filter, Save, Trash2, FileDown, FileSpreadsheet, Sparkles } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from "recharts";
import { supabase } from "@/lib/supabase";
import { useCompanyIds } from "@/lib/useCompanyIds";
import EmpresaNaoResolvida from "@/components/pm/EmpresaNaoResolvida";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { PaginaPremium } from "@/components/comum/PaginaPremium"; // kit RD-106 — casco único da tela (largura/fundo/cabeçalho)
import { FaixaKpi } from "@/components/comum/FaixaKpi"; // kit RD-106 — faixa de indicadores (tokens --ps-*)
import { CardGrafico } from "@/components/comum/CardGrafico"; // kit RD-106 — casco de gráfico (título + "?" + altura + vazio)
import { corSerie } from "@/theme/grafico-tema"; // cores das séries pelos tokens --ps-grafico-1..8 (nunca hex solto)
import { erroAmigavel } from "@/lib/erroAmigavel";
import { exportarPDF, type Coluna } from "@/lib/export/relatorioLista";
import {
  CABECALHO_FLUXO, SITUACOES, SAUDE, contarFiltroPainel, filtrarJobs, graficos, indicadores, legado, limparFiltroPainel, linhaParaArray, linhasFluxo, resumoParaIA, saudeDoJob, saudePortfolio,
  type Barra, type FiltroPainel, type Hora, type JobPainel, type LinhaFluxo, type Nomes, type Rodada, type SaudeChave, type TempoPadrao,
} from "@/lib/pm/painel";

type Nome = { id: string; nome: string };
type Opcao = { id: string; nome: string; filtros: FiltroPainel };
// Tamanho dos rótulos dos eixos recharts (SVG precisa de número; não é texto de tela, mas evitamos o literal solto).
const FS_TICK = 11;
// RD-106: o recharts, sem cor explícita, pinta eixos/ticks/tooltip nas cores PADRÃO da biblioteca (cinza nos eixos,
// branco/cinza-claro no tooltip), que o navegador renderiza como cor cravada. Fixamos tudo nos tokens do padrão de
// tela (--ps-*), sem cor solta.
const EIXO_STROKE = "var(--ps-borda)";
const TICK_ESTILO = { fontSize: FS_TICK, fill: "var(--ps-texto-suave)" } as const;
const TOOLTIP_ESTILO = { background: "var(--ps-superficie)", border: "1px solid var(--ps-borda)", borderRadius: "var(--ps-raio-campo)", fontSize: "var(--ps-fs-sm)" } as const;
const TOOLTIP_TEXTO = { color: "var(--ps-texto)" } as const;
const TOOLTIP_CURSOR = { fill: "color-mix(in srgb, var(--ps-texto) 6%, transparent)" } as const;
const cartao = "rounded-2xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-4";
const campo = "w-full rounded-lg border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-2 py-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-estrutura)] min-h-[40px]";
const rotulo = "mb-1 block text-[length:var(--ps-fs-xs)] font-semibold uppercase tracking-wider text-[color:var(--ps-texto-suave)]";
// PDF = arquivo gerado (pdf-lib), nunca a impressão do navegador (window.print): o diálogo de impressão é modal e PARA a aba inteira até ser
// fechado — no mapeamento da P&M (10/10) o clique em "PDF" deixava o navegador congelado. Mesmas colunas do Excel.
const COLUNAS_PDF: Coluna<LinhaFluxo>[] = CABECALHO_FLUXO.map((header, i) => ({
  header, get: (l: LinhaFluxo) => linhaParaArray(l)[i], peso: i === 1 ? 3 : i === 2 || i === 3 ? 2 : 1, align: i >= 6 ? "right" as const : "left" as const,
}));
const fmt = (n: number | null, suf = "") => (n === null ? "—" : `${n.toLocaleString("pt-BR")}${suf}`);
// Cor de cada situação da saúde — só tokens do padrão de tela (RD-106, sem hex cravado).
const SAUDE_COR: Record<SaudeChave, string> = { no_prazo: "var(--ps-verde)", em_risco: "var(--ps-amarelo)", estourado: "var(--ps-vermelho)" };
const SAUDE_ROTULO: Record<SaudeChave, string> = { no_prazo: "No prazo", em_risco: "Em risco", estourado: "Estourado" };

function Multi({ valor, opcoes, onChange }: { valor?: string[]; opcoes: Nome[]; onChange: (v: string[]) => void }) {
  // RD-95: a ajuda ("?") deste controle vem do rótulo ao lado — cada uso traz <AjudaCampo> no <label> do filtro.
  // data-ajuda marca essa cobertura pelo rótulo para a varredura de "?" sem renderar um segundo ícone; `contents`
  // não gera caixa, então o layout do <select> não muda.
  return (
    <span data-ajuda="rotulo" className="contents">
      <select multiple className={campo + " h-[84px]"} value={valor ?? []} onChange={(e) => onChange([...e.target.selectedOptions].map((o) => o.value))}>
        {opcoes.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
      </select>
    </span>
  );
}

function GraficoBarras({ titulo, dados, cor, ajuda }: { titulo: string; dados: Barra[]; cor?: string; ajuda?: string }) {
  // kit RD-106: casco CardGrafico (título + "?" + estado vazio); cor da série pelos tokens --ps-grafico-* (corSerie).
  return (
    <CardGrafico titulo={titulo} ajudaChave={ajuda} vazio={dados.length === 0} mensagemVazio="Sem dados no filtro." altura={Math.max(160, dados.length * 28 + 30)}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={dados} layout="vertical" margin={{ left: 8, right: 16 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={EIXO_STROKE} horizontal={false} />
          <XAxis type="number" allowDecimals={false} stroke={EIXO_STROKE} tick={TICK_ESTILO} />
          <YAxis type="category" dataKey="nome" width={120} stroke={EIXO_STROKE} tick={TICK_ESTILO} />
          <Tooltip cursor={TOOLTIP_CURSOR} contentStyle={TOOLTIP_ESTILO} labelStyle={TOOLTIP_TEXTO} itemStyle={TOOLTIP_TEXTO} />
          <Bar dataKey="valor" fill={cor ?? corSerie(0)} radius={[0, 4, 4, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </CardGrafico>
  );
}

export default function PainelJobsPage() {
  const { selInfo, companyIds, loading: carregandoEmpresa, companies } = useCompanyIds();
  const empresa = selInfo.tipo === "empresa" && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null);
  const [jobs, setJobs] = useState<JobPainel[]>([]);
  const [rodadas, setRodadas] = useState<Rodada[]>([]);
  const [horas, setHoras] = useState<Hora[]>([]);
  const [tempos, setTempos] = useState<Map<string, TempoPadrao>>(new Map());
  const [nomes, setNomes] = useState<Nomes>({ clientes: {}, responsaveis: {}, servicos: {}, grupoDoCliente: {} });
  const [listas, setListas] = useState<{ clientes: Nome[]; grupos: Nome[]; campanhas: Nome[]; responsaveis: Nome[]; servicos: Nome[] }>({ clientes: [], grupos: [], campanhas: [], responsaveis: [], servicos: [] });
  const [opcoes, setOpcoes] = useState<Opcao[]>([]);
  const [rascunho, setRascunho] = useState<FiltroPainel>({});
  const [filtro, setFiltro] = useState<FiltroPainel>({});
  const [filtroAberto, setFiltroAberto] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [nomeOpcao, setNomeOpcao] = useState("");
  const [insights, setInsights] = useState<{ titulo: string; detalhe: string }[] | null>(null);
  const [avisoIA, setAvisoIA] = useState<string | null>(null);
  const [gerando, setGerando] = useState(false);
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [saudeFiltro, setSaudeFiltro] = useState<SaudeChave | null>(null);

  const carregarOpcoes = useCallback(async () => {
    if (!empresa) return;
    const { data } = await supabase.from("agency_painel_opcao").select("id, nome, filtros").eq("company_id", empresa).is("excluido_em", null).order("criado_em");
    setOpcoes((data ?? []) as Opcao[]);
  }, [empresa]);

  useEffect(() => {
    if (!empresa) { setCarregando(false); return; }
    let vivo = true;
    setCarregando(true); setErro(null);
    void (async () => {
      const [j, r, h, cl, gr, ca, sv, eq, tp] = await Promise.all([
        supabase.from("agency_jobs").select("id, numero, titulo, status, prioridade, cliente_id, campanha_id, responsavel_id, servico_id, tipo, data_inicio, data_prazo, data_entrega, created_at, updated_at, rodada_ajuste, horas_estimadas, horas_realizadas").eq("company_id", empresa).is("excluido_em", null).limit(5000),
        supabase.from("agency_job_rodadas").select("job_id, motivo").eq("company_id", empresa).limit(20000),
        supabase.from("agency_timesheet").select("user_id, cliente_id, horas, job_id").eq("company_id", empresa).limit(50000),
        supabase.from("agency_clientes").select("id, nome, nome_fantasia, grupo_id").eq("company_id", empresa).limit(2000),
        supabase.from("agency_grupos_clientes").select("id, nome").eq("company_id", empresa),
        supabase.from("agency_campanhas").select("id, nome").eq("company_id", empresa).is("excluido_em", null),
        supabase.from("agency_servico").select("id, nome").eq("company_id", empresa),
        supabase.rpc("fn_usuarios_da_empresa", { p_company_id: empresa }),
        // Tempo padrão por tipo de entrega (últimas 4 semanas). Só leitura; função STABLE com guarda de empresa.
        supabase.rpc("fn_pm_tempo_padrao_entrega", { p_company_id: empresa }),
      ]);
      if (!vivo) return;
      if (j.error) { setErro(erroAmigavel(j.error, "Não foi possível carregar o painel de jobs. Tente de novo.")); setCarregando(false); return; }
      const clientes = ((cl.data ?? []) as { id: string; nome: string; nome_fantasia: string | null; grupo_id: string | null }[]);
      const equipe = ((eq.data ?? []) as { id: string; full_name: string | null; email: string | null }[]).map((u) => ({ id: u.id, nome: u.full_name || u.email || "Usuário" }));
      const servicos = (sv.data ?? []) as Nome[];
      setJobs((j.data ?? []) as JobPainel[]);
      setRodadas((r.data ?? []) as Rodada[]);
      setHoras((h.data ?? []) as Hora[]);
      // mapa por serviço → tempo padrão do tipo (só entra quem tem servico_id; a linha "(sem tipo)" não casa com job).
      setTempos(new Map(((tp.data ?? []) as TempoPadrao[]).filter((t) => t.servico_id).map((t) => [t.servico_id as string, t])));
      setNomes({
        clientes: Object.fromEntries(clientes.map((c) => [c.id, c.nome_fantasia || c.nome])),
        responsaveis: Object.fromEntries(equipe.map((u) => [u.id, u.nome])),
        servicos: Object.fromEntries(servicos.map((s) => [s.id, s.nome])),
        grupoDoCliente: Object.fromEntries(clientes.map((c) => [c.id, c.grupo_id])),
      });
      setListas({ clientes: clientes.map((c) => ({ id: c.id, nome: c.nome_fantasia || c.nome })), grupos: (gr.data ?? []) as Nome[], campanhas: (ca.data ?? []) as Nome[], responsaveis: equipe, servicos });
      setCarregando(false);
    })();
    void carregarOpcoes();
    return () => { vivo = false; };
  }, [empresa, carregarOpcoes]);

  const visiveis = useMemo(() => filtrarJobs(jobs, filtro, nomes), [jobs, filtro, nomes]);
  const ids = useMemo(() => new Set(visiveis.map((j) => j.id)), [visiveis]);
  const rodadasVis = useMemo(() => rodadas.filter((r) => ids.has(r.job_id)), [rodadas, ids]);
  const ind = useMemo(() => indicadores(visiveis, rodadasVis, horas), [visiveis, rodadasVis, horas]);
  const gr = useMemo(() => graficos(visiveis, rodadasVis, horas, nomes), [visiveis, rodadasVis, horas, nomes]);
  const saude = useMemo(() => saudePortfolio(visiveis, nomes), [visiveis, nomes]);
  // "por projeto": as entregas abertas com saúde, narradas pelo chip selecionado (ou todas).
  const saudeJobs = useMemo(
    () => visiveis.map((j) => ({ j, s: saudeDoJob(j) })).filter((x) => x.s !== null && (!saudeFiltro || x.s === saudeFiltro)),
    [visiveis, saudeFiltro],
  );
  const fluxo = useMemo(() => linhasFluxo(visiveis, rodadasVis, nomes, horas, undefined, tempos), [visiveis, rodadasVis, nomes, horas, tempos]);
  const nLegado = useMemo(() => jobs.filter((j) => legado(j)).length, [jobs]);
  const nFiltros = contarFiltroPainel(filtro);

  const set = <K extends keyof FiltroPainel>(k: K, v: FiltroPainel[K]) => setRascunho((f) => ({ ...f, [k]: v }));
  const aplicar = () => { setFiltro(limparFiltroPainel(rascunho)); setInsights(null); };
  const limpar = () => { setRascunho({}); setFiltro({}); setInsights(null); };

  async function salvarOpcao() {
    const nome = nomeOpcao.trim();
    if (!empresa || !nome) return;
    const { error } = await supabase.from("agency_painel_opcao").insert({ company_id: empresa, nome, filtros: limparFiltroPainel(rascunho) });
    if (error) { setErro(erroAmigavel(error, "Não foi possível salvar a visão. Tente de novo.")); return; }
    setNomeOpcao(""); await carregarOpcoes();
  }
  async function apagarOpcao(o: Opcao) {
    const { error } = await supabase.from("agency_painel_opcao").update({ excluido_em: new Date().toISOString() }).eq("id", o.id);
    if (error) setErro(erroAmigavel(error, "Não foi possível apagar a visão. Tente de novo.")); else await carregarOpcoes();
  }
  async function excel() {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.aoa_to_sheet([CABECALHO_FLUXO, ...fluxo.map(linhaParaArray)]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Fluxo de trabalho");
    XLSX.writeFile(wb, `painel-de-jobs-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }
  async function pdf() {
    if (gerandoPdf) return;
    setGerandoPdf(true);
    try {
      const nomeEmpresa = (companies as { id: string; nome_fantasia?: string | null; razao_social?: string | null }[]).find((c) => c.id === empresa);
      await exportarPDF({
        titulo: "Painel de Jobs - fluxo de trabalho",
        empresa: nomeEmpresa?.nome_fantasia || nomeEmpresa?.razao_social || "Empresa",
        filtros: `${ind.total} jobs · ${nFiltros ? `${nFiltros} filtro(s) aplicado(s)` : "sem filtro"} · alterações ${fmt(ind.alteracoes)} · realizado/estimado ${ind.realizadoSobreEstimado === null ? "—" : `${fmt(ind.realizadoSobreEstimado)}%`}`,
        emitidoEmISO: new Date().toISOString(),
      }, COLUNAS_PDF, fluxo);
    } catch { setErro("Não foi possível gerar o PDF agora. Tente de novo ou use o Excel."); }
    setGerandoPdf(false);
  }
  async function gerarInsights() {
    if (!empresa) return;
    setGerando(true); setAvisoIA(null); setInsights(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch("/api/pm/painel/insights", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token ?? ""}` },
        body: JSON.stringify({ companyId: empresa, resumo: resumoParaIA(ind, gr) }),
      });
      const j = await res.json();
      if (j.ok) setInsights(j.insights); else setAvisoIA(j.aviso || j.erro || "Não foi possível gerar agora.");
    } catch { setAvisoIA("Não foi possível gerar agora."); }
    setGerando(false);
  }

  if (!empresa) return <EmpresaNaoResolvida carregando={carregandoEmpresa} temEmpresa={companies.length > 0} tela="o Painel de Jobs" />;

  const cartoes: { r: string; v: string; d?: string; a: string }[] = [
    { r: "Total de jobs", v: fmt(ind.total), a: "pm.painel_jobs.ind_total" },
    { r: "Alterações", v: fmt(ind.alteracoes), d: `média ${fmt(ind.mediaAlteracoes)} por job`, a: "pm.painel_jobs.ind_alteracoes" },
    { r: "Realizado / estimado", v: ind.realizadoSobreEstimado === null ? "—" : `${fmt(ind.realizadoSobreEstimado)}%`, d: `${fmt(ind.realizado)} h de ${fmt(ind.estimado)} h`, a: "pm.painel_jobs.ind_realizado_estimado" },
    { r: "Dias da conclusão", v: fmt(ind.diasConclusao), d: "média dos concluídos", a: "pm.painel_jobs.ind_dias_conclusao" },
    { r: "Dias de atraso", v: fmt(ind.diasAtraso), d: "média dos abertos vencidos", a: "pm.painel_jobs.ind_dias_atraso" },
    { r: "Média de alterações", v: fmt(ind.mediaAlteracoes), d: "por job", a: "pm.painel_jobs.ind_media_alteracoes" },
  ];

  return (
    <PaginaPremium
      titulo="Painel de Jobs"
      subtitulo={`${ind.total} jobs no filtro${nLegado > 0 && !filtro.incluir_legado ? ` · ${nLegado} encerrados (legado) fora dos números` : ""}`}
      acaoPrincipal={(
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button onClick={() => setFiltroAberto((v) => !v)} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 text-[length:var(--ps-fs-sm)]"><Filter size={14} /> Filtro{nFiltros ? ` (${nFiltros})` : ""}</button>
          <AjudaCampo chave="pm.painel_jobs.acao_filtro" />
          <button onClick={excel} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 text-[length:var(--ps-fs-sm)]"><FileSpreadsheet size={14} /> Excel</button>
          <AjudaCampo chave="pm.painel_jobs.acao_excel" />
          <button onClick={pdf} disabled={gerandoPdf} data-testid="painel-pdf" className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 text-[length:var(--ps-fs-sm)] disabled:opacity-50"><FileDown size={14} /> {gerandoPdf ? "Gerando…" : "PDF"}</button>
          <AjudaCampo chave="pm.painel_jobs.acao_pdf" />
          <button onClick={gerarInsights} disabled={gerando || ind.total === 0} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[var(--ps-estrutura)] px-3 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-contraste)] disabled:opacity-50"><Sparkles size={14} /> {gerando ? "Analisando…" : "Insights com IA"}</button>
          <AjudaCampo chave="pm.painel_jobs.acao_insights" />
        </div>
      )}
    >
        {erro && <div className="mb-3 rounded-lg border border-[color:var(--ps-vermelho)] bg-[var(--ps-superficie)] p-3 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-vermelho)]">{erro}</div>}
        {/* RD-51 (Pdois 07/10): número zerado nunca calado — diz se a empresa não tem job ou se o filtro esconde todos */}
        {!carregando && !erro && jobs.length === 0 && (
          <div className="mb-3 rounded-lg border border-[color:var(--ps-destaque)] bg-[color-mix(in_srgb,var(--ps-destaque)_12%,transparent)] p-3 text-[length:var(--ps-fs-sm)]" role="status" data-testid="painel-sem-jobs">
            A empresa ainda não tem jobs cadastrados — o painel se preenche quando a Pauta tiver jobs.
          </div>
        )}
        {!carregando && !erro && jobs.length > 0 && visiveis.length === 0 && (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-[color:var(--ps-destaque)] bg-[color-mix(in_srgb,var(--ps-destaque)_12%,transparent)] p-3 text-[length:var(--ps-fs-sm)]" role="status" data-testid="painel-filtro-escondendo">
            <span>A empresa tem {jobs.length} job(s), mas nenhum passa no filtro{nLegado === jobs.length && !filtro.incluir_legado ? " (todos são encerrados de legado, fora dos números por padrão)" : ""}.</span>
            <button className="rounded-lg bg-[var(--ps-estrutura)] px-3 py-1.5 text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-contraste)]" data-testid="painel-limpar-filtro"
              onClick={() => { const f = nLegado === jobs.length ? { incluir_legado: true } : {}; setFiltro(f); setRascunho(f); }}>
              {nLegado === jobs.length && !filtro.incluir_legado ? "Incluir os encerrados" : "Limpar filtro"}
            </button>
          </div>
        )}

        {filtroAberto && (
          <section className={cartao + " mb-4 print:hidden"}>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className={rotulo + " mb-0"}>Minhas opções:</span>
              {opcoes.length === 0 && <span className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">nenhuma salva ainda</span>}
              {opcoes.map((o) => (
                <span key={o.id} className="inline-flex items-center gap-1 rounded-full border border-[color:var(--ps-borda)] bg-[var(--ps-fundo)] px-2 py-1 text-[length:var(--ps-fs-xs)]">
                  <button onClick={() => { setRascunho(o.filtros); setFiltro(limparFiltroPainel(o.filtros)); setInsights(null); }}>{o.nome}</button>
                  <button aria-label={`Apagar ${o.nome}`} onClick={() => apagarOpcao(o)}><Trash2 size={12} /></button>
                </span>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="min-w-0"><label className={rotulo}>Cliente<AjudaCampo chave="pm.painel_jobs.filtro_cliente" /></label><Multi valor={rascunho.clientes} opcoes={listas.clientes} onChange={(v) => set("clientes", v)} /></div>
              <div className="min-w-0"><label className={rotulo}>Grupo de clientes<AjudaCampo chave="pm.painel_jobs.filtro_grupo" /></label><Multi valor={rascunho.grupos} opcoes={listas.grupos} onChange={(v) => set("grupos", v)} /></div>
              <div className="min-w-0"><label className={rotulo}>Campanha<AjudaCampo chave="pm.painel_jobs.filtro_campanha" /></label><Multi valor={rascunho.campanhas} opcoes={listas.campanhas} onChange={(v) => set("campanhas", v)} /></div>
              <div className="min-w-0"><label className={rotulo}>Responsável<AjudaCampo chave="pm.painel_jobs.filtro_responsavel" /></label><Multi valor={rascunho.responsaveis} opcoes={listas.responsaveis} onChange={(v) => set("responsaveis", v)} /></div>
              <div className="min-w-0"><label className={rotulo}>Peça / serviço<AjudaCampo chave="pm.painel_jobs.filtro_servico" /></label><Multi valor={rascunho.servicos} opcoes={listas.servicos} onChange={(v) => set("servicos", v)} /></div>
              <div className="min-w-0"><label className={rotulo}>Situação<AjudaCampo chave="pm.painel_jobs.filtro_situacao" /></label><Multi valor={rascunho.status} opcoes={SITUACOES.map((s) => ({ id: s.v, nome: s.l }))} onChange={(v) => set("status", v)} /></div>
              <div className="min-w-0"><label className={rotulo}>Prioridade<AjudaCampo chave="pm.painel_jobs.filtro_prioridade" /></label><Multi valor={rascunho.prioridades} opcoes={["baixa", "media", "alta", "urgente"].map((p) => ({ id: p, nome: p }))} onChange={(v) => set("prioridades", v)} /></div>
              <div className="min-w-0"><label className={rotulo}>Título contém<AjudaCampo chave="pm.painel_jobs.filtro_titulo" /><input className={campo} value={rascunho.titulo ?? ""} onChange={(e) => set("titulo", e.target.value)} /></label></div>
              <div className="min-w-0"><label className={rotulo}>Código do job<AjudaCampo chave="pm.painel_jobs.filtro_codigo" /><input className={campo} value={rascunho.codigo ?? ""} onChange={(e) => set("codigo", e.target.value)} /></label></div>
              <div className="min-w-0"><label className={rotulo}>Data de<AjudaCampo chave="pm.painel_jobs.filtro_data_tipo" />
                <select className={campo} value={rascunho.data_tipo ?? "prazo"} onChange={(e) => set("data_tipo", e.target.value as FiltroPainel["data_tipo"])}>
                  <option value="prazo">Prazo</option><option value="criacao">Criação</option><option value="entrega">Entrega</option>
                </select></label></div>
              <div className="min-w-0"><label className={rotulo}>De<AjudaCampo chave="pm.painel_jobs.filtro_data_de" /><input type="date" className={campo} value={rascunho.data_de ?? ""} onChange={(e) => set("data_de", e.target.value)} /></label></div>
              <div className="min-w-0"><label className={rotulo}>Até<AjudaCampo chave="pm.painel_jobs.filtro_data_ate" /><input type="date" className={campo} value={rascunho.data_ate ?? ""} onChange={(e) => set("data_ate", e.target.value)} /></label></div>
              <div className="min-w-0"><label className={rotulo}>Atrasados<AjudaCampo chave="pm.painel_jobs.filtro_atrasados" />
                <select className={campo} value={rascunho.atrasados ?? ""} onChange={(e) => set("atrasados", (e.target.value || undefined) as FiltroPainel["atrasados"])}>
                  <option value="">Todos</option><option value="sim">Só atrasados</option><option value="nao">Sem atraso</option>
                </select></label></div>
            </div>
            <label className="mt-3 flex items-center gap-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]"><input type="checkbox" checked={!!rascunho.incluir_legado} onChange={(e) => set("incluir_legado", e.target.checked)} /> Incluir encerrados (legado: parados há mais de 180 dias)<AjudaCampo chave="pm.painel_jobs.filtro_incluir_legado" /></label>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button onClick={aplicar} className="min-h-[40px] rounded-lg bg-[var(--ps-estrutura)] px-4 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-contraste)]">Aplicar</button>
              <button onClick={limpar} className="min-h-[40px] rounded-lg border border-[color:var(--ps-borda)] px-4 text-[length:var(--ps-fs-sm)]">Limpar</button>
              <input className={campo + " !w-48"} placeholder="Nome da opção" value={nomeOpcao} onChange={(e) => setNomeOpcao(e.target.value)} />
              <AjudaCampo chave="pm.painel_jobs.nova_opcao" />
              <button onClick={salvarOpcao} disabled={!nomeOpcao.trim()} className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[color:var(--ps-borda)] px-3 text-[length:var(--ps-fs-sm)] disabled:opacity-50"><Save size={14} /> Salvar opção</button>
            </div>
          </section>
        )}

        {carregando ? <div className="py-16 text-center text-[color:var(--ps-texto-suave)]">Carregando…</div> : (
          <>
            {/* RD-106: os 6 indicadores no kit FaixaKpi (tokens --ps-*). Os valores vêm de indicadores() inalterado. */}
            <FaixaKpi itens={cartoes.map((c) => ({ rotulo: c.r, valor: c.v, apoio: c.d, ajudaChave: c.a }))} />

            {/* Portfólio — saúde das entregas abertas, consolidada por cliente e por projeto (e62bc8b6). */}
            <section className={cartao + " mt-4 mb-4"}>
              <h2 className="mb-2 flex items-center gap-1 text-[length:var(--ps-fs-sm)] font-semibold">
                Portfólio — saúde das entregas<AjudaCampo chave="pm.painel_jobs.saude_portfolio" />
              </h2>
              {/* Contagem + filtro: cada chip filtra a lista por projeto; "Todas" limpa. */}
              <div className="mb-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSaudeFiltro(null)}
                  aria-pressed={saudeFiltro === null}
                  className="rounded-full border px-3 py-1 text-[length:var(--ps-fs-xs)] font-semibold"
                  style={{ borderColor: "var(--ps-borda)", background: saudeFiltro === null ? "color-mix(in srgb, var(--ps-texto) 8%, transparent)" : "transparent", color: "var(--ps-texto)" }}
                >
                  Todas ({saude.total.total})
                </button>
                {SAUDE.map((s) => {
                  const cor = SAUDE_COR[s.v];
                  const ativo = saudeFiltro === s.v;
                  return (
                    <button
                      key={s.v}
                      type="button"
                      onClick={() => setSaudeFiltro(ativo ? null : s.v)}
                      aria-pressed={ativo}
                      className="rounded-full border px-3 py-1 text-[length:var(--ps-fs-xs)] font-semibold"
                      style={{ borderColor: cor, borderWidth: ativo ? 2 : 1, background: `color-mix(in srgb, ${cor} ${ativo ? 22 : 12}%, transparent)`, color: "var(--ps-texto)" }}
                    >
                      {s.l} ({saude.total[s.v]})
                    </button>
                  );
                })}
                {saude.total.sem_prazo > 0 && (
                  <span className="rounded-full border px-3 py-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]" style={{ borderColor: "var(--ps-borda)" }}>
                    Sem prazo ({saude.total.sem_prazo})
                  </span>
                )}
              </div>

              {saude.total.total === 0 && saude.total.sem_prazo === 0 ? (
                <p className="py-6 text-center text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Nenhuma entrega aberta no filtro. Dê um prazo aos jobs para acompanhar a saúde.</p>
              ) : (
                <div className="grid gap-4 lg:grid-cols-2">
                  {/* Por cliente */}
                  <div className="min-w-0 overflow-x-auto">
                    <h3 className="mb-1 text-[length:var(--ps-fs-xs)] font-semibold uppercase tracking-wider text-[color:var(--ps-texto-suave)]">Por cliente</h3>
                    <table className="w-full text-[length:var(--ps-fs-sm)]">
                      <thead>
                        <tr className="text-left text-[color:var(--ps-texto-suave)]">
                          <th className="py-1 pr-2 font-semibold"><span className="inline-flex items-center gap-1">Cliente<AjudaCampo chave="pm.painel_jobs.saude_col_cliente" /></span></th>
                          <th className="py-1 px-2 text-right font-semibold"><span className="inline-flex items-center justify-end gap-1">No prazo<AjudaCampo chave="pm.painel_jobs.saude_col_no_prazo" /></span></th>
                          <th className="py-1 px-2 text-right font-semibold"><span className="inline-flex items-center justify-end gap-1">Em risco<AjudaCampo chave="pm.painel_jobs.saude_col_em_risco" /></span></th>
                          <th className="py-1 px-2 text-right font-semibold"><span className="inline-flex items-center justify-end gap-1">Estourado<AjudaCampo chave="pm.painel_jobs.saude_col_estourado" /></span></th>
                          <th className="py-1 pl-2 text-right font-semibold"><span className="inline-flex items-center justify-end gap-1">Total<AjudaCampo chave="pm.painel_jobs.saude_col_total" /></span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {saude.porCliente.length === 0 ? (
                          <tr><td colSpan={5} className="py-3 text-[color:var(--ps-texto-suave)]">Sem entregas com prazo no filtro.</td></tr>
                        ) : saude.porCliente.map((l) => (
                          <tr key={l.chave ?? "sem"} className="border-t border-[color:var(--ps-borda)]">
                            <td className="py-1 pr-2">{l.nome}</td>
                            <td className="py-1 px-2 text-right tabular-nums">{l.no_prazo || "—"}</td>
                            <td className="py-1 px-2 text-right tabular-nums" style={{ color: l.em_risco ? SAUDE_COR.em_risco : undefined }}>{l.em_risco || "—"}</td>
                            <td className="py-1 px-2 text-right tabular-nums" style={{ color: l.estourado ? SAUDE_COR.estourado : undefined }}>{l.estourado || "—"}</td>
                            <td className="py-1 pl-2 text-right font-semibold tabular-nums">{l.total}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Por projeto (job), narrado pelo chip selecionado */}
                  <div className="min-w-0">
                    <h3 className="mb-1 text-[length:var(--ps-fs-xs)] font-semibold uppercase tracking-wider text-[color:var(--ps-texto-suave)]">
                      Por projeto{saudeFiltro ? ` · ${SAUDE_ROTULO[saudeFiltro]}` : ""} ({saudeJobs.length})
                    </h3>
                    {saudeJobs.length === 0 ? (
                      <p className="py-3 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Nenhuma entrega nesta situação.</p>
                    ) : (
                      <ul className="max-h-72 space-y-1 overflow-y-auto">
                        {saudeJobs.map(({ j, s }) => (
                          <li key={j.id} className="flex items-center justify-between gap-2 border-b border-[color:var(--ps-borda)] py-1 text-[length:var(--ps-fs-sm)]">
                            <span className="min-w-0 flex-1 truncate" title={j.titulo ?? ""}>
                              <span className="text-[color:var(--ps-texto-suave)]">{j.cliente_id ? nomes.clientes[j.cliente_id] ?? "Sem cliente" : "Sem cliente"} · </span>
                              {j.titulo ?? "(sem título)"}
                            </span>
                            <span className="shrink-0 text-[color:var(--ps-texto-suave)] tabular-nums">{j.data_prazo ? j.data_prazo.slice(8, 10) + "/" + j.data_prazo.slice(5, 7) : "—"}</span>
                            <span className="shrink-0 rounded-full px-2 py-0.5 text-[length:var(--ps-fs-xs)] font-semibold" style={{ background: `color-mix(in srgb, ${SAUDE_COR[s!]} 16%, transparent)`, color: "var(--ps-texto)" }}>{SAUDE_ROTULO[s!]}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </section>

            {(insights || avisoIA) && (
              <section className={cartao + " mb-4 border-[color:var(--ps-destaque)]"}>
                <h2 className="mb-2 flex items-center gap-1.5 text-[length:var(--ps-fs-sm)] font-semibold"><Sparkles size={14} /> Insights com IA</h2>
                {avisoIA && <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">{avisoIA}</p>}
                <ul className="space-y-2">{insights?.map((i, n) => <li key={n} className="text-[length:var(--ps-fs-sm)]"><b>{i.titulo}.</b> {i.detalhe}</li>)}</ul>
                <p className="mt-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">A IA só comenta os números do painel; confira antes de agir.</p>
              </section>
            )}

            <section className="grid gap-3 lg:grid-cols-2">
              <GraficoBarras titulo="Peças (por serviço)" dados={gr.pecas} ajuda="pm.painel_jobs.graf_pecas" />
              <CardGrafico titulo="Classificação (situação dos jobs)" ajudaChave="pm.painel_jobs.graf_classificacao" altura={220} vazio={gr.classificacao.length === 0} mensagemVazio="Sem dados no filtro.">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart><Pie data={gr.classificacao} dataKey="valor" nameKey="nome" outerRadius={80}
                    labelLine={{ stroke: EIXO_STROKE }}
                    label={(p: any) => <text x={p.x} y={p.y} fill="var(--ps-texto)" fontSize={FS_TICK} textAnchor={p.textAnchor} dominantBaseline="central">{`${p.name}: ${p.value}`}</text>}>
                    {gr.classificacao.map((_, n) => <Cell key={n} fill={corSerie(n)} />)}</Pie><Tooltip contentStyle={TOOLTIP_ESTILO} labelStyle={TOOLTIP_TEXTO} itemStyle={TOOLTIP_TEXTO} /></PieChart>
                </ResponsiveContainer>
              </CardGrafico>
              <GraficoBarras titulo="Motivos de alteração" dados={gr.motivos} cor={corSerie(1)} ajuda="pm.painel_jobs.graf_motivos" />
              <GraficoBarras titulo="Clientes com mais alterações" dados={gr.clientesAlteracoes} cor={corSerie(5)} ajuda="pm.painel_jobs.graf_clientes_alteracoes" />
              <CardGrafico titulo="Jobs × alterações por cliente" ajudaChave="pm.painel_jobs.graf_dispersao" altura={240} vazio={gr.dispersao.length === 0} mensagemVazio="Sem dados no filtro.">
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart margin={{ left: 0, right: 16, top: 8 }}>
                    <CartesianGrid stroke={EIXO_STROKE} />
                    <XAxis type="number" dataKey="jobs" name="Jobs" allowDecimals={false} stroke={EIXO_STROKE} tick={TICK_ESTILO} />
                    <YAxis type="number" dataKey="alteracoes" name="Alterações" allowDecimals={false} stroke={EIXO_STROKE} tick={TICK_ESTILO} />
                    <ZAxis range={[60, 60]} />
                    <Tooltip cursor={{ strokeDasharray: "3 3", stroke: EIXO_STROKE }} contentStyle={TOOLTIP_ESTILO} labelStyle={TOOLTIP_TEXTO} itemStyle={TOOLTIP_TEXTO} formatter={(v, n) => [v as number, n as string]} labelFormatter={() => ""} />
                    <Scatter data={gr.dispersao} fill={corSerie(0)} />
                  </ScatterChart>
                </ResponsiveContainer>
              </CardGrafico>
              <GraficoBarras titulo="Jobs por responsável" dados={gr.porResponsavel} ajuda="pm.painel_jobs.graf_por_responsavel" />
              <GraficoBarras titulo="Horas por colaborador" dados={gr.horasColaborador} cor={corSerie(4)} ajuda="pm.painel_jobs.graf_horas_colaborador" />
              <GraficoBarras titulo="Horas por cliente" dados={gr.horasCliente} cor={corSerie(3)} ajuda="pm.painel_jobs.graf_horas_cliente" />
            </section>

            <section className={cartao + " mt-4 overflow-x-auto"}>
              <h3 className="mb-2 flex items-center gap-1 text-[length:var(--ps-fs-sm)] font-semibold">Fluxo de trabalho<AjudaCampo chave="pm.painel_jobs.tabela_fluxo" /></h3>
              {fluxo.length === 0 ? <p className="py-6 text-center text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Nenhum job no filtro.</p> : (
                <table className="w-full text-left text-[length:var(--ps-fs-xs)]">
                  <thead><tr className="text-[color:var(--ps-texto-suave)]">
                    {CABECALHO_FLUXO.map((h) => <th key={h} className="px-2 py-1 font-semibold">{h}</th>)}
                    <th className="px-2 py-1 font-semibold whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">Tempo padrão<AjudaCampo chave="pm.painel_jobs.col_tempo_padrao" /><AjudaCampo chave="pm.painel_jobs.col_alerta_tempo" /></span>
                    </th>
                  </tr></thead>
                  <tbody>
                    {fluxo.slice(0, 300).map((l) => (
                      <tr key={l.codigo + l.titulo} className="border-t border-[color:var(--ps-borda)]">
                        {linhaParaArray(l).map((c, n) => <td key={n} className={"px-2 py-1 " + (n === 6 && Number(c) > 0 ? "font-semibold text-[color:var(--ps-vermelho)]" : "")}>{c}</td>)}
                        <td className="px-2 py-1 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            <span>{l.tempoPadrao}</span>
                            {l.alertaTempo && (
                              <span className="rounded-full border border-[color:var(--ps-amarelo)] px-1.5 py-0.5 text-[length:var(--ps-fs-xs)] font-semibold text-[color:var(--ps-amarelo)]" title="As horas apontadas já passam de 80% do tempo padrão deste tipo de entrega.">acima de 80%</span>
                            )}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {fluxo.length > 300 && <p className="mt-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Mostrando 300 de {fluxo.length}; o Excel leva todos.</p>}
            </section>
          </>
        )}
    </PaginaPremium>
  );
}
