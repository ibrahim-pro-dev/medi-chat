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
  const clean = String(text).replace(/[*\n]+/g, " ").trim();
  if (getGeminiKey()) {
    geminiSpeak(clean).catch(() => browserSpeakNow(clean));
    return;
  }
  browserSpeakNow(clean);
}
function browserSpeakNow(text) {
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

/* ---------- Billing / Counter queue ---------- */
state.queue = [];
state.announcement = { lines: [], idx: -1, playing: false, muted: false, timer: null, audio: null, lastScript: "" };

function queueCountLabel() {
  const n = state.queue.reduce((a, i) => a + (i.quantity || 1), 0);
  return `${n} item${n === 1 ? "" : "s"}`;
}

function ageFlag(ageRange) {
  const a = String(ageRange || "").trim();
  if (!a || /^not specified/i.test(a)) return { flag: false, text: "Age restriction: not specified in source" };
  const nums = a.match(/\d+/g)?.map(Number) || [];
  const min = nums.length ? Math.min(...nums) : null;
  if (min !== null && min < 12) return { flag: true, text: `Age restriction: ${a} ⚠️` };
  return { flag: false, text: `Age info: ${a}` };
}

function queueLine(item) {
  const purpose = String(item.main_use || "purpose source-la clear-aa illa").replace(/\s+/g, " ").trim();
  const name = item.name;
  let line = `${name}, idhu ${purpose.toLowerCase()} ku podradhu.`;
  const age = ageFlag(item.age_range);
  if (age.flag) line += ` Gavanam: idhu ${item.age_range} age group-kku mattum; doctor advice illaama kudukkaadheenga.`;
  return line;
}

function renderQueue() {
  const list = $("queueList");
  $("queueCount").textContent = queueCountLabel();
  if (!state.queue.length) {
    list.innerHTML = '<div class="empty-state">No medicines yet. Search and add a medicine to the queue. 💊</div>';
    return;
  }
  list.innerHTML = state.queue.map((item, i) => {
    const age = ageFlag(item.age_range);
    const active = state.announcement.idx === i ? " speaking" : "";
    return `
    <div class="queue-item${active}" data-i="${i}" draggable="true" aria-label="${esc(item.name)} in queue">
      <button type="button" class="drag-handle" data-action="drag" aria-label="Drag to reorder ${esc(item.name)}" title="Drag to reorder">⋮⋮</button>
      <div class="queue-main">
        <div class="queue-top">
          <strong>${esc(item.name)}</strong>
          <span class="queue-purpose">${esc(item.main_use || "Purpose not specified")}</span>
        </div>
        <div class="queue-meta ${age.flag ? "age-warn" : ""}">${esc(age.text)}</div>
      </div>
      <div class="queue-controls">
        <label class="qty-label">Qty
          <input type="number" min="1" max="99" value="${item.quantity}" data-action="qty" data-i="${i}" aria-label="Quantity for ${esc(item.name)}">
        </label>
        <div class="queue-move">
          <button type="button" class="icon-btn small" data-action="up" data-i="${i}" aria-label="Move ${esc(item.name)} up">↑</button>
          <button type="button" class="icon-btn small" data-action="down" data-i="${i}" aria-label="Move ${esc(item.name)} down">↓</button>
          <button type="button" class="icon-btn small danger" data-action="remove" data-i="${i}" aria-label="Remove ${esc(item.name)}">✕</button>
        </div>
      </div>
    </div>`;
  }).join("");

  list.querySelectorAll("[data-action='qty']").forEach((inp) => {
    inp.addEventListener("change", () => {
      const it = state.queue[Number(inp.dataset.i)];
      if (it) it.quantity = Math.max(1, Math.min(99, Math.floor(Number(inp.value) || 1)));
      renderQueue();
    });
  });
  list.querySelectorAll("button[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const i = Number(btn.dataset.i);
      if (btn.dataset.action === "remove") state.queue.splice(i, 1);
      if (btn.dataset.action === "up" && i > 0) [state.queue[i - 1], state.queue[i]] = [state.queue[i], state.queue[i - 1]];
      if (btn.dataset.action === "down" && i < state.queue.length - 1) [state.queue[i + 1], state.queue[i]] = [state.queue[i], state.queue[i + 1]];
      renderQueue();
    });
  });

  // drag reorder
  let dragIndex = null;
  list.querySelectorAll(".queue-item").forEach((el) => {
    el.addEventListener("dragstart", (e) => { dragIndex = Number(el.dataset.i); el.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; });
    el.addEventListener("dragend", () => { el.classList.remove("dragging"); dragIndex = null; });
    el.addEventListener("dragover", (e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; });
    el.addEventListener("drop", (e) => {
      e.preventDefault();
      const to = Number(el.dataset.i);
      if (dragIndex === null || dragIndex === to) return;
      const [moved] = state.queue.splice(dragIndex, 1);
      state.queue.splice(to, 0, moved);
      renderQueue();
    });
  });
}

