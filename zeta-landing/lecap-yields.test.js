const test = require('node:test');
const assert = require('node:assert/strict');
const {
  payoffExactFromTem,
  resolveLecapTerms,
  buildLecapCurve,
  quoteCalendar,
  mergeLecapPrices,
  parseTemPct,
  pickLecapForPlazo,
  resolveLecapHorizon,
  tradableLecaps,
  LECAP_CONFIG_FALLBACK
} = require('./lecap-yields.js');

const FRIDAY_CLOSE = new Date('2026-10-24T15:30:00.000Z');

const DATA912_FRIDAY = [
  { symbol: 'S30O6', c: 134.989, v: 2003653702, px_bid: 134.96, px_ask: 134.989 },
  { symbol: 'S13N6', c: 108.435, v: 52681184620, px_bid: 108.435, px_ask: 108.438 },
  { symbol: 'S30N6', c: 127.09, v: 48797594850, px_bid: 127.07, px_ask: 127.09 },
  { symbol: 'S29E7', c: 104.932, v: 4051084049, px_bid: 104.932, px_ask: 104.95 },
  { symbol: 'S2N6D', c: 0.07, v: 20000 },
  { symbol: 'X30N6', c: 129, v: 1000 },
  { symbol: 'D30O6', c: 152800, v: 1000 }
];

test('el payoff contractual redondeado coincide con el flujo publicado', () => {
  const cases = [
    ['S30O6', 2.55, '2025-10-31', '2026-10-30', 135.28],
    ['S13N6', 2.10, '2026-06-30', '2026-11-13', 109.65],
    ['S30N6', 2.30, '2025-12-15', '2026-11-30', 129.89],
    ['S29E7', 2.25, '2026-08-31', '2027-01-29', 111.68],
    ['S16F7', 2.20, '2026-11-30', '2027-02-16', 105.67],
    ['S26F7', 2.10, '2026-10-30', '2027-02-26', 108.37],
    ['S16A7', 2.36, '2026-12-15', '2027-04-16', 109.86],
    ['S16L7', 2.50, '2026-11-30', '2027-07-16', 120.44],
    ['S31G7', 2.60, '2026-12-15', '2027-08-31', 124.49]
  ];
  cases.forEach(([ticker, tem, issue, maturity, cents]) => {
    const exact = payoffExactFromTem(tem, issue, maturity);
    assert.equal(Math.round(exact * 100) / 100, cents, ticker);
  });
});

test('la ficha sin TEM usa la tasa verificada y no asume VN 100', () => {
  const s13 = resolveLecapTerms('S13N6', {
    fechaEmision: '2026-06-30 00:00:00.0',
    fechaVencimiento: '2026-11-13 00:00:00.0',
    interes: 'Pagarán una tasa efectiva mensual capitalizable mensualmente hasta el vencimiento del instrumento.',
    denominacion: 'LETRA DEL TESORO NACIONAL CAPITALIZABLE EN PESOS'
  });
  assert.equal(s13.temPct, 2.10);
  assert.equal(s13.temSource, 'tem_verificada');
  assert.equal(s13.payoffPor100, 109.65);

  const unknown = resolveLecapTerms('S31Z9', {
    fechaEmision: '2026-01-01 00:00:00.0',
    fechaVencimiento: '2026-06-30 00:00:00.0',
    interes: 'A descuento.',
    denominacion: 'LETRA'
  });
  assert.equal(unknown, null);

  const parsed = parseTemPct('Tasa efectiva mensual: 2,30 %');
  assert.equal(parsed, 2.30);
  const fromFicha = resolveLecapTerms('S30N6', {
    fechaEmision: '2025-12-15 00:00:00.0',
    fechaVencimiento: '2026-11-30 00:00:00.0',
    interes: 'Tasa efectiva mensual: 2,30 %',
    denominacion: 'LETRA DEL TESORO NACIONAL CAPITALIZABLE EN PESOS'
  });
  assert.equal(fromFicha.temSource, 'byma_ficha');
  assert.equal(fromFicha.payoffPor100, 129.89);
});

