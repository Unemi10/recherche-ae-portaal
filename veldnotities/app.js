"use strict";
/* Veldnotities — persoonlijk kladblok voor snelle observatienotities onderweg.
   Volledig los van recherche-ae-portaal en van het Beheerportaal: enkel bedoeld
   voor één gebruiker (de leidinggevende zelf). Hergebruikt hetzelfde Firebase-
   project (geen nieuw project nodig), maar met eigen, aparte collecties:
     - veldnotities_toegang/code   -> { waarde: "<TOEGANGSCODE>" }  (1x manueel aanmaken in console)
     - veldnotities_notities       -> de kladnotities zelf
     - veldnotities_personeel/lijst -> { personen: [{roepnummer, naam, reeks}, ...] }  (zie Personeel-tab)
   Zie de meegeleverde uitleg voor de Firestore-rules die hiervoor nodig zijn. */

const APP_BUILD = "2026-12-11-r33";

const firebaseConfig = {
  apiKey: "AIzaSyB_Q-jkV6Z41e8vH5V_SOmD95CHgxCry2o",
  authDomain: "belgiepd-recherche.firebaseapp.com",
  projectId: "belgiepd-recherche",
  storageBucket: "belgiepd-recherche.firebasestorage.app",
  messagingSenderId: "447517609100",
  appId: "1:447517609100:web:aa2673a41e4ccde1d83fa9"
};

// Er is maar één soort notitie: observaties. "categorie" blijft in het datamodel staan (vast op
// "Observatie") zodat er later, zonder migratie, alsnog andere soorten bij kunnen als dat ooit nodig is.

const LS_KEY = "vn_ontgrendeld";
const THEMA_KEY = "vn_thema";

let db = null, toegangRef = null, notitiesRef = null, personeelRef = null, archiefRef = null;
let firebaseFout = false;

try {
  firebase.initializeApp(firebaseConfig);
  db = firebase.firestore();
  toegangRef = db.collection("veldnotities_toegang").doc("code");
  notitiesRef = db.collection("veldnotities_notities");
  personeelRef = db.collection("veldnotities_personeel").doc("lijst");
  archiefRef = db.collection("veldnotities_archief");
} catch (err) {
  console.error("Firebase kon niet initialiseren:", err);
  firebaseFout = true;
}

let notities = [];       // live cache, elk item { id, ...data }
let notitiesKlaar = false;
let personeelPersonen = []; // handmatig bijgehouden lijst van { roepnummer, naam, reeks } (zie Personeel-tab)
let archiefItems = [];   // bewaarde, door AI herschreven verslagen — { id, namen:[...], tekst, aangemaakt }
let archiefKlaar = false;
let aBewerkId = null;    // als niet-null: dit gearchiveerde verslag staat in de lijst open om te bewerken
let bewerkId = null;     // als niet-null: snelinvoer-formulier bewerkt dit bestaande document i.p.v. een nieuw aan te maken
let bewerkPersoonIndex = null; // als niet-null: personeelsformulier bewerkt dit bestaande item i.p.v. een nieuw item toe te voegen
let huidigTab = "werk";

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

