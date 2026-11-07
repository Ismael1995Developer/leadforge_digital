import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { HubError } from "@backend/lib/client-hub/errors";

export function hubResponse(error: unknown): NextResponse {
  if (error instanceof HubError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status },
    );
  }
  if (error instanceof ZodError) {
    return NextResponse.json(
      { error: "Revise os dados e tente de novo." },
      { status: 400 },
    );
  }
  const status =
    error instanceof Error && "status" in error
      ? Number((error as { status?: number }).status)
      : 500;
  if (status === 401 || status === 403) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Acesso negado" },
      { status },
    );
  }
  return NextResponse.json(
    { error: "Não foi possível concluir a operação." },
    { status: 500 },
  );
}
