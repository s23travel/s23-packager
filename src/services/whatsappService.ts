// Gerador Determinístico de Mensagens Comerciais para WhatsApp (Packager - Fase 4 / Fase 5)
// REGRA FUNDAMENTAL: Sem IA, sem APIs externas, puramente determinístico em TypeScript.
// Utiliza estritamente os dados congelados no snapshot da Quotation.
// Nunca expõe dados internos (custo, lucro, margem, fornecedor, markup, IDs).

import { Currency, Quotation, QuotationData, ServiceItem } from '../types';
import {
  calculateNightsBetweenDates,
  isLegacyPackageData,
  isTransportService,
  normalizeLegacyToNewStructure,
  resolveTransportDirection,
} from './legacyAdapterService';
import { validDate } from './flyerCommercialModel';
import { resolvePublicLocalTaxLine } from './quotationFlyerFields';

/**
 * Converte data de formato ISO (YYYY-MM-DD) para formato comercial DD/MM/YYYY
 */
export function formatDateCommercial(dateStr?: string | null): string {
  if (!dateStr || typeof dateStr !== 'string') return '';
  const trimmed = dateStr.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const [, year, month, day] = match;
    return `${day}/${month}/${year}`;
  }
  return trimmed;
}

/**
 * Formata descrição legível de passageiros com concordância gramatical precisa
 * Ex.: "2 adultos", "2 adultos e 1 criança", "2 adultos, 2 crianças e 1 bebé"
 */
export function formatPassengersText(d?: QuotationData): string {
  const p = d?.passengers;
  const adults = p?.adults ?? 0;
  const children = p?.children ?? 0;
  const infants = p?.infants ?? 0;

  const parts: string[] = [];

  if (adults > 0) {
    parts.push(adults === 1 ? '1 adulto' : `${adults} adultos`);
  }
  if (children > 0) {
    parts.push(children === 1 ? '1 criança' : `${children} crianças`);
  }
  if (infants > 0) {
    parts.push(infants === 1 ? '1 bebé' : `${infants} bebés`);
  }

  if (parts.length === 0) {
    return 'os passageiros';
  }
  if (parts.length === 1) {
    return parts[0];
  }
  if (parts.length === 2) {
    return `${parts[0]} e ${parts[1]}`;
  }
  return `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}`;
}

/**
 * Formata o valor monetário respeitando a moeda da cotação
 */
export function formatPriceText(price: number, currency: Currency): string {
  const formatted = price.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  if (currency === 'EUR') {
    return `💵 Investimento total: *${formatted}€*`;
  }
  return `💵 Investimento total: *R$ ${formatted}*`;
}

function getPackageBaseName(quotation: Quotation): string {
  if (quotation.origin_package_name?.trim()) {
    return quotation.origin_package_name.trim();
  }
  const d = quotation.data;
  if (d?.originPackageName?.trim()) {
    return d.originPackageName.trim();
  }
  if (typeof (quotation as any)?.package?.name === 'string' && (quotation as any).package.name.trim()) {
    return (quotation as any).package.name.trim();
  }
  if (typeof (d as any)?.packageName === 'string' && (d as any).packageName.trim()) {
    return (d as any).packageName.trim();
  }
  if (typeof (d as any)?.package_name === 'string' && (d as any).package_name.trim()) {
    return (d as any).package_name.trim();
  }
  return '';
}

function getClientName(quotation: Quotation): string {
  if (quotation.client_name?.trim()) {
    return quotation.client_name.trim();
  }
  const d = quotation.data;
  if (typeof (d as any)?.client_name === 'string' && (d as any).client_name.trim()) {
    return (d as any).client_name.trim();
  }
  if (typeof (d as any)?.clientName === 'string' && (d as any).clientName.trim()) {
    return (d as any).clientName.trim();
  }
  return '';
}

