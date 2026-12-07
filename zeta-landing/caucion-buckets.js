/**
 * Curva de caución colocadora ARS → baldes del simulador (3 / 7 / 10 / 15 / 30).
 *
 * Fuente primaria: POST BYMA open.bymadata `.../free/cauciones` (filas ARS).
 * `trade`, `vwap`, `bidPrice` y `offerPrice` vienen en TNA decimal (0.212 = 21,2%).
 * Se usa `trade` si es > 0, si no `vwap`, si no el promedio de punta bid y offer.
 *
 * Cada fila cae en el balde más cercano si está a lo sumo a 3 días.
 * Si dos filas caen en el mismo balde, gana la de plazo más cercano y, en empate, la de mayor volumen.
 * Los baldes sin fila viva conservan el fallback de config.js.
 *
 * ArgentinaDatos `/v1/finanzas/cauciones/ars` es un snapshot de la rueda (IOL).
 * Cuando el worker no tiene títulos devuelve []. Esas filas, si aparecen, ya vienen en puntos de TNA.
 */

var CAUCION_BUCKETS = [3, 7, 10, 15, 30];
var CAUCION_BUCKET_WINDOW_DAYS = 3;

function finiteOrNull(value) {
  var n = Number(value);
  return isFinite(n) ? n : null;
}

function decimalFromBymaLive(row) {
  var trade = finiteOrNull(row.trade);
  var vwap = finiteOrNull(row.vwap);
  var bid = finiteOrNull(row.bidPrice);
  var offer = finiteOrNull(row.offerPrice);
  if (trade != null && trade > 0) return trade;
  if (vwap != null && vwap > 0) return vwap;
  if (bid != null && bid > 0 && offer != null && offer > 0) return (bid + offer) / 2;
  return null;
}

function decimalFromBymaPrevious(row) {
  var prev = finiteOrNull(row.previousClosingPrice);
  var close = finiteOrNull(row.closingPrice);
  var settle = finiteOrNull(row.previousSettlementPrice);
  if (prev != null && prev > 0) return prev;
  if (close != null && close > 0) return close;
  if (settle != null && settle > 0) return settle;
  return null;
}

function tnaPointsFromBymaRow(row, mode) {
  if (!row) return null;
  var decimal = mode === 'previous' ? decimalFromBymaPrevious(row) : decimalFromBymaLive(row);
  if (decimal == null) return null;
  var points = decimal * 100;
  if (points < 5 || points > 80) return null;
  return Math.round(points * 10) / 10;
}

function tnaPointsFromArgentinaDatosRow(row) {
  if (!row) return null;
  var raw = finiteOrNull(row.tna != null ? row.tna : (row.tasaActual != null ? row.tasaActual : (row.tasaPromedio != null ? row.tasaPromedio : row.ultimo)));
  if (raw == null || raw <= 10 || raw >= 120) return null;
  return Math.round(raw * 10) / 10;
}

function nearestCaucionBucket(days) {
  var best = null;
  var bestDelta = Infinity;
  for (var i = 0; i < CAUCION_BUCKETS.length; i++) {
    var delta = Math.abs(days - CAUCION_BUCKETS[i]);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = CAUCION_BUCKETS[i];
    }
  }
  if (best == null || bestDelta > CAUCION_BUCKET_WINDOW_DAYS) return null;
  return best;
}

function bucketCaucionQuotes(quotes, fallback) {
  var out = {};
  var base = fallback || {};
  for (var i = 0; i < CAUCION_BUCKETS.length; i++) {
    var key = CAUCION_BUCKETS[i];
    var seed = finiteOrNull(base[key]);
    if (seed != null) out[key] = seed;
  }

  var bestByBucket = {};
  (quotes || []).forEach(function (quote) {
    if (!quote || quote.tna == null || quote.days == null) return;
    var bucket = nearestCaucionBucket(quote.days);
    if (bucket == null) return;
    var delta = Math.abs(quote.days - bucket);
    var volume = finiteOrNull(quote.volume) || 0;
    var current = bestByBucket[bucket];
    if (!current || delta < current.delta || (delta === current.delta && volume > current.volume)) {
      bestByBucket[bucket] = { tna: quote.tna, delta: delta, volume: volume };
    }
  });

  var filled = 0;
  CAUCION_BUCKETS.forEach(function (bucket) {
    if (!bestByBucket[bucket]) return;
    out[bucket] = bestByBucket[bucket].tna;
    filled += 1;
  });

  return { caucionByDays: out, filledBuckets: filled };
}

