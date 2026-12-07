import test from 'node:test';
import assert from 'node:assert/strict';
import { quoteCalendar } from '../lecap-yields.js';

function jsonResponse(body, ok = true) {
  return {
    ok,
    status: ok ? 200 : 404,
    json: async () => body
  };
}

test('en feriado el plazo fijo queda en 21,67 y la caución en el cierre del 04/12', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.includes('depositos30Dias')) {
      return jsonResponse([
        { fecha: '2026-12-02', valor: 0.203 },
        { fecha: '2026-12-03', valor: 0.2167 }
      ]);
    }
    if (href.includes('cauciones/ars') || href.includes('/cauciones')) return jsonResponse([]);
    if (href.includes('plazoFijo')) return jsonResponse([]);
    if (href.includes('monetarias')) return jsonResponse({ results: [] });
    if (href.includes('historico')) return jsonResponse({ historico: [] });
    if (href.includes('data912') || href.includes('arg_notes') || href.includes('arg_bonds')) return jsonResponse([]);
    return jsonResponse([], false);
  };
  try {
    const { default: handler } = await import('./rates.js');
    const res = {
      statusCode: 200,
      body: undefined,
      setHeader() {},
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      }
    };
    await handler({}, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.rates.plazoFijoTNA, 21.67);
    assert.equal(res.body.rates.plazoFijoDetails.fuente, 'bcra');
    assert.equal(res.body.rates.plazoFijoDetails.fecha, '2026-12-03');
    assert.ok(res.body.sourcesChecked.includes('plazofijo_live'));
    assert.equal(res.body.rates.caucionDetails.fuente, 'referencia');
    assert.equal(res.body.rates.caucionDetails.fecha, '2026-12-04');
    assert.equal(res.body.rates.caucionDetails.vivo, false);
    assert.equal(res.body.rates.caucionByDays[7], 15.1);
    assert.equal(res.body.rates.caucionByDays[30], 20);
    const calendar = quoteCalendar(new Date());
    const tickers = res.body.rates.chequeLecaps.letters.map((letter) => letter.ticker);
    assert.equal(tickers.includes('S30O6'), false);
    assert.equal(tickers.includes('S13N6'), false);
    assert.equal(tickers.includes('S30N6'), false);
    res.body.rates.chequeLecaps.letters.forEach((letter) => {
      assert.ok(letter.dias > 0, letter.ticker);
      assert.ok(letter.vencimiento > calendar.settlement, letter.ticker);
    });
  } finally {
    globalThis.fetch = original;
  }
});
