// CSV simples e correto: geração com aspas quando precisa e parser que
// entende aspas, vírgula dentro de aspas, aspas escapadas ("") e CRLF.
// Separador vírgula (padrão) — a importação também aceita ponto e vírgula,
// comum em planilha brasileira exportada do Excel.

function escaparCelula(valor) {
  if (valor === null || valor === undefined) return '';
  const texto = String(valor);
  if (/[",\r\n;]/.test(texto)) return `"${texto.replaceAll('"', '""')}"`;
  return texto;
}

// colunas: [{ chave, rotulo }] — linhas: array de objetos.
export function gerarCsv(colunas, linhas) {
  const cabecalho = colunas.map((c) => escaparCelula(c.rotulo ?? c.chave)).join(',');
  const corpo = linhas.map((linha) => colunas.map((c) => escaparCelula(linha[c.chave])).join(','));
  // BOM para o Excel abrir acentos corretamente.
  return '\uFEFF' + [cabecalho, ...corpo].join('\r\n') + '\r\n';
}

// Divide o texto em registros (arrays de células), respeitando aspas.
function dividirRegistros(texto, separador) {
  const registros = [];
  let registro = [];
  let celula = '';
  let dentroDeAspas = false;

  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (dentroDeAspas) {
      if (c === '"') {
        if (texto[i + 1] === '"') {
          celula += '"';
          i++;
        } else {
          dentroDeAspas = false;
        }
      } else {
        celula += c;
      }
    } else if (c === '"') {
      dentroDeAspas = true;
    } else if (c === separador) {
      registro.push(celula);
      celula = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      registro.push(celula);
      celula = '';
      registros.push(registro);
      registro = [];
    } else {
      celula += c;
    }
  }
  if (celula !== '' || registro.length > 0) {
    registro.push(celula);
    registros.push(registro);
  }
  return registros.filter((r) => r.some((c) => c.trim() !== ''));
}

// parseCsv(texto) → { cabecalhos: [...], linhas: [{ cabecalho: valor }] }
// Detecta separador (';' se a primeira linha tiver mais ';' que ',').
export function parseCsv(textoBruto) {
  const texto = String(textoBruto ?? '').replace(/^\uFEFF/, '');
  if (!texto.trim()) return { cabecalhos: [], linhas: [] };

  const primeiraLinha = texto.split(/\r?\n/, 1)[0] ?? '';
  const separador =
    (primeiraLinha.match(/;/g)?.length ?? 0) > (primeiraLinha.match(/,/g)?.length ?? 0) ? ';' : ',';

  const registros = dividirRegistros(texto, separador);
  if (registros.length === 0) return { cabecalhos: [], linhas: [] };

  const cabecalhos = registros[0].map((c) => c.trim());
  const linhas = registros.slice(1).map((registro) => {
    const objeto = {};
    cabecalhos.forEach((cabecalho, i) => {
      objeto[cabecalho] = (registro[i] ?? '').trim();
    });
    return objeto;
  });
  return { cabecalhos, linhas };
}
