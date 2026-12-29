const test = require('node:test');
const assert = require('node:assert/strict');
const ZETA_CONFIG = require('vm').runInNewContext(require('fs').readFileSync(__dirname + '/config.js', 'utf8') + ';ZETA_CONFIG');

const {
  pickMacroBand,
  calcLetraNeta,
  calcPlazoFijoSimple,
  closestLetraToTerm,
  compareMacroLetraByRate
} = require('./macro-vs-letra.js');
const { LECAP_CONFIG_FALLBACK } = require('./lecap-yields.js');

test('plazo fijo Macro a 30 días: 23,5% desde $5 M y 23% por debajo (Banca Internet 29/12/2026)', () => {
  const bands = ZETA_CONFIG.macroVsLetra.bands;
  assert.equal(pickMacroBand(bands, 5000000, 30).tna, 23.5);
  assert.equal(pickMacroBand(bands, 4999999, 30).tna, 23);
  assert.equal(pickMacroBand(bands, 5000000, 60).tna, 22.25);
  assert.equal(pickMacroBand(bands, 4999999, 60).tna, 21.75);
  assert.equal(ZETA_CONFIG.macroVsLetra.verificadoAl, '2026-12-29');
});

test('las bandas vivas de Macro conservan los centésimos', () => {
  const { macroBandsFromArgentinaDatos } = require('./macro-vs-letra.js');
  const bands = macroBandsFromArgentinaDatos([{
    entidad: 'BANCO MACRO',
    tasas: [{ tna: 0.2175, plazoMinDias: 60, plazoMaxDias: 89, montoMinimo: 1, montoMaximo: 4999999.99 }]
  }]);
  assert.equal(bands[0].tna, 21.75);
});

const HOY = '2026-12-29';

test('a 30 días se preselecciona la letra de vencimiento más cercano, no la de mayor tasa', () => {
  const letter = closestLetraToTerm(LECAP_CONFIG_FALLBACK, 30, HOY);
  assert.equal(letter.ticker, 'S29E7');
  assert.equal(letter.diasHoy, 31);
  assert.ok(letter.tna < LECAP_CONFIG_FALLBACK.find((row) => row.ticker === 'S31G7').tna);
});

test('a 60 días se preselecciona S26F7, la más cercana, aunque otra letra rinda más', () => {
  const letter = closestLetraToTerm(LECAP_CONFIG_FALLBACK, 60, HOY);
  assert.equal(letter.ticker, 'S26F7');
  assert.equal(letter.diasHoy, 59);
  assert.ok(letter.tna < LECAP_CONFIG_FALLBACK.find((row) => row.ticker === 'S31G7').tna);
});

test('el plazo fijo de 60 días usa su propio tramo y sus propios días', () => {
  const bands = [
    { montoMin: 5000000, montoMax: null, plazoMin: 30, plazoMax: 35, tna: 23.5 },
    { montoMin: 5000000, montoMax: null, plazoMin: 60, plazoMax: 89, tna: 22.3 }
  ];
  assert.equal(pickMacroBand(bands, 5000000, 30).tna, 23.5);
  assert.equal(pickMacroBand(bands, 5000000, 60).tna, 22.3);
  const bank30 = calcPlazoFijoSimple(5000000, 30, 23.5);
  const bank60 = calcPlazoFijoSimple(5000000, 60, 22.3);
  assert.equal(bank30.dias, 30);
  assert.equal(bank60.dias, 60);
  assert.notEqual(bank30.interes, bank60.interes);
});

test('la letra conserva sus días de liquidación aunque el fijo esté en 30 o 60', () => {
  const fees = { comisionPct: 0.10, aplicaIva: true, iva: 0.21, derechosPct: 0.001 };
  const letter = LECAP_CONFIG_FALLBACK.find((row) => row.ticker === 'S29E7');
  const quote = calcLetraNeta(5000000, letter.dias, letter.tna, fees);
  assert.equal(letter.dias, 30);
  assert.equal(quote.dias, 30);
  assert.equal(quote.tnaBruta, 25.63);
});

test('conviene la tasa más alta, no el total en pesos de plazos distintos', () => {
  const fees = { comisionPct: 0.10, aplicaIva: true, iva: 0.21, derechosPct: 0.001 };
  const letra = calcLetraNeta(5000000, 30, 25.63, fees);
  const bank = calcPlazoFijoSimple(5000000, 60, 23.5);
  assert.ok(bank.total > letra.total);
  const rate = compareMacroLetraByRate(letra.tnaNeta, bank.tna);
  assert.equal(rate.winner, 'letra');
  assert.ok(rate.diffPp > 0);
});
