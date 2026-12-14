import assert from 'node:assert/strict';
import { register } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createPackageFlyer } from '../src/services/packageFlyerService';
import { FLYER_ITEM_LABEL_MAX, itemLabelProblem, validFlyerItems } from '../supabase/functions/_shared/flyerItemsContract';
import type { Package } from '../src/types';

// O template importa o logo .png (o Vite resolve como URL); em Node é preciso o loader.
register('./pngAssetLoader.mjs', import.meta.url);
const { PackageFlyerTemplate } = await import('../src/components/packages/PackageFlyerTemplate');

const pkg: Package = {
  id: 'fixture', reference: 'TESTE', name: 'Viagem fictícia', status: 'draft',
  base_currency: 'BRL', created_at: '', updated_at: '',
  data: {
    origin: 'Porto', destination: 'Açores',
    dates: { startDate: '2027-04-12', endDate: '2027-04-19' },
    passengers: { adults: 2, children: 0, infants: 0 },
    paymentConditions: '30% de entrada e saldo antes da viagem',
    financials: { currency: 'BRL', components: [], totalCost: 500, salePrice: 1496,
      pricePerPerson: 748, profit: 996, profitPercent: 66.58, taxesAndFeesTotal: 0 },
    services: [{ id: '1', type: 'accommodation', description: 'Hotel interno', currency: 'BRL', amount: 500, quantity: 1, mealPlan: 'Pequeno-almoço (BB)', notes: 'fornecedor secreto' }],
    supplier: 'fornecedor secreto',
  },
};

const result = createPackageFlyer(pkg);
assert.equal(result.errors.length, 0);
assert.ok(result.model);
const html = renderToStaticMarkup(<PackageFlyerTemplate model={result.model!} />).replace(/<img[^>]+>/g, '');
assert.match(html, /Porto/);
assert.match(html, /Açores/);
assert.match(html, /R\$ 748,00/);
assert.match(html, /valor por pessoa em quarto duplo/);
assert.match(html, /30% de entrada e saldo antes da viagem/);
assert.doesNotMatch(html, /sinal /, 'sem sinal registado a terceira linha não aparece');
assert.equal(result.model?.paymentConditions, '30% de entrada e saldo antes da viagem');
const flexiblePayment = createPackageFlyer({ ...pkg, data: {
  ...pkg.data, paymentConditions: 'Entrada de R$ 500,00 e restante em 6 prestações sem juros.',
} });
assert.equal(flexiblePayment.model?.paymentConditions, 'Entrada de R$ 500,00 e restante em 6 prestações sem juros.');
const cashPayment = createPackageFlyer({ ...pkg, data: { ...pkg.data, paymentConditions: 'À vista' } });
assert.equal(cashPayment.model?.paymentConditions, 'À vista', 'condição à vista com acento deve ser reconhecida');

// Terceira linha do bloco de valor: só existe quando o pacote tem sinal.
const withDeposit = createPackageFlyer({ ...pkg, data: { ...pkg.data, depositAmount: 250 } });
assert.deepEqual(withDeposit.model?.deposit, { amount: 250, currency: 'BRL', formatted: 'R$ 250,00' });
const depositHtml = renderToStaticMarkup(<PackageFlyerTemplate model={withDeposit.model!} />).replace(/<img[^>]+>/g, '');
assert.match(depositHtml, /sinal R\$ 250,00 por pessoa \+ restante até 10 dias antes/);
const depositOnly = createPackageFlyer({ ...pkg, data: { ...pkg.data, depositAmount: '115,50', paymentConditions: undefined } });
assert.deepEqual(depositOnly.model?.deposit, { amount: 115.5, currency: 'BRL', formatted: 'R$ 115,50' }, 'sinal digitado como texto vira valor');
assert.ok(!depositOnly.warnings.some(warning => /Condições de pagamento não informadas/.test(warning)), 'com sinal não falta condição de pagamento');
const largeDeposit = createPackageFlyer({ ...pkg, data: { ...pkg.data, depositAmount: 1000 } });
assert.equal(largeDeposit.model?.deposit, undefined, 'sinal maior que o preço por pessoa não é anunciado');
assert.ok(largeDeposit.warnings.some(warning => /Sinal omitido/.test(warning)));
assert.match(html, /pequeno-almoço/i);
assert.doesNotMatch(html, /fornecedor secreto|Hotel interno|996/);
console.log('Prévia comercial fictícia: OK');

