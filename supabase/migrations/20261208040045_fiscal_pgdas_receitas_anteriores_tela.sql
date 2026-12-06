-- Gestão Empresarial · Fiscal · radar RTC item 5 (PGDAS-D Receitas Anteriores à Opção) — fatia 2: a TELA.
-- Módulo RFB "Receitas Anteriores à Opção" (03/12/2026). O cálculo dos 13 meses (receita bruta, RBT12, FS12,
-- Fator R, folha) já existe em fn_fiscal_pgdas_receitas_anteriores (fatia 1 backend, #7859, já na main). Esta
-- migration é ADITIVA e IDEMPOTENTE e só:
--   1) registra a tela /dashboard/fiscal/pgdas-receitas-anteriores em system_screens (para o usuário enxergá-la);
--   2) semeia os textos de ajuda "?" (RD-95) de cada indicador/coluna da tela.
-- Sem DDL de estrutura, sem alterar função/view/policy, sem tocar em dado de cliente. Só seed em tabelas de catálogo.

-- 1) Tela em system_screens (idempotente por rota)
INSERT INTO public.system_screens (rota, area, titulo, descricao_funcional, modulo, estado_real, auditavel_robo, prioridade_monitoramento)
SELECT '/dashboard/fiscal/pgdas-receitas-anteriores', 'gestao_empresarial', 'PGDAS-D · Receitas anteriores à opção',
       'Base de conferência do contador para o módulo RFB Receitas Anteriores à Opção (PGDAS-D): receita bruta mês a mês dos 13 meses anteriores (NF-e/NFS-e), RBT12, folha, FS12 e Fator R, com exportação em CSV. Leitura por empresa, para bater contra o pré-preenchido da Receita Federal.',
       'fiscal', 'pronto', true, 'media'
WHERE NOT EXISTS (SELECT 1 FROM public.system_screens s WHERE s.rota = '/dashboard/fiscal/pgdas-receitas-anteriores');

