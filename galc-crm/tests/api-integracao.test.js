// api-integracao.test.js — handler Pages Functions (functions/api/[[path]].js)
// Sobe o handler em memória com env fake e fetch global mockado simulando o
// PostgREST do Supabase (responde por URL/método, com header content-range).
// NENHUMA rede real: qualquer URL fora do mock recebe 404 de mentira.
//
// Rotas esperadas (docs/whatsapp-meta.md + frontend):
//   POST /api/auth/login        { email, senha } -> 200 + Set-Cookie galc_sessao
//   GET  /api/dashboard         protegido (401 sem sessão)
//   GET  /api/whatsapp/webhook  verificação da Meta (hub.challenge)
// Se o login morar em outra rota, a descoberta abaixo tenta as variantes e
// a divergência deve ser reportada ao coordenador.
import { describe, test, expect, beforeAll, afterAll } from "bun:test";

const EMAIL = "dono@galc.test";
const SENHA = "frase-senha-de-teste-123";
const VERIFY_TOKEN = "verify-token-de-teste";
const enc = new TextEncoder();

// --- Mock do PostgREST -------------------------------------------------------
const chamadasFetch = [];
const fetchOriginal = globalThis.fetch;

function respostaJson(corpo, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

globalThis.fetch = async (url, opcoes = {}) => {
  const u = new URL(String(url));
  const metodo = (opcoes.method ?? "GET").toUpperCase();
  chamadasFetch.push({ metodo, url: u.toString() });

  // Só o Supabase fake é atendido; o resto é 404 sem sair para a rede.
  if (u.hostname !== "projeto-teste.supabase.co") {
    return respostaJson({ erro: "fetch mockado: host não permitido no teste" }, { status: 404 });
  }

  const caminho = u.pathname.replace(/^\/rest\/v1\//, "");
  if (caminho.startsWith("rpc/")) return respostaJson({});

  let corpo = null;
  try { corpo = opcoes.body ? JSON.parse(opcoes.body) : null; } catch { corpo = null; }

  if (metodo === "GET" || metodo === "HEAD") {
    // Tabela vazia: lista vazia + contagem zero no content-range,
    // como o PostgREST responde com Prefer: count=exact.
    return respostaJson([], { headers: { "content-range": "0-0/0" } });
  }
  if (metodo === "POST") {
    const linhas = (Array.isArray(corpo) ? corpo : [corpo ?? {}]).map((l, i) => ({ id: 1000 + i, ...l }));
    return respostaJson(linhas, { status: 201, headers: { "content-range": `0-${linhas.length - 1}/${linhas.length}` } });
  }
  if (metodo === "PATCH" || metodo === "PUT") {
    return respostaJson([{ id: 1, ...(corpo ?? {}) }], { headers: { "content-range": "0-0/1" } });
  }
  if (metodo === "DELETE") {
    return respostaJson([], { headers: { "content-range": "0-0/0" } });
  }
  return respostaJson({ erro: "método não mockado" }, { status: 405 });
};

afterAll(() => {
  globalThis.fetch = fetchOriginal;
});

// --- Handler + env -------------------------------------------------------------

let handler = null;
try {
  const mod = await import("../functions/api/[[path]].js");
  handler = mod.onRequest ?? mod.default ?? null;
  if (!handler) console.warn("[skip] functions/api/[[path]].js sem export onRequest/default");
} catch (e) {
  if (!/cannot find module|module not found/i.test(String(e?.message))) throw e;
  console.warn("[skip] functions/api/[[path]].js ainda não existe");
}
const suite = handler ? describe : describe.skip;

function paraB64(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

let env;
beforeAll(async () => {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const chave = await crypto.subtle.importKey("raw", enc.encode(SENHA), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: 210000 },
    chave,
    256,
  );
  env = {
    SUPABASE_URL: "https://projeto-teste.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-fake-de-teste",
    OWNER_EMAIL: EMAIL,
    OWNER_PASSWORD_HASH: `pbkdf2$210000$${paraB64(salt)}$${paraB64(new Uint8Array(bits))}`,
    SESSION_SECRET: "segredo-de-sessao-de-teste-0123456789abcdef",
    WHATSAPP_TOKEN: "token-whatsapp-fake",
    WHATSAPP_PHONE_NUMBER_ID: "1234567890",
    WHATSAPP_VERIFY_TOKEN: VERIFY_TOKEN,
    WHATSAPP_APP_SECRET: "app-secret-fake",
  };
});

/** Chama o handler como o Cloudflare Pages chamaria. */
async function chamar(caminho, { metodo = "GET", corpo, cookie } = {}) {
  const headers = {};
  if (corpo !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  const request = new Request(`https://crm.test${caminho}`, {
    method: metodo,
    headers,
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const segmentos = new URL(request.url).pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const resposta = await handler({
    request,
    env,
    params: { path: segmentos },
    waitUntil: () => {},
    next: async () => new Response("next", { status: 404 }),
    data: {},
  });
  expect(resposta).toBeInstanceOf(Response);
  return resposta;
}

// Descobre a rota de login uma vez (a esperada é /api/auth/login).
let rotaLogin = null;
async function descobrirRotaLogin() {
  if (rotaLogin) return rotaLogin;
  for (const candidata of ["/api/auth/login", "/api/login", "/api/auth/entrar"]) {
    const r = await chamar(candidata, {
      metodo: "POST",
      corpo: { email: EMAIL, senha: "senha-errada-de-proposito", password: "senha-errada-de-proposito" },
    });
    if (r.status !== 404) {
      rotaLogin = candidata;
      return candidata;
    }
  }
  throw new Error("Rota de login não encontrada (tentado: /api/auth/login, /api/login, /api/auth/entrar)");
}

async function loginCerto() {
  const rota = await descobrirRotaLogin();
  const r = await chamar(rota, {
    metodo: "POST",
    corpo: { email: EMAIL, senha: SENHA, password: SENHA },
  });
  return r;
}

function cookieDaResposta(resposta) {
  const setCookie = resposta.headers.get("set-cookie") ?? "";
  const m = setCookie.match(/([\w-]+=[^;]+)/);
  return { setCookie, cookie: m?.[1] ?? "" };
}

// --- Testes --------------------------------------------------------------------

suite("proteção de rotas", () => {
  test("rota protegida sem sessão responde 401", async () => {
    const r = await chamar("/api/dashboard");
    expect(r.status).toBe(401);
  });

  test("cookie de sessão inventado também responde 401", async () => {
    const r = await chamar("/api/dashboard", { cookie: "galc_sessao=token.inventado" });
    expect(r.status).toBe(401);
  });
});

suite("login do dono", () => {
  test("login com senha errada responde 401 e não entrega cookie", async () => {
    const rota = await descobrirRotaLogin();
    const r = await chamar(rota, {
      metodo: "POST",
      corpo: { email: EMAIL, senha: "senha-errada-456", password: "senha-errada-456" },
    });
    expect(r.status).toBe(401);
    expect(cookieDaResposta(r).setCookie).not.toContain("galc_sessao=");
  });

  test("login certo responde 200 com cookie de sessão HttpOnly", async () => {
    const r = await loginCerto();
    expect(r.status).toBe(200);
    const { setCookie, cookie } = cookieDaResposta(r);
    expect(cookie).toContain("=");
    expect(setCookie.toLowerCase()).toContain("httponly");
  });

  test("GET /api/dashboard com a sessão do login responde 200", async () => {
    const login = await loginCerto();
    const { cookie } = cookieDaResposta(login);
    expect(cookie).not.toBe("");
    const r = await chamar("/api/dashboard", { cookie });
    expect(r.status).toBe(200);
    const corpo = await r.json().catch(() => null);
    expect(corpo).not.toBeNull();
  });
});

suite("webhook do WhatsApp", () => {
  test("GET de verificação com token certo devolve o hub.challenge", async () => {
    const desafio = "desafio-123456";
    const r = await chamar(
      `/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=${desafio}`,
    );
    expect(r.status).toBe(200);
    expect((await r.text()).trim()).toBe(desafio);
  });

  test("GET de verificação com token errado é recusado", async () => {
    const r = await chamar(
      "/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=token-errado&hub.challenge=desafio-123456",
    );
    expect(r.status).not.toBe(200);
    expect([401, 403]).toContain(r.status);
  });

  test("POST sem assinatura da Meta é recusado (nada é processado)", async () => {
    const r = await chamar("/api/whatsapp/webhook", {
      metodo: "POST",
      corpo: { object: "whatsapp_business_account", entry: [] },
    });
    expect([401, 403]).toContain(r.status);
  });
});
