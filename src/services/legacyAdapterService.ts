// Serviço de Adaptação e Normalização de Dados Legados para Nova Estrutura de Serviços (Fase 1)
// REGRA FUNDAMENTAL: 100% Determinístico, sem IA, em memória, não altera dados originais,
// não executa queries de banco ou migrations, e preserva rigorosamente todos os campos.

import type {
  CostCategory,
  CostComponent,
  Currency,
  FinancialSummary,
  LodgingDetails,
  NormalizedPackageData,
  PackageData,
  PassengerConfig,
  QuotationData,
  ServiceItem,
  ServiceType,
  TransportDirection,
} from '../types/index.ts';
import { calculateFinancialSummary } from './financeService.ts';

/**
 * Gera UUID seguro via crypto.randomUUID() com fallback para compatibilidade.
 */
export function generateServiceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback RFC4122 v4
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Normaliza e classifica determinísticamente componentes da categoria 'services'.
 * Regras:
 * - Menção a "seguro" -> 'insurance'
 * - Menção a "transfer" / "traslado" -> 'transfer'
 * - Demais -> 'additional'
 */
export function classifyServiceComponent(description: string, notes?: string): ServiceType {
  const text = `${description || ''} ${notes || ''}`.toLowerCase();

  // Seguro-viagem
  if (text.includes('seguro')) {
    return 'insurance';
  }

  // Transfer / Traslado / Transfere
  if (text.includes('transfer') || text.includes('traslado') || text.includes('transfere')) {
    return 'transfer';
  }

  return 'additional';
}

/**
 * Mapeia uma categoria de custo do modelo antigo para o novo ServiceType
 */
export function mapCostCategoryToServiceType(
  category: string,
  description: string = '',
  notes?: string
): ServiceType {
  switch (category) {
    case 'outbound_transport':
      return 'outbound_transport';
    case 'inbound_transport':
      return 'inbound_transport';
    case 'lodging':
      return 'accommodation';
    case 'services':
      return classifyServiceComponent(description, notes);
    case 'taxes':
      return 'taxes';
    case 'other':
      return 'other';
    default:
      return 'other';
  }
}

/**
 * Extrai horários de voo (departureTime e arrivalTime) de strings de texto/notas caso não estejam estruturados.
 * Ex.: "15:15-18:40", "15:05 - 19:20", "07:00 - 10:30", "07:43\t18:02"
 */
export function extractTimesFromText(text?: string | null): {
  departureTime?: string;
  arrivalTime?: string;
  remainingNotes?: string;
} {
  if (!text || typeof text !== 'string') return {};

  const trimmed = text.trim();
  // Regex para capturar padrões HH:MM [h/H]? [- / a \t] HH:MM [h/H]?
  const timeRangeRegex = /(\d{1,2}:\d{2})\s*(?:h|H)?\s*(?:-|–|—|a|\t|\s)\s*(\d{1,2}:\d{2})\s*(?:h|H)?/;
  const match = trimmed.match(timeRangeRegex);

  if (match) {
    const dep = match[1].padStart(5, '0');
    const arr = match[2].padStart(5, '0');
    const cleanRemainder = trimmed.replace(match[0], '').trim();

    return {
      departureTime: dep,
      arrivalTime: arr,
      remainingNotes: cleanRemainder.length > 0 ? cleanRemainder : undefined,
    };
  }

  return { remainingNotes: trimmed };
}

// ==========================================
// METADADOS OPERACIONAIS POR SERVIÇO (ETAPA 1)
// ==========================================

