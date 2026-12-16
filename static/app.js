/* MediChat client — accessible, mobile-ready, with English + Tanglish voice/answers */

const $ = (id) => document.getElementById(id);
const state = {
  selected: null,
  cart: [],
  medicines: [],
  lastBill: null,
  recognition: null,
};

const EN_DISCLAIMER = "This is educational information from a limited reference database, not medical advice. Confirm details with a pharmacist or doctor.";
const EN_MODEL_DISCLAIMER = "This is educational information, not medical advice; confirm with a pharmacist or doctor.";
const TANG_DISCLAIMER = "Idhu educational information mattum thaan. Doctor or pharmacist kitta confirm pannunga.";
const GREETING_RE = /^(hi|hello|hey|namaste|good (morning|evening)|yo)[!. ]*$/i;
const VIEWS = ["home", "search", "billing", "database", "settings"];
const reduceMotion = () => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/* ---------- Language ---------- */
function lang() { return localStorage.getItem("medichat.lang") || "en-US"; }
function isTanglish() { return lang() === "tanglish"; }
function ttsLang() { return isTanglish() ? "en-IN" : lang(); }
function sttLang() { return isTanglish() ? "en-IN" : lang(); }
function langName() { return isTanglish() ? "Tanglish" : "English"; }

function setLanguage(value, announce = true) {
  localStorage.setItem("medichat.lang", value);
  $("ttsLang").value = value;
  $("chatLangToggle").textContent = langName();
  $("chatLangToggle").setAttribute("aria-label", `Answer language: ${langName()}. Click to switch.`);
  $("voiceHint").textContent = isTanglish()
    ? "Tanglish mode: answers and read-aloud use Tamil in Roman letters mixed with English. Source records stay in English."
    : "English mode: answers and read-aloud use English.";
  updateIntro();
  if (announce) toast(`Answer language: ${langName()}`);
}

function savedVoice() { return localStorage.getItem("medichat.voice") || "auto"; }

function voiceMatches(voice, wanted) {
  const name = `${voice.name || ""} ${voice.voiceURI || ""}`.toLowerCase();
  if (wanted === "adam") return /adam/.test(name);
  if (wanted === "ava") return /av[ae]/.test(name);
  return name === wanted.toLowerCase() || (voice.voiceURI || "").toLowerCase() === wanted.toLowerCase();
}

function pickVoice(voices, code) {
  const wanted = savedVoice();
  if (wanted !== "auto") {
    const chosen = voices.find((v) => voiceMatches(v, wanted));
    if (chosen) return chosen;
  }
  let match = voices.find((v) => v.lang.toLowerCase() === code.toLowerCase());
  if (!match && !isTanglish()) match = voices.find((v) => v.lang.toLowerCase().startsWith(code.slice(0, 2).toLowerCase()));
  if (!match && isTanglish()) match = voices.find((v) => v.lang.toLowerCase().startsWith("en"));
  return match || null;
}

function refreshVoiceOptions() {
  const select = $("ttsVoice");
  if (!select) return;
  const voices = window.speechSynthesis?.getVoices?.() || [];
  const known = new Set(["auto", "adam", "ava"]);
  const current = savedVoice();
  voices.forEach((voice) => {
    const value = voice.name || voice.voiceURI;
    if (!value || known.has(value.toLowerCase()) || known.has(value)) return;
    known.add(value);
    const option = document.createElement("option");
    option.value = value;
    option.textContent = `${voice.name}${voice.lang ? ` · ${voice.lang}` : ""}`;
    select.appendChild(option);
  });
  if (![...select.options].some((o) => o.value === current)) {
    const option = document.createElement("option");
    option.value = current;
    option.textContent = current;
    select.appendChild(option);
  }
  select.value = current;
  const available = voices.some((v) => voiceMatches(v, current));
  $("voicePickHint").textContent = current === "auto"
    ? "Voice: Auto — the closest installed voice is used."
    : available
      ? `Voice: ${select.options[select.selectedIndex].textContent}.`
      : `“${current}” is not installed in this browser; using the closest available voice.`;
}

