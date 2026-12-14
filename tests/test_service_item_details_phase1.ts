import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import {
  calculateNightsBetweenDates,
  createDefaultServiceItem,
  enrichServiceItemMetadata,
  getAccommodationNights,
  inferCarrierFromDescription,
  inferRouteFromDescription,
  normalizeLegacyToNewStructure,
  normalizeServiceItemsForSave,
  resolveTransportDirection,
  withTransportDirection,
} from '../src/services/legacyAdapterService';
import { normalizeImportedPackageData } from '../src/services/imageImportService';
import { PackageData, ServiceItem } from '../src/types';

console.log('=== TESTES: METADADOS POR SERVIÇO — ETAPA 1 ===\n');

let testsPassed = 0;
let testsFailed = 0;

function runTest(name: string, fn: () => void) {
  try {
    fn();
    console.log(`✅ [PASS] ${name}`);
    testsPassed++;
  } catch (err: any) {
    console.error(`❌ [FAIL] ${name}`);
    console.error(`   Detalhe: ${err.message}`);
    testsFailed++;
  }
}

runTest('1. Rota estruturada reconhece códigos IATA entre parênteses, setas e travessão', () => {
  assert.deepStrictEqual(inferRouteFromDescription('Voo de ida Porto (OPO) para Paris (CDG)'), {
    origin: 'OPO',
    destination: 'CDG',
  });
  assert.deepStrictEqual(inferRouteFromDescription('LIS → CDG (Air France AF-1024)'), {
    origin: 'LIS',
    destination: 'CDG',
  });
  assert.deepStrictEqual(inferRouteFromDescription('Porto -> Funchal (Customizado na Quotation)'), {
    origin: 'Porto',
    destination: 'Funchal',
  }, 'anotações internas em parênteses não entram na rota estruturada');
  assert.deepStrictEqual(inferRouteFromDescription('LIS-MAD | Transavia'), {
    origin: 'LIS',
    destination: 'MAD',
  });
  assert.deepStrictEqual(inferRouteFromDescription('Voo especial sem rota'), {});
});

runTest('2. Companhia é reconhecida na descrição quando o campo está vazio', () => {
  assert.strictEqual(inferCarrierFromDescription('LIS → CDG (Air France AF-1024)'), 'Air France');
  assert.strictEqual(inferCarrierFromDescription('LIS -> FCO (TP-832)'), 'TAP Air Portugal');
  assert.strictEqual(inferCarrierFromDescription('Easyjet (OPO)'), 'easyJet');
  assert.strictEqual(inferCarrierFromDescription('Voo especial sem companhia'), undefined);
});

runTest('3. enrichServiceItemMetadata preenche campos vazios sem alterar descrição nem sobrescrever dados', () => {
  const original: ServiceItem = {
    id: 'svc-flight-1',
    type: 'outbound_transport',
    description: 'LIS → CDG (Air France AF-1024)',
    currency: 'EUR',
    amount: 120,
    quantity: 1,
    departureTime: '08:10',
    arrivalTime: '11:05',
    departureDate: '2026-07-10',
    notes: 'Bagagem de mão',
  };
  const snapshot = JSON.stringify(original);

  const enriched = enrichServiceItemMetadata(original);
  assert.strictEqual(enriched.description, original.description);
  assert.strictEqual(enriched.carrier, 'Air France');
  assert.strictEqual(enriched.origin, 'LIS');
  assert.strictEqual(enriched.destination, 'CDG');
  assert.strictEqual(enriched.transportDirection, 'outbound');
  assert.strictEqual(enriched.departureDate, '2026-07-10');
  assert.strictEqual(enriched.departureTime, '08:10');
  assert.strictEqual(enriched.arrivalTime, '11:05');
  assert.strictEqual(enriched.notes, 'Bagagem de mão');
  assert.strictEqual(JSON.stringify(original), snapshot, 'objeto original não pode ser mutado');

  const explicit: ServiceItem = {
    ...original,
    carrier: 'Companhia Manual',
    origin: 'Porto',
    destination: 'Paris',
    transportDirection: 'inbound',
  };
  const kept = enrichServiceItemMetadata(explicit);
  assert.strictEqual(kept.carrier, 'Companhia Manual');
  assert.strictEqual(kept.origin, 'Porto');
  assert.strictEqual(kept.destination, 'Paris');
  assert.strictEqual(kept.transportDirection, 'inbound');

  const unknown: ServiceItem = {
    id: 'svc-flight-2',
    type: 'outbound_transport',
    description: 'Voo especial sem companhia',
    currency: 'EUR',
    amount: 0,
    quantity: 1,
  };
  const keptEmpty = enrichServiceItemMetadata(unknown);
  assert.strictEqual(keptEmpty.carrier, undefined, 'não inventa companhia quando não reconhece');
});

