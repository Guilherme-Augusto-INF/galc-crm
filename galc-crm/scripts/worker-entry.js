// Galc CRM — entrada do _worker.js (Pages Advanced Mode).
// O upload manual (arrastar zip) da Cloudflare NÃO compila a pasta
// functions/; já o _worker.js na raiz é aceito nesse modo. Este arquivo é
// empacotado num único _worker.js por scripts/build-worker.sh — não edite
// o _worker.js gerado na mão.
import { onRequest } from '../functions/api/[[path]].js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return onRequest({ request, env, ctx, params: {} });
    }
    return env.ASSETS.fetch(request);
  },
};
