// Configurações — perfil, preços, pipeline/etapas, tags, respostas rápidas,
// templates, bot, integração WhatsApp e status da IA. Tudo via API real.
import { api, asList } from '../api.js';
import {
  esc, icon, badge, labelize, toast, toastError, formModal, confirmModal,
  skeletonHTML, errorHTML, bindRetry, alertHTML, safeColor,
} from '../ui.js';

export async function renderConfiguracoes(container, ctx) {
  container.innerHTML = `
    <div class="page-head"><h1>Configurações</h1>
      <p class="sub">Perfil, pipeline, mensagens prontas e integrações do Galc CRM.</p></div>
    <div class="config-grid" data-sections>${skeletonHTML(6)}</div>`;
  const root = container.querySelector('[data-sections]');

  let config = {};
  let botConfig = {};
  let whatsapp = null;
  try {
    const [cfg, bot, wa] = await Promise.all([
      api.get('/api/configuracoes').catch((e) => { throw e; }),
      api.get('/api/bot-config').catch(() => ({ config: {} })),
      api.get('/api/whatsapp/status').catch((e) => ({ conectado: false, detalhe: e.message })),
    ]);
    config = cfg || {};
    botConfig = bot?.config || {};
    whatsapp = wa;
  } catch (err) {
    root.innerHTML = errorHTML(err);
    bindRetry(root, () => renderConfiguracoes(container, ctx));
    return;
  }

  const perfil = config.perfil || {};
  const preferencias = config.preferencias || {};
  const precos = (config.precos_base && typeof config.precos_base === 'object' && !Array.isArray(config.precos_base))
    ? config.precos_base : {};
  const ia = config.ia || {};
  const iaConfigurada = Boolean(ia.ativo && (ia.modelo || ia.provedor));

  root.innerHTML = `
    <section class="config-card" aria-label="Perfil e preferências">
      <h3>Perfil e preferências</h3>
      <p class="desc">Dados da Galc Sites usados nas telas e mensagens do CRM.</p>
      <form data-perfil>
        <div class="form-grid">
          <label class="field">Nome<input name="nome" value="${esc(perfil.nome || '')}" placeholder="Seu nome"></label>
          <label class="field">Empresa<input name="empresa" value="${esc(perfil.empresa || 'Galc Sites')}"></label>
          <label class="field">Telefone / WhatsApp<input name="telefone" type="tel" value="${esc(perfil.telefone || '')}" placeholder="(11) 99999-9999"></label>
          <label class="field">E-mail de contato<input name="email" type="email" value="${esc(perfil.email || ctx.user?.email || '')}"></label>
          <label class="field">Itens por página nas listas
            <input name="itens_por_pagina" type="number" min="5" max="100" step="1" value="${esc(preferencias.itens_por_pagina ?? 25)}"></label>
          <label class="field">Alertar lead sem contato após (dias)
            <input name="dias_sem_contato_alerta" type="number" min="1" step="1" value="${esc(preferencias.dias_sem_contato_alerta ?? 7)}"></label>
        </div>
        <div style="display:flex;justify-content:flex-end;margin-top:16px">
          <button type="submit" class="btn btn-primary">Salvar perfil</button></div>
      </form>
    </section>

    <section class="config-card" aria-label="Preços base">
      <h3>Preços base (R$)</h3>
      <p class="desc">Valores de referência dos serviços, usados pelo bot e nas propostas.</p>
      <form data-precos>
        <div class="form-grid">
          ${[['basico', 'Site básico'], ['profissional', 'Site profissional'], ['landing_page', 'Landing page'],
             ['loja_virtual', 'Loja virtual'], ['manutencao_mensal', 'Manutenção mensal']]
            .map(([k, label]) => `<label class="field">${esc(label)}
              <input name="${k}" type="number" min="0" step="0.01" value="${esc(precos[k] ?? '')}" placeholder="0,00"></label>`).join('')}
        </div>
        <div style="display:flex;justify-content:flex-end;margin-top:16px">
          <button type="submit" class="btn btn-primary">Salvar preços</button></div>
      </form>
    </section>

    <section class="config-card" aria-label="Pipeline e etapas">
      <h3>Pipeline e etapas</h3>
      <p class="desc">As etapas viram as colunas do quadro Kanban. Etapas do tipo ganho/perdido fecham o negócio.</p>
      <div data-pipelines>${skeletonHTML(3)}</div>
    </section>

    <section class="config-card" aria-label="Tags">
      <h3>Tags</h3>
      <p class="desc">Etiquetas para organizar leads (ex.: quente, aguardando retorno, site básico).</p>
      <div data-tags>${skeletonHTML(2)}</div>
    </section>

    <section class="config-card" aria-label="Respostas rápidas">
      <h3>Respostas rápidas</h3>
      <p class="desc">Textos prontos para responder no WhatsApp sem digitar tudo de novo.</p>
      <div data-respostas>${skeletonHTML(2)}</div>
    </section>

    <section class="config-card" aria-label="Templates do WhatsApp">
      <h3>Templates do WhatsApp</h3>
      <p class="desc">Modelos aprovados pela Meta para iniciar conversa ou falar fora da janela de 24 horas. O nome precisa ser idêntico ao aprovado no Gerenciador do WhatsApp.</p>
      <div data-templates>${skeletonHTML(2)}</div>
    </section>

    <section class="config-card" aria-label="Bot de atendimento">
      <h3>Bot de atendimento</h3>
      <p class="desc">Respostas automáticas no WhatsApp usando os preços base. Desligado, nenhuma mensagem automática é enviada.</p>
      <form data-bot>
        <div class="switch-row">
          <div class="s-main"><strong>Bot ligado</strong>
            <div style="color:var(--muted);font-size:13px">Ativa as respostas automáticas configuradas no servidor.</div></div>
          <label class="switch" aria-label="Ligar ou desligar o bot">
            <input type="checkbox" name="ativo" ${botConfig.botAtivo ?? botConfig.ativo ?? true ? 'checked' : ''}><i></i></label>
        </div>
        <div class="form-grid">
          <label class="field full">Nome do assistente
            <input name="nomeAssistente" value="${esc(botConfig.nomeAssistente || 'Assistente Galc Sites')}"></label>
          <label class="field full">Preços que o bot informa (JSON)
            <textarea name="precos" class="mono" placeholder='{"basico": 790, "profissional": 1490}'>${esc(JSON.stringify(botConfig.precosBase || botConfig.precos || precos, null, 2))}</textarea>
            <span class="hint">Formato JSON. Se deixar inválido, nada é salvo.</span></label>
        </div>
        <details class="advanced">
          <summary>Configuração completa do bot (JSON avançado)</summary>
          <textarea name="completo" class="mono" rows="8" aria-label="Configuração completa do bot em JSON">${esc(JSON.stringify(botConfig, null, 2))}</textarea>
          <span class="hint" style="color:var(--faint);font-size:12px">Ao salvar, o JSON acima substitui a configuração inteira do bot (o liga/desliga e o nome são aplicados por cima).</span>
        </details>
        <div style="display:flex;justify-content:flex-end;margin-top:16px">
          <button type="submit" class="btn btn-primary">Salvar bot</button></div>
      </form>
    </section>

    <section class="config-card" aria-label="Integração WhatsApp">
      <h3>Integração WhatsApp</h3>
      <p class="desc">Status real da conexão com a API oficial do WhatsApp (Meta).</p>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px">
        ${whatsapp?.conectado
          ? badge('ativa', 'Conectado')
          : badge('inativa', 'Não conectado')}
        ${whatsapp?.detalhe ? `<span style="color:var(--muted);font-size:13.5px">${esc(whatsapp.detalhe)}</span>` : ''}
        <button type="button" class="btn btn-sm" data-wa-refresh>${icon('refresh')} Verificar de novo</button>
      </div>
      ${whatsapp?.conectado ? '' : alertHTML('Enquanto não conectar, a caixa de entrada mostra só o histórico já salvo e o envio retorna erro. A conexão é feita no servidor, nunca por esta tela.')}
      <p style="font-size:14px;margin-bottom:8px"><strong>Variáveis necessárias no servidor</strong> (Cloudflare Pages → Settings → Environment variables):</p>
      <ul style="color:var(--muted);font-size:13.5px;padding-left:20px;display:grid;gap:4px">
        <li><span class="mono">WHATSAPP_TOKEN</span> — token permanente do app na Meta</li>
        <li><span class="mono">WHATSAPP_PHONE_NUMBER_ID</span> — ID do número de telefone comercial</li>
        <li><span class="mono">WHATSAPP_VERIFY_TOKEN</span> — token de verificação do webhook</li>
        <li><span class="mono">WHATSAPP_APP_SECRET</span> — segredo do app para validar o webhook</li>
      </ul>
      <p style="color:var(--faint);font-size:12.5px;margin-top:10px">Os nomes exatos são os definidos no backend; confira a documentação do projeto antes de cadastrar. Nenhum segredo deve ser colado nesta tela.</p>
    </section>

    <section class="config-card" aria-label="Inteligência artificial">
      <h3>Inteligência artificial</h3>
      <p class="desc">Recursos de IA (resumo de conversa, sugestão de resposta) dependem de um provedor configurado no servidor.</p>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        ${iaConfigurada ? badge('ativa', 'Configurada') : badge('inativa', 'Não configurada')}
        <span style="color:var(--muted);font-size:13.5px">${iaConfigurada
          ? esc([ia.provedor, ia.modelo].filter(Boolean).join(' · ') || 'Provedor ativo no servidor.')
          : 'Nenhum provedor de IA configurado. Nenhum recurso de IA está ativo neste momento.'}</span>
      </div>
    </section>`;

  // --- perfil / preços ---
  root.querySelector('[data-perfil]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const novoPerfil = {
        ...perfil,
        nome: f.nome.value.trim(), empresa: f.empresa.value.trim(),
        telefone: f.telefone.value.trim(), email: f.email.value.trim(),
      };
      const novasPrefs = {
        ...preferencias,
        itens_por_pagina: Number(f.itens_por_pagina.value) || 25,
        dias_sem_contato_alerta: Number(f.dias_sem_contato_alerta.value) || 7,
      };
      await api.patch('/api/configuracoes', { perfil: novoPerfil, preferencias: novasPrefs });
      Object.assign(perfil, novoPerfil);
      Object.assign(preferencias, novasPrefs);
      toast('Perfil salvo.', 'success');
    } catch (err) { toastError(err); }
    btn.disabled = false;
  });

  root.querySelector('[data-precos]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const novos = { ...precos };
      for (const k of ['basico', 'profissional', 'landing_page', 'loja_virtual', 'manutencao_mensal']) {
        novos[k] = f[k].value === '' ? null : Number(f[k].value);
      }
      await api.patch('/api/configuracoes', { precos_base: novos });
      Object.assign(precos, novos);
      toast('Preços base salvos.', 'success');
    } catch (err) { toastError(err); }
    btn.disabled = false;
  });

  // --- bot ---
  root.querySelector('[data-bot]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const btn = f.querySelector('[type=submit]');
    let completo;
    let precosBot;
    try {
      completo = JSON.parse(f.completo.value || '{}');
      precosBot = JSON.parse(f.precos.value || '{}');
    } catch {
      toast('JSON inválido na configuração do bot. Corrija e tente de novo — nada foi salvo.', 'error');
      return;
    }
    btn.disabled = true;
    try {
      const novo = {
        ...completo,
        botAtivo: f.ativo.checked,
        nomeAssistente: f.nomeAssistente.value.trim(),
        precosBase: precosBot,
      };
      const resp = await api.patch('/api/bot-config', { config: novo });
      botConfig = resp?.config || novo;
      f.completo.value = JSON.stringify(botConfig, null, 2);
      toast(novo.botAtivo ? 'Bot ligado e salvo.' : 'Bot desligado e salvo.', 'success');
    } catch (err) { toastError(err); }
    btn.disabled = false;
  });

  root.querySelector('[data-wa-refresh]').addEventListener('click', () => renderConfiguracoes(container, ctx));

  // --- listas CRUD simples ---
  async function simpleCrud({ el, recurso, fields, renderItem, newLabel, emptyText }) {
    async function load() {
      el.innerHTML = skeletonHTML(2);
      let items;
      try {
        items = asList(await api.list(recurso, { limit: 100 })).dados;
      } catch (err) {
        el.innerHTML = errorHTML(err);
        bindRetry(el, load);
        return;
      }
      el.innerHTML = `
        ${items.length
          ? `<div class="simple-list">${items.map((item) => `
              <div class="simple-item">${renderItem(item)}
                <button type="button" class="icon-btn" data-edit="${esc(item.id)}" aria-label="Editar">${icon('edit')}</button>
                <button type="button" class="icon-btn" data-del="${esc(item.id)}" aria-label="Excluir">${icon('trash')}</button>
              </div>`).join('')}</div>`
          : `<p style="color:var(--muted);margin-bottom:14px">${esc(emptyText)}</p>`}
        <button type="button" class="btn btn-sm" data-add>${icon('plus')} ${esc(newLabel)}</button>`;
      const byId = (id) => items.find((i) => String(i.id) === String(id));
      el.querySelector('[data-add]').addEventListener('click', () => openItem(null));
      el.querySelectorAll('[data-edit]').forEach((b) =>
        b.addEventListener('click', () => openItem(byId(b.dataset.edit))));
      el.querySelectorAll('[data-del]').forEach((b) =>
        b.addEventListener('click', async () => {
          const item = byId(b.dataset.del);
          const ok = await confirmModal({
            title: 'Excluir item',
            message: `Excluir "${item?.nome || item?.titulo || 'este item'}" definitivamente?`,
            confirmLabel: 'Excluir', danger: true,
          });
          if (!ok) return;
          try {
            await api.remove(recurso, item.id);
            toast('Item excluído.', 'success');
            load();
          } catch (err) { toastError(err); }
        }));
    }
    async function openItem(item) {
      const isEdit = Boolean(item?.id);
      await formModal({
        title: isEdit ? `Editar — ${newLabel.replace(/^Nova?\s+/i, '')}` : newLabel,
        submitLabel: isEdit ? 'Salvar alterações' : 'Criar',
        fields: fields.map((f) => ({ ...f, value: item?.[f.name] ?? f.value ?? '' })),
        onSubmit: async (data) => {
          const payload = { ...data };
          Object.keys(payload).forEach((k) => { if (payload[k] === '') payload[k] = null; });
          if (isEdit) await api.update(recurso, item.id, payload);
          else await api.create(recurso, payload);
          toast(isEdit ? 'Item atualizado.' : 'Item criado.', 'success');
          load();
        },
      });
    }
    await load();
    return load;
  }

  simpleCrud({
    el: root.querySelector('[data-tags]'),
    recurso: 'tags',
    newLabel: 'Nova tag',
    emptyText: 'Nenhuma tag criada ainda.',
    fields: [
      { name: 'nome', label: 'Nome da tag', required: true, placeholder: 'Ex.: quente' },
      { name: 'cor', label: 'Cor', type: 'color', value: '#22d3ee' },
    ],
    renderItem: (t) => `<span class="tag-chip"><i style="background:${safeColor(t.cor)}"></i>${esc(t.nome || 'Sem nome')}</span><span class="s-main"></span>`,
  });

  simpleCrud({
    el: root.querySelector('[data-respostas]'),
    recurso: 'respostas-rapidas',
    newLabel: 'Nova resposta rápida',
    emptyText: 'Nenhuma resposta rápida criada ainda.',
    fields: [
      { name: 'atalho', label: 'Atalho', required: true, placeholder: 'Ex.: /preco', full: true },
      { name: 'categoria', label: 'Categoria', placeholder: 'Ex.: preços, prazos, apresentação' },
      { name: 'texto', label: 'Texto da resposta', type: 'textarea', required: true,
        placeholder: 'Olá! O site básico da Galc Sites sai a partir de R$ 790…' },
    ],
    renderItem: (r) => `<div class="s-main"><strong class="mono">${esc(r.atalho || 'Sem atalho')}</strong>
      ${r.categoria ? `<span class="badge" style="margin-left:8px">${esc(r.categoria)}</span>` : ''}
      <div class="s-sub">${esc(String(r.texto || '').slice(0, 120))}</div></div>`,
  });

  simpleCrud({
    el: root.querySelector('[data-templates]'),
    recurso: 'whatsapp-templates',
    newLabel: 'Novo template',
    emptyText: 'Nenhum template cadastrado. Cadastre aqui os templates aprovados na Meta para poder enviá-los pela caixa de entrada.',
    fields: [
      { name: 'nome', label: 'Nome do template (igual ao da Meta)', required: true, full: true,
        placeholder: 'Ex.: retomada_contato' },
      { name: 'idioma', label: 'Idioma', value: 'pt_BR' },
      { name: 'categoria', label: 'Categoria', type: 'select', value: 'utilidade',
        options: [
          { value: 'utilidade', label: 'Utilidade' },
          { value: 'marketing', label: 'Marketing' },
          { value: 'autenticacao', label: 'Autenticação' },
        ] },
      { name: 'corpo', label: 'Texto de referência (corpo aprovado)', type: 'textarea',
        placeholder: 'Texto aprovado, só para referência interna (opcional).' },
    ],
    renderItem: (t) => `<div class="s-main"><strong class="mono">${esc(t.nome || 'Sem nome')}</strong>
      <div class="s-sub">${esc([t.idioma, labelize(t.categoria)].filter(Boolean).join(' · '))}</div></div>`,
  });

  // --- pipelines + etapas ---
  const pipeEl = root.querySelector('[data-pipelines]');
  async function loadPipelines(selectedId) {
    pipeEl.innerHTML = skeletonHTML(3);
    let pipelines;
    try {
      pipelines = asList(await api.list('pipelines', { limit: 50 })).dados;
    } catch (err) {
      pipeEl.innerHTML = errorHTML(err);
      bindRetry(pipeEl, () => loadPipelines(selectedId));
      return;
    }
    const atual = pipelines.find((p) => String(p.id) === String(selectedId))
      || pipelines.find((p) => p.padrao || p.principal) || pipelines[0] || null;
    pipeEl.innerHTML = `
      <div class="toolbar" style="margin-bottom:12px">
        ${pipelines.length ? `<select data-pipe-select aria-label="Pipeline para editar as etapas">
          ${pipelines.map((p) => `<option value="${esc(p.id)}" ${atual && String(p.id) === String(atual.id) ? 'selected' : ''}>${esc(p.nome || 'Pipeline')}</option>`).join('')}
        </select>` : '<span style="color:var(--muted)">Nenhum pipeline criado ainda.</span>'}
        <button type="button" class="btn btn-sm" data-pipe-new>${icon('plus')} Novo pipeline</button>
        ${atual ? `<button type="button" class="btn btn-sm" data-pipe-edit>${icon('edit')} Editar pipeline</button>
        <button type="button" class="btn btn-sm btn-danger" data-pipe-del>${icon('trash')} Excluir pipeline</button>` : ''}
      </div>
      <div data-etapas></div>`;

    pipeEl.querySelector('[data-pipe-select]')?.addEventListener('change', (e) => loadPipelines(e.target.value));
    pipeEl.querySelector('[data-pipe-new]').addEventListener('click', () => openPipelineForm(null));
    pipeEl.querySelector('[data-pipe-edit]')?.addEventListener('click', () => openPipelineForm(atual));
    pipeEl.querySelector('[data-pipe-del]')?.addEventListener('click', async () => {
      const ok = await confirmModal({
        title: 'Excluir pipeline',
        message: `Excluir o pipeline "${atual.nome || ''}" e suas etapas? Negócios ligados a ele podem ser afetados.`,
        confirmLabel: 'Excluir', danger: true,
      });
      if (!ok) return;
      try {
        await api.remove('pipelines', atual.id);
        toast('Pipeline excluído.', 'success');
        loadPipelines();
      } catch (err) { toastError(err); }
    });

    async function openPipelineForm(pipe) {
      const isEdit = Boolean(pipe?.id);
      await formModal({
        title: isEdit ? 'Editar pipeline' : 'Novo pipeline',
        submitLabel: isEdit ? 'Salvar alterações' : 'Criar pipeline',
        fields: [
          { name: 'nome', label: 'Nome do pipeline', required: true, value: pipe?.nome, full: true,
            placeholder: 'Ex.: Vendas Galc Sites' },
          { name: 'padrao', label: 'Padrão', type: 'checkbox', value: Boolean(pipe?.padrao),
            checkLabel: 'Pipeline padrão (abre no Kanban)' },
        ],
        onSubmit: async (data) => {
          const resp = isEdit
            ? await api.update('pipelines', pipe.id, data)
            : await api.create('pipelines', data);
          toast(isEdit ? 'Pipeline atualizado.' : 'Pipeline criado. Agora adicione as etapas.', 'success');
          loadPipelines(resp?.id || pipe?.id);
        },
      });
    }

    const etapasEl = pipeEl.querySelector('[data-etapas]');
    if (!atual) { etapasEl.innerHTML = ''; return; }
    etapasEl.innerHTML = skeletonHTML(3);
    let etapas;
    try {
      etapas = asList(await api.list('etapas', { pipeline_id: atual.id, limit: 100, order: 'ordem', dir: 'asc' })).dados
        .filter((e) => !e.pipeline_id || String(e.pipeline_id) === String(atual.id))
        .sort((a, b) => (Number(a.ordem) || 0) - (Number(b.ordem) || 0));
    } catch (err) {
      etapasEl.innerHTML = errorHTML(err);
      bindRetry(etapasEl, () => loadPipelines(atual.id));
      return;
    }
    etapasEl.innerHTML = `
      ${etapas.length ? `<div class="simple-list">${etapas.map((e) => `
        <div class="simple-item">
          <span class="tag-chip"><i style="background:${safeColor(e.cor)}"></i>${esc(e.nome || 'Etapa')}</span>
          <span class="s-sub">ordem ${esc(e.ordem ?? '—')}</span>
          ${badge(e.tipo || 'aberta', labelize(e.tipo || 'aberta'))}
          <span class="s-main"></span>
          <button type="button" class="icon-btn" data-etapa-edit="${esc(e.id)}" aria-label="Editar etapa ${esc(e.nome || '')}">${icon('edit')}</button>
          <button type="button" class="icon-btn" data-etapa-del="${esc(e.id)}" aria-label="Excluir etapa ${esc(e.nome || '')}">${icon('trash')}</button>
        </div>`).join('')}</div>`
        : '<p style="color:var(--muted);margin-bottom:14px">Este pipeline ainda não tem etapas. Adicione a primeira (ex.: Novo lead).</p>'}
      <button type="button" class="btn btn-sm" data-etapa-new>${icon('plus')} Nova etapa</button>`;

    const byId = (id) => etapas.find((e) => String(e.id) === String(id));
    async function openEtapaForm(etapa) {
      const isEdit = Boolean(etapa?.id);
      await formModal({
        title: isEdit ? 'Editar etapa' : 'Nova etapa',
        submitLabel: isEdit ? 'Salvar alterações' : 'Criar etapa',
        fields: [
          { name: 'nome', label: 'Nome da etapa', required: true, value: etapa?.nome, full: true,
            placeholder: 'Ex.: Proposta enviada' },
          { name: 'ordem', label: 'Ordem no quadro', type: 'number', min: 0,
            value: etapa?.ordem ?? etapas.length + 1 },
          { name: 'cor', label: 'Cor', type: 'color', value: etapa?.cor || '#22d3ee' },
          { name: 'tipo', label: 'Tipo', type: 'select', value: etapa?.tipo || 'aberta',
            options: [
              { value: 'aberta', label: 'Aberta (negócio em andamento)' },
              { value: 'ganho', label: 'Ganho (fecha como vendido)' },
              { value: 'perdido', label: 'Perdido (pede motivo da perda)' },
            ], full: true },
        ],
        onSubmit: async (data) => {
          const payload = { ...data, pipeline_id: atual.id, ordem: data.ordem ?? etapas.length + 1 };
          if (isEdit) await api.update('etapas', etapa.id, payload);
          else await api.create('etapas', payload);
          toast(isEdit ? 'Etapa atualizada.' : 'Etapa criada.', 'success');
          loadPipelines(atual.id);
        },
      });
    }
    etapasEl.querySelector('[data-etapa-new]').addEventListener('click', () => openEtapaForm(null));
    etapasEl.querySelectorAll('[data-etapa-edit]').forEach((b) =>
      b.addEventListener('click', () => openEtapaForm(byId(b.dataset.etapaEdit))));
    etapasEl.querySelectorAll('[data-etapa-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        const etapa = byId(b.dataset.etapaDel);
        const ok = await confirmModal({
          title: 'Excluir etapa',
          message: `Excluir a etapa "${etapa?.nome || ''}"? Negócios nela podem ficar sem coluna no quadro.`,
          confirmLabel: 'Excluir', danger: true,
        });
        if (!ok) return;
        try {
          await api.remove('etapas', etapa.id);
          toast('Etapa excluída.', 'success');
          loadPipelines(atual.id);
        } catch (err) { toastError(err); }
      }));
  }
  loadPipelines();
}