runTest('4. Sentido de transporte é editável e mantém compatibilidade com dados antigos', () => {
  const oldOutbound: ServiceItem = {
    id: 'old-out',
    type: 'outbound_transport',
    description: 'Porto → Madrid',
    currency: 'EUR',
    amount: 100,
    quantity: 1,
  };
  assert.strictEqual(resolveTransportDirection(oldOutbound), 'outbound');
  assert.strictEqual(resolveTransportDirection({ ...oldOutbound, type: 'inbound_transport' }), 'inbound');

  const changedToInbound = withTransportDirection(oldOutbound, 'inbound');
  assert.strictEqual(changedToInbound.transportDirection, 'inbound');
  assert.strictEqual(changedToInbound.type, 'inbound_transport');

  const changedToIntermediate = withTransportDirection(changedToInbound, 'intermediate');
  assert.strictEqual(changedToIntermediate.transportDirection, 'intermediate');
  assert.strictEqual(changedToIntermediate.type, 'inbound_transport', 'trecho intermédio preserva categoria financeira');

  const changedToOutbound = withTransportDirection(changedToIntermediate, 'outbound');
  assert.strictEqual(changedToOutbound.transportDirection, 'outbound');
  assert.strictEqual(changedToOutbound.type, 'outbound_transport');
});

runTest('5. Estadia calcula noites por check-in/check-out e preserva legado em notes', () => {
  assert.strictEqual(calculateNightsBetweenDates('2026-07-10', '2026-07-13'), 3);
  assert.strictEqual(calculateNightsBetweenDates('2026-07-13', '2026-07-13'), undefined);
  assert.strictEqual(calculateNightsBetweenDates('', '2026-07-13'), undefined);

  const withDates: ServiceItem = {
    id: 'hotel-dates',
    type: 'accommodation',
    description: 'Hotel A',
    currency: 'EUR',
    amount: 300,
    quantity: 1,
    checkIn: '2026-07-10',
    checkOut: '2026-07-13',
    notes: '7 noites',
  };
  assert.strictEqual(getAccommodationNights(withDates), 3, 'datas próprias vencem notes antigas');

  const legacyNotes: ServiceItem = {
    id: 'hotel-legacy',
    type: 'accommodation',
    description: 'Hotel B',
    currency: 'EUR',
    amount: 300,
    quantity: 1,
    notes: 'Quarto duplo | 7 noites',
  };
  assert.strictEqual(getAccommodationNights(legacyNotes), 7);

  const noNights: ServiceItem = {
    id: 'hotel-none',
    type: 'accommodation',
    description: 'Hotel C',
    currency: 'EUR',
    amount: 300,
    quantity: 1,
  };
  assert.strictEqual(getAccommodationNights(noNights), undefined);
});

runTest('6. normalizeServiceItemsForSave preenche metadados e preserva todos os campos antigos', () => {
  const oldTransport: ServiceItem = {
    id: 'legacy-1',
    type: 'inbound_transport',
    description: 'CDG → LIS (TAP Air Portugal TP-432)',
    currency: 'EUR',
    amount: 85,
    quantity: 2,
    departureTime: '18:20',
    arrivalTime: '19:40',
    notes: '1 mala',
    legacyComponentId: 'comp-1',
  };
  const hotel: ServiceItem = {
    id: 'hotel-1',
    type: 'accommodation',
    description: 'Hotel Paris',
    currency: 'EUR',
    amount: 400,
    quantity: 1,
    mealPlan: undefined,
    checkIn: '2026-07-10',
    checkOut: '2026-07-15',
    notes: 'Quarto vista jardim',
  };
  const originalSnapshot = JSON.stringify([oldTransport, hotel]);

  const saved = normalizeServiceItemsForSave([oldTransport, hotel]);
  const [savedTransport, savedHotel] = saved;

  assert.strictEqual(savedTransport.description, oldTransport.description);
  assert.strictEqual(savedTransport.type, 'inbound_transport');
  assert.strictEqual(savedTransport.transportDirection, 'inbound');
  assert.strictEqual(savedTransport.carrier, 'TAP Air Portugal');
  assert.strictEqual(savedTransport.origin, 'CDG');
  assert.strictEqual(savedTransport.destination, 'LIS');
  assert.strictEqual(savedTransport.amount, 85);
  assert.strictEqual(savedTransport.quantity, 2);
  assert.strictEqual(savedTransport.departureTime, '18:20');
  assert.strictEqual(savedTransport.arrivalTime, '19:40');
  assert.strictEqual(savedTransport.notes, '1 mala');
  assert.strictEqual(savedTransport.legacyComponentId, 'comp-1');

  assert.strictEqual(savedHotel.mealPlan, 'Pequeno-almoço (BB)');
  assert.strictEqual(savedHotel.checkIn, '2026-07-10');
  assert.strictEqual(savedHotel.checkOut, '2026-07-15');
  assert.strictEqual(savedHotel.notes, 'Quarto vista jardim');
  assert.strictEqual(JSON.stringify([oldTransport, hotel]), originalSnapshot, 'originais não mutados');
});

