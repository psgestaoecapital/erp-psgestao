"use client";
// P&M · tela 135 "Meu dia" · Fechamento do dia com 1 toque (CEO 25/11, relógio automático · fatia 03/07).
// Fecha o dia: os blocos que o relógio AUTOMÁTICO estimou pelo que a pessoa fez hoje (comentário, troca de
// etapa, cronômetro) e que ela ainda NÃO apontou à mão viram horas confirmadas num toque — origem 'confirmada',
// confiança 'alta'. Nunca toca hora já lançada à mão; dia já confirmado não confirma de novo (idempotente).
// Leitura do preview: fn_pm_dia_fechamento (só o próprio dia, LGPD). Gravação: fn_pm_dia_confirmar (já em produção).
// O lançamento manual e o cronômetro seguem como opção (cartões próprios). Degrada em silêncio se a RPC ainda
// não estiver no ar (não quebra o Meu dia). RD-106: tokens --ps-*, sem cor/emoji cravados. RD-95: o "?" explica.
import { useCallback, useEffect, useState } from "react";
import { CalendarCheck, CheckCircle2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { erroAmigavel } from "@/lib/erroAmigavel";

type JobFechamento = {
  job_id: string;
  horas_inferida: number;
  horas_lancada: number;
  ja_lancado: boolean;
};
type Fechamento = { ok: boolean; total_lancada: number; jobs: JobFechamento[] };

const horaBr = (h: number) =>
  h >= 1 ? `${h.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} h`
         : `${Math.round(h * 60)} min`;

export function FechamentoDia({ empresa, userId, onMudou }: { empresa: string; userId: string; onMudou?: () => void }) {
  const [fech, setFech] = useState<Fechamento | null>(null);
  const [indisponivel, setIndisponivel] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  // Tela 135 item (6) — consentimento versionado (LGPD) do relógio automático. Status do PRÓPRIO usuário na
  // versão vigente da política. RPC ausente (ainda não publicada) ou sem política → sem gate (degrada em silêncio).
  const [consent, setConsent] = useState<{ exige: boolean; consentido: boolean; versao: string | null } | null>(null);
  const [aceiteMarcado, setAceiteMarcado] = useState(false);

  useEffect(() => {
    let vivo = true;
    void (async () => {
      const { data, error } = await supabase.rpc("fn_pm_relogio_consentimento_status");
      if (!vivo) return;
      const r = (data ?? null) as { ok?: boolean; exige?: boolean; consentido?: boolean; versao_vigente?: string | null } | null;
      if (error || !r?.ok) { setConsent(null); return; }
      setConsent({ exige: !!r.exige, consentido: !!r.consentido, versao: r.versao_vigente ?? null });
    })();
    return () => { vivo = false; };
  }, []);

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.rpc("fn_pm_dia_fechamento", {
      p_company_id: empresa,
      p_user_id: userId,
      p_data: null,
    });
    if (error) { setIndisponivel(true); return; }
    setFech((data ?? null) as Fechamento | null);
  }, [empresa, userId]);

  useEffect(() => {
    let vivo = true;
    void (async () => { if (vivo) await carregar(); })();
    return () => { vivo = false; };
  }, [carregar]);

  // Precisa consentir = a política vigente exige e a pessoa ainda não consentiu nessa versão.
  const precisaConsentir = !!consent?.exige && !consent.consentido;

  async function confirmar() {
    setConfirmando(true);
    setErro(null);
    setOkMsg(null);
    // Tela 135 item (6): antes de confirmar, grava o consentimento VERSIONADO do próprio usuário (LGPD).
    if (precisaConsentir) {
      if (!aceiteMarcado) {
        setErro("Marque a autorização do uso das suas ações antes de confirmar o dia.");
        setConfirmando(false);
        return;
      }
      const { data: u } = await supabase.auth.getUser();
      const { error: ce } = await supabase.rpc("fn_lgpd_registrar_consentimento", {
        p_user_id: u.user?.id ?? userId,
        p_user_email: u.user?.email ?? null,
        p_finalidade_id: "pm_relogio_automatico",
        p_consentido: true,
        p_versao_termos: consent?.versao ?? null,
        p_ip: null,
        p_user_agent: typeof navigator !== "undefined" ? navigator.userAgent : null,
      });
      if (ce) {
        setErro(erroAmigavel(ce, "Não foi possível registrar a sua autorização. Tente de novo."));
        setConfirmando(false);
        return;
      }
      setConsent((c) => (c ? { ...c, consentido: true } : c));
    }
    const { data, error } = await supabase.rpc("fn_pm_dia_confirmar", { p_company_id: empresa, p_data: null });
    if (error) {
      setErro(erroAmigavel(error, "Não foi possível confirmar o seu dia. Tente de novo."));
      setConfirmando(false);
      return;
    }
    const r = (data ?? {}) as { jobs_confirmados?: number; horas_confirmadas?: number };
    const jobs = r.jobs_confirmados ?? 0;
    const horas = r.horas_confirmadas ?? 0;
    setOkMsg(jobs > 0
      ? `${horaBr(horas)} confirmada(s) em ${jobs} job(s).`
      : "Dia já confirmado — nada mudou.");
    await carregar();
    setConfirmando(false);
    onMudou?.();
  }

  // RPC ainda não publicada: não mostra nada (não quebra o Meu dia).
  if (indisponivel) return null;

  const jobs = fech?.jobs ?? [];
  // Confirmáveis = o que o relógio estimou e a pessoa ainda NÃO apontou (é o que fn_pm_dia_confirmar grava).
  const confirmaveis = jobs.filter((j) => !j.ja_lancado && j.horas_inferida > 0);
  const totalConfirmar = confirmaveis.reduce((s, j) => s + j.horas_inferida, 0);
  const totalLancada = fech?.total_lancada ?? 0;

  // Nada a confirmar e nada apontado hoje → não polui a tela (SeuDiaInferido já mostra o estado vazio honesto).
  if (!confirmaveis.length && totalLancada <= 0 && !okMsg) return null;

  const diaConfirmado = !confirmaveis.length && totalLancada > 0;

  return (
    <section
      className="rounded-2xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-4 shadow-[var(--ps-sombra)]"
      data-testid="dia-fechamento"
    >
      <div className="mb-2 flex items-center gap-1.5 text-[length:var(--ps-fs-xs)] font-semibold uppercase tracking-wider text-[color:var(--ps-texto-suave)]">
        <CalendarCheck size={14} /> Fechar o dia
        <AjudaCampo chave="pm.dia.fechamento" />
      </div>

      {diaConfirmado ? (
        <div className="flex items-center gap-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-verde)]" data-testid="dia-fechamento-confirmado">
          <CheckCircle2 size={16} /> Dia confirmado · {horaBr(totalLancada)} apontada(s) hoje.
        </div>
      ) : (
        <>
          <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]">
            O relógio estimou <b className="tabular-nums">{horaBr(totalConfirmar)}</b> em{" "}
            <b>{confirmaveis.length}</b> job(s) que você ainda não apontou.
          </p>
          {precisaConsentir && (
            <label className="mt-2 flex items-start gap-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto)]" data-testid="dia-consentimento">
              <input
                type="checkbox"
                checked={aceiteMarcado}
                onChange={(e) => setAceiteMarcado(e.target.checked)}
                className="mt-0.5"
                data-testid="dia-consentimento-aceite"
              />
              <span className="inline-flex flex-wrap items-center gap-1">
                Autorizo usar minhas ações no sistema para estimar minhas horas{consent?.versao ? ` (LGPD · versão ${consent.versao})` : " (LGPD)"}.
                <AjudaCampo chave="pm.dia.consentimento" />
              </span>
            </label>
          )}
          <div className="mt-2 flex items-center gap-2">
            <button
              onClick={() => void confirmar()}
              disabled={confirmando || !confirmaveis.length || (precisaConsentir && !aceiteMarcado)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--ps-estrutura)] px-3 py-1.5 text-[length:var(--ps-fs-sm)] font-medium text-white disabled:opacity-40"
              data-testid="dia-fechamento-confirmar"
            >
              <CheckCircle2 size={14} /> {confirmando ? "Confirmando…" : "Confirmar meu dia"}
            </button>
            <AjudaCampo chave="pm.dia.fechamento.confirmar" />
          </div>
          {consent?.exige && consent.consentido && (
            <p className="mt-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]" data-testid="dia-consentimento-ok">
              Uso das suas ações autorizado{consent.versao ? ` (LGPD · versão ${consent.versao})` : ""}.
            </p>
          )}
          <p className="mt-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
            Um toque grava como horas confirmadas. Hora lançada à mão e cronômetro seguem intactos.
          </p>
        </>
      )}

      {okMsg && (
        <div className="mt-2 flex items-center gap-1.5 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-verde)]" data-testid="dia-fechamento-ok">
          <CheckCircle2 size={14} /> {okMsg}
        </div>
      )}
      {erro && (
        <div className="mt-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-vermelho)]" data-testid="dia-fechamento-erro">{erro}</div>
      )}
    </section>
  );
}
