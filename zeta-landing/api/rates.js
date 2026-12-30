/**
 * VERCEL SERVERLESS FUNCTION: /api/rates
 *
 * Extrae y consolida:
 * 1. Cauciones ARS por plazo (3, 7, 10, 15, 30). Fuente primaria: BYMA
 *    open.bymadata (POST .../free/cauciones, con excludeZeroPxAndQty en
 *    false: si no, un feriado devuelve []). Si la rueda no tiene operaciones,
 *    se usa el cierre anterior que traiga la fila. ArgentinaDatos
 *    /v1/finanzas/cauciones/ars queda como respaldo y se fecha con
 *    fechaOperacion, no con hoy. Si las dos vienen vacías, queda el último
 *    cierre guardado en esta instancia y, si no hay, la rueda del 04/12/2026.
 * 2. Tasa de plazo fijo promedio (BCRA, depositos30Dias).
 * 3. Tramos de plazo fijo de BANCO MACRO (ArgentinaDatos /tasas/plazoFijo),
 *    para la comparación contra la letra corta. Si no viene la entidad, el
 *    cliente sigue con los presets de config.js.
 * 4. LECAP corta. Precio: último operado de Data912 /live/arg_notes y, si esa
 *    especie no viene, BYMA /free/lebacs (24 hs). TNA, TEA y TIR salen del
 *    precio, el vencimiento y el payoff capitalizado sin redondear (ficha BYMA
 *    o TEM de licitación ya contrastada). Si las dos fuentes fallan, queda el
 *    respaldo de este archivo.
 * 5. FCI de liquidez inmediata (Balanz Capital Money Market, clase A,
 *    T+0, pesos). La TNA sale de la cuotaparte CNV vía ArgentinaDatos,
 *    ventana de 7 días corridos. Si falla, queda el respaldo de este archivo.
 * 6. Tasa corporativa en dólares (5% fija).
 * 7. Referencias del descuento de cheques: series BCRA v4.0 (sin clave) y
 *    TNA/TEA de LECAP/Boncap con precio Data912 y pago final contractual.
 *    Si el BCRA o Data912 no responden, la respuesta trae la última foto
 *    fechada. Las tasas MAV de cheques no salen de esta función: se cargan
 *    a mano. El promedio bancario de descuento sí sale de la serie BCRA 1729.
 *
 * Los baldes de caución sin fila viva no se inventan: quedan en el fallback.
 * Cache: 30 minutos (1800 segundos).
 */

// Import estático a propósito. Vercel compila estas funciones a CommonJS
// y un require armado con import.meta no sobrevive esa compilación: Node
// aborta al cargar el archivo (HTTP 500 FUNCTION_INVOCATION_FAILED).
import { readFile, writeFile } from 'node:fs/promises';
import {
  bucketCaucionQuotes,
  quotesFromBymaRows,
  quotesFromArgentinaDatosRows,
  caucionLastResort,
  caucionSessionDate
} from '../caucion-buckets.js';
import { macroBandsFromArgentinaDatos } from '../macro-vs-letra.js';
import {
  LECAP_VERIFIED_TERMS,
  LECAP_CONFIG_FALLBACK,
  buildLecapCurve,
  lecapDetailsFromReference,
  mergeLecapPrices,
  quoteCalendar,
  tradableLecaps
} from '../lecap-yields.js';
import { tnaFromCuotapartes } from '../broker-costs.js';
import { publishedTnaPoints } from '../rate-scale.js';
import {
  parseBcraMonetarias,
  bcraPanelFromSources,
  buildChequeLecapQuotes
} from '../cheque-market.js';

