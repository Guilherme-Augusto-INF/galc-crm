// Regressão do deploy de 23/12/2026: upload manual (zip) não compila
// functions/ — o backend vai como _worker.js único; e resposta HTML do
// fallback estático nunca pode ser tratada como sessão válida.
import { describe, test, expect } from 'bun:test';
import worker from '../_worker.js';
import { api } from '../js/api.js';

describe('_worker.js (backend no upload manual)', () => {
  test('/api/auth/me sem variáveis responde 503 JSON, não HTML', async () => {
    const res = await worker.fetch(new Request('https://galccrm.pages.dev/api/auth/me'), {}, {});
    expect(res.status).toBe(503);
    const corpo = await res.json();
    expect(corpo.erro).toBe('configuracao_pendente');
  });

  test('rota fora de /api vai para os assets estáticos', async () => {
    let chamou = false;
    const env = { ASSETS: { fetch: async () => { chamou = true; return new Response('ok'); } } };
    const res = await worker.fetch(new Request('https://galccrm.pages.dev/'), env, {});
    expect(chamou).toBe(true);
    expect(await res.text()).toBe('ok');
  });
});

describe('cliente da API diante de fallback HTML', () => {
  test('HTML 200 em /api/auth/me vira erro 503, nunca "logado"', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async () => new Response('<!doctype html><title>Galc CRM</title>', {
      status: 200, headers: { 'Content-Type': 'text/html' },
    });
    try {
      await expect(api.get('/api/auth/me')).rejects.toMatchObject({ status: 503, code: 'backend_indisponivel' });
    } finally {
      globalThis.fetch = original;
    }
  });
});
