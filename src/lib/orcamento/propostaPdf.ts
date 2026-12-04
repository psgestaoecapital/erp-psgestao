// Orçamento — PDF da proposta (Eng. Chefe 04/12, FC Pisos e Tryo reclamaram).
// Função PURA (sem banco, sem rede): recebe o orçamento, os itens, a empresa e os logos já embutíveis e devolve os
// bytes do PDF. A rota /api/orcamento/[hash]/pdf só busca os dados e chama esta função; o gate e a prova chamam
// direto, com o orçamento-espelho do caso real.
//
// Regras:
//  1) NADA de corte por número fixo de caracteres: todo texto quebra pela LARGURA real da fonte
//     (font.widthOfTextAtSize) dentro da coluna. Altura da linha da tabela = nº de linhas da célula mais alta.
//     Quebra de página por linha INTEIRA, repetindo o cabeçalho da tabela.
//  2) Mesmo conteúdo do link público, nesta ordem: Apresentação (texto_proposta) · itens (com a observação do item)
//     · Subtotal / Desconto (percentual e valor) / Acréscimo / Frete / TOTAL · Condições comerciais · Observações.
//  3) Números alinhados à direita; quantidade em pt-BR (1.500).
//  4) RD-100: nenhum nome de sistema de terceiro no documento.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";

export type OrcPdf = {
  numero?: string | null;
  versao?: number | null;
  cliente_nome?: string | null;
  cliente_cnpj?: string | null;
  data_emissao?: string | null;
  data_validade?: string | null;
  vendedor_nome?: string | null;
  texto_proposta?: string | null;
  observacoes?: string | null;
  condicao_pagamento?: string | null;
  forma_pagamento?: string | null;
  prazo_entrega_dias?: number | null;
  frete_tipo?: string | null;
  frete_valor?: number | null;
  subtotal?: number | null;
  desconto_percentual?: number | null;
  desconto_valor?: number | null;
  acrescimo_valor?: number | null;
  total?: number | null;
  valor_total?: number | null;
  gestora_nome?: string | null;
  cliente_logo_url?: string | null;
  gestora_logo_url?: string | null;
};
export type ItemPdf = {
  produto_nome?: string | null;
  servico_descricao?: string | null;
  produto_descricao?: string | null;
  produto_codigo?: string | null;
  observacoes?: string | null;
  quantidade?: number | null;
  unidade?: string | null;
  preco_unitario?: number | null;
  desconto_percentual?: number | null;
  subtotal?: number | null;
};
export type EmpresaPdf = { razao_social?: string | null; nome_fantasia?: string | null; cnpj?: string | null };
/** Logos já baixados (bytes + tipo). A rota baixa; a prova pode passar vazio. */
export type LogoBytes = { bytes: Uint8Array; tipo: "png" | "jpg" | "?" } | null;

