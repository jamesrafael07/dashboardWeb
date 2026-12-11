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
  
  // Pasamos los headers a MAYÚSCULAS para buscar de forma segura
  const headers = (rows[hIdx] || []).map(h => (h || "").toString().trim().toUpperCase());
  
  // Función auxiliar para buscar el índice exacto
  const findExact = (name) => headers.findIndex(h => h === name);
  const findPartial = (name) => headers.findIndex(h => h.includes(name));

  // Identificar columnas clave
  const cSecFunc = findExact("SEC_FUNC");
  
  // Columnas para construir el CLASIFICADOR
  const idxTipoTrans = findExact("TIPO_TRANSACCION") !== -1 ? findExact("TIPO_TRANSACCION") : findPartial("TIPO_TRANSACCION");
  const idxGen = findExact("GENERICA") !== -1 ? findExact("GENERICA") : findPartial("GENERICA");
  const idxSubGen = findExact("SUBGENERICA") !== -1 ? findExact("SUBGENERICA") : findPartial("SUBGENERICA");
  const idxSubGenDet = findExact("SUBGENERICA_DET") !== -1 ? findExact("SUBGENERICA_DET") : findPartial("SUBGENERICA_DET");
  const idxEsp = findExact("ESPECIFICA") !== -1 ? findExact("ESPECIFICA") : findPartial("ESPECIFICA");
  const idxEspDet = findExact("ESPECIFICA_DET") !== -1 ? findExact("ESPECIFICA_DET") : findPartial("ESPECIFICA_DET");
  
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
    
    // --- RECONSTRUCCIÓN DEL CLASIFICADOR ---
    // Función que extrae el primer número antes del punto (ej. "6.GASTOS" -> "6")
    const getCode = (val) => {
      const s = norm(val);
      const p = s.indexOf('.');
      let code = p !== -1 ? s.substring(0, p).trim() : s;
      // Ignorar montos, ceros o vacíos
      if (code === "0" || code === "" || code.length > 2 || !isNaN(Number(code)) && code.length > 2) return "";
      return code;
    };

    // Función que extrae el texto después del punto (ej. "3.GASTO" -> "GASTO")
    const getText = (val) => {
      const s = norm(val);
      const p = s.indexOf('.');
      return p !== -1 ? s.substring(p + 1).trim() : s;
    };

    // Obtener valores de las columnas normales
    const colTipoTrans = idxTipoTrans !== -1 ? r[idxTipoTrans] : "";
    const colGen = idxGen !== -1 ? r[idxGen] : "";
    const colSubGen = idxSubGen !== -1 ? r[idxSubGen] : "";
    const colSubGenDet = idxSubGenDet !== -1 ? r[idxSubGenDet] : "";
    const colEsp = idxEsp !== -1 ? r[idxEsp] : "";
    const colEspDet = idxEspDet !== -1 ? r[idxEspDet] : "";

    // Sacar los códigos numéricos
    const eTipoTrans = getCode(colTipoTrans);
    const eGen = getCode(colGen);
    const eSubGen = getCode(colSubGen);
    const eSubGenDet = getCode(colSubGenDet);
    const eEsp = getCode(colEsp);
    const eEspDet = getCode(colEspDet);

    // Armar el código "esp" (ej. 2.6.2.2.6.2)
    const esp = [eTipoTrans, eGen, eSubGen, eSubGenDet, eEsp, eEspDet].filter(Boolean).join(".");
    
    // Sacar el nombre (texto después del punto de especifica_det)
    const nombreClasif = getText(colEspDet);
    
    // Armar el CLAS GASTO DET final (Código - Nombre)
    const clasif = esp ? `${esp} - ${nombreClasif}` : "SIN CLASIFICADOR";
    
    // La genérica completa para el filtro
    const gen = norm(colGen);

    // --- CÁLCULO DE MONTOS ---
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