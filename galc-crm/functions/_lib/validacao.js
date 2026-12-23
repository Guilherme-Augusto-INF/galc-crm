// Validação de entrada da API: whitelist de campos, tipos, limites e formatos.
// Tudo que entra do frontend passa por aqui antes de chegar ao banco —
// campo fora da whitelist é ignorado (nunca gravado), tipo errado vira 400
// com mensagem clara em português.

import { ErroHttp } from './http.js';

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Telefone BR/internacional: dígitos com +, espaços, parênteses e hífen; 8–15 dígitos.
const RE_TELEFONE = /^\+?[\d\s()\-]{8,20}$/;

export function ehUuid(valor) {
  return typeof valor === 'string' && RE_UUID.test(valor);
}

export function ehEmail(valor) {
  return typeof valor === 'string' && valor.length <= 254 && RE_EMAIL.test(valor.trim());
}

export function ehTelefone(valor) {
  if (typeof valor !== 'string' || !RE_TELEFONE.test(valor.trim())) return false;
  const digitos = valor.replace(/\D/g, '');
  return digitos.length >= 8 && digitos.length <= 15;
}

// Só dígitos (com + inicial se houver): forma canônica para gravar/comparar.
export function normalizarTelefone(valor) {
  const texto = String(valor ?? '').trim();
  const digitos = texto.replace(/\D/g, '');
  return texto.startsWith('+') ? `+${digitos}` : digitos;
}

export function exigirUuid(valor, rotulo = 'id') {
  if (!ehUuid(valor)) {
    throw new ErroHttp(400, 'id_invalido', `O ${rotulo} informado não é um identificador válido.`);
  }
  return valor;
}

// Especificação de campo:
// { tipo: 'texto'|'numero'|'inteiro'|'booleano'|'data'|'uuid'|'email'|'telefone'|'json',
//   obrigatorio?: bool, max?: number, enum?: [...], padrao?: any }
//
// validarCampos(dados, especificacao, { parcial }) → objeto só com campos da
// whitelist, já convertidos/limpos. parcial=true (PATCH) não exige obrigatórios.
export function validarCampos(dados, especificacao, { parcial = false } = {}) {
  if (dados === null || typeof dados !== 'object' || Array.isArray(dados)) {
    throw new ErroHttp(400, 'dados_invalidos', 'Os dados enviados precisam ser um objeto.');
  }
  const saida = {};

  for (const [campo, regra] of Object.entries(especificacao)) {
    const presente = Object.prototype.hasOwnProperty.call(dados, campo);
    let valor = dados[campo];

    if (!presente || valor === undefined) {
      if (!parcial && regra.obrigatorio) {
        throw new ErroHttp(400, 'campo_obrigatorio', `O campo "${campo}" é obrigatório.`);
      }
      if (!parcial && regra.padrao !== undefined) saida[campo] = regra.padrao;
      continue;
    }

    // null explícito limpa o campo (exceto obrigatório em criação).
    if (valor === null || (typeof valor === 'string' && valor.trim() === '' && regra.tipo !== 'texto')) {
      if (!parcial && regra.obrigatorio) {
        throw new ErroHttp(400, 'campo_obrigatorio', `O campo "${campo}" é obrigatório.`);
      }
      saida[campo] = null;
      continue;
    }

    switch (regra.tipo) {
      case 'texto': {
        if (typeof valor !== 'string') {
          throw new ErroHttp(400, 'tipo_invalido', `O campo "${campo}" precisa ser texto.`);
        }
        valor = valor.trim();
        const max = regra.max ?? 2000;
        if (valor.length > max) {
          throw new ErroHttp(400, 'texto_longo', `O campo "${campo}" passou de ${max} caracteres.`);
        }
        if (!parcial && regra.obrigatorio && valor === '') {
          throw new ErroHttp(400, 'campo_obrigatorio', `O campo "${campo}" é obrigatório.`);
        }
        if (valor === '' && !regra.obrigatorio) valor = null;
        break;
      }
      case 'email': {
        if (!ehEmail(valor)) {
          throw new ErroHttp(400, 'email_invalido', `O campo "${campo}" não é um e-mail válido.`);
        }
        valor = valor.trim().toLowerCase();
        break;
      }
      case 'telefone': {
        if (!ehTelefone(valor)) {
          throw new ErroHttp(400, 'telefone_invalido', `O campo "${campo}" não é um telefone válido.`);
        }
        valor = normalizarTelefone(valor);
        break;
      }
      case 'uuid': {
        if (!ehUuid(valor)) {
          throw new ErroHttp(400, 'id_invalido', `O campo "${campo}" não é um identificador válido.`);
        }
        break;
      }
      case 'numero': {
        valor = typeof valor === 'string' ? Number(valor.replace(',', '.')) : valor;
        if (typeof valor !== 'number' || !Number.isFinite(valor)) {
          throw new ErroHttp(400, 'tipo_invalido', `O campo "${campo}" precisa ser um número.`);
        }
        if (regra.min !== undefined && valor < regra.min) {
          throw new ErroHttp(400, 'valor_fora_da_faixa', `O campo "${campo}" precisa ser no mínimo ${regra.min}.`);
        }
        break;
      }
      case 'inteiro': {
        valor = typeof valor === 'string' ? Number(valor) : valor;
        if (!Number.isInteger(valor)) {
          throw new ErroHttp(400, 'tipo_invalido', `O campo "${campo}" precisa ser um número inteiro.`);
        }
        if (regra.min !== undefined && valor < regra.min) {
          throw new ErroHttp(400, 'valor_fora_da_faixa', `O campo "${campo}" precisa ser no mínimo ${regra.min}.`);
        }
        break;
      }
      case 'booleano': {
        if (typeof valor === 'string') {
          if (['true', '1', 'sim'].includes(valor.toLowerCase())) valor = true;
          else if (['false', '0', 'nao', 'não'].includes(valor.toLowerCase())) valor = false;
        }
        if (typeof valor !== 'boolean') {
          throw new ErroHttp(400, 'tipo_invalido', `O campo "${campo}" precisa ser verdadeiro ou falso.`);
        }
        break;
      }
      case 'data': {
        if (typeof valor !== 'string' || Number.isNaN(Date.parse(valor))) {
          throw new ErroHttp(400, 'data_invalida', `O campo "${campo}" não é uma data válida.`);
        }
        // Mantém 'AAAA-MM-DD' como veio; datetime vira ISO completo.
        valor = /^\d{4}-\d{2}-\d{2}$/.test(valor) ? valor : new Date(valor).toISOString();
        break;
      }
      case 'json': {
        if (typeof valor !== 'object') {
          throw new ErroHttp(400, 'tipo_invalido', `O campo "${campo}" precisa ser um objeto ou lista.`);
        }
        if (JSON.stringify(valor).length > 32_768) {
          throw new ErroHttp(400, 'texto_longo', `O campo "${campo}" está grande demais.`);
        }
        break;
      }
      default:
        break;
    }

    if (regra.enum && valor !== null && !regra.enum.includes(valor)) {
      throw new ErroHttp(
        400,
        'valor_invalido',
        `O campo "${campo}" precisa ser um destes: ${regra.enum.join(', ')}.`,
      );
    }

    saida[campo] = valor;
  }

  return saida;
}

// Termo de busca seguro para o filtro or=(col.ilike.*termo*) do PostgREST:
// remove os caracteres que quebram a sintaxe do filtro.
export function limparTermoBusca(termo) {
  return String(termo ?? '')
    .replace(/[,()*%\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
}