// Europees datumformaat ("DD/MM/JJJJ om HH:MM") voor het tijdstip-veld bij Snelinvoer — bewust
// een eigen tekstveld i.p.v. een native datetime-picker, zodat de weergave niet afhangt van de
// taal/regio-instellingen van de browser/telefoon.
function fmtEuropees(d){
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth()+1)}/${d.getFullYear()} om ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function parseEuropees(str){
  const m = String(str || "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+om\s+(\d{1,2}):(\d{2})$/i);
  if (!m) return null;
  const dag = Number(m[1]), maand = Number(m[2]), jaar = Number(m[3]), uur = Number(m[4]), minuut = Number(m[5]);
  if (maand < 1 || maand > 12 || dag < 1 || dag > 31 || uur > 23 || minuut > 59) return null;
  const d = new Date(jaar, maand - 1, dag, uur, minuut, 0, 0);
  if (d.getDate() !== dag || d.getMonth() !== maand - 1 || d.getFullYear() !== jaar) return null; // bv. 31/02 bestaat niet
  return d;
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

function initThema(){
  $("themaBtn").addEventListener("click", () => {
    const licht = document.documentElement.getAttribute("data-thema") === "licht";
    if (licht){
      document.documentElement.removeAttribute("data-thema");
      localStorage.setItem(THEMA_KEY, "donker");
    } else {
      document.documentElement.setAttribute("data-thema", "licht");
      localStorage.setItem(THEMA_KEY, "licht");
    }
  });
}

function initUitloggen(){
  $("uitlogBtn").addEventListener("click", () => {
    bevestig("Uitloggen? Je moet dan opnieuw de toegangscode intypen.").then((ok) => {
      if (!ok) return;
      localStorage.removeItem(LS_KEY);
      location.reload();
    });
  });
}

// Klein statuslampje in de topbalk: groen = verbonden, amber = bezig/onbekend, rood = probleem
// (geen internet, of Firebase/Firestore niet bereikbaar).
function zetStatus(status){
  const dot = $("statusDot");
  dot.classList.remove("status-ok", "status-fout", "status-bezig");
  if (status === "ok"){
    dot.classList.add("status-ok");
    dot.title = "Verbonden.";
  } else if (status === "fout"){
    dot.classList.add("status-fout");
    dot.title = "Geen verbinding — wijzigingen worden niet gesynchroniseerd.";
  } else {
    dot.classList.add("status-bezig");
    dot.title = "Verbinding wordt gecontroleerd...";
  }
  // De balk enkel tonen als je al voorbij het toegangsscherm bent — anders zou hij over de
  // inlogkaart heen staan terwijl er nog niets te synchroniseren valt.
  const appZichtbaar = $("app").style.display === "block";
  const offline = status === "fout" && appZichtbaar;
  $("offlineBalk").style.display = offline ? "block" : "none";
  document.body.classList.toggle("offline", offline);
}

function initStatusDot(){
  if (!navigator.onLine) zetStatus("fout");
  window.addEventListener("online", () => zetStatus("bezig"));
  window.addEventListener("offline", () => zetStatus("fout"));
}

// Zet het build-nummer (bv. "r30") achteraan het merknaam-onderschrift in de topbalk, zodat je
// in één oogopslag ziet of je de laatste versie gebruikt na een herpublicatie.
function toonBuildVersie(){
  const stukjes = APP_BUILD.split("-");
  const versie = stukjes[stukjes.length - 1];
  const small = document.querySelector(".topbar .merk small");
  if (small && versie) small.textContent += ` · ${versie}`;
}

/* ---------------- Bevestigingsvenster (vervangt de ingebouwde browser-confirm) ---------------- */

// Toont een bevestigingskaart in de stijl van de rest van de app i.p.v. de lelijke, native
// confirm()-popup van de browser. Geeft een Promise<boolean> terug: true = bevestigd.
function bevestig(vraag){
  return new Promise((resolve) => {
    const overlay = $("modalOverlay");
    const annuleerBtn = $("modalAnnuleerBtn");
    const bevestigBtn = $("modalBevestigBtn");
    $("modalTekst").textContent = vraag;
    overlay.style.display = "flex";

    const sluit = (antwoord) => {
      overlay.style.display = "none";
      annuleerBtn.removeEventListener("click", opAnnuleer);
      bevestigBtn.removeEventListener("click", opBevestig);
      overlay.removeEventListener("click", opOverlayKlik);
      document.removeEventListener("keydown", opToets);
      resolve(antwoord);
    };
    const opAnnuleer = () => sluit(false);
    const opBevestig = () => sluit(true);
    const opOverlayKlik = (ev) => { if (ev.target === overlay) sluit(false); };
    const opToets = (ev) => { if (ev.key === "Escape") sluit(false); if (ev.key === "Enter") sluit(true); };

    annuleerBtn.addEventListener("click", opAnnuleer);
    bevestigBtn.addEventListener("click", opBevestig);
    overlay.addEventListener("click", opOverlayKlik);
    document.addEventListener("keydown", opToets);
    bevestigBtn.focus();
  });
}

function initToonCode(){
  $("gToonBtn").addEventListener("click", () => {
    const getoond = $("gCode").type === "text";
    $("gCode").type = getoond ? "password" : "text";
    $("gToonBtn").classList.toggle("getoond", !getoond);
  });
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
  $("topbar").style.display = "flex";
  startAuthEnSync();
  initInvoerScherm();
  initOverzichtScherm();
  initVerslagScherm();
  initPersoneelScherm();
  wireTabs();
  schakelTab("werk");
}

/* ---------------- Firebase: anonieme auth (nodig voor Firestore-rules) + live sync ---------------- */

function startAuthEnSync(){
  if (firebaseFout) return;
  zorgDatAangemeldBent().then(() => {
    notitiesRef.onSnapshot((snap) => {
      notities = [];
      snap.forEach((doc) => notities.push(Object.assign({ id: doc.id }, doc.data())));
      notitiesKlaar = true;
      zetStatus("ok");
      vulNaamSuggesties();
      if (huidigTab === "werk") renderOverzicht();
    }, (err) => {
      console.error("Live-synchronisatie van notities mislukt:", err);
      zetStatus("fout");
      toast("Synchroniseren mislukt — controleer je verbinding.");
    });
    personeelRef.onSnapshot((doc) => {
      personeelPersonen = (doc.exists && Array.isArray(doc.data().personen)) ? doc.data().personen : [];
      vulNaamSuggesties();
      renderPersoneelLijst();
    }, (err) => {
      console.error("Live-synchronisatie van personeelslijst mislukt:", err);
    });
    archiefRef.onSnapshot((snap) => {
      archiefItems = [];
      snap.forEach((doc) => archiefItems.push(Object.assign({ id: doc.id }, doc.data())));
      archiefItems.sort((a, b) => tijdVanArchiefitem(b) - tijdVanArchiefitem(a));
      archiefKlaar = true;
      renderArchief();
    }, (err) => {
      console.error("Live-synchronisatie van verslagarchief mislukt:", err);
    });
  }).catch((err) => {
    console.error("Anonieme aanmelding bij Firebase mislukt:", err);
    zetStatus("fout");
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
  $("scherm-werk").style.display = naam === "werk" ? "block" : "none";
  $("scherm-verslag").style.display = naam === "verslag" ? "block" : "none";
  $("scherm-personeel").style.display = naam === "personeel" ? "block" : "none";
  if (naam === "werk") renderOverzicht();
}

/* ---------------- Snelinvoer ---------------- */

let iTijdDirty = false; // true zodra het veld een specifiek (niet "nu") tijdstip bevat

function initInvoerScherm(){
  zetTijdNaarNu();
  $("iBtn").addEventListener("click", opslaanNotitie);
  $("iTijd").addEventListener("input", () => { iTijdDirty = true; });
  // Enter slaat meteen op (Shift+Enter blijft een nieuwe regel geven voor wie toch meer wil typen)
  $("iTekst").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey){
      ev.preventDefault();
      opslaanNotitie();
    }
  });
  // Houdt het tijdstip-veld "live" op de huidige tijd zolang de gebruiker het niet zelf aanpaste
  // en er niet in aan het typen is — anders bleef het scherm het tijdstip van het openen tonen,
  // ook als de invoer pas veel later effectief opgeslagen werd.
  setInterval(() => {
    if (!iTijdDirty && document.activeElement !== $("iTijd")) zetTijdNaarNu();
  }, 15000);
}
function zetTijdNaarNu(){
  $("iTijd").value = fmtEuropees(new Date());
  iTijdDirty = false;
}
function vulNaamSuggesties(){
  const uitPersoneel = personeelPersonen.map((p) => `${p.roepnummer} - ${p.naam}`.trim());
  const gebruikt = notities.map((n) => n.naam).filter(Boolean);
  const namen = Array.from(new Set([...uitPersoneel, ...gebruikt])).sort((a, b) => a.localeCompare(b, "nl"));
  $("naamSuggesties").innerHTML = namen.map((n) => `<option value="${escapeHtml(n)}">`).join("");
}

function leesInvoerformulier(){
  const naam = $("iNaam").value.trim();
  const scoreRaw = $("iScore").value;
  const score = (scoreRaw !== "") ? Math.max(0, Math.min(10, Number(scoreRaw))) : null;
  const tekst = $("iTekst").value.trim();
  const tijdstip = parseEuropees($("iTijd").value);
  return { naam, categorie: "Observatie", score, tekst, tijdstip };
}

function opslaanNotitie(){
  if (firebaseFout){ toast("Firebase niet beschikbaar."); return; }
  const data = leesInvoerformulier();
  if (!data.naam){ $("iErr").textContent = "Vul een naam in."; return; }
  if (!data.tekst){ $("iErr").textContent = "Vul een notitie in."; return; }
  if (!data.tijdstip){ $("iErr").textContent = "Ongeldig tijdstip — gebruik het formaat DD/MM/JJJJ om HH:MM."; return; }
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
    $("iErr").textContent = `Opslaan mislukt: ${err && err.message ? err.message : "controleer je internetverbinding."}`;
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
  $("iScore").value = "";
  $("iTekst").value = "";
  zetTijdNaarNu();
  $("iBtn").textContent = "Opslaan & volgende";
}

function bewerkNotitie(id){
  const n = notities.find((x) => x.id === id);
  if (!n) return;
  bewerkId = id;
  $("iNaam").value = n.naam || "";
  $("iScore").value = (n.score === null || n.score === undefined) ? "" : n.score;
  $("iTekst").value = n.tekst || "";
  $("iTijd").value = fmtEuropees(n.tijdstip && n.tijdstip.toDate ? n.tijdstip.toDate() : new Date());
  iTijdDirty = true; // dit is een specifiek, historisch tijdstip — niet laten overschrijven door de "live"-tik
  $("iBtn").textContent = "Wijziging opslaan";
  schakelTab("werk");
  $("iTekst").focus();
}

/* ---------------- Overzicht ---------------- */

function initOverzichtScherm(){
  // Geen periode-filter meer: alles blijft zichtbaar tot het verwerkt wordt.
}

function gefilterdeNotities(){
  return notities.filter((n) => !n.verwerkt); // verwerkte notities horen voortaan in het Verslagarchief, niet hier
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
    html += `
      <div class="snel-toevoegen" data-naam="${escapeHtml(naam)}">
        <input type="number" class="snelScore" min="0" max="10" step="1" placeholder="0-10">
        <input type="text" class="snelTekst" placeholder="Snel bijvoegen...">
        <button class="btn btn-sm btn-gold snelBtn">+</button>
      </div>`;
    items.forEach((n) => {
      const t = n.tijdstip && n.tijdstip.toDate ? n.tijdstip.toDate() : null;
      html += `
        <div class="notitie">
          <div class="notitie-top">
            <span class="notitie-meta">${t ? fmtKort(t) : ""}</span>
            <span>
              ${n.score !== null && n.score !== undefined ? `<span class="pill pill-score">${escapeHtml(n.score)}/10</span>` : ""}
            </span>
          </div>
          <div class="notitie-tekst">${escapeHtml(n.tekst)}</div>
          <div class="notitie-acties">
            <button class="btn btn-xs" data-actie="bewerk" data-id="${n.id}">Bewerken</button>
            <button class="btn btn-xs btn-danger" data-actie="verwijder" data-id="${n.id}">Verwijderen</button>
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
      if (actie === "verwijder") verwijderNotitie(id);
    });
  });

  wrap.querySelectorAll(".snel-toevoegen").forEach((rij) => {
    const naam = rij.dataset.naam;
    const tekstVeld = rij.querySelector(".snelTekst");
    const scoreVeld = rij.querySelector(".snelScore");
    const btn = rij.querySelector(".snelBtn");
    const versturen = () => snelToevoegen(naam, scoreVeld, tekstVeld);
    btn.addEventListener("click", versturen);
    tekstVeld.addEventListener("keydown", (e) => { if (e.key === "Enter") versturen(); });
  });
}

// Snelle toevoeging rechtstreeks vanuit het Overzicht: gewoon score (optioneel) + korte tekst
// voor een collega die al een groep heeft. Tijdstip = nu. Voor correcties (tijdstip aanpassen,
// enz.) blijft de "Bewerken"-knop bestaan.
function snelToevoegen(naam, scoreVeld, tekstVeld){
  const tekst = tekstVeld.value.trim();
  if (!tekst) { tekstVeld.focus(); return; }
  const scoreRaw = scoreVeld.value;
  const score = (scoreRaw !== "") ? Math.max(0, Math.min(10, Number(scoreRaw))) : null;
  tekstVeld.disabled = true;
  notitiesRef.add({
    naam, categorie: "Observatie", score, tekst,
    tijdstip: firebase.firestore.Timestamp.fromDate(new Date()),
    verwerkt: false,
    aangemaakt: firebase.firestore.FieldValue.serverTimestamp()
  }).then(() => {
    toast("Toegevoegd.");
    // renderOverzicht() wordt door de live onSnapshot opnieuw aangeroepen; het veld zelf
    // bestaat dan niet meer in de DOM, dus hier verder niets meer aan te passen.
  }).catch((err) => {
    tekstVeld.disabled = false;
    console.error("Snel toevoegen mislukt:", err);
    toast("Toevoegen mislukt.");
  });
}

function verwijderNotitie(id){
  bevestig("Deze notitie definitief verwijderen?").then((ok) => {
    if (!ok) return;
    notitiesRef.doc(id).delete().then(() => toast("Verwijderd.")).catch((err) => {
      console.error("Verwijderen mislukt:", err);
      toast("Verwijderen mislukt.");
    });
  });
}

/* ---------------- Verslag ---------------- */

function initVerslagScherm(){
  $("vGenBtn").addEventListener("click", genereerVerslag);
  $("vKopieerBtn").addEventListener("click", kopieerVerslag);
  $("vKopieerAiBtn").addEventListener("click", kopieerVoorAi);
  $("vArchiveerBtn").addEventListener("click", archiveerVerslag);
  $("dKopieerBtn").addEventListener("click", kopieerDiscordBericht);
  $("aZoek").addEventListener("input", renderArchief);
}

let vLaatsteIds = [];
let vLaatsteNamen = [];

// Neemt altijd ALLE nog openstaande notities van iedereen mee (geen persoon-selectie meer) —
// gegroepeerd per collega, met per collega een gemiddelde score als voetnoot. De "Markeer als
// verwerkt"-knop werkt dus ook altijd op alles wat hier ingezameld werd.
function genereerVerslag(){
  const open = notities.filter((n) => !n.verwerkt);
  const sortT = (n) => (n.tijdstip && n.tijdstip.toDate ? n.tijdstip.toDate().getTime() : 0);

  if (!open.length){
    vLaatsteIds = [];
    vLaatsteNamen = [];
    $("vTekst").textContent = "Geen openstaande notities.";
    $("vResultaat").style.display = "block";
    $("vArchiefVoor").textContent = "";
    renderDiscordLijst([]);
    return;
  }

  const perPersoon = new Map();
  open.forEach((n) => {
    const key = n.naam || "(onbekend)";
    if (!perPersoon.has(key)) perPersoon.set(key, []);
    perPersoon.get(key).push(n);
  });
  const namen = Array.from(perPersoon.keys()).sort((a, b) => a.localeCompare(b, "nl"));

  let tekst = "";
  let ids = [];
  namen.forEach((naam) => {
    const items = perPersoon.get(naam).slice().sort((a, b) => sortT(a) - sortT(b));
    tekst += `${naam}\n${"-".repeat(naam.length)}\n`;
    items.forEach((n) => { tekst += regelVoorNotitie(n) + "\n"; ids.push(n.id); });
    const scores = items.map((n) => n.score).filter((s) => s !== null && s !== undefined);
    if (scores.length){
      const gemiddelde = scores.reduce((a, b) => a + b, 0) / scores.length;
      tekst += `Gemiddelde score: ${gemiddelde.toFixed(1)}/10\n`;
    }
    tekst += "\n";
  });

  vLaatsteIds = ids;
  vLaatsteNamen = namen;
  $("vTekst").textContent = tekst.trim();
  $("vResultaat").style.display = "block";
  $("vArchiefVoor").textContent = namen.length ? `Wordt bewaard onder: ${namen.join(", ")}` : "";
  renderDiscordLijst(namen);
}

/* ---------------- Discord-bericht ---------------- */

// Kleur van het bolletje per reeks, zoals gebruikt in het middenkaderkanaal:
// reeksloos/onbekend = wit, reeks 1 = rood, reeks 2 = paars, reeks 3 = blauw.
function emojiVoorReeks(reeks){
  if (reeks === "1") return "🔴";
  if (reeks === "2") return "🟣";
  if (reeks === "3") return "🔵";
  return "⚪";
}

// Haalt roepnummer + reeks op voor een naam uit de personeelslijst. De naam in een notitie is
// vaak al "roepnummer - naam" (zo stelt de suggestielijst het voor), maar kan ook vrije tekst zijn.
function vindPersoneelInfo(naam){
  const m = String(naam).match(/^(\d+)\s*-\s*(.+)$/);
  if (m){
    const roepnummer = m[1], kortenaam = m[2].trim();
    const match = personeelPersonen.find((p) => p.roepnummer === roepnummer);
    const reeks = match ? match.reeks : null;
    return { weergave: `${roepnummer} | ${kortenaam}`, emoji: emojiVoorReeks(reeks), roepnummer, reeks };
  }
  const match = personeelPersonen.find((p) => p.naam.toLowerCase() === String(naam).toLowerCase());
  if (match) return { weergave: `${match.roepnummer} | ${match.naam}`, emoji: emojiVoorReeks(match.reeks), roepnummer: match.roepnummer, reeks: match.reeks };
  return { weergave: naam, emoji: emojiVoorReeks(null), roepnummer: null, reeks: null };
}

// Volgorde voor het Discord-bericht: eerst reeks 1, dan 2, dan 3, reeksloos/onbekend helemaal
// onderaan — binnen een reeks gesorteerd op roepnummer (laag naar hoog).
function reeksGewicht(reeks){
  if (reeks === "1") return 1;
  if (reeks === "2") return 2;
  if (reeks === "3") return 3;
  return 4;
}
function sorteerVoorDiscord(namen){
  return namen
    .map((naam) => ({ naam, info: vindPersoneelInfo(naam) }))
    .sort((a, b) => {
      const gewicht = reeksGewicht(a.info.reeks) - reeksGewicht(b.info.reeks);
      if (gewicht !== 0) return gewicht;
      return (Number(a.info.roepnummer) || 999999) - (Number(b.info.roepnummer) || 999999);
    })
    .map((x) => x.naam);
}

let discordVolgorde = []; // de namen in de volgorde zoals getoond/gekopieerd voor Discord (reeks, dan roepnummer)
let discordPromo = new Set(); // namen waarvoor "Promovoorstel" aangevinkt staat (reset bij elke nieuwe generatie)

function renderDiscordLijst(namen){
  if (!namen.length){ $("dKaart").style.display = "none"; discordVolgorde = []; return; }
  $("dKaart").style.display = "block";
  discordPromo = new Set();
  discordVolgorde = sorteerVoorDiscord(namen);
  $("dLijst").innerHTML = discordVolgorde.map((naam) => {
    const info = vindPersoneelInfo(naam);
    return `
    <div class="d-rij">
      <span class="d-bol">${info.emoji}</span>
      <span class="d-naam">${escapeHtml(info.weergave)}</span>
      <label class="d-promo"><input type="checkbox" data-naam="${escapeHtml(naam)}"> Promovoorstel</label>
    </div>`;
  }).join("");
  $("dLijst").querySelectorAll("input[type=checkbox]").forEach((cb) => {
    cb.addEventListener("change", () => {
      if (cb.checked) discordPromo.add(cb.dataset.naam); else discordPromo.delete(cb.dataset.naam);
    });
  });
}

function kopieerDiscordBericht(){
  if (!discordVolgorde.length) return;
  let tekst = "**__Observatie__**\n";
  discordVolgorde.forEach((naam) => {
    const info = vindPersoneelInfo(naam);
    tekst += `- ${info.weergave} ${info.emoji}`;
    if (discordPromo.has(naam)) tekst += "  + **__Promovoorstel__**";
    tekst += "\n";
  });
  navigator.clipboard.writeText(tekst.trim()).then(() => toast("Discord-bericht gekopieerd.")).catch(() => {
    toast("Kopiëren niet gelukt — selecteer de tekst manueel.");
  });
}

function regelVoorNotitie(n){
  const t = n.tijdstip && n.tijdstip.toDate ? n.tijdstip.toDate() : null;
  const scoreDeel = (n.score !== null && n.score !== undefined) ? ` (score ${n.score}/10)` : "";
  return `[${t ? fmtKort(t) : "?"}]${scoreDeel}: ${n.tekst}`;
}

function kopieerVerslag(){
  const tekst = $("vTekst").textContent;
  if (!tekst) return;
  navigator.clipboard.writeText(tekst).then(() => toast("Gekopieerd naar klembord.")).catch(() => {
    toast("Kopiëren niet gelukt — selecteer de tekst manueel.");
  });
}

// Plakt een korte, kant-en-klare instructie vóór de ruwe notities, zodat het geheel in één
// stap in een AI-chat (Claude, ChatGPT, ...) geplakt kan worden om er een professioneel,
// doorlopend verslag per collega van te laten maken — zonder dat de tool zelf een AI-API
// (en de bijhorende kost/opzet) nodig heeft.
const AI_PROMPT_INSTRUCTIE =
`Herschrijf onderstaande losse observatienotities tot een professioneel, vlot leesbaar verslag per collega, geschikt om op te nemen in een personeelsdossier.
- Groepeer per collega (er zijn er mogelijk meerdere), in een duidelijke, zakelijke, doorlopende tekst (geen opsomming van losse punten).
- Vermeld in de lopende tekst zelf GEEN afzonderlijke datums, tijdstippen of individuele scores — die mogen volledig wegvallen uit de tekst.
- Elk collega-gedeelte eindigt al met een regel "Gemiddelde score: X/10" (al berekend). Herschrijf die naar "Globale score: X/10" als allerlaatste regel van dat collega-gedeelte; verzin zelf geen ander getal.
- Verzin geen bijkomende feiten of details die niet in de notities staan; vat enkel samen en formuleer professioneel.
- Geef als resultaat enkel de verslagtekst, zonder inleidende zin.

Ruwe notities:
---`;

function kopieerVoorAi(){
  const tekst = $("vTekst").textContent;
  if (!tekst) return;
  const geheel = `${AI_PROMPT_INSTRUCTIE}\n${tekst}`;
  navigator.clipboard.writeText(geheel).then(() => toast("Gekopieerd — plak dit in een AI-chat.")).catch(() => {
    toast("Kopiëren niet gelukt — selecteer de tekst manueel.");
  });
}

/* ---------------- Verslagarchief ---------------- */

// Archiveert de herschreven tekst EN markeert in dezelfde stap alle notities die in dit verslag
// zaten als verwerkt (zodat ze meteen uit Overzicht verdwijnen) — dit verving de vroegere aparte
// "Markeer als verwerkt"-knop, die hiermee overbodig werd.
function archiveerVerslag(){
  if (firebaseFout){ toast("Firebase niet beschikbaar."); return; }
  const tekst = $("vArchiefTekst").value.trim();
  if (!tekst){ $("vArchiefErr").textContent = "Plak eerst de tekst die je van de AI kreeg."; return; }
  $("vArchiefErr").textContent = "";
  $("vArchiveerBtn").disabled = true;

  const idsOmTeMarkeren = vLaatsteIds.slice();

  archiefRef.add({
    namen: vLaatsteNamen,
    tekst,
    aangemaakt: firebase.firestore.FieldValue.serverTimestamp()
  }).then(() => {
    if (!idsOmTeMarkeren.length) return Promise.resolve();
    const batch = db.batch();
    idsOmTeMarkeren.forEach((id) => batch.update(notitiesRef.doc(id), { verwerkt: true }));
    return batch.commit();
  }).then(() => {
    $("vArchiveerBtn").disabled = false;
    $("vArchiefTekst").value = "";
    vLaatsteIds = [];
    $("vTekst").textContent = "";
    $("vResultaat").style.display = "none";
    toast("Opgeslagen in archief en gemarkeerd als verwerkt.");
  }).catch((err) => {
    $("vArchiveerBtn").disabled = false;
    console.error("Archiveren mislukt:", err);
    $("vArchiefErr").textContent = `Opslaan mislukt: ${err && err.message ? err.message : "controleer je internetverbinding."}`;
  });
}

function tijdVanArchiefitem(item){
  return (item.aangemaakt && item.aangemaakt.toDate) ? item.aangemaakt.toDate().getTime() : 0;
}

function renderArchief(){
  const wrap = $("aLijst");
  if (!archiefKlaar){ wrap.innerHTML = `<p class="muted">Laden...</p>`; return; }
  if (!archiefItems.length){ wrap.innerHTML = `<p class="muted">Nog geen verslagen gearchiveerd.</p>`; return; }

  const zoekterm = $("aZoek").value.trim().toLowerCase();
  const gefilterd = zoekterm
    ? archiefItems.filter((it) => (it.namen || []).some((n) => n.toLowerCase().includes(zoekterm)))
    : archiefItems;
  if (!gefilterd.length){ wrap.innerHTML = `<p class="muted">Geen gearchiveerd verslag gevonden voor "${escapeHtml(zoekterm)}".</p>`; return; }

  wrap.innerHTML = gefilterd.map((it) => {
    const d = it.aangemaakt && it.aangemaakt.toDate ? it.aangemaakt.toDate() : null;
    const namenTekst = (it.namen && it.namen.length) ? it.namen.join(", ") : "(onbekend)";
    const inBewerking = it.id === aBewerkId;
    const inhoud = inBewerking
      ? `<div class="a-bewerk-vak">
          <textarea id="aBewerkTekst-${escapeHtml(it.id)}">${escapeHtml(it.tekst)}</textarea>
          <div class="err" id="aBewerkErr-${escapeHtml(it.id)}"></div>
          <div class="a-bewerk-acties">
            <button class="btn btn-xs btn-gold a-opslaan" data-aid="${escapeHtml(it.id)}">Opslaan</button>
            <button class="btn btn-xs a-annuleer" data-aid="${escapeHtml(it.id)}">Annuleren</button>
          </div>
        </div>`
      : `<div class="a-tekst">${escapeHtml(it.tekst)}</div>
        <div class="a-acties">
          <button class="btn btn-xs a-bewerk" data-aid="${escapeHtml(it.id)}">Bewerken</button>
          <button class="btn btn-xs btn-danger a-verwijder" data-aid="${escapeHtml(it.id)}">Verwijderen</button>
        </div>`;
    return `
    <details class="a-item"${inBewerking ? " open" : ""}>
      <summary><svg class="icon sum-ic" width="14" height="14"><use href="#ic-chevron"/></svg><span class="a-naam">${escapeHtml(namenTekst)}</span><span class="a-datum">${d ? fmtKort(d) : ""}</span></summary>
      ${inhoud}
    </details>`;
  }).join("");

  wrap.querySelectorAll("button.a-verwijder").forEach((btn) => {
    btn.addEventListener("click", () => verwijderArchiefItem(btn.dataset.aid));
  });
  wrap.querySelectorAll("button.a-bewerk").forEach((btn) => {
    btn.addEventListener("click", () => { aBewerkId = btn.dataset.aid; renderArchief(); });
  });
  wrap.querySelectorAll("button.a-annuleer").forEach((btn) => {
    btn.addEventListener("click", () => { aBewerkId = null; renderArchief(); });
  });
  wrap.querySelectorAll("button.a-opslaan").forEach((btn) => {
    btn.addEventListener("click", () => opslaanBewerkArchiefItem(btn.dataset.aid));
  });
}

function opslaanBewerkArchiefItem(id){
  if (firebaseFout){ toast("Firebase niet beschikbaar."); return; }
  const veld = $(`aBewerkTekst-${id}`);
  const errVeld = $(`aBewerkErr-${id}`);
  const tekst = veld.value.trim();
  if (!tekst){ errVeld.textContent = "Tekst mag niet leeg zijn."; return; }
  errVeld.textContent = "";
  archiefRef.doc(id).update({ tekst }).then(() => {
    aBewerkId = null;
    renderArchief();
    toast("Verslag bijgewerkt.");
  }).catch((err) => {
    console.error("Bewerken van archiefverslag mislukt:", err);
    errVeld.textContent = `Opslaan mislukt: ${err && err.message ? err.message : "controleer je internetverbinding."}`;
  });
}

function verwijderArchiefItem(id){
  bevestig("Dit gearchiveerde verslag definitief verwijderen?").then((ok) => {
    if (!ok) return;
    archiefRef.doc(id).delete().then(() => {
      toast("Verwijderd uit archief.");
    }).catch((err) => {
      console.error("Verwijderen uit archief mislukt:", err);
      toast("Verwijderen mislukt.");
    });
  });
}

/* ---------------- Personeel ---------------- */

function initPersoneelScherm(){
  $("pBtn").addEventListener("click", opslaanPersoonEntry);
  $("pBulkBtn").addEventListener("click", importeerPersoneelBulk);
  $("pZoek").addEventListener("input", renderPersoneelLijst);
}

const GELDIGE_REEKSEN = ["1", "2", "3", "reeksloos"];

// Verwerkt geplakte regels in het formaat "roepnummer;naam;reeks" (één per lijn). Een roepnummer
// dat al in de lijst voorkomt, wordt vervangen door de nieuwe regel; nieuwe roepnummers worden
// toegevoegd. Alles gebeurt in één schrijfbeurt naar Firestore.
function importeerPersoneelBulk(){
  if (firebaseFout){ toast("Firebase niet beschikbaar."); return; }
  const regels = $("pBulkTekst").value.split("\n").map((r) => r.trim()).filter(Boolean);
  if (!regels.length){ $("pBulkErr").textContent = "Plak eerst minstens één regel."; return; }

  const nieuw = personeelPersonen.slice();
  const fouten = [];
  let aantalVerwerkt = 0;

  regels.forEach((regel, idx) => {
    const delen = regel.split(";").map((d) => d.trim());
    if (delen.length < 3 || !delen[0] || !delen[1] || !delen[2]){
      fouten.push(`Regel ${idx + 1}: verwacht "roepnummer;naam;reeks".`);
      return;
    }
    const [roepnummer, naam, reeksRaw] = delen;
    const reeks = reeksRaw.toLowerCase();
    if (!GELDIGE_REEKSEN.includes(reeks)){
      fouten.push(`Regel ${idx + 1}: ongeldige reeks "${reeksRaw}" (gebruik 1, 2, 3 of reeksloos).`);
      return;
    }
    // Zoek eerst op roepnummer; als dat niet bestaat maar de NAAM wel (bv. bij een promotie met
    // een nieuw roepnummer), werk dan dat bestaande personeelslid bij i.p.v. een dubbele regel toe
    // te voegen.
    let bestaandeIndex = nieuw.findIndex((p) => p.roepnummer === roepnummer);
    if (bestaandeIndex === -1){
      bestaandeIndex = nieuw.findIndex((p) => p.naam.toLowerCase() === naam.toLowerCase());
    }
    if (bestaandeIndex !== -1){
      nieuw[bestaandeIndex] = { roepnummer, naam, reeks };
    } else {
      nieuw.push({ roepnummer, naam, reeks });
    }
    aantalVerwerkt++;
  });

  if (fouten.length){
    $("pBulkErr").textContent = `${fouten.length} regel(s) overgeslagen — ${fouten[0]}${fouten.length > 1 ? ` (en nog ${fouten.length - 1} andere)` : ""}`;
  } else {
    $("pBulkErr").textContent = "";
  }
  if (!aantalVerwerkt) return;

  $("pBulkBtn").disabled = true;
  personeelRef.set({ personen: nieuw }).then(() => {
    $("pBulkBtn").disabled = false;
    toast(`${aantalVerwerkt} personeelslid(en) geïmporteerd.`);
    if (!fouten.length) $("pBulkTekst").value = "";
  }).catch((err) => {
    $("pBulkBtn").disabled = false;
    console.error("Bulk-import mislukt:", err);
    $("pBulkErr").textContent = `Opslaan mislukt: ${err && err.message ? err.message : "controleer je internetverbinding."}`;
  });
}

function resetPersoneelFormulier(){
  bewerkPersoonIndex = null;
  $("pRoepnummer").value = "";
  $("pNaamVeld").value = "";
  $("pReeks").value = "1";
  $("pBtn").textContent = "Toevoegen";
}

function opslaanPersoonEntry(){
  if (firebaseFout){ toast("Firebase niet beschikbaar."); return; }
  const roepnummer = $("pRoepnummer").value.trim();
  const naam = $("pNaamVeld").value.trim();
  const reeks = $("pReeks").value;
  if (!roepnummer){ $("pErr").textContent = "Vul een roepnummer in."; return; }
  if (!naam){ $("pErr").textContent = "Vul een naam in."; return; }
  $("pErr").textContent = "";

  const nieuw = personeelPersonen.slice();
  if (bewerkPersoonIndex !== null && nieuw[bewerkPersoonIndex]){
    nieuw[bewerkPersoonIndex] = { roepnummer, naam, reeks };
  } else {
    nieuw.push({ roepnummer, naam, reeks });
  }
  schrijfPersoneelLijst(nieuw, () => {
    toast(bewerkPersoonIndex !== null ? "Bijgewerkt." : "Toegevoegd.");
    resetPersoneelFormulier();
  });
}

function schrijfPersoneelLijst(nieuweLijst, klaar){
  $("pBtn").disabled = true;
  personeelRef.set({ personen: nieuweLijst }).then(() => {
    $("pBtn").disabled = false;
    if (klaar) klaar();
  }).catch((err) => {
    $("pBtn").disabled = false;
    console.error("Opslaan van personeelslijst mislukt:", err);
    $("pErr").textContent = `Opslaan mislukt: ${err && err.message ? err.message : "controleer je internetverbinding."}`;
  });
}

function bewerkPersoonEntry(i){
  const p = personeelPersonen[i];
  if (!p) return;
  bewerkPersoonIndex = i;
  $("pRoepnummer").value = p.roepnummer || "";
  $("pNaamVeld").value = p.naam || "";
  $("pReeks").value = p.reeks || "1";
  $("pBtn").textContent = "Wijziging opslaan";
  $("pRoepnummer").focus();
}

function verwijderPersoonEntry(i){
  bevestig("Dit personeelslid uit de lijst verwijderen?").then((ok) => {
    if (!ok) return;
    const nieuw = personeelPersonen.slice();
    nieuw.splice(i, 1);
    schrijfPersoneelLijst(nieuw, () => {
      toast("Verwijderd.");
      if (bewerkPersoonIndex === i) resetPersoneelFormulier();
    });
  });
}

function renderPersoneelLijst(){
  const wrap = $("pLijst");
  if (!personeelPersonen.length){
    $("pTeller").textContent = "";
    wrap.innerHTML = `<p class="muted">Nog geen personeelsleden toegevoegd.</p>`;
    return;
  }

  const zoekterm = ($("pZoek") ? $("pZoek").value : "").trim().toLowerCase();
  // Hoog naar laag op roepnummer (numeriek, niet alfabetisch)
  let gesorteerd = personeelPersonen
    .map((p, i) => ({ ...p, i }))
    .sort((a, b) => (Number(b.roepnummer) || 0) - (Number(a.roepnummer) || 0));
  if (zoekterm){
    gesorteerd = gesorteerd.filter((p) =>
      p.roepnummer.toLowerCase().includes(zoekterm) || p.naam.toLowerCase().includes(zoekterm));
  }
  $("pTeller").textContent = zoekterm
    ? `${gesorteerd.length} van ${personeelPersonen.length} personeelsleden`
    : `${personeelPersonen.length} personeelslid${personeelPersonen.length === 1 ? "" : "en"} in totaal`;
  if (!gesorteerd.length){ wrap.innerHTML = `<p class="muted">Geen personeelslid gevonden voor "${escapeHtml(zoekterm)}".</p>`; return; }

  wrap.innerHTML = gesorteerd.map((p) => `
    <div class="p-item">
      <span class="p-item-nr">${escapeHtml(p.roepnummer)}</span>
      <span>${escapeHtml(p.naam)} <span class="p-item-reeks">${p.reeks === "reeksloos" ? "reeksloos" : `reeks ${escapeHtml(p.reeks)}`}</span></span>
      <span class="p-item-acties">
        <button class="btn btn-sm" data-pmenu="${p.i}"><svg class="icon" width="14" height="14"><use href="#ic-dots"/></svg></button>
        <div class="p-menu" data-pmenuvoor="${p.i}">
          <button data-pactie="bewerk" data-i="${p.i}">Bewerken</button>
          <button class="p-verwijder" data-pactie="verwijder" data-i="${p.i}">Verwijderen</button>
        </div>
      </span>
    </div>`).join("");

  wrap.querySelectorAll("button[data-pmenu]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const menu = wrap.querySelector(`.p-menu[data-pmenuvoor="${btn.dataset.pmenu}"]`);
      const wasOpen = menu.classList.contains("open");
      wrap.querySelectorAll(".p-menu.open").forEach((m) => m.classList.remove("open"));
      if (!wasOpen) menu.classList.add("open");
    });
  });
  wrap.querySelectorAll("button[data-pactie]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const i = Number(btn.dataset.i);
      if (btn.dataset.pactie === "bewerk") bewerkPersoonEntry(i);
      if (btn.dataset.pactie === "verwijder") verwijderPersoonEntry(i);
    });
  });
  if (!renderPersoneelLijst._sluitWired){
    document.addEventListener("click", () => {
      document.querySelectorAll(".p-menu.open").forEach((m) => m.classList.remove("open"));
    });
    renderPersoneelLijst._sluitWired = true;
  }
}

/* ---------------- Start ---------------- */

document.addEventListener("DOMContentLoaded", () => {
  toonBuildVersie();
  initThema();
  initUitloggen();
  initStatusDot();
  initToonCode();
  initGate();
});
console.log("Veldnotities build:", APP_BUILD);
