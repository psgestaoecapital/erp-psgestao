"use client";

// Hub de Projetos · Sprint S4 — Simulador de Obra (a estrela).
// Escolha a montagem → digite a metragem → quantitativo de materiais + orçamento das 5 camadas.
// Reusa fn_simular_montagem (que reusa fn_precificar_montagem + BOM). Tudo por empresa/linha.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Calculator, Loader2, AlertTriangle, Save, Trash2, FolderOpen, Pencil, FileSpreadsheet, FileText, Share2 } from "lucide-react";
import { useCompanyIds } from "@/lib/useCompanyIds";
import { supabaseBrowser } from "@/lib/authFetch";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { exportToExcel } from "@/lib/export-utils";
import { parseNumBR } from "@/lib/num";
import { exportarPDF, type Coluna } from "@/lib/export/relatorioLista";

type Cliente = { id: string; nome: string };
type Linha = { id: string; nome: string };
type Produto = { servico_id: string; nome: string; unidade: string | null; categoria: string | null; business_line_id: string | null };
type QuantItem = { insumo: string; unidade: string | null; qtd_m2: number; perda_pct?: number; custo_unitario?: number; qtd_total: number; custo_total: number };
type PrecoM2 = {
  venda_material?: number; venda_mo?: number; subtotal_m2?: number; comissao?: number;
  custo_fixo_m2?: number; custo_fixo_origem?: string; total_m2?: number; margem_rs?: number; margem_pct?: number;
  custo_fixo_em_uso?: { valor?: number; numerador?: number | null; divisor?: number | null; metodo?: string };
};
type Salva = { id: string; servico_id: string; nome: string; montagem: string | null; unidade: string | null; area: number; total_obra: number | null; margem_pct: number | null; criado_em: string };
type Sim = { ok: boolean; erro?: string; montagem?: string; unidade?: string; area?: number; preco_m2?: PrecoM2; total_obra?: number; quantitativo?: QuantItem[] };

