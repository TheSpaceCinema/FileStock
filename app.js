/* ==========================================================================
   APP STOCK MAGAZZINO CINEMA - FILE COMPLETO APP.JS (FIXED & ENHANCED)
   ========================================================================== */
let mag = [], size = [], rows = [], postMixProducts = [];
let cinemaName = "TSC Beinasco";
let warehouses = ["Bar Principale", "Deposito Centrale", "Stand Popcorn"]; 
let warehouseTypes =
JSON.parse(
  localStorage.getItem("warehouse_types")
) || {};
let warehouseProducts = {};
let currentKgWarehouse = null;
let netSales =
  parseFloat(
    localStorage.getItem(
      "net_sales_" + cinemaName
    )
  ) || 0;
let currentTab = 0; 
let productSortDirection = "az";
let countsData = {}; 
let hiddenProducts =
JSON.parse(
  localStorage.getItem("hidden_products")
) || {};
let showHiddenMode = false;
let summaryGlobalRedFilter = false;
let summaryProductRedFilter = false;
let stockModified = false;
let barcodeIndex=new Map(),barcodeScannerBuffer="",barcodeScannerLastKeyAt=0,barcodeCameraStream=null,barcodeCameraTimer=null;

/* --- ARCHIVIO CENTRALE INVENTARI GOOGLE APPS SCRIPT --- */
const INVENTORY_ARCHIVE_WEBAPP_URL = "https://script.google.com/macros/s/AKfycbx4VZsMDM5mNld4PV8RZBwv2OSGOAdM-KnK7Wtc9TtFMf5Uc4DgyLwrC9vrHSEYUVcT/exec";
const INVENTORY_ARCHIVE_TOKEN = "TSC-Inventory-2026";

const MAX_FIELDS = 10;

/* --- ALERT AMMANCHI: SOGLIE GLOBALI PROTETTE --- */
const ALERT_PASSWORD_INITIAL = "Ammanchi#2026!";
const ALERT_THRESHOLDS_KEY = "inventory_alert_thresholds_global";
const DEFAULT_ALERT_THRESHOLDS = { globalGreen: 0.10, globalYellow: 0.50, productGreen: 2.00, productYellow: 5.00 };
let alertThresholdsUnlocked = false;
function getAlertThresholds() {
  try {
    const saved = JSON.parse(localStorage.getItem(ALERT_THRESHOLDS_KEY));
    return { ...DEFAULT_ALERT_THRESHOLDS, ...(saved || {}) };
  } catch(e) { return { ...DEFAULT_ALERT_THRESHOLDS }; }
}
function populateAlertThresholdFields() {
  const t = getAlertThresholds();
  const map = { alertGlobalGreen:t.globalGreen, alertGlobalYellow:t.globalYellow, alertProductGreen:t.productGreen, alertProductYellow:t.productYellow };
  Object.entries(map).forEach(([id,val]) => { const el=$(id); if(el){ el.value=val; el.disabled=!alertThresholdsUnlocked; } });
  const saveBtn=$("saveAlertBtn"), unlockBtn=$("unlockAlertBtn"), status=$("alertLockStatus");
  if(saveBtn) saveBtn.style.display=alertThresholdsUnlocked ? "inline-block" : "none";
  if(unlockBtn) unlockBtn.style.display=alertThresholdsUnlocked ? "none" : "inline-block";
  if(status) status.textContent=alertThresholdsUnlocked ? "🔓 Soglie sbloccate fino al salvataggio o al ricaricamento." : "🔒 Modifica protetta da password.";
}
function unlockAlertThresholds() {
  const password=prompt("Inserisci la password per modificare le soglie alert:");
  if(password===null) return;
  if(password!==ALERT_PASSWORD_INITIAL){ alert("Password non corretta."); return; }
  alertThresholdsUnlocked=true;
  populateAlertThresholdFields();
}
function saveAlertThresholds() {
  if(!alertThresholdsUnlocked) return;
  const next={
    globalGreen:n($("alertGlobalGreen")?.value), globalYellow:n($("alertGlobalYellow")?.value),
    productGreen:n($("alertProductGreen")?.value), productYellow:n($("alertProductYellow")?.value)
  };
  if(next.globalGreen<0 || next.productGreen<0 || next.globalYellow<=next.globalGreen || next.productYellow<=next.productGreen){
    alert("Controlla le soglie: il limite giallo deve essere maggiore del limite verde."); return;
  }
  localStorage.setItem(ALERT_THRESHOLDS_KEY,JSON.stringify(next));
  alertThresholdsUnlocked=false;
  populateAlertThresholdFields();
  render();
  alert("Soglie alert salvate per tutti i cinema.");
}
function getAlertLevel(percent, greenMax, yellowMax) {
  if(!Number.isFinite(percent)) return "gray";
  if(percent < greenMax) return "green";
  if(percent <= yellowMax) return "yellow";
  return "red";
}
function hasAnyInventoryCount() {
  return Object.values(countsData || {}).some(byProduct => Object.values(byProduct || {}).some(c =>
    ["box","sleeve","sfuso"].some(k => Array.isArray(c?.[k]) && c[k].some(v => n(v)!==0))
  )) || getCandyTotalKg()>0 || Object.keys(getPostMixProductTotals()).length>0 || Object.keys(getDistributorsContaFinaleTotals()).length>0;
}
function getAlertContext() {
  let soldTotal=0, shortageTotal=0;
  rows.forEach(r => {
    soldTotal += Math.max(0,n(r.venduto))*Math.max(0,n(r.standardCost));
    const diffValue=(getGlobalRilevato(r.code,r)-n(r.atteso))*n(r.standardCost);
    if(diffValue<0) shortageTotal += Math.abs(diffValue);
  });
  return { soldTotal, shortageTotal, ready:hasAnyInventoryCount() };
}
function makeAlertIcon(shape, percent, level, title) {
  const cls=shape==="circle" ? "alert-circle" : "alert-diamond";
  const content=shape==="circle" ? "!" : "<span>!</span>";
  return `<span class="alert-icon ${cls} alert-${level}" title="${esc(title)}">${content}</span>`;
}
function makeProductAlertIcons(r,diffVal,ctx) {
  if(diffVal>=0) return "";
  if(!ctx.ready) return `<span class="alert-indicators">${makeAlertIcon("circle",NaN,"gray","Conteggio non ancora valorizzato")}${makeAlertIcon("diamond",NaN,"gray","Conteggio non ancora valorizzato")}</span>`;
  const t=getAlertThresholds(), shortage=Math.abs(diffVal);
  const globalPct=ctx.soldTotal>0 ? shortage/ctx.soldTotal*100 : NaN;
  const productSold=Math.max(0,n(r.venduto))*Math.max(0,n(r.standardCost));
  const productPct=productSold>0 ? shortage/productSold*100 : NaN;
  const gLevel=getAlertLevel(globalPct,t.globalGreen,t.globalYellow);
  const pLevel=productSold>0 ? getAlertLevel(productPct,t.productGreen,t.productYellow) : "red";
  const gTitle=Number.isFinite(globalPct) ? `● Ammanco € ${fmtMoney(shortage)} | Venduto totale a costo € ${fmtMoney(ctx.soldTotal)} | Incidenza ${globalPct.toFixed(2)}%` : "● Incidenza globale non calcolabile: venduto totale a costo pari a zero";
  const pTitle=Number.isFinite(productPct) ? `◆ Ammanco € ${fmtMoney(shortage)} | Venduto prodotto a costo € ${fmtMoney(productSold)} | Incidenza ${productPct.toFixed(2)}%` : "◆ Critico: ammanco rilevato senza vendite associate al prodotto";
  return `<span class="alert-indicators">${makeAlertIcon("circle",globalPct,gLevel,gTitle)}${makeAlertIcon("diamond",productPct,pLevel,pTitle)}</span>`;
}

function getProductAlertLevels(r, diffVal, ctx) {
  if (diffVal >= 0) return { globalLevel: "none", productLevel: "none" };
  if (!ctx.ready) return { globalLevel: "gray", productLevel: "gray" };

  const thresholds = getAlertThresholds();
  const shortage = Math.abs(diffVal);
  const globalPct = ctx.soldTotal > 0 ? (shortage / ctx.soldTotal) * 100 : NaN;
  const productSold = Math.max(0, n(r.venduto)) * Math.max(0, n(r.standardCost));
  const productPct = productSold > 0 ? (shortage / productSold) * 100 : NaN;

  return {
    globalLevel: getAlertLevel(globalPct, thresholds.globalGreen, thresholds.globalYellow),
    productLevel: productSold > 0 ? getAlertLevel(productPct, thresholds.productGreen, thresholds.productYellow) : "red"
  };
}

const DEFAULT_CINEMAS = [
  "TSC Beinasco", "TSC Belpasso", "TSC Bologna", "TSC Casamassima", "TSC Catanzaro",
  "TSC Cerro Maggiore", "TSC Corciano", "TSC Firenze", "TSC Genova", "TSC Grosseto",
  "TSC Guidonia", "Sede Piazza Augusto Imperatore", "TSC Lamezia Terme", "TSC Limena",
  "TSC Livorno", "TSC Lugagnano", "TSC Montebello", "TSC Montesilvano", "TSC Napoli",
  "TSC Nola", "TSC Parma Barilla", "TSC Parma Campus", "TSC Pradamano", "TSC Quartucciu",
  "TSC Roma Moderno", "TSC Roma Parco de' Medici", "TSC Rozzano", "TSC Salerno",
  "TSC Sestu", "TSC Silea", "TSC Surbo", "TSC Terni", "TSC Torino",
  "TSC Torri di Quartesolo", "TSC Trieste", "TSC Vimercate"
];