function quotesFromBymaRows(rows, options) {
  var mode = options && options.mode === 'previous' ? 'previous' : 'live';
  var quotes = [];
  if (!Array.isArray(rows)) return quotes;
  rows.forEach(function (row) {
    if (!row || row.denominationCcy !== 'ARS') return;
    var days = finiteOrNull(row.daysToMaturity);
    var tna = tnaPointsFromBymaRow(row, mode);
    if (days == null || days <= 0 || tna == null) return;
    quotes.push({
      days: days,
      tna: tna,
      volume: finiteOrNull(row.tradeVolume) || 0
    });
  });
  return quotes;
}

function caucionSessionDate(rows) {
  var best = null;
  (rows || []).forEach(function (row) {
    var raw = row && (row.fechaOperacion || row.fecha || row.date);
    var match = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw || ''));
    if (!match) return;
    if (!best || match[1] > best) best = match[1];
  });
  return best;
}

// Último cierre que se pudo leer, rueda BYMA del 04/12/2026.
// TNA de cierre (última operación), no el promedio ponderado por monto.
// Fuente: LaRueda /datos/cauciones/ (esa página sigue mostrando la rueda
// cuando BYMA y ArgentinaDatos devuelven []). El gráfico de
// CAUCION-PESOS-7D cierra 15,1 ese día; el 03/12 había cerrado 25,0.
// Los montos coinciden con el panel público de IOL de esa fecha.
// Es el último recurso: si hay una rueda más nueva, no se usa.
var CAUCION_LAST_RESORT_QUOTES = [
  { days: 5, tna: 18.0, volume: 6613458211535 },
  { days: 6, tna: 14.0, volume: 19363321955 },
  { days: 7, tna: 15.1, volume: 77404829142 },
  { days: 10, tna: 17.1, volume: 9085865456 },
  { days: 11, tna: 16.0, volume: 1915426238 },
  { days: 12, tna: 18.0, volume: 1143019412 },
  { days: 13, tna: 17.5, volume: 1869056375 },
  { days: 14, tna: 20.1, volume: 7327380821 },
  { days: 17, tna: 20.0, volume: 2780090687 },
  { days: 18, tna: 17.5, volume: 142906779 },
  { days: 19, tna: 18.6, volume: 183860814 },
  { days: 24, tna: 21.5, volume: 1127374539 },
  { days: 25, tna: 22.5, volume: 349831105 },
  { days: 26, tna: 19.0, volume: 310683877 },
  { days: 31, tna: 20.0, volume: 8973624033 },
  { days: 32, tna: 19.0, volume: 363927076 },
  { days: 33, tna: 23.6, volume: 109911681 },
  { days: 34, tna: 22.5, volume: 170313645 },
  { days: 35, tna: 22.2, volume: 373104508 }
];

function caucionLastResort() {
  var quotes = CAUCION_LAST_RESORT_QUOTES.map(function (quote) {
    return { days: quote.days, tna: quote.tna, volume: quote.volume, fuente: 'config' };
  });
  var curve = bucketCaucionQuotes(quotes, {});
  return {
    fecha: '2026-12-04',
    fuente: 'referencia',
    vivo: false,
    quotes: quotes,
    caucionByDays: curve.caucionByDays
  };
}

function quotesFromArgentinaDatosRows(rows) {
  var quotes = [];
  if (!Array.isArray(rows)) return quotes;
  rows.forEach(function (row) {
    var days = finiteOrNull(row && (row.plazo != null ? row.plazo : row.dias));
    var tna = tnaPointsFromArgentinaDatosRow(row);
    if (days == null || days <= 0 || tna == null) return;
    quotes.push({ days: days, tna: tna, volume: finiteOrNull(row.montoContado) || 0 });
  });
  return quotes;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    CAUCION_BUCKETS: CAUCION_BUCKETS,
    CAUCION_BUCKET_WINDOW_DAYS: CAUCION_BUCKET_WINDOW_DAYS,
    tnaPointsFromBymaRow: tnaPointsFromBymaRow,
    bucketCaucionQuotes: bucketCaucionQuotes,
    quotesFromBymaRows: quotesFromBymaRows,
    quotesFromArgentinaDatosRows: quotesFromArgentinaDatosRows,
    caucionSessionDate: caucionSessionDate,
    caucionLastResort: caucionLastResort
  };
}
