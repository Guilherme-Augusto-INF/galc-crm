// whatsapp.test.js — WhatsApp Cloud API (functions/_lib/whatsapp.js)
// Módulo: { dentroDaJanela24h, verificarAssinatura, statusWhatsApp }
// Assinaturas ASSUMIDAS (primárias):
//   dentroDaJanela24h(ultimaMensagemEm, agora?) -> boolean
//   verificarAssinatura(corpoRaw, assinaturaHeader, appSecret) -> Promise<boolean>
//     assinatura no formato da Meta: "sha256=<hex do HMAC-SHA256 do corpo cru>"
//   statusWhatsApp(env) -> { conectado: boolean, ... } (sem env = não conectado)
// Adaptadores tentam variantes prováveis de ordem/tipo; o comportamento
// (janela de 24h, HMAC confere/não confere, sem credencial não conecta)
// é o que está sendo testado. Nenhuma chamada de rede real.
import { describe, test, expect } from "bun:test";

let mod = null;
try {
  mod = await import("../functions/_lib/whatsapp.js");
} catch (e) {
  if (!/cannot find module|module not found/i.test(String(e?.message))) throw e;
  console.warn("[skip] functions/_lib/whatsapp.js ainda não existe");
}
const suite = mod ? describe : describe.skip;

const enc = new TextEncoder();
const HORA = 60 * 60 * 1000;