function getDestination(quotation: Quotation): string {
  const d = quotation.data;
  if (!d) return '';

  // 1. Destino comercial explícito no nível da cotação
  if (typeof d.destination === 'string' && d.destination.trim()) {
    return d.destination.trim();
  }

  // 2. Se for formato legado, resolve através do adapter
  if (isLegacyPackageData(d) || !Array.isArray(d.services)) {
    const normalized = normalizeLegacyToNewStructure(d);
    if (normalized.destination?.trim()) {
      return normalized.destination.trim();
    }
  }

  // 3. Destino das hospedagens nos serviços
  if (Array.isArray(d.services)) {
    const hotelWithDest = d.services.find((s) => s.type === 'accommodation' && s.destination?.trim());
    if (hotelWithDest?.destination?.trim()) {
      return hotelWithDest.destination.trim();
    }
  }

  // 4. Fallback para hospedagem legada
  const fromLodging = d.lodging?.map((l) => l?.destination?.trim()).find(Boolean);
  if (fromLodging) return fromLodging;

  if (typeof (d as any)?.city === 'string' && (d as any).city.trim()) {
    return (d as any).city.trim();
  }
  return '';
}

function getOrigin(quotation: Quotation): string {
  const d = quotation.data;
  if (!d) return '';

  // 1. Origem comercial explícita no nível da cotação
  if (typeof d.origin === 'string' && d.origin.trim()) {
    return d.origin.trim();
  }

  // 2. Se for formato legado, resolve através do adapter
  if (isLegacyPackageData(d) || !Array.isArray(d.services)) {
    const normalized = normalizeLegacyToNewStructure(d);
    if (normalized.origin?.trim()) {
      return normalized.origin.trim();
    }
  }

  return '';
}

/**
 * Constrói o título comercial da mensagem para WhatsApp.
 *
 * REGRA DEFINITIVA DE PRIORIDADE:
 * 1. Cotação vinculada a Pacote Base:
 *    "✨ Pacote S23: {Nome Comercial do Pacote Base}" (convertendo separador de rota " - " em " -> ")
 * 2. Cotação avulsa com cliente + origem + destino:
 *    "✨ {Nome do Cliente} – {Origem} → {Destino}"
 * 3. Cotação avulsa com cliente + destino:
 *    "✨ {Nome do Cliente} – {Destino/Cidade}"
 * 4. Sem nome do cliente, com origem + destino:
 *    "✨ {Origem} → {Destino}"
 * 5. Sem nome do cliente, mas com destino:
 *    "✨ {Destino/Cidade}"
 * 6. Sem destino, mas com nome do cliente:
 *    "✨ {Nome do Cliente}"
 * 7. Fallback neutro:
 *    "✨ Pacote S23"
 *
 * NUNCA utilizar informações de transporte (ida, volta, rota, cia aérea, aeroporto/IATA)
 * como título ou fallback.
 */
export function getWhatsAppTitle(quotation: Quotation): string {
  if (!quotation) return '✨ Pacote S23';

  // 1. Cotação vinculada a Pacote Base
  const packageBaseName = getPackageBaseName(quotation);
  if (packageBaseName) {
    const formattedPackageName = packageBaseName.replace(/\s+(?:[-–]|→|->)\s+/, ' -> ');
    return `✨ Pacote S23: ${formattedPackageName}`;
  }

  const clientName = getClientName(quotation);
  const destination = getDestination(quotation);
  const origin = getOrigin(quotation);

  const routeOrDest = origin && destination ? `${origin} → ${destination}` : destination;

  // 2 e 3. Cotação avulsa com cliente (+ rota ou destino)
  if (clientName && routeOrDest) {
    return `✨ ${clientName} – ${routeOrDest}`;
  }

  // 4 e 5. Sem nome do cliente (+ rota ou destino)
  if (routeOrDest) {
    return `✨ ${routeOrDest}`;
  }

  // 6. Sem destino, mas com nome do cliente
  if (clientName) {
    return `✨ ${clientName}`;
  }

  // 7. Fallback neutro
  return '✨ Pacote S23';
}

/**
 * Constrói o título comercial (compatibilidade com chamadas baseadas apenas em QuotationData)
 */