const legacy: Package = { ...pkg, base_currency: 'EUR', data: {
  origin: 'Lisboa', dates: { startDate: '2027-12-01', endDate: '2027-12-08' },
  passengers: { adults: 2, children: 1, infants: 1 },
  outboundTransport: { type: 'flight', route: 'Lisboa → Paris', carrier: 'Fornecedor oculto' },
  lodging: [{ id: 'h', name: 'Fornecedor oculto', destination: 'Paris', mealPlan: 'Pequeno-almoço (BB)' }],
  additionalServices: [{ id: 'a', name: 'Passeio de barco', type: 'passeio', included: true }, { id: 'b', name: 'Seguro de viagem', type: 'seguro', included: false }],
  financials: { currency: 'EUR', components: [], totalCost: 10, salePrice: 3000, pricePerPerson: 0, profit: 2990, profitPercent: 99, taxesAndFeesTotal: 0 },
} };
const legacyResult = createPackageFlyer(legacy);
assert.ok(legacyResult.model);
const legacyHtml = renderToStaticMarkup(<PackageFlyerTemplate model={legacyResult.model!} />).replace(/<img[^>]+>/g, '');
assert.match(legacyHtml, /€ 1\.000,00/);
assert.match(legacyHtml, /Aéreo/);
assert.match(legacyHtml, /Passeio de barco/);
assert.doesNotMatch(legacyHtml, /Fornecedor oculto|Seguro de viagem/);

const invalid = createPackageFlyer({ ...pkg, data: { ...pkg.data, origin: '', dates: { startDate: '2027-02-30', endDate: '2027-01-01' }, financials: undefined } });
assert.equal(invalid.model, null);
assert.ok(invalid.errors.length >= 3);
console.log('Legado, inclusão explícita e dados ausentes: OK');

const inconsistent = createPackageFlyer({ ...pkg, data: { ...pkg.data,
  financials: { ...pkg.data.financials!, pricePerPerson: 300 },
} });
assert.equal(inconsistent.model, null, 'valor por pessoa divergente deve bloquear a prévia');

const notIncluded = createPackageFlyer({ ...pkg, data: { ...pkg.data,
  services: [{ id: 'x', type: 'insurance', description: 'Seguro não incluído', currency: 'BRL', amount: 0, quantity: 1 }],
} });
assert.ok(notIncluded.model);
assert.equal(notIncluded.model.items.length, 0);
assert.ok(notIncluded.warnings.length);
const taxes = createPackageFlyer({ ...pkg, data: { ...pkg.data,
  services: [{ id: 'tax', type: 'taxes', description: 'Taxa de embarque', currency: 'BRL', amount: 0, quantity: 1 }],
} });
assert.ok(taxes.warnings.some(warning => /taxa.*omitida|confirme.*inclus/i.test(warning)), 'taxa sem inclusão confirmada deve gerar aviso');
console.log('Inconsistências e itens não inclusos: OK');

const unsafe = createPackageFlyer({ ...pkg, data: { ...pkg.data,
  paymentConditions: 'fornecedor secreto cobra 10x de R$ 123',
  services: [
    { id: 't', type: 'outbound_transport', description: 'Comboio expresso', currency: 'BRL', amount: 10, quantity: 1 },
    { id: 'a', type: 'additional', description: 'Passeio com fornecedor secreto', currency: 'BRL', amount: 10, quantity: 1 },
    { id: 'h', type: 'accommodation', description: 'Hotel secreto', mealPlan: 'sem café', currency: 'BRL', amount: 10, quantity: 1 },
  ],
} });
assert.ok(unsafe.model);
const unsafeHtml = renderToStaticMarkup(<PackageFlyerTemplate model={unsafe.model!} />).replace(/<img[^>]+>/g, '');
assert.match(unsafeHtml, /Transporte/);
assert.match(unsafeHtml, /Hotel secreto/, 'nome do hotel tem prioridade mesmo sem regime publicável');
assert.doesNotMatch(unsafeHtml, /Aéreo|fornecedor secreto|pequeno-almoço|123/);
assert.equal(unsafe.model?.paymentConditions, undefined, 'condições livres não reconhecidas não devem ser anunciadas');
assert.ok(unsafe.warnings.length >= 3);

const badCurrency = createPackageFlyer({ ...pkg, data: { ...pkg.data,
  financials: { ...pkg.data.financials!, currency: 'EUR' },
} });
assert.equal(badCurrency.model, null);
const oversized = createPackageFlyer({ ...pkg, data: { ...pkg.data, destination: 'Destino fictício '.repeat(8) } });
assert.equal(oversized.model, null);
console.log('Moeda, texto operacional e limites: OK');