function addToQueue(record) {
  const existing = state.queue.find((i) => i.medicine_id === record.id);
  if (existing) { existing.quantity += 1; renderQueue(); toast(`${record.name} quantity increased.`); return; }
  state.queue.push({
    medicine_id: record.id,
    name: record.name,
    main_use: record.main_use || "",
    age_range: record.age_range || "",
    generic: record.generic || "",
    quantity: 1,
  });
  renderQueue();
  toast(`${record.name} added to queue. ✅`);
}

$("detailAdd").addEventListener("click", () => {
  if (!state.selected) return;
  addToQueue(state.selected);
  showView("billing");
});

async function addBySearchInput() {
  const q = $("billSearch").value.trim();
  if (!q) return toast("Medicine name type pannunga.");
  try {
    const data = await api(`/api/search?q=${encodeURIComponent(q)}`);
    const rec = data.results?.[0];
    if (!rec) return toast("Medicine kidaikala. Different name try pannunga.");
    const full = await api(`/api/medicine/${rec.id}`);
    addToQueue(full);
    $("billSearch").value = "";
  } catch (err) { toast(err.message); }
}
$("billAddBtn").addEventListener("click", addBySearchInput);
$("billSearch").addEventListener("keydown", (e) => { if (e.key === "Enter" && $("billSuggestions").hidden) { e.preventDefault(); addBySearchInput(); } });
setupSearch("billSearch", "billSuggestions", async (rec) => {
  try { addToQueue(await api(`/api/medicine/${rec.id}`)); $("billSearch").value = ""; } catch (err) { toast(err.message); }
});

$("clearCart").addEventListener("click", () => { stopAnnouncement(); state.queue = []; renderQueue(); renderPrediction(null); $("billMessage").textContent = ""; toast("Queue cleared."); });

/* ---------- Prediction ---------- */
const CONDITION_RULES = [
  { name: "Cold & fever", keys: ["fever", "cold", "cough", "sneez", "runny nose", "nasal", "congestion", "sore throat", "flu", "body pain", "headache"], weight: 1 },
  { name: "Allergy / rhinitis", keys: ["allerg", "itch", "hives", "rhinitis", "sneez", "runny nose", "watery eyes"], weight: 1 },
  { name: "Pain & inflammation", keys: ["pain", "inflammation", "swelling", "ache", "sprain", "muscle", "back pain", "joint"], weight: 1 },
  { name: "Acidity / gastric discomfort", keys: ["acidity", "acid", "reflux", "gastric", "ulcer", "heartburn", "indigestion", "stomach"], weight: 1.1 },
  { name: "Infection (doctor review needed)", keys: ["antibiotic", "infection", "bacterial", "amoxicillin", "azithromycin", "ciprofloxacin"], weight: 1.2 },
  { name: "Diabetes management", keys: ["diabetes", "insulin", "metformin", "glucose", "blood sugar"], weight: 1.2 },
  { name: "Blood pressure / heart care", keys: ["blood pressure", "hypertension", "bp", "cholesterol", "heart", "cardiac"], weight: 1.1 },
];

