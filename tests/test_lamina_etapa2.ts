import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createQuotationFlyer } from '../src/services/quotationFlyerService';
import { createPackageFlyer } from '../src/services/packageFlyerService';
import { createQuotationFlyerServerModel } from '../supabase/functions/_shared/quotationFlyerModel';
import { createPackageFlyerServerModel } from '../supabase/functions/_shared/packageFlyerModel';
import { renderQuotationFlyerMarkup } from '../src/services/quotationFlyerMarkup';
import { renderPackageFlyerMarkup } from '../src/services/packageFlyerMarkup';
import { localTaxLine, notIncludedComparisonKey } from '../src/services/quotationFlyerFields';
import { normalizeImportedPackageData } from '../src/services/imageImportService';
import { generateWhatsAppMessage } from '../src/services/whatsappService';
import { ServicesDetailView } from '../src/components/common/ServicesDetailView';
import { parseRenderRequest } from '../workers/flyer-renderer/src/flyerDocument';
import type { Package, Quotation, ServiceItem } from '../src/types';

console.log('=== TESTES: LÂMINAS ETAPA 2 (COTAÇÃO E PACOTE) ===\n');

const image = {
  mimeType: 'image/png' as const,
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
};

function service(type: ServiceItem['type'], description: string, overrides: Partial<ServiceItem> = {}): ServiceItem {
  return {
    id: `${type}-${Math.random().toString(36).slice(2)}`,
    type,
    description,
    currency: 'EUR',
    amount: 0,
    quantity: 1,
    ...overrides,
  };
}

function quote(services: ServiceItem[], dataOverrides: Partial<Quotation['data']> = {}): Quotation {
  return {
    id: 'cot-etapa2',
    package_id: null,
    reference: 'COT-2026-100',
    client_name: 'Cliente Teste',
    status: 'draft',
    currency: 'EUR',
    exchange_rate: null,
    exchange_rate_date: null,
    created_at: '2026-11-11T09:30:00Z',
    updated_at: '2026-11-11T09:30:00Z',
    archived_at: null,
    data: {
      origin: 'Porto',
      destination: 'Itália',
      proposalDate: '2026-11-11',
      dates: { startDate: '2027-05-01', endDate: '2027-05-10', durationDays: 10, durationNights: 9 },
      passengers: { adults: 2, children: 0, infants: 0 },
      financials: {
        currency: 'EUR',
        components: [],
        totalCost: 900,
        salePrice: 2000,
        pricePerPerson: 1000,
        profit: 1100,
        profitPercent: 55,
        taxesAndFeesTotal: 0,
      },
      services,
      ...dataOverrides,
    },
  };
}

function pkg(services: ServiceItem[], dataOverrides: Partial<Package['data']> = {}): Package {
  return {
    id: 'pkg-etapa2',
    reference: 'PK-2026-100',
    name: 'Pacote Teste',
    status: 'draft',
    base_currency: 'EUR',
    created_at: '2026-11-01T10:00:00Z',
    updated_at: '2026-11-11T10:00:00Z',
    data: {
      origin: 'Porto',
      destination: 'Itália',
      dates: { startDate: '2027-05-01', endDate: '2027-05-10' },
      passengers: { adults: 2, children: 0, infants: 0 },
      paymentConditions: '30% de entrada e saldo antes da viagem',
      financials: {
        currency: 'EUR',
        components: [],
        totalCost: 600,
        salePrice: 1500,
        pricePerPerson: 750,
        profit: 900,
        profitPercent: 60,
        taxesAndFeesTotal: 0,
      },
      services,
      ...dataOverrides,
    },
  };
}

// 1. Cotação: 4 trechos (ida, intermédios e regresso) com dados estruturados e datas próprias.
const multiServices: ServiceItem[] = [
  service('outbound_transport', 'Voo de ida', {
    transportDirection: 'outbound', origin: 'OPO', destination: 'FCO', departureDate: '2027-05-01',
    carrier: 'TAP Air Portugal', departureTime: '08:10', arrivalTime: '12:00', notes: 'Mala 23kg',
  }),
  service('outbound_transport', 'Ligação interna', {
    transportDirection: 'intermediate', origin: 'FCO', destination: 'PSA', departureDate: '2027-05-03',
    carrier: 'ITA Airways', departureTime: '13:00', arrivalTime: '14:05', notes: 'Bagagem de mão',
  }),
  service('outbound_transport', 'Ligação interna 2', {
    transportDirection: 'intermediate', origin: 'PSA', destination: 'LIS', departureDate: '2027-05-07',
    carrier: 'TAP Air Portugal', departureTime: '09:00', arrivalTime: '10:05',
  }),
  service('inbound_transport', 'Voo de regresso', {
    transportDirection: 'inbound', origin: 'LIS', destination: 'OPO', departureDate: '2027-05-10',
    carrier: 'easyJet', departureTime: '18:40', arrivalTime: '19:45', notes: '1 mala de cabina',
  }),
  service('accommodation', 'Hotel A (4*)', {
    checkIn: '2027-05-01', checkOut: '2027-05-03', mealPlan: 'Pequeno-almoço (BB)',
  }),
  service('accommodation', 'Hotel B', {
    checkIn: '2027-05-03', checkOut: '2027-05-07', mealPlan: 'Meia-pensão (HB)',
  }),
  service('accommodation', 'Hotel C', {
    checkIn: '2027-05-07', checkOut: '2027-05-10', mealPlan: 'Tudo incluído (AI)',
  }),
];
const multiQuote = quote(multiServices, {
  localTaxNotes: '3,30€ por pessoa/noite',
  notIncluded: ['Bagagem despachada', 'Seguro facultativo'],
});
const multiResult = createQuotationFlyer(multiQuote);
assert.equal(multiResult.errors.length, 0, multiResult.errors.join(' | '));
assert.ok(multiResult.model);
const multiModel = multiResult.model!;
assert.equal(multiModel.origin, 'Porto', 'barra de rota mantém origem configurada');
assert.equal(multiModel.destination, 'Itália', 'barra de rota mantém destino configurado');
assert.equal(multiModel.transport?.length, 4);
assert.deepEqual(multiModel.transport!.map(leg => leg.direction), ['outbound', 'intermediate', 'intermediate', 'inbound']);
assert.deepEqual(multiModel.transport!.map(leg => leg.route), ['OPO — FCO', 'FCO — PSA', 'PSA — LIS', 'LIS — OPO']);
assert.deepEqual(multiModel.transport!.map(leg => leg.date), ['01/05/2027', '03/05/2027', '07/05/2027', '10/05/2027']);
assert.deepEqual(multiModel.transport!.map(leg => leg.carrier), ['TAP Air Portugal', 'ITA Airways', 'TAP Air Portugal', 'easyJet']);
assert.equal(multiModel.transport![0].baggage, 'Mala 23kg');
assert.equal(multiModel.transport![1].baggage, 'Bagagem de mão');
assert.equal(multiModel.transport![3].baggage, '1 mala de cabina');
assert.equal(multiModel.transport![0].fareLabel, 'Tarifa para 2 adultos');
assert.equal(multiModel.lodging?.length, 3);
assert.deepEqual(multiModel.lodging!.map(stay => stay.name), ['Hotel A', 'Hotel B', 'Hotel C']);
assert.deepEqual(multiModel.lodging!.map(stay => stay.dateRange), [
  '01 MAI — 03 MAI 2027', '03 MAI — 07 MAI 2027', '07 MAI — 10 MAI 2027',
]);
assert.deepEqual(multiModel.lodging!.map(stay => stay.nights), ['2 noites', '4 noites', '3 noites']);
assert.deepEqual(multiModel.lodging!.map(stay => stay.mealPlan), ['pequeno-almoço', 'meia-pensão', 'tudo incluído']);
assert.equal(multiModel.included.filter(item => item.kind === 'air').length, 1, 'incluído continua resumido por categoria');
assert.equal(multiModel.included[0].label, 'Aéreo');
assert.deepEqual(multiModel.notIncluded, [
  'Bagagem despachada', 'Seguro facultativo', 'Taxa local: 3,30€ por pessoa/noite',
]);
assert.equal('localTaxNotes' in multiModel, false, 'texto original não vira campo do modelo');
console.log('✅ Cotação: 4 trechos + 3 estadias, rota e incluído resumido');

