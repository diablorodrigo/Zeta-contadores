/**
 * Referencias para decidir si conviene descontar un cheque o esperar.
 *
 * BCRA Estadísticas v4.0, sin clave:
 *   GET https://api.bcra.gob.ar/estadisticas/v4.0/monetarias?limit=3000
 * Si no responde, queda la última foto fechada de cada serie.
 *
 * Letras: el precio sale de Data912 GET /live/arg_notes, último operado.
 * El pago final es el de la TEM de licitación de la Secretaría de Finanzas,
 * capitalizada 30/360, contrastado con el flujo publicado. La TNA y la TEA
 * usan ese payoff sin redondear. Sin precio en vivo se muestra la foto del
 * 29/12/2026, con su fecha, y no se la presenta como cotización de hoy.
 * Una letra con vencimiento en o antes de la liquidación no entra, ni en
 * la foto ni con precio vivo. Los días se cuentan desde esa liquidación.
 */

var BCRA_SERIES = [
  { id: 1216, key: 'solaFirma', label: 'Documentos a sola firma', hint: 'Techo de referencia', unit: 'tna' },
  { id: 1729, key: 'documentosDescontados', label: 'Documentos descontados, sector privado', hint: 'Promedio bancario a tasa fija', unit: 'tna' },
  { id: 13, key: 'adelantos', label: 'Adelantos en cuenta corriente', hint: '1 a 7 días, desde $10 M', unit: 'tna' },
  { id: 44, key: 'tamar', label: 'TAMAR bancos privados', unit: 'tna' },
  { id: 7, key: 'badlar', label: 'BADLAR bancos privados', unit: 'tna' },
  { id: 1189, key: 'pfTotal', label: 'Plazo fijo en pesos, total', unit: 'tna' },
  { id: 1192, key: 'pfOtrasPj', label: 'Plazo fijo, otras personas jurídicas', unit: 'tna' },
  { id: 1207, key: 'pf30', label: 'Plazo fijo a 30 días', unit: 'tna' },
  { id: 1346, key: 'stockDescuento', label: 'Stock de descuento de documentos', hint: 'Sector privado', unit: 'millones' }
];

var BCRA_FALLBACK = {
  consultado: '2026-10-28',
  series: {
    1216: { fecha: '2026-09-30', valor: 31.35 },
    1729: { fecha: '2026-11-30', valor: 28.93 },
    13: { fecha: '2026-10-26', valor: 25.05 },
    44: { fecha: '2026-10-26', valor: 24.125 },
    7: { fecha: '2026-10-26', valor: 22.1875 },
    1189: { fecha: '2026-10-26', valor: 21.84 },
    1192: { fecha: '2026-10-26', valor: 22.48 },
    1207: { fecha: '2026-10-26', valor: 20.92 },
    1346: { fecha: '2026-10-23', valor: 7924004 }
  }
};

var CHEQUE_LECAP_AS_OF = '2026-12-29';
var CHEQUE_LECAP_LIQUIDACION = '2026-12-30';
var CHEQUE_LECAP_FLUJO_NOTA = 'Los pagos finales salen de la TEM de licitación de la Secretaría de Finanzas, capitalizada 30/360, y coinciden con el flujo publicado.';

