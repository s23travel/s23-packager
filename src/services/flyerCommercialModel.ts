import { toPtPT } from '../lib/ptPT.ts';
import { normalizeMealPlan, ROOM_ONLY_MEAL_PLAN } from '../types/index.ts';
import type { NormalizedPackageData, PackageData, QuotationData, ServiceItem } from '../types/index.ts';
import {
  FLYER_ITEM_LABEL_MAX,
  FLYER_ITEMS_MAX,
  FLYER_PACKAGE_ITEMS_MAX,
  internalTermProblem,
  itemContentProblem,
  normalizeItemLabel,
  type FlyerItem,
} from '../../supabase/functions/_shared/flyerItemsContract.ts';
import {
  NOT_INCLUDED_MAX_LENGTH,
  normalizeNotIncluded,
  notIncludedComparisonKey,
  resolvePublicLocalTaxLine,
} from './quotationFlyerFields.ts';
import {
  inferCarrierFromDescription,
  inferRouteFromDescription,
} from './legacyAdapterService.ts';

export { internalTermProblem };

/**
 * Derivação comercial partilhada entre a lâmina de pacote e a lâmina de cotação.
 * Só entram helpers puros: a saída de `createPackageFlyer` não muda com esta extração.
 */

export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function displayDate(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
}

/** Encurta o período sem repetir mês/ano quando não é necessário. */
export function displayPeriod(start: string, end: string): string {
  const startDate = new Date(`${start}T00:00:00Z`);
  const endDate = new Date(`${end}T00:00:00Z`);
  const day = (date: Date) => new Intl.DateTimeFormat('pt-BR', { day: 'numeric', timeZone: 'UTC' }).format(date);
  const month = (date: Date) => new Intl.DateTimeFormat('pt-BR', { month: 'long', timeZone: 'UTC' }).format(date);
  const startYear = startDate.getUTCFullYear();
  const endYear = endDate.getUTCFullYear();
  if (startYear === endYear && startDate.getUTCMonth() === endDate.getUTCMonth()) {
    return `${day(startDate)} a ${day(endDate)} de ${month(endDate)} de ${endYear}`;
  }
  if (startYear === endYear) {
    return `${day(startDate)} de ${month(startDate)} a ${day(endDate)} de ${month(endDate)} de ${endYear}`;
  }
  return `${displayDate(start)} a ${displayDate(end)}`;
}

/** Regimes de acomodação no texto público da peça, sem o código entre parênteses. */
export const MEAL_PLANS: Record<string, string> = {
  'Apenas alojamento (RO)': 'apenas alojamento',
  'Pequeno-almoço (BB)': 'pequeno-almoço',
  'Meia-pensão (HB)': 'meia-pensão',
  'Pensão completa (FB)': 'pensão completa',
  'Tudo incluído (AI)': 'tudo incluído',
  RO: 'apenas alojamento', BB: 'pequeno-almoço', HB: 'meia-pensão', FB: 'pensão completa', AI: 'tudo incluído',
};

/** Regime reconhecido, ou `undefined` quando o valor não está no mapa. */
export function formatMealPlan(value?: string | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  return MEAL_PLANS[value.trim()] ?? MEAL_PLANS[toPtPT(value.trim())];
}

/** Prefixo público da hospedagem com refeições. */
const MEAL_PREFIX = 'Alojamento com ';
/** Espaço do regime dentro do limite de 40 caracteres do item. */
const MEAL_PLAN_TEXT_MAX = FLYER_ITEM_LABEL_MAX - MEAL_PREFIX.length;
/** Um regime que começa por "sem"/"não" não vira afirmação de "Hospedagem com". */
const NEGATIVE_MEAL = /^(?:sem|n[aã]o)\b/i;
/** O prefixo "Hospedagem com" já diz alojamento; um regime composto não repete essa menção. */
const LODGING_MENTION = /^(?:apenas|somente|só|so)?[\s,;:.-]*(?:alojamento|hospedagem)\b(?:[\s,;:.-]+(?:com|e)\b)?[\s,;:.-]*/i;

/** Regime sem refeições: não há nada de diferente de "Hospedagem" a anunciar. */
function isRoomOnly(mealPlan: string): boolean {
  return normalizeMealPlan(mealPlan) === ROOM_ONLY_MEAL_PLAN;
}