const KNOWN_CARRIERS: Array<{ name: string; pattern: RegExp }> = [
  { name: 'TAP Air Portugal', pattern: /\bTAP\s+Air\s+Portugal\b/i },
  { name: 'British Airways', pattern: /\bBritish\s+Airways\b/i },
  { name: 'Qatar Airways', pattern: /\bQatar\s+Airways\b/i },
  { name: 'Turkish Airlines', pattern: /\bTurkish\s+Airlines\b/i },
  { name: 'Austrian Airlines', pattern: /\bAustrian\s+Airlines\b/i },
  { name: 'Brussels Airlines', pattern: /\bBrussels\s+Airlines\b/i },
  { name: 'United Airlines', pattern: /\bUnited\s+Airlines\b/i },
  { name: 'American Airlines', pattern: /\bAmerican\s+Airlines\b/i },
  { name: 'Delta Air Lines', pattern: /\bDelta\s+Air\s+Lines\b/i },
  { name: 'Copa Airlines', pattern: /\bCopa\s+Airlines\b/i },
  { name: 'Air Canada', pattern: /\bAir\s+Canada\b/i },
  { name: 'Air France', pattern: /\bAir\s+France\b/i },
  { name: 'Air Europa', pattern: /\bAir\s+Europa\b/i },
  { name: 'Air New Zealand', pattern: /\bAir\s+New\s+Zealand\b/i },
  { name: 'ITA Airways', pattern: /\bITA\s+Airways\b/i },
  { name: 'Singapore Airlines', pattern: /\bSingapore\s+Airlines\b/i },
  { name: 'Cathay Pacific', pattern: /\bCathay\s+Pacific\b/i },
  { name: 'Japan Airlines', pattern: /\bJapan\s+Airlines\b/i },
  { name: 'Korean Air', pattern: /\bKorean\s+Air\b/i },
  { name: 'Royal Air Maroc', pattern: /\bRoyal\s+Air\s+Maroc\b/i },
  { name: 'Wizz Air', pattern: /\bWizz\s+Air\b/i },
  { name: 'Lufthansa', pattern: /\bLufthansa\b/i },
  { name: 'Ryanair', pattern: /\bRyanair\b/i },
  { name: 'easyJet', pattern: /\beasyjet\b/i },
  { name: 'Transavia', pattern: /\bTransavia\b/i },
  { name: 'Vueling', pattern: /\bVueling\b/i },
  { name: 'Aegean', pattern: /\bAegean\b/i },
  { name: 'Iberia', pattern: /\bIberia\b/i },
  { name: 'KLM', pattern: /\bKLM\b/i },
  { name: 'Swiss', pattern: /\bSwiss\b/i },
  { name: 'Emirates', pattern: /\bEmirates\b/i },
  { name: 'Etihad', pattern: /\bEtihad\b/i },
  { name: 'Eurowings', pattern: /\bEurowings\b/i },
  { name: 'Aer Lingus', pattern: /\bAer\s+Lingus\b/i },
  { name: 'Icelandair', pattern: /\bIcelandair\b/i },
  { name: 'Finnair', pattern: /\bFinnair\b/i },
  { name: 'Norwegian', pattern: /\bNorwegian\b/i },
  { name: 'Pegasus', pattern: /\bPegasus\b/i },
  { name: 'SunExpress', pattern: /\bSunExpress\b/i },
  { name: 'EgyptAir', pattern: /\bEgyptAir\b/i },
  { name: 'Ethiopian', pattern: /\bEthiopian\b/i },
  { name: 'Qantas', pattern: /\bQantas\b/i },
  { name: 'LATAM', pattern: /\bLATAM\b/i },
  { name: 'Avianca', pattern: /\bAvianca\b/i },
  { name: 'Jet2', pattern: /\bJet2\b/i },
  { name: 'Azul', pattern: /\bAzul\s+Linhas\s+A[eé]reas\b/i },
  { name: 'GOL', pattern: /\bGOL\s+Linhas\s+A[eé]reas\b/i },
  { name: 'Delta Air Lines', pattern: /\bDelta\b/i },
  { name: 'TAP', pattern: /\bTAP\b/i },
  { name: 'TAM', pattern: /\bTAM\b/i },
];

