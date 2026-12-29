const test = require('node:test');
const assert = require('node:assert/strict');
const { calcChequeCosto, chequeCostoEjemplo } = require('./cheque-discount.js');
const {
  parseBcraMonetarias,
  bcraPanelFromSources,
  bcraSeriesByKey,
  yieldFromPayoff,
  buildChequeLecapQuotes,
  CHEQUE_LECAP_FLOWS,
  pickClosestByDays,
  sameTermPlacement,
  waitVerdict,
  chequeMavPromedioPonderado,
  chequeMavBucket,
  chequeMavTasaPorPlazo
} = require('./cheque-market.js');
const fs = require('node:fs');
const path = require('node:path');

test('el ejemplo del 28/10/2026 cierra a 60 y a 90 días', () => {
  const params = chequeCostoEjemplo();
  const a60 = calcChequeCosto(1000000, 60, params);
  const a90 = calcChequeCosto(1000000, 90, params);

  assert.equal(Math.round(a60.liquido), 952759);
  assert.equal(a60.tnaCostoPct, 30.16);
  assert.equal(a60.tnaSinIcdbPct, 26.33);

  assert.equal(Math.round(a90.liquido), 933346);
  assert.equal(a90.tnaCostoPct, 28.96);
  assert.equal(a90.tnaSinIcdbPct, 26.36);

  assert.ok(a60.teaCostoPct > a60.tnaCostoPct);
  assert.ok(a90.teaCostoPct > a90.tnaCostoPct);
  assert.equal(a60.mavCompra, 0);
  assert.ok(a60.mavVenta > 0);
  assert.ok(a60.alyc > 0);
  assert.equal(a60.ivaInteresesPesos, 0);
  assert.equal(a60.comisionBanco, 0);
  assert.equal(a60.avalSgr, 0);
  assert.equal(a60.sellos, 0);
});

test('sin el impuesto al cheque el líquido es el crédito y la TNA es la de la columna sin ICDB', () => {
  const params = Object.assign(chequeCostoEjemplo(), { icdbAlicuota: 0 });
  const quote = calcChequeCosto(1000000, 60, params);
  assert.equal(quote.icdb, 0);
  assert.equal(Math.round(quote.liquido * 100) / 100, Math.round(quote.preIcdb * 100) / 100);
  assert.equal(quote.tnaCostoPct, 26.33);
});

test('sin la casilla de FCI el impuesto al cheque sigue en el costo', () => {
  const quote = calcChequeCosto(1000000, 60, chequeCostoEjemplo());
  assert.equal(quote.cobroFciMoneyMarket, false);
  assert.ok(quote.icdbNeto > 0);
  assert.equal(quote.tnaCostoPct, 30.16);
  assert.equal(quote.tnaConIcdbPct, 30.16);
  assert.equal(quote.tnaSinIcdbPct, 26.33);
  assert.ok(quote.liquido < quote.preIcdb);
});

test('con el cobro a un FCI money market a 1 día el impuesto al cheque queda en cero', () => {
  const params = Object.assign(chequeCostoEjemplo(), { cobroFciMoneyMarket: true });
  const a60 = calcChequeCosto(1000000, 60, params);
  const a90 = calcChequeCosto(1000000, 90, params);

  assert.equal(a60.cobroFciMoneyMarket, true);
  assert.equal(a60.icdbNeto, 0);
  assert.ok(Math.abs(a60.liquido - a60.preIcdb) < 0.01);
  assert.equal(Math.round(a60.liquido), 958510);
  assert.equal(a60.tnaCostoPct, 26.33);
  assert.equal(a60.tnaSinIcdbPct, 26.33);
  assert.equal(a60.tnaConIcdbPct, 30.16);
  assert.ok(a60.icdbConImpuesto > 0);

  assert.equal(a90.icdbNeto, 0);
  assert.equal(Math.round(a90.liquido), 938979);
  assert.equal(a90.tnaCostoPct, 26.36);
  assert.equal(a90.tnaSinIcdbPct, 26.36);
  assert.equal(a90.tnaConIcdbPct, 28.96);
});

test('computar el 100% del impuesto deja el líquido en el crédito', () => {
  const full = calcChequeCosto(1000000, 60, chequeCostoEjemplo());
  const micro = calcChequeCosto(1000000, 60, Object.assign(chequeCostoEjemplo(), { computoGanancias: 1 }));
  assert.equal(Math.round(micro.icdbNeto * 100) / 100, 0);
  assert.ok(Math.abs(micro.liquido - full.preIcdb) < 0.01);
  assert.ok(micro.liquido > full.liquido);
});