/** Texto comercial do regime como foi registado: sem o código, sem repetir alojamento e em minúscula inicial. */
function publicMealText(mealPlan: string): string {
  const registered = normalizeItemLabel(toPtPT(mealPlan).replace(/\([^)]*\)/g, ' '));
  const withoutLodging = normalizeItemLabel(registered.replace(LODGING_MENTION, '')) || registered;
  if (!withoutLodging) return '';
  // Um regime registado todo em maiúsculas desce por inteiro, para não sair "pEQUENO-ALMOÇO".
  if (/\p{L}/u.test(withoutLodging) && withoutLodging === withoutLodging.toUpperCase()) {
    return withoutLodging.toLowerCase();
  }
  return withoutLodging.charAt(0).toLowerCase() + withoutLodging.slice(1);
}

interface AccommodationItemText {
  label: string;
  /** Aviso quando o regime registado existe mas não pode ir para a peça. */
  problem?: string;
}

/** Texto do item de hospedagem a partir do regime registado, sem truncar o texto comercial. */
function accommodationItemText(mealPlan?: string | null): AccommodationItemText {
  const unrecognized = {
    label: 'Alojamento',
    problem: 'Verifique o regime do alojamento; não foi exibido por não estar reconhecido.',
  };
  if (typeof mealPlan !== 'string' || !mealPlan.trim()) {
    return {
      label: 'Alojamento',
      problem: 'Verifique o regime do alojamento; nenhum regime está registado no serviço.',
    };
  }
  // O conteúdo é verificado no valor registado, antes de retirar os parênteses: o que está lá dentro também não vai para a peça.
  const registeredProblem = itemContentProblem(mealPlan);
  if (registeredProblem) return { label: 'Alojamento', problem: `Regime do alojamento omitido: ${registeredProblem}` };
  if (NEGATIVE_MEAL.test(normalizeItemLabel(mealPlan))) {
    return { label: 'Alojamento', problem: 'Verifique o regime do alojamento; descreva o que está incluído.' };
  }
  if (isRoomOnly(mealPlan)) return { label: 'Alojamento' };
  const mealText = formatMealPlan(mealPlan) ?? publicMealText(mealPlan);
  if (!mealText) return unrecognized;
  const label = `${MEAL_PREFIX}${mealText}`;
  const publishedProblem = itemContentProblem(label);
  if (publishedProblem) return { label: 'Alojamento', problem: `Regime do alojamento omitido: ${publishedProblem}` };
  if (mealText.length > MEAL_PLAN_TEXT_MAX) {
    return { label: 'Alojamento', problem: 'Regime do alojamento omitido: encurte o regime para caber na lâmina.' };
  }
  return { label };
}

export function safePaymentConditions(value: string): string | undefined {
  const payment = value.trim().replace(/\s+/g, ' ');
  const hasPaymentTerm = /(?:^|[^\p{L}\p{N}])(?:à vista|a vista|\d{1,2}x|entrada|saldo|restante|parcelas?|vezes|juros|cart[aã]o|pix|boleto|transfer[êe]ncia)(?=$|[^\p{L}\p{N}])/iu.test(payment);
  if (payment.length > 100 || !/^[\p{L}\p{M}\d\s.,%€$()+/:;\-]+$/u.test(payment) || !hasPaymentTerm || internalTermProblem(payment)) {
    return undefined;
  }
  return payment;
}

export interface FlyerServiceSource {
  isLegacy: boolean;
  services: ServiceItem[];
}

/** Usa os serviços atuais; sem array, cai na estrutura antiga já normalizada. */
export function resolveFlyerServices(
  data: PackageData | QuotationData,
  normalized: NormalizedPackageData
): FlyerServiceSource {
  const isLegacy = !Array.isArray(data.services);
  return { isLegacy, services: isLegacy ? normalized.services : data.services! };
}

/**
 * Extrai a rota pública de um serviço: campos estruturados primeiro, depois
 * códigos IATA entre parênteses (todos, sem cortar no segundo), setas `X → Y`
 * ou códigos separados por travessão. Devolve os pontos já unidos pelo separador.
 */
export function routeFromService(
  origin: string | undefined,
  destination: string | undefined,
  description: string | undefined,
  separator: string
): string | undefined {
  const from = typeof origin === 'string' ? origin.trim() : '';
  const to = typeof destination === 'string' ? destination.trim() : '';
  if (from && to) return `${from}${separator}${to}`;

  const text = typeof description === 'string' ? description.trim() : '';
  if (!text) return undefined;

  const codes = Array.from(text.matchAll(/\(([A-Z]{3})\)/g), match => match[1])
    .filter((code, index, all) => index === 0 || code !== all[index - 1]);
  if (codes.length >= 2) return codes.join(separator);

  const inferred = inferRouteFromDescription(text);
  if (inferred.origin && inferred.destination) return `${inferred.origin}${separator}${inferred.destination}`;
  return undefined;
}

