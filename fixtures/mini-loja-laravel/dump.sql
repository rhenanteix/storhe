-- Dump de exemplo da mini loja Laravel (fixture da Sto**rhe**).
-- Dados fictícios para testar o leitor de dump: nenhum dado real aqui.
-- A coluna clientes.senha existe de propósito: o leitor deve descartá-la
-- e o valor nunca pode aparecer em artefato nenhum.

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS=0;

CREATE TABLE `categorias` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `nome` varchar(255) NOT NULL,
  `slug` varchar(255) NOT NULL,
  `created_at` timestamp NULL DEFAULT NULL,
  `updated_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `categorias_slug_unique` (`slug`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO `categorias` (`id`, `nome`, `slug`, `created_at`, `updated_at`) VALUES
(1, 'Camisetas', 'camisetas', '2024-01-05 10:00:00', '2024-01-05 10:00:00'),
(2, 'Calças', 'calcas', '2024-01-05 10:00:00', '2024-01-05 10:00:00'),
(3, 'Acessórios', 'acessorios', '2024-01-05 10:00:00', '2024-01-05 10:00:00');

CREATE TABLE `produtos` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `categoria_id` bigint unsigned DEFAULT NULL,
  `nome` varchar(255) NOT NULL,
  `slug` varchar(255) NOT NULL,
  `descricao` text,
  `preco` decimal(10,2) NOT NULL,
  `preco_promocional` decimal(10,2) DEFAULT NULL,
  `estoque` int NOT NULL DEFAULT '0',
  `imagem` varchar(255) DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT NULL,
  `updated_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `produtos_slug_unique` (`slug`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO `produtos` (`id`, `categoria_id`, `nome`, `slug`, `descricao`, `preco`, `preco_promocional`, `estoque`, `imagem`, `created_at`, `updated_at`) VALUES
(1, 1, 'Camiseta Básica', 'camiseta-basica', 'Camiseta d\'algodão penteado, modelagem reta.', 79.90, 59.90, 120, 'produtos/camiseta-basica.jpg', '2024-01-06 09:00:00', '2024-02-01 09:00:00'),
(2, 1, 'Camiseta Estampada', 'camiseta-estampada', 'Estampa exclusiva da coleção ''Vale''.', 99.90, NULL, 80, 'produtos/camiseta-estampada.jpg', '2024-01-06 09:05:00', '2024-02-01 09:05:00'),
(3, 2, 'Calça Jeans', 'calca-jeans', 'Jeans com elastano, cinco bolsos.', 189.90, 149.90, 45, NULL, '2024-01-07 11:00:00', '2024-02-02 11:00:00'),
(4, 2, 'Bermuda de Sarja', 'bermuda-sarja', NULL, 129.90, NULL, 0, NULL, '2024-01-07 11:10:00', '2024-02-02 11:10:00'),
(5, 3, 'Boné Trucker', 'bone-trucker', 'Aba curva, ajuste snapback.', 69.90, NULL, 200, 'produtos/bone-trucker.jpg', '2024-01-08 08:00:00', '2024-02-03 08:00:00'),
(6, 3, 'Meia Cano Alto (kit 3 pares)', 'meia-cano-alto-kit-3', 'Kit com 3 pares, algodão e poliamida.', 49.90, 39.90, 350, NULL, '2024-01-08 08:05:00', '2024-02-03 08:05:00');

CREATE TABLE `produto_variacoes` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `produto_id` bigint unsigned NOT NULL,
  `nome` varchar(255) NOT NULL,
  `sku` varchar(255) NOT NULL,
  `preco` decimal(10,2) DEFAULT NULL,
  `estoque` int NOT NULL DEFAULT '0',
  `created_at` timestamp NULL DEFAULT NULL,
  `updated_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `produto_variacoes_sku_unique` (`sku`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO `produto_variacoes` (`id`, `produto_id`, `nome`, `sku`, `preco`, `estoque`, `created_at`, `updated_at`) VALUES
(1, 1, 'P / Branco', 'CAM-BAS-P-BRA', 59.90, 40, '2024-01-06 09:10:00', '2024-02-01 09:10:00'),
(2, 1, 'M / Branco', 'CAM-BAS-M-BRA', 59.90, 50, '2024-01-06 09:10:00', '2024-02-01 09:10:00'),
(3, 1, 'G / Preto', 'CAM-BAS-G-PRE', 64.90, 30, '2024-01-06 09:10:00', '2024-02-01 09:10:00'),
(4, 2, 'M / Estampa Vale', 'CAM-EST-M-VAL', 99.90, 80, '2024-01-06 09:15:00', '2024-02-01 09:15:00');

CREATE TABLE `clientes` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `nome` varchar(255) NOT NULL,
  `email` varchar(255) NOT NULL,
  `senha` varchar(255) DEFAULT NULL,
  `documento` varchar(20) DEFAULT NULL,
  `telefone` varchar(20) DEFAULT NULL,
  `remember_token` varchar(100) DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT NULL,
  `updated_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `clientes_email_unique` (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO `clientes` (`id`, `nome`, `email`, `senha`, `documento`, `telefone`, `remember_token`, `created_at`, `updated_at`) VALUES
(1, 'Maria Exemplo', 'maria.exemplo@exemplo.com.br', 'hash-fake-da-fixture-1-nao-usar', '111.222.333-44', '11999990001', 'token-fake-1', '2024-02-10 14:00:00', '2024-02-10 14:00:00'),
(2, 'João Exemplo', 'joao.exemplo@exemplo.com.br', 'hash-fake-da-fixture-2-nao-usar', '555.666.777-88', '11999990002', NULL, '2024-02-11 15:00:00', '2024-02-11 15:00:00'),
(3, 'Ana Exemplo', 'ana.exemplo@exemplo.com.br', 'hash-fake-da-fixture-3-nao-usar', NULL, NULL, NULL, '2024-02-12 16:00:00', '2024-02-12 16:00:00');

CREATE TABLE `cupons` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `codigo` varchar(255) NOT NULL,
  `desconto_percentual` decimal(5,2) NOT NULL,
  `validade` date DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT NULL,
  `updated_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `cupons_codigo_unique` (`codigo`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO `cupons` VALUES
(1, 'BEMVINDO10', 10.00, '2025-12-31', '2024-01-10 10:00:00', '2024-01-10 10:00:00'),
(2, 'VALE15', 15.00, '2025-06-30', '2024-01-10 10:05:00', '2024-01-10 10:05:00');

CREATE TABLE `pedidos` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `cliente_id` bigint unsigned NOT NULL,
  `status` varchar(255) NOT NULL,
  `total` decimal(10,2) NOT NULL,
  `desconto` decimal(10,2) NOT NULL DEFAULT '0.00',
  `frete` decimal(10,2) NOT NULL DEFAULT '0.00',
  `created_at` timestamp NULL DEFAULT NULL,
  `updated_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO `pedidos` (`id`, `cliente_id`, `status`, `total`, `desconto`, `frete`, `created_at`, `updated_at`) VALUES
(1, 1, 'entregue', 339.70, 0.00, 0.00, '2024-03-01 10:00:00', '2024-03-05 10:00:00'),
(2, 2, 'entregue', 161.82, 17.98, 19.90, '2024-03-02 11:00:00', '2024-03-06 11:00:00'),
(3, 1, 'cancelado', 69.90, 0.00, 14.90, '2024-03-03 12:00:00', '2024-03-03 13:00:00'),
(4, 3, 'pago', 449.55, 49.95, 0.00, '2024-03-04 13:00:00', '2024-03-04 14:00:00');

CREATE TABLE `pedido_itens` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `pedido_id` bigint unsigned NOT NULL,
  `produto_id` bigint unsigned DEFAULT NULL,
  `quantidade` int NOT NULL,
  `preco_unitario` decimal(10,2) NOT NULL,
  `created_at` timestamp NULL DEFAULT NULL,
  `updated_at` timestamp NULL DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO `pedido_itens` (`id`, `pedido_id`, `produto_id`, `quantidade`, `preco_unitario`, `created_at`, `updated_at`) VALUES
(1, 1, 3, 1, 149.90, '2024-03-01 10:00:00', '2024-03-01 10:00:00'),
(2, 1, 1, 2, 59.90, '2024-03-01 10:00:00', '2024-03-01 10:00:00'),
(3, 1, 5, 1, 69.90, '2024-03-01 10:00:00', '2024-03-01 10:00:00'),
(4, 2, 2, 1, 99.90, '2024-03-02 11:00:00', '2024-03-02 11:00:00'),
(5, 2, 1, 1, 59.90, '2024-03-02 11:00:00', '2024-03-02 11:00:00'),
(6, 3, 5, 1, 69.90, '2024-03-03 12:00:00', '2024-03-03 12:00:00'),
(7, 4, 3, 3, 149.90, '2024-03-04 13:00:00', '2024-03-04 13:00:00');

SET FOREIGN_KEY_CHECKS=1;