const num = (v: unknown) => Number(v) || 0;
export const fmtBRL = (n: unknown) => num(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const fmtQtd = (n: unknown) => num(n).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const fmtPct = (n: unknown) => num(n).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
const fmtData = (v?: string | null) => {
  if (!v) return "";
  const d = new Date(v.length <= 10 ? v + "T00:00:00" : v);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("pt-BR");
};
const fmtDoc = (v?: string | null) => {
  const c = (v || "").replace(/\D/g, "");
  if (c.length === 14) return c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  if (c.length === 11) return c.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  return v || "";
};

/** Conta da proposta — a MESMA da tela do orçamento (subtotal − % − valor + acréscimo + frete). */
export function contaProposta(orc: OrcPdf) {
  const subtotal = num(orc.subtotal);
  const pct = num(orc.desconto_percentual);
  const descPct = Math.round(subtotal * pct) / 100;
  const descValor = num(orc.desconto_valor);
  const acrescimo = num(orc.acrescimo_valor);
  const frete = num(orc.frete_valor);
  const calculado = Math.max(subtotal - descPct - descValor + acrescimo + frete, 0);
  const total = orc.total ?? orc.valor_total ?? calculado;
  return { subtotal, pct, descPct, descValor, acrescimo, frete, total: num(total), calculado };
}

// A fonte padrão do PDF (WinAnsi) não codifica todo caractere Unicode: troca os comuns e descarta o resto,
// em vez de derrubar a geração do arquivo.
const TROCAS: Record<string, string> = {
  "\t": "    ", "\u00A0": " ", "\u2009": " ", "\u200B": "", "\u2265": ">=", "\u2264": "<=", "\u2192": "->", "\u2190": "<-",
  "\u2713": "v", "\u2714": "v",
};
function seguro(font: PDFFont, s: string, cache: Map<string, boolean>): string {
  let out = "";
  for (const ch of s.replace(/\r/g, "")) {
    if (ch === "\n") { out += ch; continue; } // a quebra de parágrafo é tratada por quebrarPorLargura
    const t = TROCAS[ch] ?? ch;
    if (t !== ch) { out += t; continue; }
    let ok = cache.get(ch);
    if (ok === undefined) {
      try { font.encodeText(ch); ok = true; } catch { ok = false; }
      cache.set(ch, ok);
    }
    if (ok) out += ch;
  }
  return out;
}

/** Quebra o texto em linhas que cabem em `largura`, pela largura REAL da fonte. Respeita \n; palavra maior
 *  que a coluna é partida por caractere. Nunca corta conteúdo. */
export function quebrarPorLargura(texto: string, font: PDFFont, size: number, largura: number): string[] {
  const linhas: string[] = [];
  const w = (s: string) => font.widthOfTextAtSize(s, size);
  for (const paragrafo of (texto ?? "").split("\n")) {
    const palavras = paragrafo.split(" ").filter(Boolean);
    if (palavras.length === 0) { linhas.push(""); continue; }
    let atual = "";
    for (let palavra of palavras) {
      const tentativa = atual ? atual + " " + palavra : palavra;
      if (w(tentativa) <= largura) { atual = tentativa; continue; }
      if (atual) { linhas.push(atual); atual = ""; }
      // palavra sozinha maior que a coluna → parte por caractere
      while (w(palavra) > largura) {
        let i = 1;
        while (i < palavra.length && w(palavra.slice(0, i + 1)) <= largura) i++;
        linhas.push(palavra.slice(0, i));
        palavra = palavra.slice(i);
      }
      atual = palavra;
    }
    linhas.push(atual);
  }
  return linhas;
}

export async function gerarPropostaPdf(args: {
  orc: OrcPdf;
  itens: ItemPdf[];
  empresa: EmpresaPdf | null;
  logos?: { prestadora?: LogoBytes; gestora?: LogoBytes; cliente?: LogoBytes };
}): Promise<Uint8Array> {
  const { orc, itens, empresa } = args;
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Proposta ${orc.numero || ""}`.trim());
  pdf.setProducer("PS Gestão e Capital");
  pdf.setCreator("PS Gestão e Capital");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ital = await pdf.embedFont(StandardFonts.HelveticaOblique);
  const cache = new Map<string, boolean>();
  const S = (s: unknown) => seguro(font, String(s ?? ""), cache);

  const ESP = rgb(0.24, 0.14, 0.08), CINZA = rgb(0.42, 0.36, 0.31), LINHA = rgb(0.88, 0.85, 0.80);
  const DOURADO = rgb(0.78, 0.58, 0.10), FUNDO = rgb(0.94, 0.925, 0.89), VERDE = rgb(0.09, 0.50, 0.24);
  const PW = 595, PH = 842, M = 40, R = PW - M, LARG = R - M;
  const RODAPE = M + 18; // abaixo disso nada de conteúdo

  let page: PDFPage = pdf.addPage([PW, PH]);
  let y = PH - M;
  const txt = (s: string, x: number, yy: number, size = 10, f: PDFFont = font, color = ESP) =>
    page.drawText(S(s), { x, y: yy, size, font: f, color });
  const txtDir = (s: string, xDir: number, yy: number, size = 10, f: PDFFont = font, color = ESP) => {
    const t = S(s); page.drawText(t, { x: xDir - f.widthOfTextAtSize(t, size), y: yy, size, font: f, color });
  };
  const novaPagina = () => { page = pdf.addPage([PW, PH]); y = PH - M; };
  const garantir = (altura: number) => { if (y - altura < RODAPE) { novaPagina(); return true; } return false; };

  // ── Cabeçalho: até 3 logos (prestadora, gestão da obra, cliente) ─────────────────────────────
  const embed = async (l: LogoBytes | undefined): Promise<PDFImage | null> => {
    if (!l) return null;
    try {
      if (l.tipo === "png") return await pdf.embedPng(l.bytes);
      if (l.tipo === "jpg") return await pdf.embedJpg(l.bytes);
      try { return await pdf.embedPng(l.bytes); } catch { return await pdf.embedJpg(l.bytes); }
    } catch { return null; }
  };
  const nomeEmpresa = empresa?.nome_fantasia || empresa?.razao_social || "Prestadora";
  const partes = [
    { nome: nomeEmpresa, logo: args.logos?.prestadora, papel: "PRESTADORA" },
    { nome: orc.gestora_nome || "", logo: args.logos?.gestora, papel: "GESTÃO DA OBRA" },
    { nome: orc.cliente_nome || "", logo: args.logos?.cliente, papel: "CLIENTE" },
  ].filter((p) => p.logo || p.nome);
  const larguraParte = LARG / 3;
  let lx = M;
  for (const p of partes) {
    const img = await embed(p.logo);
    if (img) {
      const h = 34, w = Math.min(larguraParte - 12, (img.width / img.height) * h);
      page.drawImage(img, { x: lx, y: y - h, width: w, height: h });
    } else {
      const ls = quebrarPorLargura(S(p.nome), bold, 11, larguraParte - 12).slice(0, 2);
      ls.forEach((l, i) => page.drawText(l, { x: lx, y: y - 14 - i * 13, size: 11, font: bold, color: ESP }));
    }
    txt(p.papel, lx, y - 46, 7, font, CINZA);
    lx += larguraParte;
  }
  y -= 58;
  page.drawLine({ start: { x: M, y }, end: { x: R, y }, thickness: 1, color: LINHA });
  y -= 24;

  txt(`Proposta ${orc.numero || ""}${num(orc.versao) > 1 ? ` · versão ${orc.versao}` : ""}`, M, y, 16, bold);
  if (empresa?.cnpj) txtDir(`${nomeEmpresa} · CNPJ ${fmtDoc(empresa.cnpj)}`, R, y + 2, 8, font, CINZA);
  y -= 20;
  const meta: string[] = [];
  if (orc.cliente_nome) meta.push(`Cliente: ${orc.cliente_nome}${orc.cliente_cnpj ? ` (${fmtDoc(orc.cliente_cnpj)})` : ""}`);
  if (orc.data_emissao) meta.push(`Emissão: ${fmtData(orc.data_emissao)}`);
  if (orc.data_validade) meta.push(`Válida até: ${fmtData(orc.data_validade)}`);
  if (orc.vendedor_nome) meta.push(`Vendedor: ${orc.vendedor_nome}`);
  for (const l of quebrarPorLargura(S(meta.join("   ·   ")), font, 9, LARG)) { txt(l, M, y, 9, font, CINZA); y -= 12; }
  y -= 10;

  // ── Blocos de texto longo (Apresentação / Observações) ──────────────────────────────────────
  const blocoTexto = (titulo: string, texto: string) => {
    const size = 9.5, lh = 13, pad = 10;
    const linhas = quebrarPorLargura(S(texto.trim()), font, size, LARG - 2 * pad - 4);
    garantir(16 + lh * Math.min(linhas.length, 3) + 2 * pad);
    txt(titulo.toUpperCase(), M, y, 8, bold, DOURADO); y -= 8;
    let i = 0;
    while (i < linhas.length) {
      // o que cabe nesta página (por linha inteira)
      const cabem = Math.max(1, Math.floor((y - RODAPE - 2 * pad) / lh));
      const fatia = linhas.slice(i, i + cabem);
      const h = fatia.length * lh + 2 * pad - 3;
      page.drawRectangle({ x: M, y: y - h, width: LARG, height: h, color: FUNDO });
      page.drawRectangle({ x: M, y: y - h, width: 3, height: h, color: DOURADO });
      let yy = y - pad - size + 1;
      for (const l of fatia) { page.drawText(l, { x: M + pad + 4, y: yy, size, font, color: ESP }); yy -= lh; }
      y -= h + 16;
      i += fatia.length;
      if (i < linhas.length) novaPagina();
    }
  };

  if ((orc.texto_proposta || "").trim()) blocoTexto("Apresentação", orc.texto_proposta || "");

  // ── Tabela de itens ─────────────────────────────────────────────────────────────────────────
  // colunas: # | Descrição (quebra por largura) | Qtd (dir.) | Un | Preço (dir.) | Subtotal (dir.)
  const col = { n: M, desc: M + 18, descW: 262 - 18, qtdR: M + 318, un: M + 326, preR: M + 430, subR: R };
  const SZ = 8.5, LH = 11;
  const cabecalhoTabela = () => {
    page.drawRectangle({ x: M, y: y - 6, width: LARG, height: 18, color: FUNDO });
    txt("#", col.n + 2, y, 7.5, bold, CINZA);
    txt("DESCRIÇÃO", col.desc, y, 7.5, bold, CINZA);
    txtDir("QTD", col.qtdR, y, 7.5, bold, CINZA);
    txt("UN", col.un, y, 7.5, bold, CINZA);
    txtDir("PREÇO UNIT.", col.preR, y, 7.5, bold, CINZA);
    txtDir("SUBTOTAL", col.subR, y, 7.5, bold, CINZA);
    y -= 20;
  };
  txt("ITENS DA PROPOSTA", M, y, 8, bold, DOURADO); y -= 16;
  cabecalhoTabela();
  (itens || []).forEach((it, idx) => {
    const nome = S(it.produto_nome || it.servico_descricao || it.produto_descricao || "Item");
    const linhasNome = quebrarPorLargura(nome, bold, SZ, col.descW);
    const extras: string[] = [];
    if (it.produto_codigo) extras.push(S(`Cód. ${it.produto_codigo}`));
    const linhasCod = extras.length ? quebrarPorLargura(extras.join(" "), font, 7, col.descW) : [];
    const linhasObs = (it.observacoes || "").trim() ? quebrarPorLargura(S(it.observacoes || ""), ital, 7.5, col.descW) : [];
    const linhasUn = quebrarPorLargura(S(it.unidade || ""), font, SZ, col.preR - 64 - col.un - 4);
    const temDesc = num(it.desconto_percentual) > 0;
    const hDesc = linhasNome.length * LH + linhasCod.length * 9 + linhasObs.length * 10;
    const hNum = Math.max(linhasUn.length * LH, (temDesc ? 2 : 1) * LH);
    const altura = Math.max(hDesc, hNum) + 6;
    if (y - altura < RODAPE) { novaPagina(); cabecalhoTabela(); }
    const topo = y;
    txt(String(idx + 1), col.n + 2, topo, SZ, font, CINZA);
    let yy = topo;
    for (const l of linhasNome) { page.drawText(l, { x: col.desc, y: yy, size: SZ, font: bold, color: ESP }); yy -= LH; }
    for (const l of linhasCod) { page.drawText(l, { x: col.desc, y: yy + 1, size: 7, font, color: CINZA }); yy -= 9; }
    for (const l of linhasObs) { page.drawText(l, { x: col.desc, y: yy, size: 7.5, font: ital, color: CINZA }); yy -= 10; }
    txtDir(fmtQtd(it.quantidade), col.qtdR, topo, SZ);
    linhasUn.forEach((l, i) => page.drawText(l, { x: col.un, y: topo - i * LH, size: SZ, font, color: ESP }));
    txtDir(fmtBRL(it.preco_unitario), col.preR, topo, SZ);
    txtDir(fmtBRL(it.subtotal), col.subR, topo, SZ, bold);
    if (temDesc) txtDir(`-${fmtPct(it.desconto_percentual)}% desc.`, col.subR, topo - LH, 7, font, VERDE);
    y = topo - altura;
    page.drawLine({ start: { x: M, y: y + 7 }, end: { x: R, y: y + 7 }, thickness: 0.4, color: LINHA });
    y -= 6;
  });
  y -= 4;

  // ── Totais (a conta fecha) ──────────────────────────────────────────────────────────────────
  const c = contaProposta(orc);
  const linhasTot: Array<[string, string, ReturnType<typeof rgb>]> = [["Subtotal dos itens", fmtBRL(c.subtotal), ESP]];
  if (c.descPct > 0) linhasTot.push([`Desconto (${fmtPct(c.pct)}%)`, `- ${fmtBRL(c.descPct)}`, VERDE]);
  if (c.descValor > 0) linhasTot.push(["Desconto (valor)", `- ${fmtBRL(c.descValor)}`, VERDE]);
  if (c.acrescimo > 0) linhasTot.push(["Acréscimo", `+ ${fmtBRL(c.acrescimo)}`, ESP]);
  if (c.frete > 0) linhasTot.push(["Frete", `+ ${fmtBRL(c.frete)}`, ESP]);
  garantir(linhasTot.length * 14 + 40);
  const xRot = M + 290;
  for (const [rot, val, cor] of linhasTot) { txt(rot, xRot, y, 9.5, font, CINZA); txtDir(val, R, y, 9.5, font, cor); y -= 14; }
  page.drawLine({ start: { x: xRot, y: y + 6 }, end: { x: R, y: y + 6 }, thickness: 1, color: LINHA });
  y -= 12;
  txt("TOTAL", xRot, y, 12, bold); txtDir(fmtBRL(c.total), R, y, 14, bold, DOURADO);
  y -= 28;

  // ── Condições comerciais ────────────────────────────────────────────────────────────────────
  const conds: Array<[string, string]> = [];
  if (orc.condicao_pagamento) conds.push(["Condição de pagamento", orc.condicao_pagamento]);
  if (orc.forma_pagamento) conds.push(["Forma de pagamento", orc.forma_pagamento]);
  if (num(orc.prazo_entrega_dias) > 0) conds.push(["Prazo de entrega", `${num(orc.prazo_entrega_dias)} dias`]);
  if (orc.data_validade) conds.push(["Validade da proposta", fmtData(orc.data_validade)]);
  if (orc.frete_tipo) conds.push(["Frete", orc.frete_tipo]);
  if (conds.length) {
    garantir(16 + 14 * Math.min(conds.length, 3));
    txt("CONDIÇÕES COMERCIAIS", M, y, 8, bold, DOURADO); y -= 15;
    for (const [rot, val] of conds) {
      const ls = quebrarPorLargura(S(val), font, 9.5, LARG - 140);
      garantir(ls.length * 12 + 2);
      txt(rot, M, y, 9.5, bold, ESP);
      ls.forEach((l, i) => page.drawText(l, { x: M + 140, y: y - i * 12, size: 9.5, font, color: ESP }));
      y -= ls.length * 12 + 3;
    }
    y -= 12;
  }

  // ── Observações (sempre que houver — antes sumiam quando havia texto da proposta) ────────────
  if ((orc.observacoes || "").trim()) blocoTexto("Observações", orc.observacoes || "");

  // ── Rodapé com paginação ────────────────────────────────────────────────────────────────────
  const paginas = pdf.getPages();
  paginas.forEach((p, i) => {
    const t = S(`Proposta ${orc.numero || ""} · página ${i + 1} de ${paginas.length}`);
    p.drawText(t, { x: R - font.widthOfTextAtSize(t, 7), y: M - 14, size: 7, font, color: CINZA });
  });

  return await pdf.save();
}