/** Normaliza as linhas manuais e acrescenta a taxa local fora do limite de 3. */
export function deriveNotIncludedLines(
  value: unknown,
  localTaxNotes: unknown,
  warnings: string[],
  options: { warnEmpty: boolean } = { warnEmpty: true }
): string[] {
  const lines: string[] = [];
  for (const raw of normalizeNotIncluded(value)) {
    // Texto público: pode citar o preço do item, nunca custos ou fornecedores.
    const line = normalizeItemLabel(raw).slice(0, NOT_INCLUDED_MAX_LENGTH);
    if (!line || lines.includes(line)) continue;
    const problem = internalTermProblem(line);
    if (problem) {
      warnings.push(`Linha do "Não incluído" omitida: ${problem}`);
      continue;
    }
    lines.push(line);
  }
  const tax = resolvePublicLocalTaxLine(localTaxNotes);
  if (tax.omittedReason) {
    warnings.push(`Taxa local omitida do "Não incluído": ${tax.omittedReason}`);
  } else if (tax.line) {
    const taxKey = notIncludedComparisonKey(tax.line);
    if (!lines.some(existing => notIncludedComparisonKey(existing) === taxKey)) {
      lines.push(tax.line);
      if (tax.truncated) {
        warnings.push(`Taxa local reduzida para caber na lâmina (limite de ${NOT_INCLUDED_MAX_LENGTH} caracteres).`);
      }
    }
  }
  if (!lines.length && options.warnEmpty) {
    warnings.push('Lista de não incluídos vazia: o bloco "Não incluído" não será exibido.');
  }
  return lines;
}

/** Indica se um serviço de transporte tem dados suficientes para aparecer na peça. */
export function hasTransportServiceData(service: ServiceItem): boolean {
  if (!service || (service.type !== 'outbound_transport' && service.type !== 'inbound_transport')) return false;
  const description = typeof service.description === 'string' ? service.description.trim() : '';
  const origin = typeof service.origin === 'string' ? service.origin.trim() : '';
  const destination = typeof service.destination === 'string' ? service.destination.trim() : '';
  const carrier = typeof service.carrier === 'string' ? service.carrier.trim() : '';
  return Boolean(
    description || (origin && destination) || carrier ||
    service.departureDate || service.departureTime || service.arrivalTime
  );
}

/** Evidência explícita de aéreo: descrição, companhia reconhecida ou rota IATA estruturada. */
export function isAirTransportService(
  service: ServiceItem,
  isLegacy: boolean,
  legacy: PackageData['outboundTransport'] | PackageData['inboundTransport'] | undefined
): boolean {
  if (legacy) return legacy.type === 'flight';
  const description = typeof service.description === 'string' ? toPtPT(service.description) : '';
  const carrier = typeof service.carrier === 'string' ? service.carrier : '';
  const combined = `${description} ${carrier}`;
  if (/\b(voo|a[eé]reo|aeronave|flight)\b/i.test(description)) return true;
  if (/\b(comboio|trem|train|autocarro|[oô]nibus|bus|barco|ferry|transfer)\b/i.test(combined)) return false;
  if (!isLegacy && typeof service.carrier === 'string' && inferCarrierFromDescription(service.carrier)) return true;
  const origin = typeof service.origin === 'string' ? service.origin.trim() : '';
  const destination = typeof service.destination === 'string' ? service.destination.trim() : '';
  return /^[A-Z]{3}$/.test(origin) && /^[A-Z]{3}$/.test(destination);
}

/** Nome público do alojamento: sem os códigos entre parênteses do cadastro. */
function publicLodgingName(description: string): string {
  return normalizeItemLabel(description.replace(/\([^)]*\)/g, ' '));
}

/**
 * Rótulo do pacote para uma estadia: prioridade ao nome do hotel e regime só
 * quando cabe no limite de 40 caracteres; se não couber, mantém o nome.
 */
