// Tradução de rejeições/denegações da SEFAZ para linguagem do usuário (RD-98 pilar e).
// A SEFAZ devolve códigos de rejeição (cStat) + motivo técnico. Aqui mapeamos os mais
// comuns para uma explicação clara + o que fazer, SEM perder o detalhe técnico original.
// Puro, sem rede/estado — fácil de testar e estender.

type Traducao = { amigavel: string; acao: string }

// Códigos de rejeição NF-e (cStat) mais frequentes. Chave = código (3 dígitos).
const MAPA: Record<string, Traducao> = {
  '204': {
    amigavel: 'Já existe uma NF-e autorizada com esta mesma numeração e série.',
    acao: 'Use a nota já emitida ou emita com uma nova numeração.',
  },
  '206': {
    amigavel: 'Esta NF-e já está inutilizada na base da SEFAZ.',
    acao: 'Emita a nota com uma nova numeração.',
  },
  '215': {
    amigavel: 'Os dados da nota não passaram na validação (estrutura) da SEFAZ.',
    acao: 'Revise destinatário, itens, CFOP e impostos — algum campo obrigatório está ausente ou mal formatado.',
  },
  '217': {
    amigavel: 'A SEFAZ não encontrou esta NF-e na base dela.',
    acao: 'Confirme se a nota foi realmente transmitida antes de consultar.',
  },
  '225': {
    amigavel: 'A estrutura do arquivo da nota está incorreta.',
    acao: 'Revise os dados dos itens e tente emitir de novo.',
  },
  '228': {
    amigavel: 'A data de emissão está muito atrasada em relação a hoje.',
    acao: 'Emita a nota com a data atual.',
  },
  '266': {
    amigavel: 'A série informada para a nota é inválida.',
    acao: 'Verifique a configuração de série fiscal da empresa.',
  },
  '301': {
    amigavel: 'Há irregularidade fiscal no emitente (sua empresa) junto à SEFAZ.',
    acao: 'Regularize a situação fiscal da empresa antes de emitir.',
  },
  '302': {
    amigavel: 'Há irregularidade fiscal no destinatário da nota.',
    acao: 'Confira a situação cadastral do cliente/fornecedor na SEFAZ.',
  },
  '509': {
    amigavel: 'Um item tem CNPJ do emitente inválido.',
    acao: 'Verifique o CNPJ cadastrado da empresa.',
  },
  '528': {
    amigavel: 'O valor total dos tributos não confere com a soma dos itens.',
    acao: 'Revise os valores e impostos dos itens.',
  },
  '531': {
    amigavel: 'O valor total da nota não confere com a soma dos itens.',
    acao: 'Revise quantidades e valores unitários dos itens.',
  },
  // RD-107 · dossiê SC-PR item 2c. Prova nos 6 casos reais (cStat 539): a chave citada pela SEFAZ NUNCA era de uma
  // nota que o ERP enviou de novo — o ERP não manda número nem chave (o emissor numera por série). Era o número da
  // série já autorizado por OUTRA nota (emitida fora do ERP na mesma série, ou numeração do emissor atrasada); a
  // nova tentativa minutos depois saiu autorizada com o número seguinte. Por isso o texto não fala mais em "reenvio".
  '539': {
    amigavel: 'O número desta nota já tinha sido usado na SEFAZ por outra NF-e da mesma série (com outra chave de acesso) — em geral uma nota emitida fora do ERP na mesma série, ou a numeração do emissor atrasada.',
    acao: 'Emita de novo: o emissor passa para o próximo número livre. Se a recusa se repetir, a série está sendo usada também por outro sistema — use uma série só para o ERP (Configuração fiscal) ou alinhe o próximo número no emissor.',
  },
  // RD-107 · dossiê SC-PR item 2c. Prova nos 10 casos reais (cStat 253, 01/10/2026 00:58–02:11 UTC): todos com a data de
  // emissão em UTC ("...Z") na virada do mês — em Brasília ainda era 30/09, em UTC já era 01/10, e o mês da chave não
  // batia com o da data de emissão. Corrigido pelo horário de Brasília (#1944, src/lib/fiscal/dataBrasil.ts); 0 casos
  // desde então. O gate check-nfe-chave-dv-duplicidade-rd107 trava a regressão.
  '253': {
    amigavel: 'A chave de acesso não conferiu com os dados da nota (dígito verificador). Acontecia quando a data de emissão saía em outro fuso na virada do mês.',
    acao: 'Emita a nota de novo (a data de emissão já sai no horário de Brasília). Se a recusa voltar, abra um chamado informando o dia e a hora da tentativa.',
  },
  '594': {
    amigavel: 'O NCM informado para um item não existe na tabela oficial.',
    acao: 'Corrija o NCM no cadastro do produto.',
  },
  '610': {
    amigavel: 'O CFOP informado é incompatível com a operação (dentro/fora do estado).',
    acao: 'Revise o CFOP da nota e dos itens conforme a UF do destinatário.',
  },
  '778': {
    amigavel: 'Um item tem NCM inválido ou inexistente.',
    acao: 'Corrija o NCM no cadastro do produto antes de emitir.',
  },
  // ── Reforma Tributária · totais de IBS/CBS não batem com a soma dos itens (NT 2026.005,
  // produção SEFAZ 14/12/2026). A F2 do builder confere item→total exatamente para não cair aqui.
  '1275': {
    amigavel: 'O total de IBS da nota não confere com a soma do IBS dos itens.',
    acao: 'A soma do IBS informado em cada item tem de ser igual ao total — reconfira os valores por item.',
  },
  '1276': {
    amigavel: 'O total de CBS da nota não confere com a soma da CBS dos itens.',
    acao: 'A soma da CBS informada em cada item tem de ser igual ao total — reconfira os valores por item.',
  },
  '1277': {
    amigavel: 'O total de IBS do Simples Nacional não confere com a soma dos itens.',
    acao: 'Reconfira o IBS do Simples (gTribSN) de cada item — a soma tem de bater com o total.',
  },
  '1284': {
    amigavel: 'O total da CBS do Simples Nacional não confere com a soma dos itens.',
    acao: 'Reconfira a CBS do Simples (gTribSN) de cada item — a soma tem de bater com o total.',
  },
}

