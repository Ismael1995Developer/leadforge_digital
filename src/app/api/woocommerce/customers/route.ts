import { NextRequest, NextResponse } from "next/server";
import { createWooCommerceCustomer } from "@/lib/woocommerce";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { email, firstName, lastName, password, phone, address } = body;

    // Validações
    if (!email || !firstName || !lastName || !password) {
      return NextResponse.json(
        { error: "Campos obrigatórios: email, nome, sobrenome e senha" },
        { status: 400 },
      );
    }

    // Validar formato de email
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return NextResponse.json({ error: "Email inválido" }, { status: 400 });
    }

    // Validar senha (mínimo 6 caracteres)
    if (password.length < 6) {
      return NextResponse.json(
        { error: "A senha deve ter no mínimo 6 caracteres" },
        { status: 400 },
      );
    }

    // Criar cliente no WooCommerce
    const customer = await createWooCommerceCustomer({
      email,
      first_name: firstName,
      last_name: lastName,
      password,
      billing: {
        first_name: firstName,
        last_name: lastName,
        email,
        phone: phone || "",
        address_1: address?.address_1 || "",
        city: address?.city || "",
        state: address?.state || "",
        postcode: address?.postcode || "",
        country: address?.country || "BR",
      },
    });

    if (!customer) {
      return NextResponse.json(
        { error: "Erro ao criar conta. Tente novamente." },
        { status: 500 },
      );
    }

    return NextResponse.json({
      success: true,
      message: "Conta criada com sucesso!",
      customer: {
        id: customer.id,
        email: customer.email,
      },
    });
  } catch (error) {
    console.error("Erro ao processar criação de conta:", error);
    return NextResponse.json(
      { error: "Erro ao processar criação de conta" },
      { status: 500 },
    );
  }
}
