/* =====================================================================
   dashboard.js · SANIPES · Presupuesto y Ejecución de Gastos (Saldos)
   Tablero único sobre el reporte de gastos.
   - Una fila = un clasificador de gasto dentro de una meta.
   - Metas 213, 214 y 215 se separan en el segmentador "METAS FN".
   - Cálculos de montos basados en columnas crudas (sumas de meses).
   ===================================================================== */
"use strict";

/* =========================== CONFIGURACIÓN =========================== */
const CONFIG = {
  SUPABASE_URL: "https://ieblbnoyvppyiixtjgpk.supabase.co",
  SUPABASE_KEY: "sb_publishable_jDIyPv2xMqmOMrQr6oaHog_jec-bv6T",
  TABLE: "dashboard_data",
  HOME_URL: "index.html",
  BUS: "core-dashboard",
  LS_UPLOAD: "core:lastUpload",
  LS_THEME: "core:theme",
  LS_DATASET: "core:mt:tablero",
  POLL_MS: 20000,
  PAGE_SIZE: 50,
};

const noStoreFetch = (input, init = {}) => fetch(input, { ...init, cache: "no-store" });
const sb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, {
  global: { fetch: noStoreFetch },
  auth: { persistSession: false },
});
const REDUCED = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

/* =========================== CONSTANTES =========================== */
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MES_CORTO = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

// Catálogo de segmentadores para este tablero
const DIMCAT = {
  metas: { label: "METAS (sec_func)", icon: "fa-bullseye", empty: "(Sin meta)" },
  metas_fn: { label: "METAS FN", icon: "fa-flag", empty: "(Sin meta FN)" },
  gen: { label: "GEN (Genérica)", icon: "fa-layer-group", empty: "(Sin genérica)" },
};
const FILTER_KEYS = ["metas", "metas_fn", "gen"];

const FILES = { gastos: { label: "Ejecución Presupuestal", icon: "fa-file-invoice-dollar", excel: "Reporte de Gasto" } };

const DATASETS = {
  saldos: {
    file: "gastos", sheet: "SheetGasto", tab: "SheetGasto", engine: "saldos",
    titulo: "Saldos y Ejecución de Gastos", icon: "fa-file-invoice-dollar", term: ["clasificador", "clasificadores"], fechaLabel: "Período",
    dims: [["metas", "main"], ["metas_fn", "main"], ["gen", "main"]],
    kpis: ["kPia", "kPim", "kCert", "kCanual", "kComp", "kDev", "kGiro", "kPago", "kSaldo"],
    secs: [
      { k: "resumen", t: "Resumen de Saldos", icon: "fa-chart-pie", desc: "Totales generales y saldo por meta.", kpis: true,
        items: [["chartSaldoMeta", 12, "lg"], ["tSaldos", 12]] },
    ],
  },
};
const DS_KEYS = Object.keys(DATASETS);
DS_KEYS.forEach((k) => { DATASETS[k].key = k; });
const dsOf = (sheet) => DS_KEYS.find((k) => DATASETS[k].sheet === sheet);

/* =========================== ESTADO =========================== */
const DS_FIELDS = ["payload", "filas", "dims", "rango", "filtros", "seccion", "signature", "uploadedAt", "sort", "page", "q", "moreOpen"];
const nuevoStore = () => ({ payload: null, filas: [], dims: {}, rango: { min: "", max: "" }, filtros: {}, seccion: "", signature: null, uploadedAt: null, sort: {}, page: {}, q: {}, moreOpen: false });
const STORE = Object.fromEntries(DS_KEYS.map((k) => [k, nuevoStore()]));
const PUB = {};

const state = { ds: DS_KEYS[0], ...nuevoStore(), vista: [], d: null, lastSync: null, loading: null, error: null, tk: null };
const charts = {};
const outs = {};
const tables = {};
const DS = () => DATASETS[state.ds];
const ENG = () => ENGINES[DS().engine];