function detectConditions(items) {
  const text = items.map((i) => `${i.name} ${i.generic} ${i.main_use}`).join(" ").toLowerCase();
  const scored = CONDITION_RULES.map((r) => {
    const hits = r.keys.filter((k) => text.includes(k));
    return { name: r.name, score: hits.length * r.weight, hits };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score);
  if (!scored.length) return [{ name: "General symptom relief", confidence: "Low", reason: "Selected medicines purpose clear-aa match aagala." }];
  const top = scored.slice(0, 2);
  return top.map((r, idx) => ({
    name: r.name,
    confidence: r.score >= 3 ? "High" : r.score >= 1.5 ? "Medium" : "Low",
    reason: idx === 0 ? "Most medicines indha purpose-kku match aagudhu." : "Second possible reason based on combination.",
  }));
}

function safetyWarnings(items) {
  const warnings = [];
  const text = items.map((i) => `${i.name} ${i.generic} ${i.main_use} ${i.age_range}`).join(" ").toLowerCase();
  const hasAntibiotic = /antibiotic|amoxicillin|azithromycin|ciprofloxacin|infection|bacterial/.test(text);
  const hasPainFever = /fever|pain|paracetamol|acetaminophen/.test(text);
  const hasDiabetes = /diabetes|insulin|metformin|glucose/.test(text);
  const hasBP = /blood pressure|hypertension|\bbp\b|amlodipine|telmisartan/.test(text);
  if (hasAntibiotic && hasPainFever) warnings.push("Antibiotic + fever/pain medicines combination irukku. Infection chance irukkalaam; prescription and dosage doctor/pharmacist kitta confirm pannunga.");
  if (hasDiabetes && hasBP) warnings.push("Diabetes and BP related medicines together irukku. Idhu regular treatment-aa irukkalaam, aana dosage/interaction doctor kitta confirm pannunga.");
  items.forEach((i) => { const age = ageFlag(i.age_range); if (age.flag) warnings.push(`${i.name}: ${i.age_range}. Age restriction irukku, kudukkura mun check pannunga.`); });
  const names = items.map((i) => i.name.toLowerCase());
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) warnings.push("Same medicine repeat aagudhu. Double dosing avoid panna quantity check pannunga.");
  return [...new Set(warnings)].slice(0, 3);
}

function renderPrediction(pred) {
  const el = $("predictionCard");
  if (!pred) {
    el.innerHTML = `<div class="prediction-empty"><div class="prediction-icon" aria-hidden="true">🩺</div><p class="prediction-empty-title">No prediction yet</p><p class="prediction-empty-text">Add medicines and press <strong>Bill &amp; Announce</strong>. MediChat will estimate the likely reason based on the selected combination.</p></div>`;
    return;
  }
  const confClass = (c) => c.toLowerCase();
  el.innerHTML = `
    <div class="prediction-top">
      <div class="prediction-icon" aria-hidden="true">🔎</div>
      <div>
        <p class="prediction-kicker">Based on ${pred.items.length} selected medicine${pred.items.length===1?"":"s"}</p>
        <p class="prediction-title">Likely reason for purchase</p>
      </div>
    </div>
    <div class="prediction-conditions">
      ${pred.conditions.map((c) => `
        <div class="condition-card">
          <div class="condition-row"><strong>${esc(c.name)}</strong><span class="confidence ${confClass(c.confidence)}">${esc(c.confidence)} confidence</span></div>
          <p>${esc(c.reason)}</p>
        </div>`).join("")}
    </div>
    ${pred.warnings.length ? `<div class="prediction-warnings"><strong>⚠️ Safety check</strong><ul>${pred.warnings.map((w)=>`<li>${esc(w)}</li>`).join("")}</ul></div>` : `<div class="prediction-safe">✅ No obvious safety flag from the selected names. Still verify prescription and age restrictions.</div>`}
    <p class="prediction-disclaimer">This is only an estimate based on the medicines selected, not a diagnosis. Please consult a doctor if symptoms continue.</p>`;
}