const BYMA_CAUCIONES_URL = 'https://open.bymadata.com.ar/vanoms-be-core/rest/api/bymadata/free/cauciones';
const BYMA_LEBACS_URL = 'https://open.bymadata.com.ar/vanoms-be-core/rest/api/bymadata/free/lebacs';
const BYMA_FICHA_URL = 'https://open.bymadata.com.ar/vanoms-be-core/rest/api/bymadata/free/bnown/fichatecnica/especies/general';
const DATA912_NOTES_URL = 'https://data912.com/live/arg_notes';
const DATA912_BONDS_URL = 'https://data912.com/live/arg_bonds';
const ARGENTINA_DATOS_CAUCIONES_URL = 'https://api.argentinadatos.com/v1/finanzas/cauciones/ars';
const DEPOSITOS_30_URL = 'https://api.argentinadatos.com/v1/finanzas/tasas/depositos30Dias';
const PLAZO_FIJO_ENTIDADES_URL = 'https://api.argentinadatos.com/v1/finanzas/tasas/plazoFijo';
const FCI_HISTORICO_URL = 'https://api.argentinadatos.com/v1/finanzas/fci/fondos/balanz-capital-money-market-clase-a/historico';
const BCRA_MONETARIAS_URL = 'https://api.bcra.gob.ar/estadisticas/v4.0/monetarias?limit=3000';

