#!/usr/bin/env node

/**
 * Script para verificar se o Stripe está configurado corretamente
 */

const fs = require("fs");
const path = require("path");

console.log("🔍 Verificando configuração do Stripe...\n");

// Verificar se existe .env.local ou .env
const envLocalPath = path.join(process.cwd(), ".env.local");
const envPath = path.join(process.cwd(), ".env");
const envExamplePath = path.join(process.cwd(), ".env.local.example");
let envContent = "";
let envFileName = "";

// Se estiver rodando em Docker ou CI, verificar variáveis de ambiente primeiro
const isDocker = process.env.DOCKER === "true" || process.env.CI === "true";
const hasEnvVars =
  process.env.STRIPE_SECRET_KEY &&
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY &&
  process.env.NEXT_PUBLIC_BASE_URL;

if (isDocker || hasEnvVars) {
  console.log(
    "📦 Modo Docker/CI detectado - verificando variáveis de ambiente\n",
  );
  // Usar variáveis de ambiente diretamente
  envContent = "";
  envFileName = ".env";
} else if (fs.existsSync(envLocalPath)) {
  // Ler .env.local se existir (desenvolvimento)
  envContent = fs.readFileSync(envLocalPath, "utf-8");
  envFileName = ".env.local";
} else if (fs.existsSync(envPath)) {
  // Ler .env se existir (produção/Docker local)
  envContent = fs.readFileSync(envPath, "utf-8");
  envFileName = ".env";
} else {
  console.log("❌ Arquivo de variáveis de ambiente não encontrado!");
  console.log(
    "📝 Crie um arquivo .env.local (desenvolvimento) ou .env (Docker/produção) com suas chaves.",
  );
  if (fs.existsSync(envExamplePath)) {
    console.log("   Exemplo disponível em: .env.local.example");
  }
  process.exit(1);
}

// Verificar variáveis necessárias
const requiredVars = [
  "STRIPE_SECRET_KEY",
  "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_BASE_URL",
];

const missing = [];
const found = {};

