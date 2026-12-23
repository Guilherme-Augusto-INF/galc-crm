// Pipeline Kanban — colunas por etapa, drag-and-drop + select (mobile), CRUD de negócios.
import { api, asList } from '../api.js';
import {
  esc, icon, fmtMoney, fmtDate, toInputDate, debounce, toast, toastError,
  formModal, confirmModal, skeletonHTML, errorHTML, bindRetry, emptyHTML, labelize, safeColor,
} from '../ui.js';
import { LEAD_ORIGENS } from './leads.js';

let search = '';

export async function renderPipeline(container, ctx) {
  container.innerHTML = `
    <div class="page-head"><h1>Pipeline</h1>
      <div class="actions"><button type="button" class="btn btn-primary" data-new>${icon('plus')} Novo negócio</button></div>
      <p class="sub">Arraste os cards entre as etapas ou use o seletor em cada card.</p></div>
    <div class="toolbar" role="search">
      <input type="search" data-q placeholder="Filtrar negócios por título ou lead…" value="${esc(search)}" aria-label="Filtrar negócios">
      <span data-total style="color:var(--muted);font-size:13.5px"></span>
    </div>
    <div data-board>${skeletonHTML(4)}</div>`;
  const boardEl = container.querySelector('[data-board]');
  let pipelines = [];
  let etapas = [];
  let negocios = [];
  let leads = [];
  let empresas = [];
  let pipelineAtual = null;

  async function load() {
    boardEl.innerHTML = skeletonHTML(4);
    try {
      const [pResp, lResp, eResp] = await Promise.all([
        api.list('pipelines', { limit: 50 }),
        api.list('leads', { limit: 100, order: 'nome_exibicao', dir: 'asc' }),
        api.list('empresas', { limit: 100 }),
      ]);
      pipelines = asList(pResp).dados;
      leads = asList(lResp).dados;
      empresas = asList(eResp).dados;
      pipelineAtual = pipelines.find((p) => p.padrao || p.principal) || pipelines[0] || null;
      if (!pipelineAtual) {
        boardEl.innerHTML = emptyHTML(
          'Nenhum pipeline configurado',
          'Crie um pipeline e suas etapas em Configurações para começar a acompanhar os negócios.',
          'Ir para Configurações');
        boardEl.querySelector('[data-empty-action]')?.addEventListener('click', () => ctx.navigate('configuracoes'));
        return;
      }
      const [etResp, nResp] = await Promise.all([
        api.list('etapas', { pipeline_id: pipelineAtual.id, limit: 100, order: 'ordem', dir: 'asc' }),
        api.list('negocios', { pipeline_id: pipelineAtual.id, limit: 100 }),
      ]);
      etapas = asList(etResp).dados
        .filter((e) => !e.pipeline_id || String(e.pipeline_id) === String(pipelineAtual.id))
        .sort((a, b) => (Number(a.ordem) || 0) - (Number(b.ordem) || 0));
      negocios = asList(nResp).dados
        .filter((n) => !n.pipeline_id || String(n.pipeline_id) === String(pipelineAtual.id));
      draw();
    } catch (err) {
      boardEl.innerHTML = errorHTML(err);
      bindRetry(boardEl, load);
    }
  }

  const leadNome = (n) =>
    n.leads?.nome_exibicao || leads.find((l) => String(l.id) === String(n.lead_id))?.nome_exibicao || null;
  const empresaNome = (n) =>
    n.empresas?.nome || empresas.find((e) => String(e.id) === String(n.empresa_id))?.nome || null;

  function draw() {
    const term = search.toLowerCase();
    const visible = negocios.filter((n) =>
      !term || `${n.titulo || ''} ${leadNome(n) || ''} ${empresaNome(n) || ''}`.toLowerCase().includes(term));
    const totalAberto = negocios
      .filter((n) => etapas.find((e) => String(e.id) === String(n.etapa_id))?.tipo !== 'ganho'
        && etapas.find((e) => String(e.id) === String(n.etapa_id))?.tipo !== 'perdido')
      .reduce((s, n) => s + (Number(n.valor) || 0), 0);
    container.querySelector('[data-total]').textContent =
      `${pipelineAtual.nome || 'Pipeline'} · ${negocios.length} negócio(s) · ${fmtMoney(totalAberto)} em aberto`;

    if (!etapas.length) {
      boardEl.innerHTML = emptyHTML(
        'Pipeline sem etapas',
        'Este pipeline ainda não tem etapas. Adicione etapas em Configurações (ex.: Novo, Proposta, Negociação, Ganho, Perdido).',
        'Ir para Configurações');
      boardEl.querySelector('[data-empty-action]')?.addEventListener('click', () => ctx.navigate('configuracoes'));
      return;
    }

    boardEl.innerHTML = `<div class="kanban" role="list" aria-label="Quadro do pipeline">
      ${etapas.map((etapa) => {
        const cards = visible.filter((n) => String(n.etapa_id) === String(etapa.id));
        const total = cards.reduce((s, n) => s + (Number(n.valor) || 0), 0);
        return `<section class="kanban-col" data-etapa="${esc(etapa.id)}" aria-label="Etapa ${esc(etapa.nome)}">
          <div class="kanban-col-head">
            <span class="col-dot" style="background:${safeColor(etapa.cor)}"></span>
            ${esc(etapa.nome)}
            <span class="col-total">${esc(cards.length)} · ${esc(fmtMoney(total))}</span>
          </div>
          <div class="kanban-cards">
            ${cards.length ? cards.map((n) => `
              <article class="deal-card" draggable="true" data-deal="${esc(n.id)}" role="listitem">
                <h4>${esc(n.titulo || 'Negócio sem título')}</h4>
                <div class="d-meta">
                  ${leadNome(n) ? `<span>${esc(leadNome(n))}${empresaNome(n) ? ` · ${esc(empresaNome(n))}` : ''}</span>` : ''}
                  ${n.responsavel ? `<span>Responsável: ${esc(n.responsavel)}</span>` : ''}
                  ${n.previsao_fechamento ? `<span>Previsão: ${esc(fmtDate(n.previsao_fechamento))}</span>` : ''}
                </div>
                <div class="d-value">${esc(fmtMoney(n.valor))}</div>
                <div class="d-actions">
                  <select data-move="${esc(n.id)}" aria-label="Mover ${esc(n.titulo || 'negócio')} para outra etapa">
                    ${etapas.map((e) => `<option value="${esc(e.id)}" ${String(e.id) === String(n.etapa_id) ? 'selected' : ''}>${esc(e.nome)}</option>`).join('')}
                  </select>
                  <button type="button" class="icon-btn" data-edit="${esc(n.id)}" aria-label="Editar ${esc(n.titulo || 'negócio')}">${icon('edit')}</button>
                  <button type="button" class="icon-btn" data-del="${esc(n.id)}" aria-label="Excluir ${esc(n.titulo || 'negócio')}">${icon('trash')}</button>
                </div>
              </article>`).join('')
              : '<div class="col-empty">Nenhum negócio aqui</div>'}
          </div>
        </section>`;
      }).join('')}
    </div>`;

    const byId = (id) => negocios.find((n) => String(n.id) === String(id));

    boardEl.querySelectorAll('.deal-card').forEach((card) => {
      card.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/plain', card.dataset.deal);
        e.dataTransfer.effectAllowed = 'move';
        card.classList.add('dragging');
      });
      card.addEventListener('dragend', () => card.classList.remove('dragging'));
    });
    boardEl.querySelectorAll('.kanban-col').forEach((col) => {
      col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drag-over'); });
      col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
      col.addEventListener('drop', async (e) => {
        e.preventDefault();
        col.classList.remove('drag-over');
        const deal = byId(e.dataTransfer.getData('text/plain'));
        if (deal && String(deal.etapa_id) !== String(col.dataset.etapa)) {
          await moveDeal(deal, col.dataset.etapa);
        }
      });
    });
    boardEl.querySelectorAll('[data-move]').forEach((sel) =>
      sel.addEventListener('change', () => moveDeal(byId(sel.dataset.move), sel.value)));
    boardEl.querySelectorAll('[data-edit]').forEach((b) =>
      b.addEventListener('click', () => openDealForm(byId(b.dataset.edit))));
    boardEl.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        const deal = byId(b.dataset.del);
        const ok = await confirmModal({
          title: 'Excluir negócio',
          message: `Excluir "${deal?.titulo || 'este negócio'}" definitivamente?`,
          confirmLabel: 'Excluir', danger: true,
        });
        if (!ok) return;
        try {
          await api.remove('negocios', deal.id);
          toast('Negócio excluído.', 'success');
          load();
        } catch (err) { toastError(err); }
      }));
  }

  async function moveDeal(deal, etapaId) {
    const etapa = etapas.find((e) => String(e.id) === String(etapaId));
    if (!deal || !etapa) return;
    if (etapa.tipo === 'perdido' && !deal.motivo_perda) {
      let motivo = null;
      await formModal({
        title: 'Motivo da perda',
        submitLabel: 'Mover para Perdido',
        fields: [
          { name: 'motivo_perda', label: `Por que "${deal.titulo || 'este negócio'}" foi perdido?`,
            type: 'textarea', required: true, placeholder: 'Ex.: preço, fechou com concorrente, sem retorno…' },
        ],
        onSubmit: async (data) => { motivo = data.motivo_perda; },
      });
      if (!motivo) { draw(); return; } // cancelou: card volta
      try {
        await api.update('negocios', deal.id, { motivo_perda: motivo });
      } catch (err) { toastError(err); draw(); return; }
    }
    try {
      await api.post(`/api/negocios/${encodeURIComponent(deal.id)}/mover`, { etapa_id: etapaId });
      toast(`Negócio movido para "${etapa.nome}".`, 'success');
      load();
      ctx.refreshBadges();
    } catch (err) {
      toastError(err, 'Não foi possível mover o negócio.');
      draw();
    }
  }

  async function openDealForm(deal) {
    const isEdit = Boolean(deal?.id);
    await formModal({
      title: isEdit ? 'Editar negócio' : 'Novo negócio',
      submitLabel: isEdit ? 'Salvar alterações' : 'Criar negócio',
      wide: true,
      fields: [
        { name: 'titulo', label: 'Título', required: true, value: deal?.titulo, full: true,
          placeholder: 'Ex.: Site institucional — Padaria Central' },
        { name: 'lead_id', label: 'Lead', type: 'select', value: deal?.lead_id || '',
          options: [{ value: '', label: 'Sem lead' },
            ...leads.map((l) => ({ value: l.id, label: l.nome_exibicao || 'Sem nome' }))] },
        { name: 'empresa_id', label: 'Empresa', type: 'select', value: deal?.empresa_id || '',
          options: [{ value: '', label: 'Sem empresa' },
            ...empresas.map((e) => ({ value: e.id, label: e.nome || 'Sem nome' }))] },
        { name: 'etapa_id', label: 'Etapa', type: 'select',
          value: deal?.etapa_id || etapas.find((e) => e.tipo === 'aberta')?.id || etapas[0]?.id || '',
          options: etapas.map((e) => ({ value: e.id, label: e.nome })) },
        { name: 'valor', label: 'Valor (R$)', type: 'number', min: 0, step: '0.01', value: deal?.valor ?? '' },
        { name: 'previsao_fechamento', label: 'Previsão de fechamento', type: 'date', value: toInputDate(deal?.previsao_fechamento) },
        { name: 'origem', label: 'Origem', type: 'select', value: deal?.origem || 'outro',
          options: LEAD_ORIGENS.map((o) => ({ value: o, label: labelize(o) })) },
        { name: 'responsavel', label: 'Responsável', value: deal?.responsavel },
        { name: 'motivo_perda', label: 'Motivo da perda (se perdido)', value: deal?.motivo_perda, full: true },
        { name: 'observacoes', label: 'Observações', type: 'textarea', value: deal?.observacoes },
      ],
      onSubmit: async (data) => {
        const payload = {
          ...data,
          pipeline_id: pipelineAtual.id,
          lead_id: data.lead_id || null,
          empresa_id: data.empresa_id || null,
          previsao_fechamento: data.previsao_fechamento || null,
          responsavel: data.responsavel || null,
          motivo_perda: data.motivo_perda || null,
          observacoes: data.observacoes || null,
        };
        if (isEdit) await api.update('negocios', deal.id, payload);
        else await api.create('negocios', payload);
        toast(isEdit ? 'Negócio atualizado.' : 'Negócio criado.', 'success');
        load();
        ctx.refreshBadges();
      },
    });
  }

  container.querySelector('[data-q]').addEventListener('input', debounce((e) => {
    search = e.target.value.trim();
    draw();
  }, 180));
  container.querySelector('[data-new]').addEventListener('click', () => {
    if (!pipelineAtual || !etapas.length) {
      toast('Configure um pipeline com etapas em Configurações antes de criar negócios.', 'error');
      ctx.navigate('configuracoes');
      return;
    }
    openDealForm(null);
  });

  await load();
}
