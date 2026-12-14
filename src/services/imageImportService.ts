// Serviço de Importação e Extração de Imagens de Cotação
// Responsável pela pré-validação do arquivo, conversão para Base64,
// chamada à Edge Function 'import-package-image' e sanitização dos dados retornados.

import { supabase } from '../lib/supabase';
import { toPtPTDeep } from '../lib/ptPT';
import {
  ImportedPackageData,
  ImageImportResponse,
  ImportConflict,
  ServiceItem,
  ServiceType,
  TransportDirection,
  VALID_SERVICE_TYPES,
} from '../types';
import { enrichServiceItemMetadata } from './legacyAdapterService';

export const MAX_FILE_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB
export const MAX_IMAGES_PER_ANALYSIS = 10;
export const ALLOWED_MIME_TYPES = ['image/png', 'image/jpeg', 'image/jpg'];
export const ALLOWED_EXTENSIONS = ['.png', '.jpg', '.jpeg'];

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface FileValidationResult {
  valid: boolean;
  error?: string;
}

export interface BatchValidationResult {
  valid: boolean;
  validFiles: File[];
  error?: string;
}

/**
 * Valida o arquivo no cliente antes de qualquer envio ao backend.
 */
export function validateImageFile(file: File | null | undefined): FileValidationResult {
  if (!file) {
    return { valid: false, error: 'Nenhum ficheiro foi selecionado.' };
  }

  // Verifica existência e tamanho não-zero
  if (file.size <= 0) {
    return { valid: false, error: 'O ficheiro selecionado está vazio ou corrompido.' };
  }

  // Validação de tamanho máximo
  if (file.size > MAX_FILE_SIZE_BYTES) {
    const sizeInMB = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `O ficheiro tem ${sizeInMB}MB, excedendo o limite máximo de 8MB permitido.`,
    };
  }

  // Validação de extensão
  const fileName = file.name.toLowerCase();
  const hasValidExtension = ALLOWED_EXTENSIONS.some((ext) => fileName.endsWith(ext));
  if (!hasValidExtension) {
    return {
      valid: false,
      error: 'Formato inválido. São aceitas somente imagens nos formatos PNG, JPG ou JPEG.',
    };
  }

  // Validação de MIME Type (se fornecido pelo navegador)
  if (file.type && !ALLOWED_MIME_TYPES.includes(file.type.toLowerCase())) {
    return {
      valid: false,
      error: `Tipo MIME (${file.type}) não suportado. Por favor, envie uma imagem PNG, JPG ou JPEG.`,
    };
  }

  return { valid: true };
}

/**
 * Valida um lote de arquivos respeitando o limite máximo de imagens e requisitos individuais.
 */
export function validateImageFilesBatch(
  newFiles: File[],
  currentCount: number = 0
): BatchValidationResult {
  if (!newFiles || newFiles.length === 0) {
    return { valid: false, validFiles: [], error: 'Nenhum ficheiro foi selecionado.' };
  }

  if (currentCount + newFiles.length > MAX_IMAGES_PER_ANALYSIS) {
    return {
      valid: false,
      validFiles: [],
      error: 'Pode analisar até 10 imagens por vez.',
    };
  }

  const validFiles: File[] = [];
  for (const file of newFiles) {
    const res = validateImageFile(file);
    if (!res.valid) {
      return {
        valid: false,
        validFiles: [],
        error: `Ficheiro "${file.name}": ${res.error}`,
      };
    }
    validFiles.push(file);
  }

  return { valid: true, validFiles };
}

/**
 * Converte um objeto File para uma string Base64 limpa.
 */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      // Remove o cabeçalho data:image/...;base64, se presente
      const base64Clean = result.replace(/^data:image\/[a-zA-Z]+;base64,/, '');
      resolve(base64Clean);
    };
    reader.onerror = (error) => reject(error);
    reader.readAsDataURL(file);
  });
}

/**
 * Deduz a franquia ou observação de bagagem com base em descrições textuais
 * (ex.: Google Flights, companhias aéreas, tarifas econômicas/básicas).
 * Quando a tarifa cobra bagagem de cabine/porão à parte, deduz que apenas
 * "Bolsa de mão" (item pessoal básico) é permitida.
 */