// pagoFinal es el flujo publicado (2 decimales). La TNA y la TEA usan el
// payoff técnico de temPct y emision. Precio: último operado Data912 del
// 29/12/2026. TEM y emisión de BONCAP: ficha BYMA.
var CHEQUE_LECAP_FLOWS = [
  { ticker: 'T15E7', vencimiento: '2027-01-15', emision: '2025-01-31', temPct: 2.05, pagoFinal: 161.10, dias: 16, precio: 159.31, volumen: 47651378005, tna: 25.69, tea: 29.10 },
  { ticker: 'S29E7', vencimiento: '2027-01-29', emision: '2026-08-31', temPct: 2.25, pagoFinal: 111.68, dias: 30, precio: 109.381, volumen: 87941966756, tna: 25.63, tea: 28.87 },
  { ticker: 'S16F7', vencimiento: '2027-02-16', emision: '2026-11-30', temPct: 2.20, pagoFinal: 105.67, dias: 48, precio: 102.175, volumen: 34516266514, tna: 25.99, tea: 29.12 },
  { ticker: 'S26F7', vencimiento: '2027-02-26', emision: '2026-10-30', temPct: 2.10, pagoFinal: 108.37, dias: 58, precio: 104.03, volumen: 5540732836, tna: 26.24, tea: 29.31 },
  { ticker: 'S16A7', vencimiento: '2027-04-16', emision: '2026-12-15', temPct: 2.36, pagoFinal: 109.86, dias: 107, precio: 101.83, volumen: 33300296592, tna: 26.92, tea: 29.57 },
  { ticker: 'T30A7', vencimiento: '2027-04-30', emision: '2025-10-31', temPct: 2.55, pagoFinal: 157.34, dias: 121, precio: 144.32, volumen: 22856112178, tna: 27.22, tea: 29.77 },
  { ticker: 'T31Y7', vencimiento: '2027-05-31', emision: '2025-12-15', temPct: 2.40, pagoFinal: 151.56, dias: 152, precio: 136.29, volumen: 7914757520, tna: 26.91, tea: 29.05 },
  { ticker: 'T30J7', vencimiento: '2027-06-30', emision: '2026-01-16', temPct: 2.58, pagoFinal: 156.04, dias: 182, precio: 137.22, volumen: 2493454427, tna: 27.50, tea: 29.40 },
  { ticker: 'S16L7', vencimiento: '2027-07-16', emision: '2026-11-30', temPct: 2.50, pagoFinal: 120.44, dias: 198, precio: 104.10, volumen: 5328251601, tna: 28.94, tea: 30.84 },
  { ticker: 'S31G7', vencimiento: '2027-08-31', emision: '2026-12-15', temPct: 2.60, pagoFinal: 124.49, dias: 244, precio: 103.29, volumen: 30251200904, tna: 30.70, tea: 32.21 }
];

function chequeMarketFinite(value) {
  var n = Number(value);
  return isFinite(n) ? n : null;
}

function parseBcraMonetarias(payload) {
  var results = payload && payload.results;
  if (!Array.isArray(results)) return null;
  var byId = {};
  results.forEach(function (row) {
    if (!row || row.idVariable == null) return;
    var valor = chequeMarketFinite(row.ultValorInformado);
    if (valor == null) return;
    byId[row.idVariable] = {
      id: row.idVariable,
      fecha: row.ultFechaInformada || null,
      valor: valor,
      descripcion: row.descripcion || ''
    };
  });
  return byId;
}

function bcraPanelFromSources(liveById) {
  var series = BCRA_SERIES.map(function (spec) {
    var live = liveById && liveById[spec.id];
    var fallback = BCRA_FALLBACK.series[spec.id];
    var useLive = !!(live && chequeMarketFinite(live.valor) != null);
    var src = useLive ? live : fallback;
    return {
      id: spec.id,
      key: spec.key,
      label: spec.label,
      hint: spec.hint || '',
      unit: spec.unit,
      valor: src ? src.valor : null,
      fecha: src ? src.fecha : null,
      fuente: useLive ? 'bcra' : 'cargado',
      stale: !useLive
    };
  });
  var anyLive = series.some(function (row) { return row.fuente === 'bcra'; });
  var anyStale = series.some(function (row) { return row.stale; });
  var status = 'cargado';
  if (anyLive && !anyStale) status = 'bcra';
  else if (anyLive) status = 'parcial';
  return {
    status: status,
    stale: anyStale,
    asOf: anyLive ? null : BCRA_FALLBACK.consultado,
    series: series
  };
}

function bcraSeriesByKey(panel, key) {
  var series = panel && panel.series;
  if (!Array.isArray(series)) return null;
  for (var i = 0; i < series.length; i++) {
    if (series[i].key === key) return series[i];
  }
  return null;
}