const multiHtml = renderQuotationFlyerMarkup(multiModel, 'logo.png');
for (const text of [
  'Ida · 01/05/2027', 'Trecho intermédio · 03/05/2027', 'Trecho intermédio · 07/05/2027',
  'Regresso · 10/05/2027', 'OPO — FCO', 'FCO — PSA', 'PSA — LIS', 'LIS — OPO',
  'TAP Air Portugal', 'ITA Airways', 'easyJet', 'Mala 23kg', 'Bagagem de mão',
  'Hotel A', 'Hotel B', 'Hotel C', '2 noites', '4 noites', '3 noites',
  'pequeno-almoço', 'meia-pensão', 'tudo incluído', 'Taxa local: 3,30€ por pessoa/noite',
]) {
  assert.ok(multiHtml.includes(text), `lâmina deve conter "${text}"`);
}
assert.equal((multiHtml.match(/class="quotation-flyer__leg"/g) || []).length, 4);
assert.equal((multiHtml.match(/class="quotation-flyer__stay"/g) || []).length, 3);
assert.match(multiHtml, /quotation-flyer--dense/);
assert.match(multiHtml, /quotation-flyer--tight/, 'muito conteúdo ativa a compressão extra');
assert.doesNotMatch(multiHtml, /Serviço de (?:ida|regresso) não informado|verifique o transporte/i, 'avisos nunca entram na lâmina');
assert.ok(parseRenderRequest({ template: 'quotation', model: multiModel, image }), 'modelo com múltiplos trechos/estadias passa no renderer');
console.log('✅ Markup da cotação com 4 trechos, 3 hotéis e listas');

const multiServer = createQuotationFlyerServerModel(multiQuote, 'Uma viagem entre cidades e mar');
assert.equal(multiServer.errors.length, 0);
assert.deepEqual(multiServer.model, { ...multiModel, subtitle: 'Uma viagem entre cidades e mar' });
console.log('✅ Paridade do modelo de cotação browser/servidor');

// 2. Open-jaw e legado sem datas próprias: datas globais por sentido; single hotel mantém período global.
const openJaw = createQuotationFlyer(quote([
  service('outbound_transport', 'Voo de ida Porto (OPO) para Roma (FCO)'),
  service('inbound_transport', 'Voo de regresso Pisa (PSA) para Porto (OPO)'),
  service('accommodation', 'Ibis Roma', { mealPlan: 'Pequeno-almoço (BB)' }),
]));
assert.ok(openJaw.model);
assert.deepEqual(openJaw.model!.transport!.map(leg => leg.route), ['OPO — FCO', 'PSA — OPO']);
assert.deepEqual(openJaw.model!.transport!.map(leg => leg.carrier), ['Voo', 'Voo'], 'companhia em falta usa "Voo"');
assert.deepEqual(openJaw.model!.transport!.map(leg => leg.date), ['01/05/2027', '10/05/2027']);
assert.equal(openJaw.model!.lodging?.[0].dateRange, '01 MAI — 10 MAI 2027');
assert.equal(openJaw.model!.lodging?.[0].nights, '9 noites');
assert.ok(!openJaw.warnings.some(warning => /ida não informado|regresso não informado/i.test(warning)));
console.log('✅ Open-jaw e fallback global em 1 hotel + 2 trechos');

// 3. Extração de rota: códigos entre parênteses (>2), seta e campos estruturados prioritários.
const routeCodes = createQuotationFlyer(quote([
  service('outbound_transport', 'Circuito (LIS) para (MAD) e (BCN)', { carrier: 'Ibéria' }),
  service('accommodation', 'Hotel Madrid', { mealPlan: 'Pequeno-almoço (BB)' }),
]));
assert.equal(routeCodes.model?.transport?.[0].route, 'LIS — MAD — BCN', 'não limita aos dois primeiros códigos');
assert.equal(routeCodes.model?.transport?.[0].carrier, 'Ibéria');

const arrowRoute = createQuotationFlyer(quote([
  service('outbound_transport', 'Porto → Funchal', { origin: 'OPO', destination: 'FNC' }),
  service('accommodation', 'Hotel Funchal', { mealPlan: 'Pequeno-almoço (BB)' }),
]));
assert.equal(arrowRoute.model?.transport?.[0].route, 'OPO — FNC', 'campos estruturados têm prioridade');