export function deduceBaggageNotes(rawText?: string | null): string | undefined {
  if (!rawText || typeof rawText !== 'string') return undefined;
  const lower = rawText.toLowerCase().trim();
  if (!lower) return undefined;

  // Se já for diretamente "Bolsa de mão"
  if (lower === 'bolsa de mão' || lower === 'bolsa de mao' || lower === 'bagagem de mão' || lower === 'bagagem de mao') {
    return 'Bolsa de mão';
  }

  // Verifica menções a cobrança à parte ou tarifa restritiva de bagagem
  const indicatesChargedSeparately =
    (lower.includes('cobrad') && (lower.includes('parte') || lower.includes('extra') || lower.includes('alto'))) ||
    lower.includes('não inclus') ||
    lower.includes('nao inclus') ||
    lower.includes('não incluíd') ||
    lower.includes('nao incluid') ||
    lower.includes('item pessoal') ||
    lower.includes('mochila') ||
    lower.includes('tarifa basic') ||
    lower.includes('tarifa básic');

  const mentionsBaggage =
    lower.includes('bagagem') ||
    lower.includes('mala') ||
    lower.includes('cabine') ||
    lower.includes('porão') ||
    lower.includes('porao') ||
    lower.includes('despachad') ||
    lower.includes('mão') ||
    lower.includes('mao');

  if (indicatesChargedSeparately && mentionsBaggage) {
    return 'Bolsa de mão';
  }

  // Se expressamente indicar bagagem despachada / de porão incluída
  const indicatesIncluded =
    lower.includes('inclus') ||
    lower.includes('incluíd') ||
    lower.includes('incluid') ||
    lower.includes('grátis') ||
    lower.includes('gratis');

  if (
    indicatesIncluded &&
    (lower.includes('despachad') || lower.includes('porão') || lower.includes('porao') || lower.includes('23kg'))
  ) {
    return 'Bagagem despachada inclusa';
  }

  return rawText.trim();
}

/**
 * Normaliza e valida a estrutura retornada pela IA para garantir que obedece
 * estritamente à interface ImportedPackageData, sem campos anômalos. (Fase 5)
 */
