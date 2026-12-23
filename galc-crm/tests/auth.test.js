// auth.test.js — senha do dono (PBKDF2) e cookie de sessão (HMAC)
// Módulo: functions/_lib/auth.js { verificarSenha, criarSessao, verificarSessao }
//
// Assinaturas ASSUMIDAS (primárias):
//   verificarSenha(senha, hashArmazenado)      -> Promise<boolean>
//   criarSessao(email, sessionSecret)          -> Promise<string> (token)
//   verificarSessao(token, sessionSecret)      -> Promise<object|null|boolean>
// Hash: 'pbkdf2$iteracoes$saltB64$hashB64' (PBKDF2-SHA256).
// Se a assinatura real divergir, os adaptadores abaixo tentam as variantes
// mais prováveis e o teste continua valendo pelo comportamento; a divergência
// deve ser reportada ao coordenador (não editar o arquivo alheio).
import { describe, test, expect, beforeAll } from "bun:test";

let mod = null;
try {
  mod = await import("../functions/_lib/auth.js");
} catch (e) {
  if (!/cannot find module|module not found/i.test(String(e?.message))) throw e;
  console.warn("[skip] functions/_lib/auth.js ainda não existe");
}
const suite = mod ? describe : describe.skip;

const EMAIL = "dono@galc.test";
const SENHA = "frase-senha-de-teste-123";
const SECRET = "segredo-de-sessao-de-teste-0123456789abcdef";
const enc = new TextEncoder();