const tickets = createPackageFlyer({ ...pkg, data: { ...pkg.data,
  services: [{ id: 't', type: 'additional', description: 'Bilhetes de comboio Tirano + Bernina Express', currency: 'BRL', amount: 10, quantity: 1 }],
} });
assert.ok(tickets.model, 'bilhetes não podem bloquear a prévia');
assert.deepEqual(tickets.model?.items, [{ kind: 'additional', label: 'Bilhetes de comboio Tirano + Bernina Express' }], 'serviço adicional não pode ser descartado por nome');
const ticketsHtml = renderToStaticMarkup(<PackageFlyerTemplate model={tickets.model!} />).replace(/<img[^>]+>/g, '');
assert.match(ticketsHtml, /Bilhetes de comboio Tirano \+ Bernina Express/);

const internalExtra = createPackageFlyer({ ...pkg, data: { ...pkg.data,
  services: [{ id: 't', type: 'additional', description: 'Bilhetes com fornecedor secreto', currency: 'BRL', amount: 10, quantity: 1 }],
} });
assert.equal(internalExtra.model?.items.length, 0, 'termos internos não podem ser publicados');
assert.ok(internalExtra.warnings.some(warning => /termos internos/i.test(warning)));

// O limite de 40 caracteres é do editor e do servidor; a geração não omite o serviço.
assert.equal(itemLabelProblem('Bilhetes de comboio Tirano + Bernina Express'), `Use até ${FLYER_ITEM_LABEL_MAX} caracteres (tem 44).`);
assert.equal(itemLabelProblem('Bilhetes de comboio'), null);
assert.ok(!validFlyerItems([{ kind: 'additional', label: 'Bilhetes de comboio Tirano + Bernina Express' }]));
assert.ok(validFlyerItems([{ kind: 'additional', label: 'Bilhetes de comboio' }]));
assert.ok(!validFlyerItems([{ kind: 'ticket', label: 'Bilhetes' }]));
assert.ok(!validFlyerItems([{ kind: 'additional', label: 'Bilhetes de comboio', notes: 'x' }]));
assert.ok(validFlyerItems([]));

const dense = createPackageFlyer({ ...pkg, data: { ...pkg.data,
  services: [
    { id: 'h', type: 'accommodation', description: 'Hotel', mealPlan: 'Pequeno-almoço (BB)', currency: 'BRL', amount: 1, quantity: 1 },
    ...[1, 2, 3, 4, 5].map(n => ({ id: `s${n}`, type: 'additional' as const, description: `Passeio turístico guiado pela cidade ${n}`, currency: 'BRL' as const, amount: 1, quantity: 1 })),
  ],
} });
assert.ok(dense.model);
assert.equal(dense.model?.items.length, 6);
const denseHtml = renderToStaticMarkup(<PackageFlyerTemplate model={dense.model!} />).replace(/<img[^>]+>/g, '');
assert.match(denseHtml, /package-flyer--compact/, 'lista densa precisa do modo compacto');
assert.doesNotMatch(html, /package-flyer--compact/, 'lista curta não deve encolher');

const tooMany = createPackageFlyer({ ...pkg, data: { ...pkg.data,
  services: Array.from({ length: 13 }, (_, index) => ({ id: `s${index + 1}`, type: 'additional' as const, description: `Serviço incluído ${index + 1}`, currency: 'BRL' as const, amount: 1, quantity: 1 })),
} });
assert.equal(tooMany.model, null, 'acima de 12 itens bloqueia o modelo também localmente');
assert.ok(tooMany.errors.some(error => /12 itens|aceita até 12/i.test(error)));
assert.ok(tooMany.warnings.some(warning => /comporta 12 serviços/i.test(warning)));
console.log('Serviços adicionais, limite do editor e modo compacto: OK');

// O item sugerido da hospedagem diz o que está incluído a partir do regime registado.
const stay = (mealPlan?: string) => createPackageFlyer({ ...pkg, data: { ...pkg.data,
  services: [{ id: 'h', type: 'accommodation', description: 'Hotel', currency: 'BRL', amount: 1, quantity: 1,
    ...(mealPlan === undefined ? {} : { mealPlan }) }],
} });
const stayItems = (mealPlan?: string) => stay(mealPlan).model?.items;