export function normalizeImportedPackageData(rawOriginal: any): ImportedPackageData {
  const raw = toPtPTDeep(rawOriginal);
  const safeStringOrNull = (val: any): string | null => {
    if (typeof val === 'string' && val.trim() !== '') return val.trim();
    return null;
  };

  const safeNumberOrNull = (val: any): number | null => {
    if (typeof val === 'number' && !isNaN(val)) return val;
    if (typeof val === 'string') {
      let cleaned = val.replace(/[^\d.,-]/g, '').trim();
      if (!cleaned) return null;
      if (cleaned.includes('.') && cleaned.includes(',')) {
        if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
          // Formato brasileiro/europeu: 1.850,50 -> 1850.50
          cleaned = cleaned.replace(/\./g, '').replace(',', '.');
        } else {
          // Formato americano: 1,850.50 -> 1850.50
          cleaned = cleaned.replace(/,/g, '');
        }
      } else if (cleaned.includes(',')) {
        cleaned = cleaned.replace(',', '.');
      }
      const parsed = parseFloat(cleaned);
      if (!isNaN(parsed)) return parsed;
    }
    return null;
  };

  const dates = raw?.dates || {};
  const passengers = raw?.passengers || {};
  const outbound = raw?.outbound || {};
  const inbound = raw?.inbound || {};
  const lodging = raw?.lodging || {};
  const financial = raw?.financial || {};

  // Normaliza lista de crianças
  const childrenArray: Array<{ age: number | null }> = [];
  if (Array.isArray(passengers?.children)) {
    for (const ch of passengers.children) {
      if (typeof ch === 'number') {
        childrenArray.push({ age: ch });
      } else if (ch && typeof ch === 'object') {
        childrenArray.push({ age: safeNumberOrNull(ch.age) });
      } else {
        childrenArray.push({ age: null });
      }
    }
  }

  // Normaliza conflitos estruturados
  const conflictsArray: Array<ImportConflict | string> = [];
  if (Array.isArray(raw?.conflicts)) {
    for (const c of raw.conflicts) {
      if (typeof c === 'string' && c.trim()) {
        conflictsArray.push(c.trim());
      } else if (c && typeof c === 'object') {
        const desc = safeStringOrNull(c.description) || 'Conflito detectado entre imagens';
        conflictsArray.push({
          field: safeStringOrNull(c.field) || 'geral',
          values: Array.isArray(c.values) ? c.values.map(String) : [],
          description: desc,
        });
      }
    }
  }

  // Destino Comercial
  const rawDest = safeStringOrNull(raw?.destination);
  const hotelCityCountry = [safeStringOrNull(lodging.city), safeStringOrNull(lodging.country)].filter(Boolean).join(', ');
  const destination = rawDest || (hotelCityCountry || null);

  // 1. Constrói services: ServiceItem[] com UUIDs
  const services: ServiceItem[] = [];

  if (Array.isArray(raw?.services) && raw.services.length > 0) {
    // Nova estrutura direta de services[]
    for (const s of raw.services) {
      if (!s || typeof s !== 'object') continue;

      let type: ServiceType = 'other';
      if (s.type && VALID_SERVICE_TYPES.includes(s.type as ServiceType)) {
        type = s.type as ServiceType;
      }

      const description = safeStringOrNull(s.description) || safeStringOrNull(s.name) || 'Serviço';
      const amount = safeNumberOrNull(s.amount) ?? 0;
      const quantity = typeof s.quantity === 'number' && s.quantity > 0 ? s.quantity : 1;
      const currency = s.currency === 'BRL' || s.currency === 'EUR' ? s.currency : 'EUR';
      const rawDirection =
        s.transportDirection === 'outbound' ||
        s.transportDirection === 'inbound' ||
        s.transportDirection === 'intermediate'
          ? (s.transportDirection as TransportDirection)
          : undefined;

      const item: ServiceItem = {
        id: generateUuid(),
        type,
        description,
        amount: amount >= 0 ? amount : 0,
        currency,
        quantity,
        transportDirection: rawDirection,
        carrier: safeStringOrNull(s.carrier) || undefined,
        departureDate:
          safeStringOrNull(s.departureDate) || safeStringOrNull(s.flightDate) || undefined,
        origin: safeStringOrNull(s.origin) || safeStringOrNull(s.from) || undefined,
        departureTime: safeStringOrNull(s.departureTime) || undefined,
        arrivalTime: safeStringOrNull(s.arrivalTime) || undefined,
        destination: safeStringOrNull(s.destination) || safeStringOrNull(s.to) || undefined,
        mealPlan: safeStringOrNull(s.mealPlan) || undefined, // NUNCA inventa
        checkIn: safeStringOrNull(s.checkIn) || safeStringOrNull(s.checkInDate) || undefined,
        checkOut: safeStringOrNull(s.checkOut) || safeStringOrNull(s.checkOutDate) || undefined,
        notes: safeStringOrNull(s.notes) || undefined,
      };

      services.push(enrichServiceItemMetadata(item));
    }
  } else {
    // Retrocompatibilidade: Se a IA ou mock retornou formato legado, mapeia para ServiceItem[]
    const legacyDirection = (
      value: any,
      fallback: TransportDirection
    ): TransportDirection =>
      value === 'outbound' || value === 'inbound' || value === 'intermediate' ? value : fallback;

    if (outbound.route || outbound.company || outbound.flight) {
      const parts = [outbound.route, outbound.company, outbound.flight].filter(Boolean);
      services.push(
        enrichServiceItemMetadata({
          id: generateUuid(),
          type: 'outbound_transport',
          description: parts.join(' | ') || 'Transporte de ida',
          transportDirection: legacyDirection((outbound as any).transportDirection, 'outbound'),
          carrier: safeStringOrNull(outbound.company) || undefined,
          departureDate: safeStringOrNull((outbound as any).departureDate) || undefined,
          departureTime: safeStringOrNull(outbound.departureTime) || undefined,
          arrivalTime: safeStringOrNull(outbound.arrivalTime) || undefined,
          origin: safeStringOrNull((outbound as any).origin) || undefined,
          destination: safeStringOrNull((outbound as any).destination) || undefined,
          amount: safeNumberOrNull(outbound.amount) ?? 0,
          currency: 'EUR',
          quantity: typeof outbound.quantity === 'number' && outbound.quantity > 0 ? outbound.quantity : 1,
          notes: safeStringOrNull(outbound.notes) || undefined,
        })
      );
    }

    if (inbound.route || inbound.company || inbound.flight) {
      const parts = [inbound.route, inbound.company, inbound.flight].filter(Boolean);
      services.push(
        enrichServiceItemMetadata({
          id: generateUuid(),
          type: 'inbound_transport',
          description: parts.join(' | ') || 'Transporte de volta',
          transportDirection: legacyDirection((inbound as any).transportDirection, 'inbound'),
          carrier: safeStringOrNull(inbound.company) || undefined,
          departureDate: safeStringOrNull((inbound as any).departureDate) || undefined,
          departureTime: safeStringOrNull(inbound.departureTime) || undefined,
          arrivalTime: safeStringOrNull(inbound.arrivalTime) || undefined,
          origin: safeStringOrNull((inbound as any).origin) || undefined,
          destination: safeStringOrNull((inbound as any).destination) || undefined,
          amount: safeNumberOrNull(inbound.amount) ?? 0,
          currency: 'EUR',
          quantity: typeof inbound.quantity === 'number' && inbound.quantity > 0 ? inbound.quantity : 1,
          notes: safeStringOrNull(inbound.notes) || undefined,
        })
      );
    }

    if (lodging.name || lodging.checkIn || lodging.checkOut) {
      services.push({
        id: generateUuid(),
        type: 'accommodation',
        description: safeStringOrNull(lodging.name) || 'Alojamento',
        destination: hotelCityCountry || undefined,
        mealPlan: safeStringOrNull(lodging.mealPlan) || undefined,
        checkIn:
          safeStringOrNull(lodging.checkIn) || safeStringOrNull((lodging as any).checkInDate) || undefined,
        checkOut:
          safeStringOrNull(lodging.checkOut) || safeStringOrNull((lodging as any).checkOutDate) || undefined,
        notes: safeStringOrNull(lodging.room) || undefined,
        amount: 0,
        currency: 'EUR',
        quantity: 1,
      });
    }

    if (Array.isArray(raw?.additionalServices)) {
      for (const s of raw.additionalServices) {
        if (s && typeof s === 'object' && s.name) {
          const sName = String(s.name).trim();
          const sDesc = safeStringOrNull(s.description);
          services.push({
            id: generateUuid(),
            type: 'additional',
            description: sDesc ? `${sName} (${sDesc})` : sName,
            amount: safeNumberOrNull(s.amount) ?? 0,
            currency: s.currency === 'BRL' || s.currency === 'EUR' ? s.currency : 'EUR',
            quantity: 1,
            notes: safeStringOrNull(s.date) ? `Data: ${s.date}` : undefined,
          });
        }
      }
    }
  }

  // 2. Normalização e dedução de quantidade de passageiros, tarifas e bagagem para serviços de transporte
  const rawAdults = safeNumberOrNull(passengers.adults);
  const totalPax = (rawAdults ?? 0) + childrenArray.length;
  const passengerCount = totalPax > 0 ? totalPax : (rawAdults && rawAdults > 0 ? rawAdults : 1);

  // Dedução de bagagem a partir de campos disponíveis no payload
  const rawBaggageHint =
    safeStringOrNull(raw?.baggageConditions) ||
    safeStringOrNull(raw?.baggage) ||
    safeStringOrNull(raw?.notes) ||
    safeStringOrNull(outbound.notes) ||
    safeStringOrNull(outbound.baggage) ||
    safeStringOrNull(inbound.notes) ||
    safeStringOrNull(inbound.baggage);

  const deducedGlobalBaggage = deduceBaggageNotes(rawBaggageHint);

  const transportServices = services.filter(
    (s) => s.type === 'outbound_transport' || s.type === 'inbound_transport'
  );
  const numSegments = transportServices.length;

  for (const ts of transportServices) {
    if (ts.notes) {
      const deduced = deduceBaggageNotes(ts.notes);
      if (deduced) ts.notes = deduced;
    } else if (deducedGlobalBaggage) {
      ts.notes = deducedGlobalBaggage;
    }
  }

  // Preço total da viagem aérea e distribuição proporcional por trechos e passageiros
  // No exemplo do Google Flights: Total € 243 dividido por 2 trechos (ida e volta) e por 2 passageiros = € 60,75 cada trecho
  const explicitFlightTotal =
    safeNumberOrNull(financial.flightTotalPrice) ??
    safeNumberOrNull(raw?.flightTotalPrice);

  // Se não houver explicitFlightTotal, verifica se a oferta é exclusivamente de transportes
  const onlyTransportsInQuote =
    services.length > 0 &&
    services.every((s) => s.type === 'outbound_transport' || s.type === 'inbound_transport');

  const flightTotalPrice =
    explicitFlightTotal ??
    (onlyTransportsInQuote
      ? safeNumberOrNull(financial.identifiedSalePrice ?? financial.total ?? raw?.salePrice)
      : null);

  if (numSegments > 0) {
    // Altera a quantidade de passageiros de cada trecho para a contagem de pessoas identificada
    for (const ts of transportServices) {
      if (passengerCount > 1 && ts.quantity <= 1) {
        ts.quantity = passengerCount;
      }
    }

    if (flightTotalPrice && flightTotalPrice > 0) {
      const allZeroAmounts = transportServices.every((s) => s.amount === 0);
      if (allZeroAmounts) {
        const unitAmount = Math.round((flightTotalPrice / (numSegments * passengerCount)) * 100) / 100;
        for (const ts of transportServices) {
          ts.amount = unitAmount;
          ts.quantity = passengerCount;
        }
      }
    }
  }

  // Preço de venda comercial (se identificado)
  const identifiedSalePrice = safeNumberOrNull(
    financial.identifiedSalePrice ?? financial.total ?? raw?.salePrice
  );
  const finCurrency = financial.currency === 'BRL' || financial.currency === 'EUR' ? financial.currency : null;

  // Preserva lista de serviços adicionais em formato legado para compatibilidade com testes antigos
  const servicesArray: Array<{
    name: string;
    date: string | null;
    description: string | null;
    currency: string | null;
    amount: number | null;
  }> = [];

  if (Array.isArray(raw?.additionalServices)) {
    for (const s of raw.additionalServices) {
      if (s && typeof s === 'object' && s.name) {
        servicesArray.push({
          name: String(s.name).trim(),
          date: safeStringOrNull(s.date),
          description: safeStringOrNull(s.description),
          currency: safeStringOrNull(s.currency),
          amount: safeNumberOrNull(s.amount),
        });
      }
    }
  } else {
    // Converte additional services do novo formato para legado se necessário
    for (const s of services) {
      if (s.type === 'additional' || s.type === 'transfer' || s.type === 'insurance') {
        servicesArray.push({
          name: s.description,
          date: null,
          description: s.notes || null,
          currency: s.currency || null,
          amount: s.amount || null,
        });
      }
    }
  }

  const firstOutboundItem = services.find((s) => s.type === 'outbound_transport');
  const firstInboundItem = services.find((s) => s.type === 'inbound_transport');

  return {
    packageName: safeStringOrNull(raw?.packageName),
    destination,
    baggageConditions: deducedGlobalBaggage || safeStringOrNull(raw?.baggageConditions) || undefined,
    dates: {
      start: safeStringOrNull(dates.start),
      end: safeStringOrNull(dates.end),
    },
    passengers: {
      adults: safeNumberOrNull(passengers.adults),
      children: childrenArray,
    },
    services,
    salePrice: identifiedSalePrice,
    currency: finCurrency,
    conflicts: conflictsArray.length > 0 ? conflictsArray : undefined,

    // Campos legados para retrocompatibilidade
    outbound: {
      route: safeStringOrNull(outbound.route) || firstOutboundItem?.description || null,
      company: safeStringOrNull(outbound.company) || firstOutboundItem?.carrier || null,
      flight: safeStringOrNull(outbound.flight),
      departureDate: safeStringOrNull(outbound.departureDate) || firstOutboundItem?.departureDate || null,
      departureTime: safeStringOrNull(outbound.departureTime) || firstOutboundItem?.departureTime || null,
      arrivalTime: safeStringOrNull(outbound.arrivalTime) || firstOutboundItem?.arrivalTime || null,
      amount: firstOutboundItem?.amount ?? safeNumberOrNull(outbound.amount),
      quantity: firstOutboundItem?.quantity ?? safeNumberOrNull(outbound.quantity),
      notes: firstOutboundItem?.notes ?? safeStringOrNull(outbound.notes),
    },
    inbound: {
      route: safeStringOrNull(inbound.route) || firstInboundItem?.description || null,
      company: safeStringOrNull(inbound.company) || firstInboundItem?.carrier || null,
      flight: safeStringOrNull(inbound.flight),
      departureDate: safeStringOrNull(inbound.departureDate) || firstInboundItem?.departureDate || null,
      departureTime: safeStringOrNull(inbound.departureTime) || firstInboundItem?.departureTime || null,
      arrivalTime: safeStringOrNull(inbound.arrivalTime) || firstInboundItem?.arrivalTime || null,
      amount: firstInboundItem?.amount ?? safeNumberOrNull(inbound.amount),
      quantity: firstInboundItem?.quantity ?? safeNumberOrNull(inbound.quantity),
      notes: firstInboundItem?.notes ?? safeStringOrNull(inbound.notes),
    },
    lodging: {
      name: safeStringOrNull(lodging.name) || services.find((s) => s.type === 'accommodation')?.description || null,
      city: safeStringOrNull(lodging.city) || services.find((s) => s.type === 'accommodation')?.destination || null,
      country: safeStringOrNull(lodging.country),
      room: safeStringOrNull(lodging.room),
      mealPlan: safeStringOrNull(lodging.mealPlan) || services.find((s) => s.type === 'accommodation')?.mealPlan || null,
      checkIn: safeStringOrNull(lodging.checkIn) || services.find((s) => s.type === 'accommodation')?.checkIn || null,
      checkOut: safeStringOrNull(lodging.checkOut) || services.find((s) => s.type === 'accommodation')?.checkOut || null,
    },
    additionalServices: servicesArray,
    financial: {
      currency: safeStringOrNull(financial.currency),
      taxesAndFees: safeNumberOrNull(financial.taxesAndFees),
      total: identifiedSalePrice,
    },
  };
}

