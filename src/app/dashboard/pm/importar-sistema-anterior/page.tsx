"use client";
// P&M · Importar jobs do sistema anterior (PM-J, CEO 02/10). 1) escolher a planilha; 2) conferir o mapa das colunas (o sistema
// sugere pelo cabeçalho); 3) prévia: quantos entram pela regra do CEO (últimos 180 dias + em aberto, sem os "em aprovação"
// antigos), quantos ficam de fora e por quê; o banco confere de novo (já existe, cliente e responsável não achados);
// 4) importar. Nada é gravado sem a prévia; rodar de novo não duplica. Todo campo tem o "?".
// RD-106 (CEO 28/11) — Padrão de Tela PS: casco PaginaPremium + kit (FaixaKpi/TabelaPremium/EstadoVazio) e tokens --ps-*
// (padrão de tela no banco). Zero hex cravado, tamanhos de fonte só dos tokens, sem diálogo cru do navegador. As cores de
// STATUS (verde "entram/importados", âmbar "novos/pendências", vermelho de erro) saem do semáforo fixo (--ps-verde/
// --ps-amarelo/--ps-vermelho) via color-mix — nunca marca. Code: aud8claudeps.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import * as XLSX from "xlsx";
import { Upload, FileSpreadsheet, CheckCircle2, AlertTriangle, ArrowLeft, History, Link2, Users, UserCheck, UserPlus, Download, Copy } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { erroAmigavel, codigoAmigavel } from "@/lib/erroAmigavel";
import { useCompanyIds } from "@/lib/useCompanyIds";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { PaginaPremium } from "@/components/comum/PaginaPremium";
import { FaixaKpi } from "@/components/comum/FaixaKpi";
import { TabelaPremium, type ColunaTabela } from "@/components/comum/TabelaPremium";
import { EstadoVazio } from "@/components/comum/EstadosTela";
import { CAMPOS, MOTIVO_TEXTO, adivinharMapa, colunaBriefing, ehCsv, linhasCompletarBriefing, selecionar, textoCsv, type CampoSiga, type Motivo } from "@/lib/pm/importSiga";

type Conferencia = { ok: boolean; erro?: string; mensagem?: string; total: number; novos: number; ja_existem: number; gravados: number;
  clientes_nao_encontrados: string[] | null; responsaveis_nao_encontrados: string[] | null; pecas_nao_encontradas: string[] | null;
  // 3 grupos (Eng. Chefe 04/12): encontrados · duplicados resolvidos pelo principal · realmente não existem
  n_clientes_encontrados?: number; clientes_duplicados?: DuplicadoConf[] | null };
// Passo "Ligar clientes": o nome escrito no sistema anterior → cliente do cadastro, pelo resolvedor canônico
// (fn_pm_importacao_resolver_cliente, PR #7493). Prévia honesta: só mostra quem casa sozinho e quem precisa de você.
type SugestaoCliente = { erp_cliente_id: string | null; agency_cliente_id: string | null; nome: string; score: number };
type MatchCliente = { nome: string | null; ambiguo: boolean; erp_cliente_id?: string | null; agency_cliente_id?: string | null; motivo?: string | null };
type ViaLigacao = "aprendido" | "cnpj" | "nome_exato" | "sugestao" | "sem_match" | "texto_vazio" | "erro";
// Cliente com CADASTRO DUPLICADO (Eng. Chefe 04/12): o banco escolhe sozinho o principal (ligado à agência → contrato
// ativo → tem jobs → o mais antigo) e devolve os candidatos para a pessoa trocar no seletor (RD-98). Nunca vira "sem cliente".
type CandidatoCliente = { erp_cliente_id: string | null; agency_cliente_id: string | null; nome: string; documento: string | null;
  tem_agencia: boolean; contrato_ativo: boolean; jobs: number; ativo: boolean; criado_em: string | null; principal: boolean; motivo: string | null };
type GrupoCliente = "encontrado" | "duplicado" | "nao_existe";
type Ligacao = { nome: string; norm: string; via: ViaLigacao; grupo: GrupoCliente; match: MatchCliente | null; candidatos: CandidatoCliente[]; sugestoes: SugestaoCliente[] };
type DuplicadoConf = { nome: string; escolhido: MatchCliente; trocado: boolean; candidatos: CandidatoCliente[] };
// Escolha feita no seletor de duplicados, por nome normalizado (mesma regra do banco: minúsculas, sem acento, espaços únicos).
type EscolhaCliente = { erp_cliente_id: string | null; agency_cliente_id: string | null };
const normNome = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
const chaveCandidato = (c: { erp_cliente_id: string | null; agency_cliente_id: string | null }) => c.erp_cliente_id ?? `ag:${c.agency_cliente_id}`;
const rotuloCandidato = (c: CandidatoCliente) => {
  const doc = c.documento ? (c.documento.length === 14 ? `CNPJ ${c.documento.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")}` : `CPF/doc ${c.documento}`) : "sem CNPJ";
  const sinais = [c.tem_agencia ? "ligado à agência" : "", c.contrato_ativo ? "contrato ativo" : "", c.jobs > 0 ? `${c.jobs} job(s)` : "", c.ativo ? "" : "inativo"].filter(Boolean);
  const desde = c.criado_em ? `desde ${new Date(c.criado_em).toLocaleDateString("pt-BR")}` : "";
  return [c.nome, doc, ...sinais, desde].filter(Boolean).join(" · ") + (c.principal ? " (principal)" : "");
};
// Passo "Quem é quem": o nome do responsável escrito no sistema anterior → membro da equipe (agency_equipe),
// pelo resolvedor canônico (fn_pm_importacao_resolver_responsavel, PR #7528). Mesma prévia honesta: nada é gravado.
type SugestaoResp = { responsavel_id: string; nome: string; score: number };
type MatchResp = { nome: string | null; ambiguo: boolean };
type LigacaoResp = { nome: string; via: ViaLigacao; match: MatchResp | null; sugestoes: SugestaoResp[] };
type ImportacaoHist = { id: string; importado_em: string; total: number; novos: number; ja_existem: number; gravados: number;
  n_clientes_nao_encontrados: number; n_responsaveis_nao_encontrados: number; importado_por_nome: string | null;
  modo?: "importar" | "completar_briefing"; briefings_preenchidos?: number };
// chamado #14617 · modo "Completar jobs já importados": prévia/gravação de fn_pm_siga_completar_briefing.
type ConfCompletar = { ok: boolean; erro?: string; mensagem?: string; gravou: boolean; linhas_com_briefing: number; vao_ganhar: number;
  ja_tem_briefing: number; sem_job: number; gravados: number; exemplos: { numero: string; titulo: string | null; briefing: string }[] };

// Status pela cor do semáforo fixo (RD-106): nunca cor de marca. Fundo = mistura leve com a superfície; texto = mistura
// com o texto para contraste legível. Zero hex cravado.
const VERDE = "var(--ps-verde)";
const AMBAR = "var(--ps-amarelo)";
const VERMELHO = "var(--ps-vermelho)";
const BG_VERDE = "color-mix(in srgb, var(--ps-verde) 16%, var(--ps-superficie))";
const BG_AMBAR = "color-mix(in srgb, var(--ps-amarelo) 18%, var(--ps-superficie))";
const BG_VERMELHO = "color-mix(in srgb, var(--ps-vermelho) 16%, var(--ps-superficie))";
const TX_VERDE = "color-mix(in srgb, var(--ps-verde), var(--ps-texto) 45%)";
const TX_AMBAR = "color-mix(in srgb, var(--ps-amarelo), var(--ps-texto) 55%)";
const TX_VERMELHO = "color-mix(in srgb, var(--ps-vermelho), var(--ps-texto) 40%)";