const routeWithMore = createQuotationFlyer(quote([
  service('outbound_transport', 'Voo especial', { origin: 'LIS', destination: 'CDG' }),
  service('accommodation', 'Hotel Paris', { mealPlan: 'Pequeno-almoço (BB)' }),
]));
assert.equal(routeWithMore.model?.transport?.[0].route, 'LIS — CDG');
console.log('✅ Extração de rota e companhia');

// 4. Multi-hotel antigo sem datas próprias: sem período/noites inventados; multi-trecho sem repetir período global.
const legacyMultiHotel = createQuotationFlyer(quote([
  service('outbound_transport', 'Voo de ida Porto (OPO) para Paris (ORY)'),
  service('inbound_transport', 'Voo de volta Paris (ORY) para Porto (OPO)'),
  service('accommodation', 'Hotel A', { mealPlan: 'Pequeno-almoço (BB)' }),
  service('accommodation', 'Hotel B', { mealPlan: 'Meia-pensão (HB)' }),
]));
assert.ok(legacyMultiHotel.model);
assert.equal(legacyMultiHotel.model!.lodging?.length, 2);
for (const stay of legacyMultiHotel.model!.lodging!) {
  assert.equal(stay.dateRange, undefined, 'multi-hotel antigo não repete o período global');
  assert.equal(stay.nights, undefined, 'multi-hotel antigo não inventa noites');
}
assert.equal(legacyMultiHotel.model!.lodging![0].mealPlan, 'pequeno-almoço');
assert.equal(legacyMultiHotel.model!.transport?.[0].date, '01/05/2027', 'par clássico ida/regresso mantém fallback');
const legacyMultiHtml = renderQuotationFlyerMarkup(legacyMultiHotel.model!, 'logo.png');
assert.doesNotMatch(legacyMultiHtml, /noites/, 'não imprime noites inventadas');
assert.match(legacyMultiHtml, /Hotel A/);
assert.match(legacyMultiHtml, /Hotel B/);
assert.match(legacyMultiHtml, /01 MAI — 10 MAI 2027/, 'barra de datas continua com o período global');

const legacyThreeLegs = createQuotationFlyer(quote([
  service('outbound_transport', 'Voo de ida Porto (OPO) para Roma (FCO)'),
  service('outbound_transport', 'Ligação Roma (FCO) para Pisa (PSA)', { transportDirection: 'intermediate' }),
  service('inbound_transport', 'Voo de regresso Pisa (PSA) para Porto (OPO)'),
  service('accommodation', 'Hotel Roma', { mealPlan: 'Pequeno-almoço (BB)' }),
]));
assert.ok(legacyThreeLegs.model);
assert.deepEqual(legacyThreeLegs.model!.transport!.map(leg => leg.date), [undefined, undefined, undefined]);
const threeLegHtml = renderQuotationFlyerMarkup(legacyThreeLegs.model!, 'logo.png');
assert.match(threeLegHtml, /<p class="quotation-flyer__leg-label">Ida<\/p>/);
assert.match(threeLegHtml, /<p class="quotation-flyer__leg-label">Trecho intermédio<\/p>/);
assert.match(threeLegHtml, /<p class="quotation-flyer__leg-label">Regresso<\/p>/);
console.log('✅ Legado multi-hotel e multi-trecho sem datas próprias');

// 5. Avisos de ida/regresso continuam no modelo, inclusive legado com tudo Ida, e nunca na lâmina.
const onlyOutbound = createQuotationFlyer(quote([
  service('outbound_transport', 'Voo de ida'),
  service('accommodation', 'Hotel', { mealPlan: 'Pequeno-almoço (BB)' }),
]));
assert.equal(onlyOutbound.model?.transport?.length, 1);
assert.ok(onlyOutbound.warnings.some(warning => /regresso/i.test(warning)), 'falta de regresso gera aviso');

const legacyAllOutbound = createQuotationFlyer(quote([
  service('outbound_transport', 'Voo 1 Porto (OPO) para Lisboa (LIS)'),
  service('outbound_transport', 'Voo 2 Lisboa (LIS) para Roma (FCO)'),
  service('accommodation', 'Hotel Roma', { mealPlan: 'Pequeno-almoço (BB)' }),
]));
assert.ok(legacyAllOutbound.warnings.some(warning => /regresso/i.test(warning)), 'legado todo Ida avisa falta de regresso');
assert.equal(legacyAllOutbound.model?.transport?.length, 2);
assert.ok(legacyAllOutbound.model!.transport!.every(leg => leg.direction === 'outbound'));
assert.ok(legacyAllOutbound.model!.transport!.every(leg => leg.date === undefined), 'múltiplos trechos antigos sem datas próprias não repetem o período global');
const noWarningInSheet = renderQuotationFlyerMarkup(legacyAllOutbound.model!, 'logo.png');
assert.doesNotMatch(noWarningInSheet, /regresso informado|verifique o transporte/i);

const onlyIntermediate = createQuotationFlyer(quote([
  service('outbound_transport', 'Ligação', { transportDirection: 'intermediate' }),
  service('accommodation', 'Hotel', { mealPlan: 'Pequeno-almoço (BB)' }),
]));
assert.ok(onlyIntermediate.warnings.some(warning => /ida/i.test(warning)));
assert.ok(onlyIntermediate.warnings.some(warning => /regresso/i.test(warning)));

const singleInbound = createQuotationFlyer(quote([
  service('inbound_transport', 'Voo de regresso Paris (ORY) para Porto (OPO)'),
  service('accommodation', 'Hotel', { mealPlan: 'Pequeno-almoço (BB)' }),
]));
assert.equal(singleInbound.model?.transport?.[0].date, '10/05/2027', 'regresso único usa a data final');
assert.ok(singleInbound.warnings.some(warning => /ida/i.test(warning)));
console.log('✅ Avisos de ida/regresso e fallback de sentido');

// 6. Taxa local: prefixo, dedupe normalizado, fora do limite de 3 manuais e texto preservado.
assert.equal(localTaxLine(' 3,30€ por pessoa/noite '), 'Taxa local: 3,30€ por pessoa/noite');
assert.equal(localTaxLine('Taxa local 3,30€'), 'Taxa local 3,30€');
assert.equal(localTaxLine('taxa local: 3,30€'), 'taxa local: 3,30€');
assert.equal(localTaxLine('   '), undefined);
assert.equal(notIncludedComparisonKey('Taxa  local: 3,30€'), 'taxa local: 3,30€');