function updateIntro() {
  const el = $("chatIntro");
  if (!el) return;
  el.textContent = isTanglish()
    ? "Vanakkam! Naan MediChat. Medicine-a pathi ketkaalam — verified records-la irundhu than solven."
    : "Hi! Ask me what a medicine is used for, or type a brand name. I answer only from the verified database.";
}

/* ---------- Helpers ---------- */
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

function skeleton(rows = 4) {
  return Array.from({ length: rows }, () => '<div class="skeleton-line"></div>').join("");
}
function skeletonBlock(rows = 4) { return `<div class="skeleton-block">${skeleton(rows)}</div>`; }
function tableSkeleton(cols, rows = 4) {
  return `<tr><td colspan="${cols}">${skeletonBlock(rows)}</td></tr>`;
}
function errorState(message) { return `<div class="error-state" role="alert">${esc(message)}</div>`; }

/* ---------- Navigation ---------- */
function showView(name, focus = true) {
  document.querySelectorAll(".view").forEach((v) => {
    const active = v.id === `view-${name}`;
    v.classList.toggle("active", active);
  });
  document.querySelectorAll(".nav-item").forEach((b) => {
    const active = b.dataset.view === name;
    b.classList.toggle("active", active);
    if (active) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  if (name === "database") loadDatabase();
  if (name === "settings") loadStatus();
  if (name === "billing") loadBills();
  history.replaceState(null, "", `#${name}`);
  window.scrollTo({ top: 0, behavior: reduceMotion() ? "auto" : "smooth" });
  if (focus) requestAnimationFrame(() => $(`view-${name}`)?.focus({ preventScroll: true }));
}

document.querySelectorAll(".nav-item, .quick-card[data-view]").forEach((btn) => {
  btn.addEventListener("click", () => showView(btn.dataset.view));
});

$("homeSearchBtn").addEventListener("click", () => {
  const q = $("homeSearch").value.trim();
  if (!q) { toast("Type a medicine name first."); $("homeSearch").focus(); return; }
  $("detailSearch").value = q;
  showView("search");
  runSearch("detail");
});

/* ---------- Search ---------- */
function setupSearch(inputId, suggestionsId, onSelect) {
  const input = $(inputId);
  const box = $(suggestionsId);
  let timer;
  let active = -1;
  let results = [];

  const close = () => {
    box.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    active = -1;
  };
  const choose = (idx) => {
    const rec = results[idx];
    if (!rec) return;
    onSelect(rec);
    input.value = rec.name;
    close();
  };

  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) return close();
    box.innerHTML = `<div class="skeleton-pad">${skeleton(2)}</div>`;
    box.hidden = false;
    input.setAttribute("aria-expanded", "true");
    timer = setTimeout(async () => {
      try {
        const data = await api(`/api/search?q=${encodeURIComponent(q)}`);
        results = data.results;
        if (!results.length) {
          box.innerHTML = '<div class="suggestion suggestion-empty">No matches found.</div>';
        } else {
          box.innerHTML = results.map((r, i) => `
            <button type="button" class="suggestion" role="option" id="${suggestionsId}-opt-${i}" aria-selected="false" data-i="${i}">
              <strong>${esc(r.name)}</strong>
              <small>${esc(r.generic || r.main_use || "")}</small>
            </button>`).join("");
          box.querySelectorAll(".suggestion").forEach((b) => {
            b.addEventListener("mousedown", (e) => { e.preventDefault(); choose(Number(b.dataset.i)); });
          });
        }
      } catch (err) {
        box.innerHTML = `<div class="suggestion suggestion-error" role="alert">${esc(err.message)}</div>`;
      }
    }, 180);
  });

  input.addEventListener("keydown", (e) => {
    if (box.hidden) return;
    const items = [...box.querySelectorAll('[role="option"]')];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!items.length) return;
      active = e.key === "ArrowDown" ? (active + 1) % items.length : (active - 1 + items.length) % items.length;
      items.forEach((el, i) => {
        const selected = i === active;
        el.classList.toggle("selected", selected);
        el.setAttribute("aria-selected", String(selected));
      });
      items[active].scrollIntoView({ block: "nearest" });
      input.setAttribute("aria-activedescendant", items[active].id);
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      choose(active);
    } else if (e.key === "Escape") {
      close();
    }
  });
  input.addEventListener("blur", () => setTimeout(close, 160));
}