assert.deepEqual(stayItems('Pequeno-almoço (BB)'), [{ kind: 'accommodation', label: 'Hotel com pequeno-almoço' }]);
assert.deepEqual(stayItems('Meia-pensão (HB)'), [{ kind: 'accommodation', label: 'Hotel com meia-pensão' }]);
assert.deepEqual(stayItems('Pensão completa (FB)'), [{ kind: 'accommodation', label: 'Hotel com pensão completa' }]);
assert.deepEqual(stayItems('Tudo incluído (AI)'), [{ kind: 'accommodation', label: 'Hotel com tudo incluído' }]);
for (const roomOnly of ['Apenas alojamento (RO)', 'Somente alojamento', 'Room only', 'Somente alojamento', 'Só alojamento']) {
  const result = stay(roomOnly);
  assert.deepEqual(result.model?.items, [{ kind: 'accommodation', label: 'Hotel' }], `${roomOnly} não tem refeições a anunciar`);
  assert.ok(!result.warnings.some(warning => /regime/i.test(warning)), `${roomOnly} não deve avisar sobre o regime`);
}
console.log('Regimes conhecidos e apenas alojamento: OK');

// Regime livre: sai como foi registado, em minúscula inicial e sem o código entre parênteses.
assert.deepEqual(stayItems('Pequeno-almoço'), [{ kind: 'accommodation', label: 'Hotel com pequeno-almoço' }]);
assert.deepEqual(stayItems('Pequeno-almoço (BB)'), [{ kind: 'accommodation', label: 'Hotel com pequeno-almoço' }]);
assert.deepEqual(stayItems('All inclusive'), [{ kind: 'accommodation', label: 'Hotel com all inclusive' }]);
assert.deepEqual(stayItems('  Bed   &  breakfast (BB) '), [{ kind: 'accommodation', label: 'Hotel com bed & breakfast' }]);
assert.deepEqual(stayItems('Só alojamento'), [{ kind: 'accommodation', label: 'Hotel' }]);
console.log('Regime livre registado: OK');

// Refeições vencem a palavra alojamento: o regime composto nomeia a refeição, não fica em "Alojamento".
for (const [registered, label] of [
  ['Alojamento com pequeno-almoço', 'Hotel com pequeno-almoço'],
  ['Alojamento e meia-pensão', 'Hotel com meia-pensão'],
  ['Alojamento com tudo incluído', 'Hotel com tudo incluído'],
] as const) {
  const result = stay(registered);
  assert.deepEqual(result.model?.items, [{ kind: 'accommodation', label }], `${registered} nomeia a refeição`);
  assert.ok(!result.warnings.some(warning => /regime/i.test(warning)), `${registered} não deve avisar sobre o regime`);
}
console.log('Alojamento com refeições: OK');

// Pacote antigo sem regime gravado: não há refeições a afirmar, ao contrário da cotação.
const legacyWithoutMealPlan = createPackageFlyer({ ...legacy, data: {
  ...legacy.data,
  lodging: [{ id: 'h', name: 'Hotel legado', destination: 'Paris' }],
} });
assert.ok(legacyWithoutMealPlan.model);
assert.deepEqual(legacyWithoutMealPlan.model?.items, [
  { kind: 'air', label: 'Aéreo Lisboa→Paris' },
  { kind: 'accommodation', label: 'Hotel legado' },
  { kind: 'additional', label: 'Passeio de barco' },
], 'pacote antigo sem regime mantém o nome do hotel');
assert.ok(legacyWithoutMealPlan.warnings.some(warning => /regime do alojamento/i.test(warning)));
console.log('Legado do pacote sem regime: OK');

// Regime que não pode ir para a peça: o texto comercial nunca é truncado nem exposto.
const withoutMealPlan = stay(undefined);
assert.deepEqual(withoutMealPlan.model?.items, [{ kind: 'accommodation', label: 'Hotel' }], 'regime ausente mantém o nome do hotel');
assert.ok(withoutMealPlan.warnings.some(warning => /nenhum regime está registado/i.test(warning)), 'regime ausente avisa que falta registar o regime');

// Um valor que só tem o código entre parênteses não identifica o regime.
const codeOnlyMeal = stay('(BB)');
assert.deepEqual(codeOnlyMeal.model?.items, [{ kind: 'accommodation', label: 'Hotel' }], 'código isolado não vira regime');
assert.ok(codeOnlyMeal.warnings.some(warning => /não estar reconhecido/i.test(warning)), 'código isolado mantém o aviso de regime não reconhecido');

const internalMeal = stay('Regime do fornecedor secreto');
assert.deepEqual(internalMeal.model?.items, [{ kind: 'accommodation', label: 'Hotel' }], 'termos internos não podem ser publicados');
assert.ok(internalMeal.warnings.some(warning => /regime do alojamento/i.test(warning)));

