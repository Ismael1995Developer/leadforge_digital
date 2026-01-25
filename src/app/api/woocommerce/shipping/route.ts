import { NextRequest, NextResponse } from "next/server";
import {
  getWooCommerceConfig,
  createAuthenticatedUrl,
} from "@/lib/woocommerce";

interface ShippingOption {
  name: string;
  price: number;
  days: number;
  method_id: string;
}

export async function POST(request: NextRequest) {
  // #region agent log
  fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      location: "shipping/route.ts:12",
      message: "POST entry",
      data: {},
      timestamp: Date.now(),
      sessionId: "debug-session",
      runId: "run1",
      hypothesisId: "A",
    }),
  }).catch(() => {});
  // #endregion
  try {
    const { cep, productId, quantity = 1 } = await request.json();
    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "shipping/route.ts:15",
        message: "Request params received",
        data: {
          cep,
          productId,
          quantity,
          cepLength: cep?.replace(/\D/g, "")?.length,
        },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "A",
      }),
    }).catch(() => {});
    // #endregion

    if (!cep || cep.replace(/\D/g, "").length !== 8) {
      // #region agent log
      fetch(
        "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            location: "shipping/route.ts:18",
            message: "Invalid CEP",
            data: { cep, cepLength: cep?.replace(/\D/g, "")?.length },
            timestamp: Date.now(),
            sessionId: "debug-session",
            runId: "run1",
            hypothesisId: "A",
          }),
        },
      ).catch(() => {});
      // #endregion
      return NextResponse.json({ error: "CEP inválido" }, { status: 400 });
    }

    if (!productId) {
      // #region agent log
      fetch(
        "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            location: "shipping/route.ts:26",
            message: "Missing productId",
            data: { productId },
            timestamp: Date.now(),
            sessionId: "debug-session",
            runId: "run1",
            hypothesisId: "A",
          }),
        },
      ).catch(() => {});
      // #endregion
      return NextResponse.json(
        { error: "ID do produto é obrigatório" },
        { status: 400 },
      );
    }

    const config = getWooCommerceConfig();
    const cepNumbers = cep.replace(/\D/g, "");
    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "shipping/route.ts:32",
        message: "CEP normalized",
        data: { cepNumbers, originCep: process.env.SHIPPING_ORIGIN_CEP },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "D",
      }),
    }).catch(() => {});
    // #endregion

    // Buscar informações do produto da API do WordPress
    const productUrl = createAuthenticatedUrl(
      config,
      `products/${productId}`,
      {},
    );

    const productResponse = await fetch(productUrl, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      cache: "no-store",
    });

    if (!productResponse.ok) {
      const errorText = await productResponse.text();
      console.error("Erro ao buscar produto:", {
        status: productResponse.status,
        statusText: productResponse.statusText,
        error: errorText,
      });
      throw new Error(
        `Erro ao buscar produto: ${productResponse.status} ${productResponse.statusText}`,
      );
    }

    const product = await productResponse.json();

    // Extrair informações necessárias para cálculo de frete
    interface MetaDataItem {
      key: string;
      value: string | number | boolean;
    }
    const getMetaValue = (key: string): string | null => {
      const meta = product.meta_data?.find((m: MetaDataItem) => m.key === key);
      return meta ? String(meta.value) : null;
    };

    // Dados do produto para cálculo de frete
    const weight = parseFloat(
      getMetaValue("_weight") || getMetaValue("weight") || "0.5",
    );
    const length = parseFloat(
      getMetaValue("_length") || getMetaValue("length") || "20",
    );
    const width = parseFloat(
      getMetaValue("_width") || getMetaValue("width") || "20",
    );
    const height = parseFloat(
      getMetaValue("_height") || getMetaValue("height") || "20",
    );
    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "shipping/route.ts:69",
        message: "Product dimensions extracted",
        data: {
          weight,
          length,
          width,
          height,
          weightValid: weight > 0,
          lengthValid: length > 0,
          widthValid: width > 0,
          heightValid: height > 0,
        },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "C",
      }),
    }).catch(() => {});
    // #endregion

    // Validar dimensões mínimas
    if (weight <= 0 || length <= 0 || width <= 0 || height <= 0) {
      console.warn("Dimensões inválidas do produto, usando valores padrão");
      // #region agent log
      fetch(
        "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            location: "shipping/route.ts:75",
            message: "Invalid dimensions detected",
            data: { weight, length, width, height },
            timestamp: Date.now(),
            sessionId: "debug-session",
            runId: "run1",
            hypothesisId: "C",
          }),
        },
      ).catch(() => {});
      // #endregion
    }

    // CEP de origem (pode ser configurado via variável de ambiente)
    const originCep = process.env.SHIPPING_ORIGIN_CEP || "01310100"; // CEP padrão (Av. Paulista, SP)

    // Calcular frete usando API dos Correios
    // Usando a API pública dos Correios (não requer autenticação para consulta simples)
    const shippingOptions: ShippingOption[] = [];

    try {
      // Formato XML para API dos Correios
      const correiosUrl =
        "https://ws.correios.com.br/calculador/CalcPrecoPrazo.aspx";

      // Serviços dos Correios
      const services = [
        { code: "04014", name: "SEDEX", method_id: "sedex" },
        { code: "04510", name: "PAC", method_id: "pac" },
        { code: "04782", name: "SEDEX 10", method_id: "sedex10" },
      ];

      // Calcular para cada serviço
      for (const service of services) {
        // #region agent log
        fetch(
          "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              location: "shipping/route.ts:97",
              message: "Processing service",
              data: { serviceName: service.name, serviceCode: service.code },
              timestamp: Date.now(),
              sessionId: "debug-session",
              runId: "run1",
              hypothesisId: "A",
            }),
          },
        ).catch(() => {});
        // #endregion
        try {
          const correiosParams = new URLSearchParams({
            nCdEmpresa: "",
            sDsSenha: "",
            nCdServico: service.code,
            sCepOrigem: originCep,
            sCepDestino: cepNumbers,
            nVlPeso: weight.toString(),
            nCdFormato: "1", // 1 = Caixa/Pacote
            nVlComprimento: length.toString(),
            nVlAltura: height.toString(),
            nVlLargura: width.toString(),
            nVlDiametro: "0",
            sCdMaoPropria: "N",
            nVlValorDeclarado: "0",
            sCdAvisoRecebimento: "N",
            StrRetorno: "xml",
          });
          // #region agent log
          fetch(
            "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                location: "shipping/route.ts:115",
                message: "Correios params prepared",
                data: {
                  serviceName: service.name,
                  originCep,
                  destCep: cepNumbers,
                  weight,
                  length,
                  width,
                  height,
                },
                timestamp: Date.now(),
                sessionId: "debug-session",
                runId: "run1",
                hypothesisId: "A",
              }),
            },
          ).catch(() => {});
          // #endregion

          // Criar AbortController para timeout
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 10000); // 10 segundos

          const correiosResponse = await fetch(
            `${correiosUrl}?${correiosParams.toString()}`,
            {
              method: "GET",
              headers: {
                "Content-Type": "application/xml",
              },
              cache: "no-store",
              signal: controller.signal,
            },
          ).finally(() => {
            clearTimeout(timeoutId);
          });
          // #region agent log
          fetch(
            "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                location: "shipping/route.ts:133",
                message: "Correios response received",
                data: {
                  serviceName: service.name,
                  status: correiosResponse.status,
                  statusText: correiosResponse.statusText,
                  ok: correiosResponse.ok,
                },
                timestamp: Date.now(),
                sessionId: "debug-session",
                runId: "run1",
                hypothesisId: "A",
              }),
            },
          ).catch(() => {});
          // #endregion

          if (correiosResponse.ok) {
            const xmlText = await correiosResponse.text();
            // #region agent log
            fetch(
              "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  location: "shipping/route.ts:137",
                  message: "XML text received",
                  data: {
                    serviceName: service.name,
                    xmlLength: xmlText.length,
                    xmlPreview: xmlText.substring(0, 500),
                  },
                  timestamp: Date.now(),
                  sessionId: "debug-session",
                  runId: "run1",
                  hypothesisId: "B",
                }),
              },
            ).catch(() => {});
            // #endregion

            // Parse XML simples
            const priceMatch = xmlText.match(/<Valor>([^<]+)<\/Valor>/);
            const daysMatch = xmlText.match(
              /<PrazoEntrega>([^<]+)<\/PrazoEntrega>/,
            );
            const errorMatch = xmlText.match(/<Erro>([^<]+)<\/Erro>/);
            const errorMsgMatch = xmlText.match(/<MsgErro>([^<]+)<\/MsgErro>/);
            // #region agent log
            fetch(
              "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  location: "shipping/route.ts:143",
                  message: "XML parsing results",
                  data: {
                    serviceName: service.name,
                    hasPriceMatch: !!priceMatch,
                    hasDaysMatch: !!daysMatch,
                    hasErrorMatch: !!errorMatch,
                    hasErrorMsgMatch: !!errorMsgMatch,
                    priceValue: priceMatch ? priceMatch[1] : null,
                    daysValue: daysMatch ? daysMatch[1] : null,
                    errorCode: errorMatch ? errorMatch[1] : null,
                    errorMsg: errorMsgMatch ? errorMsgMatch[1] : null,
                  },
                  timestamp: Date.now(),
                  sessionId: "debug-session",
                  runId: "run1",
                  hypothesisId: "B",
                }),
              },
            ).catch(() => {});
            // #endregion

            if (errorMatch || errorMsgMatch) {
              const errorCode = errorMatch ? errorMatch[1] : "";
              const errorMsg = errorMsgMatch ? errorMsgMatch[1] : "";
              // #region agent log
              fetch(
                "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    location: "shipping/route.ts:147",
                    message: "Correios error detected",
                    data: { serviceName: service.name, errorCode, errorMsg },
                    timestamp: Date.now(),
                    sessionId: "debug-session",
                    runId: "run1",
                    hypothesisId: "A",
                  }),
                },
              ).catch(() => {});
              // #endregion
              console.warn(
                `Erro dos Correios para ${service.name}:`,
                errorCode,
                errorMsg,
              );
              continue; // Continuar para o próximo serviço
            }

            if (priceMatch && daysMatch) {
              const price = parseFloat(priceMatch[1].replace(",", "."));
              const days = parseInt(daysMatch[1]);
              // #region agent log
              fetch(
                "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    location: "shipping/route.ts:155",
                    message: "Price and days parsed",
                    data: {
                      serviceName: service.name,
                      price,
                      days,
                      priceValid: price > 0 && !isNaN(price),
                      daysValid: days > 0 && !isNaN(days),
                    },
                    timestamp: Date.now(),
                    sessionId: "debug-session",
                    runId: "run1",
                    hypothesisId: "B",
                  }),
                },
              ).catch(() => {});
              // #endregion

              if (price > 0 && !isNaN(price) && days > 0 && !isNaN(days)) {
                shippingOptions.push({
                  name: service.name,
                  price: price,
                  days: days,
                  method_id: service.method_id,
                });
                // #region agent log
                fetch(
                  "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
                  {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      location: "shipping/route.ts:162",
                      message: "Shipping option added",
                      data: {
                        serviceName: service.name,
                        price,
                        days,
                        optionsCount: shippingOptions.length,
                      },
                      timestamp: Date.now(),
                      sessionId: "debug-session",
                      runId: "run1",
                      hypothesisId: "B",
                    }),
                  },
                ).catch(() => {});
                // #endregion
              }
            } else {
              // #region agent log
              fetch(
                "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    location: "shipping/route.ts:167",
                    message: "No price or days match found",
                    data: {
                      serviceName: service.name,
                      hasPriceMatch: !!priceMatch,
                      hasDaysMatch: !!daysMatch,
                    },
                    timestamp: Date.now(),
                    sessionId: "debug-session",
                    runId: "run1",
                    hypothesisId: "B",
                  }),
                },
              ).catch(() => {});
              // #endregion
            }
          } else {
            // #region agent log
            fetch(
              "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  location: "shipping/route.ts:171",
                  message: "Correios response not OK",
                  data: {
                    serviceName: service.name,
                    status: correiosResponse.status,
                    statusText: correiosResponse.statusText,
                  },
                  timestamp: Date.now(),
                  sessionId: "debug-session",
                  runId: "run1",
                  hypothesisId: "A",
                }),
              },
            ).catch(() => {});
            // #endregion
            console.warn(
              `Resposta não OK dos Correios para ${service.name}:`,
              correiosResponse.status,
            );
          }
        } catch (serviceError) {
          // #region agent log
          fetch(
            "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                location: "shipping/route.ts:175",
                message: "Service error caught",
                data: {
                  serviceName: service.name,
                  errorName:
                    serviceError instanceof Error
                      ? serviceError.name
                      : "unknown",
                  errorMessage:
                    serviceError instanceof Error
                      ? serviceError.message
                      : "unknown",
                },
                timestamp: Date.now(),
                sessionId: "debug-session",
                runId: "run1",
                hypothesisId: "A",
              }),
            },
          ).catch(() => {});
          // #endregion
          console.error(`Erro ao calcular ${service.name}:`, serviceError);
          // Continuar para o próximo serviço
        }
      }

      // Se não conseguiu calcular nenhum frete, retornar erro
      if (shippingOptions.length === 0) {
        // #region agent log
        fetch(
          "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              location: "shipping/route.ts:177",
              message: "No shipping options calculated",
              data: {
                shippingOptionsCount: shippingOptions.length,
                cep: cepNumbers,
                originCep,
                weight,
                length,
                width,
                height,
              },
              timestamp: Date.now(),
              sessionId: "debug-session",
              runId: "run1",
              hypothesisId: "A",
            }),
          },
        ).catch(() => {});
        // #endregion
        return NextResponse.json(
          {
            error: "Não foi possível calcular o frete para este CEP",
            message:
              "Verifique se o CEP está correto e tente novamente. Se o problema persistir, entre em contato conosco.",
          },
          { status: 400 },
        );
      }

      // Ordenar por preço (menor para maior)
      shippingOptions.sort((a, b) => a.price - b.price);

      // #region agent log
      fetch(
        "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            location: "shipping/route.ts:191",
            message: "Success response prepared",
            data: {
              shippingOptionsCount: shippingOptions.length,
              options: shippingOptions.map((o) => ({
                name: o.name,
                price: o.price,
                days: o.days,
              })),
            },
            timestamp: Date.now(),
            sessionId: "debug-session",
            runId: "run1",
            hypothesisId: "A",
          }),
        },
      ).catch(() => {});
      // #endregion
      return NextResponse.json({
        success: true,
        shippingOptions,
        cep: cepNumbers,
        product: {
          weight,
          dimensions: { length, width, height },
        },
      });
    } catch (correiosError: unknown) {
      // #region agent log
      fetch(
        "http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            location: "shipping/route.ts:200",
            message: "Correios error caught",
            data: {
              errorName:
                correiosError instanceof Error ? correiosError.name : "unknown",
              errorMessage:
                correiosError instanceof Error
                  ? correiosError.message
                  : "unknown",
            },
            timestamp: Date.now(),
            sessionId: "debug-session",
            runId: "run1",
            hypothesisId: "A",
          }),
        },
      ).catch(() => {});
      // #endregion
      console.error("Erro ao calcular frete via Correios:", correiosError);

      return NextResponse.json(
        {
          error: "Erro ao calcular frete",
          message:
            correiosError instanceof Error
              ? correiosError.message
              : "Erro ao calcular frete. Verifique se o CEP está correto e tente novamente.",
        },
        { status: 500 },
      );
    }
  } catch (error: unknown) {
    // #region agent log
    fetch("http://127.0.0.1:7243/ingest/40b390d5-3ddb-4659-a756-e8ea464909b5", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location: "shipping/route.ts:213",
        message: "Outer error caught",
        data: {
          errorName: error instanceof Error ? error.name : "unknown",
          errorMessage: error instanceof Error ? error.message : "unknown",
        },
        timestamp: Date.now(),
        sessionId: "debug-session",
        runId: "run1",
        hypothesisId: "A",
      }),
    }).catch(() => {});
    // #endregion
    console.error("Erro ao calcular frete:", error);
    return NextResponse.json(
      {
        error: "Erro ao calcular frete",
        message: error instanceof Error ? error.message : "Erro desconhecido",
      },
      { status: 500 },
    );
  }
}
