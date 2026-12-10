"use client";
// P&M · Relatório de Documentos (fee e orçamento; a PI entra com o PM-L). Só leitura (RLS por empresa); nada é lançado.
// Colunas configuráveis (até MAX_COLUNAS), lembradas por pessoa neste navegador. Excel (CSV) e PDF (pdf-lib).
// RD-106 (CEO 28/11): casco PaginaPremium + tokens --ps-* (padrão de tela no banco), sem hex/fonte solta e sem emoji.
// Code: desenvolvedor_4_g.

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { FileDown, FileSpreadsheet, Settings2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useCompanyIds } from "@/lib/useCompanyIds";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import EmpresaNaoResolvida from "@/components/pm/EmpresaNaoResolvida";
import { PaginaPremium } from "@/components/comum/PaginaPremium";
import { exportarPDF, type Coluna } from "@/lib/export/relatorioLista";
import { erroAmigavel } from "@/lib/erroAmigavel";
import { COLUNAS, MAX_COLUNAS, alinhamentoColuna, aplicarRealizado, colunasValidas, deContrato, dePropostas, filtrarDocs, indexarRealizado, linhasCsv, totais, valorCelula, type Documento, type FiltroDoc, type RealizadoDoc } from "@/lib/pm/relatorioDocumentos";