/* =========================== UTILIDADES =========================== */
const $ = (id) => document.getElementById(id);
const NF = {};
const fmt = (v, d = 0) => (NF[d] || (NF[d] = new Intl.NumberFormat("es-PE", { maximumFractionDigits: d, minimumFractionDigits: d }))).format(Number(v || 0));
const compactNF = new Intl.NumberFormat("es-PE", { notation: "compact", maximumFractionDigits: 1 });
const fmtSC = (v) => compactNF.format(Number(v || 0));
const fmtPct = (v, d = 1) => fmt(v, d) + " %";
const signo = (v, f = (x) => fmt(x, 1)) => (v > 0 ? "+" : v < 0 ? "−" : "") + f(Math.abs(v));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cell = (v, f) => ({ v, f: f ? f(v) : v });
const slug = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const fold2 = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const trunc = (s, n) => { s = String(s ?? ""); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const vacio = (s) => !s || String(s).startsWith("(");

function rgba(hex, a) {
  const h = String(hex).trim().replace("#", "");
  if (h.length !== 6) return hex;
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function isObj(x) { return x && typeof x === "object" && !Array.isArray(x) && !(x instanceof Function); }
function merge(target, ...srcs) {
  srcs.forEach((src) => {
    Object.keys(src || {}).forEach((k) => {
      if (isObj(src[k]) && isObj(target[k])) merge(target[k], src[k]);
      else target[k] = src[k];
    });
  });
  return target;
}
function relTime(date) {
  if (!date) return "—";
  const s = Math.round((Date.now() - new Date(date).getTime()) / 1000);
  if (isNaN(s)) return "—";
  if (s < 10) return "recién";
  if (s < 60) return `hace ${s} s`;
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  return new Date(date).toLocaleDateString("es-PE", { day: "2-digit", month: "short" });
}
function tokens() {
  const cs = getComputedStyle(document.documentElement);
  const g = (n) => cs.getPropertyValue(n).trim();
  const series = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => g(`--series-${i}`));
  return {
    ink: g("--ink"), ink2: g("--ink-2"), ink3: g("--ink-3"), line: g("--line"), lineStrong: g("--line-strong"),
    grid: g("--grid"), surface: g("--surface"), brand: g("--brand"), series,
    neutral: g("--series-neutral"), good: g("--good"), warn: g("--warn"), crit: g("--crit"),
  };
}

function decodificar(e) {
  // El index.js envía un JSON plano con { filas: [...], kpis: {...} }
  if (!e || !e.filas) return [];
  return e.filas;
}

/* =========================== DIMENSIONES =========================== */
const dimDef = (k) => DIMCAT[k] ? { ...DIMCAT[k] } : null;
const dimLabel = (k) => (dimDef(k) ? dimDef(k).label : k);
const term = (i = 1, cap = false) => { const s = DS().term[i]; return cap ? s.charAt(0).toUpperCase() + s.slice(1) : s; };

function calcDims(filas) {
  const porTexto = (a, b) => (a.startsWith("(") ? 1 : b.startsWith("(") ? -1 : a.localeCompare(b, "es", { numeric: true, sensitivity: "base" }));
  const out = {};
  const keys = FILTER_KEYS;
  keys.forEach((k) => {
    if (!filas.length || !(k in filas[0])) { out[k] = []; return; }
    const vals = Array.from(new Set(filas.map((r) => r[k])));
    // Ordenamiento especial para metas (numérico ascendente)
    if (k === "metas") {
      out[k] = vals.sort((a, b) => {
        const na = parseInt(a) || 0;
        const nb = parseInt(b) || 0;
        return na - nb;
      });
    } else {
      out[k] = vals.sort(porTexto);
    }
  });
  return out;
}

/* =========================== AGREGACIÓN =========================== */
function groupBy(rows, fn) {
  const m = new Map();
  for (const r of rows) { const k = fn(r); let a = m.get(k); if (!a) { a = []; m.set(k, a); } a.push(r); }
  return m;
}

function filtrar(rows, f) {
  if (!f.metas && !f.metas_fn && !f.gen) return rows;
  return rows.filter((r) => {
    if (f.metas) {
      if (Array.isArray(f.metas) ? !f.metas.includes(r.metas) : r.metas !== f.metas) return false;
    }
    if (f.metas_fn) {
      if (Array.isArray(f.metas_fn) ? !f.metas_fn.includes(r.metas_fn) : r.metas_fn !== f.metas_fn) return false;
    }
    if (f.gen) {
      if (Array.isArray(f.gen) ? !f.gen.includes(r.gen) : r.gen !== f.gen) return false;
    }
    return true;
  });
}

const matchCond = (r, c) => {
  if (c.dim === "meta_key") return r.meta === c.value;
  return r[c.dim] === c.value;
};

function colorOf(dim, value, t) {
  if (vacio(value)) return t.neutral;
  const list = (state.dims[dim] || []).filter((x) => !vacio(x));
  const i = list.indexOf(value);
  return i < 0 ? t.neutral : t.series[i % t.series.length];
}

/* =========================== MOTOR · SALDOS =========================== */
const ENGINE_SALDOS = {
  unidad: "clasificadores",
  shareKey: "pim",
  shareLabel: "del PIM total",

  prep(filas) {
    filas.forEach((r, i) => {
      r._i = i;
      // Formatear Meta
      r.meta = r.secFunc;
      r.metas = r.esMetaFN ? "" : r.secFunc; // Para el segmentador de Metas normales
      r.metas_fn = r.esMetaFN ? r.secFunc : ""; // Para el segmentador de Metas FN
      
      // Limpiar clasificador para que se vea bien
      r.clasif = r.clasif || "SIN CLASIFICADOR";
      r.gen = r.gen || "SIN GENÉRICA";
    });
    return filas;
  },

  agg(rows) {
    let pia = 0, pim = 0, cert = 0, canual = 0, comp = 0, dev = 0, giro = 0, pago = 0, saldo = 0;
    for (const r of rows) {
      pia += r.pia || 0;
      pim += r.pim || 0;
      cert += r.cert || 0;
      canual += r.canual || 0;
      comp += r.comp || 0;
      dev += r.dev || 0;
      giro += r.giro || 0;
      pago += r.pago || 0;
      saldo += r.saldo || 0;
    }
    return { n: rows.length, pia, pim, cert, canual, comp, dev, giro, pago, saldo };
  },

  calc(v, filas) {
    return {
      k: this.agg(v),
      base: v,
      // Propiedades lazy para las tablas/gráficos
      porMeta: () => {
        return Array.from(groupBy(v, (r) => r.meta).entries())
          .map(([label, rows]) => ({ label, ...this.agg(rows), _rows: rows }))
          .sort((a, b) => (parseInt(a.label) || 0) - (parseInt(b.label) || 0));
      },
      porGen: () => {
        return Array.from(groupBy(v, (r) => r.gen).entries())
          .map(([label, rows]) => ({ label, ...this.agg(rows), _rows: rows }))
          .sort((a, b) => b.pim - a.pim);
      },
    };
  },

  drillMini(k) {
    return [
      ["PIA", fmt(k.pia)], ["PIM", fmt(k.pim)], ["Certificado", fmt(k.cert)],
      ["Compromiso", fmt(k.comp)], ["Devengado", fmt(k.dev)], ["Girado", fmt(k.giro)],
      ["Pagado", fmt(k.pago)], ["Saldo", fmt(k.saldo)]
    ];
  },
  drillDims: [["meta", "Meta"], ["gen", "Genérica"], ["clasif", "Clasificador"]],
  drillCols: (x) => [["PIM", x.pim, fmt], ["Devengado", x.dev, fmt], ["Saldo", x.saldo, fmt]],
};

const ENGINES = { saldos: ENGINE_SALDOS };

/* =========================== CHART.JS: PLUGINS Y HELPERS =========================== */
const bgPlugin = {
  id: "coreBg",
  beforeDraw(chart) {
    const { ctx, width, height } = chart;
    ctx.save(); ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = (state.tk && state.tk.surface) || "#fff";
    ctx.fillRect(0, 0, width, height); ctx.restore();
  },
};
const crossPlugin = {
  id: "coreCross",
  afterDatasetsDraw(chart, _a, opts) {
    if (!opts || !opts.enabled) return;
    const act = chart.tooltip && chart.tooltip.getActiveElements ? chart.tooltip.getActiveElements() : [];
    if (!act.length) return;
    const x = act[0].element.x, a = chart.chartArea, ctx = chart.ctx;
    ctx.save(); ctx.strokeStyle = state.tk.lineStrong; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(x, a.top); ctx.lineTo(x, a.bottom); ctx.stroke(); ctx.restore();
  },
};

function setupChartDefaults() {
  Chart.register(ChartDataLabels, bgPlugin, crossPlugin);
  Chart.defaults.font.family = "'Instrument Sans', system-ui, sans-serif";
  Chart.defaults.font.size = 11.5;
  Chart.defaults.plugins.datalabels.display = false;
  Chart.defaults.plugins.legend.display = false;
  if (REDUCED) Chart.defaults.animation = false;
}

function tooltipCfg(t) {
  return {
    backgroundColor: t.surface, titleColor: t.ink, bodyColor: t.ink2, footerColor: t.ink,
    borderColor: t.lineStrong, borderWidth: 1, padding: 12, cornerRadius: 10, caretSize: 6,
    titleFont: { weight: "700", size: 12.5 }, bodyFont: { size: 12 }, footerFont: { weight: "600", size: 12 },
    boxWidth: 9, boxHeight: 9, boxPadding: 5, usePointStyle: true, displayColors: true,
    yAlign: 'bottom', 
    xAlign: 'center'
  };
}

function baseOptions(t, o = {}) {
  const fmtAxis = o.axisFmt || ((v) => fmt(v));
  const valueAxis = {
    beginAtZero: true, 
    min: o.min, 
    max: o.max, 
    stacked: !!o.stacked,
    grid: { color: t.grid, drawTicks: false }, 
    border: { display: false },
    ticks: { 
      color: t.ink3, 
      padding: 8, 
      maxTicksLimit: 6, 
      callback: (v) => fmtAxis(v) 
    },
  };
  const catAxis = {
    stacked: !!o.stacked, grid: { display: false }, border: { color: t.line },
    ticks: { color: t.ink2, padding: 6, autoSkip: !o.horizontal, maxRotation: 0, autoSkipPadding: 12, font: { size: 11.5 } },
  };
  return {
    responsive: true, maintainAspectRatio: false,
    animation: REDUCED ? false : { duration: 650, easing: "easeOutQuart" },
    interaction: { mode: "nearest", intersect: false }, 
    indexAxis: o.horizontal ? "y" : "x",
    layout: { padding: { top: o.padTop ?? 10, right: o.padRight ?? 8, left: 0, bottom: 0 } },
    scales: o.horizontal ? { x: valueAxis, y: catAxis } : { x: catAxis, y: valueAxis },
    plugins: { 
      legend: { display: false }, 
      tooltip: { 
        ...tooltipCfg(t), 
        position: 'nearest',
        caretPadding: 10
      }, 
      datalabels: { display: false } 
    },
  };
}

function barDs(t, label, data, color, o = {}) {
  return {
    label, data,
    backgroundColor: color,
    borderRadius: o.stacked ? 3 : 5,
    borderSkipped: o.stacked ? false : "start",
    borderWidth: o.stacked ? 1 : 0,
    borderColor: t.surface,
    // Quitamos el maxBarThickness para que se adapten al ancho de su columna
    maxBarThickness: undefined, 
    barPercentage: 0.9, 
    categoryPercentage: 0.9,
    order: o.order || 1,
  };
}

const endLabels = (t, formatter) => ({
  display: (ctx) => ctx.dataset.data[ctx.dataIndex] != null,
  anchor: "end", align: "end", offset: 4, clamp: true,
  color: t.ink2, font: { weight: "600", size: 11 }, formatter,
});

/* =========================== INFO Y CONSTRUCTORES DE GRÁFICOS =========================== */
const INFO = {};
const txt = (x) => (typeof x === "function" ? x(DS()) : x);

function columnas(t, o) {
  const L = o.list.filter((x) => o.val(x) != null);
  const colors = L.map((x) => o.color || t.series[0]);
  const cond = (x) => [{ dim: o.dim, value: x.label }];
  return {
    empty: !L.length, emptyMsg: o.emptyMsg,
    config: {
      type: "bar",
      data: { labels: L.map((x) => x.label), datasets: [barDs(t, o.name, L.map(o.val), colors, { thick: 44 })] },
      options: merge(baseOptions(t, { axisFmt: o.axisFmt || ((v) => fmt(v)), padTop: 26, mode: "nearest", min: o.min, max: o.max }), {
        plugins: {
          datalabels: endLabels(t, o.endFmt || ((v) => fmt(v, 1))),
          tooltip: { callbacks: { label: (c) => ` ${o.name}: ${o.fmtV(c.parsed ? c.parsed.y : null)}` } },
        },
      }),
    },
    table: {
      head: [{ t: o.colName || dimLabel(o.dim) }, { t: o.name, num: 1 }],
      rows: L.map((x) => [x.label, cell(o.val(x), o.fmtV)]),
      conds: L.map(cond),
    },
    drill: (e) => { const x = L[e.index]; return x && cond(x); },
  };
}

const CHARTLIB = {
  chartSaldoMeta: {
    size: "lg", focus: false,
    title: "Saldo por Meta", sub: "Presupuesto no devengado (PIM - DEVENGADO)",
    info: { what: "Muestra cuánto presupuesto (PIM) queda pendiente de ejecutar (Saldo) para cada Meta.", how: "Se suma el saldo (PIM - DEVENGADO) de todos los clasificadores y se agrupa por sec_func (Meta)." },
    build: (d, t) => columnas(t, {
      list: d.porMeta(),
      dim: "meta_key",
      name: "Saldo (S/)",
      val: (x) => x.saldo,
      fmtV: (v) => fmtSC(v),
      axisFmt: (v) => fmtSC(v),
      endFmt: (v) => fmtSC(v),
      color: t.series[0],
      colName: "Meta",
      condFn: (x) => [{ dim: "meta_key", value: x.label, label: `Meta ${x.label}` }],
    }),
  },
};

/* =========================== TABLAS =========================== */
const condFila = (r) => [{ dim: "meta_key", value: r.meta }];
const TLIB = {
  tSaldos: {
    title: "Detalle por Meta y Clasificador", sub: "Haz clic en una Meta para ver sus clasificadores",
    info: { what: "Desglose de los montos por cada meta, mostrando los clasificadores de gasto.", how: "Agrupado por Meta. Al desplegar, se muestran los clasificadores que le corresponden." },
    table: (d) => {
      // Estructura especial para el acordeón
      return {
        accordion: true,
        src: d.porMeta(),
        cols: [
          { t: "META / CLASIFICADOR", get: (x) => x.label, isAccordion: true },
          { t: "PIA", num: 1, get: (x) => x.pia, f: fmt },
          { t: "PIM", num: 1, get: (x) => x.pim, f: fmt },
          { t: "CERT", num: 1, get: (x) => x.cert, f: fmt },
          { t: "COMP. ANUAL", num: 1, get: (x) => x.canual, f: fmt },
          { t: "COMPROMISO", num: 1, get: (x) => x.comp, f: fmt },
          { t: "DEVENGADO", num: 1, get: (x) => x.dev, f: fmt },
          { t: "GIRADO", num: 1, get: (x) => x.giro, f: fmt },
          { t: "PAGADO", num: 1, get: (x) => x.pago, f: fmt },
          { t: "SALDO", num: 1, get: (x) => x.saldo, f: fmt },
        ],
        condFn: (x) => [{ dim: "meta_key", value: x.label }],
        searchable: false,
        pageSize: 100,
      };
    },
  },
};

/* =========================== KPIs =========================== */
const KLIB = {
  kPia: { 
    label: "PIA", icon: "fa-file-invoice", slot: 0, val: (k) => k.pia, f: (v) => fmt(v),
    bar: (k) => k.pim ? (k.pia / k.pim) * 100 : 0,
    sub: (k) => `Representa el <b>${fmt(k.pim ? (k.pia / k.pim) * 100 : 0, 1)}%</b> del PIM actual`,
    status: () => null
  },
  kPim: { 
    label: "PIM", icon: "fa-file-invoice-dollar", slot: 1, val: (k) => k.pim, f: (v) => fmt(v),
    bar: () => 100,
    sub: (k) => `Modificaciones: <b>${fmt(k.pim - k.pia)}</b>`,
    status: () => null
  },
  kCert: { 
    label: "CERT", icon: "fa-certificate", slot: 2, val: (k) => k.cert, f: (v) => fmt(v),
    bar: (k) => k.pim ? (k.cert / k.pim) * 100 : 0,
    sub: (k) => `<b>${fmt(k.pim ? (k.cert / k.pim) * 100 : 0, 1)}%</b> del PIM certificado`,
    status: () => null
  },
  kCanual: { 
    label: "COMP. ANUAL", icon: "fa-calendar-check", slot: 3, val: (k) => k.canual, f: (v) => fmt(v),
    bar: (k) => k.pim ? (k.canual / k.pim) * 100 : 0,
    sub: (k) => `<b>${fmt(k.pim ? (k.canual / k.pim) * 100 : 0, 1)}%</b> del PIM comprometido anual`,
    status: () => null
  },
  kComp: { 
    label: "COMPROMISO", icon: "fa-handshake", slot: 4, val: (k) => k.comp, f: (v) => fmt(v),
    bar: (k) => k.pim ? (k.comp / k.pim) * 100 : 0,
    sub: (k) => `<b>${fmt(k.pim ? (k.comp / k.pim) * 100 : 0, 1)}%</b> del PIM comprometido`,
    status: () => null
  },
  kDev: { 
    label: "DEVENGADO", icon: "fa-money-bill-wave", slot: 5, val: (k) => k.dev, f: (v) => fmt(v),
    bar: (k) => k.pim ? (k.dev / k.pim) * 100 : 0,
    sub: (k) => `Ejecución del <b>${fmt(k.pim ? (k.dev / k.pim) * 100 : 0, 1)}%</b> del PIM`,
    status: (v, k) => {
      if (!k.pim) return null;
      const pct = (k.dev / k.pim) * 100;
      if (pct >= 80) return ["good", "fa-circle-check", "Ejecución alta (> 80%)"];
      if (pct >= 50) return ["warn", "fa-circle-exclamation", "Ejecución media (50-80%)"];
      return ["crit", "fa-triangle-exclamation", "Ejecución baja (< 50%)"];
    }
  },
  kGiro: { 
    label: "GIRO", icon: "fa-money-bill-transfer", slot: 6, val: (k) => k.giro, f: (v) => fmt(v),
    bar: (k) => k.dev ? (k.giro / k.dev) * 100 : 0,
    sub: (k) => `<b>${fmt(k.dev ? (k.giro / k.dev) * 100 : 0, 1)}%</b> del Devengado girado`,
    status: () => null
  },
  kPago: { 
    label: "PAGO", icon: "fa-money-bill", slot: 7, val: (k) => k.pago, f: (v) => fmt(v),
    bar: (k) => k.giro ? (k.pago / k.giro) * 100 : 0,
    sub: (k) => `<b>${fmt(k.giro ? (k.pago / k.giro) * 100 : 0, 1)}%</b> del Girado pagado`,
    status: () => null
  },
  kSaldo: { 
    label: "SALDO", icon: "fa-scale-balanced", slot: 0, val: (k) => k.saldo, f: (v) => fmt(v),
    bar: (k) => k.pim ? (k.saldo / k.pim) * 100 : 0,
    sub: (k) => `<b>${fmt(k.pim ? (k.saldo / k.pim) * 100 : 0, 1)}%</b> del PIM sin devengar`,
    status: (v, k) => {
      if (!k.pim) return null;
      const pct = (k.saldo / k.pim) * 100;
      if (pct > 30) return ["warn", "fa-triangle-exclamation", "Saldo alto (> 30%)"];
      return ["good", "fa-circle-check", "Saldo controlado"];
    }
  },
};
/* =========================== LAYOUT =========================== */
let SPECS = []; let XSPECS = [];
const SEC_KEYS = () => DS().secs.map((s) => s.k);
const secDef = (k) => DS().secs.find((s) => s.k === k) || DS().secs[0];

function renderBoardNav() {
  const grupos = Object.keys(FILES).map((f) => ({ f, list: DS_KEYS.filter((k) => DATASETS[k].file === f) }));
  $("boardNav").innerHTML = grupos.map(({ f, list }) => `
    <div class="board-group">
      <p class="bg-label"><i class="fas ${FILES[f].icon}"></i>${FILES[f].label}</p>
      ${list.map((k) => {
        const ds = DATASETS[k], pub = PUB[ds.sheet], on = k === state.ds;
        return `<a href="#${k}/${(on ? state.seccion : "") || ds.secs[0].k}" class="board ${on ? "active" : ""}" data-ds="${k}" ${on ? 'aria-current="page"' : ""}>
          <i class="fas ${ds.icon} board-ico"></i>
          <span class="board-txt"><b>${ds.titulo}</b><small>${esc(ds.tab)}</small></span>
          <span class="board-dot is-ok" aria-hidden="true"></span></a>`;
      }).join("")}
    </div>`).join("");
}

function construirLayout() {
  const ds = DS();
  Object.keys(charts).forEach((id) => { charts[id].destroy(); delete charts[id]; });
  Object.keys(outs).forEach((id) => delete outs[id]);
  Object.keys(tables).forEach((id) => delete tables[id]);
  Object.keys(INFO).forEach((k) => delete INFO[k]);
  SPECS = []; XSPECS = [];

  renderBoardNav();
  $("dashTabs").innerHTML = ds.secs.map((s, i) => `<a href="#${state.ds}/${s.k}" class="tab" role="tab" data-seccion="${s.k}" aria-selected="false"><i class="fas ${s.icon}"></i><span>${s.t}</span><kbd>${i + 1}</kbd></a>`).join("");
  $("boardHead").innerHTML = `
    <span class="bh-ico"><i class="fas ${ds.icon}"></i></span>
    <div class="bh-txt"><p class="bh-kicker"><i class="fas ${FILES[ds.file].icon}"></i>${FILES[ds.file].label} · pestaña «${esc(ds.tab)}»</p><h1>${ds.titulo}</h1></div>
    <span class="bh-meta" id="bhMeta"></span>`;
  $("stSheet").textContent = `${CONFIG.TABLE} · ${ds.sheet}`;

  $("sections").innerHTML = ds.secs.map((s) => {
    const items = s.items.map(([id, span, size]) => {
      const c = CHARTLIB[id];
      if (c) {
        const spec = { id, sec: s.k, span, size: size || c.size, focus: c.focus, title: txt(c.title), sub: txt(c.sub), build: c.build.bind(c) };
        SPECS.push(spec);
        INFO["chart:" + id] = { title: spec.title, ...txt(c.info) };
        return chartCard(spec);
      }
      const x = TLIB[id];
      if (!x) return "";
      const xs = { id, sec: s.k, span, title: txt(x.title), sub: txt(x.sub), table: x.table };
      XSPECS.push(xs);
      INFO["extra:" + id] = { title: xs.title, ...txt(x.info) };
      return extraCard(xs);
    }).join("");
    
    // 9 KPIs distribuidos en 5 columnas (fila 1: 5, fila 2: 4)
    const kpis = s.kpis ? `<div class="kpi-row" style="grid-template-columns: repeat(5, minmax(0, 1fr));">${ds.kpis.map((id) => {
      const k = KLIB[id], label = k.label;
      INFO["kpi:" + id] = { title: label, what: "Total general del período.", how: "Suma de la columna correspondiente de todos los registros." };
      return `<article class="card kpi" data-kpi="${id}" style="--accent: var(--series-${k.slot + 1})">
        <header class="kpi-head"><span class="kpi-ico"><i class="fas ${k.icon}"></i></span><h3>${label}</h3>${infoBtn("kpi:" + id, label)}</header>
        <div class="kpi-val"><span class="kpi-num"><span class="sk sk-kpi"></span></span></div>
        <div class="kpi-mid"></div>
      </article>`;
    }).join("")}</div>` : "";
    
    return `<section id="sec-${s.k}" class="dash-section" data-seccion="${s.k}" hidden>
      <header class="page-head"><div class="page-head-ico"><i class="fas ${s.icon}"></i></div><div><h2>${s.t}</h2><p>${s.desc}</p></div></header>
      ${kpis}<div class="grid" id="grid-${s.k}">${items}</div></section>`;
  }).join("");
}

function infoBtn(key, label) {
  return `<button type="button" class="card-btn info-btn js-info" data-info="${key}" aria-label="Qué significa: ${esc(label)}" aria-expanded="false"><i class="fas fa-circle-info"></i></button>`;
}
function chartCard(c) {
  return `
  <article class="card chart-card span-${c.span}" id="card-${c.id}" data-chart="${c.id}">
    <header class="card-head">
      <div class="card-titles"><h3>${c.title}</h3><p>${c.sub}</p></div>
      <div class="card-actions">${infoBtn("chart:" + c.id, c.title)}</div>
    </header>
    <div class="card-body">
      <!-- AQUÍ EL CAMBIO: agregamos el div con scroll -->
      <div class="plot-scroll" style="overflow-x: auto; overflow-y: hidden; padding-bottom: 10px;">
        <div class="plot plot-${c.size}" style="height: 370px; min-width: 100%;">
          <canvas id="${c.id}" role="img"></canvas>
        </div>
      </div>
      <div class="table-view" data-tableview="${c.id}" hidden></div>
    </div>
  </article>`;
}
function extraCard(x) {
  return `
  <article class="card extra-card span-${x.span}" id="card-${x.id}" data-extra="${x.id}">
    <header class="card-head">
      <div class="card-titles"><h3>${x.title}</h3><p>${x.sub}</p></div>
      <div class="card-actions">${infoBtn("extra:" + x.id, x.title)}</div>
    </header>
    <div class="card-body" id="${x.id}"><div class="sk sk-block"></div></div>
  </article>`;
}

/* =========================== MONTAJE DE GRÁFICOS =========================== */
function mountChart(spec) {
  const canvas = $(spec.id);
  if (!canvas) return;
  const card = $("card-" + spec.id);
  let out;
  try { out = spec.build(state.d, state.tk, DS()); }
  catch (err) { console.error(err); out = { empty: true }; }
  outs[spec.id] = out;
  card.classList.toggle("is-empty", !!out.empty);
  if (out.empty) { if (charts[spec.id]) { charts[spec.id].destroy(); delete charts[spec.id]; } return; }

  const config = out.config;
  
  // Si el gráfico tiene muchas etiquetas (como las metas), forzamos el ancho del canvas
  if (config.data.labels && config.data.labels.length > 20) {
    const anchoMinimo = config.data.labels.length * 50; // 50px por barra
    const plotDiv = canvas.parentElement;
    plotDiv.style.width = anchoMinimo + "px";
    
    // Ocultar las etiquetas de datos (los números arriba) para que no se amontonen
    config.options.plugins.datalabels.display = false;
    
    // Ajustar el eje X para que los números se lean bien y no se corten
    if (config.options.scales && config.options.scales.x) {
      config.options.scales.x.ticks.autoSkip = false;
      config.options.scales.x.ticks.maxRotation = 0; // No rotar
      config.options.scales.x.ticks.minRotation = 0;
      config.options.scales.x.ticks.font = { size: 11 };
    }
    
    // IMPORTANTE: Darle más espacio abajo al gráfico para que la barra de scroll no tape las etiquetas
    config.options.layout.padding.bottom = 30; 
  } else {
    canvas.parentElement.style.width = "100%";
  }

  if (charts[spec.id]) charts[spec.id].destroy();
  charts[spec.id] = new Chart(canvas, config);
}

/* =========================== TABLAS (con soporte para Acordeón) =========================== */
const COLL = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
const cellVal = (c) => (c && typeof c === "object" && "v" in c ? c.v : c);
const cellTxt = (c) => (c && typeof c === "object" && "f" in c ? c.f : c);

function renderTabla(container, id, def) {
  if (!container) return;
  tables[id] = { def, container };
  if (!def || !def.src || !def.src.length) {
    container.innerHTML = `<p class="table-empty">Sin filas para mostrar.</p>`;
    return;
  }
  
  if (def.accordion) {
    renderAcordeon(container, id, def);
  } else {
    container.innerHTML = `<div class="tbl-wrap"><table class="tbl">
      <thead><tr>${def.cols.map(c => `<th class="${c.num ? 'num' : ''}">${c.t}</th>`).join('')}</tr></thead>
      <tbody>${def.src.map(r => `<tr>${def.cols.map(c => `<td class="${c.num ? 'num' : ''}">${esc(c.f ? c.f(c.get(r)) : c.get(r))}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
  }
}

function renderAcordeon(container, id, def) {
  if (!state.expanded) state.expanded = {};
  
  // Guardamos el scroll actual si la tabla ya existía
  const wrapExistente = container.querySelector('.tbl-wrap');
  const scrollTop = wrapExistente ? wrapExistente.scrollTop : 0;

  let html = `<div class="tbl-wrap" style="max-height: 600px; overflow-y: auto;"><table class="tbl">
    <thead><tr>${def.cols.map((c, i) => `<th style="text-align:${c.num ? 'right' : 'left'}; padding: 10px 12px; background: var(--surface-2); border-bottom: 1px solid var(--line); font-size: 0.72rem; font-weight: 600; color: var(--ink-3); position: sticky; top: 0; z-index: 2;">${c.t}</th>`).join('')}</tr></thead>
    <tbody>`;
    
  def.src.forEach((metaRow) => {
    const isExpanded = state.expanded[metaRow.label];
    const icon = isExpanded ? 'fa-chevron-down' : 'fa-chevron-right';
    
    // Fila de la Meta
    html += `<tr class="meta-row" data-meta="${metaRow.label}" style="cursor:pointer; background:var(--surface);">`;
    def.cols.forEach((c, i) => {
      if (i === 0) {
        html += `<td class="name"><span><i class="fas ${icon}" style="width:14px;font-size:0.8rem;color:var(--ink-3);margin-right:6px"></i> Meta ${metaRow.label}</span></td>`;
      } else {
        html += `<td class="${c.num ? 'num' : ''}">${esc(c.f ? c.f(c.get(metaRow)) : c.get(metaRow))}</td>`;
      }
    });
    html += `</tr>`;
    
    // Contenedor de clasificadores (oculto o visible según estado)
    html += `<tr class="clasif-container" id="clasif-${metaRow.label}" style="display: ${isExpanded ? 'table-row' : 'none'}; background: var(--surface-2);">`;
    html += `<td colspan="${def.cols.length}" style="padding: 0;">`;
    html += `<table class="tbl" style="width: 100%;"><tbody>`;
    
    const rows = metaRow._rows.sort((a, b) => b.pim - a.pim);
    rows.forEach(r => {
      html += `<tr class="clasif-row">`;
      def.cols.forEach((c, i) => {
        if (i === 0) {
          html += `<td class="name" style="width: 500px; min-width: 500px; padding-left:34px; font-weight:400; color:var(--ink-2); white-space: normal; word-break: break-word;">${esc(r.clasif)}</td>`;
        } else {
          html += `<td class="${c.num ? 'num' : ''}">${esc(c.f ? c.f(c.get(r)) : c.get(r))}</td>`;
        }
      });
      html += `</tr>`;
    });
    html += `</tbody></table></td></tr>`;
  });
  
  html += `</tbody></table></div>`;
  container.innerHTML = html;

  // Restauramos el scroll
  const nuevoWrap = container.querySelector('.tbl-wrap');
  if (nuevoWrap) nuevoWrap.scrollTop = scrollTop;
  
  // Evento: solo muestra/oculta sin recargar
  container.querySelectorAll('.meta-row').forEach(tr => {
    tr.addEventListener('click', (e) => {
      e.preventDefault();
      const meta = tr.dataset.meta;
      const contenedorClasif = document.getElementById(`clasif-${meta}`);
      const icono = tr.querySelector('i');
      
      if (contenedorClasif.style.display === 'none') {
        contenedorClasif.style.display = 'table-row';
        icono.className = 'fas fa-chevron-down';
        state.expanded[meta] = true;
      } else {
        contenedorClasif.style.display = 'none';
        icono.className = 'fas fa-chevron-right';
        state.expanded[meta] = false;
      }
    });
  });
}

/* =========================== FILTROS =========================== */
function filtrosActivos() { return FILTER_KEYS.filter((k) => state.filtros[k]); }

function fchip(k) {
  const cur = state.filtros[k];
  const d = dimDef(k);
  let txt = "Todos";
  let isActive = false;
  
  if (cur && Array.isArray(cur)) {
    if (cur.length === 1) { txt = cur[0]; isActive = true; }
    else if (cur.length > 1) { txt = `${cur.length} seleccionados`; isActive = true; }
  } else if (cur) {
    txt = cur;
    isActive = true;
  }

  return `<button type="button" class="fchip js-fopen ${isActive ? "is-active" : ""}" data-dim="${k}" aria-haspopup="dialog">
    <i class="fas ${d.icon}"></i><span class="fchip-label">${d.label}</span>
    <span class="fchip-value">${esc(txt)}</span><i class="fas fa-chevron-down fchip-caret"></i></button>`;
}

function renderFiltros() {
  const fb = $("filterbar");
  const n = filtrosActivos().length;
  fb.innerHTML = `
    <div class="fb-main">
      <span class="fb-title"><i class="fas fa-sliders"></i><span>Segmentadores</span>${n ? `<b class="fb-count">${n}</b>` : ""}</span>
      <div class="fb-chips">
        ${FILTER_KEYS.map(fchip).join("")}
      </div>
      <div class="fb-actions">
        <button type="button" class="btn-chip js-clear" ${n ? "" : "disabled"}><i class="fas fa-filter-circle-xmark"></i>Limpiar</button>
      </div>
    </div>`;
}

let fpState = { dim: null, btn: null };
function abrirPanel(btn) {
  const dim = btn.dataset.dim;
  if (fpState.dim === dim) { cerrarPanel(); return; }
  cerrarPanel();
  const p = $("fpanel");
  const def = dimDef(dim);
  
  const filtrosSinDim = { ...state.filtros };
  delete filtrosSinDim[dim];
  const base = filtrar(state.filas, filtrosSinDim);
  
  const counts = new Map();
  base.forEach((r) => counts.set(r[dim], (counts.get(r[dim]) || 0) + 1));
  let vals = Array.from(counts.keys()).filter(v => v && v.trim() !== "" && v !== "43");
  
  if (dim === "gen" || dim === "metas" || dim === "metas_fn") {
    vals = vals.sort((a, b) => parseInt(a) - parseInt(b));
  }

  // El filtro actual puede ser un string o un array
  let cur = state.filtros[dim] || [];
  if (!Array.isArray(cur)) cur = [cur];
  
  p.innerHTML = `
    <div class="fp-head"><b>${def.label}</b></div>
    <ul class="fp-list" role="listbox" style="max-height: 300px; overflow-y: auto;">
      ${vals.map(v => {
        const label = (dim === "metas" || dim === "metas_fn") ? `META ${v}` : v;
        const isSel = cur.includes(v);
        return `<li>
          <label class="fp-opt" style="display:flex; align-items:center; cursor:pointer; padding: 8px 10px; border-radius:8px; ${isSel ? 'background:var(--brand-soft); color:var(--brand)' : ''}">
            <input type="checkbox" class="fp-check" value="${esc(v)}" ${isSel ? 'checked' : ''} style="margin-right:10px; accent-color:var(--brand); width:16px; height:16px;">
            <span>${esc(label)}</span>
          </label>
        </li>`;
      }).join("")}
    </ul>
    <div class="fp-foot" style="display:flex; gap:8px; padding:10px;">
      <button type="button" class="btn-primary js-fp-apply" style="flex:1">Aplicar</button>
      <button type="button" class="btn-ghost js-fp-clear">Limpiar</button>
    </div>`;
    
  p.dataset.dim = dim;
  p.hidden = false;
  fpState = { dim, btn };
  btn.setAttribute("aria-expanded", "true");
  
  const r = btn.getBoundingClientRect();
  p.style.left = Math.min(window.innerWidth - 360 - 10, Math.max(10, r.left)) + "px";
  p.style.top = r.bottom + 8 + "px";
  p.style.maxHeight = "450px"; 
  p.style.overflow = "hidden";

  requestAnimationFrame(() => p.classList.add("show"));
}

function cerrarPanel() {
  const p = $("fpanel");
  if (fpState.btn) fpState.btn.setAttribute("aria-expanded", "false");
  p.classList.remove("show"); p.hidden = true;
  fpState = { dim: null, btn: null };
}

/* =========================== RENDER Y CONTEXTO =========================== */
function render() {
  if (!state.payload) return;
  state.tk = tokens();
  state.vista = filtrar(state.filas, state.filtros);
  state.d = ENG().calc(state.vista, state.filas);
  renderFiltros();
  renderSeccion(state.seccion);
}

function renderSeccion(sec) {
  SEC_KEYS().forEach((k) => { $(`sec-${k}`).hidden = k !== sec; });
  document.querySelectorAll("#dashTabs .tab").forEach((t) => {
    t.classList.toggle("active", t.dataset.seccion === sec);
  });
  if (!state.payload || !state.d) return;
  
  // KPIs
  if (secDef(sec).kpis) renderKPIs();
  
  // Gráficos y Tablas
  SPECS.filter((c) => c.sec === sec).forEach(mountChart);
  XSPECS.filter((x) => x.sec === sec).forEach((x) => {
    const el = $(x.id);
    if (x.render) x.render(state.d, el);
    else { if (el.querySelector(".sk")) el.innerHTML = ""; renderTabla(el, x.id, x.table(state.d)); }
  });
}

function renderKPIs() {
  const d = state.d;
  DS().kpis.forEach((id) => {
    const k = KLIB[id];
    const card = document.querySelector(`.kpi[data-kpi="${id}"]`);
    if (!card) return;
    const valor = k.val(d.k);
    const num = card.querySelector(".kpi-num");
    if (num.querySelector(".sk")) num.textContent = "";
    num.textContent = valor == null ? "—" : k.f(valor);

    // Texto descriptivo y barra de progreso
    let mid = `<p class="kpi-sub">${k.sub(d.k)}</p>`;
    if (k.bar) mid += `<div class="kpi-bar"><i style="width:${Math.max(0, Math.min(100, k.bar(d.k) || 0))}%"></i></div>`;
    
    // Estado (píldora de color)
    const st = k.status ? k.status(valor, d.k) : null;
    if (st) mid += `<span class="status status-${st[0]}"><i class="fas ${st[1]}"></i>${st[2]}</span>`;
    
    card.querySelector(".kpi-mid").innerHTML = mid;
  });
}

/* =========================== CARGA DE DATOS =========================== */
async function consultarPublicados() {
  const { data, error } = await sb.from(CONFIG.TABLE)
    .select("sheet_name, row_index, meta:data->meta")
    .in("sheet_name", DS_KEYS.map(k => DATASETS[k].sheet));
  if (!error) {
    (data || []).forEach(r => { if (!PUB[r.sheet_name]) PUB[r.sheet_name] = r; });
  }
}

async function fetchDataset() {
  const { data, error } = await sb.from(CONFIG.TABLE)
    .select("row_index, data")
    .eq("sheet_name", DS().sheet)
    .order("row_index", { ascending: false })
    .limit(1);
  if (error) throw error;
  return data && data[0] ? data[0] : null;
}

async function cargarDatos() {
  document.body.classList.add("is-loading");
  try {
    const row = await fetchDataset();
    const payload = row && row.data ? row.data : null;
    
    if (!payload || !payload.filas) {
      state.payload = null; state.filas = [];
      $("globalState").innerHTML = `<div class="global-empty"><span class="ge-ico"><i class="fas fa-file-excel"></i></span><h2>Sin datos</h2><p>Carga el Excel en la pantalla de inicio.</p></div>`;
      return;
    }

    state.payload = payload;
    state.filas = ENG().prep(payload.filas);
    state.dims = calcDims(state.filas);
    state.uploadedAt = payload.meta?.uploadedAt;
    state.lastSync = new Date(); // <-- Agregado para la última consulta
    
    $("globalState").innerHTML = "";
    pintarStatus(); // <-- Agregado para llenar la tarjeta
    render();
        setSync("live", "En vivo · ahora");
  }   
  
  catch (err) {
    console.error(err);
    $("globalState").innerHTML = `<div class="global-empty is-error"><h2>Error de conexión</h2><p>${esc(err.message)}</p></div>`;
  } finally {
    document.body.classList.remove("is-loading");
  }
}

/* =========================== EVENTOS =========================== */
function engancharEventos() {
  document.addEventListener("click", (e) => {
    const t = e.target;
    
    // Botón Actualizar
    if (t.closest(".js-refresh")) { 
      cargarDatos(); 
      return; 
    }
    
    // Botón Tema (Claro / Oscuro)
    if (t.closest("#btnTheme")) { 
      toggleTheme(); 
      return; 
    }

    // Abrir / Cerrar Paneles de Filtro
    const fo = t.closest(".js-fopen");
    if (fo) { e.stopPropagation(); abrirPanel(fo); return; }
    
    // Evitar que se cierre el panel al hacer clic dentro de él
    if (t.closest("#fpanel")) {
      // Botón Aplicar del panel
      if (t.closest(".js-fp-apply")) {
        const checks = Array.from($("fpanel").querySelectorAll(".fp-check:checked")).map(c => c.value);
        state.filtros[$("fpanel").dataset.dim] = checks.length ? checks : "";
        cerrarPanel();
        render();
        return;
      }

      // Botón Limpiar del panel
      if (t.closest(".js-fp-clear")) {
        state.filtros[$("fpanel").dataset.dim] = "";
        cerrarPanel();
        render();
        return;
      }
      
      // Si hacen clic en la etiqueta del checkbox (para que no se cierre el panel)
      if (t.closest(".fp-opt")) {
        return; 
      }
    }
    
    // Si hace clic fuera del panel, se cierra
    if (!t.closest("#fpanel") && fpState.dim) {
      cerrarPanel();
    }

    // Limpiar TODOS los filtros (el botón general)
    if (t.closest(".js-clear")) {
      state.filtros = {};
      render();
      return;
    }

    // Botón de información (i)
    const info = t.closest(".js-info");
    if (info) {
      const data = INFO[info.dataset.info];
      if (data) alert(`${data.title}\n\n${data.what}\n\n${data.how}`);
    }
  });
}

function pintarStatus() {
  const m = (state.payload && state.payload.meta) || {};
  $("stArchivo").textContent = m.archivo || "—";
  $("stArchivo").title = m.archivo || "";
  $("stHoja").textContent = m.hoja || DS().tab;
  $("stRegistros").textContent = state.filas.length ? fmt(state.filas.length) : "—";
  $("stPeriodo").textContent = "Actual"; // O podés calcularlo si tenés años en los datos
  $("stContenido").textContent = DS().kpis.length + " KPIs · " + SPECS.length + " gráficos · " + XSPECS.length + " tablas";
  $("stPublicado").textContent = state.uploadedAt ? relTime(state.uploadedAt) : "—";
  $("stPublicado").title = state.uploadedAt ? new Date(state.uploadedAt).toLocaleString("es-PE") : "";
  $("stSync").textContent = state.lastSync ? relTime(state.lastSync) : "recién";
  
  const bm = $("bhMeta");
  if (bm) bm.innerHTML = state.uploadedAt ? `<i class="fas fa-cloud-arrow-up"></i>Publicado ${relTime(state.uploadedAt)}` : "";
}

// ==========================================
// ARREGLO: TEMA Y ESTADO DE SINCRONIZACIÓN
// ==========================================
function setTheme(t) {
  document.documentElement.setAttribute("data-theme", t);
  try { localStorage.setItem(CONFIG.LS_THEME, t); } catch (_) {}
  const b = $("btnTheme");
  b.innerHTML = `<i class="fas ${t === "dark" ? "fa-sun" : "fa-moon"}"></i>`;
  b.title = `Cambiar a tema ${t === "dark" ? "claro" : "oscuro"} (tecla T)`;
  if (state.payload) render(); // Repintar gráficos con los nuevos colores
}

function toggleTheme() {
  setTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
}

function setSync(modo, texto) {
  const s = $("syncStatus");
  if (!s) return;
  s.dataset.mode = modo;
  $("syncText").textContent = texto;
}

/* =========================== INICIO =========================== */
(async function init() {
  setupChartDefaults();
  state.seccion = SEC_KEYS()[0];
  construirLayout();
  engancharEventos();
  renderSeccion(state.seccion);
  await cargarDatos();
})();