test('un sábado usa el cierre del viernes y la liquidación del lunes', () => {
  const calendar = quoteCalendar(FRIDAY_CLOSE);
  assert.equal(calendar.artDate, '2026-10-24');
  assert.equal(calendar.tradeDate, '2026-10-23');
  assert.equal(calendar.settlement, '2026-10-26');
  assert.equal(calendar.marketOpen, false);

  const mondayOpen = quoteCalendar(new Date('2026-10-26T15:00:00.000Z'));
  assert.equal(mondayOpen.artDate, '2026-10-26');
  assert.equal(mondayOpen.tradeDate, '2026-10-26');
  assert.equal(mondayOpen.settlement, '2026-10-27');
  assert.equal(mondayOpen.marketOpen, true);

  const beforeBell = quoteCalendar(new Date('2026-10-26T13:00:00.000Z'));
  assert.equal(beforeBell.marketOpen, false);
  assert.equal(beforeBell.tradeDate, '2026-10-23');

  const bancario = quoteCalendar(new Date('2026-11-06T15:00:00.000Z'));
  assert.equal(bancario.tradeDate, '2026-11-06');
  assert.equal(bancario.marketOpen, true);
  assert.equal(bancario.settlement, '2026-11-11');
});

test('Data912 manda el precio y un trade en cero de BYMA no lo pisa', () => {
  const merged = mergeLecapPrices(DATA912_FRIDAY, [
    {
      symbol: 'S30N6',
      settlementType: '2',
      denominationCcy: 'ARS',
      trade: 0,
      vwap: 0,
      bidPrice: 0,
      offerPrice: 0,
      closingPrice: 0,
      previousClosingPrice: 0
    },
    {
      symbol: 'S10N5',
      settlementType: '2',
      denominationCcy: 'ARS',
      trade: 101.5,
      closingPrice: 101.5,
      tradeVolume: 10
    }
  ]);
  assert.equal(merged.S30N6.price, 127.09);
  assert.equal(merged.S30N6.source, 'data912');
  assert.equal(merged.S10N5.source, 'byma');
  assert.equal(merged.S2N6D, undefined);
  assert.equal(merged.X30N6, undefined);
});

test('la curva del 24/10/2026 calcula TNA, TEA y TIR de cada letra', () => {
  const curve = buildLecapCurve({
    now: FRIDAY_CLOSE,
    data912Rows: DATA912_FRIDAY,
    bymaRows: [],
    fichas: {}
  });
  assert.ok(curve);
  assert.equal(curve.marketOpen, false);
  assert.equal(curve.source, 'data912');
  assert.equal(curve.reference.ticker, 'S30N6');
  assert.equal(curve.reference.dias, 35);
  assert.equal(curve.reference.tna, 22.96);
  assert.deepEqual(
    curve.letters.map((letter) => letter.ticker),
    ['S30O6', 'S13N6', 'S30N6', 'S29E7']
  );

  const byTicker = Object.fromEntries(curve.letters.map((letter) => [letter.ticker, letter]));
  assert.equal(byTicker.S30O6.dias, 4);
  assert.equal(byTicker.S30O6.payoffPor100, 135.28);
  assert.equal(byTicker.S30O6.tna, 19.55);
  assert.equal(byTicker.S30O6.tea, 21.57);
  assert.equal(byTicker.S30O6.tir, 21.57);

  assert.equal(byTicker.S13N6.dias, 18);
  assert.equal(byTicker.S13N6.payoffPor100, 109.65);
  // Precio = último operado (108,435), no el ask (108,438).
  assert.equal(byTicker.S13N6.precio, 108.435);
  assert.equal(byTicker.S13N6.precioFuente, 'ultimo');
  assert.equal(byTicker.S13N6.tna, 22.75);
  assert.equal(byTicker.S13N6.tea, 25.38);
  assert.equal(byTicker.S13N6.tir, byTicker.S13N6.tea);

  assert.equal(byTicker.S30N6.dias, 35);
  assert.equal(byTicker.S30N6.payoffPor100, 129.89);
  assert.equal(byTicker.S30N6.tna, 22.96);
  assert.equal(byTicker.S30N6.tea, 25.50);
  assert.equal(byTicker.S30N6.tir, 25.50);

  assert.equal(byTicker.S29E7.dias, 95);
  assert.equal(byTicker.S29E7.payoffPor100, 111.68);
  assert.equal(byTicker.S29E7.precio, 104.932);
  assert.equal(byTicker.S29E7.tna, 24.73);
  assert.equal(byTicker.S29E7.tea, 27.08);
});

