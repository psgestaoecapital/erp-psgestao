-- RD-95 · Oficina › Recepção (/dashboard/oficina/recepcao): três opções (checkbox) da tela de
-- check-in estavam SEM o "?" de ajuda: "Somente orçamento", o consentimento de pós-venda
-- (LGPD) e "KM não disponível". Esta migration semeia as três chaves; a mesma PR de tela
-- adiciona os <AjudaCampo chave="..."> correspondentes.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('oficina.recepcao.somente_orcamento',
   '/dashboard/oficina/recepcao',
   'Recepção da Oficina',
   'Somente orçamento',
   'Marque quando o cliente só quer um orçamento e o veículo NÃO vai ficar na oficina. O sistema cria só o orçamento e abre o editor, sem gerar OS nem colocar o carro no pátio.',
   'Separa a cotação rápida do serviço de verdade: sem OS aberta à toa e sem o carro aparecer no pátio como se estivesse em atendimento.',
   'Ex.: cliente passa, pede o valor da troca de embreagem e leva o carro — marque "Somente orçamento".',
   'Marcar para um carro que vai ficar na oficina: o veículo não entra no pátio e o serviço fica sem OS para acompanhar.',
   'oficina', 10, 'publicado'),
  ('oficina.recepcao.aceita_posvenda',
   '/dashboard/oficina/recepcao',
   'Recepção da Oficina',
   'Aceita contato de pós-venda',
   'Marque só se o cliente autorizar receber contato futuro sobre o veículo (lembrete de revisão, retorno). É opcional e pode ficar desmarcado.',
   'Registra o consentimento do cliente (LGPD) para usar o WhatsApp além deste serviço; sem a marcação, o contato serve apenas para avisar sobre a OS atual.',
   'Ex.: cliente concorda em receber lembrete da próxima revisão em 6 meses — marque a opção.',
   'Marcar sem o cliente ter autorizado: contato de pós-venda sem consentimento desrespeita a LGPD.',
   'oficina', 11, 'publicado'),
  ('oficina.recepcao.km_indisponivel',
   '/dashboard/oficina/recepcao',
   'Recepção da Oficina',
   'KM não disponível',
   'Marque quando não deu para ler a quilometragem (painel não liga, hodômetro sem leitura). Ao marcar, o campo KM fica em branco de propósito.',
   'Separa "esqueceu de anotar o KM" de "não deu para ler": com a opção marcada o sistema não cobra o KM nem avisa que falta.',
   'Ex.: painel digital apagado na entrada — marque "KM não disponível" em vez de deixar o campo vazio sem explicação.',
   'Deixar o KM vazio sem marcar a opção: o sistema avisa que falta o KM e você perde o histórico de quilometragem do carro.',
   'oficina', 12, 'publicado')
ON CONFLICT (chave) DO NOTHING;