function priceFromData912Row(row) {
  if (!row) return null;
  var last = chequeMarketFinite(row.c);
  if (last != null && last > 0) return last;
  var bid = chequeMarketFinite(row.px_bid);
  var ask = chequeMarketFinite(row.px_ask);
  if (bid != null && ask != null && bid > 0 && ask > 0) return (bid + ask) / 2;
  if (ask != null && ask > 0) return ask;
  if (bid != null && bid > 0) return bid;
  return null;
}

function chequeDays30360(issueIso, maturityIso) {
  var issue = /^(\d{4})-(\d{2})-(\d{2})$/.exec(issueIso || '');
  var maturity = /^(\d{4})-(\d{2})-(\d{2})$/.exec(maturityIso || '');
  if (!issue || !maturity) return null;
  var d1 = Number(issue[3]);
  var d2 = Number(maturity[3]);
  if (d1 === 31) d1 = 30;
  if (d2 === 31 && d1 >= 30) d2 = 30;
  return (Number(maturity[1]) - Number(issue[1])) * 360
    + (Number(maturity[2]) - Number(issue[2])) * 30
    + (d2 - d1);
}

function chequePayoffForYield(flow) {
  var tem = chequeMarketFinite(flow && flow.temPct);
  var days = chequeDays30360(flow && flow.emision, flow && flow.vencimiento);
  if (tem != null && tem > 0 && days != null && days > 0) {
    return 100 * Math.pow(1 + tem / 100, days / 30);
  }
  var exact = chequeMarketFinite(flow && flow.pagoFinalExact);
  if (exact != null && exact > 0) return exact;
  return chequeMarketFinite(flow && flow.pagoFinal);
}

function chequeDaysBetween(fromIso, toIso) {
  var from = Date.parse(String(fromIso || '') + 'T00:00:00Z');
  var to = Date.parse(String(toIso || '') + 'T00:00:00Z');
  if (!isFinite(from) || !isFinite(to)) return null;
  return Math.round((to - from) / 86400000);
}

function yieldFromPayoff(precio, pagoFinal, dias) {
  var px = chequeMarketFinite(precio);
  var pago = chequeMarketFinite(pagoFinal);
  var days = chequeMarketFinite(dias);
  if (!(px > 0) || !(pago > 0) || !(days > 0)) return null;
  var growth = pago / px;
  return {
    tna: (growth - 1) * 365 / days * 100,
    tea: (Math.pow(growth, 365 / days) - 1) * 100
  };
}

function snapshotLecapLetter(flow) {
  return {
    ticker: flow.ticker,
    vencimiento: flow.vencimiento,
    pagoFinal: flow.pagoFinal,
    pagoFinalExact: chequePayoffForYield(flow),
    dias: flow.dias,
    precio: flow.precio,
    volumen: flow.volumen,
    tna: flow.tna,
    tea: flow.tea,
    fuente: 'cargado',
    stale: true,
    asOf: CHEQUE_LECAP_AS_OF,
    flujosNoConfirmados: false
  };
}

function chequeSettlementIso(source) {
  if (source && source.settlement) return source.settlement;
  var now = source && source.now ? new Date(source.now) : new Date();
  var calendar = null;
  if (typeof quoteCalendar === 'function') calendar = quoteCalendar(now);
  else if (typeof require === 'function') {
    try {
      calendar = require('./lecap-yields.js').quoteCalendar(now);
    } catch (error) {
      calendar = null;
    }
  }
  return calendar && calendar.settlement ? calendar.settlement : null;
}