test('bajo 30 días no se usa como referencia si hay una letra que llega al plazo fijo', () => {
  const onlyShort = buildLecapCurve({
    now: FRIDAY_CLOSE,
    data912Rows: DATA912_FRIDAY.filter((row) => row.symbol === 'S30O6' || row.symbol === 'S13N6'),
    bymaRows: [],
    fichas: {}
  });
  assert.equal(onlyShort.reference.ticker, 'S30O6');
  assert.equal(onlyShort.letters.length, 2);

  const nearest = buildLecapCurve({
    now: FRIDAY_CLOSE,
    referenceMinDays: 0,
    data912Rows: DATA912_FRIDAY,
    bymaRows: [],
    fichas: {}
  });
  assert.equal(nearest.reference.ticker, 'S30O6');
});

const MENU_TODAY = '2026-10-26';

const MENU_LETTERS = [
  { ticker: 'S30O6', maturity: '2026-10-30', tna: 19.55, dias: 4 },
  { ticker: 'S13N6', maturity: '2026-11-13', tna: 22.75, dias: 18 },
  { ticker: 'S30N6', maturity: '2026-11-30', tna: 22.96, dias: 35 },
  { ticker: 'S29E7', maturity: '2027-01-29', tna: 24.73, dias: 95 },
  { ticker: 'S31L5', maturity: '2026-10-25', vencimiento: '25/10/2026', tna: 40, dias: 12 }
];

test('plazo corto de 15 días elige la letra más cercana y no una fija', () => {
  const pick = pickLecapForPlazo(MENU_LETTERS, 15, { today: MENU_TODAY });
  assert.equal(pick.today, MENU_TODAY);
  assert.equal(pick.letter.ticker, 'S13N6');
  assert.equal(pick.letter.diasHoy, 18);
  assert.equal(pick.gapDays, 3);
  assert.equal(pick.fit, true);
  assert.equal(pick.reason, 'calza');
  assert.ok(pick.menu.every((letter) => letter.ticker !== 'S31L5'));
  assert.equal(pick.menu.length, 4);
});

test('plazo de 60 días ofrece la más cercana pero no la da por calce', () => {
  const pick = pickLecapForPlazo(MENU_LETTERS, 60, { today: MENU_TODAY });
  assert.equal(pick.letter.ticker, 'S30N6');
  assert.equal(pick.letter.diasHoy, 35);
  assert.equal(pick.gapDays, -25);
  assert.equal(pick.absGap, 25);
  assert.equal(pick.fit, false);
  assert.equal(pick.reason, 'lejos');
  assert.equal(pick.maxGapDays, 15);
});

test('un plazo mayor a la última letra no se compara como si esa letra lo cubriera', () => {
  const pick = pickLecapForPlazo(MENU_LETTERS, 200, { today: MENU_TODAY });
  assert.equal(pick.letter.ticker, 'S29E7');
  assert.equal(pick.letter.diasHoy, 95);
  assert.equal(pick.gapDays, -105);
  assert.equal(pick.fit, false);
  assert.equal(pick.reason, 'lejos');
});