const FLIGHT_CODE_CARRIERS: Record<string, string> = {
  TP: 'TAP Air Portugal',
  FR: 'Ryanair',
  U2: 'easyJet',
  EJU: 'easyJet',
  AF: 'Air France',
  KL: 'KLM',
  LH: 'Lufthansa',
  IB: 'Iberia',
  BA: 'British Airways',
  EK: 'Emirates',
  QR: 'Qatar Airways',
  TK: 'Turkish Airlines',
  VY: 'Vueling',
  TO: 'Transavia',
  HV: 'Transavia',
  W6: 'Wizz Air',
  A3: 'Aegean',
  LX: 'Swiss',
  AZ: 'ITA Airways',
  UX: 'Air Europa',
  EY: 'Etihad',
  DL: 'Delta Air Lines',
  UA: 'United Airlines',
  AA: 'American Airlines',
  LA: 'LATAM',
  AD: 'Azul',
  G3: 'GOL',
};

/**
 * Reconhece deterministicamente uma companhia aérea a partir de texto livre.
 * Retorna undefined quando não há evidência suficiente (nunca inventa).
 */
export function inferCarrierFromDescription(description?: string | null): string | undefined {
  if (!description || typeof description !== 'string') return undefined;
  const text = description.trim();
  if (!text) return undefined;

  for (const carrier of KNOWN_CARRIERS) {
    if (carrier.pattern.test(text)) {
      return carrier.name;
    }
  }

  const codePattern = /\b(EJU|U2|TP|FR|AF|KL|LH|IB|BA|EK|QR|TK|VY|TO|HV|W6|A3|LX|AZ|UX|EY|DL|UA|AA|LA|AD|G3)\s?-?\s?\d{2,4}\b/i;
  const codeMatch = text.match(codePattern);
  if (codeMatch) {
    return FLIGHT_CODE_CARRIERS[codeMatch[1].toUpperCase()];
  }

  return undefined;
}

function cleanRouteSide(raw: string): string {
  let side = raw.trim();
  side = side.replace(
    /^(?:voo|transporte)(?:\s+de)?(?:\s+(?:ida|volta|regresso|interm[eé]dio))?\s*(?:[:–—-]\s*)?/i,
    ''
  );
  side = side.trim();

  const onlyParenCode = side.match(/^\(([A-Z]{3})\)$/);
  if (onlyParenCode) return onlyParenCode[1];

  // Anotações internas em parênteses (ex.: "Customizado na Quotation") nunca
  // entram na rota estruturada; só se preservam códigos IATA de aeroporto.
  side = side.replace(/\s*\(([^)]*)\)/g, (fullMatch, inner: string) => {
    const content = inner.trim();
    if (/^[A-Z]{3}$/.test(content)) return fullMatch;
    return '';
  });

  return side.replace(/\s+/g, ' ').trim();
}

/**
 * Tenta extrair origem e destino estruturados da descrição livre.
 * Prioridade: códigos IATA (3 letras maiúsculas) entre parênteses; rota "X → Y";
 * códigos IATA separados por travessão (ex.: "LIS-MAD").
 */
export function inferRouteFromDescription(description?: string | null): {
  origin?: string;
  destination?: string;
} {
  if (!description || typeof description !== 'string') return {};
  const text = description.trim();
  if (!text) return {};

  const iataCodes = Array.from(text.matchAll(/\(([A-Z]{3})\)/g), (m) => m[1]);
  if (iataCodes.length >= 2) {
    return { origin: iataCodes[0], destination: iataCodes[1] };
  }

  const arrowMatch = text.match(/^(.+?)\s*(?:→|->|➝|⇒|—>)\s*(.+)$/);
  if (arrowMatch) {
    const origin = cleanRouteSide(arrowMatch[1]);
    const destination = cleanRouteSide(arrowMatch[2]);
    const looksLikeTime = /^\d{1,2}:\d{2}$/;
    if (
      origin &&
      destination &&
      !looksLikeTime.test(origin) &&
      !looksLikeTime.test(destination) &&
      origin.toLowerCase() !== destination.toLowerCase()
    ) {
      return { origin, destination };
    }
  }

  const dashIata = text.match(/\b([A-Z]{3})\s*(?:-|–|—)\s*([A-Z]{3})\b/);
  if (dashIata && dashIata[1] !== dashIata[2]) {
    return { origin: dashIata[1], destination: dashIata[2] };
  }

  return {};
}