const FCI_NOMBRE = 'Balanz Capital Money Market - Clase A';
// La instancia de Vercel no tiene disco durable. /tmp vive mientras el
// contenedor sigue caliente: alcanza para el feriado siguiente a una rueda
// que esta misma instancia llegó a ver. El frío vuelve al cierre guardado
// en caucionLastResort.
const CAUCION_MEMORY_PATH = '/tmp/zeta-caucion-last.json';
let caucionMemory = null;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');
  res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate=60');

  const resort = caucionLastResort();
  const fallbackRates = {
    // Último recurso: rueda del 04/12/2026. Igual que config.js.
    caucionByDays: { ...resort.caucionByDays },
    caucionDetails: { fuente: 'referencia', fecha: resort.fecha, vivo: false },
    plazoFijoTNA: 19.5,
    plazoFijoDetails: { fuente: 'referencia', fecha: null },
    // Respaldo ("referencia") si Data912 y BYMA no traen precio. Cierre del
    // 29/12/2026, Data912, último operado, liquidación 30/12. Referencia S29E7
    // (30 días): TNA 25,63%, TEA 28,87%, TEM de mercado 2,11% (la de emisión
    // es 2,25%). Paga 111,68 cada 100 nominales el 29/01/2027. La TNA usa el
    // payoff sin redondear (111,684903).
    lecapTNA: 25.63,
    lecapDetails: {
      ticker: "S29E7",
      maturity: "2027-01-29",
      vencimiento: "29/01/2027",
      nombre: "LECAP Vto. 29/01/2027",
      diasAlVencimiento: 30,
      settlement: "2026-12-30",
      precio: 109.381,
      precioFuente: "ultimo",
      payoffPor100: 111.68,
      temPct: 2.25,
      temMercado: 2.11,
      tna: 25.63,
      tea: 28.87,
      tir: 28.87,
      fuente: "config"
    },
    lecaps: [],
    usdRateAnnual: 5.0,
    fciTNA: 18.28,
    fciDetails: {
      nombre: FCI_NOMBRE,
      tna: 18.28,
      fecha: '2026-10-22',
      fechaInicio: '2026-10-15',
      dias: 7,
      vcp: 12720.788,
      vcpInicio: 12676.343,
      plazoRescateDias: 0,
      fuente: 'config'
    },
    bcra: bcraPanelFromSources(null),
    chequeLecaps: buildChequeLecapQuotes({}),
    caucionQuotes: resort.quotes
  };

  try {
    const liveRates = { ...fallbackRates, caucionByDays: { ...fallbackRates.caucionByDays } };
    const sourcesChecked = [];

    const [bymaRows, argentinaRows, depositos, entidades, lecapCurve, fciQuote, bcraPayload] = await Promise.all([
      fetchBymaCaucionesArs(),
      fetchJson(ARGENTINA_DATOS_CAUCIONES_URL, 3500),
      fetchJson(DEPOSITOS_30_URL, 3500),
      fetchJson(PLAZO_FIJO_ENTIDADES_URL, 3500),
      loadLecapCurve(),
      loadFciQuote(),
      fetchJson(BCRA_MONETARIAS_URL, 5000)
    ]);

    const calendar = quoteCalendar(new Date());
    const bymaLive = quotesFromBymaRows(bymaRows);
    const bymaPrevious = bymaLive.length ? [] : quotesFromBymaRows(bymaRows, { mode: 'previous' });
    const argentinaQuotes = Array.isArray(argentinaRows) && argentinaRows.length
      ? quotesFromArgentinaDatosRows(argentinaRows)
      : [];
    let caucionPick = null;
    if (bymaLive.length) {
      caucionPick = {
        quotes: bymaLive,
        fuente: 'byma',
        fecha: calendar.tradeDate,
        vivo: calendar.marketOpen,
        sourceName: 'cauciones_byma'
      };
    } else if (bymaPrevious.length) {
      caucionPick = {
        quotes: bymaPrevious,
        fuente: 'byma',
        fecha: calendar.tradeDate,
        vivo: false,
        sourceName: 'cauciones_byma_cierre'
      };
    } else if (argentinaQuotes.length) {
      caucionPick = {
        quotes: argentinaQuotes,
        fuente: 'argentinadatos',
        fecha: caucionSessionDate(argentinaRows),
        vivo: false,
        sourceName: 'cauciones_argentinadatos'
      };
    } else {
      const remembered = await recallCaucionClose();
      if (remembered && remembered.fecha > resort.fecha) {
        caucionPick = {
          quotes: remembered.quotes,
          fuente: remembered.fuente || 'byma',
          fecha: remembered.fecha,
          vivo: false,
          sourceName: 'cauciones_memoria'
        };
      }
    }
    if (caucionPick) {
      const curve = bucketCaucionQuotes(caucionPick.quotes, resort.caucionByDays);
      if (curve.filledBuckets > 0) {
        liveRates.caucionByDays = curve.caucionByDays;
        liveRates.caucionQuotes = caucionPick.quotes.map((quote) => ({
          days: quote.days,
          tna: quote.tna,
          volume: quote.volume || 0,
          fuente: caucionPick.fuente === 'referencia' ? 'config' : caucionPick.fuente
        }));
        liveRates.caucionDetails = {
          fuente: caucionPick.fuente,
          fecha: caucionPick.fecha || null,
          vivo: !!caucionPick.vivo
        };
        sourcesChecked.push(caucionPick.sourceName);
        if (caucionPick.fuente !== 'referencia' && caucionPick.sourceName !== 'cauciones_memoria') {
          await rememberCaucionClose({
            quotes: liveRates.caucionQuotes,
            fuente: caucionPick.fuente,
            fecha: caucionPick.fecha
          });
        }
      }
    }

    if (Array.isArray(depositos) && depositos.length > 0) {
      const latest = depositos[depositos.length - 1];
      const tnaPf = publishedTnaPoints(latest.valor != null ? latest.valor : latest.tna);
      if (tnaPf != null) {
        liveRates.plazoFijoTNA = tnaPf;
        liveRates.plazoFijoDetails = { fuente: 'bcra', fecha: latest.fecha || null };
        sourcesChecked.push('plazofijo_live');
      }
    }

    const bcraPanel = bcraPanelFromSources(parseBcraMonetarias(bcraPayload));
    liveRates.bcra = bcraPanel;
    if (bcraPanel.status === 'bcra' || bcraPanel.status === 'parcial') {
      sourcesChecked.push('bcra');
    }

    const macroBands = macroBandsFromArgentinaDatos(entidades);
    if (macroBands) {
      liveRates.macroPlazoFijoBands = macroBands;
      sourcesChecked.push('macro_plazofijo_live');
    }

    const lecapMeta = applyLecapCurve(liveRates, lecapCurve, sourcesChecked);
    if (lecapMeta.source !== 'config') {
      console.info(
        '[rates-api] LECAP',
        lecapMeta.reference.ticker,
        'TNA', lecapMeta.reference.tna,
        'TEA', lecapMeta.reference.tea,
        'TIR', lecapMeta.reference.tir,
        'precio', lecapMeta.reference.precio,
        'paga', lecapMeta.reference.payoffPor100,
        'dias', lecapMeta.reference.dias,
        'fuente', lecapMeta.source,
        'curva', lecapCurve.letters.map((letter) => `${letter.ticker} ${letter.tna}`).join(', ')
      );
    } else {
      console.warn('[rates-api] LECAP en respaldo de config');
    }

    if (fciQuote) {
      liveRates.fciTNA = fciQuote.tna;
      liveRates.fciDetails = {
        nombre: FCI_NOMBRE,
        tna: fciQuote.tna,
        fecha: fciQuote.fecha,
        fechaInicio: fciQuote.fechaInicio,
        dias: fciQuote.dias,
        vcp: fciQuote.vcp,
        vcpInicio: fciQuote.vcpInicio,
        plazoRescateDias: 0,
        fuente: 'cnv'
      };
      sourcesChecked.push('fci_cnv');
      console.info(
        '[rates-api] FCI',
        FCI_NOMBRE,
        'TNA', fciQuote.tna,
        'dias', fciQuote.dias,
        fciQuote.fechaInicio, '→', fciQuote.fecha,
        'vcp', fciQuote.vcpInicio, '→', fciQuote.vcp
      );
    } else {
      console.warn('[rates-api] FCI en respaldo de config');
    }

    return res.status(200).json({
      success: true,
      timestamp: new Date().toISOString(),
      cacheDurationMinutes: 30,
      sourcesChecked,
      lecap: lecapMeta,
      rates: liveRates
    });
  } catch (error) {
    return res.status(200).json({
      success: false,
      timestamp: new Date().toISOString(),
      cacheDurationMinutes: 30,
      error: error.message,
      lecap: { source: 'config', sourceLabel: 'config', marketOpen: false },
      rates: fallbackRates
    });
  }
}