function renderResults(records) {
  const list = $("resultList");
  if (!records.length) {
    list.innerHTML = '<div class="empty-state">No medicines matched that search. Try a generic name or a different spelling.</div>';
    return;
  }
  list.innerHTML = records.map((r) => `
    <button type="button" class="result-item" data-id="${r.id}" aria-label="View ${esc(r.name)}">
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
  $("resultList").innerHTML = skeletonBlock(4);
  $("resultList").setAttribute("aria-busy", "true");
  try {
    const data = await api(`/api/search?q=${encodeURIComponent(q)}`);
    renderResults(data.results);
  } catch (err) {
    $("resultList").innerHTML = errorState(err.message);
  } finally {
    $("resultList").removeAttribute("aria-busy");
  }
}

function showDetailLoading() {
  const el = $("detailEmpty");
  el.hidden = false;
  el.innerHTML = skeletonBlock(5);
  $("detailContent").hidden = true;
}

async function selectMedicine(id) {
  showDetailLoading();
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
  } catch (err) {
    const el = $("detailEmpty");
    el.hidden = false;
    el.innerHTML = errorState(err.message);
  }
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
  if (!("speechSynthesis" in window)) return toast("Voice playback is not supported in this browser.");
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(String(text).replace(/[*\n]+/g, " "));
  const code = ttsLang();
  utterance.lang = code;
  utterance.rate = Number(localStorage.getItem("medichat.rate") || (isTanglish() ? 0.95 : 1));
  const voices = window.speechSynthesis.getVoices();
  const match = pickVoice(voices, code);
  if (match) utterance.voice = match;
  utterance.onerror = () => toast("Could not play voice output.");
  window.speechSynthesis.speak(utterance);
}

function detailSpeech(rec) {
  const generic = rec.generic ? `Generic: ${rec.generic}.` : "";
  if (isTanglish()) {
    return `${rec.name}. ${generic} Payanam: ${rec.main_use || "source-la specify pannala"}. Vayasu: ${rec.age_range || "source-la specify pannala"}. Idhu verified database-la irundhu vandhadhu. Doctor or pharmacist kitta confirm pannunga.`;
  }
  return `${rec.name}. ${generic} Used for: ${rec.main_use || "not specified"}. Age information: ${rec.age_range || "not specified"}. Confirm with a pharmacist or doctor.`;
}

$("detailSpeak").addEventListener("click", () => {
  if (state.selected) speak(detailSpeech(state.selected));
});
$("detailAsk").addEventListener("click", () => {
  if (!state.selected) return;
  $("chatInput").value = isTanglish()
    ? `${state.selected.name} enna payanam?`
    : `What is ${state.selected.name} used for?`;
  showView("home");
  $("chatInput").focus();
});
$("testVoice").addEventListener("click", () => speak(isTanglish()
  ? "Vanakkam, naan MediChat. Medicine information-a Tanglish-la solven. Verified records mattum than use pannunga."
  : "Hello, this is MediChat. Your medicine information will be read aloud from verified records."));

function initRecognition() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) return null;
  const rec = new Recognition();
  rec.lang = sttLang();
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  rec.onresult = (event) => {
    $("chatInput").value = event.results[0][0].transcript;
    $("chatForm").requestSubmit();
  };
  rec.onerror = (event) => toast(`Voice input error: ${event.error}`);
  return rec;
}
$("micBtn").addEventListener("click", () => {
  state.recognition = state.recognition || initRecognition();
  if (!state.recognition) return toast("Voice input is not supported in this browser. Try Chrome or Edge.");
  state.recognition.lang = sttLang();
  state.recognition.start();
  toast(isTanglish() ? "Kezkiren… Tanglish-la pesunga." : "Listening… speak your question.");
});
$("quickVoice").addEventListener("click", () => {
  speak(isTanglish()
    ? "Vanakkam. Medicine-a pathi ketkaalam; verified records-la irundhu than solven."
    : "Welcome to MediChat voice assistance. Ask about a medicine and I will read the verified information aloud.");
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

function prepareQuestion(question) {
  const raw = question.trim();
  if (!isTanglish() || GREETING_RE.test(raw)) return raw;
  const instruction = "Reply in natural, conversational Tanglish: everyday Tamil written in Roman letters with simple English words, the way pharmacy staff speak. ";
  return instruction + raw.slice(0, Math.max(0, 1000 - instruction.length));
}

function tanglishAnswer(data, question) {
  const answer = String(data.answer || "");
  if (!isTanglish()) return answer;
  if (GREETING_RE.test(question.trim())) {
    return `Vanakkam! Naan MediChat. Ungala database-la irukka medicine-a pathi ketkaalam. Verified records-la irundhu than solven. ${TANG_DISCLAIMER}`;
  }
  if (!data.grounded) {
    if (/^I could not find verified information/i.test(answer)) {
      return `Verified database-la ishta medicine-a pathi information kidaikala. Pharmacist or doctor kitta ketkaalam. ${TANG_DISCLAIMER}`;
    }
    if (answer.startsWith("Here is what the verified database says:")) {
      const body = answer.replace("Here is what the verified database says:", "").replace(EN_DISCLAIMER, "").replace(EN_MODEL_DISCLAIMER, "").trim();
      return `Verified records-la iruppadhu:\n\n${body}\n\n${TANG_DISCLAIMER}`;
    }
    return `${answer}\n\n${TANG_DISCLAIMER}`;
  }
  const cleaned = answer.replace(EN_DISCLAIMER, "").replace(EN_MODEL_DISCLAIMER, "").trim();
  return `${cleaned}\n\n${TANG_DISCLAIMER}`;
}

$("chatForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("chatInput");
  const question = input.value.trim();
  if (!question) return;
  input.value = "";
  bubble(question, "user");
  const waiting = bubble("", "bot", '<span class="typing" aria-label="Thinking"><i></i><i></i><i></i></span>');
  $("sendBtn").disabled = true;
  $("sendBtn").textContent = "Sending…";
  try {
    const data = await api("/api/chat", {
      method: "POST",
      body: JSON.stringify({ question: prepareQuestion(question) }),
    });
    const answer = tanglishAnswer(data, question);
    const sources = (data.sources || []).map((s) => `<span class="source-chip">${esc(s)}</span>`).join("");
    const extras = `${sources ? `<div class="sources" aria-label="Sources">${sources}</div>` : ""}
      <div class="bubble-actions"><button type="button" class="speak-answer" aria-label="Read answer aloud">◖)) Read aloud</button></div>`;
    waiting.innerHTML = esc(answer) + extras;
    waiting.querySelector(".speak-answer").addEventListener("click", () => speak(answer));
    if ($("readAloud").checked) speak(answer);
  } catch (err) {
    waiting.textContent = isTanglish() ? `Error: ${err.message}` : `Sorry: ${err.message}`;
  } finally {
    $("sendBtn").disabled = false;
    $("sendBtn").textContent = "Send";
  }
});

/* ---------- Billing ---------- */
function renderCart() {
  const body = $("cartBody");
  if (!state.cart.length) {
    body.innerHTML = '<tr><td colspan="5" class="empty-state">No items yet — add a medicine from Search Medicine to begin.</td></tr>';
  } else {
    body.innerHTML = state.cart.map((item, i) => `
      <tr>
        <td>${esc(item.name)}</td>
        <td><input type="number" min="1" max="9999" value="${item.quantity}" data-i="${i}" data-field="quantity" aria-label="Quantity for ${esc(item.name)}"></td>
        <td><input type="number" min="0" step="0.01" value="${item.unit_price}" data-i="${i}" data-field="unit_price" aria-label="Unit price for ${esc(item.name)}"></td>
        <td>${(item.quantity * item.unit_price).toFixed(2)}</td>
        <td><button type="button" class="remove-item" data-i="${i}" aria-label="Remove ${esc(item.name)}">✕</button></td>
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
  const ready = $("workerConfirm").checked && state.cart.length > 0 && $("workerName").value.trim().length > 0;
  $("generateBill").disabled = !ready;
  $("generateBill").setAttribute("aria-disabled", String(!ready));
  $("generateBill").title = ready ? "Create the confirmed bill" : "Add an item, enter a worker name and confirm to continue";
}

