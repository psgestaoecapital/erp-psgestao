// Gate (CEO 02/12) — PASSO 1 da folha do Domínio (RH): detecção do arquivo pelo
// conteúdo, leitura da competência e do CNPJ do cabeçalho do PDF e recusa, com
// motivo, quando o PDF é de outra empresa. Prova sem rede e sem banco, com dados
// SINTÉTICOS (nunca o PDF da Frioeste). Spec: docs/handoff/CODE_MANUAL_rh_folha_pdf_dominio.md
import {
  detectarTipoArquivo, lerCabecalhoFolhaPdf, conferirEmpresaPdf,
  normalizarCnpj, formatarCnpj,
} from '../../src/lib/folha/arquivo-detect'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

const bytes = (...b: number[]) => Uint8Array.from(b)

// 1) Detecção pelo CONTEÚDO, não pela extensão.
{
  ok(detectarTipoArquivo(bytes(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37)) === 'pdf', '%PDF- → pdf')
  ok(detectarTipoArquivo(bytes(0x50, 0x4b, 0x03, 0x04, 0x14, 0x00)) === 'planilha', 'PK\\x03\\x04 (xlsx) → planilha')
  ok(detectarTipoArquivo(bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) === 'planilha', 'OLE2 (xls legado) → planilha')
  ok(detectarTipoArquivo(bytes(0x7b, 0x22, 0x61, 0x22)) === 'desconhecido', 'texto qualquer → desconhecido')
  ok(detectarTipoArquivo(bytes(0x25)) === 'desconhecido', 'arquivo curto demais → desconhecido (sem quebrar)')
}

// 2) Cabeçalho do PDF: competência numérica e CNPJ.
{
  const cab = lerCabecalhoFolhaPdf('Relatório Domínio PDF\nFolha Mensal  Competência: 10/2026\nCNPJ: 08.099.759/0001-85\n')
  ok(cab.competencia === '2026-10-01', 'competência numérica 10/2026 → 2026-10-01')
  ok(cab.cnpj === '08099759000185', 'CNPJ do cabeçalho lido com 14 dígitos')
}

// 3) Competência por extenso (como aparece no título "FOLHA_OUTUBRO").
{
  const cab = lerCabecalhoFolhaPdf('FOLHA MENSAL - OUTUBRO/2026\nCNPJ 08.099.759/0001-85')
  ok(cab.competencia === '2026-10-01', 'competência "OUTUBRO/2026" → 2026-10-01')
  const cab2 = lerCabecalhoFolhaPdf('Folha de Novembro de 2026\nCNPJ 08099759000185')
  ok(cab2.competencia === '2026-11-01', 'competência "Novembro de 2026" → 2026-11-01')
}

// 4) Cabeçalho vazio/sem dados não quebra.
{
  const cab = lerCabecalhoFolhaPdf('')
  ok(cab.competencia === null && cab.cnpj === null, 'texto vazio → competência e CNPJ nulos')
}

// 5) normalizar/formatar CNPJ.
{
  ok(normalizarCnpj('08.099.759/0001-85') === '08099759000185', 'normaliza CNPJ pontuado')
  ok(normalizarCnpj('123') === '', 'CNPJ com menos de 14 dígitos → vazio')
  ok(formatarCnpj('08099759000185') === '08.099.759/0001-85', 'formata CNPJ para a mensagem do RH')
}

// 6) Conferência da empresa: bate.
{
  const c = conferirEmpresaPdf('08.099.759/0001-85', '08099759000185')
  ok(c.ok && c.erro === null, 'CNPJ do PDF igual ao da empresa → ok')
}

// 7) Conferência: CNPJ de outra empresa → recusa citando o CNPJ encontrado.
{
  const c = conferirEmpresaPdf('11222333000181', '08099759000185')
  ok(!c.ok && !!c.erro && c.erro.includes('11.222.333/0001-81'), 'PDF de outra empresa recusa com o CNPJ formatado no motivo')
}

// 8) Conferência: sem CNPJ no arquivo / sem empresa selecionada.
{
  ok(!conferirEmpresaPdf(null, '08099759000185').ok, 'sem CNPJ no PDF → recusa')
  ok(!conferirEmpresaPdf('08099759000185', null).ok, 'sem empresa selecionada → recusa')
}

if (falhas) { console.error(`\ncheck-rh-folha-arquivo: ${falhas} falha(s)`); process.exit(1) }
console.log('\nDetecção do arquivo e cabeçalho do PDF (RH folha): ok')