function buildChequeLecapQuotes(input) {
  var source = input || {};
  var flows = source.flows || CHEQUE_LECAP_FLOWS;
  var rows = Array.isArray(source.data912Rows) ? source.data912Rows : [];
  var priceByTicker = {};
  rows.forEach(function (row) {
    if (!row || !row.symbol) return;
    var px = priceFromData912Row(row);
    if (px == null) return;
    priceByTicker[String(row.symbol).toUpperCase()] = {
      precio: px,
      volumen: chequeMarketFinite(row.v) || 0
    };
  });

  var settlement = chequeSettlementIso(source);
  var letters = [];
  var liveCount = 0;
  var staleCount = 0;
  flows.forEach(function (flow) {
    var dias = settlement ? chequeDaysBetween(settlement, flow.vencimiento) : null;
    // Vencida el día de liquidación o antes: no entra en ninguna rama.
    if (settlement && !(dias > 0)) return;
    var live = priceByTicker[String(flow.ticker).toUpperCase()];
    if (live && dias > 0) {
      var y = yieldFromPayoff(live.precio, chequePayoffForYield(flow), dias);
      if (!y) return;
      liveCount += 1;
      letters.push({
        ticker: flow.ticker,
        vencimiento: flow.vencimiento,
        pagoFinal: flow.pagoFinal,
        pagoFinalExact: chequePayoffForYield(flow),
        dias: dias,
        precio: live.precio,
        volumen: live.volumen,
        tna: Math.round(y.tna * 100) / 100,
        tea: Math.round(y.tea * 100) / 100,
        fuente: 'data912',
        stale: false,
        asOf: null,
        flujosNoConfirmados: false
      });
      return;
    }
    staleCount += 1;
    var letter = snapshotLecapLetter(flow);
    // La TNA de la foto se conserva (es la observada ese día). Los días, no:
    // se cuentan desde la liquidación de ahora.
    if (dias > 0) letter.dias = dias;
    letters.push(letter);
  });

  var status = 'cargado';
  if (liveCount && staleCount) status = 'mixto';
  else if (liveCount) status = 'data912';
  return {
    status: status,
    stale: staleCount > 0 || liveCount === 0,
    asOf: liveCount && !staleCount ? null : CHEQUE_LECAP_AS_OF,
    liquidacion: settlement || CHEQUE_LECAP_LIQUIDACION,
    flujosNoConfirmados: false,
    flujoNota: CHEQUE_LECAP_FLUJO_NOTA,
    letters: letters
  };
}

function pickClosestByDays(targetDays, rows) {
  var target = chequeMarketFinite(targetDays);
  if (!(target > 0) || !Array.isArray(rows)) return null;
  var best = null;
  rows.forEach(function (row) {
    if (!row) return;
    var days = chequeMarketFinite(row.days != null ? row.days : row.dias);
    var tna = chequeMarketFinite(row.tna);
    if (!(days > 0) || tna == null) return;
    var delta = Math.abs(days - target);
    var volume = chequeMarketFinite(row.volume != null ? row.volume : row.volumen) || 0;
    if (!best || delta < best.delta || (delta === best.delta && volume > best.volume)) {
      best = {
        days: days,
        tna: tna,
        tea: chequeMarketFinite(row.tea),
        volume: volume,
        delta: delta,
        ticker: row.ticker || null,
        label: row.label || null,
        stale: !!row.stale,
        fuente: row.fuente || null,
        asOf: row.asOf || null,
        vencimiento: row.vencimiento || null
      };
    }
  });
  return best;
}

function caucionQuotesFromBuckets(buckets) {
  var out = [];
  if (!buckets) return out;
  Object.keys(buckets).forEach(function (key) {
    var days = chequeMarketFinite(key);
    var tna = chequeMarketFinite(buckets[key]);
    if (!(days > 0) || tna == null) return;
    out.push({ days: days, tna: tna, volume: 0, fuente: 'config' });
  });
  return out;
}

function sameTermPlacement(liquido, nominal, dias, tnaAlt) {
  var net = chequeMarketFinite(liquido);
  var vn = chequeMarketFinite(nominal);
  var days = chequeMarketFinite(dias);
  var tna = chequeMarketFinite(tnaAlt);
  if (!(net > 0) || !(vn > 0) || !(days > 0) || tna == null) return null;
  var colocado = net * (1 + (tna / 100) * (days / 365));
  return {
    colocado: colocado,
    diferencia: vn - colocado
  };
}

var CHEQUE_MAV_VOLUMENES = {
  noGarantizado: 1081366,
  avalado: 278341,
  garantiaMav: 25343
};

var CHEQUE_MAV_TASAS_PLAZO = {
  noGarantizado: { corto: 28.5, medio: 30.5, largo: 34.7 },
  avalado: { corto: 24.5, medio: 25.7, largo: 27.4 },
  garantiaMav: { corto: 25.0, medio: 24.9, largo: 25.9 }
};

