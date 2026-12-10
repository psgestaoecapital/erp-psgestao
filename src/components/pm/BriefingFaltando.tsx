"use client";
// P&M · chamado #14617 — job sem briefing (vindo do sistema anterior sem a coluna de briefing). Em vez de "não tem
// briefing", a tela diz o porquê e o que fazer, com o campo para preencher ali mesmo. Grava por
// fn_pm_job_briefing_preencher: só preenche quando o briefing está VAZIO (nunca troca texto existente) e deixa a linha
// no feed do job (quem/quando). Também aponta para reimportar a planilha em "Completar jobs já importados".

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { erroAmigavel } from "@/lib/erroAmigavel";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";

export function BriefingFaltando({ jobId, onSalvo }: { jobId: string; onSalvo: (texto: string) => void }) {
  const [texto, setTexto] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function salvar() {
    const t = texto.trim();
    if (t.length < 3 || salvando) return;
    setSalvando(true); setErro(null);
    const { data, error } = await supabase.rpc("fn_pm_job_briefing_preencher", { p_job_id: jobId, p_texto: t });
    setSalvando(false);
    const r = data as { ok?: boolean; mensagem?: string } | null;
    if (error || !r?.ok) { setErro(r?.mensagem || erroAmigavel(error, "Não foi possível salvar o briefing. Tente de novo.")); return; }
    onSalvo(t);
  }

  return (
    <div className="space-y-2" data-testid="job-briefing-faltando">
      <div className="flex items-start gap-2 rounded-lg px-3 py-2 text-[length:var(--ps-fs-sm)]"
        style={{ background: "color-mix(in srgb, var(--ps-amarelo) 16%, var(--ps-superficie))", color: "color-mix(in srgb, var(--ps-amarelo), var(--ps-texto) 55%)" }}>
        <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
        <span className="flex-1">
          <b>O briefing não veio do sistema anterior</b> — preencha aqui ou{" "}
          <Link href="/dashboard/pm/importar-sistema-anterior" className="underline" data-testid="job-briefing-reimportar">reimporte a planilha</Link>{" "}
          em “Completar jobs já importados”.
        </span>
      </div>
      <label className="block space-y-1">
        <span className="inline-flex items-center gap-1 text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-texto)]">
          Briefing do job <AjudaCampo chave="pm.job.briefing_faltando" />
        </span>
        <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={5} data-testid="job-briefing-faltando-texto"
          aria-label="Briefing do job"
          placeholder="O que produzir, formato, texto da arte, legenda, referências…"
          className="w-full rounded-md border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-2 py-1.5 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]" />
      </label>
      {erro && <div className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-vermelho)]" data-testid="job-briefing-faltando-erro">{erro}</div>}
      <button type="button" onClick={() => void salvar()} disabled={salvando || texto.trim().length < 3} data-testid="job-briefing-faltando-salvar"
        className="rounded-md bg-[var(--ps-estrutura)] px-3 py-1.5 text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-superficie)] disabled:opacity-40">
        {salvando ? "Salvando…" : "Salvar briefing"}
      </button>
    </div>
  );
}