const taxQuote = quote([service('accommodation', 'Hotel', { mealPlan: 'Pequeno-almoço (BB)' })], {
  notIncluded: ['Linha 1', 'Linha 2', 'Linha 3', 'Linha 4 não cabe'],
  localTaxNotes: '  3,30€ por pessoa/noite  ',
});
const taxSnapshot = JSON.stringify(taxQuote.data);
const taxResult = createQuotationFlyer(taxQuote);
assert.deepEqual(taxResult.model?.notIncluded, [
  'Linha 1', 'Linha 2', 'Linha 3', 'Taxa local: 3,30€ por pessoa/noite',
], '3 manuais + linha automática fora do limite');
assert.equal(JSON.stringify(taxQuote.data), taxSnapshot, 'texto guardado em localTaxNotes não muda');

const dedupeQuote = quote([service('accommodation', 'Hotel', { mealPlan: 'Pequeno-almoço (BB)' })], {
  notIncluded: ['Bagagem despachada', 'TAXA LOCAL:  3,30€ POR PESSOA/NOITE'],
  localTaxNotes: '3,30€ por pessoa/noite',
});
assert.deepEqual(dedupeQuote && createQuotationFlyer(dedupeQuote).model?.notIncluded, [
  'Bagagem despachada', 'TAXA LOCAL: 3,30€ POR PESSOA/NOITE',
], 'comparação normalizada evita duplicar a taxa local');

const noTax = createQuotationFlyer(quote([service('accommodation', 'Hotel', { mealPlan: 'Pequeno-almoço (BB)' })], {
  notIncluded: ['Bagagem despachada'],
  localTaxNotes: '   ',
}));
assert.deepEqual(noTax.model?.notIncluded, ['Bagagem despachada']);
console.log('✅ Taxa local na cotação');

// 7. Pacote: um item por hotel (nome primeiro, regime só se couber) e um por trecho.
const packageServices: ServiceItem[] = [
  service('outbound_transport', 'Voo de ida', { origin: 'OPO', destination: 'FCO', carrier: 'TAP' }),
  service('outbound_transport', 'Comboio regional', { transportDirection: 'intermediate', origin: 'FCO', destination: 'PSA' }),
  service('inbound_transport', 'Voo de regresso Paris (ORY) para Porto (OPO)'),
  service('accommodation', 'Hotel A', { mealPlan: 'Pequeno-almoço (BB)' }),
  service('accommodation', 'Hotel B', { mealPlan: 'Meia-pensão (HB)' }),
  service('accommodation', 'Grande Hotel da Riviera Portuguesa', { mealPlan: 'Pequeno-almoço (BB)' }),
  service('accommodation', 'Hotel Boutique Maravilhoso da Costa Atlântica', { mealPlan: 'Pequeno-almoço (BB)' }),
  service('accommodation', 'Hotel interno', { mealPlan: 'Pequeno-almoço (BB)' }),
  service('outbound_transport', 'Voo direto'),
];
const packageResult = createPackageFlyer(pkg(packageServices, {
  notIncluded: ['Bagagem despachada', 'Seguro facultativo', 'Refeições'],
  localTaxNotes: 'Taxa local 3,30€ por pessoa/noite',
}));
assert.equal(packageResult.errors.length, 0, packageResult.errors.join(' | '));
assert.ok(packageResult.model);
const packageModel = packageResult.model!;
assert.deepEqual(packageModel.items, [
  { kind: 'air', label: 'Aéreo OPO→FCO' },
  { kind: 'transport', label: 'Transporte FCO→PSA' },
  { kind: 'air', label: 'Aéreo ORY→OPO' },
  { kind: 'accommodation', label: 'Hotel A com pequeno-almoço' },
  { kind: 'accommodation', label: 'Hotel B com meia-pensão' },
  { kind: 'accommodation', label: 'Grande Hotel da Riviera Portuguesa' },
  { kind: 'accommodation', label: 'Hotel Boutique Maravilhoso da Costa Atl…' },
  { kind: 'accommodation', label: 'Alojamento com pequeno-almoço' },
  { kind: 'air', label: 'Aéreo' },
]);
assert.ok(packageModel.items.every(item => item.label.length <= 40));
assert.ok(packageResult.warnings.some(warning => /nome do alojamento omitido/i.test(warning)));
assert.ok(packageResult.warnings.some(warning => /nome do alojamento reduzido/i.test(warning)));
assert.deepEqual(packageModel.notIncluded, [
  'Bagagem despachada', 'Seguro facultativo', 'Refeições', 'Taxa local 3,30€ por pessoa/noite',
], 'linha automática não duplica prefixo quando o texto já começa por Taxa local');
assert.equal(packageModel.notIncluded.length, 4);
assert.equal('localTaxNotes' in packageModel, false);
console.log('✅ Pacote: múltiplos hotéis/trechos, limite 40 e taxa local');

const packageHtml = renderPackageFlyerMarkup(packageModel, 'logo.png');
for (const line of [
  'Aéreo OPO→FCO', 'Transporte FCO→PSA', 'Aéreo ORY→OPO',
  'Hotel A com pequeno-almoço', 'Hotel B com meia-pensão', 'Grande Hotel da Riviera Portuguesa',
  'Hotel Boutique Maravilhoso da Costa Atl…', 'Não incluído',
  'Bagagem despachada', 'Seguro facultativo', 'Refeições', 'Taxa local 3,30€ por pessoa/noite',
]) {
  assert.ok(packageHtml.includes(line), `lâmina de pacote deve conter "${line}"`);
}
assert.equal((packageHtml.match(/<li>/g) || []).length, 9 + 4, 'todos os itens e não incluídos são renderizados');
assert.match(packageHtml, /package-flyer__not-included/);
assert.match(packageHtml, /package-flyer__footer/);
console.log('✅ Markup do pacote com itens e bloco Não incluído');