const CHAVE = "pm-relatorio-documentos-colunas";
// Colunas com ajuda dedicada (RD-95): as de realizado da GE explicam que é dado financeiro, não o valor do documento.
const AJUDA_COLUNA: Record<string, string> = {
  realizado_faturado: "pm.relatorio_documentos.col_realizado_faturado",
  realizado_recebido: "pm.relatorio_documentos.col_realizado_recebido",
};
const TEXTM = "var(--ps-texto-suave)";
const brl = (n: number | null) => (n === null ? "—" : n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const campo: CSSProperties = { borderRadius: "var(--ps-raio-campo)", border: "1px solid var(--ps-borda)", background: "var(--ps-superficie)", padding: "8px", fontSize: "var(--ps-fs-sm)", color: "var(--ps-texto)", minHeight: 40 };
const botao: CSSProperties = { ...campo, display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" };

export default function RelatorioDocumentosPage() {
  const { companyIds, companies, loading: carregandoEmpresa } = useCompanyIds();
  const empresa = companyIds[0] ?? null;
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [docs, setDocs] = useState<Documento[]>([]);
  const [clientes, setClientes] = useState<Record<string, string>>({});
  const [responsaveis, setResponsaveis] = useState<Record<string, string>>({});
  const [filtro, setFiltro] = useState<FiltroDoc>({});
  const [colunas, setColunas] = useState<string[]>(colunasValidas(null));
  const [config, setConfig] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    try { const s = localStorage.getItem(CHAVE); if (s) setColunas(colunasValidas(JSON.parse(s))); } catch { /* sem armazenamento: usa o padrão */ }
  }, []);
  const salvarColunas = (c: string[]) => {
    const v = colunasValidas(c); setColunas(v);
    try { localStorage.setItem(CHAVE, JSON.stringify(v)); } catch { /* ignora */ }
  };

  useEffect(() => {
    if (!empresa) { setCarregando(false); return; }
    let vivo = true;
    setCarregando(true); setErro(null);
    void (async () => {
      const [c, p, cl, eq, rz] = await Promise.all([
        supabase.from("agency_contratos").select("id, tipo, fee_mensal, valor_projeto, status, data_inicio, data_fim, cliente_id, responsavel_id, criado_em, numero_parcelas, dia_vencimento, observacoes").eq("company_id", empresa).limit(5000),
        supabase.from("agency_propostas").select("id, numero, titulo, cliente_id, valor_total, desconto, valor_final, status, created_at, validade_proposta, responsavel_id, condicao_pagamento, prazo_execucao, data_envio, data_aprovacao, observacoes").eq("company_id", empresa).is("deleted_at", null).limit(5000),
        supabase.from("agency_clientes").select("id, nome, nome_fantasia").eq("company_id", empresa).limit(2000),
        supabase.from("agency_equipe").select("user_id, nome").eq("company_id", empresa).limit(500),
        // REALIZADO lido da GE (fatia 2 · req 1b542419): SÓ LEITURA, guarda de empresa na função. Falha aqui não
        // derruba a tela — as colunas de realizado só ficam vazias (—).
        supabase.rpc("fn_pm_documentos_realizado", { p_company_id: empresa }),
      ]);
      if (!vivo) return;
      if (c.error || p.error) { setErro(erroAmigavel(c.error ?? p.error, "Não foi possível carregar os documentos agora. Tente de novo.")); setCarregando(false); return; }
      const base = [...(c.data ?? []).map(deContrato), ...(p.data ?? []).map(dePropostas)];
      const realizado = indexarRealizado((rz.data as { documentos?: RealizadoDoc[] } | null)?.documentos);
      setDocs(aplicarRealizado(base, realizado));
      setClientes(Object.fromEntries((cl.data ?? []).map((x: { id: string; nome: string; nome_fantasia: string | null }) => [x.id, x.nome_fantasia || x.nome])));
      setResponsaveis(Object.fromEntries((eq.data ?? []).map((x: { user_id: string; nome: string | null }) => [x.user_id, x.nome ?? ""])));
      setCarregando(false);
    })();
    return () => { vivo = false; };
  }, [empresa]);

  const vis = useMemo(() => filtrarDocs(docs, filtro), [docs, filtro]);
  const t = useMemo(() => totais(vis), [vis]);
  const cols = colunas.map((k) => COLUNAS.find((c) => c.chave === k)!);
  const nomes = { clientes, responsaveis };
  const celula = (d: Documento, k: string) => valorCelula(d, k, nomes);
  const baixarExcel = () => {
    const blob = new Blob(["﻿" + linhasCsv(vis, colunas, { clientes, responsaveis })], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "relatorio-documentos.csv"; a.click(); URL.revokeObjectURL(a.href);
  };
  // PDF = arquivo gerado (pdf-lib), nunca a impressão do navegador (window.print): o diálogo de impressão é modal e PARA
  // a aba inteira até ser fechado (mesmo problema mapeado na P&M 10/10). Leva as colunas escolhidas e as linhas do filtro.
  const baixarPdf = async () => {
    if (gerandoPdf) return;
    setGerandoPdf(true);
    try {
      const emp = (companies as { id: string; nome_fantasia?: string | null; razao_social?: string | null; nome?: string | null }[]).find((x) => x.id === empresa);
      const colunasPdf: Coluna<Documento>[] = cols.map((c) => ({
        header: c.rotulo,
        get: (d: Documento) => celula(d, c.chave as string),
        align: alinhamentoColuna(c.chave as string),
      }));
      await exportarPDF({
        titulo: "Relatório de Documentos",
        empresa: emp?.nome_fantasia || emp?.razao_social || emp?.nome || "Empresa",
        filtros: `${t.quantidade} documento(s) · valor ${brl(t.valor)} · a faturar ${brl(t.aFaturar)}`,
        emitidoEmISO: new Date().toISOString(),
      }, colunasPdf, vis);
    } catch { setErro("Não foi possível gerar o PDF agora. Tente de novo ou use o Excel."); }
    setGerandoPdf(false);
  };

  if (carregandoEmpresa || !empresa) return <EmpresaNaoResolvida carregando={carregandoEmpresa} temEmpresa={companyIds.length > 0} tela="o Relatório de Documentos" />;

  const acoes = (
    <div className="flex items-center print:hidden" style={{ gap: "var(--ps-space-2)" }}>
      <button onClick={() => setConfig((v) => !v)} style={botao}><Settings2 size={14} strokeWidth={1.75} /> Colunas</button>
      <AjudaCampo chave="pm.relatorio_documentos.acao_colunas" />
      <button onClick={baixarExcel} style={botao}><FileSpreadsheet size={14} strokeWidth={1.75} /> Excel</button>
      <AjudaCampo chave="pm.relatorio_documentos.acao_excel" />
      <button onClick={baixarPdf} disabled={gerandoPdf} style={{ ...botao, opacity: gerandoPdf ? 0.5 : 1 }}><FileDown size={14} strokeWidth={1.75} /> {gerandoPdf ? "Gerando…" : "PDF"}</button>
      <AjudaCampo chave="pm.relatorio_documentos.acao_pdf" />
    </div>
  );

  return (
    <PaginaPremium
      titulo="Relatório de Documentos"
      subtitulo="Fees e orçamentos. Valor do documento comercial e, ao lado, o realizado da GE (faturado e recebido) — só leitura."
      acaoPrincipal={acoes}
    >
      {/* tela 102 · req a2f624a1 — fronteira P&M × GE no Relatório de documentos (mesmo padrão de #8214/#8223/#8233):
          os valores de fee/orçamento são do DOCUMENTO COMERCIAL (P&M); o realizado (faturado/recebido) é LEITURA
          do financeiro da GE. Nenhum número muda nem o dinheiro se move aqui. RD-106: tinta do token sobre a
          superfície, sem hex, sem emoji. RD-95: "?" com texto do banco. */}
      <div className="print:hidden" style={{ margin: "0 0 var(--ps-space-3)", border: "1px solid var(--ps-borda)", borderLeft: "3px solid var(--ps-destaque)", borderRadius: "var(--ps-raio-cartao)", background: "var(--ps-superficie)", padding: "10px 12px" }}>
        <div className="inline-flex items-center" style={{ fontSize: "var(--ps-fs-sm)", fontWeight: 700, color: "var(--ps-texto)", marginBottom: 2 }}>
          O documento é da P&M; o faturado/recebido é da GE<AjudaCampo chave="pm.relatorio_documentos.fronteira_ge" />
        </div>
        <div style={{ fontSize: "var(--ps-fs-xs)", color: TEXTM }}>
          Os valores de <strong>fee</strong> e <strong>orçamento</strong> vêm do <strong>documento comercial</strong> aqui na P&amp;M. As colunas de <strong>realizado</strong> (faturado e recebido) são <strong>leitura</strong> do financeiro da <strong>Gestão Empresarial</strong>, pelo vínculo do evento/documento. Esta tela <strong>não fatura nem baixa nada</strong> — faturar e dar baixa é na GE.
        </div>
      </div>

      {config && (
        <div className="print:hidden" style={{ borderRadius: "var(--ps-raio-cartao)", border: "1px solid var(--ps-borda)", background: "var(--ps-superficie)", padding: 16, marginBottom: "var(--ps-space-3)" }}>
          <p className="flex items-center" style={{ marginBottom: 8, fontSize: "var(--ps-fs-xs)", color: TEXTM }}>Escolha até {MAX_COLUNAS} colunas ({colunas.length} marcadas).<AjudaCampo chave="pm.relatorio_documentos.colunas" /></p>
          <div className="flex flex-wrap" style={{ gap: "var(--ps-space-3)" }}>
            {COLUNAS.map((c) => (
              <label key={c.chave} className="flex items-center" style={{ gap: 4, fontSize: "var(--ps-fs-sm)", color: "var(--ps-texto)" }}>
                <input type="checkbox" checked={colunas.includes(c.chave as string)} onChange={(e) => salvarColunas(e.target.checked ? [...colunas, c.chave as string] : colunas.filter((k) => k !== c.chave))} />
                {c.rotulo}<AjudaCampo chave={AJUDA_COLUNA[c.chave as string] ?? "pm.relatorio_documentos.colunas"} />
              </label>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap print:hidden" style={{ gap: "var(--ps-space-2)", marginBottom: "var(--ps-space-3)" }}>
        <span className="inline-flex items-center"><select style={campo} value={filtro.tipo ?? ""} onChange={(e) => setFiltro({ ...filtro, tipo: (e.target.value || undefined) as FiltroDoc["tipo"] })} aria-label="Tipo">
          <option value="">Fee e orçamento</option><option value="fee">Só fee</option><option value="orcamento">Só orçamento</option>
        </select><AjudaCampo chave="pm.relatorio_documentos.tipo" /></span>
        <span className="inline-flex items-center"><select style={campo} value={filtro.clientes?.[0] ?? ""} onChange={(e) => setFiltro({ ...filtro, clientes: e.target.value ? [e.target.value] : undefined })} aria-label="Cliente">
          <option value="">Todos os clientes</option>
          {Object.entries(clientes).sort((a, b) => a[1].localeCompare(b[1])).map(([id, n]) => <option key={id} value={id}>{n}</option>)}
        </select><AjudaCampo chave="pm.relatorio_documentos.cliente" /></span>
        <span className="inline-flex items-center"><input type="date" style={campo} value={filtro.de ?? ""} onChange={(e) => setFiltro({ ...filtro, de: e.target.value || undefined })} aria-label="De" /><AjudaCampo chave="pm.relatorio_documentos.de" /></span>
        <span className="inline-flex items-center"><input type="date" style={campo} value={filtro.ate ?? ""} onChange={(e) => setFiltro({ ...filtro, ate: e.target.value || undefined })} aria-label="Até" /><AjudaCampo chave="pm.relatorio_documentos.ate" /></span>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "repeat(3, 1fr)", gap: "var(--ps-space-2)", marginBottom: "var(--ps-space-3)" }}>
        {([["Documentos", String(t.quantidade), "pm.relatorio_documentos.ind_documentos"], ["Valor", brl(t.valor), "pm.relatorio_documentos.ind_valor"], ["A faturar", brl(t.aFaturar), "pm.relatorio_documentos.ind_a_faturar"]] as const).map(([r, v, a]) => (
          <div key={r} style={{ borderRadius: "var(--ps-raio-cartao)", border: "1px solid var(--ps-borda)", background: "var(--ps-superficie)", padding: 12 }}>
            <div className="flex items-center" style={{ gap: 4, fontSize: "var(--ps-fs-xs)", textTransform: "uppercase", letterSpacing: "0.04em", color: TEXTM }}>{r}<AjudaCampo chave={a} /></div>
            <div style={{ fontWeight: 600, fontSize: "var(--ps-fs-md)", color: "var(--ps-texto)" }}>{v}</div>
          </div>
        ))}
      </div>

      {erro ? <p style={{ fontSize: "var(--ps-fs-sm)", color: "var(--ps-vermelho)" }}>{erro}</p> : carregando ? <p style={{ fontSize: "var(--ps-fs-sm)", color: TEXTM }}>Carregando…</p> : vis.length === 0 ? (
        <p style={{ padding: "32px 0", textAlign: "center", fontSize: "var(--ps-fs-sm)", color: TEXTM }}>Nenhum documento no filtro.</p>
      ) : (
        <div style={{ overflowX: "auto", borderRadius: "var(--ps-raio-cartao)", border: "1px solid var(--ps-borda)", background: "var(--ps-superficie)" }}>
          <table style={{ width: "100%", textAlign: "left", fontSize: "var(--ps-fs-sm)", color: "var(--ps-texto)", borderCollapse: "collapse" }}>
            <thead><tr style={{ borderBottom: "1px solid var(--ps-borda)" }}>{cols.map((c) => <th key={c.chave} style={{ padding: "8px 12px", fontSize: "var(--ps-fs-xs)", textTransform: "uppercase", letterSpacing: "0.04em", color: TEXTM, textAlign: alinhamentoColuna(c.chave as string), whiteSpace: "nowrap" }}>{c.rotulo}</th>)}</tr></thead>
            <tbody>{vis.map((d) => <tr key={d.tipo + d.id} style={{ borderBottom: "1px solid var(--ps-borda)" }}>{cols.map((c) => <td key={c.chave} style={{ padding: "8px 12px", textAlign: alinhamentoColuna(c.chave as string), whiteSpace: "nowrap" }}>{celula(d, c.chave as string)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </PaginaPremium>
  );
}