/* --- RICONOSCIMENTO AUTOMATICO CINEMA DAL FILE HISTORICAL (Y1) --- */
function normalizeCinemaMatchName(value) {
  return text(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\bTHE SPACE CINEMA\b/g, " ")
    .replace(/\bTHE SPACE\b/g, " ")
    .replace(/\bTSC\b/g, " ")
    .replace(/\bCINEMA\b/g, " ")
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchHistoricalCinemaName(rawName) {
  const rawNorm = norm(rawName);

  const exactMatch = DEFAULT_CINEMAS.find(name => norm(name) === rawNorm);
  if (exactMatch) return exactMatch;

  const aliases = {
    "SEDE PIAZZA AUGUSTO IMPERATORE": "Sede Piazza Augusto Imperatore",
    "TSC HEAD OFFICE": "Sede Piazza Augusto Imperatore",
    "HEAD OFFICE": "Sede Piazza Augusto Imperatore",
    "PARMA CENTRO": "TSC Parma Barilla"
  };

  if (aliases[rawNorm]) return aliases[rawNorm];

  const comparableName = normalizeCinemaMatchName(rawName);
  if (!comparableName) return "";

  const matches = DEFAULT_CINEMAS.filter(
    name => normalizeCinemaMatchName(name) === comparableName
  );

  return matches.length === 1 ? matches[0] : "";
}

function detectHistoricalCinemaName(matrix) {
  if (!Array.isArray(matrix) || matrix.length === 0) return "";

  // Nei report Vista verificati il cinema e nella cella Y1: riga 1, colonna 25.
  const y1Value = matrix[0] && matrix[0].length > 24 ? text(matrix[0][24]) : "";
  if (y1Value) return y1Value;

  // Fallback prudente per eventuali varianti future del report.
  const maxRows = Math.min(10, matrix.length);
  for (let r = 0; r < maxRows; r++) {
    const row = matrix[r] || [];
    for (let c = 0; c < row.length; c++) {
      const candidate = text(row[c]);
      if (candidate && matchHistoricalCinemaName(candidate)) return candidate;
    }
  }

  return "";
}

function applyCinemaFromHistorical(matrix) {
  const historicalCinemaRaw = detectHistoricalCinemaName(matrix);
  if (!historicalCinemaRaw) {
    return { found: false, matched: false, raw: "", cinema: "" };
  }

  const matchedCinema = matchHistoricalCinemaName(historicalCinemaRaw);
  if (!matchedCinema) {
    return { found: true, matched: false, raw: historicalCinemaRaw, cinema: "" };
  }

  cinemaName = matchedCinema;
  localStorage.setItem("cinema_info_name", cinemaName);
  updateHeaderTitle();

  const select = $("cinemaSelect");
  if (select) {
    const option = Array.from(select.options).find(opt => opt.value === cinemaName);
    if (option) {
      select.value = cinemaName;
      if ($("customCinemaDiv")) $("customCinemaDiv").style.display = "none";
    }
  }

  return { found: true, matched: true, raw: historicalCinemaRaw, cinema: matchedCinema };
}


/* --- PROMEMORIA STOCK NON SALVATO --- */
function updateSaveStockButtonState() {
  const btn = $("btnArchiveDashboard");
  let reminder = $("unsavedStockReminder");

  if (!reminder) {
    reminder = document.createElement("div");
    reminder.id = "unsavedStockReminder";
    reminder.textContent = "⚠️ Modifiche non registrate. Ricordati di premere SALVA STOCK prima di uscire.";
    reminder.style.cssText = "display:none;position:sticky;top:0;z-index:9999;background:#fff3cd;color:#7a4b00;border:2px solid #f28c00;padding:10px 16px;text-align:center;font-weight:800;box-shadow:0 3px 10px rgba(0,0,0,.18);";
    const header = document.querySelector("header");
    if (header && header.parentNode) header.parentNode.insertBefore(reminder, header.nextSibling);
    else document.body.prepend(reminder);
  }

  reminder.style.display = stockModified ? "block" : "none";
  if (!btn || btn.disabled) return;

  if (stockModified) {
    btn.textContent = "⚠️ SALVA STOCK";
    btn.style.background = "#d84315";
    btn.style.boxShadow = "0 0 0 3px rgba(216,67,21,.22),0 3px 8px rgba(0,0,0,.25)";
  } else {
    btn.textContent = "💾 SALVA STOCK";
    btn.style.background = "#0b0b0b";
    btn.style.boxShadow = "0 0 0 3px rgba(178,179,179,.35),0 3px 8px rgba(0,0,0,.22)";
  }
}

function markStockModified() {
  stockModified = true;
  updateSaveStockButtonState();
}

function markStockSaved() {
  stockModified = false;
  updateSaveStockButtonState();
}

window.addEventListener("beforeunload", function(e) {
  if (!stockModified) return;
  const message = "Ricordati di premere SALVA STOCK per registrare le modifiche prima di uscire.";
  e.preventDefault();
  e.returnValue = message;
  return message;
});

/* --- INVIO RIEPILOGO E SHRINKAGE ALL'ARCHIVIO CENTRALE --- */
function injectArchiveDashboardButton() {
  if ($("btnArchiveDashboard")) return;
  const container = $("exportTemplateBtnContainer") || document.querySelector("header") || document.body;
  const btn = document.createElement("button");
  btn.id = "btnArchiveDashboard";
  btn.type = "button";
  btn.className = "btn btn-primary";
  btn.innerHTML = "💾 SALVA STOCK";
  btn.style.cssText = "background:#0b0b0b;color:#fff;border:2px solid #b2b3b3;padding:11px 22px;border-radius:7px;cursor:pointer;font-weight:800;font-size:1rem;letter-spacing:.3px;box-shadow:0 0 0 3px rgba(178,179,179,.35),0 3px 8px rgba(0,0,0,.22);";
  btn.addEventListener("click", saveInventoryToDashboard);
  container.appendChild(btn);
  updateSaveStockButtonState();
}

function buildInventoryArchivePayload() {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("Carica Historical e SIZE prima di salvare.");
  let totaleAtteso = 0, totaleRilevato = 0, totaleDiffValore = 0, totaleDanni = 0;
  const products = rows.map(r => {
    const atteso = n(r.atteso), rilevato = getGlobalRilevato(r.code, r);
    const diffPezzi = rilevato - atteso;
    const costoUnitario = n(r.standardCost);
    const diffValore = diffPezzi * costoUnitario;
    const danniValore = -Math.abs(n(r.danni) * costoUnitario);
    totaleAtteso += atteso; totaleRilevato += rilevato;
    totaleDiffValore += diffValore; totaleDanni += danniValore;
    return {
      code: String(r.code || ""), product: String(r.name || ""), uom: String(r.uom || ""),
      atteso, rilevato, diffPezzi, costoUnitario, diffValore,
      iniziale: n(r.iniziale), danniQta: n(r.danni), vendutoQta: n(r.venduto)
    };
  });
  const shrinkage = totaleDiffValore + totaleDanni;
  const inventoryDate = new Date().toISOString().slice(0,10);
  return {
    token: INVENTORY_ARCHIVE_TOKEN, action: "saveInventory", version: "1.0",
    inventoryId: normalizeCinemaMatchName(cinemaName).replace(/\s+/g,"_") + "_" + inventoryDate,
    cinema: cinemaName, inventoryDate,
    cinemaComment: getCinemaComment(),
    savedAt: new Date().toISOString(),
    summary: {
      totalProducts: products.length, totaleAtteso, totaleRilevato,
      diffPezzi: totaleRilevato - totaleAtteso, diffValore: totaleDiffValore,
      netSales: n(netSales), damages: totaleDanni, shrinkage,
      diffPercent: netSales > 0 ? totaleDiffValore / netSales * 100 : 0,
      damagesPercent: netSales > 0 ? totaleDanni / netSales * 100 : 0,
      shrinkagePercent: netSales > 0 ? shrinkage / netSales * 100 : 0
    },
    products
  };
}

async function saveInventoryToDashboard() {
  const btn = $("btnArchiveDashboard");
  try {
    if (!INVENTORY_ARCHIVE_WEBAPP_URL || INVENTORY_ARCHIVE_WEBAPP_URL.includes("INCOLLA_QUI")) {
      throw new Error("Inserisci in app.js l'URL della Web App Apps Script.");
    }
    const payload = buildInventoryArchivePayload();
    const dateIt = new Date(payload.inventoryDate + "T12:00:00").toLocaleDateString("it-IT");
    if (!confirm(`Salvare in Dashboard l'inventario di ${payload.cinema} del ${dateIt}?\n\nUn eventuale salvataggio dello stesso cinema e giorno sara aggiornato.`)) return;
    if (btn) { btn.disabled = true; btn.textContent = "⏳ SALVATAGGIO STOCK..."; }
    const sentAt = new Date().toISOString();
    await fetch(INVENTORY_ARCHIVE_WEBAPP_URL + "?t=" + Date.now(), {
      method: "POST", mode: "no-cors", cache: "no-store",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });
    localStorage.setItem("last_archive_payload_" + cinemaName, JSON.stringify({inventoryId:payload.inventoryId,inventoryDate:payload.inventoryDate,sentAt}));
    localStorage.setItem("last_archive_save_" + cinemaName, sentAt);
    markStockSaved();
    alert(`Stock di ${payload.cinema} salvato.\nApri la Dashboard per verificarne la presenza.`);
  } catch (err) {
    alert("Invio non riuscito: " + (err && err.message ? err.message : err));
  } finally {
    if (btn) { btn.disabled = false; updateSaveStockButtonState(); }
  }
}

/* --- CONFIGURAZIONE DINAMICA BLOCCHI CARAMELLE --- */
let candyGridConfigs = JSON.parse(localStorage.getItem("candy_grid_configs")) || {};

function getActiveCinemaCandyConfig() {

  const kgKey =
    currentKgWarehouse || "_DEFAULT_";

  if (!candyGridConfigs[cinemaName]) {
    candyGridConfigs[cinemaName] = {};
  }

  if (!candyGridConfigs[cinemaName][kgKey]) {

    candyGridConfigs[cinemaName][kgKey] = {

      blocksCount: 2,

      orientation: "vertical",

      tares: [0.37, 0.72, 0.50, 1.00],

      blocks: [
        {
          id: "block_0",
          name: "⚖️ Espositore Principale",
          columns: 22,
          rows: 2,
          gridValues: {}
        },
        {
          id: "block_1",
          name: "📦 Scorte / Magazzino",
          columns: 10,
          rows: 2,
          gridValues: {}
        }
      ],

      buste: Array(10)
        .fill()
        .map(() => ({
          kg: 0,
          sleeve: 0
        }))
    };
  }

  let cfg =
    candyGridConfigs[cinemaName][kgKey];

  if (cfg.blocksCount === undefined)
    cfg.blocksCount =
      cfg.blocks
        ? cfg.blocks.length
        : 2;

  if (!cfg.orientation)
    cfg.orientation = "vertical";

  if (!cfg.tares || !Array.isArray(cfg.tares))
    cfg.tares =
      [0.37, 0.72, 0.50, 1.00];

  if (!cfg.blocks || !Array.isArray(cfg.blocks)) {

    cfg.blocks = [
      {
        id: "block_0",
        name: "⚖️ Espositore Principale",
        columns: 22,
        rows: 2,
        gridValues: {}
      },
      {
        id: "block_1",
        name: "📦 Scorte / Magazzino",
        columns: 10,
        rows: 2,
        gridValues: {}
      }
    ];

  }

  if (
    !cfg.buste ||
    !Array.isArray(cfg.buste)
  ) {

    cfg.buste = Array(10)
      .fill()
      .map(() => ({
        kg: 0,
        sleeve: 0
      }));

  }

  return cfg;
}

function saveCandyConfig() {
  localStorage.setItem("candy_grid_configs", JSON.stringify(candyGridConfigs));
}

function getCandyTotalKg() {
  const cfg = getActiveCinemaCandyConfig();
  let total = 0;
  if (cfg.blocks && Array.isArray(cfg.blocks)) {
    cfg.blocks.forEach(block => {
      let rowsCount = parseInt(block.rows) || 0;
      let colsCount = parseInt(block.columns) || 0;
      for(let r=0; r<rowsCount; r++) {
        for(let c=0; c<colsCount; c++) {
          let cellData = block.gridValues?.[r]?.[c];
          if (cellData) {
            let weight = n(cellData.weight || 0);
            let taraIdx = parseInt(cellData.taraIdx) || 0;
            let taraVal = n(cfg.tares[taraIdx] || 0);
            total += Math.max(0, weight - taraVal);
          }
        }
      }
    });
  }
  if (Array.isArray(cfg.buste)) {
    cfg.buste.forEach(b => { total += n(b.kg) * n(b.sleeve); });
  }
  return total;
}

/* --- CONFIGURAZIONE DINAMICA POST MIX --- */
let postMixGridConfigs = JSON.parse(localStorage.getItem("postmix_grid_configs")) || {};

function getActiveCinemaPostMixConfig() {
  if (!postMixGridConfigs[cinemaName]) {
    postMixGridConfigs[cinemaName] = {
      blocksCount: 1,
      orientation: "vertical",
      blocks: [
        { id: "pm_block_0", name: "🥤 Post Mix Principale", columns: 6, rows: 4, gridValues: {} }
      ]
    };
  }
  let cfg = postMixGridConfigs[cinemaName];
  if (cfg.blocksCount === undefined) cfg.blocksCount = cfg.blocks ? cfg.blocks.length : 1;
  if (!cfg.orientation) cfg.orientation = "vertical";
  if (!cfg.blocks || !Array.isArray(cfg.blocks)) {
    cfg.blocks = [{ id: "pm_block_0", name: "🥤 Post Mix Principale", columns: 6, rows: 4, gridValues: {} }];
  }
  return cfg;
}

function savePostMixConfig() {
  localStorage.setItem("postmix_grid_configs", JSON.stringify(postMixGridConfigs));
}

function getPostMixProductTotals() {
  const cfg = getActiveCinemaPostMixConfig();
  let totals = {}; 
  if (cfg.blocks && Array.isArray(cfg.blocks)) {
    cfg.blocks.forEach(block => {
      let rowsCount = parseInt(block.rows) || 0;
      let colsCount = parseInt(block.columns) || 0;
      for(let r=0; r<rowsCount; r++) {
        for(let c=0; c<colsCount; c++) {
          let cellData = block.gridValues?.[r]?.[c];
          if (cellData && cellData.prodName) {
            let weight = n(cellData.weight || 0);
            let prodName = cellData.prodName;
            let pmItem = postMixProducts.find(p => p.name === prodName);
            let netKg = pmItem ? (((weight - pmItem.emptyWeight) / (pmItem.fullWeight - pmItem.emptyWeight)) * pmItem.declaredWeight) : 0;
            netKg = Math.max(0, netKg);
            totals[prodName] = (totals[prodName] || 0) + netKg;
          }
        }
      }
    });
  }
  return totals;
}

/* --- CONFIGURAZIONE DISTRIBUTORI --- */
let distributorGridConfigs = JSON.parse(localStorage.getItem("distributor_grid_configs")) || {};

function getActiveCinemaDistributorConfig() {
  if (!distributorGridConfigs[cinemaName]) {
    distributorGridConfigs[cinemaName] = {
      distributorsCount: 2,
      distributors: [
        { id: "dist_0", name: "MARS 1-9", date: new Date().toLocaleDateString("it-IT"), fondoResti: 35, rows: Array(20).fill().map(() => ({ product: "", stockIniziale: "", ins: ["", "", "", "", ""], contaFinale: "", prezzoVendita: "" })) },
        { id: "dist_1", name: "MARS 10-18", date: new Date().toLocaleDateString("it-IT"), fondoResti: 35, rows: Array(20).fill().map(() => ({ product: "", stockIniziale: "", ins: ["", "", "", "", ""], contaFinale: "", prezzoVendita: "" })) }
      ]
    };
  }
  let cfg = distributorGridConfigs[cinemaName];
  if (cfg.distributorsCount === undefined) cfg.distributorsCount = cfg.distributors ? cfg.distributors.length : 2;
  if (!cfg.distributors || !Array.isArray(cfg.distributors)) {
    cfg.distributors = [];
  }
  return cfg;
}

function saveDistributorConfig() {
  localStorage.setItem("distributor_grid_configs", JSON.stringify(distributorGridConfigs));
}

function getDistributorsContaFinaleTotals() {
  const cfg = getActiveCinemaDistributorConfig();
  let totals = {};
  if (cfg.distributors && Array.isArray(cfg.distributors)) {
    cfg.distributors.forEach(d => {
      if (d.rows && Array.isArray(d.rows)) {
        d.rows.forEach(r => {
          if (r.product && r.contaFinale !== "" && !isNaN(n(r.contaFinale))) {
            let prodNameNorm = norm(r.product);
            totals[prodNameNorm] = (totals[prodNameNorm] || 0) + n(r.contaFinale);
          }
        });
      }
    });
  }
  return totals;
}

const $ = id => document.getElementById(id);

document.addEventListener("DOMContentLoaded", () => {
  loadSetupFromStorage();
  loadCountsFromStorage();
  updateHeaderTitle();
  injectExcelTemplateButton();
  injectArchiveDashboardButton();
  injectBarcodeControls();
   setTimeout(() => {

  const toolbar =
    document.querySelector(".toolbar");

  if (!toolbar) return;

  toolbar.insertAdjacentHTML(
    "beforeend",
    `
    <button class="btn btn-success"
            onclick="exportCountsBackup()">
      📥 Scarica Conteggi
    </button>

    <button class="btn btn-warning"
            onclick="exportConfigBackup()">
      ⚙️ Scarica Configurazione
    </button>

    <button id="btnExportExchangeExcel" class="btn btn-dark"
            onclick="exportCountsExchangeExcel()">
      📤 Esporta conteggi Excel
    </button>

    <button id="btnImportExchangeExcel" class="btn btn-orange"
            onclick="openCountsExchangeFile()">
      📥 Unisci conteggi Excel
    </button>
    `
  );

  if (!document.getElementById("importExchangeExcelFile")) {
    const exchangeInput = document.createElement("input");
    exchangeInput.type = "file";
    exchangeInput.id = "importExchangeExcelFile";
    exchangeInput.accept = ".xlsx,.xls";
    exchangeInput.style.display = "none";
    exchangeInput.onchange = function() { importCountsExchangeExcel(this); };
    document.body.appendChild(exchangeInput);
  }

}, 500);

  // Rileva anche modifiche effettuate su controlli dinamici.
  ["input", "change"].forEach(eventName => {
    document.addEventListener(eventName, e => {
      const target = e.target;
      if (!target || !target.closest || !target.closest("#tabContent")) return;
      if (target.id === "search" || target.type === "file") return;
      markStockModified();
    }, true);
  });

  const bottomExportBtns = document.querySelectorAll("button[onclick*='export'], .btn-export");
  bottomExportBtns.forEach(btn => btn.remove());
  if ($("magFile")) {
    $("magFile").addEventListener("change", e => {
      const f = e.target.files[0];
      if (!f) return;
      if ($("magStatus")) $("magStatus").textContent = "Lettura del report in corso...";
      readMatrix(f).then(m => {
        const cinemaResult = applyCinemaFromHistorical(m);
        mag = parseMag(m);
        const attesoMismatchCount = mag.filter(x => x.attesoMismatch).length;
        if ($("magStatus")) {
          const cinemaStatus = cinemaResult.matched
            ? ` - 🎦 ${cinemaResult.cinema}`
            : (cinemaResult.found ? ` - ⚠ Cinema non riconosciuto: ${cinemaResult.raw}` : " - ⚠ Cinema non trovato in Y1");

          $("magStatus").textContent = `✓ ${f.name} (${mag.length} articoli)${cinemaStatus}` +
            (attesoMismatchCount ? ` - ⚠ ${attesoMismatchCount} differenze Atteso` : " - ✓ controllo Atteso OK");
        }

        if (cinemaResult.found && !cinemaResult.matched) {
          alert(`Il cinema "${cinemaResult.raw}" presente nel file Historical non corrisponde a nessun cinema dell'elenco Impostazioni.`);
        }

        build();
      }).catch(err => {
        if ($("magStatus")) $("magStatus").textContent = "❌ Errore file Magazzino";
        showError("Errore file Magazzino: " + err.message);
      });
    });
  }
  if ($("sizeFile")) {
    $("sizeFile").addEventListener("change", e => {
      const f = e.target.files[0];
      if (!f) return;
      if ($("sizeStatus")) $("sizeStatus").textContent = "Lettura anagrafica in corso...";
      readMatrix(f).then(m => {
        let parsedSizeResult = parseSize(m);
        size = parsedSizeResult.size;
        postMixProducts = parsedSizeResult.postMix;
         localStorage.setItem(
  "size_data_" + cinemaName,
  JSON.stringify(size)
);

localStorage.setItem(
  "postmix_data_" + cinemaName,
  JSON.stringify(postMixProducts)
);
         localStorage.setItem(
  "candy_grid_configs",
  JSON.stringify(candyGridConfigs)
);

localStorage.setItem(
  "postmix_grid_configs",
  JSON.stringify(postMixGridConfigs)
);

localStorage.setItem(
  "distributor_grid_configs",
  JSON.stringify(distributorGridConfigs)
);
         localStorage.setItem(
  "size_filename_" + cinemaName,
  f.name
);

localStorage.setItem(
  "size_lastupdate_" + cinemaName,
  new Date().toLocaleString("it-IT")
);
        if ($("sizeStatus")) $("sizeStatus").textContent = `✓ ${f.name} (${size.length} articoli, ${postMixProducts.length} post-mix)`;
        build();
      }).catch(err => {
        if ($("sizeStatus")) $("sizeStatus").textContent = "❌ Errore file SIZE";
        showError("Errore file SIZE: " + err.message);
      });
    });
  }
  if ($("search")) {
    $("search").addEventListener("input", render);
  }
});

function updateNetSales(val) {

    netSales = n(val);

    localStorage.setItem(
        "net_sales_" + cinemaName,
        netSales
    );

    markStockModified();
    renderShrinkageView();
}

function getInventoryDateKey(){return new Date().toISOString().slice(0,10);}
function getCinemaCommentKey(){return "inventory_comment_"+normalizeCinemaMatchName(cinemaName).replace(/\s+/g,"_")+"_"+getInventoryDateKey();}
function getCinemaComment(){return String(localStorage.getItem(getCinemaCommentKey())||"");}
function countCommentWords(v){const t=String(v||"").trim();return t?t.split(/\s+/).length:0;}
function handleCinemaCommentInput(el){let w=String(el.value||"").trim().split(/\s+/).filter(Boolean);if(w.length>100){w=w.slice(0,100);el.value=w.join(" ");}const c=$("cinemaCommentCounter");if(c)c.textContent=`${w.length} / 100 parole`;}
function saveCinemaCommentLocal(){const el=$("cinemaComment");if(!el)return;handleCinemaCommentInput(el);localStorage.setItem(getCinemaCommentKey(),el.value.trim());markStockModified();const st=$("cinemaCommentStatus");if(st)st.textContent="Commento memorizzato. Premi SALVA STOCK per inviarlo all'archivio.";}

function renderShrinkageView() {

  const tbody = $("tbody");
  const thead = $("thead");

  if (!tbody || !thead) return;

  let totaleDiffValore = 0;
  let totaleDanni = 0;

  rows.forEach(r => {

    const atteso = n(r.atteso);

    const rilevato =
      getGlobalRilevato(r.code, r);

    totaleDiffValore +=
      (rilevato - atteso) *
      n(r.standardCost);

    totaleDanni -=
  Math.abs(n(r.danni) * n(r.standardCost));

  });

  const shrinkageValore =
    totaleDiffValore + totaleDanni;

  const diffPerc =
    netSales > 0
      ? (totaleDiffValore / netSales) * 100
      : 0;

  const danniPerc =
    netSales > 0
      ? (totaleDanni / netSales) * 100
      : 0;

  const shrinkagePerc =
    netSales > 0
      ? (shrinkageValore / netSales) * 100
      : 0;

  thead.innerHTML = `
    <tr>
      <th colspan="3"
          style="background:#c62828;color:white;padding:12px;">
          📉 SHRINKAGE
      </th>
    </tr>
  `;

  tbody.innerHTML = `
    <tr>
      <td colspan="3" style="padding:25px">

        <div style="
          max-width:700px;
          margin:auto;
          border:2px solid #444;
          background:white;
          padding:20px">

          <h2>${cinemaName}</h2>

          <p>
            Data:
            ${new Date().toLocaleDateString("it-IT")}
          </p>

          <table style="
            width:100%;
            border-collapse:collapse">

            <tr>
              <th>Voce</th>
              <th>Valore</th>
              <th>%</th>
            </tr>

            <tr>
              <td>Tot. Netto Venduto</td>

              <td>
                <input
                  type="text"
                  inputmode="decimal"
                  value="€ ${fmtMoney(netSales)}"
                  onfocus="this.value=netSales;this.select()"
                  onblur="updateNetSales(this.value)"
                  onkeydown="if(event.key==='Enter'){this.blur()}"
                  style="
                    width:100%;
                    padding:6px;
                    text-align:right;
                    font-weight:bold">
              </td>

              <td>-</td>
            </tr>

            <tr>
              <td>Differenza Valore Totale</td>

              <td>
                € ${fmtMoney(totaleDiffValore)}
              </td>

              <td>
                ${diffPerc.toFixed(2)}%
              </td>
            </tr>

            <tr>
              <td>Danni</td>

              <td>
                € ${fmtMoney(totaleDanni)}
              </td>

              <td>
                ${danniPerc.toFixed(2)}%
              </td>
            </tr>

            <tr style="
              background:#ffebee;
              font-weight:bold">

              <td>SHRINKAGE</td>

              <td>
                € ${fmtMoney(shrinkageValore)}
              </td>

              <td>
                ${shrinkagePerc.toFixed(2)}%
              </td>

            </tr>

          </table>
          <div style="margin-top:18px;padding-top:16px;border-top:1px solid #ddd;">
            <label for="cinemaComment" style="display:block;font-weight:800;margin-bottom:6px;">Commenti Cinema</label>
            <p style="margin:0 0 8px;color:#555;font-size:.9rem;">Spiega brevemente l’andamento dello stock, le differenze rilevate e le eventuali azioni correttive.</p>
            <textarea id="cinemaComment" rows="5" maxlength="1200" oninput="handleCinemaCommentInput(this)" style="width:100%;box-sizing:border-box;resize:vertical;padding:10px;border:1px solid #999;border-radius:5px;font:inherit;">${esc(getCinemaComment())}</textarea>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-top:8px;">
              <span id="cinemaCommentCounter" style="font-weight:700;color:#555;">${countCommentWords(getCinemaComment())} / 100 parole</span>
              <button type="button" onclick="saveCinemaCommentLocal()" style="background:#ff8200;color:#111;border:none;padding:8px 14px;border-radius:5px;font-weight:800;cursor:pointer;">💾 Salva commento</button>
            </div><div id="cinemaCommentStatus" style="margin-top:6px;color:#2e7d32;font-size:.85rem;font-weight:700;"></div>
          </div>

        </div>

      </td>
    </tr>
  `;
}

/* --- RENDER DELLE SCHEDE SPECIALI (CARAMELLE) --- */
function renderCandyView() {
  const container = $("tbody");
  const thead = $("thead");
  if (!container || !thead) return;
  const cfg = getActiveCinemaCandyConfig();
  if (!cfg.orientation) cfg.orientation = 'vertical';
  
  thead.innerHTML = `<tr><th colspan="10" style="background:#d35400; color:white; font-size:1.1rem; padding:10px;">🍬 Gestione Inserimento Caramelle (${esc(cinemaName)})</th></tr>`;
  
  let html = `<tr><td colspan="10" style="padding:20px; background:#fff3e0;">`;
  
  const totalKg = typeof getCandyTotalKg === 'function' ? getCandyTotalKg() : 0;
  html += `
    <div style="display:flex; flex-direction:column; gap:15px; margin-bottom:20px; background:white; padding:15px; border-radius:8px; border:1px solid #ffe0b2;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:15px;">
        <h3 style="color:#d35400; margin:0;">Totale Netto Caramelle: <span id="candyTotalKgDisplay">${totalKg.toFixed(2)} Kg</span></h3>
      </div>
      
      <!-- Tare -->
      <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
        <span style="font-size:0.85rem; font-weight:bold; color:#d35400;">Tare (Kg):</span>
        ${[0,1,2,3].map(i => `
          <div style="display:flex; align-items:center; gap:4px;">
            <span style="font-size:0.75rem; color:#666;">T${i+1}:</span>
            <input type="number" step="any" value="${cfg.tares?.[i] !== undefined ? cfg.tares[i] : ''}" placeholder="0.00" 
              style="width:70px; padding:4px; text-align:center; font-size:0.85rem; border:1px solid #ccc; border-radius:4px;"
              oninput="updateCandyTareInput(${i}, this.value)">
          </div>
        `).join('')}
      </div>
      <!-- Menù Blocchi e Orientamento -->
      <div style="display:flex; gap:20px; align-items:center; flex-wrap:wrap; border-top:1px solid #eee; padding-top:10px;">
        <div style="display:flex; align-items:center; gap:8px;">
          <label style="font-size:0.85rem; font-weight:bold; color:#666;">Numero Blocchi:</label>
          <select style="padding:4px 8px; font-size:0.85rem; border:1px solid #ccc; border-radius:4px;" onchange="updateCandyBlocksCount(this.value)">
            ${[1, 2, 3, 4, 5, 6].map(nOpt => `<option value="${nOpt}" ${cfg.blocksCount === nOpt ? 'selected' : ''}>${nOpt} Blocchi</option>`).join('')}
          </select>
        </div>
        <div style="display:flex; align-items:center; gap:8px;">
          <label style="font-size:0.85rem; font-weight:bold; color:#666;">Orientamento Griglia:</label>
          <select style="padding:4px 8px; font-size:0.85rem; border:1px solid #ccc; border-radius:4px; background:#fff8f0; font-weight:bold; color:#d35400;" onchange="updateCandyOrientation(this.value)">
            <option value="vertical" ${cfg.orientation === 'vertical' ? 'selected' : ''}>⬇️ Verticale (dall'alto in basso)</option>
            <option value="horizontal" ${cfg.orientation === 'horizontal' ? 'selected' : ''}>➡️ Orizzontale (da sinistra a destra)</option>
          </select>
        </div>
      </div>
    </div>
  `;

  const blocksContainerStyle = (cfg.orientation === 'horizontal')
    ? 'display: flex; flex-direction: row; gap: 20px; overflow-x: auto; width: 100%; align-items: flex-start; padding-bottom: 10px;'
    : 'display: flex; flex-direction: column; gap: 20px; width: 100%;';

  html += `<div style="${blocksContainerStyle}">`;

  cfg.blocks.forEach((b, bIdx) => {
    const blockBoxStyle = (cfg.orientation === 'horizontal')
      ? 'background:white; padding:15px; border-radius:8px; border:1px solid #ffe0b2; min-width:380px; flex:1;'
      : 'background:white; padding:15px; border-radius:8px; border:1px solid #ffe0b2; width:100%; box-sizing:border-box;';

    html += `<div style="${blockBoxStyle}">
              <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:10px;">
                <h5 style="color:#e67e22; margin:0;">${esc(b.name)}</h5>
                <div style="display:flex; gap:15px; align-items:center;">
                  <div style="display:flex; align-items:center; gap:5px;">
                    <label style="font-size:0.8rem; color:#666;">Righe:</label>
                    <select style="padding:2px 6px; font-size:0.8rem; border:1px solid #ccc; border-radius:4px;" onchange="updateCandyBlockRows(${bIdx}, this.value)">
                      ${Array(10).fill(0).map((_, i) => `<option value="${i+1}" ${b.rows === (i+1) ? 'selected' : ''}>${i+1}</option>`).join('')}
                    </select>
                  </div>
                  <div style="display:flex; align-items:center; gap:5px;">
                    <label style="font-size:0.8rem; color:#666;">Colonne:</label>
                    <select style="padding:2px 6px; font-size:0.8rem; border:1px solid #ccc; border-radius:4px;" onchange="updateCandyBlockCols(${bIdx}, this.value)">
                      ${Array(35).fill(0).map((_, i) => `<option value="${i+1}" ${b.columns === (i+1) ? 'selected' : ''}>${i+1}</option>`).join('')}
                    </select>
                  </div>
                </div>
              </div>`;
    let gridStyle = '';
    let cellOrder = [];
    if (cfg.orientation === 'horizontal') {
      gridStyle = `display: grid; grid-template-columns: repeat(${b.columns}, minmax(110px, 1fr)); gap: 8px; margin-top: 8px; overflow-x: auto; padding-bottom: 5px;`;
      for (let r = 0; r < b.rows; r++) {
        for (let c = 0; c < b.columns; c++) {
          let num = (r * b.columns) + c + 1;
          cellOrder.push({ r, c, num });
        }
      }
    } else {
      gridStyle = `display: grid; grid-template-rows: repeat(${b.rows}, auto); grid-auto-flow: column; grid-auto-columns: minmax(115px, 1fr); gap: 8px; margin-top: 8px; overflow-x: auto; padding: 10px; background: #fffdfa; border: 2px dashed #e67e22; border-radius: 6px;`;
      for (let c = 0; c < b.columns; c++) {
        for (let r = 0; r < b.rows; r++) {
          let num = (c * b.rows) + r + 1;
          cellOrder.push({ r, c, num });
        }
      }
    }
    html += `<div style="${gridStyle}">`;
    cellOrder.forEach(({ r, c, num }) => {
      let cell = b.gridValues?.[r]?.[c] || { weight: "", taraIdx: 0 };
      let selectedTaraIdx = cell.taraIdx !== undefined ? cell.taraIdx : 0;
      let badgeBg = cfg.orientation === 'vertical' ? '#e67e22' : '#7f8c8d';
      html += `
        <div style="border:1px solid #ddd; padding:6px; text-align:center; background:white; border-radius:6px; display:flex; flex-direction:column; gap:4px; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="font-size:0.75rem; font-weight:bold; background:${badgeBg}; color:white; padding:1px 5px; border-radius:3px;">N° ${num}</span>
            <span style="font-size:0.65rem; color:#888;">R${r+1}-C${c+1}</span>
          </div>
          <select style="font-size:0.75rem; padding:2px; border:1px solid #ccc; border-radius:3px; background:white;" onchange="updateCandyCellTara(${bIdx}, ${r}, ${c}, this.value)">
            ${cfg.tares.map((tVal, tIdx) => `<option value="${tIdx}" ${selectedTaraIdx === tIdx ? 'selected' : ''}>Tara: ${tVal}kg</option>`).join('')}
          </select>
          <input type="number" step="any" placeholder="Kg" value="${cell.weight || ''}" style="width:100%; font-size:0.85rem; text-align:center; padding:3px; border:1px solid #bbb; border-radius:4px;" 
            oninput="updateCandyCellWeight(${bIdx}, ${r}, ${c}, this.value)">
        </div>`;
    });
    html += `</div></div>`;
  });

  html += `</div>`;

  if (cfg.buste) {
    html += `
      <div style="margin-top:25px; background:white; padding:15px; border-radius:8px; border:1px solid #ffe0b2;">
        <h5 style="color:#e67e22; margin-bottom:10px;">📦 Gestione Buste e Scorte Sfuse</h5>
        <p style="font-size:0.85rem; color:#666; margin-bottom:12px;">Inserisci i Kg lordi e il numero di sleeve per ciascuna busta.</p>
        <div style="display:grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap:10px;">
    `;
    cfg.buste.forEach((busta, bIdx) => {
      html += `
        <div style="border:1px solid #ddd; padding:10px; border-radius:6px; background:#fafafa; display:flex; flex-direction:column; gap:6px;">
          <span style="font-size:0.8rem; font-weight:bold; color:#444;">Busta ${bIdx + 1}</span>
          <div style="display:flex; gap:6px;">
            <div style="flex:1;">
              <label style="font-size:0.7rem; color:#666; display:block;">Kg Lordi</label>
              <input type="number" step="any" value="${busta.kg || ''}" placeholder="0.00" style="width:100%; padding:4px; text-align:center; font-size:0.85rem;" oninput="updateBustaData(${bIdx}, 'kg', this.value)">
            </div>
            <div style="flex:1;">
              <label style="font-size:0.7rem; color:#666; display:block;">Sleeve (Pz)</label>
              <input type="number" step="any" value="${busta.sleeve || ''}" placeholder="0" style="width:100%; padding:4px; text-align:center; font-size:0.85rem;" oninput="updateBustaData(${bIdx}, 'sleeve', this.value)">
            </div>
          </div>
        </div>
      `;
    });
    html += `</div></div>`;
  }
  html += `</td></tr>`;
  container.innerHTML = html;
}

function updateCandyTareInput(idx, val) {
  const cfg = getActiveCinemaCandyConfig();
  if (!cfg.tares) cfg.tares = [0.37, 0.72, 0.50, 1.00];
  cfg.tares[idx] = n(val);
  saveCandyConfig();
  updateCandyTotalUI();
}

function updateCandyBlocksCount(countVal) {
  const cfg = getActiveCinemaCandyConfig();
  let count = parseInt(countVal) || 2;
  cfg.blocksCount = count;
  while (cfg.blocks.length < count) {
    cfg.blocks.push({ id: `block_${cfg.blocks.length}`, name: `📦 Blocco ${cfg.blocks.length + 1}`, columns: 10, rows: 2, gridValues: {} });
  }
  cfg.blocks = cfg.blocks.slice(0, count);
  saveCandyConfig();
  renderCandyView();
  recalcKPIs();
}

function updateCandyOrientation(orient) {
  const cfg = getActiveCinemaCandyConfig();
  if (!cfg) return;
  cfg.orientation = orient;
  saveCandyConfig();
  renderCandyView();
}

function updateCandyBlockRows(bIdx, rowsVal) {
  const cfg = getActiveCinemaCandyConfig();
  if (cfg.blocks[bIdx]) {
    cfg.blocks[bIdx].rows = Math.max(1, parseInt(rowsVal) || 1);
    saveCandyConfig();
    renderCandyView();
    recalcKPIs();
  }
}

function updateCandyBlockCols(bIdx, colsVal) {
  const cfg = getActiveCinemaCandyConfig();
  if (cfg.blocks[bIdx]) {
    cfg.blocks[bIdx].columns = Math.max(1, parseInt(colsVal) || 1);
    saveCandyConfig();
    renderCandyView();
    recalcKPIs();
  }
}

function updateCandyCellWeight(bIdx, r, c, val) {
  const cfg = getActiveCinemaCandyConfig();
  if (!cfg.blocks[bIdx].gridValues) cfg.blocks[bIdx].gridValues = {};
  if (!cfg.blocks[bIdx].gridValues[r]) cfg.blocks[bIdx].gridValues[r] = {};
  if (!cfg.blocks[bIdx].gridValues[r][c]) cfg.blocks[bIdx].gridValues[r][c] = { weight: "", taraIdx: 0 };
  
  cfg.blocks[bIdx].gridValues[r][c].weight = val;
  saveCandyConfig();
  markStockModified();
  updateCandyTotalUI();
}

function updateCandyCellTara(bIdx, r, c, taraIdx) {
  const cfg = getActiveCinemaCandyConfig();
  if (!cfg.blocks[bIdx].gridValues) cfg.blocks[bIdx].gridValues = {};
  if (!cfg.blocks[bIdx].gridValues[r]) cfg.blocks[bIdx].gridValues[r] = {};
  if (!cfg.blocks[bIdx].gridValues[r][c]) cfg.blocks[bIdx].gridValues[r][c] = { weight: "", taraIdx: 0 };
  
  cfg.blocks[bIdx].gridValues[r][c].taraIdx = parseInt(taraIdx) || 0;
  saveCandyConfig();
  markStockModified();
  updateCandyTotalUI();
}

function updateBustaData(bIdx, field, val) {
  const cfg = getActiveCinemaCandyConfig();
  if (!cfg.buste[bIdx]) cfg.buste[bIdx] = { kg: 0, sleeve: 0 };
  cfg.buste[bIdx][field] = n(val);
  saveCandyConfig();
  markStockModified();
  updateCandyTotalUI();
}

function updateCandyTotalUI() {
  const totalEl = document.getElementById("candyTotalKgDisplay");
  if (totalEl) {
    totalEl.textContent = `${getCandyTotalKg().toFixed(2)} Kg`;
  }
  recalcKPIs();
}

/* --- RENDER POST MIX --- */
function renderPostMixView() {
  const container = $("tbody");
  const thead = $("thead");
  if (!container || !thead) return;
  
  const cfg = getActiveCinemaPostMixConfig();
  if (!cfg.orientation) cfg.orientation = 'vertical';

  thead.innerHTML = `<tr><th colspan="10" style="background:#2980b9; color:white; font-size:1.1rem; padding:10px;">🥤 Post Mix e Sciroppi (${esc(cinemaName)})</th></tr>`;

  let html = `<tr><td colspan="10" style="padding:15px; background:#eaf2f8;">`;

  const totals = typeof getPostMixProductTotals === 'function' ? getPostMixProductTotals() : {};
  const productKeys = Object.keys(totals);

  html += `
    <div style="display:flex; flex-direction:column; gap:15px; margin-bottom:20px; background:white; padding:15px; border-radius:8px; border:1px solid #aed6f1;">
      <div>
        <h4 style="color:#2980b9; margin:0 0 10px 0;">Totali Rilevati Sciroppi:</h4>
        <ul style="margin:0; padding-left:20px; font-size:0.9rem;">
  `;

  if (productKeys.length === 0) {
    html += `<li style="color:#666;">Nessun dato inserito.</li>`;
  } else {
    for (let p of productKeys) {
      html += `<li><b>${esc(p)}:</b> ${totals[p].toFixed(2)} Kg netti</li>`;
    }
  }

  html += `
        </ul>
      </div>

      <div style="display:flex; gap:20px; align-items:center; flex-wrap:wrap; border-top:1px solid #eee; padding-top:10px;">
        <div style="display:flex; align-items:center; gap:8px;">
          <label style="font-size:0.85rem; font-weight:bold; color:#666;">Numero Blocchi:</label>
          <select style="padding:4px 8px; font-size:0.85rem; border:1px solid #ccc; border-radius:4px;" onchange="updatePostMixBlocksCount(this.value)">
            ${[1, 2, 3, 4, 5, 6].map(nOpt => `<option value="${nOpt}" ${cfg.blocksCount === nOpt ? 'selected' : ''}>${nOpt} Blocchi</option>`).join('')}
          </select>
        </div>
        <div style="display:flex; align-items:center; gap:8px;">
          <label style="font-size:0.85rem; font-weight:bold; color:#666;">Orientamento Griglia:</label>
          <select style="padding:4px 8px; font-size:0.85rem; border:1px solid #ccc; border-radius:4px; background:#f0f8ff; font-weight:bold; color:#2980b9;" onchange="updatePostMixOrientation(this.value)">
            <option value="vertical" ${cfg.orientation === 'vertical' ? 'selected' : ''}>⬇️ Verticale (dall'alto in basso)</option>
            <option value="horizontal" ${cfg.orientation === 'horizontal' ? 'selected' : ''}>➡️ Orizzontale (da sinistra a destra)</option>
          </select>
        </div>
      </div>
    </div>
  `;

  const pmContainerStyle = (cfg.orientation === 'horizontal')
    ? 'display:flex; flex-direction:row; gap:15px; overflow-x:auto; padding-bottom:10px; width:100%; align-items:flex-start;'
    : 'display:flex; flex-direction:column; gap:15px; width:100%;';

  html += `<div style="${pmContainerStyle}">`;

  cfg.blocks.forEach((b, bIdx) => {
    const blockBoxStyle = (cfg.orientation === 'horizontal')
      ? 'background:white; padding:15px; border-radius:8px; border:1px solid #aed6f1; min-width:340px; flex:1;'
      : 'background:white; padding:15px; border-radius:8px; border:1px solid #aed6f1; width:100%; box-sizing:border-box;';

    html += `
      <div style="${blockBoxStyle}">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:10px;">
          <h5 style="color:#2980b9; margin:0;">${esc(b.name)}</h5>
          <div style="display:flex; gap:15px; align-items:center;">
            <div style="display:flex; align-items:center; gap:5px;">
              <label style="font-size:0.8rem; color:#666;">Righe:</label>
              <select style="padding:2px 6px; font-size:0.8rem; border:1px solid #ccc; border-radius:4px;" onchange="updatePostMixBlockRows(${bIdx}, this.value)">
                ${Array(10).fill(0).map((_, i) => `<option value="${i+1}" ${b.rows === (i+1) ? 'selected' : ''}>${i+1}</option>`).join('')}
              </select>
            </div>
            <div style="display:flex; align-items:center; gap:5px;">
              <label style="font-size:0.8rem; color:#666;">Colonne:</label>
              <select style="padding:2px 6px; font-size:0.8rem; border:1px solid #ccc; border-radius:4px;" onchange="updatePostMixBlockCols(${bIdx}, this.value)">
                ${Array(35).fill(0).map((_, i) => `<option value="${i+1}" ${b.columns === (i+1) ? 'selected' : ''}>${i+1}</option>`).join('')}
              </select>
            </div>
          </div>
        </div>
    `;

    let gridStyle = '';
    let cellOrder = [];

    if (cfg.orientation === 'horizontal') {
      gridStyle = `display: grid; grid-template-columns: repeat(${b.columns}, minmax(130px, 1fr)); gap: 8px; margin-top: 8px; overflow-x: auto; padding-bottom: 5px;`;
      for (let r = 0; r < b.rows; r++) {
        for (let c = 0; c < b.columns; c++) {
          let num = (r * b.columns) + c + 1;
          cellOrder.push({ r, c, num });
        }
      }
    } else {
      gridStyle = `display: grid; grid-template-rows: repeat(${b.rows}, auto); grid-auto-flow: column; grid-auto-columns: minmax(130px, 1fr); gap: 8px; margin-top: 8px; overflow-x: auto; padding: 10px; background: #f4fbfd; border: 2px dashed #2980b9; border-radius: 6px;`;
      for (let c = 0; c < b.columns; c++) {
        for (let r = 0; r < b.rows; r++) {
          let num = (c * b.rows) + r + 1;
          cellOrder.push({ r, c, num });
        }
      }
    }

    html += `<div style="${gridStyle}">`;

    cellOrder.forEach(({ r, c, num }) => {
      let cell = b.gridValues?.[r]?.[c] || { prodName: "", weight: "" };
      let badgeBg = cfg.orientation === 'vertical' ? '#2980b9' : '#7f8c8d';

      html += `
        <div style="border:1px solid #ddd; padding:6px; text-align:center; background:#fafafa; border-radius:6px; display:flex; flex-direction:column; gap:4px; min-width:125px; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span style="font-size:0.75rem; font-weight:bold; background:${badgeBg}; color:white; padding:1px 5px; border-radius:3px;">N° ${num}</span>
            <span style="font-size:0.65rem; color:#888;">R${r+1}-C${c+1}</span>
          </div>
          <select style="font-size:0.75rem; padding:2px; border:1px solid #ccc; border-radius:3px; background:white;" 
                  onchange="updatePostMixCell(${bIdx}, ${r}, ${c}, this.value, null)">
            <option value="">-- Prodotto --</option>
            ${postMixProducts.map(p => `<option value="${esc(p.name)}" ${cell.prodName === p.name ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select>
          <input type="number" step="any" placeholder="Kg Lordi" value="${cell.weight || ''}" 
                 style="width:100%; font-size:0.85rem; text-align:center; padding:3px; border:1px solid #bbb; border-radius:4px;" 
                 oninput="updatePostMixCell(${bIdx}, ${r}, ${c}, null, this.value)">
        </div>`;
    });

    html += `</div></div>`;
  });

  html += `</div></td></tr>`;
  container.innerHTML = html;
}

function updatePostMixCell(bIdx, r, c, prodName, weight) {
  const cfg = getActiveCinemaPostMixConfig();
  if (!cfg.blocks[bIdx].gridValues) cfg.blocks[bIdx].gridValues = {};
  if (!cfg.blocks[bIdx].gridValues[r]) cfg.blocks[bIdx].gridValues[r] = {};
  let current = cfg.blocks[bIdx].gridValues[r][c] || { prodName: "", weight: "" };
  
  if (prodName !== null) current.prodName = prodName;
  if (weight !== null) current.weight = weight;
  
  cfg.blocks[bIdx].gridValues[r][c] = current;
  savePostMixConfig();
  markStockModified();
  recalcKPIs();
}

function updatePostMixOrientation(val) {
  const cfg = getActiveCinemaPostMixConfig();
  if (!cfg) return;
  cfg.orientation = val;
  savePostMixConfig();
  renderPostMixView();
}

function updatePostMixBlocksCount(val) {
  const cfg = getActiveCinemaPostMixConfig();
  if (!cfg) return;
  const count = parseInt(val, 10);
  if (isNaN(count) || count < 1) return;

  cfg.blocksCount = count;
  if (!cfg.blocks) cfg.blocks = [];

  while (cfg.blocks.length < count) {
    const nextIdx = cfg.blocks.length + 1;
    cfg.blocks.push({
      name: nextIdx === 1 ? 'Post Mix Principale' : `Post Mix Blocco ${nextIdx}`,
      rows: 4,
      columns: 6,
      gridValues: {}
    });
  }

  if (cfg.blocks.length > count) {
    cfg.blocks = cfg.blocks.slice(0, count);
  }

  savePostMixConfig();
  renderPostMixView();
}

function updatePostMixBlockRows(bIdx, val) {
  const cfg = getActiveCinemaPostMixConfig();
  if (!cfg || !cfg.blocks || !cfg.blocks[bIdx]) return;
  const rows = parseInt(val, 10);
  if (isNaN(rows) || rows < 1) return;

  cfg.blocks[bIdx].rows = rows;
  savePostMixConfig();
  renderPostMixView();
}

function updatePostMixBlockCols(bIdx, val) {
  const cfg = getActiveCinemaPostMixConfig();
  if (!cfg || !cfg.blocks || !cfg.blocks[bIdx]) return;
  const cols = parseInt(val, 10);
  if (isNaN(cols) || cols < 1) return;

  cfg.blocks[bIdx].columns = cols;
  savePostMixConfig();
  renderPostMixView();
}

/* ==========================================================================
   MODULO DISTRIBUTORI AUTOMATICI (Integrazione Excel & Magazzino)
   ========================================================================== */

function getAvailableProductsList() {
  let productsSet = new Set();
  
  if (typeof rows !== 'undefined' && Array.isArray(rows)) {
    rows.forEach(r => {
      const name = r.name || r.prodotto || r.product || r.Descrizione || r.Articolo;
      if (name) productsSet.add(name.trim());
    });
  }
  if (window.inventoryData && Array.isArray(window.inventoryData)) {
    window.inventoryData.forEach(item => {
      const name = item.prodotto || item.product || item.name;
      if (name) productsSet.add(name.trim());
    });
  }

  if (typeof getAllProducts === 'function') {
    try {
      const prods = getAllProducts();
      if (Array.isArray(prods)) {
        prods.forEach(p => { if (p) productsSet.add(p.trim()); });
      }
    } catch (e) {

    }
  }
  if (window.globalProductsList && Array.isArray(window.globalProductsList)) {
    window.globalProductsList.forEach(p => { if (p) productsSet.add(p.trim()); });
  }

  if (productsSet.size > 0) {
    return Array.from(productsSet).sort();
  }

  return [
    "Bounty", "MM Peanuts 45gr", "MM Choco 45gr", "MM Crispy 36gr", "Twix", "Mars", "Snickers", 
    "Kinder Bueno", "Kinder Barrette", "KitKat", "Maltesers", "Haribo", "Patatine San Carlo", "Coca Cola", "Acqua"
  ];
}

function renderDistributorsView() {
  const container = document.querySelector("tbody");
  const thead = document.querySelector("thead");
  if (!container || !thead) return;

  const cfg = getActiveCinemaDistributorConfig();
  if (!cfg.distributors) cfg.distributors = [];
  if (!cfg.orientation) cfg.orientation = 'horizontal';

  // Sincronizza i dati con lo stock generale in sicurezza
  syncDistributorsToGlobalStock();

  let maxInsCount = 5;
  cfg.distributors.forEach(d => {
    (d.rows || []).forEach(r => {
      const insArray = r.insertions || [];
      const filledIns = insArray.filter(v => v !== "" && v !== null && !isNaN(v)).length;
      if (filledIns >= maxInsCount) {
        maxInsCount = filledIns + 1;
      }
    });
  });

  const cName = (typeof cinemaName !== 'undefined') ? cinemaName : '';
  thead.innerHTML = `<tr><th colspan="25" style="background:#8e44ad; color:white; font-size:1.1rem; padding:10px;">🍫 Distributori Automatici (${esc(cName)})</th></tr>`;

  let html = `<tr><td colspan="25" style="padding:15px; background:#f5eef8;">`;

  html += `
    <div style="background:white; padding:15px; border-radius:8px; border:1px solid #d2b4de; margin-bottom:20px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:15px;">
        
        <div style="display:flex; align-items:center; gap:15px; flex-wrap:wrap;">
          <div>
            <label style="font-size:0.85rem; font-weight:bold; color:#666; display:block;">N° Distributori:</label>
            <select style="padding:5px 10px; font-size:0.85rem; border:1px solid #ccc; border-radius:4px;" onchange="updateDistributorsCount(this.value)">
              ${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => `<option value="${n}" ${cfg.distributors.length === n ? 'selected' : ''}>${n} Distributori</option>`).join('')}
            </select>
          </div>

          <div>
            <label style="font-size:0.85rem; font-weight:bold; color:#666; display:block;">Disposizione Layout:</label>
            <select style="padding:5px 10px; font-size:0.85rem; border:1px solid #ccc; border-radius:4px;" onchange="updateDistributorOrientation(this.value)">
              <option value="horizontal" ${cfg.orientation === 'horizontal' ? 'selected' : ''}>↔️ Orizzontale (Affiancati)</option>
              <option value="vertical" ${cfg.orientation === 'vertical' ? 'selected' : ''}>↕️ Verticale (In Colonna)</option>
            </select>
          </div>
        </div>

        <button style="background:#25282a; color:white; border:none; padding:8px 15px; border-radius:5px; font-weight:bold; cursor:pointer;" onclick="renderDistributorsView()">
          🔄 Aggiorna / Rinfresca
        </button>
      </div>
    </div>
  `;

  const containerStyle = cfg.orientation === 'horizontal' 
    ? 'display: flex; flex-direction: row; gap: 20px; overflow-x: auto; align-items: flex-start; padding-bottom: 15px;' 
    : 'display: flex; flex-direction: column; gap: 20px;';

  html += `<div style="${containerStyle}">`;

  const availableProducts = getAvailableProductsList();

  cfg.distributors.forEach((d, dIdx) => {
    const todayStr = d.date || new Date().toLocaleDateString('it-IT');

    html += `
      <div style="background:white; padding:12px; border-radius:8px; border:2px solid #8e44ad; min-width:780px; box-shadow:0 4px 6px rgba(0,0,0,0.05); flex-shrink:0;">
        
        <table style="width:100%; border-collapse:collapse; margin-bottom:10px; font-size:0.85rem;">
          <tr>
            <td style="font-weight:bold; text-align:right; width:30%; padding:2px 5px;">Data:</td>
           <td style="background:#f1f1f1;border:1px solid #ccc;"><input type="date" value="${(todayStr && todayStr.includes('/')) ? todayStr.split('/').reverse().join('-') : todayStr}" style="width:100%;text-align:center;font-weight:bold;border:none;background:transparent;" onchange="updateDistributorMeta(${dIdx},'date',this.value)"></td>
            <td style="width:10%;"></td>
            <td style="background:#f1c40f; text-align:center; font-weight:bold; border:1px solid #b7950b;" colspan="2">
              <input type="text" value="${esc(d.name || `MARS ${dIdx + 1}`)}" 
                     style="width:90%; font-weight:bold; text-align:center; background:transparent; border:none; font-size:0.9rem;" 
                     onchange="updateDistributorMeta(${dIdx}, 'name', this.value)">
            </td>
          </tr>
          <tr>
            <td style="font-weight:bold; text-align:right; padding:2px 5px;">Distributore n°:</td>
            <td style="background:#fff; text-align:center; font-weight:bold; color:red; border:1px solid #ccc;">${dIdx + 1}</td>
            <td colspan="3"></td>
          </tr>
          <tr>
            <td style="font-weight:bold; text-align:right; padding:2px 5px;">Importo fondi resti:</td>
            <td style="background:#fff; border:1px solid #ccc; text-align:center;">
              <input type="number" value="${d.fondoResti ?? 35}" 
                     style="width:100%; text-align:center; font-weight:bold; border:none;" 
                     onchange="updateDistributorMeta(${dIdx}, 'fondoResti', this.value)">
            </td>
            <td colspan="3"></td>
          </tr>
        </table>

        <div style="overflow-x:auto;">
          <table style="width:100%; font-size:0.75rem; border-collapse:collapse; text-align:center;" border="1" borderColor="#ddd">
            <thead>
              <tr style="background:#fcf3cf; color:#7d6608; font-weight:bold;">
                <th style="padding:6px; min-width:140px;">PRODOTTO</th>
                <th style="padding:6px; width:55px;">STOCK INIZIALE</th>`;

    for (let i = 1; i <= maxInsCount; i++) {
      html += `<th style="padding:4px; width:45px; background:#fef9e7;">INS.${i}</th>`;
    }

    html += `
                <th style="padding:6px; width:65px; background:#f9e79f;">Somma inserimenti</th>
                <th style="padding:6px; width:60px;">CONTA FINALE</th>
                <th style="padding:6px; width:60px; background:#fadbd8;">VENDUTO</th>
                <th style="padding:6px; width:65px;">PREZZO DI VENDITA</th>
                <th style="padding:6px; width:70px; background:#d4efdf;">INCASSO</th>
                <th style="padding:4px; width:30px;">❌</th>
              </tr>
            </thead>
            <tbody>`;

    let totIncassoDist = 0;
    let totVendutoDist = 0;

    (d.rows || []).forEach((r, rIdx) => {
      const stIniz = parseFloat(r.stockIniziale) || 0;
      let insSum = 0;
      const insArray = r.insertions || [];
      for (let i = 0; i < maxInsCount; i++) {
        insSum += parseFloat(insArray[i]) || 0;
      }

      const sommaInserimenti = stIniz + insSum;
      const cntFin = parseFloat(r.contaFinale) || 0;
      const venduto = Math.max(0, sommaInserimenti - cntFin);
      const prezzoVendita = parseFloat(r.prezzoVendita) || 0;
      const incasso = venduto * prezzoVendita;

      totVendutoDist += venduto;
      totIncassoDist += incasso;

      html += `
        <tr>
          <td style="padding:2px; text-align:left;">
            <select style="width:100%; font-size:0.75rem; border:1px solid #ccc; background:#fff; border-radius:3px; padding:2px;" onchange="updateDistRow(${dIdx}, ${rIdx}, 'product', this.value)">
              <option value="">-- Seleziona --</option>
              ${availableProducts.map(p => `<option value="${esc(p)}" ${r.product === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}
            </select>
          </td>

          <td style="padding:2px;">
            <input type="number" value="${r.stockIniziale ?? ''}" placeholder="0" 
                   style="width:100%; text-align:center; border:none;" 
                   onchange="updateDistRow(${dIdx}, ${rIdx}, 'stockIniziale', this.value)">
          </td>`;

      for (let i = 0; i < maxInsCount; i++) {
        const valIns = insArray[i] ?? '';
        html += `
          <td style="padding:2px; background:#fefde8;">
            <input type="number" value="${valIns}" placeholder="-" 
                   style="width:100%; text-align:center; border:none; background:transparent;" 
                   onchange="updateDistRowIns(${dIdx}, ${rIdx}, ${i}, this.value)">
          </td>`;
      }

      html += `
          <td style="font-weight:bold; background:#fbf2c4;">${sommaInserimenti}</td>

          <td style="padding:2px;">
            <input type="number" value="${r.contaFinale ?? ''}" placeholder="0" 
                   style="width:100%; text-align:center; font-weight:bold; color:#27ae60; border:1px solid #bbb; border-radius:3px;" 
                   onchange="updateDistRow(${dIdx}, ${rIdx}, 'contaFinale', this.value)">
          </td>

          <td style="font-weight:bold; color:#c0392b; background:#fadbd8;">${venduto}</td>

          <td style="padding:2px;">
            <input type="number" step="0.10" value="${r.prezzoVendita ?? ''}" placeholder="€ 0.00" 
                   style="width:100%; text-align:center; border:none;" 
                   onchange="updateDistRow(${dIdx}, ${rIdx}, 'prezzoVendita', this.value)">
          </td>

          <td style="font-weight:bold; color:#1e8449; background:#d4efdf;">€ ${incasso.toFixed(2)}</td>

          <td style="padding:2px;">
            <button style="background:transparent; color:#e74c3c; border:none; cursor:pointer; font-weight:bold;" onclick="removeDistributorRow(${dIdx}, ${rIdx})">✕</button>
          </td>
        </tr>`;
    });

    html += `
            </tbody>
            <tfoot>
              <tr style="background:#eaedd5; font-weight:bold;">
                <td colspan="${2 + maxInsCount + 1}" style="text-align:right; padding:5px;">TOTALI:</td>
                <td>-</td>
                <td style="color:#c0392b;">${totVendutoDist} pz</td>
                <td>-</td>
                <td style="color:#1e8449; font-size:0.85rem;">€ ${totIncassoDist.toFixed(2)}</td>
                <td></td>
              </tr>
            </tfoot>
          </table>
        </div>

<div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
  <button style="background:#b2b3b3;color:#111;border:none;padding:4px 10px;font-size:0.75rem;border-radius:4px;cursor:pointer;font-weight:bold;" onclick="addDistributorRow(${dIdx})">➕ Aggiungi Prodotto</button>
  <button style="background:#ff8200;color:#111;border:none;padding:4px 10px;font-size:0.75rem;border-radius:4px;cursor:pointer;font-weight:bold;" onclick="rolloverDistributor(${dIdx})">🔄 Conta Finale → Stock Iniziale</button>
</div>

      </div>`;
  });

  html += `</div></td></tr>`;
  container.innerHTML = html;
}

function updateDistRow(dIdx, rIdx, key, val) {
  const cfg = getActiveCinemaDistributorConfig();
  if (cfg.distributors && cfg.distributors[dIdx] && cfg.distributors[dIdx].rows[rIdx]) {
    cfg.distributors[dIdx].rows[rIdx][key] = val;
    saveDistributorConfig();
    markStockModified();
    syncDistributorsToGlobalStock();
    if (typeof recalcKPIs === 'function') recalcKPIs();
    renderDistributorsView();
  }
}

function updateDistRowIns(dIdx, rIdx, insIdx, val) {
  const cfg = getActiveCinemaDistributorConfig();
  if (cfg.distributors && cfg.distributors[dIdx] && cfg.distributors[dIdx].rows[rIdx]) {
    const row = cfg.distributors[dIdx].rows[rIdx];
    if (!row.insertions) row.insertions = [];
    row.insertions[insIdx] = val !== "" ? parseFloat(val) || 0 : "";
    saveDistributorConfig();
    markStockModified();
    syncDistributorsToGlobalStock();
    if (typeof recalcKPIs === 'function') recalcKPIs();
    renderDistributorsView();
  }
}

function updateDistributorOrientation(val) {
  const cfg = getActiveCinemaDistributorConfig();
  cfg.orientation = val;
  saveDistributorConfig();
  renderDistributorsView();
}

function updateDistributorMeta(dIdx, key, val) {
  const cfg = getActiveCinemaDistributorConfig();
  if (cfg.distributors && cfg.distributors[dIdx]) {
 cfg.distributors[dIdx][key] = key === 'fondoResti' ? parseFloat(val) || 0 : (key === 'date' && val.includes('-') ? val.split('-').reverse().join('/') : val);
    saveDistributorConfig();
    if (typeof recalcKPIs === 'function') recalcKPIs();
  }
}

function updateDistributorsCount(val) {
  const cfg = getActiveCinemaDistributorConfig();
  const count = parseInt(val, 10);
  if (isNaN(count) || count < 1) return;

  if (!cfg.distributors) cfg.distributors = [];

  while (cfg.distributors.length < count) {
    const nextIdx = cfg.distributors.length + 1;
    cfg.distributors.push({
      name: `MARS ${nextIdx}`,
      fondoResti: 35,
      date: new Date().toLocaleDateString('it-IT'),
      rows: [
        { product: "Bounty", stockIniziale: "", insertions: [], contaFinale: "", prezzoVendita: 1.90 },
        { product: "MM Peanuts 45gr", stockIniziale: "", insertions: [], contaFinale: "", prezzoVendita: 1.90 },
        { product: "MM Choco 45gr", stockIniziale: "", insertions: [], contaFinale: "", prezzoVendita: 1.90 },
        { product: "Twix", stockIniziale: "", insertions: [], contaFinale: "", prezzoVendita: 1.90 },
        { product: "Mars", stockIniziale: "", insertions: [], contaFinale: "", prezzoVendita: 1.90 },
        { product: "Snickers", stockIniziale: "", insertions: [], contaFinale: "", prezzoVendita: 1.90 }
      ]
    });
  }

  if (cfg.distributors.length > count) {
    cfg.distributors = cfg.distributors.slice(0, count);
  }

  saveDistributorConfig();
  syncDistributorsToGlobalStock();
  if (typeof recalcKPIs === 'function') recalcKPIs();
  renderDistributorsView();
}

function addDistributorRow(dIdx) {
  const cfg = getActiveCinemaDistributorConfig();
  if (cfg.distributors && cfg.distributors[dIdx]) {
    if (!cfg.distributors[dIdx].rows) cfg.distributors[dIdx].rows = [];
    cfg.distributors[dIdx].rows.push({
      product: "",
      stockIniziale: "",
      insertions: [],
      contaFinale: "",
      prezzoVendita: 1.50
    });
    saveDistributorConfig();
    renderDistributorsView();
  }
}

function removeDistributorRow(dIdx, rIdx) {
  const cfg = getActiveCinemaDistributorConfig();
  if (cfg.distributors && cfg.distributors[dIdx] && cfg.distributors[dIdx].rows) {
    cfg.distributors[dIdx].rows.splice(rIdx, 1);
    saveDistributorConfig();
    markStockModified();
    syncDistributorsToGlobalStock();
    if (typeof recalcKPIs === 'function') recalcKPIs();
    renderDistributorsView();
  }
}

function rolloverDistributor(dIdx) {
  const cfg = getActiveCinemaDistributorConfig();
  const dist = cfg.distributors?.[dIdx];
  if (!dist) return;

  if (!confirm(`Vuoi iniziare un nuovo giro per "${dist.name}"?\n\nLa Conta Finale sarà copiata nello Stock Iniziale. Gli inserimenti e la Conta Finale saranno azzerati.`)) return;

  (dist.rows || []).forEach(row => {
    row.stockIniziale = row.contaFinale !== "" && row.contaFinale !== null && row.contaFinale !== undefined ? n(row.contaFinale) : 0;
    row.insertions = [];
    row.ins = ["", "", "", "", ""];
    row.contaFinale = "";
  });

  dist.date = new Date().toLocaleDateString("it-IT");

  saveDistributorConfig();
  syncDistributorsToGlobalStock();
  renderDistributorsView();

  if (typeof recalcKPIs === "function") recalcKPIs();

  alert(`Nuovo giro avviato per "${dist.name}".`);
}

function syncDistributorsToGlobalStock() {
  const cfg = getActiveCinemaDistributorConfig();
  if (!cfg || !cfg.distributors) return;

  const totalsByProduct = {};
  cfg.distributors.forEach(d => {
    (d.rows || []).forEach(r => {
      if (r.product && r.contaFinale !== "" && r.contaFinale !== null && r.contaFinale !== undefined) {
        const val = parseFloat(r.contaFinale) || 0;
        const key = String(r.product).trim().toLowerCase();
        totalsByProduct[key] = (totalsByProduct[key] || 0) + val;
      }
    });
  });

  let updated = false;

  const updateItemStock = (item) => {
    const prodName = item.name || item.prodotto || item.product || item.Descrizione || item.Articolo;
    if (!prodName) return;
    const itemKey = String(prodName).trim().toLowerCase();
    
    if (totalsByProduct[itemKey] !== undefined) {
      const val = totalsByProduct[itemKey];
      // Assegna il valore a tutte le possibili varianti di campi totali/effettivi
      item.effettivo = val;
      item.effettivoTotale = val;
      item.effettivo_totale = val;
      item.totaleEffettivo = val;
      item.distributori = val;
      updated = true;
    }
  };

  // Aggiorna l'array 'rows'
  if (typeof rows !== 'undefined' && Array.isArray(rows)) {
    rows.forEach(updateItemStock);
  }

  // Aggiorna window.inventoryData
  if (window.inventoryData && Array.isArray(window.inventoryData)) {
    window.inventoryData.forEach(updateItemStock);
  }

  // Attiva le funzioni di ricalcolo KPI/Totali globali se presenti nell'app
  ['recalcKPIs', 'calculateTotals', 'updateTotals', 'recalculate'].forEach(fnName => {
    if (typeof window[fnName] === 'function') {
      try { window[fnName](); } catch (e) {}
    }
  });

  // Salva i dati in modo persistente
  ['saveInventory', 'saveData', 'save', 'salvaDati', 'saveToLocalStorage', 'saveRows'].forEach(fnName => {
    if (typeof window[fnName] === 'function') {
      try { window[fnName](); } catch (e) {}
    }
  });

  if (typeof updateGlobalStockFromDistributors === 'function') {
    try {
      updateGlobalStockFromDistributors(totalsByProduct, 'effettivoTotale');
    } catch (e) {}
  }
}
/* --- PULSANTI EXCEL ED ESPORTAZIONE --- */
function injectExcelTemplateButton() {
  const headerContainer = document.querySelector("header") || document.querySelector(".header") || document.body;
  if ($("exportTemplateBtnContainer")) return;
  const btnContainer = document.createElement("div");
  btnContainer.id = "exportTemplateBtnContainer";
  btnContainer.className = "no-print";
  btnContainer.style.cssText = "display: flex; gap: 12px; margin: 10px 0; align-items: center; flex-wrap: wrap;";
  const exportTemplateBtn = document.createElement("button");
  exportTemplateBtn.id = "btnExportExcelTemplate";
  exportTemplateBtn.className = "btn btn-secondary";
  exportTemplateBtn.innerHTML = "📋 Esporta Excel (Template Vuoto)";
  exportTemplateBtn.style.cssText = "background: #b2b3b3; color: #111; border: none; padding: 9px 16px; border-radius: 5px; cursor: pointer; font-weight: bold; font-size: 0.9rem; box-shadow: 0 2px 4px rgba(0,0,0,0.15);";
  exportTemplateBtn.onclick = () => handleDynamicExport(true);
  const exportCountsBtn = document.createElement("button");
  exportCountsBtn.id = "btnExportExcelCounts";
  exportCountsBtn.className = "btn btn-dark";
  exportCountsBtn.innerHTML = "📊 Esporta Report (Conteggi Rilevati)";
  exportCountsBtn.style.cssText = "background: #25282a; color: white; border: none; padding: 9px 16px; border-radius: 5px; cursor: pointer; font-weight: bold; font-size: 0.9rem; box-shadow: 0 2px 4px rgba(0,0,0,0.15);";
  exportCountsBtn.onclick = () => handleDynamicExport(false);
  btnContainer.appendChild(exportTemplateBtn);
  btnContainer.appendChild(exportCountsBtn);
  const titleEl = $("appTitle") || headerContainer;
  if (titleEl && titleEl.parentNode) {
    titleEl.parentNode.insertBefore(btnContainer, titleEl.nextSibling);
  } else {
    document.body.insertBefore(btnContainer, document.body.firstChild);
  }
}

function handleDynamicExport(isEmptyTemplate) {
  if (currentTab === 'candy') {
    if (typeof exportCandyGridExcel === 'function') exportCandyGridExcel(isEmptyTemplate);
  } else if (currentTab === 'postmix') {
    if (typeof exportPostMixGridExcel === 'function') exportPostMixGridExcel(isEmptyTemplate);
  } else if (currentTab === 'distributors') {
    if (typeof exportDistributorsExcel === 'function') exportDistributorsExcel(isEmptyTemplate);
  } else {
    if (isEmptyTemplate) {
      if (typeof exportEmptyTemplateToExcel === 'function') exportEmptyTemplateToExcel();
    } else {
      if (typeof exportCurrentInventoryToExcel === 'function') exportCurrentInventoryToExcel();
    }
  }
}

function exportCandyGridExcel(isEmpty) {
  const cfg = getActiveCinemaCandyConfig();
  let html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head>
      <meta charset="utf-8" />
      <style>
        body { font-family: 'Segoe UI', Arial, sans-serif; }
        table { border-collapse: collapse; margin-bottom: 20px; }
        .title-row { background-color: #D35400; color: #FFFFFF; font-size: 14pt; font-weight: bold; padding: 8px; }
        .block-title { background-color: #E67E22; color: #FFFFFF; font-size: 11pt; font-weight: bold; padding: 5px; }
        th, td { border: 1px solid #CCCCCC; text-align: center; padding: 6px; font-size: 9pt; }
        .header-cell { background-color: #F5CBA7; font-weight: bold; }
        .val-cell { background-color: #FFFFFF; }
      </style>
    </head>
    <body>
      <table>
        <tr><td colspan="15" class="title-row">SCHEDA CARAMELLE — ${esc(cinemaName)} ${isEmpty ? '(TEMPLATE VUOTO)' : '(CONTEGGI)'}</td></tr>
      </table>
  `;
  cfg.blocks.forEach(b => {
    html += `<table><tr><td colspan="${b.columns}" class="block-title">${esc(b.name)}</td></tr>`;
    for (let r = 0; r < b.rows; r++) {
      html += `<tr>`;
      for (let c = 0; c < b.columns; c++) {
        let cellData = b.gridValues?.[r]?.[c];
        let valStr = "";
        if (!isEmpty && cellData) {
          let w = n(cellData.weight || 0);
          let tIdx = parseInt(cellData.taraIdx) || 0;
          let tVal = n(cfg.tares[tIdx] || 0);
          valStr = `${w} kg (Tara ${tVal})`;
        }
        html += `<td class="val-cell">${valStr}</td>`;
      }
      html += `</tr>`;
    }
    html += `</table><br/>`;
  });
  html += `
    <table>
      <tr><td colspan="4" class="block-title">📦 BUSTE E SCORTE SFUSE</td></tr>
      <tr class="header-cell"><th>N° Busta</th><th>Kg Lordi</th><th>Sleeve (Pz)</th><th>Totale Netto Kg</th></tr>
  `;
  cfg.buste.forEach((b, idx) => {
    let kg = isEmpty ? "" : b.kg;
    let sl = isEmpty ? "" : b.sleeve;
    let tot = isEmpty ? "" : (n(b.kg) * n(b.sleeve)).toFixed(2);
    html += `<tr><td>Busta ${idx + 1}</td><td>${kg}</td><td>${sl}</td><td>${tot}</td></tr>`;
  });
  html += `</table></body></html>`;
  downloadExcelBlob(html, `Caramelle_${cinemaName}_${isEmpty ? 'Template' : 'Report'}.xls`);
}

function exportPostMixGridExcel(isEmpty) {
  const cfg = getActiveCinemaPostMixConfig();
  let html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head>
      <meta charset="utf-8" />
      <style>
        body { font-family: 'Segoe UI', Arial, sans-serif; }
        table { border-collapse: collapse; margin-bottom: 20px; }
        .title-row { background-color: #2980B9; color: #FFFFFF; font-size: 14pt; font-weight: bold; padding: 8px; }
        .block-title { background-color: #3498DB; color: #FFFFFF; font-size: 11pt; font-weight: bold; padding: 5px; }
        th, td { border: 1px solid #CCCCCC; text-align: center; padding: 6px; font-size: 9pt; }
        .header-cell { background-color: #AED6F1; font-weight: bold; }
      </style>
    </head>
    <body>
      <table>
        <tr><td colspan="10" class="title-row">SCHEDA POST MIX — ${esc(cinemaName)} ${isEmpty ? '(TEMPLATE VUOTO)' : '(CONTEGGI)'}</td></tr>
      </table>
  `;
  cfg.blocks.forEach(b => {
    html += `<table><tr><td colspan="${b.columns}" class="block-title">${esc(b.name)}</td></tr>`;
    for (let r = 0; r < b.rows; r++) {
      html += `<tr>`;
      for (let c = 0; c < b.columns; c++) {
        let cellData = b.gridValues?.[r]?.[c];
        let valStr = "";
        if (!isEmpty && cellData && cellData.prodName) {
          valStr = `${cellData.prodName}: ${cellData.weight} kg`;
        }
        html += `<td>${valStr}</td>`;
      }
      html += `</tr>`;
    }
    html += `</table><br/>`;
  });
  html += `</body></html>`;
  downloadExcelBlob(html, `PostMix_${cinemaName}_${isEmpty ? 'Template' : 'Report'}.xls`);
}

function exportDistributorsExcel(isEmpty) {
  const cfg = getActiveCinemaDistributorConfig();
  let html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head>
      <meta charset="utf-8" />
      <style>
        body { font-family: 'Segoe UI', Arial, sans-serif; }
        table { border-collapse: collapse; margin-bottom: 25px; width: 100%; }
        .title-row { background-color: #8E44AD; color: #FFFFFF; font-size: 14pt; font-weight: bold; padding: 8px; }
        .dist-header { background-color: #9B59B6; color: #FFFFFF; font-weight: bold; font-size: 11pt; }
        th { background-color: #D2B4DE; border: 1px solid #BB8FCE; padding: 5px; font-size: 9pt; }
        td { border: 1px solid #D5D8DC; text-align: center; padding: 5px; font-size: 9pt; }
      </style>
    </head>
    <body>
      <table>
        <tr><td colspan="12" class="title-row">SCHEDA DISTRIBUTORI AUTOMATICI — ${esc(cinemaName)} ${isEmpty ? '(TEMPLATE VUOTO)' : '(CONTEGGI)'}</td></tr>
      </table>
  `;
  cfg.distributors.forEach(d => {
    html += `
      <table>
        <tr><td colspan="12" class="dist-header">${esc(d.name)} — Data: ${d.date || ''} — Fondo Resti: €${d.fondoResti || 0}</td></tr>
        <tr>
          <th>Prodotto</th><th>Stock Iniziale</th><th>Ins 1</th><th>Ins 2</th><th>Ins 3</th><th>Ins 4</th><th>Ins 5</th><th>Somma inserimenti</th><th>Conta Finale</th><th>Venduto</th><th>Prezzo Vendita</th><th>Incasso</th>
        </tr>
    `;
    d.rows.forEach(r => {
      if (r.product || isEmpty) {
        const insertions = Array.isArray(r.insertions) ? r.insertions : (Array.isArray(r.ins) ? r.ins : []);
        const stockIniziale = n(r.stockIniziale);
        const sommaInserimenti = stockIniziale + insertions.reduce((totale, valore) => totale + n(valore), 0);
        const contaFinale = n(r.contaFinale);
        const venduto = Math.max(0, sommaInserimenti - contaFinale);
        const incasso = venduto * n(r.prezzoVendita);

        html += `
          <tr>
            <td style="text-align:left; font-weight:bold;">${esc(r.product)}</td>
            <td>${isEmpty ? '' : r.stockIniziale}</td>
            ${Array(5).fill(0).map((_, i) => `<td>${isEmpty ? '' : (insertions[i] ?? '')}</td>`).join('')}
            <td style="font-weight:bold; background:#FFF2CC;">${isEmpty ? '' : fmt(sommaInserimenti)}</td>
            <td style="font-weight:bold; background:#F5EEF8;">${isEmpty ? '' : r.contaFinale}</td>
            <td style="font-weight:bold; color:#c0392b; background:#FADBD8;">${isEmpty ? '' : fmt(venduto)}</td>
            <td>${isEmpty ? '' : (r.prezzoVendita ? '€ ' + r.prezzoVendita : '')}</td>
            <td style="font-weight:bold; color:#1e8449; background:#D4EFDF;">${isEmpty ? '' : '€ ' + fmtMoney(incasso)}</td>
          </tr>
        `;
      }
    });
    html += `</table><br/>`;
  });
  html += `</body></html>`;
  downloadExcelBlob(html, `Distributori_${cinemaName}_${isEmpty ? 'Template' : 'Report'}.xls`);
}

function downloadExcelBlob(htmlContent, fileName) {
  if (typeof XLSX === "undefined") { alert("Libreria XLSX non disponibile. Ricarica la pagina."); return; }
  const holder=document.createElement("div"); holder.innerHTML=htmlContent;
  const aoa=[], meta=[], merges=[]; let rr=0;
  const tables=Array.from(holder.querySelectorAll("table"));
  tables.forEach((table,ti)=>{
    table.querySelectorAll("tr").forEach(tr=>{
      const row=[], mr=[]; let cc=0;
      tr.querySelectorAll("th,td").forEach(cell=>{
        const span=Math.max(1,parseInt(cell.getAttribute("colspan")||"1",10));
        row.push(cell.textContent.replace(/\s+/g," ").trim());
        mr.push({tag:cell.tagName.toLowerCase(),cls:cell.className||"",inline:cell.getAttribute("style")||""});
        if(span>1){merges.push({s:{r:rr,c:cc},e:{r:rr,c:cc+span-1}});for(let i=1;i<span;i++){row.push("");mr.push({merged:true});}}
        cc+=span;
      }); aoa.push(row);meta.push(mr);rr++;
    }); if(ti<tables.length-1){aoa.push([]);meta.push([]);rr++;}
  });
  const ws=XLSX.utils.aoa_to_sheet(aoa); ws["!merges"]=merges;
  const thin={style:"thin",color:{rgb:"D9E1F2"}}, border={top:thin,bottom:thin,left:thin,right:thin};
  const fill=rgb=>({patternType:"solid",fgColor:{rgb}}), font=(rgb="1F1F1F",bold=false,sz=10)=>({name:"Calibri",color:{rgb},bold,sz});
  const style=(m,r)=>{
    if(!m||m.merged)return null; const c=m.cls||"",i=(m.inline||"").toLowerCase();
    const title=c.includes("title-row"),section=c.includes("dist-header")||c.includes("block-title"),header=m.tag==="th"||c.includes("header-cell")||c.includes("kpi-header"),kpi=c.includes("kpi-value"),blue=c.includes("col-qta"),purple=section||i.includes("8e44ad")||i.includes("9b59b6"),neg=c.includes("val-negative")||i.includes("c0392b")||i.includes("c62828"),pos=c.includes("val-positive")||i.includes("1e8449")||i.includes("27ae60");
    let x={font:font("1F1F1F",c.includes("num-bold")),fill:fill(r%2?"F8FAFD":"FFFFFF"),border,alignment:{horizontal:c.includes("text-right")?"right":c.includes("text-center")?"center":"left",vertical:"center",wrapText:true}};
    if(title)x={font:font("FFFFFF",true,16),fill:fill(purple?"7030A0":"1F4E78"),border,alignment:{horizontal:"left",vertical:"center"}};
    else if(section)x={font:font("FFFFFF",true,12),fill:fill(purple?"9B59B6":"4472C4"),border,alignment:{horizontal:"center",vertical:"center"}};
    else if(header)x={font:font("FFFFFF",true),fill:fill(purple?"9B59B6":"ED7D31"),border,alignment:{horizontal:"center",vertical:"center",wrapText:true}};
    else if(kpi)x={font:font("1F4E78",true,12),fill:fill("EAF2F8"),border,alignment:{horizontal:"center",vertical:"center"}};
    else if(blue)x={font:font("FFFFFF",true),fill:fill("4472C4"),border,alignment:{horizontal:"center",vertical:"center"}};
    else if(neg){x.font=font("C00000",true);x.fill=fill("FCE4D6");} else if(pos){x.font=font("008000",true);x.fill=fill("E2F0D9");} else if(i.includes("f5eef8"))x.fill=fill("F5EEF8");
    return x;
  };
  for(let r=0;r<aoa.length;r++)for(let c=0;c<(aoa[r]||[]).length;c++){const ref=XLSX.utils.encode_cell({r,c});if(ws[ref])ws[ref].s=style(meta[r]?.[c],r);}
  const max=aoa.reduce((m,r)=>Math.max(m,r.length),0); ws["!cols"]=Array.from({length:max},(_,c)=>({wch:Math.min(42,Math.max(10,...aoa.map(r=>String(r[c]??"").length+2)))})); ws["!rows"]=aoa.map((_,r)=>({hpt:meta[r]?.some(m=>m?.cls?.includes("title-row"))?28:19}));
  const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,ws,"Report"); XLSX.writeFile(wb,fileName.replace(/\.xls$/i,".xlsx"),{bookType:"xlsx",compression:true,cellStyles:true});
}

function exportShrinkageToExcel() {
  let totaleDiffValore = 0;
  let totaleDanni = 0;
  rows.forEach(r => {
    const rilevato = getGlobalRilevato(r.code, r);
    totaleDiffValore += (rilevato - n(r.atteso)) * n(r.standardCost);
    totaleDanni -= Math.abs(n(r.danni) * n(r.standardCost));
  });
  const shrinkageValore = totaleDiffValore + totaleDanni;
  const diffPerc = netSales > 0 ? totaleDiffValore / netSales * 100 : 0;
  const danniPerc = netSales > 0 ? totaleDanni / netSales * 100 : 0;
  const shrinkagePerc = netSales > 0 ? shrinkageValore / netSales * 100 : 0;
  const html = `<html><body><table>
    <tr><th colspan="3">SHRINKAGE - ${esc(cinemaName)}</th></tr>
    <tr><td>Data</td><td>${new Date().toLocaleDateString("it-IT")}</td><td></td></tr>
    <tr><th>Voce</th><th>Valore</th><th>%</th></tr>
    <tr><td>Tot. Netto Venduto</td><td>€ ${fmtMoney(netSales)}</td><td>-</td></tr>
    <tr><td>Differenza Valore Totale</td><td>€ ${fmtMoney(totaleDiffValore)}</td><td>${diffPerc.toFixed(2)}%</td></tr>
    <tr><td>Danni</td><td>€ ${fmtMoney(totaleDanni)}</td><td>${danniPerc.toFixed(2)}%</td></tr>
    <tr><td>SHRINKAGE</td><td>€ ${fmtMoney(shrinkageValore)}</td><td>${shrinkagePerc.toFixed(2)}%</td></tr>
  </table></body></html>`;
  downloadExcelBlob(html, `Shrinkage_${cinemaName.replace(/[^a-zA-Z0-9-_]/g,"_")}.xlsx`);
}

function exportCurrentInventoryToExcel() {
  if (currentTab === 'shrinkage') {
    exportShrinkageToExcel();
    return;
  }
  if (!rows || rows.length === 0) {
    alert("Nessun dato prodotto caricato da esportare!");
    return;
  }
  let activeMagName = cinemaName;
  if (currentTab === 'summary') {
    activeMagName = `${cinemaName} - RIEPILOGO TOTALE`;
  } else if (typeof currentTab === 'number' && warehouses[currentTab]) {
    activeMagName = `${cinemaName} - ${warehouses[currentTab]}`;
  }
  let totalItems = rows.length;
  let totalAtteso = 0;
  let totalRilevato = 0;
  let totalDiffValore = 0;
  rows.forEach(r => {
    totalAtteso += (r.atteso || 0);
    const eff = getGlobalRilevato(r.code, r);
    totalRilevato += eff;
    totalDiffValore += (eff - (r.atteso || 0)) * (r.standardCost || 0);
  });
  let html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head>
      <meta charset="utf-8" />
      <style>
        body { font-family: 'Segoe UI', Arial, sans-serif; }
        table { border-collapse: collapse; width: 100%; }
        .title-row { background-color: #1F4E78; color: #FFFFFF; font-size: 16pt; font-weight: bold; text-align: left; padding: 10px; }
        .kpi-header { background-color: #F2F4F7; font-weight: bold; font-size: 9pt; color: #555555; text-align: center; border: 1px solid #D9D9D9; }
        .kpi-value { background-color: #FFFFFF; font-weight: bold; font-size: 11pt; color: #1F4E78; text-align: center; border: 1px solid #D9D9D9; }
        th { background-color: #ED7D31; color: #FFFFFF; font-size: 10pt; font-weight: bold; text-align: center; border: 1px solid #C55A11; padding: 6px; }
        td { font-size: 9.5pt; border: 1px solid #E0E0E0; padding: 5px; vertical-align: middle; }
        .row-even { background-color: #FFFDF9; }
        .row-odd { background-color: #FFFFFF; }
        .col-qta { background-color: #4472C4; color: #FFFFFF; font-weight: bold; text-align: center; }
        .text-left { text-align: left; }
        .text-center { text-align: center; }
        .text-right { text-align: right; }
        .num-bold { font-weight: bold; }
        .val-positive { color: #27AE60; font-weight: bold; }
        .val-negative { color: #C0392B; font-weight: bold; }
      </style>
    </head>
    <body>
      <table>
        <tr><td colspan="17" class="title-row">INVENTARIO MAGAZZINO — ${esc(activeMagName)}</td></tr>
        <tr><td colspan="17" style="height:10px; border:none;"></td></tr>
        <tr>
          <td colspan="3" class="kpi-header">N° ARTICOLI PRESENTI</td>
          <td colspan="3" class="kpi-header">PEZZI ATTESI</td>
          <td colspan="3" class="kpi-header">PEZZI RILEVATI</td>
          <td colspan="4" class="kpi-header">DIFFERENZA TOTALE VALORE</td>
          <td colspan="4" style="border:none;"></td>
        </tr>
        <tr>
          <td colspan="3" class="kpi-value">${fmt(totalItems)}</td>
          <td colspan="3" class="kpi-value">${fmt(totalAtteso)}</td>
          <td colspan="3" class="kpi-value">${fmt(totalRilevato)}</td>
          <td colspan="4" class="kpi-value ${totalDiffValore >= 0 ? 'val-positive' : 'val-negative'}">€ ${fmtMoney(totalDiffValore)}</td>
          <td colspan="4" style="border:none;"></td>
        </tr>
        <tr><td colspan="17" style="height:15px; border:none;"></td></tr>
        <tr>
          <th>Prodotto</th>
          <th>U.M.</th>
          <th>Iniziale</th>
          <th>Danni</th>
          <th>Venduto</th>
          <th>Size Box</th>
          <th>Q.tà Box</th>
          <th>Size Sleeve</th>
          <th>Q.tà Sleeve</th>
          <th>Q.tà Sfuso</th>
          <th>Atteso</th>
          <th>Rilevato Base</th>
          <th>Da Kit/Spec.</th>
          <th style="background-color: #2F5597;">EFFETTIVO TOTALE</th>
          <th>Diff. Totale</th>
          <th>Costo Unit.</th>
          <th>Diff. Valore</th>
        </tr>
  `;
  rows.forEach((r, idx) => {
    let totBoxLocal = 0, totSleeveLocal = 0, totSfusoLocal = 0;
    if (currentTab === 'summary') {
      warehouses.forEach((_, wIdx) => {
        const cWh = getCount(wIdx, r.code);
        totBoxLocal += sumArr(cWh.box);
        totSleeveLocal += sumArr(cWh.sleeve);
        totSfusoLocal += sumArr(cWh.sfuso);
      });
    } else if (typeof currentTab === 'number') {
      const c = getCount(currentTab, r.code);
      totBoxLocal = sumArr(c.box);
      totSleeveLocal = sumArr(c.sleeve);
      totSfusoLocal = sumArr(c.sfuso);
    }
    const baseRilevato = (totBoxLocal * (r.boxSize || 0)) + (totSleeveLocal * (r.sleeveSize || 0)) + totSfusoLocal;
    const kitPart = getKitContributionDetail(r.name, r.code);
    const effettivoTotaleComplesso = getGlobalRilevato(r.code, r);
    const diffTotale = effettivoTotaleComplesso - (r.atteso || 0);
    const diffValore = diffTotale * (r.standardCost || 0);
    const rowClass = idx % 2 === 0 ? 'row-even' : 'row-odd';
    html += `
      <tr class="${rowClass}">
        <td class="text-left num-bold">${esc(r.name)}</td>
        <td class="text-center">${esc(r.uom)}</td>
        <td class="text-right">${fmt(r.iniziale)}</td>
        <td class="text-right">${fmt(r.danni)}</td>
        <td class="text-right">${fmt(r.venduto)}</td>
        <td class="text-center">${r.boxSize || '-'}</td>
        <td class="text-right">${fmt(totBoxLocal)}</td>
        <td class="text-center">${r.sleeveSize || '-'}</td>
        <td class="text-right">${fmt(totSleeveLocal)}</td>
        <td class="text-right">${fmt(totSfusoLocal)}</td>
        <td class="text-right">${fmt(r.atteso)}</td>
        <td class="text-right">${fmt(baseRilevato)}</td>
        <td class="text-right">${fmt(kitPart)}</td>
        <td class="col-qta">${fmt(effettivoTotaleComplesso)}</td>
        <td class="text-right ${diffTotale < 0 ? 'val-negative' : ''}">${fmt(diffTotale)}</td>
        <td class="text-right">€ ${fmtMoney(r.standardCost || 0)}</td>
        <td class="text-right ${diffValore < 0 ? 'val-negative' : 'val-positive'}">€ ${fmtMoney(diffValore)}</td>
      </tr>
    `;
  });
  html += `</table></body></html>`;
  downloadExcelBlob(html, `Report_Inventario_${activeMagName.replace(/[^a-zA-Z0-9-_]/g, "_")}.xls`);
}

function exportEmptyTemplateToExcel() {
  if (!rows || rows.length === 0) {
    alert("Nessun prodotto caricato!");
    return;
  }
  let activeMagName = cinemaName;
  if (typeof currentTab === 'number' && warehouses[currentTab]) {
    activeMagName = `${cinemaName} - ${warehouses[currentTab]}`;
  } else {
    activeMagName = `${cinemaName} - Template Conteggio`;
  }
  let html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head>
      <meta charset="utf-8" />
      <style>
        body { font-family: 'Segoe UI', Arial, sans-serif; }
        table { border-collapse: collapse; width: 100%; }
        .title-row { background-color: #1F4E78; color: #FFFFFF; font-size: 15pt; font-weight: bold; text-align: left; padding: 8px; }
        th { background-color: #ED7D31; color: #FFFFFF; font-size: 10pt; font-weight: bold; text-align: center; border: 1px solid #C55A11; padding: 6px; }
        td { font-size: 9.5pt; border: 1px solid #D9D9D9; padding: 5px; }
        .row-even { background-color: #FFFDF9; }
        .row-odd { background-color: #FFFFFF; }
        .text-left { text-align: left; }
        .text-center { text-align: center; }
        .text-right { text-align: right; }
        .empty-cell { background-color: #FFFFFF; }
        .nd-cell { background-color: #F2F2F2; color: #999999; text-align: center; font-style: italic; }
      </style>
    </head>
    <body>
      <table>
        <tr><td colspan="20" class="title-row">SCHEDA DI CONTEGGIO MANUALI — ${esc(activeMagName)}</td></tr>
        <tr><td colspan="20" style="height:10px; border:none;"></td></tr>
        <tr>
          <th>Prodotto</th>
          <th>U.M.</th>
          <th>Size Box</th>
          <th>Box 1</th><th>Box 2</th><th>Box 3</th><th>Box 4</th><th>Box 5</th>
          <th>Size Sleeve</th>
          <th>Sleeve 1</th><th>Sleeve 2</th><th>Sleeve 3</th><th>Sleeve 4</th><th>Sleeve 5</th>
          <th>Sfuso 1</th><th>Sfuso 2</th><th>Sfuso 3</th><th>Sfuso 4</th><th>Sfuso 5</th>
          <th>Valore Atteso</th>
        </tr>
  `;
  rows.forEach((r, idx) => {
    const rowClass = idx % 2 === 0 ? 'row-even' : 'row-odd';
    const hasBox = r.boxSize > 0;
    const hasSleeve = r.sleeveSize > 0;
    html += `
      <tr class="${rowClass}">
        <td class="text-left" style="font-weight:bold;">${esc(r.name)}</td>
        <td class="text-center">${esc(r.uom)}</td>
        <td class="text-center">${r.boxSize || '-'}</td>
        ${Array(5).fill(0).map(() => hasBox ? `<td class="empty-cell"></td>` : `<td class="nd-cell">N/D</td>`).join('')}
        <td class="text-center">${r.sleeveSize || '-'}</td>
        ${Array(5).fill(0).map(() => hasSleeve ? `<td class="empty-cell"></td>` : `<td class="nd-cell">N/D</td>`).join('')}
        ${Array(5).fill(0).map(() => `<td class="empty-cell"></td>`).join('')}
        <td class="text-right" style="font-weight:bold;">${fmt(r.atteso)}</td>
      </tr>
    `;
  });
  html += `</table></body></html>`;
  downloadExcelBlob(html, `Template_Conteggio_${activeMagName.replace(/[^a-zA-Z0-9-_]/g, "_")}.xls`);
}
/* --- SCAMBIO CONTEGGI EXCEL TRA PIU PC --- */
function makeExchangeId() {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function cloneExchangeData(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}

function currentCountsByWarehouseName() {
  const result = {};
  warehouses.forEach((name, idx) => {
    result[name] = cloneExchangeData(countsData[idx] || {});
  });
  return result;
}

function buildCountsExchangePayload() {
  return {
    format: "TSC_STOCK_EXCHANGE",
    version: 1,
    exportId: makeExchangeId(),
    cinemaName,
    exportedAt: new Date().toISOString(),
    warehouses: cloneExchangeData(warehouses),
    warehouseTypes: cloneExchangeData(warehouseTypes),
    standardCounts: currentCountsByWarehouseName(),
    candyConfig: cloneExchangeData(candyGridConfigs[cinemaName] || {}),
    postMixConfig: cloneExchangeData(postMixGridConfigs[cinemaName] || {}),
    distributorConfig: cloneExchangeData(distributorGridConfigs[cinemaName] || {})
  };
}

function exportCountsExchangeExcel() {
  if (typeof XLSX === "undefined") {
    alert("Libreria Excel non disponibile.");
    return;
  }

  const payload = buildCountsExchangePayload();
  const json = JSON.stringify(payload);
  const chunkSize = 28000;
  const chunks = [];
  for (let i = 0; i < json.length; i += chunkSize) {
    chunks.push([chunks.length + 1, json.slice(i, i + chunkSize)]);
  }

  const wb = XLSX.utils.book_new();
  const meta = [
    ["Formato", payload.format],
    ["Versione", payload.version],
    ["Cinema", payload.cinemaName],
    ["Data esportazione", new Date(payload.exportedAt).toLocaleString("it-IT")],
    ["ID esportazione", payload.exportId],
    ["Istruzioni", "Usare il pulsante Unisci conteggi Excel nell'app File Stock."]
  ];
  const summary = [["Magazzino", "Prodotti con conteggio"]];
  Object.entries(payload.standardCounts).forEach(([name, products]) => {
    summary.push([name, Object.keys(products || {}).length]);
  });
  summary.push(["Prodotti a Kg", Object.keys(payload.candyConfig || {}).length]);
  summary.push(["Blocchi Post Mix", (payload.postMixConfig.blocks || []).length]);
  summary.push(["Distributori", (payload.distributorConfig.distributors || []).length]);

  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(meta), "INFO");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summary), "RIEPILOGO");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Parte", "Dati"], ...chunks]), "DATI_SCAMBIO");
  XLSX.writeFile(wb, `Conteggi_Scambio_${cinemaName.replace(/[^a-zA-Z0-9-_]/g, "_")}.xlsx`);
}

function openCountsExchangeFile() {
  const input = document.getElementById("importExchangeExcelFile");
  if (input) {
    input.value = "";
    input.click();
  }
}

function readExchangePayload(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const wb = XLSX.read(e.target.result, { type: "array" });
        const ws = wb.Sheets["DATI_SCAMBIO"];
        if (!ws) throw new Error("Foglio DATI_SCAMBIO non trovato. Usa un file creato con Esporta conteggi Excel.");
        const matrix = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: true }).slice(1);
        matrix.sort((a, b) => Number(a[0]) - Number(b[0]));
        const payload = JSON.parse(matrix.map(r => String(r[1] || "")).join(""));
        if (payload.format !== "TSC_STOCK_EXCHANGE") throw new Error("Formato file non riconosciuto.");
        resolve(payload);
      } catch (err) { reject(err); }
    };
    reader.onerror = () => reject(new Error("Impossibile leggere il file Excel."));
    reader.readAsArrayBuffer(file);
  });
}

function exchangePreview(payload) {
  let values = 0;
  Object.values(payload.standardCounts || {}).forEach(products => {
    Object.values(products || {}).forEach(c => {
      ["box", "sleeve", "sfuso"].forEach(t => {
        values += (Array.isArray(c[t]) ? c[t] : []).filter(v => n(v) !== 0).length;
      });
    });
  });
  return {
    warehouses: Object.keys(payload.standardCounts || {}).length,
    products: new Set(Object.values(payload.standardCounts || {}).flatMap(x => Object.keys(x || {}))).size,
    values,
    candy: Object.keys(payload.candyConfig || {}).length,
    postmix: (payload.postMixConfig?.blocks || []).length,
    distributors: (payload.distributorConfig?.distributors || []).length
  };
}

function showExchangeModeDialog(payload, fileName) {
  const old = document.getElementById("exchangeImportModal");
  if (old) old.remove();
  const p = exchangePreview(payload);
  const modal = document.createElement("div");
  modal.id = "exchangeImportModal";
  modal.className = "exchange-modal";
  modal.innerHTML = `
    <div class="exchange-dialog">
      <h2>Unisci conteggi Excel</h2>
      <div class="exchange-file"><b>${esc(fileName)}</b><br>Cinema: <b>${esc(payload.cinemaName)}</b> · Esportato: ${new Date(payload.exportedAt).toLocaleString("it-IT")}</div>
      <div class="exchange-summary">
        <span>${p.warehouses} magazzini</span><span>${p.products} prodotti</span><span>${p.values} valori</span><span>${p.candy} sezioni Kg</span><span>${p.postmix} blocchi Post Mix</span><span>${p.distributors} distributori</span>
      </div>
      <p>Scegli come trattare quanto è già presente su questo PC:</p>
      <button class="exchange-choice danger" data-mode="replace"><b>Sostituisci tutto</b><small>Azzera i conteggi attuali e usa solo il file.</small></button>
      <button class="exchange-choice orange" data-mode="add"><b>Somma / aggiungi</b><small>Accoda i conteggi standard e unisce Kg, Post Mix e distributori.</small></button>
      <button class="exchange-choice dark" data-mode="fill"><b>Completa solo i vuoti</b><small>Mantiene i dati presenti e compila soltanto valori mancanti o a zero.</small></button>
      <button class="exchange-cancel" type="button">Annulla</button>
    </div>`;
  document.body.appendChild(modal);
  modal.querySelectorAll("[data-mode]").forEach(btn => btn.addEventListener("click", () => {
    modal.remove();
    applyCountsExchange(payload, btn.dataset.mode);
  }));
  modal.querySelector(".exchange-cancel").onclick = () => modal.remove();
}

async function importCountsExchangeExcel(input) {
  const file = input.files?.[0];
  if (!file) return;
  try {
    const payload = await readExchangePayload(file);
    if (norm(payload.cinemaName) !== norm(cinemaName)) {
      alert(`Il file appartiene a ${payload.cinemaName}, mentre il cinema attivo è ${cinemaName}. Importazione annullata.`);
      return;
    }
    const imported = JSON.parse(localStorage.getItem("imported_exchange_ids") || "[]");
    if (imported.includes(payload.exportId) && !confirm("Questo file risulta già importato su questo PC. Vuoi importarlo nuovamente?")) return;
    showExchangeModeDialog(payload, file.name);
  } catch (err) {
    alert("Errore importazione conteggi Excel: " + err.message);
  }
}

function ensureCountShape(c) {
  const out = c && typeof c === "object" ? c : {};
  ["box", "sleeve", "sfuso"].forEach(k => { if (!Array.isArray(out[k])) out[k] = [n(out[k])]; });
  return out;
}

function mergeStandardCounts(imported, mode) {
  if (mode === "replace") countsData = {};
  Object.entries(imported || {}).forEach(([warehouseName, products]) => {
    const idx = warehouses.findIndex(w => norm(w) === norm(warehouseName));
    if (idx < 0) return;
    if (!countsData[idx]) countsData[idx] = {};
    Object.entries(products || {}).forEach(([code, incomingRaw]) => {
      const incoming = ensureCountShape(cloneExchangeData(incomingRaw));
      if (mode === "replace" || !countsData[idx][code]) {
        countsData[idx][code] = incoming;
        return;
      }
      const current = ensureCountShape(countsData[idx][code]);
      ["box", "sleeve", "sfuso"].forEach(type => {
        const vals = incoming[type].map(n);
        if (mode === "add") {
          vals.filter(v => v !== 0).forEach(v => current[type].push(v));
        } else if (mode === "fill" && sumArr(current[type]) === 0) {
          current[type] = vals.length ? vals : [0];
        }
      });
      countsData[idx][code] = current;
    });
  });
}

function fillEmptyDeep(target, source) {
  if (Array.isArray(source)) {
    if (!Array.isArray(target) || !target.length) return cloneExchangeData(source);
    return target.map((v, i) => (v === "" || v === null || v === undefined || n(v) === 0) && source[i] !== undefined ? cloneExchangeData(source[i]) : v);
  }
  if (source && typeof source === "object") {
    const out = target && typeof target === "object" ? target : {};
    Object.keys(source).forEach(k => { out[k] = fillEmptyDeep(out[k], source[k]); });
    return out;
  }
  return (target === "" || target === null || target === undefined || target === 0) ? source : target;
}

function mergeSpecialConfigs(payload, mode) {
  const incomingCandy = cloneExchangeData(payload.candyConfig || {});
  const incomingPost = cloneExchangeData(payload.postMixConfig || {});
  const incomingDist = cloneExchangeData(payload.distributorConfig || {});
  if (mode === "replace") {
    candyGridConfigs[cinemaName] = incomingCandy;
    postMixGridConfigs[cinemaName] = incomingPost;
    distributorGridConfigs[cinemaName] = incomingDist;
    return;
  }
  if (mode === "fill") {
    candyGridConfigs[cinemaName] = fillEmptyDeep(candyGridConfigs[cinemaName] || {}, incomingCandy);
    postMixGridConfigs[cinemaName] = fillEmptyDeep(postMixGridConfigs[cinemaName] || {}, incomingPost);
    distributorGridConfigs[cinemaName] = fillEmptyDeep(distributorGridConfigs[cinemaName] || {}, incomingDist);
    return;
  }
  const candy = candyGridConfigs[cinemaName] || {};
  Object.entries(incomingCandy).forEach(([key, cfg]) => {
    if (!candy[key]) candy[key] = cfg;
    else {
      (cfg.blocks || []).forEach((b, i) => candy[key].blocks.push({ ...b, id: `${b.id || 'block'}_import_${Date.now()}_${i}`, name: `${b.name || 'Blocco'} · Importato` }));
      candy[key].blocksCount = candy[key].blocks.length;
      candy[key].buste = [...(candy[key].buste || []), ...(cfg.buste || []).filter(b => n(b.kg) || n(b.sleeve))];
    }
  });
  candyGridConfigs[cinemaName] = candy;
  const post = postMixGridConfigs[cinemaName] || { blocks: [] };
  (incomingPost.blocks || []).forEach((b, i) => post.blocks.push({ ...b, id: `${b.id || 'pm'}_import_${Date.now()}_${i}`, name: `${b.name || 'Post Mix'} · Importato` }));
  post.blocksCount = post.blocks.length;
  postMixGridConfigs[cinemaName] = post;
  const dist = distributorGridConfigs[cinemaName] || { distributors: [] };
  (incomingDist.distributors || []).forEach(inD => {
    let targetD = (dist.distributors || []).find(d => norm(d.name) === norm(inD.name));
    if (!targetD) { dist.distributors.push(inD); return; }
    (inD.rows || []).forEach(inR => {
      let targetR = (targetD.rows || []).find(r => norm(r.product) === norm(inR.product));
      if (!targetR) { targetD.rows.push(inR); return; }
      targetR.stockIniziale = n(targetR.stockIniziale) + n(inR.stockIniziale);
      targetR.contaFinale = n(targetR.contaFinale) + n(inR.contaFinale);
      targetR.insertions = [...(targetR.insertions || targetR.ins || []), ...(inR.insertions || inR.ins || []).filter(v => n(v) !== 0)];
    });
  });
  dist.distributorsCount = (dist.distributors || []).length;
  distributorGridConfigs[cinemaName] = dist;
}

function persistImportedExchange(payload) {
  localStorage.setItem("inventory_counts", JSON.stringify(countsData));
  localStorage.setItem("candy_grid_configs", JSON.stringify(candyGridConfigs));
  localStorage.setItem("postmix_grid_configs", JSON.stringify(postMixGridConfigs));
  localStorage.setItem("distributor_grid_configs", JSON.stringify(distributorGridConfigs));
  const imported = JSON.parse(localStorage.getItem("imported_exchange_ids") || "[]");
  if (!imported.includes(payload.exportId)) imported.push(payload.exportId);
  localStorage.setItem("imported_exchange_ids", JSON.stringify(imported.slice(-100)));
}

function applyCountsExchange(payload, mode) {
  mergeStandardCounts(payload.standardCounts, mode);
  mergeSpecialConfigs(payload, mode);
  persistImportedExchange(payload);
  markStockModified();
  renderTabs();
  render();
  alert(mode === "replace" ? "Conteggi sostituiti con il file Excel." : mode === "add" ? "Conteggi aggiunti e uniti al lavoro presente." : "Completate soltanto le celle vuote o a zero.");
}

function importCountsBackup(input) {

  const file = input.files[0];

  if (!file) return;

  const reader = new FileReader();

  reader.onload = e => {

    const data =
      JSON.parse(e.target.result);

    countsData =
      data.countsData || {};

    candyGridConfigs =
      data.candyGridConfigs || {};

    postMixGridConfigs =
      data.postMixGridConfigs || {};

    distributorGridConfigs =
      data.distributorGridConfigs || {};

    hiddenProducts =
      data.hiddenProducts || {};

    localStorage.setItem(
      "inventory_counts",
      JSON.stringify(countsData)
    );

    localStorage.setItem(
      "candy_grid_configs",
      JSON.stringify(candyGridConfigs)
    );

    localStorage.setItem(
      "postmix_grid_configs",
      JSON.stringify(postMixGridConfigs)
    );

    localStorage.setItem(
      "distributor_grid_configs",
      JSON.stringify(distributorGridConfigs)
    );

    localStorage.setItem(
      "hidden_products",
      JSON.stringify(hiddenProducts)
    );

    render();

    alert("Conteggi ripristinati");

  };

  reader.readAsText(file);

}
function exportCountsBackup() {

  const data = {
    countsData,
    candyGridConfigs,
    postMixGridConfigs,
    distributorGridConfigs,
    hiddenProducts
  };

  const blob = new Blob(
    [JSON.stringify(data, null, 2)],
    { type: "application/json" }
  );

  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");

  a.href = url;

  a.download = `Conteggi_${cinemaName}.json`;

  a.click();

  URL.revokeObjectURL(url);

}
function exportConfigBackup() {

const data = {
  cinemaName,
  warehouses,
  warehouseTypes,
  warehouseProducts,
  size,
  postMixProducts,
  candyGridConfigs,
  postMixGridConfigs,
  distributorGridConfigs
};
  const blob = new Blob(
    [JSON.stringify(data, null, 2)],
    { type: "application/json" }
  );

  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");

  a.href = url;

  a.download =
    `Configurazione_${cinemaName}.json`;

  a.click();

  URL.revokeObjectURL(url);

}
function importConfigBackup(input) {

  const file = input.files[0];

  if (!file) return;

  const reader = new FileReader();

  reader.onload = e => {

    const data =
      JSON.parse(e.target.result);

    cinemaName =
      data.cinemaName || cinemaName;

    warehouses =
      data.warehouses || [];

    warehouseTypes =
      data.warehouseTypes || {};

    warehouseProducts =
      data.warehouseProducts || {};

    size =
      data.size || [];

    postMixProducts =
      data.postMixProducts || [];
   candyGridConfigs =
  data.candyGridConfigs || {};

   postMixGridConfigs =
  data.postMixGridConfigs || {};

   distributorGridConfigs =
  data.distributorGridConfigs || {};
     
    localStorage.setItem(
      "cinema_info_name",
      cinemaName
    );

    localStorage.setItem(
      "cinema_warehouses_" + cinemaName,
      JSON.stringify(warehouses)
    );

    localStorage.setItem(
      "warehouse_types_" + cinemaName,
      JSON.stringify(warehouseTypes)
    );

    localStorage.setItem(
      "warehouse_products_" + cinemaName,
      JSON.stringify(warehouseProducts)
    );

    localStorage.setItem(
      "size_data_" + cinemaName,
      JSON.stringify(size)
    );

    localStorage.setItem(
      "postmix_data_" + cinemaName,
      JSON.stringify(postMixProducts)
    );

    renderTabs();

    render();

    alert(
      "Configurazione ripristinata"
    );

  };

  reader.readAsText(file);

}
function toggleFilesSection() {
  const sec = $("filesSection");
  if (sec) sec.style.display = (sec.style.display === "none") ? "grid" : "none";
}

function updateHeaderTitle() {
  if ($("appTitle")) $("appTitle").textContent = `📊 Gestione Inventario — ${cinemaName}`;
}

function showError(msg) { alert(msg); }

function loadSetupFromStorage() {
  const savedCinema =
    localStorage.getItem("cinema_info_name");

  if (savedCinema)
    cinemaName = savedCinema;

const savedWh =localStorage.getItem("cinema_warehouses_" + cinemaName);

  if (savedWh) {
    try {
      warehouses =
        JSON.parse(savedWh);
    } catch(e){}
  }
   const savedTypes =
  localStorage.getItem(
    "warehouse_types_" + cinemaName
  );
if (savedTypes) {
  try {
    warehouseTypes =
      JSON.parse(savedTypes);
  } catch(e){}
}
const savedProducts =
  localStorage.getItem(
    "warehouse_products_" + cinemaName
  );

if (savedProducts) {
  try {
    warehouseProducts =
      JSON.parse(savedProducts);
  } catch(e){}
}
   const savedSize =
  localStorage.getItem(
    "size_data_" + cinemaName
  );

if (savedSize) {
  try {
    size = JSON.parse(savedSize);
  } catch(e){}
}

const savedPostMix =
  localStorage.getItem(
    "postmix_data_" + cinemaName
  );

if (savedPostMix) {
  try {
    postMixProducts =
      JSON.parse(savedPostMix);
  } catch(e){}
}
   const savedFileName =
  localStorage.getItem(
    "size_filename_" + cinemaName
  );

const savedDate =
  localStorage.getItem(
    "size_lastupdate_" + cinemaName
  );

if (
  size.length > 0 &&
  $("sizeStatus")
) {

  $("sizeStatus").innerHTML = `
    ✅ SIZE caricato da memoria
    <br>
    📦 ${size.length} articoli
    <br>
    🥤 ${postMixProducts.length} prodotti Post Mix
    <br>
    📄 ${savedFileName || ""}
    <br>
    🕒 ${savedDate || ""}
  `;

}
}
   
function loadCountsFromStorage() {
  const savedCounts = localStorage.getItem("inventory_counts");
  if (savedCounts) { try { countsData = JSON.parse(savedCounts); } catch(e){} }
}

function saveCountsToStorage() {
  localStorage.setItem("inventory_counts", JSON.stringify(countsData));
}

function resetCounts() {
  if (!confirm("Sei sicuro di voler azzerare tutti i conteggi inseriti?")) {
    return;
  }

  // Inventario standard
 countsData = {};
localStorage.removeItem("inventory_counts");
saveCountsToStorage();

render();
   }
function showHiddenProducts() {

  showHiddenMode = !showHiddenMode;

  const btn =
    document.getElementById("showHiddenBtn");

  if (btn) {

    btn.innerHTML = showHiddenMode
      ? "🙈 Nascondi Nascosti"
      : "👀 Mostra Nascosti";

  }

  render();

}
function handleCinemaSelectChange() {
  const sel = $("cinemaSelect").value;
  if ($("customCinemaDiv")) $("customCinemaDiv").style.display = (sel === "__CUSTOM__") ? "block" : "none";
}

function saveWarehousesSetup() {
  const sel = $("cinemaSelect").value;
  if (sel === "__CUSTOM__") {
    const customVal = $("customCinemaInput").value.trim();
    if (!customVal) { alert("Inserisci il nome della nuova sede!"); return; }
    cinemaName = customVal;
  } else {
    cinemaName = sel;
  }
  localStorage.setItem("cinema_info_name", cinemaName);
  const inputs = document.querySelectorAll(".wh-input-item");
   const typeInputs =
document.querySelectorAll(".wh-type-item");
   const productInputs =
document.querySelectorAll(".wh-product-item");
  const newWh = [];
 warehouseTypes = {};

inputs.forEach((inp, idx) => {

  const val =
    inp.value.trim();

  if (!val) return;

  newWh.push(val);

  warehouseTypes[val] =
    typeInputs[idx].value;
warehouseProducts[val] =
  productInputs[idx]
    ? productInputs[idx].value.trim()
    : "";
});
  if (newWh.length === 0) { alert("Inserisci almeno un magazzino!"); return; }
  
  warehouses = newWh;
  localStorage.setItem( "cinema_warehouses_" + cinemaName,JSON.stringify(warehouses));

 localStorage.setItem(
  "warehouse_types_" + cinemaName,
  JSON.stringify(warehouseTypes)
);
   localStorage.setItem(
  "warehouse_products_" + cinemaName,
  JSON.stringify(warehouseProducts)
);
  updateHeaderTitle();
  currentTab = 0;
  switchTab();
}

function renderSetupView() {
 loadSetupFromStorage();
  setTimeout(populateAlertThresholdFields, 0);
  if ($("tabContent")) $("tabContent").style.display = "none";
  if ($("setupView")) $("setupView").style.display = "block";
  
  const select = $("cinemaSelect");
  if (select) {
    select.innerHTML = "";
    let matched = false;
    DEFAULT_CINEMAS.forEach(c => {
      const opt = document.createElement("option");
      opt.value = c;
      opt.textContent = c;
      if (c === cinemaName) { opt.selected = true; matched = true; }
      select.appendChild(opt);
    });
    const customOpt = document.createElement("option");
    customOpt.value = "__CUSTOM__";
    customOpt.textContent = "➕ Altro / Aggiungi nuovo cinema...";
    if (!matched && cinemaName) {
      customOpt.selected = true;
      if ($("customCinemaDiv")) $("customCinemaDiv").style.display = "block";
      if ($("customCinemaInput")) $("customCinemaInput").value = cinemaName;
    } else {
      if ($("customCinemaDiv")) $("customCinemaDiv").style.display = "none";
    }
    select.appendChild(customOpt);
  }
  
  const container = $("whList");
  if (container) {
    container.innerHTML = "";
    warehouses.forEach((w) => {
      const div = document.createElement("div");
      div.className = "wh-item";
      div.style.cssText = "display: flex; gap: 10px; margin-bottom: 8px;";
     const selectedType =
  warehouseTypes[w] || "standard";

div.innerHTML = `
  <input
    class="wh-input-item"
    value="${esc(w)}"
    placeholder="Nome Magazzino"
    style="flex:1;padding:6px 10px;">

  <select
    class="wh-type-item"
    style="width:140px;">

    <option value="standard"
      ${selectedType==="standard" ? "selected" : ""}>
      Standard
    </option>

     <option value="kg"
     ${selectedType==="kg" ? "selected" : ""}>
     Prodotto a Kg
     </option>

    <option value="postmix"
      ${selectedType==="postmix" ? "selected" : ""}>
      Post Mix
    </option>

  </select>
<select
  class="wh-product-item"
  style="width:260px;padding:6px;">

  <option value="">
    -- Seleziona Prodotto --
  </option>

  ${rows.map(r => `
    <option
      value="${esc(r.name)}"
      ${(warehouseProducts[w] === r.name)
        ? "selected"
        : ""}>
      ${esc(r.name)}
    </option>
  `).join("")}

</select>

  <button
    class="btn btn-danger"
    onclick="this.parentElement.remove()">
    Elimina
  </button>
`;
      container.appendChild(div);
    });
  }
}

function addWarehouseInput() {
  const container = $("whList");
  if (!container) return;
  const div = document.createElement("div");
  div.className = "wh-item";
  div.style.cssText = "display: flex; gap: 10px; margin-bottom: 8px;";
 div.innerHTML = `
<input
  class="wh-input-item"
  value="Magazzino ${container.children.length + 1}"
  placeholder="Nome Magazzino"
  style="flex:1;padding:6px 10px;">

<select
  class="wh-type-item"
  style="width:140px;">

  <option value="standard">
    Standard
  </option>

   <option value="kg">
   Prodotto a Kg
   </option>

  <option value="postmix">
    Post Mix
  </option>

</select>
<input
  class="wh-product-item"
  placeholder="Prodotto inventario"
  style="width:220px;padding:6px 10px;">
<button
  class="btn btn-danger"
  onclick="this.parentElement.remove()">
  Elimina
</button>
`;
  container.appendChild(div);
}

function renderTabs() {
  const bar = $("tabsBar");
  if (!bar) return;
  bar.innerHTML = "";
  
  const setupBtn = document.createElement("button");
  setupBtn.className = `tab-btn ${currentTab === 'setup' ? 'active' : ''}`;
  setupBtn.innerHTML = `⚙️ Impostazioni`;
  setupBtn.onclick = () => { currentTab = 'setup'; switchTab(); };
  bar.appendChild(setupBtn);
  
 warehouses.forEach((w, idx) => {
  const btn = document.createElement("button");
  btn.className = `tab-btn ${currentTab === idx ? 'active' : ''}`;

  let icon = "📦";

const wType =
  warehouseTypes[w] || "standard";

if (wType === "kg")
  icon = "🍬";

if (wType === "postmix")
  icon = "🥤";

btn.textContent =
  `${icon} ${w}`;
   
 btn.onclick = () => {

  const wType =
    warehouseTypes[w] || "standard";

  if (wType === "kg") {

    currentKgWarehouse = w;

    currentTab = "candy";

    switchTab();

    return;
}

  if (wType === "postmix") {
    currentTab = "postmix";
    switchTab();
    return;
  }

  currentTab = idx;
  switchTab();
};

  bar.appendChild(btn);
});
  
  const distBtn = document.createElement("button");
  distBtn.className = `tab-btn ${currentTab === 'distributors' ? 'active' : ''}`;
  distBtn.innerHTML = `🍫 Distributori`;
  distBtn.onclick = () => { currentTab = 'distributors'; switchTab(); };
  bar.appendChild(distBtn);
  const summaryBtn = document.createElement("button");
  summaryBtn.className = `tab-btn ${currentTab === 'summary' ? 'active' : ''}`;
  summaryBtn.innerHTML = `📊 RIEPILOGO TOTALE`;
  summaryBtn.onclick = () => { currentTab = 'summary'; switchTab(); };
  bar.appendChild(summaryBtn);

  const shrinkBtn = document.createElement("button");
  shrinkBtn.className = `tab-btn ${currentTab === 'shrinkage' ? 'active' : ''}`;
  shrinkBtn.innerHTML = `📉 SHRINKAGE`;
  shrinkBtn.onclick = () => { currentTab = 'shrinkage'; switchTab(); };
  bar.appendChild(shrinkBtn);
}

function switchTab() {
  renderTabs();
  if (currentTab === 'setup') {
    renderSetupView();
  } else {
    if ($("setupView")) $("setupView").style.display = "none";
    if ($("tabContent")) $("tabContent").style.display = "block";
    render();
  }
}

function readMatrix(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = e => {
      try {
        if (typeof XLSX === "undefined") throw new Error("Libreria XLSX non presente.");
        const wb = XLSX.read(e.target.result, { type: "array", cellDates: false });
        if (!wb.SheetNames || !wb.SheetNames.length) throw new Error("Nessun foglio trovato.");
        let combinedMatrix = [];
        wb.SheetNames.forEach(sheetName => {
          const sheetData = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: "", raw: true });
          if (sheetData && sheetData.length > 0) combinedMatrix = combinedMatrix.concat(sheetData);
        });
        resolve(combinedMatrix);
      } catch (x) { reject(x); }
    };
    r.onerror = () => reject(new Error("Errore nella lettura fisica del file."));
    r.readAsArrayBuffer(file);
  });
}

function text(v) { return String(v ?? "").trim(); }

function cleanCode(val) {
  if (val === null || val === undefined) return "";
  let s = text(val);
  if (/^\d+$/.test(s)) s = String(parseInt(s, 10));
  return s;
}

function n(v) {
  if (typeof v === "number") return v;
  let s = text(v).replace(/\s/g, "").replace(/€/g, "");
  if (!s) return 0;
  if (s.includes(",") && s.includes(".")) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(",", ".");
  const x = parseFloat(s.replace(/[^\d.-]/g, ""));
  return Number.isFinite(x) ? x : 0;
}

function norm(v) { return text(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").toUpperCase(); }
function esc(str) { return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function fmt(val) { return Number(val || 0).toLocaleString('it-IT', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
function fmtMoney(val) { return Number(val || 0).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

function parseMag(m) {
  const out = [];
  for (let i = 0; i < m.length; i++) {
    const r = m[i];
    if (!r || !r.length) continue;
    const uom = text(r[2]).trim().toUpperCase();
    if (!uom || (uom !== "PZ" && uom !== "KG" && uom !== "LT" && uom !== "CL" && uom !== "GR")) continue;
    let name = "";
    if (i + 1 < m.length && m[i + 1]) name = text(m[i + 1][1] || m[i + 1][0]).trim();
    if (!name) name = text(r[1]).trim();
    const rawCode = text(r[1]).trim();
    const code = cleanCode(rawCode);
    const iniziale = n(r[5]);
    const carichi = n(r[8]) + n(r[10]) + n(r[12]);
    const danni = n(r[14]);
    const lessSales = n(r[18]);
    const lessUsage = n(r[21]);
    const venduto = lessSales + lessUsage;
    const attesoCalcolato = iniziale + carichi - danni - venduto;
    const historicalRaw = r[23];
    const historicalPresente = historicalRaw !== null && historicalRaw !== undefined && text(historicalRaw) !== "";
    const attesoHistorical = historicalPresente ? n(historicalRaw) : null;
    const atteso = historicalPresente ? attesoHistorical : attesoCalcolato;
    const scostamentoAtteso = historicalPresente ? attesoCalcolato - attesoHistorical : 0;
    const attesoMismatch = historicalPresente && Math.abs(scostamentoAtteso) > 0.0001;
    const standardCost = Math.abs(n(r[29] || r[32] || 0));
    out.push({ rawCode, code, name, uom, iniziale, carichi, danni, lessSales, lessUsage, venduto,
      atteso, attesoHistorical, attesoCalcolato, scostamentoAtteso, attesoMismatch,
      historicalPresente, standardCost });
  }
  if (out.length === 0) throw new Error("Nessun prodotto trovato nel report Magazzino.");
  return out;
}

/* --- LETTURA CODICI A BARRE: BOX, SLEEVE E SINGOLO --- */
function normalizeBarcode(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number" && Number.isFinite(value)) return Number.isInteger(value) ? String(value) : String(value);
  return String(value).trim().replace(/\s+/g, "");
}
function rebuildBarcodeIndex() {
  barcodeIndex = new Map();
  (rows || []).forEach(product => {
    [["box", product.boxBarcodes], ["sleeve", product.sleeveBarcodes], ["sfuso", product.singleBarcodes]].forEach(([type, codes]) => {
      (codes || []).forEach(code => {
        const key = normalizeBarcode(code);
        if (key && !barcodeIndex.has(key)) barcodeIndex.set(key, { product, type });
      });
    });
  });
}
function injectBarcodeControls() {
  if ($("barcodeScanBtn")) return;
  const search = $("search");
  const host = search?.parentElement || document.querySelector(".toolbar") || document.body;
  const wrap = document.createElement("div");
  wrap.id = "barcodeControls";
  wrap.style.cssText = "display:inline-flex;gap:7px;align-items:center;flex-wrap:wrap;";
  wrap.innerHTML = `<button id="barcodeScanBtn" type="button" class="btn" style="background:#ff8200;color:#111;font-weight:800;border:none;padding:9px 13px;border-radius:6px;cursor:pointer;">📷 Scansiona barcode</button><span id="barcodeStatus" style="font-size:.82rem;font-weight:700;color:#555;">Lettore USB/Bluetooth pronto</span>`;
  host.appendChild(wrap);
  $("barcodeScanBtn").addEventListener("click", openBarcodeCamera);
}
function showBarcodeStatus(message, ok=true) {
  const el=$("barcodeStatus");
  if(el){el.textContent=message;el.style.color=ok?"#137333":"#c62828";}
}
function processBarcodeScan(rawCode) {
  const code=normalizeBarcode(rawCode);
  if(!code) return;
  if(!rows.length){showBarcodeStatus("Carica Historical e SIZE prima della scansione",false);return;}
  if(typeof currentTab!=="number") { showBarcodeStatus("Seleziona prima un magazzino standard",false); return; }
  if(!barcodeIndex.size) rebuildBarcodeIndex();
  const hit=barcodeIndex.get(code);
  if(!hit){showBarcodeStatus(`Codice non riconosciuto: ${code}`,false);return;}
  const c=getCount(currentTab,hit.product.code);
  if(!Array.isArray(c[hit.type])||!c[hit.type].length)c[hit.type]=[0];
  c[hit.type][0]=n(c[hit.type][0])+1;
  saveCountsToStorage();markStockModified();render();
  const label=hit.type==="box"?"BOX":hit.type==="sleeve"?"SLEEVE":"SINGOLO";
  showBarcodeStatus(`✓ ${hit.product.name} · ${label} +1`);
  setTimeout(()=>document.getElementById(`row-${hit.product.code}`)?.scrollIntoView({behavior:"smooth",block:"center"}),50);
}
document.addEventListener("keydown", e => {
  const active=document.activeElement;
  if(active && ["INPUT","TEXTAREA","SELECT"].includes(active.tagName)) return;
  const now=Date.now();
  if(now-barcodeScannerLastKeyAt>120) barcodeScannerBuffer="";
  barcodeScannerLastKeyAt=now;
  if(e.key==="Enter") {
    if(barcodeScannerBuffer.length>=3){e.preventDefault();processBarcodeScan(barcodeScannerBuffer);}
    barcodeScannerBuffer="";return;
  }
  if(e.key.length===1 && !e.ctrlKey && !e.altKey && !e.metaKey) barcodeScannerBuffer+=e.key;
}, true);
async function openBarcodeCamera() {
  if(!("BarcodeDetector" in window)) { alert("La fotocamera barcode non è supportata da questo browser. Usa Chrome/Edge aggiornato oppure un lettore USB/Bluetooth."); return; }
  if(barcodeCameraStream) return;
  const overlay=document.createElement("div");overlay.id="barcodeCameraOverlay";
  overlay.style.cssText="position:fixed;inset:0;background:rgba(0,0,0,.82);z-index:10000;display:flex;align-items:center;justify-content:center;padding:16px;";
  overlay.innerHTML=`<div style="background:#fff;max-width:560px;width:100%;padding:16px;border-radius:10px;text-align:center;"><h2 style="margin:0 0 10px;">Scansiona codice a barre</h2><video id="barcodeVideo" playsinline muted style="width:100%;max-height:60vh;background:#111;border-radius:8px;"></video><p style="margin:8px 0;color:#555;">Inquadra un codice BOX, SLEEVE o SINGOLO.</p><button id="barcodeCloseBtn" type="button" style="background:#25282a;color:#fff;border:0;padding:9px 18px;border-radius:6px;font-weight:700;">Chiudi</button></div>`;
  document.body.appendChild(overlay);
  $("barcodeCloseBtn").onclick=closeBarcodeCamera;
  try {
    barcodeCameraStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}}});
    const video=$("barcodeVideo");video.srcObject=barcodeCameraStream;await video.play();
    const detector=new BarcodeDetector({formats:["ean_13","ean_8","upc_a","upc_e","code_128","code_39","itf"]});
    const scan=async()=>{if(!barcodeCameraStream)return;try{const found=await detector.detect(video);if(found.length){processBarcodeScan(found[0].rawValue);closeBarcodeCamera();return;}}catch(_){}barcodeCameraTimer=setTimeout(scan,180);};scan();
  } catch(err) { closeBarcodeCamera(); alert("Impossibile utilizzare la fotocamera: "+err.message); }
}
function closeBarcodeCamera(){if(barcodeCameraTimer)clearTimeout(barcodeCameraTimer);barcodeCameraTimer=null;if(barcodeCameraStream)barcodeCameraStream.getTracks().forEach(t=>t.stop());barcodeCameraStream=null;$("barcodeCameraOverlay")?.remove();}

function parseSize(m) {

  const sizeOut = [];
  const postMixOut = [];

  let section = "SIZE";

  for (let i = 0; i < m.length; i++) {

    const r = m[i];

    if (!r || !r.length) continue;

    const firstVal = text(r[0]);
    const normFirst = norm(firstVal);
    if (
      normFirst === "KIT" ||
      norm(r[1]) === "TIPO" ||
      (normFirst === "" && norm(r[1]) === "TIPO")
    ) {
      section = "KIT";
      continue;
    }

   if (
  normFirst === "POSTMIX" ||
  normFirst === "POST MIX" ||
  normFirst.includes("TIPOLOGIA")
) {
  section = "POSTMIX";

  continue;
}
    if (section === "KIT") {

      const kitName = firstVal;
      const kitType = text(r[1]);

      if (
        !kitName ||
        normFirst === "PRODOTTO" ||
        normFirst === "KIT"
      ) continue;

      const ingredients = [];
      let currentIngName = "";

      for (let c = 2; c < r.length; c++) {

        const val = r[c];

        if (
          val === null ||
          val === undefined ||
          String(val).trim() === ""
        ) continue;

        const numericVal = Number(val);

        if (
          !isNaN(numericVal) &&
          typeof val !== "string"
        ) {

          if (
            currentIngName &&
            numericVal > 0
          ) {

            ingredients.push({
              name: currentIngName,
              qty: numericVal
            });

            currentIngName = "";

          }

        } else {

          const textVal = text(val);

          if (
            norm(textVal) !== "PRODOTTO" &&
            norm(textVal) !== "Q.TA"
          ) {
            currentIngName = textVal;
          }

        }

      }

      sizeOut.push({
        code: "KIT_" + cleanCode(kitName),
        name: kitName,
        boxSize: 1,
        sleeveSize: 0,
        isKit: true,
        kitType,
        ingredients
      });

    }

    else if (section === "POSTMIX") {

      const prodName = firstVal;

      if (
        !prodName ||
        normFirst.includes("TIPOLOGIA") ||
        normFirst.includes("PESO")
      ) continue;

      postMixOut.push({
        name: prodName,
        declaredWeight: n(r[1]),
        fullWeight: n(r[2]),
        emptyWeight: n(r[3])
      });

    }

    else {

      const name = firstVal;
      const normName = norm(name);

      if (
        !name ||
        name === "#N/D" ||
        normName.includes("PRODOTTO") ||
        normName.includes("DESCRIZIONE")
      ) continue;

      const boxSize = n(r[1]);
      const sleeveSize = n(r[2]);

      let primaryCode = "";

      for (let c = 4; c < r.length; c++) {

        const valStr = text(r[c]);

        if (valStr && !primaryCode) {

          primaryCode = cleanCode(valStr);
          break;

        }

      }

           if (!primaryCode)
        primaryCode = cleanCode(name);

      const uniqueCodes = values => Array.from(new Set(values.map(normalizeBarcode).filter(Boolean))).slice(0,4);
      sizeOut.push({
        code: primaryCode, rawCode: primaryCode, name, boxSize, sleeveSize,
        boxBarcodes: uniqueCodes([r[4],r[7],r[8],r[9]]),
        sleeveBarcodes: uniqueCodes([r[5],r[10],r[11],r[12]]),
        singleBarcodes: uniqueCodes([r[6],r[13],r[14],r[15]]),
        isKit:false, ingredients:[]
      });

    }

  }

  return {
    size: sizeOut,
    postMix: postMixOut
  };

}

function build() {
  if (!mag.length || !size.length) {
    if ($("mainStatus")) {
      $("mainStatus").style.display = "block";
      $("mainStatus").innerHTML = `Magazzino: <b>${mag.length}</b> · SIZE: <b>${size.length}</b><br>Carica entrambi i file per continuare.`;
    }
    return;
  }
  const sizeByCode = new Map();
  const sizeByName = new Map();
  size.forEach(s => {
    if (s.code) sizeByCode.set(s.code, s);
    if (s.name) sizeByName.set(norm(s.name), s);
  });
  rows = mag.map(x => {
    let s = sizeByCode.get(x.code) || sizeByName.get(norm(x.name)) || {};
    return { 
      ...x, 
      boxSize: s.boxSize || 0, 
      sleeveSize: s.sleeveSize || 0,
      isKit: !!s.isKit,
      ingredients: s.ingredients || [],
      boxBarcodes:s.boxBarcodes||[], sleeveBarcodes:s.sleeveBarcodes||[], singleBarcodes:s.singleBarcodes||[]
    };
  });
  size.forEach(s => {
    if (s.isKit) {
      const exists = rows.some(r => norm(r.name) === norm(s.name));
      if (!exists) {
        rows.push({
          rawCode: s.code, code: s.code, name: s.name, uom: s.kitType || "BOX",
          iniziale: 0, danni: 0, venduto: 0, atteso: 0, standardCost: 0,
          boxSize: s.boxSize || 1, sleeveSize: s.sleeveSize || 0, isKit: true, ingredients: s.ingredients || []
        });
      }
    }
  });
  rebuildBarcodeIndex();
  rows.sort((a, b) => {
    if (a.isKit && !b.isKit) return 1;
    if (!a.isKit && b.isKit) return -1;
    return a.name.localeCompare(b.name);
  });
  if ($("filesSection")) $("filesSection").style.display = "none";
  if ($("mainStatus")) $("mainStatus").style.display = "none";
  if ($("setupView")) $("setupView").style.display = "none";
  if ($("tabContent")) $("tabContent").style.display = "block";
  if (typeof currentTab === 'string' && currentTab !== 'tot' && currentTab !== 'candy' && currentTab !== 'postmix' && currentTab !== 'distributors' && currentTab !== 'summary') currentTab = 0;
  renderTabs();
  render();
}

function getCount(whIdx, code) {
  if (!countsData[whIdx]) countsData[whIdx] = {};
  if (!countsData[whIdx][code]) countsData[whIdx][code] = { box: [0], sleeve: [0], sfuso: [0] };
  const c = countsData[whIdx][code];
  if (!Array.isArray(c.box)) c.box = [n(c.box)];
  if (!Array.isArray(c.sleeve)) c.sleeve = [n(c.sleeve)];
  if (!Array.isArray(c.sfuso)) c.sfuso = [n(c.sfuso)];
  return c;
}

function sumArr(arr) { if (!Array.isArray(arr)) return 0; return arr.reduce((a, b) => a + n(b), 0); }

function getKitContributionDetail(productName, productCode) {
  let kitContribution = 0;
  const cleanStr = (str) => norm(str).replace(/[^A-Z0-9]/g, "");
  const normProdName = cleanStr(productName);
  const normProdCode = cleanCode(productCode);
  rows.forEach(rowItem => {
    if (rowItem.isKit && rowItem.ingredients && rowItem.ingredients.length > 0) {
      rowItem.ingredients.forEach(ing => {
        const normIngName = cleanStr(ing.name);
        const normIngCode = cleanCode(ing.code);
        const matchCode = (normProdCode && normIngCode && normProdCode === normIngCode);
        const matchName = (normProdName.includes(normIngName) || normIngName.includes(normProdName));
        if (matchCode || matchName) {
          warehouses.forEach((_, wIdx) => {
            const kitCounts = getCount(wIdx, rowItem.code);
            const kitBoxTot = sumArr(kitCounts.box);
            const kitSleeveTot = sumArr(kitCounts.sleeve);
            const kitSfusoTot = sumArr(kitCounts.sfuso);
            const kitTotalPezzi = (kitBoxTot * rowItem.boxSize) + (kitSleeveTot * rowItem.sleeveSize) + kitSfusoTot;
            kitContribution += kitTotalPezzi * ing.qty;
          });
        }
      });
    }
  });
  return kitContribution;
}

function getGlobalRilevato(code, r) {
  let totBox = 0, totSleeve = 0, totSfuso = 0;
  warehouses.forEach((_, idx) => {
    const c = getCount(idx, code);
    totBox += sumArr(c.box);
    totSleeve += sumArr(c.sleeve);
    totSfuso += sumArr(c.sfuso);
  });
  
  let basePezzi = (totBox * r.boxSize) + (totSleeve * r.sleeveSize) + totSfuso;
  
 for (const whName of warehouses) {

    const whType =
        warehouseTypes[whName];

    if (whType !== "kg")
        continue;

    const targetProduct =
        warehouseProducts[whName];

    if (!targetProduct)
        continue;

    if (
        norm(targetProduct) ===
        norm(r.name)
    ) {

        const oldWarehouse =
            currentKgWarehouse;

        currentKgWarehouse =
            whName;

        basePezzi +=
            getCandyTotalKg();

        currentKgWarehouse =
            oldWarehouse;
    }

}
  const postMixTotals = getPostMixProductTotals();
  const cleanStr = str => norm(str).replace(/[^A-Z0-9]/g, "");
  const rNameClean = cleanStr(r.name);
  
  for (let [pmName, pmKg] of Object.entries(postMixTotals)) {
    const pmClean = cleanStr(pmName);
    if (rNameClean === pmClean || rNameClean.includes(pmClean) || pmClean.includes(rNameClean)) {
      basePezzi += pmKg;
    }
  }
  const distTotals = getDistributorsContaFinaleTotals();

for (let [dName, dVal] of Object.entries(distTotals)) {

    const dNameClean = cleanStr(dName);

    if (dNameClean === rNameClean) {

        basePezzi += dVal;
        break;

    }
}
  return basePezzi + getKitContributionDetail(r.name, r.code);
}
document.addEventListener("keydown", function(e) {

  if (e.key !== "Tab")
    return;

  const current = document.activeElement;

  if (
    !current ||
    (
      !current.classList.contains("count-input") &&
      !current.classList.contains("count-add-btn")
    )
  ) {
    return;
  }

  e.preventDefault();

  const fields = Array.from(
    document.querySelectorAll(
      ".count-input, .count-add-btn"
    )
  );

  const idx = fields.indexOf(current);

  if (idx < 0)
    return;

  const next = fields[idx + 1];

  if (!next)
    return;

  next.focus();

  if (
    next.classList.contains("count-input")
  ) {
    next.select();
  }

});

/* --- NAVIGAZIONE VERTICALE CON INVIO NEI CAMPI DI CONTEGGIO --- */
function moveCountInputVertically(current, direction) {
  if (!current || !current.classList.contains("count-input")) return;

  const type = current.dataset.type;
  const fieldIndex = current.dataset.index;

  const sameColumnFields = Array.from(
    document.querySelectorAll(".count-input")
  ).filter(field =>
    field.dataset.type === type &&
    field.dataset.index === fieldIndex
  );

  const currentIndex = sameColumnFields.indexOf(current);
  if (currentIndex < 0) return;

  const target = sameColumnFields[currentIndex + direction];
  if (!target) return;

  target.focus({ preventScroll: true });
  target.select();
  target.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
}

document.addEventListener("keydown", function(e) {
  if (e.key !== "Enter") return;

  const current = document.activeElement;
  if (!current || !current.classList.contains("count-input")) return;

  e.preventDefault();
  moveCountInputVertically(current, e.shiftKey ? -1 : 1);
});

function toggleSummaryGlobalRedFilter() {
  summaryGlobalRedFilter = !summaryGlobalRedFilter;
  render();
}

function toggleSummaryProductRedFilter() {
  summaryProductRedFilter = !summaryProductRedFilter;
  render();
}

function printFilteredSummary() {
  if (currentTab !== "summary") {
    alert("La stampa filtrata è disponibile solo nel Riepilogo Totale.");
    return;
  }
  document.body.classList.add("printing-summary");
  window.print();
  setTimeout(() => document.body.classList.remove("printing-summary"), 500);
}

function updateSummaryFilterControls() {
  const toolbar = document.querySelector(".toolbar");
  if (!toolbar) return;

  let controls = document.getElementById("summaryAlertFilterControls");
  if (currentTab !== "summary") {
    if (controls) controls.style.display = "none";
    return;
  }

  if (!controls) {
    controls = document.createElement("div");
    controls.id = "summaryAlertFilterControls";
    controls.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;width:100%;padding-top:10px;border-top:1px solid #ddd;";
    controls.innerHTML = `
      <button id="summaryGlobalRedBtn" type="button" class="btn btn-secondary" onclick="toggleSummaryGlobalRedFilter()">● Rossi sul venduto totale</button>
      <button id="summaryProductRedBtn" type="button" class="btn btn-secondary" onclick="toggleSummaryProductRedFilter()">◆ Rossi sul prodotto</button>
      <button id="printFilteredSummaryBtn" type="button" class="btn btn-primary" onclick="printFilteredSummary()">🖨️ Stampa risultato</button>
    `;
    toolbar.appendChild(controls);
  }

  controls.style.display = "flex";
  const globalBtn = document.getElementById("summaryGlobalRedBtn");
  const productBtn = document.getElementById("summaryProductRedBtn");

  if (globalBtn) {
    globalBtn.className = summaryGlobalRedFilter ? "btn btn-danger" : "btn btn-secondary";
    globalBtn.textContent = summaryGlobalRedFilter ? "✓ ● Solo rossi sul venduto totale" : "● Rossi sul venduto totale";
  }
  if (productBtn) {
    productBtn.className = summaryProductRedFilter ? "btn btn-danger" : "btn btn-secondary";
    productBtn.textContent = summaryProductRedFilter ? "✓ ◆ Solo rossi sul prodotto" : "◆ Rossi sul prodotto";
  }
}

function toggleProductSort() {

  productSortDirection =
    productSortDirection === "az"
      ? "za"
      : "az";
  render();
}
function showHistoricalData(code = null) {

  const r =
    rows.find(x => x.code === code);

  if (!r) return;

 alert(
`PRODOTTO: ${r.name}

INIZIALE: ${fmt(r.iniziale)}

CARICHI: ${fmt(r.carichi)}

DANNI: ${fmt(r.danni)}

LESS SALES: ${fmt(r.lessSales)}

LESS USAGE: ${fmt(r.lessUsage)}

VENDUTO TOTALE: ${fmt(r.venduto)}

ATTESO UTILIZZATO: ${fmt(r.atteso)}

ATTESO HISTORICAL: ${r.historicalPresente ? fmt(r.attesoHistorical) : "non presente"}

ATTESO CALCOLATO: ${fmt(r.attesoCalcolato)}

CONTROLLO: ${r.attesoMismatch ? "⚠ ATTENZIONE - scostamento " + fmt(r.scostamentoAtteso) : "✓ OK - valori coincidenti"}

COSTO UNITARIO: € ${fmtMoney(r.standardCost)}`
);
}
function toggleProductVisibility(code) {
  const key =
    String(currentTab);

 if (!Array.isArray(hiddenProducts[key])) {
  hiddenProducts[key] = [];
}

  const idx =
    hiddenProducts[key].indexOf(code);

  if (idx >= 0) {

    hiddenProducts[key].splice(idx, 1);

  } else {

    hiddenProducts[key].push(code);

  }

  localStorage.setItem(
    "hidden_products",
    JSON.stringify(hiddenProducts)
  );

  render();
}

function render() {
  updateSummaryFilterControls();

  if (currentTab === 'setup') return;
  if (currentTab === 'candy') { renderCandyView(); return; }
  if (currentTab === 'postmix') { renderPostMixView(); return; }
  if (currentTab === 'distributors') { renderDistributorsView(); return; }  
     if (currentTab === 'shrinkage') {
    renderShrinkageView();
    return;
  }
  const q = $("search") ? norm($("search").value) : "";
  let data = rows.filter(x =>
  norm(x.name).includes(q) ||
  norm(x.code).includes(q)
);
if (!showHiddenMode) {

 const hiddenList =
  hiddenProducts[String(currentTab)] || [];

data = data.filter(
  p => !hiddenList.includes(p.code)
);

}
if (
  currentTab === "summary" &&
  (summaryGlobalRedFilter || summaryProductRedFilter)
) {
  const filterAlertCtx = getAlertContext();
  data = data.filter(r => {
    const effettivo = getGlobalRilevato(r.code, r);
    const diff = effettivo - n(r.atteso);
    const diffVal = diff * n(r.standardCost);
    const levels = getProductAlertLevels(r, diffVal, filterAlertCtx);
    if (summaryGlobalRedFilter && levels.globalLevel !== "red") return false;
    if (summaryProductRedFilter && levels.productLevel !== "red") return false;
    return true;
  });
}

if (productSortDirection === "az") {
  data.sort((a,b) =>
    a.name.localeCompare(b.name)
  );
} else {
  data.sort((a,b) =>
    b.name.localeCompare(a.name)
  );
}
  if ($("count")) $("count").textContent = `${data.length} prodotti`;
  const isTotTab = (currentTab === 'summary' || currentTab === 'summary');
  
  if ($("thead")) {
    $("thead").innerHTML = `
      <tr style="position: sticky; top: 0; z-index: 20; background: #212529;">
        <th colspan="2" style="background: #212529; color: white;">PRODOTTO</th>
        <th style="background: #343a40; color: white;">📜 Historical</th>
        <th colspan="2" class="grp-box" style="background: #e3f2fd; color: #0d47a1;">BOX</th>
        <th colspan="2" class="grp-sleeve" style="background: #f3e5f5; color: #4a148c;">SLEEVE</th>
        <th class="grp-sfuso" style="background: #fff9c4; color: #f57f17;">SFUSO</th>
        <th colspan="7" style="background: #212529; color: white;">CONFRONTO GLOBALE (TUTTI I MAGAZZINI)</th>
      </tr>
      <tr style="position: sticky; top: 35px; z-index: 20; background: #343a40; color: white; font-size: 0.8rem;">
        <th
  style="cursor:pointer"
  onclick="toggleProductSort()"
>
  Prodotto ↕
</th>
        <th>U.M.</th>
       <th>
<button
type="button"
onclick="showHistoricalData()"
style="
padding:2px 8px;
cursor:pointer;">
📜
</button>
</th>
        <th class="grp-box">Size</th>
        <th class="grp-box">Q.tà</th>
        <th class="grp-sleeve">Size</th>
        <th class="grp-sleeve">Q.tà</th>
        <th class="grp-sfuso">Q.tà Sfuso</th>
        <th>Atteso</th>
        <th>Rilevato Base</th>
        <th>Da Kit</th>
        <th>Effettivo Totale</th>
        <th>Diff. Totale</th>
        <th>Costo Unit.</th>
        <th>Diff. Valore</th>
      </tr>
    `;
  }
  
  const tbody = $("tbody");
  if (!tbody) return;
  let html = "";
  const alertCtx = getAlertContext();
  
  data.forEach((r) => {
    let boxVal = 0, sleeveVal = 0, sfusoVal = 0;
    
    if (!isTotTab && typeof currentTab === 'number') {
      const c = getCount(currentTab, r.code);
      boxVal = sumArr(c.box);
      sleeveVal = sumArr(c.sleeve);
      sfusoVal = sumArr(c.sfuso);
    } else if (isTotTab) {
      warehouses.forEach((_, widx) => {
        const cwh = getCount(widx, r.code);
        boxVal += sumArr(cwh.box);
        sleeveVal += sumArr(cwh.sleeve);
        sfusoVal += sumArr(cwh.sfuso);
      });
    }

    let kitPart = getKitContributionDetail(r.name, r.code);
    let baseRilevato = (boxVal * (r.boxSize || 0)) + (sleeveVal * (r.sleeveSize || 0)) + sfusoVal;
    
    let effettivo = getGlobalRilevato(r.code, r);
    let diff = effettivo - (r.atteso || 0);
    let diffVal = diff * (r.standardCost || 0);

    let boxHtml = '', sleeveHtml = '', sfusoHtml = '';

    if (isTotTab) {
      boxHtml = fmt(boxVal);
      sleeveHtml = fmt(sleeveVal);
      sfusoHtml = fmt(sfusoVal);
    } else {
      const c = getCount(currentTab, r.code);
      if (!c.box || c.box.length === 0) c.box = [0];
      if (!c.sleeve || c.sleeve.length === 0) c.sleeve = [0];
      if (!c.sfuso || c.sfuso.length === 0) c.sfuso = [0];

      // min-width: 220px forza la colonna ad accogliere esattamente 4 elementi per riga
      const buildCellInputs = (type, arr) => {
        let itemsStr = arr.map((val, idx) => `
          <div style="display:flex; align-items:center; gap:2px;">
<input class="count-input" data-code="${r.code}" data-type="${type}" data-index="${idx}" type="number" value="${val}" style="width:70px; text-align:center; padding:2px; font-size:0.85rem;"                   oninput="modifyCountValue(${currentTab}, '${r.code}', '${type}', ${idx}, this.value)">
            ${arr.length > 1 ? `<button type="button" onclick="removeCountBox(${currentTab}, '${r.code}', '${type}', ${idx})" style="background:transparent; border:none; color:#dc3545; cursor:pointer; font-weight:bold; font-size:0.85rem; padding:0; line-height:1;" title="Rimuovi">×</button>` : ''}
          </div>
        `).join('');

let addBtn = `<button type="button" class="count-add-btn" onclick="addCountBox(${currentTab}, '${r.code}', '${type}')" style="background:transparent; border:1px solid #ced4da; color:#495057; border-radius:3px; padding:1px 6px; cursor:pointer; font-size:0.75rem; height:24px;" title="Aggiungi">+</button>`;
return `<div style="
display:flex;
flex-wrap:wrap;
gap:6px;
align-items:flex-start;
min-width:280px;
">
${itemsStr}
${addBtn}
</div>`;
};
      boxHtml = (r.boxSize && r.boxSize > 0)
  ? buildCellInputs('box', c.box)
  : '<span style="color:#999;">-</span>';

sleeveHtml = (r.sleeveSize && r.sleeveSize > 0)
  ? buildCellInputs('sleeve', c.sleeve)
  : '<span style="color:#999;">-</span>';

sfusoHtml = buildCellInputs('sfuso', c.sfuso);
    }

    html += `
      <tr id="row-${r.code}">
<td>

<button
type="button"
tabindex="-1"
onclick="toggleProductVisibility('${r.code}')"
title="Nascondi prodotto"
style="
margin-bottom:4px;
font-size:11px;
padding:2px 5px;
"
>
${
(hiddenProducts[String(currentTab)] || [])
.includes(r.code)

? "🙈"

: "👁️"
}
</button>

<br>

<b>${esc(r.name)}</b>

<br>

<small style="color:#666">
${esc(r.code)}
</small>

</td>
        <td>${esc(r.uom)}</td>
        <td>
  <button
    type="button"
    tabindex="-1"
    onclick="showHistoricalData('${r.code}')"
    title="Dati Historical">
    📜
  </button>
</td>
        <td class="grp-box">${r.boxSize || '-'}</td>
        <td class="grp-box"
        style="${(!r.boxSize || r.boxSize <= 0) ? 'background:#e9ecef;color:#6c757d;text-align:center;font-weight:bold;' : ''}">
        ${boxHtml}
        </td>
        <td class="grp-sleeve">${r.sleeveSize || '-'}</td>
        <td class="grp-sleeve"
        style="${(!r.sleeveSize || r.sleeveSize <= 0) ? 'background:#e9ecef;color:#6c757d;text-align:center;font-weight:bold;' : ''}">
        ${sleeveHtml}
        </td>
        <td class="grp-sfuso">${sfusoHtml}</td>
        <td><b>${fmt(r.atteso)}</b>${r.attesoMismatch ? `<span title="Atteso Historical: ${fmt(r.attesoHistorical)} | Atteso calcolato: ${fmt(r.attesoCalcolato)} | Scostamento: ${fmt(r.scostamentoAtteso)}" style="display:inline-flex;align-items:center;justify-content:center;margin-left:6px;width:15px;height:15px;border-radius:50%;background:#f9a825;color:#212121;font-size:10px;font-weight:bold;cursor:help;">!</span>` : ''}</td>
        <td class="cell-base-rilevato">${fmt(baseRilevato)}</td>
        <td>${fmt(kitPart)}</td>
        <td class="cell-effettivo"><b>${fmt(effettivo)}</b></td>
        <td class="cell-diff" style="color: ${diff < 0 ? 'red' : 'green'}"><b>${fmt(diff)}</b></td>
        <td>€ ${fmtMoney(r.standardCost)}</td>
        <td class="cell-diffval" style="color: ${diffVal < 0 ? 'red' : 'green'}"><b>€ ${fmtMoney(diffVal)}</b>${isTotTab ? makeProductAlertIcons(r, diffVal, alertCtx) : ''}</td>
      </tr>
    `;
  });
  
tbody.innerHTML = html;

if (window.lastAddedCount) {

  const field = document.querySelector(
    '.count-input[data-code="' +
    window.lastAddedCount.code +
    '"][data-type="' +
    window.lastAddedCount.type +
    '"][data-index="' +
    window.lastAddedCount.index +
    '"]'
  );

  if (field) {

    setTimeout(() => {

      field.focus();
      field.select();

    }, 10);

  }

  window.lastAddedCount = null;

}

if (typeof recalcKPIs === 'function')
  recalcKPIs();
}

function modifyCountValue(widx, code, type, idx, val) {
  if (typeof updateCount === 'function') {
    updateCount(widx, code, type, idx, val);
  } else {
    const c = getCount(widx, code);
    if (c && c[type]) c[type][idx] = parseFloat(val) || 0;
  }
  updateRowLiveCalculations(code);
}

function addCountBox(widx, code, type) {

  const c = getCount(widx, code);

  if (!c[type]) c[type] = [];

  const newIndex = c[type].length;

  window.lastAddedCount = {
    code,
    type,
    index: newIndex
  };

  c[type].push(0);

  if (typeof saveToLocalStorage === 'function')
    saveToLocalStorage();
  else if (typeof save === 'function')
    save();

  markStockModified();
  render();

}
function removeCountBox(widx, code, type, idx) {
  const c = getCount(widx, code);
  if (c && c[type] && c[type].length > 1) {
    c[type].splice(idx, 1);
    if (typeof saveToLocalStorage === 'function') saveToLocalStorage();
    else if (typeof save === 'function') save();
    markStockModified();
  render();
  }
}

function updateRowLiveCalculations(code) {
  const r = rows.find(x => x.code === code);
  if (!r) return;
  
  const isTotTab = (currentTab === 'summary' || currentTab === 'summary');
  let boxVal = 0, sleeveVal = 0, sfusoVal = 0;
  
  if (!isTotTab && typeof currentTab === 'number') {
    const c = getCount(currentTab, r.code);
    boxVal = sumArr(c.box);
    sleeveVal = sumArr(c.sleeve);
    sfusoVal = sumArr(c.sfuso);
  }
  
  let baseRilevato = (boxVal * (r.boxSize || 0)) + (sleeveVal * (r.sleeveSize || 0)) + sfusoVal;
  let effettivo = getGlobalRilevato(r.code, r);
  let diff = effettivo - (r.atteso || 0);
  let diffVal = diff * (r.standardCost || 0);
  
  const rowEl = document.getElementById(`row-${r.code}`);
  if (rowEl) {
    const baseEl = rowEl.querySelector('.cell-base-rilevato');
    const effEl = rowEl.querySelector('.cell-effettivo');
    const diffEl = rowEl.querySelector('.cell-diff');
    const diffValEl = rowEl.querySelector('.cell-diffval');
    
    if (baseEl) baseEl.textContent = fmt(baseRilevato);
    if (effEl) effEl.innerHTML = `<b>${fmt(effettivo)}</b>`;
    if (diffEl) {
      diffEl.innerHTML = `<b>${fmt(diff)}</b>`;
      diffEl.style.color = diff < 0 ? 'red' : 'green';
    }
    if (diffValEl) {
      diffValEl.innerHTML = `<b>€ ${fmtMoney(diffVal)}</b>`;
      diffValEl.style.color = diffVal < 0 ? 'red' : 'green';
    }
  }
  
  if (typeof recalcKPIs === 'function') recalcKPIs();
  if (typeof saveToLocalStorage === 'function') saveToLocalStorage();
}
// Funzioni di supporto per aggiungere o rimuovere righe di conteggio con il tasto +
function addCountRow(widx, code, type) {
  const c = getCount(widx, code);
  if (!c[type]) c[type] = [];
  c[type].push(0);
  if (typeof saveToLocalStorage === 'function') saveToLocalStorage();
  else if (typeof save === 'function') save();
  markStockModified();
  render();
}
function removeCountRow(widx, code, type, idx) {
  const c = getCount(widx, code);
  if (c[type] && c[type].length > 1) {
    c[type].splice(idx, 1);
    if (typeof saveToLocalStorage === 'function') saveToLocalStorage();
    else if (typeof save === 'function') save();
    markStockModified();
  render();
  }
}
function updateCount(whIdx, code, type, fieldIdx, val) {
  const c = getCount(whIdx, code);
  c[type][fieldIdx] = n(val);
  saveCountsToStorage();
  markStockModified();
  syncDistributorsToGlobalStock();
  recalcKPIs();
}
function recalcKPIs() {
  if (!rows || rows.length === 0) return;

  let totaleAtteso = 0;
  let totaleRilevato = 0;
  let totaleDiffValore = 0;

  rows.forEach(r => {
    const atteso = n(r.atteso);
    const rilevato = getGlobalRilevato(r.code, r);

    totaleAtteso += atteso;
    totaleRilevato += rilevato;
    totaleDiffValore += (rilevato - atteso) * n(r.standardCost);
  });

  const diffPezzi = totaleRilevato - totaleAtteso;

  const elAtteso = $("kpiAtteso");
  const elRilevato = $("kpiRilevato");
  const elDiffPezzi = $("kpiDiffPezzi");
  const elDiffValore = $("kpiDiffValore");

  if (elAtteso) elAtteso.textContent = fmt(totaleAtteso);
  if (elRilevato) elRilevato.textContent = fmt(totaleRilevato);
  if (elDiffPezzi) elDiffPezzi.textContent = fmt(diffPezzi);
  if (elDiffValore) {
    const ctx=getAlertContext(), t=getAlertThresholds();
    let icon="";
    if(currentTab==="summary" && totaleDiffValore<0){
      const pct=ctx.soldTotal>0 ? ctx.shortageTotal/ctx.soldTotal*100 : NaN;
      const level=ctx.ready ? getAlertLevel(pct,t.globalGreen,t.globalYellow) : "gray";
      const title=ctx.ready && Number.isFinite(pct) ? `● Ammanco totale € ${fmtMoney(ctx.shortageTotal)} | Venduto totale a costo € ${fmtMoney(ctx.soldTotal)} | Incidenza ${pct.toFixed(2)}%` : "Conteggio o venduto totale non disponibile";
      icon=`<span class="alert-indicators">${makeAlertIcon("circle",pct,level,title)}</span>`;
    }
    elDiffValore.innerHTML = `€ ${fmtMoney(totaleDiffValore)}${icon}`;
  }

  const diffBox = $("kpiDiffBox");
  const valBox = $("kpiValoreBox");

  if (diffBox) {
    diffBox.classList.remove("warning", "success");
    diffBox.classList.add(diffPezzi === 0 ? "success" : "warning");
  }

  if (valBox) {
    valBox.classList.remove("warning", "success");
    valBox.classList.add(totaleDiffValore >= 0 ? "success" : "warning");
  }
}