// 8. Pacote com 4 trechos + 3 hotéis + extras dentro do limite de 12 e modo apertado.
const twelveServices: ServiceItem[] = [
  service('outbound_transport', 'Voo 1', { origin: 'OPO', destination: 'LIS' }),
  service('outbound_transport', 'Voo 2', { origin: 'LIS', destination: 'FCO' }),
  service('outbound_transport', 'Voo 3', { origin: 'FCO', destination: 'PSA' }),
  service('inbound_transport', 'Voo 4', { origin: 'PSA', destination: 'OPO' }),
  service('accommodation', 'Hotel A', { mealPlan: 'Pequeno-almoço (BB)' }),
  service('accommodation', 'Hotel B', { mealPlan: 'Meia-pensão (HB)' }),
  service('accommodation', 'Hotel C', { mealPlan: 'Tudo incluído (AI)' }),
  ...[1, 2, 3, 4, 5].map(n => service('additional', `Passeio turístico ${n}`)),
];
const twelveResult = createPackageFlyer(pkg(twelveServices));
assert.ok(twelveResult.model);
assert.equal(twelveResult.model!.items.length, 12);
assert.ok(!twelveResult.warnings.some(warning => /comporta 12 serviços/i.test(warning)));
const twelveHtml = renderPackageFlyerMarkup(twelveResult.model!, 'logo.png');
assert.match(twelveHtml, /package-flyer--compact/);
assert.match(twelveHtml, /package-flyer--tight/);
for (const item of twelveResult.model!.items) {
  assert.ok(twelveHtml.includes(item.label), `item não pode sumir: ${item.label}`);
}
console.log('✅ Pacote com 12 itens compactado sem perder conteúdo');

// 9. Escape do bloco Não incluído e ausência de bloco quando vazio.
const escapingPkg = pkg([service('accommodation', 'Hotel Seguro', { mealPlan: 'Pequeno-almoço (BB)' })], {
  notIncluded: ['<b>taxa</b>'],
  localTaxNotes: '3€ & taxas',
});
const escapingHtml = renderPackageFlyerMarkup(createPackageFlyer(escapingPkg).model!, 'logo.png');
assert.match(escapingHtml, /&lt;b&gt;taxa&lt;\/b&gt;/);
assert.match(escapingHtml, /Taxa local: 3€ &amp; taxas/);
assert.doesNotMatch(escapingHtml, /<b>taxa<\/b>/);
const emptyNotIncluded = renderPackageFlyerMarkup(createPackageFlyer(pkg([
  service('accommodation', 'Hotel', { mealPlan: 'Pequeno-almoço (BB)' }),
])).model!, 'logo.png');
assert.doesNotMatch(emptyNotIncluded, /package-flyer__not-included/, 'sem linhas, bloco é omitido');
console.log('✅ Escape e bloco condicional do Não incluído');

// 10. Paridade pacote browser/servidor/renderer.
const packageSubtitle = 'Uma viagem entre cidades e mar';
const packageServer = createPackageFlyerServerModel(
  { base_currency: escapingPkg.base_currency, data: escapingPkg.data, updated_at: escapingPkg.updated_at, created_at: escapingPkg.created_at },
  packageSubtitle,
);
assert.equal(packageServer.errors.length, 0);
assert.deepEqual(packageServer.model, { ...createPackageFlyer(escapingPkg).model!, subtitle: packageSubtitle });
assert.ok(parseRenderRequest({ template: 'package', model: packageServer.model, image }));
const multiPackageServer = createPackageFlyerServerModel(
  { base_currency: pkg(twelveServices).base_currency, data: pkg(twelveServices).data, updated_at: '2026-11-11T10:00:00Z', created_at: '2026-11-01T10:00:00Z' },
  packageSubtitle,
);
assert.ok(parseRenderRequest({ template: 'package', model: multiPackageServer.model, image }), 'modelo com 12 itens passa no renderer');
console.log('✅ Paridade do modelo de pacote browser/servidor/renderer');

// 11. Revisão final: texto operacional/interno em rota/companhia não vaza.
const unsafeRouteQuote = createQuotationFlyer(quote([
  service('outbound_transport', 'Voo de ida', {
    origin: 'OPO', destination: 'Fornecedor oculto', carrier: 'TAP +351 960 153 290',
    departureDate: '2027-05-01', notes: 'Contacto +351 960 153 290',
  }),
  service('inbound_transport', 'Voo de regresso Porto -> Funchal (Customizado na Quotation)', {
    departureDate: '2027-05-10',
  }),
  service('accommodation', 'Hotel', { mealPlan: 'Pequeno-almoço (BB)' }),
]));
assert.ok(unsafeRouteQuote.model);
const [unsafeOut, unsafeIn] = unsafeRouteQuote.model!.transport!;
assert.equal(unsafeOut.route, 'Porto — Itália', 'rota inválida cai na origem—destino configurada');
assert.equal(unsafeOut.carrier, 'Voo', 'companhia com contacto cai em "Voo"');
assert.equal(unsafeOut.baggage, undefined, 'bagagem com contacto é omitida');
assert.ok(unsafeRouteQuote.warnings.some(warning => /Rota do transporte omitida/i.test(warning)));
assert.ok(unsafeRouteQuote.warnings.some(warning => /Companhia do transporte omitida/i.test(warning)));
assert.equal(unsafeIn.route, 'Porto — Funchal', 'anotação interna entre parênteses não entra na rota');
assert.equal(JSON.stringify(unsafeRouteQuote.model).includes('Fornecedor oculto'), false);
assert.equal(JSON.stringify(unsafeRouteQuote.model).includes('Customizado'), false);
assert.equal(JSON.stringify(unsafeRouteQuote.model).includes('960 153 290'), false);

const priceRouteQuote = createQuotationFlyer(quote([
  service('outbound_transport', 'Voo de ida', { origin: 'OPO', destination: 'Paris € 300', carrier: 'Custo 10%' }),
  service('accommodation', 'Hotel', { mealPlan: 'Pequeno-almoço (BB)' }),
]));
assert.equal(priceRouteQuote.model?.transport?.[0].route, 'Porto — Itália');
assert.equal(priceRouteQuote.model?.transport?.[0].carrier, 'Voo');
assert.ok(priceRouteQuote.warnings.some(warning => /Rota do transporte omitida/i.test(warning)));
assert.ok(priceRouteQuote.warnings.some(warning => /Companhia do transporte omitida/i.test(warning)));
console.log('✅ Revisão final: filtro público de rota e companhia');