const brl = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const num = (v: number | null | undefined, d = 2) => (v == null ? "—" : v.toLocaleString("pt-BR", { maximumFractionDigits: d }));
const pct = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: d })}%`);

// RD-95/96: o motor de precificação devolve chaves cruas (ex.: "sem_config_precificacao").
// Nunca mostramos a chave ao usuário — traduzimos para texto claro; chave desconhecida cai no texto padrão.
const CHAVE_SEM_CONFIG = "sem_config_precificacao";
const MSG_ERRO: Record<string, string> = {
  sem_config_precificacao: "Esta empresa ainda não tem as premissas de precificação (margens, impostos, folha e meta de produção). Configure a precificação para calcular o orçamento.",
  sem_preco: "Esta montagem não tem preço calculado — complete a composição antes de gerar o orçamento.",
  metragem_invalida: "Informe uma metragem maior que zero.",
  sem_acesso: "Você não tem acesso a esta empresa.",
  sem_montagem: "Escolha uma montagem para simular.",
};
const traduzErro = (chave: string | null | undefined, padrao: string) => (chave && MSG_ERRO[chave]) || padrao;

export default function SimuladorPage() {
  const { sel, selInfo } = useCompanyIds();
  const companyId = sel && !sel.startsWith("group_") && sel !== "consolidado" ? sel : null;
  const router = useRouter();

  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [fLinha, setFLinha] = useState("");
  const [montagemId, setMontagemId] = useState("");
  const [area, setArea] = useState("100");
  const [sim, setSim] = useState<Sim | null>(null);
  const [loadingCat, setLoadingCat] = useState(true);
  const [calculando, setCalculando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [faltaConfig, setFaltaConfig] = useState(false);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [clienteId, setClienteId] = useState("");
  const [gerando, setGerando] = useState(false);
  // RD-98: simulações salvas (Salvar / listar / Excluir rastreável)
  const [salvas, setSalvas] = useState<Salva[]>([]);
  const [nomeSim, setNomeSim] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [excluindo, setExcluindo] = useState<Salva | null>(null);
  const [motivo, setMotivo] = useState("");
  // RD-98 p2: editar in-place uma simulação salva (atualiza o MESMO registro, não duplica).
  const [editId, setEditId] = useState<string | null>(null);

  const carregarSalvas = useCallback(async () => {
    if (!companyId) return;
    const { data, error } = await supabaseBrowser().from("erp_hub_simulacao")
      .select("id, servico_id, nome, montagem, unidade, area, total_obra, margem_pct, criado_em")
      .eq("company_id", companyId).is("excluido_em", null).order("criado_em", { ascending: false }).limit(50);
    if (error) { setErro("Não foi possível carregar as simulações salvas."); return; }
    setSalvas((data ?? []) as Salva[]);
  }, [companyId]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregarSalvas(); }, [carregarSalvas]);

  // clientes da empresa (opcional no orçamento)
  useEffect(() => {
    if (!companyId) return;
    let alive = true;
    (async () => {
      const { data } = await supabaseBrowser().from("erp_clientes").select("id, nome_fantasia, razao_social")
        .eq("company_id", companyId).order("nome_fantasia", { ascending: true }).limit(500);
      if (!alive) return;
      setClientes(((data ?? []) as { id: string; nome_fantasia: string | null; razao_social: string | null }[])
        .map((c) => ({ id: c.id, nome: c.nome_fantasia || c.razao_social || "Sem nome" })));
    })();
    return () => { alive = false; };
  }, [companyId]);

  // catálogo de montagens (produtos + linhas)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!companyId) { setLoadingCat(false); return; }
    let alive = true;
    (async () => {
      const supabase = supabaseBrowser();
      const { data, error } = await supabase.rpc("fn_produtividade_por_linha_obter", { p_company_id: companyId, p_categoria: null });
      if (!alive) return;
      setLoadingCat(false);
      if (error) { setErro("Não foi possível carregar as montagens. Tente novamente."); return; }
      const j = data as { ok?: boolean; produtos?: Produto[]; linhas?: Linha[] } | null;
      if (!j?.ok) { setErro("Falha ao carregar montagens"); return; }
      setProdutos(j.produtos ?? []); setLinhas(j.linhas ?? []);
      // abre já com a primeira montagem: o resultado real aparece sem clicar em nada
      setMontagemId((atual) => atual || (j.produtos ?? [])[0]?.servico_id || "");
    })();
    return () => { alive = false; };
  }, [companyId]);

  // Linha = filtro opcional. Com uma linha escolhida, mostra os produtos DAQUELA linha + os
  // SEM linha (business_line_id null) — pra nunca ficar vazio enquanto a atribuição não foi feita.
  const montagens = useMemo(
    () => produtos.filter((p) => !fLinha || p.business_line_id === fLinha || p.business_line_id == null),
    [produtos, fLinha]
  );
  const montagemSel = useMemo(() => produtos.find((p) => p.servico_id === montagemId) ?? null, [produtos, montagemId]);

  const simular = useCallback(async () => {
    if (!companyId || !montagemId) { setSim(null); return; }
    const areaNum = parseNumBR(area) || 0;
    setCalculando(true); setErro(null); setFaltaConfig(false);
    const supabase = supabaseBrowser();
    const { data, error } = await supabase.rpc("fn_simular_montagem", {
      p_servico_id: montagemId, p_company_id: companyId,
      p_business_line_id: montagemSel?.business_line_id ?? null, p_area: areaNum,
    });
    setCalculando(false);
    if (error) { setErro("Não foi possível simular esta montagem. Tente novamente."); setSim(null); return; }
    const j = data as Sim;
    if (!j?.ok) {
      setFaltaConfig(j?.erro === CHAVE_SEM_CONFIG);
      setErro(traduzErro(j?.erro, "Não foi possível simular esta montagem.")); setSim(null); return;
    }
    setSim(j);
  }, [companyId, montagemId, area, montagemSel]);

  // recalcula ao trocar montagem/metragem
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void simular(); }, [simular]);

  const gerarOrcamento = async () => {
    if (!companyId || !montagemId || gerando) return;
    const areaNum = parseNumBR(area) || 0;
    setGerando(true); setErro(null); setFaltaConfig(false);
    const { data, error } = await supabaseBrowser().rpc("fn_simulador_gerar_orcamento", {
      p_servico_id: montagemId, p_company_id: companyId, p_business_line_id: montagemSel?.business_line_id ?? null,
      p_area: areaNum, p_cliente_id: clienteId || null, p_oportunidade_id: null,
    });
    setGerando(false);
    const j = data as { ok?: boolean; erro?: string } | null;
    if (error || !j?.ok) {
      setFaltaConfig(j?.erro === CHAVE_SEM_CONFIG);
      setErro(traduzErro(j?.erro, "Não foi possível gerar o orçamento. Tente novamente."));
      return;
    }
    router.push("/dashboard/projetos/orcamentos");
  };

  const salvarSimulacao = async () => {
    if (!companyId || !montagemId || salvando) return;
    const areaNum = parseNumBR(area) || 0;
    setSalvando(true); setErro(null); setMsg(null);
    // Com editId: atualiza o MESMO registro (fn_simulador_editar); sem: cria um novo (fn_simulador_salvar).
    const { error } = editId
      ? await supabaseBrowser().rpc("fn_simulador_editar", {
          p_id: editId, p_nome: nomeSim.trim(), p_servico_id: montagemId,
          p_business_line_id: montagemSel?.business_line_id ?? null, p_area: areaNum, p_cliente_id: clienteId || null,
        })
      : await supabaseBrowser().rpc("fn_simulador_salvar", {
          p_company_id: companyId, p_servico_id: montagemId, p_business_line_id: montagemSel?.business_line_id ?? null,
          p_area: areaNum, p_nome: nomeSim.trim(), p_cliente_id: clienteId || null,
        });
    setSalvando(false);
    if (error) { setErro(editId ? "Não foi possível atualizar a simulação. Tente novamente." : "Não foi possível salvar a simulação. Tente novamente."); return; }
    setNomeSim(""); setMsg(editId ? "Simulação atualizada." : "Simulação salva."); setEditId(null); await carregarSalvas();
  };

  const abrirSalva = (x: Salva) => {
    setEditId(null); setFLinha(""); setMontagemId(x.servico_id); setArea(String(x.area).replace(".", ",")); setMsg(`Simulação “${x.nome}” carregada.`);
  };

  // Editar: leva a simulação para o formulário em modo edição (atualiza o mesmo registro ao salvar).
  const editarSalva = (x: Salva) => {
    setFLinha(""); setMontagemId(x.servico_id); setArea(String(x.area).replace(".", ",")); setNomeSim(x.nome); setEditId(x.id);
    setMsg(`Editando “${x.nome}”. Ajuste a montagem, a metragem ou o nome e clique em Atualizar.`);
  };

  const excluirSalva = async () => {
    if (!excluindo) return;
    const { error } = await supabaseBrowser().rpc("fn_simulador_excluir", { p_id: excluindo.id, p_motivo: motivo.trim() });
    if (error) { setErro("Não foi possível excluir a simulação. Tente novamente."); return; }
    setExcluindo(null); setMotivo(""); setMsg("Simulação excluída (fica registrada na auditoria)."); await carregarSalvas();
  };

  // RD-98 O.3.7 — exportar a lista de materiais (lista de compra) + totais.
  const itens = sim?.quantitativo ?? [];
  const unidadeObra = sim?.unidade || "m²";
  const totalMateriais = useMemo(() => itens.reduce((s, q) => s + (q.custo_total || 0), 0), [itens]);
  const tituloExport = `Lista de materiais — ${sim?.montagem ?? "montagem"} (${num(sim?.area)} ${unidadeObra})`;

  const exportarExcel = async () => {
    if (itens.length === 0) return;
    const rows: Record<string, string | number | null>[] = itens.map((q) => ({
      Insumo: q.insumo,
      "Coef./un.": q.qtd_m2,
      "Perda %": q.perda_pct ?? 0,
      "Qtd total": q.qtd_total,
      Unidade: q.unidade || "",
      "Custo unit. (R$)": q.custo_unitario ?? null,
      "Custo total (R$)": q.custo_total,
    }));
    rows.push({
      Insumo: "TOTAL DE MATERIAIS",
      "Coef./un.": null, "Perda %": null, "Qtd total": null, Unidade: "",
      "Custo unit. (R$)": null, "Custo total (R$)": Number(totalMateriais.toFixed(2)),
    });
    await exportToExcel(rows, { filename: `lista-materiais-${Date.now()}.xlsx`, sheetName: "Materiais", title: tituloExport });
  };

  const exportarWhatsApp = () => {
    if (itens.length === 0) return;
    const linhas = itens.map((q) => `• ${q.insumo}: ${num(q.qtd_total, 2)} ${q.unidade || ""} — ${brl(q.custo_total)}`).join("\n");
    const txt = `*${tituloExport}*\n\n${linhas}\n\nTotal de materiais: ${brl(totalMateriais)}\nTotal da obra: ${brl(sim?.total_obra)}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(txt)}`, "_blank", "noopener,noreferrer");
  };

  // RD-98 O.3.7 — a lista de compra prometida é PDF, Excel e WhatsApp. Reusa o motor
  // genérico de relatório (src/lib/export/relatorioLista) — não recria PDF (RD-26).
  const exportarPdf = async () => {
    if (itens.length === 0) return;
    const colunas: Coluna<QuantItem>[] = [
      { header: "Insumo", get: (q) => q.insumo, tipo: "texto", peso: 2.6 },
      { header: `Coef./${unidadeObra}`, get: (q) => q.qtd_m2, tipo: "numero", align: "right", peso: 1 },
      { header: "Perda %", get: (q) => q.perda_pct ?? 0, tipo: "numero", align: "right", peso: 0.8 },
      { header: "Qtd total", get: (q) => q.qtd_total, tipo: "numero", align: "right", peso: 1 },
      { header: "Unidade", get: (q) => q.unidade || "", tipo: "texto", peso: 0.8 },
      { header: "Custo unit.", get: (q) => q.custo_unitario ?? null, tipo: "moeda", align: "right", peso: 1.1 },
      { header: "Custo total", get: (q) => q.custo_total, tipo: "moeda", align: "right", peso: 1.2, total: true },
    ];
    await exportarPDF<QuantItem>(
      {
        titulo: `Lista de materiais — ${sim?.montagem ?? "montagem"}`,
        empresa: selInfo?.nome || "Empresa",
        filtros: `Montagem: ${sim?.montagem ?? "—"} · Metragem: ${num(sim?.area)} ${unidadeObra}`,
        emitidoEmISO: new Date().toISOString(),
        kpis: [
          { label: "Total de materiais", valor: totalMateriais, qtd: itens.length },
          { label: "Total da obra", valor: sim?.total_obra ?? 0 },
        ],
      },
      colunas,
      itens,
    );
  };

  if (!companyId) {
    return <main className="mx-auto max-w-3xl px-6 py-20 text-center text-[#3D2314]/60">Selecione uma empresa específica para usar o Simulador.</main>;
  }

  const preco = sim?.preco_m2;

  return (
    <main className="mx-auto max-w-5xl px-6 py-6">
      <header className="mb-6 flex items-start gap-3">
        <div className="rounded-2xl bg-[#3D2314]/8 p-2.5"><Calculator size={20} className="text-[#C8941A]" /></div>
        <div>
          <h1 className="text-2xl font-medium text-[#3D2314]" style={{ fontFamily: "var(--ps-font-body)" }}>Simulador de Obra</h1>
          <p className="mt-0.5 text-sm text-[#3D2314]/60">Escolha a montagem, informe a metragem e veja o quantitativo + orçamento das 5 camadas.</p>
        </div>
      </header>

      {/* Entrada */}
      <section className="mb-6 grid grid-cols-1 gap-3 rounded-2xl border border-[#3D2314]/8 bg-white p-5 shadow-sm sm:grid-cols-4">
        <label className="block sm:col-span-1">
          <span className="mb-1 block text-[11px] uppercase tracking-wider text-[#3D2314]/55">Linha de negócio <AjudaCampo chave="projetos.simulador.linha" /></span>
          <select value={fLinha} onChange={(e) => { setFLinha(e.target.value); setMontagemId(""); }} className={selCls}>
            <option value="">Todas</option>
            {linhas.map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
          </select>
        </label>
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-[11px] uppercase tracking-wider text-[#3D2314]/55">Montagem <AjudaCampo chave="projetos.simulador.montagem" /></span>
          <select value={montagemId} onChange={(e) => setMontagemId(e.target.value)} className={selCls} disabled={loadingCat}>
            <option value="">{loadingCat ? "Carregando…" : "Escolha a montagem…"}</option>
            {montagens.map((m) => <option key={m.servico_id} value={m.servico_id}>{m.nome}{m.categoria ? ` · ${m.categoria}` : ""}</option>)}
          </select>
        </label>
        <label className="block sm:col-span-1">
          <span className="mb-1 block text-[11px] uppercase tracking-wider text-[#3D2314]/55">Metragem ({montagemSel?.unidade || "m²"}) <AjudaCampo chave="projetos.simulador.metragem" /></span>
          <input inputMode="decimal" value={area} onChange={(e) => setArea(e.target.value.replace(/[^\d.,]/g, ""))} placeholder="100" className={`${selCls} text-right font-mono`} />
        </label>
      </section>

      {msg && <div data-testid="simulador-msg" className="mb-4 rounded-lg bg-[#FBF4E4] p-3 text-sm text-[#3D2314]">{msg}</div>}
      {erro && <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800"><AlertTriangle className="mb-0.5 mr-1 inline" size={15} />{erro}{faltaConfig && <> <a href="/dashboard/projetos/configuracoes" className="font-semibold underline">Configurar precificação</a></>}</div>}

      {!loadingCat && produtos.length === 0 ? (
        <div data-testid="simulador-sem-montagens" className="rounded-2xl border border-dashed border-[#3D2314]/20 bg-[#FAF7F2] p-10 text-center">
          <p className="text-sm font-medium text-[#3D2314]">Nenhuma montagem cadastrada ainda</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-[#3D2314]/60">
            O simulador calcula o quantitativo e o orçamento a partir das montagens (composições das 5 camadas) do catálogo de serviços desta empresa. Cadastre a primeira montagem e volte aqui para simular por metragem.
          </p>
          <a href="/dashboard/projetos/catalogo" className="mt-4 inline-flex items-center gap-1 rounded-lg bg-[#3D2314] px-4 py-2 text-sm font-medium text-[#FAF7F2] transition-colors hover:bg-[#3D2314]/90">
            Abrir o catálogo de serviços
          </a>
        </div>
      ) : !montagemId ? (
        <div className="rounded-2xl border border-dashed border-[#3D2314]/20 bg-[#FAF7F2] p-12 text-center text-sm text-[#3D2314]/60">
          Escolha uma montagem e informe a metragem.
        </div>
      ) : calculando && !sim ? (
        <div className="rounded-2xl border border-[#3D2314]/8 bg-white p-12 text-center shadow-sm">
          <Loader2 className="mx-auto animate-spin text-[#C8941A]" size={24} />
        </div>
      ) : sim ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.4fr_1fr]">
          {/* Quantitativo */}
          <section className="rounded-2xl border border-[#3D2314]/8 bg-white p-5 shadow-sm">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
              <h2 className="text-base font-medium text-[#3D2314]" style={{ fontFamily: "var(--ps-font-body)" }}>
                Quantitativo de materiais <AjudaCampo chave="projetos.simulador.quantitativo" /> <span className="text-sm text-[#3D2314]/50">· {sim.montagem} · {num(sim.area)} {sim.unidade || "m²"}</span>
              </h2>
              {itens.length > 0 && (
                <div className="flex items-center gap-2">
                  <button data-testid="simulador-exportar-pdf" onClick={() => void exportarPdf()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#C8941A]/60 bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#3D2314] transition-colors hover:bg-[#FBF4E4]">
                    <FileText size={14} className="text-[#C8941A]" /> PDF
                  </button>
                  <button data-testid="simulador-exportar-excel" onClick={() => void exportarExcel()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#C8941A]/60 bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#3D2314] transition-colors hover:bg-[#FBF4E4]">
                    <FileSpreadsheet size={14} className="text-[#C8941A]" /> Excel
                  </button>
                  <button data-testid="simulador-exportar-whatsapp" onClick={exportarWhatsApp}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#3D2314]/12 bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#3D2314] transition-colors hover:bg-[#FAF7F2]">
                    <Share2 size={14} /> WhatsApp
                  </button>
                  <AjudaCampo chave="projetos.simulador.exportar" />
                </div>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[#3D2314]/10 text-left text-[11px] uppercase tracking-wider text-[#3D2314]/50">
                    <th className="py-2 pr-3">Insumo</th>
                    <th className="py-2 px-3 text-right">Coef./{sim.unidade || "m²"}</th>
                    <th className="py-2 px-3 text-right">Perda <AjudaCampo chave="projetos.simulador.perda" /></th>
                    <th className="py-2 px-3 text-right">Qtd total</th>
                    <th className="py-2 px-3 text-right">Custo unit. <AjudaCampo chave="projetos.simulador.custo_unitario" /></th>
                    <th className="py-2 pl-3 text-right">Custo</th>
                  </tr>
                </thead>
                <tbody>
                  {itens.map((q, i) => (
                    <tr key={i} className="border-b border-[#3D2314]/6">
                      <td className="py-2 pr-3 text-[#3D2314]">{q.insumo}</td>
                      <td className="py-2 px-3 text-right font-mono text-[#3D2314]/70">{num(q.qtd_m2, 3)}</td>
                      <td className="py-2 px-3 text-right font-mono text-[#3D2314]/70">{pct(q.perda_pct)}</td>
                      <td className="py-2 px-3 text-right font-mono font-semibold text-[#3D2314]">{num(q.qtd_total, 2)} <span className="text-[10px] font-normal text-[#3D2314]/45">{q.unidade || ""}</span></td>
                      <td className="py-2 px-3 text-right font-mono text-[#3D2314]/70">{brl(q.custo_unitario)}</td>
                      <td className="py-2 pl-3 text-right font-mono text-[#3D2314]">{brl(q.custo_total)}</td>
                    </tr>
                  ))}
                  {itens.length === 0 && (
                    <tr><td colSpan={6} className="py-4 text-center text-sm text-[#3D2314]/50">Sem materiais no BOM desta montagem.</td></tr>
                  )}
                </tbody>
                {itens.length > 0 && (
                  <tfoot>
                    <tr className="border-t border-[#3D2314]/10">
                      <td className="py-2 pr-3 text-[11px] font-semibold uppercase tracking-wider text-[#3D2314]/55" colSpan={5}>Total de materiais</td>
                      <td className="py-2 pl-3 text-right font-mono font-semibold text-[#3D2314]">{brl(totalMateriais)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            {itens.length > 0 && (
              <p className="mt-3 rounded-lg bg-[#FAF7F2] px-3 py-2 text-[11px] leading-relaxed text-[#3D2314]/60">
                <span className="font-semibold text-[#3D2314]/75">Como a conta é feita:</span> Qtd total = coef./{sim.unidade || "m²"} × (1 + perda%) × metragem ({num(sim.area)} {sim.unidade || "m²"}). Custo = qtd total × custo unitário.
              </p>
            )}
          </section>

          {/* Orçamento (5 camadas) + total */}
          <section className="space-y-4">
            <div className="rounded-2xl border border-[#3D2314]/8 bg-white p-5 shadow-sm">
              <h2 className="mb-3 text-base font-medium text-[#3D2314]" style={{ fontFamily: "var(--ps-font-body)" }}>Orçamento por {sim.unidade || "m²"} <AjudaCampo chave="projetos.simulador.orcamento_unidade" /></h2>
              <dl className="space-y-1.5 text-sm">
                <Row l="Material" v={brl(preco?.venda_material)} />
                <Row l="Mão de obra" v={brl(preco?.venda_mo)} />
                <Row l="Subtotal" v={brl(preco?.subtotal_m2)} strong />
                <Row l="Comissão" v={brl(preco?.comissao)} />
                <Row l={`Custo fixo${preco?.custo_fixo_em_uso?.metodo === "m2_digitado" ? " (R$/m² digitado)" : preco?.custo_fixo_em_uso?.metodo === "rateio" ? " (mensal ÷ produção)" : preco?.custo_fixo_em_uso?.metodo === "mensal_div_meta" ? " (mensal ÷ meta)" : ""}`} v={brl(preco?.custo_fixo_m2)} />
                {preco?.custo_fixo_em_uso?.divisor != null && (
                  <div className="-mt-1 text-right text-[10px] text-[#3D2314]/45">
                    R$ {num(preco.custo_fixo_em_uso.numerador)} ÷ {num(preco.custo_fixo_em_uso.divisor)} {sim.unidade || "m²"} = {brl(preco?.custo_fixo_m2)}
                  </div>
                )}
                <div className="my-1 border-t border-[#3D2314]/10" />
                <Row l={`Total / ${sim.unidade || "m²"}`} v={brl(preco?.total_m2)} strong big />
                <Row l="Margem" v={`${brl(preco?.margem_rs)} · ${num(preco?.margem_pct)}%`} />
              </dl>
            </div>
            <div className="rounded-2xl border border-[#C8941A]/40 bg-[#FBF4E4] p-5 text-center shadow-sm">
              <div className="text-[11px] uppercase tracking-wider text-[#3D2314]/55">Total da obra ({num(sim.area)} {sim.unidade || "m²"}) <AjudaCampo chave="projetos.simulador.total_obra" /></div>
              <div className="mt-1 font-mono text-3xl font-bold text-[#3D2314]">{brl(sim.total_obra)}</div>
            </div>
            <div className="space-y-2">
              <label className="block">
                <span className="mb-1 block text-[11px] uppercase tracking-wider text-[#3D2314]/55">Cliente (opcional) <AjudaCampo chave="projetos.simulador.cliente" /></span>
                <select value={clienteId} onChange={(e) => setClienteId(e.target.value)} className={selCls}>
                  <option value="">Sem cliente por enquanto</option>
                  {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                </select>
              </label>
              <div className="flex items-center gap-2">
                <button onClick={() => void gerarOrcamento()} disabled={gerando || !(preco?.total_m2 && preco.total_m2 > 0)}
                  className="flex-1 rounded-lg bg-[#3D2314] px-3 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50">
                  {gerando ? "Gerando…" : "Gerar orçamento"}
                </button>
                <AjudaCampo chave="projetos.simulador.gerar_orcamento" />
              </div>
              <p className="text-[11px] text-[#3D2314]/50">Nasce em rascunho; o valor é recalculado na hora de gerar.</p>
              <div className="border-t border-[#3D2314]/10 pt-3" data-ajuda="1">
                <span className="mb-1 block text-[11px] uppercase tracking-wider text-[#3D2314]/55">{editId ? "Editando simulação salva" : "Nome da simulação"} <AjudaCampo chave="projetos.simulador.nome_simulacao" /></span>
                <input data-testid="simulador-nome" value={nomeSim} onChange={(e) => setNomeSim(e.target.value)} placeholder="ex.: Piso galpão — 450 m²" className={selCls} />
                <div className="mt-2 flex items-center gap-2">
                  <button data-testid="simulador-salvar" onClick={() => void salvarSimulacao()} disabled={salvando || nomeSim.trim().length < 2}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#C8941A] bg-white px-3 py-2.5 text-sm font-medium text-[#3D2314] disabled:cursor-not-allowed disabled:opacity-50">
                    <Save size={14} /> {salvando ? (editId ? "Atualizando…" : "Salvando…") : (editId ? "Atualizar simulação" : "Salvar simulação")}
                  </button>
                  {editId && (
                    <button data-testid="simulador-cancelar-edicao" onClick={() => { setEditId(null); setNomeSim(""); setMsg(null); }}
                      className="rounded-lg border border-[#3D2314]/12 px-3 py-2.5 text-sm text-[#3D2314] transition-colors hover:bg-[#FAF7F2]">Cancelar</button>
                  )}
                  <AjudaCampo chave="projetos.simulador.salvar" />
                </div>
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {/* Simulações salvas (RD-98: salvar, listar, excluir rastreável) */}
      <section data-testid="simulador-salvas" className="mt-6 rounded-2xl border border-[#3D2314]/8 bg-white p-5 shadow-sm">
        <h2 className="mb-3 text-base font-medium text-[#3D2314]">Simulações salvas ({salvas.length}) <AjudaCampo chave="projetos.simulador.salvas" /></h2>
        {salvas.length === 0 ? (
          <p className="text-sm text-[#3D2314]/55">Nenhuma simulação salva ainda. Dê um nome ao resultado acima e use “Salvar simulação”.</p>
        ) : (
          <ul className="divide-y divide-[#3D2314]/8">
            {salvas.map((x) => (
              <li key={x.id} data-testid="simulador-salva" className="flex flex-wrap items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-[#3D2314]">{x.nome}</div>
                  <div className="text-[11px] text-[#3D2314]/55">{x.montagem ?? "montagem"} · {num(x.area)} {x.unidade || "m²"} · {brl(x.total_obra)} · margem {num(x.margem_pct)}% · {new Date(x.criado_em).toLocaleDateString("pt-BR")}</div>
                </div>
                <button onClick={() => abrirSalva(x)} className="inline-flex items-center gap-1 rounded-lg border border-[#3D2314]/12 px-2.5 py-1.5 text-[11px] font-semibold text-[#3D2314]"><FolderOpen size={12} /> Abrir</button>
                <button data-testid="simulador-editar" onClick={() => editarSalva(x)} className="inline-flex items-center gap-1 rounded-lg border border-[#C8941A]/60 px-2.5 py-1.5 text-[11px] font-semibold text-[#3D2314]"><Pencil size={12} /> Editar</button>
                <AjudaCampo chave="projetos.simulador.editar" />
                <button data-testid="simulador-excluir" onClick={() => { setExcluindo(x); setMotivo(""); }} className="inline-flex items-center gap-1 rounded-lg border border-red-300 px-2.5 py-1.5 text-[11px] font-semibold text-red-700"><Trash2 size={12} /> Excluir</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {excluindo && (
        <div onClick={() => setExcluindo(null)} className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-5">
          <div role="dialog" aria-label="Excluir simulação" data-testid="simulador-excluir-modal" onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-2xl border border-[#3D2314]/10 bg-[#FAF7F2] p-5 shadow-2xl">
            <h3 className="mb-1 text-lg font-semibold text-[#3D2314]">Excluir simulação <AjudaCampo chave="projetos.simulador.excluir" /></h3>
            <p className="mb-3 text-xs text-[#3D2314]/60">“{excluindo.nome}” sai da lista. Nada é apagado: ficam registrados quem excluiu, quando e o motivo.</p>
            <div data-ajuda="1">
              <span className="mb-1 block text-[11px] text-[#3D2314]/55">Motivo * <AjudaCampo chave="projetos.simulador.motivo_exclusao" /></span>
              <input autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="ex.: metragem digitada errada" className={selCls} />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setExcluindo(null)} className="rounded-xl border border-[#3D2314]/12 px-4 py-2 text-sm text-[#3D2314]">Cancelar</button>
              <button data-testid="simulador-excluir-confirmar" onClick={() => void excluirSalva()} disabled={motivo.trim().length < 3} className="rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Excluir</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function Row({ l, v, strong, big }: { l: string; v: string; strong?: boolean; big?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className={`${strong ? "font-medium text-[#3D2314]" : "text-[#3D2314]/60"}`}>{l}</dt>
      <dd className={`font-mono ${big ? "text-lg font-bold text-[#3D2314]" : strong ? "font-semibold text-[#3D2314]" : "text-[#3D2314]"}`}>{v}</dd>
    </div>
  );
}

const selCls = "w-full rounded-lg border border-[#3D2314]/12 bg-white px-3 py-2 text-sm text-[#3D2314] focus:border-[#C8941A] focus:outline-none";
