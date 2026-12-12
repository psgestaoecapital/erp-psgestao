"use client";
// P&M · chamados #14618/#14615 — histórico do job: cada mudança de etapa (quem, quando e o motivo, quando voltou) e cada
// alteração do lançamento (antes → depois). Fonte: fn_pm_job_lancamento (uma chamada; o banco confere a empresa).

import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";

type Linha = { tipo: "etapa" | "alteracao"; em: string; quem: string | null; antes: string | null; depois: string | null; campo: string | null; motivo: string | null };
const CAMPO: Record<string, string> = { titulo: "Título", data_prazo: "Prazo", data_publicacao: "Data de publicação", texto_arte: "Texto da imagem", legenda: "Legenda", responsavel: "Responsável" };
const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const curto = (t: string | null) => (t == null || t === "" ? "—" : t.length > 80 ? `${t.slice(0, 80)}…` : t);

export function JobHistorico({ jobId, versao }: { jobId: string; versao: number }) {
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  useEffect(() => {
    let vivo = true;
    void (async () => {
      const { data } = await supabase.rpc("fn_pm_job_lancamento", { p_job_id: jobId });
      const r = data as { ok?: boolean; historico?: Linha[] } | null;
      if (vivo) setLinhas(r?.ok && Array.isArray(r.historico) ? r.historico : []);
    })();
    return () => { vivo = false; };
  }, [jobId, versao]);

  return (
    <section className="mt-3 rounded-lg border border-[color-mix(in_srgb,var(--ps-texto)_10%,transparent)] bg-[var(--ps-superficie)] p-3" data-testid="job-historico">
      <div className="mb-1 flex items-center gap-1.5 text-[length:var(--ps-fs-xs)] uppercase tracking-wider text-[color:var(--ps-texto-suave)]"><History size={13} /> Histórico do job<AjudaCampo chave="pm.job.historico" /></div>
      {linhas === null ? <div className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">carregando…</div>
        : !linhas.length ? <div className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Nenhuma mudança ainda — quando a etapa mudar ou o job for alterado, aparece aqui.</div>
        : (
          <ol className="space-y-1.5 text-[length:var(--ps-fs-sm)]">
            {linhas.map((l, i) => (
              <li key={`${l.em}-${i}`} data-testid={`job-historico-${l.tipo}`}>
                <span className="text-[color:var(--ps-texto-suave)]">{quando(l.em)} · {l.quem ?? "sistema"} · </span>
                {l.tipo === "etapa"
                  ? <>etapa <b>{l.antes ?? "—"}</b> → <b>{l.depois ?? "—"}</b>{l.motivo ? <span className="block text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">motivo: {l.motivo}</span> : null}</>
                  : <>{CAMPO[l.campo ?? ""] ?? l.campo}: {curto(l.antes)} → <b>{curto(l.depois)}</b></>}
              </li>
            ))}
          </ol>
        )}
    </section>
  );
}