// Extrai um código de rejeição do texto cru da SEFAZ (cStat de 3 OU 4 dígitos — 4 dígitos cobre as
// rejeições de IBS/CBS da Reforma, ex.: 1275/1276/1277/1284). Formatos comuns:
// "Rejeicao: 539 - ...", "539 - Duplicidade...", "cStat 204", "1277 - Total do IBS SN...".
// Quando o texto tem mais de um número, PREFERE um código conhecido (evita que um número de 4
// dígitos que não é cStat — ano, valor — preempte um código real); senão, devolve o primeiro.
// O emissor devolve o texto da SEFAZ muitas vezes SEM o cStat (ex.: "Rejeicao: Duplicidade de NF-e, com diferença na
// Chave de Acesso [chNFe:...]" e "Rejeicao: Digito Verificador da chave de acesso composta invalida" — os 16 casos reais
// do dossiê SC-PR chegaram assim). Sem código, a tela mostrava o texto cru sem orientação. Reconhece pelo TEXTO oficial
// do Manual de Orientação do Contribuinte (só textos inequívocos; na dúvida, nada).
const PADROES_TEXTO: ReadonlyArray<{ re: RegExp; codigo: string }> = [
  { re: /duplicidade de nf-?e,?\s*com diferen[çc]a na chave de acesso/i, codigo: '539' },
  { re: /d[ií]gito verificador da chave de acesso composta/i, codigo: '253' },
]

export function extrairCodigoRejeicao(raw?: string | null): string | undefined {
  if (!raw) return undefined
  const tokens = raw.match(/\b[1-9]\d{2,3}\b/g) ?? []
  const conhecido = tokens.find((t) => t in MAPA)
  if (conhecido) return conhecido
  const porTexto = PADROES_TEXTO.find((p) => p.re.test(raw))
  if (porTexto) return porTexto.codigo
  return tokens[0]
}

// Série e número da nota que JÁ ocupa a numeração (chNFe citada na 539). Chave: cUF(2) AAMM(4) CNPJ(14) mod(2)
// série(3) nNF(9) tpEmis(1) cNF(8) cDV(1).
export function numeracaoDaChaveCitada(raw?: string | null): { serie: string; numero: string } | undefined {
  const ch = (raw ?? '').match(/chNFe:\s*(\d{44})/i)?.[1]
  if (!ch) return undefined
  return { serie: String(Number(ch.slice(22, 25))), numero: String(Number(ch.slice(25, 34))) }
}

// Orientação (o que aconteceu + o que fazer) para um motivo de rejeição — usada no painel "Rejeições por motivo".
export function orientacaoRejeicao(raw?: string | null, codigo?: string | null): Traducao | undefined {
  const c = codigo && codigo in MAPA ? codigo : extrairCodigoRejeicao(raw)
  return c ? MAPA[c] : undefined
}

// Mensagem amigável a partir do texto cru da SEFAZ.
// Sempre preserva o detalhe técnico original entre parênteses (nada é escondido).
export function traduzirRejeicaoSefaz(raw?: string | null, prefixo = 'Nota rejeitada pela SEFAZ'): string {
  const bruto = (raw ?? '').trim()
  const codigo = extrairCodigoRejeicao(bruto)
  const t = codigo ? MAPA[codigo] : undefined
  if (t) {
    const detalhe = bruto ? ` (detalhe SEFAZ: ${bruto})` : ''
    const num = codigo === '539' ? numeracaoDaChaveCitada(bruto) : undefined
    const ocupado = num ? ` Número já usado: nº ${num.numero}, série ${num.serie}.` : ''
    return `${prefixo} — ${t.amigavel}${ocupado} O que fazer: ${t.acao}${detalhe}`
  }
  // Sem código conhecido: devolve o texto cru (ou um fallback) sem inventar tradução.
  return bruto ? `${prefixo}: ${bruto}` : `${prefixo}: motivo não informado.`
}