test('una letra ya vencida se descarta aunque el respaldo le deje días positivos', () => {
  const menu = tradableLecaps(LECAP_CONFIG_FALLBACK, '2026-12-29');
  assert.ok(menu.every((letter) => letter.ticker !== 'S30O6'));
  assert.ok(menu.every((letter) => letter.ticker !== 'S13N6'));
  assert.ok(menu.every((letter) => letter.ticker !== 'S30N6'));
  assert.equal(menu[0].ticker, 'S29E7');
  assert.equal(menu[0].diasHoy, 31);
  assert.deepEqual(menu.map((letter) => letter.ticker), ['S29E7', 'S16F7', 'S26F7', 'S16A7', 'S16L7', 'S31G7']);

  const pick = pickLecapForPlazo(MENU_LETTERS, 10, { today: MENU_TODAY, ticker: 'S31L5' });
  assert.equal(pick.manual, false);
  assert.notEqual(pick.letter.ticker, 'S31L5');
  assert.equal(pick.letter.ticker, 'S30O6');
  assert.equal(pick.letter.diasHoy, 4);

  const curve = buildLecapCurve({
    now: new Date('2026-11-02T15:00:00.000Z'),
    data912Rows: DATA912_FRIDAY,
    bymaRows: [],
    fichas: {}
  });
  assert.ok(curve.letters.every((letter) => letter.ticker !== 'S30O6'));
});

test('modo por letra fija el plazo en los días reales al vencimiento', () => {
  const cases = [
    ['S13N6', 18],
    ['S30N6', 35],
    ['S29E7', 95]
  ];
  cases.forEach(([ticker, days]) => {
    const horizon = resolveLecapHorizon(MENU_LETTERS, {
      mode: 'letra',
      ticker,
      today: MENU_TODAY,
      plazoDays: 7
    });
    assert.equal(horizon.mode, 'letra');
    assert.equal(horizon.letter.ticker, ticker);
    assert.equal(horizon.letter.diasHoy, days);
    assert.equal(horizon.plazo, days);
    assert.equal(horizon.fit, true);
    assert.equal(horizon.reason, 'por-letra');
  });
});

test('modo por plazo sigue eligiendo la más cercana y marca cuando no calza', () => {
  const sixty = resolveLecapHorizon(MENU_LETTERS, {
    mode: 'plazo',
    plazoDays: 60,
    today: MENU_TODAY
  });
  assert.equal(sixty.mode, 'plazo');
  assert.equal(sixty.letter.ticker, 'S30N6');
  assert.equal(sixty.plazo, 60);
  assert.equal(sixty.letter.diasHoy, 35);
  assert.equal(sixty.fit, false);

  const exact = resolveLecapHorizon(MENU_LETTERS, {
    mode: 'plazo',
    plazoDays: 35,
    today: MENU_TODAY
  });
  assert.equal(exact.letter.ticker, 'S30N6');
  assert.equal(exact.fit, true);
  assert.equal(exact.plazo, exact.letter.diasHoy);
});

test('modo por letra descarta una vencida y usa los días de la que queda', () => {
  const horizon = resolveLecapHorizon(MENU_LETTERS, {
    mode: 'letra',
    ticker: 'S31L5',
    today: MENU_TODAY
  });
  assert.notEqual(horizon.letter.ticker, 'S31L5');
  assert.equal(horizon.plazo, horizon.letter.diasHoy);
  assert.ok(horizon.plazo >= 1);
  assert.equal(horizon.letter.ticker, 'S30N6');
});

test('si las dos fuentes vienen vacías no se inventa una curva', () => {
  const curve = buildLecapCurve({
    now: FRIDAY_CLOSE,
    data912Rows: [{ symbol: 'S30N6', c: 0, px_bid: 0, px_ask: 0 }],
    bymaRows: [{ symbol: 'S30N6', settlementType: '2', denominationCcy: 'ARS', trade: 0 }],
    fichas: {}
  });
  assert.equal(curve, null);
});

test('un sábado la referencia de 30 días sigue siendo S30N6 aunque la liquidación sea el lunes', () => {
  // Sábado 31/10/2026: liquida lunes 2/11, S30N6 tiene 28 días de liquidación pero 30 corridos.
  const curve = buildLecapCurve({ data912Rows: DATA912_FRIDAY, now: new Date('2026-10-31T23:00:00.000Z') });
  assert.equal(curve.reference.ticker, 'S30N6');
  assert.equal(curve.reference.diasHoy, 30);
});

