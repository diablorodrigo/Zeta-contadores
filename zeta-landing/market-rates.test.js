const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { publishedTnaPoints } = require('./rate-scale.js');
const { caucionLastResort, quotesFromBymaRows } = require('./caucion-buckets.js');

test('depósitos a 30 días acepta fracción y puntos, y mantiene el rango', () => {
  assert.equal(publishedTnaPoints(0.2167), 21.67);
  assert.equal(publishedTnaPoints('0.2167'), 21.67);
  assert.equal(publishedTnaPoints(21.67), 21.67);
  assert.equal(publishedTnaPoints(19.5), 19.5);
  assert.equal(publishedTnaPoints(0.195), 19.5);
  assert.equal(publishedTnaPoints(0.1), null);
  assert.equal(publishedTnaPoints(10), null);
  assert.equal(publishedTnaPoints(95), null);
  assert.equal(publishedTnaPoints(0), null);
});

test('el respaldo de caución es el cierre del 04/12/2026 y coincide con config.js', () => {
  const resort = caucionLastResort();
  assert.equal(resort.fecha, '2026-12-04');
  assert.equal(resort.fuente, 'referencia');
  assert.equal(resort.vivo, false);
  assert.deepEqual(resort.caucionByDays, { 3: 18, 7: 15.1, 10: 17.1, 15: 20.1, 30: 20 });
  const src = fs.readFileSync(path.join(__dirname, 'config.js'), 'utf8');
  const config = new Function(`${src}\nreturn ZETA_CONFIG;`)();
  assert.deepEqual(config.marketRates.caucionByDays, resort.caucionByDays);
  assert.equal(config.marketRates.caucionDetails.fecha, '2026-12-04');
  assert.equal(config.marketRates.caucionDetails.fuente, 'referencia');
});

test('sin operaciones BYMA no inventa una tasa, y el cierre anterior sí entra', () => {
  const row = {
    denominationCcy: 'ARS',
    daysToMaturity: 7,
    trade: 0,
    vwap: 0,
    bidPrice: 0,
    offerPrice: 0,
    previousClosingPrice: 0.151,
    closingPrice: 0,
    tradeVolume: 10
  };
  assert.deepEqual(quotesFromBymaRows([row]), []);
  assert.deepEqual(quotesFromBymaRows([row], { mode: 'previous' }), [
    { days: 7, tna: 15.1, volume: 10 }
  ]);
});
