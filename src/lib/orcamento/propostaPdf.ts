// Orçamento — PDF da proposta (Eng. Chefe 04/12, FC Pisos e Tryo reclamaram; cabeçalho completo aprovado pelo CEO).
// Função PURA (sem banco, sem rede): recebe o orçamento, os itens, a empresa (prestadora), o cliente, a gestora e os
// logos já embutíveis e devolve os bytes do PDF. A rota /api/orcamento/[hash]/pdf só busca os dados e chama esta
// função; o gate e a prova chamam direto, com o orçamento-espelho do caso real.
//
// Regras:
//  1) NADA de corte por número fixo de caracteres: todo texto quebra pela LARGURA real da fonte
//     (font.widthOfTextAtSize) dentro da coluna. Altura da linha da tabela = nº de linhas da célula mais alta.
//     Quebra de página por linha INTEIRA, repetindo o cabeçalho da tabela.
//  2) Mesmo conteúdo do link público, nesta ordem: cabeçalho completo (prestadora · cliente · gestão/obra ·
//     identificação da proposta) · Apresentação (texto_proposta) · itens (com a observação do item) ·
//     Subtotal / Desconto (percentual e valor) / Acréscimo / Frete / TOTAL · Condições comerciais · Observações ·
//     Aceite (local/data + assinaturas). Rodapé em todas as páginas.
//  3) Números alinhados à direita; quantidade em pt-BR (1.500). Campo vazio = linha omitida (nunca "—" solto).
//  4) RD-100: nenhum nome de sistema de terceiro no documento.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";