const card = "rounded-2xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-4";
const dataHoraBR = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? "—" : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };
const hojeSP = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

export default function ImportarSigaPage() {
  const { selInfo, companyIds } = useCompanyIds();
  const empresa = selInfo.tipo === "empresa" && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null);
  const [arquivo, setArquivo] = useState<string>("");
  const [cab, setCab] = useState<string[]>([]);
  const [linhas, setLinhas] = useState<unknown[][]>([]);
  const [mapa, setMapa] = useState<Partial<Record<CampoSiga, number>>>({});
  const [conf, setConf] = useState<Conferencia | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [feito, setFeito] = useState<number | null>(null);
  const [historico, setHistorico] = useState<ImportacaoHist[]>([]);
  const [ligacoes, setLigacoes] = useState<Ligacao[] | null>(null);
  const [ligando, setLigando] = useState(false);
  const [resps, setResps] = useState<LigacaoResp[] | null>(null);
  const [resolvendoResp, setResolvendoResp] = useState(false);
  const [salvandoLigacao, setSalvandoLigacao] = useState<string | null>(null);
  const [escolhas, setEscolhas] = useState<Record<string, EscolhaCliente>>({});
  const [criando, setCriando] = useState(false);
  const [criadosMsg, setCriadosMsg] = useState<string | null>(null);
  // chamado #14617: importar jobs novos × completar o briefing dos jobs que já existem (casa pelo número)
  const [modo, setModo] = useState<"importar" | "completar">("importar");
  const [confComp, setConfComp] = useState<ConfCompletar | null>(null);

  const carregarHistorico = useCallback(async () => {
    if (!empresa) { setHistorico([]); return; }
    const { data } = await supabase.rpc("fn_pm_siga_importacoes_listar", { p_company_id: empresa, p_limit: 20 });
    const r = data as { ok?: boolean; itens?: ImportacaoHist[] } | null;
    setHistorico(r?.ok && Array.isArray(r.itens) ? r.itens : []);
  }, [empresa]);

  useEffect(() => { void carregarHistorico(); }, [carregarHistorico]);

  // Trocou o cadastro de um duplicado no seletor: se a conferência já foi feita, confere de novo (prévia, nada gravado).
  const [versaoEscolhas, setVersaoEscolhas] = useState(0);
  useEffect(() => { if (versaoEscolhas > 0 && conf && !feito) void chamar(false); }, [versaoEscolhas]); // eslint-disable-line react-hooks/exhaustive-deps

  // Planilha padrão PS (.xlsx) para a agência preencher quando não tem exportação do sistema anterior. As colunas têm os
  // MESMOS rótulos que o mapeador reconhece sozinho (adivinharMapa), então a planilha baixada já volta mapeada. Puro
  // front: monta o arquivo no navegador com a mesma lib de leitura (xlsx), sem rede. Não grava nada.
  function baixarModelo() {
    const cabecalho = CAMPOS.map((c) => c.rotulo);
    // Uma coluna de exemplo por rótulo de CAMPOS, na MESMA ordem (9 colunas:
    // Número do job · Título · Cliente · Responsável · Situação · Prazo · Data de criação · Peça / tipo · Briefing / descrição).
    // As linhas de exemplo têm exatamente cabecalho.length valores, para não sair desalinhado da planilha padrão.
    const exemplos = [
      ["113541A", "Campanha Dia das Mães (05/05) — arte 01", "VivaMais Natural", "Ana", "Não iniciada", "15/05/2026", "02/05/2026", "Post de Rede Social", "Peça para o feed, formato quadrado."],
      ["113542", "Vídeo institucional", "Cliente Exemplo LTDA", "Bruno", "Em produção", "20/05/2026", "03/05/2026", "Vídeo", ""],
    ];
    const wsPauta = XLSX.utils.aoa_to_sheet([cabecalho, ...exemplos]);
    wsPauta["!cols"] = cabecalho.map((h) => ({ wch: Math.max(14, h.length + 2) }));
    const comoPreencher = [
      ["Como preencher a planilha padrão PS"],
      [""],
      ["1. Preencha uma linha por job. Não mude os nomes das colunas da aba \"Pauta de jobs\"."],
      ["2. Número do job e Título são obrigatórios. A letra no fim do número (ex.: 113541A) vira a rodada de ajuste."],
      ["3. A data dentro do título (ex.: \"(05/05)\") é removida sozinha na importação; o título fica limpo."],
      ["4. Entram os jobs dos últimos 180 dias e todos os que estão em aberto. Os \"em aprovação\" parados há mais de 180 dias ficam de fora."],
      ["5. Datas em dd/mm/aaaa. Cliente, Responsável e Peça são ligados ao seu cadastro na própria tela, antes de gravar."],
      [""],
      ["Valores aceitos em Situação (qualquer texto parecido também é entendido):"],
      ["Não iniciada", "nova, aberta, a fazer, fila, backlog"],
      ["Em produção", "em andamento, executando (qualquer outra situação cai aqui)"],
      ["Aguardando", "pendente, parada, em espera"],
      ["Em aprovação", "aprovação do cliente, em revisão do cliente"],
      ["Concluída", "finalizada, entregue, encerrada, fechada"],
      ["Publicado", "veiculado, no ar"],
      ["Cancelado", "cancelada"],
    ];
    const wsAjuda = XLSX.utils.aoa_to_sheet(comoPreencher);
    wsAjuda["!cols"] = [{ wch: 48 }, { wch: 52 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, wsPauta, "Pauta de jobs");
    XLSX.utils.book_append_sheet(wb, wsAjuda, "Como preencher");
    XLSX.writeFile(wb, "planilha-padrao-ps-pauta.xlsx");
  }

  async function ler(f: File) {
    setErro(null); setConf(null); setFeito(null); setLigacoes(null); setResps(null); setEscolhas({}); setCriadosMsg(null); setConfComp(null);
    try {
      // CSV: texto com acentos certos e datas sem conversão (lidas por dataSiga, dd/mm/aaaa); Excel: como está
      const wb = ehCsv(f.name, f.type)
        ? XLSX.read(textoCsv(new Uint8Array(await f.arrayBuffer())), { type: "string", raw: true })
        : XLSX.read(await f.arrayBuffer(), { cellDates: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const m = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" });
      const i = m.findIndex((r) => (r as unknown[]).filter((x) => String(x ?? "").trim()).length >= 2); // pula títulos em cima
      if (i < 0) { setErro("A planilha está vazia."); return; }
      const c = (m[i] as unknown[]).map((x) => String(x ?? "").trim());
      setArquivo(f.name); setCab(c); setLinhas(m.slice(i + 1) as unknown[][]); setMapa(adivinharMapa(c));
    } catch { setErro("Não consegui ler esta planilha. Confira se o arquivo é .xlsx, .xls ou .csv e se não está corrompido ou protegido por senha."); }
  }

  const sel = useMemo(() => (linhas.length ? selecionar(linhas, mapa, hojeSP()) : null), [linhas, mapa]);
  const porMotivo = useMemo(() => {
    const r: Partial<Record<Motivo, number>> = {};
    for (const f of sel?.fora ?? []) r[f.motivo] = (r[f.motivo] ?? 0) + 1;
    return r;
  }, [sel]);
  const faltaObrigatorio = CAMPOS.filter((c) => c.obrigatorio && mapa[c.id] == null);
  // chamado #14617: qual coluna virou o briefing (a prévia mostra) e, no modo completar, só número + briefing
  const colBriefing = colunaBriefing(cab, mapa);
  const comp = useMemo(() => (modo === "completar" && linhas.length ? linhasCompletarBriefing(linhas, mapa) : null), [modo, linhas, mapa]);

  // Nomes de cliente distintos dos jobs que entram (sem repetir, preservando o texto do sistema anterior).
  const clientesDistintos = useMemo(() => {
    const vistos = new Map<string, string>();
    for (const l of sel?.entra ?? []) {
      const c = (l.cliente ?? "").trim();
      if (c && !vistos.has(c.toLowerCase())) vistos.set(c.toLowerCase(), c);
    }
    return [...vistos.values()];
  }, [sel]);

  // Nomes de responsável distintos dos jobs que entram (sem repetir, preservando o texto do sistema anterior).
  const responsaveisDistintos = useMemo(() => {
    const vistos = new Map<string, string>();
    for (const l of sel?.entra ?? []) {
      const r = (l.responsavel ?? "").trim();
      if (r && !vistos.has(r.toLowerCase())) vistos.set(r.toLowerCase(), r);
    }
    return [...vistos.values()];
  }, [sel]);

  // Pergunta ao resolvedor canônico EM LOTE (uma chamada para todos os nomes; o banco normaliza o cadastro uma vez).
  // Prévia: nada é gravado. Devolve cada nome num de 3 grupos: encontrado · duplicado (principal + candidatos) · não existe.
  async function ligarClientes() {
    if (!empresa || !clientesDistintos.length) return;
    setLigando(true); setErro(null);
    const { data, error } = await supabase.rpc("fn_pm_importacao_resolver_clientes_lote", { p_company_id: empresa, p_nomes: clientesDistintos });
    const r = data as { ok?: boolean; erro?: string; mensagem?: string; itens?: Ligacao[] } | null;
    if (error || !r?.ok) {
      setErro(r?.mensagem || (r?.erro ? codigoAmigavel(r.erro, "Não foi possível ligar os clientes.") : erroAmigavel(error, "Não foi possível ligar os clientes.")));
      setLigando(false); return;
    }
    setLigacoes((r.itens ?? []).map((l) => ({ ...l, candidatos: Array.isArray(l.candidatos) ? l.candidatos : [], sugestoes: Array.isArray(l.sugestoes) ? l.sugestoes : [] })));
    setLigando(false);
  }

  // Trocar o cadastro de um cliente duplicado (seletor, RD-98). Só muda a escolha desta prévia; o banco confere que o
  // cadastro é desta empresa. Se a conferência já foi feita, confere de novo para a prévia refletir a troca.
  function trocarDuplicado(nome: string, valor: string, candidatos: CandidatoCliente[]) {
    const c = candidatos.find((x) => chaveCandidato(x) === valor);
    if (!c) return;
    const k = normNome(nome);
    setEscolhas((e) => {
      const n = { ...e };
      if (c.principal) delete n[k]; else n[k] = { erp_cliente_id: c.erp_cliente_id, agency_cliente_id: c.agency_cliente_id };
      return n;
    });
    setVersaoEscolhas((v) => v + 1);
  }

  // "Criar clientes" em lote: só os que REALMENTE não existem no cadastro. Ação explícita da pessoa (fora da prévia).
  // O banco re-confere cada nome e não cria de novo quem já existe.
  async function criarClientes(nomes: string[]) {
    if (!empresa || !nomes.length || criando) return;
    setCriando(true); setErro(null); setCriadosMsg(null);
    const { data, error } = await supabase.rpc("fn_pm_importacao_criar_clientes", { p_company_id: empresa, p_nomes: nomes });
    const r = data as { ok?: boolean; erro?: string; mensagem?: string; n_criados?: number; n_ja_existiam?: number } | null;
    setCriando(false);
    if (error || !r?.ok) { setErro(r?.mensagem || (r?.erro ? codigoAmigavel(r.erro, "Não foi possível criar os clientes.") : erroAmigavel(error, "Não foi possível criar os clientes."))); return; }
    setCriadosMsg(`${r.n_criados ?? 0} cliente(s) criado(s) no cadastro${r.n_ja_existiam ? ` · ${r.n_ja_existiam} já existia(m) e não foi(ram) criado(s) de novo` : ""}. Complete CNPJ e contato depois, no cadastro de clientes.`);
    await ligarClientes();
    if (conf) await chamar(false);
  }

  // Igual ao de clientes, mas para a equipe: pergunta ao resolvedor de responsável, nome por nome (prévia, nada é gravado).
  async function ligarResponsaveis() {
    if (!empresa || !responsaveisDistintos.length) return;
    setResolvendoResp(true); setErro(null); setResps(null);
    const nomes = responsaveisDistintos;
    const out: LigacaoResp[] = new Array(nomes.length);
    let i = 0;
    const worker = async () => {
      while (i < nomes.length) {
        const k = i++; const nome = nomes[k];
        const { data, error } = await supabase.rpc("fn_pm_importacao_resolver_responsavel", { p_company_id: empresa, p_nome: nome });
        const r = data as { ok?: boolean; via?: ViaLigacao; match?: MatchResp | null; sugestoes?: SugestaoResp[] } | null;
        out[k] = (error || !r?.ok)
          ? { nome, via: "erro", match: null, sugestoes: [] }
          : { nome, via: (r.via ?? "sem_match"), match: r.match ?? null, sugestoes: Array.isArray(r.sugestoes) ? r.sugestoes : [] };
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, nomes.length) }, worker));
    setResps(out);
    setResolvendoResp(false);
  }

  // Ligar um cliente pendente a um dos parecidos (escolha da pessoa). Guarda o vínculo aprendido: a próxima
  // importação liga sozinha. O destino é o cliente da AGÊNCIA (agency_clientes); se ainda não existe o espelho,
  // fn_pm_cliente_garantir o cria a partir do cliente do cadastro. Nada do cadastro é alterado (só lemos/criamos o espelho).
  async function escolherCliente(nome: string, s: SugestaoCliente) {
    if (!empresa || salvandoLigacao) return;
    setSalvandoLigacao(nome); setErro(null);
    try {
      let agencyId = s.agency_cliente_id;
      if (!agencyId) {
        if (!s.erp_cliente_id) { setErro("Não consegui preparar este cliente na agência. Tente de novo."); return; }
        const { data, error } = await supabase.rpc("fn_pm_cliente_garantir", { p_company_id: empresa, p_erp_cliente_id: s.erp_cliente_id });
        if (error || !data) { setErro(erroAmigavel(error, "Não consegui preparar este cliente na agência. Tente de novo.")); return; }
        agencyId = data as string;
      }
      const { data, error } = await supabase.rpc("fn_pm_importacao_vinculo_salvar", { p_company_id: empresa, p_tipo: "cliente", p_texto_origem: nome, p_destino_id: agencyId });
      const r = data as { ok?: boolean; erro?: string; detalhe?: string } | null;
      if (error || !r?.ok) { setErro(r?.detalhe || (r?.erro ? codigoAmigavel(r.erro, "Não foi possível ligar o cliente.") : erroAmigavel(error, "Não foi possível ligar o cliente."))); return; }
      setLigacoes((ls) => ls ? ls.map((l) => l.nome === nome ? { ...l, via: "aprendido", grupo: "encontrado", match: { nome: s.nome, ambiguo: false }, candidatos: [], sugestoes: [] } : l) : ls);
    } finally { setSalvandoLigacao(null); }
  }

  async function chamar(gravar: boolean) {
    if (!empresa || !sel) return;
    setOcupado(true); setErro(null);
    const payload = sel.entra.map((l) => {
      const esc = l.cliente ? escolhas[normNome(l.cliente)] : undefined; // troca feita no seletor de duplicados
      return { numero: l.numero, rodada: l.rodada, titulo: l.titulo, cliente: l.cliente, responsavel: l.responsavel,
        situacao: l.situacao, prazo: l.prazo, criacao: l.criacao, peca: l.peca, briefing: l.briefing, fornecedor: l.fornecedor, terceiros: l.terceiros,
        ...(esc ? { cliente_erp_id: esc.erp_cliente_id, cliente_agency_id: esc.agency_cliente_id } : {}) };
    });
    const { data, error } = await supabase.rpc("fn_pm_importar_jobs_siga", { p_company_id: empresa, p_linhas: payload, p_gravar: gravar });
    setOcupado(false);
    const r = data as Conferencia | null;
    if (error || !r?.ok) { setErro(r?.mensagem || (r?.erro ? codigoAmigavel(r.erro, "Não foi possível conferir.") : erroAmigavel(error, "Não foi possível conferir."))); return; }
    setConf(r);
    if (gravar) { setFeito(r.gravados); void carregarHistorico(); }
  }

  // chamado #14617 · completar o briefing dos jobs já importados: prévia (p_gravar=false) e, depois, gravar. O banco só
  // preenche o briefing VAZIO (nunca troca texto existente) e registra quem/quando no job e no histórico.
  async function completar(gravar: boolean) {
    if (!empresa || !comp?.linhas.length) return;
    setOcupado(true); setErro(null);
    const { data, error } = await supabase.rpc("fn_pm_siga_completar_briefing", { p_company_id: empresa, p_linhas: comp.linhas, p_gravar: gravar });
    setOcupado(false);
    const r = data as ConfCompletar | null;
    if (error || !r?.ok) { setErro(r?.mensagem || (r?.erro ? codigoAmigavel(r.erro, "Não foi possível conferir os briefings.") : erroAmigavel(error, "Não foi possível conferir os briefings."))); return; }
    setConfComp(r);
    if (gravar) void carregarHistorico();
  }

  if (!empresa) {
    return (
      <PaginaPremium titulo="Importar jobs do sistema anterior" subtitulo="Traga os jobs da sua agência do sistema anterior, com prévia antes de gravar.">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no seletor do topo para importar os jobs dela." icone={<FileSpreadsheet size={28} strokeWidth={1.75} />} />
      </PaginaPremium>
    );
  }

  const colsHistorico: ColunaTabela<ImportacaoHist>[] = [
    { chave: "quando", titulo: "Quando", ajudaChave: "pm.importacao.historico", render: (h) => dataHoraBR(h.importado_em) },
    { chave: "quem", titulo: "Quem", render: (h) => h.importado_por_nome ?? "—" },
    { chave: "modo", titulo: "O que fez", render: (h) => h.modo === "completar_briefing" ? `Completou ${h.briefings_preenchidos ?? 0} briefing(s)` : "Importou jobs" },
    { chave: "total", titulo: "Linhas", alinhar: "fim", render: (h) => h.total },
    { chave: "novos", titulo: "Novos", alinhar: "fim", render: (h) => h.novos },
    { chave: "ja_existem", titulo: "Já existiam", alinhar: "fim", render: (h) => <span style={{ color: "var(--ps-texto-suave)" }}>{h.ja_existem}</span> },
    { chave: "gravados", titulo: "Importados", alinhar: "fim", render: (h) => <span style={{ fontWeight: 600, color: TX_VERDE }}>{h.gravados}</span> },
    { chave: "pendencias", titulo: "Pendências", render: (h) => {
      const partes = [
        h.n_clientes_nao_encontrados > 0 ? `${h.n_clientes_nao_encontrados} s/ cliente` : "",
        h.n_responsaveis_nao_encontrados > 0 ? `${h.n_responsaveis_nao_encontrados} s/ resp.` : "",
      ].filter(Boolean);
      return <span style={{ color: TX_AMBAR }}>{partes.length ? partes.join(" · ") : "—"}</span>;
    } },
  ];

  // Seletor do cadastro de um cliente duplicado (RD-98): mostra o principal escolhido e deixa trocar.
  const seletorDuplicado = (nome: string, candidatos: CandidatoCliente[]) => {
    const esc = escolhas[normNome(nome)];
    const principal = candidatos.find((c) => c.principal) ?? candidatos[0];
    const valor = esc ? chaveCandidato(esc) : (principal ? chaveCandidato(principal) : "");
    return (
      <span className="inline-flex max-w-full items-center">
        <select className="max-w-full rounded-lg border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-2 py-1 text-[length:var(--ps-fs-xs)]"
          value={valor} aria-label={`Cadastro usado para ${nome}`} data-testid="siga-cliente-duplicado-trocar"
          onChange={(e) => trocarDuplicado(nome, e.target.value, candidatos)}>
          {candidatos.map((c) => <option key={chaveCandidato(c)} value={chaveCandidato(c)}>{rotuloCandidato(c)}</option>)}
        </select>
        <AjudaCampo chave="pm.importacao.clientes_duplicados" />
      </span>
    );
  };
  const botaoCriarClientes = (nomes: string[]) => (
    <span className="inline-flex items-center">
      <button type="button" disabled={criando || !nomes.length} onClick={() => void criarClientes(nomes)} data-testid="siga-clientes-criar"
        className="inline-flex items-center gap-1.5 rounded-xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-1.5 text-[length:var(--ps-fs-xs)] hover:border-[color:var(--ps-destaque)] disabled:opacity-40">
        <UserPlus size={14} className="shrink-0" /> {criando ? "Criando…" : `Criar ${nomes.length} cliente(s)`}
      </button>
      <AjudaCampo chave="pm.importacao.clientes_criar" />
    </span>
  );

  // Prévia em faixa de indicadores (RD-106): entram/fora sempre; já existem/novos aparecem depois de conferir no sistema.
  const kpisPrevia = sel && !faltaObrigatorio.length ? [
    { rotulo: "Entram", ajudaChave: "pm.importacao.previa", valor: <span data-testid="siga-n-entram" style={{ color: VERDE }}>{sel.entra.length}</span> },
    { rotulo: "Ficam de fora", ajudaChave: "pm.importacao.previa", valor: <span data-testid="siga-n-fora">{sel.fora.length}</span> },
    ...(conf ? [
      { rotulo: "Já estão no sistema", ajudaChave: "pm.importacao.previa", valor: <span data-testid="siga-n-existem" style={{ color: "var(--ps-texto-suave)" }}>{conf.ja_existem}</span> },
      { rotulo: "Novos de verdade", ajudaChave: "pm.importacao.previa", valor: <span data-testid="siga-n-novos" style={{ color: AMBAR }}>{conf.novos}</span> },
    ] : []),
  ] : [];

  return (
    <PaginaPremium
      titulo="Importar jobs do sistema anterior"
      subtitulo="Entram os jobs dos últimos 180 dias e todos os que estão em aberto. Os “em aprovação” parados há mais de 180 dias ficam de fora. Nada é gravado antes da prévia."
    >
      <div className="space-y-3" data-testid="importar-siga-page">
        <Link href="/dashboard/pm/pauta" className="inline-flex items-center gap-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)] hover:underline"><ArrowLeft size={13} /> Pauta</Link>

        <section className={card}>
          {/* Não envolver o bloco todo num <label>: o clique na área de envio era repassado ao 1º controle rotulável de
              dentro, o botão "Baixar planilha padrão", e baixava a planilha em vez de abrir o seletor (CEO 03/12). Só a
              área tracejada é <label>, ligada ao <input type="file">. */}
          <div className="block">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="flex items-center text-[length:var(--ps-fs-xs)] font-semibold">1 · Planilha do sistema anterior<AjudaCampo chave="pm.importacao.arquivo" /></span>
              <span className="inline-flex items-center">
                <button type="button" onClick={() => baixarModelo()} data-testid="siga-baixar-modelo"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-1.5 text-[length:var(--ps-fs-xs)] hover:border-[color:var(--ps-destaque)]">
                  <Download size={14} className="shrink-0" /> Baixar planilha padrão
                </button>
                <AjudaCampo chave="pm.importacao.arquivo" />
              </span>
            </div>
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed px-4 py-4 text-[length:var(--ps-fs-sm)]" style={{ borderColor: AMBAR, background: BG_AMBAR }} data-testid="siga-area-arquivo" data-ajuda="pm.importacao.arquivo">
              <Upload size={16} /> {arquivo ? `${arquivo} · ${linhas.length} linha(s)` : "Escolher arquivo (.xlsx, .xls ou .csv)"}
              <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void ler(f); }} data-testid="siga-arquivo" />
            </label>
            <p className="mt-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Não tem exportação do sistema anterior? Baixe a planilha padrão, preencha e envie aqui mesmo.</p>
            {/* chamado #14617: a mesma planilha serve para trazer jobs novos OU para completar o briefing que faltou */}
            <div className="mt-3" role="radiogroup" aria-label="O que fazer com a planilha" data-testid="siga-modo">
              <span className="mb-1 flex items-center text-[length:var(--ps-fs-xs)] font-semibold">O que fazer com a planilha<AjudaCampo chave="pm.importacao.modo" /></span>
              <div className="flex flex-wrap gap-2">
                {([["importar", "Importar jobs novos"], ["completar", "Completar jobs já importados (só o briefing vazio)"]] as const).map(([v, r]) => (
                  <label key={v} data-ajuda="pm.importacao.modo" className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-[length:var(--ps-fs-sm)] ${modo === v ? "border-[color:var(--ps-destaque)] font-medium" : "border-[color:var(--ps-borda)]"}`}>
                    <input type="radio" name="siga-modo" value={v} checked={modo === v} onChange={() => { setModo(v); setConfComp(null); setErro(null); }} data-testid={`siga-modo-${v}`} /> {r}
                  </label>
                ))}
              </div>
            </div>
          </div>
        </section>

        {!!cab.length && (
          <section className={card} data-testid="siga-mapa">
            <div className="mb-2 flex items-center text-[length:var(--ps-fs-xs)] font-semibold">2 · Colunas da planilha<AjudaCampo chave="pm.importacao.mapa" /></div>
            <div className="grid gap-2 sm:grid-cols-3">
              {CAMPOS.map((c) => (
                <label key={c.id} className="block text-[length:var(--ps-fs-xs)]">
                  <span className="mb-0.5 flex items-center text-[color:var(--ps-texto-suave)]">{c.rotulo}{c.obrigatorio ? " *" : ""}<AjudaCampo chave="pm.importacao.mapa" /></span>
                  <select className="w-full rounded-lg border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-2 py-1.5 text-[length:var(--ps-fs-sm)]" value={mapa[c.id] ?? ""} data-testid={`siga-mapa-${c.id}`}
                    onChange={(e) => setMapa((m) => ({ ...m, [c.id]: e.target.value === "" ? undefined : Number(e.target.value) }))}>
                    <option value="">— não tem —</option>
                    {cab.map((h, i) => <option key={i} value={i}>{h || `coluna ${i + 1}`}</option>)}
                  </select>
                </label>
              ))}
            </div>
            {!!faltaObrigatorio.length && <div className="mt-2 text-[length:var(--ps-fs-xs)]" style={{ color: TX_VERMELHO }}>Escolha a coluna de: {faltaObrigatorio.map((c) => c.rotulo).join(", ")}.</div>}
            {/* chamado #14617: deixa claro qual coluna virou o briefing — sem ela, o job entra sem briefing */}
            <div className="mt-2 flex items-start gap-1.5 rounded-xl px-3 py-2 text-[length:var(--ps-fs-xs)]" data-testid="siga-coluna-briefing"
              style={colBriefing ? { background: BG_VERDE, color: TX_VERDE } : { background: BG_AMBAR, color: TX_AMBAR }}>
              {colBriefing ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" />}
              <span className="flex-1">{colBriefing
                ? <>O briefing do job vem da coluna <b>“{colBriefing}”</b>.</>
                : <>Nenhuma coluna virou o briefing. Escolha em <b>Briefing / descrição</b> acima — sem ela, o job entra sem briefing e o designer não sabe o que fazer. Se a planilha não tem essa coluna, exporte de novo a pauta incluindo o briefing.</>}</span>
              <AjudaCampo chave="pm.importacao.coluna_briefing" />
            </div>
          </section>
        )}

        {modo === "importar" && sel && !faltaObrigatorio.length && mapa.cliente != null && !!clientesDistintos.length && (
          <section className={card} data-testid="siga-ligar-clientes">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="flex items-center text-[length:var(--ps-fs-xs)] font-semibold"><Users size={13} className="mr-1.5 text-[color:var(--ps-destaque)]" />Ligar clientes do sistema anterior<AjudaCampo chave="pm.importacao.clientes" /></span>
              <button className="inline-flex items-center gap-1.5 rounded-xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-1.5 text-[length:var(--ps-fs-xs)] disabled:opacity-40" disabled={ligando} onClick={() => void ligarClientes()} data-testid="siga-ligar-rodar">
                <Link2 size={14} /> {ligando ? "Ligando…" : ligacoes ? "Ligar de novo" : "Ligar clientes"}
              </button>
            </div>
            {!ligacoes && !ligando && (
              <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                {clientesDistintos.length} cliente(s) diferente(s) na planilha. Clique em <span className="font-medium">Ligar clientes</span> para ver quais casam sozinhos com o seu cadastro e quais precisam da sua escolha. Nada é gravado nesta prévia.
              </p>
            )}
            {ligacoes && (() => {
              const encontrados = ligacoes.filter((l) => l.grupo === "encontrado");
              const duplicados = ligacoes.filter((l) => l.grupo === "duplicado");
              const naoExistem = ligacoes.filter((l) => l.grupo === "nao_existe");
              const linhaTabela = (l: Ligacao, conteudo: ReactNode) => (
                <tr key={l.nome} className="border-t border-[color:var(--ps-borda)] align-top">
                  <td className="px-2 py-1.5">{l.nome}</td>
                  <td className="px-2 py-1.5">{conteudo}</td>
                </tr>
              );
              const cabecalho = <thead className="bg-[var(--ps-borda)] text-left text-[length:var(--ps-fs-xs)] uppercase tracking-wider text-[color:var(--ps-texto-suave)]"><tr><th className="px-2 py-1.5">No sistema anterior</th><th className="px-2">No seu cadastro</th></tr></thead>;
              return (
                <>
                  <FaixaKpi itens={[
                    { rotulo: "Encontrados", ajudaChave: "pm.importacao.clientes", valor: <span data-testid="siga-clientes-ligados" style={{ color: VERDE }}>{encontrados.length + duplicados.length}</span> },
                    { rotulo: "Duplicados (usamos o principal)", ajudaChave: "pm.importacao.clientes_duplicados", valor: <span data-testid="siga-clientes-duplicados-n" style={{ color: duplicados.length ? AMBAR : "var(--ps-texto-suave)" }}>{duplicados.length}</span> },
                    { rotulo: "Não existem no cadastro", ajudaChave: "pm.importacao.clientes_criar", valor: <span data-testid="siga-clientes-pendentes" style={{ color: naoExistem.length ? AMBAR : "var(--ps-texto-suave)" }}>{naoExistem.length}</span> },
                    { rotulo: "De", ajudaChave: "pm.importacao.clientes", valor: <span data-testid="siga-clientes-total">{ligacoes.length}</span> },
                  ]} />

                  {!!duplicados.length && (
                    <div className="mt-3" data-testid="siga-clientes-duplicados">
                      <div className="mb-1 flex items-center gap-1.5 font-semibold" style={{ color: TX_AMBAR }}>
                        <Copy size={13} className="shrink-0" /> {duplicados.length} cliente(s) com cadastro duplicado — usamos o principal<AjudaCampo chave="pm.importacao.clientes_duplicados" />
                      </div>
                      <div className="overflow-x-auto rounded-xl border border-[color:var(--ps-borda)]">
                        <table className="w-full text-[length:var(--ps-fs-xs)]">{cabecalho}<tbody>
                          {duplicados.map((l) => linhaTabela(l, seletorDuplicado(l.nome, l.candidatos)))}
                        </tbody></table>
                      </div>
                    </div>
                  )}

                  {!!naoExistem.length && (
                    <div className="mt-3" data-testid="siga-clientes-nao-existem">
                      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 font-semibold" style={{ color: TX_AMBAR }}><AlertTriangle size={13} className="shrink-0" /> {naoExistem.length} cliente(s) não existem no seu cadastro</span>
                        {botaoCriarClientes(naoExistem.map((l) => l.nome))}
                      </div>
                      <div className="overflow-x-auto rounded-xl border border-[color:var(--ps-borda)]">
                        <table className="w-full text-[length:var(--ps-fs-xs)]">{cabecalho}<tbody>
                          {naoExistem.map((l) => linhaTabela(l, l.sugestoes.length ? (
                            <div className="flex flex-col gap-1">
                              <span style={{ color: TX_AMBAR }}>Parecidos — se for o mesmo cliente, escolha para ligar:</span>
                              <div className="flex flex-wrap gap-1.5">
                                {l.sugestoes.map((s) => (
                                  <button key={chaveCandidato(s)} type="button" disabled={salvandoLigacao != null}
                                    className="inline-flex items-center gap-1 rounded-lg border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-2 py-1 text-[length:var(--ps-fs-xs)] hover:border-[color:var(--ps-destaque)] disabled:opacity-40"
                                    onClick={() => void escolherCliente(l.nome, s)} data-testid="siga-cliente-escolher">
                                    <Link2 size={12} className="shrink-0" /> {s.nome} ({Math.round(s.score * 100)}%)
                                  </button>
                                ))}
                              </div>
                              {salvandoLigacao === l.nome && <span className="text-[color:var(--ps-texto-suave)]">Ligando…</span>}
                            </div>
                          ) : <span className="text-[color:var(--ps-texto-suave)]">Nenhum parecido no cadastro — crie o cliente</span>))}
                        </tbody></table>
                      </div>
                    </div>
                  )}

                  {!!encontrados.length && (
                    <details className="mt-3" data-testid="siga-clientes-encontrados">
                      <summary className="cursor-pointer font-semibold" style={{ color: TX_VERDE }}>{encontrados.length} cliente(s) encontrados no cadastro</summary>
                      <div className="mt-1 overflow-x-auto rounded-xl border border-[color:var(--ps-borda)]">
                        <table className="w-full text-[length:var(--ps-fs-xs)]">{cabecalho}<tbody>
                          {encontrados.map((l) => linhaTabela(l, <span className="flex items-center gap-1.5" style={{ color: TX_VERDE }}><CheckCircle2 size={13} className="shrink-0" /> {l.match?.nome ?? "—"}</span>))}
                        </tbody></table>
                      </div>
                    </details>
                  )}
                  {criadosMsg && <p className="mt-2 text-[length:var(--ps-fs-xs)]" style={{ color: TX_VERDE }} data-testid="siga-clientes-criados">{criadosMsg}</p>}
                </>
              );
            })()}
          </section>
        )}

        {modo === "importar" && sel && !faltaObrigatorio.length && mapa.responsavel != null && !!responsaveisDistintos.length && (
          <section className={card} data-testid="siga-quem-e-quem">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="flex items-center text-[length:var(--ps-fs-xs)] font-semibold"><UserCheck size={13} className="mr-1.5 text-[color:var(--ps-destaque)]" />Quem é quem (responsáveis)<AjudaCampo chave="pm.importacao.responsaveis" /></span>
              <button className="inline-flex items-center gap-1.5 rounded-xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-1.5 text-[length:var(--ps-fs-xs)] disabled:opacity-40" disabled={resolvendoResp} onClick={() => void ligarResponsaveis()} data-testid="siga-resp-rodar">
                <Link2 size={14} /> {resolvendoResp ? "Ligando…" : resps ? "Ligar de novo" : "Ligar responsáveis"}
              </button>
            </div>
            {!resps && !resolvendoResp && (
              <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                {responsaveisDistintos.length} responsável(is) diferente(s) na planilha. Clique em <span className="font-medium">Ligar responsáveis</span> para ver quem casa sozinho com a sua equipe e quem precisa da sua escolha. Nada é gravado nesta prévia.
              </p>
            )}
            {resps && (() => {
              const ligados = resps.filter((l) => l.match != null).length;
              const pendentes = resps.length - ligados;
              return (
                <>
                  <FaixaKpi itens={[
                    { rotulo: "Casam sozinhos", ajudaChave: "pm.importacao.responsaveis", valor: <span data-testid="siga-resp-ligados" style={{ color: VERDE }}>{ligados}</span> },
                    { rotulo: "De", ajudaChave: "pm.importacao.responsaveis", valor: <span data-testid="siga-resp-total">{resps.length}</span> },
                    { rotulo: "Precisam de você", ajudaChave: "pm.importacao.responsaveis", valor: <span data-testid="siga-resp-pendentes" style={{ color: pendentes ? AMBAR : "var(--ps-texto-suave)" }}>{pendentes}</span> },
                  ]} />
                  <div className="mt-3 overflow-x-auto rounded-xl border border-[color:var(--ps-borda)]">
                    <table className="w-full text-[length:var(--ps-fs-xs)]">
                      <thead className="bg-[var(--ps-borda)] text-left text-[length:var(--ps-fs-xs)] uppercase tracking-wider text-[color:var(--ps-texto-suave)]"><tr><th className="px-2 py-1.5">No sistema anterior</th><th className="px-2">Na sua equipe</th></tr></thead>
                      <tbody>
                        {resps.map((l) => (
                          <tr key={l.nome} className="border-t border-[color:var(--ps-borda)] align-top">
                            <td className="px-2 py-1.5">{l.nome}</td>
                            <td className="px-2 py-1.5">
                              {l.match ? (
                                <span className="flex items-center gap-1.5" style={{ color: l.match.ambiguo ? TX_AMBAR : TX_VERDE }}>
                                  <CheckCircle2 size={13} className="shrink-0" /> {l.match.nome ?? "—"}{l.match.ambiguo ? " · há pessoas com o mesmo nome, confira" : ""}
                                </span>
                              ) : l.sugestoes.length ? (
                                <span style={{ color: TX_AMBAR }}>Parecidos: {l.sugestoes.map((s) => `${s.nome} (${Math.round(s.score * 100)}%)`).join(" · ")}</span>
                              ) : (
                                <span className="text-[color:var(--ps-texto-suave)]">Não achei na equipe — o job entra com o nome escrito até você ligar</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {pendentes > 0 && <p className="mt-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">A ligação automática já casa os nomes iguais da sua equipe; os demais ficam com o nome escrito e você liga depois.</p>}
                </>
              );
            })()}
          </section>
        )}

        {modo === "completar" && !!cab.length && (
          <section className={card} data-testid="siga-completar">
            <div className="mb-2 flex items-center text-[length:var(--ps-fs-xs)] font-semibold">3 · Completar o briefing dos jobs que já existem<AjudaCampo chave="pm.importacao.completar" /></div>
            {mapa.numero == null || mapa.briefing == null ? (
              <p className="text-[length:var(--ps-fs-xs)]" style={{ color: TX_VERMELHO }}>Escolha no passo 2 a coluna do <b>Número do job</b> e a do <b>Briefing / descrição</b> — é por elas que o briefing chega ao job certo.</p>
            ) : (
              <>
                <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                  {comp?.linhas.length ?? 0} linha(s) da planilha têm briefing{comp?.semBriefing ? ` · ${comp.semBriefing} sem briefing (ignoradas)` : ""}. Só o briefing VAZIO é preenchido; texto que já existe nunca é trocado.
                </p>
                {confComp && (
                  <div className="mt-2 space-y-1" data-testid="siga-completar-previa">
                    <FaixaKpi itens={[
                      { rotulo: confComp.gravou ? "Ganharam briefing" : "Vão ganhar briefing", ajudaChave: "pm.importacao.completar", valor: <span data-testid="siga-completar-n" style={{ color: VERDE }}>{confComp.gravou ? confComp.gravados : confComp.vao_ganhar}</span> },
                      { rotulo: "Já têm briefing (não muda)", ajudaChave: "pm.importacao.completar", valor: <span data-testid="siga-completar-ja-tem">{confComp.ja_tem_briefing}</span> },
                      { rotulo: "Número não está aqui", ajudaChave: "pm.importacao.completar", valor: <span data-testid="siga-completar-sem-job" style={{ color: "var(--ps-texto-suave)" }}>{confComp.sem_job}</span> },
                    ]} />
                    {!confComp.gravou && !!confComp.exemplos.length && (
                      <ul className="mt-2 space-y-1 text-[length:var(--ps-fs-xs)]" data-testid="siga-completar-exemplos">
                        {confComp.exemplos.map((e) => <li key={e.numero}><b>{e.numero}</b> · {e.titulo ?? "—"} <span className="block text-[color:var(--ps-texto-suave)]">{e.briefing}</span></li>)}
                      </ul>
                    )}
                    {confComp.gravou && <div className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-[length:var(--ps-fs-sm)]" style={{ background: BG_VERDE, color: TX_VERDE }} data-testid="siga-completar-feito"><CheckCircle2 size={16} /> {confComp.gravados} job(s) ganharam o briefing. Ficou registrado no histórico e no próprio job.</div>}
                  </div>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <span className="inline-flex items-center">
                    <button className="rounded-xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-4 py-2 text-[length:var(--ps-fs-sm)] disabled:opacity-40" disabled={ocupado || !comp?.linhas.length} onClick={() => void completar(false)} data-testid="siga-completar-conferir">Conferir quantos ganham briefing</button>
                    <AjudaCampo chave="pm.importacao.conferir" />
                  </span>
                  <span className="inline-flex items-center">
                    <button className="rounded-xl px-4 py-2 text-[length:var(--ps-fs-sm)] font-medium disabled:opacity-40" style={{ background: "var(--ps-estrutura)", color: "var(--ps-contraste, var(--ps-fundo))" }}
                      disabled={ocupado || !confComp || confComp.gravou || !confComp.vao_ganhar} onClick={() => void completar(true)} data-testid="siga-completar-gravar">
                      {confComp && !confComp.gravou ? `Completar ${confComp.vao_ganhar} job(s)` : "Completar"}
                    </button>
                    <AjudaCampo chave="pm.importacao.completar" />
                  </span>
                </div>
              </>
            )}
          </section>
        )}

        {modo === "importar" && sel && !faltaObrigatorio.length && (
          <section className={card} data-testid="siga-previa">
            <div className="mb-2 flex items-center text-[length:var(--ps-fs-xs)] font-semibold">3 · Prévia<AjudaCampo chave="pm.importacao.previa" /></div>
            <FaixaKpi itens={kpisPrevia} />
            {/* chamado #14617: a prévia diz de onde vem o briefing e quantos jobs chegam COM ele */}
            <p className="mt-2 flex items-center text-[length:var(--ps-fs-xs)]" data-testid="siga-previa-briefing" style={{ color: colBriefing ? "var(--ps-texto-suave)" : TX_AMBAR }}>
              {colBriefing
                ? `Briefing: coluna “${colBriefing}” · ${sel.entra.filter((l) => !!l.briefing).length} de ${sel.entra.length} job(s) chegam com briefing.`
                : `Briefing: nenhuma coluna escolhida — os ${sel.entra.length} job(s) entram sem briefing.`}
              <AjudaCampo chave="pm.importacao.coluna_briefing" />
            </p>
            {!!sel.fora.length && (
              <div className="mt-2" data-testid="siga-fora-detalhe">
                <ul className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                  {(Object.entries(porMotivo) as [Motivo, number][]).map(([m, n]) => <li key={m}>· {n} {MOTIVO_TEXTO[m]}</li>)}
                </ul>
                <div className="mt-2 overflow-x-auto rounded-xl border border-[color:var(--ps-borda)]">
                  <table className="w-full text-[length:var(--ps-fs-xs)]">
                    <thead className="bg-[var(--ps-borda)] text-left text-[length:var(--ps-fs-xs)] uppercase tracking-wider text-[color:var(--ps-texto-suave)]"><tr><th className="px-2 py-1.5">Linha</th><th className="px-2">Nº do job</th><th className="px-2">Por que ficou de fora</th></tr></thead>
                    <tbody>
                      {sel.fora.slice(0, 12).map((f) => (
                        <tr key={f.linha} className="border-t border-[color:var(--ps-borda)]" style={{ color: TX_AMBAR }}><td className="px-2 py-1">{f.linha}</td><td className="px-2">{f.numero ?? "—"}</td><td className="px-2">{MOTIVO_TEXTO[f.motivo]}</td></tr>
                      ))}
                    </tbody>
                  </table>
                  {sel.fora.length > 12 && <div className="px-2 py-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">… e mais {sel.fora.length - 12} linha(s) fora</div>}
                </div>
              </div>
            )}
            <div className="mt-3 overflow-x-auto rounded-xl border border-[color:var(--ps-borda)]">
              <table className="w-full text-[length:var(--ps-fs-xs)]">
                <thead className="bg-[var(--ps-borda)] text-left text-[length:var(--ps-fs-xs)] uppercase tracking-wider text-[color:var(--ps-texto-suave)]"><tr><th className="px-2 py-1.5">Nº</th><th className="px-2">Título</th><th className="px-2">Cliente</th><th className="px-2">Responsável</th><th className="px-2">Situação</th><th className="px-2">Prazo</th><th className="px-2">Fornecedor</th><th className="px-2">Terceiros</th></tr></thead>
                <tbody>
                  {sel.entra.slice(0, 12).map((l) => (
                    <tr key={l.numero} className="border-t border-[color:var(--ps-borda)]"><td className="px-2 py-1">{l.numero}{l.rodada ? String.fromCharCode(64 + Math.min(l.rodada, 26)) : ""}</td><td className="px-2">{l.titulo}</td><td className="px-2">{l.cliente ?? "—"}</td><td className="px-2">{l.responsavel ?? "—"}</td><td className="px-2">{l.situacao_original ?? "—"}</td><td className="px-2">{l.prazo?.split("-").reverse().join("/") ?? "—"}</td><td className="px-2 text-[color:var(--ps-texto-suave)]">{l.fornecedor ?? "—"}</td><td className="px-2 text-[color:var(--ps-texto-suave)]">{l.terceiros ?? "—"}</td></tr>
                  ))}
                </tbody>
              </table>
              {sel.entra.length > 12 && <div className="px-2 py-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">… e mais {sel.entra.length - 12}</div>}
            </div>
            {conf && (
              <div className="mt-3 space-y-1 text-[length:var(--ps-fs-xs)]" data-testid="siga-conferencia">
                {(conf.n_clientes_encontrados ?? 0) > 0 && <div className="flex gap-1.5" style={{ color: TX_VERDE }} data-testid="siga-conf-clientes-encontrados"><CheckCircle2 size={14} className="mt-0.5 shrink-0" /> {conf.n_clientes_encontrados} cliente(s) encontrados no cadastro</div>}
                {!!conf.clientes_duplicados?.length && (
                  <div style={{ color: TX_AMBAR }} data-testid="siga-conf-clientes-duplicados">
                    <div className="flex items-center gap-1.5"><Copy size={14} className="shrink-0" /> {conf.clientes_duplicados.length} cliente(s) com cadastro duplicado — usamos o principal<AjudaCampo chave="pm.importacao.clientes_duplicados" /></div>
                    <ul className="ml-5 mt-1 space-y-1">
                      {conf.clientes_duplicados.map((d) => (
                        <li key={d.nome} className="flex flex-wrap items-center gap-1.5"><span className="font-medium">{d.nome}</span> → {seletorDuplicado(d.nome, d.candidatos)}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {!!conf.clientes_nao_encontrados?.length && (
                  <div className="flex flex-wrap items-center gap-1.5" style={{ color: TX_AMBAR }} data-testid="siga-conf-clientes-nao-existem">
                    <AlertTriangle size={14} className="shrink-0" /> {conf.clientes_nao_encontrados.length} cliente(s) não existem no cadastro (o job entra sem cliente até você criar ou ligar): {conf.clientes_nao_encontrados.join(", ")}
                    {botaoCriarClientes(conf.clientes_nao_encontrados)}
                  </div>
                )}
                {!!conf.responsaveis_nao_encontrados?.length && <div className="flex gap-1.5" style={{ color: TX_AMBAR }}><AlertTriangle size={14} className="mt-0.5 shrink-0" /> Responsáveis sem usuário (fica o nome escrito): {conf.responsaveis_nao_encontrados.join(", ")}</div>}
                {!!conf.pecas_nao_encontradas?.length && <div className="flex gap-1.5 text-[color:var(--ps-texto-suave)]">Peças fora do catálogo (fica o texto): {conf.pecas_nao_encontradas.join(", ")}</div>}
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="inline-flex items-center">
                <button className="rounded-xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-4 py-2 text-[length:var(--ps-fs-sm)] disabled:opacity-40" disabled={ocupado || !sel.entra.length} onClick={() => void chamar(false)} data-testid="siga-conferir">Conferir no sistema</button>
                <AjudaCampo chave="pm.importacao.conferir" />
              </span>
              <span className="inline-flex items-center">
                <button className="rounded-xl px-4 py-2 text-[length:var(--ps-fs-sm)] font-medium disabled:opacity-40" style={{ background: "var(--ps-estrutura)", color: "var(--ps-contraste, var(--ps-fundo))" }} disabled={ocupado || !conf || !conf.novos || feito != null} onClick={() => void chamar(true)} data-testid="siga-importar">
                  {conf ? `Importar ${conf.novos} job(s)` : "Importar"}
                </button>
                <AjudaCampo chave="pm.importacao.importar" />
              </span>
            </div>
          </section>
        )}

        {erro && <div className="rounded-xl px-3 py-2 text-[length:var(--ps-fs-xs)]" style={{ background: BG_VERMELHO, color: TX_VERMELHO }} data-testid="siga-erro">{erro}</div>}
        {feito != null && (
          <div className="flex items-center justify-between gap-2 rounded-xl px-4 py-3 text-[length:var(--ps-fs-sm)]" style={{ background: BG_VERDE, color: TX_VERDE }} data-testid="siga-feito">
            <span className="flex items-center gap-1.5"><CheckCircle2 size={16} /> {feito} job(s) importado(s) do sistema anterior.</span>
            <Link href="/dashboard/pm/pauta" className="font-semibold underline">Abrir a Pauta</Link>
          </div>
        )}

        <section data-testid="siga-historico">
          <div className="mb-2 flex items-center text-[length:var(--ps-fs-xs)] font-semibold"><History size={13} className="mr-1.5 text-[color:var(--ps-destaque)]" />Histórico de importações<AjudaCampo chave="pm.importacao.historico" /></div>
          <TabelaPremium
            colunas={colsHistorico}
            linhas={historico}
            chaveLinha={(h) => h.id}
            vazio={<EstadoVazio titulo="Nenhuma importação ainda" descricao="Quando você importar uma planilha, o registro de cada importação aparece aqui." icone={<History size={28} strokeWidth={1.75} />} />}
          />
        </section>
      </div>
    </PaginaPremium>
  );
}
