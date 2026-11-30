"use client";
// P&M · Relógio automático (fatia 04/07, CEO) · aviso de cronômetro esquecido.
// Cronômetro que passou das 20h (ou de um dia anterior) ainda rodando: na próxima abertura do "Seu dia" a pessoa vê
// "Seu cronômetro ficou ligado desde HH:MM" e escolhe como parar. A verdade é do servidor (fn_pm_cronometro_esquecido):
// detecta o relógio aberto mesmo se a aba ficou fechada a noite toda — o aviso de inatividade do CronometroGlobal só
// pega a aba aberta e ociosa. Sem cron: a checagem é na abertura da tela.
// Nunca grava mais de 12h num bloco sem a pessoa confirmar: a função já limita parar_sugerido/parar_agora a +12h; a
// entrada manual de hora (informar a hora) vem na fatia seguinte.
import { useEffect, useState } from "react";
import { AlarmClockOff } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { horasTexto } from "@/lib/pm/meuDia";
import { pararCronometro } from "@/lib/pm/cronometroGlobal";

type Esquecido = {
  timesheet_id: string;
  job_id: string | null;
  job_titulo: string | null;
  inicio_em: string;
  ultima_acao: string | null;
  parar_sugerido: string;
  horas_sugeridas: number;
  parar_agora: string;
  horas_agora: number;
  limite_12h: boolean;
  motivo: string;
};

const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

export function AvisoCronometroEsquecido({ empresa, userId }: { empresa: string; userId: string }) {
  const [itens, setItens] = useState<Esquecido[]>([]);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!empresa) return;
    let vivo = true;
    void supabase.rpc("fn_pm_cronometro_esquecido", { p_company_id: empresa }).then(({ data }) => {
      if (vivo) setItens((data ?? []) as Esquecido[]);
    });
    return () => { vivo = false; };
  }, [empresa, userId]);

  async function parar(it: Esquecido, fimIso: string) {
    setOcupado(it.timesheet_id); setErro(null);
    const r = await pararCronometro({ id: it.timesheet_id, job_id: it.job_id, inicio_em: it.inicio_em }, new Date(fimIso));
    setOcupado(null);
    if (r.erro) { setErro("Não foi possível parar o cronômetro. Tente de novo."); return; }
    setItens((xs) => xs.filter((x) => x.timesheet_id !== it.timesheet_id));
  }

  if (!itens.length) return null;
  return (
    <section data-testid="cronometro-esquecido" className="space-y-2 rounded-[var(--ps-raio-cartao)] border border-[color:var(--ps-destaque)] bg-[var(--ps-superficie)] p-3">
      {itens.map((it) => (
        <div key={it.timesheet_id} className="space-y-2">
          <div className="flex items-start gap-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]">
            <AlarmClockOff size={15} className="mt-0.5 shrink-0 text-[color:var(--ps-destaque)]" aria-hidden />
            <span>
              Seu cronômetro {it.motivo}{it.job_titulo ? <> no job <b>{it.job_titulo}</b></> : null}.
              {it.limite_12h ? <span className="text-[color:var(--ps-texto-suave)]"> Passou de 12 h — vamos gravar no máximo 12 h; confirme a hora real se trabalhou mais.</span> : null}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 pl-6">
            <button type="button" disabled={ocupado === it.timesheet_id} data-testid="cronometro-esquecido-ultima"
              onClick={() => void parar(it, it.parar_sugerido)}
              className="rounded-[var(--ps-raio-botao)] bg-[var(--ps-estrutura)] px-3 py-2 text-[length:var(--ps-fs-xs)] font-medium text-white disabled:opacity-40">
              Parar às {hora(it.parar_sugerido)} (última ação) · {horasTexto(it.horas_sugeridas)}
            </button>
            <button type="button" disabled={ocupado === it.timesheet_id} data-testid="cronometro-esquecido-agora"
              onClick={() => void parar(it, it.parar_agora)}
              className="rounded-[var(--ps-raio-botao)] border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto)] disabled:opacity-40">
              Parar agora · {horasTexto(it.horas_agora)}
            </button>
          </div>
        </div>
      ))}
      {erro ? <p className="pl-6 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-vermelho)]">{erro}</p> : null}
    </section>
  );
}
