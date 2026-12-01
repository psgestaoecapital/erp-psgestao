-- FC PISOS (company_id b202b50f-37cb-462e-accf-126869de49f0) · cadastro em massa de alíquota de ISS por município
-- para o serviço 07.05 (NFS-e em vários municípios). SÓ DADOS da própria empresa (fiscal_iss_municipio). Não altera
-- fn_fiscal_iss_cadastrar, fn_fiscal_iss_resolver nem a tabela global fiscal_iss_municipio_aliquota.
--
-- Fonte dos valores: alíquotas aplicadas pela própria FC em 93 NFS-e emitidas (16/02–25/11/2026, ISS retido pelo
-- tomador; o ISS recalculado bateu). NÃO é fonte oficial da prefeitura — registrado na observação.
--
-- Regra (RD-38): em migration não há auth.uid(), então repete-se a regra da fn_fiscal_iss_cadastrar em SQL direto
-- (guarda por company_id literal da FC). codigo_lc116 = '07.05' (igual às 3 linhas já existentes da FC, que é o que o
-- resolver casa exatamente em fiscal_iss_municipio). vigencia_inicio = 2026-11-30.
--
-- IDEMPOTENTE: fecha a vigência aberta anterior só quando a alíquota MUDA; insere só quando não há linha ativa da
-- mesma empresa/município/07.05 com a MESMA alíquota. Rodar 2× não duplica.
--
-- NÃO cadastra: Ponta Grossa (4119905), Lages (4209300), Paraíso (4212239) — já existem e conferem; nem Jundiaí/SP,
-- Condor/RS, Sulina/PR — pendentes de decisão da sócia.

DO $$
DECLARE
  v_fc  constant uuid := 'b202b50f-37cb-462e-accf-126869de49f0';
  v_ini constant date := DATE '2026-11-30';