/** Indica se o item pertence ao grupo de transportes (ida/regresso/trecho intermédio). */
export function isTransportService(item: Pick<ServiceItem, 'type'>): boolean {
  return item.type === 'outbound_transport' || item.type === 'inbound_transport';
}

/** Resolve o sentido efetivo de transporte, com fallback para dados antigos. */
export function resolveTransportDirection(
  item: Pick<ServiceItem, 'type' | 'transportDirection'>
): TransportDirection | undefined {
  if (
    item.transportDirection === 'outbound' ||
    item.transportDirection === 'inbound' ||
    item.transportDirection === 'intermediate'
  ) {
    return item.transportDirection;
  }
  if (item.type === 'outbound_transport') return 'outbound';
  if (item.type === 'inbound_transport') return 'inbound';
  return undefined;
}

/**
 * Atualiza o sentido de um transporte mantendo o tipo financeiro compatível.
 * Trechos intermédios preservam o `type` atual (outbound/inbound) para não
 * criar uma nova categoria de custo.
 */
export function withTransportDirection(item: ServiceItem, direction: TransportDirection): ServiceItem {
  const next: ServiceItem = { ...item, transportDirection: direction };
  if (direction === 'outbound') next.type = 'outbound_transport';
  else if (direction === 'inbound') next.type = 'inbound_transport';
  return next;
}

/** Calcula o número de noites entre duas datas ISO (YYYY-MM-DD). */
export function calculateNightsBetweenDates(startDate?: string, endDate?: string): number | undefined {
  if (!startDate || !endDate) return undefined;
  const start = new Date(`${startDate.trim()}T00:00:00Z`).getTime();
  const end = new Date(`${endDate.trim()}T00:00:00Z`).getTime();
  if (isNaN(start) || isNaN(end)) return undefined;
  const diffDays = Math.round((end - start) / (1000 * 60 * 60 * 24));
  return diffDays > 0 ? diffDays : undefined;
}

/**
 * Número de noites para apresentação: usa check-in/check-out quando existem;
 * caso contrário compatibiliza com o texto legado em notes ("7 noites").
 */
export function getAccommodationNights(item: Pick<ServiceItem, 'checkIn' | 'checkOut' | 'notes'>): number | undefined {
  const fromDates = calculateNightsBetweenDates(item.checkIn, item.checkOut);
  if (fromDates !== undefined) return fromDates;
  const parsedNotes = item.notes?.match(/(\d+)\s*noites?/i);
  if (parsedNotes) {
    const nights = parseInt(parsedNotes[1], 10);
    return Number.isFinite(nights) && nights > 0 ? nights : undefined;
  }
  return undefined;
}

/**
 * Preenche metadados reconhecíveis a partir da descrição sem alterar a descrição,
 * preservando sempre valores já preenchidos pelo utilizador.
 */
export function enrichServiceItemMetadata(item: ServiceItem): ServiceItem {
  if (!isTransportService(item)) return item;

  const next: ServiceItem = { ...item };
  const parsedRoute = inferRouteFromDescription(next.description);

  if (!next.origin?.trim() && parsedRoute.origin) next.origin = parsedRoute.origin;
  if (!next.destination?.trim() && parsedRoute.destination) next.destination = parsedRoute.destination;

  if (!next.carrier?.trim()) {
    const inferredCarrier = inferCarrierFromDescription(next.description);
    if (inferredCarrier) next.carrier = inferredCarrier;
  }

  if (!next.transportDirection) {
    const direction = resolveTransportDirection(next);
    if (direction) next.transportDirection = direction;
  }

  return next;
}

