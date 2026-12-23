// Chaves do Supabase: a nova sb_secret_ não é JWT e vai só no header apikey
// (em Authorization Bearer o Supabase rejeita com "Invalid JWT"); a legada
// service_role (JWT) precisa dos dois headers para o PostgREST ignorar o RLS.
import { describe, test, expect } from 'bun:test';
import { criarCliente } from '../functions/_lib/supabase.js';

function fetchQueCaptura(captura) {
  return async (url, opcoes) => {
    captura.url = url;
    captura.headers = opcoes.headers;
    return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}

describe('headers da chave do Supabase', () => {
  test('sb_secret_ vai só em apikey, sem Authorization', async () => {
    const captura = {};
    const cliente = criarCliente(
      { SUPABASE_URL: 'https://exemplo.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_teste' },
      fetchQueCaptura(captura),
    );
    await cliente.select('leads');
    expect(captura.headers.apikey).toBe('sb_secret_teste');
    expect(captura.headers.Authorization).toBeUndefined();
  });

  test('service_role legada (JWT) vai em apikey + Bearer', async () => {
    const captura = {};
    const cliente = criarCliente(
      { SUPABASE_URL: 'https://exemplo.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'eyJhbGciOiJIUzI1NiJ9.teste.teste' },
      fetchQueCaptura(captura),
    );
    await cliente.select('leads');
    expect(captura.headers.apikey).toBe('eyJhbGciOiJIUzI1NiJ9.teste.teste');
    expect(captura.headers.Authorization).toBe('Bearer eyJhbGciOiJIUzI1NiJ9.teste.teste');
  });
});
