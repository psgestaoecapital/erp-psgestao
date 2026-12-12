"use client";
// P&M · Relógio automático (fatia 04/07, CEO) · aviso de cronômetro esquecido.
// Cronômetro que passou das 20h (ou de um dia anterior) ainda rodando: na próxima abertura do "Seu dia" a pessoa vê
// "Seu cronômetro ficou ligado desde HH:MM" e escolhe como parar. A verdade é do servidor (fn_pm_cronometro_esquecido):
// detecta o relógio aberto mesmo se a aba ficou fechada a noite toda — o aviso de inatividade do CronometroGlobal só
// pega a aba aberta e ociosa. Sem cron: a checagem é na abertura da tela.
// Nunca grava mais de 12h num bloco sem a pessoa confirmar: a função já limita parar_sugerido/parar_agora a +12h; a
// entrada manual (04/07-B, "Informar a hora") deixa a pessoa digitar a hora real de fim no modal do kit (RD-106),
// sem window.prompt, com a hora limitada entre o início e agora.
import { useEffect, useState } from "react";
import { AlarmClockOff } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { horasTexto } from "@/lib/pm/meuDia";
import { pararCronometro } from "@/lib/pm/cronometroGlobal";
import { FormularioLateral, CampoFormulario } from "@/components/comum/FormularioLateral";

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

// Horário de São Paulo é fixo (−03:00, sem horário de verão desde 2019), então a conversão é exata.
// ISO (UTC) -> valor do <input type="datetime-local"> em hora de São Paulo ("AAAA-MM-DDTHH:MM").
const isoParaLocalSP = (iso: string) =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  })
    .format(new Date(iso))
    .replace(" ", "T")
    .slice(0, 16);
// valor do input (hora de São Paulo) -> instante real.
const localSPParaDate = (v: string) => new Date(`${v}:00-03:00`);

export function AvisoCronometroEsquecido({ empresa, userId }: { empresa: string; userId: string }) {
  const [itens, setItens] = useState<Esquecido[]>([]);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  // 04/07-B: entrada manual da hora de fim. `manual` = timesheet_id aberto no modal; `valor` = datetime-local em hora de SP.
  const [manual, setManual] = useState<Esquecido | null>(null);
  const [valor, setValor] = useState<string>("");
  const [erroManual, setErroManual] = useState<string | null>(null);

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

  function abrirManual(it: Esquecido) {
    setManual(it);
    setValor(isoParaLocalSP(it.parar_sugerido)); // começa na última ação (sugestão)
    setErroManual(null);
  }

  async function confirmarManual() {
    if (!manual || !valor) { setErroManual("Informe a hora de fim."); return; }
    const fim = localSPParaDate(valor);
    const inicio = new Date(manual.inicio_em);
    const agora = new Date();
    if (Number.isNaN(fim.getTime())) { setErroManual("Hora inválida."); return; }
    if (fim <= inicio) { setErroManual(`A hora de fim precisa ser depois do início (${hora(manual.inicio_em)}).`); return; }
    if (fim > agora) { setErroManual("A hora de fim não pode estar no futuro."); return; }
    const it = manual;
    setManual(null);
    await parar(it, fim.toISOString());
  }

  if (!itens.length) return null;
  const horasManual = manual && valor ? (localSPParaDate(valor).getTime() - new Date(manual.inicio_em).getTime()) / 3_600_000 : 0;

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
            <button type="button" disabled={ocupado === it.timesheet_id} data-testid="cronometro-esquecido-informar"
              onClick={() => abrirManual(it)}
              className="rounded-[var(--ps-raio-botao)] border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto)] underline-offset-2 hover:underline disabled:opacity-40">
              Informar a hora
            </button>
          </div>
        </div>
      ))}
      {erro ? <p className="pl-6 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-vermelho)]">{erro}</p> : null}

      <FormularioLateral
        aberto={!!manual}
        aoFechar={() => setManual(null)}
        titulo="Informar a hora de fim"
        subtitulo={manual ? `Começou às ${hora(manual.inicio_em)}${manual.job_titulo ? ` · ${manual.job_titulo}` : ""}` : undefined}
        rodape={
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setManual(null)}
              className="rounded-[var(--ps-raio-botao)] border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]">
              Cancelar
            </button>
            <button type="button" disabled={!!ocupado} data-testid="cronometro-esquecido-manual-confirmar"
              onClick={() => void confirmarManual()}
              className="rounded-[var(--ps-raio-botao)] bg-[var(--ps-estrutura)] px-3 py-2 text-[length:var(--ps-fs-sm)] font-medium text-white disabled:opacity-40">
              Gravar
            </button>
          </div>
        }
      >
        {manual ? (
          <div className="space-y-3">
            {/* RD-95: ajudaChave renderiza o "?"; data-ajuda marca o campo para a régua (o detector não lê ajudaChave). */}
            <div data-ajuda="pm.meu_dia.cronometro_hora_fim">
              <CampoFormulario rotulo="Hora de fim" obrigatorio ajudaChave="pm.meu_dia.cronometro_hora_fim" erro={erroManual ?? undefined}>
                <input type="datetime-local" data-testid="cronometro-esquecido-manual-input"
                  value={valor}
                  min={isoParaLocalSP(manual.inicio_em)}
                  max={isoParaLocalSP(new Date().toISOString())}
                  onChange={(e) => { setValor(e.target.value); setErroManual(null); }}
                  className="rounded-[var(--ps-raio-botao)] border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]" />
              </CampoFormulario>
            </div>
            <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
              {horasManual > 0 ? <>Vai gravar <b>{horasTexto(horasManual)}</b> neste bloco.</> : "Escolha uma hora depois do início."}
            </p>
          </div>
        ) : null}
      </FormularioLateral>
    </section>
  );
}
