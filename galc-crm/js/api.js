// Galc CRM — cliente da API real (/api, mesma origem). Sem mock, sem dados locais.
export class ApiError extends Error {
  constructor(status, data) {
    const msg =
      (data && (data.mensagem || data.erro || data.message)) ||
      `Erro ${status} ao falar com o servidor.`;
    super(msg);
    this.status = status;
    this.data = data || {};
    this.code = (data && data.erro) || null;
  }
}

let onUnauthorized = null;
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

async function request(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, {
      mensagem: 'Sem conexão com o servidor. Verifique sua internet e tente de novo.',
    });
  }
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = null; }
  }
  // Resposta não-JSON (ex.: HTML do fallback estático quando o backend
  // /api não foi publicado) NUNCA é sucesso — sem isto, o boot tratava o
  // HTML como "usuário logado" e abria o dashboard vazio sem sessão.
  if (data === null || typeof data !== 'object') {
    throw new ApiError(503, {
      erro: 'backend_indisponivel',
      mensagem: 'O backend do Galc CRM (/api) não respondeu. Verifique se o deploy incluiu o _worker.js e tente de novo.',
    });
  }
  if (!res.ok) {
    if (res.status === 401 && onUnauthorized && !path.includes('/auth/')) onUnauthorized();
    throw new ApiError(res.status, data);
  }
  return data;
}

function qs(params) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const api = {
  get: (path, params) => request('GET', path + qs(params)),
  post: (path, body) => request('POST', path, body ?? {}),
  patch: (path, body) => request('PATCH', path, body ?? {}),
  del: (path) => request('DELETE', path),

  // CRUD genérico dos recursos do contrato
  list: (recurso, params) => api.get(`/api/${recurso}`, params),
  create: (recurso, body) => api.post(`/api/${recurso}`, body),
  update: (recurso, id, body) => api.patch(`/api/${recurso}/${encodeURIComponent(id)}`, body),
  remove: (recurso, id) => api.del(`/api/${recurso}/${encodeURIComponent(id)}`),

  async download(path, filename) {
    let res;
    try {
      res = await fetch(path, { credentials: 'same-origin' });
    } catch {
      throw new ApiError(0, { mensagem: 'Sem conexão com o servidor para baixar o arquivo.' });
    }
    if (!res.ok) {
      const text = await res.text();
      let data = null;
      try { data = JSON.parse(text); } catch { /* mantém null */ }
      if (res.status === 401 && onUnauthorized) onUnauthorized();
      throw new ApiError(res.status, data);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  },
};

// Normaliza respostas de listagem {dados,total,pagina,limite} (e arrays crus, se vierem).
export function asList(resp) {
  if (Array.isArray(resp)) return { dados: resp, total: resp.length, pagina: 1, limite: resp.length };
  const dados = Array.isArray(resp?.dados) ? resp.dados : [];
  return {
    dados,
    total: typeof resp?.total === 'number' ? resp.total : dados.length,
    pagina: resp?.pagina ?? 1,
    limite: resp?.limite ?? dados.length,
  };
}