/** Normaliza a lista de serviços para gravação (default de regime + metadados). */
export function normalizeServiceItemsForSave(items: ServiceItem[]): ServiceItem[] {
  return withDefaultMealPlan(items).map(enrichServiceItemMetadata);
}

/**
 * Determina o destino em nível superior a partir das hospedagens.
 * Se houver múltiplos hotéis com destinos diferentes, preserva a informação
 * e sinaliza conflito determinístico sem escolher arbitrariamente.
 */
export function resolveDestination(lodgings?: LodgingDetails[]): {
  destination?: string;
  destinationConflict?: boolean;
  destinationConflictDetails?: string[];
} {
  if (!lodgings || lodgings.length === 0) {
    return {};
  }

  const destinations = lodgings
    .map((l) => (l.destination ? l.destination.trim() : ''))
    .filter((d) => d.length > 0);

  if (destinations.length === 0) {
    return {};
  }

  const uniqueDestinations = Array.from(new Set(destinations));

  if (uniqueDestinations.length === 1) {
    return {
      destination: uniqueDestinations[0],
      destinationConflict: false,
    };
  }

  // Múltiplos destinos diferentes detectados
  return {
    destination: uniqueDestinations.join(' / '),
    destinationConflict: true,
    destinationConflictDetails: uniqueDestinations,
  };
}

/**
 * Normaliza um registro de PackageData ou QuotationData para a nova estrutura unificada de Serviços.
 * Não altera o objeto original (opera sobre cópia imutável).
 */
