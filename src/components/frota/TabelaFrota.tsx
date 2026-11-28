// Frota · visão "Tabela" (SPEC v2 · PR-F1 · 1.4): uma linha por veículo, células editáveis, salva por linha ao sair do campo
// pelo fn_hub_frota_veiculo_salvar (que só altera as chaves enviadas). Colar do Excel numa célula preenche as linhas de
// baixo na mesma coluna. A ficha em % (calculada no banco) mostra o que falta para os alertas e o custo funcionarem.
"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { erroAmigavel } from "@/lib/erroAmigavel";
import { USOS, TIPOS_VEICULO, COMBUSTIVEIS, decimalBR, avisoKmInformado } from "@/components/frota/frota-comum";

const ROTA = "/dashboard/projetos/frota";
const ESP = "#3D2314", BRANCO = "#FFFFFF", BD = "#E7DED3", TXM = "#6B5D4F", BG = "#F7F3EC";

type FichaItem = { chave: string; rotulo: string; ok: boolean };
export type VeiculoTabela = {
  id: string; placa: string; tipo: string; combustivel: string | null; km_atual: number; km_fonte: string; km_atualizado_em: string | null;
  km_informado: number | null; capacidade_kg: number | null; valor_aquisicao: number | null; data_entrada: string | null;
  vida_util_anos: number | null; valor_residual: number | null; uso: string | null;
  financiamento_parcela: number | null; financiamento_fim: string | null; ficha_pct: number | null; ficha: FichaItem[];
};

type Tipo = "texto" | "km" | "inteiro" | "moeda" | "data" | "opcao";
type Coluna = { chave: string; rotulo: string; ajuda: string; tipo: Tipo; opcoes?: readonly (readonly [string, string])[]; largura: number };

const COLUNAS: Coluna[] = [
  { chave: "placa", rotulo: "Placa", ajuda: "projetos.frota.placa", tipo: "texto", largura: 96 },
  { chave: "tipo", rotulo: "Tipo", ajuda: "projetos.frota.tipo", tipo: "opcao", opcoes: TIPOS_VEICULO, largura: 118 },
  { chave: "combustivel", rotulo: "Combustível", ajuda: "projetos.frota.combustivel", tipo: "opcao", opcoes: COMBUSTIVEIS.map((c) => [c, c] as const), largura: 110 },
  { chave: "km_informado", rotulo: "Km de hoje", ajuda: "projetos.frota.km_informado", tipo: "km", largura: 110 },
  { chave: "capacidade_kg", rotulo: "Capacidade (kg)", ajuda: "projetos.frota.capacidade_kg", tipo: "inteiro", largura: 104 },
  { chave: "valor_aquisicao", rotulo: "Valor de aquisição", ajuda: "projetos.frota.valor_aquisicao", tipo: "moeda", largura: 124 },
  { chave: "data_entrada", rotulo: "Entrada na frota", ajuda: "projetos.frota.data_entrada", tipo: "data", largura: 136 },
  { chave: "vida_util_anos", rotulo: "Vida útil (anos)", ajuda: "projetos.frota.vida_util_anos", tipo: "inteiro", largura: 88 },
  { chave: "valor_residual", rotulo: "Valor residual", ajuda: "projetos.frota.valor_residual", tipo: "moeda", largura: 116 },
  { chave: "uso", rotulo: "Uso", ajuda: "projetos.frota.uso", tipo: "opcao", opcoes: USOS, largura: 118 },
  { chave: "financiamento_parcela", rotulo: "Parcela", ajuda: "projetos.frota.financiamento_parcela", tipo: "moeda", largura: 108 },
  { chave: "financiamento_fim", rotulo: "Fim do financiamento", ajuda: "projetos.frota.financiamento_fim", tipo: "data", largura: 136 },
];

type Linha = Record<string, string>;
const FONTE: Record<string, string> = {
  rastreador: "rastreador", abastecimento: "abastecimento", viagem: "viagem", manutencao: "manutenção", informado: "informado", inicial: "km inicial",
};

function paraTexto(v: VeiculoTabela, c: Coluna): string {
  const x = (v as unknown as Record<string, unknown>)[c.chave];
  if (x == null || x === "") return "";
  if (c.tipo === "moeda") return Number(x).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (c.tipo === "km" || c.tipo === "inteiro") return String(Math.round(Number(x)));
  if (c.tipo === "data") return String(x).slice(0, 10);
  return String(x);
}