function buildAnnouncementScript(items, pred) {
  const lines = [];
  lines.push("Vanakkam! Ungaloda medicines-a oru quick-aa sollren.");
  items.forEach((item) => lines.push(queueLine(item)));
  if (pred.conditions.length) {
    const main = pred.conditions[0];
    const second = pred.conditions[1];
    let reason = `Indha combination paatha, ${main.name.toLowerCase()} reason-aa irukkalaam. Confidence ${main.confidence}.`;
    if (second) reason += ` Innonnu possibility: ${second.name.toLowerCase()}, confidence ${second.confidence}.`;
    lines.push(reason);
  }
  if (pred.warnings.length) lines.push("Oru chinna safety note: " + pred.warnings[0]);
  lines.push("Idhu estimate mattum, diagnosis illa. Symptoms continue aana doctor-a consult pannunga.");
  return lines;
}

/* ---------- Gemini TTS + browser fallback ---------- */
function getGeminiKey() { return localStorage.getItem("medichat.geminiKey") || ""; }
function setGeminiKey(v) { localStorage.setItem("medichat.geminiKey", v.trim()); }

async function geminiSpeak(text) {
  const key = getGeminiKey();
  if (!key) throw new Error("No Gemini API key");
  const model = localStorage.getItem("medichat.geminiTtsModel") || "Gemini 3.8 Flash-Lite TTS";
  const prompt = `Speak in a friendly, natural, conversational Tanglish tone, like a helpful pharmacist talking to a customer. Moderate pace, clear pronunciation, no robotic delivery.\n\nText to speak:\n${text}`;
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } }
      },
      model
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message || `Gemini TTS failed (${res.status})`);
  const part = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part) throw new Error("No audio returned by Gemini TTS");
  const mime = part.inlineData.mimeType || "audio/wav";
  const src = makeAudioSrc(mime, part.inlineData.data);
  await playAudio(src);
}

