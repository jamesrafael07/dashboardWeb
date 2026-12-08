const SUPABASE_URL = "https://ieblbnoyvppyiixtjgpk.supabase.co";
const SUPABASE_KEY = "sb_publishable_jDIyPv2xMqmOMrQr6oaHog_jec-bv6T";
const supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const fileInput = document.getElementById('excelFile');
const sheetStatus = document.getElementById('sheetStatus');
const sheetList = document.getElementById('sheetList');
const btnSubir = document.getElementById('btnSubir');
const mensaje = document.getElementById('mensaje');
const progressBox = document.getElementById('progressBox');
const progressBar = document.getElementById('progressBar');
const progressLabel = document.getElementById('progressLabel');
const progressPct = document.getElementById('progressPct');
const tipoDetected = document.getElementById('tipoDetected');
const tipoNombre = document.getElementById('tipoNombre');

// Variables del nuevo HTML (revisión)
const panelUpload = document.getElementById('panelUpload');
const panelReview = document.getElementById('panelReview');
const panelDone = document.getElementById('panelDone');
const fileName = document.getElementById('fileName');
const fileInfo = document.getElementById('fileInfo');
const dsCards = document.getElementById('dsCards');
const colsPreview = document.getElementById('colsPreview');
const previewTable = document.getElementById('previewTable');
const btnOtro = document.getElementById('btnOtro');
const btnOtroDone = document.getElementById('btnOtroDone');

let resultadoPendiente = null;
let sheetNameSelected = "SheetGasto"; // Pestaña por defecto

function setProgreso(pct, label) {
  progressBox.hidden = false;
  progressBar.style.width = pct + '%';
  progressPct.textContent = Math.round(pct) + '%';
  if (label) progressLabel.textContent = label;
}
function ocultarProgreso() { setTimeout(() => { progressBox.hidden = true; }, 1500); }

function procesarEnWorker(rows) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('js/worker.js');
    worker.onmessage = (e) => {
      const data = e.data;
      worker.terminate();
      if (data.ok) resolve(data.resultado);
      else reject(new Error(data.error || 'Error en worker'));
    };
    worker.onerror = (err) => {
      worker.terminate();
      reject(new Error('Error del worker: ' + (err.message || 'desconocido')));
    };
    worker.postMessage({ rows });
  });
}

