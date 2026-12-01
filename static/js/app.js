/* ==========================================================================
   USER SCANNER — Frontend Application
   ========================================================================== */

const API_BASE = "";
const STATE = {
    scanId: null,
    target: null,
    results: [],
    currentFilter: "all",
    pollTimer: null,
};

// DOM Elements
const els = {
    targetInput: document.getElementById("targetInput"),
    btnScan: document.getElementById("btnScan"),
    btnClear: document.getElementById("btnClear"),
    modeBtns: document.querySelectorAll(".mode-btn"),
    optLoud: document.getElementById("optLoud"),
    optShowAll: document.getElementById("optShowAll"),
    optNoNsfw: document.getElementById("optNoNsfw"),
    optVerbose: document.getElementById("optVerbose"),
    optCross: document.getElementById("optCross"),
    resultsSection: document.getElementById("resultsSection"),
    resultsContainer: document.getElementById("resultsContainer"),
    resultsMeta: document.getElementById("resultsMeta"),
    resultsSummary: document.getElementById("resultsSummary"),
    btnExportJson: document.getElementById("btnExportJson"),
    btnExportCsv: document.getElementById("btnExportCsv"),
    filterBtns: document.querySelectorAll(".filter-btn"),
    toast: document.getElementById("toast"),
    toastMessage: document.getElementById("toastMessage"),
    loadingOverlay: document.getElementById("loadingOverlay"),
};

// Initialize
document.addEventListener("DOMContentLoaded", () => {
    initInputValidation();
    initModeToggle();
    initActionButtons();
    initFilters();
    initExports();
    fetchHealth();
});

// Health check
async function fetchHealth() {
    try {
        const res = await fetch(`${API_BASE}/api/health`);
        const data = await res.json();
        if (!data.user_scanner_available) {
            showToast("Backend missing user-scanner package. Install: pip install user-scanner", true);
        }
    } catch (e) {
        showToast("Cannot reach backend. Is the server running?", true);
    }
}

// Input validation
function initInputValidation() {
    els.targetInput.addEventListener("input", () => {
        const val = els.targetInput.value.trim();
        els.btnScan.disabled = val.length === 0;
    });
}

// Mode toggle
function initModeToggle() {
    els.modeBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
            els.modeBtns.forEach((b) => b.classList.remove("active"));
            btn.classList.add("active");
        });
    });
}

// Action buttons
function initActionButtons() {
    els.btnScan.addEventListener("click", handleScan);
    els.btnClear.addEventListener("click", () => {
        els.targetInput.value = "";
        els.btnScan.disabled = true;
        STATE.results = [];
        STATE.scanId = null;
        els.resultsSection.classList.add("hidden");
        els.resultsContainer.innerHTML = "";
        els.resultsSummary.innerHTML = "";
        els.resultsMeta.textContent = "";
    });
}

async function handleScan() {
    const target = els.targetInput.value.trim();
    if (!target) return;

    const activeMode = document.querySelector(".mode-btn.active").dataset.mode;
    const options = {
        allow_loud: els.optLoud.checked,
        show_all: els.optShowAll.checked,
        no_nsfw: els.optNoNsfw.checked,
        verbose: els.optVerbose.checked,
        cross_scan: els.optCross.checked,
    };

    // Show results section immediately
    els.resultsSection.classList.remove("hidden");
    els.resultsContainer.innerHTML = `
        <div class="result-item" style="grid-column: 1 / -1; text-align: center; padding: 3rem;">
            <div class="loading-spinner" style="margin: 0 auto 1rem;"></div>
            <div class="loading-text">Running scan...</div>
            <p style="color: var(--gray); font-family: var(--font-mono); font-size: 0.8rem;">
                Target: <strong>${escapeHtml(target)}</strong><br>
                Mode: <strong>${activeMode.toUpperCase()}</strong>
            </p>
        </div>
    `;
    els.resultsSummary.innerHTML = "";
    els.resultsMeta.textContent = "Status: scanning...";

    try {
        const res = await fetch(`${API_BASE}/api/scan`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                target,
                scan_type: activeMode,
                options,
            }),
        });

        const data = await res.json();
        if (!data.scan_id) {
            throw new Error(data.error || "Failed to start scan");
        }

        STATE.scanId = data.scan_id;
        STATE.target = target;
        STATE.currentFilter = "all";

        // Poll for results
        startPolling();

    } catch (err) {
        showToast("Scan failed: " + err.message, true);
        els.resultsContainer.innerHTML = `
            <div class="result-item error" style="grid-column: 1 / -1; text-align: center; padding: 2rem;">
                <div class="result-badge error">ERROR</div>
                <p style="color: var(--red-accent); font-family: var(--font-mono);">${escapeHtml(err.message)}</p>
            </div>
        `;
    }
}

