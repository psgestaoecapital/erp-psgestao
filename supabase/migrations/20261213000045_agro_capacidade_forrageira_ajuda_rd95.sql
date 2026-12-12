-- RD-95: "?" do seletor Forrageira do modal "Capacidade ideal" (erp_pec_area · lotação do piquete).
-- Reusado em Pasto & Lotação e na aba Piquetes (Rebanho). Catálogo de ajuda — aditivo e idempotente.
-- Code: auditor_pdca_1
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES (
  'agro.capacidade.forrageira',
  '/dashboard/agro/pasto',
  'Agro',
  'Forrageira',
  'A forrageira (capim) do piquete. Escolher uma pré-preenche o UA/ha de referência cadastrado para ela; você ainda pode ajustar o valor à mão. Pode deixar "— não informada —".',
  'Define o UA/ha de referência pela espécie de pasto: cada forrageira tem um potencial de lotação diferente (um capim de alta produção suporta mais UA/ha que um de baixa). A sugestão agiliza o preenchimento, mas não trava.',
  'Escolher "Mombaça (2,5 UA/ha)" sugere 2,5 em UA/ha; num piquete de 10 ha isso vira 25 UA total.',
  'Esperar que a forrageira trave o valor — ela só sugere; o UA/ha e o UA total continuam editáveis. Nenhuma forrageira cadastrada: cadastre em Pasto & Lotação antes.',
  'agro',
  0
)
ON CONFLICT (chave) DO NOTHING;
