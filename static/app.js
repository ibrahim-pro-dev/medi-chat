/* MediChat prototype frontend */

const $ = (id) => document.getElementById(id);
const state = {
  selected: null,
  cart: [],
  medicines: [],
  lastBill: null,
  recognition: null,
};

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { el.hidden = true; }, 3200);
}

/* ---------- Navigation ---------- */
function showView(name) {
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));
  document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  if (name === "database") loadDatabase();
  if (name === "settings") loadStatus();
  if (name === "billing") loadBills();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

document.querySelectorAll(".nav-item, .quick-card[data-view]").forEach((btn) => {
  btn.addEventListener("click", () => showView(btn.dataset.view));
});
$("homeSearchBtn").addEventListener("click", () => {
  const q = $("homeSearch").value.trim();
  if (q) showView("search"), ($("detailSearch").value = q), runSearch("detail");
});

/* ---------- Search ---------- */
function setupSearch(inputId, suggestionsId, onSelect) {
  const input = $(inputId);
  const box = $(suggestionsId);
  let timer;
  let active = -1;
  let results = [];

  const close = () => { box.hidden = true; active = -1; };
  const choose = (idx) => {
    if (!results[idx]) return;
    onSelect(results[idx]);
    input.value = results[idx].name;
    close();
  };

  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) return close();
    timer = setTimeout(async () => {
      try {
        const data = await api(`/api/search?q=${encodeURIComponent(q)}`);
        results = data.results;
        if (!results.length) {
          box.innerHTML = '<div class="suggestion"><small>No matches found.</small></div>';
        } else {
          box.innerHTML = results.map((r, i) => `
            <button class="suggestion" data-i="${i}">
              <strong>${esc(r.name)}</strong>
              <small>${esc(r.generic || r.main_use || "")}</small>
            </button>`).join("");
        }
        box.hidden = false;
        box.querySelectorAll(".suggestion").forEach((b) => {
          b.addEventListener("mousedown", (e) => { e.preventDefault(); choose(Number(b.dataset.i)); });
        });
      } catch (err) { toast(err.message); }
    }, 180);
  });

  input.addEventListener("keydown", (e) => {
    if (box.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const items = [...box.querySelectorAll(".suggestion")];
      if (!items.length) return;
      active = e.key === "ArrowDown" ? (active + 1) % items.length : (active - 1 + items.length) % items.length;
      items.forEach((el, i) => el.classList.toggle("selected", i === active));
      items[active].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault(); choose(active);
    } else if (e.key === "Escape") close();
  });
  input.addEventListener("blur", () => setTimeout(close, 160));
  return { results: () => results };
}

function renderResults(records) {
  const list = $("resultList");
  if (!records.length) {
    list.innerHTML = '<div class="empty-state">No medicines matched that search.</div>';
    return;
  }
  list.innerHTML = records.map((r) => `
    <button class="result-item" data-id="${r.id}">
      <span><strong>${esc(r.name)}</strong><small>${esc(r.generic || "")}${r.generic ? " · " : ""}${esc(r.main_use || "")}</small></span>
      <span class="tag">${esc(r.kind)}</span>
    </button>`).join("");
  list.querySelectorAll(".result-item").forEach((b) => {
    b.addEventListener("click", () => selectMedicine(Number(b.dataset.id)));
  });
}

async function runSearch(source) {
  const q = $(source === "home" ? "homeSearch" : "detailSearch").value.trim();
  if (!q) return;
  try {
    const data = await api(`/api/search?q=${encodeURIComponent(q)}`);
    renderResults(data.results);
  } catch (err) { toast(err.message); }
}