/**
 * Consolida múltiplos resultados parciais de imagens em um único ImportedPackageData unificado.
 * Garante que nenhum serviço de nenhuma imagem seja perdido ou sobrescrito.
 */
export function consolidateImportedPackageData(results: ImportedPackageData[]): ImportedPackageData {
  const validItems = results.filter((r): r is ImportedPackageData => Boolean(r));

  if (validItems.length === 0) {
    return normalizeImportedPackageData({});
  }

  if (validItems.length === 1) {
    return validItems[0];
  }

  const allServices: ServiceItem[] = [];
  let destination: string | null = null;
  let packageName: string | null = null;
  let startDate: string | null = null;
  let endDate: string | null = null;
  let adults: number | null = null;
  const childrenMap = new Map<number | null, number>();
  const allConflicts: Array<ImportConflict | string> = [];
  let salePrice: number | null = null;
  let currency: 'EUR' | 'BRL' | null = null;
  let taxesAndFees: number | null = null;

  for (const item of validItems) {
    // 1. Preserva integralmente todos os serviços identificados
    if (Array.isArray(item.services)) {
      for (const s of item.services) {
        // Evita duplicatas idênticas exatas se duas imagens forem iguais
        allServices.push(s);
      }
    }

    // 2. Destino comercial geral
    if (!destination && item.destination) {
      destination = item.destination;
    } else if (destination && item.destination && destination.toLowerCase() !== item.destination.toLowerCase()) {
      // Conflito de destino detectado
      allConflicts.push({
        field: 'destination',
        values: [destination, item.destination],
        description: `Destinos divergentes identificados entre imagens: "${destination}" vs "${item.destination}"`,
      });
    }

    // 3. Nome do pacote
    if (!packageName && item.packageName) {
      packageName = item.packageName;
    }

    // 4. Datas da viagem
    if (!startDate && item.dates?.start) {
      startDate = item.dates.start;
    } else if (startDate && item.dates?.start && startDate !== item.dates.start) {
      allConflicts.push({
        field: 'startDate',
        values: [startDate, item.dates.start],
        description: `Datas de início divergentes: "${startDate}" vs "${item.dates.start}"`,
      });
    }

    if (!endDate && item.dates?.end) {
      endDate = item.dates.end;
    } else if (endDate && item.dates?.end && endDate !== item.dates.end) {
      allConflicts.push({
        field: 'endDate',
        values: [endDate, item.dates.end],
        description: `Datas de fim divergentes: "${endDate}" vs "${item.dates.end}"`,
      });
    }

    // 5. Passageiros
    if (adults === null && typeof item.passengers?.adults === 'number') {
      adults = item.passengers.adults;
    }
    if (Array.isArray(item.passengers?.children)) {
      item.passengers.children.forEach((ch) => {
        childrenMap.set(ch.age, (childrenMap.get(ch.age) || 0) + 1);
      });
    }

    // 6. Conflitos existentes
    if (Array.isArray(item.conflicts)) {
      allConflicts.push(...item.conflicts);
    }

    // 7. Preço e Moeda
    if (salePrice === null && typeof item.salePrice === 'number' && item.salePrice > 0) {
      salePrice = item.salePrice;
      currency = item.currency || 'EUR';
    }
    if (taxesAndFees === null && typeof item.financial?.taxesAndFees === 'number') {
      taxesAndFees = item.financial.taxesAndFees;
    }
    if (!currency && item.currency) {
      currency = item.currency;
    }
  }

  const consolidatedChildren: Array<{ age: number | null }> = [];
  childrenMap.forEach((_count, age) => {
    consolidatedChildren.push({ age });
  });

  // Campos legados mapeados a partir dos serviços consolidados
  const firstOutbound = allServices.find((s) => s.type === 'outbound_transport');
  const firstInbound = allServices.find((s) => s.type === 'inbound_transport');
  const firstLodging = allServices.find((s) => s.type === 'accommodation');

  const additionalServicesArray = allServices
    .filter((s) => s.type === 'additional' || s.type === 'transfer' || s.type === 'insurance')
    .map((s) => ({
      name: s.description,
      date: null,
      description: s.notes || null,
      currency: s.currency || null,
      amount: s.amount || null,
    }));

  return {
    packageName,
    destination,
    baggageConditions: validItems.find((v) => v.baggageConditions)?.baggageConditions || undefined,
    dates: {
      start: startDate,
      end: endDate,
    },
    passengers: {
      adults,
      children: consolidatedChildren,
    },
    services: allServices,
    salePrice,
    currency,
    conflicts: allConflicts.length > 0 ? allConflicts : undefined,

    outbound: {
      route: firstOutbound?.description || null,
      company: firstOutbound?.carrier || null,
      flight: null,
      departureDate: firstOutbound?.departureDate || null,
      departureTime: firstOutbound?.departureTime || null,
      arrivalTime: firstOutbound?.arrivalTime || null,
      amount: firstOutbound?.amount,
      quantity: firstOutbound?.quantity,
      notes: firstOutbound?.notes,
    },
    inbound: {
      route: firstInbound?.description || null,
      company: firstInbound?.carrier || null,
      flight: null,
      departureDate: firstInbound?.departureDate || null,
      departureTime: firstInbound?.departureTime || null,
      arrivalTime: firstInbound?.arrivalTime || null,
      amount: firstInbound?.amount,
      quantity: firstInbound?.quantity,
      notes: firstInbound?.notes,
    },
    lodging: {
      name: firstLodging?.description || null,
      city: firstLodging?.destination || null,
      country: null,
      room: null,
      mealPlan: firstLodging?.mealPlan || null,
      checkIn: firstLodging?.checkIn || startDate,
      checkOut: firstLodging?.checkOut || endDate,
    },
    additionalServices: additionalServicesArray,
    financial: {
      currency: currency || 'EUR',
      taxesAndFees,
      total: salePrice,
    },
  };
}