test('el BCRA que no responde deja la foto cargada y lo marca', () => {
  const panel = bcraPanelFromSources(null);
  assert.equal(panel.status, 'cargado');
  assert.equal(panel.stale, true);
  const sola = bcraSeriesByKey(panel, 'solaFirma');
  const pf = bcraSeriesByKey(panel, 'pf30');
  assert.equal(sola.id, 1216);
  assert.equal(sola.valor, 31.35);
  assert.equal(sola.fecha, '2026-09-30');
  assert.equal(pf.id, 1207);
  assert.equal(pf.valor, 20.92);
  assert.equal(pf.fecha, '2026-10-26');
  const docs = bcraSeriesByKey(panel, 'documentosDescontados');
  assert.equal(docs.id, 1729);
  assert.equal(docs.valor, 28.93);
  assert.equal(docs.fecha, '2026-11-30');
});

test('una serie viva del BCRA pisa solo esa serie', () => {
  const live = parseBcraMonetarias({
    results: [
      { idVariable: 1207, ultFechaInformada: '2026-10-27', ultValorInformado: 21.1, descripcion: 'PF 30' }
    ]
  });
  const panel = bcraPanelFromSources(live);
  assert.equal(panel.status, 'parcial');
  assert.equal(bcraSeriesByKey(panel, 'pf30').fuente, 'bcra');
  assert.equal(bcraSeriesByKey(panel, 'pf30').valor, 21.1);
  assert.equal(bcraSeriesByKey(panel, 'solaFirma').fuente, 'cargado');
  assert.equal(bcraSeriesByKey(panel, 'solaFirma').stale, true);
  assert.equal(bcraSeriesByKey(panel, 'documentosDescontados').fuente, 'cargado');
  assert.equal(bcraSeriesByKey(panel, 'documentosDescontados').valor, 28.93);
});

test('la serie viva 1729 pisa el promedio bancario de documentos descontados', () => {
  const live = parseBcraMonetarias({
    results: [
      { idVariable: 1729, ultFechaInformada: '2026-12-31', ultValorInformado: 29.4, descripcion: 'Documentos descontados' }
    ]
  });
  const panel = bcraPanelFromSources(live);
  const docs = bcraSeriesByKey(panel, 'documentosDescontados');
  assert.equal(docs.fuente, 'bcra');
  assert.equal(docs.valor, 29.4);
  assert.equal(docs.fecha, '2026-12-31');
  assert.equal(docs.stale, false);
});

test('noviembre 2026 deja las tres TNA MAV y un promedio ponderado por volumen', () => {
  const src = fs.readFileSync(path.join(__dirname, 'config.js'), 'utf8');
  const config = new Function(`${src}\nreturn ZETA_CONFIG;`)();
  const refs = config.chequeDiscount.referenciasCheques;
  assert.equal(refs.periodo, 'noviembre 2026');
  assert.equal(refs.fuente, 'MAV, noviembre 2026');
  assert.equal(refs.avalado, 25.90);
  assert.equal(refs.garantiaMav, 25.27);
  assert.equal(refs.noGarantizado, 31.24);
  assert.equal(refs.volumenNoGarantizado, 1081366);
  assert.equal(refs.volumenAvalado, 278341);
  assert.equal(refs.volumenGarantiaMav, 25343);
  assert.equal(config.chequeDiscount.tipoDefault, 'noGarantizado');
  assert.equal(config.chequeDiscount.zeta.tnaDesc, 30.5);
  assert.equal(config.chequeDiscount.bank.tnaDesc, 28.93);
  assert.equal(config.chequeDiscount.bankLabel, 'Promedio bancario');
  assert.deepEqual(refs.plazos.noGarantizado, { corto: 28.5, medio: 30.5, largo: 34.7 });
  assert.deepEqual(refs.plazos.avalado, { corto: 24.5, medio: 25.7, largo: 27.4 });
  assert.deepEqual(refs.plazos.garantiaMav, { corto: 25.0, medio: 24.9, largo: 25.9 });
  assert.equal(config.chequeDiscount.costos.avalSgrPct, 0);
  const ponderado = chequeMavPromedioPonderado({
    noGarantizado: refs.noGarantizado,
    avalado: refs.avalado,
    garantiaMav: refs.garantiaMav
  }, {
    noGarantizado: refs.volumenNoGarantizado,
    avalado: refs.volumenAvalado,
    garantiaMav: refs.volumenGarantiaMav
  });
  assert.equal(ponderado, 30.06);
  assert.equal(refs.promedio, 30.06);
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  assert.match(html, /MAV · noviembre 2026/);
  assert.match(html, /id="cheque-tipo"/);
  assert.match(html, /Avalado \(SGR\)/);
  assert.match(html, /Garantizado MAV/);
  assert.match(html, /No garantizado/);
  assert.match(html, /Promedio no garantizado/);
  assert.match(html, /id="cheque-bucket-note"/);
  assert.match(html, /28,5%/);
  assert.match(html, /34,7%/);
  assert.doesNotMatch(html, /septiembre 2026/);
  assert.doesNotMatch(html, /Banco Macro/);
  const sim = fs.readFileSync(path.join(__dirname, 'simulator.js'), 'utf8');
  assert.match(sim, /Líquido a cobrar con \$\{scenario\.bankLabel\}/);
  assert.match(html, /id="cheque-hero-kicker"/);
});