export function normalizeLegacyToNewStructure(
  legacyData: PackageData | QuotationData
): NormalizedPackageData {
  if (!legacyData || typeof legacyData !== 'object') {
    return { services: [] };
  }

  // Clone raso das propriedades de alto nível para não mutar o objeto recebido
  const copy: Record<string, unknown> = { ...legacyData };

  const components: CostComponent[] = Array.isArray(legacyData.financials?.components)
    ? [...legacyData.financials.components]
    : [];

  const services: ServiceItem[] = [];
  const processedComponentIds = new Set<string>();

  // 1. Resolver Destino de nível superior
  const destResolution = resolveDestination(legacyData.lodging);

  // 2. Transporte de Ida (outboundTransport + component category = 'outbound_transport')
  const outboundCompIndex = components.findIndex((c) => c.category === 'outbound_transport');
  const outboundComp = outboundCompIndex >= 0 ? components[outboundCompIndex] : undefined;
  const outboundTransport = legacyData.outboundTransport;

  if (outboundTransport || outboundComp) {
    let departureTime = outboundTransport?.departureTime;
    let arrivalTime = outboundTransport?.arrivalTime;
    const notesParts: string[] = [];

    if (outboundTransport?.notes) {
      notesParts.push(outboundTransport.notes);
    }

    if (outboundComp?.notes) {
      // Se não temos horários estruturados no outboundTransport, tentar extrair de notes
      if (!departureTime && !arrivalTime) {
        const extracted = extractTimesFromText(outboundComp.notes);
        if (extracted.departureTime && extracted.arrivalTime) {
          departureTime = extracted.departureTime;
          arrivalTime = extracted.arrivalTime;
          if (extracted.remainingNotes) {
            notesParts.push(extracted.remainingNotes);
          }
        } else {
          notesParts.push(outboundComp.notes);
        }
      } else {
        // Horários já existem estruturados. Verificar se notes do comp contém algo adicional
        const extracted = extractTimesFromText(outboundComp.notes);
        if (extracted.remainingNotes) {
          notesParts.push(extracted.remainingNotes);
        } else if (!extracted.departureTime) {
          notesParts.push(outboundComp.notes);
        }
      }
    }

    const description =
      outboundTransport?.route ||
      outboundComp?.description ||
      (outboundTransport?.carrier ? `Voo ${outboundTransport.carrier}` : 'Transporte de ida');

    const parsedRoute = inferRouteFromDescription(description);
    const item: ServiceItem = {
      id: generateServiceId(),
      type: 'outbound_transport',
      description,
      currency: outboundComp?.currency || legacyData.financials?.currency || 'EUR',
      amount: outboundComp?.amount ?? 0,
      quantity: outboundComp?.quantity ?? 1,
      transportDirection: 'outbound',
      carrier: outboundTransport?.carrier,
      departureDate: outboundTransport?.departureDate || undefined,
      origin: parsedRoute.origin,
      destination: parsedRoute.destination,
      departureTime: departureTime || undefined,
      arrivalTime: arrivalTime || undefined,
      notes: notesParts.filter(Boolean).join(' | ') || undefined,
      sourceField: outboundComp?.sourceField || 'outboundRoute',
      legacyComponentId: outboundComp?.id,
      legacyCategory: 'outbound_transport',
      isCustomized: outboundComp?.isCustomized,
    };

    services.push(enrichServiceItemMetadata(item));
    if (outboundComp?.id) {
      processedComponentIds.add(outboundComp.id);
    }
  }

  // 3. Transporte de Volta (inboundTransport + component category = 'inbound_transport')
  const inboundCompIndex = components.findIndex((c) => c.category === 'inbound_transport');
  const inboundComp = inboundCompIndex >= 0 ? components[inboundCompIndex] : undefined;
  const inboundTransport = legacyData.inboundTransport;

  if (inboundTransport || inboundComp) {
    let departureTime = inboundTransport?.departureTime;
    let arrivalTime = inboundTransport?.arrivalTime;
    const notesParts: string[] = [];

    if (inboundTransport?.notes) {
      notesParts.push(inboundTransport.notes);
    }

    if (inboundComp?.notes) {
      if (!departureTime && !arrivalTime) {
        const extracted = extractTimesFromText(inboundComp.notes);
        if (extracted.departureTime && extracted.arrivalTime) {
          departureTime = extracted.departureTime;
          arrivalTime = extracted.arrivalTime;
          if (extracted.remainingNotes) {
            notesParts.push(extracted.remainingNotes);
          }
        } else {
          notesParts.push(inboundComp.notes);
        }
      } else {
        const extracted = extractTimesFromText(inboundComp.notes);
        if (extracted.remainingNotes) {
          notesParts.push(extracted.remainingNotes);
        } else if (!extracted.departureTime) {
          notesParts.push(inboundComp.notes);
        }
      }
    }

    const description =
      inboundTransport?.route ||
      inboundComp?.description ||
      (inboundTransport?.carrier ? `Voo ${inboundTransport.carrier}` : 'Transporte de volta');

    const parsedRoute = inferRouteFromDescription(description);
    const item: ServiceItem = {
      id: generateServiceId(),
      type: 'inbound_transport',
      description,
      currency: inboundComp?.currency || legacyData.financials?.currency || 'EUR',
      amount: inboundComp?.amount ?? 0,
      quantity: inboundComp?.quantity ?? 1,
      transportDirection: 'inbound',
      carrier: inboundTransport?.carrier,
      departureDate: inboundTransport?.departureDate || undefined,
      origin: parsedRoute.origin,
      destination: parsedRoute.destination,
      departureTime: departureTime || undefined,
      arrivalTime: arrivalTime || undefined,
      notes: notesParts.filter(Boolean).join(' | ') || undefined,
      sourceField: inboundComp?.sourceField || 'inboundRoute',
      legacyComponentId: inboundComp?.id,
      legacyCategory: 'inbound_transport',
      isCustomized: inboundComp?.isCustomized,
    };

    services.push(enrichServiceItemMetadata(item));
    if (inboundComp?.id) {
      processedComponentIds.add(inboundComp.id);
    }
  }

  // 4. Hospedagem (CADA item em lodging[] vira um ServiceItem do tipo 'accommodation')
  const lodgingComps = components.filter((c) => c.category === 'lodging');
  const usedLodgingCompIds = new Set<string>();

  if (Array.isArray(legacyData.lodging) && legacyData.lodging.length > 0) {
    legacyData.lodging.forEach((hotel, idx) => {
      // Tenta associar o componente financeiro de lodging:
      // 1. Por descrição exata do hotel
      // 2. Ou por ordem se houver a mesma quantidade de componentes que hotéis
      let matchedComp = lodgingComps.find(
        (c) =>
          !usedLodgingCompIds.has(c.id) &&
          c.description &&
          hotel.name &&
          c.description.toLowerCase().trim() === hotel.name.toLowerCase().trim()
      );

      if (!matchedComp && lodgingComps.length === legacyData.lodging!.length) {
        matchedComp = lodgingComps[idx];
      } else if (!matchedComp) {
        // Fallback: primeiro componente de lodging não usado
        matchedComp = lodgingComps.find((c) => !usedLodgingCompIds.has(c.id));
      }

      if (matchedComp) {
        usedLodgingCompIds.add(matchedComp.id);
        processedComponentIds.add(matchedComp.id);
      }

      const notesParts: string[] = [];
      if (hotel.roomType) notesParts.push(`Quarto: ${hotel.roomType}`);
      if (hotel.nights) notesParts.push(`${hotel.nights} noites`);
      if (matchedComp?.notes) notesParts.push(matchedComp.notes);

      const item: ServiceItem = {
        id: generateServiceId(),
        type: 'accommodation',
        description: hotel.name || matchedComp?.description || 'Alojamento',
        currency: matchedComp?.currency || legacyData.financials?.currency || 'EUR',
        amount: matchedComp?.amount ?? 0,
        quantity: matchedComp?.quantity ?? 1,
        destination: hotel.destination || undefined,
        mealPlan: hotel.mealPlan || undefined,
        checkIn: hotel.checkIn || undefined,
        checkOut: hotel.checkOut || undefined,
        notes: notesParts.length > 0 ? notesParts.join(' | ') : undefined,
        sourceField: matchedComp?.sourceField || 'hotelName',
        legacyComponentId: matchedComp?.id,
        legacyCategory: 'lodging',
        isCustomized: matchedComp?.isCustomized,
      };

      services.push(item);
    });
  }

  // 5. Componentes de Custo restantes em financials.components
  for (const comp of components) {
    if (processedComponentIds.has(comp.id)) {
      continue;
    }

    const serviceType = mapCostCategoryToServiceType(comp.category, comp.description, comp.notes);

    const item: ServiceItem = {
      id: generateServiceId(),
      type: serviceType,
      description: comp.description || 'Serviço',
      currency: comp.currency || legacyData.financials?.currency || 'EUR',
      amount: comp.amount ?? 0,
      quantity: comp.quantity ?? 1,
      notes: comp.notes || undefined,
      sourceField: comp.sourceField,
      legacyComponentId: comp.id,
      legacyCategory: comp.category,
      isCustomized: comp.isCustomized,
    };

    services.push(item);
    processedComponentIds.add(comp.id);
  }

  // 6. Montar o NormalizedPackageData preservando todos os campos
  const normalized: NormalizedPackageData = {
    ...copy,
    origin: legacyData.origin || (copy.origin as string | undefined),
    destination: destResolution.destination,
    destinationConflict: destResolution.destinationConflict,
    destinationConflictDetails: destResolution.destinationConflictDetails,
    dates: legacyData.dates ? { ...legacyData.dates } : undefined,
    passengers: legacyData.passengers ? { ...legacyData.passengers } : undefined,
    services,
    financials: legacyData.financials ? { ...legacyData.financials } : undefined,
    additionalInfo: legacyData.additionalInfo,
    localTaxNotes: legacyData.localTaxNotes,
    paymentConditions: legacyData.paymentConditions,
    supplier: legacyData.supplier,
    transferService: legacyData.transferService,
    extraServicesNotes: legacyData.extraServicesNotes,
    customNotes: legacyData.customNotes,
  };

  return normalized;
}