function paraB64(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
function paraB64Url(bytes) {
  return paraB64(bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
function deB64Url(texto) {
  const b64 = texto.replaceAll("-", "+").replaceAll("_", "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Gera um hash no formato documentado, igual ao scripts/gerar-credenciais.mjs. */
async function gerarHash(senha, iteracoes = 210000) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const chave = await crypto.subtle.importKey("raw", enc.encode(senha), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: iteracoes },
    chave,
    256,
  );
  return `pbkdf2$${iteracoes}$${paraB64(salt)}$${paraB64(new Uint8Array(bits))}`;
}

let HASH;
beforeAll(async () => {
  HASH = await gerarHash(SENHA);
});

// --- Adaptadores de assinatura -------------------------------------------

async function verificarSenhaAdaptado(senha, hash) {
  try {
    const r = await mod.verificarSenha(senha, hash);
    if (typeof r === "boolean") return r;
  } catch { /* tenta a ordem inversa */ }
  return await mod.verificarSenha(hash, senha);
}

function extrairToken(resultado) {
  if (typeof resultado === "string" && resultado.length > 0) {
    // Pode vir como cookie completo: "nome=valor; Path=/; HttpOnly"
    const m = resultado.match(/^[\w-]+=([^;]+)/);
    return resultado.includes(";") && m ? m[1] : resultado;
  }
  if (resultado && typeof resultado === "object") {
    return extrairToken(resultado.token ?? resultado.cookie ?? resultado.valor ?? resultado.sessao ?? "");
  }
  return "";
}

const envFake = { OWNER_EMAIL: EMAIL, SESSION_SECRET: SECRET };
const tentativasCriar = () => [
  [EMAIL, SECRET],
  [{ email: EMAIL }, SECRET],
  [SECRET, EMAIL],
  [envFake],
  [{ email: EMAIL, secret: SECRET }],
  [{ email: EMAIL, SESSION_SECRET: SECRET }],
];

async function criarToken() {
  for (const args of tentativasCriar()) {
    try {
      const token = extrairToken(await mod.criarSessao(...args));
      if (token && (await sessaoValida(token))) return token;
    } catch { /* próxima variante */ }
  }
  throw new Error(
    "criarSessao: nenhuma variante de assinatura produziu token aceito por verificarSessao " +
      "(tentado: (email,secret), ({email},secret), (secret,email), (env), ({email,secret}))",
  );
}

function resultadoValido(r) {
  return r === true || (r !== null && typeof r === "object");
}

async function sessaoValida(token, secret = SECRET) {
  const tentativas = [
    [token, secret],
    [{ token }, secret],
    [`sessao=${token}`, secret],
    [new Request("https://crm.test/api/dashboard", { headers: { cookie: `sessao=${token}` } }), secret],
    [{ OWNER_EMAIL: EMAIL, SESSION_SECRET: secret }, token],
  ];
  for (const args of tentativas) {
    try {
      if (resultadoValido(await mod.verificarSessao(...args))) return true;
    } catch { /* próxima variante */ }
  }
  return false;
}

// --- Testes ----------------------------------------------------------------

suite("verificarSenha (PBKDF2)", () => {
  test("hash gerado está no formato documentado", () => {
    expect(HASH).toMatch(/^pbkdf2\$210000\$[A-Za-z0-9+/]+={0,2}\$[A-Za-z0-9+/]+={0,2}$/);
  });

  test("senha certa é aceita", async () => {
    expect(await verificarSenhaAdaptado(SENHA, HASH)).toBe(true);
  });

  test("senha errada é recusada", async () => {
    expect(await verificarSenhaAdaptado("senha-errada-456", HASH)).toBe(false);
    expect(await verificarSenhaAdaptado("", HASH)).toBe(false);
  });

  test("hash malformado é recusado sem explodir", async () => {
    expect(await verificarSenhaAdaptado(SENHA, "lixo")).toBe(false);
    expect(await verificarSenhaAdaptado(SENHA, "")).toBe(false);
  });
});

suite("sessão (cookie HMAC)", () => {
  test("sessão criada é aceita na verificação", async () => {
    const token = await criarToken();
    expect(token.length).toBeGreaterThan(10);
    expect(await sessaoValida(token)).toBe(true);
  });

  test("token adulterado é recusado", async () => {
    const token = await criarToken();
    const meio = Math.floor(token.length / 2);
    const adulterado =
      token.slice(0, meio) + (token[meio] === "A" ? "B" : "A") + token.slice(meio + 1);
    expect(adulterado).not.toBe(token);
    expect(await sessaoValida(adulterado)).toBe(false);
  });

  test("token assinado com outro segredo é recusado", async () => {
    const token = await criarToken();
    expect(await sessaoValida(token, "outro-segredo-completamente-diferente")).toBe(false);
  });

  test("sessão expirada é recusada", async () => {
    // Estratégia 1: pedir expiração no passado pela própria API pública.
    const passado = Math.floor(Date.now() / 1000) - 3600;
    const tentativasExpiradas = [
      [EMAIL, SECRET, -3600],
      [EMAIL, SECRET, { ttl: -1 }],
      [EMAIL, SECRET, { ttlSegundos: -1 }],
      [EMAIL, SECRET, { expiraEm: passado }],
      [{ email: EMAIL, ttlSegundos: -1 }, SECRET],
      [{ email: EMAIL, exp: passado }, SECRET],
    ];
    for (const args of tentativasExpiradas) {
      try {
        const token = extrairToken(await mod.criarSessao(...args));
        if (token && !(await sessaoValida(token))) return; // expirada recusada ✓
      } catch { /* próxima variante */ }
    }

    // Estratégia 2: remontar o payload com exp no passado e re-assinar com
    // HMAC-SHA256 (formato payloadB64Url.assinaturaB64Url). Só vale se a
    // remontagem SEM mexer no payload for aceita (prova que a assinatura
    // confere); aí a recusa da versão expirada é por expiração, não formato.
    const token = await criarToken();
    const partes = token.split(".");
    if (partes.length >= 2) {
      try {
        const payload = JSON.parse(new TextDecoder().decode(deB64Url(partes[0])));
        const assinar = async (payloadObj) => {
          const corpo = paraB64Url(enc.encode(JSON.stringify(payloadObj)));
          const chave = await crypto.subtle.importKey(
            "raw", enc.encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
          );
          const sig = await crypto.subtle.sign("HMAC", chave, enc.encode(corpo));
          return `${corpo}.${paraB64Url(new Uint8Array(sig))}`;
        };
        if (await sessaoValida(await assinar(payload))) {
          const expirado = await assinar({ ...payload, exp: passado, iat: passado - 3600 });
          expect(await sessaoValida(expirado)).toBe(false);
          return;
        }
      } catch { /* cai para o erro abaixo */ }
    }

    throw new Error(
      "Não foi possível produzir uma sessão expirada pela API pública de criarSessao " +
        "(sem parâmetro de TTL/expiração reconhecido e payload não remontável). " +
        "Divergência a confirmar com o autor de auth.js: como testar expiração?",
    );
  });
});