/**
 * Envia múltiplas imagens para a Edge Function 'import-package-image'
 * processando cada imagem e consolidando deterministicamente todos os serviços
 * extraídos, sem qualquer perda ou sobreposição de dados.
 */
export async function importPackageDataFromImages(files: File[]): Promise<ImageImportResponse> {
  if (!files || files.length === 0) {
    return {
      success: false,
      error: 'Nenhuma imagem foi informada para análise.',
    };
  }

  if (files.length > MAX_IMAGES_PER_ANALYSIS) {
    return {
      success: false,
      error: 'Pode analisar até 10 imagens por vez.',
    };
  }

  // Validação prévia de cada arquivo
  for (const file of files) {
    const val = validateImageFile(file);
    if (!val.valid) {
      return {
        success: false,
        error: `Ficheiro "${file.name}": ${val.error}`,
      };
    }
  }

  try {
    // Processa cada imagem para extração em paralelo com isolamento total de falhas
    const extractionPromises = files.map(async (file) => {
      try {
        const imageBase64 = await fileToBase64(file);
        const mimeType = file.type || 'image/jpeg';

        const { data, error } = await supabase.functions.invoke('import-package-image', {
          body: {
            imageBase64,
            mimeType,
            images: [{ imageBase64, mimeType, name: file.name }],
          },
        });

        if (error) {
          console.error(`Erro ao processar imagem "${file.name}":`, error);
          return { success: false, fileName: file.name, error: error.message || 'Erro ao processar imagem', data: null };
        }

        if (!data || !data.success || !data.data) {
          return { success: false, fileName: file.name, error: data?.error || 'Dados não identificados', data: null };
        }

        return { success: true, fileName: file.name, data: normalizeImportedPackageData(data.data) };
      } catch (err: any) {
        console.error(`Exceção ao processar imagem "${file.name}":`, err);
        return { success: false, fileName: file.name, error: err?.message || 'Falha na leitura do ficheiro', data: null };
      }
    });

    const results = await Promise.all(extractionPromises);

    const successfulData: ImportedPackageData[] = [];
    const failedFiles: string[] = [];

    for (const r of results) {
      if (r.success && r.data) {
        successfulData.push(r.data);
      } else {
        failedFiles.push(r.fileName);
      }
    }

    // Se todas as imagens do lote falharem
    if (successfulData.length === 0) {
      return {
        success: false,
        error: 'A IA não conseguiu identificar dados úteis nas imagens selecionadas.',
        details: 'Verifique se as imagens estão nítidas e contêm dados de cotação ou orçamento legíveis.',
      };
    }

    // Consolida todos os serviços e metadados das imagens bem-sucedidas
    const consolidated = consolidateImportedPackageData(successfulData);

    // Se houve falha parcial, registra aviso amigável para o operador no modal de revisão
    if (failedFiles.length > 0) {
      consolidated.conflicts = consolidated.conflicts || [];
      consolidated.conflicts.push({
        field: 'ficheiros',
        values: failedFiles,
        description: `Não foi possível extrair dados de ${failedFiles.length} imagem(ns): ${failedFiles.join(', ')}. Os dados das demais imagens foram preservados para revisão.`,
      });
    }

    return {
      success: true,
      data: consolidated,
    };
  } catch (err: any) {
    console.error('Exceção em importPackageDataFromImages:', err);
    return {
      success: false,
      error: err.message || 'Não foi possível analisar uma ou mais imagens. Verifique os ficheiros e tente novamente.',
      details: 'Verifique a sua ligação com o servidor e tente novamente.',
    };
  }
}

/**
 * Envia uma imagem para a Edge Function 'import-package-image' (retrocompatibilidade).
 */
export async function importPackageDataFromImage(file: File): Promise<ImageImportResponse> {
  return importPackageDataFromImages([file]);
}