async function selectMedicine(id) {
  try {
    const rec = await api(`/api/medicine/${id}`);
    state.selected = rec;
    $("detailEmpty").hidden = true;
    $("detailContent").hidden = false;
    $("detailKind").textContent = rec.kind || "Medicine";
    $("detailName").textContent = rec.name;
    $("detailGeneric").textContent = rec.generic && rec.generic !== rec.name ? `Generic: ${rec.generic}` : "Generic name";
    $("detailUse").textContent = rec.main_use || "Not specified in source";
    $("detailComposition").textContent = rec.generic || "Not specified in source";
    $("detailCategory").textContent = rec.category || "Not specified";
    $("detailAge").textContent = rec.age_range || "Not specified in source";
    $("detailBrands").textContent = rec.brands || "Not listed in source";
    $("detailSource").textContent = rec.source || "Local database";
    document.querySelectorAll(".result-item").forEach((b) => b.classList.toggle("selected", Number(b.dataset.id) === id));
  } catch (err) { toast(err.message); }
}

setupSearch("homeSearch", "homeSuggestions", (rec) => {
  $("detailSearch").value = rec.name;
  showView("search");
  selectMedicine(rec.id);
  renderResults([rec]);
});
setupSearch("detailSearch", "detailSuggestions", (rec) => {
  selectMedicine(rec.id);
  renderResults([rec]);
});
$("detailSearch").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && $("detailSuggestions").hidden) runSearch("detail");
});

/* ---------- Voice / TTS ---------- */
function speak(text) {
  if (!("speechSynthesis" in window)) return toast("Text-to-speech is not supported in this browser.");
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(String(text).replace(/[*\n]+/g, " "));
  const lang = localStorage.getItem("medichat.lang") || "en-US";
  utterance.lang = lang;
  utterance.rate = Number(localStorage.getItem("medichat.rate") || 1);
  const voices = window.speechSynthesis.getVoices();
  const match = voices.find((v) => v.lang === lang) || voices.find((v) => v.lang.startsWith(lang.slice(0, 2)));
  if (match) utterance.voice = match;
  utterance.onerror = () => toast("Could not play voice output.");
  window.speechSynthesis.speak(utterance);
}

$("detailSpeak").addEventListener("click", () => {
  if (!state.selected) return;
  speak(`${state.selected.name}. ${state.selected.generic ? `Generic: ${state.selected.generic}.` : ""} Used for: ${state.selected.main_use}. Age information: ${state.selected.age_range || "not specified"}.`);
});
$("testVoice").addEventListener("click", () => speak("Hello, this is MediChat voice assistance. Your medicine information will be read aloud."));

function initRecognition() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) return null;
  const rec = new Recognition();
  rec.lang = localStorage.getItem("medichat.lang") || "en-US";
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  rec.onresult = (event) => {
    const text = event.results[0][0].transcript;
    $("chatInput").value = text;
    $("chatForm").requestSubmit();
  };
  rec.onerror = (event) => toast(`Voice input error: ${event.error}`);
  return rec;
}
$("micBtn").addEventListener("click", () => {
  state.recognition = state.recognition || initRecognition();
  if (!state.recognition) return toast("Voice input is not supported in this browser. Try Chrome or Edge.");
  state.recognition.lang = localStorage.getItem("medichat.lang") || "en-US";
  state.recognition.start();
  toast("Listening… speak your question.");
});
$("quickVoice").addEventListener("click", () => {
  speak("Welcome to MediChat voice assistance. Ask about a medicine and I will read the verified information aloud.");
  showView("home");
  $("chatInput").focus();
});

/* ---------- Chat ---------- */
function bubble(text, type, extras = "") {
  const el = document.createElement("div");
  el.className = `bubble ${type}`;
  el.innerHTML = esc(text) + extras;
  $("chatBody").appendChild(el);
  $("chatBody").scrollTop = $("chatBody").scrollHeight;
  return el;
}

$("chatForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("chatInput");
  const question = input.value.trim();
  if (!question) return;
  input.value = "";
  bubble(question, "user");
  const waiting = bubble("Thinking…", "bot");
  $("sendBtn").disabled = true;
  try {
    const data = await api("/api/chat", { method: "POST", body: JSON.stringify({ question }) });
    const sources = (data.sources || []).map((s) => `<span class="source-chip">${esc(s)}</span>`).join("");
    const extras = `${sources ? `<div class="sources">${sources}</div>` : ""}
      <div class="bubble-actions"><button type="button" class="speak-answer">◖)) Read aloud</button></div>`;
    waiting.innerHTML = esc(data.answer) + extras;
    waiting.querySelector(".speak-answer").addEventListener("click", () => speak(data.answer));
    if ($("readAloud").checked) speak(data.answer);
  } catch (err) {
    waiting.textContent = `Sorry: ${err.message}`;
  } finally {
    $("sendBtn").disabled = false;
  }
});