const pricedMeal = stay('Meia-pensão por R$ 300');
assert.deepEqual(pricedMeal.model?.items, [{ kind: 'accommodation', label: 'Hotel' }], 'preços não podem ser publicados');
assert.ok(pricedMeal.warnings.some(warning => /regime do alojamento/i.test(warning)));

const pricedCode = stay('Pensão completa (R$ 300)');
assert.deepEqual(pricedCode.model?.items, [{ kind: 'accommodation', label: 'Hotel' }], 'preço entre parênteses não pode ser publicado');
assert.ok(pricedCode.warnings.some(warning => /regime do alojamento/i.test(warning)));
assert.ok(!JSON.stringify(pricedCode.model).includes('300'), 'o preço do regime não vaza para o modelo');

const contactMeal = stay('Pequeno-almoço +351 960 153 290');
assert.deepEqual(contactMeal.model?.items, [{ kind: 'accommodation', label: 'Hotel' }], 'contactos não podem ser publicados');
assert.ok(contactMeal.warnings.some(warning => /regime do alojamento/i.test(warning)));

const negativeMeal = stay('sem café');
assert.deepEqual(negativeMeal.model?.items, [{ kind: 'accommodation', label: 'Hotel' }], 'regime negativo não vira afirmação');
assert.ok(negativeMeal.warnings.some(warning => /regime do alojamento/i.test(warning)));

const noMealsMeal = stay('não inclui refeições');
assert.deepEqual(noMealsMeal.model?.items, [{ kind: 'accommodation', label: 'Hotel' }], 'regime negativo não vira afirmação');
assert.ok(noMealsMeal.warnings.some(warning => /regime do alojamento/i.test(warning)));

const shoutedMeal = stay('PEQUENO-ALMOÇO');
assert.deepEqual(shoutedMeal.model?.items, [{ kind: 'accommodation', label: 'Hotel com pequeno-almoço' }], 'regime em maiúsculas desce por inteiro');

// 24 caracteres de regime cabem com o nome curto; 26 são omitidos mantendo o nome.
const fitsMeal = stay('Pensão completa com vinho');
assert.deepEqual(fitsMeal.model?.items, [{ kind: 'accommodation', label: 'Hotel com pensão completa com vinho' }], 'regime no limite do item é publicado');
const overflowsMeal = stay('Pensão completa com vinhos');
assert.deepEqual(overflowsMeal.model?.items, [{ kind: 'accommodation', label: 'Hotel' }], 'regime acima do espaço é omitido mantendo o nome');
assert.ok(overflowsMeal.warnings.some(warning => /regime do alojamento/i.test(warning)));
assert.ok(!overflowsMeal.warnings.some(warning => /\b25\b/.test(warning)), 'o aviso não expõe a constante interna');

const longMeal = stay('Pensão completa com bebidas incluídas e jantar');
assert.deepEqual(longMeal.model?.items, [{ kind: 'accommodation', label: 'Hotel' }], 'regime maior do que o espaço é omitido mantendo o nome');
assert.ok(longMeal.warnings.some(warning => /regime do alojamento/i.test(warning)));

const twoStays = createPackageFlyer({ ...pkg, data: { ...pkg.data, services: [
  { id: 'h1', type: 'accommodation', description: 'Hotel A', currency: 'BRL', amount: 1, quantity: 1, mealPlan: 'Pequeno-almoço (BB)' },
  { id: 'h2', type: 'accommodation', description: 'Hotel B', currency: 'BRL', amount: 1, quantity: 1, mealPlan: 'Meia-pensão (HB)' },
] } });
assert.deepEqual(twoStays.model?.items, [
  { kind: 'accommodation', label: 'Hotel A com pequeno-almoço' },
  { kind: 'accommodation', label: 'Hotel B com meia-pensão' },
], 'duas estadas distintas são dois itens');

const repeatedStay = createPackageFlyer({ ...pkg, data: { ...pkg.data, services: [
  { id: 'h1', type: 'accommodation', description: 'Hotel A', currency: 'BRL', amount: 1, quantity: 1, mealPlan: 'Pequeno-almoço (BB)' },
  { id: 'h2', type: 'accommodation', description: 'Hotel A', currency: 'BRL', amount: 1, quantity: 1, mealPlan: 'Pequeno-almoço (BB)' },
] } });
assert.equal(repeatedStay.model?.items.length, 1, 'a mesma linha repetida não duplica');

for (const label of ['Hotel com pequeno-almoço', 'Alojamento com pequeno-almoço']) {
  assert.equal(itemLabelProblem(label), null, `rótulo sugerido dentro do contrato: ${label}`);
}
console.log('Regime não publicável, várias estadas e contrato dos itens: OK');