async function hmacHex(segredo, corpo) {
  const chave = await crypto.subtle.importKey(
    "raw", enc.encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", chave, enc.encode(corpo));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// --- dentroDaJanela24h ------------------------------------------------------

async function janelaAdaptada(ultima, agora) {
  const tentativas = [
    [ultima, agora],
    [ultima],
    [{ ultimo_contato_em: ultima, agora }],
    [{ ultimaMensagemEm: ultima, agora }],
  ];
  for (const args of tentativas) {
    try {
      const r = await mod.dentroDaJanela24h(...args);
      if (typeof r === "boolean") return r;
    } catch { /* próxima variante */ }
  }
  throw new Error("dentroDaJanela24h: nenhuma variante devolveu boolean");
}

suite("dentroDaJanela24h", () => {
  const agora = new Date("2026-12-23T12:00:00.000Z");

  test("mensagem de 23h atrás está dentro da janela", async () => {
    const ultima = new Date(agora.getTime() - 23 * HORA).toISOString();
    expect(await janelaAdaptada(ultima, agora)).toBe(true);
  });

  test("mensagem de 25h atrás está fora da janela", async () => {
    const ultima = new Date(agora.getTime() - 25 * HORA).toISOString();
    expect(await janelaAdaptada(ultima, agora)).toBe(false);
  });

  test("sem data (nunca falou) está fora da janela", async () => {
    expect(await janelaAdaptada(null, agora)).toBe(false);
    expect(await janelaAdaptada(undefined, agora)).toBe(false);
    expect(await janelaAdaptada("", agora)).toBe(false);
  });

  test("aceita Date e timestamp, não só string ISO", async () => {
    expect(await janelaAdaptada(new Date(agora.getTime() - 1 * HORA), agora)).toBe(true);
    expect(await janelaAdaptada(agora.getTime() - 30 * HORA, agora)).toBe(false);
  });
});

// --- verificarAssinatura ----------------------------------------------------
// Descobre a ordem de argumentos com um vetor sabidamente válido; depois usa
// a MESMA ordem para o vetor inválido (senão o teste não prova nada).

const APP_SECRET = "app-secret-de-teste";
const CORPO = JSON.stringify({ object: "whatsapp_business_account", entry: [] });

async function ordemAssinatura() {
  const hex = await hmacHex(APP_SECRET, CORPO);
  const header = `sha256=${hex}`;
  const variantes = [
    [CORPO, header, APP_SECRET],
    [CORPO, hex, APP_SECRET],
    [APP_SECRET, CORPO, header],
    [header, CORPO, APP_SECRET],
    [{ corpo: CORPO, assinatura: header, segredo: APP_SECRET }],
    [{ rawBody: CORPO, signature: header, appSecret: APP_SECRET }],
  ];
  for (const args of variantes) {
    try {
      if ((await mod.verificarAssinatura(...args)) === true) return { args, header, hex };
    } catch { /* próxima variante */ }
  }
  return null;
}

suite("verificarAssinatura (HMAC do webhook)", () => {
  test("assinatura correta da Meta é aceita", async () => {
    expect(await ordemAssinatura()).not.toBeNull();
  });

  test("assinatura errada é recusada", async () => {
    const descoberta = await ordemAssinatura();
    expect(descoberta).not.toBeNull();
    const hexErrado = await hmacHex("outro-segredo", CORPO);
    const argsErrados = descoberta.args.map((a) => {
      if (typeof a === "string") return a.replace(descoberta.hex, hexErrado);
      if (a && typeof a === "object") {
        return Object.fromEntries(
          Object.entries(a).map(([k, v]) => [k, typeof v === "string" ? v.replace(descoberta.hex, hexErrado) : v]),
        );
      }
      return a;
    });
    expect(await mod.verificarAssinatura(...argsErrados)).toBe(false);
  });

  test("corpo adulterado depois de assinado é recusado", async () => {
    const descoberta = await ordemAssinatura();
    expect(descoberta).not.toBeNull();
    const corpoAdulterado = CORPO.replace("whatsapp_business_account", "outra_coisa");
    const args = descoberta.args.map((a) => {
      if (a === CORPO) return corpoAdulterado;
      if (a && typeof a === "object") {
        return Object.fromEntries(
          Object.entries(a).map(([k, v]) => [k, v === CORPO ? corpoAdulterado : v]),
        );
      }
      return a;
    });
    expect(await mod.verificarAssinatura(...args)).toBe(false);
  });

  test("sem assinatura é recusado", async () => {
    const descoberta = await ordemAssinatura();
    expect(descoberta).not.toBeNull();
    const args = descoberta.args.map((a) => {
      if (typeof a === "string" && a.includes(descoberta.hex)) return "";
      if (a && typeof a === "object") {
        return Object.fromEntries(
          Object.entries(a).map(([k, v]) =>
            typeof v === "string" && v.includes(descoberta.hex) ? [k, ""] : [k, v],
          ),
        );
      }
      return a;
    });
    expect(await mod.verificarAssinatura(...args)).toBe(false);
  });
});

// --- statusWhatsApp -----------------------------------------------------------

function conectadoDe(status) {
  if (typeof status === "boolean") return status;
  if (typeof status === "string") return /conectado|ativo|ok/i.test(status) && !/não|nao|desconectado/i.test(status);
  if (status && typeof status === "object") {
    if (typeof status.conectado === "boolean") return status.conectado;
    if (typeof status.configurado === "boolean") return status.configurado;
    if (typeof status.ativo === "boolean") return status.ativo;
    if (typeof status.status === "string") return conectadoDe(status.status);
  }
  return undefined;
}

async function statusAdaptado(env) {
  for (const args of [[env], []]) {
    try {
      const conectado = conectadoDe(await mod.statusWhatsApp(...args));
      if (conectado !== undefined) return conectado;
    } catch { /* próxima variante */ }
  }
  throw new Error("statusWhatsApp: retorno não reconhecido (esperado { conectado: boolean } ou similar)");
}

suite("statusWhatsApp", () => {
  test("sem variáveis de ambiente = não conectado (nunca simula conexão)", async () => {
    expect(await statusAdaptado({})).toBe(false);
    expect(await statusAdaptado({ WHATSAPP_TOKEN: "", WHATSAPP_PHONE_NUMBER_ID: "" })).toBe(false);
  });

  test("com token e phone number id = conectado/configurado", async () => {
    const env = {
      WHATSAPP_TOKEN: "token-de-teste",
      WHATSAPP_PHONE_NUMBER_ID: "1234567890",
      WHATSAPP_VERIFY_TOKEN: "verify-de-teste",
      WHATSAPP_APP_SECRET: APP_SECRET,
    };
    expect(await statusAdaptado(env)).toBe(true);
  });
});
