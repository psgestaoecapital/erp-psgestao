"use client";
// P&M · Importar jobs do sistema anterior (PM-J, CEO 02/10). 1) escolher a planilha; 2) conferir o mapa das colunas (o sistema
// sugere pelo cabeçalho); 3) prévia: quantos entram pela regra do CEO (últimos 180 dias + em aberto, sem os "em aprovação"
// antigos), quantos ficam de fora e por quê; o banco confere de novo (já existe, cliente e responsável não achados);
// 4) importar. Nada é gravado sem a prévia; rodar de novo não duplica. Todo campo tem o "?".
// RD-106 (CEO 28/11) — fatia 1: chrome estrutural (neutros/accent/fontes) em tokens --ps-* do padrão de tela no banco.
// As cores de STATUS/pastel (verde "entram/importados", âmbar "novos/pendências", vermelho de erro) ficam para a fatia
// de design de status — não são tocadas aqui (o gate check-padrao-tela só cobra as linhas alteradas). Code: desenvolvedor_4_g.

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import * as XLSX from "xlsx";
import { Upload, FileSpreadsheet, CheckCircle2, AlertTriangle, ArrowLeft, History } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { erroAmigavel, codigoAmigavel } from "@/lib/erroAmigavel";
import { useCompanyIds } from "@/lib/useCompanyIds";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { CAMPOS, MOTIVO_TEXTO, adivinharMapa, ehCsv, selecionar, textoCsv, type CampoSiga, type Motivo } from "@/lib/pm/importSiga";

type Conferencia = { ok: boolean; erro?: string; mensagem?: string; total: number; novos: number; ja_existem: number; gravados: number;
  clientes_nao_encontrados: string[] | null; responsaveis_nao_encontrados: string[] | null; pecas_nao_encontradas: string[] | null };
type ImportacaoHist = { id: string; importado_em: string; total: number; novos: number; ja_existem: number; gravados: number;
  n_clientes_nao_encontrados: number; n_responsaveis_nao_encontrados: number; importado_por_nome: string | null };
const card = "rounded-2xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-4";
const dataHoraBR = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? "—" : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };
const hojeSP = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