$("detailAdd").addEventListener("click", () => {
  if (!state.selected) return;
  if (state.cart.some((i) => i.medicine_id === state.selected.id)) {
    toast("This medicine is already in the bill.");
    return showView("billing");
  }
  state.cart.push({ medicine_id: state.selected.id, name: state.selected.name, quantity: 1, unit_price: 0 });
  renderCart();
  toast(`${state.selected.name} added to the bill. Enter the unit price.`);
  showView("billing");
});
$("clearCart").addEventListener("click", () => { state.cart = []; renderCart(); });
$("workerName").addEventListener("input", renderCart);
$("workerConfirm").addEventListener("change", renderCart);

function renderInvoice(bill) {
  const invoice = $("invoice");
  invoice.classList.remove("empty-state");
  invoice.innerHTML = `
    <div class="invoice-head"><strong>MediChat Pharmacy</strong><div>Verified billing · MediChat</div></div>
    <div class="invoice-row"><span>Bill #${bill.id}</span><span>${esc(bill.created_at)}</span></div>
    <div class="invoice-row"><span>Worker</span><span>${esc(bill.worker_name)}</span></div>
    <hr style="border:0;border-top:1px solid var(--line)">
    ${bill.items.map((i) => `<div class="invoice-row"><span>${esc(i.name)} × ${i.quantity}</span><span>${Number(i.line_total).toFixed(2)}</span></div>`).join("")}
    <div class="invoice-row invoice-total"><span>Total</span><span>${Number(bill.total).toFixed(2)}</span></div>
    <div style="margin-top:12px;font-size:11px;color:var(--muted)">Worker-confirmed bill · Medicines verified against local records. Not a prescription.</div>`;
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
  $("billHistory").innerHTML = skeletonBlock(2);
  try {
    const data = await api("/api/bills");
    $("billHistory").innerHTML = data.bills.length
      ? data.bills.map((b) => `<button type="button" data-id="${b.id}" aria-label="Open bill ${b.id}"><span>Bill #${b.id} · ${esc(b.worker_name)}</span><strong>${Number(b.total).toFixed(2)}</strong></button>`).join("")
      : '<div class="empty-state">No bills yet.</div>';
    $("billHistory").querySelectorAll("button").forEach((b) => {
      b.addEventListener("click", async () => {
        try {
          const bill = await api(`/api/bill/${b.dataset.id}`);
          renderInvoice(bill);
        } catch (err) { toast(err.message); }
      });
    });
  } catch (err) {
    $("billHistory").innerHTML = errorState(err.message);
  }
}