-- 2) Ajuda de campo "?" (RD-95) — idempotente por chave
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('fiscal.pgdas_receitas.tela','/dashboard/fiscal/pgdas-receitas-anteriores','PGDAS-D Receitas anteriores','PGDAS-D · Receitas anteriores à opção',
  'Tela de leitura: lista, mês a mês, a receita bruta e a folha dos 13 meses anteriores calculadas a partir dos documentos emitidos e da folha registrada no ERP.',
  'Serve para o contador conferir a base contra o pré-preenchido do PGDAS-D (RBT12 e Fator R) no módulo Receitas Anteriores à Opção da RFB, antes de transmitir.',
  '13 meses · Receita bruta R$ 16.850,00 · RBT12 do mês final R$ 16.850,00.',
  'Tratar como valor oficial: é base de conferência; o número que vale é o transmitido no PGDAS-D.',
  'gestao_empresarial',1,'publicado'),
 ('fiscal.pgdas_receitas.kpi_receita13','/dashboard/fiscal/pgdas-receitas-anteriores','PGDAS-D Receitas anteriores · Indicadores','Receita bruta (13 meses)',
  'Soma da receita bruta dos 13 meses do período mostrado.',
  'Dá a visão do total do período que alimenta o RBT12 de cada mês.',
  'R$ 16.850,00','Confundir com o RBT12 de um mês específico (que é a soma dos 12 meses anteriores àquele).',
  'gestao_empresarial',2,'publicado'),
 ('fiscal.pgdas_receitas.kpi_folha13','/dashboard/fiscal/pgdas-receitas-anteriores','PGDAS-D Receitas anteriores · Indicadores','Folha (13 meses)',
  'Soma dos vencimentos da folha registrada nos 13 meses do período.',
  'É a base da folha usada no cálculo do Fator R (folha ÷ receita nos 12 meses).',
  'R$ 0,00','Incluir encargos patronais aqui — esta fatia considera os vencimentos registrados.',
  'gestao_empresarial',3,'publicado'),
 ('fiscal.pgdas_receitas.kpi_rbt12','/dashboard/fiscal/pgdas-receitas-anteriores','PGDAS-D Receitas anteriores · Indicadores','RBT12 (mês final)',
  'Receita bruta acumulada dos 12 meses anteriores ao mês final do período.',
  'É o valor que define a faixa da tabela do Simples e deve bater com o pré-preenchido da RFB.',
  'R$ 16.850,00','Usar a receita de um único mês em vez do acumulado de 12 meses.',
  'gestao_empresarial',4,'publicado'),
 ('fiscal.pgdas_receitas.kpi_fator_r','/dashboard/fiscal/pgdas-receitas-anteriores','PGDAS-D Receitas anteriores · Indicadores','Fator R (mês final)',
  'Razão entre a folha e a receita dos 12 meses anteriores ao mês final, em percentual.',
  'Define se a empresa de serviços tributa pelo Anexo III (Fator R ≥ 28%) ou V (abaixo de 28%).',
  '0,00%','Esquecer que folha zerada leva o Fator R a 0% e empurra para o Anexo V.',
  'gestao_empresarial',5,'publicado'),
 ('fiscal.pgdas_receitas.col_competencia','/dashboard/fiscal/pgdas-receitas-anteriores','PGDAS-D Receitas anteriores · Colunas','Competência',
  'Mês/ano a que se referem os valores da linha.',
  'Organiza a conferência mês a mês do período de 13 meses.',
  '10/2026','Confundir competência com a data de emissão ou de recebimento do documento.',
  'gestao_empresarial',6,'publicado'),
 ('fiscal.pgdas_receitas.col_receita_bruta','/dashboard/fiscal/pgdas-receitas-anteriores','PGDAS-D Receitas anteriores · Colunas','Receita bruta',
  'Receita bruta do mês (soma de NF-e e NFS-e autorizadas, exceto canceladas).',
  'É a base de cada mês que soma no RBT12.',
  'R$ 8.300,00','Incluir documentos cancelados ou não autorizados.',
  'gestao_empresarial',7,'publicado'),
 ('fiscal.pgdas_receitas.col_nfe','/dashboard/fiscal/pgdas-receitas-anteriores','PGDAS-D Receitas anteriores · Colunas','NF-e',
  'Parte da receita do mês vinda de notas de produto (NF-e/NFC-e).',
  'Abre a receita por tipo de documento para a conferência.',
  'R$ 8.300,00','Somar NF-e e NFS-e e comparar com a receita bruta duas vezes.',
  'gestao_empresarial',8,'publicado'),
 ('fiscal.pgdas_receitas.col_nfse','/dashboard/fiscal/pgdas-receitas-anteriores','PGDAS-D Receitas anteriores · Colunas','NFS-e',
  'Parte da receita do mês vinda de notas de serviço (NFS-e).',
  'Abre a receita por tipo de documento para a conferência.',
  'R$ 0,00','Procurar aqui a receita de produtos — essa fica na coluna NF-e.',
  'gestao_empresarial',9,'publicado'),
 ('fiscal.pgdas_receitas.col_rbt12','/dashboard/fiscal/pgdas-receitas-anteriores','PGDAS-D Receitas anteriores · Colunas','RBT12',
  'Receita bruta acumulada dos 12 meses anteriores àquele mês.',
  'Define a faixa da tabela do Simples usada no cálculo daquele mês.',
  'R$ 16.850,00','Usar a receita do mês em vez do acumulado de 12 meses.',
  'gestao_empresarial',10,'publicado'),
 ('fiscal.pgdas_receitas.col_folha','/dashboard/fiscal/pgdas-receitas-anteriores','PGDAS-D Receitas anteriores · Colunas','Folha',
  'Vencimentos da folha registrada no mês.',
  'Compõe a FS12 e o Fator R do período.',
  'R$ 0,00','Confundir com o total de encargos — aqui são os vencimentos.',
  'gestao_empresarial',11,'publicado'),
 ('fiscal.pgdas_receitas.col_fs12','/dashboard/fiscal/pgdas-receitas-anteriores','PGDAS-D Receitas anteriores · Colunas','FS12',
  'Folha de salários acumulada dos 12 meses anteriores àquele mês.',
  'É o numerador do Fator R (FS12 ÷ RBT12).',
  'R$ 0,00','Trocar FS12 (acumulado de 12 meses) pela folha de um único mês.',
  'gestao_empresarial',12,'publicado'),
 ('fiscal.pgdas_receitas.col_fator_r','/dashboard/fiscal/pgdas-receitas-anteriores','PGDAS-D Receitas anteriores · Colunas','Fator R',
  'FS12 dividido pelo RBT12 daquele mês, em percentual.',
  'Mostra, mês a mês, se a empresa de serviços fica no Anexo III (≥ 28%) ou V (< 28%).',
  '0,00%','Ler o Fator R sem folha lançada — virá 0% e indicará Anexo V indevidamente.',
  'gestao_empresarial',13,'publicado')
ON CONFLICT (chave) DO NOTHING;