// Polling
function startPolling() {
    if (STATE.pollTimer) clearInterval(STATE.pollTimer);

    if (els.loadingOverlay) els.loadingOverlay.style.display = "none";

    STATE.pollTimer = setInterval(async () => {
        try {
            const res = await fetch(`${API_BASE}/api/scan/${STATE.scanId}/status`);
            const status = await res.json();

            if (status.status === "completed") {
                clearInterval(STATE.pollTimer);
                STATE.pollTimer = null;
                if (els.loadingOverlay) els.loadingOverlay.style.display = "none";
                fetchResults();
            } else if (status.status === "error") {
                clearInterval(STATE.pollTimer);
                STATE.pollTimer = null;
                if (els.loadingOverlay) els.loadingOverlay.style.display = "none";
                showToast("Scan encountered an error", true);
                els.resultsContainer.innerHTML = `
                    <div class="result-item error" style="grid-column: 1 / -1; text-align: center; padding: 2rem;">
                        <div class="result-badge error">ERROR</div>
                        <p style="color: var(--red-accent); font-family: var(--font-mono);">Scan failed on the server.</p>
                    </div>
                `;
            }
        } catch (e) {
            // Silent retry
        }
    }, 1500);
}

async function fetchResults() {
    try {
        const res = await fetch(`${API_BASE}/api/scan/${STATE.scanId}/results`);
        const data = await res.json();

        STATE.results = data.results || [];
        renderResults(data);
    } catch (e) {
        showToast("Failed to load results", true);
    }
}

function renderResults(data) {
    const results = STATE.results;
    const total = data.total || results.length;
    const found = data.found || results.filter(r => r.status === "Found" || r.status === "Registered").length;

    // Meta
    const modeLabel = data.scan_type ? data.scan_type.toUpperCase() : "AUTO";
    els.resultsMeta.innerHTML = `
        <span>Target: ${escapeHtml(data.target || STATE.target)}</span>
        <span>Mode: ${modeLabel}</span>
        <span>Completed: ${data.completed_at ? new Date(data.completed_at).toLocaleString() : ""}</span>
    `;

    // Summary
    els.resultsSummary.innerHTML = `
        <div class="summary-stat">
            <div class="stat-value">${total}</div>
            <div class="stat-label">Modules scanned</div>
        </div>
        <div class="summary-stat">
            <div class="stat-value" style="color: var(--burgundy-light);">${found}</div>
            <div class="stat-label">Matches found</div>
        </div>
        <div class="summary-stat">
            <div class="stat-value" style="color: var(--red-accent);">${results.filter(r => r.status === "Error").length}</div>
            <div class="stat-label">Errors</div>
        </div>
        <div class="summary-stat">
            <div class="stat-value" style="color: var(--gray);">${results.filter(r => r.status === "Skipped").length}</div>
            <div class="stat-label">Skipped</div>
        </div>
    `;

    // Render list
    applyFilter();
}

