// Dashboard — KPIs, pipeline por etapa, origens, atividades e follow-ups (dados reais da API).
import { api, asList } from '../api.js';
import { esc, fmtMoney, fmtNumber, relTime, fmtDate, skeletonHTML, errorHTML, bindRetry, emptyHTML, labelize, } from '../ui.js';

export async function renderDashboard(container, ctx) {
  container.innerHTML = `
    <div class="page-head"><h1>Dashboard</h1>
      <p class="sub">Visão geral das vendas da Galc Sites, direto do banco.</p></div>
    <div class="kpi-grid">${'<div class="skeleton skeleton-card"></div>'.repeat(6)}</div>
    ${skeletonHTML(4)}`;

  let dash;
  let atrasadas = [];
  try {
    const [d, t] = await Promise.all([
      api.get('/api/dashboard'),
      api.get('/api/tarefas/atrasadas').catch(() => null),
    ]);
    dash = d || {};
    atrasadas = asList(t).dados;
  } catch (err) {
    container.innerHTML = `<div class="page-head"><h1>Dashboard</h1></div>${errorHTML(err)}`;
    bindRetry(container, () => renderDashboard(container, ctx));
    return;
  }

  const kpis = [
    { label: 'Total de leads', value: fmtNumber(dash.totalLeads), sub: `${fmtNumber(dash.leadsNovos)} novos nos últimos 7 dias`, route: 'leads' },
    { label: 'Negócios abertos', value: fmtNumber(dash.negociosAbertos), sub: 'no pipeline agora', route: 'pipeline' },
    { label: 'Valor em pipeline', value: fmtMoney(dash.valorPipeline), sub: 'soma dos negócios abertos', route: 'pipeline' },
    { label: 'Taxa de conversão', value: dash.taxaConversao == null ? '—' : `${Number(dash.taxaConversao).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`, sub: `${fmtNumber(dash.ganhos)} ganhos · ${fmtNumber(dash.perdidos)} perdidos`, route: 'pipeline' },
    { label: 'Tarefas pendentes', value: fmtNumber(dash.tarefasPendentes), sub: 'aguardando você', route: 'tarefas' },
    { label: 'Follow-ups atrasados', value: fmtNumber(dash.followUpsAtrasados), sub: 'precisam de atenção', route: 'tarefas', alert: Number(dash.followUpsAtrasados) > 0 },
  ];

  const etapas = Array.isArray(dash.pipelinePorEtapa) ? dash.pipelinePorEtapa : [];
  const maxQtd = Math.max(1, ...etapas.map((e) => Number(e.quantidade) || 0));
  const origens = Array.isArray(dash.leadsPorOrigem) ? dash.leadsPorOrigem : [];
  const maxOrigem = Math.max(1, ...origens.map((o) => Number(o.quantidade) || 0));
  const atividades = (Array.isArray(dash.atividadesRecentes) ? [...dash.atividadesRecentes] : [])
    .sort((a, b) => String(b.criado_em || '').localeCompare(String(a.criado_em || '')));

  container.innerHTML = `
    <div class="page-head"><h1>Dashboard</h1>
      <p class="sub">Visão geral das vendas da Galc Sites, direto do banco.</p></div>
    <div class="kpi-grid">
      ${kpis.map((k) => `
        <button type="button" class="kpi${k.alert ? ' alert' : ''}" data-route="${esc(k.route)}"
          aria-label="${esc(k.label)}: ${esc(k.value)}. Abrir tela relacionada.">
          <span class="k-label">${esc(k.label)}</span>
          <span class="k-value" style="display:block">${esc(k.value)}</span>
          <span class="k-sub">${esc(k.sub)}</span>
        </button>`).join('')}
    </div>
    <div class="grid-2">
      <div style="display:grid;gap:16px">
        <section class="card" aria-label="Pipeline por etapa">
          <h3>Pipeline por etapa
            <button type="button" class="btn btn-sm btn-ghost" data-route="pipeline">Abrir pipeline</button></h3>
          ${etapas.length ? etapas.map((e) => `
            <div class="bar-row">
              <span>${esc(e.etapa || 'Sem etapa')}</span>
              <span class="bar-track" role="img" aria-label="${esc(e.etapa || '')}: ${esc(fmtNumber(e.quantidade))} negócios, ${esc(fmtMoney(e.valor))}">
                <span class="bar-fill" style="display:block;width:${Math.round(((Number(e.quantidade) || 0) / maxQtd) * 100)}%"></span>
              </span>
              <span class="bar-val">${esc(fmtNumber(e.quantidade))} · ${esc(fmtMoney(e.valor))}</span>
            </div>`).join('')
            : '<p style="color:var(--muted)">Nenhum negócio no pipeline ainda. Crie o primeiro na tela de Pipeline.</p>'}
        </section>
        <section class="card" aria-label="Leads por origem">
          <h3>Leads por origem</h3>
          ${origens.length ? origens.map((o) => `
            <div class="bar-row">
              <span>${esc(labelize(o.origem || 'não informada'))}</span>
              <span class="bar-track"><span class="bar-fill" style="display:block;width:${Math.round(((Number(o.quantidade) || 0) / maxOrigem) * 100)}%"></span></span>
              <span class="bar-val">${esc(fmtNumber(o.quantidade))} leads</span>
            </div>`).join('')
            : '<p style="color:var(--muted)">Nenhum lead cadastrado ainda.</p>'}
        </section>
      </div>
      <div style="display:grid;gap:16px">
        <section class="card" aria-label="Follow-ups atrasados">
          <h3>Follow-ups atrasados
            <button type="button" class="btn btn-sm btn-ghost" data-route="tarefas">Ver tarefas</button></h3>
          ${atrasadas.length ? `<div class="feed">${atrasadas.slice(0, 6).map((t) => `
            <button type="button" class="feed-item" data-route="tarefas">
              <span class="feed-dot" style="background:var(--amber)"></span>
              <span class="f-main"><strong>${esc(t.titulo || 'Tarefa sem título')}</strong><br>
                <span style="color:var(--muted);font-size:12.5px">Prazo: ${esc(fmtDate(t.prazo))}${t.responsavel ? ` · ${esc(t.responsavel)}` : ''}</span></span>
              <span class="f-when">${esc(relTime(t.prazo))}</span>
            </button>`).join('')}</div>`
            : '<p style="color:var(--muted)">Nenhum follow-up atrasado. Tudo em dia.</p>'}
        </section>
        <section class="card" aria-label="Atividades recentes">
          <h3>Atividades recentes</h3>
          ${atividades.length ? `<div class="feed">${atividades.slice(0, 10).map((a) => `
            <div class="feed-item">
              <span class="feed-dot"></span>
              <span class="f-main">${esc(a.descricao || a.titulo || labelize(a.tipo) || 'Atividade')}
                ${a.tipo && a.descricao ? `<br><span style="color:var(--muted);font-size:12.5px">${esc(labelize(a.tipo))}</span>` : ''}</span>
              <span class="f-when" title="${esc(fmtDate(a.criado_em))}">${esc(relTime(a.criado_em))}</span>
            </div>`).join('')}</div>`
            : '<p style="color:var(--muted)">Nenhuma atividade registrada ainda. As ações no CRM aparecem aqui.</p>'}
        </section>
      </div>
    </div>`;

  container.querySelectorAll('[data-route]').forEach((el) =>
    el.addEventListener('click', () => ctx.navigate(el.dataset.route)));
}
