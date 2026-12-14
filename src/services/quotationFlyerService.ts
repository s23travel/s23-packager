import type { Currency, Quotation, ServiceItem, TransportDirection } from '../types/index.ts';
import { toPtPT } from '../lib/ptPT.ts';
import { calculatePricePerPerson, formatMoney, roundMoney } from './financeService.ts';
import {
  calculateNightsBetweenDates,
  normalizeLegacyToNewStructure,
  resolveTransportDirection,
} from './legacyAdapterService.ts';
import {
  FLYER_ITEM_LABEL_MAX,
  FLYER_ITEMS_MAX,
  FLYER_MAX_LODGING_STAYS,
  FLYER_MAX_TRANSPORT_LEGS,
  internalTermProblem,
  itemContentProblem,
  normalizeItemLabel,
  type FlyerItem,
} from '../../supabase/functions/_shared/flyerItemsContract.ts';
import {
  deriveFlyerItems,
  deriveNotIncludedLines,
  formatMealPlan,
  hasTransportServiceData,
  resolveFlyerServices,
  routeFromService,
  validDate,
} from './flyerCommercialModel.ts';
import {
  depositOverSalePriceWarning,
  formatBalanceDueDate,
  formatProposalDate,
  parseDepositAmount,
  resolveProposalDate,
} from './quotationFlyerFields.ts';

/** Contrato público da lâmina de cotação (proposta de viagem 9:16). */
export interface TransportLeg {
  direction: TransportDirection;
  carrier: string;
  /** `DD/MM/AAAA`; ausente em trechos múltiplos antigos sem data própria. */
  date?: string;
  route: string;
  departureTime?: string;
  arrivalTime?: string;
  fareLabel?: string;
  baggage?: string;
}

export interface LodgingStay {
  name: string;
  /** Período curto; ausente em múltiplas estadias antigas sem datas próprias. */
  dateRange?: string;
  nights?: string;
  mealPlan?: string;
}

export interface QuotationFlyerModel {
  version: 1;
  template: 'quotation';
  /** Primeira linha do título. */
  clientName: string;
  /** Data da cotação em `DD/MM/AAAA`. */
  proposalDate: string;
  subtitle?: string;
  origin: string;
  /** Segunda linha do título. */
  destination: string;
  dates: { period: string; start: string; end: string };
  passengers: {
    adults: number;
    children: number;
    infants: number;
    label: string;
  };
  /** Todos os trechos na ordem dos serviços, incluindo intermédios e open-jaw. */
  transport: TransportLeg[] | null;
  /** Todas as estadias na ordem dos serviços. */
  lodging: LodgingStay[] | null;
  included: FlyerItem[];
  /** Linhas manuais (até 3) e linha automática da taxa local. */
  notIncluded: string[];
  price: {
    total: { amount: number; currency: Currency; formatted: string };
    perPerson?: { amount: number; currency: Currency; formatted: string };
  };
  deposit?: { amount: number; currency: Currency; formatted: string };
  /** Data-limite do restante em `DD/MM`. */
  balanceDueDate?: string;
  /** URL local ou recurso aprovado; ausente significa moldura editorial provisória. */
  imageUrl?: string;
}

export interface QuotationFlyerResult {
  model: QuotationFlyerModel | null;
  errors: string[];
  warnings: string[];
}

const CLIENT_NAME_MAX = 60;
const PLACE_MAX = 45;
const PLACE_SUM_MAX = 55;
const PERIOD_MAX = 40;
const PASSENGERS_LABEL_MAX = 40;
const CARRIER_MAX = 40;
const ROUTE_MAX = 30;
const FARE_LABEL_MAX = 60;
const BAGGAGE_MAX = 60;
const LODGING_NAME_MAX = 60;
const DATE_RANGE_MAX = 30;
const NIGHTS_MAX = 20;
const MEAL_PLAN_MAX = 40;
const PRICE_MAX = 20;

const MONTHS = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'] as const;

/** O editor mostra «Café da manhã (BB)» quando o serviço não traz regime; a peça segue o mesmo default. */
const DEFAULT_MEAL_PLAN = 'Pequeno-almoço (BB)';

