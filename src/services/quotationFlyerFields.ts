import { roundMoney } from './financeService.ts';
import {
  internalTermProblem,
  normalizeItemLabel,
} from '../../supabase/functions/_shared/flyerItemsContract.ts';

/**
 * Campos da proposta de viagem usados pela lâmina de cotação.
 * `proposalDate` e `balanceDueDate` são ISO `YYYY-MM-DD`;
 * `depositAmount` está na moeda da cotação.
 */
export interface QuotationFlyerFields {
  proposalDate?: string;
  depositAmount?: number;
  balanceDueDate?: string;
  notIncluded?: string[];
}

export const NOT_INCLUDED_MAX_ITEMS = 3;
export const NOT_INCLUDED_MAX_LENGTH = 100;
/** Linha automática da taxa local fica fora do limite das 3 linhas manuais. */
export const NOT_INCLUDED_TOTAL_MAX_ITEMS = NOT_INCLUDED_MAX_ITEMS + 1;
export const LOCAL_TAX_PREFIX = 'Taxa local: ';
/** Limite explícito do texto livre da taxa local no formulário e na linha pública. */
export const LOCAL_TAX_NOTES_MAX_LENGTH = NOT_INCLUDED_MAX_LENGTH;

const ISO_DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})/;

/**
 * Normaliza a lista de "Não incluído": remove espaços, descarta linhas vazias,
 * trunca cada linha em 100 caracteres e limita a lista a 3 itens.
 */
export function normalizeNotIncluded(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  return value
    .filter((line): line is string => typeof line === 'string')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => line.slice(0, NOT_INCLUDED_MAX_LENGTH))
    .slice(0, NOT_INCLUDED_MAX_ITEMS);
}

/**
 * Linha pública da taxa local: preserva o texto guardado e só acrescenta o
 * prefixo «Taxa local: » quando o texto ainda não começa por «Taxa local».
 */
export function localTaxLine(localTaxNotes: unknown): string | undefined {
  if (typeof localTaxNotes !== 'string') return undefined;
  const text = localTaxNotes.trim();
  if (!text) return undefined;
  return /^taxa\s+local\b/i.test(text) ? text : `${LOCAL_TAX_PREFIX}${text}`;
}

/** Chave de comparação normalizada (sem acentos, caixa ou espaços repetidos). */
export function notIncludedComparisonKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export interface PublicLocalTaxLine {
  line?: string;
  omittedReason?: string;
  truncated?: boolean;
}

/**
 * Linha pública da taxa local: normaliza, aplica a mesma política de conteúdo
 * interno das linhas manuais (preços continuam permitidos) e limita a 100
 * caracteres de forma explícita (o chamador decide se avisa da redução).
 */
export function resolvePublicLocalTaxLine(localTaxNotes: unknown): PublicLocalTaxLine {
  const raw = localTaxLine(localTaxNotes);
  if (!raw) return {};
  const normalized = normalizeItemLabel(raw);
  if (!normalized) return {};
  const problem = internalTermProblem(normalized);
  if (problem) return { omittedReason: problem };
  if (normalized.length > NOT_INCLUDED_MAX_LENGTH) {
    return { line: normalized.slice(0, NOT_INCLUDED_MAX_LENGTH), truncated: true };
  }
  return { line: normalized };
}

/** Acrescenta a linha automática da taxa local sem duplicar linhas manuais. */
export function appendLocalTaxLine(lines: string[], localTaxNotes: unknown): string[] {
  const result = resolvePublicLocalTaxLine(localTaxNotes);
  if (!result.line) return lines;
  const key = notIncludedComparisonKey(result.line);
  if (lines.some(existing => notIncludedComparisonKey(existing) === key)) return lines;
  return [...lines, result.line];
}

/**
 * Converte o valor do formulário em número (aceita vírgula decimal).
 * Negativos, vazios e valores não numéricos são descartados.
 */
export function parseDepositAmount(value: unknown): number | undefined {
  if (typeof value === 'string') {
    const normalized = value.trim().replace(',', '.');
    if (!normalized) return undefined;
    return parseDepositAmount(Number(normalized));
  }

  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }

  return roundMoney(value);
}

/**
 * Aviso não bloqueante quando o sinal ultrapassa o preço de venda.
 * Retorna `null` quando não há conflito ou quando falta um dos valores.
 */
export function depositOverSalePriceWarning(
  depositAmount?: number | null,
  salePrice?: number | null
): string | null {
  if (typeof depositAmount !== 'number' || typeof salePrice !== 'number') return null;
  if (!Number.isFinite(depositAmount) || !Number.isFinite(salePrice)) return null;
  if (depositAmount <= salePrice) return null;
  return 'O sinal é maior que o preço de venda. Reveja os valores antes de enviar a proposta.';
}

function extractIsoDate(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const match = ISO_DATE_PREFIX.exec(value.trim());
  if (!match) return undefined;

  const [, year, month, day] = match;
  const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    parsed.getUTCFullYear() !== Number(year) ||
    parsed.getUTCMonth() !== Number(month) - 1 ||
    parsed.getUTCDate() !== Number(day)
  ) {
    return undefined;
  }

  return `${year}-${month}-${day}`;
}

function localTodayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * Resolve a data da cotação: o valor editado prevalece; sem ele, usa a data
 * da cotação (`created_at`); sem ambas, usa a data local de hoje.
 */
export function resolveProposalDate(
  proposalDate?: string | null,
  createdAt?: string | null
): string {
  return extractIsoDate(proposalDate) ?? extractIsoDate(createdAt) ?? localTodayIso();
}

/** Formata uma data ISO para o detalhe da cotação (`DD/MM/AAAA`). */
export function formatProposalDate(value?: string | null): string {
  const iso = extractIsoDate(value);
  if (!iso) return '';
  const [year, month, day] = iso.split('-');
  return `${day}/${month}/${year}`;
}

/** Formata uma data-limite ISO para o detalhe (`DD/MM`). */
export function formatBalanceDueDate(value?: string | null): string {
  const iso = extractIsoDate(value);
  if (!iso) return '';
  const [, month, day] = iso.split('-');
  return `${day}/${month}`;
}
