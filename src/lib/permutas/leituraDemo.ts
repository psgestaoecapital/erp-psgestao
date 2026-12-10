// GE · Permutas · leitura PRÉ-GRAVADA do contrato SINTÉTICO da DEMO (tests/fixtures/permuta-demo-contrato.pdf).
// A empresa DEMO não usa IA (fn_ia_empresa_pode_gastar → empresa_demo); para a demonstração e a prova RD-38 rodarem
// pela tela, a rota /api/permutas/ler-contrato devolve esta leitura quando o arquivo enviado é exatamente o contrato de
// exemplo (mesmo sha256) — e marca a resposta como "Leitura de demonstração". Dados 100% fictícios.
// Se o gerador (scripts/permutas/gerar-contrato-demo.ts) mudar, atualize o sha256 (o gate confere).

export const SHA256_CONTRATO_DEMO = 'de90bcc16a32ab1f94ddee8357ab84bce9b93ef0f8e00662f69a76e4468bb689'

const c = (valor: unknown, clausula: string | null, trecho: string | null, confianca: 'alta' | 'media' | 'baixa' = 'alta') => ({ valor, clausula, trecho, confianca })
const nada = c(null, null, null, 'baixa')

const parcelas = Array.from({ length: 10 }, (_, i) => ({
  numero: i + 1, total_parcelas: 10, tipo: 'mensal', vencimento: `2027-${String(i + 2).padStart(2, '0')}-10`,
  valor_dinheiro: 60000, valor_permuta: null, valor_em_indice: null, clausula: '2.3',
}))