async function recallCaucionClose() {
  if (caucionMemory && caucionMemory.fecha && Array.isArray(caucionMemory.quotes) && caucionMemory.quotes.length) {
    return caucionMemory;
  }
  try {
    const raw = await readFile(CAUCION_MEMORY_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && parsed.fecha && Array.isArray(parsed.quotes) && parsed.quotes.length) {
      caucionMemory = parsed;
      return parsed;
    }
  } catch (error) {
    return null;
  }
  return null;
}

async function rememberCaucionClose(snapshot) {
  if (!snapshot || !snapshot.fecha || snapshot.fuente === 'referencia') return;
  if (!Array.isArray(snapshot.quotes) || !snapshot.quotes.length) return;
  caucionMemory = snapshot;
  try {
    await writeFile(CAUCION_MEMORY_PATH, JSON.stringify(snapshot));
  } catch (error) {
    console.warn('[rates-api] No se pudo guardar el último cierre de caución:', error.message);
  }
}

async function loadFciQuote() {
  try {
    const data = await fetchJson(FCI_HISTORICO_URL, 8000);
    const historico = data && Array.isArray(data.historico) ? data.historico : [];
    return tnaFromCuotapartes(historico, 7);
  } catch (error) {
    console.warn('[rates-api] FCI no disponible:', error.message);
    return null;
  }
}