test('el tramo MAV sale del plazo, sin interpolar', () => {
  assert.equal(chequeMavBucket(60).label, '0-60 días');
  assert.equal(chequeMavBucket(61).label, '61-120 días');
  assert.equal(chequeMavBucket(90).label, '61-120 días');
  assert.equal(chequeMavBucket(120).label, '61-120 días');
  assert.equal(chequeMavBucket(121).label, '121-365 días');
  assert.equal(chequeMavTasaPorPlazo('noGarantizado', 60).tna, 28.5);
  assert.equal(chequeMavTasaPorPlazo('noGarantizado', 90).tna, 30.5);
  assert.equal(chequeMavTasaPorPlazo('noGarantizado', 150).tna, 34.7);
  assert.equal(chequeMavTasaPorPlazo('avalado', 60).tna, 24.5);
  assert.equal(chequeMavTasaPorPlazo('avalado', 90).tna, 25.7);
  assert.equal(chequeMavTasaPorPlazo('garantiaMav', 60).tna, 25.0);
  assert.equal(chequeMavTasaPorPlazo('garantiaMav', 90).tna, 24.9);
  assert.equal(chequeMavTasaPorPlazo('noGarantizado', 60).tna !== 31.24, true);
});

test('a 60 y 90 días el tramo cambia el líquido contra el promedio bancario', () => {
  const costos = chequeCostoEjemplo();
  const banco60 = calcChequeCosto(1000000, 60, Object.assign({}, costos, { tna: 28.93 }));
  const noGar60 = calcChequeCosto(1000000, 60, Object.assign({}, costos, { tna: 28.5 }));
  const aval60 = calcChequeCosto(1000000, 60, Object.assign({}, costos, { tna: 24.5 }));
  const gar60 = calcChequeCosto(1000000, 60, Object.assign({}, costos, { tna: 25.0 }));
  assert.ok(aval60.liquido > banco60.liquido);
  assert.ok(gar60.liquido > banco60.liquido);
  assert.ok(noGar60.liquido > banco60.liquido);
  assert.equal(aval60.avalSgr, 0);

  const banco90 = calcChequeCosto(1000000, 90, Object.assign({}, costos, { tna: 28.93 }));
  const noGar90 = calcChequeCosto(1000000, 90, Object.assign({}, costos, { tna: 30.5 }));
  const aval90 = calcChequeCosto(1000000, 90, Object.assign({}, costos, { tna: 25.7 }));
  const gar90 = calcChequeCosto(1000000, 90, Object.assign({}, costos, { tna: 24.9 }));
  assert.ok(noGar90.liquido < banco90.liquido);
  assert.ok(aval90.liquido > banco90.liquido);
  assert.ok(gar90.liquido > banco90.liquido);
});

