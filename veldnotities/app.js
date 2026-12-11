"use strict";
/* Veldnotities — persoonlijk kladblok voor snelle observatienotities onderweg.
   Volledig los van recherche-ae-portaal en van het Beheerportaal: enkel bedoeld
   voor één gebruiker (de leidinggevende zelf). Hergebruikt hetzelfde Firebase-
   project (geen nieuw project nodig), maar met eigen, aparte collecties:
     - veldnotities_toegang/code   -> { waarde: "<TOEGANGSCODE>" }  (1x manueel aanmaken in console)
     - veldnotities_notities       -> de kladnotities zelf
   Zie de meegeleverde uitleg voor de Firestore-rules die hiervoor nodig zijn. */

const APP_BUILD = "2026-12-11-r2";

const firebaseConfig = {
  apiKey: "AIzaSyB_Q-jkV6Z41e8vH5V_SOmD95CHgxCry2o",
  authDomain: "belgiepd-recherche.firebaseapp.com",
  projectId: "belgiepd-recherche",
  storageBucket: "belgiepd-recherche.firebasestorage.app",
  messagingSenderId: "447517609100",
  appId: "1:447517609100:web:aa2673a41e4ccde1d83fa9"
};

const CATEGORIEEN = [
  "Observatie",
  "Sanctie",
  "Belangrijke notitie",
  "Algemene notitie",
  "Dienstactiviteit",
  "Beperking van specialisatie",
  "Promotievoorstel",
  "Voordracht tot ereteken/medaille",
  "Activiteitenping"
];

const LS_KEY = "vn_ontgrendeld";

let db = null, toegangRef = null, notitiesRef = null;
let firebaseFout = false;

try {
  firebase.initializeApp(firebaseConfig);
  db = firebase.firestore();
  toegangRef = db.collection("veldnotities_toegang").doc("code");
  notitiesRef = db.collection("veldnotities_notities");
} catch (err) {
  console.error("Firebase kon niet initialiseren:", err);
  firebaseFout = true;
}

let notities = [];       // live cache, elk item { id, ...data }
let notitiesKlaar = false;
let bewerkId = null;     // als niet-null: snelinvoer-formulier bewerkt dit bestaande document i.p.v. een nieuw aan te maken
let huidigTab = "invoer";

const $ = (id) => document.getElementById(id);

function toast(msg){
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("toon");
  clearTimeout(toast._tm);
  toast._tm = setTimeout(() => t.classList.remove("toon"), 2200);
}