/* ---------- Database ---------- */
async function loadDatabase() {
  if (state.medicines.length) return renderDatabase();
  $("dbBody").innerHTML = tableSkeleton(6, 5);
  try {
    const data = await api("/api/medicines");
    state.medicines = data.results;
    $("dbCount").textContent = `${data.count} verified records from the local database.`;
    renderDatabase();
  } catch (err) {
    $("dbBody").innerHTML = errorState(err.message);
  }
}

function renderDatabase() {
  const filter = $("dbFilter").value.trim().toLowerCase();
  const rows = state.medicines.filter((r) =>
    !filter || [r.name, r.generic, r.category, r.main_use].some((v) => String(v || "").toLowerCase().includes(filter))
  );
  if (!rows.length) {
    $("dbBody").innerHTML = '<tr><td colspan="6" class="empty-state">No records match this filter.</td></tr>';
    return;
  }
  $("dbBody").innerHTML = rows.map((r) => `
    <tr><td>${r.id}</td><td><strong>${esc(r.name)}</strong></td><td>${esc(r.generic)}</td>
    <td>${esc(r.category)}</td><td>${esc(r.main_use)}</td><td>${esc(r.source)}</td></tr>`).join("");
}
/* Coalesce rapid typing into one paint so filtering stays smooth on phones. */
let dbRenderFrame = 0;
function queueDatabaseRender() {
  if (dbRenderFrame) return;
  dbRenderFrame = requestAnimationFrame(() => {
    dbRenderFrame = 0;
    renderDatabase();
  });
}
$("dbFilter").addEventListener("input", queueDatabaseRender);