runTest('7. Adapter legado preserva novos campos quando existem e mantém fallback quando ausentes', () => {
  const legacyWithNewFields: PackageData = {
    outboundTransport: {
      type: 'flight',
      route: 'LIS → CDG (Air France AF-1024)',
      departureDate: '2026-07-10',
      departureTime: '08:10',
    },
    lodging: [
      {
        id: 'h1',
        name: 'Hotel Paris',
        destination: 'Paris',
        checkIn: '2026-07-10',
        checkOut: '2026-07-15',
        nights: 5,
      },
    ],
  };
  const normalized = normalizeLegacyToNewStructure(legacyWithNewFields);
  const flight = normalized.services[0];
  const stay = normalized.services[1];
  assert.strictEqual(flight.transportDirection, 'outbound');
  assert.strictEqual(flight.departureDate, '2026-07-10');
  assert.strictEqual(flight.carrier, 'Air France');
  assert.strictEqual(flight.origin, 'LIS');
  assert.strictEqual(flight.destination, 'CDG');
  assert.strictEqual(stay.checkIn, '2026-07-10');
  assert.strictEqual(stay.checkOut, '2026-07-15');
  assert(stay.notes?.includes('5 noites'));

  const legacyOld: PackageData = {
    outboundTransport: { type: 'flight', route: 'Porto → Madrid', carrier: 'Iberia' },
    lodging: [{ id: 'h2', name: 'Hotel Madrid', destination: 'Madrid', nights: 4 }],
  };
  const oldNormalized = normalizeLegacyToNewStructure(legacyOld);
  assert.strictEqual(oldNormalized.services[0].departureDate, undefined);
  assert.strictEqual(oldNormalized.services[0].origin, 'Porto');
  assert.strictEqual(oldNormalized.services[0].destination, 'Madrid');
  assert.strictEqual(oldNormalized.services[1].checkIn, undefined);
  assert.strictEqual(oldNormalized.services[1].checkOut, undefined);
  assert(oldNormalized.services[1].notes?.includes('4 noites'));
});

runTest('8. Importação por imagem mapeia novos campos e completa rota/companhia reconhecíveis', () => {
  const imported = normalizeImportedPackageData({
    services: [
      {
        type: 'outbound_transport',
        description: 'LIS → CDG (TAP Air Portugal TP-432)',
        departureDate: '2026-07-10',
        departureTime: '08:10',
        amount: 120,
      },
      {
        type: 'accommodation',
        description: 'Hotel Paris',
        destination: 'Paris',
        checkIn: '2026-07-10',
        checkOut: '2026-07-15',
      },
    ],
  });

  const flight = imported.services[0];
  assert.strictEqual(flight.carrier, 'TAP Air Portugal');
  assert.strictEqual(flight.origin, 'LIS');
  assert.strictEqual(flight.destination, 'CDG');
  assert.strictEqual(flight.departureDate, '2026-07-10');
  assert.strictEqual(flight.transportDirection, 'outbound');

  const stay = imported.services.find((s) => s.type === 'accommodation')!;
  assert.strictEqual(stay.checkIn, '2026-07-10');
  assert.strictEqual(stay.checkOut, '2026-07-15');
});

runTest('9. Editor partilhado e formulários expõem os campos editáveis da Etapa 1', () => {
  const editorSource = fs.readFileSync(
    path.resolve('src/components/packages/PackageServicesEditor.tsx'),
    'utf8'
  );
  for (const label of [
    'Sentido',
    'Companhia aérea',
    'Data do voo',
    'Origem',
    'Destino',
    'Check-in',
    'Check-out',
    'Noites (calculado)',
  ]) {
    assert(editorSource.includes(label), `editor deve incluir o campo "${label}"`);
  }
  assert(editorSource.includes('withTransportDirection'));
  assert(editorSource.includes('inferRouteFromDescription'));
  assert(editorSource.includes('inferCarrierFromDescription'));
  assert(editorSource.includes('getAccommodationNights'));

  for (const formPath of [
    'src/pages/quotes/QuoteFormPage.tsx',
    'src/pages/packages/PackageFormPage.tsx',
  ]) {
    const source = fs.readFileSync(path.resolve(formPath), 'utf8');
    assert(source.includes('normalizeServiceItemsForSave'), `${formPath} deve normalizar ao guardar`);
    assert(source.includes('PackageServicesEditor'), `${formPath} usa o editor partilhado`);
  }
});

runTest('10. createDefaultServiceItem mantém default de direção nos transportes', () => {
  assert.strictEqual(createDefaultServiceItem('outbound_transport').transportDirection, 'outbound');
  assert.strictEqual(createDefaultServiceItem('inbound_transport').transportDirection, 'inbound');
  assert.strictEqual(createDefaultServiceItem('accommodation').transportDirection, undefined);
});

console.log(`\n=== RESULTADO: ${testsPassed} PASSOU, ${testsFailed} FALHOU ===`);
if (testsFailed > 0) {
  process.exit(1);
}
