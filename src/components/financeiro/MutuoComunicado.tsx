"use client";
// src/components/financeiro/MutuoComunicado.tsx
//
// Mútuo V2.2 — painel "Comunicado e histórico" de um empréstimo entre empresas do grupo (CEO 09/12):
//  • Comunicados: um por evento (contrato, transferência, devolução, reemissão), nunca apagados, com versão do
//    modelo, hash, quem/quando; PDF; "Marcar como enviado ao contador / ao jurídico" (opcional, nunca trava).
//  • Histórico para o contador: por mês — liberado, devolvido, saldo devedor no fim do mês e a soma dos saldos
//    diários. Base para o contador: o sistema NÃO aplica alíquota nem calcula imposto. PDF e planilha.
//  • Contrato: anexo e quem assina (opcionais, nada é obrigatório).
// RD-95: "?" em todo campo/ação. RD-106: cores só por var(--ps-…).

import { useCallback, useEffect, useState } from "react";
import * as XLSX from "xlsx";
import { supabase } from "@/lib/supabase";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { gerarMutuoPdf, baixarArquivo } from "@/lib/financeiro/mutuoPdf";
import { X, FileDown, Send, RefreshCw, Paperclip } from "lucide-react";

const ROTA = "/dashboard/financeiro/mutuo";
const brl = (n: number) => (Number(n) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBR = (d?: string | null) => (d ? new Date(d.length > 10 ? d : d + "T00:00:00").toLocaleDateString("pt-BR") : "—");
const mesBR = (m: string) => { const [a, b] = m.split("-"); return `${b}/${a}`; };
const EVENTO: Record<string, string> = {
  criacao: "Contrato criado", reclassificacao: "Trazido do histórico", liberacao: "Transferência",
  devolucao: "Devolução", reemissao: "Emitido de novo",
};

export type MutuoParaComunicado = {
  id: string; empresa_mutuante_id: string; empresa_mutuaria_id: string; nome_mutuante: string; nome_mutuaria: string;
  limite?: number | null; prazo_devolucao?: string | null; signatario_mutuante?: string | null; signatario_mutuaria?: string | null;
  contrato_anexo_path?: string | null; contrato_anexo_nome?: string | null;
};
type Comunicado = {
  id: string; evento: string; modelo_versao: number; hash: string; gerado_em: string; texto: string;
  conteudo: { historico?: Historico } | null;
  enviado_contador_em: string | null; enviado_juridico_em: string | null;
};
type Mes = { mes: string; liberado: number; devolvido: number; saldo_fim_do_mes: number; soma_dos_saldos_diarios: number; dias: number };
type Historico = {
  ate?: string; eventos?: { data: string; tipo: string; valor: number; origem: string; comprovante: boolean }[];
  meses?: Mes[]; dias?: { dia: string; saldo: number }[]; saldo_final?: number; observacao?: string;
};

const cor = { texto: "var(--ps-texto)", suave: "var(--ps-texto-suave)", borda: "var(--ps-borda)", superficie: "var(--ps-superficie)", fundo: "var(--ps-fundo)", estrutura: "var(--ps-estrutura)" };
const AVISO_CONTADOR = "Números de base para o contador. O sistema não aplica alíquota nem calcula imposto: a apuração é do contador.";

function tabelaMeses(meses: Mes[]) {
  return {
    cabecalho: ["Mês", "Liberado", "Devolvido", "Saldo no fim do mês", "Soma dos saldos diários", "Dias"],
    linhas: meses.map((m) => [mesBR(m.mes), brl(m.liberado), brl(m.devolvido), brl(m.saldo_fim_do_mes), brl(m.soma_dos_saldos_diarios), String(m.dias)]),
    larguras: [0.8, 1.2, 1.2, 1.5, 1.8, 0.5],
  };
}

export function MutuoComunicado({
  mutuo, onFechar, onFeito,
}: {
  mutuo: MutuoParaComunicado;
  onFechar: () => void;
  onFeito: (m: { tipo: "ok" | "erro"; texto: string }) => void;
}) {
  const [aba, setAba] = useState<"comunicados" | "historico" | "contrato">("comunicados");
  const [lista, setLista] = useState<Comunicado[]>([]);
  const [hist, setHist] = useState<Historico | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const par = `${mutuo.nome_mutuante} -> ${mutuo.nome_mutuaria}`;

  const buscarLista = useCallback(async () => {
    const { data } = await supabase.from("erp_mutuo_comunicado")
      .select("id, evento, modelo_versao, hash, gerado_em, texto, conteudo, enviado_contador_em, enviado_juridico_em")
      .eq("mutuo_id", mutuo.id).order("gerado_em", { ascending: false });
    return (data || []) as Comunicado[];
  }, [mutuo.id]);
  const carregar = useCallback(async () => { setLista(await buscarLista()); }, [buscarLista]);
  useEffect(() => {
    let vivo = true;
    void buscarLista().then((l) => { if (vivo) setLista(l); });
    void Promise.resolve(supabase.rpc("fn_mutuo_historico", { p_mutuante: mutuo.empresa_mutuante_id, p_mutuaria: mutuo.empresa_mutuaria_id, p_ate: null }))
      .then(({ data }) => {
        if (!vivo) return;
        if (data?.ok) setHist(data as Historico); else setErro(data?.mensagem || "Não foi possível carregar o histórico.");
      });
    return () => { vivo = false; };
  }, [buscarLista, mutuo.empresa_mutuante_id, mutuo.empresa_mutuaria_id]);

  const emitir = async () => {
    setBusy(true);
    const { data } = await supabase.rpc("fn_mutuo_comunicado_emitir", { p_mutuo_id: mutuo.id });
    setBusy(false);
    if (!data?.ok) { setErro(data?.mensagem || "Não foi possível emitir agora."); return; }
    await carregar();
    onFeito({ tipo: "ok", texto: "Comunicado CRIADO com os dados de hoje (os anteriores continuam guardados)." });
  };
  const marcar = async (c: Comunicado, destino: "contador" | "juridico") => {
    const { data } = await supabase.rpc("fn_mutuo_comunicado_marcar", { p_comunicado_id: c.id, p_destino: destino });
    if (!data?.ok) { setErro(data?.mensagem || "Não foi possível marcar agora."); return; }
    await carregar();
  };
  const pdfComunicado = async (c: Comunicado) => {
    const meses = c.conteudo?.historico?.meses || [];
    const bytes = await gerarMutuoPdf({
      titulo: "Comunicado legal - empréstimo entre empresas do grupo",
      subtitulo: `${par} · ${EVENTO[c.evento] || c.evento} · gerado em ${new Date(c.gerado_em).toLocaleString("pt-BR")} · modelo v${c.modelo_versao} · verificação ${c.hash.slice(0, 16)}`,
      texto: c.texto,
      tabela: meses.length ? tabelaMeses(meses) : undefined,
      rodape: AVISO_CONTADOR,
    });
    baixarArquivo(bytes, `comunicado-mutuo-${c.gerado_em.slice(0, 10)}-${c.hash.slice(0, 8)}.pdf`, "application/pdf");
  };
  const pdfHistorico = async () => {
    if (!hist) return;
    const bytes = await gerarMutuoPdf({
      titulo: "Histórico para o contador - empréstimo entre empresas do grupo",
      subtitulo: `${par} · até ${dataBR(hist.ate)} · saldo a devolver ${brl(hist.saldo_final || 0)}`,
      texto: (hist.eventos || []).map((e) => `${dataBR(e.data)} · ${e.tipo === "devolucao" ? "Devolução" : "Liberação"} · ${brl(e.valor)}${e.comprovante ? " · com comprovante" : ""}`).join("\n"),
      tabela: tabelaMeses(hist.meses || []),
      rodape: hist.observacao || AVISO_CONTADOR,
    });
    baixarArquivo(bytes, `historico-mutuo-${hist.ate || "hoje"}.pdf`, "application/pdf");
  };
  const planilha = () => {
    if (!hist) return;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((hist.meses || []).map((m) => ({
      "Mês": mesBR(m.mes), "Liberado": m.liberado, "Devolvido": m.devolvido, "Saldo no fim do mês": m.saldo_fim_do_mes,
      "Soma dos saldos diários": m.soma_dos_saldos_diarios, "Dias": m.dias,
    }))), "Meses");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((hist.dias || []).map((d) => ({ "Dia": dataBR(d.dia), "Saldo devedor no fim do dia": d.saldo }))), "Dia a dia");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((hist.eventos || []).map((e) => ({
      "Data": dataBR(e.data), "Tipo": e.tipo === "devolucao" ? "Devolução" : "Liberação", "Valor": e.valor, "Comprovante": e.comprovante ? "sim" : "não",
    }))), "Lançamentos");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[par], [hist.observacao || AVISO_CONTADOR]]), "Leia-me");
    const bytes = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    baixarArquivo(bytes, `historico-mutuo-${hist.ate || "hoje"}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  };

  const botao = "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs";
  const estiloBotao = { borderColor: cor.borda, color: cor.texto, background: cor.superficie };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4" style={{ background: "var(--ps-overlay, rgba(0,0,0,0.45))" }} role="dialog" aria-modal="true">
      <div className="flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl" style={{ background: cor.superficie }}>
        <div className="flex items-start justify-between gap-2 border-b px-4 py-3" style={{ borderColor: cor.borda }}>
          <div>
            <h2 className="flex items-center gap-1 text-base font-semibold" style={{ color: cor.estrutura }}>
              Comunicado e histórico <AjudaCampo chave="mutuo.comunicado" rota={ROTA} />
            </h2>
            <p className="text-xs" style={{ color: cor.suave }}>{mutuo.nome_mutuante} → {mutuo.nome_mutuaria}</p>
          </div>
          <button onClick={onFechar} aria-label="Fechar" className="rounded-lg p-1" style={{ color: cor.suave }}><X className="h-5 w-5" /></button>
        </div>

        <div className="flex gap-1 border-b px-4" style={{ borderColor: cor.borda }}>
          {([["comunicados", "Comunicados"], ["historico", "Histórico para o contador"], ["contrato", "Contrato"]] as const).map(([k, t]) => (
            <button key={k} onClick={() => setAba(k)} className="px-2 py-2 text-xs font-medium sm:text-sm"
              style={{ color: aba === k ? cor.estrutura : cor.suave, borderBottom: aba === k ? "2px solid var(--ps-destaque)" : "2px solid transparent" }}>
              {t}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-sm" style={{ color: cor.texto }}>
          {erro && <p className="mb-2" style={{ color: "var(--ps-vermelho)" }}>{erro}</p>}

          {aba === "comunicados" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs" style={{ color: cor.suave }}>Um comunicado por evento, guardado para sempre. Marcar como enviado é opcional e não trava nada.</p>
                <span className="inline-flex shrink-0 items-center gap-1">
                  <button disabled={busy} onClick={() => void emitir()} className={botao} style={estiloBotao} data-testid="mutuo-comunicado-emitir">
                    <RefreshCw className="h-3.5 w-3.5" /> Emitir de novo
                  </button>
                  <AjudaCampo chave="mutuo.comunicado.emitir" rota={ROTA} />
                </span>
              </div>
              {lista.length === 0 ? (
                <p className="rounded-lg border border-dashed p-4 text-center text-xs" style={{ borderColor: cor.borda, color: cor.suave }}>
                  Nenhum comunicado ainda. Toque em &quot;Emitir de novo&quot; para gerar o primeiro com os dados de hoje.
                </p>
              ) : lista.map((c) => (
                <div key={c.id} className="rounded-lg border p-3" style={{ borderColor: cor.borda }} data-testid="mutuo-comunicado-item">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-medium">{EVENTO[c.evento] || c.evento} · {new Date(c.gerado_em).toLocaleString("pt-BR")}</p>
                      <p className="text-xs" style={{ color: cor.suave }}>modelo v{c.modelo_versao} · verificação {c.hash.slice(0, 16)}</p>
                    </div>
                    <span className="inline-flex items-center gap-1">
                      <button onClick={() => void pdfComunicado(c)} className={botao} style={estiloBotao}><FileDown className="h-3.5 w-3.5" /> PDF</button>
                      <AjudaCampo chave="mutuo.comunicado" rota={ROTA} testid={`mutuo.comunicado.pdf.${c.id}`} />
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    {(["contador", "juridico"] as const).map((d) => {
                      const em = d === "contador" ? c.enviado_contador_em : c.enviado_juridico_em;
                      return em ? (
                        <span key={d} style={{ color: cor.suave }}>Enviado ao {d === "contador" ? "contador" : "jurídico"} em {dataBR(em)}</span>
                      ) : (
                        <button key={d} onClick={() => void marcar(c, d)} className={botao} style={estiloBotao}>
                          <Send className="h-3.5 w-3.5" /> Marcar como enviado ao {d === "contador" ? "contador" : "jurídico"}
                        </button>
                      );
                    })}
                    <AjudaCampo chave="mutuo.comunicado.enviado" rota={ROTA} testid={`mutuo.comunicado.enviado.${c.id}`} />
                  </div>
                </div>
              ))}
            </div>
          )}

          {aba === "historico" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1 text-xs" style={{ color: cor.suave }}>
                  {AVISO_CONTADOR} <AjudaCampo chave="mutuo.historico_contador" rota={ROTA} />
                </p>
                <span className="inline-flex items-center gap-1">
                  <button disabled={!hist} onClick={() => void pdfHistorico()} className={botao} style={estiloBotao} data-testid="mutuo-historico-pdf"><FileDown className="h-3.5 w-3.5" /> PDF</button>
                  <button disabled={!hist} onClick={planilha} className={botao} style={estiloBotao} data-testid="mutuo-historico-planilha"><FileDown className="h-3.5 w-3.5" /> Planilha</button>
                  <AjudaCampo chave="mutuo.historico_contador.exportar" rota={ROTA} />
                </span>
              </div>
              {!hist ? <p className="text-xs" style={{ color: cor.suave }}>Carregando…</p> : (hist.meses || []).length === 0 ? (
                <p className="rounded-lg border border-dashed p-4 text-center text-xs" style={{ borderColor: cor.borda, color: cor.suave }}>{hist.observacao}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[520px] text-xs">
                    <thead>
                      <tr style={{ color: cor.suave }}>
                        <th className="py-1 text-left font-medium">Mês</th><th className="text-right font-medium">Liberado</th>
                        <th className="text-right font-medium">Devolvido</th><th className="text-right font-medium">Saldo no fim do mês</th>
                        <th className="text-right font-medium">Soma dos saldos diários</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(hist.meses || []).map((m) => (
                        <tr key={m.mes} className="border-t" style={{ borderColor: cor.borda }}>
                          <td className="py-1">{mesBR(m.mes)}</td><td className="text-right">{brl(m.liberado)}</td>
                          <td className="text-right">{brl(m.devolvido)}</td><td className="text-right">{brl(m.saldo_fim_do_mes)}</td>
                          <td className="text-right">{brl(m.soma_dos_saldos_diarios)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-2 text-xs" style={{ color: cor.suave }}>Saldo a devolver: <strong style={{ color: cor.texto }}>{brl(hist.saldo_final || 0)}</strong>. O dia a dia está na planilha.</p>
                </div>
              )}
            </div>
          )}

          {aba === "contrato" && <AbaContrato mutuo={mutuo} onFeito={(m) => { onFeito(m); void carregar(); }} />}
        </div>
      </div>
    </div>
  );
}

function AbaContrato({ mutuo, onFeito }: { mutuo: MutuoParaComunicado; onFeito: (m: { tipo: "ok" | "erro"; texto: string }) => void }) {
  const [sigA, setSigA] = useState(mutuo.signatario_mutuante || "");
  const [sigB, setSigB] = useState(mutuo.signatario_mutuaria || "");
  const [limite, setLimite] = useState(mutuo.limite ? String(mutuo.limite).replace(".", ",") : "");
  const [prazo, setPrazo] = useState(mutuo.prazo_devolucao || "");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const mesmo = sigA.trim() !== "" && sigA.trim().toLowerCase() === sigB.trim().toLowerCase();

  const salvar = async () => {
    setBusy(true); setErro(null);
    const input: Record<string, string | null> = {
      signatario_mutuante: sigA, signatario_mutuaria: sigB, prazo_devolucao: prazo || null,
      limite: limite ? String(Number(limite.replace(/\./g, "").replace(",", "."))) : null,
    };
    if (arquivo) {
      const path = `${mutuo.empresa_mutuante_id}/mutuo/${mutuo.id}/${Date.now()}-${arquivo.name.replace(/[^\w.\-]+/g, "_")}`;
      const up = await supabase.storage.from("contratos-assinados").upload(path, arquivo, { upsert: false });
      if (up.error) { setBusy(false); setErro("Não foi possível anexar o contrato (" + up.error.message + "). Os outros dados não foram salvos."); return; }
      input.contrato_anexo_path = path; input.contrato_anexo_nome = arquivo.name;
    }
    const { data } = await supabase.rpc("fn_mutuo_contrato_atualizar", { p_mutuo_id: mutuo.id, p_input: input });
    setBusy(false);
    if (!data?.ok) { setErro(data?.mensagem || "Não foi possível salvar agora."); return; }
    onFeito({ tipo: "ok", texto: "Contrato ALTERADO. Para o comunicado sair com estes dados, toque em \"Emitir de novo\"." });
  };
  const verAnexo = async () => {
    if (!mutuo.contrato_anexo_path) return;
    const { data } = await supabase.storage.from("contratos-assinados").createSignedUrl(mutuo.contrato_anexo_path, 120);
    if (data?.signedUrl) window.open(data.signedUrl, "_blank", "noopener");
  };

  const campo = "w-full rounded-lg border px-3 py-2 text-sm";
  const estilo = { borderColor: cor.borda, background: cor.superficie, color: cor.texto };
  const rotulo = "mb-1 flex items-center gap-1 text-xs font-medium";
  return (
    <div className="space-y-3">
      <p className="text-xs" style={{ color: cor.suave }}>Nada aqui é obrigatório: as transferências funcionam sem contrato anexado.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block">
          <span className={rotulo} style={{ color: cor.suave }}>Quem assina por {mutuo.nome_mutuante} <AjudaCampo chave="mutuo.contrato.signatarios" rota={ROTA} /></span>
          <input value={sigA} onChange={(e) => setSigA(e.target.value)} className={campo} style={estilo} />
        </label>
        <label className="block">
          <span className={rotulo} style={{ color: cor.suave }}>Quem assina por {mutuo.nome_mutuaria} <AjudaCampo chave="mutuo.contrato.signatarios" rota={ROTA} testid="mutuo.contrato.signatarios.2" /></span>
          <input value={sigB} onChange={(e) => setSigB(e.target.value)} className={campo} style={estilo} />
        </label>
        <label className="block">
          <span className={rotulo} style={{ color: cor.suave }}>Limite (opcional) <AjudaCampo chave="mutuo.contrato.limite" rota={ROTA} /></span>
          <input value={limite} onChange={(e) => setLimite(e.target.value)} inputMode="decimal" placeholder="sem limite" className={campo} style={estilo} />
        </label>
        <label className="block">
          <span className={rotulo} style={{ color: cor.suave }}>Prazo de devolução (opcional) <AjudaCampo chave="mutuo.contrato.prazo" rota={ROTA} /></span>
          <input type="date" value={prazo} onChange={(e) => setPrazo(e.target.value)} className={campo} style={estilo} />
        </label>
        <div className="sm:col-span-2">
          <label className="block">
            <span className={rotulo} style={{ color: cor.suave }}>Contrato anexado (opcional) <AjudaCampo chave="mutuo.contrato.anexo" rota={ROTA} /></span>
            <input type="file" accept="application/pdf,image/*" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} className="block w-full text-xs" />
          </label>
          {mutuo.contrato_anexo_path && (
            <button type="button" onClick={() => void verAnexo()} className="mt-1 inline-flex items-center gap-1 text-xs underline" style={{ color: cor.estrutura }} data-ajuda="mutuo.contrato.anexo">
              <Paperclip className="h-3.5 w-3.5" /> {mutuo.contrato_anexo_nome || "ver contrato"}
            </button>
          )}
        </div>
      </div>
      {mesmo && (
        <p className="rounded-lg px-3 py-2 text-xs" style={{ background: cor.fundo, color: cor.texto }}>
          A mesma pessoa assina pelas duas empresas. Isso é permitido, mas o comunicado passa a trazer o aviso do Código Civil, art. 117 (contrato consigo mesmo).
        </p>
      )}
      {erro && <p className="text-xs" style={{ color: "var(--ps-vermelho)" }}>{erro}</p>}
      <div className="flex justify-end">
        <button disabled={busy} onClick={() => void salvar()} className="rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50" style={{ background: cor.estrutura, color: cor.superficie }} data-testid="mutuo-contrato-salvar">
          {busy ? "Salvando…" : "Salvar contrato"}
        </button>
      </div>
    </div>
  );
}
