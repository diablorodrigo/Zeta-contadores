const test = require('node:test');
const assert = require('node:assert/strict');
const ZETA_CONFIG = require('vm').runInNewContext(require('fs').readFileSync(__dirname + '/config.js', 'utf8') + ';ZETA_CONFIG');

const {
  pickMacroBand,
  calcLetraNeta,
  calcPlazoFijoSimple,
  resolveMacroLetraHorizon,
  macroComparisonDays,
  defaultMacroComparableLetter
} = require('./macro-vs-letra.js');
const { LECAP_CONFIG_FALLBACK } = require('./lecap-yields.js');

test('plazo fijo Macro a 30 días: 20% desde $5 M y 19,5% por debajo (PDF Macro 28/10/2026)', () => {
  const bands = ZETA_CONFIG.macroVsLetra.bands;
  assert.equal(pickMacroBand(bands, 5000000, 30).tna, 20);
  assert.equal(pickMacroBand(bands, 4999999, 30).tna, 19.5);
  assert.equal(ZETA_CONFIG.macroVsLetra.verificadoAl, '2026-10-28');
});

const CLOSE_2912 = new Date('2026-12-29T21:00:00.000Z');
const OPEN_3012 = new Date('2026-12-30T15:00:00.000Z');

test('el 29/12 el default compara S29E7 y el plazo fijo a 30 días desde la liquidación', () => {
  const pick = resolveMacroLetraHorizon(LECAP_CONFIG_FALLBACK, {
    mode: 'letra',
    today: CLOSE_2912,
    minDias: 30
  });
  assert.equal(pick.letter.ticker, 'S29E7');
  assert.equal(pick.letter.dias, 30);
  assert.equal(pick.letter.diasHoy, 31);
  assert.equal(pick.plazo, 30);
  assert.equal(macroComparisonDays(pick, 31), 30);
  assert.equal(pickMacroBand(ZETA_CONFIG.macroVsLetra.bands, 5000000, 30).tna, 20);

  const fees = { comisionPct: 0.10, aplicaIva: true, iva: 0.21, derechosPct: 0.001 };
  const letra = calcLetraNeta(5000000, 30, 25.63, fees);
  const bank = calcPlazoFijoSimple(5000000, 30, 20);
  assert.equal(letra.dias, bank.dias);
  assert.ok(letra.total > bank.total);
});

test('cuando S29E7 baja de 30 días desde la liquidación el default pasa a S16F7', () => {
  const pick = resolveMacroLetraHorizon(LECAP_CONFIG_FALLBACK, {
    mode: 'letra',
    today: OPEN_3012,
    minDias: 30
  });
  const s29 = pick.menu.find((letter) => letter.ticker === 'S29E7');
  assert.equal(s29.dias, 25);
  assert.equal(pick.letter.ticker, 'S16F7');
  assert.ok(pick.letter.dias >= 30);
  assert.equal(defaultMacroComparableLetter(pick.menu, 30).ticker, 'S16F7');
});

test('si se elige a mano una letra bajo 30 días no se inventa un plazo fijo', () => {
  const pick = resolveMacroLetraHorizon(LECAP_CONFIG_FALLBACK, {
    mode: 'letra',
    ticker: 'S29E7',
    today: OPEN_3012,
    minDias: 30
  });
  assert.equal(pick.letter.ticker, 'S29E7');
  assert.equal(pick.letter.dias, 25);
  assert.equal(pick.reason, 'bajo-minimo');
  assert.equal(pick.comparable, true);
  assert.equal(macroComparisonDays(pick, 25), 25);
  assert.equal(pickMacroBand(ZETA_CONFIG.macroVsLetra.bands, 5000000, 25), null);
});

test('modo por plazo de 60 días no estira la letra ni el plazo fijo al plazo tipeado', () => {
  const pick = resolveMacroLetraHorizon(LECAP_CONFIG_FALLBACK, {
    mode: 'plazo',
    plazoDays: 60,
    today: CLOSE_2912,
    minDias: 30
  });
  assert.equal(pick.letter.ticker, 'S26F7');
  assert.equal(pick.letter.dias, 58);
  assert.equal(pick.fit, true);
  assert.equal(pick.comparable, true);
  assert.equal(macroComparisonDays(pick, 60), 58);

  const lejos = resolveMacroLetraHorizon(LECAP_CONFIG_FALLBACK, {
    mode: 'plazo',
    plazoDays: 90,
    today: CLOSE_2912,
    minDias: 30
  });
  assert.equal(lejos.fit, false);
  assert.equal(lejos.comparable, false);
  assert.equal(macroComparisonDays(lejos, 90), 90);
});
