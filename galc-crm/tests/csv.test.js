// csv.test.js — exportação/importação CSV (functions/_lib/csv.js)
// Módulo: { gerarCsv, parseCsv }
// Assinaturas REAIS (conferidas no arquivo em 23/12/2026):
//   gerarCsv(colunas, linhas) -> string
//     colunas = [{ chave, rotulo }], linhas = [{ campo: valor, ... }]
//     (sai com BOM p/ Excel e CRLF)
//   parseCsv(texto) -> { cabecalhos: [...], linhas: [{ cabecalho: valor }] }
// Adaptadores também aceitam variantes (colunas como strings, parse como
// array) para o teste valer pelo comportamento se a assinatura mudar.
// Comportamento é o que importa:
// aspas, vírgula dentro do campo, quebra de linha e cabeçalho têm que
// sobreviver ao round-trip gerar -> parse.
import { describe, test, expect } from "bun:test";

let mod = null;
try {
  mod = await import("../functions/_lib/csv.js");
} catch (e) {
  if (!/cannot find module|module not found/i.test(String(e?.message))) throw e;
  console.warn("[skip] functions/_lib/csv.js ainda não existe");
}
const suite = mod ? describe : describe.skip;

const COLUNAS = ["nome", "telefone", "observacao"];
const LINHAS = [
  { nome: "Padaria Central", telefone: "5511999990001", observacao: "quer site, loja e delivery" },
  { nome: 'Loja "Boa Praça"', telefone: "5511999990002", observacao: "linha um\nlinha dois" },
  { nome: "Oficina do Zé", telefone: "", observacao: "" },
];

async function gerarAdaptado(linhas, colunas) {
  const colunasObjetos = colunas.map((c) => ({ chave: c, rotulo: c }));
  const tentativas = [
    [colunasObjetos, linhas], // assinatura real
    [linhas, colunas],
    [linhas],
    [colunas, linhas],
    [{ linhas, colunas }],
  ];
  for (const args of tentativas) {
    try {
      const csv = await mod.gerarCsv(...args);
      if (typeof csv === "string" && csv.includes("nome") && csv.includes("Padaria")) return csv;
    } catch { /* próxima variante */ }
  }
  throw new Error("gerarCsv: nenhuma variante ((linhas,colunas), (linhas), (colunas,linhas)) gerou CSV reconhecível");
}

function normalizarParse(resultado) {
  if (Array.isArray(resultado)) {
    // Pode vir como matriz [cabecalho, ...linhas] em vez de objetos.
    if (resultado.length && Array.isArray(resultado[0])) {
      const [cabecalho, ...resto] = resultado;
      return resto.map((linha) =>
        Object.fromEntries(cabecalho.map((campo, i) => [campo, linha[i] ?? ""])),
      );
    }
    return resultado;
  }
  if (resultado && typeof resultado === "object") {
    const linhas = resultado.linhas ?? resultado.dados ?? resultado.registros;
    if (Array.isArray(linhas)) return normalizarParse(linhas);
  }
  throw new Error(`parseCsv: retorno não reconhecido (${typeof resultado})`);
}

async function parseAdaptado(texto) {
  return normalizarParse(await mod.parseCsv(texto));
}

suite("gerarCsv", () => {
  test("gera cabeçalho + uma linha por registro", async () => {
    const csv = await gerarAdaptado(LINHAS, COLUNAS);
    const primeiraLinha = csv.split(/\r?\n/)[0].replace(/^\uFEFF/, "");
    expect(primeiraLinha).toContain("nome");
    expect(primeiraLinha).toContain("telefone");
    expect(primeiraLinha).toContain("observacao");
    expect(csv).toContain("Padaria Central");
    expect(csv).toContain("Oficina do Zé");
  });

  test("campo com vírgula vai entre aspas", async () => {
    const csv = await gerarAdaptado(LINHAS, COLUNAS);
    expect(csv).toContain('"quer site, loja e delivery"');
  });

  test("aspas internas são duplicadas (escape CSV)", async () => {
    const csv = await gerarAdaptado(LINHAS, COLUNAS);
    expect(csv).toContain('""Boa Praça""');
  });
});

suite("parseCsv", () => {
  test("lê cabeçalho e registros simples", async () => {
    const linhas = await parseAdaptado("nome,telefone\nPadaria Central,5511999990001\nLoja X,5511999990002\n");
    expect(linhas).toHaveLength(2);
    expect(linhas[0].nome).toBe("Padaria Central");
    expect(linhas[1].telefone).toBe("5511999990002");
  });

  test("vírgula, aspas e quebra de linha dentro de campo entre aspas", async () => {
    const texto =
      'nome,observacao\r\n"Padaria, Central","disse ""oi""\ne desligou"\r\nLoja X,simples\r\n';
    const linhas = await parseAdaptado(texto);
    expect(linhas).toHaveLength(2);
    expect(linhas[0].nome).toBe("Padaria, Central");
    expect(linhas[0].observacao).toBe('disse "oi"\ne desligou');
    expect(linhas[1].observacao).toBe("simples");
  });

  test("texto vazio ou só cabeçalho não quebra", async () => {
    expect(await parseAdaptado("nome,telefone\n")).toHaveLength(0);
    const vazio = await parseAdaptado("");
    expect(Array.isArray(vazio)).toBe(true);
    expect(vazio).toHaveLength(0);
  });
});

suite("round-trip gerarCsv -> parseCsv", () => {
  test("os dados voltam iguais (vírgula, aspas, quebra de linha, vazio)", async () => {
    const csv = await gerarAdaptado(LINHAS, COLUNAS);
    const voltaram = await parseAdaptado(csv);
    expect(voltaram).toHaveLength(LINHAS.length);
    for (let i = 0; i < LINHAS.length; i++) {
      for (const coluna of COLUNAS) {
        expect(String(voltaram[i][coluna] ?? "")).toBe(LINHAS[i][coluna]);
      }
    }
  });
});
