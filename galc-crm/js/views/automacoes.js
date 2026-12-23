// Automações — regras com gatilho/ação, ativar/desativar, execuções e verificação manual.
import { api, asList } from '../api.js';
import {
  esc, icon, badge, labelize, fmtDateTime, relTime, toast, toastError,
  formModal, confirmModal, skeletonHTML, errorHTML, bindRetry, emptyHTML,
} from '../ui.js';

export const GATILHOS = [
  { value: 'lead_criado', label: 'Lead criado' },
  { value: 'lead_sem_contato', label: 'Lead sem contato (7+ dias)' },
  { value: 'tarefa_vencida', label: 'Tarefa vencida' },
  { value: 'negocio_movido', label: 'Negócio mudou de etapa' },
  { value: 'negocio_ganho', label: 'Negócio ganho' },
  { value: 'negocio_perdido', label: 'Negócio perdido' },
  { value: 'mensagem_recebida', label: 'Mensagem recebida no WhatsApp' },
];
export const ACOES = [
  { value: 'criar_tarefa', label: 'Criar tarefa de follow-up' },
  { value: 'registrar_atividade', label: 'Registrar atividade no histórico' },
  { value: 'preparar_whatsapp', label: 'Preparar mensagem de WhatsApp (para você revisar e enviar)' },
  { value: 'adicionar_tag', label: 'Adicionar tag ao lead' },
  { value: 'atualizar_lead', label: 'Atualizar status do lead' },
];
// Monta a ação no formato que o executor do backend entende: [{tipo, ...}].
function montarAcao(tipo, param) {
  switch (tipo) {
    case 'criar_tarefa': return { tipo, titulo: param || 'Follow-up da automação', prioridade: 'media', prazo_horas: 24 };
    case 'registrar_atividade': return { tipo, titulo: param || 'Automação executada' };
    case 'preparar_whatsapp': return { tipo, texto: param || '' };
    case 'adicionar_tag': return { tipo, tag: param || '' };
    case 'atualizar_lead': return { tipo, campos: { status: param || 'contatado' } };
    default: return { tipo };
  }
}
function paramDaAcao(acao) {
  if (!acao) return '';
  return acao.titulo || acao.tag || acao.texto || acao.campos?.status || acao.parametros?.texto || '';
}
const gatilhoLabel = (v) => GATILHOS.find((g) => g.value === v)?.label || labelize(v);
const acaoLabel = (v) => ACOES.find((a) => a.value === v)?.label || labelize(v);

function acaoPrincipal(regra) {
  const acoes = Array.isArray(regra.acoes) ? regra.acoes : [];
  return acoes[0] || null;
}

