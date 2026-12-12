// src/components/maoObra/MaoObraTela.tsx
// Mão de obra — mesma tela para o Hub de Projetos (contexto "hub") e para a Indústria/RH (contexto "industria").
// RD-26: componente único; as duas rotas (/dashboard/projetos/mao-obra e /dashboard/industrial/rh/pessoas) renderizam
// isto. O Hub fica visualmente idêntico ao de hoje; o contexto "industria" acrescenta "Pessoas do ponto sem ficha"
// (puxa do ponto e da folha), esconde as funções-modelo de obra e o catálogo legado, e troca os termos de obra.
// Abas: Funções (média do GRUPO ponderada por horas, só fichas conferidas) · Equipe (por pessoa no cadastro
// compartilhado OU perfil padrão sem nome) · Lista atual (o catálogo antigo, até a migração com OK do CEO).
// LGPD: salário e custo individual só para gestor/financeiro da empresa que emprega — o banco já devolve mascarado.
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, FileUp, HardHat, Plus, Users, UserPlus, Link2, History, Lock, CheckCircle2, AlertTriangle, X, Ban, RotateCcw } from "lucide-react";
import { useCompanyIds } from "@/lib/useCompanyIds";
import { supabase } from "@/lib/supabase";
import ImportarMaoObraModal from "@/components/projetos/ImportarMaoObraModal";
import MaoObraCatalogoLegado from "@/components/projetos/MaoObraCatalogoLegado";
import {
  anoVigenciaMinimo, calcularCustoMaoObra, chavesPadrao, salarioMinimoEfetivo, encargosFolhaPct, fatorFolhaReoneracao, meiServicoObraPadrao, rpaInssPadrao, temComponenteComValor, valorMesComponente,
  TIPOS_COMPONENTE, VINCULOS, type ChavesIncidencia, type Componente, type Encargos, type FichaCusto, type FormaPagamento, type PadroesFicha, type TipoComponente, type Vinculo,
} from "@/lib/hub/custoMaoObra";
import { cpfValido, mascaraCpf } from "@/lib/documentos/cpf";
import { carregarFolhaPorPessoa, type FolhaMes } from "@/lib/folha/porPessoa";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { FaixaSalarioMinimo, textoMinimoNacional } from "@/components/maoObra/FaixaSalarioMinimo";
import { erroAmigavel, codigoAmigavel } from "@/lib/erroAmigavel";

type CustoFuncao = { usa_he?: "sem" | "com"; custo_hora_sem_he?: number | null; custo_hora_com_he?: number | null; custo_hora: number | null; custo_m2: number | null; custo_unidade?: number | null; unidade?: string | null; origem: "media_grupo" | "manual" | "sem_dado"; pessoas_conferidas: number; empresas: number; nao_conferidas: number };
type Funcao = { id: string; nome: string; cbo: string | null; forma_pagamento: string; unidade_producao?: string | null; custo_hora_manual: number | null; he50_horas_padrao?: number; he100_horas_padrao?: number; custo_hora_usa_he?: "sem" | "com"; unida_a_id: string | null; unida_a_nome: string | null; ativo: boolean; migrada_de: string | null; custo: CustoFuncao | null;
  salario_sugerido?: { valor: number | null; origem: "media_conferida" | "estimado_custo_hora" | "sem_dado"; pessoas: number; forma?: string | null; unidade?: string | null } | null };
type ItemEquipe = {
  id: string; grupo_id: string; tipo: "pessoa" | "perfil"; funcionario_id: string | null; nome: string; funcao_id: string; funcao: string;
  vinculo: string; forma_pagamento: string; setor: string | null; quantidade_pessoas: number; horas_produtivas_mes: number;
  vigencia_inicio: string; conferido: boolean; conferido_em?: string | null; conferido_por_nome?: string | null; observacao?: string | null;
  ativo: boolean; matricula: string | null; ajuste_por_nome?: string | null; chaves_confirmadas?: boolean;
  ficha: (Partial<FichaCusto> & Record<string, unknown>) | null; custo: { custo_mensal: number | null; custo_hora: number | null; custo_m2: number | null; custo_unidade?: number | null; unidade?: string | null; alertas?: string[] } | null;
};
type Encerrada = { id: string; grupo_id: string; tipo: "pessoa" | "perfil"; nome: string; funcao: string; vinculo: string; vigencia_inicio: string; vigencia_fim: string; motivo: string | null; quantidade_pessoas: number; ajuste_por_nome: string | null };
type Lista = { pode_ver_individual: boolean; encargos: Encargos & { fonte: string; vigencia_inicio: string | null }; funcoes: Funcao[]; equipe: ItemEquipe[]; encerradas: Encerrada[] };
// Equipes de mão de obra (CEO 18/11): grupos com custo médio/h calculado e efetivo editável.
type EquipeMembro = { id?: string; nome_pessoa: string | null; funcionario_id?: string | null; funcao_mao_obra_id: string | null; funcao_nome?: string | null; custo_hora: number; ordem?: number };
type EquipeRow = { id: string; nome: string; descricao: string | null; custo_medio_hora: number | null; custo_hora_efetivo: number | null; qtd_pessoas: number; ajustado: boolean; ativo: boolean; membros: EquipeMembro[] };
// Custo/dia (CEO 24/11): não há escala/jornada por equipe no cadastro do Hub → usa a jornada padrão (8h/dia), explícita
// na tela (ajuda do indicador). custo total/h = soma do custo_hora de todas as pessoas da equipe.
const JORNADA_PADRAO_H = 8;
const totalHoraEquipe = (eq: EquipeRow) => (eq.membros ?? []).reduce((s, m) => s + (Number(m.custo_hora) || 0), 0);

// Indústria · RH (contexto "industria"): pessoas do ponto sem ficha de custo, com sugestão vinda da folha.
type VerbaSugerida = { tipo: string; descricao: string; valor: number; sugerir?: boolean };
type PessoaPonto = {
  funcionario_id: string; nome: string; cpf: string | null; matricula: string | null; funcao_ponto: string | null;
  funcao_id: string | null; funcao_sugerida: string | null; setor: string | null; admissao: string | null;
  jornada_horas_mes: number | null; remuneracao: number | null; folha_competencia: string | null; verbas: VerbaSugerida[];
  alerta_folha: string | null;   // matrícula da folha com outro nome → sem sugestão, só ficha manual
  custo_hora_folha?: number | null; // custo/hora real da competência mais recente (Folha por pessoa) — custo sugerido
};
type PessoasPonto = { pode_ver_individual: boolean; competencia: string | null; pessoas: PessoaPonto[] };
type PessoaExistente = { funcionario_id: string; nome: string; cpf: string | null; data_admissao: string | null; setor: string | null; selo: string };
// MM/AAAA de uma competência (1º dia do mês) para o selo "sugerido da folha"
const compMMAAAA = (d: string | null | undefined) => (d ? `${d.slice(5, 7)}/${d.slice(0, 4)}` : "");
// Componentes de ficha pré-preenchidos da folha: fixo mensal = remuneração; cada verba vira um adicional em R$ (a confirmar).
// Chaves de incidência padrão de CLT (integra remuneração/13º/férias/DSR/encargos) — o selo diz "confira".
function componentesDaFolha(p: PessoaPonto): Componente[] {
  const cltChaves = { gera_dsr: true, integra_13_ferias: true, incide_encargos: true, integra_remuneracao: true };
  const comps: Componente[] = [];
  if (Number(p.remuneracao) > 0) comps.push({ tipo: "fixo", subtipo: "mensal", descricao: "Remuneração (folha)", valor: Number(p.remuneracao), ...cltChaves });
  // DSR/repouso vem marcado sugerir=false: a ficha já calcula o reflexo pelas chaves (não vira componente, evita dobra)
  for (const vb of p.verbas ?? []) if (Number(vb.valor) > 0 && vb.sugerir !== false) comps.push({ tipo: "adicional", subtipo: "outro", descricao: vb.descricao, valor: Number(vb.valor), ...cltChaves });
  return comps;
}
// corpo da ficha para pessoa JÁ existente (do ponto): funcionario_id preenchido, p_pessoa = null (o banco liga pelo id)
function corpoFichaPessoaPonto(p: PessoaPonto): Record<string, unknown> {
  return { tipo: "pessoa", funcionario_id: p.funcionario_id, funcao_id: p.funcao_id, vinculo: "clt",
    horas_produtivas_mes: Number(p.jornada_horas_mes) > 0 ? Number(p.jornada_horas_mes) : 176,
    componentes: componentesDaFolha(p), vigencia_inicio: hojeBR(), chaves_confirmadas: false };
}
// item sintético para a ModalFicha pré-preencher (função, vínculo, horas e componentes) sem redigitar
function pessoaPontoParaItem(p: PessoaPonto): ItemEquipe {
  const horas = Number(p.jornada_horas_mes) > 0 ? Number(p.jornada_horas_mes) : 176;
  return {
    id: "", grupo_id: "", tipo: "pessoa", funcionario_id: p.funcionario_id, nome: p.nome,
    funcao_id: p.funcao_id ?? "", funcao: p.funcao_sugerida ?? "", vinculo: "clt", forma_pagamento: "mensal",
    setor: p.setor, quantidade_pessoas: 1, horas_produtivas_mes: horas, vigencia_inicio: hojeBR(),
    conferido: false, ativo: true, matricula: p.matricula,
    ficha: { vinculo: "clt", horas_produtivas_mes: horas, componentes: componentesDaFolha(p) },
    custo: null,
  };
}

