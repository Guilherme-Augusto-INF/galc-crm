// WhatsApp Inbox — conversas reais da API, resposta e template, status honesto da integração.
import { api, asList } from '../api.js';
import {
  esc, icon, badge, initials, relTime, fmtTime, fmtDate, debounce, toast, toastError,
  skeletonHTML, errorHTML, bindRetry, alertHTML, labelize,
} from '../ui.js';

let selectedId = null;
let filterQ = '';
let onlyUnread = false;

export async function renderInbox(container, ctx) {
  container.innerHTML = `
    <div class="page-head"><h1>WhatsApp</h1>
      <div class="actions"><button type="button" class="btn" data-refresh>${icon('refresh')} Atualizar</button></div>
      <p class="sub">Conversas recebidas pelo número oficial da Galc Sites.</p></div>
    <div data-status></div>
    <div class="inbox">
      <section class="conv-list" aria-label="Conversas">
        <div class="conv-tools">
          <input type="search" data-q placeholder="Buscar conversa…" value="${esc(filterQ)}" aria-label="Buscar conversa">
          <label class="check"><input type="checkbox" data-unread ${onlyUnread ? 'checked' : ''}> Só não lidas</label>
        </div>
        <div class="conv-items" data-convs>${skeletonHTML(5)}</div>
      </section>
      <section data-chat>
        <div class="state-box">${icon('whatsapp').replace('<svg', '<svg class="state-icon"')}
          <h3>Selecione uma conversa</h3>
          <p>Escolha uma conversa à esquerda para ver as mensagens e responder.</p></div>
      </section>
    </div>`;

  const convsEl = container.querySelector('[data-convs]');
  const chatEl = container.querySelector('[data-chat]');
  const statusEl = container.querySelector('[data-status]');
  let conversas = [];
  let whatsappConectado = null;
  let templates = [];

  async function loadStatus() {
    try {
      const st = await api.get('/api/whatsapp/status');
      whatsappConectado = Boolean(st?.conectado);
      statusEl.innerHTML = whatsappConectado
        ? ''
        : alertHTML(`WhatsApp não conectado${st?.detalhe ? `: ${st.detalhe}` : ''}. Você pode ver o histórico, mas responder e enviar template só funciona depois de configurar a integração no servidor (veja Configurações).`);
    } catch (err) {
      whatsappConectado = false;
      statusEl.innerHTML = alertHTML(`Não foi possível verificar o status do WhatsApp: ${err.message}`);
    }
  }

  async function loadTemplates() {
    try {
      templates = asList(await api.list('whatsapp-templates', { limit: 100 })).dados;
    } catch { templates = []; }
  }

  async function loadConversas(keepSelection = true) {
    convsEl.innerHTML = skeletonHTML(5);
    try {
      const resp = asList(await api.get('/api/conversas', { q: filterQ, limit: 100 }));
      conversas = resp.dados.sort((a, b) => String(b.ultima_mensagem_em || '').localeCompare(String(a.ultima_mensagem_em || '')));
    } catch (err) {
      convsEl.innerHTML = errorHTML(err);
      bindRetry(convsEl, () => loadConversas());
      return;
    }
    drawConversas();
    if (keepSelection && selectedId && conversas.some((c) => String(c.id) === String(selectedId))) {
      openConversa(conversas.find((c) => String(c.id) === String(selectedId)), false);
    }
  }

  function drawConversas() {
    const visible = conversas.filter((c) => !onlyUnread || Number(c.nao_lidas) > 0);
    if (!visible.length) {
      convsEl.innerHTML = conversas.length
        ? '<div class="search-empty">Nenhuma conversa não lida no momento.</div>'
        : `<div class="search-empty">Nenhuma conversa ainda.${whatsappConectado === false
            ? ' Com o WhatsApp desconectado, mensagens novas não chegam aqui.'
            : ' Quando um cliente mandar mensagem, ela aparece nesta lista.'}</div>`;
      return;
    }
    convsEl.innerHTML = visible.map((c) => {
      const lead = c.leads || {};
      const nome = lead.nome_exibicao || lead.telefone || 'Contato sem nome';
      return `<button type="button" class="conv-item${String(c.id) === String(selectedId) ? ' active' : ''}" data-conv="${esc(c.id)}">
        <span class="avatar" aria-hidden="true">${esc(initials(nome))}</span>
        <span class="c-main">
          <span class="c-name">${esc(nome)}
            ${Number(c.nao_lidas) > 0 ? `<span class="badge badge-count" aria-label="${esc(c.nao_lidas)} mensagens não lidas">${esc(c.nao_lidas)}</span>` : ''}</span>
          <span class="c-preview" style="display:block">${esc(c.ultima_mensagem_texto || 'Sem mensagens')}</span>
          ${lead.empresa ? `<span class="c-preview" style="display:block">${esc(lead.empresa)}</span>` : ''}
        </span>
        <span class="c-when">${esc(relTime(c.ultima_mensagem_em))}</span>
      </button>`;
    }).join('');
    convsEl.querySelectorAll('[data-conv]').forEach((b) =>
      b.addEventListener('click', () => {
        const conv = conversas.find((c) => String(c.id) === String(b.dataset.conv));
        if (conv) openConversa(conv, true);
      }));
  }

  async function openConversa(conv, markRead) {
    selectedId = conv.id;
    drawConversas();
    const lead = conv.leads || {};
    const nome = lead.nome_exibicao || lead.telefone || 'Contato sem nome';
    chatEl.innerHTML = `
      <div class="chat-panel">
        <div class="chat-head">
          <span class="avatar" aria-hidden="true">${esc(initials(nome))}</span>
          <div class="ch-main">
            <div class="ch-name">${esc(nome)}</div>
            <div class="ch-sub">${esc([lead.telefone, lead.empresa].filter(Boolean).join(' · ') || 'Contato do WhatsApp')}</div>
          </div>
          ${badge(conv.status || 'aberta', labelize(conv.status || 'aberta'))}
          ${lead.id ? `<button type="button" class="btn btn-sm" data-lead>Ficha do lead</button>` : ''}
        </div>
        <div class="chat-msgs" data-msgs>${skeletonHTML(4)}</div>
        <div class="chat-compose">
          ${whatsappConectado === false
            ? alertHTML('WhatsApp desconectado: o envio está indisponível até a integração ser configurada no servidor. A tentativa de envio retorna o erro real da API.')
            : ''}
          <form data-reply>
            <div class="row">
              <textarea name="texto" placeholder="Escreva a resposta…" aria-label="Texto da resposta" required></textarea>
              <button type="submit" class="btn btn-primary" aria-label="Enviar resposta">${icon('send')} Enviar</button>
            </div>
          </form>
          <form data-template>
            <div class="row">
              <select name="template" aria-label="Template do WhatsApp" ${templates.length ? '' : 'disabled'}>
                ${templates.length
                  ? templates.map((t) => `<option value="${esc(t.nome || t.name || t.id)}">${esc(t.nome || t.name || 'Template')}</option>`).join('')
                  : '<option value="">Nenhum template cadastrado (Configurações)</option>'}
              </select>
              <button type="submit" class="btn" ${templates.length && lead.id ? '' : 'disabled'}
                title="${lead.id ? 'Enviar template aprovado para este contato' : 'Conversa sem lead associado'}">
                Enviar template</button>
            </div>
          </form>
        </div>
      </div>`;

    const msgsEl = chatEl.querySelector('[data-msgs]');
    async function loadMensagens() {
      try {
        const resp = asList(await api.get(`/api/conversas/${encodeURIComponent(conv.id)}/mensagens`, { limit: 100 }));
        const msgs = resp.dados.sort((a, b) => String(a.criado_em || '').localeCompare(String(b.criado_em || '')));
        msgsEl.innerHTML = msgs.length
          ? msgs.map((m) => {
              const out = ['saida', 'out', 'enviada', 'outbound'].includes(String(m.direcao || '').toLowerCase());
              return `<div class="msg ${out ? 'out' : 'in'}">${esc(m.texto || `[${labelize(m.tipo || 'mensagem')}]`)}
                <span class="m-when">${esc(fmtDate(m.criado_em))} ${esc(fmtTime(m.criado_em))}${m.status ? ` · ${esc(labelize(m.status))}` : ''}</span></div>`;
            }).join('')
          : '<p style="color:var(--muted);text-align:center;padding:24px">Nenhuma mensagem nesta conversa ainda.</p>';
        msgsEl.scrollTop = msgsEl.scrollHeight;
      } catch (err) {
        msgsEl.innerHTML = errorHTML(err);
        bindRetry(msgsEl, loadMensagens);
      }
    }
    loadMensagens();

    if (markRead && Number(conv.nao_lidas) > 0) {
      try {
        await api.post(`/api/conversas/${encodeURIComponent(conv.id)}/lida`);
        conv.nao_lidas = 0;
        drawConversas();
        ctx.refreshBadges();
      } catch { /* leitura é best-effort; o badge real volta no próximo carregamento */ }
    }

    chatEl.querySelector('[data-lead]')?.addEventListener('click', () => ctx.navigate('leads'));

    chatEl.querySelector('[data-reply]').addEventListener('submit', async (e) => {
      e.preventDefault();
      const texto = e.target.texto.value.trim();
      if (!texto) return;
      const btn = e.target.querySelector('[type=submit]');
      btn.disabled = true;
      try {
        await api.post(`/api/conversas/${encodeURIComponent(conv.id)}/responder`, { texto });
        e.target.reset();
        toast('Mensagem enviada.', 'success');
        loadMensagens();
        loadConversas();
      } catch (err) {
        if (err.status === 409) {
          toast(err.message || 'Fora da janela de 24h do WhatsApp: use um template aprovado para retomar a conversa.', 'error');
        } else if (err.status === 503) {
          toast(err.message || 'WhatsApp não conectado no servidor. Configure a integração para responder.', 'error');
        } else toastError(err, 'Não foi possível enviar a mensagem.');
      }
      btn.disabled = false;
    });

    chatEl.querySelector('[data-template]').addEventListener('submit', async (e) => {
      e.preventDefault();
      const template = e.target.template.value;
      if (!template || !lead.id) return;
      const btn = e.target.querySelector('[type=submit]');
      btn.disabled = true;
      try {
        await api.post('/api/whatsapp/enviar-template', { lead_id: lead.id, template, parametros: [] });
        toast(`Template "${template}" enviado.`, 'success');
        loadMensagens();
      } catch (err) {
        toastError(err, 'Não foi possível enviar o template.');
      }
      btn.disabled = false;
    });
  }

  container.querySelector('[data-q]').addEventListener('input', debounce((e) => {
    filterQ = e.target.value.trim();
    loadConversas(false);
  }));
  container.querySelector('[data-unread]').addEventListener('change', (e) => {
    onlyUnread = e.target.checked;
    drawConversas();
  });
  container.querySelector('[data-refresh]').addEventListener('click', async () => {
    await Promise.all([loadStatus(), loadTemplates()]);
    loadConversas();
  });

  await Promise.all([loadStatus(), loadTemplates()]);
  await loadConversas();
}