// 12. Taxa local: filtro de conteúdo interno, truncagem explícita e dedupe após truncagem.
const internalTaxQuote = createQuotationFlyer(quote(
  [service('accommodation', 'Hotel', { mealPlan: 'Pequeno-almoço (BB)' })],
  { notIncluded: [], localTaxNotes: 'Taxa local de fornecedor secreto' },
));
assert.equal(internalTaxQuote.model?.notIncluded.length, 0, 'taxa com termo interno é omitida');
assert.ok(internalTaxQuote.warnings.some(warning => /Taxa local omitida/i.test(warning)));
const internalTaxPackage = createPackageFlyer(pkg(
  [service('accommodation', 'Hotel', { mealPlan: 'Pequeno-almoço (BB)' })],
  { notIncluded: [], localTaxNotes: 'Taxa local com custo interno' },
));
assert.deepEqual(internalTaxPackage.model?.notIncluded, []);
assert.ok(internalTaxPackage.warnings.some(warning => /Taxa local omitida/i.test(warning)));

const longTaxQuote = createQuotationFlyer(quote(
  [service('accommodation', 'Hotel', { mealPlan: 'Pequeno-almoço (BB)' })],
  { notIncluded: [], localTaxNotes: 'x'.repeat(150) },
));
assert.equal(longTaxQuote.model?.notIncluded.length, 1);
assert.equal(longTaxQuote.model?.notIncluded[0].length, 100, 'truncagem explícita no limite da linha');
assert.ok(longTaxQuote.warnings.some(warning => /Taxa local reduzida/i.test(warning)));
const dedupeAfterTruncate = createQuotationFlyer(quote(
  [service('accommodation', 'Hotel', { mealPlan: 'Pequeno-almoço (BB)' })],
  { notIncluded: ['Taxa local: ' + 'x'.repeat(89)], localTaxNotes: 'x'.repeat(150) },
));
assert.equal(dedupeAfterTruncate.model?.notIncluded.length, 1, 'dedupe acontece depois da truncagem');
const whatsappLongTax = generateWhatsAppMessage(quote(
  [],
  { notIncluded: [], localTaxNotes: 'x'.repeat(150) },
));
const whatsappTaxLine = whatsappLongTax.split('\n\n').find(section => section.startsWith('Taxa local:'));
assert.ok(whatsappTaxLine, 'linha pública da taxa local presente no WhatsApp');
assert.equal(whatsappTaxLine.length, 100, 'WhatsApp aplica o mesmo limite público da lâmina');
assert.equal(whatsappTaxLine.includes('x'.repeat(101)), false);
console.log('✅ Revisão final: taxa local filtrada, limitada e deduplicada');

// 13. Pacote: transporte com campos estruturados e descrição vazia não é omitido; sem dados avisa.
const structuredOnlyPackage = createPackageFlyer(pkg([
  service('outbound_transport', '', {
    origin: 'OPO', destination: 'FCO', carrier: 'TAP', departureDate: '2027-05-01',
  }),
  service('inbound_transport', '', { origin: 'FCO', destination: 'OPO', carrier: 'easyJet' }),
  service('outbound_transport', '', {}),
  service('accommodation', 'Hotel A', { mealPlan: 'Pequeno-almoço (BB)' }),
]));
assert.ok(structuredOnlyPackage.model, structuredOnlyPackage.errors.join(' | '));
assert.deepEqual(structuredOnlyPackage.model?.items.map(item => item.label), [
  'Aéreo OPO→FCO',
  'Aéreo FCO→OPO',
  'Hotel A com pequeno-almoço',
]);
assert.ok(structuredOnlyPackage.warnings.some(warning => /Transporte sem dados suficientes/i.test(warning)));
console.log('✅ Revisão final: transporte estruturado sem descrição no pacote');

// 14. Importação por IA: novos campos no schema/prompt e no mapeamento direto/legado.
const aiPrompt = fs.readFileSync(path.resolve('supabase/functions/import-package-image/index.ts'), 'utf8');
for (const field of ['transportDirection', 'departureDate', 'origin', 'checkIn', 'checkOut']) {
  assert.ok(aiPrompt.includes(`"${field}"`), `prompt deve mostrar ${field}`);
}
const importedDirect = normalizeImportedPackageData({
  services: [
    {
      type: 'outbound_transport', description: 'Voo OPO → FCO TP 123', carrier: 'TAP',
      transportDirection: 'intermediate', departureDate: '2027-05-03', origin: 'OPO', destination: 'FCO',
      departureTime: '08:00', arrivalTime: '10:00', amount: 100,
    },
    {
      type: 'accommodation', description: 'Hotel A', destination: 'FCO',
      checkIn: '2027-05-03', checkOut: '2027-05-07', mealPlan: 'Pequeno-almoço (BB)', amount: 500,
    },
  ],
});
assert.equal(importedDirect.services[0].transportDirection, 'intermediate');
assert.equal(importedDirect.services[0].departureDate, '2027-05-03');
assert.equal(importedDirect.services[0].origin, 'OPO');
assert.equal(importedDirect.services[0].destination, 'FCO');
assert.equal(importedDirect.services[0].carrier, 'TAP');
assert.equal(importedDirect.services[1].checkIn, '2027-05-03');
assert.equal(importedDirect.services[1].checkOut, '2027-05-07');
const importedLegacy = normalizeImportedPackageData({
  outbound: {
    route: 'OPO → FCO', company: 'TAP', flight: 'TP 123', transportDirection: 'intermediate',
    departureDate: '2027-05-03', origin: 'OPO', destination: 'FCO',
  },
  inbound: { route: 'FCO → OPO', company: 'easyJet', departureDate: '2027-05-10', origin: 'FCO', destination: 'OPO' },
  lodging: { name: 'Hotel A', city: 'FCO', checkIn: '2027-05-03', checkOut: '2027-05-07' },
});
const legacyOut = importedLegacy.services.find(item => item.type === 'outbound_transport')!;
const legacyIn = importedLegacy.services.find(item => item.type === 'inbound_transport')!;
const legacyHotel = importedLegacy.services.find(item => item.type === 'accommodation')!;
assert.equal(legacyOut.transportDirection, 'intermediate');
assert.equal(legacyOut.departureDate, '2027-05-03');
assert.equal(legacyOut.origin, 'OPO');
assert.equal(legacyOut.destination, 'FCO');
assert.equal(legacyIn.departureDate, '2027-05-10');
assert.equal(legacyHotel.checkIn, '2027-05-03');
assert.equal(legacyHotel.checkOut, '2027-05-07');
console.log('✅ Revisão final: schema/prompt e mapeamento da importação por IA');