// Utilidad para formatear números
const fmt = (n) => new Intl.NumberFormat('es-PE', { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(n || 0);

fileInput.addEventListener('change', async function (e) {
  const file = e.target.files[0];
  if (!file) return;

  resultadoPendiente = null;
  mensaje.hidden = true;
  panelUpload.hidden = true;
  panelReview.hidden = true;
  panelDone.hidden = true;
  
  try {
    setProgreso(5, 'Leyendo archivo…');
    const data = new Uint8Array(await file.arrayBuffer());

    setProgreso(15, 'Abriendo Excel…');
    const workbook = XLSX.read(data, { type: 'array', cellDates: false, cellNF: false, cellStyles: false });

    // Toma la hoja "SheetGasto" o la primera si no existe
    let hoja = workbook.SheetNames.includes("SheetGasto") ? "SheetGasto" : workbook.SheetNames[0];

    if (!hoja) {
      setProgreso(100, 'Error');
      mostrarMensaje('❌ El Excel no tiene hojas válidas.', 'error');
      ocultarProgreso();
      return;
    }

    sheetNameSelected = "SheetGasto";

    setProgreso(30, `Leyendo ${hoja}…`);
    const worksheet = workbook.Sheets[hoja];
    const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, raw: true, defval: '' });

    setProgreso(55, `Procesando ${rows.length} filas…`);
    const agregado = await procesarEnWorker(rows);

    resultadoPendiente = { payload: agregado };

    // --- Llenar UI de revisión ---
    fileName.textContent = file.name;
    fileInfo.textContent = `${(file.size / 1024 / 1024).toFixed(2)} MB · ${rows.length} filas`;

    // Tarjeta de hoja detectada
    dsCards.innerHTML = `
      <div class="ds-card is-sel is-view">
        <div class="ds-top">
          <input type="checkbox" class="ds-check" checked disabled>
          <span class="ds-ico"><i class="fas fa-file-excel"></i></span>
          <div class="ds-name"><b>${hoja}</b><small>Hoja seleccionada para publicar</small></div>
        </div>
        <dl class="ds-kpis">
          <div><dt>Total PIA</dt><dd>${fmt(agregado.kpis.pia)}</dd></div>
          <div><dt>Total PIM</dt><dd>${fmt(agregado.kpis.pim)}</dd></div>
          <div><dt>Total Devengado</dt><dd>${fmt(agregado.kpis.dev)}</dd></div>
          <div><dt>Total Saldo</dt><dd>${fmt(agregado.kpis.saldo)}</dd></div>
        </dl>
        <div class="ds-foot">
          <span><i class="fas fa-circle-check"></i> ${agregado.filas.length} filas procesadas</span>
        </div>
      </div>
    `;

    // Columnas reconocidas
    colsPreview.innerHTML = `
      <li class="ok"><i class="fas fa-check-circle"></i> <span>Sec Func (Metas)</span></li>
      <li class="ok"><i class="fas fa-check-circle"></i> <span>Clasificador de Gasto</span></li>
      <li class="ok"><i class="fas fa-check-circle"></i> <span>Genérica</span></li>
      <li class="ok"><i class="fas fa-check-circle"></i> <span>PIA, PIM, Certificado, Comp. Anual</span></li>
      <li class="ok"><i class="fas fa-check-circle"></i> <span>Compromiso, Devengado, Girado, Pagado</span></li>
    `;

    // Tabla de previsualización (primeras 5 filas)
    const cols = ["Meta", "Clasificador", "Genérica", "PIA", "PIM", "Cert.", "Comp. Anual", "Compromiso", "Devengado", "Girado", "Pagado", "Saldo"];
    let html = `<thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>`;
    agregado.filas.slice(0, 5).forEach(f => {
      html += `<tr>
        <td>${f.secFunc}</td>
        <td>${f.clasif.substring(0, 30)}...</td>
        <td>${f.gen.substring(0, 20)}...</td>
        <td class="num">${fmt(f.pia)}</td>
        <td class="num">${fmt(f.pim)}</td>
        <td class="num">${fmt(f.cert)}</td>
        <td class="num">${fmt(f.canual)}</td>
        <td class="num">${fmt(f.comp)}</td>
        <td class="num">${fmt(f.dev)}</td>
        <td class="num">${fmt(f.giro)}</td>
        <td class="num">${fmt(f.pago)}</td>
        <td class="num">${fmt(f.saldo)}</td>
      </tr>`;
    });
    html += `</tbody>`;
    previewTable.innerHTML = html;

    setProgreso(100, `Procesado`);
    ocultarProgreso();
    
    panelReview.hidden = false;

  } catch (err) {
    console.error(err);
    setProgreso(100, 'Error');
    mostrarMensaje('❌ Error: ' + err.message, 'error');
    panelUpload.hidden = false;
    ocultarProgreso();
  }
});

btnSubir.addEventListener('click', async function () {
  if (!resultadoPendiente) { mostrarMensaje('Primero selecciona un archivo válido.', 'error'); return; }
  btnSubir.disabled = true;
  btnSubir.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Subiendo…';
  
  setProgreso(0, `Subiendo datos…`);
  try {
    const { payload } = resultadoPendiente;
    
    await supabaseClient.from('dashboard_data').delete().eq('sheet_name', sheetNameSelected);
    
    // Empaquetamos con metadatos mínimos
    const meta = { 
      archivo: fileName.textContent, 
      hoja: sheetNameSelected, 
      uploadedAt: new Date().toISOString() 
    };
    
    const { error } = await supabaseClient.from('dashboard_data').insert([{ 
      sheet_name: sheetNameSelected, 
      row_index: 0, 
      data: { ...payload, meta } 
    }]);
    
    if (error) throw error;

    setProgreso(100, `Subido`);
    panelReview.hidden = true;
    panelDone.hidden = false;
    ocultarProgreso();
    
    // Notificar a otras pestañas
    try {
      const bc = new BroadcastChannel('core-dashboard');
      bc.postMessage({ type: 'data-updated', sheets: [sheetNameSelected], at: Date.now() });
      bc.close();
    } catch (_) {}

  } catch (err) {
    console.error(err);
    mostrarMensaje('❌ Error: ' + err.message, 'error');
    setProgreso(100, 'Error');
    ocultarProgreso();
  } finally {
    btnSubir.disabled = false;
    btnSubir.innerHTML = '<i class="fas fa-cloud-arrow-up"></i> <span>Publicar en el dashboard</span>';
  }
});