function packageAccommodationLabel(description: string, mealPlan: string | undefined | null, warnings: string[]): string {
  const rawName = publicLodgingName(description) || 'Alojamento';
  let base = rawName;
  const nameProblem = itemContentProblem(rawName);
  if (nameProblem) {
    warnings.push(`Nome do alojamento omitido: ${nameProblem}`);
    base = 'Alojamento';
  }
  if (base.length > FLYER_ITEM_LABEL_MAX) {
    base = `${base.slice(0, FLYER_ITEM_LABEL_MAX - 1)}…`;
    warnings.push('Nome do alojamento reduzido para caber na lâmina.');
  }
  const accommodation = accommodationItemText(mealPlan);
  if (accommodation.problem) warnings.push(accommodation.problem);
  if (accommodation.label.startsWith(MEAL_PREFIX)) {
    const mealText = accommodation.label.slice(MEAL_PREFIX.length);
    const withMeal = `${base} com ${mealText}`;
    if (withMeal.length <= FLYER_ITEM_LABEL_MAX && !itemContentProblem(withMeal)) return withMeal;
  }
  return base;
}

/** Rótulo do pacote para um trecho: tipo + rota estruturada/extraída, se couber. */
function packageTransportLabel(service: ServiceItem, air: boolean, warnings: string[]): string {
  const prefix = air ? 'Aéreo' : 'Transporte';
  const route = routeFromService(service.origin, service.destination, service.description, '→');
  if (route) {
    const label = `${prefix} ${route}`;
    const problem = itemContentProblem(label);
    if (!problem && label.length <= FLYER_ITEM_LABEL_MAX) return label;
    if (problem) {
      warnings.push(`Rota do transporte omitida da lâmina de pacote: ${problem}`);
    } else {
      warnings.push(`Rota do transporte omitida da lâmina de pacote: excede ${FLYER_ITEM_LABEL_MAX} caracteres.`);
    }
  }
  return prefix;
}

/**
 * Derivação detalhada da lâmina de pacote: um item por alojamento (nome do
 * hotel primeiro) e um por trecho de transporte, sem colapsar em categorias
 * genéricas. Serviços adicionais e restantes mantêm as regras públicas.
 */
export function derivePackageFlyerItems(
  data: PackageData | QuotationData,
  services: ServiceItem[],
  isLegacy: boolean,
  warnings: string[]
): FlyerItem[] {
  const items: FlyerItem[] = [];
  let lodgingIndex = 0;
  const add = (kind: FlyerItem['kind'], label: string) => {
    if (!items.some(item => item.kind === kind && item.label === label)) items.push({ kind, label });
  };
  const addAdditional = (description: string) => {
    const label = normalizeItemLabel(toPtPT(description));
    if (!label) return;
    const problem = itemContentProblem(label);
    if (problem) {
      warnings.push(`Serviço adicional omitido: ${problem}`);
      return;
    }
    add('additional', label);
  };
  for (const service of services) {
    if (!service) continue;
    const isTransport = service.type === 'outbound_transport' || service.type === 'inbound_transport';
    const hasDescription = typeof service.description === 'string' && service.description.trim().length > 0;
    if (!isTransport && !hasDescription) continue;
    if (hasDescription && /\b(n[aã]o (?:inclu[ií]d[oa]|inclus[oa])|sem inclus[aã]o)\b/i.test(service.description)) {
      warnings.push('Serviço marcado como não incluído foi omitido.');
      continue;
    }
    if (isTransport) {
      const legacy = isLegacy ? (service.type === 'outbound_transport' ? data.outboundTransport : data.inboundTransport) : undefined;
      if (isLegacy && !legacy) { warnings.push('Transporte financeiro omitido: confirme o serviço incluído.'); continue; }
      if (!hasDescription && !hasTransportServiceData(service)) {
        warnings.push('Transporte sem dados suficientes foi omitido; preencha a descrição ou a rota.');
        continue;
      }
      const air = isAirTransportService(service, isLegacy, legacy);
      add(air ? 'air' : 'transport', packageTransportLabel(service, air, warnings));
    } else if (service.type === 'accommodation') {
      if (isLegacy && lodgingIndex++ >= (data.lodging?.length || 0)) { warnings.push('Alojamento financeiro omitido: confirme o serviço incluído.'); continue; }
      add('accommodation', packageAccommodationLabel(service.description, service.mealPlan, warnings));
    } else if (isLegacy) {
      warnings.push('Serviço financeiro omitido: confirme o serviço incluído.');
    } else if (service.type === 'taxes') {
      warnings.push('Taxa omitida da lâmina: confirme se está incluída no pacote.');
    } else if (service.type === 'transfer') add('transfer', 'Transfer');
    else if (service.type === 'insurance') add('insurance', 'Seguro de viagem');
    else if (service.type === 'additional') {
      addAdditional(service.description);
    } else if (service.type === 'other') {
      warnings.push('Serviço de "outros custos" omitido; adicione-o em "Serviços apresentados" se estiver incluído.');
    }
  }
  if (isLegacy) {
    for (const service of data.additionalServices || []) {
      if (service.included && typeof service.name === 'string') addAdditional(service.name);
    }
    if (data.transferService?.trim()) add('transfer', 'Transfer');
  }
  if (!items.length) warnings.push('Nenhum serviço confirmado para exibir.');
  if (items.length > FLYER_PACKAGE_ITEMS_MAX) {
    warnings.push(`A lâmina comporta ${FLYER_PACKAGE_ITEMS_MAX} serviços; remova ${items.length - FLYER_PACKAGE_ITEMS_MAX} em "Serviços apresentados".`);
  }
  return items;
}

