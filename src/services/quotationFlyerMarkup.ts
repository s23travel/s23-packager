import type { QuotationFlyerModel, TransportLeg, LodgingStay } from './quotationFlyerService';
import type { TransportDirection } from '../types/index';
import { escapeHtml, flyerLogo, flyerPhoto } from './flyerMarkupShared';

/**
 * Markup da proposta de viagem 9:16. A mesma composição alimenta a prévia React
 * e o renderer confiável; as classes são partilhadas com `quotationFlyer.css`.
 * Todos os dados chegam já formatados no modelo comercial.
 */

const stampIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M2.5 10h19M6 15h4"/></svg>';
const searchIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/></svg>';
const arrowIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h15"/><path d="m13 6 6 6-6 6"/></svg>';
const infoIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M12 11v6" fill="none" stroke="var(--color-on-primary)" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="7.5" r="1.2" fill="var(--color-on-primary)"/></svg>';
// Círculo preenchido com o visto branco, como no template aprovado.
const checkIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor"/><path d="m7 12.4 3.2 3.2L17 8.6" fill="none" stroke="var(--color-on-primary)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const DIRECTION_LABELS: Record<TransportDirection, string> = {
  outbound: 'Ida',
  inbound: 'Regresso',
  intermediate: 'Trecho intermédio',
};

function legMarkup(leg: TransportLeg): string {
  const time = leg.departureTime && leg.arrivalTime
    ? `${leg.departureTime} — ${leg.arrivalTime}`
    : leg.departureTime ?? leg.arrivalTime ?? '';
  const label = DIRECTION_LABELS[leg.direction] ?? 'Ida';
  const labelText = leg.date ? `${label} · ${leg.date}` : label;
  const fare = leg.fareLabel ? `<span class="quotation-flyer__leg-fare">${escapeHtml(leg.fareLabel)}</span>` : '';
  const baggage = leg.baggage ? `<strong class="quotation-flyer__leg-baggage">${escapeHtml(leg.baggage)}</strong>` : '';
  const extras = fare || baggage
    ? `<p class="quotation-flyer__leg-extras">${fare}${baggage}</p>`
    : '';
  return `<div class="quotation-flyer__leg" data-direction="${escapeHtml(leg.direction)}">`
    + `<p class="quotation-flyer__leg-label">${escapeHtml(labelText)}</p>`
    + `<p class="quotation-flyer__leg-route">${escapeHtml(leg.route)}</p>`
    + `<p class="quotation-flyer__leg-meta">`
    + `<span class="quotation-flyer__leg-carrier">${escapeHtml(leg.carrier)}</span>`
    + (time ? `<span class="quotation-flyer__leg-time">${escapeHtml(time)}</span>` : '')
    + `</p>`
    + extras
    + `</div>`;
}

function stayMarkup(stay: LodgingStay): string {
  const nights = stay.nights
    ? `<span class="quotation-flyer__nights">${escapeHtml(stay.nights)}</span>`
    : '';
  return `<div class="quotation-flyer__stay">`
    + `<div class="quotation-flyer__stay-head">`
    + `<p class="quotation-flyer__lodging-name">${escapeHtml(stay.name)}</p>${nights}`
    + `</div>`
    + (stay.dateRange ? `<p class="quotation-flyer__lodging-dates">${escapeHtml(stay.dateRange)}</p>` : '')
    + (stay.mealPlan ? `<p class="quotation-flyer__lodging-meal">${escapeHtml(stay.mealPlan)}</p>` : '')
    + `</div>`;
}

function includedMarkup(included: QuotationFlyerModel['included']): string {
  if (!included.length) return '';
  const items = included
    .map(item => `<li class="quotation-flyer__included-item">${checkIcon}${escapeHtml(item.label)}</li>`)
    .join('');
  return `<div class="quotation-flyer__included"><span class="quotation-flyer__label">Incluído</span><ul>${items}</ul></div>`;
}

function notIncludedMarkup(lines: string[]): string {
  if (!lines.length) return '';
  const items = lines
    .map(line => `<li class="quotation-flyer__not-included-item">${escapeHtml(line)}</li>`)
    .join('');
  return `<div class="quotation-flyer__not-included">`
    + `<span class="quotation-flyer__label quotation-flyer__label--navy">Não incluído</span><ul>${items}</ul>`
    + `</div>`;
}

/** Cartão de voos/transportes: um bloco por trecho, com dados próprios. */
function flightsCard(model: QuotationFlyerModel): string {
  const legs = model.transport;
  if (!legs || !legs.length) return '';
  return `<section class="quotation-flyer__card quotation-flyer__card--flights" aria-label="Voos">`
    + `<h2 class="quotation-flyer__card-title"><span>Voos</span></h2>`
    + legs.map(legMarkup).join('')
    + `</section>`;
}