// 15. WhatsApp: check-in parcial/datas inválidas mantêm prefixo; rota preserva detalhes.
const partialStayQuote = quote([
  service('accommodation', 'Hotel Só Check-in', { mealPlan: 'Pequeno-almoço (BB)', checkIn: '2027-05-01' }),
  service('accommodation', 'Hotel Datas Invertidas', { mealPlan: 'Pequeno-almoço (BB)', checkIn: '2027-05-05', checkOut: '2027-05-03' }),
  service('accommodation', 'Hotel Datas Iguais', { mealPlan: 'Pequeno-almoço (BB)', checkIn: '2027-05-02', checkOut: '2027-05-02' }),
]);
const partialStayMessage = generateWhatsAppMessage(partialStayQuote);
assert.ok(partialStayMessage.includes('🏨 01/05/2027 – '), 'check-in isolado mantém o prefixo');
assert.ok(partialStayMessage.includes('🏨 05/05/2027 – '), 'check-out inválido/anterior usa o check-in válido como prefixo');
assert.ok(partialStayMessage.includes('🏨 02/05/2027 – '), 'datas iguais não perdem o prefixo');
assert.ok(!partialStayMessage.includes('05/05/2027 a 03/05/2027'), 'intervalo invertido não é impresso');

const detailedTransportQuote = quote([
  service('outbound_transport', 'Voo de ida Porto (OPO) para Paris (ORY) TP 1234', {
    origin: 'OPO', destination: 'ORY', carrier: 'TAP', departureDate: '2027-05-01',
  }),
  service('inbound_transport', 'TP 4321', {
    origin: 'ORY', destination: 'OPO', carrier: 'TAP', departureDate: '2027-05-10',
  }),
]);
const detailedTransportMessage = generateWhatsAppMessage(detailedTransportQuote);
assert.ok(detailedTransportMessage.includes('Voo de ida Porto (OPO) para Paris (ORY) TP 1234'), 'descrição original com rota e voo é preservada');
assert.ok(detailedTransportMessage.includes('ORY → OPO · TP 4321'), 'detalhe da descrição é acrescentado à rota estruturada');
console.log('✅ Revisão final: WhatsApp com datas de hotel e detalhes de transporte');

// 16. Limites e overflow: modelos locais/servidor bloqueiam acima do que cabe; renderer alinha.
const fiveLegs = quote([
  ...Array.from({ length: 5 }, (_, index) => service('outbound_transport', `Voo ${index + 1}`, {
    transportDirection: index === 4 ? 'inbound' : 'outbound', origin: `X${index}`, destination: `Y${index}`,
  })),
  service('accommodation', 'Hotel', { mealPlan: 'Pequeno-almoço (BB)' }),
]);
const fiveLegsResult = createQuotationFlyer(fiveLegs);
assert.equal(fiveLegsResult.model, null);
assert.ok(fiveLegsResult.errors.some(error => /4 trechos|aceita até 4/i.test(error)));
assert.equal(createQuotationFlyerServerModel(fiveLegs, 'Uma viagem longa demais').model, null);

const fiveStays = quote([
  ...Array.from({ length: 5 }, (_, index) => service('accommodation', `Hotel ${index + 1}`, {
    mealPlan: 'Pequeno-almoço (BB)',
  })),
]);
const fiveStaysResult = createQuotationFlyer(fiveStays);
assert.equal(fiveStaysResult.model, null);
assert.ok(fiveStaysResult.errors.some(error => /4 estadias|aceita até 4/i.test(error)));

const boundaryServices: ServiceItem[] = [
  service('outbound_transport', 'Voo 1', { origin: 'OPO', destination: 'LIS' }),
  service('outbound_transport', 'Voo 2', { origin: 'LIS', destination: 'FCO' }),
  service('outbound_transport', 'Voo 3', { origin: 'FCO', destination: 'PSA' }),
  service('inbound_transport', 'Voo 4', { origin: 'PSA', destination: 'OPO' }),
  service('accommodation', 'Hotel A', { mealPlan: 'Pequeno-almoço (BB)' }),
  service('accommodation', 'Hotel B', { mealPlan: 'Meia-pensão (HB)' }),
  service('accommodation', 'Hotel C', { mealPlan: 'Tudo incluído (AI)' }),
  service('accommodation', 'Hotel D', { mealPlan: 'Pensão completa (FB)' }),
];
const boundaryQuote = quote(boundaryServices, {
  notIncluded: ['Linha 1', 'Linha 2', 'Linha 3'],
  localTaxNotes: '3,30€ por pessoa/noite',
});
const boundaryResult = createQuotationFlyer(boundaryQuote);
assert.ok(boundaryResult.model, boundaryResult.errors.join(' | '));
assert.equal(boundaryResult.model!.transport?.length, 4);
assert.equal(boundaryResult.model!.lodging?.length, 4);
const boundaryHtml = renderQuotationFlyerMarkup(boundaryResult.model!, 'logo.png');
assert.match(boundaryHtml, /quotation-flyer--tight/);
assert.equal((boundaryHtml.match(/class="quotation-flyer__leg"/g) || []).length, 4);
assert.equal((boundaryHtml.match(/class="quotation-flyer__stay"/g) || []).length, 4);
assert.ok(parseRenderRequest({ template: 'quotation', model: boundaryResult.model, image }), 'limite publicável passa no renderer');

const routeTooLong = createQuotationFlyer(quote([
  service('outbound_transport', 'Voo', { origin: 'Aeroporto Internacional Muito Longo', destination: 'Outro Aeroporto Internacional Longo' }),
  service('accommodation', 'Hotel', { mealPlan: 'Pequeno-almoço (BB)' }),
]));
assert.equal(routeTooLong.model?.transport?.[0].route.length, 30);
assert.ok(routeTooLong.warnings.some(warning => /Rota do transporte reduzida/i.test(warning)));
console.log('✅ Revisão final: limites de conteúdo, renderer e truncagem avisada');

