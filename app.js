function escapeHTML(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

let assets = JSON.parse(localStorage.getItem("assetGuard_assets")) || [];
let html5QrScanner = null;
let activeCategory = "All";
let activeStatus = "All";
let searchQuery = "";
let currentPage = 1;
let assetsPerPage = 50; // Dynamic client-side layout pagination (default 50 per page!)
let isScannerStarting = false;
let shouldStopScanner = false;
let currentLanguage = localStorage.getItem("assetGuard_lang") || "en";
// Clean up legacy pre-filled parameters from previous sessions
if (localStorage.getItem("assetGuard_cloud_id") === "smm-sandbox") localStorage.removeItem("assetGuard_cloud_id");
if (localStorage.getItem("assetGuard_workspace_id") === "3") localStorage.removeItem("assetGuard_workspace_id");
if (sessionStorage.getItem("assetGuard_email") === "llee_smm@smm.com") sessionStorage.removeItem("assetGuard_email");

let apiConfig = {
  cloudId: localStorage.getItem("assetGuard_cloud_id") || "",
  workspaceId: localStorage.getItem("assetGuard_workspace_id") || "",
  email: sessionStorage.getItem("assetGuard_email") || "",
  token: sessionStorage.getItem("assetGuard_token") || "",
  syncLimit: parseInt(localStorage.getItem("assetGuard_sync_limit")) || 100
};
let atlassianBaseUrl = sessionStorage.getItem("assetGuard_base_url") || "";

// State persistence
function saveState() {
  localStorage.setItem("assetGuard_assets", JSON.stringify(assets));
  localStorage.setItem("assetGuard_lang", currentLanguage);
  
  // Save non-confidential routing IDs persistently to bypass slow auto-resolution hops
  localStorage.setItem("assetGuard_cloud_id", apiConfig.cloudId);
  localStorage.setItem("assetGuard_workspace_id", apiConfig.workspaceId);
  localStorage.setItem("assetGuard_sync_limit", apiConfig.syncLimit);
  
  // Save highly-confidential credentials in temporary session storage
  sessionStorage.setItem("assetGuard_email", apiConfig.email);
  sessionStorage.setItem("assetGuard_token", apiConfig.token);
}

// Native sessionStorage is already automatically wiped by the browser when the tab or browser is closed.
// Keeping sessionStorage intact on page refreshes ensures a smooth user experience!

// Initialize Application
document.addEventListener("DOMContentLoaded", () => {
  // Initialize Data from LocalStorage or use Seeds
  const savedAssets = localStorage.getItem("assetGuard_assets");
  const seeds = window.itAssetSeeds || [];
  
  if (savedAssets) {
    try {
      assets = JSON.parse(savedAssets);
      if (!assets || assets.length === 0) {
        assets = seeds;
        saveState();
      }
    } catch (e) {
      console.error("Failed to parse local storage assets, resetting.", e);
      assets = seeds;
      saveState();
    }
  } else {
    // First time load or storage cleared: use seeds
    assets = seeds;
    saveState();
  }

  // Initial Render
  updateMetrics();
  renderAssetList();
  applyTranslations(currentLanguage);
  setupEventListeners();
});
// Atlassian Connection Status Dashboard and Auto-Resolution Helpers
function isValidUUID(str) {
  if (!str) return false;
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return uuidRegex.test(str.trim());
}

// Parse smart QR codes containing JSON, URL query parameters, Atlassian URLs, pure numbers, or raw ID strings
function parseScannedContent(text) {
  const result = {
    id: "",
    name: "",
    category: "Laptop",
    serial: "",
    location: "",
    condition: "Healthy",
    cpu: "",
    ram: "",
    storage: "",
    os: ""
  };

  const trimmed = text.trim();
  if (!trimmed) return result;

  // 1. Try JSON
  try {
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      const data = JSON.parse(trimmed);
      if (data.id) result.id = String(data.id);
      if (data.name) result.name = String(data.name);
      if (data.category) result.category = String(data.category);
      if (data.serial) result.serial = String(data.serial);
      if (data.serialNumber) result.serial = String(data.serialNumber);
      if (data.location) result.location = String(data.location);
      if (data.condition) result.condition = String(data.condition);
      
      if (data.specs) {
        if (data.specs.cpu) result.cpu = String(data.specs.cpu);
        if (data.specs.ram) result.ram = String(data.specs.ram);
        if (data.specs.storage) result.storage = String(data.specs.storage);
        if (data.specs.os) result.os = String(data.specs.os);
      } else {
        if (data.cpu) result.cpu = String(data.cpu);
        if (data.ram) result.ram = String(data.ram);
        if (data.storage) result.storage = String(data.storage);
        if (data.os) result.os = String(data.os);
      }
      return result;
    }
  } catch (e) {
    console.log("QR parse: Not a JSON string", e);
  }

  // 1.5 Special Atlassian Asset URL Sniffer (Query Parameter Priority)
  if (trimmed.includes(".atlassian.net") && (trimmed.includes("objectId=") || trimmed.includes("selectedObjectId="))) {
    try {
      const urlObj = new URL(trimmed);
      const objId = urlObj.searchParams.get("objectId") || urlObj.searchParams.get("selectedObjectId");
      if (objId && /^[0-9]+$/.test(objId)) {
        result.id = "smm" + objId;
        result.serial = trimmed; // Keep full URL as fallback serial
        return result;
      }
    } catch (e) {
      console.log("QR parse: Atlassian specific query sniffer exception", e);
    }
  }

  // 2. Try URL query parameters
  if (trimmed.includes("=") || trimmed.includes("&")) {
    try {
      let queryStr = trimmed;
      if (trimmed.includes("?")) {
        queryStr = trimmed.split("?")[1];
      }
      const params = new URLSearchParams(queryStr);
      
      let foundParams = false;
      if (params.has("id")) { result.id = params.get("id"); foundParams = true; }
      if (params.has("name")) { result.name = params.get("name"); foundParams = true; }
      if (params.has("category")) { result.category = params.get("category"); foundParams = true; }
      if (params.has("serial")) { result.serial = params.get("serial"); foundParams = true; }
      if (params.has("serialNumber")) { result.serial = params.get("serialNumber"); foundParams = true; }
      if (params.has("location")) { result.location = params.get("location"); foundParams = true; }
      if (params.has("condition")) { result.condition = params.get("condition"); foundParams = true; }
      if (params.has("cpu")) { result.cpu = params.get("cpu"); foundParams = true; }
      if (params.has("ram")) { result.ram = params.get("ram"); foundParams = true; }
      if (params.has("storage")) { result.storage = params.get("storage"); foundParams = true; }
      if (params.has("os")) { result.os = params.get("os"); foundParams = true; }
      
      if (foundParams) {
        return result;
      }
    } catch (e) {
      console.log("QR parse: Not query parameters", e);
    }
  }

  // 3. Try to sniff if the text is an Atlassian Assets or generic URL containing a numeric ID
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.includes(".atlassian.net") || trimmed.includes("/assets/") || trimmed.includes("/object/")) {
    try {
      // Match patterns like /object/1234, /objects/1234, /assets/1234, /asset/1234 or a trailing /1234
      const objectMatch = trimmed.match(/\/object(?:s)?\/([0-9]+)/i);
      const assetsMatch = trimmed.match(/\/asset(?:s)?\/([0-9]+)/i);
      const trailingMatch = trimmed.match(/\/([0-9]+)(?:[?#]|$)/);

      let numericId = "";
      if (objectMatch) {
        numericId = objectMatch[1];
      } else if (assetsMatch) {
        numericId = assetsMatch[1];
      } else if (trailingMatch) {
        numericId = trailingMatch[1];
      }

      if (numericId) {
        result.id = "smm" + numericId;
        result.serial = trimmed; // Keep full URL as fallback serial
        return result;
      }
    } catch (e) {
      console.log("QR parse: Atlassian ID sniffer exception", e);
    }
  }

  // 4. Try to parse if it is a pure numeric ID (the digits next to the QR code, e.g. "1024" or "0421")
  if (/^[0-9]+$/.test(trimmed) && trimmed.length > 0) {
    result.id = "smm" + trimmed;
    result.serial = trimmed;
    return result;
  }

  // 5. Try to parse "M" prefixed tags (e.g. "M2379" -> "smm2379")
  if (trimmed.toLowerCase().startsWith("m") && /^[0-9]+$/.test(trimmed.substring(1))) {
    result.id = "smm" + trimmed.substring(1);
    result.serial = trimmed;
    return result;
  }

  // 6. Generic plain barcode/raw ID fallback
  result.id = trimmed;
  if (trimmed.length > 5) {
    result.serial = trimmed;
  }
  return result;
}

// Prefills the Add Asset form inputs with a parsed content object
function prefillAddAssetForm(parsed) {
  let normalizedId = parsed.id.trim().toUpperCase();
  if (normalizedId.startsWith("M") && normalizedId.length > 2) {
    normalizedId = "SMM" + normalizedId.substring(1);
  }

  document.getElementById("add-id").value = normalizedId;
  document.getElementById("add-name").value = parsed.name || "";
  document.getElementById("add-category").value = parsed.category || "Laptop";
  document.getElementById("add-serial").value = parsed.serial || "";
  document.getElementById("add-location").value = parsed.location || "";
  document.getElementById("add-condition").value = parsed.condition || "Healthy";
  document.getElementById("add-spec-cpu").value = parsed.cpu || "";
  document.getElementById("add-spec-ram").value = parsed.ram || "";
  document.getElementById("add-spec-storage").value = parsed.storage || "";
  document.getElementById("add-spec-os").value = parsed.os || "";
}

function updateConnectionUI(status, detailsMsg = "") {
  const card = document.getElementById("connection-status-card");
  const badge = document.getElementById("connection-status-badge");
  const details = document.getElementById("connection-status-details");

  if (!card || !badge || !details) return;

  // Clear previous state classes
  card.className = "connection-status-card " + status;
  badge.className = "connection-badge status-" + status;

  // Set translation/text
  badge.textContent = t("conn_status_" + status);

  // Persistence of connection state
  if (status !== "syncing") {
    localStorage.setItem("assetGuard_last_sync_status", status);
    if (status === "connected") {
      const timeStr = new Date().toLocaleString();
      localStorage.setItem("assetGuard_last_sync_time", timeStr);
      localStorage.setItem("assetGuard_last_sync_error", "");
    } else if (status === "error") {
      localStorage.setItem("assetGuard_last_sync_error", detailsMsg);
    }
  }

  // Set details content
  if (status === "unconfigured") {
    details.innerHTML = `<span>${t("conn_status_details_unconfigured")}</span>`;
  } else if (status === "ready") {
    details.innerHTML = `<span>${t("conn_status_details_ready")}</span>`;
  } else if (status === "syncing") {
    details.innerHTML = `<span style="display: flex; align-items: center; gap: 8px;"><i class="fa-solid fa-spinner fa-spin"></i> ${detailsMsg || t("sync_loading")}</span>`;
  } else if (status === "connected") {
    const count = localStorage.getItem("assetGuard_last_sync_count") || "0";
    const time = localStorage.getItem("assetGuard_last_sync_time") || new Date().toLocaleString();
    details.innerHTML = `<span>${t("conn_status_details_connected", { time, count })}</span>`;
  } else if (status === "error") {
    const isFailedToFetch = detailsMsg.toLowerCase().includes("failed to fetch");
    if (isFailedToFetch) {
      details.innerHTML = `
        <span style="color: var(--status-error); font-weight: 600; display: flex; align-items: center; gap: 6px;"><i class="fa-solid fa-triangle-exclamation"></i> Browser CORS Block Detected</span>
        <p style="margin-top: 4px; font-size: 12px; color: var(--text-secondary);">
          Atlassian Cloud APIs restrict web browsers from making direct requests from external origins (CORS security).
        </p>
        
        <div style="margin-top: 12px; background: var(--bg-body); border: 1px solid var(--border-color); border-radius: 6px; padding: 12px; display: flex; flex-direction: column; gap: 10px;">
          <div style="font-weight: 600; font-size: 12px; color: var(--text-primary); border-bottom: 1px solid var(--border-color); padding-bottom: 4px; display: flex; align-items: center; gap: 6px;">
            <i class="fa-solid fa-lightbulb" style="color: #FFC400;"></i> How to bypass this:
          </div>
          
          <div style="font-size: 11.5px; line-height: 1.4; color: var(--text-secondary);">
            <strong style="color: var(--text-primary);">Option A (Easiest - 10 seconds):</strong> Install a CORS Bypass browser extension:
            <ul style="margin: 6px 0 0 16px; padding: 0; list-style-type: disc;">
              <li>Search & install the extension: <strong>"Allow CORS: Access-Control-Allow-Origin"</strong> for Chrome/Firefox/Edge.</li>
              <li>Turn the extension <strong>ON</strong> (extension icon turns green).</li>
              <li>Click <strong>Sync from Atlassian</strong> again!</li>
            </ul>
          </div>
          
          <div style="font-size: 11.5px; line-height: 1.4; color: var(--text-secondary); border-top: 1px solid var(--border-color); padding-top: 8px;">
            <strong style="color: var(--text-primary);">Option B (Manual Inputs):</strong> Find your real UUIDs manually to bypass auto-resolution:
            <ol style="margin: 6px 0 0 16px; padding: 0; list-style-type: decimal;">
              <li>Open your Jira Assets web page in your browser.</li>
              <li>Press <strong>F12</strong> (Developer Tools), go to the <strong>Network</strong> tab.</li>
              <li>Search for <strong>"aql"</strong> or <strong>"workspace"</strong>, and click any completed request.</li>
              <li>Copy the UUIDs from the request URL:
                <ul style="margin-top: 2px; padding-left: 12px; list-style-type: circle;">
                  <li><strong>Workspace ID</strong> is the long UUID after <code style="font-family: monospace; color: var(--accent-blue);">/workspace/</code></li>
                  <li><strong>Cloud ID</strong> is the long UUID after <code style="font-family: monospace; color: var(--accent-blue);">/ex/jira/</code></li>
                </ul>
              </li>
              <li>Enter those UUIDs directly into the fields below to bypass auto-resolution!</li>
            </ol>
          </div>
        </div>
        
        <div class="error-details-block" style="margin-top: 10px;">Original System Error: ${escapeHTML(detailsMsg)}</div>
      `;
    } else {
      details.innerHTML = `
        <span>${t("conn_status_details_error")}</span>
        <div class="error-details-block">${escapeHTML(detailsMsg)}</div>
      `;
    }
  }
}

// Atlassian connection functions completely removed. Sandbox mode is 100% offline!

// Offline Local CSV & JSON Import Engines (Sandbox Mode)
function handleLocalFileImport(file) {
  const reader = new FileReader();
  const isJson = file.name.endsWith(".json");
  
  reader.onload = (e) => {
    const content = e.target.result;
    if (isJson) {
      try {
        const parsed = JSON.parse(content);
        if (Array.isArray(parsed)) {
          assets = parsed;
          saveState();
          renderAssetList(true);
          showToast(`Successfully restored ${parsed.length} assets from JSON backup!`, "success");
          closeModal("settings-modal");
        } else {
          showToast("JSON file is not a valid list of assets!", "error");
        }
      } catch (err) {
        showToast("Failed to parse JSON backup file!", "error");
      }
    } else {
      parseAndImportRawText(content);
    }
  };
  reader.readAsText(file);
}

function parseAndImportRawText(text) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line.length > 0);
  if (lines.length < 2) {
    showToast("Not enough rows to parse! First row must contain column headers.", "error");
    return;
  }

  // Auto-detect column separator: comma, tab, or semicolon
  let sep = ",";
  const firstLine = lines[0];
  if (firstLine.includes("\t")) sep = "\t";
  else if (firstLine.includes(";")) sep = ";";

  // Helper to parse CSV fields, respecting quotes
  const parseCSVLine = (line, separator) => {
    const result = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === separator && !inQuotes) {
        result.push(current.trim());
        current = "";
      } else {
        current += char;
      }
    }
    result.push(current.trim());
    return result;
  };

  const headers = parseCSVLine(lines[0], sep).map(h => h.toLowerCase());
  
  // Smart-mapping column indices
  let colId = headers.findIndex(h => h.includes("id") || h.includes("serial") || h.includes("key") || h.includes("tag") || h.includes("sku") || h.includes("code"));
  let colName = headers.findIndex(h => h.includes("name") || h.includes("title") || h.includes("label") || h.includes("model") || h.includes("asset"));
  let colCategory = headers.findIndex(h => h.includes("category") || h.includes("type") || h.includes("group"));
  let colStatus = headers.findIndex(h => h.includes("status") || h.includes("state") || h.includes("stage"));
  let colOwner = headers.findIndex(h => h.includes("owner") || h.includes("user") || h.includes("assigned") || h.includes("holder"));
  let colCondition = headers.findIndex(h => h.includes("condition") || h.includes("health") || h.includes("wear"));

  // Fallbacks if columns are not found
  if (colId === -1) colId = 0;
  if (colName === -1) colName = colId === 1 ? 0 : 1;

  let importedCount = 0;
  let updatedCount = 0;
  const newAssets = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCSVLine(lines[i], sep);
    if (cols.length === 0 || !cols[colId]) continue;

    const id = cols[colId].replace(/['"]/g, "").trim();
    if (!id) continue;

    const name = colName !== -1 && cols[colName] ? cols[colName].replace(/['"]/g, "").trim() : "Unnamed Asset";
    const category = colCategory !== -1 && cols[colCategory] ? cols[colCategory].replace(/['"]/g, "").trim() : "Local Category";
    const status = colStatus !== -1 && cols[colStatus] ? cols[colStatus].replace(/['"]/g, "").trim() : "In Stock";
    const owner = colOwner !== -1 && cols[colOwner] ? cols[colOwner].replace(/['"]/g, "").trim() : "";
    const condition = colCondition !== -1 && cols[colCondition] ? cols[colCondition].replace(/['"]/g, "").trim() : "Good";

    newAssets.push({
      id: id,
      name: name,
      category: category,
      status: status,
      owner: owner,
      condition: condition,
      history: [{
        date: new Date().toLocaleDateString(),
        action: "Imported locally from Data Hub",
        by: "Data Hub",
        details: "File/Bulk Import action completed successfully"
      }]
    });
  }

  if (newAssets.length > 0) {
    newAssets.forEach(newA => {
      const index = assets.findIndex(a => a.id.toLowerCase() === newA.id.toLowerCase());
      if (index !== -1) {
        assets[index] = newA; // Overwrite
        updatedCount++;
      } else {
        assets.push(newA); // Append
        importedCount++;
      }
    });
    saveState();
    renderAssetList(true);
    showToast(`Data Hub: Imported ${importedCount} new assets, updated ${updatedCount} existing assets!`, "success");
    closeModal("settings-modal");
  } else {
    showToast("No valid rows could be imported!", "error");
  }
}

// Local Offline Database Mode Active

// Translation Helper
function t(key, params = {}) {
  const dict = translations[currentLanguage] || translations["en"];
  let text = dict[key] || translations["en"][key] || key;
  
  // Replace parameters like {name} with values from params object
  for (const [pKey, pVal] of Object.entries(params)) {
    // If the param value itself is a translation key, translate it
    const translatedVal = dict[pVal] || translations["en"][pVal] || pVal;
    text = text.replace(new RegExp(`\\{${pKey}\\}`, 'g'), translatedVal);
  }
  
  return text;
}

// Apply translations to the whole UI
function applyTranslations(lang) {
  currentLanguage = lang;
  
  // Update UI Elements with data-i18n
  document.querySelectorAll("[data-i18n]").forEach(el => {
    const key = el.getAttribute("data-i18n");
    el.textContent = t(key);
  });
  
  // Update placeholders
  document.querySelectorAll("[data-i18n-placeholder]").forEach(el => {
    const key = el.getAttribute("data-i18n-placeholder");
    el.placeholder = t(key);
  });

  // Refresh dynamic content
  updateMetrics();
  renderAssetList();
}

// Audio Synthesizer Beep
function playBeep() {
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    
    oscillator.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(1000, audioCtx.currentTime); 
    gainNode.gain.setValueAtTime(0.15, audioCtx.currentTime); 
    
    oscillator.start();
    oscillator.stop(audioCtx.currentTime + 0.12); 
  } catch (e) {
    console.warn("Audio Context sound failed (permissions may be blocked):", e);
  }
}

// Toast System
function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;

  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  
  let icon = '<i class="fa-solid fa-circle-info"></i>';
  if (type === "success") icon = '<i class="fa-solid fa-circle-check"></i>';
  if (type === "error") icon = '<i class="fa-solid fa-circle-xmark"></i>';
  
  toast.innerHTML = `${icon} <span>${message}</span>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.animation = "toast-in 0.3s cubic-bezier(0.16, 1, 0.3, 1) reverse forwards";
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

// Metrics Panel Updater
function updateMetrics() {
  const totalCount = assets.length;
  const openCount = assets.filter(a => a.status === "Open").length;
  const ownedCount = assets.filter(a => a.status === "Owned").length;
  const brokenCount = assets.filter(a => a.status === "Not Working").length;

  document.getElementById("metric-total").textContent = totalCount;
  document.getElementById("metric-open").textContent = openCount;
  document.getElementById("metric-owned").textContent = ownedCount;
  document.getElementById("metric-broken").textContent = brokenCount;
}

// Render Asset Catalog List
function renderAssetList(resetPage = false) {
  if (resetPage) currentPage = 1;

  const grid = document.getElementById("asset-list-grid");
  if (!grid) return;
  grid.innerHTML = "";

  const terms = searchQuery.toLowerCase().trim().split(/\s+/).filter(t => t.length > 0);

  const filtered = assets.filter(asset => {
    let categoryMatch = (activeCategory === "All") || (activeCategory === asset.category);
    let statusMatch = (activeStatus === "All") || (activeStatus === asset.status);

    const searchMatch = terms.every(term => {
      return (asset.id || "").toLowerCase().includes(term) ||
             (asset.name || "").toLowerCase().includes(term) ||
             (asset.owner || "").toLowerCase().includes(term) ||
             (asset.category || "").toLowerCase().includes(term) ||
             (asset.condition || "").toLowerCase().includes(term);
    });

    return categoryMatch && statusMatch && searchMatch;
  });

  const totalPages = Math.ceil(filtered.length / assetsPerPage);
  if (currentPage > totalPages) currentPage = Math.max(1, totalPages);

  const startNum = filtered.length === 0 ? 0 : (currentPage - 1) * assetsPerPage + 1;
  const endNum = Math.min(currentPage * assetsPerPage, filtered.length);

  const counterEl = document.getElementById("results-counter");
  if (counterEl) {
    counterEl.textContent = `Showing ${startNum} - ${endNum} of ${filtered.length} assets (Total: ${assets.length})`;
  }

  // Manage client-side pagination buttons state & visibility
  const paginationControls = document.getElementById("pagination-controls");
  const pageIndicator = document.getElementById("page-indicator");
  const prevBtn = document.getElementById("prev-page-btn");
  const nextBtn = document.getElementById("next-page-btn");
  
  if (paginationControls && pageIndicator && prevBtn && nextBtn) {
    if (filtered.length > assetsPerPage) {
      paginationControls.style.display = "flex";
      pageIndicator.textContent = `Page ${currentPage} of ${totalPages}`;
      prevBtn.disabled = (currentPage === 1);
      nextBtn.disabled = (currentPage === totalPages);
    } else {
      paginationControls.style.display = "none";
    }
  }

  const emptyState = document.getElementById("empty-state");
  if (filtered.length === 0) {
    if (emptyState) emptyState.style.display = "block";
    grid.style.display = "none";
    return;
  } else {
    if (emptyState) emptyState.style.display = "none";
    grid.style.display = "grid";
  }

  // Slice results to render only the 50 assets for the current page
  const pageAssets = filtered.slice((currentPage - 1) * assetsPerPage, currentPage * assetsPerPage);

  pageAssets.forEach((asset, index) => {
    const card = document.createElement("div");
    card.className = "asset-card";
    card.style.animationDelay = `${index * 0.05}s`;
    
    let statusClass = asset.status.toLowerCase().replace(" ", "-");
    let statusKey = `status_${asset.status.toLowerCase().replace(" ", "_")}`;

    // Category Icons Map
    let categoryIcon = "fa-laptop";
    const cat = asset.category.toLowerCase().replace(/[-\s]+/g, "_");
    
    const iconMap = {
      laptop: "fa-laptop",
      tablet: "fa-tablet-screen-button",
      phone: "fa-mobile-screen-button",
      monitor: "fa-desktop",
      computer: "fa-desktop",
      projector: "fa-video",
      digital_signage: "fa-tv",
      printer: "fa-print",
      charger: "fa-plug",
      av_cart: "fa-truck-ramp-box",
      mixing_console: "fa-sliders",
      microphone: "fa-microphone",
      receiver: "fa-radio",
      laptop_storage_cart: "fa-cart-shopping",
      scanner: "fa-print",
      video_conferencing_kit: "fa-chalkboard-user",
      jamboard: "fa-chalkboard",
      speakermic: "fa-volume-high",
      drive_external: "fa-hard-drive",
      camera: "fa-camera",
      projection_screen: "fa-display",
      sensor: "fa-microchip",
      speaker: "fa-volume-up",
      mobile_hotspot: "fa-wifi",
      transducer: "fa-wave-square",
      ups: "fa-battery-three-quarters",
      time_clock: "fa-clock",
      pos_devices: "fa-credit-card",
      security_key: "fa-key",
      operating_system: "fa-window-maximize",
      software: "fa-floppy-disk",
      other: "fa-box-archive"
    };

    if (iconMap[cat]) {
      categoryIcon = iconMap[cat];
    } else if (cat.includes("drive")) {
      categoryIcon = "fa-hard-drive";
    } else if (cat.includes("projection")) {
      categoryIcon = "fa-display";
    } else if (cat.includes("hotspot")) {
      categoryIcon = "fa-wifi";
    }

    card.innerHTML = `
      <div class="asset-card-header">
        <span class="asset-id-tag">${escapeHTML(asset.id)}</span>
        <span class="status-badge ${statusClass}">${t(statusKey)}</span>
      </div>
      <h3 class="asset-title">${escapeHTML(asset.name)}</h3>
      <div class="asset-meta">
        <div class="meta-item">
          <i class="fa-solid ${categoryIcon}"></i>
          <span>${t(asset.category.toLowerCase().replace(/[-\s]+/g, "_"))}</span>
        </div>
        <div class="meta-item">
          <i class="fa-solid fa-user"></i>
          <span>${asset.owner ? escapeHTML(asset.owner) : "---"}</span>
        </div>
      </div>
    `;
    
    card.onclick = () => openDetailsModal(asset.id);
    grid.appendChild(card);
  });
}

// User Profile & Directory Logic
function openPeopleDirectory() {
  renderPeopleList();
  openModal("people-directory-modal");
}

function renderPeopleList() {
  const peopleList = document.getElementById("people-list");
  const searchInput = document.getElementById("people-search-input");
  const filter = searchInput ? searchInput.value.toLowerCase().trim() : "";
  
  peopleList.innerHTML = "";
  
  // Find all unique owners
  const ownersSet = new Set();
  assets.forEach(a => {
    if (a.owner) ownersSet.add(a.owner);
  });
  
  const owners = Array.from(ownersSet).filter(owner => 
    !filter || owner.toLowerCase().includes(filter)
  ).sort();
  
  if (owners.length === 0) {
    peopleList.innerHTML = `<div style="text-align: center; color: var(--text-muted); padding: 20px;">${t("no_assets_owned")}</div>`;
  } else {
    owners.forEach(owner => {
      const userAssets = assets.filter(a => a.owner === owner);
      const btn = document.createElement("button");
      btn.className = "btn btn-secondary";
      btn.style.justifyContent = "space-between";
      btn.innerHTML = `
        <div style="display: flex; align-items: center; gap: 12px;">
          <i class="fa-solid fa-user-circle" style="font-size: 18px; color: var(--accent-purple);"></i>
          <span>${escapeHTML(owner)}</span>
        </div>
        <span class="status-badge owned" style="font-size: 10px;">${userAssets.length}</span>
      `;
      btn.onclick = () => {
        closeModal("people-directory-modal");
        openUserProfile(owner);
      };
      peopleList.appendChild(btn);
    });
  }
}

function openUserProfile(userName) {
  const userAssets = assets.filter(a => a.owner === userName);
  
  document.getElementById("user-profile-name").textContent = userName;
  document.getElementById("user-profile-stats").textContent = `${userAssets.length} Assets Owned`;
  
  const container = document.getElementById("user-assets-list");
  container.innerHTML = "";
  
  userAssets.forEach(asset => {
    const item = document.createElement("div");
    item.className = "user-asset-item";
    item.innerHTML = `
      <div class="user-asset-info">
        <span class="user-asset-tag">${escapeHTML(asset.id)}</span>
        <span class="user-asset-model">${escapeHTML(asset.name)}</span>
        <span class="user-asset-category">${t(asset.category.toLowerCase())}</span>
      </div>
      <button class="btn btn-secondary btn-sm" style="min-height: 36px; padding: 0 12px; font-size: 12px;">
        ${t("view_details")}
      </button>
    `;
    item.querySelector("button").onclick = () => {
      closeModal("user-profile-modal");
      openDetailsModal(asset.id);
    };
    container.appendChild(item);
  });
  
  // Set up Bulk Return button
  const bulkBtn = document.getElementById("bulk-return-btn");
  bulkBtn.onclick = () => {
    if (confirm(t("confirm_bulk_return", { count: userAssets.length, user: userName }))) {
      bulkReturnAssets(userName);
    }
  };
  
  openModal("user-profile-modal");
}

function bulkReturnAssets(userName) {
  const userAssets = assets.filter(a => a.owner === userName);
  const timestamp = new Date().toISOString();
  
  userAssets.forEach(asset => {
    // Log distinct history event
    asset.history.push({
      timestamp,
      typeKey: "history_type_checkin",
      descKey: "history_checked_in",
      params: { 
        owner: userName, 
        condition: asset.condition,
        note: "Bulk return" 
      }
    });
    
    // Update state
    asset.status = "Open";
    asset.owner = "";
  });
  
  saveState();
  updateMetrics();
  renderAssetList();
  closeModal("user-profile-modal");
  showToast(t("notif_saved"), "success");
}

// Helper to resolve Atlassian Direct Object URL
function getAtlassianObjectUrl(objectId) {
  let sub = localStorage.getItem("assetGuard_subdomain") || "";
  if (!sub && apiConfig.cloudId && !apiConfig.cloudId.includes("-")) {
    sub = apiConfig.cloudId;
  }
  if (!sub) {
    sub = "smm-sandbox"; // Standard project fallback
  }
  return `https://${sub}.atlassian.net/jira/assets/object/${objectId}`;
}

// Open Detail/Action Modal
function openDetailsModal(assetId, defaultTab = "overview") {
  const asset = assets.find(a => (a.id || "").toLowerCase() === assetId.toLowerCase());
  if (!asset) {
    showToast(t("notif_not_found"), "error");
    return;
  }

  // Set Title
  document.getElementById("details-modal-title").textContent = asset.id;

  // Atlassian Link Setup
  const jiraLinkContainer = document.getElementById("view-jira-link-container");
  const jiraLink = document.getElementById("view-jira-link");
  if (jiraLinkContainer && jiraLink) {
    if (asset.atlassianObjectId) {
      jiraLink.href = getAtlassianObjectUrl(asset.atlassianObjectId);
      jiraLinkContainer.style.display = "block";
    } else {
      jiraLinkContainer.style.display = "none";
    }
  }

  // Overview Tab Fields
  document.getElementById("view-name").textContent = asset.name;
  document.getElementById("view-category").textContent = t(asset.category.toLowerCase().replace(/[-\s]+/g, "_"));
  document.getElementById("view-serial").textContent = asset.serialNumber || "--";
  document.getElementById("view-location").textContent = asset.location || "--";
  document.getElementById("view-condition").textContent = asset.condition;

  // Status badge setup
  const statusBadge = document.getElementById("view-status-badge");
  const statusSlug = asset.status.toLowerCase().replace(" ", "-");
  statusBadge.className = `status-badge ${statusSlug}`;
  statusBadge.textContent = t(`status_${asset.status.toLowerCase().replace(" ", "_")}`);
  
  // Owner setup
  const ownerText = document.getElementById("view-owner-text");
  if (asset.status === "Owned") {
    ownerText.textContent = `${t("owner")}: ${asset.owner}`;
  } else if (asset.status === "Open") {
    ownerText.textContent = t("status_open");
  } else {
    ownerText.textContent = `${t("owner")}: ${asset.owner || "---"} (${t("status_not_working")})`;
  }

  // Populate Specs List
  const specsList = document.getElementById("view-specs-list");
  specsList.innerHTML = "";
  if (asset.specs && Object.keys(asset.specs).length > 0) {
    for (const [key, value] of Object.entries(asset.specs)) {
      const formattedKey = key.charAt(0).toUpperCase() + key.slice(1);
      const div = document.createElement("div");
      div.className = "spec-item";
      div.innerHTML = `<span class="spec-key">${escapeHTML(formattedKey)}</span><span class="spec-val">${escapeHTML(value)}</span>`;
      specsList.appendChild(div);
    }
  } else {
    specsList.innerHTML = `<span style="color: var(--text-muted); font-size:12px;">---</span>`;
  }
  
  // Acquisition Date
  if (asset.acquisitionDate) {
    const acqDiv = document.createElement("div");
    acqDiv.className = "spec-item";
    acqDiv.innerHTML = `<span class="spec-key">${t("acquisition_date")}</span><span class="spec-val">${escapeHTML(asset.acquisitionDate)}</span>`;
    specsList.appendChild(acqDiv);
  }

  // Tab Content 2 (Edit Form) setup
  document.getElementById("edit-asset-id").value = asset.id;
  document.getElementById("edit-status").value = asset.status;
  document.getElementById("edit-owner").value = asset.owner;
  document.getElementById("edit-location").value = asset.location;
  
  // Reset error displays
  document.getElementById("error-edit-owner").classList.remove("active");
  document.getElementById("error-edit-issue").classList.remove("active");

  const condNormal = document.getElementById("edit-condition-normal");
  const condNotWorking = document.getElementById("edit-condition-notworking");
  
  if (asset.status === "Not Working") {
    condNotWorking.value = asset.condition;
    condNormal.value = "";
  } else {
    condNormal.value = asset.condition;
    condNotWorking.value = "";
  }

  toggleEditStatusFields(asset.status);

  // Tab Content 3 (History Timeline)
  renderHistoryTimeline(asset.history, "view-history-timeline");

  // Tab Content 4 (QR Code Generator)
  generateQRTag(asset.id);

  // Reset tab focus to parameterized defaultTab
  switchDetailTab(defaultTab);

  // Show Modal
  openModal("details-modal");
}

// Enforce Form UI adjustments based on status
function toggleEditStatusFields(status) {
  const ownerGroup = document.getElementById("edit-owner-group");
  const issueGroup = document.getElementById("edit-issue-group");
  const normalGroup = document.getElementById("edit-condition-normal-group");

  if (status === "Owned") {
    ownerGroup.style.display = "block";
    issueGroup.style.display = "none";
    normalGroup.style.display = "block";
  } else if (status === "Not Working") {
    ownerGroup.style.display = "block";
    issueGroup.style.display = "block";
    normalGroup.style.display = "none";
  } else {
    ownerGroup.style.display = "none";
    issueGroup.style.display = "none";
    normalGroup.style.display = "block";
  }
}

// Render History Timeline (Generic with Year Headers)
function renderHistoryTimeline(historyList, containerId = "detail-history-timeline", showAssetInfo = false) {
  const container = document.getElementById(containerId);
  container.innerHTML = "";

  if (!historyList || historyList.length === 0) {
    container.innerHTML = `<div style="color: var(--text-muted); font-size:13px; text-align:center;">---</div>`;
    return;
  }

  const sorted = [...historyList].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  
  let lastYear = null;

  sorted.forEach(item => {
    const date = new Date(item.timestamp);
    const year = date.getFullYear();
    
    // Insert Year Header if year changed
    if (year !== lastYear) {
      const yearHeader = document.createElement("div");
      yearHeader.className = "timeline-year-header";
      yearHeader.textContent = year;
      container.appendChild(yearHeader);
      lastYear = year;
    }

    const div = document.createElement("div");
    
    // Determine icon and color based on type
    let icon = "•";
    let typeClass = "event";
    
    if (item.typeKey) {
      if (item.typeKey === "history_type_checkout") {
        icon = "📤";
        typeClass = "checkout";
      } else if (item.typeKey === "history_type_checkin") {
        icon = "📥";
        typeClass = "checkin";
      } else if (item.typeKey === "history_type_transfer") {
        icon = "🔄";
        typeClass = "transfer";
      } else if (item.typeKey === "history_type_created") {
        icon = "✨";
        typeClass = "created";
      } else if (item.typeKey === "history_type_status") {
        icon = "⚙️";
        typeClass = "status-change";
      }
    }
    
    div.className = `timeline-item ${typeClass}`;
    
    // Localized Date formatting
    const dateStr = date.toLocaleString(currentLanguage, { 
      weekday: 'short',
      month: 'short', 
      day: 'numeric', 
      hour: '2-digit', 
      minute: '2-digit' 
    });

    // Handle structured vs legacy history
    const description = item.descKey ? t(item.descKey, item.params || {}) : item.description;
    const typeTitle = item.typeKey ? t(item.typeKey) : (item.type || "Event");
    
    const assetContext = showAssetInfo ? `<div class="timeline-asset-id"><strong>[${escapeHTML(item.assetId)}]</strong> ${escapeHTML(item.assetName)}</div>` : "";

    div.innerHTML = `
      <div class="timeline-time">${dateStr}</div>
      <div class="timeline-title">${icon} ${escapeHTML(typeTitle)}</div>
      ${assetContext}
      <div class="timeline-desc">${escapeHTML(description)}</div>
    `;
    container.appendChild(div);
  });
}

// Global History Aggregation & Rendering
function renderGlobalHistory() {
  const categoryFilter = document.getElementById("global-history-category-filter").value;
  const yearFilter = document.getElementById("global-history-year-filter").value;
  const searchQuery = document.getElementById("global-history-search").value.toLowerCase().trim();

  // Aggregate and Enrich
  let globalEntries = [];
  assets.forEach(asset => {
    // Category filter
    if (categoryFilter !== "All" && asset.category !== categoryFilter) return;

    asset.history.forEach(entry => {
      const year = new Date(entry.timestamp).getFullYear().toString();
      
      // Year filter
      if (yearFilter !== "All" && year !== yearFilter) return;

      globalEntries.push({
        ...entry,
        assetId: asset.id,
        assetName: asset.name,
        assetCategory: asset.category
      });
    });
  });

  // Search filter
  if (searchQuery) {
    globalEntries = globalEntries.filter(entry => {
      const desc = entry.descKey ? t(entry.descKey, entry.params || {}).toLowerCase() : (entry.description || "").toLowerCase();
      return entry.assetId.toLowerCase().includes(searchQuery) || 
             entry.assetName.toLowerCase().includes(searchQuery) ||
             desc.includes(searchQuery);
    });
  }

  // Sort by timestamp
  globalEntries.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

  // Cap at 100 entries for performance
  const displayEntries = globalEntries.slice(0, 100);

  renderHistoryTimeline(displayEntries, "global-history-timeline", true);
}

// Dynamically populate year filter based on data
function populateYearFilter() {
  const yearSet = new Set();
  assets.forEach(asset => {
    asset.history.forEach(entry => {
      const year = new Date(entry.timestamp).getFullYear();
      if (year) yearSet.add(year);
    });
  });

  const filter = document.getElementById("global-history-year-filter");
  if (!filter) return;

  const currentVal = filter.value;
  filter.innerHTML = `<option value="All" data-i18n="all_years">${t("all_years")}</option>`;
  
  Array.from(yearSet).sort((a, b) => b - a).forEach(year => {
    const option = document.createElement("option");
    option.value = year.toString();
    option.textContent = year.toString();
    filter.appendChild(option);
  });

  filter.value = currentVal || "All";
}

// Generate QR Code dynamically
function generateQRTag(assetId) {
  const container = document.getElementById("asset-qr-code-container");
  container.innerHTML = "";
  
  try {
    new QRCode(container, {
      text: assetId,
      width: 160,
      height: 160,
      colorDark: "#0c111d",
      colorLight: "#ffffff",
      correctLevel: QRCode.CorrectLevel.H
    });
  } catch (e) {
    console.error("QR Code generation failed", e);
    container.innerHTML = `<span style="color: var(--status-error);">Error</span>`;
  }
}

// Switch detail panel tabs
function switchDetailTab(tabId) {
  document.querySelectorAll(".detail-tab").forEach(tab => {
    tab.classList.toggle("active", tab.getAttribute("data-tab") === tabId);
  });

  document.querySelectorAll(".detail-pane").forEach(pane => {
    pane.classList.toggle("active", pane.id === `detail-pane-${tabId}`);
  });
}
// Setup Event Listeners
function setupEventListeners() {
  // Export Data
  on("export-data-btn", "click", () => {
    const dataStr = JSON.stringify(assets, null, 2);
    const blob = new Blob([dataStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `asset_backup_${new Date().toISOString().split("T")[0]}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast("Backup downloaded successfully!", "success");
  });

  // Clear All Data
  on("clear-all-data-btn", "click", () => {
    if (confirm(t("confirm_clear_all"))) {
      assets = [];
      saveState();
      updateMetrics();
      renderAssetList();
      closeModal("global-history-modal");
      showToast(t("notif_saved"), "success");
    }
  });

  // Language Toggles
  const langToggle = document.getElementById("lang-toggle-btn");
  if (langToggle) {
    langToggle.addEventListener("click", () => {
      currentLanguage = currentLanguage === "en" ? "es" : "en";
      applyTranslations(currentLanguage);
    });
  }

  // Category tabs click
  on("category-tabs", "click", (e) => {
    if (e.target.classList.contains("tab-btn")) {
      document.querySelectorAll(".tab-btn").forEach(btn => btn.classList.remove("active"));
      e.target.classList.add("active");
      
      // Reset the "More Categories..." select box
      const moreSelect = document.getElementById("more-categories-select");
      if (moreSelect) moreSelect.value = "";
      
      activeCategory = e.target.getAttribute("data-category");
      renderAssetList(true);
    }
  });

  // More Categories dropdown selection
  on("more-categories-select", "change", (e) => {
    const selectedCategory = e.target.value;
    if (!selectedCategory) return; // Ignore placeholder option selection
    
    // Deselect all quick chips
    document.querySelectorAll(".tab-btn").forEach(btn => btn.classList.remove("active"));
    
    activeCategory = selectedCategory;
    renderAssetList(true);
  });

  // Status filters click
  on("status-filters", "click", (e) => {
    if (e.target.classList.contains("filter-chip")) {
      document.querySelectorAll(".filter-chip").forEach(btn => btn.classList.remove("active"));
      e.target.classList.add("active");
      activeStatus = e.target.getAttribute("data-status");
      renderAssetList(true);
    }
  });

  // Metric Card Clicks for Quick Filter
  onSelector(".metric-card.open-metric", "click", () => {
    const chip = document.querySelector('.filter-chip[data-status="Open"]');
    if (chip) chip.click();
  });
  onSelector(".metric-card.owned-metric", "click", () => {
    const chip = document.querySelector('.filter-chip[data-status="Owned"]');
    if (chip) chip.click();
  });
  onSelector(".metric-card.broken-metric", "click", () => {
    const chip = document.querySelector('.filter-chip[data-status="Not Working"]');
    if (chip) chip.click();
  });

  // Search input change
  on("asset-search-input", "input", (e) => {
    searchQuery = e.target.value;
    renderAssetList(true);
  });

  // Client-Side Pagination controls
  on("prev-page-btn", "click", () => {
    if (currentPage > 1) {
      currentPage--;
      renderAssetList();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });

  on("next-page-btn", "click", () => {
    // Dynamically check total filtered assets to cap the next page action
    const filteredCount = assets.filter(asset => {
      let categoryMatch = (activeCategory === "All") || (activeCategory === asset.category);
      let statusMatch = (activeStatus === "All") || (activeStatus === asset.status);
      const terms = searchQuery.toLowerCase().trim().split(/\s+/).filter(t => t.length > 0);
      const searchMatch = terms.every(term => {
        return (asset.id || "").toLowerCase().includes(term) ||
               (asset.name || "").toLowerCase().includes(term) ||
               (asset.owner || "").toLowerCase().includes(term) ||
               (asset.category || "").toLowerCase().includes(term) ||
               (asset.condition || "").toLowerCase().includes(term);
      });
      return categoryMatch && statusMatch && searchMatch;
    }).length;

    const totalPages = Math.ceil(filteredCount / assetsPerPage);
    if (currentPage < totalPages) {
      currentPage++;
      renderAssetList();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });

  // Add Asset
  on("add-asset-btn", "click", () => {
    openModal("add-asset-modal");
  });

  on("add-asset-close-btn", "click", () => {
    closeModal("add-asset-modal");
  });

  // Settings Toggle
  on("settings-btn", "click", () => {
    openModal("settings-modal");
  });
  on("settings-help-btn", "click", () => {
    const helpSection = document.getElementById("settings-help-section");
    if (helpSection) {
      helpSection.style.display = helpSection.style.display === "none" ? "block" : "none";
    }
  });

  on("close-help-btn", "click", () => {
    const helpSection = document.getElementById("settings-help-section");
    if (helpSection) helpSection.style.display = "none";
  });

  on("settings-close-btn", "click", () => {
    closeModal("settings-modal");
    const helpSection = document.getElementById("settings-help-section");
    if (helpSection) helpSection.style.display = "none";
  });

  // Local File Upload Importer Click Trigger
  on("drag-drop-zone", "click", () => {
    const uploadInput = document.getElementById("local-file-upload");
    if (uploadInput) uploadInput.click();
  });

  // Drag-and-drop Visual Highlighting
  const dropZone = document.getElementById("drag-drop-zone");
  if (dropZone) {
    dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropZone.style.borderColor = "var(--accent-purple)";
      dropZone.style.background = "var(--bg-body)";
    });
    dropZone.addEventListener("dragleave", () => {
      dropZone.style.borderColor = "var(--accent-blue)";
      dropZone.style.background = "var(--bg-secondary)";
    });
    dropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropZone.style.borderColor = "var(--accent-blue)";
      dropZone.style.background = "var(--bg-secondary)";
      if (e.dataTransfer.files.length > 0) {
        handleLocalFileImport(e.dataTransfer.files[0]);
      }
    });
  }

  // Handle File browse selection
  const fileSelector = document.getElementById("local-file-upload");
  if (fileSelector) {
    fileSelector.addEventListener("change", (e) => {
      if (e.target.files.length > 0) {
        handleLocalFileImport(e.target.files[0]);
      }
    });
  }

  // Bulk Paste Import click handler
  on("import-bulk-btn", "click", () => {
    const pasteBox = document.getElementById("bulk-paste-input");
    if (pasteBox) {
      const rawText = pasteBox.value.trim();
      if (!rawText) {
        showToast("Please paste some columns from Excel first!", "warning");
        return;
      }
      parseAndImportRawText(rawText);
    }
  });

  // Export Local CSV Backup
  on("export-local-csv-btn", "click", () => {
    if (assets.length === 0) {
      showToast("No assets inside local database to export!", "warning");
      return;
    }
    const headers = ["ID", "Name", "Category", "Status", "Owner", "Condition"];
    const rows = assets.map(a => [
      a.id || "",
      a.name || "",
      a.category || "",
      a.status || "",
      a.owner || "",
      a.condition || "Good"
    ].map(val => `"${val.replace(/"/g, '""')}"`).join(","));
    
    const csvContent = "\ufeff" + [headers.join(",")].concat(rows).join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `AssetGuard_Local_Backup_${new Date().toISOString().slice(0,10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast("CSV backup exported and downloaded successfully!", "success");
  });

  // Clear Database Local Storage Handler
  on("clear-local-db-btn", "click", () => {
    if (confirm("Are you absolutely sure you want to completely clear your local assets database? This will delete all assets and cannot be undone!")) {
      assets = [];
      saveState();
      renderAssetList(true);
      showToast("Local assets database successfully cleared!", "info");
      closeModal("settings-modal");
    }
  });

  // People Directory Action Trigger
  on("people-directory-trigger-btn", "click", () => {
    openPeopleDirectory();
  });

  // Global History
  on("global-history-btn", "click", () => {
    renderGlobalHistory();
    openModal("global-history-modal");
  });

  on("global-history-close-btn", "click", () => {
    closeModal("global-history-modal");
  });

  // Scan QR
  on("scan-qr-btn", "click", () => {
    openModal("scanner-modal");
    startCameraScanner();
  });

  on("scanner-close-btn", "click", () => {
    stopCameraScanner();
    closeModal("scanner-modal");
  });
  
  on("floating-help-btn", "click", () => {
    openModal("app-guide-modal");
  });

  on("guide-close-btn", "click", () => {
    closeModal("app-guide-modal");
  });

  on("guide-got-it-btn", "click", () => {
    closeModal("app-guide-modal");
  });

  on("global-history-trigger-btn", "click", () => {
    openModal("global-history-modal");
    populateYearFilter();
    renderGlobalHistory();
  });

  // Modal close buttons
  on("scanner-close-btn", "click", () => {
    closeModal("scanner-modal");
    stopCameraScanner();
  });

  on("details-close-btn", "click", () => {
    closeModal("details-modal");
  });

  on("people-directory-close-btn", "click", () => {
    closeModal("people-directory-modal");
  });
  
  on("user-profile-close-btn", "click", () => {
    closeModal("user-profile-modal");
  });

  // Click overlay to close
  window.addEventListener("click", (e) => {
    if (e.target.classList.contains("modal-overlay")) {
      closeModal(e.target.id);
      if (e.target.id === "scanner-modal") {
        stopCameraScanner();
      }
    }
  });

  // Detail Modal tab buttons click
  onSelector(".detail-tabs", "click", (e) => {
    if (e.target.classList.contains("detail-tab")) {
      switchDetailTab(e.target.getAttribute("data-tab"));
    }
  });

  // Enforce Form UI changes based on status
  on("edit-status", "change", (e) => {
    toggleEditStatusFields(e.target.value);
  });

  // People Search Filter
  on("people-search-input", "input", renderPeopleList);

  // Main Header Search Go Button Logic
  on("main-search-go-btn", "click", () => {
    const inputVal = document.getElementById("asset-search-input").value.trim();
    if (!inputVal) return;

    // Normalize input (e.g. M2379 -> smm2379)
    let normalizedId = inputVal.toLowerCase();
    if (normalizedId.startsWith("m") && normalizedId.length > 2) {
      normalizedId = "smm" + normalizedId.substring(1);
    }

    const existing = assets.find(a => a.id === normalizedId || a.serialNumber === normalizedId || a.id === inputVal);
    if (existing) {
      openDetailsModal(existing.id);
      document.getElementById("asset-search-input").value = ""; // Clean input on success
    } else {
      showToast(t("notif_not_found"), "error");
    }
  });
  
  // Theme Toggle Logic
  on("theme-toggle-btn", "click", () => {
    const themeBtn = document.getElementById("theme-toggle-btn");
    if (document.body.getAttribute("data-theme") === "dark") {
      document.body.removeAttribute("data-theme");
      localStorage.setItem("assetGuard_theme", "light");
      themeBtn.innerHTML = '<i class="fa-solid fa-moon"></i>';
    } else {
      document.body.setAttribute("data-theme", "dark");
      localStorage.setItem("assetGuard_theme", "dark");
      themeBtn.innerHTML = '<i class="fa-solid fa-sun"></i>';
    }
  });

  // Global History Filters
  on("global-history-category-filter", "change", renderGlobalHistory);
  on("global-history-year-filter", "change", renderGlobalHistory);
  on("global-history-search", "input", renderGlobalHistory);

  // Submit edits form
  on("edit-asset-form", "submit", (e) => {
    e.preventDefault();
    const assetId = document.getElementById("edit-asset-id").value;
    const newStatus = document.getElementById("edit-status").value;
    const newOwner = document.getElementById("edit-owner").value.trim();
    const newLocation = document.getElementById("edit-location").value.trim();
    
    // Clear errors
    document.getElementById("error-edit-owner").classList.remove("active");
    document.getElementById("error-edit-issue").classList.remove("active");

    const asset = assets.find(a => a.id === assetId);
    if (!asset) return;

    // Apply strict validation rules
    if (newStatus === "Owned" && !newOwner) {
      document.getElementById("error-edit-owner").classList.add("active");
      showToast("Owner name is required", "error");
      return;
    }

    let finalCondition = "";
    if (newStatus === "Not Working") {
      const issue = document.getElementById("edit-condition-notworking").value.trim();
      if (!issue) {
        document.getElementById("error-edit-issue").classList.add("active");
        showToast("Issue report is required", "error");
        return;
      }
      finalCondition = issue;
    } else {
      finalCondition = document.getElementById("edit-condition-normal").value.trim() || "Healthy";
    }

    const timestamp = new Date().toISOString();

    // Check handover types
    if (asset.status === "Open" && newStatus === "Owned") {
      // Checkout
      asset.history.push({
        timestamp,
        typeKey: "history_type_checkout",
        descKey: "history_checked_out",
        params: { owner: newOwner, condition: finalCondition }
      });
    } else if (asset.status === "Owned" && (newStatus === "Open" || newStatus === "Not Working")) {
      // Check-in
      asset.history.push({
        timestamp,
        typeKey: "history_type_checkin",
        descKey: "history_checked_in",
        params: { owner: asset.owner, condition: finalCondition }
      });
    } else if (asset.status === "Owned" && newStatus === "Owned" && asset.owner !== newOwner) {
      // Transfer
      asset.history.push({
        timestamp,
        typeKey: "history_type_transfer",
        descKey: "history_transferred",
        params: { oldOwner: asset.owner, newOwner: newOwner, condition: finalCondition }
      });
    } else if (asset.status !== newStatus) {
      // Generic status change
      asset.history.push({
        timestamp,
        typeKey: "history_type_status",
        descKey: "history_status_change",
        params: { status: `status_${newStatus.toLowerCase().replace(" ", "_")}` }
      });
    }

    // Apply updates to state
    asset.status = newStatus;
    asset.owner = newStatus === "Open" ? "" : newOwner;
    asset.location = newLocation || asset.location;
    asset.condition = finalCondition;
    
    saveState();
    updateMetrics();
    renderAssetList();
    
    // Saved 100% locally!
    
    closeModal("details-modal");
    showToast(t("notif_saved"), "success");
  });

  // Defensive helper to attach listeners
  function on(id, event, callback) {
    const el = document.getElementById(id);
    if (el) el.addEventListener(event, callback);
  }

  // Defensive helper for selectors
  function onSelector(selector, event, callback) {
    const el = document.querySelector(selector);
    if (el) el.addEventListener(event, callback);
  }

  // Submit add new asset form
  on("add-asset-form", "submit", (e) => {
    e.preventDefault();
    const addId = document.getElementById("add-id").value.trim().toUpperCase();
    const addName = document.getElementById("add-name").value.trim();
    const addCategory = document.getElementById("add-category").value;
    const addSerial = document.getElementById("add-serial").value.trim();
    const addLocation = document.getElementById("add-location").value.trim();
    const addCondition = document.getElementById("add-condition").value.trim();
    const addAcqDate = document.getElementById("add-acquisition-date").value;
    
    const specCpu = document.getElementById("add-spec-cpu").value.trim();
    const specRam = document.getElementById("add-spec-ram").value.trim();
    const specStorage = document.getElementById("add-spec-storage").value.trim();
    const specOs = document.getElementById("add-spec-os").value.trim();

    // Check duplicate
    document.getElementById("error-add-id-exists").classList.remove("active");
    if (assets.some(a => a.id === addId)) {
      document.getElementById("error-add-id-exists").classList.add("active");
      showToast("ID already exists", "error");
      return;
    }
    
    // Future Date validation
    if (addAcqDate && new Date(addAcqDate) > new Date()) {
      showToast("Acquisition date cannot be in the future", "error");
      return;
    }

    // Assemble Specs object (consistent with seeds)
    const specs = {};
    if (specCpu) specs.cpu = specCpu;
    if (specRam) specs.ram = specRam;
    if (specStorage) specs.storage = specStorage;
    if (specOs) specs.os = specOs;

    // Assemble New Asset
    const newAsset = {
      id: addId,
      name: addName,
      category: addCategory,
      serialNumber: addSerial,
      status: "Open",
      owner: "",
      location: addLocation,
      condition: addCondition,
      acquisitionDate: addAcqDate,
      specs: specs,
      history: [
        {
          timestamp: new Date().toISOString(),
          typeKey: "history_type_created",
          descKey: "history_added",
          params: {}
        }
      ]
    };

    // Save and Render
    assets.push(newAsset);
    saveState();
    updateMetrics();
    renderAssetList();
    
    // Saved 100% locally!
    
    // Reset Form & Close Modal
    document.getElementById("add-asset-form").reset();
    closeModal("add-asset-modal");
    showToast(t("notif_saved"), "success");
  });

  // Manual Scan Entry Logic
  on("manual-scan-btn", "click", () => {
    const manualInput = document.getElementById("manual-scan-input").value.trim();
    if (!manualInput) return;
    
    // Parse the input (supports raw ID, query params, or JSON strings)
    const parsed = parseScannedContent(manualInput);
    
    // Normalize parsed ID for searching
    let normalizedId = (parsed.id || "").toLowerCase();
    if (normalizedId.startsWith("m") && normalizedId.length > 2) {
      normalizedId = "smm" + normalizedId.substring(1);
    }
    
    const existing = assets.find(a => {
      const assetIdLower = (a.id || "").toLowerCase();
      const assetSerialLower = (a.serialNumber || "").toLowerCase();
      return assetIdLower === normalizedId || 
             (parsed.serial && assetSerialLower === parsed.serial.toLowerCase()) ||
             (parsed.id && assetIdLower === parsed.id.toLowerCase());
    });
    
    // Close scanner first
    stopCameraScanner();
    closeModal("scanner-modal");
    document.getElementById("manual-scan-input").value = "";

    if (existing) {
      // If the laptop exists, open the details modal with the 'edit' (Actions) tab selected!
      showToast(t("notif_scan_success", { id: existing.id }), "success");
      openDetailsModal(existing.id, "edit");
    } else {
      // Open the Add screen for a new asset and automatically fill out all parsed fields
      showToast(t("notif_new_asset_scanned"), "info");
      openModal("add-asset-modal");
      prefillAddAssetForm(parsed);
    }
  });
}

// Start Camera Stream QR scan
function startCameraScanner() {
  if (isScannerStarting) return;
  isScannerStarting = true;
  shouldStopScanner = false;
  
  document.getElementById("scanner-output-status").textContent = "...";
  
  if (html5QrScanner) {
    try {
      const clearResult = html5QrScanner.clear();
      if (clearResult && typeof clearResult.catch === 'function') {
        clearResult.catch(e => console.log("Clear error", e));
      }
    } catch (e) {
      console.log("Clear error", e);
    }
  }

  html5QrScanner = new Html5Qrcode("qr-reader");
  const config = { fps: 15, qrbox: { width: 300, height: 300 } };

  html5QrScanner.start(
    { facingMode: "environment" }, 
    config,
    (decodedText) => {
      playBeep();
      stopCameraScanner();
      closeModal("scanner-modal");

      // Parse the decoded QR content (supports JSON, query params, or raw ID)
      const parsed = parseScannedContent(decodedText);

      // Normalize scanned text ID (e.g. M2379 -> smm2379)
      let normalizedId = (parsed.id || "").toLowerCase();
      if (normalizedId.startsWith("m") && normalizedId.length > 2) {
        normalizedId = "smm" + normalizedId.substring(1);
      }

      const existing = assets.find(a => {
        const assetIdLower = (a.id || "").toLowerCase();
        const assetSerialLower = (a.serialNumber || "").toLowerCase();
        return assetIdLower === normalizedId || 
               (parsed.serial && assetSerialLower === parsed.serial.toLowerCase()) ||
               (parsed.id && assetIdLower === parsed.id.toLowerCase());
      });
      
      if (existing) {
        // Existing asset: open directly to the 'edit' actions tab
        showToast(t("notif_scan_success", { id: existing.id }), "success");
        openDetailsModal(existing.id, "edit");
      } else {
        // New asset found! Open the Add Asset Modal and pre-fill all available details
        showToast(t("notif_new_asset_scanned"), "info");
        openModal("add-asset-modal");
        prefillAddAssetForm(parsed);
      }
    },
    (errorMessage) => {
    }
  ).then(() => {
    isScannerStarting = false;
    if (shouldStopScanner) {
      stopCameraScanner();
    } else {
      document.getElementById("scanner-output-status").textContent = "";
    }
  }).catch(err => {
    isScannerStarting = false;
    console.error("Camera startup failure", err);
    document.getElementById("scanner-output-status").textContent = "Camera error: Camera not found or permission denied.";
    setTimeout(() => {
      closeModal("scanner-modal");
      isScannerStarting = false; // Reset flag so they can try again
    }, 3000); 
  });
}


// Stop Camera Stream
function stopCameraScanner() {
  if (isScannerStarting) {
    shouldStopScanner = true;
    return;
  }
  
  if (html5QrScanner) {
    try {
      html5QrScanner.stop().then(() => {
        if (html5QrScanner) {
          try {
            const clearResult = html5QrScanner.clear();
            if (clearResult && typeof clearResult.catch === 'function') {
              clearResult.catch(e => console.log("Clear error", e));
            }
          } catch (e) {
            console.log("Clear error", e);
          }
        }
      }).catch(err => console.error("Scanner stop fail", err));
    } catch (e) {
      console.log("Scanner already stopped or clear failed", e);
    }
  }
}

// General Modal open/close helpers
function openModal(modalId) {
  const modal = document.getElementById(modalId);
  if (modal) {
    modal.classList.add("active");
    if (modalId === "settings-modal") {
      const pasteBox = document.getElementById("bulk-paste-input");
      if (pasteBox) pasteBox.value = "";
    }
  }
}
function closeModal(modalId) {
  document.getElementById(modalId).classList.remove("active");
}

// Theme Toggle Initial State Loader
document.addEventListener("DOMContentLoaded", () => {
  const themeBtn = document.getElementById("theme-toggle-btn");
  if (!themeBtn) return;
  
  const currentTheme = localStorage.getItem("assetGuard_theme") || "light";
  if (currentTheme === "dark") {
    document.body.setAttribute("data-theme", "dark");
    themeBtn.innerHTML = '<i class="fa-solid fa-sun"></i>';
  } else {
    document.body.removeAttribute("data-theme");
    themeBtn.innerHTML = '<i class="fa-solid fa-moon"></i>';
  }
});