/**
 * Converte um ServiceItem unificado em um CostComponent para compatibilidade
 * com o motor financeiro determinístico e relatórios.
 */
export function serviceItemToCostComponent(item: ServiceItem): CostComponent {
  let category: CostCategory = 'other';
  if (item.type === 'outbound_transport') category = 'outbound_transport';
  else if (item.type === 'inbound_transport') category = 'inbound_transport';
  else if (item.type === 'accommodation') category = 'lodging';
  else if (item.type === 'transfer' || item.type === 'insurance' || item.type === 'additional') category = 'services';
  else if (item.type === 'taxes') category = 'taxes';
  else if (item.type === 'other') category = 'other';

  return {
    id: item.id,
    category,
    description: item.description,
    amount: item.amount || 0,
    currency: item.currency || 'EUR',
    quantity: item.quantity && item.quantity > 0 ? item.quantity : 1,
    notes: item.notes,
    sourceField: item.sourceField as any,
    inheritedDescription: item.description,
    isCustomized: item.isCustomized,
  };
}

/**
 * Cria uma nova instância de ServiceItem com UUID v4 e valores padrão para um dado ServiceType.
 */
export function createDefaultServiceItem(
  type: ServiceType,
  defaultCurrency: Currency = 'EUR',
  defaultDestination?: string
): ServiceItem {
  return {
    id: generateServiceId(),
    type,
    description: '',
    currency: defaultCurrency,
    amount: 0,
    quantity: 1,
    destination: type === 'accommodation' ? defaultDestination || '' : undefined,
    mealPlan: type === 'accommodation' ? 'Pequeno-almoço (BB)' : undefined,
    transportDirection:
      type === 'outbound_transport'
        ? 'outbound'
        : type === 'inbound_transport'
        ? 'inbound'
        : undefined,
    departureTime: type === 'outbound_transport' || type === 'inbound_transport' ? '' : undefined,
    arrivalTime: type === 'outbound_transport' || type === 'inbound_transport' ? '' : undefined,
  };
}

