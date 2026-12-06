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
  '539': {
    amigavel: 'Já existe uma nota com esta numeração, mas com chave de acesso diferente (possível reenvio).',
    acao: 'Verifique em "Notas emitidas" antes de emitir outra — pode ser duplicidade.',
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
export function extrairCodigoRejeicao(raw?: string | null): string | undefined {
  if (!raw) return undefined
  const tokens = raw.match(/\b[1-9]\d{2,3}\b/g)
  if (!tokens || tokens.length === 0) return undefined
  return tokens.find((t) => t in MAPA) ?? tokens[0]
}

// Mensagem amigável a partir do texto cru da SEFAZ.
// Sempre preserva o detalhe técnico original entre parênteses (nada é escondido).
export function traduzirRejeicaoSefaz(raw?: string | null, prefixo = 'Nota rejeitada pela SEFAZ'): string {
  const bruto = (raw ?? '').trim()
  const codigo = extrairCodigoRejeicao(bruto)
  const t = codigo ? MAPA[codigo] : undefined
  if (t) {
    const detalhe = bruto ? ` (detalhe SEFAZ: ${bruto})` : ''
    return `${prefixo} — ${t.amigavel} O que fazer: ${t.acao}${detalhe}`
  }
  // Sem código conhecido: devolve o texto cru (ou um fallback) sem inventar tradução.
  return bruto ? `${prefixo}: ${bruto}` : `${prefixo}: motivo não informado.`
}