/**
 * Derivação serviço→item da lista resumida "Serviços apresentados" da cotação.
 * `warnings` recebe os serviços omitidos; o chamador decide os limites do contrato.
 */
export function deriveFlyerItems(
  data: PackageData | QuotationData,
  services: ServiceItem[],
  isLegacy: boolean,
  warnings: string[]
): FlyerItem[] {
  const items: FlyerItem[] = [];
  let lodgingIndex = 0;
  const add = (kind: FlyerItem['kind'], label: string) => {
    if (!items.some(item => item.kind === kind && item.label === label)) items.push({ kind, label });
  };
  const addAdditional = (description: string) => {
    // O texto vem da descrição comercial do serviço: não há lista branca de nomes.
    // Descrições com termos internos, valores ou contactos continuam fora da peça.
    const label = normalizeItemLabel(toPtPT(description));
    if (!label) return;
    const problem = itemContentProblem(label);
    if (problem) {
      warnings.push(`Serviço adicional omitido: ${problem}`);
      return;
    }
    add('additional', label);
  };
  for (const service of services) {
    if (!service || typeof service.description !== 'string' || !service.description.trim()) continue;
    if (/\b(n[aã]o (?:inclu[ií]d[oa]|inclus[oa])|sem inclus[aã]o)\b/i.test(service.description)) {
      warnings.push('Serviço marcado como não incluído foi omitido.');
      continue;
    }
    if (service.type === 'outbound_transport' || service.type === 'inbound_transport') {
      const legacy = isLegacy ? (service.type === 'outbound_transport' ? data.outboundTransport : data.inboundTransport) : undefined;
      if (isLegacy && !legacy) { warnings.push('Transporte financeiro omitido: confirme o serviço incluído.'); continue; }
      const air = legacy ? legacy.type === 'flight' : /\b(voo|a[eé]reo|aeronave|flight)\b/i.test(toPtPT(service.description));
      add(air ? 'air' : 'transport', air ? 'Aéreo' : 'Transporte');
    } else if (service.type === 'accommodation') {
      if (isLegacy && lodgingIndex++ >= (data.lodging?.length || 0)) { warnings.push('Alojamento financeiro omitido: confirme o serviço incluído.'); continue; }
      const accommodation = accommodationItemText(service.mealPlan);
      if (accommodation.problem) warnings.push(accommodation.problem);
      add('accommodation', accommodation.label);
    } else if (isLegacy) {
      warnings.push('Serviço financeiro omitido: confirme o serviço incluído.');
    } else if (service.type === 'taxes') {
      warnings.push('Taxa omitida da lâmina: confirme se está incluída no pacote.');
    } else if (service.type === 'transfer') add('transfer', 'Transfer');
    else if (service.type === 'insurance') add('insurance', 'Seguro de viagem');
    else if (service.type === 'additional') {
      addAdditional(service.description);
    } else if (service.type === 'other') {
      warnings.push('Serviço de "outros custos" omitido; adicione-o em "Serviços apresentados" se estiver incluído.');
    }
  }
  if (isLegacy) {
    for (const service of data.additionalServices || []) {
      if (service.included && typeof service.name === 'string') addAdditional(service.name);
    }
    if (data.transferService?.trim()) add('transfer', 'Transfer');
  }
  if (!items.length) warnings.push('Nenhum serviço confirmado para exibir.');
  if (items.length > FLYER_ITEMS_MAX) {
    warnings.push(`A lâmina comporta ${FLYER_ITEMS_MAX} serviços; remova ${items.length - FLYER_ITEMS_MAX} em "Serviços apresentados".`);
  }
  return items;
}