interface DateParts {
  day: string;
  month: string;
  monthNumber: string;
  year: string;
}

function dateParts(iso: string): DateParts {
  const [year, monthNumber, day] = iso.split('-');
  return { day, month: MONTHS[Number(monthNumber) - 1], monthNumber, year };
}

/** Data curta do template: `DD/MM/AAAA`. */
function formatIsoDate(iso: string): string {
  const parts = dateParts(iso);
  return `${parts.day}/${parts.monthNumber}/${parts.year}`;
}

/**
 * Período curto do template: dia de 2 dígitos, mês abreviado em maiúsculas e
 * ano no fim; o ano só se repete quando muda.
 */
function formatShortPeriod(start: string, end: string): string {
  const from = dateParts(start);
  const to = dateParts(end);
  if (from.year === to.year) {
    return `${from.day} ${from.month} — ${to.day} ${to.month} ${to.year}`;
  }
  return `${from.day} ${from.month} ${from.year} — ${to.day} ${to.month} ${to.year}`;
}

function isPositiveAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function plural(value: number, singular: string, pluralForm: string): string {
  return `${value} ${value === 1 ? singular : pluralForm}`;
}

function passengersLabel(adults: number, children: number, infants: number): string {
  const parts: string[] = [];
  if (adults > 0) parts.push(plural(adults, 'adulto', 'adultos'));
  if (children > 0) parts.push(plural(children, 'criança', 'crianças'));
  if (infants > 0) parts.push(plural(infants, 'bebê', 'bebês'));
  if (!parts.length) return 'Viajantes';
  const label = parts.join(' · ');
  return label.length > PASSENGERS_LABEL_MAX ? `${adults + children} pagantes` : label;
}

function fareLabel(adults: number, children: number): string | undefined {
  const paying = adults + children;
  if (paying <= 0) return undefined;
  const label = children > 0
    ? `Tarifa para ${plural(paying, 'pagante', 'pagantes')}`
    : `Tarifa para ${plural(paying, 'adulto', 'adultos')}`;
  return label.length > FARE_LABEL_MAX ? undefined : label;
}

function safeTime(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const time = value.trim();
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : undefined;
}

/** Nota do transporte (bagagem/tarifa) só entra se for texto público curto. */
function safeBaggage(notes: unknown, warnings: string[]): string | undefined {
  const label = normalizeItemLabel(typeof notes === 'string' ? toPtPT(notes) : notes);
  if (!label) return undefined;
  const problem = itemContentProblem(label);
  if (problem || label.length > BAGGAGE_MAX) {
    warnings.push('Bagagem do transporte omitida: reveja a nota do serviço antes de divulgar.');
    return undefined;
  }
  return label;
}

interface TransportContext {
  origin: string;
  destination: string;
  start: string;
  end: string;
  fare: string | undefined;
  /** Com mais de dois trechos, não repetir o período global nos que não têm data própria. */
  allowGlobalFallback: boolean;
}

function buildLeg(service: ServiceItem, context: TransportContext, warnings: string[]): TransportLeg {
  const direction = resolveTransportDirection(service) ?? 'outbound';
  const description = typeof service.description === 'string' ? service.description : '';
  const fallbackRoute = direction === 'inbound'
    ? `${context.destination} — ${context.origin}`
    : `${context.origin} — ${context.destination}`;
  let route = routeFromService(service.origin, service.destination, description, ' — ') ?? fallbackRoute;
  const routeProblem = itemContentProblem(route) ?? internalTermProblem(route);
  if (routeProblem) {
    warnings.push('Rota do transporte omitida: retire termos internos, preços ou contactos antes de divulgar.');
    route = fallbackRoute;
  }
  if (route.length > ROUTE_MAX) {
    warnings.push('Rota do transporte reduzida para caber na lâmina.');
    route = route.slice(0, ROUTE_MAX);
  }
  const rawCarrier = normalizeItemLabel(service.carrier);
  let carrier = 'Voo';
  if (rawCarrier) {
    const carrierProblem = itemContentProblem(rawCarrier) ?? internalTermProblem(rawCarrier);
    if (carrierProblem) {
      warnings.push('Companhia do transporte omitida: retire termos internos, preços ou contactos antes de divulgar.');
    } else {
      carrier = rawCarrier.length > CARRIER_MAX ? rawCarrier.slice(0, CARRIER_MAX) : rawCarrier;
      if (rawCarrier.length > CARRIER_MAX) {
        warnings.push('Companhia do transporte reduzida para caber na lâmina.');
      }
    }
  }
  const ownDate = validDate(service.departureDate) ? formatIsoDate(service.departureDate) : undefined;
  const fallbackDate = direction === 'inbound' ? context.end : context.start;
  const date = ownDate ?? (context.allowGlobalFallback ? formatIsoDate(fallbackDate) : undefined);
  const departureTime = safeTime(service.departureTime);
  const arrivalTime = safeTime(service.arrivalTime);
  const baggage = safeBaggage(service.notes, warnings);
  return {
    direction,
    carrier,
    ...(date ? { date } : {}),
    route,
    ...(departureTime ? { departureTime } : {}),
    ...(arrivalTime ? { arrivalTime } : {}),
    ...(context.fare ? { fareLabel: context.fare } : {}),
    ...(baggage ? { baggage } : {}),
  };
}