function escapeHtml(str){
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function normCode(c){ return String(c || "").trim().toUpperCase(); }

function toLocalInputValue(d){
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fromLocalInputValue(str){
  if (!str) return new Date();
  const [datum, tijd] = str.split("T");
  const [j, m, d] = datum.split("-").map(Number);
  const [u, mi] = (tijd || "00:00").split(":").map(Number);
  return new Date(j, m - 1, d, u, mi, 0, 0);
}
function fmtKort(d){
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth()+1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* ---------------- Toegang (eenvoudige, eenmalige code — geen ledenbeheer) ---------------- */

// Meldt de browser onzichtbaar anoniem aan bij Firebase (los van de eigen toegangscode hieronder) —
// dit is nodig omdat de Firestore-rules "request.auth != null" vereisen, ook al om het document met
// de toegangscode zelf te mogen lezen. Wordt maar één keer echt uitgevoerd; latere aanroepen krijgen
// dezelfde (reeds opgeloste of lopende) belofte terug.
let aangemeldPromise = null;
function zorgDatAangemeldBent(){
  if (!aangemeldPromise){
    aangemeldPromise = firebase.auth().signInAnonymously().catch((err) => {
      console.error("Anonieme aanmelding bij Firebase mislukt:", err);
      aangemeldPromise = null; // bij een volgende poging opnieuw proberen i.p.v. de mislukking te onthouden
      throw err;
    });
  }
  return aangemeldPromise;
}

function initGate(){
  zorgDatAangemeldBent(); // alvast starten, nog voor de gebruiker iets intypt
  if (localStorage.getItem(LS_KEY) === "1"){
    ontgrendelApp();
    return;
  }
  $("gBtn").addEventListener("click", probeerOntgrendelen);
  $("gCode").addEventListener("keydown", (e) => { if (e.key === "Enter") probeerOntgrendelen(); });
}

function probeerOntgrendelen(){
  if (firebaseFout){ $("gErr").textContent = "Firebase kon niet initialiseren. Herlaad de pagina."; return; }
  const ingevoerd = normCode($("gCode").value);
  if (!ingevoerd){ $("gErr").textContent = "Vul een code in."; return; }
  $("gBtn").disabled = true;
  $("gErr").textContent = "";
  zorgDatAangemeldBent().then(() => toegangRef.get()).then((snap) => {
    $("gBtn").disabled = false;
    if (!snap.exists){
      $("gErr").textContent = "Nog geen toegangscode ingesteld (zie installatie-uitleg).";
      return;
    }
    const juist = normCode(snap.data().waarde);
    if (ingevoerd === juist){
      localStorage.setItem(LS_KEY, "1");
      ontgrendelApp();
    } else {
      $("gErr").textContent = "Foute code.";
    }
  }).catch((err) => {
    $("gBtn").disabled = false;
    console.error("Controle van toegangscode mislukt:", err);
    $("gErr").textContent = "Controleren mislukt. Controleer je internetverbinding.";
  });
}

function ontgrendelApp(){
  $("gate").style.display = "none";
  $("app").style.display = "block";
  $("tabs").style.display = "flex";
  startAuthEnSync();
  initInvoerScherm();
  initOverzichtScherm();
  initVerslagScherm();
  wireTabs();
}

/* ---------------- Firebase: anonieme auth (nodig voor Firestore-rules) + live sync ---------------- */

function startAuthEnSync(){
  if (firebaseFout) return;
  zorgDatAangemeldBent().then(() => {
    notitiesRef.onSnapshot((snap) => {
      notities = [];
      snap.forEach((doc) => notities.push(Object.assign({ id: doc.id }, doc.data())));
      notitiesKlaar = true;
      vulNaamSuggesties();
      if (huidigTab === "overzicht") renderOverzicht();
      if (huidigTab === "verslag") vulPersoonSelect();
    }, (err) => {
      console.error("Live-synchronisatie van notities mislukt:", err);
      toast("Synchroniseren mislukt — controleer je verbinding.");
    });
  }).catch((err) => {
    console.error("Anonieme aanmelding bij Firebase mislukt:", err);
    toast("Verbinden met Firebase mislukt.");
  });
}

/* ---------------- Tabs ---------------- */

function wireTabs(){
  document.querySelectorAll(".tab").forEach((tabEl) => {
    tabEl.addEventListener("click", () => schakelTab(tabEl.dataset.tab));
  });
}
function schakelTab(naam){
  huidigTab = naam;
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("actief", t.dataset.tab === naam));
  $("scherm-invoer").style.display = naam === "invoer" ? "block" : "none";
  $("scherm-overzicht").style.display = naam === "overzicht" ? "block" : "none";
  $("scherm-verslag").style.display = naam === "verslag" ? "block" : "none";
  if (naam === "overzicht") renderOverzicht();
  if (naam === "verslag") vulPersoonSelect();
}

/* ---------------- Snelinvoer ---------------- */

function initInvoerScherm(){
  const sel = $("iCategorie");
  sel.innerHTML = CATEGORIEEN.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
  sel.addEventListener("change", updateScoreZichtbaarheid);
  updateScoreZichtbaarheid();
  zetTijdNaarNu();
  $("iBtn").addEventListener("click", opslaanNotitie);
}
function updateScoreZichtbaarheid(){
  $("iScoreWrap").style.display = $("iCategorie").value === "Observatie" ? "block" : "none";
}
function zetTijdNaarNu(){
  $("iTijd").value = toLocalInputValue(new Date());
}
function vulNaamSuggesties(){
  const namen = Array.from(new Set(notities.map((n) => n.naam).filter(Boolean))).sort((a, b) => a.localeCompare(b, "nl"));
  $("naamSuggesties").innerHTML = namen.map((n) => `<option value="${escapeHtml(n)}">`).join("");
}

function leesInvoerformulier(){
  const naam = $("iNaam").value.trim();
  const categorie = $("iCategorie").value;
  const scoreRaw = $("iScore").value;
  const score = ($("iScoreWrap").style.display !== "none" && scoreRaw !== "") ? Math.max(0, Math.min(10, Number(scoreRaw))) : null;
  const tekst = $("iTekst").value.trim();
  const tijdstip = fromLocalInputValue($("iTijd").value);
  return { naam, categorie, score, tekst, tijdstip };
}

function opslaanNotitie(){
  if (firebaseFout){ toast("Firebase niet beschikbaar."); return; }
  const data = leesInvoerformulier();
  if (!data.naam){ $("iErr").textContent = "Vul een naam in."; return; }
  if (!data.tekst){ $("iErr").textContent = "Vul een notitie in."; return; }
  $("iErr").textContent = "";
  $("iBtn").disabled = true;

  const payload = {
    naam: data.naam,
    categorie: data.categorie,
    score: data.score,
    tekst: data.tekst,
    tijdstip: firebase.firestore.Timestamp.fromDate(data.tijdstip),
    verwerkt: false
  };

  const klaar = () => {
    $("iBtn").disabled = false;
    toast(bewerkId ? "Notitie bijgewerkt." : "Opgeslagen.");
    const vorigeNaam = data.naam;
    resetInvoerformulier();
    $("iNaam").value = vorigeNaam; // zelfde collega: vaak volgen meerdere notities snel na elkaar
    $("iTekst").focus();
  };
  const faal = (err) => {
    $("iBtn").disabled = false;
    console.error("Opslaan van notitie mislukt:", err);
    $("iErr").textContent = "Opslaan mislukt. Controleer je internetverbinding.";
  };

  if (bewerkId){
    notitiesRef.doc(bewerkId).update(payload).then(klaar).catch(faal);
  } else {
    payload.aangemaakt = firebase.firestore.FieldValue.serverTimestamp();
    notitiesRef.add(payload).then(klaar).catch(faal);
  }
}

function resetInvoerformulier(){
  bewerkId = null;
  $("iNaam").value = "";
  $("iCategorie").value = "Observatie";
  $("iScore").value = "";
  $("iTekst").value = "";
  updateScoreZichtbaarheid();
  zetTijdNaarNu();
  $("iBtn").textContent = "Opslaan & volgende";
}

function bewerkNotitie(id){
  const n = notities.find((x) => x.id === id);
  if (!n) return;
  bewerkId = id;
  $("iNaam").value = n.naam || "";
  $("iCategorie").value = n.categorie || "Observatie";
  updateScoreZichtbaarheid();
  $("iScore").value = (n.score === null || n.score === undefined) ? "" : n.score;
  $("iTekst").value = n.tekst || "";
  $("iTijd").value = toLocalInputValue(n.tijdstip && n.tijdstip.toDate ? n.tijdstip.toDate() : new Date());
  $("iBtn").textContent = "Wijziging opslaan";
  schakelTab("invoer");
  $("iTekst").focus();
}

/* ---------------- Overzicht ---------------- */

function initOverzichtScherm(){
  $("oFilterPeriode").addEventListener("change", renderOverzicht);
  $("oFilterStatus").addEventListener("change", renderOverzicht);
}

function gefilterdeNotities(){
  const periode = $("oFilterPeriode").value;
  const status = $("oFilterStatus").value;
  const nu = new Date();
  return notities.filter((n) => {
    if (status === "open" && n.verwerkt) return false;
    if (periode === "alle") return true;
    const t = n.tijdstip && n.tijdstip.toDate ? n.tijdstip.toDate() : new Date(0);
    if (periode === "vandaag"){
      return t.getFullYear() === nu.getFullYear() && t.getMonth() === nu.getMonth() && t.getDate() === nu.getDate();
    }
    if (periode === "7d"){
      return (nu - t) <= 7 * 24 * 60 * 60 * 1000;
    }
    return true;
  });
}

function renderOverzicht(){
  const wrap = $("oLijst");
  if (!notitiesKlaar){ wrap.innerHTML = `<p class="muted">Laden...</p>`; return; }
  const lijst = gefilterdeNotities();
  if (!lijst.length){ wrap.innerHTML = `<p class="muted">Geen notities voor dit filter.</p>`; return; }

  const perPersoon = new Map();
  lijst.forEach((n) => {
    const key = n.naam || "(onbekend)";
    if (!perPersoon.has(key)) perPersoon.set(key, []);
    perPersoon.get(key).push(n);
  });
  const sortT = (n) => (n.tijdstip && n.tijdstip.toDate ? n.tijdstip.toDate().getTime() : 0);
  const namenGesorteerd = Array.from(perPersoon.keys()).sort((a, b) => {
    const laatsteA = Math.max(...perPersoon.get(a).map(sortT));
    const laatsteB = Math.max(...perPersoon.get(b).map(sortT));
    return laatsteB - laatsteA;
  });

  let html = "";
  namenGesorteerd.forEach((naam) => {
    const items = perPersoon.get(naam).slice().sort((a, b) => sortT(b) - sortT(a));
    html += `<div class="groep-kop">${escapeHtml(naam)} <span class="muted">(${items.length})</span></div>`;
    items.forEach((n) => {
      const t = n.tijdstip && n.tijdstip.toDate ? n.tijdstip.toDate() : null;
      html += `
        <div class="notitie">
          <div class="notitie-top">
            <span class="notitie-meta">${t ? fmtKort(t) : ""} &middot; ${escapeHtml(n.categorie || "")}</span>
            <span>
              ${n.score !== null && n.score !== undefined ? `<span class="pill pill-score">${escapeHtml(n.score)}/10</span> ` : ""}
              ${n.verwerkt ? `<span class="pill pill-verwerkt">verwerkt</span>` : ""}
            </span>
          </div>
          <div class="notitie-tekst">${escapeHtml(n.tekst)}</div>
          <div class="notitie-acties">
            <button class="btn btn-sm" data-actie="bewerk" data-id="${n.id}">Bewerken</button>
            <button class="btn btn-sm" data-actie="verwerkt" data-id="${n.id}">${n.verwerkt ? "Markeer open" : "Markeer verwerkt"}</button>
            <button class="btn btn-sm btn-danger" data-actie="verwijder" data-id="${n.id}">Verwijderen</button>
          </div>
        </div>`;
    });
  });
  wrap.innerHTML = html;

  wrap.querySelectorAll("button[data-actie]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.id;
      const actie = btn.dataset.actie;
      if (actie === "bewerk") bewerkNotitie(id);
      if (actie === "verwerkt") toggleVerwerkt(id);
      if (actie === "verwijder") verwijderNotitie(id);
    });
  });
}

