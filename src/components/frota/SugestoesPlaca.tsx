// Frota · placas parecidas aguardando confirmação (SPEC v2 · PR-F1 · 1.3). O importador de custos marca como "sugerido" o
// custo cuja placa da nota difere em 1 caractere de exatamente 1 veículo (a conversão antiga ↔ Mercosul já liga sozinha no importador)
// (ex.: TPP9C33 × TPT9C33). A pessoa decide UMA vez por placa (fn_frota_custo_sugestao_decidir): confirmado, o custo entra
// no veículo e as próximas notas com o mesmo texto já entram certas; recusado, fica como custo da frota sem veículo.
"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { erroAmigavel } from "@/lib/erroAmigavel";

const ROTA = "/dashboard/projetos/frota";
const ESP = "#3D2314", BD = "#E7DED3", TXM = "#6B5D4F";

type Grupo = { placa_texto: string; veiculo_id: string; um_id: string; n: number; valor: number; litros: number };

export function SugestoesPlaca({ companyId, veiculos, onFeito }: {
  companyId: string; veiculos: { id: string; placa: string }[]; onFeito: () => void;
}) {
  const [grupos, setGrupos] = useState<Grupo[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from("erp_hub_frota_custo")
      .select("id, placa_texto, veiculo_id, valor, litros")
      .eq("company_id", companyId).eq("sugerido", true).is("excluido_em", null).limit(2000);
    if (error) { setErro(erroAmigavel(error)); return; }
    const m = new Map<string, Grupo>();
    for (const r of (data ?? []) as { id: string; placa_texto: string | null; veiculo_id: string; valor: number; litros: number | null }[]) {
      const k = `${r.placa_texto ?? ""}|${r.veiculo_id}`;
      const g = m.get(k) ?? { placa_texto: r.placa_texto ?? "—", veiculo_id: r.veiculo_id, um_id: r.id, n: 0, valor: 0, litros: 0 };
      g.n += 1; g.valor += Number(r.valor ?? 0); g.litros += Number(r.litros ?? 0);
      m.set(k, g);
    }
    setGrupos([...m.values()].sort((a, b) => b.valor - a.valor));
  }, [companyId]);
  useEffect(() => { void carregar(); }, [carregar]);

  async function decidir(g: Grupo, aceitar: boolean) {
    setErro(null); setOcupado(g.um_id);
    const { error } = await supabase.rpc("fn_frota_custo_sugestao_decidir", { p_custo_id: g.um_id, p_aceitar: aceitar, p_veiculo_id: null });
    setOcupado(null);
    if (error) { setErro(erroAmigavel(error)); return; }
    void carregar();
    onFeito();
  }

  if (grupos.length === 0) return null;
  const placaDe = (id: string) => veiculos.find((v) => v.id === id)?.placa ?? "veículo";
  const moeda = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  return (
    <div className="rounded-xl border p-3" style={{ borderColor: "#B45309", background: "#FFFBEB" }} data-testid="frota-sugestoes-placa">
      <div className="flex items-center gap-1 text-sm font-semibold" style={{ color: ESP }}>
        Confirme {grupos.length === 1 ? "a placa" : `${grupos.length} placas`} parecida{grupos.length === 1 ? "" : "s"}
        <AjudaCampo chave="projetos.frota.sugestao_placa" rota={ROTA} />
      </div>
      <div className="mt-2 space-y-2">
        {grupos.map((g) => (
          <div key={`${g.placa_texto}|${g.veiculo_id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white p-2 text-xs" style={{ borderColor: BD }}>
            <div>
              Nota com <b className="font-mono">{g.placa_texto}</b> → veículo <b className="font-mono">{placaDe(g.veiculo_id)}</b>
              <span style={{ color: TXM }}> · {g.n} custo(s) · {moeda(g.valor)}{g.litros > 0 ? ` · ${Math.round(g.litros).toLocaleString("pt-BR")} L` : ""}</span>
            </div>
            <div className="flex gap-2">
              <button disabled={ocupado === g.um_id} onClick={() => decidir(g, true)} className="rounded-lg px-3 py-1 font-semibold text-white disabled:opacity-50" style={{ background: ESP }}>
                É este veículo
              </button>
              <button disabled={ocupado === g.um_id} onClick={() => decidir(g, false)} className="rounded-lg border px-3 py-1 disabled:opacity-50" style={{ borderColor: ESP, color: ESP }}>
                Não é
              </button>
            </div>
          </div>
        ))}
      </div>
      {erro && <div role="alert" className="mt-2 text-xs text-red-700">{erro}</div>}
    </div>
  );
}