export default function ImportarSigaPage() {
  const { selInfo, companyIds } = useCompanyIds();
  const empresa = selInfo.tipo === "empresa" && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null);
  const [arquivo, setArquivo] = useState<string>("");
  const [cab, setCab] = useState<string[]>([]);
  const [linhas, setLinhas] = useState<unknown[][]>([]);
  const [mapa, setMapa] = useState<Partial<Record<CampoSiga, number>>>({});
  const [conf, setConf] = useState<Conferencia | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [feito, setFeito] = useState<number | null>(null);
  const [historico, setHistorico] = useState<ImportacaoHist[]>([]);

  const carregarHistorico = useCallback(async () => {
    if (!empresa) { setHistorico([]); return; }
    const { data } = await supabase.rpc("fn_pm_siga_importacoes_listar", { p_company_id: empresa, p_limit: 20 });
    const r = data as { ok?: boolean; itens?: ImportacaoHist[] } | null;
    setHistorico(r?.ok && Array.isArray(r.itens) ? r.itens : []);
  }, [empresa]);

  useEffect(() => { void carregarHistorico(); }, [carregarHistorico]);

  async function ler(f: File) {
    setErro(null); setConf(null); setFeito(null);
    try {
      // CSV: texto com acentos certos e datas sem conversão (lidas por dataSiga, dd/mm/aaaa); Excel: como está
      const wb = ehCsv(f.name, f.type)
        ? XLSX.read(textoCsv(new Uint8Array(await f.arrayBuffer())), { type: "string", raw: true })
        : XLSX.read(await f.arrayBuffer(), { cellDates: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const m = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" });
      const i = m.findIndex((r) => (r as unknown[]).filter((x) => String(x ?? "").trim()).length >= 2); // pula títulos em cima
      if (i < 0) { setErro("A planilha está vazia."); return; }
      const c = (m[i] as unknown[]).map((x) => String(x ?? "").trim());
      setArquivo(f.name); setCab(c); setLinhas(m.slice(i + 1) as unknown[][]); setMapa(adivinharMapa(c));
    } catch { setErro("Não consegui ler esta planilha. Confira se o arquivo é .xlsx, .xls ou .csv e se não está corrompido ou protegido por senha."); }
  }

  const sel = useMemo(() => (linhas.length ? selecionar(linhas, mapa, hojeSP()) : null), [linhas, mapa]);
  const porMotivo = useMemo(() => {
    const r: Partial<Record<Motivo, number>> = {};
    for (const f of sel?.fora ?? []) r[f.motivo] = (r[f.motivo] ?? 0) + 1;
    return r;
  }, [sel]);
  const faltaObrigatorio = CAMPOS.filter((c) => c.obrigatorio && mapa[c.id] == null);

  async function chamar(gravar: boolean) {
    if (!empresa || !sel) return;
    setOcupado(true); setErro(null);
    const payload = sel.entra.map((l) => ({ numero: l.numero, rodada: l.rodada, titulo: l.titulo, cliente: l.cliente, responsavel: l.responsavel,
      situacao: l.situacao, prazo: l.prazo, criacao: l.criacao, peca: l.peca, briefing: l.briefing }));
    const { data, error } = await supabase.rpc("fn_pm_importar_jobs_siga", { p_company_id: empresa, p_linhas: payload, p_gravar: gravar });
    setOcupado(false);
    const r = data as Conferencia | null;
    if (error || !r?.ok) { setErro(r?.mensagem || (r?.erro ? codigoAmigavel(r.erro, "Não foi possível conferir.") : erroAmigavel(error, "Não foi possível conferir."))); return; }
    setConf(r);
    if (gravar) { setFeito(r.gravados); void carregarHistorico(); }
  }

  if (!empresa) return <div className="p-6 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Escolha uma empresa no seletor.</div>;

  return (
    <div className="min-h-screen bg-[var(--ps-fundo)] p-4 text-[color:var(--ps-texto)] md:p-6" data-testid="importar-siga-page">
      <div className="mx-auto max-w-4xl space-y-3">
        <Link href="/dashboard/pm/pauta" className="inline-flex items-center gap-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)] hover:underline"><ArrowLeft size={13} /> Pauta</Link>
        <header>
          <div className="flex items-center gap-1.5 text-[length:var(--ps-fs-xs)] font-semibold uppercase tracking-[0.18em] text-[color:var(--ps-destaque)]"><FileSpreadsheet size={13} /> P&amp;M · Implantação</div>
          <h1 className="text-[length:var(--ps-fs-xl)] font-medium leading-tight">Importar jobs do sistema anterior</h1>
          <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Entram os jobs dos últimos 180 dias e todos os que estão em aberto. Os &ldquo;em aprovação&rdquo; parados há mais de 180 dias ficam de fora. Nada é gravado antes da prévia.</p>
        </header>

        <section className={card}>
          <label className="block">
            <span className="mb-1 flex items-center text-[length:var(--ps-fs-xs)] font-semibold">1 · Planilha do sistema anterior<AjudaCampo chave="pm.importacao.arquivo" /></span>
            <span className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-[#C8941A]/60 bg-[#FAEEDA]/40 px-4 py-4 text-[13.5px] hover:bg-[#FAEEDA]">
              <Upload size={16} /> {arquivo ? `${arquivo} · ${linhas.length} linha(s)` : "Escolher arquivo (.xlsx, .xls ou .csv)"}
              <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void ler(f); }} data-testid="siga-arquivo" />
            </span>
          </label>
        </section>

        {!!cab.length && (
          <section className={card} data-testid="siga-mapa">
            <div className="mb-2 flex items-center text-[length:var(--ps-fs-xs)] font-semibold">2 · Colunas da planilha<AjudaCampo chave="pm.importacao.mapa" /></div>
            <div className="grid gap-2 sm:grid-cols-3">
              {CAMPOS.map((c) => (
                <label key={c.id} className="block text-[length:var(--ps-fs-xs)]">
                  <span className="mb-0.5 flex items-center text-[color:var(--ps-texto-suave)]">{c.rotulo}{c.obrigatorio ? " *" : ""}<AjudaCampo chave="pm.importacao.mapa" /></span>
                  <select className="w-full rounded-lg border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-2 py-1.5 text-[length:var(--ps-fs-sm)]" value={mapa[c.id] ?? ""} data-testid={`siga-mapa-${c.id}`}
                    onChange={(e) => setMapa((m) => ({ ...m, [c.id]: e.target.value === "" ? undefined : Number(e.target.value) }))}>
                    <option value="">— não tem —</option>
                    {cab.map((h, i) => <option key={i} value={i}>{h || `coluna ${i + 1}`}</option>)}
                  </select>
                </label>
              ))}
            </div>
            {!!faltaObrigatorio.length && <div className="mt-2 text-[12.5px] text-[#791F1F]">Escolha a coluna de: {faltaObrigatorio.map((c) => c.rotulo).join(", ")}.</div>}
          </section>
        )}

        {sel && !faltaObrigatorio.length && (
          <section className={card} data-testid="siga-previa">
            <div className="mb-2 flex items-center text-[length:var(--ps-fs-xs)] font-semibold">3 · Prévia<AjudaCampo chave="pm.importacao.previa" /></div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl bg-[#E5F2E1] p-3"><div className="text-[11px] text-[#2F5A1F]">entram</div><div className="text-[22px] font-medium" data-testid="siga-n-entram">{sel.entra.length}</div></div>
              <div className="rounded-xl bg-[var(--ps-borda)] p-3"><div className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">ficam de fora</div><div className="text-[length:var(--ps-fs-lg)] font-medium" data-testid="siga-n-fora">{sel.fora.length}</div></div>
              {conf && <div className="rounded-xl bg-[var(--ps-borda)] p-3"><div className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">já estão no sistema</div><div className="text-[length:var(--ps-fs-lg)] font-medium" data-testid="siga-n-existem">{conf.ja_existem}</div></div>}
              {conf && <div className="rounded-xl bg-[#FAEEDA] p-3"><div className="text-[11px] text-[#6B4A0E]">novos de verdade</div><div className="text-[22px] font-medium" data-testid="siga-n-novos">{conf.novos}</div></div>}
            </div>
            {!!sel.fora.length && (
              <div className="mt-2" data-testid="siga-fora-detalhe">
                <ul className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                  {(Object.entries(porMotivo) as [Motivo, number][]).map(([m, n]) => <li key={m}>· {n} {MOTIVO_TEXTO[m]}</li>)}
                </ul>
                <div className="mt-2 overflow-x-auto rounded-xl border border-[color:var(--ps-borda)]">
                  <table className="w-full text-[length:var(--ps-fs-xs)]">
                    <thead className="bg-[var(--ps-borda)] text-left text-[length:var(--ps-fs-xs)] uppercase tracking-wider text-[color:var(--ps-texto-suave)]"><tr><th className="px-2 py-1.5">Linha</th><th className="px-2">Nº do job</th><th className="px-2">Por que ficou de fora</th></tr></thead>
                    <tbody>
                      {sel.fora.slice(0, 12).map((f) => (
                        <tr key={f.linha} className="border-t border-[#3D2314]/6 text-[#6B4A0E]"><td className="px-2 py-1">{f.linha}</td><td className="px-2">{f.numero ?? "—"}</td><td className="px-2">{MOTIVO_TEXTO[f.motivo]}</td></tr>
                      ))}
                    </tbody>
                  </table>
                  {sel.fora.length > 12 && <div className="px-2 py-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">… e mais {sel.fora.length - 12} linha(s) fora</div>}
                </div>
              </div>
            )}
            <div className="mt-3 overflow-x-auto rounded-xl border border-[color:var(--ps-borda)]">
              <table className="w-full text-[length:var(--ps-fs-xs)]">
                <thead className="bg-[var(--ps-borda)] text-left text-[length:var(--ps-fs-xs)] uppercase tracking-wider text-[color:var(--ps-texto-suave)]"><tr><th className="px-2 py-1.5">Nº</th><th className="px-2">Título</th><th className="px-2">Cliente</th><th className="px-2">Responsável</th><th className="px-2">Situação</th><th className="px-2">Prazo</th></tr></thead>
                <tbody>
                  {sel.entra.slice(0, 12).map((l) => (
                    <tr key={l.numero} className="border-t border-[color:var(--ps-borda)]"><td className="px-2 py-1">{l.numero}{l.rodada ? String.fromCharCode(64 + Math.min(l.rodada, 26)) : ""}</td><td className="px-2">{l.titulo}</td><td className="px-2">{l.cliente ?? "—"}</td><td className="px-2">{l.responsavel ?? "—"}</td><td className="px-2">{l.situacao_original ?? "—"}</td><td className="px-2">{l.prazo?.split("-").reverse().join("/") ?? "—"}</td></tr>
                  ))}
                </tbody>
              </table>
              {sel.entra.length > 12 && <div className="px-2 py-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">… e mais {sel.entra.length - 12}</div>}
            </div>
            {conf && (
              <div className="mt-3 space-y-1 text-[length:var(--ps-fs-xs)]" data-testid="siga-conferencia">
                {!!conf.clientes_nao_encontrados?.length && <div className="flex gap-1.5 text-[#6B4A0E]"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> Clientes não encontrados no cadastro (o job entra sem cliente): {conf.clientes_nao_encontrados.join(", ")}</div>}
                {!!conf.responsaveis_nao_encontrados?.length && <div className="flex gap-1.5 text-[#6B4A0E]"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> Responsáveis sem usuário (fica o nome escrito): {conf.responsaveis_nao_encontrados.join(", ")}</div>}
                {!!conf.pecas_nao_encontradas?.length && <div className="flex gap-1.5 text-[color:var(--ps-texto-suave)]">Peças fora do catálogo (fica o texto): {conf.pecas_nao_encontradas.join(", ")}</div>}
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="inline-flex items-center">
                <button className="rounded-xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-4 py-2 text-[length:var(--ps-fs-sm)] disabled:opacity-40" disabled={ocupado || !sel.entra.length} onClick={() => void chamar(false)} data-testid="siga-conferir">Conferir no sistema</button>
                <AjudaCampo chave="pm.importacao.conferir" />
              </span>
              <span className="inline-flex items-center">
                <button className="rounded-xl bg-[var(--ps-estrutura)] px-4 py-2 text-[length:var(--ps-fs-sm)] font-medium text-white disabled:opacity-40" disabled={ocupado || !conf || !conf.novos || feito != null} onClick={() => void chamar(true)} data-testid="siga-importar">
                  {conf ? `Importar ${conf.novos} job(s)` : "Importar"}
                </button>
                <AjudaCampo chave="pm.importacao.importar" />
              </span>
            </div>
          </section>
        )}

        {erro && <div className="rounded-xl bg-[#F7E1E1] px-3 py-2 text-[12.5px] text-[#791F1F]" data-testid="siga-erro">{erro}</div>}
        {feito != null && (
          <div className="flex items-center justify-between gap-2 rounded-xl bg-[#E5F2E1] px-4 py-3 text-[13.5px] text-[#2F5A1F]" data-testid="siga-feito">
            <span className="flex items-center gap-1.5"><CheckCircle2 size={16} /> {feito} job(s) importado(s) do sistema anterior.</span>
            <Link href="/dashboard/pm/pauta" className="font-semibold underline">Abrir a Pauta</Link>
          </div>
        )}

        <section className={card} data-testid="siga-historico">
          <div className="mb-2 flex items-center text-[length:var(--ps-fs-xs)] font-semibold"><History size={13} className="mr-1.5 text-[color:var(--ps-destaque)]" />Histórico de importações<AjudaCampo chave="pm.importacao.historico" /></div>
          {historico.length === 0 ? (
            <div className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Nenhuma importação registrada nesta empresa ainda.</div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[color:var(--ps-borda)]">
              <table className="w-full text-[length:var(--ps-fs-xs)]">
                <thead className="bg-[var(--ps-borda)] text-left text-[length:var(--ps-fs-xs)] uppercase tracking-wider text-[color:var(--ps-texto-suave)]">
                  <tr><th className="px-2 py-1.5">Quando</th><th className="px-2">Quem</th><th className="px-2 text-right">Linhas</th><th className="px-2 text-right">Novos</th><th className="px-2 text-right">Já existiam</th><th className="px-2 text-right">Importados</th><th className="px-2">Pendências</th></tr>
                </thead>
                <tbody>
                  {historico.map((h) => (
                    <tr key={h.id} className="border-t border-[color:var(--ps-borda)]">
                      <td className="px-2 py-1 whitespace-nowrap">{dataHoraBR(h.importado_em)}</td>
                      <td className="px-2">{h.importado_por_nome ?? "—"}</td>
                      <td className="px-2 text-right">{h.total}</td>
                      <td className="px-2 text-right">{h.novos}</td>
                      <td className="px-2 text-right text-[color:var(--ps-texto-suave)]">{h.ja_existem}</td>
                      <td className="px-2 text-right font-medium text-[#2F5A1F]">{h.gravados}</td>
                      <td className="px-2 text-[#6B4A0E]">
                        {h.n_clientes_nao_encontrados > 0 ? `${h.n_clientes_nao_encontrados} s/ cliente` : ""}
                        {h.n_clientes_nao_encontrados > 0 && h.n_responsaveis_nao_encontrados > 0 ? " · " : ""}
                        {h.n_responsaveis_nao_encontrados > 0 ? `${h.n_responsaveis_nao_encontrados} s/ resp.` : ""}
                        {h.n_clientes_nao_encontrados === 0 && h.n_responsaveis_nao_encontrados === 0 ? "—" : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
