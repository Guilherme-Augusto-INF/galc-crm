// Autenticação do Galc CRM (usuário único: o dono) via Supabase Auth.
//
// O backend faz proxy do Supabase Auth: o navegador nunca vê token nenhum
// no JavaScript da página. Login/refresh acontecem aqui no servidor e os
// tokens viajam só em cookies HttpOnly + Secure + SameSite=Lax:
//   galc_access   — access_token do Supabase (Max-Age = expires_in, teto 1h)
//   galc_refresh  — refresh_token do Supabase (Max-Age 30 dias)
// Em cada requisição autenticada o access é validado no Supabase
// (GET /auth/v1/user); expirado, o refresh renova a sessão e os cookies
// novos voltam na resposta. Só entra quem for o OWNER_EMAIL — mesmo que
// exista outro usuário no Supabase Auth, ele não passa daqui.
//
// Envs: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY (pública por desenho; é a
// chave que o Auth aceita como apikey), OWNER_EMAIL.

import { ErroHttp } from './http.js';

export const NOME_COOKIE_ACCESS = 'galc_access';
export const NOME_COOKIE_REFRESH = 'galc_refresh';
const NOME_COOKIE_ANTIGO = 'galc_sessao'; // sessão HMAC antiga; só limpa
export const DURACAO_REFRESH_SEGUNDOS = 30 * 24 * 60 * 60; // 30 dias
const TETO_ACCESS_SEGUNDOS = 3600;

function baseAuth(env) {
  return String(env?.SUPABASE_URL ?? '').replace(/\/+$/, '');
}

function headersAuth(env, extras = {}) {
  return {
    apikey: env?.SUPABASE_PUBLISHABLE_KEY ?? '',
    'Content-Type': 'application/json',
    ...extras,
  };
}

function erroAuthIndisponivel() {
  return new ErroHttp(
    502,
    'auth_indisponivel',
    'O serviço de autenticação não respondeu. Tente de novo em instantes.',
  );
}

export function emailDoDono(env) {
  return String(env?.OWNER_EMAIL ?? '').trim().toLowerCase();
}

export function ehDono(env, email) {
  const dono = emailDoDono(env);
  return dono !== '' && String(email ?? '').trim().toLowerCase() === dono;
}

// --- cookies ----------------------------------------------------------------

export function lerCookies(request) {
  const cabecalho = request.headers.get('cookie') ?? '';
  const cookies = {};
  for (const parte of cabecalho.split(';')) {
    const [chave, ...resto] = parte.trim().split('=');
    if (chave) cookies[chave] = resto.join('=') || null;
  }
  return {
    access: cookies[NOME_COOKIE_ACCESS] ?? null,
    refresh: cookies[NOME_COOKIE_REFRESH] ?? null,
  };
}

function cookie(nome, valor, maxAge) {
  return `${nome}=${valor}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

// sessao: resposta do Supabase Auth { access_token, refresh_token, expires_in }
export function montarCookiesSessao(sessao) {
  const expiresIn = Number(sessao?.expires_in);
  const maxAgeAccess =
    Number.isFinite(expiresIn) && expiresIn > 0
      ? Math.min(Math.floor(expiresIn), TETO_ACCESS_SEGUNDOS)
      : TETO_ACCESS_SEGUNDOS;
  return [
    cookie(NOME_COOKIE_ACCESS, sessao.access_token, maxAgeAccess),
    cookie(NOME_COOKIE_REFRESH, sessao.refresh_token, DURACAO_REFRESH_SEGUNDOS),
  ];
}

export function limparCookiesSessao() {
  return [
    cookie(NOME_COOKIE_ACCESS, '', 0),
    cookie(NOME_COOKIE_REFRESH, '', 0),
    cookie(NOME_COOKIE_ANTIGO, '', 0),
  ];
}

// --- chamadas ao Supabase Auth ----------------------------------------------

async function pedirToken(env, grantType, corpo, fetchFn) {
  let resposta;
  try {
    resposta = await fetchFn(`${baseAuth(env)}/auth/v1/token?grant_type=${grantType}`, {
      method: 'POST',
      headers: headersAuth(env),
      body: JSON.stringify(corpo),
    });
  } catch {
    throw erroAuthIndisponivel();
  }
  if (resposta.status >= 500) throw erroAuthIndisponivel();
  if (!resposta.ok) return null; // 400/401: credencial/refresh inválido
  const sessao = await resposta.json().catch(() => null);
  if (!sessao?.access_token || !sessao?.refresh_token) throw erroAuthIndisponivel();
  return sessao;
}

export async function entrarComSenha(env, email, senha, fetchFn = fetch) {
  return pedirToken(env, 'password', { email, password: senha }, fetchFn);
}

export async function renovarSessao(env, refreshToken, fetchFn = fetch) {
  return pedirToken(env, 'refresh_token', { refresh_token: refreshToken }, fetchFn);
}

export async function usuarioDoToken(env, accessToken, fetchFn = fetch) {
  let resposta;
  try {
    resposta = await fetchFn(`${baseAuth(env)}/auth/v1/user`, {
      method: 'GET',
      headers: headersAuth(env, { Authorization: `Bearer ${accessToken}` }),
    });
  } catch {
    throw erroAuthIndisponivel();
  }
  if (resposta.status >= 500) throw erroAuthIndisponivel();
  if (!resposta.ok) return null; // 401/403: token inválido/expirado
  return resposta.json().catch(() => null);
}

// Best-effort: revoga a sessão no Supabase; nunca lança.
export async function sair(env, accessToken, fetchFn = fetch) {
  if (!accessToken) return;
  try {
    await fetchFn(`${baseAuth(env)}/auth/v1/logout`, {
      method: 'POST',
      headers: headersAuth(env, { Authorization: `Bearer ${accessToken}` }),
    });
  } catch {
    /* best-effort */
  }
}

// Pede o e-mail de recuperação. 4xx (usuário inexistente etc.) é ok
// silencioso para não vazar se o e-mail existe; só rede/5xx lança.
export async function pedirRecuperacao(env, email, redirectTo, fetchFn = fetch) {
  let resposta;
  try {
    resposta = await fetchFn(
      `${baseAuth(env)}/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`,
      {
        method: 'POST',
        headers: headersAuth(env),
        body: JSON.stringify({ email }),
      },
    );
  } catch {
    throw erroAuthIndisponivel();
  }
  if (resposta.status >= 500) throw erroAuthIndisponivel();
  return true;
}

// --- guarda de rota ----------------------------------------------------------

// Retorna { email, cookies } se a sessão é do dono; cookies traz os
// Set-Cookie novos quando houve refresh (senão []). Sem sessão válida: null.
export async function autenticar(request, env, fetchFn = fetch) {
  const { access, refresh } = lerCookies(request);

  if (access) {
    const usuario = await usuarioDoToken(env, access, fetchFn);
    if (usuario && ehDono(env, usuario.email)) {
      return { email: emailDoDono(env), cookies: [] };
    }
    // Access de outro usuário ou inválido: tenta o refresh abaixo (se o
    // refresh for de outro usuário, ele é revogado e recusado).
  }

  if (refresh) {
    const sessao = await renovarSessao(env, refresh, fetchFn);
    if (sessao) {
      if (ehDono(env, sessao.user?.email)) {
        return { email: emailDoDono(env), cookies: montarCookiesSessao(sessao) };
      }
      await sair(env, sessao.access_token, fetchFn);
    }
  }

  return null;
}