function deriveTransport(
  services: ServiceItem[],
  start: string,
  end: string,
  origin: string,
  destination: string,
  adults: number,
  children: number,
  warnings: string[]
): QuotationFlyerModel['transport'] {
  const transportServices = services.filter(service => service && hasTransportServiceData(service));
  if (!transportServices.length) {
    warnings.push('Transporte não informado na cotação: o cartão de voos não será exibido.');
    return null;
  }
  const directions = transportServices.map(service => resolveTransportDirection(service) ?? 'outbound');
  const classicPair = transportServices.length === 2 &&
    directions.includes('outbound') && directions.includes('inbound');
  const context: TransportContext = {
    origin,
    destination,
    start,
    end,
    fare: fareLabel(adults, children),
    allowGlobalFallback: transportServices.length === 1 || classicPair,
  };
  const legs = transportServices.map(service => buildLeg(service, context, warnings));
  if (!legs.some(leg => leg.direction === 'outbound')) {
    warnings.push('Serviço de ida não informado: verifique o transporte da cotação.');
  }
  if (!legs.some(leg => leg.direction === 'inbound')) {
    warnings.push('Serviço de regresso não informado: verifique o transporte da cotação.');
  }
  return legs;
}

function deriveLodging(
  services: ServiceItem[],
  start: string,
  end: string,
  durationNights: unknown,
  warnings: string[]
): QuotationFlyerModel['lodging'] {
  const accommodationServices = services.filter(item =>
    item?.type === 'accommodation' && typeof item.description === 'string' && item.description.trim().length > 0
  );
  if (!accommodationServices.length) {
    warnings.push('Alojamento não informado na cotação: o cartão de alojamento não será exibido.');
    return null;
  }

  const nightsFromHeader = typeof durationNights === 'number' && Number.isInteger(durationNights) && durationNights >= 0
    ? durationNights
    : Math.max(0, Math.round(
      (new Date(`${end}T00:00:00Z`).getTime() - new Date(`${start}T00:00:00Z`).getTime()) / 86_400_000
    ));
  const single = accommodationServices.length === 1;

  return accommodationServices.map(service => {
    // O nome do hotel sai sem os códigos entre parênteses do cadastro.
    const rawName = normalizeItemLabel(service.description.replace(/\([^)]*\)/g, ' ')) || 'Alojamento';
    const name = rawName.slice(0, LODGING_NAME_MAX);
    if (name !== rawName) warnings.push('Nome do alojamento reduzido para caber na lâmina.');

    const checkIn = validDate(service.checkIn) ? service.checkIn : undefined;
    const checkOut = validDate(service.checkOut) ? service.checkOut : undefined;
    let dateRange: string | undefined;
    let nightsValue: number | undefined;
    if (checkIn && checkOut && checkOut >= checkIn) {
      dateRange = formatShortPeriod(checkIn, checkOut);
      nightsValue = calculateNightsBetweenDates(checkIn, checkOut);
    } else if (single) {
      dateRange = formatShortPeriod(start, end);
      nightsValue = nightsFromHeader;
    } else if (checkIn) {
      dateRange = formatIsoDate(checkIn);
    } else if (checkOut) {
      dateRange = formatIsoDate(checkOut);
    }
    const nights = nightsValue !== undefined ? plural(nightsValue, 'noite', 'noites') : undefined;
    const meal = formatMealPlan(service.mealPlan);
    return {
      name,
      ...(dateRange ? { dateRange: dateRange.slice(0, DATE_RANGE_MAX) } : {}),
      ...(nights ? { nights: nights.slice(0, NIGHTS_MAX) } : {}),
      ...(meal && meal.length <= MEAL_PLAN_MAX ? { mealPlan: meal } : {}),
    };
  });
}