async function fetchBymaCaucionesArs() {
  try {
    const res = await fetch(BYMA_CAUCIONES_URL, {
      method: 'POST',
      headers: bymaHeaders(),
      body: JSON.stringify({ excludeZeroPxAndQty: false, page_size: 500 }),
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data) ? data : null;
  } catch (error) {
    console.warn('[rates-api] BYMA cauciones no disponible:', error.message);
    return null;
  }
}

async function fetchJson(url, timeoutMs) {
  try {
    const res = await fetch(url, {
      headers: { 'Accept': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (error) {
    console.warn('[rates-api] Sin datos de', url, error.message);
    return null;
  }
}

function applyLecapCurve(liveRates, curve, sourcesChecked) {
  if (curve && curve.chequeLecaps) {
    liveRates.chequeLecaps = curve.chequeLecaps;
    if (curve.chequeLecaps.status === 'data912' || curve.chequeLecaps.status === 'mixto') {
      sourcesChecked.push('cheque_lecap_data912');
    }
  }
  if (!curve || !curve.reference) {
    const calendar = quoteCalendar(new Date());
    const menu = tradableLecaps(LECAP_CONFIG_FALLBACK, new Date());
    liveRates.lecaps = menu;
    const reference = menu.find((letter) => letter.diasHoy >= 30) || menu[0] || null;
    if (reference) {
      liveRates.lecapTNA = reference.tna;
      liveRates.lecapDetails = lecapDetailsFromReference({
        ...reference,
        dias: reference.diasHoy
      });
    }
    return {
      source: 'config',
      sourceLabel: 'config',
      marketOpen: calendar.marketOpen,
      tradeDate: calendar.tradeDate,
      settlement: calendar.settlement,
      reference: reference
    };
  }
  liveRates.lecapTNA = curve.reference.tna;
  liveRates.lecapDetails = lecapDetailsFromReference(curve.reference);
  liveRates.lecaps = curve.letters;
  sourcesChecked.push(curve.source === 'byma' ? 'lecap_byma' : 'lecap_data912');
  return {
    source: curve.source,
    sourceLabel: curve.sourceLabel,
    marketOpen: curve.marketOpen,
    tradeDate: curve.tradeDate,
    settlement: curve.settlement,
    reference: curve.reference
  };
}

async function loadLecapCurve() {
  try {
    const known = Object.keys(LECAP_VERIFIED_TERMS);
    const [notes, bonds, bymaRows, knownFichas] = await Promise.all([
      fetchData912Notes(),
      fetchData912List(DATA912_BONDS_URL),
      fetchBymaLebacs(),
      Promise.all(known.map(async (ticker) => [ticker, await fetchBymaFicha(ticker)]))
    ]);
    const noteRows = notes && Array.isArray(notes.rows) ? notes.rows : [];
    const bondRows = Array.isArray(bonds) ? bonds : [];
    const data912Rows = noteRows.concat(bondRows);
    const bymaList = Array.isArray(bymaRows) ? bymaRows : [];
    const fichas = {};
    knownFichas.forEach(([ticker, row]) => {
      fichas[ticker] = row;
    });
    const extra = Object.keys(mergeLecapPrices(data912Rows, bymaList))
      .filter((ticker) => !fichas[ticker])
      .slice(0, 6);
    if (extra.length) {
      const extraFichas = await Promise.all(extra.map(async (ticker) => [ticker, await fetchBymaFicha(ticker)]));
      extraFichas.forEach(([ticker, row]) => {
        fichas[ticker] = row;
      });
    }
    const curve = buildLecapCurve({
      now: new Date(),
      data912Rows,
      bymaRows: bymaList,
      fichas
    });
    const calendar = quoteCalendar(new Date());
    const chequeLecaps = buildChequeLecapQuotes({
      data912Rows,
      settlement: calendar.settlement
    });
    if (curve) {
      curve.chequeLecaps = chequeLecaps;
      return curve;
    }
    return { chequeLecaps };
  } catch (error) {
    console.warn('[rates-api] LECAP no disponible:', error.message);
    return null;
  }
}

async function fetchData912Notes() {
  const rows = await fetchData912List(DATA912_NOTES_URL);
  return rows ? { rows, asOf: null } : null;
}

async function fetchData912List(url) {
  try {
    const res = await fetch(url, {
      headers: { 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(4000)
    });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (error) {
    console.warn('[rates-api] Data912 no disponible:', url, error.message);
    return null;
  }
}

async function fetchBymaLebacs() {
  try {
    const res = await fetch(BYMA_LEBACS_URL, {
      method: 'POST',
      headers: bymaHeaders(),
      body: JSON.stringify({ page_size: 700 }),
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (Array.isArray(data)) return data;
    return Array.isArray(data && data.data) ? data.data : null;
  } catch (error) {
    console.warn('[rates-api] BYMA lebacs no disponible:', error.message);
    return null;
  }
}

async function fetchBymaFicha(ticker) {
  try {
    const res = await fetch(BYMA_FICHA_URL, {
      method: 'POST',
      headers: bymaHeaders(),
      body: JSON.stringify({ symbol: ticker }),
      signal: AbortSignal.timeout(4000)
    });
    if (!res.ok) return null;
    const data = await res.json();
    const row = data && Array.isArray(data.data) ? data.data[0] : null;
    return row || null;
  } catch (error) {
    console.warn('[rates-api] Ficha BYMA', ticker, error.message);
    return null;
  }
}

function bymaHeaders() {
  return {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'Origin': 'https://open.bymadata.com.ar',
    'Referer': 'https://open.bymadata.com.ar/',
    'User-Agent': 'Mozilla/5.0'
  };
}