// 17. Acessibilidade dos novos campos e ServicesDetailView preservando a descrição original.
const editorSource = fs.readFileSync(path.resolve('src/components/packages/PackageServicesEditor.tsx'), 'utf8');
for (const field of [
  'transport-direction-', 'transport-carrier-', 'transport-date-', 'transport-origin-',
  'transport-destination-', 'hotel-checkin-', 'hotel-checkout-',
]) {
  assert.ok(editorSource.includes('htmlFor={`' + field + '${fieldKey}`}'), `label htmlFor ${field}`);
  assert.ok(editorSource.includes('id={`' + field + '${fieldKey}`}'), `input id ${field}`);
}
const detailHtml = renderToStaticMarkup(React.createElement(ServicesDetailView, {
  services: [
    service('outbound_transport', 'Voo OPO para ORY TP 1234', { origin: 'OPO', destination: 'ORY', carrier: 'TAP' }),
    service('outbound_transport', 'Porto → Lisboa', { origin: 'Porto', destination: 'Lisboa', carrier: 'TAP' }),
  ],
}));
assert.ok(detailHtml.includes('OPO → ORY'), 'rota estruturada visível');
assert.ok(detailHtml.includes('Voo OPO para ORY TP 1234'), 'descrição original preservada');
assert.equal((detailHtml.match(/Porto → Lisboa/g) || []).length, 1, 'descrição que já contém a rota não duplica');
console.log('✅ Revisão final: acessibilidade e descrição original no detalhe');

// 18. Regressão COT-2026-109: dois voos, dois hotéis com datas próprias e taxa local "54€/Família".
const cot109: Quotation = {
  ...quote([
    service('outbound_transport', 'Voo de Porto (OPO) para Roma (FCO)', {
      transportDirection: 'outbound', origin: 'OPO', destination: 'Roma', departureDate: '2027-03-14',
      carrier: 'Wizz Air', departureTime: '07:10', arrivalTime: '10:15', notes: 'Bolsa de mão',
    }),
    service('inbound_transport', 'Voo Pisa (PSA) para Porto (OPO)', {
      transportDirection: 'inbound', origin: 'PSA', destination: 'OPO', departureDate: '2027-03-19',
      carrier: 'Ryanair', departureTime: '19:20', arrivalTime: '21:05', notes: 'Bolsa de mão',
    }),
    service('accommodation', "Hotel Giglio dell'Opera", {
      checkIn: '2027-03-14', checkOut: '2027-03-17', mealPlan: 'Pequeno-almoço (BB)',
    }),
    service('accommodation', 'Monica Hotel', {
      checkIn: '2027-03-17', checkOut: '2027-03-19', mealPlan: 'Pequeno-almoço (BB)',
    }),
    service('insurance', 'Seguro de viagem'),
  ], {
    destination: 'Roma, Florença',
    dates: { startDate: '2027-03-14', endDate: '2027-03-19', durationDays: 6, durationNights: 5 },
    notIncluded: ['Comboios FLO-PSA: 56€'],
    localTaxNotes: '54€/Família',
  }),
  client_name: 'Carolina',
};
const cot109Result = createQuotationFlyer(cot109);
assert.equal(cot109Result.errors.length, 0, cot109Result.errors.join(' | '));
assert.ok(cot109Result.model);
const cot109Model = cot109Result.model!;
assert.equal(cot109Model.clientName, 'Carolina');
assert.equal(cot109Model.destination, 'Roma, Florença');
assert.deepEqual(cot109Model.transport?.map(leg => [leg.direction, leg.carrier, leg.route, leg.date]), [
  ['outbound', 'Wizz Air', 'OPO — Roma', '14/03/2027'],
  ['inbound', 'Ryanair', 'PSA — OPO', '19/03/2027'],
]);
assert.deepEqual(cot109Model.lodging?.map(stay => [stay.name, stay.dateRange, stay.nights]), [
  ["Hotel Giglio dell'Opera", '14 MAR — 17 MAR 2027', '3 noites'],
  ['Monica Hotel', '17 MAR — 19 MAR 2027', '2 noites'],
]);
assert.deepEqual(cot109Model.notIncluded, ['Comboios FLO-PSA: 56€', 'Taxa local: 54€/Família']);
assert.equal(JSON.stringify(cot109Model).includes('Taxa local: 54€/Família'), true);
assert.equal(cot109Model.included.filter(item => item.kind === 'accommodation').length, 1, 'lista incluída resumida por categoria');
const cot109Html = renderQuotationFlyerMarkup(cot109Model, 'logo.png');
assert.match(cot109Html, /<span>Voos<\/span>/, 'título novo não agrega companhias no cabeçalho');
assert.doesNotMatch(cot109Html, /Voos <span class="quotation-flyer__carrier">/, 'layout antigo não deve voltar');
assert.match(cot109Html, /Monica Hotel/);
assert.match(cot109Html, /2 noites/);
assert.match(cot109Html, /Taxa local: 54€\/Família/);
assert.match(cot109Html, /Comboios FLO-PSA: 56€/);
assert.match(cot109Html, /14 MAR — 17 MAR 2027/);
assert.match(cot109Html, /3 noites/);
assert.match(cot109Html, /quotation-flyer--dense/);
assert.ok(parseRenderRequest({ template: 'quotation', model: cot109Model, image }), 'modelo COT-109 passa no renderer');
const cot109Server = createQuotationFlyerServerModel(cot109, 'Roma e Florença em família');
assert.equal(cot109Server.errors.length, 0, cot109Server.errors.join(' | '));
assert.deepEqual(cot109Server.model, { ...cot109Model, subtitle: 'Roma e Florença em família' });
const cot109WhatsApp = generateWhatsAppMessage(cot109);
assert.ok(cot109WhatsApp.includes('Hotel Giglio dell\'Opera'));
assert.ok(cot109WhatsApp.includes('Monica Hotel'));
assert.ok(cot109WhatsApp.includes('14/03/2027 a 17/03/2027 – 3 noites em Hotel Giglio dell\'Opera'));
assert.ok(cot109WhatsApp.includes('17/03/2027 a 19/03/2027 – 2 noites em Monica Hotel'));
assert.ok(cot109WhatsApp.includes('Taxa local: 54€/Família'));
console.log('✅ Regressão COT-2026-109: modelo, servidor, markup, renderer e WhatsApp');

console.log('\n🎉 TODOS OS TESTES DA ETAPA 2 PASSARAM!\n');