function chequeMavBucket(days) {
  var d = chequeMarketFinite(days);
  if (!(d > 0)) return null;
  if (d <= 60) return { key: 'corto', label: '0-60 días', tramo: 'corto' };
  if (d <= 120) return { key: 'medio', label: '61-120 días', tramo: 'medio' };
  if (d <= 365) return { key: 'largo', label: '121-365 días', tramo: 'largo' };
  return null;
}

function chequeMavTasaPorPlazo(tipo, days, table) {
  var bucket = chequeMavBucket(days);
  var rates = (table || CHEQUE_MAV_TASAS_PLAZO)[tipo];
  if (!bucket || !rates) return null;
  var tna = chequeMarketFinite(rates[bucket.key]);
  if (tna == null) return null;
  return {
    tna: tna,
    bucket: bucket.key,
    label: bucket.label,
    tramo: bucket.tramo,
    tipo: tipo
  };
}

function chequeMavPromedioPonderado(tasas, volumenes) {
  var rates = tasas || {};
  var vols = volumenes || CHEQUE_MAV_VOLUMENES;
  var keys = ['noGarantizado', 'avalado', 'garantiaMav'];
  var sumVol = 0;
  var sum = 0;
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i];
    var tna = chequeMarketFinite(rates[key]);
    var vol = chequeMarketFinite(vols[key]);
    if (tna == null || !(vol > 0)) return null;
    sumVol += vol;
    sum += tna * vol;
  }
  if (!(sumVol > 0)) return null;
  return Math.round((sum / sumVol) * 100) / 100;
}

function waitVerdict(costTna, altTna, altLabel) {
  var cost = chequeMarketFinite(costTna);
  var alt = chequeMarketFinite(altTna);
  var name = altLabel || 'la alternativa';
  if (cost == null || alt == null) {
    return {
      kind: 'sin_dato',
      diff: null,
      texto: 'No hay tasa vigente para comparar con ' + name + '.'
    };
  }
  var diff = Math.round((cost - alt) * 100) / 100;
  if (diff > 0.05) {
    return {
      kind: 'mas_caro',
      diff: diff,
      texto: 'Descontar es más caro que esperar en ' + name
    };
  }
  if (diff < -0.05) {
    return {
      kind: 'mas_barato',
      diff: diff,
      texto: 'Descontar es más barato que esperar en ' + name
    };
  }
  return {
    kind: 'parecido',
    diff: diff,
    texto: 'Descontar y esperar en ' + name + ' salen parecidos'
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    BCRA_SERIES: BCRA_SERIES,
    BCRA_FALLBACK: BCRA_FALLBACK,
    CHEQUE_LECAP_FLOWS: CHEQUE_LECAP_FLOWS,
    CHEQUE_LECAP_AS_OF: CHEQUE_LECAP_AS_OF,
    CHEQUE_LECAP_FLUJO_NOTA: CHEQUE_LECAP_FLUJO_NOTA,
    parseBcraMonetarias: parseBcraMonetarias,
    bcraPanelFromSources: bcraPanelFromSources,
    bcraSeriesByKey: bcraSeriesByKey,
    priceFromData912Row: priceFromData912Row,
    chequePayoffForYield: chequePayoffForYield,
    yieldFromPayoff: yieldFromPayoff,
    buildChequeLecapQuotes: buildChequeLecapQuotes,
    pickClosestByDays: pickClosestByDays,
    caucionQuotesFromBuckets: caucionQuotesFromBuckets,
    sameTermPlacement: sameTermPlacement,
    waitVerdict: waitVerdict,
    CHEQUE_MAV_VOLUMENES: CHEQUE_MAV_VOLUMENES,
    CHEQUE_MAV_TASAS_PLAZO: CHEQUE_MAV_TASAS_PLAZO,
    chequeMavBucket: chequeMavBucket,
    chequeMavTasaPorPlazo: chequeMavTasaPorPlazo,
    chequeMavPromedioPonderado: chequeMavPromedioPonderado
  };
}