function base64ToBytes(base64) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function pcmToWav(bytes, sampleRate = 24000) {
  const buffer = new ArrayBuffer(44 + bytes.length);
  const view = new DataView(buffer);
  const write = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
  write(0, "RIFF"); view.setUint32(4, 36 + bytes.length, true); write(8, "WAVE");
  write(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  write(36, "data"); view.setUint32(40, bytes.length, true);
  new Uint8Array(buffer, 44).set(bytes);
  return new Blob([buffer], { type: "audio/wav" });
}
function makeAudioSrc(mime, base64) {
  if (/audio\/L16|pcm/i.test(mime)) {
    const m = mime.match(/rate=(\d+)/i);
    const rate = m ? Number(m[1]) : 24000;
    return URL.createObjectURL(pcmToWav(base64ToBytes(base64), rate));
  }
  return `data:${mime};base64,${base64}`;
}
function playAudio(src) {
  return new Promise((resolve, reject) => {
    stopAudioOnly();
    const audio = new Audio(src);
    state.announcement.audio = audio;
    audio.onended = () => { if (src.startsWith("blob:")) URL.revokeObjectURL(src); resolve(); };
    audio.onerror = () => { if (src.startsWith("blob:")) URL.revokeObjectURL(src); reject(new Error("Audio playback failed")); };
    audio.play().catch((e) => { if (src.startsWith("blob:")) URL.revokeObjectURL(src); reject(e); });
  });
}

function browserSpeak(text) {
  return new Promise((resolve, reject) => {
    if (!("speechSynthesis" in window)) return reject(new Error("Speech not supported"));
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(String(text).replace(/[*#]/g, " "));
    u.lang = "en-IN";
    u.rate = Number(localStorage.getItem("medichat.rate") || 0.95);
    const voices = window.speechSynthesis.getVoices();
    const match = pickVoice(voices, "en-IN") || voices.find((v) => /en/i.test(v.lang));
    if (match) u.voice = match;
    u.onend = resolve;
    u.onerror = (e) => reject(new Error(e.error || "speech error"));
    window.speechSynthesis.speak(u);
  });
}

async function speakLine(text) {
  if (state.announcement.muted) return;
  try {
    if (getGeminiKey()) await geminiSpeak(text);
    else await browserSpeak(text);
  } catch (err) {
    // fallback to browser if Gemini fails
    if (getGeminiKey()) {
      try { await browserSpeak(text); return; } catch (_) {}
    }
    console.warn("TTS error", err);
  }
}

function stopAudioOnly() {
  if (state.announcement.audio) { state.announcement.audio.pause(); state.announcement.audio.src = ""; state.announcement.audio = null; }
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}
function stopAnnouncement() {
  state.announcement.playing = false;
  state.announcement.idx = -1;
  clearTimeout(state.announcement.timer);
  stopAudioOnly();
  renderQueue();
}
async function playAnnouncement(items, lines) {
  stopAnnouncement();
  state.announcement.lines = lines;
  state.announcement.lastScript = lines.join("\n");
  state.announcement.playing = true;
  $("billReplayBtn").disabled = false;
  // line 0 = intro, next N = queue items, rest = prediction/safety/disclaimer
  for (let i = 0; i < lines.length; i++) {
    if (!state.announcement.playing) return;
    const queueIdx = i >= 1 && i <= items.length ? i - 1 : -1;
    state.announcement.idx = queueIdx;
    renderQueue();
    $("billMessage").textContent = `Speaking ${i + 1}/${lines.length}…`;
    if (!state.announcement.muted) await speakLine(lines[i]);
    else await new Promise((r) => { state.announcement.timer = setTimeout(r, 500); });
  }
  state.announcement.playing = false;
  state.announcement.idx = -1;
  renderQueue();
  $("billMessage").textContent = state.announcement.muted ? "Announcement finished (muted)." : "Announcement finished. ✅";
}

$("billAnnounceBtn").addEventListener("click", async () => {
  if (!state.queue.length) return toast("Queue empty. Add medicines first.");
  stopAnnouncement();
  const pred = { items: [...state.queue], conditions: detectConditions(state.queue), warnings: safetyWarnings(state.queue) };
  state.lastPrediction = pred;
  renderPrediction(pred);
  const lines = buildAnnouncementScript(state.queue, pred);
  await playAnnouncement([...state.queue], lines);
});

$("billReplayBtn").addEventListener("click", async () => {
  if (!state.announcement.lastScript) return toast("Bill pannina piragu replay available.");
  const lines = state.announcement.lastScript.split("\n").filter(Boolean);
  await playAnnouncement(state.lastPrediction?.items || [...state.queue], lines);
});

$("billMuteBtn").addEventListener("click", () => {
  state.announcement.muted = !state.announcement.muted;
  $("billMuteBtn").setAttribute("aria-pressed", String(state.announcement.muted));
  $("billMuteBtn").textContent = state.announcement.muted ? "🔇 Unmute" : "🔊 Mute";
  if (state.announcement.muted) stopAudioOnly();
  toast(state.announcement.muted ? "Voice muted." : "Voice unmuted.");
});

async function loadBills() {
  $("billHistory").innerHTML = skeletonBlock(2);
  try {
    const data = await api("/api/bills");
    $("billHistory").innerHTML = data.bills.length
      ? data.bills.map((b) => `<div class="bill-history-item"><span>Bill #${b.id} · ${esc(b.worker_name)}</span><strong>${Number(b.total).toFixed(2)}</strong></div>`).join("")
      : '<div class="empty-state">No bills yet.</div>';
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
$("geminiTtsKey").value = localStorage.getItem("medichat.geminiKey") || "";
$("geminiTtsModel").value = localStorage.getItem("medichat.geminiTtsModel") || "Gemini 3.8 Flash-Lite TTS";
$("saveGeminiKey").addEventListener("click", () => {
  localStorage.setItem("medichat.geminiKey", $("geminiTtsKey").value.trim());
  localStorage.setItem("medichat.geminiTtsModel", $("geminiTtsModel").value.trim() || "Gemini 3.8 Flash-Lite TTS");
  toast("TTS settings saved.");
});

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
renderQueue();
loadStatus();
const initial = location.hash.replace("#", "");
if (VIEWS.includes(initial) && initial !== "home") showView(initial, false);