// Volver al inicio
btnOtro.addEventListener('click', () => { fileInput.value = ''; panelReview.hidden = true; panelUpload.hidden = false; });
if (btnOtroDone) btnOtroDone.addEventListener('click', () => { fileInput.value = ''; panelDone.hidden = true; panelUpload.hidden = false; });

function mostrarMensaje(texto, tipo) {
  mensaje.textContent = texto;
  mensaje.className = 'mensaje ' + tipo;
  mensaje.hidden = false;
}

// ... (todo tu código anterior) ...

function mostrarMensaje(texto, tipo) {
  mensaje.textContent = texto;
  mensaje.className = 'mensaje ' + tipo;
  mensaje.hidden = false;
}

// ==========================================
// NUEVA LÓGICA PARA LA TARJETA "DATOS PUBLICADOS"
// ==========================================
const pubList = document.getElementById('pubList');
const pubSub = document.getElementById('pubSub');
const btnPubRefresh = document.getElementById('btnPubRefresh');

async function cargarPublicados() {
  try {
    pubSub.textContent = "Consultando Supabase…";
    const { data, error } = await supabaseClient
      .from('dashboard_data')
      .select('row_index, data')
      .eq('sheet_name', 'SheetGasto')
      .order('row_index', { ascending: false })
      .limit(1);

    if (error) throw error;

    if (!data || data.length === 0) {
      pubSub.textContent = "No hay datos publicados aún.";
      pubList.innerHTML = `<div class="pub-item is-empty" style="opacity:0.6; cursor:default;">
        <i class="fas fa-folder-open"></i>
        <div class="pub-name">Sin publicaciones<small>Sube un archivo para empezar</small></div>
      </div>`;
      return;
    }

    const row = data[0];
    const meta = row.data.meta || {};
    const fecha = meta.uploadedAt ? new Date(meta.uploadedAt).toLocaleString('es-PE') : 'Fecha desconocida';
    const archivo = meta.archivo || 'Archivo sin nombre';
    const filas = row.data.filas ? row.data.filas.length : 0;

    pubSub.textContent = "Última actualización exitosa";
    
    pubList.innerHTML = `
      <div class="pub-group">
        <div class="pub-file"><i class="fas fa-file-excel"></i> ${archivo}</div>
        <a href="dashboard.html" class="pub-item">
          <i class="fas fa-chart-pie"></i>
          <div class="pub-name">
            SheetGasto
            <small>${filas} clasificadores</small>
          </div>
          <div class="pub-meta">${fecha.split(',')[0]}</div>
        </a>
      </div>
    `;

  } catch (err) {
    console.error(err);
    pubSub.textContent = "Error al consultar";
    pubList.innerHTML = `<div class="pub-item is-empty" style="cursor:default;">
        <i class="fas fa-triangle-exclamation" style="color:var(--crit)"></i>
        <div class="pub-name">Error de conexión<small>${err.message}</small></div>
      </div>`;
  }
}

cargarPublicados();

if (btnPubRefresh) {
  btnPubRefresh.addEventListener('click', () => {
    cargarPublicados();
    btnPubRefresh.classList.add('is-loading');
    setTimeout(() => btnPubRefresh.classList.remove('is-loading'), 500);
  });
}