/* ---------- Settings / status ---------- */
async function loadStatus() {
  try {
    const data = await api("/api/status");
    const online = Boolean(data.ollama && data.ollama.online);
    $("statusPill").classList.toggle("offline", !online);
    $("statusText").textContent = online ? "AI assistant online" : "Database mode";
    $("systemStatus").textContent =
      `Database: ${data.database}\nRecords: ${data.medicines}\nVector search: ${data.rag.backend} (${data.rag.documents} docs)\nAI: ${online ? "connected" : "unavailable — answers come from verified records"}\nModel: ${data.ollama.model}\nAvailable models: ${(data.ollama.models || []).join(", ") || "none"}`;
  } catch (err) {
    $("statusPill").classList.add("offline");
    $("statusText").textContent = "Server unavailable";
    $("systemStatus").textContent = err.message;
  }
}

$("ttsLang").addEventListener("change", (e) => setLanguage(e.target.value));
$("ttsVoice").addEventListener("change", (e) => {
  localStorage.setItem("medichat.voice", e.target.value);
  refreshVoiceOptions();
  toast(`Voice: ${e.target.options[e.target.selectedIndex].textContent}`);
});
$("chatLangToggle").addEventListener("click", () => setLanguage(isTanglish() ? "en-US" : "tanglish"));
$("ttsRate").addEventListener("input", (e) => {
  $("rateValue").textContent = Number(e.target.value).toFixed(1);
  localStorage.setItem("medichat.rate", e.target.value);
});
$("ttsRate").value = localStorage.getItem("medichat.rate") || 1;
$("rateValue").textContent = Number($("ttsRate").value).toFixed(1);

$("reindexBtn").addEventListener("click", async () => {
  $("reindexMsg").textContent = "Rebuilding…";
  try {
    const data = await api("/api/reindex", { method: "POST" });
    $("reindexMsg").textContent = `Indexed ${data.reindexed} documents via ${data.rag.backend}.`;
  } catch (err) { $("reindexMsg").textContent = err.message; }
});

/* ---------- Keyboard ---------- */
document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "");
  if (!typing && (e.key === "/" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k"))) {
    e.preventDefault();
    if (!$("view-home").classList.contains("active")) showView("home", false);
    $("homeSearch").focus();
  }
  if (e.altKey && /^[1-5]$/.test(e.key)) {
    e.preventDefault();
    showView(VIEWS[Number(e.key) - 1]);
  }
});

/* ---------- Init ---------- */
setLanguage(lang(), false);
refreshVoiceOptions();
if ("speechSynthesis" in window) window.speechSynthesis.addEventListener?.("voiceschanged", refreshVoiceOptions);
$("today").textContent = new Date().toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
renderCart();
loadStatus();
const initial = location.hash.replace("#", "");
if (VIEWS.includes(initial) && initial !== "home") showView(initial, false);