function toggleVerwerkt(id){
  const n = notities.find((x) => x.id === id);
  if (!n) return;
  notitiesRef.doc(id).update({ verwerkt: !n.verwerkt }).catch((err) => {
    console.error("Status wijzigen mislukt:", err);
    toast("Wijzigen mislukt.");
  });
}
function verwijderNotitie(id){
  if (!confirm("Deze notitie definitief verwijderen?")) return;
  notitiesRef.doc(id).delete().then(() => toast("Verwijderd.")).catch((err) => {
    console.error("Verwijderen mislukt:", err);
    toast("Verwijderen mislukt.");
  });
}

/* ---------------- Verslag ---------------- */

function initVerslagScherm(){
  $("vGenBtn").addEventListener("click", genereerVerslag);
  $("vKopieerBtn").addEventListener("click", kopieerVerslag);
  $("vMarkeerBtn").addEventListener("click", markeerVerslagVerwerkt);
}

function vulPersoonSelect(){
  const sel = $("vPersoon");
  const open = notities.filter((n) => !n.verwerkt);
  const namen = Array.from(new Set(open.map((n) => n.naam).filter(Boolean))).sort((a, b) => a.localeCompare(b, "nl"));
  const huidige = sel.value;
  sel.innerHTML = `<option value="__alle__">Alle nog te verwerken notities (${open.length})</option>` +
    namen.map((n) => {
      const aantal = open.filter((x) => x.naam === n).length;
      return `<option value="${escapeHtml(n)}">${escapeHtml(n)} (${aantal})</option>`;
    }).join("");
  if (huidige && [...sel.options].some((o) => o.value === huidige)) sel.value = huidige;
}

