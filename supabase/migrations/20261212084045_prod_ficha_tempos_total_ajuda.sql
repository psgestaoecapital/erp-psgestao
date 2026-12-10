-- Indústria · Ficha de tempos do produto (tela 78, req 42f91df6): "?" (RD-95) para o Tempo total do produto
-- (soma dos tempos das operações) e o R$/kg total da mão de obra. Aditiva e idempotente (ON CONFLICT DO NOTHING):
-- só acrescenta duas chaves de ajuda; não toca dado de cliente nem estrutura.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('produtividade.ficha_tempos.tempo_total','/dashboard/produtividade/ficha-tempos','Ficha de tempos','Tempo total do produto',
  'Não se preenche: é calculado somando o tempo de cada operação (posto) da rota, em segundos por quilo (seg/kg).',
  'Mostra quanto tempo de trabalho entra em 1 kg do produto, somando todos os postos. Cada posto usa o tempo PADRÃO quando já aprovado; senão, a média medida. A memória de cálculo mostra, posto a posto, de onde vem a soma.',
  '9 Tirar da câmara 1,20 + 22 Tirar o coxão mole 3,40 + … = 18,60 seg/kg (= 0,31 min/kg)',
  'Comparar o total de produtos com rotas diferentes sem olhar a memória: posto sem tempo não entra na soma e o total fica parcial.',
  'industria',100,'publicado'),
 ('produtividade.ficha_tempos.custo_total','/dashboard/produtividade/ficha-tempos','Ficha de tempos','R$/kg total (mão de obra)',
  'Não se preenche: é a soma do R$/kg de mão de obra de cada operação (posto) da rota.',
  'Mostra o custo de mão de obra por quilo do produto acabado, somando todos os postos. Cada parcela vem do tempo medido do posto × custo/hora do cargo (ficha do RH).',
  'R$ 0,1850 + R$ 0,2100 + … = R$ 0,62 /kg',
  'Posto sem cargo ou sem custo/hora definido fica fora da soma: o total aparece como parcial até fechar o cargo de todos os postos.',
  'industria',110,'publicado')
ON CONFLICT (chave) DO NOTHING;