const brl = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`);
// "—" explicado no lugar do valor em branco: por que não há custo por mês/hora (estado-vazio honesto, não erro de leitura)
const semCusto = (porUnidade: boolean) => (
  <span className="text-[#3D2314]/40" title={porUnidade
    ? "Não se aplica: esta pessoa é paga por unidade (R$/m², metro, ponto…). O custo dela está na coluna “Por unidade”, não por mês ou por hora."
    : "Sem custo calculado ainda — confira a ficha ou informe pelo menos um componente de remuneração."}>—</span>
);
// "—" explicado na coluna "Por unidade": só se aplica a quem é pago por produção (m², metro, ponto). Mensalista/horista não tem.
const semUnidade = (
  <span className="text-[#3D2314]/40" title="Não se aplica: paga por mês ou por hora, não por unidade (m², metro, ponto…). O custo aparece em “Custo mensal” e “Custo da hora”.">—</span>
);
const numBR = (s: string) => { const n = Number(String(s ?? "").replace(/\./g, "").replace(",", ".")); return Number.isFinite(n) ? n : 0 };
const FORMAS = [{ v: "mensal", l: "Mensal" }, { v: "hora", l: "Por hora" }, { v: "producao", l: "Por produção (m², metro, ponto, peça…)" }, { v: "diaria", l: "Por diária" }];
const rotVinculo = (v: string) => VINCULOS.find((x) => x.v === v)?.rotulo ?? v;
const rotForma = (f: string, u?: string | null) => (f === "m2" ? "m²" : f === "producao" ? `produção${u ? ` (${u === "m2" ? "m²" : u})` : ""}` : f);

const inp = "w-full border border-[#3D2314]/15 rounded-md px-2 py-1.5 text-[13px] text-[#3D2314] bg-white";
const btnPri = "px-3 py-2 rounded-md bg-[#C8941A] text-[#3D2314] font-medium text-[13px] hover:bg-[#B07F12] disabled:opacity-50 inline-flex items-center gap-1.5";
const btnSec = "px-3 py-2 rounded-md border border-[#3D2314]/15 text-[13px] text-[#3D2314] hover:bg-[#3D2314]/5 disabled:opacity-50 inline-flex items-center gap-1.5";

export function MaoObraTela({ contexto = "hub" }: { contexto?: "hub" | "industria" }) {
  const industria = contexto === "industria";
  const { sel, companies } = useCompanyIds();
  const companyId = sel && !sel.startsWith("group_") && sel !== "consolidado" ? sel : null;
  const empresa = companies.find((c) => c.id === companyId);
  const [aba, setAba] = useState<"pessoas" | "funcoes" | "equipe" | "equipes" | "lista">(industria ? "pessoas" : "equipe");
  const [verEnc, setVerEnc] = useState(false);
  const [dados, setDados] = useState<Lista | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [modal, setModal] = useState<null | { tipo: "funcao"; f?: Funcao } | { tipo: "ficha"; modo: "pessoa" | "perfil" | "editar"; item?: ItemEquipe; pessoaExistente?: PessoaExistente } | { tipo: "encerrar"; item: ItemEquipe } | { tipo: "restaurar"; item: Encerrada } | { tipo: "encargos" } | { tipo: "historico"; item: ItemEquipe } | { tipo: "unir"; f: Funcao } | { tipo: "importar" } | { tipo: "equipe"; eq?: EquipeRow } | { tipo: "lote"; pessoas: PessoaPonto[] }>(null);

  const carregar = useCallback(async () => {
    if (!companyId) return;
    setErro(null);
    const { data, error } = await supabase.rpc("fn_mao_obra_listar", { p_company_id: companyId });
    if (error) { setErro(erroAmigavel(error, "Não foi possível carregar a mão de obra.")); return; }
    setDados(data as Lista);
  }, [companyId]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial vinda do banco
  useEffect(() => { void carregar(); }, [carregar]);

  const [equipes, setEquipes] = useState<EquipeRow[] | null>(null);
  const carregarEquipes = useCallback(async () => {
    if (!companyId) return;
    const { data, error } = await supabase.rpc("fn_projetos_equipe_listar", { p_company_id: companyId });
    if (error) { setErro(erroAmigavel(error, "Não foi possível carregar as equipes.")); return; }
    setEquipes(((data as { equipes?: EquipeRow[] } | null)?.equipes) ?? []);
  }, [companyId]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga das equipes ao abrir a aba
  useEffect(() => { if (aba === "equipes") void carregarEquipes(); }, [aba, carregarEquipes]);

  // Indústria · RH: pessoas do ponto ainda sem ficha de custo (só no contexto "industria")
  const [pessoas, setPessoas] = useState<PessoasPonto | null>(null);
  const [sel2, setSel2] = useState<Set<string>>(new Set());
  const [setorFiltro, setSetorFiltro] = useState("");
  const [loteResultado, setLoteResultado] = useState<{ nome: string; ok: boolean; motivo?: string }[] | null>(null);
  const carregarPessoas = useCallback(async () => {
    if (!companyId || !industria) return;
    const { data, error } = await supabase.rpc("fn_mao_obra_pessoas_sem_ficha", { p_company_id: companyId });
    if (error) { setErro(erroAmigavel(error, "Não foi possível carregar as pessoas do ponto.")); return; }
    const lista = data as PessoasPonto;
    // CEO 07/12: "Jornada (h/mês)" e "Remuneração (folha)" vêm da competência MAIS RECENTE pela mesma RPC da aba
    // "Folha por pessoa". A JORNADA (base das horas produtivas da ficha) usa as HORAS NORMAIS da folha — nunca as horas
    // pagas, que incluem extras do mês e inflariam a base; sem horas normais, cai na jornada do cadastro do ponto. O
    // custo/hora real (custo_hora_folha) segue vindo das horas pagas. Só sobrepõe quando a matrícula casa E o primeiro
    // nome bate (mesma regra de segurança do alerta "matrícula da folha com outro nome"). Sem permissão de folha → fica como veio.
    if (lista?.pode_ver_individual && (lista.pessoas ?? []).length) {
      const { data: fp, error: efp } = await carregarFolhaPorPessoa(companyId, null, null);
      const folha = efp ? null : (fp as FolhaMes | null);
      if (folha?.competencia) {
        const nm = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").replace(/^0+/, "");
        const pn = (s: string | null | undefined) => (s ?? "").trim().split(/\s+/)[0]?.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase() ?? "";
        const porMat = new Map(folha.pessoas.map((f) => [String(f.matricula), f]));
        lista.pessoas = lista.pessoas.map((p) => {
          const f = porMat.get(nm(p.matricula));
          if (!f || p.alerta_folha || pn(f.nome) !== pn(p.nome)) return p;
          const rem = Number(f.remuneracao ?? f.total_proventos ?? 0);
          const jornadaFolha = Number(f.horas_normais) > 0 ? Number(f.horas_normais)
            : Number(f.jornada_cadastro) > 0 ? Number(f.jornada_cadastro) : null;
          return { ...p,
            jornada_horas_mes: jornadaFolha != null ? jornadaFolha : p.jornada_horas_mes,
            remuneracao: rem > 0 ? rem : p.remuneracao,
            folha_competencia: rem > 0 || jornadaFolha != null ? folha.competencia : p.folha_competencia,
            custo_hora_folha: f.custo_hora };
        });
      }
    }
    setPessoas(lista); setSel2(new Set());
  }, [companyId, industria]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carga da lista do ponto ao abrir a aba
  useEffect(() => { if (industria && aba === "pessoas") void carregarPessoas(); }, [industria, aba, carregarPessoas]);

  const pode = !!dados?.pode_ver_individual;
  const funcoesAtivas = useMemo(() => (dados?.funcoes ?? []).filter((f) => f.ativo), [dados]);

  async function rpc(fn: string, args: Record<string, unknown>, ok: string) {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) { setErro(erroAmigavel(error, "Não foi possível salvar.")); return false; }
    const r = data as { ok?: boolean; erro?: string } | null;
    if (r && r.ok === false) { setErro(codigoAmigavel(r.erro, "Não foi possível salvar.")); return false; }
    setAviso(ok); setErro(null); await carregar(); return true;
  }

  // Frioeste A: criar UMA função a partir do nome do ponto, dentro do card, e devolver o id para já selecionar (idempotente).
  async function criarFuncaoDoPonto(nome: string): Promise<string | null> {
    if (!companyId) return null;
    const { data, error } = await supabase.rpc("fn_mao_obra_funcao_do_ponto_uma", { p_company_id: companyId, p_nome: nome });
    if (error) { setErro(erroAmigavel(error, "Não foi possível criar a função.")); return null; }
    const r = data as { ok?: boolean; id?: string; erro?: string } | null;
    if (!r?.ok || !r.id) { setErro(codigoAmigavel(r?.erro, "Não foi possível criar a função.")); return null; }
    setErro(null); setAviso(`Função “${nome}” criada a partir do ponto.`); await carregar(); return r.id;
  }
  async function trazerFuncoesDoPonto(): Promise<void> {
    await rpc("fn_mao_obra_funcoes_do_ponto", { p_company_id: companyId }, "Funções trazidas do ponto — ajuste nomes e forma de pagamento se precisar.");
  }

  async function baixarModelo() {
    const a = document.createElement("a"); a.href = "/api/mao-obra/modelo"; a.download = "MODELO_mao_de_obra_PS.xlsx"; a.click();
  }

  if (!companyId) {
    // Sem empresa escolhida (modo consolidado/grupo) a tela mostrava só um texto solto, sem título (h1) nem
    // orientação do que fazer — o cabeçalho e o h1 só existiam depois de escolher a empresa. Agora o título
    // vem sempre e o estado vazio diz o próximo passo (RD-95/RD-98: estado vazio orienta a ação).
    return (
      <div className="p-4 md:p-6 space-y-4 text-[#3D2314]" data-testid="mao-obra-page">
        <header>
          <h1 className="text-2xl font-medium flex items-center gap-2"><HardHat size={22} /> {industria ? "Pessoas e custo" : "Mão de obra"}</h1>
          <p className="text-sm text-[#3D2314]/60">{industria ? "custo por hora e custo mensal de cada pessoa e função, a partir das fichas conferidas." : "custo da hora de cada função, a partir da equipe conferida (média do grupo de empresas)."}</p>
        </header>
        <div className="rounded-lg border border-[#3D2314]/15 bg-white p-6 text-[13px] text-[#3D2314]/70" data-testid="mao-obra-sem-empresa">
          Escolha uma empresa no seletor do topo para ver a mão de obra. No modo consolidado ou de grupo, a mão de obra é apurada por empresa.
        </div>
      </div>
    );
  }
  const enc = dados?.encargos;

  return (
    <div className="p-4 md:p-6 space-y-4 text-[#3D2314]" data-testid="mao-obra-page">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-medium flex items-center gap-2"><HardHat size={22} /> {industria ? "Pessoas e custo" : "Mão de obra"}</h1>
          <p className="text-sm text-[#3D2314]/60">{empresa?.nome_fantasia ?? ""} · {industria ? "custo por hora e custo mensal de cada pessoa e função, a partir das fichas conferidas." : "custo da hora de cada função, a partir da equipe conferida (média do grupo de empresas)."}</p>
        </div>
        {pode && (
          <div className="flex flex-wrap gap-2">
            <button className={btnSec} onClick={() => void baixarModelo()} data-testid="mao-obra-baixar-modelo"><Download size={14} /> Baixar modelo</button><AjudaCampo chave="projetos.mao_obra.acao.baixar_modelo" />
            <button className={btnSec} onClick={() => setModal({ tipo: "importar" })} data-testid="mao-obra-importar"><FileUp size={14} /> Importar planilha</button><AjudaCampo chave="projetos.mao_obra.acao.importar" />
            <button className={btnSec} onClick={() => setModal({ tipo: "funcao" })} data-testid="mao-obra-nova-funcao"><Plus size={14} /> Nova função</button><AjudaCampo chave="projetos.mao_obra.acao.nova_funcao" />
            <button className={btnSec} onClick={() => setModal({ tipo: "ficha", modo: "perfil" })} data-testid="mao-obra-novo-perfil"><Users size={14} /> Novo perfil padrão</button><AjudaCampo chave="projetos.mao_obra.acao.novo_perfil" />
            {industria && <><button className={btnSec} onClick={() => void rpc("fn_mao_obra_funcoes_do_ponto", { p_company_id: companyId }, "Funções trazidas do ponto — ajuste nomes e forma de pagamento se precisar.")} data-testid="mao-obra-trazer-funcoes-ponto"><HardHat size={14} /> Trazer funções do ponto</button><AjudaCampo chave="projetos.mao_obra.ponto.acao.trazer_funcoes" /></>}
            <button className={btnPri} onClick={() => setModal({ tipo: "ficha", modo: "pessoa" })} data-testid="mao-obra-novo-funcionario"><UserPlus size={14} /> Novo funcionário</button><AjudaCampo chave="projetos.mao_obra.acao.novo_funcionario" />
          </div>
        )}
      </header>

      {enc && (
        <div className={`rounded-md border px-3 py-2 text-[12.5px] flex flex-wrap items-center justify-between gap-2 ${enc.provisorio ? "border-[#C8941A]/60 bg-[#FAEEDA]/60" : "border-[#3D2314]/15 bg-[#FAF7F2]"}`} data-testid="mao-obra-encargos">
          <span>
            {enc.provisorio ? <><AlertTriangle size={13} className="inline -mt-0.5 mr-1" /><b>Encargos provisórios</b> — até o contador confirmar; o custo da hora já é calculado com estes valores. </> : <><CheckCircle2 size={13} className="inline -mt-0.5 mr-1" />Encargos confirmados pelo contador. </>}<AjudaCampo chave="projetos.mao_obra.padrao.resumo" />
            Regime {enc.regime}{enc.simples_anexo ? ` (Anexo ${enc.simples_anexo})` : ""}<AjudaCampo chave="projetos.mao_obra.padrao.regime" /> · encargos da folha <b>{pct(enc.encargos_folha_pct)}</b><AjudaCampo chave="projetos.mao_obra.ajuste.encargos" />
            {enc.desoneracao ? <> · desoneração: {pct(Number(enc.desoneracao_fator_folha) * 100)} do INSS patronal na folha{enc.cprb_pct ? `, CPRB ${pct(enc.cprb_pct)} sobre a receita` : ""}<AjudaCampo chave="projetos.mao_obra.padrao.desoneracao" /></> : null}
            {" "}· 13º {pct(enc.prov_13_pct)}<AjudaCampo chave="projetos.mao_obra.ajuste.13" /> · férias {pct(enc.prov_ferias_pct)}<AjudaCampo chave="projetos.mao_obra.ajuste.ferias" /> · rescisão {pct(enc.prov_rescisao_pct)}<AjudaCampo chave="projetos.mao_obra.ajuste.rescisao" />
          </span>
          {pode && <button className={btnSec} onClick={() => setModal({ tipo: "encargos" })} data-testid="mao-obra-encargos-editar">Configurar padrões</button>}{pode && <AjudaCampo chave="projetos.mao_obra.acao.configurar_padroes" />}
        </div>
      )}
      <FaixaSalarioMinimo enc={enc} ajudaRota="/dashboard/projetos/mao-obra" />
      {!pode && dados && (
        <div className="rounded-md border border-[#3D2314]/15 bg-[#FAF7F2] px-3 py-2 text-[12.5px] flex items-center gap-1.5" data-testid="mao-obra-lgpd">
          <Lock size={13} /> Salário e custo de cada pessoa só aparecem para gestor e financeiro da empresa. Aqui você vê a média de cada função.
        </div>
      )}
      {pode && dados && (
        <div className="text-[12px] text-[#3D2314]/60 flex items-center gap-1.5" data-testid="mao-obra-lgpd-log">
          <Lock size={12} /> Você vê salário e custo de cada pessoa desta empresa. Cada abertura fica registrada (quem, quando, qual ficha).
        </div>
      )}
      {erro && <div className="rounded-md bg-[#F7E1E1] text-[#791F1F] px-3 py-2 text-[12.5px]" data-testid="mao-obra-erro">{erro}</div>}
      {aviso && !erro && <div className="rounded-md bg-[#E5F2E1] text-[#2F5A1F] px-3 py-2 text-[12.5px]" data-testid="mao-obra-aviso">{aviso}</div>}

      <nav className="flex gap-1 border-b border-[#3D2314]/10">
        {(industria
          ? ([["pessoas", "Pessoas do ponto"], ["equipe", "Pessoas com ficha"], ["equipes", "Equipes"], ["funcoes", "Funções"]] as const)
          : ([["equipe", "Equipe"], ["equipes", "Equipes"], ["funcoes", "Funções"], ["lista", "Lista anterior"]] as const)
        ).map(([k, l]) => (
          <button key={k} onClick={() => setAba(k)} data-testid={`mao-obra-aba-${k}`}
            className={`px-3 py-2 text-[13px] -mb-px border-b-2 ${aba === k ? "border-[#C8941A] font-medium" : "border-transparent text-[#3D2314]/60"}`}>{l}</button>
        ))}
        <span className="self-center"><AjudaCampo chave="projetos.mao_obra.abas" /></span>
      </nav>

      {!dados && !erro && (
        <div className="py-8 text-center text-[13px] text-[#3D2314]/60" role="status" data-testid="mao-obra-carregando">Carregando a equipe e as funções desta empresa…</div>
      )}

      {aba === "equipe" && dados && (
        <div className="overflow-auto max-h-[65vh] rounded-md border border-[#3D2314]/10" data-testid="mao-obra-equipe-rolagem">
          <table className="w-full text-[12.5px]" data-testid="mao-obra-equipe">
            <thead className="sticky top-0 z-10 bg-[#FAF7F2]"><tr className="text-left text-[#3D2314]/60 border-b border-[#3D2314]/10">
              <th className="py-2 pr-2">Nome<AjudaCampo chave="projetos.mao_obra.equipe.col_nome" /></th><th className="pr-2">Função<AjudaCampo chave="projetos.mao_obra.equipe.col_funcao" /></th><th className="pr-2">Vínculo<AjudaCampo chave="projetos.mao_obra.equipe.col_vinculo" /></th><th className="pr-2 text-right">Horas/mês<AjudaCampo chave="projetos.mao_obra.equipe.col_horas" /></th>
              <th className="pr-2 text-right">Custo mensal<AjudaCampo chave="projetos.mao_obra.equipe.col_mensal" /></th><th className="pr-2 text-right">Custo da hora<AjudaCampo chave="projetos.mao_obra.equipe.col_hora" /></th><th className="pr-2 text-right">Por unidade<AjudaCampo chave="projetos.mao_obra.equipe.col_unidade" /></th><th className="pr-2">Situação<AjudaCampo chave="projetos.mao_obra.equipe.conferido" /></th><th></th>
            </tr></thead>
            <tbody>
              {dados.equipe.length === 0 && <tr><td colSpan={9} className="py-6 text-center text-[#3D2314]/60">Ninguém cadastrado ainda. Use “Novo funcionário” ou “Novo perfil padrão”{dados.funcoes.length === 0 ? " (antes, cadastre as funções na aba Funções)" : ""}.</td></tr>}
              {dados.equipe.map((i) => (
                <tr key={i.id} className="border-b border-[#3D2314]/5" data-testid={`mao-obra-linha-${i.grupo_id}`}>
                  <td className="py-2 pr-2">{i.nome}{i.tipo === "perfil" && <span className="ml-1 text-[12px] text-[#3D2314]/60">· perfil × {i.quantidade_pessoas}</span>}{i.observacao && <span className="ml-1 cursor-help" title={`Observação do RH: ${i.observacao}`} data-testid="mao-obra-obs-icone" aria-label="Observação do RH">💬</span>}</td>
                  <td className="pr-2">{i.funcao}</td>
                  <td className="pr-2 text-[12px]">{rotVinculo(i.vinculo)}{i.custo?.alertas?.includes("diarista_mais_8_dias") && <span className="ml-1 text-[#791F1F]" title="Diarista com mais de 8 dias no mês: risco trabalhista" data-testid="mao-obra-alerta-diarista"><AlertTriangle size={12} className="inline -mt-0.5" aria-hidden /></span>}</td>
                  <td className="pr-2 text-right tabular-nums">{i.horas_produtivas_mes}</td>
                  <td className="pr-2 text-right tabular-nums" data-testid="mao-obra-custo-mensal">{pode ? (i.custo?.custo_mensal != null ? brl(i.custo.custo_mensal) : semCusto(i.custo?.custo_unidade != null)) : <Lock size={12} className="inline" />}</td>
                  <td className="pr-2 text-right tabular-nums" data-testid="mao-obra-custo-hora">{pode ? (i.custo?.custo_hora != null ? brl(i.custo.custo_hora) : semCusto(i.custo?.custo_unidade != null)) : <Lock size={12} className="inline" />}</td>
                  <td className="pr-2 text-right tabular-nums" data-testid="mao-obra-custo-unidade">{pode ? (i.custo?.custo_unidade != null ? `${brl(i.custo.custo_unidade)}/${i.custo.unidade === "m2" ? "m²" : i.custo.unidade ?? "un."}` : semUnidade) : <Lock size={12} className="inline" />}</td>
                  <td className="pr-2">
                    {i.conferido
                      ? <span className="text-[#2F5A1F] inline-flex items-center gap-1" data-testid="mao-obra-conferido"><CheckCircle2 size={12} aria-hidden /> Conferido</span>
                      : <span className="text-[#8A5A00]" data-testid="mao-obra-nao-conferido">Não conferido · fora do custo</span>}
                  </td>
                  <td className="text-right whitespace-nowrap">
                    {pode && (
                      <>
                        {!i.conferido && <button className="text-[12px] underline mr-2" data-testid="mao-obra-conferir" onClick={() => void rpc("fn_mao_obra_ficha_conferir", { p_ficha_id: i.id, p_conferido: true }, `${i.nome}: conferido — entra no custo da função.`)}>Conferir</button>}{!i.conferido && <AjudaCampo chave="projetos.mao_obra.acao.conferir" />}
                        <button className="text-[12px] underline mr-2" data-testid="mao-obra-editar" onClick={() => setModal({ tipo: "ficha", modo: "editar", item: i })}>Editar / reajuste</button><AjudaCampo chave="projetos.mao_obra.acao.reajuste" />
                        <button className="text-[12px] underline mr-2" onClick={() => setModal({ tipo: "historico", item: i })}><History size={12} className="inline" /> Histórico</button><AjudaCampo chave="projetos.mao_obra.acao.historico" />
                        <button className="text-[12px] underline text-[#791F1F]" data-testid="mao-obra-encerrar" onClick={() => setModal({ tipo: "encerrar", item: i })}>{i.tipo === "pessoa" ? "Desligar" : "Inativar"}</button><AjudaCampo chave="projetos.mao_obra.acao.encerrar" />
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[12px] text-[#3D2314]/60" data-testid="mao-obra-equipe-legenda">“—” em <b>Custo mensal</b> e <b>Custo da hora</b> quer dizer <b>não se aplica</b>: MEI, PJ ou empreiteiro pago por unidade — o custo dessa pessoa aparece em <b>Por unidade</b> (R$/m², R$/metro…), não por mês ou por hora.</p>
          {pode && dados.encerradas.length > 0 && (
            <section className="mt-4 border-t border-[#3D2314]/10 pt-3" data-testid="mao-obra-encerradas">
              <button className="text-[12.5px] underline text-[#3D2314]/70" onClick={() => setVerEnc((x) => !x)} data-testid="mao-obra-ver-encerradas" aria-expanded={verEnc}>
                {verEnc ? "Ocultar" : "Ver"} encerradas ({dados.encerradas.length})
              </button>
              {verEnc && (
                <div className="overflow-x-auto mt-2">
                  <table className="w-full text-[12.5px]" data-testid="mao-obra-encerradas-tabela">
                    <thead><tr className="text-left text-[#3D2314]/60 border-b border-[#3D2314]/10">
                      <th className="py-2 pr-2">Nome<AjudaCampo chave="projetos.mao_obra.equipe.col_nome" /></th><th className="pr-2">Função<AjudaCampo chave="projetos.mao_obra.equipe.col_funcao" /></th><th className="pr-2">Vínculo<AjudaCampo chave="projetos.mao_obra.equipe.col_vinculo" /></th>
                      <th className="pr-2">Encerrada em<AjudaCampo chave="projetos.mao_obra.hist.vigencia" /></th><th className="pr-2">Motivo<AjudaCampo chave="projetos.mao_obra.hist.motivo" /></th><th></th>
                    </tr></thead>
                    <tbody>
                      {dados.encerradas.map((e) => (
                        <tr key={e.id} className="border-b border-[#3D2314]/5 text-[#3D2314]/70" data-testid={`mao-obra-encerrada-${e.grupo_id}`}>
                          <td className="py-2 pr-2">{e.nome}{e.tipo === "perfil" && <span className="ml-1 text-[12px]">· perfil × {e.quantidade_pessoas}</span>}</td>
                          <td className="pr-2">{e.funcao}</td>
                          <td className="pr-2 text-[12px]">{rotVinculo(e.vinculo)}</td>
                          <td className="pr-2 tabular-nums">{e.vigencia_fim}</td>
                          <td className="pr-2 text-[12px]">{e.motivo ?? "—"}{e.ajuste_por_nome ? <span className="block text-[12px] text-[#3D2314]/50">por {e.ajuste_por_nome}</span> : null}</td>
                          <td className="text-right whitespace-nowrap">
                            <button className="text-[12px] underline text-[#2F5A1F]" data-testid="mao-obra-restaurar" onClick={() => setModal({ tipo: "restaurar", item: e })}>Restaurar</button><AjudaCampo chave="projetos.mao_obra.acao.restaurar" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {aba === "funcoes" && dados && (
        <div className="overflow-auto max-h-[65vh] rounded-md border border-[#3D2314]/10" data-testid="mao-obra-funcoes-rolagem">
          <table className="w-full text-[12.5px]" data-testid="mao-obra-funcoes">
            <thead className="sticky top-0 z-10 bg-[#FAF7F2]"><tr className="text-left text-[#3D2314]/60 border-b border-[#3D2314]/10">
              <th className="py-2 pr-2">Função<AjudaCampo chave="projetos.mao_obra.funcoes.col_funcao" /></th><th className="pr-2">CBO<AjudaCampo chave="projetos.mao_obra.funcoes.col_cbo" /></th><th className="pr-2">Pagamento<AjudaCampo chave="projetos.mao_obra.funcoes.col_pagamento" /></th><th className="pr-2 text-right">Custo da hora<AjudaCampo chave="projetos.mao_obra.funcoes.col_custo_hora" /></th><th className="pr-2 text-right">Por unidade<AjudaCampo chave="projetos.mao_obra.funcoes.col_unidade" /></th>
              <th className="pr-2 text-right">Salário sugerido<AjudaCampo chave="projetos.mao_obra.funcoes.col_salario_sugerido" /></th>
              <th className="pr-2">Origem<AjudaCampo chave="projetos.mao_obra.funcoes.col_origem" /></th><th className="pr-2 text-right">Pessoas conferidas<AjudaCampo chave="projetos.mao_obra.funcoes.col_conferidas" /></th><th className="pr-2 text-right">Não conferidas<AjudaCampo chave="projetos.mao_obra.funcoes.col_nao_conferidas" /></th><th></th>
            </tr></thead>
            <tbody>
              {dados.funcoes.length === 0 && (
                <tr><td colSpan={10} className="py-6 text-center text-[#3D2314]/60" data-testid="mao-obra-funcoes-vazia">
                  {industria
                    ? <>Nenhuma função ainda. Use “Nova função” ou traga as funções direto do ponto.{pode && <div className="mt-2"><button className={btnPri} data-testid="mao-obra-funcoes-ponto-vazia" onClick={() => void rpc("fn_mao_obra_funcoes_do_ponto", { p_company_id: companyId }, "Funções trazidas do ponto — ajuste se precisar.")}><HardHat size={14} className="inline" /> Trazer funções do ponto</button><AjudaCampo chave="projetos.mao_obra.ponto.acao.trazer_funcoes" /></div>}</>
                    : <>Nenhuma função ainda. Use “Nova função”{pode ? " ou comece pelas funções-modelo (só os nomes e a forma de pagamento — sem custo inventado; você ajusta depois)." : "."}
                  {pode && <div className="mt-2"><button className={btnPri} data-testid="mao-obra-funcoes-modelo" onClick={() => void rpc("fn_mao_obra_funcoes_modelo", { p_company_id: companyId }, "Funções-modelo criadas — ajuste nomes e forma de pagamento se precisar.")}>Usar funções-modelo</button><AjudaCampo chave="projetos.mao_obra.funcao.modelo" /></div>}</>}
                </td></tr>
              )}
              {dados.funcoes.map((f) => (
                <tr key={f.id} className={`border-b border-[#3D2314]/5 ${f.ativo ? "" : "opacity-50"}`} data-testid={`mao-obra-funcao-${f.id}`}>
                  <td className="py-2 pr-2">{f.nome}{f.unida_a_nome && <span className="ml-1 text-[12px] text-[#3D2314]/60">· unida a {f.unida_a_nome}</span>}</td>
                  <td className="pr-2">{f.cbo ?? "—"}</td>
                  <td className="pr-2">{rotForma(f.forma_pagamento, f.unidade_producao)}</td>
                  <td className="pr-2 text-right tabular-nums" data-testid="mao-obra-funcao-custo">{f.custo?.origem === "sem_dado" ? <span className="text-[#3D2314]/40 font-normal" data-testid="mao-obra-funcao-sem-pessoas">sem pessoas</span> : <>{brl(f.custo?.custo_hora)}{f.custo?.custo_hora_com_he != null && f.custo.custo_hora_sem_he != null && f.custo.custo_hora_com_he !== f.custo.custo_hora_sem_he && <div className="text-[12px] text-[#3D2314]/60 font-normal" data-testid="mao-obra-funcao-custo-he">sem HE {brl(f.custo.custo_hora_sem_he)} · com HE {brl(f.custo.custo_hora_com_he)} · obra usa {f.custo.usa_he === "com" ? "com" : "sem"} HE</div>}</>}</td>
                  <td className="pr-2 text-right tabular-nums" data-testid="mao-obra-funcao-custo-unidade">{f.custo?.custo_unidade != null ? `${brl(f.custo.custo_unidade)}/${f.custo.unidade === "m2" ? "m²" : f.custo.unidade ?? "un."}` : semUnidade}</td>
                  <td className="pr-2 text-right tabular-nums" data-testid="mao-obra-funcao-salario">{f.salario_sugerido?.valor != null
                    ? <>{brl(f.salario_sugerido.valor)}<div className="text-[12px] text-[#3D2314]/60 font-normal">{f.salario_sugerido.origem === "media_conferida" ? `média de ${f.salario_sugerido.pessoas} conferida${f.salario_sugerido.pessoas === 1 ? "" : "s"}` : "estimado do custo/hora"}</div></>
                    : <span className="text-[#3D2314]/40" title="Aparece quando há fichas conferidas nesta função: é a média do salário-base das pessoas, para sugerir quanto oferecer numa nova contratação.">—</span>}</td>
                  <td className="pr-2 text-[12px]">{f.custo?.origem === "media_grupo" ? `média do grupo (${f.custo.empresas} empresa${f.custo.empresas === 1 ? "" : "s"})` : f.custo?.origem === "manual" ? "manual · ninguém conferido" : "sem dado"}</td>
                  <td className="pr-2 text-right tabular-nums">{f.custo?.pessoas_conferidas ?? 0}</td>
                  <td className="pr-2 text-right tabular-nums">{f.custo?.nao_conferidas ?? 0}</td>
                  <td className="text-right whitespace-nowrap">
                    {pode && f.custo?.origem === "sem_dado" && <><button className="text-[12px] underline mr-2 text-[#C8941A]" data-testid="mao-obra-funcao-add-pessoas" onClick={() => { setAba("equipe"); setModal({ tipo: "ficha", modo: "perfil" }); }}><UserPlus size={12} className="inline" /> Adicionar pessoas</button><AjudaCampo chave="projetos.mao_obra.acao.novo_perfil" /></>}
                    {pode && <>
                      <button className="text-[12px] underline mr-2" onClick={() => setModal({ tipo: "funcao", f })}>Editar</button><AjudaCampo chave="projetos.mao_obra.acao.editar_funcao" />
                      <button className="text-[12px] underline mr-2" onClick={() => setModal({ tipo: "unir", f })}><Link2 size={12} className="inline" /> Unir</button><AjudaCampo chave="projetos.mao_obra.acao.unir_funcao" />
                      <button
                        className={`text-[12px] underline ${f.ativo ? "text-[#791F1F]" : "text-[#2F5A1F]"}`}
                        data-testid="mao-obra-funcao-inativar"
                        onClick={() => {
                          if (f.ativo && !confirm(`Inativar a função "${f.nome}"?\n\nEla sai do uso ativo (some do cálculo e dos seletores de função), mas o histórico é preservado e você pode reativar quando quiser.`)) return;
                          void rpc("fn_mao_obra_funcao_inativar", { p_company_id: companyId, p_id: f.id, p_inativar: f.ativo }, f.ativo ? `Função ${f.nome} inativada — fora do custo ativo, histórico preservado.` : `Função ${f.nome} reativada.`);
                        }}
                      >{f.ativo ? <><Ban size={12} className="inline" /> Inativar</> : <><RotateCcw size={12} className="inline" /> Reativar</>}</button><AjudaCampo chave="projetos.mao_obra.acao.inativar_funcao" />
                    </>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[12px] text-[#3D2314]/60">O custo da função é a média de todas as fichas conferidas das empresas do grupo, pesada pelas horas produtivas (e pela quantidade de pessoas no perfil padrão). Funções do grupo casam pelo CBO, quando houver, ou pelo nome; “Unir” junta nomes parecidos.</p>
        </div>
      )}

      {aba === "equipes" && (
        <div className="space-y-3" data-testid="mao-obra-equipes-wrap">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12.5px] text-[#3D2314]/60 max-w-[640px]">Monte equipes com as pessoas da obra (por função do catálogo ou com o custo digitado); o sistema calcula o custo médio da hora e você pode fixar um custo efetivo para usar nos orçamentos.</p>
            <span className="flex items-center gap-1"><button className={btnPri} data-testid="mao-obra-equipe-nova" onClick={() => setModal({ tipo: "equipe" })}><Plus size={14} /> Nova equipe</button><AjudaCampo chave="projetos.mao_obra.equipes.acao.nova" /></span>
          </div>
          <div className="overflow-auto max-h-[65vh] rounded-md border border-[#3D2314]/10">
            <table className="w-full text-[12.5px]" data-testid="mao-obra-equipes">
              <thead className="sticky top-0 z-10 bg-[#FAF7F2]"><tr className="text-left text-[#3D2314]/60 border-b border-[#3D2314]/10">
                <th className="py-2 pr-2">Nome<AjudaCampo chave="projetos.mao_obra.equipes.col_nome" /></th>
                <th className="pr-2 text-right">Pessoas<AjudaCampo chave="projetos.mao_obra.equipes.col_pessoas" /></th>
                <th className="pr-2 text-right">Custo médio/h<AjudaCampo chave="projetos.mao_obra.equipes.col_medio" /></th>
                <th className="pr-2 text-right">Custo total/h<AjudaCampo chave="projetos.mao_obra.equipes.col_total_h" /></th>
                <th className="pr-2 text-right">Custo efetivo/h<AjudaCampo chave="projetos.mao_obra.equipes.col_efetivo" /></th>
                <th className="pr-2 text-right">Custo/dia<AjudaCampo chave="projetos.mao_obra.equipes.col_custo_dia" /></th>
                <th></th>
              </tr></thead>
              <tbody>
                {equipes === null && <tr><td colSpan={7} className="py-6 text-center text-[#3D2314]/60" data-testid="mao-obra-equipes-carregando">Carregando as equipes…</td></tr>}
                {equipes !== null && equipes.length === 0 && <tr><td colSpan={7} className="py-6 text-center text-[#3D2314]/60" data-testid="mao-obra-equipes-vazia">Nenhuma equipe ainda. Use “Nova equipe” para montar a primeira (ex.: “Equipe Lapa”).</td></tr>}
                {(equipes ?? []).map((eq) => (
                  <tr key={eq.id} className={`border-b border-[#3D2314]/5 ${eq.ativo ? "" : "opacity-50"}`} data-testid={`mao-obra-equipe-${eq.id}`}>
                    <td className="py-2 pr-2">{eq.nome}{eq.descricao && <span className="block text-[12px] text-[#3D2314]/55">{eq.descricao}</span>}{!eq.ativo && <span className="ml-1 text-[12px] text-[#791F1F]">· arquivada</span>}</td>
                    <td className="pr-2 text-right tabular-nums">{eq.qtd_pessoas}</td>
                    <td className="pr-2 text-right tabular-nums" data-testid="mao-obra-equipe-medio">{brl(eq.custo_medio_hora)}</td>
                    <td className="pr-2 text-right tabular-nums" data-testid="mao-obra-equipe-total-h" title={`Soma do custo/h das ${eq.qtd_pessoas} pessoa(s) da equipe`}>{brl(totalHoraEquipe(eq))}</td>
                    <td className="pr-2 text-right tabular-nums" data-testid="mao-obra-equipe-efetivo">{brl(eq.custo_hora_efetivo)}{eq.ajustado && <span className="ml-1 text-[12px] text-[#8A5A00] bg-[#FAEEDA] rounded px-1 py-0.5" data-testid="mao-obra-equipe-ajustado" title="Custo efetivo ajustado pela empresa (não acompanha mais o médio)">ajustado</span>}</td>
                    <td className="pr-2 text-right tabular-nums" data-testid="mao-obra-equipe-custo-dia" title={`Base: jornada padrão de ${JORNADA_PADRAO_H}h/dia (não há escala cadastrada para a equipe)`}>
                      {brl(totalHoraEquipe(eq) * JORNADA_PADRAO_H)}
                      {eq.custo_medio_hora != null && <span className="block text-[12px] text-[#3D2314]/55">{brl(eq.custo_medio_hora * JORNADA_PADRAO_H)}/pessoa · {JORNADA_PADRAO_H}h</span>}
                    </td>
                    <td className="text-right whitespace-nowrap">
                      <button className="text-[12px] underline mr-2" data-testid="mao-obra-equipe-editar" onClick={() => setModal({ tipo: "equipe", eq })}>Editar</button><AjudaCampo chave="projetos.mao_obra.equipes.acao.editar" />
                      <button className={`text-[12px] underline ${eq.ativo ? "text-[#791F1F]" : "text-[#2F5A1F]"}`} data-testid="mao-obra-equipe-arquivar" onClick={async () => {
                        if (eq.ativo && !confirm(`Arquivar a equipe "${eq.nome}"?\n\nEla sai do uso ativo, mas o histórico fica e você pode reativar quando quiser.`)) return;
                        const { data, error } = await supabase.rpc("fn_projetos_equipe_arquivar", { p_company_id: companyId, p_id: eq.id, p_ativo: !eq.ativo });
                        if (error) { setErro(erroAmigavel(error, "Não foi possível arquivar a equipe.")); return; }
                        if ((data as { ok?: boolean; erro?: string } | null)?.ok === false) { setErro(codigoAmigavel((data as { erro?: string }).erro, "Não foi possível arquivar a equipe.")); return; }
                        setErro(null); setAviso(eq.ativo ? `Equipe ${eq.nome} arquivada.` : `Equipe ${eq.nome} reativada.`); void carregarEquipes();
                      }}>{eq.ativo ? <><Ban size={12} className="inline" /> Arquivar</> : <><RotateCcw size={12} className="inline" /> Reativar</>}</button><AjudaCampo chave="projetos.mao_obra.equipes.acao.arquivar" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {aba === "lista" && !industria && <MaoObraCatalogoLegado />}

      {industria && aba === "pessoas" && (
        <PessoasDoPonto
          pessoas={pessoas} pode={pode} setorFiltro={setorFiltro} setSetorFiltro={setSetorFiltro}
          sel2={sel2} setSel2={setSel2} loteResultado={loteResultado} onLimparLote={() => setLoteResultado(null)}
          onCriarFicha={(p) => setModal({ tipo: "ficha", modo: "pessoa", item: pessoaPontoParaItem(p), pessoaExistente: { funcionario_id: p.funcionario_id, nome: p.nome, cpf: p.cpf, data_admissao: p.admissao, setor: p.setor, selo: p.folha_competencia ? `sugerido da folha ${compMMAAAA(p.folha_competencia)}${Number(p.custo_hora_folha) > 0 ? ` (custo/hora real ${brl(Number(p.custo_hora_folha))})` : ""} — confira` : "sem folha para sugerir — preencha a remuneração" } })}
          onCriarLote={(ps) => setModal({ tipo: "lote", pessoas: ps })}
        />
      )}

      {modal?.tipo === "funcao" && <ModalFuncao companyId={companyId} f={modal.f} onClose={() => setModal(null)} onSalvar={rpc} />}
      {modal?.tipo === "importar" && <ImportarMaoObraModal companyId={companyId} funcoes={dados?.funcoes ?? []} equipe={dados?.equipe ?? []} onClose={() => setModal(null)} onConcluido={carregar} />}
      {modal?.tipo === "unir" && <ModalUnir f={modal.f} funcoes={funcoesAtivas} onClose={() => setModal(null)} onSalvar={rpc} />}
      {modal?.tipo === "ficha" && enc && <ModalFicha companyId={companyId} modo={modal.modo} item={modal.item} pessoaExistente={modal.pessoaExistente} funcoes={funcoesAtivas} encargos={enc} industria={industria} onCriarFuncaoPonto={criarFuncaoDoPonto} onTrazerFuncoesPonto={trazerFuncoesDoPonto} onClose={() => { setModal(null); if (industria) void carregarPessoas(); }} onSalvar={rpc} />}
      {modal?.tipo === "lote" && <ModalLote companyId={companyId!} pessoas={modal.pessoas} onClose={() => setModal(null)} onConcluido={(res) => { setLoteResultado(res); setModal(null); void carregarPessoas(); void carregar(); }} />}
      {modal?.tipo === "encerrar" && <ModalEncerrar item={modal.item} onClose={() => setModal(null)} onSalvar={rpc} />}
      {modal?.tipo === "restaurar" && <ModalRestaurar item={modal.item} onClose={() => setModal(null)} onSalvar={rpc} />}
      {modal?.tipo === "encargos" && enc && <ModalEncargos companyId={companyId} enc={enc} onClose={() => setModal(null)} onSalvar={rpc} />}
      {modal?.tipo === "historico" && <ModalHistorico item={modal.item} onClose={() => setModal(null)} />}
      {modal?.tipo === "equipe" && <ModalEquipe companyId={companyId} eq={modal.eq} funcoes={funcoesAtivas} pessoas={dados?.equipe ?? []} podeVerIndividual={!!dados?.pode_ver_individual} onClose={() => setModal(null)} onConcluido={() => { setAviso("Equipe salva."); setErro(null); void carregarEquipes(); }} />}
    </div>
  );
}

type Salvar = (fn: string, args: Record<string, unknown>, ok: string) => Promise<boolean>;

function Janela({ titulo, onClose, children, testid }: { titulo: string; onClose: () => void; children: React.ReactNode; testid: string }) {
  return (
    <div onClick={onClose} className="fixed inset-0 bg-black/45 z-[90] flex items-start justify-center p-3 overflow-y-auto">
      <div onClick={(e) => e.stopPropagation()} className="bg-[#FAF7F2] rounded-xl w-full max-w-[720px] p-4 md:p-5 space-y-3 text-[#3D2314] mt-6" data-testid={testid}>
        <div className="flex items-center justify-between"><h2 className="text-[16px] font-medium">{titulo}</h2><button onClick={onClose} className={btnSec}><X size={14} /></button></div>
        {children}
      </div>
    </div>
  );
}
// todo campo do Hub tem o "?" (AjudaCampo) ao lado do rótulo — CEO 01/10; o gate check-ajuda-campo reprova campo sem ajuda
function Campo({ rotulo, ajuda, children }: { rotulo: React.ReactNode; ajuda?: string; children: React.ReactNode }) {
  return <label className="flex flex-col gap-1 text-[12px]"><span className="text-[#3D2314]/70">{rotulo}{ajuda && <AjudaCampo chave={ajuda} />}</span>{children}</label>;
}

function ModalFuncao({ companyId, f, onClose, onSalvar }: { companyId: string; f?: Funcao; onClose: () => void; onSalvar: Salvar }) {
  const [nome, setNome] = useState(f?.nome ?? "");
  const [cbo, setCbo] = useState(f?.cbo ?? "");
  const [forma, setForma] = useState(f?.forma_pagamento === "m2" ? "producao" : f?.forma_pagamento ?? "hora");
  const [unidade, setUnidade] = useState(f?.unidade_producao ?? (f?.forma_pagamento === "m2" ? "m2" : ""));
  const [manual, setManual] = useState(f?.custo_hora_manual != null ? String(f.custo_hora_manual).replace(".", ",") : "");
  const [ativo, setAtivo] = useState(f?.ativo ?? true);
  const [he50, setHe50] = useState(f?.he50_horas_padrao ? txt(Number(f.he50_horas_padrao)) : "");
  const [he100, setHe100] = useState(f?.he100_horas_padrao ? txt(Number(f.he100_horas_padrao)) : "");
  const [usaHe, setUsaHe] = useState<"sem" | "com">(f?.custo_hora_usa_he === "com" ? "com" : "sem");
  return (
    <Janela titulo={f ? `Editar função · ${f.nome}` : "Nova função"} onClose={onClose} testid="mao-obra-modal-funcao">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Campo ajuda="projetos.mao_obra.funcao.nome" rotulo="Nome da função"><input className={inp} value={nome} onChange={(e) => setNome(e.target.value)} data-testid="funcao-nome" placeholder="Gesseiro" /></Campo>
        <Campo ajuda="projetos.mao_obra.funcao.cbo" rotulo="CBO (opcional — casa a função entre as empresas do grupo)"><input className={inp} value={cbo} onChange={(e) => setCbo(e.target.value)} placeholder="7155-05" /></Campo>
        <Campo ajuda="projetos.mao_obra.funcao.forma" rotulo="Forma de pagamento (sugerida na ficha)"><select className={inp} value={forma} onChange={(e) => setForma(e.target.value)} data-testid="funcao-forma">{FORMAS.map((x) => <option key={x.v} value={x.v}>{x.l}</option>)}</select></Campo>
        {forma === "producao" && <Campo ajuda="projetos.mao_obra.funcao.unidade" rotulo="Unidade de produção"><select className={inp} value={unidade || "m2"} onChange={(e) => setUnidade(e.target.value)} data-testid="funcao-unidade">{UNIDADES.map((u) => <option key={u.v} value={u.v}>{u.l}</option>)}</select></Campo>}
        <Campo ajuda="projetos.mao_obra.funcao.custo_manual" rotulo="Custo/hora manual (só enquanto ninguém estiver conferido)"><input className={inp} value={manual} onChange={(e) => setManual(e.target.value)} inputMode="decimal" placeholder="opcional" /></Campo>
        <Campo ajuda="projetos.mao_obra.funcao.he50" rotulo="Horas extras a 50% por mês (padrão da função)"><input className={inp} value={he50} onChange={(e) => setHe50(e.target.value)} inputMode="decimal" placeholder="0" data-testid="funcao-he50" /></Campo>
        <Campo ajuda="projetos.mao_obra.funcao.he100" rotulo="Horas extras a 100% por mês (padrão da função)"><input className={inp} value={he100} onChange={(e) => setHe100(e.target.value)} inputMode="decimal" placeholder="0" data-testid="funcao-he100" /></Campo>
        <Campo ajuda="projetos.mao_obra.funcao.usa_he" rotulo="Custo da hora que a obra usa">
          <select className={inp} value={usaHe} onChange={(e) => setUsaHe(e.target.value === "com" ? "com" : "sem")} data-testid="funcao-usa-he">
            <option value="sem">Sem horas extras</option><option value="com">Com horas extras</option>
          </select>
        </Campo>
      </div>
      {f && <label className="flex items-center gap-2 text-[12.5px]"><input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} /> Função ativa<AjudaCampo chave="projetos.mao_obra.funcao.ativa" /></label>}
      <div className="flex justify-end gap-2">
        <button className={btnSec} onClick={onClose}>Voltar</button>
        <button className={btnPri} data-testid="funcao-salvar" disabled={nome.trim().length < 2} onClick={async () => {
          if (await onSalvar("fn_mao_obra_funcao_salvar", { p_company_id: companyId, p_id: f?.id ?? null, p_dados: { nome, cbo, forma_pagamento: forma, unidade_producao: forma === "producao" ? unidade || "m2" : "", custo_hora_manual: manual ? numBR(manual) : "", he50_horas_padrao: he50 ? numBR(he50) : "", he100_horas_padrao: he100 ? numBR(he100) : "", custo_hora_usa_he: usaHe, ativo } }, `Função ${nome} salva.`)) onClose();
        }}>Salvar</button>
      </div>
    </Janela>
  );
}

function ModalUnir({ f, funcoes, onClose, onSalvar }: { f: Funcao; funcoes: Funcao[]; onClose: () => void; onSalvar: Salvar }) {
  const [alvo, setAlvo] = useState(f.unida_a_id ?? "");
  return (
    <Janela titulo={`Unir “${f.nome}” a outra função`} onClose={onClose} testid="mao-obra-modal-unir">
      <p className="text-[12.5px] text-[#3D2314]/70">As duas passam a contar como a mesma função na média do grupo (ex.: “Gesseiro” e “Gesseiro montador”).</p>
      <div className="flex items-center gap-1"><select className={inp} value={alvo} onChange={(e) => setAlvo(e.target.value)}>
        <option value="">— não unir (separar) —</option>
        {funcoes.filter((x) => x.id !== f.id).map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
      </select><AjudaCampo chave="projetos.mao_obra.funcao.unir" /></div>
      <div className="flex justify-end gap-2">
        <button className={btnSec} onClick={onClose}>Voltar</button>
        <button className={btnPri} onClick={async () => { if (await onSalvar("fn_mao_obra_funcao_unir", { p_funcao_id: f.id, p_unir_a_id: alvo || null }, "Funções atualizadas.")) onClose(); }}>Salvar</button>
      </div>
    </Janela>
  );
}

const BENEFICIOS: [keyof FichaCusto, string, string][] = [
  ["beneficio_vt", "Vale-transporte (já sem o desconto de 6%)", "projetos.mao_obra.beneficio.vt"], ["beneficio_alimentacao", "Alimentação", "projetos.mao_obra.beneficio.alimentacao"],
  ["beneficio_saude", "Plano de saúde", "projetos.mao_obra.beneficio.saude"], ["beneficio_seguro", "Seguro de vida", "projetos.mao_obra.beneficio.seguro"], ["beneficio_epi", "EPI e uniforme (por mês)", "projetos.mao_obra.beneficio.epi"],
];

// Data de hoje no fuso de Brasília (UTC−3), para o campo "vale a partir de".
function hojeBR() { return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10); }
const txt = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n).replace(".", ","));
const PADRAO_FICHA: PadroesFicha = {
  horas_produtivas_mes: 176, vinculo: "clt", forma_pagamento: "mensal", beneficio_vt: 0, beneficio_alimentacao: 0, beneficio_saude: 0, beneficio_seguro: 0, beneficio_epi: 0,
  dsr_fator: 0.16667, rpa_inss_pct: 20, salario_minimo: null, incidencia: {},  // RD-107: o mínimo vem do banco (vigente), nunca daqui
};
const padroesDe = (e: Encargos): PadroesFicha => ({ ...PADRAO_FICHA, ...(e.padroes ?? {}) } as PadroesFicha);
// RD-107: "20% de R$ 1.621,00 (mínimo 2026) = R$ 324,20" — a base usada, vinda do banco (ou "a confirmar").
function baseInsalubridade(c: Componente, sm: number | null, e: Encargos): string {
  const pctv = Number(c.percentual ?? 20);
  if (sm === null) return `${pctv}% do salário mínimo — a confirmar (mínimo não cadastrado)`;
  const ano = anoVigenciaMinimo(e);
  const origem = e.salario_minimo_origem === "empresa" ? "outra base, convenção coletiva" : ano ? `mínimo ${ano}` : "mínimo vigente";
  return `${pctv.toLocaleString("pt-BR")}% de ${brl(sm)} (${origem}) = ${brl(Math.round(pctv * sm) / 100)}`;
}
// percentuais do cálculo que podem ser ajustados na ficha (vêm do padrão da empresa)
const AJUSTES: { k: "encargos_folha_pct_ajuste" | "prov_13_pct_ajuste" | "prov_ferias_pct_ajuste" | "prov_rescisao_pct_ajuste" | "dsr_fator_ajuste"; padrao: (e: Encargos) => number; l: string; ajuda: string }[] = [
  { k: "encargos_folha_pct_ajuste", padrao: (e) => Number(e.encargos_folha_pct), l: "Encargos da folha %", ajuda: "projetos.mao_obra.ajuste.encargos" },
  { k: "prov_13_pct_ajuste", padrao: (e) => Number(e.prov_13_pct), l: "13º %", ajuda: "projetos.mao_obra.ajuste.13" },
  { k: "prov_ferias_pct_ajuste", padrao: (e) => Number(e.prov_ferias_pct), l: "Férias + 1/3 %", ajuda: "projetos.mao_obra.ajuste.ferias" },
  { k: "prov_rescisao_pct_ajuste", padrao: (e) => Number(e.prov_rescisao_pct), l: "Provisão de rescisão %", ajuda: "projetos.mao_obra.ajuste.rescisao" },
  { k: "dsr_fator_ajuste", padrao: (e) => Number(padroesDe(e).dsr_fator), l: "DSR (1/6 = 0,16667)", ajuda: "projetos.mao_obra.ajuste.dsr" },
];
const Obrig = () => <span className="text-[#791F1F]">*</span>;

const UNIDADES = [{ v: "m2", l: "m²" }, { v: "m", l: "metro" }, { v: "ponto", l: "ponto" }, { v: "peca", l: "peça" }, { v: "un", l: "unidade" }];
const rotUnidade = (u: string | null | undefined) => UNIDADES.find((x) => x.v === u)?.l ?? u ?? "un.";
const SUBTIPOS: Partial<Record<TipoComponente, { v: string; l: string }[]>> = {
  fixo: [{ v: "mensal", l: "mensal" }, { v: "hora", l: "por hora" }],
  adicional: [{ v: "insalubridade", l: "insalubridade (% do mínimo)" }, { v: "periculosidade", l: "periculosidade (% do fixo)" }, { v: "noturno", l: "noturno" }, { v: "outro", l: "outro (R$)" }],
};
const CHAVES: { k: keyof ChavesIncidencia; l: string; ajuda: string }[] = [
  { k: "gera_dsr", l: "Gera DSR", ajuda: "projetos.mao_obra.chave.gera_dsr" }, { k: "integra_13_ferias", l: "13º/férias", ajuda: "projetos.mao_obra.chave.13_ferias" },
  { k: "incide_encargos", l: "INSS/FGTS", ajuda: "projetos.mao_obra.chave.encargos" }, { k: "integra_remuneracao", l: "Integra a remuneração", ajuda: "projetos.mao_obra.chave.integra" },
];
const ehClt = (vinc: string) => vinc === "clt" || vinc === "clt_intermitente";

type LinhaComp = ChavesIncidencia & {
  key: string; tipo: TipoComponente; subtipo: string; descricao: string; valor: string; quantidade: string; percentual: string; unidade: string; estimado: boolean; chaves_ajustadas: boolean;
};
let seqLinha = 0;
function novaLinha(tipo: TipoComponente, vinc: string, inc: Record<string, ChavesIncidencia>, extra: Partial<LinhaComp> = {}): LinhaComp {
  const subtipo = extra.subtipo ?? (tipo === "fixo" ? "mensal" : tipo === "adicional" ? "insalubridade" : "");
  const percentual = extra.percentual ?? (tipo === "hora_extra" ? "50" : tipo === "adicional" ? (subtipo === "periculosidade" ? "30" : "20") : "");
  return {
    key: `c${++seqLinha}`, tipo, subtipo, descricao: "", valor: "", quantidade: "", percentual, unidade: tipo === "producao" ? "m2" : "", estimado: tipo === "producao",
    ...chavesPadrao(vinc as Vinculo, tipo, subtipo || null, inc), chaves_ajustadas: false, ...extra,
  };
}
function linhaDoBanco(c: Componente): LinhaComp {
  return {
    key: `c${++seqLinha}`, tipo: c.tipo, subtipo: c.subtipo ?? "", descricao: c.descricao ?? "", valor: c.valor ? txt(Number(c.valor)) : "",
    quantidade: c.quantidade ? txt(Number(c.quantidade)) : "", percentual: c.percentual != null ? txt(Number(c.percentual)) : "", unidade: c.unidade ?? "",
    estimado: !!c.estimado, gera_dsr: !!c.gera_dsr, integra_13_ferias: !!c.integra_13_ferias, incide_encargos: !!c.incide_encargos, integra_remuneracao: !!c.integra_remuneracao,
    chaves_ajustadas: !!c.chaves_ajustadas,
  };
}
function paraComponente(l: LinhaComp): Componente {
  return {
    tipo: l.tipo, subtipo: l.subtipo || null, descricao: l.descricao || null, valor: numBR(l.valor), quantidade: numBR(l.quantidade),
    percentual: l.percentual === "" ? null : numBR(l.percentual), unidade: l.tipo === "producao" ? l.unidade || "m2" : null, estimado: l.estimado,
    gera_dsr: l.gera_dsr, integra_13_ferias: l.integra_13_ferias, incide_encargos: l.incide_encargos, integra_remuneracao: l.integra_remuneracao,
  };
}
const formaDosComponentes = (ls: LinhaComp[]): FormaPagamento => {
  const c = ls.find((x) => numBR(x.valor) > 0 || numBR(x.percentual) > 0) ?? ls[0];
  if (!c) return "mensal";
  if (c.tipo === "fixo") return c.subtipo === "hora" ? "hora" : "mensal";
  if (c.tipo === "producao") return "producao";
  if (c.tipo === "diaria") return "diaria";
  return "mensal";
};

const ehHeFixa = (l: LinhaComp) => l.tipo === "hora_extra" && (numBR(l.percentual) === 50 || numBR(l.percentual) === 100);

function ModalFicha({ companyId, modo, item, pessoaExistente, funcoes, encargos, industria, onCriarFuncaoPonto, onTrazerFuncoesPonto, onClose, onSalvar }: { companyId: string; modo: "pessoa" | "perfil" | "editar"; item?: ItemEquipe; pessoaExistente?: PessoaExistente; funcoes: Funcao[]; encargos: Encargos; industria?: boolean; onCriarFuncaoPonto?: (nome: string) => Promise<string | null>; onTrazerFuncoesPonto?: () => Promise<void>; onClose: () => void; onSalvar: Salvar }) {
  const f0 = item?.ficha ?? {};
  const novo = modo !== "editar";
  const tipo = modo === "editar" ? item?.tipo ?? "perfil" : modo;
  const pad = padroesDe(encargos);
  const inc = pad.incidencia ?? {};
  const [v, setV] = useState<Record<string, string>>(() => {
    // ficha nova: pré-preenchida pelos padrões da empresa ("Configurar padrões"); edição: o que está na ficha
    const base: Record<string, string> = {
      funcao_id: String(item?.funcao_id ?? ""), vinculo: String(f0.vinculo ?? pad.vinculo),
      horas_produtivas_mes: txt(Number(f0.horas_produtivas_mes ?? pad.horas_produtivas_mes)), quantidade_pessoas: String(f0.quantidade_pessoas ?? 1),
      descricao: String(f0.descricao ?? ""), setor: String(f0.setor ?? ""), vigencia_inicio: hojeBR(), motivo: "",
    };
    for (const [k] of BENEFICIOS) {
      const daFicha = f0[k] != null && Number(f0[k]) !== 0 ? Number(f0[k]) : null;
      const doPadrao = novo ? Number((pad as unknown as Record<string, number>)[k] ?? 0) : 0;
      base[k] = daFicha != null ? txt(daFicha) : doPadrao ? txt(doPadrao) : "";
    }
    for (const a of AJUSTES) base[a.k] = f0[a.k] != null ? txt(Number(f0[a.k])) : "";
    return base;
  });
  const [linhas, setLinhas] = useState<LinhaComp[]>(() => {
    const doBanco = Array.isArray(f0.componentes) ? (f0.componentes as Componente[]) : [];
    if (doBanco.length) return doBanco.map(linhaDoBanco);
    return [novaLinha("fixo", String(f0.vinculo ?? pad.vinculo), inc)];
  });
  const heHoras = (pct: 50 | 100) => linhas.find((l) => l.tipo === "hora_extra" && numBR(l.percentual) === pct)?.quantidade ?? "";
  function mudarHe(pct: 50 | 100, horas: string) {
    setLinhas((ls) => {
      const i = ls.findIndex((l) => l.tipo === "hora_extra" && numBR(l.percentual) === pct);
      if (numBR(horas) <= 0 && horas.trim() === "") return i < 0 ? ls : ls.filter((_, k) => k !== i);
      if (i < 0) return [...ls, novaLinha("hora_extra", v.vinculo, inc, { percentual: String(pct), quantidade: horas })];
      return ls.map((l, k) => (k === i ? { ...l, quantidade: horas } : l));
    });
  }
  const [mei, setMei] = useState<boolean>(() => !!f0.mei_servico_obra);
  const [meiTocado, setMeiTocado] = useState(!novo);
  const [chavesOk, setChavesOk] = useState<boolean>(() => !!item?.chaves_confirmadas);
  const [salarioSugerido, setSalarioSugerido] = useState<string | null>(null);
  const [p, setP] = useState<Record<string, string>>({});
  const [tentou, setTentou] = useState(false);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV((o) => ({ ...o, [k]: e.target.value }));
  const setPes = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setP((o) => ({ ...o, [k]: k === "cpf" ? mascaraCpf(e.target.value) : e.target.value }));
  const funcaoSel = funcoes.find((x) => x.id === v.funcao_id);
  // Frioeste A — Observação do RH (textarea), salva junto da ficha e no reajuste.
  const [obs, setObs] = useState<string>(() => String((f0 as Record<string, unknown>).observacao ?? ""));
  const [criandoFuncao, setCriandoFuncao] = useState(false);
  const [confirmarFechar, setConfirmarFechar] = useState(false);
  // Função vinda do ponto: nome sugerido (item.funcao) que ainda não existe no catálogo → oferece criar dentro do card.
  const nomePonto = (industria && modo !== "editar" ? (item?.funcao ?? "").trim() : "");
  const faltaFuncaoDoPonto = !!nomePonto && !funcoes.some((f) => f.nome.trim().toLowerCase() === nomePonto.toLowerCase());
  async function criarFuncaoPonto(nome: string) {
    if (!onCriarFuncaoPonto || !nome) return;
    setCriandoFuncao(true);
    const novoId = await onCriarFuncaoPonto(nome);
    setCriandoFuncao(false);
    if (novoId) escolherFuncao(novoId);
  }
  async function trazerFuncoesPonto() {
    if (!onTrazerFuncoesPonto) return;
    setCriandoFuncao(true);
    await onTrazerFuncoesPonto();
    if (nomePonto && onCriarFuncaoPonto) { const id = await onCriarFuncaoPonto(nomePonto); if (id) escolherFuncao(id); }
    setCriandoFuncao(false);
  }
  // Frioeste A — rascunho por pessoa/perfil no localStorage: nunca perder o que o RH digitou (com try/catch).
  const rascunhoKey = companyId ? `rh-ficha:${companyId}:${modo}:${pessoaExistente?.funcionario_id ?? item?.id ?? item?.funcionario_id ?? "novo"}` : null;
  const snapshot = useCallback(() => {
    try { return JSON.stringify({ v, linhas: linhas.map(({ key: _k, ...r }) => r), mei, chavesOk, obs, p }); } catch { return ""; }
  }, [v, linhas, mei, chavesOk, obs, p]);
  const inicialRef = useRef<string>("");
  const rascunhoRef = useRef<{ state: Record<string, unknown>; ts: number } | null>(null);
  const [rascunhoSalvo, setRascunhoSalvo] = useState<{ ts: number } | null>(null);
  const [rascunhoVisto, setRascunhoVisto] = useState(false);
  useEffect(() => {
    inicialRef.current = snapshot();
    try { if (rascunhoKey) { const raw = localStorage.getItem(rascunhoKey); if (raw) { const d = JSON.parse(raw); if (d?.state) { rascunhoRef.current = d; setRascunhoSalvo({ ts: d.ts }); } } } } catch { /* localStorage indisponível */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!rascunhoKey || inicialRef.current === "") return;
    const cur = snapshot();
    try { if (cur === inicialRef.current) { localStorage.removeItem(rascunhoKey); return; } localStorage.setItem(rascunhoKey, JSON.stringify({ state: JSON.parse(cur), ts: Date.now() })); } catch { /* ignore */ }
  }, [snapshot, rascunhoKey]);
  const dirty = inicialRef.current !== "" && snapshot() !== inicialRef.current;
  function restaurarRascunho() {
    const s = rascunhoRef.current?.state as Record<string, unknown> | undefined;
    if (!s) return;
    if (s.v) setV(s.v as Record<string, string>);
    if (Array.isArray(s.linhas)) setLinhas((s.linhas as LinhaComp[]).map((r, i) => ({ ...r, key: `r${++seqLinha}_${i}` })));
    if (typeof s.mei === "boolean") setMei(s.mei);
    if (typeof s.chavesOk === "boolean") setChavesOk(s.chavesOk);
    if (typeof s.obs === "string") setObs(s.obs);
    if (s.p) setP(s.p as Record<string, string>);
    setRascunhoVisto(true);
  }
  function descartarRascunho() { try { if (rascunhoKey) localStorage.removeItem(rascunhoKey); } catch { /* ignore */ } rascunhoRef.current = null; setRascunhoSalvo(null); setRascunhoVisto(true); }
  function limparRascunho() { try { if (rascunhoKey) localStorage.removeItem(rascunhoKey); } catch { /* ignore */ } }
  function tentarFechar() { if (dirty) setConfirmarFechar(true); else onClose(); }

  function mudarLinha(key: string, patch: Partial<LinhaComp>) {
    setLinhas((ls) => ls.map((l) => {
      if (l.key !== key) return l;
      const n = { ...l, ...patch };
      if ((patch.tipo || patch.subtipo !== undefined) && !n.chaves_ajustadas) Object.assign(n, chavesPadrao(v.vinculo as Vinculo, n.tipo, n.subtipo || null, inc));
      if (patch.tipo && patch.tipo !== l.tipo) Object.assign(n, novaLinha(patch.tipo, v.vinculo, inc, { key: l.key }));
      return n;
    }));
  }
  function mudarChave(key: string, k: keyof ChavesIncidencia, val: boolean) {
    setLinhas((ls) => ls.map((l) => {
      if (l.key !== key) return l;
      const n = { ...l, [k]: val };
      const padrao = chavesPadrao(v.vinculo as Vinculo, n.tipo, n.subtipo || null, inc);
      n.chaves_ajustadas = CHAVES.some((c) => n[c.k] !== padrao[c.k]);
      return n;
    }));
    setChavesOk(false);
  }
  function mudarVinculo(vinc: string) {
    setV((o) => ({ ...o, vinculo: vinc }));
    // chaves seguem o vínculo (as que a pessoa não mexeu)
    setLinhas((ls) => ls.map((l) => (l.chaves_ajustadas ? l : { ...l, ...chavesPadrao(vinc as Vinculo, l.tipo, l.subtipo || null, inc) })));
    if (vinc === "pj" && !meiTocado) setMei(meiServicoObraPadrao(funcaoSel?.nome));
  }
  // ao escolher a função: sugere o salário médio (fixo) e a forma de pagamento da função (produção, diária, hora)
  function escolherFuncao(id: string) {
    const fn = funcoes.find((x) => x.id === id);
    setV((o) => ({ ...o, funcao_id: id }));
    if (!meiTocado) setMei(meiServicoObraPadrao(fn?.nome));
    if (!novo || !fn) return;
    const sug = fn.salario_sugerido?.valor;
    setLinhas((ls) => {
      let out = [...ls];
      const fixo = out.find((l) => l.tipo === "fixo" && l.subtipo !== "hora");
      if (sug && fixo && ehClt(v.vinculo) && (!fixo.valor || fixo.valor === salarioSugerido)) out = out.map((l) => (l === fixo ? { ...l, valor: txt(sug) } : l));
      for (const [pct, h] of [[50, fn.he50_horas_padrao], [100, fn.he100_horas_padrao]] as const) {
        if (h && Number(h) > 0 && !out.some((l) => l.tipo === "hora_extra" && numBR(l.percentual) === pct)) out.push(novaLinha("hora_extra", v.vinculo, inc, { percentual: String(pct), quantidade: txt(Number(h)) }));
      }
      const forma = fn.forma_pagamento;
      if ((forma === "producao" || forma === "m2") && !out.some((l) => l.tipo === "producao")) {
        out.push(novaLinha("producao", v.vinculo, inc, { unidade: fn.unidade_producao || "m2" }));
      } else if (forma === "diaria" && !out.some((l) => l.tipo === "diaria")) {
        out.push(novaLinha("diaria", v.vinculo, inc, { quantidade: "8" }));
      }
      return out;
    });
    setSalarioSugerido(sug ? txt(sug) : null);
  }

  const comps = linhas.map(paraComponente);
  const aj = (k: string) => (v[k] === "" ? null : numBR(v[k]));
  const ficha: Partial<FichaCusto> = {
    vinculo: v.vinculo as Vinculo, forma_pagamento: formaDosComponentes(linhas), componentes: comps, mei_servico_obra: v.vinculo === "pj" && mei,
    horas_produtivas_mes: numBR(v.horas_produtivas_mes) || 176,
    ...Object.fromEntries(BENEFICIOS.map(([k]) => [k, numBR(v[k])])),
    encargos_folha_pct_ajuste: aj("encargos_folha_pct_ajuste"), prov_13_pct_ajuste: aj("prov_13_pct_ajuste"),
    prov_ferias_pct_ajuste: aj("prov_ferias_pct_ajuste"), prov_rescisao_pct_ajuste: aj("prov_rescisao_pct_ajuste"), dsr_fator_ajuste: aj("dsr_fator_ajuste"),
  };
  const calc = calcularCustoMaoObra(ficha, encargos);
  const fixoMes = comps.filter((c) => c.tipo === "fixo" && (c.subtipo ?? "mensal") === "mensal").reduce((s, c) => s + Number(c.valor ?? 0), 0);
  const ctx = { fixoMes, horaBase: fixoMes / 220 + comps.filter((c) => c.tipo === "fixo" && c.subtipo === "hora").reduce((s, c) => s + Number(c.valor ?? 0), 0), salarioMinimo: salarioMinimoEfetivo(encargos) };
  const temAjuste = AJUSTES.some((a) => v[a.k] !== "");
  const clt = ehClt(v.vinculo);
  const corpoFicha = { ...ficha, tipo, funcao_id: v.funcao_id, descricao: v.descricao || null, setor: v.setor || null, chaves_confirmadas: clt && chavesOk,
    quantidade_pessoas: tipo === "perfil" ? Math.max(1, Math.round(numBR(v.quantidade_pessoas))) : 1, vigencia_inicio: v.vigencia_inicio,
    observacao: obs.trim() || null,
    ...(pessoaExistente ? { funcionario_id: pessoaExistente.funcionario_id } : {}) };
  const titulo = modo === "pessoa" ? "Novo funcionário" : modo === "perfil" ? "Novo perfil padrão (sem nome)" : `Editar / reajuste · ${item?.nome}`;

  // obrigatórios (o banco confere de novo): nome, CPF válido, função, vínculo, pelo menos um componente com valor e admissão
  const faltando: string[] = [];
  if (!v.funcao_id) faltando.push("função");
  if (!v.vinculo) faltando.push("vínculo");
  if (!temComponenteComValor(comps)) faltando.push("pelo menos um componente da remuneração com valor");
  // F4 (catálogo Tryo, Eng. Chefe 03/12): pago por produção não pode ficar em R$ 0/unidade — o custo por m²/metro/peça
  // sairia zerado (a auditoria achou 13 fichas CLT "pago por m²" com o valor em 0). Todo componente "Produção por
  // unidade" exige o valor por unidade preenchido antes de salvar.
  const prodSemValor = comps.find((c) => c.tipo === "producao" && !(Number(c.valor) > 0));
  if (prodSemValor) faltando.push(`valor por ${rotUnidade(prodSemValor.unidade)} da produção (pago por produção não pode ficar em branco)`);
  if (modo === "pessoa" && !pessoaExistente) {
    if ((p.nome_completo ?? "").trim().length < 3) faltando.push("nome completo");
    if (!cpfValido(p.cpf)) faltando.push((p.cpf ?? "").replace(/\D/g, "").length === 11 ? "CPF válido (dígito não confere)" : "CPF");
    if (!p.data_admissao) faltando.push("data de admissão");
  }

  async function salvar() {
    setTentou(true);
    if (faltando.length) {
      // rola até o primeiro campo faltando e destaca (o erro também aparece ao lado do botão Salvar)
      const first = !v.funcao_id ? "ficha-funcao" : !v.vinculo ? "ficha-vinculo"
        : (modo === "pessoa" && !pessoaExistente && (p.nome_completo ?? "").trim().length < 3) ? "pessoa-nome"
        : (modo === "pessoa" && !pessoaExistente && !cpfValido(p.cpf)) ? "pessoa-cpf"
        : (modo === "pessoa" && !pessoaExistente && !p.data_admissao) ? "pessoa-admissao"
        : !temComponenteComValor(comps) ? "componente-valor"
        : prodSemValor ? "componente-valor" : null;
      if (first && typeof document !== "undefined") { const el = document.querySelector(`[data-testid="${first}"]`) as HTMLElement | null; el?.scrollIntoView({ behavior: "smooth", block: "center" }); el?.focus?.(); }
      return;
    }
    if (modo === "editar" && item) {
      if (await onSalvar("fn_mao_obra_ficha_reajustar", { p_ficha_id: item.id, p_dados: corpoFicha, p_vigencia: v.vigencia_inicio, p_motivo: v.motivo || "reajuste" }, "Reajuste salvo com histórico — confira para entrar no custo.")) { limparRascunho(); onClose(); }
      return;
    }
    if (await onSalvar("fn_mao_obra_ficha_salvar", { p_company_id: companyId, p_ficha: corpoFicha, p_pessoa: tipo === "pessoa" && !pessoaExistente ? p : null }, "Ficha salva — confira para entrar no custo da função.")) { limparRascunho(); onClose(); }
  }
  const marcaErro = (cond: boolean) => (tentou && cond ? " border-[#791F1F]" : "");
  const rotEncargos = clt ? `Encargos (${pct(calc.encargos_folha_pct)})` : v.vinculo === "pj" ? (mei ? "INSS patronal do MEI em obra (20%)" : "Encargos (MEI/PJ: nenhum)") : `INSS do autônomo (${pct(calc.rpa_inss_pct)})`;

  return (
    <Janela titulo={titulo} onClose={tentarFechar} testid="mao-obra-modal-ficha">
      {funcoes.length === 0 && <div className="rounded-md bg-[#FAEEDA] px-3 py-2 text-[12.5px]" data-testid="ficha-sem-funcao">{industria ? "Esta empresa ainda não tem funções. Use o botão abaixo do campo Função para trazer as do ponto — depois é só escolher." : "Cadastre uma função antes (aba Funções → Nova função ou “Usar funções-modelo”)."}</div>}
      {rascunhoSalvo && !rascunhoVisto && (
        <div className="rounded-md border border-[#C8941A]/60 bg-[#FAEEDA] px-3 py-2 text-[12.5px] flex flex-wrap items-center gap-2" data-testid="ficha-rascunho">
          <span>Há um rascunho não salvo de {new Date(rascunhoSalvo.ts).toLocaleString("pt-BR")}. Continuar de onde parou?</span>
          <button type="button" className="underline font-medium" data-testid="ficha-rascunho-continuar" onClick={restaurarRascunho}>Continuar</button>
          <button type="button" className="underline text-[#791F1F]" data-testid="ficha-rascunho-descartar" onClick={descartarRascunho}>Descartar</button>
        </div>
      )}
      {modo === "editar" && item?.conferido && item?.conferido_em && (
        <div className="rounded-md border border-[#2F5A1F]/30 bg-[#E5F2E1] px-3 py-2 text-[12.5px] flex items-center gap-1.5" data-testid="ficha-conferido-por">
          <CheckCircle2 size={13} /> Conferido{item.conferido_por_nome ? ` por ${item.conferido_por_nome}` : ""} em {new Date(String(item.conferido_em)).toLocaleString("pt-BR")}.
        </div>
      )}
      <p className="text-[12px] text-[#3D2314]/60"><Obrig /> obrigatório. O resto pode completar depois.</p>
      {modo === "pessoa" && pessoaExistente && (
        <fieldset className="space-y-1" data-testid="ficha-pessoa-existente">
          <legend className="text-[12px] uppercase tracking-wide text-[#3D2314]/60">Pessoa do ponto (já cadastrada)</legend>
          <div className="rounded-md border border-[#3D2314]/15 bg-white px-3 py-2 text-[12.5px] flex flex-wrap gap-x-4 gap-y-1">
            <span data-testid="ficha-pessoa-nome"><b>{pessoaExistente.nome}</b></span>
            {pessoaExistente.cpf && <span>CPF {pessoaExistente.cpf}</span>}
            {pessoaExistente.data_admissao && <span>Admissão {new Date(pessoaExistente.data_admissao + "T00:00:00").toLocaleDateString("pt-BR")}</span>}
            {pessoaExistente.setor && <span>Setor {pessoaExistente.setor}</span>}
          </div>
          <p className="text-[12px] text-[#8A5A00] flex items-center gap-1" data-testid="ficha-selo-folha"><AlertTriangle size={12} /> {pessoaExistente.selo}</p>
        </fieldset>
      )}
      {modo === "pessoa" && !pessoaExistente && (
        <fieldset className="space-y-2">
          <legend className="text-[12px] uppercase tracking-wide text-[#3D2314]/60">Dados pessoais e de vínculo (cadastro compartilhado — o mesmo do SST)</legend>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Campo ajuda="projetos.mao_obra.pessoa.nome" rotulo={<>Nome completo <Obrig /></>}><input className={inp + marcaErro((p.nome_completo ?? "").trim().length < 3)} onChange={setPes("nome_completo")} data-testid="pessoa-nome" /></Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.cpf" rotulo={<>CPF <Obrig /></>}>
              <input className={inp + marcaErro(!cpfValido(p.cpf))} value={p.cpf ?? ""} onChange={setPes("cpf")} inputMode="numeric" placeholder="000.000.000-00" data-testid="pessoa-cpf" />
              {(p.cpf ?? "").replace(/\D/g, "").length === 11 && !cpfValido(p.cpf) && <span className="text-[12px] text-[#791F1F]" data-testid="pessoa-cpf-invalido">CPF inválido — confira os números</span>}
            </Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.admissao" rotulo={<>Data de admissão <Obrig /></>}><input type="date" className={inp + marcaErro(!p.data_admissao)} onChange={setPes("data_admissao")} data-testid="pessoa-admissao" /></Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.documentos" rotulo="RG"><input className={inp} onChange={setPes("rg")} /></Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.documentos" rotulo="Data de nascimento"><input type="date" className={inp} onChange={setPes("data_nascimento")} /></Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.contato" rotulo="Telefone"><input className={inp} onChange={setPes("telefone")} /></Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.contato" rotulo="E-mail"><input className={inp} onChange={setPes("email")} /></Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.endereco" rotulo="CEP"><input className={inp} onChange={setPes("cep")} /></Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.endereco" rotulo="Endereço"><input className={inp} onChange={setPes("logradouro")} /></Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.endereco" rotulo="Número"><input className={inp} onChange={setPes("numero")} /></Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.endereco" rotulo="Bairro"><input className={inp} onChange={setPes("bairro")} /></Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.endereco" rotulo="Cidade"><input className={inp} onChange={setPes("cidade")} /></Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.endereco" rotulo="UF"><input className={inp} maxLength={2} onChange={setPes("uf")} /></Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.matricula" rotulo="Matrícula"><input className={inp} onChange={setPes("matricula")} /></Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.cargo_setor" rotulo="Cargo"><input className={inp} onChange={setPes("cargo")} /></Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.cargo_setor" rotulo="Setor"><input className={inp} onChange={setPes("setor")} /></Campo>
            <Campo ajuda="projetos.mao_obra.pessoa.obra" rotulo="Obra atual"><input className={inp} onChange={setPes("obra_nome")} /></Campo>
          </div>
          <p className="text-[12px] text-[#3D2314]/60">Dados de saúde não entram aqui: ficam no SST.</p>
        </fieldset>
      )}
      <fieldset className="space-y-2">
        <legend className="text-[12px] uppercase tracking-wide text-[#3D2314]/60">Ficha de custo</legend>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <Campo ajuda="projetos.mao_obra.ficha.funcao" rotulo={<>Função <Obrig /></>}>
            <select className={inp + marcaErro(!v.funcao_id)} value={v.funcao_id} onChange={(e) => escolherFuncao(e.target.value)} data-testid="ficha-funcao">
              <option value="">— escolha —</option>
              {funcoes.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
            {faltaFuncaoDoPonto && !v.funcao_id && onCriarFuncaoPonto && (
              <span className="mt-1 inline-flex items-center gap-1">
                <button type="button" className="text-[12px] text-[#C8941A] underline inline-flex items-center gap-1 disabled:opacity-50" disabled={criandoFuncao} data-testid="ficha-criar-funcao-ponto" onClick={() => void criarFuncaoPonto(nomePonto)}>
                  <Plus size={12} /> {criandoFuncao ? "Criando…" : `Criar a função “${nomePonto}” (vem do ponto)`}
                </button><AjudaCampo chave="projetos.mao_obra.ficha.criar_funcao_ponto" />
              </span>
            )}
            {industria && funcoes.length === 0 && onTrazerFuncoesPonto && (
              <span className="mt-1 inline-flex items-center gap-1">
                <button type="button" className="text-[12px] text-[#C8941A] underline inline-flex items-center gap-1 disabled:opacity-50" disabled={criandoFuncao} data-testid="ficha-trazer-funcoes-ponto" onClick={() => void trazerFuncoesPonto()}>
                  <HardHat size={12} /> {criandoFuncao ? "Trazendo…" : "Trazer todas as funções do ponto"}
                </button><AjudaCampo chave="projetos.mao_obra.ponto.acao.trazer_funcoes" />
              </span>
            )}
          </Campo>
          <Campo ajuda="projetos.mao_obra.ficha.vinculo" rotulo={<>Vínculo <Obrig /></>}><select className={inp} value={v.vinculo} onChange={(e) => mudarVinculo(e.target.value)} data-testid="ficha-vinculo">{VINCULOS.map((x) => <option key={x.v} value={x.v}>{x.rotulo}</option>)}</select></Campo>
          <Campo ajuda="projetos.mao_obra.ficha.horas" rotulo={`Horas produtivas por mês (padrão ${txt(pad.horas_produtivas_mes)})`}><input className={inp} value={v.horas_produtivas_mes} onChange={set("horas_produtivas_mes")} inputMode="decimal" data-testid="ficha-horas" /></Campo>
          {tipo === "perfil" && <>
            <Campo ajuda="projetos.mao_obra.ficha.perfil_descricao" rotulo="Descrição do perfil"><input className={inp} value={v.descricao} onChange={set("descricao")} placeholder="Gesseiro padrão" /></Campo>
            <Campo ajuda="projetos.mao_obra.ficha.perfil_quantidade" rotulo="Quantidade de pessoas"><input className={inp} value={v.quantidade_pessoas} onChange={set("quantidade_pessoas")} inputMode="numeric" data-testid="ficha-quantidade" /></Campo>
            <Campo ajuda="projetos.mao_obra.ficha.perfil_setor" rotulo="Setor"><input className={inp} value={v.setor} onChange={set("setor")} /></Campo>
          </>}
        </div>
        {v.vinculo === "pj" && (
          <label className="flex items-start gap-2 text-[12.5px]">
            <input type="checkbox" checked={mei} onChange={(e) => { setMei(e.target.checked); setMeiTocado(true); }} data-testid="ficha-mei-obra" className="mt-0.5" />
            <span>MEI em serviço de obra<AjudaCampo chave="projetos.mao_obra.ficha.mei_obra" /> (hidráulica, elétrica, pintura, alvenaria, carpintaria): o contratante paga 20% de INSS patronal sobre o valor (LC 123). <span className="text-[#8A5A00]">A confirmar com o contador.</span></span>
          </label>
        )}
        {v.vinculo === "diarista" && <p className="text-[12px] text-[#3D2314]/60">Diarista é calculado como autônomo (INSS do RPA sobre o valor).</p>}
      </fieldset>

      <fieldset className="space-y-2" data-testid="ficha-componentes">
        <legend className="text-[12px] uppercase tracking-wide text-[#3D2314]/60">Remuneração por componentes <Obrig /> <span className="normal-case tracking-normal">— pelo menos um com valor</span></legend>
        {clt && <p className="text-[12px] text-[#8A5A00]">Chaves de incidência pré-preenchidas pelo tipo e pelo vínculo — <b>a confirmar com o contador</b>.</p>}
        {linhas.map((l, idx) => {
          const c = comps[idx];
          const valorMes = valorMesComponente(c, ctx);
          if (ehHeFixa(l)) return null;
          return (
            <div key={l.key} className={`rounded-md border bg-white px-2 py-2 space-y-1.5${l.chaves_ajustadas ? " border-[#C8941A]" : " border-[#3D2314]/15"}`} data-testid={`componente-${idx}`}>
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
                <Campo ajuda="projetos.mao_obra.comp.tipo" rotulo="Tipo">
                  <select className={inp} value={l.tipo} onChange={(e) => mudarLinha(l.key, { tipo: e.target.value as TipoComponente })} data-testid="componente-tipo">
                    {TIPOS_COMPONENTE.map((t) => <option key={t.tipo} value={t.tipo}>{t.rotulo}</option>)}
                  </select>
                </Campo>
                {SUBTIPOS[l.tipo] && (
                  <Campo ajuda="projetos.mao_obra.comp.tipo" rotulo="Qual">
                    <select className={inp} value={l.subtipo} onChange={(e) => mudarLinha(l.key, { subtipo: e.target.value, ...(l.tipo === "adicional" ? { percentual: e.target.value === "periculosidade" ? "30" : e.target.value === "outro" ? "" : "20" } : {}), ...(l.tipo === "fixo" && e.target.value === "hora" && !l.quantidade ? { quantidade: v.horas_produtivas_mes } : {}) })} data-testid="componente-subtipo">
                      {SUBTIPOS[l.tipo]!.map((x) => <option key={x.v} value={x.v}>{x.l}</option>)}
                    </select>
                  </Campo>
                )}
                <CamposComponente l={l} onChange={(patch) => mudarLinha(l.key, patch)} />
                <div className="text-[12px] text-right sm:col-span-1">Valor do mês<br />{l.tipo === "adicional" && l.subtipo === "insalubridade" && ctx.salarioMinimo === null
                  ? <b className="text-[#8A5A00]" data-testid="componente-valor-mes">a confirmar</b>
                  : <b data-testid="componente-valor-mes">{brl(Math.round(valorMes * 100) / 100)}</b>}
                  {l.tipo === "adicional" && l.subtipo === "insalubridade" && <span className="block text-[12px] text-[#3D2314]/60" data-testid="componente-insalubridade-base">{baseInsalubridade(c, ctx.salarioMinimo, encargos)}</span>}</div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span className="flex items-center"><input className={inp + " max-w-[260px]"} value={l.descricao} onChange={(e) => mudarLinha(l.key, { descricao: e.target.value })} placeholder="descrição (opcional)" /><AjudaCampo chave="projetos.mao_obra.comp.descricao" /></span>
                {clt && (
                  <span className="flex flex-wrap items-center gap-3" data-testid="componente-chaves">
                    {CHAVES.map((ch) => (
                      <label key={ch.k} className="flex items-center gap-1"><input type="checkbox" checked={l[ch.k]} onChange={(e) => mudarChave(l.key, ch.k, e.target.checked)} data-testid={`chave-${ch.k}`} /> {ch.l}<AjudaCampo chave={ch.ajuda} /></label>
                    ))}
                    {l.chaves_ajustadas && <button type="button" className="underline" onClick={() => setLinhas((ls) => ls.map((x) => (x.key === l.key ? { ...x, ...chavesPadrao(v.vinculo as Vinculo, x.tipo, x.subtipo || null, inc), chaves_ajustadas: false } : x)))}>padrão</button>}
                  </span>
                )}
                {linhas.length > 1 && <button type="button" className="text-[#791F1F] underline" onClick={() => setLinhas((ls) => ls.filter((x) => x.key !== l.key))} data-testid="componente-remover">remover</button>}
              </div>
            </div>
          );
        })}
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center"><select className={inp + " max-w-[240px]"} value="" onChange={(e) => { if (e.target.value) setLinhas((ls) => [...ls, novaLinha(e.target.value as TipoComponente, v.vinculo, inc, e.target.value === "producao" && funcaoSel?.unidade_producao ? { unidade: funcaoSel.unidade_producao } : {})]); }} data-testid="componente-adicionar">
            <option value="">+ adicionar componente…</option>
            {TIPOS_COMPONENTE.filter((t) => t.tipo !== "hora_extra").map((t) => <option key={t.tipo} value={t.tipo}>{t.rotulo} — {t.ajuda}</option>)}
          </select><AjudaCampo chave="projetos.mao_obra.comp.tipo" /></span>
          {salarioSugerido && funcaoSel?.salario_sugerido && linhas.some((l) => l.tipo === "fixo" && l.valor === salarioSugerido) && (
            <span className="text-[12px] text-[#3D2314]/60" data-testid="ficha-salario-sugerido">
              Fixo sugerido: {funcaoSel.salario_sugerido.origem === "media_conferida" ? `média conferida da função (${funcaoSel.salario_sugerido.pessoas} pessoa(s))` : "estimado pelo custo/hora atual da função"} — ajuste se precisar
            </span>
          )}
        </div>
        {clt && (
          <label className="flex items-center gap-2 text-[12px]"><input type="checkbox" checked={chavesOk} onChange={(e) => setChavesOk(e.target.checked)} data-testid="ficha-chaves-confirmadas" /> As chaves de incidência desta ficha foram conferidas com o contador<AjudaCampo chave="projetos.mao_obra.chave.confirmadas" /></label>
        )}
      </fieldset>

      <fieldset className="space-y-2" data-testid="ficha-horas-extras">
        <legend className="text-[12px] uppercase tracking-wide text-[#3D2314]/60">Horas extras (média por mês)</legend>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
          <Campo ajuda="projetos.mao_obra.ficha.he50" rotulo="Horas extras a 50%"><input className={inp} value={heHoras(50)} onChange={(e) => mudarHe(50, e.target.value)} inputMode="decimal" placeholder="0" data-testid="ficha-he50" /></Campo>
          <Campo ajuda="projetos.mao_obra.ficha.he100" rotulo="Horas extras a 100%"><input className={inp} value={heHoras(100)} onChange={(e) => mudarHe(100, e.target.value)} inputMode="decimal" placeholder="0" data-testid="ficha-he100" /></Campo>
          <div className="text-[12px]">Custo das horas extras no mês<AjudaCampo chave="projetos.mao_obra.ficha.he_custo" /><br /><b data-testid="ficha-he-custo">{brl(calc.custo_he ?? 0)}</b></div>
        </div>
        <p className="text-[12px] text-[#3D2314]/60">Hora extra = salário ÷ 220 × (1 + adicional), com reflexo no DSR, 13º, férias, encargos e rescisão pelos mesmos % de “Configurar padrões”.{funcaoSel && (Number(funcaoSel.he50_horas_padrao ?? 0) > 0 || Number(funcaoSel.he100_horas_padrao ?? 0) > 0) ? ` Padrão da função: ${txt(Number(funcaoSel.he50_horas_padrao ?? 0))} h a 50% e ${txt(Number(funcaoSel.he100_horas_padrao ?? 0))} h a 100%.` : ""}</p>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-[12px] uppercase tracking-wide text-[#3D2314]/60">Benefícios e vigência</legend>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {BENEFICIOS.map(([k, l, aj]) => (
            <Campo key={k} rotulo={l} ajuda={aj}><input className={inp} value={v[k]} onChange={set(k)} inputMode="decimal" data-testid={`ficha-${k}`} /></Campo>
          ))}
          <Campo ajuda="projetos.mao_obra.ficha.vigencia" rotulo={modo === "editar" ? "Vale a partir de (reajuste)" : "Vale a partir de"}><input type="date" className={inp} value={v.vigencia_inicio} onChange={set("vigencia_inicio")} /></Campo>
          {modo === "editar" && <Campo ajuda="projetos.mao_obra.ficha.motivo" rotulo="Motivo (ex.: dissídio, promoção, correção)"><input className={inp} value={v.motivo} onChange={set("motivo")} /></Campo>}
        </div>
        <Campo ajuda="projetos.mao_obra.ficha.observacao" rotulo="Observação do RH (opcional)">
          <textarea className={inp + " min-h-[64px] resize-y"} value={obs} maxLength={2000} onChange={(e) => setObs(e.target.value)} data-testid="ficha-observacao" placeholder="Anotação livre do RH (contexto, pendência, combinado)… — diferente do Motivo do reajuste." />
        </Campo>
        <div className="text-[12px] text-[#3D2314]/50 text-right -mt-1" data-testid="ficha-observacao-contador">{obs.length}/2000</div>
      </fieldset>
      {clt && (
        <div className="rounded-md border border-[#3D2314]/15 bg-white px-3 py-2 space-y-2" data-testid="ficha-ajustes">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <span className="text-[#3D2314]/70">Percentuais do cálculo — vêm do padrão da empresa{encargos.provisorio ? " (provisórios)" : ""}; altere só se esta ficha for diferente.</span>
            {temAjuste && (
              <span className="flex items-center gap-2">
                <span className="rounded bg-[#FAEEDA] px-2 py-0.5 text-[12px] text-[#8A5A00]" data-testid="ficha-ajustada">
                  Ajustado nesta ficha{item?.ajuste_por_nome && f0.ajuste_em ? ` por ${item.ajuste_por_nome} em ${new Date(String(f0.ajuste_em)).toLocaleString("pt-BR")}` : ""}
                </span>
                <button type="button" className="text-[12px] underline" data-testid="ficha-voltar-padrao" onClick={() => setV((o) => ({ ...o, ...Object.fromEntries(AJUSTES.map((a) => [a.k, ""])) }))}>Voltar ao padrão</button>
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {AJUSTES.map((a) => (
              <Campo key={a.k} rotulo={a.l} ajuda={a.ajuda}>
                <input className={inp + (v[a.k] !== "" ? " border-[#C8941A] bg-[#FFFBF0]" : "")} value={v[a.k] !== "" ? v[a.k] : txt(a.padrao(encargos))}
                  onChange={(e) => { const x = e.target.value; setV((o) => ({ ...o, [a.k]: numBR(x) === a.padrao(encargos) ? "" : x })); }}
                  inputMode="decimal" data-testid={`ficha-${a.k}`} />
              </Campo>
            ))}
          </div>
        </div>
      )}
      <div className="rounded-md border border-[#C8941A]/50 bg-white px-3 py-2 text-[12.5px] grid grid-cols-2 sm:grid-cols-4 gap-2" data-testid="ficha-calculo">
        <div>Componentes no mês<br /><b>{brl(calc.base)}</b></div>
        {clt && <div>DSR + 13º e férias<br /><b>{brl(calc.dsr + calc.provisoes)}</b></div>}
        <div>{rotEncargos}{encargos.provisorio && clt && !temAjuste && <span className="text-[#8A5A00]"> · provisórios</span>}<br /><b data-testid="ficha-encargos">{brl(calc.encargos)}</b></div>
        {clt && <div>Rescisão<br /><b>{brl(calc.rescisao)}</b></div>}
        <div>Custo mensal{tipo === "perfil" ? " (por pessoa)" : ""}<AjudaCampo chave="projetos.mao_obra.resultado.mensal" /><br /><b data-testid="ficha-custo-mensal">{brl(calc.custo_mensal)}</b></div>
        <div>Custo da hora produtiva<AjudaCampo chave="projetos.mao_obra.resultado.hora" /><br /><b data-testid="ficha-custo-hora">{brl(calc.custo_hora)}</b></div>
        {calc.horas_extras > 0 && <>
          <div>Custo mensal SEM horas extras<br /><b data-testid="ficha-custo-mensal-sem-he">{brl(calc.custo_mensal_sem_he)}</b></div>
          <div>Custo da hora SEM horas extras<AjudaCampo chave="projetos.mao_obra.resultado.hora_sem_he" /><br /><b data-testid="ficha-custo-hora-sem-he">{brl(calc.custo_hora_sem_he)}</b></div>
          <div>Custo da hora COM horas extras<AjudaCampo chave="projetos.mao_obra.resultado.hora_com_he" /><br /><b data-testid="ficha-custo-hora-com-he">{brl(calc.custo_hora_com_he)}</b></div>
        </>}
        {calc.custo_unidade != null && <div>Custo por {rotUnidade(calc.unidade)}<AjudaCampo chave="projetos.mao_obra.resultado.unidade" /><br /><b data-testid="ficha-custo-unidade">{brl(calc.custo_unidade)}</b></div>}
      </div>
      {calc.alertas.includes("diarista_mais_8_dias") && (
        <div className="rounded-md bg-[#F7E1E1] text-[#791F1F] px-3 py-2 text-[12.5px]" data-testid="ficha-alerta-diarista">
          <AlertTriangle size={13} className="inline -mt-0.5 mr-1" /> Risco trabalhista: diarista com mais de 8 dias no mês pode caracterizar vínculo de emprego. Confirme com o contador.
        </div>
      )}
      {calc.alertas.includes("volume_estimado") && (
        <div className="rounded-md bg-[#FAEEDA] text-[#8A5A00] px-3 py-2 text-[12px]" data-testid="ficha-alerta-estimado">Volume estimado — o custo por unidade e o custo mensal são estimativa até haver produção medida.</div>
      )}
      <p className="text-[12px] text-[#3D2314]/60">Valores-padrão (DSR 1/6, INSS do RPA, MEI em obra, chaves de incidência) são a confirmar com o contador. Depois de salvar, a ficha fica “não conferida” e não entra no custo da função até alguém conferir.</p>
      {confirmarFechar && (
        <div className="rounded-md border border-[#791F1F]/40 bg-[#F7E1E1] px-3 py-2 text-[12.5px] flex flex-wrap items-center gap-2" data-testid="ficha-confirmar-fechar">
          <span className="text-[#791F1F]">Você tem alterações não salvas nesta ficha.</span>
          <button type="button" className={btnPri} data-testid="ficha-fechar-salvar" onClick={() => { setConfirmarFechar(false); void salvar(); }}>Salvar</button>
          <button type="button" className="underline text-[#791F1F]" data-testid="ficha-fechar-descartar" onClick={() => { descartarRascunho(); onClose(); }}>Descartar</button>
          <button type="button" className="underline" data-testid="ficha-fechar-continuar" onClick={() => setConfirmarFechar(false)}>Continuar editando</button>
        </div>
      )}
      {/* erro ao lado do botão Salvar: diz o que falta e já rolamos até o campo em vermelho */}
      {tentou && faltando.length > 0 && <div className="rounded-md bg-[#F7E1E1] text-[#791F1F] px-3 py-2 text-[12.5px]" data-testid="ficha-faltando">Não salvou: falta {faltando.join(", ")}. Role até o campo em vermelho e preencha.</div>}
      <div className="flex justify-end gap-2">
        <button className={btnSec} onClick={tentarFechar}>Voltar</button>
        <button className={btnPri} onClick={() => void salvar()} data-testid="ficha-salvar">Salvar</button>
      </div>
    </Janela>
  );
}

// campos de valor de cada tipo de componente
function CamposComponente({ l, onChange }: { l: LinhaComp; onChange: (patch: Partial<LinhaComp>) => void }) {
  const campo = (k: "valor" | "quantidade" | "percentual", rotulo: string, testid: string, ajuda: string, ph?: string) => (
    <Campo rotulo={rotulo} ajuda={ajuda}><input className={inp} value={l[k]} onChange={(e) => onChange({ [k]: e.target.value })} inputMode="decimal" placeholder={ph} data-testid={testid} /></Campo>
  );
  switch (l.tipo) {
    case "fixo":
      return l.subtipo === "hora"
        ? <>{campo("valor", "R$ por hora", "componente-valor", "projetos.mao_obra.comp.fixo_hora")}{campo("quantidade", "Horas no mês", "componente-quantidade", "projetos.mao_obra.comp.fixo_hora")}</>
        : <>{campo("valor", "R$ por mês", "componente-valor", "projetos.mao_obra.comp.fixo_mensal")}</>;
    case "producao":
      return <>
        {campo("valor", `R$ por ${rotUnidade(l.unidade)}`, "componente-valor", "projetos.mao_obra.comp.producao_valor")}
        <Campo ajuda="projetos.mao_obra.comp.producao_unidade" rotulo="Unidade"><select className={inp} value={l.unidade || "m2"} onChange={(e) => onChange({ unidade: e.target.value })} data-testid="componente-unidade">{UNIDADES.map((u) => <option key={u.v} value={u.v}>{u.l}</option>)}</select></Campo>
        {campo("quantidade", "Volume médio no mês", "componente-quantidade", "projetos.mao_obra.comp.producao_volume")}
        <label className="flex items-center gap-1 text-[12px] pb-2"><input type="checkbox" checked={l.estimado} onChange={(e) => onChange({ estimado: e.target.checked })} data-testid="componente-estimado" /> volume estimado<AjudaCampo chave="projetos.mao_obra.comp.producao_estimado" /></label>
      </>;
    case "empreitada":
      return <>{campo("valor", "Valor da obra (R$)", "componente-valor", "projetos.mao_obra.comp.empreitada")}{campo("quantidade", "Dias da obra", "componente-quantidade", "projetos.mao_obra.comp.empreitada")}</>;
    case "diaria":
      return <>{campo("valor", "R$ por dia", "componente-valor", "projetos.mao_obra.comp.diaria")}{campo("quantidade", "Dias no mês", "componente-quantidade", "projetos.mao_obra.comp.diaria")}</>;
    case "comissao":
      return <>{campo("percentual", "Comissão %", "componente-percentual", "projetos.mao_obra.comp.comissao")}{campo("quantidade", "Base média do mês (R$)", "componente-quantidade", "projetos.mao_obra.comp.comissao")}</>;
    case "bonus":
      return <>{campo("valor", "Valor médio no mês (R$)", "componente-valor", "projetos.mao_obra.comp.bonus")}</>;
    case "hora_extra":
      return <>{campo("quantidade", "Horas extras no mês", "componente-quantidade", "projetos.mao_obra.comp.hora_extra")}{campo("percentual", "Adicional %", "componente-percentual", "projetos.mao_obra.comp.hora_extra")}{campo("valor", "R$ da hora (vazio = fixo ÷ 220)", "componente-valor", "projetos.mao_obra.comp.hora_extra", "auto")}</>;
    case "adicional":
      if (l.subtipo === "insalubridade") return <>{campo("percentual", "% do salário mínimo (10, 20, 40)", "componente-percentual", "projetos.mao_obra.comp.insalubridade")}</>;
      if (l.subtipo === "periculosidade") return <>{campo("percentual", "% do fixo", "componente-percentual", "projetos.mao_obra.comp.periculosidade")}</>;
      if (l.subtipo === "noturno") return <>{campo("quantidade", "Horas noturnas no mês", "componente-quantidade", "projetos.mao_obra.comp.noturno")}{campo("percentual", "Adicional %", "componente-percentual", "projetos.mao_obra.comp.noturno")}</>;
      return <>{campo("valor", "R$ por mês", "componente-valor", "projetos.mao_obra.comp.adicional_outro")}</>;
    default:
      return null;
  }
}

function ModalEncerrar({ item, onClose, onSalvar }: { item: ItemEquipe; onClose: () => void; onSalvar: Salvar }) {
  const [data, setData] = useState(hojeBR);
  const [motivo, setMotivo] = useState("");
  const pessoa = item.tipo === "pessoa";
  return (
    <Janela titulo={pessoa ? `Desligar ${item.nome}` : `Inativar perfil ${item.nome}`} onClose={onClose} testid="mao-obra-modal-encerrar">
      <p className="text-[12.5px] text-[#3D2314]/70">{pessoa ? "A pessoa fica desligada (data de demissão no cadastro compartilhado) e sai do custo da função. Nada é apagado." : "O perfil sai do custo da função. Nada é apagado."}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <Campo ajuda="projetos.mao_obra.encerrar.data" rotulo={pessoa ? "Data do desligamento" : "Data"}><input type="date" className={inp} value={data} onChange={(e) => setData(e.target.value)} /></Campo>
        <Campo ajuda="projetos.mao_obra.encerrar.motivo" rotulo="Motivo"><input className={inp} value={motivo} onChange={(e) => setMotivo(e.target.value)} data-testid="encerrar-motivo" /></Campo>
      </div>
      <div className="flex justify-end gap-2">
        <button className={btnSec} onClick={onClose}>Voltar</button>
        <button className={btnPri} disabled={motivo.trim().length < 3} data-testid="encerrar-confirmar" onClick={async () => { if (await onSalvar("fn_mao_obra_ficha_encerrar", { p_ficha_id: item.id, p_data: data, p_motivo: motivo }, pessoa ? `${item.nome} desligado.` : "Perfil inativado.")) onClose(); }}>{pessoa ? "Desligar" : "Inativar"}</button>
      </div>
    </Janela>
  );
}

function ModalRestaurar({ item, onClose, onSalvar }: { item: Encerrada; onClose: () => void; onSalvar: Salvar }) {
  const [motivo, setMotivo] = useState("");
  const pessoa = item.tipo === "pessoa";
  return (
    <Janela titulo={pessoa ? `Restaurar ${item.nome}` : `Reativar perfil ${item.nome}`} onClose={onClose} testid="mao-obra-modal-restaurar">
      <p className="text-[12.5px] text-[#3D2314]/70">{pessoa ? "A pessoa volta ao custo da função a partir de hoje (readmissão no cadastro compartilhado)." : "O perfil volta ao custo da função a partir de hoje."} Encerrada em {item.vigencia_fim}{item.motivo ? ` — ${item.motivo}` : ""}.</p>
      <Campo ajuda="projetos.mao_obra.encerrar.motivo" rotulo="Motivo (opcional)"><input className={inp} value={motivo} onChange={(e) => setMotivo(e.target.value)} data-testid="restaurar-motivo" placeholder="ex.: desligamento lançado por engano" /></Campo>
      <div className="flex justify-end gap-2">
        <button className={btnSec} onClick={onClose}>Voltar</button>
        <button className={btnPri} data-testid="restaurar-confirmar" onClick={async () => { if (await onSalvar("fn_mao_obra_ficha_reativar", { p_ficha_id: item.id, p_motivo: motivo || null }, pessoa ? `${item.nome} restaurado — de volta ao custo.` : "Perfil reativado.")) onClose(); }}>{pessoa ? "Restaurar" : "Reativar"}</button>
      </div>
    </Janela>
  );
}

const BENEFICIOS_PADRAO: [keyof PadroesFicha, string][] = [
  ["beneficio_vt", "Vale-transporte (R$/mês)"], ["beneficio_alimentacao", "Alimentação (R$/mês)"], ["beneficio_saude", "Plano de saúde (R$/mês)"],
  ["beneficio_seguro", "Seguro de vida (R$/mês)"], ["beneficio_epi", "EPI e uniforme (R$/mês)"],
];

const LINHAS_INCIDENCIA: { k: string; tipo: TipoComponente; subtipo?: string; rotulo: string }[] = [
  { k: "fixo:mensal", tipo: "fixo", subtipo: "mensal", rotulo: "Fixo mensal" }, { k: "fixo:hora", tipo: "fixo", subtipo: "hora", rotulo: "Fixo por hora" },
  { k: "producao", tipo: "producao", rotulo: "Produção por unidade" }, { k: "empreitada", tipo: "empreitada", rotulo: "Empreitada por obra" },
  { k: "diaria", tipo: "diaria", rotulo: "Diária" }, { k: "comissao", tipo: "comissao", rotulo: "Comissão" }, { k: "bonus", tipo: "bonus", rotulo: "Bônus / prêmio" },
  { k: "hora_extra", tipo: "hora_extra", rotulo: "Horas extras habituais" }, { k: "adicional", tipo: "adicional", rotulo: "Adicionais (insalubridade, periculosidade, outros)" },
  { k: "adicional:noturno", tipo: "adicional", subtipo: "noturno", rotulo: "Adicional noturno" },
];

function ModalEncargos({ companyId, enc, onClose, onSalvar }: { companyId: string; enc: Encargos; onClose: () => void; onSalvar: Salvar }) {
  const [v, setV] = useState<Record<string, string>>(() => ({
    regime: enc.regime, simples_anexo: enc.simples_anexo ?? "", inss_patronal_pct: String(enc.inss_patronal_pct), rat_pct: String(enc.rat_pct), fap: String(enc.fap),
    terceiros_pct: String(enc.terceiros_pct), fgts_pct: String(enc.fgts_pct), prov_13_pct: String(enc.prov_13_pct), prov_ferias_pct: String(enc.prov_ferias_pct),
    prov_rescisao_pct: String(enc.prov_rescisao_pct), desoneracao: enc.desoneracao ? "1" : "", desoneracao_fator_folha: String(enc.desoneracao ? enc.desoneracao_fator_folha : fatorFolhaReoneracao(new Date().getFullYear())),
    cprb_pct: enc.cprb_pct != null ? String(enc.cprb_pct) : "", vigencia_inicio: hojeBR(),
    horas_produtivas_padrao: txt(padroesDe(enc).horas_produtivas_mes), vinculo_padrao: padroesDe(enc).vinculo,
    forma_padrao: padroesDe(enc).forma_pagamento === "m2" ? "producao" : padroesDe(enc).forma_pagamento,
    ...Object.fromEntries(BENEFICIOS_PADRAO.map(([k]) => [`${k}_padrao`, txt(Number(padroesDe(enc)[k] ?? 0))])),
    dsr_fator: txt(padroesDe(enc).dsr_fator), rpa_inss_pct: txt(padroesDe(enc).rpa_inss_pct),
    // RD-107: vazio = automático (mínimo nacional vigente); número = outra base por convenção, com motivo
    salario_minimo_ref: txt(padroesDe(enc).salario_minimo_ref ?? null), salario_minimo_motivo: padroesDe(enc).salario_minimo_motivo ?? "",
  }));
  // chaves de incidência por tipo de componente (CLT) — padrão interno, salvo o que a empresa mudou
  const [inc, setInc] = useState<Record<string, ChavesIncidencia>>(() => Object.fromEntries(LINHAS_INCIDENCIA.map((l) => [l.k, chavesPadrao("clt", l.tipo, l.subtipo, padroesDe(enc).incidencia ?? {})])));
  const [confirmar, setConfirmar] = useState(false);
  const [outraBase, setOutraBase] = useState<boolean>(() => padroesDe(enc).salario_minimo_ref != null);
  const [erroBase, setErroBase] = useState<string | null>(null);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV((o) => ({ ...o, [k]: e.target.value }));
  const total = encargosFolhaPct({ inss_patronal_pct: numBR(v.inss_patronal_pct), desoneracao_fator_folha: v.desoneracao ? numBR(v.desoneracao_fator_folha) : 1, rat_pct: numBR(v.rat_pct), fap: numBR(v.fap), terceiros_pct: numBR(v.terceiros_pct), fgts_pct: numBR(v.fgts_pct) });
  function aplicarPadrao(anexo: string) {
    if (v.regime !== "simples") setV((o) => ({ ...o, inss_patronal_pct: "20", rat_pct: "3", terceiros_pct: "5,8", fgts_pct: "8" }));
    else if (anexo === "IV") setV((o) => ({ ...o, simples_anexo: anexo, inss_patronal_pct: "20", rat_pct: "3", terceiros_pct: "0", fgts_pct: "8" }));
    else setV((o) => ({ ...o, simples_anexo: anexo, inss_patronal_pct: "0", rat_pct: "0", terceiros_pct: "0", fgts_pct: "8" }));
  }
  return (
    <Janela titulo="Padrões da empresa (quem emprega)" onClose={onClose} testid="mao-obra-modal-encargos">
      <p className="text-[12px] text-[#3D2314]/70">Ficam “provisórios” até o contador confirmar. Nos Anexos III e V do Simples o INSS patronal está dentro do DAS (só FGTS na folha); no Anexo IV (obra) o INSS patronal e o RAT são pagos fora do DAS.</p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Campo ajuda="projetos.mao_obra.padrao.regime" rotulo="Regime"><select className={inp} value={v.regime} onChange={set("regime")}><option value="simples">Simples</option><option value="presumido">Lucro Presumido</option><option value="real">Lucro Real</option></select></Campo>
        {v.regime === "simples" && <Campo ajuda="projetos.mao_obra.padrao.anexo" rotulo="Anexo do Simples"><select className={inp} value={v.simples_anexo} onChange={(e) => aplicarPadrao(e.target.value)}><option value="">—</option>{["I", "II", "III", "IV", "V"].map((a) => <option key={a} value={a}>Anexo {a}</option>)}</select></Campo>}
        <Campo ajuda="projetos.mao_obra.padrao.inss" rotulo="INSS patronal %"><input className={inp} value={v.inss_patronal_pct} onChange={set("inss_patronal_pct")} /></Campo>
        <Campo ajuda="projetos.mao_obra.padrao.rat" rotulo="RAT %"><input className={inp} value={v.rat_pct} onChange={set("rat_pct")} /></Campo>
        <Campo ajuda="projetos.mao_obra.padrao.fap" rotulo="FAP"><input className={inp} value={v.fap} onChange={set("fap")} /></Campo>
        <Campo ajuda="projetos.mao_obra.padrao.terceiros" rotulo="Terceiros %"><input className={inp} value={v.terceiros_pct} onChange={set("terceiros_pct")} /></Campo>
        <Campo ajuda="projetos.mao_obra.padrao.fgts" rotulo="FGTS %"><input className={inp} value={v.fgts_pct} onChange={set("fgts_pct")} /></Campo>
        <Campo ajuda="projetos.mao_obra.padrao.provisoes" rotulo="13º %"><input className={inp} value={v.prov_13_pct} onChange={set("prov_13_pct")} /></Campo>
        <Campo ajuda="projetos.mao_obra.padrao.provisoes" rotulo="Férias + 1/3 %"><input className={inp} value={v.prov_ferias_pct} onChange={set("prov_ferias_pct")} /></Campo>
        <Campo ajuda="projetos.mao_obra.padrao.provisoes" rotulo="Rescisão %"><input className={inp} value={v.prov_rescisao_pct} onChange={set("prov_rescisao_pct")} /></Campo>
        <Campo ajuda="projetos.mao_obra.padrao.vigencia" rotulo="Vale a partir de"><input type="date" className={inp} value={v.vigencia_inicio} onChange={set("vigencia_inicio")} /></Campo>
      </div>
      <label className="flex items-center gap-2 text-[12.5px]"><input type="checkbox" checked={!!v.desoneracao} onChange={(e) => setV((o) => ({ ...o, desoneracao: e.target.checked ? "1" : "" }))} data-testid="encargos-desoneracao" /> Desoneração da folha (CPRB) — reoneração gradual<AjudaCampo chave="projetos.mao_obra.padrao.desoneracao" /></label>
      {v.desoneracao && (
        <div className="grid grid-cols-2 gap-2">
          <Campo ajuda="projetos.mao_obra.padrao.desoneracao" rotulo={`Parte do INSS patronal na folha (${new Date().getFullYear()}: ${fatorFolhaReoneracao(new Date().getFullYear()) * 100}%)`}><input className={inp} value={v.desoneracao_fator_folha} onChange={set("desoneracao_fator_folha")} /></Campo>
          <Campo ajuda="projetos.mao_obra.padrao.desoneracao" rotulo="CPRB sobre a receita % (vai para os impostos da venda, não para a hora)"><input className={inp} value={v.cprb_pct} onChange={set("cprb_pct")} /></Campo>
        </div>
      )}
      <div className="text-[12.5px]">Encargos da folha: <b>{pct(total)}</b></div>
      <fieldset className="space-y-2 border-t border-[#3D2314]/10 pt-2" data-testid="padroes-ficha">
        <legend className="text-[12px] uppercase tracking-wide text-[#3D2314]/60">Padrões da ficha nova (dá para mudar em cada ficha)</legend>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <Campo ajuda="projetos.mao_obra.padrao.horas" rotulo="Horas produtivas/mês"><input className={inp} value={v.horas_produtivas_padrao} onChange={set("horas_produtivas_padrao")} inputMode="decimal" data-testid="padrao-horas" /></Campo>
          <Campo ajuda="projetos.mao_obra.padrao.vinculo_forma" rotulo="Vínculo"><select className={inp} value={v.vinculo_padrao} onChange={set("vinculo_padrao")}>{VINCULOS.map((x) => <option key={x.v} value={x.v}>{x.rotulo}</option>)}</select></Campo>
          <Campo ajuda="projetos.mao_obra.padrao.vinculo_forma" rotulo="Forma de pagamento"><select className={inp} value={v.forma_padrao} onChange={set("forma_padrao")}>{FORMAS.map((x) => <option key={x.v} value={x.v}>{x.l}</option>)}</select></Campo>
          {BENEFICIOS_PADRAO.map(([k, l]) => (
            <Campo ajuda="projetos.mao_obra.padrao.beneficios" key={k} rotulo={l}><input className={inp} value={v[`${k}_padrao`]} onChange={set(`${k}_padrao`)} inputMode="decimal" data-testid={`padrao-${k}`} /></Campo>
          ))}
        </div>
      </fieldset>
      <fieldset className="space-y-2 border-t border-[#3D2314]/10 pt-2" data-testid="padroes-calculo">
        <legend className="text-[12px] uppercase tracking-wide text-[#3D2314]/60">Regras do cálculo (a confirmar com o contador)</legend>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <Campo ajuda="projetos.mao_obra.padrao.dsr" rotulo="DSR (fração do mês; 1/6 = 0,16667)"><input className={inp} value={v.dsr_fator} onChange={set("dsr_fator")} inputMode="decimal" data-testid="padrao-dsr" /></Campo>
          <Campo ajuda="projetos.mao_obra.padrao.rpa" rotulo={`INSS do autônomo (RPA) % — regra do regime: ${rpaInssPadrao(v.regime, v.simples_anexo)}%`}><input className={inp} value={v.rpa_inss_pct} onChange={set("rpa_inss_pct")} inputMode="decimal" data-testid="padrao-rpa" /></Campo>
        </div>
        <div className="rounded-md border border-[#3D2314]/15 bg-white px-2 py-2 space-y-1.5" data-testid="padrao-base-insalubridade">
          <div className="text-[12px] text-[#3D2314]/70">Base da insalubridade (CLT art. 192)<AjudaCampo chave="projetos.mao_obra.padrao.base_insalubridade" /></div>
          <label className="flex items-start gap-2 text-[12.5px]"><input type="radio" name="base-insalubridade" className="mt-0.5" checked={!outraBase} onChange={() => { setOutraBase(false); setErroBase(null); }} data-testid="padrao-base-automatico" />
            <span>Salário mínimo nacional (automático)<AjudaCampo chave="projetos.mao_obra.padrao.base_insalubridade" testid="base-automatico" /><span className="block text-[12px] text-[#3D2314]/60" data-testid="padrao-base-nacional-texto">{textoMinimoNacional(enc)}</span></span></label>
          <label className="flex items-start gap-2 text-[12.5px]"><input type="radio" name="base-insalubridade" className="mt-0.5" checked={outraBase} onChange={() => setOutraBase(true)} data-testid="padrao-base-outra" />
            <span>Outra base (convenção coletiva)<AjudaCampo chave="projetos.mao_obra.padrao.base_insalubridade" testid="base-outra" /></span></label>
          {outraBase && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pl-5">
              <Campo ajuda="projetos.mao_obra.padrao.salario_minimo" rotulo="Valor da base (R$)"><input className={inp} value={v.salario_minimo_ref} onChange={set("salario_minimo_ref")} inputMode="decimal" data-testid="padrao-salario-minimo" /></Campo>
              <div className="sm:col-span-2"><Campo ajuda="projetos.mao_obra.padrao.base_insalubridade" rotulo={<>Motivo <Obrig /></>}><input className={inp} value={v.salario_minimo_motivo} onChange={set("salario_minimo_motivo")} placeholder="ex.: convenção coletiva X / piso da categoria" data-testid="padrao-salario-minimo-motivo" /></Campo></div>
            </div>
          )}
          {erroBase && <p className="text-[12px] text-[#791F1F]" data-testid="padrao-base-erro">{erroBase}</p>}
        </div>
        <p className="text-[12px] text-[#3D2314]/60">RPA: 0% no Simples Anexo III ou V (o INSS já está no DAS); 20% no Anexo IV, Lucro Real e Presumido. MEI em serviço de obra: 20% (LC 123). Diarista é calculado como autônomo.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-[12px]" data-testid="padroes-incidencia">
            <thead><tr className="text-left text-[#3D2314]/60"><th className="py-1 pr-2">Componente (CLT)<AjudaCampo chave="projetos.mao_obra.padrao.chaves" /></th>{CHAVES.map((c) => <th key={c.k} className="pr-2 text-center">{c.l}</th>)}</tr></thead>
            <tbody>{LINHAS_INCIDENCIA.map((l) => (
              <tr key={l.k} className="border-t border-[#3D2314]/5"><td className="py-1 pr-2">{l.rotulo}</td>
                {CHAVES.map((c) => <td key={c.k} className="pr-2 text-center"><input type="checkbox" checked={inc[l.k][c.k]} onChange={(e) => setInc((o) => ({ ...o, [l.k]: { ...o[l.k], [c.k]: e.target.checked } }))} /></td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>
      </fieldset>
      <label className="flex items-center gap-2 text-[12.5px]"><input type="checkbox" checked={confirmar} onChange={(e) => setConfirmar(e.target.checked)} data-testid="encargos-confirmar" /> O contador confirmou estes percentuais e regras<AjudaCampo chave="projetos.mao_obra.padrao.confirmado" /></label>
      <div className="flex justify-end gap-2">
        <button className={btnSec} onClick={onClose}>Voltar</button>
        <button className={btnPri} data-testid="encargos-salvar" onClick={async () => {
          if (outraBase && (!(numBR(v.salario_minimo_ref) > 0) || !v.salario_minimo_motivo.trim())) { setErroBase("Outra base: informe o valor e o motivo (ex.: convenção coletiva X / piso da categoria)."); return; }
          const dados: Record<string, unknown> = { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, ["regime", "simples_anexo", "vigencia_inicio", "vinculo_padrao", "forma_padrao", "salario_minimo_motivo"].includes(k) ? x : k === "desoneracao" ? !!x : x === "" ? null : numBR(x)])) };
          // RD-107: automático = NULL (segue o mínimo nacional vigente); outra base = valor + motivo
          if (!outraBase) { dados.salario_minimo_ref = null; dados.salario_minimo_motivo = null; } else dados.salario_minimo_motivo = v.salario_minimo_motivo.trim();
          // INSS do RPA igual à regra do regime = sem valor próprio (segue o regime se ele mudar)
          if (dados.rpa_inss_pct === rpaInssPadrao(v.regime, v.simples_anexo)) dados.rpa_inss_pct = null;
          // só as chaves que a empresa mudou em relação ao padrão interno
          dados.incidencia_padrao = Object.fromEntries(LINHAS_INCIDENCIA.filter((l) => CHAVES.some((c) => inc[l.k][c.k] !== chavesPadrao("clt", l.tipo, l.subtipo)[c.k])).map((l) => [l.k, inc[l.k]]));
          if (await onSalvar("fn_mao_obra_encargos_salvar", { p_company_id: companyId, p_dados: dados, p_confirmar: confirmar }, confirmar ? "Padrões salvos — encargos confirmados pelo contador." : "Padrões salvos.")) onClose();
        }}>Salvar</button>
      </div>
    </Janela>
  );
}

function ModalHistorico({ item, onClose }: { item: ItemEquipe; onClose: () => void }) {
  const [linhas, setLinhas] = useState<{ vigencia_inicio: string; vigencia_fim: string | null; salario: number; motivo: string | null; observacao: string | null; conferido: boolean; custo: { custo_mensal: number | null; custo_hora: number | null } }[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    void supabase.rpc("fn_mao_obra_ficha_historico", { p_grupo_id: item.grupo_id }).then(({ data, error }) => { if (error) setErro(erroAmigavel(error, "Não foi possível carregar o histórico.")); else setLinhas((data as typeof linhas) ?? []); });
  }, [item.grupo_id]);
  return (
    <Janela titulo={`Histórico · ${item.nome}`} onClose={onClose} testid="mao-obra-modal-historico">
      {erro && <div className="text-[#791F1F] text-[12.5px]">{erro}</div>}
      {/* 5 colunas não cabem em 390px: a tabela rola dentro do modal em vez de alargar a tela (HB0 · celular) */}
      <div className="overflow-x-auto" data-testid="mao-obra-historico-rolagem">
      <table className="w-full min-w-[520px] text-[12.5px]"><thead><tr className="text-left text-[#3D2314]/60"><th>Vigência<AjudaCampo chave="projetos.mao_obra.hist.vigencia" /></th><th className="text-right">Salário/valor<AjudaCampo chave="projetos.mao_obra.hist.valor" /></th><th className="text-right">Custo mensal<AjudaCampo chave="projetos.mao_obra.hist.mensal" /></th><th className="text-right">Hora<AjudaCampo chave="projetos.mao_obra.hist.hora" /></th><th>Motivo<AjudaCampo chave="projetos.mao_obra.hist.motivo" /></th></tr></thead>
        <tbody>{(linhas ?? []).map((l, i) => (
          <tr key={i} className="border-t border-[#3D2314]/5"><td>{l.vigencia_inicio}{l.vigencia_fim ? ` → ${l.vigencia_fim}` : " → hoje"}</td><td className="text-right">{brl(l.salario)}</td><td className="text-right">{brl(l.custo?.custo_mensal)}</td><td className="text-right">{brl(l.custo?.custo_hora)}</td><td>{l.motivo}{l.conferido ? " · conferido" : ""}{l.observacao ? <span className="block text-[12px] text-[#3D2314]/60" data-testid="historico-observacao">💬 {l.observacao}</span> : null}</td></tr>
        ))}</tbody></table>
      </div>
    </Janela>
  );
}

function ModalEquipe({ companyId, eq, funcoes, pessoas, podeVerIndividual, onClose, onConcluido }: { companyId: string; eq?: EquipeRow; funcoes: Funcao[]; pessoas: ItemEquipe[]; podeVerIndividual: boolean; onClose: () => void; onConcluido: () => void }) {
  type LinhaM = { origem: "pessoa" | "manual"; pessoa_key: string; nome_pessoa: string; funcionario_id: string | null; funcao_sel_id: string; funcao_mao_obra_id: string; funcao_nome: string; custo_hora: string };
  // pessoas reais da empresa (cadastro da aba Equipe); perfis anônimos ficam de fora do seletor (vão no manual)
  const pessoasReais = useMemo(() => pessoas.filter((p) => p.tipo === "pessoa" && p.ativo), [pessoas]);
  const funcCusto = (f: Funcao): number | null => f.custo?.custo_hora ?? f.custo_hora_manual ?? null;
  const [nome, setNome] = useState(eq?.nome ?? "");
  const [descricao, setDescricao] = useState(eq?.descricao ?? "");
  // Carrega o membro JÁ ligado à pessoa: com funcionario_id e pessoa na lista → abre como "pessoa" pré-selecionada;
  // pessoa inativa/fora da lista → fica "manual" (mostra o nome) mas PRESERVA o funcionario_id para não perder o vínculo.
  const [membros, setMembros] = useState<LinhaM[]>(() => (eq?.membros ?? []).map((m) => {
    const pr = m.funcionario_id ? pessoasReais.find((p) => p.funcionario_id === m.funcionario_id) : undefined;
    return {
      origem: pr ? "pessoa" : "manual", pessoa_key: pr?.id ?? "", nome_pessoa: m.nome_pessoa ?? "",
      funcionario_id: m.funcionario_id ?? null,
      funcao_sel_id: funcoes.find((f) => f.nome === m.funcao_nome)?.id ?? "",
      funcao_mao_obra_id: m.funcao_mao_obra_id ?? "", funcao_nome: m.funcao_nome ?? "",
      custo_hora: m.custo_hora != null ? txt(Number(m.custo_hora)) : "",
    };
  }));
  const [efetivo, setEfetivo] = useState(eq?.ajustado && eq.custo_hora_efetivo != null ? txt(Number(eq.custo_hora_efetivo)) : "");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const custos = membros.map((m) => numBR(m.custo_hora)).filter((n) => n > 0);
  const medio = custos.length ? custos.reduce((s, n) => s + n, 0) / custos.length : null;

  const addMembro = () => setMembros((ms) => [...ms, { origem: "pessoa", pessoa_key: "", nome_pessoa: "", funcionario_id: null, funcao_sel_id: "", funcao_mao_obra_id: "", funcao_nome: "", custo_hora: "" }]);
  const removeMembro = (i: number) => setMembros((ms) => ms.filter((_, k) => k !== i));
  const mudar = (i: number, patch: Partial<LinhaM>) => setMembros((ms) => ms.map((m, k) => (k === i ? { ...m, ...patch } : m)));

  // Escolher a PESSOA do cadastro → traz nome, função e custo/hora dela (custo só se o usuário pode ver — LGPD).
  const escolherPessoa = (i: number, key: string) => {
    if (key === "__manual__") { mudar(i, { origem: "manual", pessoa_key: "", nome_pessoa: "", funcionario_id: null }); return; }
    if (key === "") { mudar(i, { origem: "pessoa", pessoa_key: "", nome_pessoa: "", funcionario_id: null }); return; }
    const p = pessoasReais.find((x) => x.id === key);
    if (!p) return;
    const f = funcoes.find((x) => x.id === p.funcao_id);
    const custoPessoa = p.custo?.custo_hora ?? null;
    const custoFunc = f ? funcCusto(f) : null;
    const custo = custoPessoa ?? custoFunc;
    mudar(i, {
      origem: "pessoa", pessoa_key: key, nome_pessoa: p.nome, funcionario_id: p.funcionario_id ?? null,
      funcao_sel_id: f?.id ?? "", funcao_nome: p.funcao ?? f?.nome ?? "", funcao_mao_obra_id: f?.migrada_de ?? "",
      custo_hora: custo != null ? txt(Number(custo)) : membros[i].custo_hora,
    });
  };

  // Escolher/trocar a FUNÇÃO (lista da empresa = aba Funções) → preenche o custo se ainda estiver vazio.
  const escolherFuncao = (i: number, id: string) => {
    const f = funcoes.find((x) => x.id === id);
    if (!f) { mudar(i, { funcao_sel_id: "", funcao_mao_obra_id: "", funcao_nome: "" }); return; }
    const c = funcCusto(f);
    mudar(i, {
      funcao_sel_id: id, funcao_nome: f.nome, funcao_mao_obra_id: f.migrada_de ?? "",
      custo_hora: membros[i].custo_hora.trim() === "" && c != null ? txt(Number(c)) : membros[i].custo_hora,
    });
  };

  async function salvar() {
    if (nome.trim().length < 2) { setErro("Dê um nome à equipe (pelo menos 2 letras)."); return; }
    setSalvando(true); setErro(null);
    // integrante escolhido da lista de pessoas grava o funcionario_id (a viagem por equipe puxa as pessoas certas)
    // envia o funcionario_id SEMPRE que o membro o tiver (carregado, inativo ou escolhido) — nunca gated só por "pessoa",
    // senão o salvar apaga o vínculo de quem já estava ligado (regressão GRAVE da revisão #7248).
    const p_membros = membros.filter((m) => numBR(m.custo_hora) > 0).map((m, i) => ({ nome_pessoa: m.nome_pessoa.trim() || null, funcionario_id: m.funcionario_id ?? null, funcao_mao_obra_id: m.funcao_mao_obra_id || null, funcao_nome: m.funcao_nome.trim() || null, custo_hora: numBR(m.custo_hora), ordem: i }));
    const salvarRes = await supabase.rpc("fn_projetos_equipe_salvar", { p_company_id: companyId, p_equipe: { nome: nome.trim(), descricao: descricao.trim() || null }, p_membros, p_id: eq?.id ?? null });
    if (salvarRes.error || (salvarRes.data as { ok?: boolean } | null)?.ok === false) {
      setErro(salvarRes.error ? erroAmigavel(salvarRes.error, "Não foi possível salvar a equipe.") : codigoAmigavel((salvarRes.data as { erro?: string }).erro, "Não foi possível salvar a equipe.")); setSalvando(false); return;
    }
    const id = (salvarRes.data as { id?: string } | null)?.id ?? eq?.id;
    if (id) {
      const custo = efetivo.trim() === "" ? null : numBR(efetivo);
      const setRes = await supabase.rpc("fn_projetos_equipe_set_custo_efetivo", { p_company_id: companyId, p_id: id, p_custo: custo });
      if (setRes.error || (setRes.data as { ok?: boolean } | null)?.ok === false) {
        setErro(setRes.error ? erroAmigavel(setRes.error, "Equipe salva, mas não foi possível ajustar o custo efetivo.") : codigoAmigavel((setRes.data as { erro?: string }).erro, "Equipe salva, mas não foi possível ajustar o custo efetivo.")); setSalvando(false); return;
      }
    }
    setSalvando(false); onConcluido(); onClose();
  }

  return (
    <Janela titulo={eq ? `Editar equipe · ${eq.nome}` : "Nova equipe"} onClose={onClose} testid="mao-obra-modal-equipe">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Campo ajuda="projetos.mao_obra.equipes.nome" rotulo="Nome da equipe"><input className={inp} value={nome} onChange={(e) => setNome(e.target.value)} data-testid="equipe-nome" placeholder="Equipe Lapa" /></Campo>
        <Campo ajuda="projetos.mao_obra.equipes.descricao" rotulo="Descrição (opcional)"><input className={inp} value={descricao} onChange={(e) => setDescricao(e.target.value)} data-testid="equipe-descricao" placeholder="Acabamento e gesso · turno da manhã" /></Campo>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[12.5px] font-medium flex items-center">Pessoas da equipe<AjudaCampo chave="projetos.mao_obra.equipes.membro_pessoa" /></span>
          <button className={btnSec} data-testid="equipe-add-membro" onClick={addMembro}><UserPlus size={14} /> Adicionar pessoa</button>
        </div>
        {membros.length === 0 && <p className="text-[12px] text-[#3D2314]/55">Escolha a pessoa do cadastro (traz a função e o custo/hora dela) ou use “Digitar manual” para alguém fora do cadastro.</p>}
        {!podeVerIndividual && membros.length > 0 && <p className="text-[12px] text-[#3D2314]/60 flex items-center gap-1"><Lock size={11} /> Você não vê o custo individual das pessoas (LGPD): o custo vem da função ou você digita.</p>}
        <div className="space-y-2" data-testid="equipe-membros">
          {membros.map((m, i) => (
            <div key={i} className="grid grid-cols-1 sm:grid-cols-[1.2fr_1fr_120px_auto] gap-2 items-end border border-[#3D2314]/10 rounded-md p-2" data-testid="equipe-membro-linha">
              <label className="flex flex-col gap-1 text-[12px]"><span className="text-[#3D2314]/70 flex items-center">Pessoa<AjudaCampo chave="projetos.mao_obra.equipes.membro_pessoa" /></span>
                <select className={inp} value={m.origem === "manual" ? "__manual__" : m.pessoa_key} onChange={(e) => escolherPessoa(i, e.target.value)} data-testid="equipe-membro-pessoa">
                  <option value="">— selecione a pessoa —</option>
                  {pessoasReais.map((p) => <option key={p.id} value={p.id}>{p.nome}{p.funcao ? ` · ${p.funcao}` : ""}</option>)}
                  <option value="__manual__">Digitar manual (fora do cadastro)</option>
                </select>
                {m.origem === "manual" && <span className="mt-1 flex items-center gap-1"><input className={inp + " flex-1"} value={m.nome_pessoa} onChange={(e) => mudar(i, { nome_pessoa: e.target.value })} data-testid="equipe-membro-nome" placeholder="Nome (opcional)" /><AjudaCampo chave="projetos.mao_obra.equipes.membro_nome" /></span>}
              </label>
              <label className="flex flex-col gap-1 text-[12px]"><span className="text-[#3D2314]/70 flex items-center">Função<AjudaCampo chave="projetos.mao_obra.equipes.membro_funcao" /></span>
                <select className={inp} value={m.funcao_sel_id} onChange={(e) => escolherFuncao(i, e.target.value)} data-testid="equipe-membro-funcao">
                  <option value="">— sem função / manual —</option>
                  {funcoes.map((f) => <option key={f.id} value={f.id}>{f.nome}{funcCusto(f) != null ? ` (${brl(funcCusto(f))}/h)` : ""}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[12px]"><span className="text-[#3D2314]/70 flex items-center">Custo/hora<AjudaCampo chave="projetos.mao_obra.equipes.membro_custo" /></span>
                <input className={inp} value={m.custo_hora} onChange={(e) => mudar(i, { custo_hora: e.target.value })} inputMode="decimal" data-testid="equipe-membro-custo" placeholder="32,00" />
              </label>
              <button className="text-[#791F1F] p-2 justify-self-end" title="Remover pessoa" data-testid="equipe-membro-remover" onClick={() => removeMembro(i)}><X size={14} /></button>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-[#3D2314]/10 pt-3 items-end">
        <div className="text-[12.5px]"><span className="flex items-center text-[#3D2314]/70">Custo médio/h (calculado)<AjudaCampo chave="projetos.mao_obra.equipes.custo_medio" /></span><b data-testid="equipe-medio-calc">{medio != null ? brl(medio) : "—"}</b><span className="text-[12px] text-[#3D2314]/55"> · {custos.length} pessoa{custos.length === 1 ? "" : "s"} com custo</span></div>
        <Campo ajuda="projetos.mao_obra.equipes.custo_efetivo" rotulo="Custo efetivo/h (em branco = acompanha o médio)"><input className={inp} value={efetivo} onChange={(e) => setEfetivo(e.target.value)} inputMode="decimal" data-testid="equipe-efetivo" placeholder={medio != null ? txt(Number(medio.toFixed(2))) : "ex.: 35,00"} /></Campo>
      </div>

      {erro && <div className="rounded-md bg-[#F7E1E1] text-[#791F1F] px-3 py-2 text-[12.5px]" data-testid="equipe-erro">{erro}</div>}
      <div className="flex justify-end gap-2">
        <button className={btnSec} onClick={onClose}>Voltar</button>
        <button className={btnPri} data-testid="equipe-salvar" disabled={salvando || nome.trim().length < 2} onClick={() => void salvar()}>{salvando ? "Salvando…" : "Salvar"}</button>
      </div>
    </Janela>
  );
}

// Indústria · RH (contexto "industria"): pessoas do ponto ainda sem ficha de custo. Puxa função sugerida, jornada e
// a sugestão da folha (remuneração + verbas). CPF/remuneração seguem a LGPD (o banco mascara para quem não pode ver).
function PessoasDoPonto({ pessoas, pode, setorFiltro, setSetorFiltro, sel2, setSel2, loteResultado, onLimparLote, onCriarFicha, onCriarLote }: {
  pessoas: PessoasPonto | null; pode: boolean; setorFiltro: string; setSetorFiltro: (s: string) => void;
  sel2: Set<string>; setSel2: (s: Set<string>) => void; loteResultado: { nome: string; ok: boolean; motivo?: string }[] | null; onLimparLote: () => void;
  onCriarFicha: (p: PessoaPonto) => void; onCriarLote: (ps: PessoaPonto[]) => void;
}) {
  const lista = pessoas?.pessoas ?? [];
  const setores = Array.from(new Set(lista.map((p) => p.setor).filter(Boolean))) as string[];
  const visiveis = setorFiltro ? lista.filter((p) => p.setor === setorFiltro) : lista;
  const selecionaveis = visiveis.filter((p) => !p.alerta_folha);   // alerta de folha → só ficha manual, fora do lote
  const selecionadas = selecionaveis.filter((p) => sel2.has(p.funcionario_id));
  const toggle = (id: string) => { const n = new Set(sel2); if (n.has(id)) n.delete(id); else n.add(id); setSel2(n); };
  const toggleTodos = () => setSel2(selecionadas.length === selecionaveis.length && selecionaveis.length > 0 ? new Set() : new Set(selecionaveis.map((p) => p.funcionario_id)));
  const verbasTxt = (p: PessoaPonto) => (p.verbas ?? []).filter((v) => Number(v.valor) > 0).map((v) => `${v.descricao}: ${brl(Number(v.valor))}`).join(" · ");
  return (
    <div className="space-y-3" data-testid="mao-obra-pessoas-ponto">
      {loteResultado && (
        <div className="rounded-md border border-[#3D2314]/15 bg-[#FAF7F2] px-3 py-2 text-[12.5px]" data-testid="mao-obra-lote-resultado">
          <div className="flex items-center justify-between"><b>Fichas em lote: {loteResultado.filter((r) => r.ok).length} criada(s), {loteResultado.filter((r) => !r.ok).length} não criada(s)</b><button className="text-[12px] underline" onClick={onLimparLote}>fechar</button></div>
          {loteResultado.filter((r) => !r.ok).length > 0 && <ul className="mt-1 list-disc pl-5 text-[#791F1F]">{loteResultado.filter((r) => !r.ok).map((r, i) => <li key={i}>{r.nome}: {r.motivo}</li>)}</ul>}
        </div>
      )}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap items-end gap-2">
          <Campo ajuda="projetos.mao_obra.ponto.filtro_setor" rotulo="Setor">
            <select className={inp + " min-w-[180px]"} value={setorFiltro} onChange={(e) => { setSetorFiltro(e.target.value); setSel2(new Set()); }} data-testid="mao-obra-ponto-setor">
              <option value="">Todos os setores</option>
              {setores.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </Campo>
          <span className="text-[12px] text-[#3D2314]/60 pb-2">{visiveis.length} pessoa(s) do ponto sem ficha{selecionadas.length > 0 ? ` · ${selecionadas.length} selecionada(s)` : ""}</span>
        </div>
        {pode && <span className="flex items-center gap-1"><button className={btnPri} disabled={selecionadas.length === 0} data-testid="mao-obra-ponto-criar-lote" onClick={() => onCriarLote(selecionadas)}><UserPlus size={14} /> Criar fichas em lote</button><AjudaCampo chave="projetos.mao_obra.ponto.acao.criar_lote" /></span>}
      </div>
      <div className="overflow-auto max-h-[62vh] rounded-md border border-[#3D2314]/10">
        <table className="w-full text-[12.5px]" data-testid="mao-obra-ponto-tabela">
          <thead className="sticky top-0 z-10 bg-[#FAF7F2]"><tr className="text-left text-[#3D2314]/60 border-b border-[#3D2314]/10">
            {pode && <th className="py-2 px-2"><input type="checkbox" checked={selecionaveis.length > 0 && selecionadas.length === selecionaveis.length} onChange={toggleTodos} data-testid="mao-obra-ponto-todos" aria-label="Selecionar todos" /><AjudaCampo chave="projetos.mao_obra.ponto.sel" /></th>}
            <th className="pr-2">Nome<AjudaCampo chave="projetos.mao_obra.ponto.col_nome" /></th>
            <th className="pr-2">Matrícula<AjudaCampo chave="projetos.mao_obra.ponto.col_matricula" /></th>
            <th className="pr-2">Função no ponto<AjudaCampo chave="projetos.mao_obra.ponto.col_funcao_ponto" /></th>
            <th className="pr-2">Função sugerida<AjudaCampo chave="projetos.mao_obra.ponto.col_funcao_sugerida" /></th>
            <th className="pr-2">Setor<AjudaCampo chave="projetos.mao_obra.ponto.col_setor" /></th>
            <th className="pr-2">Admissão<AjudaCampo chave="projetos.mao_obra.ponto.col_admissao" /></th>
            <th className="pr-2 text-right">Jornada (h/mês)<AjudaCampo chave="projetos.mao_obra.ponto.col_jornada" /></th>
            <th className="pr-2 text-right">Remuneração (folha)<AjudaCampo chave="projetos.mao_obra.ponto.col_remuneracao" /></th>
            <th className="pr-2">Verbas sugeridas<AjudaCampo chave="projetos.mao_obra.ponto.col_verbas" /></th>
            <th></th>
          </tr></thead>
          <tbody>
            {pessoas === null && <tr><td colSpan={11} className="py-6 text-center text-[#3D2314]/60" data-testid="mao-obra-ponto-carregando">Carregando as pessoas do ponto…</td></tr>}
            {pessoas !== null && visiveis.length === 0 && <tr><td colSpan={11} className="py-6 text-center text-[#3D2314]/60" data-testid="mao-obra-ponto-vazia">Ninguém do ponto sem ficha. Traga as funções do ponto e, se faltar gente, importe o ponto primeiro.</td></tr>}
            {visiveis.map((p) => (
              <tr key={p.funcionario_id} className="border-b border-[#3D2314]/5" data-testid={`mao-obra-ponto-linha-${p.funcionario_id}`}>
                {pode && <td className="px-2">{p.alerta_folha ? <span title={p.alerta_folha} className="text-[#8A5A00]" data-testid="mao-obra-ponto-sem-lote"><AlertTriangle size={12} className="inline -mt-0.5" aria-hidden /></span> : <input type="checkbox" checked={sel2.has(p.funcionario_id)} onChange={() => toggle(p.funcionario_id)} data-testid="mao-obra-ponto-sel" aria-label={`Selecionar ${p.nome}`} />}</td>}
                <td className="py-2 pr-2">{p.nome}{p.cpf && <span className="block text-[12px] text-[#3D2314]/50">CPF {p.cpf}</span>}</td>
                <td className="pr-2 tabular-nums">{p.matricula ?? "—"}</td>
                <td className="pr-2">{p.funcao_ponto ?? "—"}</td>
                <td className="pr-2">{p.funcao_sugerida ?? <span className="text-[#8A5A00]" title="Nenhuma função casou pelo nome — traga as funções do ponto ou escolha na ficha.">a escolher</span>}</td>
                <td className="pr-2">{p.setor ?? "—"}</td>
                <td className="pr-2 tabular-nums">{p.admissao ? new Date(p.admissao + "T00:00:00").toLocaleDateString("pt-BR") : "—"}</td>
                <td className="pr-2 text-right tabular-nums">{Number(p.jornada_horas_mes) > 0 ? Number(p.jornada_horas_mes).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) : "—"}</td>
                <td className="pr-2 text-right tabular-nums">{pode ? (p.alerta_folha ? <span className="text-[12px] text-[#8A5A00] font-normal" data-testid="mao-obra-ponto-alerta-folha">{p.alerta_folha}</span> : Number(p.remuneracao) > 0 ? <>{brl(Number(p.remuneracao))}{p.folha_competencia && <span className="block text-[12px] text-[#3D2314]/50">folha {compMMAAAA(p.folha_competencia)}</span>}</> : "—") : <Lock size={12} className="inline" />}</td>
                <td className="pr-2 text-[12px] max-w-[220px]">{pode ? (verbasTxt(p) || "—") : <Lock size={12} className="inline" />}</td>
                <td className="text-right whitespace-nowrap">{pode && <><button className="text-[12px] underline text-[#C8941A]" data-testid="mao-obra-ponto-criar-ficha" onClick={() => onCriarFicha(p)}><UserPlus size={12} className="inline" /> Criar ficha</button><AjudaCampo chave="projetos.mao_obra.ponto.acao.criar_ficha" /></>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-[12px] text-[#3D2314]/60">A sugestão vem da última folha de cada pessoa (remuneração + adicionais) e da escala do ponto (jornada). Toda ficha nasce <b>não conferida</b> — confira antes de entrar no custo. “Criar ficha” abre a ficha completa já preenchida; “Criar fichas em lote” salva as selecionadas de uma vez. Quem aparece com <span className="text-[#8A5A00] inline-flex items-center gap-1"><AlertTriangle size={11} aria-hidden /> “matrícula da folha com outro nome”</span> fica fora do lote — só ficha manual, para você conferir o salário.</p>
    </div>
  );
}

// Criar várias fichas de uma vez, uma a uma pelo fn_mao_obra_ficha_salvar (pessoa já existe → p_pessoa nulo).
function ModalLote({ companyId, pessoas, onClose, onConcluido }: { companyId: string; pessoas: PessoaPonto[]; onClose: () => void; onConcluido: (res: { nome: string; ok: boolean; motivo?: string }[]) => void }) {
  const [rodando, setRodando] = useState(false);
  const [feitos, setFeitos] = useState(0);
  async function rodar() {
    setRodando(true);
    const res: { nome: string; ok: boolean; motivo?: string }[] = [];
    for (const p of pessoas) {
      if (!componentesDaFolha(p).length) { res.push({ nome: p.nome, ok: false, motivo: "sem remuneração na folha — crie a ficha manualmente" }); setFeitos((n) => n + 1); continue; }
      const { data, error } = await supabase.rpc("fn_mao_obra_ficha_salvar", { p_company_id: companyId, p_ficha: corpoFichaPessoaPonto(p), p_pessoa: null });
      if (error) res.push({ nome: p.nome, ok: false, motivo: erroAmigavel(error, "erro ao salvar") });
      else if ((data as { ok?: boolean; erro?: string } | null)?.ok === false) res.push({ nome: p.nome, ok: false, motivo: codigoAmigavel((data as { erro?: string }).erro, "não foi possível salvar") });
      else res.push({ nome: p.nome, ok: true });
      setFeitos((n) => n + 1);
    }
    setRodando(false); onConcluido(res);
  }
  return (
    <Janela titulo={`Criar ${pessoas.length} ficha(s) em lote`} onClose={rodando ? () => {} : onClose} testid="mao-obra-modal-lote">
      <p className="text-[12.5px] text-[#3D2314]/70">Cada pessoa ganha uma ficha com vínculo CLT, a jornada do ponto e a sugestão da folha (remuneração + adicionais). Todas nascem <b>não conferidas</b>: confira depois, uma a uma, antes de entrar no custo.</p>
      <ul className="max-h-[40vh] overflow-auto text-[12.5px] rounded-md border border-[#3D2314]/10 divide-y divide-[#3D2314]/5" data-testid="mao-obra-lote-lista">
        {pessoas.map((p) => (
          <li key={p.funcionario_id} className="px-3 py-1.5 flex items-center justify-between"><span>{p.nome}{p.setor ? <span className="text-[#3D2314]/55"> · {p.setor}</span> : null}</span><span className="text-[12px] text-[#3D2314]/60">{Number(p.remuneracao) > 0 ? brl(Number(p.remuneracao)) : "sem folha"}</span></li>
        ))}
      </ul>
      {rodando && <div className="text-[12.5px] text-[#3D2314]/70" role="status" data-testid="mao-obra-lote-progresso">Criando… {feitos}/{pessoas.length}</div>}
      <div className="flex justify-end gap-2">
        <button className={btnSec} onClick={onClose} disabled={rodando}>Voltar</button>
        <button className={btnPri} data-testid="mao-obra-lote-confirmar" disabled={rodando || pessoas.length === 0} onClick={() => void rodar()}>{rodando ? "Criando…" : `Criar ${pessoas.length} ficha(s)`}</button>
      </div>
    </Janela>
  );
}