requiredVars.forEach((varName) => {
  let value = null;

  // Primeiro verificar variáveis de ambiente (Docker/CI)
  if (process.env[varName]) {
    value = process.env[varName].trim();
  } else if (envContent) {
    // Se não estiver em Docker, ler do .env.local
    const regex = new RegExp(`^${varName}=([^\\r\\n]+)`, "m");
    const match = envContent.match(regex);
    if (
      match &&
      match[1] &&
      match[1].trim() &&
      !match[1].includes("SUA_CHAVE")
    ) {
      value = match[1].trim();
    }
  }

  if (value) {
    // Remover possíveis espaços extras ou caracteres especiais
    value = value.replace(/^["']|["']$/g, ""); // Remove aspas se houver

    // Verificar se o valor contém o padrão de outra variável (ex: NEXT_PUBLIC_BASE_URL=...)
    if (value.includes("=") && value.match(/^[A-Z_]+=/)) {
      console.log(`\n❌ ERRO CRÍTICO DETECTADO em ${varName}:`);
      console.log(`   O valor contém outra variável de ambiente!`);
      console.log(`   Valor encontrado: ${value.substring(0, 80)}...`);
      console.log(`\n   Isso geralmente acontece quando:`);
      console.log(`   1. Você copiou várias linhas juntas`);
      console.log(`   2. Há uma quebra de linha faltando`);
      console.log(
        `   3. O arquivo ${envFileName || ".env.local"} está mal formatado`,
      );
      console.log(
        `\n   Exemplo do problema no ${envFileName || ".env.local"}:`,
      );
      console.log(`   ❌ ERRADO:`);
      console.log(`   STRIPE_SECRET_KEY=NEXT_PUBLIC_BASE_URL=sk_test_...`);
      console.log(`\n   ✅ CORRETO:`);
      console.log(`   STRIPE_SECRET_KEY=sk_test_51...`);
      console.log(`   NEXT_PUBLIC_BASE_URL=http://localhost:3000`);
      console.log(`\n   Cada variável deve estar em uma linha separada!\n`);
      missing.push(varName);
      return;
    }

    // Verificar se está usando o nome de outra variável como valor
    if (
      value === "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY" ||
      (value.includes("NEXT_PUBLIC") &&
        !value.startsWith("pk_") &&
        !value.startsWith("sk_"))
    ) {
      console.log(`\n❌ ERRO DETECTADO em ${varName}:`);
      console.log(`   Você está usando o NOME da variável como VALOR!`);
      console.log(`   Valor encontrado: "${value}"`);
      console.log(`\n   ❌ ERRADO no ${envFileName || ".env.local"}:`);
      console.log(`   ${varName}=NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`);
      console.log(`\n   ✅ CORRETO no ${envFileName || ".env.local"}:`);
      if (varName === "STRIPE_SECRET_KEY") {
        console.log(`   ${varName}=sk_test_51...sua_chave_secreta_completa...`);
      } else {
        console.log(`   ${varName}=pk_test_51...sua_chave_publica_completa...`);
      }
      console.log(
        `\n   Use a CHAVE REAL do painel do Stripe, não o nome da variável!\n`,
      );
      missing.push(varName);
    } else if (varName === "STRIPE_SECRET_KEY" && !value.startsWith("sk_")) {
      console.log(`\n⚠️ AVISO em ${varName}:`);
      console.log(`   Valor começa com: ${value.substring(0, 20)}...`);
      console.log(`   Tamanho: ${value.length} caracteres`);
      console.log(`   Deve começar com "sk_test_" ou "sk_live_"`);
      if (value.startsWith("pk_")) {
        console.log(
          `   ⚠️ Você está usando a chave PÚBLICA (pk_) na variável SECRETA!`,
        );
        console.log(
          `   Use a chave SECRETA (sk_) no ${envFileName || ".env.local"}\n`,
        );
      }
      found[varName] = value;
    } else {
      found[varName] = value;
    }
  } else {
    missing.push(varName);
  }
});

console.log("📋 Status das Variáveis:\n");

requiredVars.forEach((varName) => {
  if (missing.includes(varName)) {
    console.log(`   ❌ ${varName}: NÃO CONFIGURADA`);
  } else {
    const value = found[varName];
    const masked = varName.includes("SECRET")
      ? value.substring(0, 12) + "..." + value.substring(value.length - 4)
      : value.substring(0, 12) + "...";
    console.log(`   ✅ ${varName}: ${masked}`);

    // Verificar se é chave de teste ou produção
    if (varName.includes("STRIPE")) {
      if (value.includes("test_")) {
        console.log(`      ⚠️  Modo TESTE - OK para desenvolvimento`);
      } else if (value.includes("live_")) {
        console.log(`      🔴 Modo PRODUÇÃO - Certifique-se que está correto!`);
      } else {
        console.log(`      ⚠️  Formato de chave desconhecido`);
      }
    }
  }
});

if (missing.length > 0) {
  // Se estiver em Docker/CI, apenas avisar mas não falhar
  if (isDocker || process.env.CI === "true") {
    console.log("\n⚠️  Variáveis de ambiente não encontradas durante o build.");
    console.log(
      "   Isso é normal em builds Docker - as variáveis devem ser fornecidas em runtime.",
    );
    console.log("   Variáveis faltantes:\n");
    missing.forEach((varName) => {
      console.log(`   - ${varName}`);
    });
    console.log(
      "\n✅ Build continuará - configure as variáveis no ambiente de produção.\n",
    );
    process.exit(0); // Não falhar em Docker/CI
  } else {
    console.log("\n❌ Faltam variáveis de ambiente!");
    const envFile = envFileName || ".env.local";
    console.log(`   Configure as seguintes variáveis no arquivo ${envFile}:\n`);
    missing.forEach((varName) => {
      console.log(`   - ${varName}`);
    });
    console.log(
      "\n📖 Veja CONFIGURACAO_STRIPE.md para instruções detalhadas.\n",
    );
    process.exit(1);
  }
}

console.log("\n✅ Todas as variáveis estão configuradas!");
console.log("\n🚀 Próximos passos:");
console.log("   1. Instale o Stripe CLI: Veja INSTALACAO_STRIPE_CLI.md");
console.log("   2. Teste localmente: npm run dev");
console.log("   3. Verifique o checkout funcionando");
console.log("\n");