export function getPackageCommercialTitle(d?: QuotationData): string {
  if (!d) return '✨ Pacote S23';
  const mockQuotation: Partial<Quotation> = {
    data: d,
    origin_package_name: d.originPackageName,
    client_name: (d as any)?.client_name || (d as any)?.clientName || null,
  };
  return getWhatsAppTitle(mockQuotation as Quotation);
}

/**
 * Gera a mensagem comercial completa para envio no WhatsApp
 * baseando-se única e exclusivamente nos dados da cotação.
 * Suporta tanto a nova estrutura unificada `services[]` quanto dados legados via adapter.
 */
export function generateWhatsAppMessage(quotation: Quotation): string {
  if (!quotation) return '';

  const d: QuotationData = quotation.data || {};
  const currency: Currency = quotation.currency || 'EUR';

  const isLegacy = !Array.isArray(d.services);
  const hasLegacyLodging = isLegacy ? Boolean(d.lodging && d.lodging.length > 0) : true;
  const hasLegacyOutbound = isLegacy ? Boolean(d.outboundTransport && (d.outboundTransport.route || d.outboundTransport.carrier)) : true;
  const hasLegacyInbound = isLegacy ? Boolean(d.inboundTransport && (d.inboundTransport.route || d.inboundTransport.carrier)) : true;

  // Unificação de Fonte de Dados: se for legado ou não tiver services[], normaliza via adapter
  let services: ServiceItem[] = [];
  let localTaxNotes = d.localTaxNotes;
  let paymentConditions = d.paymentConditions;
  let extraServicesNotes = d.extraServicesNotes;
  let customNotes = d.customNotes;
  let transferService = d.transferService;

  if (Array.isArray(d.services) && d.services.length > 0) {
    services = d.services;
  } else if (d && (isLegacyPackageData(d) || !Array.isArray(d.services))) {
    const normalized = normalizeLegacyToNewStructure(d);
    services = normalized.services || [];
    if (!localTaxNotes && normalized.localTaxNotes) localTaxNotes = normalized.localTaxNotes;
    if (!paymentConditions && normalized.paymentConditions) paymentConditions = normalized.paymentConditions;
    if (!extraServicesNotes && normalized.extraServicesNotes) extraServicesNotes = normalized.extraServicesNotes;
    if (!customNotes && normalized.customNotes) customNotes = normalized.customNotes;
    if (!transferService && normalized.transferService) transferService = normalized.transferService;
  }

  const sections: string[] = [];

  // 1. Título do Pacote / Cotação
  const title = getWhatsAppTitle(quotation);
  sections.push(title);

  // 2. Datas da viagem (omitido se não houver datas)
  const startDate = d.dates?.startDate ? formatDateCommercial(d.dates.startDate) : '';
  const endDate = d.dates?.endDate ? formatDateCommercial(d.dates.endDate) : '';

  if (startDate && endDate) {
    sections.push(`📅 ${startDate} a ${endDate}`);
  } else if (startDate) {
    sections.push(`📅 A partir de ${startDate}`);
  }

  // 3. Bloco de Inclusões e Passageiros
  const passengersText = formatPassengersText(d);
  const inclusions: string[] = [];

  inclusions.push(`✈️ O que está incluído para ${passengersText}:`);

  // Transportes (ida / regresso / trechos intermédios) na ordem dos serviços
  const transports = isLegacy && !hasLegacyOutbound && !hasLegacyInbound
    ? []
    : services.filter((s) => isTransportService(s));
  for (const transport of transports) {
    const direction = resolveTransportDirection(transport);
    if (isLegacy) {
      if (direction === 'outbound' && !hasLegacyOutbound) continue;
      if (direction === 'inbound' && !hasLegacyInbound) continue;
    }

    const origin = transport.origin?.trim() || '';
    const destination = transport.destination?.trim() || '';
    const structuredRoute = origin && destination ? `${origin} → ${destination}` : '';
    const description = transport.description?.trim() || '';
    let routeText = structuredRoute || description;
    if (structuredRoute && description) {
      const lowerDescription = description.toLowerCase();
      const mentionsRoute =
        lowerDescription.includes(origin.toLowerCase()) && lowerDescription.includes(destination.toLowerCase());
      const hasFlightCode = /(?:^|[^A-Za-z0-9])(?:[A-Z]{2}\s?-?\s?\d{2,4}|\([A-Z]{3}\))(?:$|[^A-Za-z0-9])/.test(description);
      if (mentionsRoute) {
        // A descrição original traz rota e detalhes (ex.: número do voo); preserva-a.
        routeText = description;
      } else if (hasFlightCode) {
        routeText = `${structuredRoute} · ${description}`;
      }
    }
    if (!routeText) continue;

    let transportDesc = routeText;
    if (
      transport.carrier?.trim() &&
      !transportDesc.toLowerCase().includes(transport.carrier.toLowerCase().trim())
    ) {
      transportDesc = `${transport.carrier.trim()} ${transportDesc}`;
    }

    // Informação de bagagem presente nas notas/observação
    if (transport.notes?.trim()) {
      transportDesc += ` - ${transport.notes.trim()}`;
    }

    const ownDate = formatDateCommercial(transport.departureDate);
    const fallbackDate = direction === 'inbound' ? endDate : startDate;
    const transportDate = ownDate || fallbackDate;
    const emoji =
      direction === 'inbound' ? '🛬' : direction === 'intermediate' ? '✈️' : '🛫';

    if (transportDate) {
      inclusions.push(`${emoji} ${transportDate} – ${transportDesc}`);
    } else {
      inclusions.push(`${emoji} ${transportDesc}`);
    }

    // Horários do trecho (omitido se não informado)
    const depTime = transport.departureTime?.trim();
    const arrTime = transport.arrivalTime?.trim();
    if (depTime && arrTime) {
      inclusions.push(`⏰ Partida: ${depTime} → ${arrTime}`);
    } else if (depTime) {
      inclusions.push(`⏰ Partida: ${depTime}`);
    } else if (arrTime) {
      inclusions.push(`⏰ Chegada: ${arrTime}`);
    }
  }

  // Hospedagem (accommodation) - Suporta múltiplas hospedagens com datas próprias
  const accommodations = isLegacy && !hasLegacyLodging
    ? []
    : services.filter((s) => s.type === 'accommodation');
  for (const h of accommodations) {
    if (h.description?.trim()) {
      const parsedNotesNights = h.notes?.match(/(\d+)\s*noites?/i);
      const nightsFromNotes = parsedNotesNights ? parseInt(parsedNotesNights[1], 10) : undefined;
      const fallbackNights =
        d.dates?.durationNights ||
        (d.dates?.durationDays && d.dates.durationDays > 1 ? d.dates.durationDays - 1 : d.dates?.durationDays) ||
        calculateNightsBetweenDates(d.dates?.startDate, d.dates?.endDate) ||
        nightsFromNotes ||
        (h.quantity && h.quantity > 1 ? h.quantity : undefined);

      const validCheckIn = validDate(h.checkIn) ? h.checkIn : undefined;
      const validCheckOut = validDate(h.checkOut) ? h.checkOut : undefined;
      const hasValidRange = Boolean(validCheckIn && validCheckOut && validCheckOut > validCheckIn);
      const checkIn = validCheckIn ? formatDateCommercial(validCheckIn) : '';
      const checkOut = validCheckOut ? formatDateCommercial(validCheckOut) : '';
      const ownNights = hasValidRange
        ? calculateNightsBetweenDates(validCheckIn, validCheckOut)
        : undefined;
      const nights = hasValidRange ? ownNights : fallbackNights;
      const stayPrefix =
        hasValidRange
          ? `${checkIn} a ${checkOut}`
          : checkIn
          ? checkIn
          : checkOut
          ? `Check-out ${checkOut}`
          : startDate;
      const mealPlan = h.mealPlan?.trim();
      const hotelName = h.description.trim();

      let details: string;
      if (nights && mealPlan) {
        details = `${nights} noites em ${hotelName}, com ${mealPlan}.`;
      } else if (nights) {
        details = `${nights} noites em ${hotelName}.`;
      } else if (mealPlan) {
        details = `Alojamento em ${hotelName}, com ${mealPlan}.`;
      } else {
        details = `Alojamento em ${hotelName}.`;
      }
      inclusions.push(`🏨 ${stayPrefix ? `${stayPrefix} – ${details}` : details}`);
    }
  }

  // Transfers (transfer)
  if (transferService?.trim()) {
    inclusions.push(`🚗 ${transferService.trim()}`);
  }
  const transfers = services.filter((s) => s.type === 'transfer');
  for (const t of transfers) {
    if (t.description?.trim()) {
      if (!transferService || transferService.trim().toLowerCase() !== t.description.trim().toLowerCase()) {
        inclusions.push(`🚗 ${t.description.trim()}`);
      }
    }
  }

  // Seguro-viagem (insurance)
  const insurances = services.filter((s) => s.type === 'insurance');
  for (const ins of insurances) {
    if (ins.description?.trim()) {
      inclusions.push(`🛡️ ${ins.description.trim()}`);
    }
  }

  // Serviços adicionais (additional)
  const additionals = services.filter((s) => s.type === 'additional');
  for (const add of additionals) {
    if (add.description?.trim()) {
      inclusions.push(`🎫 ${add.description.trim()}`);
    }
  }

  // Impostos / Taxas (taxes)
  const taxes = services.filter((s) => s.type === 'taxes');
  for (const tax of taxes) {
    if (tax.description?.trim()) {
      inclusions.push(`🏛️ ${tax.description.trim()}`);
    }
  }

  // Outros custos (other)
  const others = services.filter((s) => s.type === 'other');
  for (const oth of others) {
    if (oth.description?.trim()) {
      inclusions.push(`📦 ${oth.description.trim()}`);
    }
  }

  // Item fixo: Guia Exclusivo S23 (sempre presente na lista de inclusões)
  inclusions.push('🗺 Guia Exclusivo S23');

  sections.push(inclusions.join('\n'));

  // 4. Preço de Venda do Pacote (Investimento)
  const salePrice =
    typeof d.financials?.salePrice === 'number'
      ? d.financials.salePrice
      : typeof d.financials?.priceTotal?.amount === 'number'
      ? d.financials.priceTotal.amount
      : typeof (d as any)?.salePrice === 'number'
      ? (d as any).salePrice
      : 0;

  if (salePrice > 0) {
    sections.push(formatPriceText(salePrice, currency));
  }

  // 5. Condição de Pagamento (Entrada / Parcelamento)
  if (paymentConditions?.trim()) {
    sections.push(`💳 Entrada: ${paymentConditions.trim()}`);
  }

  // 6. Observações ou Opções Comerciais
  if (customNotes?.trim()) {
    sections.push(customNotes.trim());
  }

  // 7. Taxa Local (se aplicável) — mesma política pública e limite da lâmina.
  const publicTaxLine = resolvePublicLocalTaxLine(localTaxNotes);
  if (publicTaxLine.line) {
    sections.push(publicTaxLine.line);
  }

  // 8. Serviços Extras / Opcionais (se aplicável)
  if (extraServicesNotes?.trim()) {
    sections.push(`Consulte-nos sobre serviços extra: ${extraServicesNotes.trim()}`);
  } else {
    const extraServices = d.additionalServices?.filter((s) => !s.included);
    if (extraServices && extraServices.length > 0) {
      const list = extraServices.map((s) => s.name).join(', ');
      sections.push(`Consulte-nos sobre serviços extra: ${list}`);
    }
  }

  // 9. Aviso Legal Comercial Padrão S23
  sections.push('Até a data da contratação podem ocorrer alterações sem controle da agência.');

  // Junta seções separando por quebra de linha dupla para legibilidade no WhatsApp
  return sections.join('\n\n');
}
