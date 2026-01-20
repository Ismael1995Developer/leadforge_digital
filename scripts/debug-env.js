#!/usr/bin/env node

/**
 * Script para debugar variáveis de ambiente
 */

console.log("🔍 Verificando variáveis de ambiente do Stripe...\n");

// Verificar STRIPE_SECRET_KEY
const secretKey = process.env.STRIPE_SECRET_KEY;
if (secretKey) {
  console.log("✅ STRIPE_SECRET_KEY encontrada:");
  console.log(`   Tipo: ${typeof secretKey}`);
  console.log(`   Tamanho: ${secretKey.length} caracteres`);
  console.log(`   Começa com: ${secretKey.substring(0, 15)}...`);
  console.log(
    `   É chave secreta (sk_): ${secretKey.startsWith("sk_") ? "✅ SIM" : "❌ NÃO"}`,
  );
  console.log(
    `   É chave pública (pk_): ${secretKey.startsWith("pk_") ? "⚠️ SIM (ERRADO!)" : "✅ NÃO"}`,
  );

  if (secretKey.includes("NEXT_PUBLIC")) {
    console.log("\n❌ PROBLEMA DETECTADO:");
    console.log("   A variável STRIPE_SECRET_KEY contém o texto 'NEXT_PUBLIC'");
    console.log(
      "   Isso significa que provavelmente você está usando o nome da variável errada.",
    );
    console.log(
      "\n   Verifique seu arquivo de variáveis de ambiente (.env.local ou .env):",
    );
    console.log(
      "   ❌ ERRADO: STRIPE_SECRET_KEY=NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
    );
    console.log("   ✅ CORRETO: STRIPE_SECRET_KEY=sk_test_...");
  }
} else {
  console.log("❌ STRIPE_SECRET_KEY não encontrada!");
}

console.log("");

// Verificar NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
const publicKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
if (publicKey) {
  console.log("✅ NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY encontrada:");
  console.log(`   Começa com: ${publicKey.substring(0, 15)}...`);
  console.log(
    `   É chave pública (pk_): ${publicKey.startsWith("pk_") ? "✅ SIM" : "❌ NÃO"}`,
  );
} else {
  console.log("❌ NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY não encontrada!");
}

console.log("");

// Listar todas as variáveis relacionadas ao Stripe
console.log("📋 Todas as variáveis de ambiente relacionadas ao Stripe:");
const stripeVars = Object.keys(process.env)
  .filter((key) => key.includes("STRIPE") || key.includes("stripe"))
  .map((key) => {
    const value = process.env[key];
    const preview = value ? value.substring(0, 20) + "..." : "(vazia)";
    return `   ${key}: ${preview}`;
  });

if (stripeVars.length > 0) {
  stripeVars.forEach((v) => console.log(v));
} else {
  console.log("   Nenhuma variável encontrada!");
}

console.log(
  "\n💡 Dica: Este script não carrega os arquivos .env.local ou .env automaticamente.",
);
console.log(
  "   Execute no ambiente do Next.js ou verifique o arquivo manualmente.\n",
);
