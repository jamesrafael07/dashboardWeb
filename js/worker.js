self.onmessage = function (e) {
  try {
    const { rows } = e.data;
    if (!rows || rows.length === 0) throw new Error("Hoja vacía");

    // Procesar el reporte de gastos
    const resultado = procesarGastos(rows);
    self.postMessage({ ok: true, resultado });
  } catch (err) {
    self.postMessage({ ok: false, error: err.message });
  }
};

function norm(v) { return v !== undefined && v !== null ? v.toString().trim() : ""; }
function num(v) {
  if (typeof v === "number") return isFinite(v) ? v : 0;
  if (v === null || v === undefined || v === "") return 0;
  const s = v.toString().replace(",", ".").replace(/[^0-9.\-]/g, "");
  const n = parseFloat(s);
  return isFinite(n) ? n : 0;
}

function procesarGastos(rows) {
  // Buscar la fila de encabezados
  let hIdx = 0;
  for (let i = 0; i < Math.min(20, rows.length); i++) {
    if (rows[i] && rows[i].some(c => c && (c.toString().toLowerCase().trim() === "sec_func" || c.toString().toLowerCase().trim() === "ano_eje"))) {
      hIdx = i; break;
    }
  }
  const headers = (rows[hIdx] || []).map(h => (h || "").toString().trim().toUpperCase());
  
  // Función auxiliar para buscar el índice exacto
  const findExact = (name) => headers.findIndex(h => h === name);
  const findPartial = (name) => headers.findIndex(h => h.includes(name));

  // Identificar columnas clave
  const cSecFunc = findExact("SEC_FUNC");
  // Buscamos la columna exacta "CLAS GASTO DET" (la que tiene la fórmula 2.6.8...)
  let cClasifDet = findExact("CLAS GASTO DET");
  if (cClasifDet === -1) cClasifDet = findPartial("CLAS GASTO DET");
  
  const cGenerica = findExact("GENERICA") !== -1 ? findExact("GENERICA") : findPartial("GENERICA");
  
  // Columnas crudas de montos
  const cPia = findExact("MTO_PIA") !== -1 ? findExact("MTO_PIA") : findPartial("PIA");
  const cPim = findExact("MTO_PIM") !== -1 ? findExact("MTO_PIM") : findPartial("PIM");
  const cCert = findExact("MTO_CERTIFICADO") !== -1 ? findExact("MTO_CERTIFICADO") : findPartial("CERT");
  const cCanual = findExact("MTO_COMPRO_ANUAL") !== -1 ? findExact("MTO_COMPRO_ANUAL") : findPartial("CANUAL");

  // Detectores de rangos para las sumas mensuales
  const findRange = (prefix) => {
    const out = [];
    for (let i = 1; i <= 12; i++) {
      const p = `${prefix}_${String(i).padStart(2, "0")}`;
      const idx = headers.findIndex(h => h.includes(p));
      if (idx !== -1) out.push(idx);
    }
    return out;
  };
  const colsComp = findRange("MTO_AT_COMP");
  const colsDev = findRange("MTO_DEVENGA");
  const colsGiro = findRange("MTO_GIRADO");
  const colsPago = findRange("MTO_PAGADO");

  const filas = [];
  let tPia = 0, tPim = 0, tCert = 0, tCanual = 0, tComp = 0, tDev = 0, tGiro = 0, tPago = 0, tSaldo = 0;
  const METAS_FN = ["213", "214", "215"];

  for (let i = hIdx + 1; i < rows.length; i++) {
    const r = rows[i]; if (!r) continue;

    let secFunc = norm(r[cSecFunc]);
    if (!secFunc || secFunc === "0" || !/\d/.test(secFunc)) continue; 

    secFunc = secFunc.replace(/^0+/, "") || "0";
    let esMetaFN = METAS_FN.includes(secFunc);
    
    // EL CAMBIO CLAVE: Extraer el texto tal cual viene del Excel
    let clasif = "SIN CLASIFICADOR";
    if (cClasifDet !== -1 && r[cClasifDet] !== undefined && r[cClasifDet] !== null) {
      clasif = r[cClasifDet].toString().trim();
    }
    
    let gen = "SIN GENÉRICA";
    if (cGenerica !== -1 && r[cGenerica] !== undefined && r[cGenerica] !== null) {
      gen = r[cGenerica].toString().trim();
    }

    const pia = num(r[cPia]);
    const pim = num(r[cPim]);
    const cert = num(r[cCert]);
    const canual = num(r[cCanual]);
    
    const sum = (cols) => cols.reduce((acc, idx) => acc + num(r[idx]), 0);
    const comp = sum(colsComp);
    const dev = sum(colsDev);
    const giro = sum(colsGiro);
    const pago = sum(colsPago);
    const saldo = pim - cert; // <-- Corrección que hicimos antes

    tPia += pia; tPim += pim; tCert += cert; tCanual += canual;
    tComp += comp; tDev += dev; tGiro += giro; tPago += pago; tSaldo += saldo;

    filas.push({
      secFunc, meta: secFunc, esMetaFN, clasif, gen,
      pia, pim, cert, canual, comp, dev, giro, pago, saldo
    });
  }

  return {
    kpis: { pia: tPia, pim: tPim, cert: tCert, canual: tCanual, comp: tComp, dev: tDev, giro: tGiro, pago: tPago, saldo: tSaldo },
    filas
  };
}