test('auditoría 30/10: último de Data912, liquidación 02/11, TNA, TEM de mercado y neta', () => {
  const { calcLetraNeta } = require('./macro-vs-letra.js');
  const rows = [
    { symbol: 'S13N6', c: 108.907, v: 1, px_bid: 108.877, px_ask: 108.907 },
    { symbol: 'S30N6', c: 127.63, v: 1, px_bid: 127.603, px_ask: 127.630 },
    { symbol: 'S29E7', c: 105.38, v: 1, px_bid: 105.360, px_ask: 105.380 }
  ];
  const curve = buildLecapCurve({ now: new Date('2026-10-31T00:37:00.000Z'), data912Rows: rows, bymaRows: [], fichas: {} });
  const by = Object.fromEntries(curve.letters.map((l) => [l.ticker, l]));
  const fees = { comisionPct: 0.10, aplicaIva: true, iva: 0.21, derechosPct: 0.001 };
  const cases = [['S30N6', 28, 23.06, 21.44, 1.90], ['S13N6', 11, 22.68, 18.61, 1.88], ['S29E7', 88, 24.82, 24.28, 2.00]];
  for (const [t, dias, tna, neta, tem] of cases) {
    assert.equal(by[t].settlement, '2026-11-02');
    assert.equal(by[t].dias, dias);
    assert.equal(by[t].tna, tna);
    assert.equal(by[t].temMercado, tem);
    assert.equal(by[t].precioFuente, 'ultimo');
    // La TNA se aplica a los mismos días desde la liquidación, no a diasHoy.
    const q = calcLetraNeta(1000000, by[t].dias, by[t].tna, fees);
    assert.ok(Math.abs(q.tnaNeta - neta) < 0.015, t + ' ' + q.tnaNeta);
    // Interés = VF técnico/precio, sin inflar por los días del fin de semana.
    const directo = 1000000 * (by[t].payoffExact / by[t].precio / (1 + 0.00122) - 1);
    assert.ok(Math.abs(q.interes - directo) < 10); // TNA redondeada a 2 decimales
  }
});

test('con último operado no se usa el ask, y sin último queda el medio', () => {
  const merged = mergeLecapPrices([
    { symbol: 'S29E7', c: 109.381, v: 1, px_bid: 109.381, px_ask: 109.46 },
    { symbol: 'S30N6', c: 0, v: 1, px_bid: 127.4, px_ask: 127.6 }
  ], []);
  assert.equal(merged.S29E7.price, 109.381);
  assert.equal(merged.S29E7.priceField, 'ultimo');
  assert.equal(merged.S30N6.price, 127.5);
  assert.equal(merged.S30N6.priceField, 'promedio');
});

test('BYMA usa el trade aunque el offer esté abierto', () => {
  const quote = require('./lecap-yields.js').priceFromBymaLebacRow({
    symbol: 'S29E7',
    settlementType: '2',
    denominationCcy: 'ARS',
    trade: 109.381,
    offerPrice: 109.46,
    bidPrice: 109.381,
    tradeVolume: 10
  });
  assert.equal(quote.price, 109.381);
  assert.equal(quote.priceField, 'ultimo');
});

test('S29E7 al cierre del 29/12 usa último 109,381 y payoff sin redondear', () => {
  const { yieldFromPrice, payoffExactFromTem } = require('./lecap-yields.js');
  const exact = payoffExactFromTem(2.25, '2026-08-31', '2027-01-29');
  assert.ok(exact > 111.68);
  const rounded = yieldFromPrice(109.381, 111.68, 30);
  const technical = yieldFromPrice(109.381, exact, 30);
  assert.equal(rounded.tna, 25.57);
  assert.equal(technical.tna, 25.63);
  assert.equal(technical.tea, 28.87);
  const curve = buildLecapCurve({
    now: new Date('2026-12-29T21:00:00.000Z'),
    data912Rows: [{ symbol: 'S29E7', c: 109.381, v: 1, px_bid: 109.381, px_ask: 109.46 }],
    bymaRows: [],
    fichas: {}
  });
  assert.equal(curve.reference.precio, 109.381);
  assert.equal(curve.reference.precioFuente, 'ultimo');
  assert.equal(curve.reference.payoffPor100, 111.68);
  assert.equal(curve.reference.tna, 25.63);
});