/* ---------- Billing ---------- */
function renderCart() {
  const body = $("cartBody");
  if (!state.cart.length) {
    body.innerHTML = '<tr><td colspan="5" class="empty-state">No items yet — add one from Search Medicine.</td></tr>';
  } else {
    body.innerHTML = state.cart.map((item, i) => `
      <tr>
        <td>${esc(item.name)}</td>
        <td><input type="number" min="1" max="9999" value="${item.quantity}" data-i="${i}" data-field="quantity"></td>
        <td><input type="number" min="0" step="0.01" value="${item.unit_price}" data-i="${i}" data-field="unit_price"></td>
        <td>${(item.quantity * item.unit_price).toFixed(2)}</td>
        <td><button class="remove-item" data-i="${i}">✕</button></td>
      </tr>`).join("");
    body.querySelectorAll("input").forEach((inp) => {
      inp.addEventListener("change", () => {
        const item = state.cart[Number(inp.dataset.i)];
        const value = Number(inp.value);
        item[inp.dataset.field] = inp.dataset.field === "quantity" ? Math.max(1, Math.floor(value) || 1) : Math.max(0, value || 0);
        renderCart();
      });
    });
    body.querySelectorAll(".remove-item").forEach((b) => {
      b.addEventListener("click", () => { state.cart.splice(Number(b.dataset.i), 1); renderCart(); });
    });
  }
  const total = state.cart.reduce((sum, i) => sum + i.quantity * i.unit_price, 0);
  $("cartItems").textContent = state.cart.reduce((sum, i) => sum + i.quantity, 0);
  $("cartTotal").textContent = total.toFixed(2);
  $("generateBill").disabled = !$("workerConfirm").checked || !state.cart.length || !$("workerName").value.trim();
}

$("detailAdd").addEventListener("click", () => {
  if (!state.selected) return;
  if (state.cart.some((i) => i.medicine_id === state.selected.id)) {
    toast("This medicine is already in the bill.");
    return showView("billing");
  }
  state.cart.push({
    medicine_id: state.selected.id,
    name: state.selected.name,
    quantity: 1,
    unit_price: 0,
  });
  renderCart();
  toast(`${state.selected.name} added to bill. Enter the unit price.`);
  showView("billing");
});
$("clearCart").addEventListener("click", () => { state.cart = []; renderCart(); });
$("workerName").addEventListener("input", renderCart);
$("workerConfirm").addEventListener("change", renderCart);

function renderInvoice(bill) {
  $("invoice").classList.remove("empty-state");
  $("invoice").innerHTML = `
    <div class="invoice-head"><strong>MediChat Pharmacy</strong><div>HealthFirst · Verified billing</div></div>
    <div class="invoice-row"><span>Bill #${bill.id}</span><span>${esc(bill.created_at)}</span></div>
    <div class="invoice-row"><span>Worker</span><span>${esc(bill.worker_name)}</span></div>
    <hr style="border:0;border-top:1px solid var(--line)">
    ${bill.items.map((i) => `<div class="invoice-row"><span>${esc(i.name)} × ${i.quantity}</span><span>${i.line_total.toFixed(2)}</span></div>`).join("")}
    <div class="invoice-row invoice-total"><span>Total</span><span>${bill.total.toFixed(2)}</span></div>
    <div style="margin-top:12px;font-size:11px;color:var(--muted)">Worker-confirmed bill · Medicines verified against local database. Not a prescription.</div>`;
  $("printBill").hidden = false;
}