/** Converte a derivação comercial nos itens do contrato: até 6 rótulos de 40 caracteres. */
function deriveIncluded(data: Quotation['data'], services: ServiceItem[], isLegacy: boolean, warnings: string[]): FlyerItem[] {
  const included: FlyerItem[] = [];
  for (const item of deriveFlyerItems(data, services, isLegacy, warnings)) {
    if (included.length >= FLYER_ITEMS_MAX) break;
    if (item.label.length > FLYER_ITEM_LABEL_MAX) {
      warnings.push(`Serviço omitido: o rótulo tem ${item.label.length} caracteres (limite de ${FLYER_ITEM_LABEL_MAX} caracteres).`);
      continue;
    }
    included.push(item);
  }
  return included;
}

/**
 * Modelo comercial da proposta de viagem. Só entram dados públicos: cliente,
 * destino, datas, serviços, total e sinal/restante. Custos, margens, fornecedor,
 * `paymentConditions` e as notas antigas ficam fora da peça.
 */
export function createQuotationFlyer(quote: Quotation): QuotationFlyerResult {
  const data = quote.data || {};
  const normalized = normalizeLegacyToNewStructure(data);
  const errors: string[] = [];
  const warnings: string[] = [];

  const clientName = normalizeItemLabel(quote.client_name);
  if (!clientName) errors.push('Informe o nome do cliente na cotação.');
  else if (clientName.length > CLIENT_NAME_MAX) errors.push(`Nome do cliente muito longo para a lâmina (máximo ${CLIENT_NAME_MAX} caracteres).`);

  const origin = typeof data.origin === 'string' ? data.origin.trim() : '';
  const destination = typeof data.destination === 'string' && data.destination.trim()
    ? data.destination.trim()
    : normalized.destination?.trim() || '';
  if (!origin) errors.push('Informe a origem na cotação.');
  if (!destination || (!data.destination && normalized.destinationConflict)) errors.push('Informe o destino principal na cotação.');
  if (origin.length > PLACE_MAX || destination.length > PLACE_MAX || origin.length + destination.length > PLACE_SUM_MAX) {
    errors.push('Origem ou destino muito longos para a lâmina.');
  }

  const start = data.dates?.startDate;
  const end = data.dates?.endDate;
  if (!validDate(start) || !validDate(end) || end < start) errors.push('Informe datas de ida e retorno válidas na cotação.');

  const currency = quote.currency;
  const financials = data.financials;
  const total = financials?.salePrice ?? financials?.priceTotal?.amount;
  const validTotal = isPositiveAmount(total);
  const currencyMismatch = (currency !== 'BRL' && currency !== 'EUR') ||
    (!!financials?.currency && financials.currency !== currency) ||
    (!!financials?.priceTotal && financials.priceTotal.currency !== currency) ||
    (!!financials?.pricePerPersonAmount && financials.pricePerPersonAmount.currency !== currency);
  if (currencyMismatch) errors.push('A moeda do financeiro diverge da moeda da cotação. Reveja e guarde a cotação.');
  if (!validTotal) errors.push('Informe um preço total válido na moeda da cotação.');
  if (validTotal && formatMoney(total, currency).length > PRICE_MAX) errors.push('Preço longo demais para a lâmina.');

  const passengers = data.passengers;
  const adults = passengers && Number.isInteger(passengers.adults) && passengers.adults > 0 ? passengers.adults : 0;
  const children = passengers && Number.isInteger(passengers.children) && passengers.children > 0 ? passengers.children : 0;
  const infants = passengers && Number.isInteger(passengers.infants) && passengers.infants > 0 ? passengers.infants : 0;
  const label = passengersLabel(adults, children, infants);
  if (!passengers || adults + children + infants === 0) {
    warnings.push('Passageiros não informados na cotação: a barra de dados mostrará apenas "Viajantes".');
  }

  const { isLegacy, services } = resolveFlyerServices(data, normalized);
  // Serviços antigos podem não ter regime gravado; o editor sempre apresentou
  // café da manhã como default, por isso a peça usa o mesmo valor.
  const flyerServices = services.map(service =>
    service?.type === 'accommodation' && !service.mealPlan
      ? { ...service, mealPlan: DEFAULT_MEAL_PLAN }
      : service
  );

  const depositAmount = parseDepositAmount(data.depositAmount);
  const deposit = typeof depositAmount === 'number' && depositAmount > 0
    ? { amount: depositAmount, currency, formatted: formatMoney(depositAmount, currency) }
    : undefined;
  if (!deposit) warnings.push('Sinal não informado na cotação: o bloco "Pagamento" não será exibido.');
  const balanceDueDate = formatBalanceDueDate(data.balanceDueDate);
  if (deposit && !balanceDueDate) warnings.push('Data-limite do restante não informada: o bloco "Pagamento" mostra apenas o sinal.');
  if (deposit) {
    const overPrice = depositOverSalePriceWarning(deposit.amount, validTotal ? total : undefined);
    if (overPrice) warnings.push(overPrice);
  }

  const period = validDate(start) && validDate(end) ? formatShortPeriod(start, end) : '';
  if (period.length > PERIOD_MAX) warnings.push('Período longo demais para a lâmina.');

  const included = deriveIncluded(data, flyerServices, isLegacy, warnings);
  const notIncluded = deriveNotIncludedLines(data.notIncluded, data.localTaxNotes, warnings);
  const transportCount = flyerServices.filter(service => service && hasTransportServiceData(service)).length;
  const lodgingCount = flyerServices.filter(item =>
    item?.type === 'accommodation' && typeof item.description === 'string' && item.description.trim().length > 0
  ).length;
  if (transportCount > FLYER_MAX_TRANSPORT_LEGS) {
    errors.push(
      `A lâmina de cotação aceita até ${FLYER_MAX_TRANSPORT_LEGS} trechos de transporte (tem ${transportCount}). Divida a proposta em mais de uma lâmina.`
    );
  }
  if (lodgingCount > FLYER_MAX_LODGING_STAYS) {
    errors.push(
      `A lâmina de cotação aceita até ${FLYER_MAX_LODGING_STAYS} estadias (tem ${lodgingCount}). Divida a proposta em mais de uma lâmina.`
    );
  }

  if (errors.length || !validDate(start) || !validDate(end) || !validTotal) {
    return { model: null, errors, warnings };
  }

  const payingPassengers = adults + children;
  let perPerson: QuotationFlyerModel['price']['perPerson'];
  if (payingPassengers > 0) {
    const perPersonAmount = calculatePricePerPerson(total, { adults, children, infants });
    const formatted = formatMoney(perPersonAmount, currency);
    if (formatted.length <= PRICE_MAX) perPerson = { amount: perPersonAmount, currency, formatted };
  }

  return {
    model: {
      version: 1,
      template: 'quotation',
      clientName,
      proposalDate: formatProposalDate(resolveProposalDate(quote.updated_at, quote.created_at)),
      origin,
      destination,
      dates: { period, start: formatIsoDate(start), end: formatIsoDate(end) },
      passengers: { adults, children, infants, label },
      transport: deriveTransport(flyerServices, start, end, origin, destination, adults, children, warnings),
      lodging: deriveLodging(flyerServices, start, end, data.dates?.durationNights, warnings),
      included,
      notIncluded,
      price: {
        total: { amount: roundMoney(total), currency, formatted: formatMoney(total, currency) },
        ...(perPerson ? { perPerson } : {}),
      },
      ...(deposit ? { deposit } : {}),
      ...(balanceDueDate ? { balanceDueDate } : {}),
    },
    errors,
    warnings,
  };
}