function applyFilter() {
    const filter = STATE.currentFilter;
    let filtered = STATE.results;

    if (filter === "found") {
        filtered = STATE.results.filter(r => r.status === "Found" || r.status === "Registered");
    } else if (filter === "errors") {
        filtered = STATE.results.filter(r => r.status === "Error");
    } else if (filter === "skipped") {
        filtered = STATE.results.filter(r => r.status === "Skipped");
    }

    // Update filter buttons
    els.filterBtns.forEach(btn => {
        btn.classList.toggle("active", btn.dataset.filter === filter);
    });

    // Render
    if (filtered.length === 0) {
        els.resultsContainer.innerHTML = `
            <div style="grid-column: 1 / -1; text-align: center; padding: 3rem; color: var(--gray); font-family: var(--font-ui);">
                No results match filter: <strong>${filter.toUpperCase()}</strong>
            </div>
        `;
        return;
    }

    els.resultsContainer.innerHTML = filtered.map(r => renderResultItem(r)).join("");
}

function renderResultItem(r) {
    const status = r.status || "Unknown";
    const statusLower = status.toLowerCase();
    const site = escapeHtml(r.site_name || "Unknown");
    const target = escapeHtml(r.username || r.email || "");
    const reason = escapeHtml(r.get_reason ? r.get_reason() : (r.reason || ""));
    const url = r.url || "";
    const category = escapeHtml(r.category || "");
    const extra = r.extra || {};
    const media = r.media || {};

    const reasonText = reason || (status === "Found" || status === "Registered" ? "Account detected" : status);

    let extraHtml = "";
    const entries = Object.entries(extra);
    if (entries.length) {
        extraHtml = `<div class="result-extra">
            ${entries.map(([k, v]) => `
                <div class="result-extra-item">
                    <span class="key">${escapeHtml(k)}:</span>
                    <span>${escapeHtml(String(v))}</span>
                </div>
            `).join("")}
        </div>`;
    }

    let mediaHtml = "";
    const mediaEntries = Object.entries(media);
    if (mediaEntries.length) {
        mediaHtml = `<div class="result-extra">
            <div style="color: var(--burgundy-light); font-size: 0.65rem; text-transform: uppercase; letter-spacing: 0.1em; margin-bottom: 0.4rem;">media</div>
            ${mediaEntries.map(([k, v]) => `
                <div class="result-extra-item">
                    <span class="key">${escapeHtml(k)}:</span>
                    <span>${escapeHtml(String(v))}</span>
                </div>
            `).join("")}
        </div>`;
    }

    let urlHtml = "";
    if (url) {
        urlHtml = `<div class="result-url"><a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(url)}</a></div>`;
    }

    return `
        <div class="result-item ${statusLower}">
            <div class="result-header">
                <div class="result-site">${site}</div>
                <div class="result-badge ${statusLower}">${status}</div>
            </div>
            ${target ? `<div class="result-target">${target}</div>` : ""}
            ${category ? `<div style="font-family: var(--font-mono); font-size: 0.7rem; color: var(--burgundy-light); text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 0.4rem;">${category}</div>` : ""}
            <div class="result-reason">${reasonText}</div>
            ${extraHtml}
            ${mediaHtml}
            ${urlHtml}
        </div>
    `;
}

// Filters
function initFilters() {
    els.filterBtns.forEach(btn => {
        btn.addEventListener("click", () => {
            STATE.currentFilter = btn.dataset.filter;
            applyFilter();
        });
    });
}

// Exports
function initExports() {
    els.btnExportJson.addEventListener("click", () => exportResults("json"));
    els.btnExportCsv.addEventListener("click", () => exportResults("csv"));
}

function exportResults(fmt) {
    if (!STATE.scanId) {
        showToast("No scan results to export", true);
        return;
    }
    window.location.href = `${API_BASE}/api/scan/${STATE.scanId}/export/${fmt}`;
}

// Toast
function showToast(message, isError = false) {
    els.toastMessage.textContent = message;
    els.toast.style.borderLeftColor = isError ? "var(--red-accent)" : "var(--burgundy)";
    els.toast.style.display = "block";
    setTimeout(() => {
        els.toast.style.display = "none";
    }, 5000);
}

// Utility
function escapeHtml(text) {
    if (text == null) return "";
    const div = document.createElement("div");
    div.textContent = String(text);
    return div.innerHTML;
}
