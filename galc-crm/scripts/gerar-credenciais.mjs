#!/usr/bin/env bun
/**
 * gerar-credenciais.mjs — gera as credenciais do dono do Galc CRM.
 *
 * Uso:
 *   bun scripts/gerar-credenciais.mjs      (ou: node scripts/gerar-credenciais.mjs)
 *   echo "minha-senha" | bun scripts/gerar-credenciais.mjs   (lê do stdin)
 *
 * O que ele gera (só imprime na tela — não grava nada em arquivo):
 *   OWNER_PASSWORD_HASH   PBKDF2-SHA256, 210000 iterações, salt de 16 bytes,
 *                         formato: pbkdf2$iteracoes$saltB64$hashB64
 *   SESSION_SECRET        32 bytes aleatórios em hexadecimal
 *   WHATSAPP_VERIFY_TOKEN sugestão aleatória (você cola o mesmo valor na Meta)
 *
 * A senha em si NUNCA é salva nem impressa: só o hash sai daqui.
 */

const ITERACOES = 210000;
const TAMANHO_SALT = 16; // bytes
const TAMANHO_HASH = 32; // bytes (256 bits)

const enc = new TextEncoder();

function paraB64(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function paraHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function aleatorio(nBytes) {
  const buf = new Uint8Array(nBytes);
  crypto.getRandomValues(buf);
  return buf;
}

async function gerarHashSenha(senha) {
  const salt = aleatorio(TAMANHO_SALT);
  const chave = await crypto.subtle.importKey(
    "raw",
    enc.encode(senha),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERACOES },
    chave,
    TAMANHO_HASH * 8,
  );
  return `pbkdf2$${ITERACOES}$${paraB64(salt)}$${paraB64(new Uint8Array(bits))}`;
}

/** Confere a senha contra o hash gerado, igual ao backend (auth.js). */
async function verificarSenha(senha, hashArmazenado) {
  const partes = String(hashArmazenado).trim().split("$");
  if (partes.length !== 4 || partes[0] !== "pbkdf2") return false;
  const deB64 = (texto) => {
    const limpo = texto.trim();
    const preenchido = limpo + "=".repeat((4 - (limpo.length % 4)) % 4);
    return Uint8Array.from(atob(preenchido), (c) => c.charCodeAt(0));
  };
  const salt = deB64(partes[2]);
  const esperado = deB64(partes[3]);
  const chave = await crypto.subtle.importKey("raw", enc.encode(senha), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: Number.parseInt(partes[1], 10) },
    chave,
    TAMANHO_HASH * 8,
  );
  const calculado = new Uint8Array(bits);
  if (calculado.length !== esperado.length) return false;
  let diferenca = 0;
  for (let i = 0; i < calculado.length; i++) diferenca |= calculado[i] ^ esperado[i];
  return diferenca === 0;
}

/** Lê uma linha do terminal sem ecoar os caracteres (prompt oculto). */
function lerSenhaOculta(rotulo) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    let valor = "";
    stdout.write(rotulo);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");

    const aoTeclar = (tecla) => {
      if (tecla === "\r" || tecla === "\n") {
        limpar();
        stdout.write("\n");
        resolve(valor);
      } else if (tecla === "\u0003") {
        // Ctrl+C
        limpar();
        stdout.write("\nCancelado.\n");
        process.exit(130);
      } else if (tecla === "\u007f" || tecla === "\b") {
        valor = valor.slice(0, -1);
      } else if (tecla >= " ") {
        valor += tecla;
        stdout.write("*");
      }
    };
    const limpar = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", aoTeclar);
    };
    stdin.on("data", aoTeclar);
    stdin.once("error", (erro) => {
      limpar();
      reject(erro);
    });
  });
}

/** Lê o stdin inteiro (modo pipe) e devolve a primeira linha. */
async function lerSenhaDoStdin() {
  let texto = "";
  process.stdin.setEncoding("utf8");
  for await (const pedaco of process.stdin) texto += pedaco;
  return texto.split(/\r?\n/)[0] ?? "";
}

async function main() {
  let senha;
  if (process.stdin.isTTY) {
    console.log("Galc CRM — gerar credenciais do dono");
    console.log("A senha digitada não aparece na tela e não é salva em arquivo.\n");
    senha = await lerSenhaOculta("Senha do dono (mín. 10 caracteres): ");
    const confirmacao = await lerSenhaOculta("Repita a senha: ");
    if (senha !== confirmacao) {
      console.error("\nErro: as senhas não conferem. Rode de novo.");
      process.exit(1);
    }
  } else {
    senha = await lerSenhaDoStdin();
  }

  if (!senha || senha.length < 10) {
    console.error(
      "Erro: a senha precisa ter pelo menos 10 caracteres. Use uma frase-senha forte e única.",
    );
    process.exit(1);
  }

  const hash = await gerarHashSenha(senha);
  // Autoconferência: o hash gerado TEM que aceitar a senha digitada,
  // pelo mesmo caminho que o backend usa. Se não aceitar, nada é impresso.
  if (!(await verificarSenha(senha, hash))) {
    console.error("Erro interno: o hash gerado não confere com a senha. Rode de novo.");
    process.exit(1);
  }
  const sessionSecret = paraHex(aleatorio(32));
  const verifyToken = paraHex(aleatorio(24));

  console.log(`
====================================================================
Credenciais geradas — copie agora (elas não ficam salvas em arquivo)
Hash conferido contra a senha digitada (${senha.length} caracteres).
O valor do hash tem ${hash.length} caracteres e termina com "=" —
copie ele INTEIRO, incluindo o "=" final.
====================================================================

OWNER_PASSWORD_HASH=${hash}

SESSION_SECRET=${sessionSecret}

WHATSAPP_VERIFY_TOKEN=${verifyToken}
  (sugestão: use este mesmo valor ao cadastrar o webhook na Meta)

--------------------------------------------------------------------
Onde colar (produção):
  1. Abra o painel da Cloudflare > Workers & Pages > galc-crm.
  2. Settings > Variables and secrets > Production > Add.
  3. Cadastre OWNER_EMAIL (seu e-mail, tipo Text) e os três valores acima.
  4. Use o tipo "Secret" em OWNER_PASSWORD_HASH, SESSION_SECRET e
     WHATSAPP_VERIFY_TOKEN. Copie só o valor depois do "=", inteiro,
     sem quebra de linha no meio.
  5. Salve e faça um novo deploy para as variáveis valerem (segredo
     cadastrado depois do deploy só entra no próximo).

Atenção:
  - Guarde a SENHA num gerenciador de senhas: só o hash existe no servidor,
    não há "esqueci minha senha". Perdeu a senha? Rode este script de novo
    e troque o OWNER_PASSWORD_HASH no painel.
  - Trocar o SESSION_SECRET derruba as sessões abertas (precisa relogar).
  - Nunca cole esses valores no código, no Git ou no frontend.
====================================================================
`);
}

main().catch((erro) => {
  console.error("Erro inesperado:", erro?.message ?? erro);
  process.exit(1);
});