test('el 7/12/2026 no hubo rueda: el último cierre es el viernes 4/12', () => {
  const cal = quoteCalendar(new Date('2026-12-07T21:56:00.000Z'));
  assert.equal(cal.artDate, '2026-12-07');
  assert.equal(cal.tradeDate, '2026-12-04');
  assert.equal(cal.marketOpen, false);
  assert.equal(cal.settlement, '2026-12-09');
});

test('el respaldo LECAP ya no trae letras vencidas y cubre las vigentes al 29/12/2026', () => {
  const { LECAP_CONFIG_FALLBACK, LECAP_VERIFIED_TERMS } = require('./lecap-yields.js');
  ['S30O6', 'S13N6', 'S30N6'].forEach((ticker) => {
    assert.ok(!LECAP_CONFIG_FALLBACK.some((l) => l.ticker === ticker), ticker);
  });
  assert.deepEqual(
    LECAP_CONFIG_FALLBACK.map((l) => l.ticker),
    ['S29E7', 'S16F7', 'S26F7', 'S16A7', 'S16L7', 'S31G7']
  );
  assert.equal(LECAP_CONFIG_FALLBACK.find((l) => l.ticker === 'S29E7').precio, 109.381);
  assert.equal(LECAP_CONFIG_FALLBACK.find((l) => l.ticker === 'S29E7').precioFuente, 'ultimo');
  assert.equal(LECAP_CONFIG_FALLBACK.find((l) => l.ticker === 'S29E7').tna, 25.63);
  assert.equal(LECAP_VERIFIED_TERMS.S16A7.temPct, 2.36);
  assert.equal(LECAP_VERIFIED_TERMS.S31G7.temPct, 2.60);
});

test('sin ficha, las LECAP nuevas entran con la TEM de licitación y el payoff publicado', () => {
  const rows = [
    { symbol: 'S29E7', c: 109.381, v: 1, px_bid: 109.381, px_ask: 109.46 },
    { symbol: 'S16F7', c: 102.175, v: 1, px_bid: 102.172, px_ask: 102.175 },
    { symbol: 'S26F7', c: 104.03, v: 1, px_bid: 104.011, px_ask: 104.03 },
    { symbol: 'S16A7', c: 101.83, v: 1, px_bid: 101.79, px_ask: 101.83 },
    { symbol: 'S16L7', c: 104.10, v: 1, px_bid: 104.081, px_ask: 104.10 },
    { symbol: 'S31G7', c: 103.29, v: 1, px_bid: 103.23, px_ask: 103.29 },
    { symbol: 'X29E7', c: 108.477, v: 1, px_bid: 108.46, px_ask: 108.477 },
    { symbol: 'T15E7', c: 159.31, v: 1, px_bid: 159.31, px_ask: 159.40 }
  ];
  const curve = buildLecapCurve({
    now: new Date('2026-12-29T21:00:00.000Z'),
    data912Rows: rows,
    bymaRows: [],
    fichas: {}
  });
  assert.ok(curve);
  assert.deepEqual(
    curve.letters.map((letter) => letter.ticker),
    ['S29E7', 'S16F7', 'S26F7', 'S16A7', 'S16L7', 'S31G7']
  );
  const byTicker = Object.fromEntries(curve.letters.map((letter) => [letter.ticker, letter]));
  assert.equal(byTicker.S16A7.payoffPor100, 109.86);
  assert.equal(byTicker.S16A7.temPct, 2.36);
  assert.equal(byTicker.S16A7.temSource, 'tem_verificada');
  assert.equal(byTicker.S31G7.payoffPor100, 124.49);
  assert.equal(byTicker.S31G7.maturity, '2027-08-31');
  assert.equal(curve.reference.ticker, 'S29E7');
  assert.equal(byTicker.S29E7.precio, 109.381);
  assert.equal(byTicker.S29E7.precioFuente, 'ultimo');
  assert.equal(byTicker.S29E7.tna, 25.63);
  const tnas = curve.letters.map((letter) => letter.tna);
  tnas.forEach((tna) => {
    assert.ok(tna > 20 && tna < 35, String(tna));
  });
});