BEGIN
  -- conserto-main: pula quando a FC não existe (vagas do banco de testes têm o schema sem as empresas reais; sem isto
  -- o seed grava/casa dado de empresa inexistente e o check-migration-empresa-real-guarda reprova — main gates vermelho).
  IF NOT EXISTS (SELECT 1 FROM public.companies WHERE id = v_fc) THEN RETURN; END IF;
  CREATE TEMP TABLE _fc_iss(ibge text, aliq numeric, notas text) ON COMMIT DROP;
  INSERT INTO _fc_iss(ibge, aliq, notas) VALUES
    ('2910727', 5.00, '101'),            -- Eunápolis/BA
    ('5203906', 5.00, '308'),            -- Buriti Alegre/GO
    ('3136652', 2.00, '499'),            -- Juatuba/MG
    ('3154606', 5.00, '224, 229'),       -- Ribeirão das Neves/MG
    ('3167202', 3.00, '84, 178'),        -- Sete Lagoas/MG
    ('3170206', 2.00, '501'),            -- Uberlândia/MG
    ('5000708', 5.00, '267'),            -- Anastácio/MS
    ('5003702', 5.00, '325, 491'),       -- Dourados/MS
    ('5004601', 5.00, '364, 401'),       -- Itaquiraí/MS
    ('4104303', 5.00, '95'),             -- Campo Mourão/PR
    ('4105508', 3.00, '323'),            -- Cianorte/PR
    ('4106902', 5.00, '419'),            -- Curitiba/PR
    ('4105300', 4.00, '466'),            -- Céu Azul/PR
    ('4108403', 4.00, '485, 497'),       -- Francisco Beltrão/PR
    ('4109906', 3.00, '137'),            -- Icaraíma/PR
    ('4110409', 5.00, '349, 378'),       -- Indianópolis/PR
    ('4111902', 3.00, '426'),            -- Jaguapitã/PR
    ('4113205', 5.00, '306'),            -- Lapa/PR
    ('4115200', 3.00, '362'),            -- Maringá/PR
    ('4118501', 2.00, '468'),            -- Pato Branco/PR
    ('4122404', 5.00, '428'),            -- Rolândia/PR
    ('4123402', 3.00, '130'),            -- Santa Fé/PR
    ('4125209', 3.50, '369, 370'),       -- São Jorge D'Oeste/PR
    ('4125506', 2.50, '167'),            -- São José dos Pinhais/PR
    ('4127106', 5.00, '252, 420'),       -- Telêmaco Borba/PR
    ('4127205', 3.00, '379'),            -- Terra Boa/PR
    ('4127700', 3.00, '409, 489'),       -- Toledo/PR
    ('4300406', 3.00, '294'),            -- Alegrete/RS
    ('4307005', 5.00, '226'),            -- Erechim/RS
    ('4308706', 2.50, '146'),            -- Gaurama/RS
    ('4309654', 5.00, '453, 455, 481'),  -- Hulha Negra/RS
    ('4311403', 2.50, '482'),            -- Lajeado/RS
    ('4311809', 3.00, '391'),            -- Marau/RS
    ('4320800', 2.00, '280'),            -- Soledade/RS
    ('4318309', 3.00, '435'),            -- São Gabriel/RS
    ('4201273', 4.00, '504'),            -- Arabutã/SC
    ('4202008', 2.50, '463'),            -- Balneário Camboriú/SC
    ('4203600', 5.00, '451, 490'),       -- Campos Novos/SC
    ('4203907', 3.00, '388, 486'),       -- Capinzal/SC
    ('4204202', 2.00, '415, 429'),       -- Chapecó/SC
    ('4204301', 2.00, '316, 493, 503'),  -- Concórdia/SC
    ('4206702', 3.00, '471'),            -- Herval D'Oeste/SC
    ('4207684', 3.00, '91, 502'),        -- Ipuaçu/SC
    ('4208401', 3.00, '210'),            -- Itapiranga/SC
    ('4211603', 4.00, '334'),            -- Nova Veneza/SC
    ('4212601', 3.00, '206'),            -- Peritiba/SC
    ('4212908', 2.00, '108'),            -- Pinhalzinho/SC
    ('4213500', 5.00, '344, 423'),       -- Porto Belo/SC
    ('4216602', 3.00, '302'),            -- São José/SC
    ('4216255', 2.00, '266, 410'),       -- São João do Oeste/SC
    ('4217204', 2.50, '168, 496'),       -- São Miguel do Oeste/SC
    ('4219507', 3.00, '288'),            -- Xanxerê/SC
    ('3503307', 5.00, '494'),            -- Araras/SP
    ('3505807', 3.00, '289, 467'),       -- Bastos/SP
    ('3509502', 5.00, '366, 374'),       -- Campinas/SP
    ('3511409', 5.00, '119'),            -- Cerqueira César/SP
    ('3527108', 2.00, '372'),            -- Lins/SP
    ('3541604', 2.00, '427'),            -- Promissão/SP
    ('3550308', 5.00, '258, 477');       -- São Paulo/SP

  -- 1) fecha a vigência aberta anterior da EMPRESA só quando a alíquota MUDA (igual à fn_fiscal_iss_cadastrar)
  UPDATE fiscal_iss_municipio m
     SET vigencia_fim = v_ini - 1
    FROM _fc_iss n
   WHERE m.company_id = v_fc AND m.codigo_ibge = n.ibge AND m.codigo_lc116 = '07.05'
     AND m.vigencia_fim IS NULL AND m.vigencia_inicio < v_ini
     AND m.aliquota <> round(n.aliq, 4);

  -- 2) insere só quando não há linha ATIVA da mesma empresa/município/07.05 com a MESMA alíquota (idempotência)
  INSERT INTO fiscal_iss_municipio (
    company_id, codigo_ibge, codigo_lc116, aliquota, retido_na_fonte,
    vigencia_inicio, fonte, informado_por, observacao)
  SELECT v_fc, n.ibge, '07.05', round(n.aliq, 4), true,
         v_ini, 'cadastro_empresa', 'Jordana Carolina Richter (PS)',
         'Aliquota aplicada pela FC nas NFS-e ' || n.notas
           || ' (07.05.01, ISS retido pelo tomador). Fonte: notas emitidas, nao e fonte oficial.'
    FROM _fc_iss n
   WHERE NOT EXISTS (
     SELECT 1 FROM fiscal_iss_municipio m
      WHERE m.company_id = v_fc AND m.codigo_ibge = n.ibge AND m.codigo_lc116 = '07.05'
        AND m.vigencia_fim IS NULL AND m.aliquota = round(n.aliq, 4));
END $$;