export async function renderAutomacoes(container, ctx) {
  container.innerHTML = `
    <div class="page-head"><h1>Automações</h1>
      <div class="actions">
        <button type="button" class="btn" data-run="tarefa_vencida">${icon('play')} Verificar tarefas vencidas</button>
        <button type="button" class="btn" data-run="lead_sem_contato">${icon('play')} Verificar leads sem contato</button>
        <button type="button" class="btn btn-primary" data-new>${icon('plus')} Nova automação</button>
      </div>
      <p class="sub">Regras que executam ações sozinhas quando um gatilho acontece.</p></div>
    <div data-list>${skeletonHTML(4)}</div>
    <section class="card" style="margin-top:18px" aria-label="Execuções recentes">
      <h3>Execuções recentes
        <button type="button" class="btn btn-sm btn-ghost" data-refresh-exec>${icon('refresh')} Atualizar</button></h3>
      <div data-exec>${skeletonHTML(3)}</div>
    </section>`;
  const listEl = container.querySelector('[data-list]');
  const execEl = container.querySelector('[data-exec]');
  let regras = [];

  async function load() {
    listEl.innerHTML = skeletonHTML(4);
    try {
      regras = asList(await api.list('automacoes', { limit: 100 })).dados;
      draw();
    } catch (err) {
      listEl.innerHTML = errorHTML(err);
      bindRetry(listEl, load);
    }
  }

  function draw() {
    if (!regras.length) {
      listEl.innerHTML = emptyHTML(
        'Nenhuma automação ainda',
        'Crie a primeira regra, por exemplo: quando uma tarefa vencer, criar um follow-up de cobrança.',
        'Nova automação');
      listEl.querySelector('[data-empty-action]')?.addEventListener('click', () => openForm(null));
      return;
    }
    listEl.innerHTML = `<div class="config-grid">${regras.map((r) => {
      const acao = acaoPrincipal(r);
      return `<article class="config-card" style="padding:17px 19px">
        <div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap">
          <div style="flex:1;min-width:220px">
            <h3 style="font-size:15.5px">${esc(r.nome || 'Automação sem nome')}</h3>
            ${r.descricao ? `<p class="desc" style="margin:3px 0 0">${esc(r.descricao)}</p>` : ''}
            <p style="color:var(--muted);font-size:13.5px;margin-top:8px">
              Quando <strong style="color:var(--cyan)">${esc(gatilhoLabel(r.gatilho))}</strong>
              ${acao ? ` → <strong style="color:var(--text)">${esc(acaoLabel(acao.tipo))}</strong>` : ' → sem ação definida'}
            </p>
          </div>
          ${badge(r.ativa ? 'ativa' : 'inativa', r.ativa ? 'Ativa' : 'Inativa')}
        </div>
        <div style="display:flex;gap:9px;align-items:center;margin-top:14px;flex-wrap:wrap">
          <label class="switch" aria-label="${r.ativa ? 'Desativar' : 'Ativar'} ${esc(r.nome || 'automação')}">
            <input type="checkbox" data-toggle="${esc(r.id)}" ${r.ativa ? 'checked' : ''}><i></i>
          </label>
          <span style="color:var(--muted);font-size:13.5px">${r.ativa ? 'Ligada' : 'Desligada'}</span>
          <span style="flex:1"></span>
          <button type="button" class="btn btn-sm" data-edit="${esc(r.id)}">${icon('edit')} Editar</button>
          <button type="button" class="btn btn-sm btn-danger" data-del="${esc(r.id)}">${icon('trash')} Excluir</button>
        </div>
      </article>`;
    }).join('')}</div>`;

    const byId = (id) => regras.find((r) => String(r.id) === String(id));
    listEl.querySelectorAll('[data-toggle]').forEach((cb) =>
      cb.addEventListener('change', async () => {
        const regra = byId(cb.dataset.toggle);
        try {
          await api.update('automacoes', regra.id, { ativa: cb.checked });
          toast(cb.checked ? 'Automação ativada.' : 'Automação desativada.', 'success');
          load();
        } catch (err) { toastError(err); cb.checked = !cb.checked; }
      }));
    listEl.querySelectorAll('[data-edit]').forEach((b) =>
      b.addEventListener('click', () => openForm(byId(b.dataset.edit))));
    listEl.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        const regra = byId(b.dataset.del);
        const ok = await confirmModal({
          title: 'Excluir automação',
          message: `Excluir a regra "${regra?.nome || ''}" definitivamente?`,
          confirmLabel: 'Excluir', danger: true,
        });
        if (!ok) return;
        try {
          await api.remove('automacoes', regra.id);
          toast('Automação excluída.', 'success');
          load();
        } catch (err) { toastError(err); }
      }));
  }

  async function loadExecucoes() {
    execEl.innerHTML = skeletonHTML(3);
    try {
      const execs = asList(await api.get('/api/automacoes/execucoes', { limit: 30 })).dados;
      execEl.innerHTML = execs.length
        ? `<div class="feed">${execs.map((e) => `
            <div class="feed-item"><span class="feed-dot" style="background:${/erro|falha/i.test(e.status || '') ? 'var(--red)' : 'var(--green)'}"></span>
              <span class="f-main">${esc(gatilhoLabel(e.gatilho) || 'Execução')}
                ${e.resultado || e.erro ? `<br><span style="color:var(--muted);font-size:12.5px">${esc(e.erro || e.resultado)}</span>` : ''}
                ${e.status ? ` ${badge(e.status, labelize(e.status))}` : ''}</span>
              <span class="f-when" title="${esc(fmtDateTime(e.criado_em || e.executado_em))}">${esc(relTime(e.criado_em || e.executado_em))}</span>
            </div>`).join('')}</div>`
        : '<p style="color:var(--muted)">Nenhuma execução registrada ainda. Use os botões de verificação acima para rodar as regras agora.</p>';
    } catch (err) {
      execEl.innerHTML = errorHTML(err);
      bindRetry(execEl, loadExecucoes);
    }
  }

  async function openForm(regra) {
    const isEdit = Boolean(regra?.id);
    const acao = regra ? acaoPrincipal(regra) : null;
    await formModal({
      title: isEdit ? 'Editar automação' : 'Nova automação',
      submitLabel: isEdit ? 'Salvar alterações' : 'Criar automação',
      wide: true,
      fields: [
        { name: 'nome', label: 'Nome da regra', required: true, value: regra?.nome, full: true,
          placeholder: 'Ex.: Cobrar follow-up vencido' },
        { name: 'descricao', label: 'Descrição', value: regra?.descricao, full: true,
          placeholder: 'Para que serve esta regra (opcional)' },
        { name: 'gatilho', label: 'Quando acontecer (gatilho)', type: 'select',
          value: regra?.gatilho || 'tarefa_vencida',
          options: GATILHOS.map((g) => ({ value: g.value, label: g.label })) },
        { name: 'acao_tipo', label: 'Então fazer (ação principal)', type: 'select',
          value: acao?.tipo || 'criar_tarefa',
          options: ACOES.map((a) => ({ value: a.value, label: a.label })) },
        { name: 'acao_param', label: 'Detalhe da ação', full: true,
          value: paramDaAcao(acao),
          hint: 'Título da tarefa/atividade, texto da mensagem, nome da tag ou novo status — conforme a ação. Use {nome} e {titulo} para inserir dados do lead/negócio.',
          placeholder: 'Ex.: Ligar para o lead e remarcar o follow-up' },
        { name: 'condicao', label: 'Condição (opcional)', full: true,
          value: regra?.condicoes && typeof regra.condicoes === 'object'
            ? Object.entries(regra.condicoes).filter(([k]) => k !== 'descricao').map(([k, v]) => `${k}=${v}`).join(', ')
            : '',
          hint: 'Formato campo=valor, ex.: status=novo. Vazio = sempre executa.',
          placeholder: 'Ex.: status=novo' },
        { name: 'ativa', label: 'Estado', type: 'checkbox', value: regra ? Boolean(regra.ativa) : true,
          checkLabel: 'Automação ativa' },
      ],
      onSubmit: async (data) => {
        const condicoes = {};
        if (data.condicao) {
          for (const parte of data.condicao.split(',')) {
            const [campo, ...resto] = parte.split('=');
            if (!campo?.trim() || !resto.length) {
              throw new Error('Condição inválida. Use o formato campo=valor (ex.: status=novo) ou deixe vazio.');
            }
            condicoes[campo.trim()] = resto.join('=').trim();
          }
        }
        // Preserva ações extras de regras existentes (ex.: seeds com 2 ações).
        const acoesAnteriores = Array.isArray(regra?.acoes) ? regra.acoes.slice(1) : [];
        const payload = {
          nome: data.nome,
          descricao: data.descricao || null,
          gatilho: data.gatilho,
          condicoes,
          acoes: [montarAcao(data.acao_tipo, data.acao_param), ...acoesAnteriores],
          ativa: data.ativa,
        };
        if (isEdit) await api.update('automacoes', regra.id, payload);
        else await api.create('automacoes', payload);
        toast(isEdit ? 'Automação atualizada.' : 'Automação criada.', 'success');
        load();
      },
    });
  }

  container.querySelector('[data-new]').addEventListener('click', () => openForm(null));
  container.querySelector('[data-refresh-exec]').addEventListener('click', loadExecucoes);
  container.querySelectorAll('[data-run]').forEach((b) =>
    b.addEventListener('click', async () => {
      const gatilho = b.dataset.run;
      b.disabled = true;
      const original = b.innerHTML;
      b.textContent = 'Verificando…';
      try {
        const result = await api.post('/api/automacoes/executar', { gatilho });
        const processados = result?.processados ?? 0;
        const execucoes = Array.isArray(result?.execucoes) ? result.execucoes.length : 0;
        toast(`Verificação de "${gatilhoLabel(gatilho)}" concluída: ${processados} item(ns) analisado(s), ${execucoes} execução(ões) de regra.`, 'success');
        loadExecucoes();
        ctx.refreshBadges();
      } catch (err) {
        toastError(err, 'Não foi possível executar a verificação.');
      }
      b.disabled = false;
      b.innerHTML = original;
    }));

  await Promise.all([load(), loadExecucoes()]);
}