test('la TNA de la foto de letras reproduce lecap_tir y sin precio queda fechada', () => {
  const { chequePayoffForYield } = require('./cheque-market.js');
  CHEQUE_LECAP_FLOWS.forEach((flow) => {
    const payoff = chequePayoffForYield(flow);
    const y = yieldFromPayoff(flow.precio, payoff, flow.dias);
    assert.equal(Math.round(y.tna * 100) / 100, flow.tna);
    assert.equal(Math.round(y.tea * 100) / 100, flow.tea);
    assert.equal(Math.round(payoff * 100) / 100, flow.pagoFinal);
  });

  const stale = buildChequeLecapQuotes({ settlement: '2026-12-30' });
  assert.equal(stale.status, 'cargado');
  assert.equal(stale.stale, true);
  assert.equal(stale.asOf, '2026-12-29');
  assert.equal(stale.letters.length, CHEQUE_LECAP_FLOWS.length);
  assert.equal(stale.letters[0].dias, CHEQUE_LECAP_FLOWS[0].dias);
  assert.match(stale.flujoNota, /Secretaría de Finanzas/);
  assert.equal(stale.flujosNoConfirmados, false);

  const live = buildChequeLecapQuotes({
    settlement: '2026-12-30',
    data912Rows: [{ symbol: 'S29E7', c: 109.381, v: 10 }]
  });
  assert.equal(live.status, 'mixto');
  const s29 = live.letters.find((letter) => letter.ticker === 'S29E7');
  assert.equal(s29.fuente, 'data912');
  assert.equal(s29.stale, false);
  assert.equal(s29.tna, 25.63);
  assert.equal(s29.precio, 109.381);

  const ignoresAsk = buildChequeLecapQuotes({
    settlement: '2026-12-30',
    data912Rows: [{ symbol: 'S29E7', c: 109.381, v: 10, px_bid: 109.381, px_ask: 109.46 }]
  });
  assert.equal(ignoresAsk.letters.find((letter) => letter.ticker === 'S29E7').precio, 109.381);
  const other = live.letters.find((letter) => letter.ticker === 'S16F7');
  assert.equal(other.fuente, 'cargado');
  assert.equal(other.stale, true);
  assert.equal(other.dias, 48);
});

test('una letra ya vencida no entra y los días salen de la liquidación', () => {
  const { quoteCalendar } = require('./lecap-yields.js');
  const quotes = buildChequeLecapQuotes({
    settlement: '2026-12-09',
    data912Rows: [{ symbol: 'S29E7', c: 109.381, v: 10 }, { symbol: 'T15E7', c: 159.31, v: 4 }]
  });
  const tickers = quotes.letters.map((letter) => letter.ticker);
  assert.equal(tickers.includes('S30O6'), false);
  assert.equal(tickers.includes('S13N6'), false);
  assert.equal(tickers.includes('S30N6'), false);
  assert.equal(tickers.includes('S16A7'), true);
  assert.equal(tickers.includes('S31G7'), true);
  const t15 = quotes.letters.find((letter) => letter.ticker === 'T15E7');
  assert.equal(t15.fuente, 'data912');
  assert.equal(t15.dias, 37);
  assert.equal(t15.stale, false);
  const foto = quotes.letters.find((letter) => letter.ticker === 'S16F7');
  assert.equal(foto.fuente, 'cargado');
  assert.equal(foto.dias, 69);
  assert.equal(foto.tna, 25.99);
  assert.equal(quotes.liquidacion, '2026-12-09');

  const calendar = quoteCalendar(new Date('2026-12-07T21:56:00.000Z'));
  const desdeHoy = buildChequeLecapQuotes({ now: '2026-12-07T21:56:00.000Z' });
  desdeHoy.letters.forEach((letter) => {
    assert.ok(letter.dias > 0, letter.ticker);
    assert.ok(letter.vencimiento > calendar.settlement, letter.ticker);
  });
});

test('descontar a la TNA del ejemplo es más caro que esperar en caución o plazo fijo', () => {
  const quote = calcChequeCosto(1000000, 60, chequeCostoEjemplo());
  const caucion = waitVerdict(quote.tnaCosto, 21.3, 'caución');
  const pf = waitVerdict(quote.tnaCosto, 20.92, 'plazo fijo');
  assert.equal(caucion.kind, 'mas_caro');
  assert.match(caucion.texto, /más caro/);
  assert.equal(pf.kind, 'mas_caro');

  const barato = waitVerdict(20, 26, 'la letra');
  assert.equal(barato.kind, 'mas_barato');
  assert.match(barato.texto, /más barato/);

  const closest = pickClosestByDays(60, [
    { days: 30, tna: 23 },
    { days: 62, tna: 24, volume: 10 },
    { days: 61, tna: 22, volume: 5 }
  ]);
  assert.equal(closest.days, 61);

  const pesos = sameTermPlacement(quote.liquido, quote.monto, 60, 21.3);
  assert.ok(pesos.diferencia > 0);
});
