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
  // Buscar la fila de encabezados (donde aparece ano_eje, sec_func o mto_pia)
  let hIdx = 0;
  for (let i = 0; i < Math.min(20, rows.length); i++) {
    if (rows[i] && rows[i].some(c => c && (c.toString().toLowerCase() === "sec_func" || c.toString().toLowerCase() === "mto_pia"))) {
      hIdx = i; break;
    }
  }
  const headers = (rows[hIdx] || []).map(h => (h || "").toString().trim().toLowerCase());
  
  // Función auxiliar para buscar el índice de una columna por coincidencia parcial
  const find = (names) => {
    for (const name of names) {
      const idx = headers.findIndex(h => h.includes(name));
      if (idx !== -1) return idx;
    }
    return -1;
  };

  // Identificar columnas clave
  const cSecFunc = find(["sec_func"]);
  const cMeta = find(["meta"]); // Puede haber más de una columna 'meta', priorizamos la que tiene el número
  const cGenerica = find(["generica", "gen"]); // Para el segmentador GEN
  const cClasifDet = find(["clasif gasto det", "clasificador"]); 
  
  // Columnas crudas de montos
  const cPia = find(["mto_pia"]);
  const cPim = find(["mto_pim"]);
  const cCert = find(["mto_certificado"]);
  const cCanual = find(["mto_compro_anual"]);

  // Detectores de rangos para las sumas mensuales (mto_at_comp_01 a _12, etc.)
  const findRange = (prefix) => {
    const out = [];
    for (let i = 1; i <= 12; i++) {
      const p = `${prefix}_${String(i).padStart(2, "0")}`;
      const idx = headers.findIndex(h => h.includes(p));
      if (idx !== -1) out.push(idx);
    }
    return out;
  };
  const colsComp = findRange("mto_at_comp");
  const colsDev = findRange("mto_devenga");
  const colsGiro = findRange("mto_girado");
  const colsPago = findRange("mto_pagado");

  const filas = [];
  let tPia = 0, tPim = 0, tCert = 0, tCanual = 0, tComp = 0, tDev = 0, tGiro = 0, tPago = 0, tSaldo = 0;

  // Metas excluidas (213, 214, 215)
  const METAS_FN = ["213", "214", "215"];

  for (let i = hIdx + 1; i < rows.length; i++) {
    const r = rows[i]; if (!r) continue;

    let secFunc = norm(r[cSecFunc]);
    // Filtrar filas sin meta, o que no tengan números
    if (!secFunc || secFunc === "0" || !/\d/.test(secFunc)) continue; 

    // Formatear meta: quitar ceros a la izquierda
    secFunc = secFunc.replace(/^0+/, "") || "0";
    
    // Determinar si es una meta FN
    let esMetaFN = false;
    if (METAS_FN.includes(secFunc)) esMetaFN = true;
    
    // Clasificador
    let clasif = norm(r[cClasifDet]) || "SIN CLASIFICADOR";
    
    // Genérica
    let gen = norm(r[cGenerica]) || "SIN GENÉRICA";

    // Calcular montos
    const pia = num(r[cPia]);
    const pim = num(r[cPim]);
    const cert = num(r[cCert]);
    const canual = num(r[cCanual]);
    
    const sum = (cols) => cols.reduce((acc, idx) => acc + num(r[idx]), 0);
    const comp = sum(colsComp);
    const dev = sum(colsDev);
    const giro = sum(colsGiro);
    const pago = sum(colsPago);
    const saldo = pim - cert;

    // Acumular totales generales
    tPia += pia; tPim += pim; tCert += cert; tCanual += canual;
    tComp += comp; tDev += dev; tGiro += giro; tPago += pago; tSaldo += saldo;

    filas.push({
      secFunc,
      meta: secFunc, // Alias para compatibilidad con el dashboard
      esMetaFN,
      clasif,
      gen,
      pia, pim, cert, canual, comp, dev, giro, pago, saldo
    });
  }

  return {
    kpis: {
      pia: tPia, pim: tPim, cert: tCert, canual: tCanual,
      comp: tComp, dev: tDev, giro: tGiro, pago: tPago, saldo: tSaldo
    },
    filas
  };
}