export const LEITURA_DEMO = {
  versao: 'permuta_leitura_v1',
  documento: {
    tipo: c('contrato', null, 'CONTRATO DE EMPREITADA COM PAGAMENTO EM PERMUTA E DINHEIRO'),
    titulo: c('Contrato de empreitada com pagamento em permuta e dinheiro', null, 'CONTRATO DE EMPREITADA COM PAGAMENTO EM PERMUTA E DINHEIRO Nº DEMO-001/2026'),
    numero: c('DEMO-001/2026', null, 'Nº DEMO-001/2026'),
    data_assinatura: c('2026-12-01', null, 'Cidade Exemplo/SC, 01 de dezembro de 2026.'),
    local: c('Cidade Exemplo/SC', null, 'Cidade Exemplo/SC, 01 de dezembro de 2026.'),
    assinatura_digital: nada,
  },
  partes: [
    { papel: 'contratante', nome: c('INCORPORADORA EXEMPLO SPE LTDA', null, 'CONTRATANTE: INCORPORADORA EXEMPLO SPE LTDA, CNPJ 11.222.333/0001-81'), cnpj_cpf: c('11.222.333/0001-81', null, 'CNPJ 11.222.333/0001-81'), representante: c('Ana Exemplo (diretora)', null, 'representada por Ana Exemplo (diretora)'), email: nada, telefone: nada },
    { papel: 'contratada', nome: c('CONSTRUTORA MODELO - DEMO', null, 'CONTRATADA: CONSTRUTORA MODELO - DEMO, CNPJ 22.333.444/0001-05'), cnpj_cpf: c('22.333.444/0001-05', null, 'CNPJ 22.333.444/0001-05'), representante: c('Bruno Modelo (sócio)', null, 'representada por Bruno Modelo (sócio)'), email: nada, telefone: nada },
  ],
  sentido: c('recebemos_imovel', '2.2', 'serão pagos em PERMUTA com o Apartamento 801 da Torre A'),
  objeto: {
    descricao: c('Execução de forro e paredes em gesso acartonado', '1.1', 'Execução de forro e paredes em gesso acartonado no Residencial Jardim Exemplo'),
    obra: c('Residencial Jardim Exemplo', '1.1', 'no Residencial Jardim Exemplo, Rua Fictícia, 100, Centro'),
    endereco: c('Rua Fictícia, 100, Centro, Cidade Exemplo/SC', '1.1', 'Rua Fictícia, 100, Centro, Cidade Exemplo/SC'),
    matricula_cno: nada, quantitativos: [],
  },
  unidades: [{
    edificio: c('Torre A', '2.2', 'Apartamento 801 da Torre A'), unidade: c('Apto 801', '2.2', 'Apartamento 801 da Torre A'),
    vagas: c('1 vaga', '2.2', 'com 1 (uma) vaga de garagem'), area_privativa_m2: c(72.5, '2.2', '72,50 m² de área privativa'),
    valor: c(400000, '2.2', 'avaliado em R$ 400.000,00'), valor_em_indice: nada,
    entrega_prevista: c('2029-06-30', '5.2', 'O Apartamento 801 será entregue à CONTRATADA até 30/06/2029'),
  }],
  valores: {
    total: c(1000000, '2.1', 'O preço global é de R$ 1.000.000,00 (um milhão de reais).'), total_em_indice: nada,
    parte_permuta: { valor: c(400000, '2.2', '40% (quarenta por cento), R$ 400.000,00, serão pagos em PERMUTA'), pct: c(40, '2.2', '40% (quarenta por cento)') },
    parte_dinheiro: { valor: c(600000, '2.3', '60% (sessenta por cento), R$ 600.000,00, serão pagos em DINHEIRO'), pct: c(60, '2.3', '60% (sessenta por cento)') },
    regra_por_nota: { pct_permuta: nada, pct_dinheiro: nada, vencimento_dinheiro: nada },
    corretagem: { valor: nada, forma: nada, vencimentos: nada },
  },
  correcao: {
    indice: c('INCC-M', '3.1', 'reajustadas pelo INCC-M (FGV), com base no índice de novembro/2026'),
    base_mes: c('2026-11', '3.1', 'com base no índice de novembro/2026'), base_valor: nada,
    so_variacao_positiva: c(true, '3.1', 'aplicando-se somente a variação positiva do índice'),
    indice_pos_chaves: nada, juros_pos_chaves_pct_am: nada, sistema_amortizacao: nada,
    quem_e_corrigido: c('parcelas em dinheiro', '3.1', 'As parcelas em dinheiro serão reajustadas pelo INCC-M'),
  },
  parcelas,
  tabela_precos: [],
  prazos: {
    execucao_inicio: c('2027-01-04', '5.1', 'Os serviços serão executados de 04/01/2027 a 20/12/2027.'),
    execucao_fim: c('2027-12-20', '5.1', 'Os serviços serão executados de 04/01/2027 a 20/12/2027.'),
    entrega_imovel: c('2029-06-30', '5.2', 'será entregue à CONTRATADA até 30/06/2029'),
    tolerancia_dias: c(180, '5.2', 'com tolerância de 180 (cento e oitenta) dias'),
    prazo_entrega_material_dias: nada, producao_minima: null,
    escritura_dias_apos: c(60, '5.3', 'escritura do imóvel será outorgada em até 60 (sessenta) dias após a entrega das chaves'),
  },
  obrigacoes: [
    { lado: 'nossa', tipo: 'medicao', descricao: 'Apresentar a medição dos serviços executados', quando: 'até o dia 25 de cada mês', data_limite: null, recorrencia: 'todo dia 25', clausula: '4.1' },
    { lado: 'nossa', tipo: 'nota_fiscal', descricao: 'Emitir a nota fiscal de cada parcela até 5 dias antes do vencimento', quando: '5 dias antes de cada vencimento (dia 5)', data_limite: null, recorrencia: 'todo dia 5', clausula: '2.4' },
    { lado: 'deles', tipo: 'pagamento', descricao: 'Pagar a parcela em dinheiro de R$ 60.000,00', quando: 'dia 10 de cada mês, de fev/2027 a nov/2027', data_limite: '2027-11-10', recorrencia: 'todo dia 10', clausula: '2.3' },
    { lado: 'deles', tipo: 'entrega_imovel', descricao: 'Entregar o Apartamento 801 da Torre A', quando: 'até 30/06/2029 (+180 dias de tolerância)', data_limite: '2029-06-30', recorrencia: null, clausula: '5.2' },
    { lado: 'deles', tipo: 'documento', descricao: 'Outorgar a escritura do Apartamento 801', quando: 'até 60 dias após a entrega das chaves', data_limite: null, recorrencia: null, clausula: '5.3' },
  ],
  penalidades: {
    multa_mora_pct: c(2, '6.1', 'multa de 2% (dois por cento)'), juros_mora_pct_am: c(1, '6.1', 'juros de 1% (um por cento) ao mês'),
    honorarios_pct: nada, multa_rescisao_pct: c(10, '6.2', 'multa de 10% (dez por cento) do valor do contrato'),
    multa_atraso_dia_pct: nada, teto_pct: nada, outras: [],
  },
  retencoes: { inss: c('11% sobre a mão de obra destacada em cada nota', '7.1', 'reterá 11% de INSS sobre a mão de obra destacada em cada nota fiscal'), iss: nada, outras: [] },
  cessao: { permitida: c(true, '8.1', 'poderá ceder o Apartamento 801 a terceiros mediante anuência prévia e escrita'), condicao: c('anuência prévia e escrita da contratante', '8.1', 'mediante anuência prévia e escrita da CONTRATANTE'), taxa_pct: nada },
  garantia: { prazo: c('5 anos', '8.2', 'garante os serviços por 5 (cinco) anos'), descricao: c('art. 618 do Código Civil', '8.2', 'nos termos do art. 618 do Código Civil') },
  foro: c('Comarca de Cidade Exemplo/SC', '9.1', 'Fica eleito o foro da Comarca de Cidade Exemplo/SC.'),
  vinculos: [],
  alertas: [
    { severidade: 'atencao', descricao: 'O índice do mês-base (INCC-M de novembro/2026) não está escrito no contrato: preencha o número para o reajuste sair certo.', clausula: '3.1' },
    { severidade: 'info', descricao: 'A cessão do apartamento depende de anuência escrita da contratante: peça a anuência antes de negociar a unidade.', clausula: '8.1' },
  ],
  resumo_executivo: 'A Construtora Modelo executa forro e paredes em gesso no Residencial Jardim Exemplo por R$ 1.000.000,00. Recebe 40% (R$ 400.000,00) em permuta com o Apto 801 da Torre A, com entrega até 30/06/2029 e 180 dias de tolerância. Os outros 60% (R$ 600.000,00) vêm em 10 parcelas mensais de R$ 60.000,00, de 10/02/2027 a 10/11/2027, corrigidas pelo INCC-M (base nov/2026, só variação positiva). A medição vai até o dia 25 e a nota fiscal sai 5 dias antes de cada vencimento. Atraso de pagamento: multa de 2% e juros de 1% ao mês. Principal risco: o imóvel só chega em 2029 e a cessão depende de anuência.',
}
