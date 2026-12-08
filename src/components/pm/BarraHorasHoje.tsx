"use client";
// PM-T (4b) · barra "horas de hoje" no Meu dia: apontado + cronômetro correndo, contra a meta do dia.
import { useCallback, useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { EVENTO_CRONOMETRO } from "@/lib/pm/cronometroGlobal";
import { horasTexto } from "@/lib/pm/meuDia";
import { horasDeHoje, percentualDoDia, META_DIA_HORAS, type LinhaHoras } from "@/lib/pm/horasHoje";

export function BarraHorasHoje({ empresa, userId }: { empresa: string; userId: string }) {
  const [linhas, setLinhas] = useState<LinhaHoras[]>([]);
  const [agora, setAgora] = useState(() => new Date());
  const carregar = useCallback(async () => {
    const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    // "Horas de hoje" conta só trabalho apontado/confirmado: a sugestão do relógio automático (origem 'sistema',
    // confiança 'baixa') fica de fora da barra até a pessoa confirmar o dia — aparece no fechamento, não aqui. Hoje
    // não há linha 'baixa' (todas são 'alta'/manual), então o número atual não muda; a guarda vale para quando as
    // sugestões passarem a existir. (confiança null = lançamento antigo → entra; só 'baixa' é excluída.)
    const { data } = await supabase.from("agency_timesheet").select("horas, inicio_em, fim_em").eq("company_id", empresa).eq("user_id", userId).eq("data", hoje).or("confianca.is.null,confianca.neq.baixa");
    setLinhas((data ?? []) as LinhaHoras[]);
  }, [empresa, userId]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega as horas do dia
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => {
    const aviso = () => { void carregar(); };
    window.addEventListener(EVENTO_CRONOMETRO, aviso);
    const t = setInterval(() => setAgora(new Date()), 30_000);
    return () => { window.removeEventListener(EVENTO_CRONOMETRO, aviso); clearInterval(t); };
  }, [carregar]);
  const h = horasDeHoje(linhas, agora);
  const pct = percentualDoDia(h);
  return (
    <section className="rounded-xl border border-[color-mix(in_srgb,var(--ps-texto)_10%,transparent)] bg-[var(--ps-superficie)] p-3" data-testid="horas-hoje">
      <div className="flex items-center justify-between text-[length:var(--ps-fs-xs)]">
        <span className="inline-flex items-center gap-1.5 font-semibold"><Clock size={14} className="text-[color:var(--ps-destaque)]" /> Horas de hoje</span>
        <span data-testid="horas-hoje-valor">{horasTexto(h)} de {META_DIA_HORAS} h</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--ps-texto)_10%,transparent)]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-[color:var(--ps-destaque)]" style={{ width: `${pct}%` }} />
      </div>
    </section>
  );
}