let vLaatsteIds = [];

function genereerVerslag(){
  const keuze = $("vPersoon").value;
  const open = notities.filter((n) => !n.verwerkt);
  const sortT = (n) => (n.tijdstip && n.tijdstip.toDate ? n.tijdstip.toDate().getTime() : 0);

  let tekst = "";
  let ids = [];

  if (keuze === "__alle__"){
    const perPersoon = new Map();
    open.forEach((n) => {
      const key = n.naam || "(onbekend)";
      if (!perPersoon.has(key)) perPersoon.set(key, []);
      perPersoon.get(key).push(n);
    });
    const namen = Array.from(perPersoon.keys()).sort((a, b) => a.localeCompare(b, "nl"));
    namen.forEach((naam) => {
      const items = perPersoon.get(naam).slice().sort((a, b) => sortT(a) - sortT(b));
      tekst += `${naam}\n${"-".repeat(naam.length)}\n`;
      items.forEach((n) => { tekst += regelVoorNotitie(n) + "\n"; ids.push(n.id); });
      tekst += "\n";
    });
    if (!open.length) tekst = "Geen openstaande notities.";
  } else {
    const items = open.filter((n) => n.naam === keuze).sort((a, b) => sortT(a) - sortT(b));
    tekst += `${keuze}\n${"-".repeat(keuze.length)}\n`;
    items.forEach((n) => { tekst += regelVoorNotitie(n) + "\n"; ids.push(n.id); });
    if (!items.length) tekst = `Geen openstaande notities voor ${keuze}.`;
  }

  vLaatsteIds = ids;
  $("vTekst").textContent = tekst.trim();
  $("vResultaat").style.display = "block";
  $("vMarkeerBtn").disabled = ids.length === 0;
}