/** Cartão de alojamento (uma estadia por bloco) e blocos incluído/não incluído. */
function lodgingCard(model: QuotationFlyerModel): string {
  const stays = model.lodging ?? [];
  const included = includedMarkup(model.included);
  const notIncluded = notIncludedMarkup(model.notIncluded);
  if (!stays.length && !included && !notIncluded) return '';
  const modifier = stays.length ? 'quotation-flyer__card--lodging' : 'quotation-flyer__card--extras';
  const label = stays.length ? 'Alojamento' : 'Serviços da proposta';
  return `<section class="quotation-flyer__card ${modifier}" aria-label="${escapeHtml(label)}">`
    + `<h2 class="quotation-flyer__card-title"><span>${escapeHtml(label)}</span></h2>`
    + stays.map(stayMarkup).join('') + included + notIncluded
    + `</section>`;
}

/** Escolhe a densidade para o conteúdo caber na mesma lâmina sem cortar. */
function densityClasses(model: QuotationFlyerModel): string {
  const legs = model.transport?.length ?? 0;
  const stays = model.lodging?.length ?? 0;
  const load = legs * 3 + stays * 3 + model.included.length + model.notIncluded.length;
  const tight = load >= 26 || legs >= 5 || stays >= 4;
  if (tight) return ' quotation-flyer--dense quotation-flyer--tight';
  const dense = legs > 2 || stays > 1 || model.included.length >= 5 || load >= 17;
  return dense ? ' quotation-flyer--dense' : '';
}

/** Proposta de viagem completa, pronta para a prévia e para o renderer. */
export function renderQuotationFlyerMarkup(model: QuotationFlyerModel, logoUrl: string): string {
  const photo = flyerPhoto(model.imageUrl, 'quotation-flyer__photo');
  const subtitle = model.subtitle ? `<p class="quotation-flyer__subtitle">${escapeHtml(model.subtitle)}</p>` : '';
  const flights = flightsCard(model);
  const lodging = lodgingCard(model);
  const cards = flights || lodging
    ? `<div class="quotation-flyer__cards${flights && lodging ? '' : ' quotation-flyer__cards--single'}">${flights}${lodging}</div>`
    : '';
  // O bloco de pagamento existe pelo sinal; sem sinal, a linha de outras saídas
  // continua no mesmo lugar para o rodapé não mudar de altura.
  const payment = model.deposit
    ? `<span class="quotation-flyer__label">Pagamento</span>`
      + `<strong class="quotation-flyer__deposit">${escapeHtml(model.deposit.formatted)} de sinal por pessoa</strong>`
      + (model.balanceDueDate ? `<span class="quotation-flyer__balance">+ restante do valor até ${escapeHtml(model.balanceDueDate)}</span>` : '')
    : '';
  // Listas/itinerários longos entram em modo compacto para o grupo inferior não sair da área segura.
  const dense = densityClasses(model);
  return `<article class="quotation-flyer${dense}" aria-label="Proposta de viagem S23 Travel">`
    + `<header class="quotation-flyer__hero">${photo}<div class="quotation-flyer__hero-inner">`
    + `<div class="quotation-flyer__top">${flyerLogo(logoUrl, 'quotation-flyer__logo')}`
    + `<span class="quotation-flyer__date">${escapeHtml(model.proposalDate)}</span></div>`
    + `<div class="quotation-flyer__intro">`
    + `<span class="quotation-flyer__tag">Proposta de viagem</span>`
    + `<h1 class="quotation-flyer__title"><span class="quotation-flyer__client">${escapeHtml(model.clientName)}</span>`
    + `<span class="quotation-flyer__destination">${escapeHtml(model.destination)}</span></h1>`
    + subtitle
    + `</div></div></header>`
    + `<section class="quotation-flyer__sheet" aria-label="Dados da viagem">`
    + `<div class="quotation-flyer__facts">`
    + `<div class="quotation-flyer__fact"><span>Datas</span><strong>${escapeHtml(model.dates.period)}</strong></div>`
    + `<div class="quotation-flyer__fact"><span>Viajantes</span><strong>${escapeHtml(model.passengers.label)}</strong></div>`
    + `<div class="quotation-flyer__fact"><span>Rota</span><strong>${escapeHtml(model.origin)} — ${escapeHtml(model.destination)}</strong></div>`
    + `</div>${cards}</section>`
    + `<div class="quotation-flyer__bottom">`
    + `<section class="quotation-flyer__investment" aria-label="Investimento total da proposta">`
    + `<div class="quotation-flyer__price"><span class="quotation-flyer__card-icon">${stampIcon}</span>`
    + `<div class="quotation-flyer__price-copy"><span class="quotation-flyer__label">Investimento total</span>`
    + `<strong class="quotation-flyer__amount">${escapeHtml(model.price.total.formatted)}</strong></div></div>`
    + `<div class="quotation-flyer__payment">${payment}`
    + `<span class="quotation-flyer__note">Consulte-nos sobre outras saídas e datas</span></div>`
    + `</section>`
    + `<div class="quotation-flyer__cta">${searchIcon}<strong>Fale com a S23 para reservar</strong>${arrowIcon}</div>`
    + `<p class="quotation-flyer__legal">${infoIcon}<span>Até à data da contratação podem ocorrer alterações sem controlo da agência.</span></p>`
    + `</div></article>`;
}
