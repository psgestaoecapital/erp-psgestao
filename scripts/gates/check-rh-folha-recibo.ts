// Gate (CEO 02/12) — NÚCLEO do leitor de recibos do PDF do Domínio (RH folha).
// Prova, sem rede e sem banco, as regras do passo 2 da spec
// (docs/handoff/CODE_MANUAL_rh_folha_pdf_dominio.md): conferência aritmética por
// funcionário, dedup da 2ª via, referência de horas e descarte LGPD de dados
// bancários. Dados SINTÉTICOS (nunca o PDF da Frioeste).
import {
  conferirRecibo, dedupVias, parseReferenciaHoras, descartarDadosBancarios,
  resumirLeitura, type ReciboFuncionario,
} from '../../src/lib/folha/recibo-pdf'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// Recibo sintético no formato do Domínio (matrícula 28 da spec: venc 4.767,03,
// desc 447,63, líquido 4.319,40, salário base 4.042,13).
function reciboOk(): ReciboFuncionario {
  return {
    matricula: '28', nome: 'FULANO DE TAL', cbo: '7842-05',
    cargo: 'OPERADOR DE MAQUINAS E EQUIPAMENTOS(DESOSSA)',
    departamento_cod: '2', filial_cod: '1', admissao: '2019-03-01', tipo: 'Mensalista',
    salario_base: 4042.13,
    total_vencimentos: 4767.03, total_descontos: 447.63, liquido: 4319.40,
    base_inss: 4767.03, base_fgts: 4767.03, base_irrf: 4319.40, fgts_mes: 369.01,
    verbas: [
      { codigo: '001', descricao: 'HORAS NORMAIS', referencia: '227:18', referencia_horas: 227.30, vencimento: 4041.60, desconto: 0 },
      { codigo: '050', descricao: 'HORAS EXTRAS 50%', referencia: '17:22', referencia_horas: 17.37, vencimento: 725.43, desconto: 0 },
      { codigo: '900', descricao: 'INSS', referencia: '', referencia_horas: null, vencimento: 0, desconto: 447.63 },
    ],
  }
}

// 1) Conferência OK: as três igualdades fecham.
{
  const c = conferirRecibo(reciboOk())
  ok(c.ok && c.falhas.length === 0, 'recibo íntegro passa na conferência aritmética')
  ok(Math.abs(c.soma_vencimentos - 4767.03) < 0.001, 'soma de vencimentos = total (4.767,03)')
}

// 2) Vencimento adulterado: a soma não bate → NÃO passa (vai para a IA/revisão).
{
  const r = reciboOk(); r.verbas[0].vencimento = 4000.00 // deveria ser 4041,60
  const c = conferirRecibo(r)
  ok(!c.ok && c.falhas.some((f) => /vencimentos/i.test(f)), 'vencimento errado reprova a conferência com motivo')
}

// 3) Líquido adulterado: venc − desc ≠ líquido → NÃO passa.
{
  const r = reciboOk(); r.liquido = 4300.00 // deveria ser 4.319,40
  const c = conferirRecibo(r)
  ok(!c.ok && c.falhas.some((f) => /L[íi]quido/.test(f)), 'líquido errado reprova a conferência')
}

// 4) Desconto adulterado: a soma de descontos não bate → NÃO passa.
{
  const r = reciboOk(); r.total_descontos = 500.00 // deveria ser 447,63
  const c = conferirRecibo(r)
  ok(!c.ok && c.falhas.some((f) => /descontos/i.test(f)), 'total de descontos errado reprova a conferência')
}

// 5) Tolerância de centavo: 1 centavo de arredondamento por verba não reprova.
{
  const r = reciboOk(); r.total_vencimentos = 4767.04 // 1 centavo acima (arredondamento)
  r.liquido = 4319.41
  const c = conferirRecibo(r)
  ok(c.ok, 'diferença de 1 centavo (arredondamento) não reprova')
}

// 6) Dedup da 2ª via: a página traz o recibo 2x → fica 1.
{
  const r = reciboOk()
  const dedup = dedupVias([r, { ...r }, reciboOkOutra()])
  ok(dedup.length === 2, 'dedup tira a 2ª via (2 funcionários distintos sobram, não 3)')
  ok(dedup[0].matricula === '28' && dedup[1].matricula === '29', 'dedup preserva a ordem de primeira aparição')
}

// 6b) Dedup mantém a via MAIS completa (mais verbas).
{
  const curta = reciboOk(); curta.verbas = curta.verbas.slice(0, 1)
  const completa = reciboOk()
  const dedup = dedupVias([curta, completa])
  ok(dedup.length === 1 && dedup[0].verbas.length === 3, 'dedup escolhe a via com mais verbas')
}

function reciboOkOutra(): ReciboFuncionario {
  const r = reciboOk(); r.matricula = '29'; r.nome = 'BELTRANO'; return r
}

// 7) Referência de horas: "227:18" → 227.30; dias/qtd não viram horas.
{
  ok(parseReferenciaHoras('227:18') === 227.30, '227:18 → 227.30 horas')
  ok(parseReferenciaHoras('17:22') === 17.37, '17:22 → 17.37 horas')
  ok(parseReferenciaHoras('30') === null, '"30" (dias) não é hora → null')
  ok(parseReferenciaHoras('') === null, 'vazio → null')
  ok(parseReferenciaHoras('10:75') === null, 'minutos inválidos (75) → null')
}

// 8) LGPD: linhas com banco/agência/conta são descartadas antes do raw.
{
  const linhas = ['HORAS NORMAIS 4.041,60', 'Banco: 341 Agência: 1234 Conta: 56789-0', 'Líquido 4.319,40']
  const limpo = descartarDadosBancarios(linhas)
  ok(limpo.length === 2 && !limpo.some((l) => /Banco|Ag[êe]ncia|Conta/.test(l)), 'dados bancários removidos, resto preservado')
}

// 9) Resumo da prévia: "2 lidos · 1 para revisar".
{
  const resumo = resumirLeitura([
    conferirRecibo(reciboOk()),
    conferirRecibo(reciboOkOutra()),
    (() => { const r = reciboOk(); r.liquido = 1; return conferirRecibo(r) })(),
  ])
  ok(resumo.total === 3 && resumo.lidos === 2 && resumo.para_revisar === 1, 'resumo conta lidos × para revisar')
}

if (falhas) { console.error(`\ncheck-rh-folha-recibo: ${falhas} falha(s)`); process.exit(1) }
console.log('\nNúcleo do leitor de recibos (RH folha PDF): ok')
