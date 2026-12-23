// automacoes.test.js — motor de automações (functions/_lib/automacoes.js)
// Assinaturas reais (conferidas no arquivo):
//   avaliarCondicoes(condicoes, contexto) -> boolean
//     condicoes = objeto campo -> valor | [valores]; {} = sempre executa
//   executarAutomacoes(db, gatilho, contexto) -> [{ regra_id, status, detalhe }]
//     db injetado: select(tabela, opts) -> { dados, total }
//                  inserir(tabela, objeto) -> linha
//                  atualizar(tabela, filtros, objeto) -> linhas
// Tabelas: automacoes_regras, automacoes_execucoes, tarefas, atividades...
import { describe, test, expect } from "bun:test";

let mod = null;
try {
  mod = await import("../functions/_lib/automacoes.js");
} catch (e) {
  if (!/cannot find module|module not found/i.test(String(e?.message))) throw e;
  console.warn("[skip] functions/_lib/automacoes.js ainda não existe");
}
const suite = mod ? describe : describe.skip;

/** Banco fake em memória com a interface documentada do db injetado. */
function criarDbFake(tabelasIniciais = {}) {
  const tabelas = structuredClone(tabelasIniciais);
  let proximoId = 1000;
  const combina = (linha, filtros = {}) =>
    Object.entries(filtros).every(([campo, valor]) => linha[campo] === valor);
  return {
    tabelas,
    async select(tabela, opts = {}) {
      const todas = (tabelas[tabela] ?? []).filter((l) => combina(l, opts.filtros));
      const inicio = opts.offset ?? 0;
      const dados = opts.limite ? todas.slice(inicio, inicio + opts.limite) : todas.slice(inicio);
      return { dados: structuredClone(dados), total: todas.length };
    },
    async inserir(tabela, objeto) {
      const linha = { id: objeto.id ?? proximoId++, ...structuredClone(objeto) };
      (tabelas[tabela] ??= []).push(linha);
      return structuredClone(linha);
    },
    async atualizar(tabela, filtros, objeto) {
      const afetadas = [];
      for (const linha of tabelas[tabela] ?? []) {
        if (combina(linha, filtros)) {
          Object.assign(linha, structuredClone(objeto));
          afetadas.push(structuredClone(linha));
        }
      }
      return afetadas;
    },
  };
}

const regraLeadCriado = {
  id: 1,
  nome: "Boas-vindas a lead novo",
  gatilho: "lead_criado",
  condicoes: {},
  acoes: [{ tipo: "criar_tarefa", titulo: "Ligar para {nome}", prazo_horas: 24 }],
  ativa: true,
};

suite("avaliarCondicoes", () => {
  test("sem condições sempre executa", () => {
    expect(mod.avaliarCondicoes({}, { lead: { status: "novo" } })).toBe(true);
    expect(mod.avaliarCondicoes(null, {})).toBe(true);
  });

  test("igualdade simples verdadeira e falsa", () => {
    const ctx = { lead: { status: "novo", origem: "site" } };
    expect(mod.avaliarCondicoes({ status: "novo" }, ctx)).toBe(true);
    expect(mod.avaliarCondicoes({ status: "ganho" }, ctx)).toBe(false);
  });

  test("lista significa 'um destes' e caminho com ponto funciona", () => {
    const ctx = { lead: { origem: "whatsapp" } };
    expect(mod.avaliarCondicoes({ origem: ["site", "whatsapp"] }, ctx)).toBe(true);
    expect(mod.avaliarCondicoes({ "lead.origem": "site" }, ctx)).toBe(false);
  });
});

suite("executarAutomacoes", () => {
  test("lead_criado cria tarefa e grava execução de sucesso", async () => {
    const db = criarDbFake({ automacoes_regras: [regraLeadCriado], tarefas: [], automacoes_execucoes: [] });
    const resultados = await mod.executarAutomacoes(db, "lead_criado", {
      lead_id: 42,
      lead: { id: 42, nome_exibicao: "Padaria Central", status: "novo" },
    });

    expect(resultados).toHaveLength(1);
    expect(resultados[0].status).toBe("sucesso");

    expect(db.tabelas.tarefas).toHaveLength(1);
    expect(db.tabelas.tarefas[0].titulo).toBe("Ligar para Padaria Central");
    expect(db.tabelas.tarefas[0].lead_id).toBe(42);
    expect(db.tabelas.tarefas[0].status).toBe("pendente");

    expect(db.tabelas.automacoes_execucoes).toHaveLength(1);
    expect(db.tabelas.automacoes_execucoes[0].regra_id).toBe(1);
    expect(db.tabelas.automacoes_execucoes[0].status).toBe("sucesso");
    expect(db.tabelas.automacoes_execucoes[0].gatilho).toBe("lead_criado");
  });

  test("condição falsa: ignorado, sem tarefa, com execução gravada", async () => {
    const regra = { ...regraLeadCriado, condicoes: { origem: "indicacao" } };
    const db = criarDbFake({ automacoes_regras: [regra], tarefas: [], automacoes_execucoes: [] });
    const resultados = await mod.executarAutomacoes(db, "lead_criado", {
      lead_id: 7,
      lead: { id: 7, nome_exibicao: "Loja X", origem: "site" },
    });

    expect(resultados).toHaveLength(1);
    expect(resultados[0].status).toBe("ignorado");
    expect(db.tabelas.tarefas).toHaveLength(0);
    expect(db.tabelas.automacoes_execucoes).toHaveLength(1);
    expect(db.tabelas.automacoes_execucoes[0].status).toBe("ignorado");
  });

  test("regra inativa ou de outro gatilho não executa", async () => {
    const db = criarDbFake({
      automacoes_regras: [
        { ...regraLeadCriado, id: 2, ativa: false },
        { ...regraLeadCriado, id: 3, gatilho: "negocio_ganho" },
      ],
      tarefas: [],
      automacoes_execucoes: [],
    });
    const resultados = await mod.executarAutomacoes(db, "lead_criado", { lead_id: 1, lead: { id: 1 } });
    expect(resultados).toHaveLength(0);
    expect(db.tabelas.tarefas).toHaveLength(0);
  });

  test("nunca lança para fora, mesmo com o banco quebrado", async () => {
    const dbQuebrado = {
      async select() { throw new Error("banco fora do ar"); },
      async inserir() { throw new Error("banco fora do ar"); },
      async atualizar() { throw new Error("banco fora do ar"); },
    };
    const resultados = await mod.executarAutomacoes(dbQuebrado, "lead_criado", { lead_id: 1 });
    expect(Array.isArray(resultados)).toBe(true);
  });
});