$("generateBill").addEventListener("click", async () => {
  $("billMessage").textContent = "Creating bill…";
  try {
    const bill = await api("/api/bill", {
      method: "POST",
      body: JSON.stringify({
        worker_name: $("workerName").value,
        confirmed: $("workerConfirm").checked,
        items: state.cart,
      }),
    });
    state.lastBill = bill;
    renderInvoice(bill);
    state.cart = [];
    $("workerConfirm").checked = false;
    renderCart();
    $("billMessage").textContent = `Bill #${bill.id} created successfully.`;
    toast(`Bill #${bill.id} generated.`);
    loadBills();
  } catch (err) {
    $("billMessage").textContent = err.message;
    toast(err.message);
  }
});

$("printBill").addEventListener("click", () => window.print());
async function loadBills() {
  try {
    const data = await api("/api/bills");
    $("billHistory").innerHTML = data.bills.length
      ? data.bills.map((b) => `<button data-id="${b.id}"><span>Bill #${b.id} · ${esc(b.worker_name)}</span><strong>${b.total.toFixed(2)}</strong></button>`).join("")
      : "No bills yet.";
    $("billHistory").querySelectorAll("button").forEach((b) => {
      b.addEventListener("click", async () => {
        const bill = await api(`/api/bill/${b.dataset.id}`);
        renderInvoice(bill);
      });
    });
  } catch (err) { /* keep UI usable offline */ }
}

/* ---------- Database ---------- */
async function loadDatabase() {
  if (state.medicines.length) return renderDatabase();
  try {
    const data = await api("/api/medicines");
    state.medicines = data.results;
    $("dbCount").textContent = `${data.count} verified records from the local database.`;
    renderDatabase();
  } catch (err) { toast(err.message); }
}
function renderDatabase() {
  const filter = $("dbFilter").value.trim().toLowerCase();
  const rows = state.medicines.filter((r) =>
    !filter || [r.name, r.generic, r.category, r.main_use].some((v) => String(v || "").toLowerCase().includes(filter))
  );
  $("dbBody").innerHTML = rows.map((r) => `
    <tr><td>${r.id}</td><td><strong>${esc(r.name)}</strong></td><td>${esc(r.generic)}</td>
    <td>${esc(r.category)}</td><td>${esc(r.main_use)}</td><td>${esc(r.source)}</td></tr>`).join("");
}
$("dbFilter").addEventListener("input", renderDatabase);

/* ---------- Settings / status ---------- */
async function loadStatus() {
  try {
    const data = await api("/api/status");
    const online = data.ollama.online;
    $("statusPill").classList.toggle("offline", !online);
    $("statusText").textContent = online ? "Local AI online" : "Offline fallback";
    $("systemStatus").textContent =
      `Database: ${data.database}\nMedicines: ${data.medicines}\nVector search: ${data.rag.backend} (${data.rag.documents} docs)\nOllama: ${online ? "connected" : "unavailable"}\nModel: ${data.ollama.model}\nAvailable models: ${data.ollama.models.join(", ") || "none"}`;
  } catch (err) {
    $("statusPill").classList.add("offline");
    $("statusText").textContent = "Server offline";
    $("systemStatus").textContent = err.message;
  }
}
$("ttsLang").addEventListener("change", (e) => localStorage.setItem("medichat.lang", e.target.value));
$("ttsRate").addEventListener("input", (e) => {
  $("rateValue").textContent = Number(e.target.value).toFixed(1);
  localStorage.setItem("medichat.rate", e.target.value);
});
$("ttsLang").value = localStorage.getItem("medichat.lang") || "en-US";
$("ttsRate").value = localStorage.getItem("medichat.rate") || 1;
$("rateValue").textContent = Number($("ttsRate").value).toFixed(1);
$("reindexBtn").addEventListener("click", async () => {
  $("reindexMsg").textContent = "Rebuilding…";
  try {
    const data = await api("/api/reindex", { method: "POST" });
    $("reindexMsg").textContent = `Indexed ${data.reindexed} documents via ${data.rag.backend}.`;
  } catch (err) { $("reindexMsg").textContent = err.message; }
});

$("today").textContent = new Date().toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
renderCart();
loadStatus();