/**
 * O editor apresenta café da manhã quando o serviço de hospedagem não traz regime;
 * gravar o default torna explícito o que a operadora vê no formulário.
 */
export function withDefaultMealPlan(items: ServiceItem[]): ServiceItem[] {
  return items.map(item =>
    item.type === 'accommodation' && !item.mealPlan
      ? { ...item, mealPlan: 'Pequeno-almoço (BB)' }
      : item
  );
}

/**
 * Calcula o FinancialSummary determinístico diretamente a partir de uma lista de ServiceItem[].
 */
export function calculateFinancialSummaryFromServices(input: {
  services: ServiceItem[];
  salePrice: number;
  targetCurrency: Currency;
  exchangeRate?: number | null;
  passengers?: PassengerConfig | null;
}): FinancialSummary {
  const components = (input.services || []).map(serviceItemToCostComponent);
  return calculateFinancialSummary({
    components,
    salePrice: input.salePrice,
    targetCurrency: input.targetCurrency,
    exchangeRate: input.exchangeRate,
    passengers: input.passengers,
  });
}

/**
 * Detecta se os dados de um pacote estão no formato legado (sem services[]).
 */
export function isLegacyPackageData(data?: PackageData | null): boolean {
  if (!data || typeof data !== 'object') return false;
  if (Array.isArray(data.services)) return false;
  return Boolean(
    data.outboundTransport ||
    data.inboundTransport ||
    (data.lodging && data.lodging.length > 0) ||
    (data.financials?.components && data.financials.components.length > 0)
  );
}