function regelVoorNotitie(n){
  const t = n.tijdstip && n.tijdstip.toDate ? n.tijdstip.toDate() : null;
  const scoreDeel = (n.score !== null && n.score !== undefined) ? `, score ${n.score}/10` : "";
  return `[${t ? fmtKort(t) : "?"}] ${n.categorie}${scoreDeel}: ${n.tekst}`;
}

function kopieerVerslag(){
  const tekst = $("vTekst").textContent;
  if (!tekst) return;
  navigator.clipboard.writeText(tekst).then(() => toast("Gekopieerd naar klembord.")).catch(() => {
    toast("Kopiëren niet gelukt — selecteer de tekst manueel.");
  });
}

function markeerVerslagVerwerkt(){
  if (!vLaatsteIds.length) return;
  if (!confirm(`${vLaatsteIds.length} notitie(s) markeren als verwerkt?`)) return;
  const batch = db.batch();
  vLaatsteIds.forEach((id) => batch.update(notitiesRef.doc(id), { verwerkt: true }));
  batch.commit().then(() => {
    toast("Gemarkeerd als verwerkt.");
    vLaatsteIds = [];
    $("vMarkeerBtn").disabled = true;
  }).catch((err) => {
    console.error("Markeren als verwerkt mislukt:", err);
    toast("Markeren mislukt.");
  });
}

/* ---------------- Start ---------------- */

document.addEventListener("DOMContentLoaded", initGate);
console.log("Veldnotities build:", APP_BUILD);