export type OrcPdf = {
  numero?: string | null;
  versao?: number | null;
  cliente_nome?: string | null;
  cliente_cnpj?: string | null;
  cliente_email?: string | null;
  cliente_telefone?: string | null;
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
  // obra / gestão da obra (quando houver)
  eh_obra?: boolean | null;
  gestora_nome?: string | null;
  obra_logradouro?: string | null;
  obra_numero?: string | null;
  obra_complemento?: string | null;
  obra_bairro?: string | null;
  obra_cidade?: string | null;
  obra_uf?: string | null;
  obra_cep?: string | null;
  obra_cno?: string | null;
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
/** Prestadora (companies). uf vem de uf_fiscal; a rota normaliza. */
export type EmpresaPdf = {
  razao_social?: string | null;
  nome_fantasia?: string | null;
  cnpj?: string | null;
  inscricao_estadual?: string | null;
  inscricao_municipal?: string | null;
  ie_isento?: boolean | null;
  logradouro?: string | null;
  numero?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  uf?: string | null;
  cep?: string | null;
  endereco?: string | null;
  telefone?: string | null;
  email?: string | null;
  site?: string | null;
};
/** Cliente (erp_clientes + snapshot do orçamento). */
export type ClientePdf = {
  razao_social?: string | null;
  nome?: string | null;
  cnpj_cpf?: string | null;
  inscricao_municipal?: string | null;
  logradouro?: string | null;
  numero?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  uf?: string | null;
  cep?: string | null;
  endereco?: string | null;
  email?: string | null;
  telefone?: string | null;
  contato?: string | null;
};
export type GestoraPdf = { nome?: string | null; cnpj?: string | null };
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
const fmtCep = (v?: string | null) => {
  const c = (v || "").replace(/\D/g, "");
  return c.length === 8 ? c.replace(/^(\d{5})(\d{3})$/, "$1-$2") : v || "";
};
const limpo = (v?: string | null) => (v || "").trim();
/** Remove marcador técnico de seed/catálogo da observação do item (ex.: "seed-eap315:Câmara fria" -> "Câmara fria").
 *  Código interno nunca pode vazar no documento que o cliente recebe. */
export const limparObsItem = (v?: string | null): string => (v || "").replace(/^\s*seed-[\w-]+:\s*/i, "").trim();
/** Símbolo correto para unidade de área/volume escrita como texto ("m2" -> "m²", "m3" -> "m³").
 *  Não toca unidades ambíguas (ex.: "ml" pode ser metro linear ou mililitro) — isso vem do cadastro. */
export const fmtUnidade = (v?: string | null): string => {
  const u = (v || "").trim();
  if (/^m2$/i.test(u)) return "m²";
  if (/^m3$/i.test(u)) return "m³";
  return u;
};
/** Monta "logradouro, nº — bairro · cidade/UF · CEP" a partir das partes; cai no campo `endereco` livre se faltar. */
function linhasEndereco(p: {
  logradouro?: string | null; numero?: string | null; bairro?: string | null;
  cidade?: string | null; uf?: string | null; cep?: string | null; endereco?: string | null;
}): string[] {
  const l1 = [limpo(p.logradouro), limpo(p.numero)].filter(Boolean).join(", ");
  // Cidade/UF só quando há cidade; UF sozinha (sigla do estado) não é endereço — não vira linha.
  const cidadeUf = limpo(p.cidade) ? (limpo(p.uf) ? `${limpo(p.cidade)}/${limpo(p.uf)}` : limpo(p.cidade)) : "";
  const l2 = [limpo(p.bairro), cidadeUf, p.cep ? `CEP ${fmtCep(p.cep)}` : ""].filter(Boolean).join(" · ");
  const linhas = [l1, l2].filter(Boolean);
  if (linhas.length === 0 && limpo(p.endereco)) linhas.push(limpo(p.endereco));
  return linhas;
}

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
  "\t": "    ", " ": " ", " ": " ", "​": "", "≥": ">=", "≤": "<=", "→": "->", "←": "<-",
  "✓": "v", "✔": "v",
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
  cliente?: ClientePdf | null;
  gestora?: GestoraPdf | null;
  logos?: { prestadora?: LogoBytes; gestora?: LogoBytes; cliente?: LogoBytes };
}): Promise<Uint8Array> {
  const { orc, itens, empresa } = args;
  const cliente = args.cliente || null;
  const gestora = args.gestora || null;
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
  const RODAPE = M + 22; // abaixo disso nada de conteúdo (deixa lugar para a linha + o rodapé)

  let page: PDFPage = pdf.addPage([PW, PH]);
  let y = PH - M;
  const txt = (s: string, x: number, yy: number, size = 10, f: PDFFont = font, color = ESP) =>
    page.drawText(S(s), { x, y: yy, size, font: f, color });
  const txtDir = (s: string, xDir: number, yy: number, size = 10, f: PDFFont = font, color = ESP) => {
    const t = S(s); page.drawText(t, { x: xDir - f.widthOfTextAtSize(t, size), y: yy, size, font: f, color });
  };
  const novaPagina = () => { page = pdf.addPage([PW, PH]); y = PH - M; };
  const garantir = (altura: number) => { if (y - altura < RODAPE) { novaPagina(); return true; } return false; };

  const nomeEmpresa = empresa?.nome_fantasia || empresa?.razao_social || "Prestadora";
  const razaoEmpresa = empresa?.razao_social || nomeEmpresa;

  const embed = async (l: LogoBytes | undefined): Promise<PDFImage | null> => {
    if (!l) return null;
    try {
      if (l.tipo === "png") return await pdf.embedPng(l.bytes);
      if (l.tipo === "jpg") return await pdf.embedJpg(l.bytes);
      try { return await pdf.embedPng(l.bytes); } catch { return await pdf.embedJpg(l.bytes); }
    } catch { return null; }
  };

  // ── Cabeçalho: logo da prestadora (esq.) + identificação da proposta (dir.) ───────────────────
  const topoCab = y;
  const logoPrest = await embed(args.logos?.prestadora);
  if (logoPrest) {
    const h = 46, w = Math.min(220, (logoPrest.width / logoPrest.height) * h);
    page.drawImage(logoPrest, { x: M, y: topoCab - h, width: w, height: h });
  } else {
    for (const [i, l] of quebrarPorLargura(S(nomeEmpresa), bold, 14, LARG * 0.5).slice(0, 2).entries())
      page.drawText(l, { x: M, y: topoCab - 14 - i * 16, size: 14, font: bold, color: ESP });
  }
  // identificação (direita)
  txtDir("PROPOSTA COMERCIAL", R, topoCab - 4, 8, bold, DOURADO);
  txtDir(`Nº ${orc.numero || "—"}${num(orc.versao) > 1 ? ` · versão ${orc.versao}` : ""}`, R, topoCab - 20, 13, bold, ESP);
  let yi = topoCab - 34;
  const ident: string[] = [];
  if (orc.data_emissao) ident.push(`Emissão: ${fmtData(orc.data_emissao)}`);
  if (orc.data_validade) ident.push(`Válida até: ${fmtData(orc.data_validade)}`);
  if (orc.vendedor_nome) ident.push(`Vendedor: ${orc.vendedor_nome}`);
  for (const l of ident) { txtDir(l, R, yi, 8, font, CINZA); yi -= 11; }
  y = Math.min(topoCab - 54, yi) - 10;
  page.drawLine({ start: { x: M, y }, end: { x: R, y }, thickness: 1, color: DOURADO });
  y -= 16;

  // ── PRESTADORA (dados completos) ──────────────────────────────────────────────────────────────
  txt("PRESTADORA", M, y, 7.5, bold, DOURADO); y -= 13;
  txt(razaoEmpresa, M, y, 11, bold, ESP);
  if (empresa?.nome_fantasia && empresa.nome_fantasia !== razaoEmpresa)
    txt(`  (${empresa.nome_fantasia})`, M + bold.widthOfTextAtSize(S(razaoEmpresa), 11) + 2, y, 8.5, ital, CINZA);
  y -= 13;
  const docEmp: string[] = [];
  if (empresa?.cnpj) docEmp.push(`CNPJ ${fmtDoc(empresa.cnpj)}`);
  if (empresa?.ie_isento) docEmp.push("IE isento");
  else if (limpo(empresa?.inscricao_estadual)) docEmp.push(`IE ${limpo(empresa?.inscricao_estadual)}`);
  if (limpo(empresa?.inscricao_municipal)) docEmp.push(`IM ${limpo(empresa?.inscricao_municipal)}`);
  if (docEmp.length) { txt(docEmp.join("  ·  "), M, y, 9, font, CINZA); y -= 12; }
  for (const l of linhasEndereco(empresa || {})) { txt(l, M, y, 9, font, CINZA); y -= 12; }
  const contatoEmp = [limpo(empresa?.telefone), limpo(empresa?.email), limpo(empresa?.site)].filter(Boolean);
  // Sempre mostrar a linha de contato da prestadora: quando não há telefone/e-mail cadastrado, cai em "a combinar"
  // (mesma convenção do prazo de execução), para o contato nunca sumir em silêncio da proposta.
  txt(contatoEmp.length ? contatoEmp.join("  ·  ") : "Contato a combinar", M, y, 9, font, CINZA); y -= 12;
  y -= 8;

  // ── Duas colunas: CLIENTE (esq.) · GESTÃO DA OBRA + LOCAL DA OBRA (dir.) ───────────────────────
  type Linha = { t: string; f?: PDFFont; c?: ReturnType<typeof rgb>; size?: number };
  const colLinhas = (label: string, linhas: Linha[], x: number, w: number, yTop: number): number => {
    let yy = yTop;
    page.drawText(S(label), { x, y: yy, size: 7.5, font: bold, color: DOURADO }); yy -= 13;
    for (const ln of linhas) {
      const f = ln.f || font, size = ln.size || 9;
      for (const l of quebrarPorLargura(S(ln.t), f, size, w)) {
        page.drawText(l, { x, y: yy, size, font: f, color: ln.c || ESP }); yy -= size + 3;
      }
    }
    return yTop - yy; // altura consumida
  };

  const cli: Linha[] = [];
  const cliNome = cliente?.razao_social || cliente?.nome || orc.cliente_nome;
  if (cliNome) cli.push({ t: cliNome, f: bold, size: 10 });
  const docCli: string[] = [];
  const cliDoc = cliente?.cnpj_cpf || orc.cliente_cnpj;
  if (cliDoc) docCli.push(`${(cliDoc || "").replace(/\D/g, "").length === 11 ? "CPF" : "CNPJ"} ${fmtDoc(cliDoc)}`);
  if (limpo(cliente?.inscricao_municipal)) docCli.push(`IM ${limpo(cliente?.inscricao_municipal)}`);
  if (docCli.length) cli.push({ t: docCli.join("  ·  "), c: CINZA });
  for (const l of linhasEndereco(cliente || {})) cli.push({ t: l, c: CINZA });
  const contatoCli = [cliente?.contato, cliente?.telefone || orc.cliente_telefone, cliente?.email || orc.cliente_email]
    .map((v) => limpo(v)).filter(Boolean);
  if (contatoCli.length) cli.push({ t: contatoCli.join("  ·  "), c: CINZA });

  const dir: Linha[] = [];
  const gestNome = gestora?.nome || orc.gestora_nome;
  if (gestNome) {
    dir.push({ t: "GESTÃO DA OBRA", f: bold, size: 7.5, c: DOURADO });
    dir.push({ t: gestNome, f: bold, size: 9.5 });
    if (gestora?.cnpj) dir.push({ t: `CNPJ ${fmtDoc(gestora.cnpj)}`, c: CINZA });
  }
  const obraLinhas = linhasEndereco({
    logradouro: [limpo(orc.obra_logradouro), limpo(orc.obra_numero)].filter(Boolean).join(", ") || null,
    numero: null, bairro: orc.obra_bairro, cidade: orc.obra_cidade, uf: orc.obra_uf, cep: orc.obra_cep,
  });
  const temObra = obraLinhas.length > 0 || limpo(orc.obra_cno);
  if (temObra) {
    if (dir.length) dir.push({ t: "", size: 5 });
    dir.push({ t: "LOCAL DA OBRA", f: bold, size: 7.5, c: DOURADO });
    for (const l of obraLinhas) dir.push({ t: l, c: CINZA });
    if (limpo(orc.obra_cno)) dir.push({ t: `CNO ${limpo(orc.obra_cno)}`, c: CINZA });
  }

  if (cli.length || dir.length) {
    const colW = (LARG - 24) / 2, xDir = M + colW + 24, yTop = y;
    const hEsq = cli.length ? colLinhas("CLIENTE", cli, M, colW, yTop) : 0;
    // o bloco da direita começa com a própria etiqueta (GESTÃO/LOCAL), por isso não repassamos label aqui
    let hDir = 0;
    if (dir.length) {
      let yy = yTop;
      for (const ln of dir) {
        const f = ln.f || font, size = ln.size || 9;
        if (!ln.t) { yy -= size + 2; continue; }
        for (const l of quebrarPorLargura(S(ln.t), f, size, colW)) {
          page.drawText(l, { x: xDir, y: yy, size, font: f, color: ln.c || ESP }); yy -= size + 3;
        }
      }
      hDir = yTop - yy;
    }
    y -= Math.max(hEsq, hDir) + 10;
  }
  page.drawLine({ start: { x: M, y: y + 4 }, end: { x: R, y: y + 4 }, thickness: 0.6, color: LINHA });
  y -= 14;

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
    const obsLimpa = limparObsItem(it.observacoes);
    const linhasObs = obsLimpa ? quebrarPorLargura(S(obsLimpa), ital, 7.5, col.descW) : [];
    const linhasUn = quebrarPorLargura(S(fmtUnidade(it.unidade)), font, SZ, col.preR - 64 - col.un - 4);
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
  // Obra: "Prazo de execução" (e "a combinar" quando ainda não definido); orçamento comum mantém "Prazo de entrega".
  if (orc.eh_obra)
    conds.push(["Prazo de execução", num(orc.prazo_entrega_dias) > 0 ? `${num(orc.prazo_entrega_dias)} dias` : "a combinar"]);
  else if (num(orc.prazo_entrega_dias) > 0) conds.push(["Prazo de entrega", `${num(orc.prazo_entrega_dias)} dias`]);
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

  // ── Aceite da proposta (local/data + assinaturas; lugar para a assinatura eletrônica) ────────
  garantir(96);
  txt("ACEITE DA PROPOSTA", M, y, 8, bold, DOURADO); y -= 14;
  txt("Declaramos estar de acordo com as condições desta proposta comercial.", M, y, 9, font, CINZA); y -= 22;
  const localData = [limpo(cliente?.cidade) || limpo(empresa?.cidade) || limpo(orc.obra_cidade), ""].filter(Boolean)[0];
  txt(`Local e data: ${localData ? localData + ", " : ""}____ / ____ / ______`, M, y, 9, font, ESP); y -= 34;
  const colW = (LARG - 30) / 2, xDir2 = M + colW + 30;
  for (const [x, papel, nome] of [
    [M, "CONTRATANTE (Cliente)", (cliNome || "").toString()],
    [xDir2, "CONTRATADA (Prestadora)", razaoEmpresa],
  ] as Array<[number, string, string]>) {
    page.drawLine({ start: { x, y }, end: { x: x + colW, y }, thickness: 0.8, color: ESP });
    txt(papel, x, y - 11, 7.5, bold, CINZA);
    if (nome) txt(quebrarPorLargura(S(nome), font, 8, colW)[0], x, y - 21, 8, font, CINZA);
  }
  y -= 24;

  // ── Rodapé em TODAS as páginas: identidade da prestadora + paginação ─────────────────────────
  const rodapeEsq = S([razaoEmpresa, empresa?.cnpj ? `CNPJ ${fmtDoc(empresa.cnpj)}` : "",
    empresa?.cidade && empresa?.uf ? `${empresa.cidade}/${empresa.uf}` : ""].filter(Boolean).join(" · "));
  const paginas = pdf.getPages();
  paginas.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: M - 6 }, end: { x: R, y: M - 6 }, thickness: 0.4, color: LINHA });
    if (rodapeEsq) p.drawText(rodapeEsq, { x: M, y: M - 16, size: 7, font, color: CINZA });
    const t = S(`Proposta ${orc.numero || ""} · página ${i + 1} de ${paginas.length}`);
    p.drawText(t, { x: R - font.widthOfTextAtSize(t, 7), y: M - 16, size: 7, font, color: CINZA });
  });

  return await pdf.save();
}