// valor colado/digitado → o que o banco aceita
function normalizar(c: Coluna, bruto: string): string {
  const t = (bruto ?? "").trim();
  if (!t) return "";
  if (c.tipo === "km" || c.tipo === "inteiro") return t.replace(/\D/g, "");
  if (c.tipo === "moeda") return decimalBR(t);
  if (c.tipo === "texto") return c.chave === "placa" ? t.replace(/[^A-Za-z0-9]/g, "").toUpperCase() : t;
  if (c.tipo === "data") {
    const br = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (br) return `${br[3]}-${br[2].padStart(2, "0")}-${br[1].padStart(2, "0")}`;
    const mes = t.match(/^(\d{1,2})\/(\d{4})$/); // "10/2028" (fim do financiamento) → último dia do mês
    if (mes) { const d = new Date(Number(mes[2]), Number(mes[1]), 0); return d.toISOString().slice(0, 10); }
    return t.slice(0, 10);
  }
  if (c.tipo === "opcao") {
    const achou = (c.opcoes ?? []).find(([v, n]) => v.toLowerCase() === t.toLowerCase() || n.toLowerCase() === t.toLowerCase());
    return achou ? achou[0] : t;
  }
  return t;
}

export function TabelaFrota({ companyId, veiculos, onSalvo, onAbrir }: {
  companyId: string; veiculos: VeiculoTabela[]; onSalvo: () => void; onAbrir: (id: string) => void;
}) {
  const ordenados = useMemo(() => [...veiculos].sort((a, b) => a.placa.localeCompare(b.placa)), [veiculos]);
  const original = useMemo(() => {
    const o: Record<string, Linha> = {};
    for (const v of ordenados) { o[v.id] = {}; for (const c of COLUNAS) o[v.id][c.chave] = paraTexto(v, c); }
    return o;
  }, [ordenados]);
  const [draft, setDraft] = useState<Record<string, Linha>>(original);
  const [estado, setEstado] = useState<Record<string, { s: "salvando" | "salvo" | "erro"; msg?: string }>>({});
  useEffect(() => { setDraft(original); }, [original]);

  // km de hoje fora do esperado: não grava até a pessoa confirmar (os outros campos da linha gravam normalmente)
  const [kmPendente, setKmPendente] = useState<Record<string, { valor: string; msg: string }>>({});

  async function salvarLinha(id: string, linha: Linha, kmConfirmado?: string) {
    const mudou: Record<string, string> = {};
    for (const c of COLUNAS) if ((linha[c.chave] ?? "") !== (original[id]?.[c.chave] ?? "")) mudou[c.chave] = normalizar(c, linha[c.chave] ?? "");
    if (mudou.km_informado && mudou.km_informado !== kmConfirmado) {
      const atual = ordenados.find((x) => x.id === id)?.km_atual;
      const msg = avisoKmInformado(Number(mudou.km_informado), atual);
      if (msg) { setKmPendente((p) => ({ ...p, [id]: { valor: mudou.km_informado, msg } })); delete mudou.km_informado; }
    }
    if (mudou.km_informado) setKmPendente((p) => { const n = { ...p }; delete n[id]; return n; });
    if (Object.keys(mudou).length === 0) return;
    setEstado((e) => ({ ...e, [id]: { s: "salvando" } }));
    const { error } = await supabase.rpc("fn_hub_frota_veiculo_salvar", { p_company_id: companyId, p_id: id, p_dados: mudou });
    if (error) { setEstado((e) => ({ ...e, [id]: { s: "erro", msg: erroAmigavel(error) } })); return false; }
    setEstado((e) => ({ ...e, [id]: { s: "salvo" } }));
    return true;
  }

  async function aoSair(id: string) {
    const ok = await salvarLinha(id, draft[id]);
    if (ok) onSalvo();
  }

  // Colar do Excel: vários valores (um por linha) a partir da célula onde colou, na mesma coluna; salva cada linha.
  async function aoColar(e: React.ClipboardEvent, idx: number, c: Coluna) {
    const texto = e.clipboardData.getData("text");
    const valores = texto.replace(/\r/g, "").split("\n").map((x) => x.split("\t")[0]);
    while (valores.length && valores[valores.length - 1] === "") valores.pop();
    if (valores.length <= 1) return; // 1 valor: colagem normal da célula
    e.preventDefault();
    const novo = { ...draft };
    const afetados: string[] = [];
    valores.forEach((val, k) => {
      const v = ordenados[idx + k];
      if (!v) return;
      novo[v.id] = { ...novo[v.id], [c.chave]: val.trim() };
      afetados.push(v.id);
    });
    setDraft(novo);
    let algum = false;
    for (const id of afetados) { if (await salvarLinha(id, novo[id])) algum = true; }
    if (algum) onSalvo();
  }

  const set = (id: string, chave: string, val: string) => setDraft((d) => ({ ...d, [id]: { ...d[id], [chave]: val } }));
  const cel = "w-full rounded border px-2 py-1 text-xs";

  if (ordenados.length === 0) {
    return <div className="rounded-xl border p-6 text-center text-sm" style={{ borderColor: BD, background: BRANCO, color: TXM }}>Nenhum veículo cadastrado. Use “Novo veículo” na visão Frota.</div>;
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1 text-xs" style={{ color: TXM }}>
        Edite direto na célula: cada linha salva ao sair do campo. Copie uma coluna do Excel e cole na primeira linha para preencher as de baixo.
        <AjudaCampo chave="projetos.frota.tabela_colar" rota={ROTA} />
      </div>
      <div className="overflow-x-auto rounded-xl border" style={{ borderColor: BD, background: BRANCO }}>
        <table className="min-w-full text-left text-xs" data-testid="frota-tabela">
          <thead style={{ background: BG }}>
            <tr>
              {COLUNAS.map((c) => (
                <th key={c.chave} className="px-2 py-2 font-semibold" style={{ minWidth: c.largura, color: ESP }}>
                  <span className="inline-flex items-center">{c.rotulo}<AjudaCampo chave={c.ajuda} rota={ROTA} /></span>
                </th>
              ))}
              <th className="px-2 py-2 font-semibold" style={{ minWidth: 150, color: ESP }}>
                <span className="inline-flex items-center">Ficha<AjudaCampo chave="projetos.frota.ficha" rota={ROTA} /></span>
              </th>
              <th className="px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {ordenados.map((v, idx) => (
              <tr key={v.id} className="border-t" style={{ borderColor: BD }} onBlur={(e) => {
                // salva quando o foco sai da LINHA (não a cada célula)
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) void aoSair(v.id);
              }}>
                {COLUNAS.map((c) => (
                  <td key={c.chave} className="px-1 py-1 align-top">
                    {c.tipo === "opcao" ? (
                      <select aria-label={`${c.rotulo} ${v.placa}`} className={cel} style={{ borderColor: BD }} value={draft[v.id]?.[c.chave] ?? ""}
                        onChange={(e) => set(v.id, c.chave, e.target.value)}>
                        <option value="">—</option>
                        {(c.opcoes ?? []).map(([val, n]) => <option key={val} value={val}>{n}</option>)}
                      </select>
                    ) : (
                      <input aria-label={`${c.rotulo} ${v.placa}`} data-testid={`tab-${c.chave}-${idx}`} className={cel} style={{ borderColor: BD }}
                        type={c.tipo === "data" ? "date" : "text"}
                        inputMode={c.tipo === "km" || c.tipo === "inteiro" ? "numeric" : c.tipo === "moeda" ? "decimal" : undefined}
                        value={draft[v.id]?.[c.chave] ?? ""} onChange={(e) => set(v.id, c.chave, e.target.value)}
                        onPaste={(e) => void aoColar(e, idx, c)}
                        placeholder={c.chave === "km_informado" ? Math.round(v.km_atual).toLocaleString("pt-BR") : undefined} />
                    )}
                    {c.chave === "km_informado" && (
                      <div className="mt-0.5 text-[10px]" style={{ color: TXM }}>
                        atual {Math.round(v.km_atual).toLocaleString("pt-BR")} · {FONTE[v.km_fonte] ?? v.km_fonte}
                        {v.km_atualizado_em ? ` · ${v.km_atualizado_em.slice(0, 10).split("-").reverse().join("/")}` : ""}
                      </div>
                    )}
                    {c.chave === "km_informado" && kmPendente[v.id] && (
                      <div className="mt-1 rounded border p-1 text-[10px]" data-testid={`tab-km-confirmar-${idx}`} style={{ borderColor: "#F59E0B", background: "#FFFBEB", color: "#92400E" }}>
                        {kmPendente[v.id].msg}
                        <button type="button" className="ml-1 font-semibold underline"
                          onClick={async () => { if (await salvarLinha(v.id, draft[v.id], kmPendente[v.id].valor)) onSalvo(); }}>
                          Sim, gravar
                        </button>
                      </div>
                    )}
                  </td>
                ))}
                <td className="px-2 py-1 align-top">
                  <button type="button" onClick={() => onAbrir(v.id)} className="text-left" title="Abrir o veículo para completar">
                    <b style={{ color: (v.ficha_pct ?? 0) >= 100 ? "#166534" : (v.ficha_pct ?? 0) >= 60 ? "#B45309" : "#B91C1C" }}>{v.ficha_pct ?? 0}%</b>
                    {v.ficha.filter((f) => !f.ok).length > 0 && (
                      <span className="block text-[10px]" style={{ color: TXM }}>falta: {v.ficha.filter((f) => !f.ok).map((f) => f.rotulo).join(", ")}</span>
                    )}
                  </button>
                </td>
                <td className="px-2 py-1 align-top text-[10px]" style={{ color: estado[v.id]?.s === "erro" ? "#B91C1C" : TXM }} role={estado[v.id]?.s === "erro" ? "alert" : undefined}>
                  {estado[v.id]?.s === "salvando" ? "salvando…" : estado[v.id]?.s === "salvo" ? "salvo ✓" : estado[v.id]?.s === "erro" ? estado[v.id]?.msg : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
